import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  normalizeQuery,
  parseYoudaoPayload,
  parseFreeDictPayload,
  onRequestGet as dictGet,
} from '../functions/api/dict.js';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 1. /api/dict query validation & parsers
assert.equal(normalizeQuery('  micro-targeting  '), 'micro-targeting');
assert.equal(normalizeQuery("it’s   not"), "it's not");
assert.equal(normalizeQuery(''), null);
assert.equal(normalizeQuery('中文词汇'), null);
assert.equal(normalizeQuery('12345'), null);
assert.equal(normalizeQuery('drop; table'), null);
assert.equal(normalizeQuery('a'.repeat(81)), null);

const ydSample = {
  input: 'serendipity',
  ec: {
    exam_type: ['GRE', 'SAT'],
    word: {
      'return-phrase': 'serendipity',
      ukphone: 'ˌserənˈdɪpəti',
      usphone: 'ˌserənˈdɪpəti',
      trs: [{ pos: 'n.', tran: '意外发现美好事物的运气\n机缘巧合' }],
      wfs: [{ wf: { name: '复数', value: 'serendipities' } }],
    },
  },
  ee: { word: { trs: [{ pos: 'n.', tr: [{ tran: 'good luck in finding valuable things' }] }] } },
  blng_sents_part: {
    'sentence-pair': [
      { sentence: 'Found by <b>serendipity</b>.', 'sentence-translation': '因机缘巧合而发现。' },
    ],
  },
};
const ydParsed = parseYoudaoPayload(ydSample, 'serendipity');
assert.equal(ydParsed.w, 'serendipity');
assert.equal(ydParsed.uk, 'ˌserənˈdɪpəti');
assert.equal(ydParsed.meanings[0].pos, 'n.');
assert.ok(ydParsed.meanings[0].tran.includes('机缘巧合'));
assert.deepEqual(ydParsed.tags, ['GRE', 'SAT']);
assert.deepEqual(ydParsed.forms, [{ name: '复数', value: 'serendipities' }]);
assert.equal(ydParsed.examples[0].en, 'Found by serendipity.');

const webFallbackParsed = parseYoudaoPayload({
  input: 'microtarget',
  web_trans: { 'web-translation': [{ trans: [{ value: '微目标' }, { value: '精准投放' }] }] },
});
assert.equal(webFallbackParsed.meanings[0].pos, '网络');
assert.ok(webFallbackParsed.meanings[0].tran.includes('微目标'));

const fdParsed = parseFreeDictPayload([
  {
    word: 'neologism',
    phonetics: [{ text: '/niːˈɒl.ə.dʒɪ.zəm/', audio: 'https://example.test/word-uk.mp3' }],
    meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'a newly coined word', example: 'Selfie is a modern neologism.' }] }],
  },
]);
assert.equal(fdParsed.w, 'neologism');
assert.equal(fdParsed.uk, 'niːˈɒl.ə.dʒɪ.zəm');
assert.equal(fdParsed.meanings[0].pos, 'noun.');
assert.ok(fdParsed.examples[0].en.includes('modern neologism'));

