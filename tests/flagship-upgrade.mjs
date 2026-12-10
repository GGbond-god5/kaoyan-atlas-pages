// 旗舰升级回归测试：去除邀请码、刷题3模式与学科强区分、首页粒子引擎与学习舱、管理控制台与内测码中心
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { signSession } from '../functions/_lib/security.js';
import { onRequestGet as adminGet, onRequestPost as adminPost } from '../functions/api/admin/index.js';

const ROOT = process.cwd();

// 1. 去除邀请码检查
const regHtml = fs.readFileSync(path.join(ROOT, 'register.html'), 'utf8');
const regJs = fs.readFileSync(path.join(ROOT, 'functions/api/auth/register.js'), 'utf8');
const admHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
assert.ok(!regHtml.includes('id="invite"') && !regHtml.includes('邀请码'), 'register.html should remove invite field');
assert.ok(!regJs.includes('INVITE_REQUIRED') && !regJs.includes('getInvite'), 'register.js should not gate registration on invites');
assert.ok(!admHtml.includes('id="invForm"') && !admHtml.includes('邀请码'), 'admin.html should remove invite section');

// 2. 刷题页精简 3 模式 + 学科卡片 + 学科专属区分
const pracHtml = fs.readFileSync(path.join(ROOT, 'practice.html'), 'utf8');
const pracJs = fs.readFileSync(path.join(ROOT, 'assets/practice.js'), 'utf8');
const pracCss = fs.readFileSync(path.join(ROOT, 'assets/practice.css'), 'utf8');
assert.ok(pracHtml.includes('id="subjectCards"') && pracHtml.includes('id="subjectBanner"'), 'practice.html missing subject cards/banner');
assert.ok(pracHtml.includes('id="fKindPills"') && pracHtml.includes('id="paperExamSwitch"'), 'practice.html missing kind pills or paper exam switch');
assert.ok(pracHtml.includes('data-mode="knowledge"') && pracHtml.includes('data-mode="paper"') && pracHtml.includes('data-mode="ability"'),
  'practice.html must retain knowledge/paper/ability modes');
assert.ok(!pracHtml.includes('<button data-mode="exampaper">'), 'exampaper should be unified inside paper rule toggle');
assert.ok(pracJs.includes('SUBJECT_META') && pracJs.includes('kindMatches') && pracJs.includes('state.kindFilter'),
  'practice.js missing SUBJECT_META or kindFilter');
assert.ok(pracCss.includes('.subj-cards') && pracCss.includes('.subj-banner'), 'practice.css missing subject card/banner styles');

// 3. 首页粒子引擎、.btn CSS 语法修复与统合学习舱
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const atlasCss = fs.readFileSync(path.join(ROOT, 'assets/atlas.css'), 'utf8');
const particlesSrc = fs.readFileSync(path.join(ROOT, 'assets/atlas-particles.js'), 'utf8');
assert.ok(idxHtml.includes('remotion/atlas-player.js') && !idxHtml.includes('assets/atlas-particles.js'),
  'index.html should load the original remotion atlas-player.js (particle engine reverted)');
assert.ok(idxHtml.includes('data-rtab="plan"') && idxHtml.includes('data-rtab="daily"'),
  'index.html missing unified #atlasRail segmented tabs');
const btnBlock = atlasCss.match(/\.btn\s*\{[\s\S]*?\n\}/);
assert.ok(btnBlock && !btnBlock[0].includes('@keyframes'), 'atlas.css .btn block must not wrap @keyframes');

