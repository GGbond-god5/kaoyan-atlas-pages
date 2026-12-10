// 考研科目大观 · 分层多模态智能批改引擎 v3.0
// 架构：Tier 0 确定性客观与数学填空等价快判 -> Tier 1 题目上下文辅助视觉转写与草图提取
//       -> Tier 2 学科/试卷结构预处理 + 专属细则评分 -> Tier 3 得分点/总分自洽校验与六维规范化

import { questionScore } from './scoring.js';
import { gradeSystemFor, TRANSCRIBE_SYSTEM } from './prompts.js';
import {
  getCanonicalDimensions,
  getErrorTagsForSubject,
  isObjectiveKind,
  selectGradeTier,
} from './subjects.js';

export const GRADING_VERSION = '3.0';
export const PROMPT_VERSION = '2026-12-10';

export const MAX_ANSWER_IMAGES = 6;
export const MAX_INLINE_IMAGE_CHARS = 19600000;

const SUBJECT_NAMES = {
  math: '数学一',
  math2: '数学二',
  math3: '数学三',
  english: '英语一',
  english2: '英语二',
  mechanics: '807 材料力学',
  politics: '政治',
};

const CHOICE_KINDS = new Set([
  '选择题', '单选题', '多选题', '单项选择题', '多项选择题',
  '完形', '完形填空', '阅读', '阅读理解', '新题型',
]);

const str = (x) => (typeof x === 'string' ? x : '');
const roundHalf = (n) => Math.round(n * 2) / 2;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function validImage(s) {
  return !s || (typeof s === 'string' && s.length <= 9800000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s));
}

export function answerImages(a) {
  if (!a || typeof a !== 'object') return [];
  if (Array.isArray(a.images)) {
    const list = a.images.filter((s) => typeof s === 'string' && s);
    if (list.length) return list.slice(0, MAX_ANSWER_IMAGES);
  }
  return typeof a.image === 'string' && a.image ? [a.image] : [];
}

export function validImages(a) {
  if (a === undefined || a === null) return true;
  if (!Array.isArray(a) || a.length > MAX_ANSWER_IMAGES) return false;
  let total = 0;
  for (const s of a) {
    if (!s || !validImage(s)) return false;
    total += s.length;
    if (total > MAX_INLINE_IMAGE_CHARS) return false;
  }
  return true;
}

export function parseOptionLetters(value, { allowPrefix = false } = {}) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  if (/^[A-H](?:[A-H,，、\s]*[A-H])?$/i.test(trimmed)) {
    return [...new Set(trimmed.toUpperCase().replace(/[^A-H]/g, '').split(''))].sort().join('');
  }
  if (!allowPrefix) return null;
  // 匹配 "（D）由卡氏定理…" / "(B) ..." / "答案：AC。" / "D。..." 等参考答案前缀格式
  const m = trimmed.match(/^(?:答案\s*[：:]\s*)?[（(\[【]?\s*([A-H](?:[\s,，、]*[A-H])*)\s*(?:[）)\]】.:：。、]|\s*$)/i);
  if (!m) return null;
  // 若无括号或标点而以单字母+空格+英文单词开头（如 "A person..."），排除误判
  if (/^[A-H]\s+[a-z]{2,}/i.test(trimmed) && !/^(?:答案|[（(\[【])/.test(trimmed)) return null;
  const letters = m[1].toUpperCase().replace(/[^A-H]/g, '');
  if (!letters) return null;
  return [...new Set(letters.split(''))].sort().join('');
}

// ---------- Tier 0: 数学 / 力学填空题表达式标准化与纯算术安全求值 ----------

function stripOuterMath(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/[。．.;；]+$/g, '').trim();
  // 连续去掉包裹的 \(...\) / \[...\] / $$...$$ / $...$
  for (let i = 0; i < 3; i++) {
    const prev = s;
    if ((s.startsWith('\\(') && s.endsWith('\\)')) || (s.startsWith('\\[') && s.endsWith('\\]'))) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('$$') && s.endsWith('$$') && s.length >= 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('$') && s.endsWith('$') && s.length >= 2) {
      s = s.slice(1, -1).trim();
    }
    if (s === prev) break;
  }
  return s;
}

function replaceLatexFracAndSqrt(expr) {
  let s = expr;
  // 展开简写 \frac23 -> \frac{2}{3}，\sqrt2 -> \sqrt{2}
  s = s.replace(/\\frac\s*([0-9a-zA-Z])\s*([0-9a-zA-Z])/g, '\\frac{$1}{$2}');
  s = s.replace(/\\sqrt\s*([0-9a-zA-Z])/g, '\\sqrt{$1}');

  const readBraced = (strVal, idx) => {
    while (idx < strVal.length && /\s/.test(strVal[idx])) idx++;
    if (strVal[idx] !== '{') return null;
    let depth = 0;
    const start = idx + 1;
    for (let i = idx; i < strVal.length; i++) {
      if (strVal[i] === '{') depth++;
      else if (strVal[i] === '}') {
        depth--;
        if (depth === 0) return { content: strVal.slice(start, i), end: i + 1 };
      }
    }
    return null;
  };

  for (let guard = 0; guard < 16; guard++) {
    const idx = s.indexOf('\\frac');
    if (idx < 0) break;
    const a = readBraced(s, idx + 5);
    if (!a) break;
    const b = readBraced(s, a.end);
    if (!b) break;
    s = `${s.slice(0, idx)}((${a.content})/(${b.content}))${s.slice(b.end)}`;
  }
  for (let guard = 0; guard < 16; guard++) {
    const idx = s.indexOf('\\sqrt');
    if (idx < 0) break;
    let cursor = idx + 5;
    while (cursor < s.length && /\s/.test(s[cursor])) cursor++;
    let nth = null;
    if (s[cursor] === '[') {
      const closeBracket = s.indexOf(']', cursor + 1);
      if (closeBracket > cursor + 1) {
        nth = s.slice(cursor + 1, closeBracket).trim();
        cursor = closeBracket + 1;
      }
    }
    const a = readBraced(s, cursor);
    if (!a) break;
    const rep = nth && nth !== '2' ? `((${a.content})^(1/(${nth})))` : `sqrt(${a.content})`;
    s = s.slice(0, idx) + rep + s.slice(a.end);
  }
  return s;
}