// 2. /api/dict HTTP handler tests (mocking global fetch)
const origFetch = globalThis.fetch;
try {
  const badRes = await dictGet({ request: new Request('https://example.test/api/dict?w=%E4%B8%AD%E6%96%87') });
  assert.equal(badRes.status, 400);

  globalThis.fetch = async (url) => {
    if (String(url).includes('dict.youdao.com')) {
      return new Response(JSON.stringify(ydSample), { status: 200 });
    }
    throw new Error('unexpected url');
  };
  const okRes = await dictGet({ request: new Request('https://example.test/api/dict?w=serendipity') });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('Cache-Control'), 'public, max-age=86400');
  const okJson = await okRes.json();
  assert.equal(okJson.found, true);
  assert.equal(okJson.entry.source, 'youdao');

  // Fallback to FreeDict when Youdao returns HTTP 500
  globalThis.fetch = async (url) => {
    if (String(url).includes('dict.youdao.com')) return new Response('err', { status: 500 });
    return new Response(
      JSON.stringify([{ word: 'zany', phonetics: [{ text: '/ˈzeɪni/' }], meanings: [{ partOfSpeech: 'adj', definitions: [{ definition: 'amusingly unconventional' }] }] }]),
      { status: 200 }
    );
  };
  const fbRes = await dictGet({ request: new Request('https://example.test/api/dict?w=zany') });
  assert.equal(fbRes.status, 200);
  const fbJson = await fbRes.json();
  assert.equal(fbJson.found, true);
  assert.equal(fbJson.entry.source, 'dictionaryapi');

  // Both fail -> graceful found: false
  globalThis.fetch = async () => new Response('{}', { status: 200 });
  const missRes = await dictGet({ request: new Request('https://example.test/api/dict?w=nonexistentxyz') });
  assert.equal(missRes.status, 200);
  assert.equal(missRes.headers.get('Cache-Control'), 'no-store');
  const missJson = await missRes.json();
  assert.equal(missJson.found, false);
  assert.equal(missJson.entry, null);
} finally {
  globalThis.fetch = origFetch;
}

// 3. Middleware allows /api/dict cleanly
const mwSrc = read('functions/_middleware.js');
assert.match(mwSrc, /\/\^\\\/api\\\/dict\$\//, '_middleware.js exposes /api/dict in PUBLIC');

// 4. english-words.js POS parser, forceAll wrapping, and online cache fallback
const ewSrc = read('assets/english-words.js');
assert.ok(ewSrc.includes('opts && opts.forceAll'), 'english-words.js supports forceAll mode');
assert.ok(ewSrc.includes('/api/dict?w='), 'english-words.js supports /api/dict online fallback');

// Build a lightweight DOM + fetch VM to test parseMeaningLines, fetchOnlineDict, and forceAll TreeWalker
const fakeNodes = [];
function makeText(v, parent) { return { nodeType: 3, nodeValue: v, parentNode: parent }; }
function makeEl(tag, cls = '') {
  const el = {
    nodeType: 1, tagName: tag.toUpperCase(), _attrs: {},
    classList: { contains: (c) => cls.split(/\s+/).includes(c) },
    childNodes: [], parentNode: null, isConnected: true,
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return this._attrs[k] || null; },
    querySelector: () => null,
    appendChild(n) { n.parentNode = this; this.childNodes.push(n); return n; },
    replaceChild(frag, oldNode) {
      const idx = this.childNodes.indexOf(oldNode);
      if (idx >= 0) this.childNodes.splice(idx, 1, ...frag.children);
    },
  };
  return el;
}
const rootEl = makeEl('div', 'ot-text');
rootEl.appendChild(makeText('A ', makeEl('span', 'ol'))); // will live under .ol -> skipped
const txtGood = makeText('serendipity and x choice', rootEl);
rootEl.appendChild(txtGood);
fakeNodes.push(rootEl.childNodes[0].childNodes ? null : null);

