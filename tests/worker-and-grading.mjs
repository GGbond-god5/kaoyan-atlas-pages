import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { signSession, hashPassword, randomHex } from '../functions/_lib/security.js';
import { handle, handleWorker } from '../functions/_lib/platform.js';
import { onRequestGet as healthGet } from '../functions/api/health.js';
import { onRequestGet as profileGet } from '../functions/api/profile/index.js';
import { onRequestGet as notesGet } from '../functions/api/notes/index.js';
import { onRequestGet as communityGet } from '../functions/api/community/index.js';
import { onRequestPost as deleteAccount } from '../functions/api/auth/delete.js';
import { onRequestPost as changePassword } from '../functions/api/auth/password.js';

const sql = new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE users (
  phone TEXT PRIMARY KEY, id TEXT NOT NULL, nickname TEXT NOT NULL, salt TEXT NOT NULL,
  hash TEXT NOT NULL, iterations INTEGER NOT NULL DEFAULT 20000, created_at TEXT NOT NULL,
  last_login_at TEXT, banned INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'user',
  session_version INTEGER NOT NULL DEFAULT 0
)`);
sql.exec('CREATE TABLE user_profiles (uid TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)');
sql.exec('CREATE TABLE user_notes (uid TEXT NOT NULL, id TEXT NOT NULL, chapter_id TEXT NOT NULL, title TEXT NOT NULL, type TEXT NOT NULL, markdown TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(uid,id))');

const db = {
  prepare(query) {
    let values = [];
    return {
      bind(...v) { values = v; return this; },
      async first() { return sql.prepare(query).get(...values) || null; },
      async all() { return { results: sql.prepare(query).all(...values) }; },
      async run() { return { meta: { changes: Number(sql.prepare(query).run(...values).changes) } }; },
    };
  },
  async batch(stmts) { return Promise.all(stmts.map((s) => s.run())); },
};

const objects = new Map();
const r2 = {
  async put(k, v) { objects.set(k, v); },
  async get(k) { return objects.has(k) ? { body: objects.get(k) } : null; },
  async delete(k) { objects.delete(k); },
  async list({ prefix = '', cursor, limit = 100 } = {}) {
    const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const page = keys.slice(start, start + limit);
    return { objects: page.map((key) => ({ key })), truncated: start + limit < keys.length, cursor: String(start + limit) };
  },
};

const env = {
  DB: db,
  SESSION_SECRET: 'test-only-secret',
  WORKER_TOKEN: 'worker-secret',
  AI_API_KEY: 'test-key',
  AI_GRADE_DAILY: '5',
  PBKDF2_ITERATIONS: '1000',
  LIBRARY_FILES: r2,
};

const salt = randomHex(16);
const hash = await hashPassword('Pass1234', salt, 1000);
sql.prepare('INSERT INTO users (phone,id,nickname,salt,hash,iterations,created_at,session_version) VALUES (?,?,?,?,?,?,?,?)')
  .run('13800000010', 'u10', '测试君', salt, hash, 1000, new Date().toISOString(), 0);
const token = await signSession({ uid: 'u10', phone: '13800000010', sessionVersion: 0 }, env.SESSION_SECRET);
const authHeaders = { Authorization: `Bearer ${token}` };

async function call(action, method = 'GET', body = null, params = {}, headers = authHeaders) {
  const res = await handle(new Request('https://example.test/api/test', {
    method,
    headers: body == null ? headers : { ...headers, 'Content-Type': 'application/json' },
    ...(body == null ? {} : { body: JSON.stringify(body) }),
  }), env, action, params);
  return { status: res.status, body: await res.json() };
}

async function worker(body) {
  const res = await handleWorker(new Request('https://example.test/api/worker', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-worker-token': env.WORKER_TOKEN },
    body: JSON.stringify(body),
  }), env);
  return { status: res.status, body: await res.json() };
}

// 1) extract AI 失败不再抛出 ReferenceError(latestQ)，应规范返回 502。
const up = await handle(new Request('https://example.test/api/library', {
  method: 'POST',
  headers: authHeaders,
  body: (() => {
    const f = new FormData();
    f.set('file', new File(['题目文本'], 'q.txt', { type: 'text/plain' }));
    f.set('subject', 'math');
    return f;
  })(),
}), env, 'library', {});
const upBody = await up.json();
assert.equal(up.status, 201);
let aiCalls = 0;
globalThis.fetch = async () => { aiCalls++; return new Response('', { status: 503 }); };
const exFail = await call('extract', 'POST', { pages: [{ page: 1, text: '求极限' }] }, { id: upBody.file.id });
assert.equal(exFail.status, 502);

// 2) 客观选择题零 AI 调用秒批（不占额度）+ 交卷即完成通知。
const objBefore = aiCalls;
const objAttempt = await call('attempts', 'POST', {
  id: 'obj-instant',
  subject: 'math',
  mode: 'paper',
  serverGrade: true,
  questions: [
    { id: 'q1', subject: 'math', kind: '单选题', text: '1+1=?', answer: 'B', steps: ['1+1=2'], maxScore: 5, reviewStatus: 'user_verified' },
    { id: 'q2', subject: 'math', kind: '多选题', text: '选AC', answer: 'AC', steps: ['选A和C'], maxScore: 5, reviewStatus: 'user_verified' },
  ],
  answers: { q1: { selected: ['B'] }, q2: { selected: ['A'] } },
});
assert.equal(objAttempt.status, 201);
assert.equal(aiCalls, objBefore, '纯客观选择卷不得消耗 AI 调用');
assert.equal(objAttempt.body.attempt.status, 'graded');
assert.equal(objAttempt.body.attempt.score, 5);
assert.equal(sql.prepare("SELECT COALESCE(SUM(calls),0) AS n FROM platform_usage WHERE uid='u10' AND kind='grade'").get().n, 0, '纯客观选择卷不得扣减 AI 额度');
const inboxState = await call('state', 'GET', null, { namespace: 'inbox' });
assert.equal(inboxState.body.data.messages[0].attemptId, 'obj-instant');
const claimAfterInstant = await worker({ action: 'claim' });
assert.equal(claimAfterInstant.body.job, null, '已全批完的纯客观卷不应再进 worker 队列');

// 3) handleWorker：最后一题完成后立即写 inbox + claimedByOther 区分 + 毒丸失败 3 次置 failed。
let failMode = false;
globalThis.fetch = async () => {
  aiCalls++;
  if (failMode) return new Response('', { status: 502 });
  return Response.json({ choices: [{ message: { content: JSON.stringify({ score: 8, comments: 'good', dimensions: {} }) } }] });
};
const subjAttempt = await call('attempts', 'POST', {
  id: 'subj-worker',
  subject: 'math',
  mode: 'mock',
  serverGrade: true,
  questions: [
    { id: 'sq1', subject: 'math', kind: '解答题', text: '求导', answer: '2x', steps: [], maxScore: 10, reviewStatus: 'user_verified' },
    { id: 'sq2', subject: 'math', kind: '解答题', text: '坏题', answer: '1', steps: [], maxScore: 10, reviewStatus: 'user_verified' },
  ],
  answers: { sq1: { work: '2x' }, sq2: { work: '1' } },
});
assert.equal(subjAttempt.status, 201);

const claimed = await worker({ action: 'claim', meta: { host: 'ecs-sz', version: '2.0', activeJobs: 0 } });
assert.equal(claimed.body.job.attemptId, 'subj-worker');
// 人为制造租约冲突，验证返回 claimedByOther 而不是 blocked
sql.prepare('INSERT INTO platform_grading_claims VALUES (?,?,?,?,?)').run('u10', 'subj-worker', 'sq1', 'browser-owner', Date.now() + 60000);
const clash = await worker({ action: 'grade', uid: 'u10', attemptId: 'subj-worker', questionId: 'sq1' });
assert.equal(clash.body.claimedByOther, true);
assert.equal(clash.body.blocked, undefined);
sql.prepare("DELETE FROM platform_grading_claims WHERE attempt_id='subj-worker'").run();

// sq1 批改成功（remaining=1，未发通知）
const g1 = await worker({ action: 'grade', uid: 'u10', attemptId: 'subj-worker', questionId: 'sq1' });
assert.equal(g1.status, 200);
assert.equal(g1.body.remaining, 1);

// sq2 连续失败 3 次后应转为 failed 且立即触发整卷通知，不再死循环
failMode = true;
assert.equal((await worker({ action: 'grade', uid: 'u10', attemptId: 'subj-worker', questionId: 'sq2' })).status, 502);
assert.equal((await worker({ action: 'grade', uid: 'u10', attemptId: 'subj-worker', questionId: 'sq2' })).status, 502);
const thirdFail = await worker({ action: 'grade', uid: 'u10', attemptId: 'subj-worker', questionId: 'sq2' });
assert.equal(thirdFail.status, 502);
assert.equal(thirdFail.body.permanentFailure, true);
const inboxAfterSubj = await call('state', 'GET', null, { namespace: 'inbox' });
assert.equal(inboxAfterSubj.body.data.messages[0].attemptId, 'subj-worker', '最后一题结束应立即写完成通知，无需等 12 分钟');
const claimAfterFail = await worker({ action: 'claim' });
assert.equal(claimAfterFail.body.job, null, '已置 failed 的毒丸题不得被重复 claim');

// 4) heartbeat 与 /api/health worker 状态输出
const hb = await worker({ action: 'heartbeat', host: 'ecs-sz-01', version: '2.0', activeJobs: 1 });
assert.equal(hb.status, 200);
const healthRes = await healthGet({ env });
const health = await healthRes.json();
assert.equal(health.gradingVersion, '3.0');
assert.equal(health.worker.online, true);
assert.equal(health.worker.host, 'ecs-sz-01');
assert.equal(health.worker.version, '2.0');
assert.equal(health.worker.pendingAttempts, 0);

// 5) 严格会话版本校验（profile / notes / community / platform）与注销清理 attempts/ R2 对象
objects.set('attempts/u10/photo-exam/q1/0.jpg', new Uint8Array([1, 2, 3]));
const oldHeaders = authHeaders;
const pwRes = await changePassword({
  request: new Request('https://example.test/api/auth/password', {
    method: 'POST', headers: { ...oldHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ oldPassword: 'Pass1234', newPassword: 'NewPass1234' }),
  }),
  env,
});
assert.equal(pwRes.status, 200);
const newToken = (await pwRes.json()).token;
const newHeaders = { Authorization: `Bearer ${newToken}` };

assert.equal((await call('attempts', 'GET', null, {}, oldHeaders)).status, 401);
assert.equal((await profileGet({ request: new Request('https://x/api/profile', { headers: oldHeaders }), env })).status, 401);
assert.equal((await notesGet({ request: new Request('https://x/api/notes', { headers: oldHeaders }), env })).status, 401);
assert.equal((await communityGet({ request: new Request('https://x/api/community', { headers: oldHeaders }), env })).status, 401);

const delRes = await deleteAccount({
  request: new Request('https://example.test/api/auth/delete', {
    method: 'POST', headers: { ...newHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'NewPass1234' }),
  }),
  env,
});
assert.equal(delRes.status, 200);
assert.equal(objects.has('attempts/u10/photo-exam/q1/0.jpg'), false, '注销账号应同步清理 attempts/ R2 照片');

console.log('worker and grading optimization checks passed');
