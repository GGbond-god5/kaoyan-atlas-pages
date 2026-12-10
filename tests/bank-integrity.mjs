// 题库渲染完整性、选项规范、英语自然段划分、竖式叠式公式与填空 Unicode 判分专项检查
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { matchFillBlank } from '../functions/_lib/grading.js';

const ROOT = process.cwd();
const katexSandbox = { module: { exports: {} }, exports: {}, self: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets/katex/katex.min.js'), 'utf8'), katexSandbox);
const katex = katexSandbox.module.exports;

const walk = (dir, out = []) => {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.json')) out.push(p);
  }
  return out;
};

const BARE_TEX = /\\(?:frac|dfrac|tfrac|sqrt|int|sum|lim|infty|pi|alpha|beta|gamma|sigma|tau|theta|lambda|mu|partial|cdot|times|le|ge|ne|approx|to|rightarrow|mathrm|mathbf|left|right)\b/;
const OBJ_KINDS = new Set(['选择题', '单选题', '多选题', '完形', '阅读', '新题型']);
const OPT_RE = /^(?:([A-H])[.．、]|[（(]\s*([A-H])\s*[）)])\s*(.*)$/;

let katexFormulas = 0;
let alignedCount = 0;
let dfracCount = 0;
let engReadingArticles = 0;
const seenPassages = new Set();

const allItems = [];
for (const f of walk(path.join(ROOT, 'src/bank'))) {
  if (f.endsWith('import-list.json')) continue;
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const q of d.items || []) allItems.push({ file: path.basename(f), q });
}

for (const { file, q } of allItems) {
  // 1) 公式闭合、无裸露命令、无多余定界符、KaTeX 可渲染
  const fields = [['text', q.text], ['passage', q.passage], ['answer', q.answer], ...(q.steps || []).map((s, i) => ['step' + i, s])];
  for (const [fld, val] of fields) {
    if (typeof val !== 'string' || !val) continue;
    let i = 0;
    while (i < val.length - 1) {
      const two = val.substr(i, 2);
      if (two === '\\(' || two === '\\[') {
        const close = two === '\\(' ? '\\)' : '\\]';
        const j = val.indexOf(close, i + 2);
        assert.ok(j > i, `${file} ${q.id} ${fld} 公式未闭合`);
        katexFormulas++;
        const tex = val.slice(i + 2, j);
        katex.renderToString(tex, { throwOnError: true, displayMode: two === '\\[' });
        if (fld.startsWith('step')) {
          if (tex.includes('\\begin{aligned}')) alignedCount++;
          if (tex.includes('\\dfrac')) dfracCount++;
        }
        i = j + 2;
      } else i++;
    }
    const stripped = val.replace(/\\\([\s\S]*?\\\)/g, '').replace(/\\\[[\s\S]*?\\\]/g, '');
    assert.ok(!BARE_TEX.test(stripped), `${file} ${q.id} ${fld} 含裸露 LaTeX: ${stripped.slice(0, 60)}`);
    assert.ok(!/\\\(|\\\)|\\\[|\\\]/.test(stripped), `${file} ${q.id} ${fld} 含多余定界符: ${stripped.slice(0, 60)}`);
    if (fld.startsWith('step')) {
      assert.ok(!/^\*\*\s+/.test(val), `${file} ${q.id} ${fld} 含多余前导 ** 标记: ${val.slice(0, 40)}`);
    }
  }

  // 2) 选择题与新题型选项完整（含 A. 与 （A） 格式）
  if (OBJ_KINDS.has(q.kind)) {
    const opts = String(q.text || '')
      .split('\n')
      .map((ln) => OPT_RE.exec(ln.trim()))
      .filter(Boolean)
      .map((m) => m[1] || m[2]);
    if (opts.length > 0 && q.kind !== '新题型') {
      assert.ok(opts.length >= 4, `${file} ${q.id} 解析出选项少于 4 项 (${opts.join('')})`);
    }
    if (opts.length > 0 && q.answer) {
      const m = String(q.answer).trim().match(/^(?:答案\s*[：:]\s*)?[（(\[【]?([A-H]{1,4})(?:[）)\]】]|$)/);
      if (m) {
        for (const ch of m[1]) {
          assert.ok(opts.includes(ch), `${file} ${q.id} 答案选项 ${ch} 未在题目选项 (${opts.join('')}) 中出现`);
        }
      }
    }
  }

  // 3) 英语阅读自然段完整性与页脚清理
  if ((q.subject === 'english' || q.subject === 'english2') && q.passage) {
    assert.ok(!/(?:^|\n)\s*-\s*\d+\s*-\s*(?:\n|$)/.test(q.passage), `${file} ${q.id} 残留 PDF 页脚行`);
    if (q.kind === '阅读') {
      const key = `${q.subject}|${q.passage.slice(0, 50)}`;
      if (!seenPassages.has(key)) {
        seenPassages.add(key);
        engReadingArticles++;
        const paras = q.passage
          .split(/\n\s*\n/)
          .map((s) => s.trim())
          .filter((p) => p && !/^Text\s+\d+$/i.test(p));
        assert.ok(paras.length >= 3, `${file} ${q.id} 英语阅读正文自然段过少 (${paras.length})`);
        const maxLen = Math.max(...paras.map((p) => p.length));
        assert.ok(maxLen < 1400, `${file} ${q.id} 存在未分段的超长段落 (${maxLen} 字符)`);
      }
    }
  }
}

