import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { signSession } from '../functions/_lib/security.js';
import { handle, normalizeCoachReport, renderCoachPlainSummary } from '../functions/_lib/platform.js';

const ROOT = process.cwd();
const sql = new DatabaseSync(':memory:');
sql.exec("CREATE TABLE users (phone TEXT PRIMARY KEY, id TEXT NOT NULL, nickname TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, iterations INTEGER NOT NULL DEFAULT 20000, created_at TEXT NOT NULL, last_login_at TEXT, banned INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'user', session_version INTEGER NOT NULL DEFAULT 0)");
sql.prepare("INSERT INTO users (phone,id,nickname,salt,hash,iterations,created_at) VALUES (?,?,?,?,?,?,?)").run('13800138000', 'u1', '测试同学', 's', 'h', 1000, '2026-12-01T00:00:00Z');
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
const token = await signSession({ uid: 'u1', phone: '13800138000' }, env.SESSION_SECRET);

async function api(action, method = 'GET', data = null, params = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (data) headers['Content-Type'] = 'application/json';
  const req = new Request('https://example.test/api/' + action, { method, headers, ...(data ? { body: JSON.stringify(data) } : {}) });
  const res = await handle(req, env, action, params);
  return { status: res.status, body: await res.json() };
}

// 1. Seed attempt with questions
const questions = [
  { id: 'q1', subject: 'math', subjectName: '数学一', kind: '选择题', chapter: 'math-01', chapterTitle: '函数、极限与连续', topicChapter: 'math-01', topicTitle: '函数、极限与连续', kp: 'kp1', kpName: '洛必达法则', text: '求极限', answer: 'A', maxScore: 5 },
  { id: 'q2', subject: 'math', subjectName: '数学一', kind: '解答题', chapter: 'math-02', chapterTitle: '一元函数微分学', topicChapter: 'math-02', topicTitle: '一元函数微分学', kp: 'kp2', kpName: '中值定理', text: '证明题', answer: '见解析', maxScore: 10 },
];
const created = await api('attempts', 'POST', { id: 'att-coach-1', subject: 'math', mode: 'paper', questions, answers: { q1: { selected: ['B'] }, q2: { work: '步骤不完整' } } });
assert.equal(created.status, 201);
sql.prepare('INSERT OR REPLACE INTO platform_results VALUES (?,?,?,?)').run('u1', 'att-coach-1', 'q1', JSON.stringify({ status: 'graded', score: 0, maxScore: 5, level: '待提高', errorTags: ['条件未验'], missing: '未验0/0型' }));
sql.prepare('INSERT OR REPLACE INTO platform_results VALUES (?,?,?,?)').run('u1', 'att-coach-1', 'q2', JSON.stringify({ status: 'graded', score: 5, maxScore: 10, level: '中等', errorTags: ['步骤跳跃'], missing: '辅助函数构造缺说明' }));

// 2. Test truncation guard: first call returns "同学" with finish_reason="length", bumped retry succeeds!
const sampleReport = {
  verdict: {
    headline: '**中值定理步骤断层与极限条件疏漏**',
    level: '瓶颈待破',
    scoreSummary: '本套数学一 15 分中得 5 分，选择题失分在未验条件，解答题关键辅助函数缺说明。',
    topPriority: '优先补齐一元微分学辅助函数构造步骤，再练极限条件校验。'
  },
  weakClusters: [
    { group: '一元微积分', severity: 'high', lostSummary: '1题共丢5分', questions: [2, 2, 9999], pattern: '直接写结论跳步严重', fix: '默写罗尔定理三条件并逐行对齐' },
    { group: '极限与连续', severity: 'medium', lostSummary: '1题共丢5分', questions: [1], pattern: '洛必达前提条件漏检', fix: '先判定定型再用洛必达或泰勒展开' }
  ],
  errorCauses: [
    { tag: '步骤跳跃', share: '主因', questions: [2], evidence: '第2题构造辅助函数缺少端点验证', remedy: '按“构造→求导→验条件→下结论”四行模板书写' }
  ],
  actionPlan: [
    { step: 1, title: '重做第2题并默写三条件', questions: [2], detail: '重新构造 \\(F(x)\\) 并验证闭区间连续、开区间可导', duration: '约 25 分钟' },
    { step: 2, title: '回看第1题前提条件', questions: [1], detail: '复盘零比零型与泰勒阶数匹配', duration: '约 15 分钟' }
  ],
  nextWeek: {
    targetRate: '75%',
    ratios: [{ label: '薄弱考点专攻', percent: 60 }, { label: '错题复盘', percent: 30 }, { label: '新题推进', percent: 30 }],
    schedule: '周一三专攻一元微积分，周五二刷这套第1、2题。'
  },
  followUps: ['第2题构造辅助函数有什么万能套路？', '第1题怎么判断该用泰勒还是洛必达？', '这周时间紧能先练哪一部分？']
};

