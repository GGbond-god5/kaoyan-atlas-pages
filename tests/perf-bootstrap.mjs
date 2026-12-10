import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, randomHex, signSession } from '../functions/_lib/security.js';
import { ensureLayer1, touchActivity } from '../functions/_lib/layer1.js';
import { onRequestPost as loginPost } from '../functions/api/auth/login.js';
import { onRequestGet as authMe } from '../functions/api/auth/me.js';
import { onRequestGet as bootstrapGet } from '../functions/api/bootstrap.js';

const sql = new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE users (
  phone TEXT PRIMARY KEY, id TEXT NOT NULL, nickname TEXT NOT NULL, salt TEXT NOT NULL,
  hash TEXT NOT NULL, iterations INTEGER NOT NULL DEFAULT 20000, created_at TEXT NOT NULL,
  last_login_at TEXT, banned INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'user',
  session_version INTEGER NOT NULL DEFAULT 0, edition TEXT NOT NULL DEFAULT 'normal',
  last_active_at TEXT
)`);
sql.exec('CREATE TABLE login_fail (phone TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, until INTEGER NOT NULL DEFAULT 0)');
sql.exec('CREATE TABLE platform_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
sql.exec('CREATE TABLE user_profiles (uid TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)');
sql.exec('CREATE TABLE platform_state (uid TEXT NOT NULL, namespace TEXT NOT NULL, data TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(uid,namespace))');
sql.exec('CREATE TABLE platform_attempts (uid TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(uid,id))');

let queryLog = [];
const db = {
  prepare(query) {
    let values = [];
    return {
      bind(...v) { values = v; return this; },
      async first() { queryLog.push(query); return sql.prepare(query).get(...values) || null; },
      async all() { queryLog.push(query); return { results: sql.prepare(query).all(...values) }; },
      async run() { queryLog.push(query); return { meta: { changes: Number(sql.prepare(query).run(...values).changes) } }; },
    };
  },
  async batch(stmts) { return Promise.all(stmts.map((s) => s.run())); },
};

const env = { DB: db, SESSION_SECRET: 'test-only-secret', PBKDF2_ITERATIONS: '1000' };
const salt = randomHex(16);
const hash = await hashPassword('Pass1234', salt, 1000);
const now = new Date().toISOString();
sql.prepare('INSERT INTO users (phone,id,nickname,salt,hash,iterations,created_at,session_version,edition,last_active_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
  .run('13800000020', 'u20', '加速测试', salt, hash, 1000, now, 0, 'beta', now);
sql.prepare('INSERT INTO platform_meta (key, value) VALUES (?, ?)').run('announcement', '系统维护通知');
sql.prepare('INSERT INTO user_profiles (uid, data, updated_at) VALUES (?, ?, ?)').run('u20', JSON.stringify({ school: '华南理工大学', majorCode: '085500' }), now);
sql.prepare('INSERT INTO platform_state (uid, namespace, data, revision) VALUES (?, ?, ?, ?)').run('u20', 'plan', JSON.stringify({ phase: '冲刺期' }), 3);
sql.prepare('INSERT INTO platform_attempts (uid, id, data) VALUES (?, ?, ?)').run('u20', 'att-1', JSON.stringify({ createdAt: '2026-12-09T12:00:00Z' }));

// 1) 登录热路径查询数验证：无失败记录且无 DDL，仅 1 次 users + 1 次 login_fail + 1 次 UPDATE last_login_at
queryLog = [];
const loginRes = await loginPost({
  request: new Request('https://example.test/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '13800000020', password: 'Pass1234' }),
  }),
  env,
});
assert.equal(loginRes.status, 200);
const loginBody = await loginRes.json();
assert.equal(loginBody.user.edition, 'beta');
assert.ok(loginBody.token);
assert.ok(queryLog.length <= 3, `登录应不超过 3 次 D1 查询，实际 ${queryLog.length}: ${queryLog.join(' | ')}`);
assert.ok(!queryLog.some((q) => /CREATE TABLE|ALTER TABLE|DELETE FROM login_fail/i.test(q)), '登录不应执行冗余建表或空删表');

// 验证 waitUntil 模式下可非阻塞收尾且错误密码锁定仍准确
let bgTasks = [];
const bgLogin = await loginPost({
  request: new Request('https://example.test/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '13800000020', password: 'Pass1234' }),
  }),
  env,
  waitUntil: (p) => bgTasks.push(p),
});
assert.equal(bgLogin.status, 200);
assert.equal(bgTasks.length, 1);
await Promise.all(bgTasks);

for (let i = 0; i < 4; i++) {
  const bad = await loginPost({
    request: new Request('https://example.test/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13800000020', password: 'Wrong999' }),
    }),
    env,
  });
  assert.equal(bad.status, 401);
}
const locked = await loginPost({
  request: new Request('https://example.test/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '13800000020', password: 'Wrong999' }),
  }),
  env,
});
assert.equal(locked.status, 429);
sql.prepare("DELETE FROM login_fail WHERE phone='13800000020'").run();

// 2) /api/auth/me 在完整表结构下仅 1 次查询，不触发 ensureLayer1
queryLog = [];
const meRes = await authMe({
  request: new Request('https://example.test/api/auth/me', {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  }),
  env,
});
assert.equal(meRes.status, 200);
assert.equal((await meRes.json()).user.id, 'u20');
assert.equal(queryLog.length, 1, `/api/auth/me 应只执行 1 次 D1 查询，实际 ${queryLog.length}`);

// 3) ensureLayer1 对已齐表结构跳过所有 ALTER TABLE
queryLog = [];
await ensureLayer1(env);
assert.ok(!queryLog.some((q) => /ALTER TABLE/i.test(q)), '完整表结构下 ensureLayer1 不得执行 ALTER TABLE');

// 4) /api/bootstrap 游客态与登录态聚合返回 + 过期令牌清理
queryLog = [];
const guestBoot = await bootstrapGet({
  request: new Request('https://example.test/api/bootstrap'),
  env,
});
assert.equal(guestBoot.status, 200);
const guestData = await guestBoot.json();
assert.equal(guestData.user, null);
assert.equal(guestData.announcement, '系统维护通知');
assert.equal(queryLog.length, 1, '游客 bootstrap 应仅查询 1 次公告');

const authedBoot = await bootstrapGet({
  request: new Request('https://example.test/api/bootstrap', {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  }),
  env,
});
assert.equal(authedBoot.status, 200);
const bootData = await authedBoot.json();
assert.equal(bootData.user.id, 'u20');
assert.equal(bootData.profile.school, '华南理工大学');
assert.equal(bootData.announcement, '系统维护通知');
assert.equal(bootData.states.plan.data.phase, '冲刺期');
assert.equal(bootData.states.plan.revision, 3);
assert.equal(bootData.attemptsMeta.total, 1);
assert.equal(bootData.attemptsMeta.latestAt, '2026-12-09T12:00:00Z');

const staleToken = await signSession({ uid: 'u20', phone: '13800000020', sessionVersion: 99 }, env.SESSION_SECRET);
const staleBoot = await bootstrapGet({
  request: new Request('https://example.test/api/bootstrap', {
    headers: { Authorization: `Bearer ${staleToken}` },
  }),
  env,
});
assert.equal(staleBoot.status, 200);
assert.equal((await staleBoot.json()).user, null);
assert.match(staleBoot.headers.get('Set-Cookie') || '', /Max-Age=0/);

// 5) touchActivity 传入 5 分钟内时间戳时 0 次 D1 写入
queryLog = [];
await touchActivity(env, 'u20', new Date().toISOString());
assert.equal(queryLog.length, 0, '5 分钟内活跃用户不应触发额外 D1 查询');

console.log('perf and bootstrap checks passed');