// 4) 填空题 Unicode 数学/希腊符号与 LaTeX 等价判分
assert.equal(matchFillBlank('\\((-\\infty,+\\infty)\\)', '(-∞,+∞)'), true);
assert.equal(matchFillBlank('\\(\\pm 2\\)', '±2'), true);
assert.equal(matchFillBlank('\\(\\sqrt{2}\\)', '√2'), true);
assert.equal(matchFillBlank('\\(\\dfrac{\\pi}{4}\\)', 'π/4'), true);
assert.equal(matchFillBlank('\\(\\sigma\\)', 'σ'), true);
assert.equal(matchFillBlank('\\(\\alpha + \\beta\\)', 'α+β'), true);

assert.ok(katexFormulas > 80000, `Expected >80000 KaTeX formulas, got ${katexFormulas}`);
assert.ok(alignedCount > 3000, `Expected >3000 aligned stacked blocks, got ${alignedCount}`);
assert.ok(dfracCount > 5000, `Expected >5000 dfrac steps, got ${dfracCount}`);
assert.ok(engReadingArticles >= 130, `Expected >=130 English reading articles, got ${engReadingArticles}`);

// 5) 前端多行公式保护、左对齐样式与错题本括号选项检查
const practiceSrc = fs.readFileSync(path.join(ROOT, 'assets/practice.js'), 'utf8');
const fmtMatch = practiceSrc.match(/const esc = [\s\S]*?const inline = s => fmtText\(s, false\);/);
assert.ok(fmtMatch, 'assets/practice.js missing fmtText/fmt helpers');
const fmtSandbox = {};
vm.runInNewContext(`${fmtMatch[0]}; this.__fmt = fmt; this.__inline = inline;`, fmtSandbox);
const multiSample = '**解** 由题意：\n\\[\\begin{aligned}\na &= 1 \\\\\n&= 2\n\\end{aligned}\\]\n见（**）及 \\(r_3^{**}\\)。';
const renderedSample = fmtSandbox.__fmt(multiSample);
assert.ok(renderedSample.includes('<strong>解</strong> 由题意：<br>\\[\\begin{aligned}\na &amp;= 1 \\\\\n&amp;= 2\n\\end{aligned}\\]<br>见（**）及 \\(r_3^{**}\\)。'),
  `Unexpected fmt output: ${renderedSample}`);

for (const cssRel of ['assets/practice.css', 'assets/analytics.css', 'assets/wrongbook.css']) {
  const css = fs.readFileSync(path.join(ROOT, cssRel), 'utf8');
  assert.ok(/\.katex-display\s*>\s*\.katex[\s\S]*?text-align\s*:\s*left/.test(css),
    `${cssRel} missing .katex-display > .katex left alignment rule`);
}

console.log(`bank integrity passed (formulas=${katexFormulas}, aligned=${alignedCount}, dfrac=${dfracCount}, readings=${engReadingArticles})`);