// 沙箱执行粒子引擎初始化与 setAccent/pulse
const noop = () => {};
const fakeCtx = {
  setTransform: noop, clearRect: noop, beginPath: noop, arc: noop, fill: noop, stroke: noop, moveTo: noop, lineTo: noop,
  createRadialGradient: () => ({ addColorStop: noop }),
};
const fakeCanvas = { style: {}, width: 0, height: 0, getContext: () => fakeCtx };
const fakeStage = { addEventListener: noop };
const fakeHost = {
  innerHTML: '',
  appendChild: noop,
  getBoundingClientRect: () => ({ width: 1280, height: 720, left: 0, top: 0 }),
};
const pWindow = {
  devicePixelRatio: 1,
  innerWidth: 1280,
  innerHeight: 720,
  matchMedia: () => ({ matches: true }),
  requestAnimationFrame: () => 1,
  addEventListener: noop,
};
const pSandbox = {
  window: pWindow,
  document: {
    hidden: false,
    documentElement: { classList: { contains: () => false } },
    body: { classList: { contains: () => false } },
    getElementById: (id) => (id === 'atlasField' ? fakeHost : id === 'stage' ? fakeStage : null),
    createElement: (tag) => (tag === 'canvas' ? fakeCanvas : {}),
    addEventListener: noop,
  },
  Math,
  Date,
};
pSandbox.window.window = pSandbox.window;
vm.runInNewContext(particlesSrc, pSandbox);
assert.equal(typeof pSandbox.window.AtlasParticles?.setAccent, 'function');
assert.equal(typeof pSandbox.window.AtlasParticles?.pulse, 'function');
pSandbox.window.AtlasParticles.setAccent('#A8342A');
pSandbox.window.AtlasParticles.pulse(300, 220);

// 4. 管理后台增强（stats 指标 + betaCodes.deleteMany 批量清理未用码并保护已兑换码）
const sql = new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE users (
  phone TEXT PRIMARY KEY, id TEXT NOT NULL, nickname TEXT NOT NULL, salt TEXT NOT NULL,
  hash TEXT NOT NULL, iterations INTEGER NOT NULL DEFAULT 20000, created_at TEXT NOT NULL,
  last_login_at TEXT, last_active_at TEXT, banned INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'user', edition TEXT NOT NULL DEFAULT 'normal', session_version INTEGER NOT NULL DEFAULT 0
)`);
sql.exec(`CREATE TABLE platform_beta_codes (code TEXT PRIMARY KEY, note TEXT NOT NULL DEFAULT '', used_by TEXT, used_at TEXT, created_at TEXT NOT NULL)`);
sql.exec(`CREATE TABLE platform_attempts (uid TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(uid,id))`);

const now = new Date().toISOString();
sql.prepare('INSERT INTO users (phone,id,nickname,salt,hash,iterations,created_at,last_active_at,role,edition) VALUES (?,?,?,?,?,?,?,?,?,?)')
  .run('13800000009', 'admin1', '站长', 's', 'h', 1000, now, now, 'admin', 'beta');
sql.prepare('INSERT INTO users (phone,id,nickname,salt,hash,iterations,created_at,last_active_at,edition) VALUES (?,?,?,?,?,?,?,?,?)')
  .run('13800000001', 'u1', '同学1', 's', 'h', 1000, now, now, 'beta');
sql.prepare('INSERT INTO platform_beta_codes VALUES (?,?,?,?,?)').run('ATLAS-AAAAAA-AAAAAA', '测试', null, null, now);
sql.prepare('INSERT INTO platform_beta_codes VALUES (?,?,?,?,?)').run('ATLAS-BBBBBB-BBBBBB', '测试', null, null, now);
sql.prepare('INSERT INTO platform_beta_codes VALUES (?,?,?,?,?)').run('ATLAS-CCCCCC-CCCCCC', '已用', '13800000001', now, now);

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
const env = { DB: db, SESSION_SECRET: 'test-only-secret' };
const adminToken = await signSession({ uid: 'admin1', phone: '13800000009', sessionVersion: 0 }, env.SESSION_SECRET);

const stRes = await adminGet({
  request: new Request('https://example.test/api/admin?action=stats', { headers: { Authorization: `Bearer ${adminToken}` } }),
  env,
});
const stJson = await stRes.json();
assert.equal(stRes.status, 200);
assert.equal(stJson.stats.betaUsers, 2);
assert.equal(stJson.stats.activeToday, 2);
assert.equal(stJson.stats.betaCodesUnused, 2);

const delRes = await adminPost({
  request: new Request('https://example.test/api/admin', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'betaCodes.deleteMany', codes: ['ATLAS-AAAAAA-AAAAAA', 'ATLAS-BBBBBB-BBBBBB', 'ATLAS-CCCCCC-CCCCCC'] }),
  }),
  env,
});
const delJson = await delRes.json();
assert.equal(delRes.status, 200);
assert.equal(delJson.deletedCount, 2, 'Should delete only the 2 unused beta codes');
assert.ok(sql.prepare('SELECT code FROM platform_beta_codes WHERE code=?').get('ATLAS-CCCCCC-CCCCCC'), 'Redeemed code must be protected');

console.log('flagship upgrade checks passed');
