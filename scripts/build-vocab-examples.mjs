#!/usr/bin/env node
/* ============================================================
 * 从 35 套考研英语一/二真题原文提取大纲词真题例句（手动执行）
 * 产物：assets/vocab-examples.js（window.VOCAB_EX）
 * 每词最多保留 2 条不与词库原 ex 重复的精选真题原句：
 *   window.VOCAB_EX[lemma] = [[sentence, sourceLabel, matchedToken], ...]
 * ============================================================ */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VOCAB_PATH = join(ROOT, "assets", "vocab-data.js");
const EW_PATH = join(ROOT, "assets", "english-words.js");
const BANK_DIR = join(ROOT, "src", "bank");
const OUT_PATH = join(ROOT, "assets", "vocab-examples.js");

function loadWithWindowStub(file) {
  const sandbox = { window: {}, document: { addEventListener() {} }, console };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.window;
}

const VOCAB = loadWithWindowStub(VOCAB_PATH).VOCAB;
if (!VOCAB || !Array.isArray(VOCAB.words)) throw new Error("vocab-data.js 加载失败");

const EW = loadWithWindowStub(EW_PATH).EnglishWords;
const candidatesOf = EW && EW._test && EW._test.candidates;
if (typeof candidatesOf !== "function") throw new Error("english-words.js _test.candidates 不可用");