const fetchCalls = [];
let scenario = 'truncate_then_ok';
globalThis.fetch = async (url, init) => {
  const payload = JSON.parse(init.body);
  fetchCalls.push({ model: payload.model, max_tokens: payload.max_tokens, messages: payload.messages, response_format: payload.response_format });
  if (scenario === 'truncate_then_ok') {
    if (fetchCalls.length === 1) {
      return Response.json({ choices: [{ finish_reason: 'length', message: { content: '同学' } }] });
    }
    if (fetchCalls.length === 2) {
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(sampleReport) } }] });
    }
  } else if (scenario === 'fallback_plain') {
    if (payload.response_format) {
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'not json at all' } }] });
    }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '第一部分是总体定位：本套在极值条件与中值定理两处失分较多，当前得分率处于巩固提升区。\n\n第二部分是复盘动作：优先重做第1题与第2题，并默写完整证明条件，下周先补齐核心推导步骤再刷下一套卷。' } }] });
  } else if (scenario === 'followup') {
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '第2题可以先看结论里的 \\(f\'(\\xi)\\) 与系数关系，逆向积分求出辅助函数。' } }] });
  }
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '通用回复足够长的文本占位内容。' } }] });
};

const res1 = await api('coach', 'POST', {
  context: { source: 'attempt-analysis', attemptId: 'att-coach-1', subject: 'math', structured: true },
  messages: [{ role: 'user', content: '试卷诊断统计' }]
});
assert.equal(res1.status, 200);
assert.equal(fetchCalls.length, 2, 'Should retry with bumped max_tokens after finish_reason=length truncation');
assert.ok(fetchCalls[1].max_tokens >= 8192, 'Retry max_tokens must be bumped >= 8192');
assert.ok(res1.body.structured, 'Structured report must be returned');
assert.equal(res1.body.structured.verdict.headline, '中值定理步骤断层与极限条件疏漏', 'Markdown bold stripped by normalizer');
assert.deepEqual(res1.body.structured.weakClusters[0].questions, [2], 'Duplicate & out-of-range question numbers filtered');
assert.equal(res1.body.structured.nextWeek.ratios.reduce((s, r) => s + r.percent, 0), 100, 'Ratios normalized to sum 100');

// Verify attempt persistence & summary stripping
const attFull = await api('attempt', 'GET', null, { id: 'att-coach-1' });
assert.equal(attFull.status, 200);
assert.ok(attFull.body.attempt.coachAnalysis && attFull.body.attempt.coachAnalysis.structured, 'GET /api/attempts/:id persists coachAnalysis');
const attSummary = await api('attempts', 'GET', null);
// Handle summary URL query check directly via raw handle
const sumRes = await handle(new Request('https://example.test/api/attempts?summary=1', { headers: { Authorization: `Bearer ${token}` } }), env, 'attempts', {});
const sumJson = await sumRes.json();
assert.equal(sumJson.attempts[0].coachAnalysis, undefined, 'GET /api/attempts?summary=1 must strip coachAnalysis');

// 3. Follow-up multi-turn preserves actual conversation turns
scenario = 'followup';
fetchCalls.length = 0;
const followRes = await api('coach', 'POST', {
  conversationId: res1.body.conversationId,
  context: { source: 'attempt-analysis', attemptId: 'att-coach-1', subject: 'math', structured: false },
  messages: [{ role: 'user', content: '第2题辅助函数怎么凑？' }]
});
assert.equal(followRes.status, 200, JSON.stringify(followRes.body));
assert.equal(fetchCalls.length, 1);
assert.ok(fetchCalls[0].messages.length >= 4, 'Follow-up sends system + initial data + assistant summary + user follow-up turns cleanly');
assert.ok(!fetchCalls[0].messages.some(m => m.role === 'user' && m.content.startsWith('{"context":')), 'Follow-up should pass clean message turns instead of JSON-wrapped string');

// 4. Graceful plain-text fallback when structured JSON parse fails
scenario = 'fallback_plain';
const fbRes = await api('coach', 'POST', {
  context: { source: 'paper-analytics', subject: 'math', structured: true },
  messages: [{ role: 'user', content: '多套统计' }]
});
assert.equal(fbRes.status, 200);
assert.equal(fbRes.body.structured, null);
assert.ok(fbRes.body.reply.includes('总体定位'), 'Fallback plain-text reply preserved cleanly');

// 5. Frontend AtlasCoachReport VM DOM rendering & XSS check
const coachReportSrc = fs.readFileSync(path.join(ROOT, 'assets/coach-report.js'), 'utf8');
const jumped = [];
function makeEl() {
  return {
    hidden: true,
    _html: '',
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener() {}
  };
}
const vmBox = makeEl();
const crSandbox = {
  window: {},
  localStorage: { getItem: () => null, setItem: () => {} },
  navigator: {},
  document: { createElement: () => makeEl(), body: { appendChild: () => {} } }
};
crSandbox.window.window = crSandbox.window;
vm.runInNewContext(coachReportSrc, crSandbox);
const xssReport = normalizeCoachReport({
  ...sampleReport,
  verdict: { ...sampleReport.verdict, headline: '<script>alert(1)</script>中值定理重点突破' }
});
crSandbox.window.AtlasCoachReport.render(vmBox, { structured: xssReport, reply: renderCoachPlainSummary(xssReport), conversationId: 'c1', updatedAt: Date.now() }, {
  checklistKey: 'test-chk',
  onJumpQuestion: q => jumped.push(q),
});
assert.ok(!vmBox.innerHTML.includes('<script>alert(1)</script>'), 'XSS script tags must be escaped');
assert.ok(vmBox.innerHTML.includes('data-cr-jump="2"'), 'Structured report renders clickable question jump pill for 第2题');
assert.ok(vmBox.innerHTML.includes('cr-ratiobar'), 'Structured report renders next-week ratio bar');
assert.ok(vmBox.innerHTML.includes('cr-chat'), 'Structured report renders follow-up chat section');

console.log('coach-upgrade tests: ALL PASSED');
