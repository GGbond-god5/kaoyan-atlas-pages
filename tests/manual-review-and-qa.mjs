// 批分人工复核（可修改/恢复评分）与学情分析单题 AI 提问对话栏回归测试
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { signSession } from '../functions/_lib/security.js';
import { handle } from '../functions/_lib/platform.js';

const ROOT = process.cwd();
const sql = new DatabaseSync(':memory:');
sql.exec("CREATE TABLE users (phone TEXT PRIMARY KEY, id TEXT NOT NULL, nickname TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, iterations INTEGER NOT NULL DEFAULT 20000, created_at TEXT NOT NULL, last_active_at TEXT, last_login_at TEXT, banned INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'user', session_version INTEGER NOT NULL DEFAULT 0)");
sql.prepare("INSERT INTO users (phone,id,nickname,salt,hash,iterations,created_at) VALUES (?,?,?,?,?,?,?)").run('13800138001', 'u1', '测试同学', 's', 'h', 1000, '2026-12-01T00:00:00Z');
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
  async batch(stmts) { return Promise.all(stmts.map(s => s.run())); },
};
const env = { DB: db, SESSION_SECRET: 'test-only-secret', AI_API_KEY: 'test-only-key' };
const token = await signSession({ uid: 'u1', phone: '13800138001' }, env.SESSION_SECRET);

async function api(action, method = 'GET', data = null, params = {}, url = 'https://example.test/api/' + action) {
  const headers = { Authorization: `Bearer ${token}` };
  if (data) headers['Content-Type'] = 'application/json';
  const req = new Request(url, { method, headers, ...(data ? { body: JSON.stringify(data) } : {}) });
  const res = await handle(req, env, action, params);
  return { status: res.status, body: await res.json() };
}

// 1. Seed attempt with an AI-graded subjective math question
const questions = [
  { id: 'm17', subject: 'math', subjectName: '数学一', kind: '计算题', chapter: 'math-05', chapterTitle: '多元函数微分学', kp: 'kp1', kpName: '方向导数', text: '求方向导数', answer: '4', steps: ['第一步：求梯度'], maxScore: 10 },
];
const created = await api('attempts', 'POST', {
  id: 'att-rev-1',
  subject: 'math',
  mode: 'paper',
  questions,
  answers: { m17: { work: '梯度算错但方法对' } },
});
assert.equal(created.status, 201);
sql.prepare('INSERT OR REPLACE INTO platform_results VALUES (?,?,?,?)').run(
  'u1', 'att-rev-1', 'm17',
  JSON.stringify({ questionId: 'm17', status: 'graded', score: 3, maxScore: 10, level: '待提高', comments: '计算有误', grader: 'ai' })
);

// 2. Reject out-of-range manual score
const badRev = await api('attemptReview', 'POST', { questionId: 'm17', score: 15, note: '超分' }, { id: 'att-rev-1' });
assert.equal(badRev.status, 400);

// 3. Valid manual score update preserves aiOriginalScore & updates attempt total
const okRev = await api('attemptReview', 'POST', { questionId: 'm17', score: 7.5, note: '过程完整应给7.5分' }, { id: 'att-rev-1' });
assert.equal(okRev.status, 200);
assert.equal(okRev.body.result.score, 7.5);
assert.equal(okRev.body.result.aiOriginalScore, 3);
assert.equal(okRev.body.result.manualReview.score, 7.5);
assert.equal(okRev.body.result.manualReview.note, '过程完整应给7.5分');
assert.equal(okRev.body.attempt.score, 7.5);

// Second manual edit still preserves original AI score (3)
const okRev2 = await api('attemptReview', 'POST', { questionId: 'm17', score: 8, note: '再调为8分' }, { id: 'att-rev-1' });
assert.equal(okRev2.status, 200);
assert.equal(okRev2.body.result.aiOriginalScore, 3);
assert.equal(okRev2.body.attempt.score, 8);

// Summary retains manualReview marker
const sumRes = await api('attempts', 'GET', null, {}, 'https://example.test/api/attempts?summary=1');
assert.equal(sumRes.status, 200);
assert.equal(sumRes.body.attempts[0].results.m17.manualReview.score, 8);

// 4. Reset restores AI original score & removes manualReview
const rstRev = await api('attemptReview', 'POST', { questionId: 'm17', reset: true }, { id: 'att-rev-1' });
assert.equal(rstRev.status, 200);
assert.equal(rstRev.body.result.score, 3);
assert.equal(rstRev.body.result.manualReview, undefined);
assert.equal(rstRev.body.attempt.score, 3);

// 5. Single-question AI Q&A (/api/coach with source='question-qa')
const fetchCalls = [];
globalThis.fetch = async (url, init) => {
  const payload = JSON.parse(init.body);
  fetchCalls.push(payload);
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '这一步用的是隐函数求导法则，\\(F_x\'+F_z\'\\cdot z_x\'=0\\)。' } }] });
};

const qa1 = await api('coach', 'POST', {
  context: { source: 'question-qa', attemptId: 'att-rev-1', questionId: 'm17', subject: 'math' },
  messages: [{ role: 'user', content: '当前题目：求方向导数\n我的问题：第一步梯度为什么这样写？' }],
});
assert.equal(qa1.status, 200);
assert.ok(qa1.body.conversationId);
assert.ok(qa1.body.reply.includes('隐函数求导法则'));
assert.ok(fetchCalls[0].messages[0].content.includes('考研单题一对一辅导老师'));
assert.ok(fetchCalls[0].messages[0].content.includes('学科定制·数学一'));

const qa2 = await api('coach', 'POST', {
  conversationId: qa1.body.conversationId,
  context: { source: 'question-qa', attemptId: 'att-rev-1', questionId: 'm17', subject: 'math' },
  messages: [{ role: 'user', content: '方向余弦要单位化吗？' }],
});
assert.equal(qa2.status, 200);
assert.equal(fetchCalls[1].messages.length, 4, 'Follow-up turn keeps prior question context');

// 6. Route file & UI wiring assertions
assert.ok(fs.existsSync(path.join(ROOT, 'functions/api/attempts/[id]/review.js')), 'review.js endpoint exists');
const analyticsJs = fs.readFileSync(path.join(ROOT, 'assets/analytics.js'), 'utf8');
assert.ok(analyticsJs.includes('/review') && analyticsJs.includes('prReviewToggle') && analyticsJs.includes('prQaPanel'), 'analytics.js wires manual review & QA panel');
assert.ok(analyticsJs.includes("source: 'question-qa'"), 'analytics.js uses question-qa coach source');
const appJs = fs.readFileSync(path.join(ROOT, 'assets/app.js'), 'utf8');
assert.ok(appJs.includes('/review') && appJs.includes('qdReviewToggle') && appJs.includes('qdQaPanel'), 'app.js wires manual review & QA panel');
const practiceJs = fs.readFileSync(path.join(ROOT, 'assets/practice.js'), 'utf8');
assert.ok(practiceJs.includes('/review') && practiceJs.includes('aiManualToggle'), 'practice.js wires post-grading manual review');

console.log('manual-review-and-qa tests: ALL PASSED');
