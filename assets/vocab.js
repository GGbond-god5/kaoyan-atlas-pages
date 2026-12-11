(async function () {
  "use strict";
  if (!window.VOCAB) {
    try {
      await new Promise((res, rej) => {
        const sc = document.createElement("script");
        sc.src = "assets/vocab-data.js?v=2";
        sc.onload = res;
        sc.onerror = () => rej(new Error("词库加载失败"));
        document.head.appendChild(sc);
      });
    } catch (e) { document.body.textContent = e.message + "，请检查网络后刷新。"; return; }
  }
  const V = window.VOCAB;
  if (!V) return;
  const WORDS = V.words || [];
  const WORD_MAP = new Map();
  WORDS.forEach(w => { if (w && w.w) WORD_MAP.set(String(w.w).toLowerCase(), w); });
  const TOPICS = V.topics || [];
  const TOPIC_NOTES = new Map();
  TOPICS.forEach(t => {
    (t.groups || []).forEach(g => {
      (g.words || []).forEach(tw => {
        const k = String(tw.w || "").toLowerCase();
        if (!k) return;
        const arr = TOPIC_NOTES.get(k) || [];
        arr.push({ topic: t.title, group: g.name, note: tw.note || "", m: tw.m || "" });
        TOPIC_NOTES.set(k, arr);
      });
    });
  });

  const TOTAL = V.meta.total || WORDS.length;
  const KEY = "atlas.vocab.v1";
  const AU = window.AtlasVocabAudio || {
    speakWord: () => {},
    speakSentence: () => {},
    stop: () => {},
    highlightWord: s => esc(s),
    formatPosMeanings: (dm, m) => (m ? [{ pos: "", text: m }] : []),
    formatForms: () => []
  };

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const lower = w => String(w || "").toLowerCase();
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* ---------------- state ---------------- */
  const fallback = { rec: {}, star: {}, days: {}, dayLog: {}, dailyNew: 20, notes: {}, tts: true, accent: "us" };
  let initial;
  try { initial = await window.AtlasUser.load("vocab", fallback); }
  catch (e) { document.body.textContent = "词汇记录加载失败：" + e.message + "。请检查网络后刷新。"; return; }
  if (window.AtlasUser.guest) {
    const hero = document.querySelector("#vlearnHome .vhero") || document.querySelector(".vhero");
    if (hero) {
      const tip = document.createElement("div");
      tip.className = "vguest";
      tip.innerHTML = '当前为游客模式：词汇进度暂存在本机浏览器。<a href="login.html?next=%2Fvocab.html">登录账号</a> 后可跨设备同步。';
      hero.appendChild(tip);
    }
  }
  const S = Object.assign({}, fallback, initial || {});
  if (!S.rec) S.rec = {};
  if (!S.star) S.star = {};
  if (!S.days) S.days = {};
  if (!S.dayLog) S.dayLog = {};
  if (!S.notes) S.notes = {};
  if (!S.accent) S.accent = "us";

  const legacy = localStorage.getItem(KEY);
  if (legacy) {
    const button = document.createElement("button"); button.className = "vghost"; button.textContent = "导入此浏览器的旧词汇记录";
    const hero = document.querySelector("#vlearnHome .vhero") || document.querySelector(".vhero");
    if (hero) hero.appendChild(button);
    button.addEventListener("click", async () => {
      if (!confirm("旧记录没有账号归属。确认将其导入当前账号？")) return;
      try {
        const data = JSON.parse(legacy);
        if (!data || !data.rec) throw Error("旧记录格式无效");
        for (const key of ["rec", "star", "days"]) S[key] = Object.assign({}, data[key] || {}, S[key] || {});
        await window.AtlasUser.save("vocab", S);
        button.remove(); init(); toast("旧记录已导入");
      } catch (e) { toast("导入失败：" + e.message); }
    });
  }

  const DEFAULT_KEYS = { known: "ArrowLeft", fuzzy: " ", unknown: "ArrowRight", reveal: "Enter", speak: "s", next: "Enter" };
  S.keys = Object.assign({}, DEFAULT_KEYS, S.keys || {});
  let saveTimer = 0, savePending = false;
  function flushSave() { if (!savePending) return; savePending = false; clearTimeout(saveTimer); window.AtlasUser.save("vocab", S).catch(e => toast("同步失败：" + e.message)); }
  function save() { savePending = true; clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 600); }
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave(); });

  const fmtDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = () => fmtDate(new Date());
  const recOf = w => S.rec[lower(w)] || null;
  const isKnown = w => { const r = recOf(w); return !!r && r.l >= 3; };
  const isStar = w => !!S.star[lower(w)];

  function streak() {
    let n = 0;
    const d = new Date();
    if (!S.days[today()]) d.setDate(d.getDate() - 1);
    while (S.days[fmtDate(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  /* ---------------- enrich with DICTDB & VOCAB_EX ---------------- */
  let enrichedReady = false;
  function loadExtraScript(src) {
    return new Promise((res) => {
      const sc = document.createElement("script");
      sc.src = src;
      sc.onload = () => res(true);
      sc.onerror = () => res(false);
      document.head.appendChild(sc);
    });
  }
  function mergeExtraData() {
    const db = (window.DICTDB && window.DICTDB.w) || {};
    const exdb = window.VOCAB_EX || {};
    for (let i = 0; i < WORDS.length; i++) {
      const w = WORDS[i];
      if (!w || !w.w) continue;
      const k = lower(w.w);
      const d = db[k];
      if (d) {
        if (d[0] && !w.p) w.p = d[0];
        if (d[1] && !w.dm) w.dm = d[1];
        if (d[2] && !/^see\b/i.test(d[2]) && !w.en) w.en = d[2];
        if (d[3] && !w.x) w.x = d[3];
      }
      if (exdb[k] && !w.moreEx) w.moreEx = exdb[k];
    }
    enrichedReady = true;
    // If user is currently viewing a word card or modal, refresh enriched fields smoothly
    if (L.started && L.current && L.stage >= 2) renderLearnCard();
    if (modalWord) paintWordModal(modalWord);
  }
  Promise.all([
    window.DICTDB ? Promise.resolve(true) : loadExtraScript("assets/dict-data.js?v=1"),
    window.VOCAB_EX ? Promise.resolve(true) : loadExtraScript("assets/vocab-examples.js?v=1")
  ]).then(mergeExtraData);

  function wordExamples(w) {
    const entry = WORD_MAP.get(lower(w.w)) || w;
    const list = [];
    const seenNorm = new Set();
    function pushEx(en, cn, src, tok) {
      if (!en) return;
      const norm = String(en).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!norm || seenNorm.has(norm)) return;
      seenNorm.add(norm);
      list.push({ en, cn: cn || "", src: src || "真题例句", tok: tok || "" });
    }
    if (entry.ex) pushEx(entry.ex, entry.exCn || "", entry.exSrc || "考研真题例句", entry.w);
    const mined = (entry.moreEx && entry.moreEx.length) ? entry.moreEx : ((window.VOCAB_EX || {})[lower(entry.w)] || []);
    for (let i = 0; i < mined.length; i++) {
      const row = mined[i];
      if (Array.isArray(row)) pushEx(row[0], row[3] || "", row[1] || "考研真题", row[2] || "");
    }
    return list;
  }

  /* ---------------- stats & audio ---------------- */
  function dueWordsCount() {
    const now = Date.now();
    let n = 0;
    for (let i = 0; i < WORDS.length; i++) {
      const r = recOf(WORDS[i].w);
      if (r && (r.d || 0) <= now && (r.l || 0) < 5) n++;
    }
    return n;
  }

  function updateStats() {
    const known = WORDS.filter(w => isKnown(w.w)).length;
    const mastered = WORDS.filter(w => { const r = recOf(w.w); return r && (r.l || 0) >= 5; }).length;
    const star = Object.keys(S.star).length;
    const t = S.days[today()] || 0;
    const due = dueWordsCount();
    const quota = S.dailyNew || 20;
    const dl = S.dayLog[today()] || { new: 0, review: 0 };
    const newLeft = Math.max(0, quota - (dl.new || 0));

    $("#vstats").innerHTML = `已掌握 <b>${known}</b> · 生词 <b>${star}</b> · 今日 <b>${t}</b>`;
    const pct = TOTAL ? (known / TOTAL * 100) : 0;
    const bar = $("#vprogBar"); if (bar) bar.style.width = pct.toFixed(2) + "%";
    const pt = $("#vprogText"); if (pt) pt.textContent = `今日新词 ${dl.new || 0} / ${quota} · 待复习 ${due} · 连续 ${streak()} 天`;

    if ($("#vlKnownNum")) $("#vlKnownNum").textContent = known;
    if ($("#vlTotalNum")) $("#vlTotalNum").textContent = TOTAL;
    if ($("#vlDue")) $("#vlDue").textContent = due;
    if ($("#vlNewLeft")) $("#vlNewLeft").textContent = newLeft;
    if ($("#vlTodayDone")) $("#vlTodayDone").textContent = t;
    if ($("#vlMastered")) $("#vlMastered").textContent = mastered;

    const est = $("#vlEstimate");
    if (est) {
      const learned = Object.keys(S.rec || {}).length;
      const left = Math.max(0, TOTAL - learned);
      const days = Math.ceil(left / Math.max(1, quota));
      const d = new Date(); d.setDate(d.getDate() + days);
      est.textContent = `剩余 ${left} 词 · 按每天 ${quota} 新词约 ${days} 天刷完（预计 ${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日）`;
    }
    $$("#vlQuotas button").forEach(b => b.classList.toggle("on", Number(b.dataset.q) === Number(quota)));
  }

  function speak(word, forceAccent) {
    AU.speakWord(word, { enabled: S.tts, accent: forceAccent || S.accent || "us" });
  }
  function speakSent(sent) {
    AU.speakSentence(sent, { enabled: S.tts, accent: S.accent || "us" });
  }
  const SPK = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 6v4h2l3 3V3L5 6H3z" fill="currentColor"/><path d="M11 5.5c1 .8 1 4.2 0 5" stroke="currentColor" fill="none" stroke-width="1.2" stroke-linecap="round"/></svg>';

  function keyLabel(key) {
    if (!key) return "未设置";
    if (key === " ") return "Space";
    if (key === "ArrowLeft") return "←";
    if (key === "ArrowRight") return "→";
    if (key === "ArrowUp") return "↑";
    if (key === "ArrowDown") return "↓";
    if (key === "Enter") return "Enter";
    if (key === "Escape") return "Esc";
    return key.length === 1 ? key.toUpperCase() : key;
  }
  function keyMatch(e, action) {
    const k = S.keys[action];
    if (!k) return false;
    const pressed = e.key === " " ? " " : (e.key.length === 1 ? e.key.toLowerCase() : e.key);
    return pressed === k;
  }

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  function toast(msg) {
    const el = $("#vtoast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  /* ---------------- grade ---------------- */
  function grade(word, level, assisted = false) {
    const k = lower(word);
    const isNew = !S.rec[k];
    const r = S.rec[k] || { l: 0, d: 0, seen: 0, ok: 0, w: 0 };
    const prevSnapshot = Object.assign({}, r);
    r.seen += 1;
    if (level === "easy") {
      r.ok += 1;
      r.l = 5;
    } else if (level === "known" && !assisted) {
      r.ok += 1;
      r.l = Math.min(5, (r.l || 0) + 1);
    } else if (level === "known" || level === "fuzzy") {
      if (assisted) r.assisted = (r.assisted || 0) + 1;
      r.l = Math.max(1, r.l || 0);
    } else {
      r.l = 0;
      r.w = (r.w || 0) + 1;
    }
    const days = [0, 1, 2, 4, 7, 15][r.l] || 15;
    r.d = Date.now() + days * 86400000;
    S.rec[k] = r;
    S.days[today()] = (S.days[today()] || 0) + 1;
    const dl = S.dayLog[today()] || { new: 0, review: 0 };
    if (isNew) dl.new += 1; else dl.review += 1;
    S.dayLog[today()] = dl;
    save();
    updateStats();
    return { prevSnapshot, isNew };
  }

  function toggleStar(word) {
    const k = lower(word);
    if (S.star[k]) delete S.star[k]; else S.star[k] = 1;
    save();
    updateStats();
    return !!S.star[k];
  }

  /* ---------------- tabs ---------------- */
  function showTab(id) {
    $$(".vtabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === id));
    $$(".vpanel").forEach(p => p.classList.toggle("active", p.id === "tab-" + id));
    if (id === "book") renderBook();
    if (id === "learn") updateStats();
    if (id === "test" && T.queue.length === 0 && $("#vresult").hidden === false) {
      $("#vresult").hidden = true;
      $("#vsetup").hidden = false;
    }
    if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }
  $$(".vtabs button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));

  /* ---------------- rich detail renderer (reused in Stage 3 & Word Modal) ---------------- */
  function detailCardInnerHtml(entry, opts = {}) {
    const full = WORD_MAP.get(lower(entry.w)) || entry;
    const k = lower(full.w);
    const star = isStar(full.w);
    const r = recOf(full.w);
    const lvl = (r && r.l) || 0;
    const dots = [0, 1, 2, 3, 4].map(i => `<i class="${i < lvl ? "on" : ""}"></i>`).join("");
    const posList = AU.formatPosMeanings(full.dm, full.m);
    const forms = AU.formatForms(full.x);
    const exs = wordExamples(full);
    const tnotes = TOPIC_NOTES.get(k) || [];
    const userNote = S.notes[k] || "";

    return `
      <div class="vdet-head">
        <div>
          <div class="vdet-word">${esc(full.w)} <span class="vmaster-dots" title="掌握度 ${lvl}/5">${dots}</span></div>
          <div class="vl-phon-row" style="justify-content:flex-start;margin:6px 0 0">
            <button type="button" class="vl-phon-btn" data-dspk="us">美 ${full.p ? `<em>/${esc(full.p)}/</em>` : ""} ${SPK}</button>
            <button type="button" class="vl-phon-btn" data-dspk="uk">英 ${SPK}</button>
            ${full.z ? `<span class="vl-tag exam">真题 ${full.z} 次</span>` : ""}
            ${full.e ? `<span class="vl-tag">${esc(full.e)}</span>` : ""}
          </div>
        </div>
        <div class="vdet-ops">
          <button type="button" class="vl-star-btn${star ? " on" : ""}" data-dstar="${esc(full.w)}">${star ? "★ 已收藏" : "☆ 生词本"}</button>
          ${opts.showUndo ? `<button type="button" class="vmini" data-dundo="1">记错了，重新记</button>` : ""}
          <button type="button" class="vl-slash-btn" data-deasy="${esc(full.w)}" title="标记为完全掌握（5 级）">斩词</button>
        </div>
      </div>

      <div class="vdet-sec">
        <div class="vdet-label">词义与词性</div>
        <div class="vpos-list">
          ${posList.map(p => `<div class="vpos-row">${p.pos ? `<span class="vpos-badge">${esc(p.pos)}</span>` : ""}<span>${esc(p.text)}</span></div>`).join("")}
        </div>
        ${full.en ? `<div class="vdet-en">EN: ${esc(full.en)}</div>` : ""}
        ${forms.length ? `<div class="vdet-forms">${forms.map(f => `<span class="vdet-form">${esc(f.label)}：<b>${esc(f.value)}</b></span>`).join("")}</div>` : ""}
      </div>

      <div class="vdet-sec">
        <div class="vdet-label">真题例句与语境 (${exs.length})</div>
        <div class="vdet-examples">
          ${exs.length
            ? exs.map(ex => `
              <div class="vex-card">
                <div class="vex-head">
                  <span class="vex-src">${esc(ex.src)}</span>
                  <button type="button" class="vex-spk" data-dsent="${esc(ex.en)}">${SPK} 朗读句子</button>
                </div>
                <p class="vex-en">${AU.highlightWord(ex.en, full.w, ex.tok)}</p>
                ${ex.cn ? `<p class="vex-cn">${esc(ex.cn)}</p>` : ""}
              </div>`).join("")
            : `<div class="vex-card"><p class="vex-en">${full.en ? esc(full.en) : "大纲核心词汇，建议结合词根/词缀及真题语境对比记忆。"}</p><p class="vex-cn">${esc(full.m)}</p></div>`}
        </div>
      </div>

      ${(full.n || tnotes.length) ? `
      <div class="vdet-sec">
        <div class="vdet-label">考研专题精析</div>
        <div class="vdet-topic">
          ${full.n ? `<div><b>要点：</b>${esc(full.n)}</div>` : ""}
          ${tnotes.map(tn => `<div><b>${esc(tn.group)}</b>：${esc(tn.note || tn.m)}</div>`).join("")}
        </div>
      </div>` : ""}

      <div class="vdet-sec">
        <div class="vdet-label">我的助记 / 笔记</div>
        <div class="vdet-note-wrap">
          <input type="text" id="${opts.noteInputId || "vdetNoteInp"}" maxlength="120" placeholder="写下词根联想、易混词对比或做题笔记…" value="${esc(userNote)}">
          <button type="button" data-dsavenote="${esc(full.w)}">保存笔记</button>
        </div>
      </div>`;
  }

  function wireDetailContainer(host, entry, callbacks = {}) {
    const noteId = callbacks.noteInputId || "vdetNoteInp";
    host.onclick = (e) => {
      const spk = e.target.closest("[data-dspk]");
      if (spk) { speak(entry.w, spk.dataset.dspk); return; }
      const sent = e.target.closest("[data-dsent]");
      if (sent) { speakSent(sent.dataset.dsent); return; }
      const st = e.target.closest("[data-dstar]");
      if (st) {
        const on = toggleStar(entry.w);
        st.classList.toggle("on", on);
        st.textContent = on ? "★ 已收藏" : "☆ 生词本";
        toast(on ? "已收进生词本" : "已移出生词本");
        return;
      }
      const undo = e.target.closest("[data-dundo]");
      if (undo && callbacks.onUndo) { callbacks.onUndo(); return; }
      const easy = e.target.closest("[data-deasy]");
      if (easy && callbacks.onEasy) { callbacks.onEasy(); return; }
      const saveBtn = e.target.closest("[data-dsavenote]");
      if (saveBtn) {
        const inp = document.getElementById(noteId);
        if (inp) {
          S.notes[lower(entry.w)] = inp.value.trim();
          save();
          toast("笔记已保存");
        }
      }
    };
  }

  /* ---------------- Word Detail Modal ---------------- */
  let modalWord = null;
  function openWordModal(wordOrEntry) {
    const entry = typeof wordOrEntry === "string" ? WORD_MAP.get(lower(wordOrEntry)) : wordOrEntry;
    if (!entry) return;
    modalWord = entry;
    paintWordModal(entry);
    $("#wordModal").hidden = false;
    speak(entry.w);
  }
  function paintWordModal(entry) {
    const body = $("#wordModalBody");
    body.innerHTML = detailCardInnerHtml(entry, { noteInputId: "vmodalNoteInp" });
    wireDetailContainer(body, entry, {
      noteInputId: "vmodalNoteInp",
      onEasy: () => {
        grade(entry.w, "easy");
        toast("已标为太简单（5级掌握）");
        paintWordModal(entry);
      }
    });
  }
  function closeWordModal() {
    modalWord = null;
    $("#wordModal").hidden = true;
    AU.stop();
  }
  $("#wordModalClose").addEventListener("click", closeWordModal);
  $("#wordModal").addEventListener("click", e => { if (e.target.id === "wordModal") closeWordModal(); });

  /* ---------------- Shanbay 3-Stage Daily Learn ---------------- */
  const L = {
    queue: [], i: 0, stage: 1, current: null,
    knownN: 0, fuzzyN: 0, unknownN: 0, wrong: [],
    started: false, skipDetailOnKnown: false, lastOutcome: "", lastSnapshot: null, pool: "exam"
  };

  function buildLearnQueue(pool, extra = false) {
    const now = Date.now();
    const quota = S.dailyNew || 20;
    const dl = S.dayLog[today()] || { new: 0, review: 0 };
    const newLeft = extra ? 20 : Math.max(0, quota - (dl.new || 0));
    const list = poolWords(pool);
    const due = [], fresh = [], later = [];
    list.forEach(w => {
      const r = recOf(w.w);
      if (r && (r.d || 0) <= now && (r.l || 0) < 5) due.push(w);
      else if (!r) fresh.push(w);
      else later.push(w);
    });
    if (pool !== "exam") { shuffle(due); shuffle(fresh); }
    shuffle(later);
    const revCap = extra ? 10 : Math.max(20, quota * 3 + 10);
    let q = due.slice(0, revCap).concat(fresh.slice(0, newLeft));
    if (!q.length && extra) q = later.slice(0, 20);
    return q.map(w => ({ word: w, relearn: false, hinted: false }));
  }

  function startLearn(pool, extra = false) {
    const q = buildLearnQueue(pool, extra);
    if (!q.length) {
      toast("今日计划已清零！点「超额学一组」或切换词库继续");
      return;
    }
    Object.assign(L, {
      queue: q, i: 0, stage: 1, current: null,
      knownN: 0, fuzzyN: 0, unknownN: 0, wrong: [],
      started: true, lastOutcome: "", lastSnapshot: null, pool
    });
    $("#vlearnHome").hidden = true;
    $("#vlearnResult").hidden = true;
    $("#vlearnRun").hidden = false;
    showTab("learn");
    renderLearnCard(true);
  }

  function renderLearnCard(speakNow = false) {
    if (L.i >= L.queue.length) return finishLearn();
    const item = L.queue[L.i];
    const w = WORD_MAP.get(lower(item.word.w)) || item.word;
    L.current = item;
    $("#vlRunMeta").textContent = `${L.i + 1} / ${L.queue.length} · ${item.relearn ? "当组巩固" : (recOf(w.w) ? "复习" : "新词")}`;
    $("#vlRunScore").textContent = `认识 ${L.knownN} · 提示 ${L.fuzzyN} · 需重记 ${L.unknownN}`;
    $("#vlBar").style.width = (L.i / L.queue.length * 100) + "%";

    const host = $("#vlearnCardHost");
    const acts = $("#vlActions");
    const star = isStar(w.w);
    const tnotes = TOPIC_NOTES.get(lower(w.w)) || [];

    if (L.stage === 1 || L.stage === 2) {
      const exs = L.stage === 2 ? wordExamples(w) : [];
      const firstEx = exs[0] || null;
      host.innerHTML = `
        <div class="vl-card vl-prompt">
          <span class="vl-queue-tag ${item.relearn ? "relearn" : (recOf(w.w) ? "review" : "")}">${item.relearn ? "当组重记" : (recOf(w.w) ? "到期复习" : "新词")}</span>
          <div class="vl-top-corner">
            <button type="button" class="vl-slash-btn" id="vlEasyPrompt" title="太简单，直接掌握">斩词</button>
            <button type="button" class="vl-star-btn${star ? " on" : ""}" id="vlStarPrompt">${star ? "★" : "☆"}</button>
          </div>
          <div class="vl-word">${esc(w.w)}</div>
          <div class="vl-phon-row">
            <button type="button" class="vl-phon-btn" data-lspk="us">美 ${w.p ? `<em>/${esc(w.p)}/</em>` : ""} ${SPK}</button>
            <button type="button" class="vl-phon-btn" data-lspk="uk">英 ${SPK}</button>
          </div>
          <div class="vl-meta-tags">
            ${w.z ? `<span class="vl-tag exam">真题 ${w.z} 次</span>` : ""}
            ${w.e ? `<span class="vl-tag">${esc(w.e)}</span>` : ""}
            ${w.a ? `<span class="vl-tag">学术</span>` : ""}
            ${tnotes.length ? `<span class="vl-tag rare">有考研专题要点</span>` : ""}
          </div>
          ${L.stage === 2 ? `
          <div class="vl-hint-box">
            <div class="vl-hint-kicker">💡 释义与语境提示</div>
            <div class="vl-hint-mean">${esc(w.m || "")}</div>
            ${firstEx ? `
            <div class="vl-hint-sent">
              <p>${AU.highlightWord(firstEx.en, w.w, firstEx.tok)} <small style="color:var(--ink3)">[${esc(firstEx.src)}]</small></p>
              <button type="button" class="vex-spk" id="vlHintSentSpk">${SPK}</button>
            </div>` : ""}
          </div>` : ""}
        </div>`;

      host.querySelectorAll("[data-lspk]").forEach(b => b.addEventListener("click", () => speak(w.w, b.dataset.lspk)));
      const hs = document.getElementById("vlHintSentSpk");
      if (hs && firstEx) hs.addEventListener("click", () => speakSent(firstEx.en));
      $("#vlStarPrompt").addEventListener("click", () => { toggleStar(w.w); renderLearnCard(false); });
      $("#vlEasyPrompt").addEventListener("click", () => learnAction("easy"));

      if (L.stage === 1) {
        acts.innerHTML = `
          <div class="vl-grade3">
            <button type="button" class="vl-gbtn known" data-lact="known"><span>认识</span><small>${keyLabel(S.keys.known)} / 1</small></button>
            <button type="button" class="vl-gbtn hint" data-lact="hint"><span>提示一下</span><small>${keyLabel(S.keys.fuzzy)} / 2</small></button>
            <button type="button" class="vl-gbtn unknown" data-lact="unknown"><span>不认识</span><small>${keyLabel(S.keys.unknown)} / 3</small></button>
          </div>`;
      } else {
        acts.innerHTML = `
          <div class="vl-grade2">
            <button type="button" class="vl-gbtn known" data-lact="recalled"><span>想起来了（看详情卡）</span><small>${keyLabel(S.keys.known)} / 1</small></button>
            <button type="button" class="vl-gbtn unknown" data-lact="unknown"><span>还是不认识（看详情卡）</span><small>${keyLabel(S.keys.unknown)} / 3</small></button>
          </div>`;
      }
      if (speakNow) speak(w.w);
    } else {
      host.innerHTML = `<div class="vl-card">${detailCardInnerHtml(w, {
        showUndo: L.lastOutcome === "known",
        noteInputId: "vlearnNoteInp"
      })}</div>`;
      wireDetailContainer(host.querySelector(".vl-card"), w, {
        noteInputId: "vlearnNoteInp",
        onUndo: () => {
          // 误点认识 → 撤回并记为不认识 + 当组重排
          const r = recOf(w.w);
          if (r) { r.l = 0; r.w = (r.w || 0) + 1; r.d = Date.now(); S.rec[lower(w.w)] = r; save(); updateStats(); }
          if (L.knownN > 0) L.knownN--;
          L.unknownN++;
          L.wrong.push({ w: w.w, m: w.m });
          scheduleRelearn(item);
          toast("已改为需巩固，稍后本组重现");
          L.i++;
          L.stage = 1;
          renderLearnCard(true);
        },
        onEasy: () => {
          grade(w.w, "easy");
          toast("已标为太简单（5级掌握）");
          L.i++;
          L.stage = 1;
          renderLearnCard(true);
        }
      });
      acts.innerHTML = `
        <div class="vl-next-bar">
          <button type="button" class="vprimary" data-lact="next">下一个 → (${keyLabel(S.keys.next)})</button>
        </div>`;
    }
  }

  function scheduleRelearn(item) {
    if (item.relearn) return; // Avoid infinite re-loop if already re-queued once
    const copy = { word: item.word, relearn: true, hinted: false };
    const insertAt = Math.min(L.queue.length, L.i + 4);
    L.queue.splice(insertAt, 0, copy);
  }

  function learnAction(act) {
    if (!L.started || !L.current) return;
    const item = L.current;
    const w = WORD_MAP.get(lower(item.word.w)) || item.word;

    if (act === "hint" && L.stage === 1) {
      item.hinted = true;
      L.stage = 2;
      renderLearnCard(false);
      return;
    }
    if (act === "known") {
      grade(w.w, "known", false);
      L.knownN++;
      L.lastOutcome = "known";
      if (L.skipDetailOnKnown) {
        L.i++; L.stage = 1;
        renderLearnCard(true);
      } else {
        L.stage = 3;
        renderLearnCard(false);
      }
      return;
    }
    if (act === "recalled") {
      grade(w.w, "fuzzy", true);
      L.fuzzyN++;
      L.lastOutcome = "fuzzy";
      L.stage = 3;
      renderLearnCard(false);
      return;
    }
    if (act === "unknown") {
      grade(w.w, "unknown", item.hinted);
      L.unknownN++;
      L.lastOutcome = "unknown";
      if (!L.wrong.some(x => lower(x.w) === lower(w.w))) L.wrong.push({ w: w.w, m: w.m });
      scheduleRelearn(item);
      L.stage = 3;
      renderLearnCard(false);
      return;
    }
    if (act === "easy") {
      grade(w.w, "easy", false);
      L.knownN++;
      toast("已斩词（5级掌握）");
      L.i++; L.stage = 1;
      renderLearnCard(true);
      return;
    }
    if (act === "next") {
      L.i++; L.stage = 1;
      renderLearnCard(true);
    }
  }

  function finishLearn() {
    L.started = false;
    AU.stop();
    $("#vlearnRun").hidden = true;
    $("#vlearnResult").hidden = false;
    const n = L.queue.length;
    $("#vlearnResult").innerHTML = `
      <div class="vkicker">DAILY SESSION COMPLETE</div>
      <h2>本组背词完成</h2>
      <div class="vscore">共处理 ${n} 次出词 · 认识 ${L.knownN} · 提示后想起 ${L.fuzzyN} · 需重记 ${L.unknownN}</div>
      ${L.wrong.length ? `<div class="vwronglist">${L.wrong.map(x => `<div><b data-open-word="${esc(x.w)}" style="cursor:pointer">${esc(x.w)}</b><span>${esc(x.m)}</span></div>`).join("")}</div>` : `<p class="vscore">全部过关，记忆稳步巩固中！</p>`}
      <div class="va">
        <button class="vprimary" id="vlAgainBtn">再来一组 (20 词)</button>
        ${L.wrong.length ? `<button class="vghost" id="vlRetryWrongBtn">只刷本组生词</button>` : ""}
        <button class="vghost" id="vlBackHomeBtn">回背词首页</button>
      </div>`;
    $("#vlAgainBtn").addEventListener("click", () => startLearn(L.pool, true));
    const rw = $("#vlRetryWrongBtn");
    if (rw) rw.addEventListener("click", () => {
      L.queue = L.wrong.map(x => ({ word: WORD_MAP.get(lower(x.w)) || x, relearn: true, hinted: false }));
      L.i = 0; L.stage = 1; L.started = true; L.knownN = 0; L.fuzzyN = 0; L.unknownN = 0; L.wrong = [];
      $("#vlearnResult").hidden = true;
      $("#vlearnRun").hidden = false;
      renderLearnCard(true);
    });
    $("#vlBackHomeBtn").addEventListener("click", () => {
      $("#vlearnResult").hidden = true;
      $("#vlearnHome").hidden = false;
      updateStats();
    });
  }

  $("#vlActions").addEventListener("click", e => {
    const b = e.target.closest("[data-lact]");
    if (b) learnAction(b.dataset.lact);
  });
  $("#vlStart").addEventListener("click", () => startLearn($("#vlPool").value, false));
  $("#vlExtra").addEventListener("click", () => startLearn($("#vlPool").value, true));
  $("#vlQuit").addEventListener("click", () => {
    L.started = false; AU.stop();
    $("#vlearnRun").hidden = true;
    $("#vlearnHome").hidden = false;
    updateStats();
  });
  $("#vlSkipToggle").addEventListener("click", () => {
    L.skipDetailOnKnown = !L.skipDetailOnKnown;
    $("#vlSkipToggle").classList.toggle("on", L.skipDetailOnKnown);
    $("#vlSkipToggle").textContent = L.skipDetailOnKnown ? "认识直跳下一词" : "认识进卡片";
  });
  $("#vlQuotas").addEventListener("click", e => {
    const b = e.target.closest("[data-q]");
    if (!b) return;
    S.dailyNew = Number(b.dataset.q) || 20;
    save();
    updateStats();
    toast(`每日新词量已设为 ${S.dailyNew} 词`);
  });
  $("#vlearnResult").addEventListener("click", e => {
    const w = e.target.closest("[data-open-word]");
    if (w) openWordModal(w.dataset.openWord);
  });

  /* ---------------- list ---------------- */
  const listState = { f: "all", q: "", sort: "exam", letter: "", limit: 80 };
  const cmp = {
    freq: (a, b) => b.f - a.f || a.w.localeCompare(b.w),
    score: (a, b) => b.s - a.s || b.f - a.f,
    exam: (a, b) => b.z - a.z || b.f - a.f,
    alpha: (a, b) => a.w.localeCompare(b.w),
  };

  function filtered() {
    const q = listState.q.trim().toLowerCase();
    return WORDS.filter(w => {
      if (listState.letter && !w.w.toLowerCase().startsWith(listState.letter)) return false;
      if (q && !(w.w.toLowerCase().includes(q) || (w.m || "").includes(q))) return false;
      const r = recOf(w.w);
      switch (listState.f) {
        case "high": return w.f >= 40;
        case "exam": return w.z > 0;
        case "acad": return !!w.a;
        case "adv": return !!w.v;
        case "new": return !r || r.l < 1;
        case "known": return !!r && r.l >= 3;
        case "star": return isStar(w.w);
        default: return true;
      }
    }).sort(cmp[listState.sort] || cmp.freq);
  }

  function rowHtml(w) {
    const known = isKnown(w.w);
    const star = isStar(w.w);
    return `<div class="vrow${known ? " known" : ""}" data-w="${esc(w.w)}">
      <button class="vspeak" data-speak="${esc(w.w)}" aria-label="发音">${SPK}</button>
      <div class="vw">
        <button type="button" class="vlist-word-btn" data-open-word="${esc(w.w)}">${esc(w.w)}</button>
        ${w.p ? `<span class="valt">/${esc(w.p)}/</span>` : (w.alt ? `<span class="valt">${esc(w.alt)}</span>` : "")}
        ${w.e ? `<span class="vcefr">${esc(w.e)}</span>` : ""}
      </div>
      <div class="vm">${esc(w.m)}${w.n ? `<i class="vnote">${esc(w.n)}</i>` : ""}
        ${w.ex ? `<details class="vex"><summary title="真题例句">例</summary><p>${AU.highlightWord(w.ex, w.w, w.w)}</p><p class="excn">${esc(w.exCn || "")}</p><small>${esc(w.exSrc || "")}</small></details>` : ""}
      </div>
      <div class="vb">${w.z ? `<span class="vb-exam">真题 ${w.z}</span>` : ""}${w.a ? `<span>学术</span>` : ""}${w.v ? `<span>高级</span>` : ""}</div>
      <div class="va">
        <button data-grade="known">认识</button>
        <button data-grade="unknown">不认识</button>
        <button data-star class="${star ? "on" : ""}" aria-label="生词本">${star ? "★" : "☆"}</button>
      </div>
    </div>`;
  }

  function renderList() {
    const rows = filtered();
    const slice = rows.slice(0, listState.limit);
    $("#vlist").innerHTML = slice.map(rowHtml).join("");
    $("#vcount").textContent = `当前 ${rows.length} 词 · 显示 ${slice.length}`;
    $("#vmore").hidden = slice.length >= rows.length;
  }

  $("#vsearch").addEventListener("input", e => {
    clearTimeout(window.__vsearchT);
    window.__vsearchT = setTimeout(() => { listState.q = e.target.value; listState.limit = 80; renderList(); }, 120);
  });
  $("#vsort").addEventListener("change", e => { listState.sort = e.target.value; renderList(); });
  $("#vchips").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    listState.f = b.dataset.f; listState.limit = 80;
    $$("#vchips button").forEach(x => x.classList.toggle("on", x === b));
    renderList();
  });
  $("#vmore").addEventListener("click", () => { listState.limit += 80; renderList(); });

  const letters = ["", ..."abcdefghijklmnopqrstuvwxyz".split("")];
  $("#valpha").innerHTML = letters.map(L => `<button data-letter="${L}" class="${L === "" ? "on" : ""}">${L === "" ? "全部" : L.toUpperCase()}</button>`).join("");
  $("#valpha").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    listState.letter = b.dataset.letter; listState.limit = 80;
    $$("#valpha button").forEach(x => x.classList.toggle("on", x === b));
    renderList();
  });

  $("#vlist").addEventListener("click", e => {
    const openBtn = e.target.closest("[data-open-word]");
    if (openBtn) { openWordModal(openBtn.dataset.openWord); return; }
    const speakBtn = e.target.closest("[data-speak]");
    if (speakBtn) { speak(speakBtn.dataset.speak); return; }
    const g = e.target.closest("[data-grade]");
    if (g) {
      const row = g.closest(".vrow");
      grade(row.dataset.w, g.dataset.grade);
      row.classList.toggle("known", g.dataset.grade === "known" ? true : isKnown(row.dataset.w));
      toast(g.dataset.grade === "known" ? "已标记认识" : "已加入错词");
      return;
    }
    const st = e.target.closest("[data-star]");
    if (st) {
      const row = st.closest(".vrow");
      const on = toggleStar(row.dataset.w);
      st.classList.toggle("on", on);
      st.textContent = on ? "★" : "☆";
      toast(on ? "已收进生词本" : "已移出生词本");
    }
  });

  /* ---------------- topics ---------------- */
  function topicWordCount(t) { return (t.groups || []).reduce((n, g) => n + (g.words || []).length, 0); }

  function renderTopicGrid() {
    $("#vtopicGrid").innerHTML = TOPICS.map(t => `
      <button class="vtcard" data-topic="${esc(t.id)}">
        <div class="vtk">${esc((t.id || "").toUpperCase())}</div>
        <h2>${esc(t.title)}</h2>
        <p>${esc(t.intro)}</p>
        <div class="vtm">${(t.groups || []).length} 组 · ${topicWordCount(t)} 词</div>
      </button>`).join("");
  }

  function topicWords(t) {
    const out = [];
    (t.groups || []).forEach(g => (g.words || []).forEach(w => {
      const base = WORD_MAP.get(lower(w.w)) || {};
      out.push(Object.assign({}, base, { w: w.w, m: w.m, note: w.note || "", group: g.name }));
    }));
    return out;
  }

  function openTopic(id) {
    const t = TOPICS.find(x => x.id === id);
    if (!t) return;
    $("#vtopicGrid").hidden = true;
    const detail = $("#vtopicDetail");
    detail.hidden = false;
    detail.innerHTML = `
      <button class="vtback" id="vtback">← 返回专题</button>
      <div class="vtd-head">
        <div class="vkicker">TOPIC</div>
        <h1>${esc(t.title)}</h1>
        <p>${esc(t.intro)}</p>
      </div>
      ${(t.groups || []).map(g => `
        <section class="vgroup">
          <h3>${esc(g.name)}</h3>
          ${g.note ? `<p class="vgnote">${esc(g.note)}</p>` : ""}
          <div class="vgwords">
            ${(g.words || []).map(w => `
              <div class="vgword">
                <button class="vspeak" data-speak="${esc(w.w)}">${SPK}</button>
                <div><button type="button" class="vlist-word-btn" style="font-size:14px" data-open-word="${esc(w.w)}">${esc(w.w)}</button><div class="vgm">${esc(w.m)}</div></div>
                <div class="vgn">${esc(w.note || "")}</div>
              </div>`).join("")}
          </div>
        </section>`).join("")}
      <div class="vtd-actions">
        <button class="vprimary" data-topic-learn="${esc(t.id)}">扇贝背这组</button>
        <button class="vghost" data-topic-test="${esc(t.id)}">卡片自测 · 20 词</button>
        <button class="vghost" id="vtback2">返回专题</button>
      </div>`;
    detail.scrollIntoView({ block: "start" });
  }

  $("#vtopicGrid").addEventListener("click", e => {
    const card = e.target.closest("[data-topic]");
    if (card) openTopic(card.dataset.topic);
  });
  $("#vtopicDetail").addEventListener("click", e => {
    if (e.target.closest("#vtback") || e.target.closest("#vtback2")) {
      $("#vtopicDetail").hidden = true;
      $("#vtopicGrid").hidden = false;
      return;
    }
    const openBtn = e.target.closest("[data-open-word]");
    if (openBtn) {
      const wObj = WORD_MAP.get(lower(openBtn.dataset.openWord)) || { w: openBtn.dataset.openWord, m: (openBtn.nextElementSibling && openBtn.nextElementSibling.textContent) || "" };
      openWordModal(wObj);
      return;
    }
    const speakBtn = e.target.closest("[data-speak]");
    if (speakBtn) { speak(speakBtn.dataset.speak); return; }
    const learnBtn = e.target.closest("[data-topic-learn]");
    if (learnBtn) {
      const t = TOPICS.find(x => x.id === learnBtn.dataset.topicLearn);
      const list = topicWords(t).slice(0, 30);
      L.queue = list.map(w => ({ word: w, relearn: false, hinted: false }));
      L.i = 0; L.stage = 1; L.started = true; L.knownN = 0; L.fuzzyN = 0; L.unknownN = 0; L.wrong = []; L.pool = "topic";
      $("#vlearnHome").hidden = true; $("#vlearnResult").hidden = true; $("#vlearnRun").hidden = false;
      showTab("learn");
      renderLearnCard(true);
      return;
    }
    const testBtn = e.target.closest("[data-topic-test]");
    if (testBtn) {
      const t = TOPICS.find(x => x.id === testBtn.dataset.topicTest);
      const list = topicWords(t);
      startTest("topic", "card", Math.min(20, list.length), list);
    }
  });

  /* ---------------- test (choice / spell / listen / card) ---------------- */
  const T = { queue: [], i: 0, correct: 0, assisted: 0, wrong: [], mode: "choice", pool: "exam", revealed: false, answered: false, current: null, started: false };
  let mode = "choice", count = 20;

  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function poolWords(pool) {
    if (pool === "all") return WORDS.slice();
    if (pool === "high") return WORDS.filter(w => w.f >= 40);
    if (pool === "exam") return WORDS.filter(w => w.z > 0).sort((a, b) => b.z - a.z || b.f - a.f);
    if (pool === "star") return WORDS.filter(w => isStar(w.w));
    if (pool === "wrong") return WORDS.filter(w => { const r = recOf(w.w); return !!r && (r.w || 0) > 0; });
    if (pool === "due") {
      const now = Date.now();
      return WORDS.filter(w => {
        const r = recOf(w.w);
        return !r || (r.d <= now && (r.l || 0) < 5);
      });
    }
    return WORDS.slice();
  }

  function buildQueue(pool, n, preset) {
    let list = preset ? preset.slice() : poolWords(pool).slice();
    const now = Date.now();
    const due = [], fresh = [], later = [];
    list.forEach(w => {
      const r = recOf(w.w);
      if (r && (r.d || 0) <= now && (r.l || 0) < 5) due.push(w);
      else if (!r) fresh.push(w);
      else later.push(w);
    });
    shuffle(due); shuffle(fresh); shuffle(later);
    return due.concat(fresh, later).slice(0, n);
  }

  function setMode(m) {
    mode = m;
    $$("#vmodes button").forEach(b => b.classList.toggle("on", b.dataset.mode === m));
  }
  function setCount(n) {
    count = n;
    $$("#vcounts button").forEach(b => b.classList.toggle("on", Number(b.dataset.n) === n));
  }
  $$("#vmodes button").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
  $$("#vcounts button").forEach(b => b.addEventListener("click", () => setCount(Number(b.dataset.n))));

  $("#vstart").addEventListener("click", () => {
    const pool = $("#vpool").value;
    startTest(pool, mode, count);
  });

  function startTest(pool, m, n, preset) {
    const queue = buildQueue(pool, n, preset);
    if (!queue.length) { toast("这个范围暂时没有词，换一个词库试试"); return; }
    Object.assign(T, { queue, i: 0, correct: 0, assisted: 0, wrong: [], mode: m, pool, revealed: false, answered: false, current: null, started: true });
    $("#vsetup").hidden = true;
    $("#vresult").hidden = true;
    $("#vrun").hidden = false;
    showTab("test");
    renderCard();
  }

  function currentWord() { return T.queue[T.i]; }

  function distractors(word, field, n) {
    const pool = WORDS.filter(w => w.w !== word.w && w[field] && lower(w[field]) !== lower(word[field] || ""));
    shuffle(pool);
    return pool.slice(0, n).map(w => w[field]);
  }

  function renderCard() {
    const w0 = currentWord();
    if (!w0) return finish();
    const w = WORD_MAP.get(lower(w0.w)) || w0;
    T.current = w; T.hinted = false; $("#vhintText").hidden = true; $("#vhintText").textContent = ""; T.revealed = false; T.answered = false; T.awaitNext = false;
    const wordEl = $("#vword");
    wordEl.classList.toggle("meaning", T.mode === "spell" || T.mode === "listen");
    if (T.mode === "spell") {
      wordEl.textContent = w.m;
      $("#vsub").textContent = "根据释义拼写单词";
    } else if (T.mode === "listen") {
      wordEl.textContent = "听音选词";
      $("#vsub").textContent = "点击发音，选出你听到的单词";
    } else {
      wordEl.textContent = w.w;
      $("#vsub").textContent = [w.p ? `/${w.p}/` : "", w.e, w.group, w.note].filter(Boolean).join(" · ");
      setTimeout(() => speak(w.w), 80);
    }
    $("#vfeedback").textContent = "";
    $("#vfeedback").className = "vfeedback";
    $("#vreveal").hidden = true;
    $("#vchoices").hidden = true;
    $("#vchoices").innerHTML = "";
    $("#vspellbox").hidden = true;
    $("#vnext").hidden = true;
    $("#vactions").innerHTML = "";
    $("#vrunMeta").textContent = `${T.i + 1} / ${T.queue.length} · ${({ card: "闪卡", choice: "选义", spell: "拼写", listen: "听音" })[T.mode]}`;
    $("#vrunScore").textContent = `独立正确 ${T.correct} · 提示后正确 ${T.assisted}`;
    $("#vbar").style.width = (T.i / T.queue.length * 100) + "%";

    if (T.mode === "card") {
      renderGradeBar();
    } else if (T.mode === "choice") {
      const opts = shuffle([w.m, ...distractors(w, "m", 3)]);
      $("#vchoices").innerHTML = opts.map(m => `<button data-choice="${esc(m)}">${esc(m)}</button>`).join("");
      $("#vchoices").hidden = false;
    } else if (T.mode === "spell") {
      const hint = w.w.replace(/[a-z]/gi, () => "＿");
      $("#vspellbox").hidden = false;
      $("#vspell").value = "";
      $("#vspell").placeholder = w.w.charAt(0) + "＿".repeat(Math.max(0, w.w.length - 1));
      setTimeout(() => $("#vspell").focus(), 30);
      $("#vfeedback").textContent = `${w.m} · ${hint.length} 个字符`;
    } else if (T.mode === "listen") {
      const opts = shuffle([w.w, ...distractors(w, "w", 3)]);
      $("#vchoices").innerHTML = opts.map(x => `<button data-listen="${esc(x)}">${esc(x)}</button>`).join("");
      $("#vchoices").hidden = false;
      setTimeout(() => speak(w.w), 200);
    }
  }

  function renderGradeBar() {
    $("#vactions").innerHTML = `
      <div class="vgradebar">
        <button data-grade="known"><span class="gkey">${keyLabel(S.keys.known)}</span><span>认识</span></button>
        <button data-grade="fuzzy"><span class="gkey">${keyLabel(S.keys.fuzzy)}</span><span>模糊</span></button>
        <button data-grade="unknown"><span class="gkey">${keyLabel(S.keys.unknown)}</span><span>不认识</span></button>
      </div>
      <div class="vaux">
        <button data-act="reveal">显示释义（${keyLabel(S.keys.reveal)}）</button>
        <button data-act="speak">发音（${keyLabel(S.keys.speak)}）</button>
        <button data-act="keys">自定义快捷键</button>
      </div>`;
  }

  function reveal() {
    const w = T.current; if (!w) return;
    T.revealed = true;
    if (!T.answered) T.hinted = true;
    const exs = wordExamples(w);
    const ex0 = exs[0] || null;
    const posList = AU.formatPosMeanings(w.dm, w.m);
    $("#vreveal").hidden = false;
    $("#vreveal").innerHTML = `
      <div class="vmean">${posList.map(p => `${p.pos ? `<code>${esc(p.pos)}</code> ` : ""}${esc(p.text)}`).join("；")}</div>
      ${ex0 ? `<div class="vex2">${AU.highlightWord(ex0.en, w.w, ex0.tok)}<small>${esc(ex0.cn || "")} · ${esc(ex0.src || "")}</small></div>` : ""}`;
  }

  function gradeCard(g) {
    if (!T.current || T.answered) return;
    T.answered = true;
    grade(T.current.w, g, T.hinted);
    if (g === "known") {
      if (T.hinted) T.assisted += 1; else T.correct += 1;
      next();
      return;
    }
    if (g === "unknown") T.wrong.push({ w: T.current.w, m: T.current.m });
    reveal();
    T.awaitNext = true;
    $("#vrunScore").textContent = `独立正确 ${T.correct} · 提示后正确 ${T.assisted}`;
    $("#vnext").hidden = false;
    $("#vnext").textContent = "下一题 →";
    $$("#vactions [data-grade]").forEach(b => { b.disabled = true; b.classList.add("done"); });
  }

  $("#vactions").addEventListener("click", e => {
    const act = e.target.closest("[data-act]");
    if (act) {
      if (act.dataset.act === "reveal") reveal();
      else if (act.dataset.act === "speak") { if (T.current) speak(T.current.w); }
      else if (act.dataset.act === "keys") openKeys();
      return;
    }
    const g = e.target.closest("[data-grade]");
    if (g) gradeCard(g.dataset.grade);
  });

  $("#vchoices").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || T.answered) return;
    T.answered = true;
    const w = T.current;
    let ok = false;
    if (T.mode === "choice") {
      ok = b.dataset.choice === w.m;
      $$("#vchoices button").forEach(x => {
        if (x.dataset.choice === w.m) x.classList.add("right");
        else if (x === b) x.classList.add("wrong");
      });
      $("#vfeedback").textContent = ok ? "正确" : `正确答案：${w.m}`;
    } else {
      ok = lower(b.dataset.listen) === lower(w.w);
      $$("#vchoices button").forEach(x => {
        if (lower(x.dataset.listen) === lower(w.w)) x.classList.add("right");
        else if (x === b) x.classList.add("wrong");
      });
      $("#vfeedback").textContent = ok ? `正确 · ${w.m}` : `正确单词：${w.w} · ${w.m}`;
    }
    $("#vfeedback").className = "vfeedback " + (ok ? "ok" : "no");
    if (ok) { if (T.hinted) T.assisted += 1; else T.correct += 1; } else T.wrong.push({ w: w.w, m: w.m });
    grade(w.w, ok ? "known" : "unknown", T.hinted);
    reveal();
    $("#vnext").hidden = false;
    $("#vrunScore").textContent = `独立正确 ${T.correct} · 提示后正确 ${T.assisted}`;
  });

  function submitSpell() {
    if (T.answered) { next(); return; }
    const w = T.current;
    const val = $("#vspell").value.trim().toLowerCase();
    if (!val) return;
    T.answered = true;
    const ok = val === lower(w.w);
    $("#vfeedback").className = "vfeedback " + (ok ? "ok" : "no");
    $("#vfeedback").textContent = ok ? "拼写正确" : `正确拼写：${w.w}`;
    if (ok) { if (T.hinted) T.assisted += 1; else T.correct += 1; } else T.wrong.push({ w: w.w, m: w.m });
    grade(w.w, ok ? "known" : "unknown", T.hinted);
    reveal();
    $("#vnext").hidden = false;
    $("#vrunScore").textContent = `独立正确 ${T.correct} · 提示后正确 ${T.assisted}`;
  }
  $("#vspellSubmit").addEventListener("click", submitSpell);
  $("#vspell").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); submitSpell(); } });

  $("#vhint").addEventListener("click", () => {
    if (!T.current || T.answered) return;
    T.hinted = true;
    const ex0 = wordExamples(T.current)[0];
    $("#vhintText").innerHTML = `${esc(T.current.m)}${ex0 ? `<div style="margin-top:4px;font-weight:400;font-size:12.5px">${AU.highlightWord(ex0.en, T.current.w, ex0.tok)}</div>` : ""}`;
    $("#vhintText").hidden = false;
  });
  $("#vnext").addEventListener("click", next);
  $("#vcardSpeak").addEventListener("click", () => T.current && speak(T.current.w));

  function next() {
    T.awaitNext = false;
    T.i += 1;
    if (T.i >= T.queue.length) finish();
    else renderCard();
  }

  function finish() {
    T.started = false;
    $("#vrun").hidden = true;
    $("#vresult").hidden = false;
    const n = T.queue.length;
    const pct = n ? Math.round(T.correct / n * 100) : 0;
    $("#vresult").innerHTML = `
      <div class="vkicker">RESULT</div>
      <h2>本组完成</h2>
      <div class="vscore">独立正确 ${T.correct} / ${n} · ${pct}% · 提示后正确 ${T.assisted}</div>
      ${T.wrong.length ? `<div class="vwronglist">${T.wrong.map(x => `<div><b>${esc(x.w)}</b><span>${esc(x.m)}</span></div>`).join("")}</div>` : `<p class="vscore">没有错词，继续保持。</p>`}
      <div class="va">
        ${T.wrong.length ? `<button class="vprimary" id="vretryWrong">再测错词</button>` : ""}
        <button class="vghost" id="vbackSetup">返回设置</button>
      </div>`;
    const retry = $("#vretryWrong");
    if (retry) retry.addEventListener("click", () => startTest(T.pool, T.mode, T.wrong.length, T.wrong.map(x => ({ w: x.w, m: x.m }))));
    $("#vbackSetup").addEventListener("click", () => {
      $("#vresult").hidden = true;
      $("#vsetup").hidden = false;
      T.queue = [];
    });
  }

  $("#vquit").addEventListener("click", () => {
    $("#vrun").hidden = true;
    $("#vsetup").hidden = false;
    T.queue = []; T.started = false;
  });

  /* ---------------- shortcut settings & keyboard ---------------- */
  const keysModal = document.getElementById("keysModal");
  let capturingKey = null;
  const KEY_ROWS = [
    ["known", "认识 / 想起来了"], ["fuzzy", "提示一下 / 模糊"], ["unknown", "不认识"],
    ["reveal", "显示释义"], ["speak", "发音"], ["next", "下一题"],
  ];

  function renderKeyRows() {
    if (!keysModal) return;
    const counts = {};
    Object.values(S.keys).forEach(k => { if (k) counts[k] = (counts[k] || 0) + 1; });
    $("#keyRows").innerHTML = KEY_ROWS.map(([action, label]) => {
      const k = S.keys[action];
      const dup = k && counts[k] > 1 ? '<span class="kdup">与其它动作同键</span>' : "";
      return `<div class="krow"><span class="klabel">${label}</span>
        <button class="kstate ${capturingKey === action ? "listening" : ""}" data-key-action="${action}">
          ${capturingKey === action ? "按下新键…" : keyLabel(k)}</button>${dup}</div>`;
    }).join("");
  }
  function openKeys() { capturingKey = null; renderKeyRows(); keysModal.hidden = false; }
  function closeKeys() { capturingKey = null; keysModal.hidden = true; }
  if (keysModal) {
    keysModal.addEventListener("click", e => {
      if (e.target === keysModal) { closeKeys(); return; }
      const b = e.target.closest("[data-key-action]");
      if (b) { capturingKey = b.dataset.keyAction; renderKeyRows(); return; }
      if (e.target.closest("#keysClose")) closeKeys();
      if (e.target.closest("#keysReset")) {
        S.keys = Object.assign({}, DEFAULT_KEYS); save();
        capturingKey = null; renderKeyRows();
        if (T.mode === "card" && T.started) renderGradeBar();
        if (L.started) renderLearnCard(false);
      }
    });
    const setupBtn = document.getElementById("openKeysSetup");
    if (setupBtn) setupBtn.addEventListener("click", openKeys);
    const learnKeysBtn = document.getElementById("openKeysLearn");
    if (learnKeysBtn) learnKeysBtn.addEventListener("click", openKeys);

    document.addEventListener("keydown", e => {
      if (!capturingKey) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape") { capturingKey = null; renderKeyRows(); return; }
      if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"].includes(e.key)) return;
      const k = e.key === " " ? " " : (e.key.length === 1 ? e.key.toLowerCase() : e.key);
      S.keys[capturingKey] = k;
      capturingKey = null;
      save();
      renderKeyRows();
      if (T.mode === "card" && T.started && $("#vrun") && !$("#vrun").hidden) renderGradeBar();
      if (L.started && !$("#vlearnRun").hidden) renderLearnCard(false);
    }, true);
  }

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      if (modalWord) { closeWordModal(); return; }
      if (keysModal && !keysModal.hidden && !capturingKey) { closeKeys(); return; }
    }
    if (keysModal && !keysModal.hidden) return;
    if (modalWord) return;
    if (e.target.tagName === "INPUT" && !(T.started && T.mode === "spell" && e.key === "Enter")) return;

    if (L.started && !$("#vlearnRun").hidden) {
      if (e.key === "Escape") { $("#vlQuit").click(); return; }
      if (keyMatch(e, "speak") && L.current) { e.preventDefault(); speak(L.current.word.w); return; }
      if (e.key.toLowerCase() === "a" && L.current) { e.preventDefault(); toggleStar(L.current.word.w); renderLearnCard(false); return; }
      if (L.stage === 1) {
        if (keyMatch(e, "known") || e.key === "1") { e.preventDefault(); learnAction("known"); }
        else if (keyMatch(e, "fuzzy") || e.key === "2") { e.preventDefault(); learnAction("hint"); }
        else if (keyMatch(e, "unknown") || e.key === "3") { e.preventDefault(); learnAction("unknown"); }
      } else if (L.stage === 2) {
        if (keyMatch(e, "known") || e.key === "1") { e.preventDefault(); learnAction("recalled"); }
        else if (keyMatch(e, "unknown") || e.key === "3") { e.preventDefault(); learnAction("unknown"); }
      } else if (L.stage === 3) {
        if (keyMatch(e, "next") || e.key === "Enter" || e.key === " ") { e.preventDefault(); learnAction("next"); }
      }
      return;
    }

    if (!T.started || $("#vrun").hidden) return;
    if (e.key === "Escape") { $("#vquit").click(); return; }
    if (T.mode === "card") {
      if (T.awaitNext) {
        if (keyMatch(e, "next") || e.key === "Enter" || e.key === " " || e.key === "ArrowRight") {
          e.preventDefault(); next();
        }
        return;
      }
      if (keyMatch(e, "known")) { e.preventDefault(); gradeCard("known"); return; }
      if (keyMatch(e, "fuzzy")) { e.preventDefault(); gradeCard("fuzzy"); return; }
      if (keyMatch(e, "unknown")) { e.preventDefault(); gradeCard("unknown"); return; }
      if (keyMatch(e, "reveal")) { e.preventDefault(); reveal(); return; }
      if (keyMatch(e, "speak")) { e.preventDefault(); if (T.current) speak(T.current.w); return; }
      return;
    }
    if (e.key === "Enter") {
      if (T.mode === "spell" && !T.answered) { e.preventDefault(); submitSpell(); }
      else if (T.answered) { e.preventDefault(); next(); }
    }
    if (keyMatch(e, "speak")) { e.preventDefault(); if (T.current) speak(T.current.w); }
  });

  /* ---------------- book ---------------- */
  function bookRows(list, empty, actionLabel, action) {
    if (!list.length) return `<p class="vempty">${empty}</p>`;
    return `<div class="vlist">${list.slice(0, 200).map(w => `
      <div class="vrow" data-w="${esc(w.w)}">
        <button class="vspeak" data-speak="${esc(w.w)}">${SPK}</button>
        <div class="vw"><button type="button" class="vlist-word-btn" data-open-word="${esc(w.w)}">${esc(w.w)}</button></div>
        <div class="vm">${esc(w.m)}</div>
        <div class="vb"></div>
        <div class="va"><button data-book-act="${action}">${actionLabel}</button></div>
      </div>`).join("")}</div>`;
  }

  function renderBook() {
    const starred = WORDS.filter(w => isStar(w.w));
    const wrong = WORDS.filter(w => { const r = recOf(w.w); return !!r && (r.w || 0) > 0; });
    $("#vbook").innerHTML = `
      <div class="vbook">
        <h2>星标生词</h2>
        ${bookRows(starred, "还没有星标词。在词表或卡片点 ☆ 收词。", "移出", "unstar")}
        <h2>错词</h2>
        ${bookRows(wrong, "还没有错词。背词或自测中选“不认识”的词会出现在这里。", "标为认识", "known")}
      </div>`;
  }

  $("#vbook").addEventListener("click", e => {
    const openBtn = e.target.closest("[data-open-word]");
    if (openBtn) { openWordModal(openBtn.dataset.openWord); return; }
    const speakBtn = e.target.closest("[data-speak]");
    if (speakBtn) { speak(speakBtn.dataset.speak); return; }
    const act = e.target.closest("[data-book-act]");
    if (act) {
      const row = act.closest(".vrow");
      const w = row.dataset.w;
      if (act.dataset.bookAct === "unstar") { delete S.star[lower(w)]; save(); updateStats(); renderBook(); }
      else if (act.dataset.bookAct === "known") { grade(w, "known"); renderBook(); }
    }
  });
  $$(".vbook-actions [data-pool]").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.target === "learn") startLearn(b.dataset.pool, true);
    else startTest(b.dataset.pool, "card", 20);
  }));

  /* ---------------- tts & accent toggle ---------------- */
  function syncTts() {
    $("#ttsBtn").textContent = S.tts ? "发音 开" : "发音 关";
    $("#ttsBtn").classList.toggle("off", !S.tts);
    const ab = $("#accentBtn");
    if (ab) ab.textContent = S.accent === "uk" ? "英音" : "美音";
  }
  $("#ttsBtn").addEventListener("click", () => {
    S.tts = !S.tts; save(); syncTts();
    if (!S.tts) AU.stop();
  });
  const ab = $("#accentBtn");
  if (ab) ab.addEventListener("click", () => {
    S.accent = S.accent === "uk" ? "us" : "uk";
    save(); syncTts();
    toast("发音口音已切为" + (S.accent === "uk" ? "英音" : "美音"));
    if (L.started && L.current) speak(L.current.word.w);
  });

  /* ---------------- init ---------------- */
  function init() {
    if (V.meta && V.meta.total) {
      const b = document.querySelector("#tab-list .vhero h1 b");
      if (b) b.textContent = V.meta.total;
    }
    const sortEl = $("#vsort"); if (sortEl) sortEl.value = listState.sort;
    renderList();
    renderTopicGrid();
    renderBook();
    syncTts();
    updateStats();
    const h = (location.hash || "#learn").slice(1);
    if (["learn", "list", "topics", "test", "book"].includes(h)) showTab(h);
    else showTab("learn");
  }
  window.addEventListener("hashchange", () => {
    const h = (location.hash || "#learn").slice(1);
    if (["learn", "list", "topics", "test", "book"].includes(h)) showTab(h);
  });
  init();
})();