const UNICODE_MATH_MAP = [
  [/∞/g, '\\infty'],
  [/±/g, '\\pm'],
  [/≤/g, '\\le'],
  [/≥/g, '\\ge'],
  [/≠/g, '\\ne'],
  [/≈/g, '\\approx'],
  [/→/g, '\\to'],
  [/√\s*\(([^)]+)\)/g, '\\sqrt{$1}'],
  [/√\s*([0-9a-zA-Z]+)/g, '\\sqrt{$1}'],
  [/°/g, '^{\\circ}'],
  [/α/g, '\\alpha'],
  [/β/g, '\\beta'],
  [/γ/g, '\\gamma'],
  [/δ/g, '\\delta'],
  [/ε/g, '\\varepsilon'],
  [/θ/g, '\\theta'],
  [/λ/g, '\\lambda'],
  [/μ/g, '\\mu'],
  [/ρ/g, '\\rho'],
  [/σ/g, '\\sigma'],
  [/τ/g, '\\tau'],
  [/φ/g, '\\varphi'],
  [/ω/g, '\\omega'],
  [/Δ/g, '\\Delta'],
  [/Ω/g, '\\Omega'],
];

export function canonicalizeMathExpr(raw) {
  let s = stripOuterMath(raw);
  if (!s) return '';
  for (const [re, rep] of UNICODE_MATH_MAP) s = s.replace(re, rep);
  s = s
    .replace(/\\dfrac/g, '\\frac')
    .replace(/\\tfrac/g, '\\frac')
    .replace(/\\operatorname\{([^}]*)\}/g, '$1')
    .replace(/\\mathrm\{([^}]*)\}/g, '$1')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\left\s*/g, '')
    .replace(/\\right\s*/g, '')
    .replace(/\\[,;:!]/g, '')
    .replace(/\\times|\\cdot/g, '*')
    .replace(/\\div/g, '/')
    .replace(/\\pi\b/g, 'pi')
    .replace(/π/g, 'pi')
    .replace(/×|·/g, '*')
    .replace(/÷/g, '/')
    .replace(/−|–|—/g, '-')
    .replace(/＋/g, '+')
    .replace(/＝/g, '=')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',');
  s = replaceLatexFracAndSqrt(s);
  s = s.replace(/\s+/g, '');
  return s;
}

// 递归下降纯算术求值器（禁止 eval/Function），仅支持数字、+ - * / ^ ()、pi、e、sqrt()
export function evalPureArithmetic(expr) {
  const s = canonicalizeMathExpr(expr)
    .replace(/\{/g, '(')
    .replace(/\}/g, ')');
  if (!s || /[^0-9a-zA-Z+\-*/^().]/.test(s)) return null;

  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const num = Number(s.slice(i, j));
      if (!Number.isFinite(num)) return null;
      tokens.push({ t: 'num', v: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-zA-Z]/.test(s[j])) j++;
      const word = s.slice(i, j);
      if (word === 'pi') tokens.push({ t: 'num', v: Math.PI });
      else if (word === 'e') tokens.push({ t: 'num', v: Math.E });
      else if (word === 'sqrt') tokens.push({ t: 'fn', v: 'sqrt' });
      else return null; // 含未知字母/变量（如 x, y, ln），交由 AI 符号等价判分
      i = j;
      continue;
    }
    if ('+-*/^()'.includes(ch)) {
      tokens.push({ t: 'op', v: ch });
      i++;
      continue;
    }
    return null;
  }

  // 补齐隐式乘法，如 4*pi, 2*(3), (2)*(3), 2*sqrt(2)
  const expanded = [];
  const endsAtom = (tk) => tk && (tk.t === 'num' || (tk.t === 'op' && tk.v === ')'));
  const startsAtom = (tk) => tk && (tk.t === 'num' || tk.t === 'fn' || (tk.t === 'op' && tk.v === '('));
  for (const tk of tokens) {
    if (expanded.length && endsAtom(expanded[expanded.length - 1]) && startsAtom(tk)) {
      expanded.push({ t: 'op', v: '*' });
    }
    expanded.push(tk);
  }

  let pos = 0;
  const peek = () => expanded[pos] || null;
  const consume = () => expanded[pos++];

  function parseExpr() {
    let val = parseTerm();
    if (val === null) return null;
    while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = consume().v;
      const rhs = parseTerm();
      if (rhs === null) return null;
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseTerm() {
    let val = parsePower();
    if (val === null) return null;
    while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) {
      const op = consume().v;
      const rhs = parsePower();
      if (rhs === null) return null;
      if (op === '/' && rhs === 0) return null;
      val = op === '*' ? val * rhs : val / rhs;
    }
    return val;
  }

  function parsePower() {
    const base = parseUnary();
    if (base === null) return null;
    if (peek()?.t === 'op' && peek().v === '^') {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      const res = Math.pow(base, exp);
      return Number.isFinite(res) ? res : null;
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = consume().v;
      const v = parseUnary();
      return v === null ? null : (op === '-' ? -v : v);
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tk = peek();
    if (!tk) return null;
    if (tk.t === 'num') { consume(); return tk.v; }
    if (tk.t === 'fn' && tk.v === 'sqrt') {
      consume();
      if (peek()?.t !== 'op' || peek().v !== '(') return null;
      consume();
      const inner = parseExpr();
      if (inner === null || inner < 0 || peek()?.t !== 'op' || peek().v !== ')') return null;
      consume();
      return Math.sqrt(inner);
    }
    if (tk.t === 'op' && tk.v === '(') {
      consume();
      const inner = parseExpr();
      if (inner === null || peek()?.t !== 'op' || peek().v !== ')') return null;
      consume();
      return inner;
    }
    return null;
  }

  const out = parseExpr();
  if (out === null || pos !== expanded.length || !Number.isFinite(out)) return null;
  return out;
}