let fetchCalls = 0;
const ewSandbox = {
  window: { VOCAB: { words: [{ w: 'choice', m: 'n. 选择', p: 'tʃɔɪs' }] }, DICTDB: { w: {}, f: {} } },
  document: {
    head: { appendChild: () => {} },
    body: { appendChild: () => {} },
    querySelector: () => ({}),
    addEventListener: () => {},
    createTextNode: (t) => ({ nodeType: 3, nodeValue: t }),
    createElement: (tag) => makeEl(tag),
    createDocumentFragment: () => {
      const frag = { children: [], appendChild(c) { this.children.push(c); return c; } };
      return frag;
    },
    createTreeWalker: (container, _mask, filter) => {
      const textList = [];
      (function collect(node) {
        for (const c of node.childNodes || []) {
          if (c.nodeType === 3) {
            if (filter.acceptNode(c) === 1) textList.push(c);
          } else collect(c);
        }
      })(container);
      let cursor = -1;
      return {
        get currentNode() { return textList[cursor]; },
        nextNode() { cursor++; return cursor < textList.length; },
      };
    },
  },
  NodeFilter: { FILTER_ACCEPT: 1, FILTER_REJECT: 2, SHOW_TEXT: 4 },
  fetch: async () => {
    fetchCalls++;
    return {
      ok: true,
      json: async () => ({ ok: true, found: true, entry: { w: 'serendipity', uk: 'uk', us: 'us', m: 'n. 机缘巧合' } }),
    };
  },
  console,
};
ewSandbox.window.window = ewSandbox.window;
vm.runInNewContext(ewSrc, ewSandbox);
const EW = ewSandbox.window.EnglishWords;
assert.ok(EW && EW._test, 'EnglishWords loaded in VM');

// forceAll wraps even if hintLevel were changed; verifies single-letter 'x' is skipped & multi-char words wrapped
const optRow = makeEl('div', 'pr-opt');
const olBadge = makeEl('span', 'ol');
olBadge.appendChild(makeText('A', olBadge));
const otText = makeEl('span', 'ot-text');
otText.appendChild(makeText('serendipity or x choice', otText));
optRow.appendChild(olBadge);
optRow.appendChild(otText);
EW.enhance(optRow, { forceAll: true });
const wrappedWords = otText.childNodes.filter((n) => n.tagName === 'SPAN').map((n) => n.textContent);
assert.deepEqual(wrappedWords, ['serendipity', 'or', 'choice'], 'forceAll wraps multi-char words & skips 1-char token and .ol badge');
assert.equal(olBadge.childNodes[0].nodeType, 3, '.ol badge text must remain unwrapped');

// parseMeaningLines parses POS pills cleanly
const parsedRows = EW._test.parseMeaningLines('n. 选择；机会\nadj. 最好的\n网络 偶遇');
assert.deepEqual(JSON.parse(JSON.stringify(parsedRows)), [
  { pos: 'n.', tran: '选择；机会' },
  { pos: 'adj.', tran: '最好的' },
  { pos: '网络', tran: '偶遇' },
]);

// fetchOnlineDict caches results across repeat calls
const online1 = await EW._test.fetchOnlineDict('serendipity');
const online2 = await EW._test.fetchOnlineDict('SERENDIPITY');
assert.equal(online1.w, 'serendipity');
assert.equal(online2.w, 'serendipity');
assert.equal(fetchCalls, 1, 'fetchOnlineDict caches case-insensitively');

// 5. Desktop Analytics & App wiring checks
const anaHtml = read('analytics.html');
const anaJs = read('assets/analytics.js');
const appHtml = read('app.html');
const appJs = read('assets/app.js');

assert.ok(anaHtml.includes('assets/vocab-audio.js?v=2'), 'analytics.html loads vocab-audio.js');
assert.match(anaJs, /enhanceEnglishReview[\s\S]*forceAll:\s*true/, 'analytics.js enhances English passages, stems, options, solutions with forceAll');
assert.ok(anaJs.includes('prDictInput') && anaJs.includes('prDictBtn') && anaJs.includes('ot-text'), 'analytics.js renders dict search bar and .ot-text');

assert.ok(appHtml.includes('assets/app.css?v=19') && appHtml.includes('assets/app.js?v=43'), 'app.html bumps app.css & app.js versions');
assert.match(appJs, /enhanceEnglishApp[\s\S]*forceAll:\s*true/, 'app.js enhances App English review with forceAll');
assert.ok(appJs.includes('qdDictInput') && appJs.includes('qdDictBtn') && appJs.includes('ot-text'), 'app.js renders App dict search bar and .ot-text');

console.log('english-analytics-dict tests: ALL PASSED');