const vocabMap = new Map(); // lemma -> existing ex normalized
for (const entry of VOCAB.words) {
  if (!entry || !entry.w) continue;
  const k = String(entry.w).toLowerCase();
  const normEx = String(entry.ex || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  vocabMap.set(k, normEx);
}

const files = readdirSync(BANK_DIR)
  .filter((f) => /^imported-eng2?-\d{4}\.json$/.test(f))
  .sort((a, b) => {
    const ya = Number((a.match(/\d{4}/) || [0])[0]);
    const yb = Number((b.match(/\d{4}/) || [0])[0]);
    return yb - ya || a.localeCompare(b);
  });

const KIND_MAP = {
  阅读: "阅读",
  完形: "完形",
  新题型: "新题型",
  翻译: "翻译",
  句式: "长难句",
  大作文: "写作",
  小作文: "写作",
};

function shortSource(file, item) {
  const m = /^imported-(eng2?)-(\d{4})\.json$/.exec(file);
  const paper = m && m[1] === "eng2" ? "英二" : "英一";
  const year = (item && item.year) || (m && m[2]) || "";
  const k = KIND_MAP[item && item.kind] || (item && item.kind) || "真题";
  return `${year} ${paper} · ${k}`;
}

function splitSentences(block) {
  let s = String(block || "").replace(/\r\n/g, "\n");
  // Protect common abbreviations and initials from premature splitting
  s = s
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|U\.S|U\.K|No|Fig)\./g, "$1\u0001")
    .replace(/(\d)\.(\d)/g, "$1\u0001$2")
    .replace(/\b([A-Z])\.(\s*[A-Z]\.)/g, "$1\u0001$2");

  const rawParts = s.split(/(?<=[.?!]["”’']?)\s+(?=[A-Z“"‘'])/);
  const out = [];
  for (let p of rawParts) {
    p = p.replace(/\u0001/g, ".").replace(/\s+/g, " ").trim();
    if (p.length < 44 || p.length > 190) continue;
    if (/^(Text\s+\d+|Directions?|Section\s+[IVX]+|Part\s+[A-Z])/i.test(p)) continue;
    if (/____|_{3,}|\[[A-H]\]|\(\s*\d+\s*\)|^\d+[.、]/.test(p)) continue;
    if (!/[.?!]["”’']?$/.test(p)) continue;
    if (!/^[A-Z“"‘']/.test(p)) continue;
    const cjk = (p.match(/[\u4e00-\u9fff]/g) || []).length;
    if (cjk > 4) continue;
    const words = p.match(/[A-Za-z]+/g) || [];
    if (words.length < 7 || words.length > 36) continue;
    out.push(p);
  }
  return out;
}

const TOKEN_RE = /[A-Za-z]+(?:['’][A-Za-z]+)?/g;
const STOP_WORDS = new Set(["the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with", "by", "from", "as", "is", "are", "was", "were", "be", "been", "being", "it", "its", "this", "that", "these", "those", "he", "she", "they", "we", "you", "i", "his", "her", "their", "our", "your", "my"]);

const buckets = new Map(); // lemma -> Array<{ s, src, tok, year, score, norm }>
const seenPassage = new Set();
const seenSentenceNorm = new Set();

for (const file of files) {
  const data = JSON.parse(readFileSync(join(BANK_DIR, file), "utf8"));
  for (const item of data.items || []) {
    const srcLabel = shortSource(file, item);
    const year = Number(item.year || (file.match(/\d{4}/) || [2015])[0]);
    const blocks = [];
    if (item.passage) {
      const pk = String(item.passage).slice(0, 120) + "::" + String(item.passage).length;
      if (!seenPassage.has(pk)) {
        seenPassage.add(pk);
        blocks.push(item.passage);
      }
    }
    if (item.text) blocks.push(item.text);

    for (const blk of blocks) {
      const paras = String(blk).split(/\n+/);
      for (const para of paras) {
        if (/^\s*[A-H][.．、]\s/.test(para)) continue;
        for (const sent of splitSentences(para)) {
          const norm = sent.toLowerCase().replace(/[^a-z0-9]/g, "");
          if (seenSentenceNorm.has(norm)) continue;
          seenSentenceNorm.add(norm);

          const lenPenalty = Math.abs(sent.length - 102) * 0.15;
          const isTranslation = /翻译|长难句/.test(srcLabel) ? 4 : 0;
          const quotePenalty = /["“]/.test(sent) ? -1 : 0;
          const baseScore = (year - 2005) * 1.4 - lenPenalty + isTranslation + quotePenalty;

          const matchedInSent = new Set();
          for (const m of sent.matchAll(TOKEN_RE)) {
            const rawTok = m[0];
            const cleanTok = rawTok.toLowerCase().replace(/’/g, "'").replace(/'+$/, "");
            if (cleanTok.length < 2 || STOP_WORDS.has(cleanTok)) continue;
            const cands = candidatesOf(cleanTok);
            for (let ci = 0; ci < cands.length; ci++) {
              const cand = cands[ci];
              if (!vocabMap.has(cand)) continue;
              if (matchedInSent.has(cand)) break;
              if (vocabMap.get(cand) === norm) break;
              matchedInSent.add(cand);

              const exactBonus = cand === cleanTok ? 5 : 0;
              const score = baseScore + exactBonus - ci * 0.5;
              let list = buckets.get(cand);
              if (!list) {
                list = [];
                buckets.set(cand, list);
              }
              if (list.length < 6) {
                list.push({ s: sent, src: srcLabel, tok: rawTok, year, score, norm });
              } else {
                list.sort((a, b) => b.score - a.score);
                if (score > list[list.length - 1].score) {
                  list[list.length - 1] = { s: sent, src: srcLabel, tok: rawTok, year, score, norm };
                }
              }
              break;
            }
          }
        }
      }
    }
  }
}

const result = {};
let totalPairs = 0;
for (const [lemma, list] of buckets) {
  list.sort((a, b) => b.score - a.score);
  const picked = [];
  const usedSrcYear = new Set();
  for (const cand of list) {
    if (picked.length >= 2) break;
    // Prefer diverse exam sources when selecting 2 examples
    if (picked.length === 1 && usedSrcYear.has(cand.src) && list.some((x) => !usedSrcYear.has(x.src) && x.norm !== cand.norm)) {
      continue;
    }
    usedSrcYear.add(cand.src);
    picked.push(cand.tok.toLowerCase() === lemma ? [cand.s, cand.src] : [cand.s, cand.src, cand.tok]);
    totalPairs++;
  }
  if (picked.length) result[lemma] = picked;
}

const outText = "// Auto-generated by scripts/build-vocab-examples.mjs (2009-2026 Kaoyan English real exam sentences)\nwindow.VOCAB_EX=" + JSON.stringify(result) + ";\n";
writeFileSync(OUT_PATH, outText, "utf8");
console.log(`build-vocab-examples: ${Object.keys(result).length} words covered, ${totalPairs} exam sentences, ${(Buffer.byteLength(outText) / 1024).toFixed(1)} KB`);
