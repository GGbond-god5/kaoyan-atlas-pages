// 学情分析页重构（交互图表、做题页式套卷复盘、内联六维雷达图与专业看图灯箱）回归检查
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();

// 1. analytics.html 脚本标签均衡与版本检查
const html = fs.readFileSync(path.join(ROOT, 'analytics.html'), 'utf8');
assert.ok(!html.includes('</script></script>'), 'analytics.html contains stray duplicate closing script tag');
assert.ok(html.includes('assets/analytics.css?v=16'), 'analytics.html missing updated analytics.css?v=16');
assert.ok(html.includes('assets/assessment.js?v=11'), 'analytics.html missing updated assessment.js?v=11');
assert.ok(html.includes('assets/coach-report.js?v=1'), 'analytics.html missing coach-report.js?v=1');
assert.ok(html.includes('assets/analytics.js?v=24'), 'analytics.html missing updated analytics.js?v=24');
assert.ok(html.includes('id="chartGrid"') && html.includes('id="insightGrid"'), 'analytics.html missing chartGrid/insightGrid containers');

// 2. analytics.css 关键工作台与左对齐样式检查
const css = fs.readFileSync(path.join(ROOT, 'assets/analytics.css'), 'utf8');
for (const sel of ['.amain', '.pr-grid', '.pr-sheet', '.pr-paper', '.pr-photos', '.lb-modal', '.am-card', '.chart-tip']) {
  assert.ok(css.includes(sel), `assets/analytics.css missing ${sel}`);
}
assert.ok(/\.ad-sec\s+\.katex-display\s*>\s*\.katex[\s\S]*?text-align\s*:\s*left/.test(css),
  'assets/analytics.css missing .ad-sec .katex-display > .katex left alignment');

// 3. analytics.js 核心纯函数（多行公式保护、括号选项解析、英语自然段、平滑折线）
const analyticsSrc = fs.readFileSync(path.join(ROOT, 'assets/analytics.js'), 'utf8');
const helperMatch = analyticsSrc.match(/var esc = function[\s\S]*?function passageHTML[\s\S]*?\n  \}/);
const pathMatch = analyticsSrc.match(/function smoothPath\(pts\)[\s\S]*?\n  \}/);
assert.ok(helperMatch && pathMatch, 'assets/analytics.js missing core formatting/chart helpers');

const sandbox = { window: {} };
vm.runInNewContext(`${helperMatch[0]}\n${pathMatch[0]}\nthis.__api = { fmt: fmt, parseQuestionParts: parseQuestionParts, passageHTML: passageHTML, smoothPath: smoothPath };`, sandbox);
const api = sandbox.__api;

const mathSample = '**解** 由题意：\n\\[\\begin{aligned}\na &= 1 \\\\\n&= 2\n\\end{aligned}\\]';
const mathOut = api.fmt(mathSample);
assert.ok(mathOut.includes('<strong>解</strong> 由题意：<br>\\[\\begin{aligned}\na &amp;= 1 \\\\\n&amp;= 2\n\\end{aligned}\\]'),
  `Unexpected analytics fmt output: ${mathOut}`);

const optsA = api.parseQuestionParts('设截面弯矩为（ ）。\n（A）M\n(B) 2M\nC. 3M\nD．4M');
assert.deepEqual(Array.from(optsA.opts, o => o.l), ['A', 'B', 'C', 'D']);
assert.equal(optsA.stem.length, 1);

const pHtml = api.passageHTML('Text 1\n\nParagraph one.\n\n- 6 -\n\nParagraph two.', false, true);
assert.ok(!pHtml.includes('- 6 -'), 'passageHTML must drop PDF page footer lines');
assert.ok(pHtml.includes('<p class="eng-para"><span class="p-idx" aria-hidden="true">1</span>Paragraph one.</p>'),
  `Unexpected English paragraph HTML: ${pHtml}`);

const curve = api.smoothPath([[10, 100], [100, 60], [190, 80]]);
assert.ok(curve.startsWith('M10.0,100.0 C') && curve.includes('190.0,80.0'), `Unexpected SVG smoothPath: ${curve}`);

// 4. assessment.js 内联学科雷达渲染测试
const saSrc = fs.readFileSync(path.join(ROOT, 'assets/subject-analytics.js'), 'utf8');
const asSrc = fs.readFileSync(path.join(ROOT, 'assets/assessment.js'), 'utf8');
const fakeDoc = { querySelector: () => null, head: { appendChild: () => {} }, body: { appendChild: () => {} } };
const asSandbox = { window: {}, document: fakeDoc };
asSandbox.window.window = asSandbox.window;
vm.runInNewContext(saSrc + '\n' + asSrc, asSandbox);
const fakeHost = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
const sampleQs = [
  { id: 'm1', subject: 'math', chapter: 'math-01', kind: '选择题' },
  { id: 'm2', subject: 'math', chapter: 'math-02', kind: '计算题' },
  { id: 'm3', subject: 'math', chapter: 'math-05', kind: '计算题' },
  { id: 'm4', subject: 'math', chapter: 'math-09', kind: '填空题' },
];
const sampleRes = {
  m1: { status: 'graded', score: 5, maxScore: 5 },
  m2: { status: 'graded', score: 8, maxScore: 10 },
  m3: { status: 'graded', score: 6, maxScore: 10 },
  m4: { status: 'graded', score: 5, maxScore: 5 },
};
asSandbox.window.AtlasAssessment.renderMastery(fakeHost, sampleQs, sampleRes, { subjectAnalytics: true, subject: 'math', inline: true });
assert.ok(fakeHost.innerHTML.includes('class="am-card"'), 'inline mastery must render .am-card');
assert.ok(fakeHost.innerHTML.includes('<radialGradient') && fakeHost.innerHTML.includes('<polygon'), 'inline mastery radar SVG must include gradient and polygon');
assert.ok(fakeHost.innerHTML.includes('极限与连续') && fakeHost.innerHTML.includes('80%'), 'inline mastery radar must include dimension percentages');
assert.ok(analyticsSrc.includes("window.AtlasMarks.wire(actBox)"), 'analytics.js must wire freshly rendered .ad-actions per question');

console.log('analytics UI & interactive mastery tests passed');