export function matchFillBlank(expected, work) {
  const eRaw = String(expected || '').trim();
  const wRaw = String(work || '').trim();
  if (!eRaw || !wRaw) return false;
  const ce = canonicalizeMathExpr(eRaw);
  const cw = canonicalizeMathExpr(wRaw);
  if (!ce || !cw) return false;
  if (ce === cw) return true;
  const ve = evalPureArithmetic(ce);
  const vw = evalPureArithmetic(cw);
  if (ve !== null && vw !== null) {
    const tol = Math.max(1e-12, Math.abs(ve) * 1e-9);
    if (Math.abs(ve - vw) <= tol) return true;
  }
  return false;
}

function isFillBlankKind(subject, kind) {
  const s = String(subject || '');
  return (s === 'math' || s === 'math2' || s === 'math3' || s === 'mechanics') && kind === '填空题';
}

function isChoiceDeterministicCandidate(subject, kind) {
  return isObjectiveKind(subject, kind) && kind !== '填空题' && CHOICE_KINDS.has(kind);
}

// ---------- Tier 2: 科目预处理特征提取 ----------

function countWords(text) {
  const matches = String(text || '').match(/[A-Za-z]+(?:[-'][A-Za-z]+)*/g);
  return matches ? matches.length : 0;
}

function countSubQuestions(text) {
  const s = String(text || '');
  const markers = new Set();
  for (const m of s.matchAll(/(?:^|[\n\s？。；：，！])[（(]([1-4IⅠⅡⅢⅣ]+)[)）]/g)) markers.add(m[1]);
  if (markers.size >= 2) return markers.size;
  return /第一问|第二问/.test(s) ? 2 : 1;
}

function hasDiagramCue(text, diagrams) {
  if (Array.isArray(diagrams) && diagrams.length) return true;
  return /受力图|弯矩图|剪力图|扭矩图|轴力图|简图|图所示|几何|坐标|截面/.test(String(text || ''));
}

export function buildPreCheck(subject, kind, question, workText, maxScore) {
  const s = String(subject || '');
  const k = String(kind || '');
  const qText = String(question || '');
  const wText = String(workText || '');

  if (/^english/.test(s) && (k === '小作文' || k === '大作文')) {
    const wordCount = countWords(wText);
    const paragraphs = wText.trim() ? wText.trim().split(/\n\s*\n+|\r?\n/).filter((x) => x.trim()).length : 0;
    const sentences = wText.trim() ? wText.split(/[.!?]+/).filter((x) => /[A-Za-z]/.test(x)).length : 0;
    const targetMin = k === '小作文' ? 90 : (s === 'english2' ? 140 : 160);
    const targetMax = k === '小作文' ? 130 : (s === 'english2' ? 180 : 200);
    const essay = {
      wordCount,
      paragraphCount: paragraphs,
      sentenceCount: sentences,
      targetMin,
      targetMax,
      underLength: wordCount > 0 && wordCount < Math.round(targetMin * 0.8),
    };
    if (k === '小作文') {
      const head = wText.trim().slice(0, 120);
      const tail = wText.trim().slice(-120);
      essay.hasSalutation = /^(?:dear\s+\w+|to\s+whom\s+it\s+may\s+concern|notice\b|announcement\b)/im.test(head);
      essay.hasSignOff = /(?:sincerely|faithfully|truly|regards|li\s*ming|student\s+union)/i.test(tail);
    }
    return { essay };
  }

  if (s === 'politics') {
    return { subQuestionCount: countSubQuestions(qText) };
  }

  if (s === 'mechanics') {
    const hints = [];
    if (/静不定|超静定|变形协调/.test(qText)) hints.push('超静定变形协调');
    if (/图乘|卡氏|莫尔|能量法|虚功/.test(qText)) hints.push('能量法与图乘');
    if (/压杆|欧拉|临界力|柔度/.test(qText)) hints.push('压杆稳定与柔度校验');
    if (/主应力|强度理论|莫尔圆|三向/.test(qText)) hints.push('应力状态与强度理论');
    if (/功率|转速|9549|扭矩/.test(qText)) hints.push('扭矩数量级核查');
    if (/弯矩|剪力|弯曲/.test(qText)) hints.push('内力图与正负号约定');
    return { subQuestionCount: countSubQuestions(qText), mechanicsHints: hints };
  }

  if (s === 'math' || s === 'math2' || s === 'math3') {
    return {
      subQuestionCount: countSubQuestions(qText),
      isProof: k === '证明题',
      isFillBlank: k === '填空题',
      maxScore: maxScore ?? null,
    };
  }

  return {};
}

// ---------- Tier 3: 维度配分与结果自洽校准 ----------

function allocateCanonicalMax(spec, maxScore) {
  const total = Number(maxScore);
  if (!Number.isFinite(total) || total <= 0) return {};
  const out = {};
  let allocated = 0;
  for (const d of spec.dims) {
    const v = roundHalf(total * d.weight);
    out[d.name] = v;
    allocated += v;
  }
  const primary = spec.primary || spec.dims[0].name;
  const diff = roundHalf(total - allocated);
  out[primary] = Math.max(0, roundHalf((out[primary] || 0) + diff));
  return out;
}

function parseDimScore(rawVal, dimMax) {
  if (rawVal == null) return null;
  if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
    return rawVal <= 1 && dimMax > 1 ? roundHalf(rawVal * dimMax) : roundHalf(clamp(rawVal, 0, dimMax));
  }
  if (typeof rawVal === 'object' && !Array.isArray(rawVal)) {
    const sc = Number(rawVal.score);
    if (!Number.isFinite(sc)) return null;
    const mx = Number(rawVal.max);
    if (Number.isFinite(mx) && mx > 0 && mx !== dimMax) return roundHalf(clamp((sc / mx) * dimMax, 0, dimMax));
    return roundHalf(clamp(sc, 0, dimMax));
  }
  const s = String(rawVal).trim();
  const frac = s.match(/([\d.]+)\s*\/\s*([\d.]+)/);
  if (frac) {
    const sc = Number(frac[1]);
    const mx = Number(frac[2]);
    if (Number.isFinite(sc) && Number.isFinite(mx) && mx > 0) {
      return mx === dimMax ? roundHalf(clamp(sc, 0, dimMax)) : roundHalf(clamp((sc / mx) * dimMax, 0, dimMax));
    }
  }
  const n = Number(s);
  if (Number.isFinite(n)) return roundHalf(clamp(n, 0, dimMax));
  return null;
}

export function normalizeDimensions(rawDims, subject, kind, maxScore, score) {
  if (maxScore == null || !Number.isFinite(Number(maxScore)) || Number(maxScore) <= 0) {
    return rawDims && typeof rawDims === 'object' && !Array.isArray(rawDims) ? rawDims : {};
  }
  const spec = getCanonicalDimensions(subject, kind);
  const maxByName = allocateCanonicalMax(spec, maxScore);
  const scoresByName = {};

  if (rawDims && typeof rawDims === 'object' && !Array.isArray(rawDims)) {
    for (const [k, v] of Object.entries(rawDims)) {
      const cleanKey = String(k || '').trim();
      const target = maxByName[cleanKey] != null ? cleanKey : spec.aliases[cleanKey];
      if (!target || maxByName[target] == null) continue;
      const parsed = parseDimScore(v, maxByName[target]);
      if (parsed !== null && scoresByName[target] == null) scoresByName[target] = parsed;
    }
  }

  if (score == null || !Number.isFinite(Number(score))) {
    const out = {};
    for (const d of spec.dims) {
      if (scoresByName[d.name] != null) out[d.name] = `${scoresByName[d.name]}/${maxByName[d.name]}`;
    }
    return out;
  }

  const targetScore = roundHalf(clamp(Number(score), 0, Number(maxScore)));
  const ratio = Number(maxScore) > 0 ? targetScore / Number(maxScore) : 0;

  // 对缺失的维度按总分比例填补
  for (const d of spec.dims) {
    if (scoresByName[d.name] == null) {
      scoresByName[d.name] = roundHalf(clamp(maxByName[d.name] * ratio, 0, maxByName[d.name]));
    }
  }

  // 把各维度之和与 targetScore 的尾差按 0.5 步长调平到 [0, dimMax]
  const order = [spec.primary, ...spec.dims.map((d) => d.name).filter((n) => n !== spec.primary)];
  let currentSum = roundHalf(spec.dims.reduce((sum, d) => sum + scoresByName[d.name], 0));
  let diff = roundHalf(targetScore - currentSum);
  let guard = 0;
  while (Math.abs(diff) >= 0.25 && guard++ < 200) {
    const step = diff > 0 ? 0.5 : -0.5;
    let moved = false;
    for (const name of order) {
      const next = roundHalf(scoresByName[name] + step);
      if (next >= 0 && next <= maxByName[name] + 1e-9) {
        scoresByName[name] = next;
        diff = roundHalf(diff - step);
        moved = true;
        if (Math.abs(diff) < 0.25) break;
      }
    }
    if (!moved) break;
  }

  const out = {};
  for (const d of spec.dims) {
    out[d.name] = `${scoresByName[d.name]}/${maxByName[d.name]}`;
  }
  return out;
}

export function deriveLevel(score, maxScore, rawLevel) {
  if (score != null && maxScore > 0) {
    const ratio = score / maxScore;
    if (ratio >= 0.85) return '优秀';
    if (ratio >= 0.70) return '良好';
    if (ratio >= 0.55) return '中等';
    return '待提高';
  }
  return str(rawLevel) || '待评估';
}

export function deriveEssayBand(score, maxScore) {
  if (score == null || !maxScore) return '';
  if (score <= 0) return '零档';
  if (maxScore <= 10) {
    if (score >= 9) return '第五档';
    if (score >= 7) return '第四档';
    if (score >= 5) return '第三档';
    if (score >= 3) return '第二档';
    return '第一档';
  }
  if (maxScore <= 15) {
    if (score >= 13) return '第五档';
    if (score >= 10) return '第四档';
    if (score >= 7) return '第三档';
    if (score >= 4) return '第二档';
    return '第一档';
  }
  if (score >= 17) return '第五档';
  if (score >= 13) return '第四档';
  if (score >= 9) return '第三档';
  if (score >= 5) return '第二档';
  return '第一档';
}

function sanitizeBreakdown(rawList, maxScore) {
  if (!Array.isArray(rawList)) return [];
  const items = rawList.slice(0, 12).map((x) => {
    const mx = x && Number.isFinite(Number(x.max)) && Number(x.max) > 0 ? roundHalf(Number(x.max)) : null;
    const scRaw = x && Number.isFinite(Number(x.score)) ? roundHalf(Number(x.score)) : null;
    const sc = scRaw === null ? null : (mx !== null ? clamp(scRaw, 0, mx) : Math.max(0, scRaw));
    return {
      point: str(x && x.point),
      max: mx,
      score: sc,
      comment: str(x && x.comment),
    };
  }).filter((x) => x.point);

  if (!items.length || !maxScore || items.some((x) => x.max === null)) return items;

  const maxSum = roundHalf(items.reduce((s, x) => s + x.max, 0));
  if (maxSum > 0 && Math.abs(maxSum - maxScore) > 0.01) {
    // 比例缩放给分点满分并调尾差，保证 breakdown max 之和严格等于 maxScore
    const ratio = maxScore / maxSum;
    items.forEach((x) => {
      x.max = Math.max(0.5, roundHalf(x.max * ratio));
      if (x.score !== null) x.score = clamp(roundHalf(x.score * ratio), 0, x.max);
    });
    let diff = roundHalf(maxScore - items.reduce((s, x) => s + x.max, 0));
    let i = items.length - 1;
    let guard = 0;
    while (Math.abs(diff) >= 0.25 && guard++ < 50) {
      const step = diff > 0 ? 0.5 : -0.5;
      if (items[i].max + step >= 0.5) {
        items[i].max = roundHalf(items[i].max + step);
        if (items[i].score !== null) items[i].score = clamp(items[i].score, 0, items[i].max);
        diff = roundHalf(diff - step);
      }
      i = (i - 1 + items.length) % items.length;
    }
  }
  return items;
}

function normalizeErrorTags(rawTags, subject, score, maxScore, missing, comments, preCheck) {
  if (score !== null && maxScore > 0 && score >= maxScore) return [];
  const out = [];
  const seen = new Set();
  const push = (t) => {
    const s = str(t).trim().slice(0, 20);
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  if (Array.isArray(rawTags)) rawTags.forEach(push);
  if (preCheck?.essay?.underLength) push('词数不足');
  if (out.length) return out.slice(0, 4);

  const hintText = `${missing || ''} ${comments || ''}`;
  const allowed = getErrorTagsForSubject(subject);
  if (/未结合材料|缺少材料/.test(hintText) && allowed.includes('未结合材料')) push('未结合材料');
  if (/数量级|量纲|单位/.test(hintText) && allowed.includes('量纲或数量级错')) push('量纲或数量级错');
  if (/协调/.test(hintText) && allowed.includes('协调方程错误')) push('协调方程错误');
  if (/计算|符号|正负/.test(hintText) && allowed.includes('计算失误')) push('计算失误');
  if (!out.length && score !== null && maxScore > 0 && score < maxScore && allowed.length) push(allowed[0]);
  return out.slice(0, 3);
}

export function reconcileGradeResult(rawOut, ctx) {
  const { subject, kind, max, canScore, illegible = [], preCheck = {}, transcript = '', isEnglishEssay = false, largeRepair = false } = ctx;
  const numeric = rawOut.score == null || rawOut.score === '' ? null : Number(rawOut.score);
  let score = canScore ? numeric : null;
  let warning = canScore ? '' : '参考答案或满分尚待核查。';
  if (score !== null && !Number.isFinite(score)) score = null;
  if (canScore && score === null) warning = 'AI 未给出具体分数，请重试。';
  if (score !== null && (score < 0 || score > max)) {
    score = clamp(score, 0, max);
    warning = 'AI 给分越界，已按满分范围修正。';
  }
  if (score !== null) score = clamp(roundHalf(score), 0, max);

  const breakdown = sanitizeBreakdown(rawOut.breakdown, max);
  let calibrated = false;
  if (canScore && breakdown.length && breakdown.every((b) => b.score !== null)) {
    const bdSum = clamp(roundHalf(breakdown.reduce((s, b) => s + b.score, 0)), 0, max);
    if (score === null || Math.abs(bdSum - score) >= 0.25) {
      score = bdSum;
      calibrated = true;
    }
  }

  const isEnglish = /^english/.test(String(subject || ''));
  const grammar = isEnglish && Array.isArray(rawOut.grammar)
    ? rawOut.grammar.slice(0, 8).map((x) => ({
      original: str(x && x.original), corrected: str(x && x.corrected), reason: str(x && x.reason),
    })).filter((x) => x.original)
    : [];
  const upgrades = isEnglish && Array.isArray(rawOut.upgrades)
    ? rawOut.upgrades.slice(0, 6).map((x) => ({
      original: str(x && x.original), upgraded: str(x && x.upgraded), note: str(x && x.note),
    })).filter((x) => x.original)
    : [];

  const missing = str(rawOut.missing);
  const comments = warning + str(rawOut.comments);
  const dimensions = normalizeDimensions(rawOut.dimensions, subject, kind, max, score);
  const level = deriveLevel(score, max, rawOut.level);
  const errorTags = normalizeErrorTags(rawOut.errorTags, subject, score, max, missing, comments, preCheck);

  let confidence = 'high';
  let confidenceReason = '';
  if (!canScore) {
    confidence = 'low';
    confidenceReason = '该题答案或分值尚待核查';
  } else if (illegible.length) {
    confidence = 'low';
    confidenceReason = `作答照片有 ${illegible.length} 处字迹模糊`;
  } else if (largeRepair || calibrated) {
    confidence = 'medium';
    confidenceReason = largeRepair ? '已触发分步自洽校核并调整总分' : '已按各得分点之和校准总分';
  }

  let metrics = null;
  if (isEnglishEssay && preCheck?.essay) {
    metrics = {
      ...preCheck.essay,
      band: deriveEssayBand(score, max),
    };
  }

  return {
    score,
    maxScore: max,
    maxScoreAssumed: ctx.maxAssumed === true,
    level,
    comments,
    missing,
    suggestions: str(rawOut.suggestions),
    revised: str(rawOut.revised),
    transcript,
    breakdown,
    dimensions,
    grammar,
    upgrades,
    errorTags,
    confidence,
    confidenceReason,
    ...(metrics ? { metrics } : {}),
    promptVersion: PROMPT_VERSION,
    gradingVersion: GRADING_VERSION,
    gradedAt: new Date().toISOString(),
    status: score === null ? 'pending' : 'graded',
  };
}

// ---------- 确定性快速判定 ----------

export function isDeterministicObjective(p) {
  if (!p || typeof p !== 'object') return false;
  const givenMax = p.maxScore == null || p.maxScore === '' ? null : Number(p.maxScore);
  if (givenMax !== null && (!Number.isFinite(givenMax) || givenMax <= 0)) return false;
  const essay = /^english/.test(str(p.subject)) && ['小作文', '大作文'].includes(p.kind);
  const max = givenMax !== null ? givenMax : (str(p.answer).trim() || essay ? questionScore(p.subject, p.kind, p.difficulty) : null);
  const unverified = ['pending', 'needs_review'].includes(p.reviewStatus);
  const canScore = max !== null && !unverified && (essay || !!str(p.answer).trim());
  if (!canScore) return false;

  const imgs = answerImages(p);
  if (imgs.length) return false;

  // 1) 选择题（单选/多选/阅读/完形/新题型）
  if (isChoiceDeterministicCandidate(p.subject, p.kind) && !str(p.work).trim()) {
    const selected = Array.isArray(p.selected) && p.selected.every((x) => typeof x === 'string') ? p.selected.join('') : str(p.selected);
    return Boolean(parseOptionLetters(str(p.answer), { allowPrefix: true }) && parseOptionLetters(selected));
  }

  // 2) 数学 / 材料力学 填空题（文字作答与标准答案数学等价时秒批；不等价仍交由 AI 兜底复核）
  if (isFillBlankKind(p.subject, p.kind) && str(p.work).trim()) {
    return matchFillBlank(str(p.answer), str(p.work));
  }

  return false;
}

function buildChoiceFeedback(subject, kind, expected, chosen, steps, max) {
  const same = expected === chosen;
  const score = same ? max : 0;
  const stepPreview = Array.isArray(steps) && steps.length
    ? steps.map((x) => str(x).trim()).filter(Boolean).slice(0, 3).join('；')
    : '';
  let missDetail = same ? '' : `正确答案应为 ${expected}`;
  const errorTags = [];
  if (!same && subject === 'politics' && (kind === '多选题' || expected.length > 1)) {
    const expSet = new Set(expected.split(''));
    const chSet = new Set(chosen.split(''));
    const missed = [...expSet].filter((c) => !chSet.has(c)).join('');
    const extra = [...chSet].filter((c) => !expSet.has(c)).join('');
    if (missed && !extra) {
      missDetail = `漏选 ${missed}（政治多选题少选同样记 0 分），正确答案为 ${expected}`;
      errorTags.push('多选漏选');
    } else if (extra && !missed) {
      missDetail = `错选/多选 ${extra}，正确答案为 ${expected}`;
      errorTags.push('多选错选');
    } else {
      missDetail = `错选 ${chosen}，正确答案为 ${expected}`;
      errorTags.push('多选错选');
    }
  } else if (!same) {
    errorTags.push(getErrorTagsForSubject(subject)[0] || '概念不清');
  }
  return {
    score,
    level: same ? '满分' : '待巩固',
    comments: same
      ? `作答正确（选 ${chosen}）。${stepPreview ? '核心解析：' + stepPreview : ''}`
      : `作答 ${chosen} 与参考答案 ${expected} 不符。${stepPreview ? '解析要点：' + stepPreview + '。' : ''}需要分步推导可点下方「深度解析」。`,
    missing: missDetail,
    suggestions: same ? '' : '核对错选选项对应的概念或边界条件，间隔 2–3 天重做巩固。',
    revised: '',
    breakdown: [{ point: '客观选项判分', max, score, comment: same ? '选项与参考答案完全一致' : `作答 ${chosen}，参考答案 ${expected}` }],
    dimensions: normalizeDimensions({}, subject, kind, max, score),
    errorTags,
  };
}

// ---------- 主入口：分层批改调度 ----------

export async function gradeWithAi(aiFn, env, p, userCfg = null) {
  const givenMax = p.maxScore == null || p.maxScore === '' ? null : Number(p.maxScore);
  if (givenMax !== null && (!Number.isFinite(givenMax) || givenMax <= 0)) throw new Error('满分必须是正数');
  const essay = /^english/.test(str(p.subject)) && ['小作文', '大作文'].includes(p.kind);
  let max = givenMax;
  let maxAssumed = p.maxScoreAssumed === true;
  if (max === null && (str(p.answer).trim() || essay)) {
    max = questionScore(p.subject, p.kind, p.difficulty);
    maxAssumed = true;
  }
  const images = answerImages(p);
  if (!validImages(p.images) || images.some((s) => !validImage(s))) throw new Error('作答照片格式异常或过大');
  const selected = Array.isArray(p.selected) && p.selected.every((x) => typeof x === 'string')
    ? p.selected.join('')
    : str(p.selected);
  if (!str(p.work).trim() && !selected.trim() && !images.length) throw new Error('请先作答、勾选选项或上传照片');
  if (!str(p.question).trim()) throw new Error('缺少题目');

  const unverified = ['pending', 'needs_review'].includes(p.reviewStatus);
  const canScore = max !== null && !unverified && (essay || !!str(p.answer).trim());
  const objective = isObjectiveKind(p.subject, p.kind);
  const choiceCandidate = isChoiceDeterministicCandidate(p.subject, p.kind);

  // Tier 0a: 客观选择题确定性秒批（0 AI 调用）
  const expected = parseOptionLetters(str(p.answer), { allowPrefix: choiceCandidate });
  const chosen = parseOptionLetters(selected);
  if (canScore && choiceCandidate && expected && chosen && !str(p.work).trim() && !images.length) {
    const fb = buildChoiceFeedback(p.subject, p.kind, expected, chosen, p.steps, max);
    return {
      ...fb,
      maxScore: max,
      maxScoreAssumed: maxAssumed,
      transcript: '',
      grammar: [],
      upgrades: [],
      confidence: 'high',
      confidenceReason: '',
      grader: 'deterministic',
      promptVersion: PROMPT_VERSION,
      gradingVersion: GRADING_VERSION,
      gradedAt: new Date().toISOString(),
      status: 'graded',
    };
  }

  // Tier 0b: 数学 / 材料力学 填空题表达式标准化与数值等价秒批（0 AI 调用）
  if (canScore && isFillBlankKind(p.subject, p.kind) && !images.length && str(p.work).trim()) {
    if (matchFillBlank(str(p.answer), str(p.work))) {
      return {
        score: max,
        maxScore: max,
        maxScoreAssumed: maxAssumed,
        level: '满分',
        comments: '作答与参考答案数学等价，判为满分。',
        missing: '',
        suggestions: '',
        revised: '',
        transcript: '',
        breakdown: [{ point: '填空结果核对', max, score: max, comment: '结果与标准答案一致或数学等价' }],
        dimensions: normalizeDimensions({}, p.subject, p.kind, max, max),
        grammar: [],
        upgrades: [],
        errorTags: [],
        confidence: 'high',
        confidenceReason: '',
        grader: 'deterministic-math',
        promptVersion: PROMPT_VERSION,
        gradingVersion: GRADING_VERSION,
        gradedAt: new Date().toISOString(),
        status: 'graded',
      };
    }
  }

  // Tier 1: 带图主观题先转写 + 手绘图要点识别
  let transcript = '';
  let illegible = [];
  let diagrams = [];
  if (images.length && !choiceCandidate) {
    const subjectLabel = SUBJECT_NAMES[p.subject] || p.subjectName || p.subject || '';
    const qHint = str(p.question).replace(/\s+/g, ' ').slice(0, 260);
    const pageHint = images.length > 1
      ? `请转写这组学生作答照片，共 ${images.length} 页，按排列顺序连续转写全部内容（第 1 页在前，不要漏页）。`
      : '请转写这张学生作答照片。';
    try {
      const t = await aiFn(env, [
        { role: 'system', content: TRANSCRIBE_SYSTEM },
        {
          role: 'user',
          content: [
            { type: 'text', text: `${pageHint}\n辅助消歧上下文：subject=${subjectLabel}；questionHint=${qHint}` },
            ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        },
      ], true, userCfg, 'vision');
      if (t && typeof t === 'object' && !Array.isArray(t)) {
        transcript = str(t.transcript);
        illegible = Array.isArray(t.illegible) ? t.illegible.map(str).filter(Boolean).slice(0, 8) : [];
        diagrams = Array.isArray(t.diagrams) ? t.diagrams.map(str).filter(Boolean).slice(0, 6) : [];
      }
    } catch { /* 转写失败不阻断评分，下面仍会直接带图评分 */ }
  }

  const workText = [str(p.work), transcript ? '\n' + transcript : ''].filter(Boolean).join('\n');
  const preCheck = buildPreCheck(p.subject, p.kind, p.question, workText, max);
  const attachImages = Boolean(
    images.length && (!transcript || illegible.length > 0 || p.subject === 'mechanics' || hasDiagramCue(p.question, diagrams)),
  );
  const gradeTier = attachImages ? 'vision' : selectGradeTier(p.subject, p.kind, max);

  const userPayload = {
    kind: p.kind,
    subject: p.subject,
    subjectName: p.subjectName || SUBJECT_NAMES[p.subject] || p.subject,
    difficulty: p.difficulty,
    kp: p.kp,
    question: p.question,
    referenceAnswer: p.answer,
    steps: p.steps || [],
    work: workText,
    selected,
    maxScore: max,
    illegible,
    ...(diagrams.length ? { diagrams } : {}),
    ...(Object.keys(preCheck).length ? { preCheck } : {}),
  };

  const content = [{ type: 'text', text: JSON.stringify(userPayload) }];
  if (attachImages) {
    for (const url of images) content.push({ type: 'image_url', image_url: { url } });
  }

  const messages = [{ role: 'system', content: gradeSystemFor(p.subject, p.kind) }, { role: 'user', content }];
  let out = await aiFn(env, messages, true, userCfg, gradeTier);
  if (canScore && (!out || typeof out !== 'object' || out.score == null || out.score === '')) {
    out = await aiFn(
      env,
      [...messages, { role: 'user', content: '请重新只返回 JSON，并给出 0 到 maxScore 之间的具体数字 score，不要返回 null。' }],
      true,
      userCfg,
      gradeTier,
    );
  }
  if (!out || typeof out !== 'object' || Array.isArray(out)) throw new Error('AI 评分格式无效');

  // Tier 3: 当 LLM 给出的 breakdown 各分点之和与总分出现严重矛盾时触发一次自洽复核
  let largeRepair = false;
  const rawScore = Number(out.score);
  const rawBd = sanitizeBreakdown(out.breakdown, max);
  if (canScore && rawBd.length && rawBd.every((b) => b.score !== null) && Number.isFinite(rawScore)) {
    const rawBdSum = rawBd.reduce((s, b) => s + b.score, 0);
    if (Math.abs(rawBdSum - rawScore) > Math.max(2, (max || 10) * 0.25)) {
      largeRepair = true;
      try {
        const repaired = await aiFn(
          env,
          [
            ...messages,
            { role: 'assistant', content: JSON.stringify(out) },
            { role: 'user', content: `你上一轮给出的 breakdown 各分点得分之和（${rawBdSum}）与总分 score（${rawScore}）偏差过大。请按各给分点严格复算并只返回修复后的完整 JSON，确保 breakdown.score 之和、dimensions 得分之和都与 score 一致。` },
          ],
          true,
          userCfg,
          gradeTier,
        );
        if (repaired && typeof repaired === 'object' && !Array.isArray(repaired) && repaired.score != null) {
          out = repaired;
        }
      } catch { /* 复核调用失败则直接用按分点重算兜底 */ }
    }
  }

  const final = reconcileGradeResult(out, {
    subject: p.subject,
    kind: p.kind,
    max,
    maxAssumed,
    canScore,
    illegible,
    preCheck,
    transcript,
    isEnglishEssay: essay,
    largeRepair,
  });

  // 兜底：有选项但因为附带文字/图而进入 AI 通道的客观选择类，最后仍以参考选项强校验总分
  if (canScore && choiceCandidate && expected && chosen) {
    const expectedScore = expected === chosen ? max : 0;
    if (final.score !== expectedScore) {
      final.comments = 'AI 评分与参考答案不一致，已按参考答案记分。' + final.comments;
      final.score = expectedScore;
      final.level = deriveLevel(expectedScore, max, '');
      final.dimensions = normalizeDimensions({}, p.subject, p.kind, max, expectedScore);
      final.errorTags = expectedScore >= max ? [] : final.errorTags;
    }
  } else if (canScore && objective && expected && chosen && p.kind !== '填空题') {
    const expectedScore = expected === chosen ? max : 0;
    if (final.score !== expectedScore) {
      final.comments = 'AI 评分与参考答案不一致，已按参考答案记分。' + final.comments;
      final.score = expectedScore;
      final.level = deriveLevel(expectedScore, max, '');
      final.dimensions = normalizeDimensions({}, p.subject, p.kind, max, expectedScore);
    }
  }

  return final;
}
