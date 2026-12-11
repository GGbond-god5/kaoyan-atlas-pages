(function () {
  "use strict";
  const T = window.TIMELINE;
  if (!T) return;
  const C = window.TIMELINE_COMPENDIUM || { meetings: [], works: [], quotes: [], figures: [], comparisons: [] };
  const EVENTS = T.events.slice().sort((a, b) => a.year - b.year || a.date.localeCompare(b.date));
  const ERAS = T.eras || [];
  const eraMap = Object.fromEntries(ERAS.map(e => [e.id, e]));

  const REL_TYPES = { work: "著作", meeting: "会议", thought: "思想", quote: "名言" };
  const KIND_LABELS = { meeting: "会议", war: "战事", treaty: "条约", milestone: "里程碑", event: "事件" };
  const relMap = {};
  (window.TIMELINE_LINKS || []).forEach(r => {
    (relMap[r.event] = relMap[r.event] || []).push(r);
  });
  Object.values(relMap).forEach(list => list.sort((a, b) => String(a.date).localeCompare(String(b.date))));

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  let activeEra = "all";
  let activeView = "timeline"; // timeline | meetings | works | quotes | figures | comparisons
  let hotOnly = false;
  let maskOn = false;
  let expandAll = false;
  const openSet = new Set();
  let query = "";

  function maskSpan(html) {
    return `<span class="tmask" title="点击显示/隐藏背诵内容">${html}</span>`;
  }

  function isCardOpen(id) {
    return expandAll || openSet.has(id);
  }

  function renderChips() {
    $("#teras").innerHTML = `<button data-era="all" class="${activeEra === "all" ? "on" : ""}">全部</button>` +
      ERAS.map(e => `<button data-era="${e.id}" class="${activeEra === e.id ? "on" : ""}">${esc(e.name)}</button>`).join("");
    $("#tlegend").innerHTML = ERAS.map(e =>
      `<span style="--era:${e.color}"><i style="background:${e.color}"></i>${esc(e.name)} · ${esc(e.range)}</span>`).join("");
  }

  function renderStats() {
    $("#tstats").innerHTML = `
      <div><b>${EVENTS.length}</b>大历史节点</div>
      <div><b>${(C.meetings || []).length}</b>场核心会议</div>
      <div><b>${(C.works || []).length}</b>篇经典著作</div>
      <div><b>${(C.quotes || []).length}</b>句高频名言</div>`;
  }

  function matchSearch(hay) {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return String(hay || "").toLowerCase().includes(q);
  }

  function toggleFoot(pills, open) {
    return `<div class="tcard-foot">
      <div class="tcard-pills">${pills.filter(Boolean).map(p => `<span>${esc(p)}</span>`).join("")}</div>
      <span class="tcard-chev">${open ? "收起 ▴" : "展开详情 ▾"}</span>
    </div>`;
  }

  function renderTimelineView() {
    const list = EVENTS.filter(e => {
      if (activeEra !== "all" && e.era !== activeEra) return false;
      if (hotOnly && (e.hot || 0) < 3) return false;
      const figTxt = (e.figures || []).map(f => f.who + " " + f.did).join(" ");
      const qTxt = (e.quotes || []).map(x => x.by + " " + x.text + " " + x.source).join(" ");
      const epTxt = (e.examPoints || []).join(" ") + " " + (e.traps || []).join(" ");
      const relTxt = (relMap[e.id] || []).map(r => r.name + " " + r.note + " " + (r.quote || "") + " " + (r.author || "")).join(" ");
      return matchSearch(e.title + " " + e.summary + " " + e.date + " " + figTxt + " " + qTxt + " " + epTxt + " " + relTxt);
    });
    if (!list.length) {
      $("#tstage").innerHTML = '<div class="tempty">没有匹配的时间节点，试试换个关键词或关闭“仅看必考”。</div>';
      return;
    }
    const parts = [];
    ERAS.forEach(era => {
      const items = list.filter(e => e.era === era.id);
      if (!items.length) return;
      parts.push(`<section class="tera" style="--era:${era.color}"><h2>${esc(era.name)}</h2><span>${esc(era.range)}</span></section>`);
      items.forEach(e => {
        const cid = "tl:" + e.id;
        const open = isCardOpen(cid);
        const [y, md] = String(e.date).split(".");
        const firstCh = e.links?.[0]?.chapter || "pol-05";
        const firstKp = e.links?.[0]?.kp || "kp-01";
        const links = (e.links || []).map(l =>
          `<a href="index.html#read=${esc(l.chapter)}&kp=${esc(l.kp)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join("");
        const bank = `<a class="bank" href="practice.html?subject=politics&chapter=${encodeURIComponent(firstCh)}&kp=${encodeURIComponent(firstKp)}" target="_blank" rel="noopener">刷对应考点 ↗</a>`;

        const figs = (e.figures || []).length ? `<div class="tsec tsec-fig"><div class="tsec-lbl">👤 谁做了什么</div><ul>${e.figures.map(f => `<li><b>${maskSpan(esc(f.who))}</b>：${esc(f.did)}</li>`).join("")}</ul></div>` : "";
        const quotes = (e.quotes || []).length ? `<div class="tsec tsec-quote"><div class="tsec-lbl">💬 谁说了什么（原话考题）</div>${e.quotes.map(q => `<div>“${esc(q.text)}” —— <b>${maskSpan(esc(q.by))}</b> <small style="color:var(--ink3)">(${esc(q.source)})</small></div>`).join("")}</div>` : "";
        const exams = (e.examPoints || []).length ? `<div class="tsec tsec-exam"><div class="tsec-lbl">✓ 选择题得分点</div><ul>${e.examPoints.map(p => `<li>${maskSpan(esc(p))}</li>`).join("")}</ul></div>` : "";
        const traps = (e.traps || []).length ? `<div class="tsec tsec-trap"><div class="tsec-lbl">⚠ 常见干扰陷阱（防张冠李戴）</div><ul>${e.traps.map(t => `<li>${maskSpan(esc(t))}</li>`).join("")}</ul></div>` : "";

        const rels = relMap[e.id] || [];
        const relBlock = rels.length ? `<div class="trels">
            <button class="trels-btn" data-rels="${esc(e.id)}" aria-expanded="false">会议 · 著作 · 思想关联 · ${rels.length}</button>
            <div class="trels-list" hidden>${rels.map(r => `<div class="trel">
              <span class="trel-badge t-${esc(r.type)}">${esc(REL_TYPES[r.type] || "")}</span>
              <div class="trel-body"><b>${esc(r.name)}</b>${r.author ? ` <small style="color:var(--ink3)">· ${esc(r.author)}</small>` : ""}<span class="trel-date">${esc(r.date)}</span>
              ${r.quote ? `<p style="font-family:var(--serif);color:#1F3A5F">“${esc(r.quote)}”</p>` : ""}
              <p>${esc(r.note)}</p>
              ${r.examKey ? `<p style="color:#2F6B4F"><b>得分点：</b>${maskSpan(esc(r.examKey))}</p>` : ""}
              ${r.trap ? `<p style="color:var(--ver)"><b>避坑：</b>${maskSpan(esc(r.trap))}</p>` : ""}
              <a href="index.html#read=${esc(r.chapter)}&kp=${esc(r.kp)}" target="_blank" rel="noopener">${esc(r.label)} ↗</a></div>
            </div>`).join("")}</div>
          </div>` : "";

        const hotStars = e.hot === 3 ? "★★★ 必考" : (e.hot === 2 ? "★★ 重点" : "");
        const pills = [
          (e.figures || []).length ? `人物 ${(e.figures || []).length}` : "",
          (e.quotes || []).length ? `原话 ${(e.quotes || []).length}` : "",
          (e.examPoints || []).length ? `得分点 ${(e.examPoints || []).length}` : "",
          (e.traps || []).length ? `避坑 ${(e.traps || []).length}` : "",
          rels.length ? `关联 ${rels.length}` : ""
        ];

        parts.push(`<article class="tevent" style="--era:${era.color}" data-id="${esc(e.id)}">
          <div class="tdate"><b>${esc(y)}</b>${md ? "." + esc(md) : ""}</div>
          <div class="tcard${open ? " is-open" : ""}" data-card-id="${esc(cid)}">
            <button type="button" class="tcard-toggle" aria-expanded="${open}">
              <div class="tcard-toggle-top">
                <h3>${esc(e.title)}</h3>
                <div class="tcard-badges">${e.kind ? `<span class="tkind">${esc(KIND_LABELS[e.kind] || "事件")}</span>` : ""}${hotStars ? `<span class="thot">${hotStars}</span>` : ""}</div>
              </div>
              <p class="tcard-summary">${esc(e.summary)}</p>
              ${toggleFoot(pills, open)}
            </button>
            <div class="tcard-body"${open ? "" : " hidden"}>
              ${figs}${quotes}${exams}${traps}
              <div class="tlinks">${links}${bank}</div>
              ${relBlock}
            </div>
          </div>
        </article>`);
      });
    });
    $("#tstage").innerHTML = `<div class="tline" id="tline">${parts.join("")}</div>`;
  }

  function renderMeetingsView() {
    const list = (C.meetings || []).filter(m => {
      if (activeEra !== "all" && m.era !== activeEra) return false;
      if (hotOnly && (m.hot || 0) < 3) return false;
      return matchSearch(m.name + " " + m.date + " " + m.place + " " + m.figures + " " + m.first + " " + m.core + " " + m.trap);
    });
    if (!list.length) { $("#tstage").innerHTML = '<div class="tempty">没有匹配的会议。</div>'; return; }
    $("#tstage").innerHTML = `<div class="tcgrid">${list.map((m, idx) => {
      const col = (eraMap[m.era] && eraMap[m.era].color) || "#A8342A";
      const cid = "mtg:" + (m.id || idx);
      const open = isCardOpen(cid);
      return `<article class="tccard${open ? " is-open" : ""}" data-card-id="${esc(cid)}" style="border-top:3px solid ${esc(col)}">
        <button type="button" class="tcard-toggle" aria-expanded="${open}">
          <div class="tccard-top" style="width:100%"><span class="tccard-date">${maskSpan(esc(m.date))} · ${esc(m.place || "")}</span><span class="thot">${m.hot === 3 ? "★★★ 必考" : "★★ 重点"}</span></div>
          <div class="tcard-toggle-top"><h3>${esc(m.name)}</h3></div>
          <p class="tcard-summary">${esc(m.core || "")}</p>
          ${toggleFoot(["首次/标志", "人物", "避坑"], open)}
        </button>
        <div class="tcard-body"${open ? "" : " hidden"}>
          <div class="tccard-meta"><b>核心人物：</b>${esc(m.figures || "")}</div>
          <div class="tsec tsec-exam"><div class="tsec-lbl">首次提出 / 标志</div>${maskSpan(esc(m.first || ""))}</div>
          <div class="tccard-meta"><b>核心内容：</b>${esc(m.core || "")}</div>
          <div class="tsec tsec-trap"><div class="tsec-lbl">⚠ 易混陷阱</div>${maskSpan(esc(m.trap || ""))}</div>
          <div class="tlinks">
            <a href="index.html#read=${esc(m.chapter)}&kp=${esc(m.kp)}" target="_blank" rel="noopener">读讲义 ↗</a>
            <a class="bank" href="practice.html?subject=politics&chapter=${encodeURIComponent(m.chapter || "pol-05")}&kp=${encodeURIComponent(m.kp || "")}" target="_blank" rel="noopener">刷题 ↗</a>
          </div>
        </div>
      </article>`;
    }).join("")}</div>`;
  }

  function renderWorksView() {
    const list = (C.works || []).filter(w => {
      if (activeEra !== "all" && w.era !== activeEra) return false;
      if (hotOnly && (w.hot || 0) < 3) return false;
      return matchSearch(w.name + " " + w.author + " " + w.date + " " + w.stage + " " + w.core + " " + w.quote + " " + w.examKey + " " + w.trap);
    });
    if (!list.length) { $("#tstage").innerHTML = '<div class="tempty">没有匹配的著作。</div>'; return; }
    $("#tstage").innerHTML = `<div class="tcgrid">${list.map((w, idx) => {
      const col = (eraMap[w.era] && eraMap[w.era].color) || "#8A4B2A";
      const cid = "wrk:" + idx;
      const open = isCardOpen(cid);
      return `<article class="tccard${open ? " is-open" : ""}" data-card-id="${esc(cid)}" style="border-top:3px solid ${esc(col)}">
        <button type="button" class="tcard-toggle" aria-expanded="${open}">
          <div class="tccard-top" style="width:100%"><span class="tccard-date">${maskSpan(esc(w.date))} · ${esc(w.author)}</span><span class="tkind">${esc(w.stage || "")}</span></div>
          <div class="tcard-toggle-top"><h3>${esc(w.name)}</h3></div>
          <p class="tcard-summary">${esc(w.core || "")}</p>
          ${toggleFoot([w.quote ? "含金句" : "", "考点定位", "避坑"], open)}
        </button>
        <div class="tcard-body"${open ? "" : " hidden"}>
          ${w.quote ? `<div class="tccard-quote">“${esc(w.quote)}”</div>` : ""}
          <div class="tccard-meta"><b>内容主旨：</b>${esc(w.core)}</div>
          <div class="tsec tsec-exam"><div class="tsec-lbl">✓ 考点定位</div>${maskSpan(esc(w.examKey))}</div>
          <div class="tsec tsec-trap"><div class="tsec-lbl">⚠ 时期 / 篇目避坑</div>${maskSpan(esc(w.trap))}</div>
          <div class="tlinks">
            <a href="index.html#read=${esc(w.chapter)}&kp=${esc(w.kp)}" target="_blank" rel="noopener">读讲义 ↗</a>
            <a class="bank" href="practice.html?subject=politics&chapter=${encodeURIComponent(w.chapter || "pol-03")}&kp=${encodeURIComponent(w.kp || "")}" target="_blank" rel="noopener">刷题 ↗</a>
          </div>
        </div>
      </article>`;
    }).join("")}</div>`;
  }

  function renderQuotesView() {
    const list = (C.quotes || []).filter(q => {
      if (activeEra !== "all" && q.era !== activeEra) return false;
      return matchSearch(q.text + " " + q.by + " " + q.source + " " + q.date + " " + q.examPoint + " " + q.trap);
    });
    if (!list.length) { $("#tstage").innerHTML = '<div class="tempty">没有匹配的名言。</div>'; return; }
    $("#tstage").innerHTML = `<div class="tcgrid">${list.map((q, idx) => {
      const cid = "quo:" + idx;
      const open = isCardOpen(cid);
      return `<article class="tccard${open ? " is-open" : ""}" data-card-id="${esc(cid)}">
        <button type="button" class="tcard-toggle" aria-expanded="${open}">
          <div class="tccard-top" style="width:100%"><b>${maskSpan(esc(q.by))}</b><span>${maskSpan(esc(q.date))}</span></div>
          <div class="tcard-quote" style="width:100%;text-align:left">“${esc(q.text)}”</div>
          ${toggleFoot(["出处", "考察角度", "避坑对象"], open)}
        </button>
        <div class="tcard-body"${open ? "" : " hidden"}>
          <div class="tccard-meta"><b>出处文献：</b>${maskSpan(esc(q.source))}</div>
          <div class="tsec tsec-exam"><div class="tsec-lbl">✓ 选择题考查角度</div>${maskSpan(esc(q.examPoint))}</div>
          <div class="tsec tsec-trap"><div class="tsec-lbl">⚠ 容易张冠李戴对象</div>${maskSpan(esc(q.trap))}</div>
          <div class="tlinks"><a class="bank" href="practice.html?subject=politics&chapter=${encodeURIComponent(q.chapter || "pol-05")}&kp=${encodeURIComponent(q.kp || "")}" target="_blank" rel="noopener">刷对应题目 ↗</a></div>
        </div>
      </article>`;
    }).join("")}</div>`;
  }

  function renderFiguresView() {
    const list = (C.figures || []).filter(f => {
      if (activeEra !== "all" && f.era !== activeEra) return false;
      return matchSearch(f.name + " " + f.role + " " + f.camp + " " + (f.deeds || []).join(" ") + " " + (f.works || []).join(" ") + " " + (f.quotes || []).join(" "));
    });
    if (!list.length) { $("#tstage").innerHTML = '<div class="tempty">没有匹配的人物。</div>'; return; }
    $("#tstage").innerHTML = `<div class="tcgrid">${list.map((f, idx) => {
      const cid = "fig:" + idx;
      const open = isCardOpen(cid);
      return `<article class="tccard${open ? " is-open" : ""}" data-card-id="${esc(cid)}">
        <button type="button" class="tcard-toggle" aria-expanded="${open}">
          <div class="tccard-top" style="width:100%"><span class="tkind">${esc(f.camp || "")}</span><span>${esc(f.role || "")}</span></div>
          <div class="tcard-toggle-top"><h3>${esc(f.name)}</h3></div>
          <p class="tcard-summary">${esc(f.examPoint || (f.deeds && f.deeds[0]) || "")}</p>
          ${toggleFoot([`事迹 ${(f.deeds || []).length}`, (f.works || []).length ? `著作 ${(f.works || []).length}` : "", "避坑"], open)}
        </button>
        <div class="tcard-body"${open ? "" : " hidden"}>
          <div class="tsec tsec-fig"><div class="tsec-lbl">做了什么事（大事迹）</div><ul>${(f.deeds || []).map(d => `<li>${maskSpan(esc(d))}</li>`).join("")}</ul></div>
          ${(f.works || []).length ? `<div class="tccard-meta"><b>代表著作：</b>${maskSpan(esc(f.works.join("、")))}</div>` : ""}
          ${(f.quotes || []).length ? `<div class="tccard-quote">${f.quotes.map(q => `“${esc(q)}”`).join("<br>")}</div>` : ""}
          <div class="tsec tsec-exam"><div class="tsec-lbl">✓ 考点总结</div>${esc(f.examPoint)}</div>
          <div class="tsec tsec-trap"><div class="tsec-lbl">⚠ 人物避坑</div>${maskSpan(esc(f.trap))}</div>
        </div>
      </article>`;
    }).join("")}</div>`;
  }

  function renderComparisonsView() {
    const list = (C.comparisons || []).filter(cmp => {
      const text = cmp.title + " " + cmp.subtitle + " " + (cmp.rows || []).map(r => r.join(" ")).join(" ");
      return matchSearch(text);
    });
    if (!list.length) { $("#tstage").innerHTML = '<div class="tempty">没有匹配的专题对比。</div>'; return; }
    $("#tstage").innerHTML = `<div class="tcmp-wrap">${list.map((cmp, idx) => {
      const cid = "cmp:" + (cmp.id || idx);
      const open = isCardOpen(cid) || idx === 0;
      return `<section class="tcmp-box tccard${open ? " is-open" : ""}" data-card-id="${esc(cid)}">
        <button type="button" class="tcard-toggle" aria-expanded="${open}">
          <div class="tcard-toggle-top"><h2>${esc(cmp.title)}</h2><span class="tcard-chev">${open ? "收起 ▴" : "展开对比表 ▾"}</span></div>
          <p class="tcard-summary">${esc(cmp.subtitle || "")}</p>
        </button>
        <div class="tcard-body"${open ? "" : " hidden"}>
          <div class="tcmp-table-wrap">
            <table class="tcmp-table">
              <thead><tr>${(cmp.columns || []).map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead>
              <tbody>${(cmp.rows || []).map(row => `<tr>${row.map((cell, ci) => `<td>${ci > 0 ? maskSpan(esc(cell)) : `<b>${esc(cell)}</b>`}</td>`).join("")}</tr>`).join("")}</tbody>
            </table>
          </div>
        </div>
      </section>`;
    }).join("")}</div>`;
  }

  function render() {
    if (activeView === "meetings") renderMeetingsView();
    else if (activeView === "works") renderWorksView();
    else if (activeView === "quotes") renderQuotesView();
    else if (activeView === "figures") renderFiguresView();
    else if (activeView === "comparisons") renderComparisonsView();
    else renderTimelineView();
  }

  $("#teras").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    activeEra = b.dataset.era;
    $$("#teras button").forEach(x => x.classList.toggle("on", x === b));
    render();
  });
  $("#tmodebar").addEventListener("click", e => {
    const b = e.target.closest("[data-view]"); if (!b) return;
    activeView = b.dataset.view;
    $$("#tmodebar button").forEach(x => x.classList.toggle("on", x === b));
    render();
  });
  $("#tsearch").addEventListener("input", e => {
    clearTimeout(window.__tsearchT);
    window.__tsearchT = setTimeout(() => { query = e.target.value; render(); }, 100);
  });
  $("#thotBtn").addEventListener("click", () => {
    hotOnly = !hotOnly;
    $("#thotBtn").classList.toggle("on", hotOnly);
    render();
  });
  const expBtn = $("#texpandBtn");
  if (expBtn) {
    expBtn.addEventListener("click", () => {
      expandAll = !expandAll;
      if (!expandAll) openSet.clear();
      expBtn.classList.toggle("on", expandAll);
      expBtn.textContent = expandAll ? "全部收起" : "展开全部";
      render();
    });
  }
  $("#tmaskBtn").addEventListener("click", () => {
    maskOn = !maskOn;
    document.body.classList.toggle("mask-on", maskOn);
    $("#tmaskBtn").classList.toggle("on", maskOn);
    $("#tmaskBtn").textContent = maskOn ? "背诵遮挡 开" : "背诵遮挡 关";
  });
  $("#tstage").addEventListener("click", e => {
    const masked = e.target.closest(".tmask");
    if (masked && document.body.classList.contains("mask-on")) {
      e.stopPropagation();
      masked.classList.toggle("revealed");
      return;
    }
    const tog = e.target.closest(".tcard-toggle");
    if (tog) {
      const card = tog.closest("[data-card-id]");
      if (!card) return;
      const cid = card.dataset.cardId;
      const bodyEl = card.querySelector(":scope > .tcard-body");
      const open = card.classList.toggle("is-open");
      if (bodyEl) bodyEl.hidden = !open;
      tog.setAttribute("aria-expanded", String(open));
      const chev = tog.querySelector(".tcard-chev");
      if (chev) chev.textContent = open ? "收起 ▴" : "展开详情 ▾";
      if (open) openSet.add(cid);
      else openSet.delete(cid);
      return;
    }
    const btn = e.target.closest(".trels-btn");
    if (!btn) return;
    const list = btn.nextElementSibling;
    const open = !list.hidden;
    list.hidden = open;
    btn.classList.toggle("open", !open);
    btn.setAttribute("aria-expanded", String(!open));
  });

  renderChips();
  renderStats();
  render();
})();
