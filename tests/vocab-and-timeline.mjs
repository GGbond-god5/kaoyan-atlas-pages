import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// 1. Mined authentic exam examples
const exCtx = { window: {} };
vm.runInNewContext(read('assets/vocab-examples.js'), exCtx);
const VOCAB_EX = exCtx.window.VOCAB_EX || {};
const exKeys = Object.keys(VOCAB_EX);
assert.ok(exKeys.length >= 3400, `vocab-examples.js should cover >=3400 words, got ${exKeys.length}`);
assert.ok(Array.isArray(VOCAB_EX.benefit) && VOCAB_EX.benefit[0].length >= 2, 'VOCAB_EX entry has [sentence, sourceLabel]');

// 2. Shared vocab audio & dictionary formatter helper
const auCtx = { window: {}, navigator: { onLine: false } };
vm.runInNewContext(read('assets/vocab-audio.js'), auCtx);
const AU = auCtx.window.AtlasVocabAudio;
assert.ok(AU, 'AtlasVocabAudio exported');
for (const fn of ['speakWord', 'speakSentence', 'stop', 'highlightWord', 'formatPosMeanings', 'formatForms']) {
  assert.equal(typeof AU[fn], 'function', `AtlasVocabAudio.${fn} must be a function`);
}
const hl = AU.highlightWord('People benefited greatly from the reform.', 'benefit', 'benefited');
assert.match(hl, /<mark class="vhl">benefited<\/mark>/, 'highlightWord wraps inflected target word cleanly');
const pos = AU.formatPosMeanings("vt. 放弃, 抛弃\nn. 放任", '放弃');
assert.equal(pos.length, 2, 'formatPosMeanings splits POS lines');
assert.equal(pos[0].pos, 'vt.');
const forms = AU.formatForms('d:abandoned/p:abandoned/i:abandoning/3:abandons');
assert.equal(forms.length, 4, 'formatForms parses ECDICT exchange string');

// 3. Web vocab.html + assets/vocab.js Shanbay upgrade
const vocabHtml = read('vocab.html');
const vocabJs = read('assets/vocab.js');
assert.match(vocabHtml, /data-tab="learn" class="active"/, 'vocab.html defaults to Shanbay learn tab');
assert.match(vocabHtml, /id="accentBtn"/, 'vocab.html provides US/UK accent switcher');
assert.match(vocabHtml, /assets\/vocab-audio\.js/, 'vocab.html loads vocab-audio.js');
assert.match(vocabHtml, /id="wordModal"/, 'vocab.html provides clickable rich Word Detail Modal');
assert.match(vocabJs, /dict-data\.js/, 'vocab.js lazy-loads DICTDB');
assert.match(vocabJs, /vocab-examples\.js/, 'vocab.js lazy-loads VOCAB_EX');
assert.match(vocabJs, /L\.stage\s*===\s*2[\s\S]*vl-hint-box/, 'vocab.js implements Shanbay stage 2 hint (meaning + sentence)');
assert.match(vocabJs, /detailCardInnerHtml[\s\S]*vdet-examples/, 'vocab.js implements Shanbay stage 3 detail card with exam examples');
assert.match(vocabJs, /scheduleRelearn/, 'vocab.js re-queues unknown words inside current session');

// 4. App vocab fix + Shanbay parity (and strict App isolation preserved)
const appHtml = read('app.html');
const appJs = read('assets/app.js');
assert.match(appHtml, /assets\/vocab-audio\.js/, 'app.html loads vocab-audio.js');
assert.match(appJs, /buildVocabIndex[\s\S]*vWordMap/, 'app.js indexes VOCAB.words array into vWordMap by word');
assert.match(appJs, /vocabExamplesFor[\s\S]*vocab-examples\.js/, 'app.js merges VOCAB_EX examples in App vocab');
assert.match(appJs, /vapp-hint-box[\s\S]*vapp-det-card/, 'app.js renders both hint stage and rich detail card in App vocab');
assert.ok(!/target\s*=\s*["']_blank["']/i.test(appJs), 'app.js maintains zero target="_blank" isolation');

// 5. Enriched Politics Timeline datasets & 6-view UI + recitation mask mode
const tlCtx = { window: {} };
vm.runInNewContext(read('assets/timeline-data.js'), tlCtx);
vm.runInNewContext(read('assets/timeline-links.js'), tlCtx);
vm.runInNewContext(read('assets/timeline-compendium.js'), tlCtx);

const TL = tlCtx.window.TIMELINE;
const TLL = tlCtx.window.TIMELINE_LINKS;
const TLC = tlCtx.window.TIMELINE_COMPENDIUM;
assert.ok(TL.events.length >= 65, `timeline-data.js >= 65 events, got ${TL.events.length}`);
assert.ok(TL.events.every(e => Array.isArray(e.figures) && Array.isArray(e.examPoints) && Array.isArray(e.traps)), 'every event carries figures, examPoints, and traps');
assert.ok(TLL.length >= 70, `timeline-links.js >= 70 links, got ${TLL.length}`);
assert.ok(TLC.meetings.length >= 25, `compendium meetings >= 25, got ${TLC.meetings.length}`);
assert.ok(TLC.works.length >= 28, `compendium works >= 28, got ${TLC.works.length}`);
assert.ok(TLC.quotes.length >= 30, `compendium quotes >= 30, got ${TLC.quotes.length}`);
assert.ok(TLC.figures.length >= 20, `compendium figures >= 20, got ${TLC.figures.length}`);
assert.ok(TLC.comparisons.length >= 5, `compendium comparisons >= 5, got ${TLC.comparisons.length}`);

const tlHtml = read('timeline.html');
const tlJs = read('assets/timeline.js');
assert.match(tlHtml, /assets\/timeline-compendium\.js/, 'timeline.html loads timeline-compendium.js');
assert.match(tlHtml, /id="tmaskBtn"/, 'timeline.html provides recitation mask toggle');
assert.match(tlHtml, /id="texpandBtn"/, 'timeline.html provides expand-all toggle');
assert.match(tlHtml, /data-view="comparisons"/, 'timeline.html provides comparisons view');
assert.match(tlJs, /tcard-toggle[\s\S]*tcard-body[\s\S]*expandAll/, 'timeline.js renders collapsible accordion cards');
assert.match(tlJs, /renderMeetingsView[\s\S]*renderWorksView[\s\S]*renderQuotesView[\s\S]*renderFiguresView[\s\S]*renderComparisonsView/, 'timeline.js implements all 6 views');
assert.ok(
  appJs.includes('timeline-compendium.js') && appJs.includes('tlViews') && appJs.includes('tlExpandBtn') && appJs.includes('tlMaskBtn') && appJs.includes('tl-card-head'),
  'app.js timeline implements collapsible cards + 6 views + recitation mask'
);

// 6. Homepage cohesive entries (Vocab, Timeline, More menu, quick bar, 2-col sidebar)
const indexHtml = read('index.html');
const sidebarJs = read('assets/sidebar.js');
assert.match(indexHtml, /href="vocab\.html"[\s\S]*href="timeline\.html"/, 'index.html promotes direct topbar links to vocab and timeline');
assert.match(indexHtml, /id="moreToolsBtn"[\s\S]*id="moreToolsMenu"/, 'index.html groups secondary tools under #moreToolsBtn dropdown');
assert.match(indexHtml, /class="stage-quick-bar"[\s\S]*vocab\.html[\s\S]*timeline\.html/, 'index.html stage-bottom provides unified quick-access bar');
assert.match(indexHtml, /class="side-books-grid"[\s\S]*id="sideNotesBtn"/, 'index.html sidebar upgrades quick links into 2-column grids');
assert.ok(sidebarJs.includes('moreToolsBtn') && sidebarJs.includes('moreToolsMenu') && sidebarJs.includes('sideNotesBtn'), 'sidebar.js handles moreToolsMenu and sideNotesBtn');

// 7. TikTok-style streaming profile & settings hub
const hubJs = read('assets/account-hub.js');
const hubCss = read('assets/account-hub.css');
assert.match(hubJs, /hub-drawer[\s\S]*hub-creator[\s\S]*hub-stats/, 'account-hub.js builds TikTok-style creator header & stats strip');
assert.match(hubJs, /data-htab="space"[\s\S]*data-htab="prefs"[\s\S]*data-htab="settings"/, 'account-hub.js provides 3 segmented TikTok tabs');
assert.match(hubJs, /hubSetPwView[\s\S]*hubSetAiView[\s\S]*hubSetDelView/, 'account-hub.js provides slide-in settings sub-pages');
assert.match(hubCss, /\.hub-drawer[\s\S]*\.tk-switch/, 'account-hub.css defines streaming drawer and pill toggle styles');

const swJs = read('sw.js');
assert.match(swJs, /atlas-sw-v(?:1[4-9]|[2-9]\d)/, 'sw.js at or above atlas-sw-v14');

console.log('vocab-and-timeline tests: ALL PASSED');
