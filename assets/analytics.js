/* 学情分析 & 做题页式套卷复盘（2026-12 升级版）：
 * - 主页：?summary=1 摘要拉取，支持交互式趋势折线图（Tooltip + 点击直达复盘）、科目对比柱状图（含目标虚线）、
 *   目标差距、薄弱归组、题型得分率、套卷记录与 AI 教练。
 * - 套卷详情：做题页同款双栏工作台（左侧可筛选固定答题卡 + 右侧原题/阅读原文/图表/作答画廊/AI批改/竖式叠式解析），
 *   外加「全卷总览」（得分环图 + 内联六维雷达图 + AI 教学分析）与「整卷列表」三视图切换，以及专业看图灯箱。 */
(function () {
  'use strict';
  var SUBJECT_NAMES = { math: '数学一', math2: '数学二', math3: '数学三', mechanics: '807 材料力学', english: '英语一', english2: '英语二', politics: '政治' };
  function subjectName(id, attempts) {
    if (SUBJECT_NAMES[id]) return SUBJECT_NAMES[id];
    for (var i = 0; i < (attempts || []).length; i++) {
      var qs = attempts[i].questions || [];
      for (var j = 0; j < qs.length; j++) if (qs[j].subject === id && qs[j].subjectName) return qs[j].subjectName;
    }
    return id;
  }

  var state = { subject: 'all', attempts: [], targets: {} };
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var pct = function (x) { return Math.round(x * 100) + '%'; };
  var round1 = function (v) { return Math.round(Number(v) * 10) / 10; };

  /* 与 practice.js 同源的公式保护格式化：切分 \[...\] / \(...\) 后再对纯文本替换 **...** 和换行 */
  var MATH_SPAN_RE = /(\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g;
  var BOLD_RE = /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g;
  function fmtText(s, withBr) {
    return String(s == null ? '' : s).split(MATH_SPAN_RE).map(function (part, i) {
      if (i % 2 === 1) return esc(part);
      var b = esc(part).replace(BOLD_RE, '<strong>$1</strong>');
      return withBr ? b.replace(/\n/g, '<br>') : b;
    }).join('');
  }
  function fmt(s) { return fmtText(s, true); }
  function inline(s) { return fmtText(s, false); }
  function cleanAI(x) {
    return window.AtlasPlain ? window.AtlasPlain.clean(String(x == null ? '' : x)) : String(x == null ? '' : x);
  }

  /* 英语学情解析全词点查 + 扇贝式在线查词（复用 assets/english-words.js） */
  var engWordsPromise = null;
  function ensureEnglishWords() {
    if (window.EnglishWords) return Promise.resolve(window.EnglishWords);
    if (!engWordsPromise) {
      engWordsPromise = new Promise(function (resolve) {
        var sc = document.createElement('script');
        sc.src = 'assets/english-words.js?v=4';
        sc.onload = function () { resolve(window.EnglishWords || null); };
        sc.onerror = function () { resolve(null); };
        document.head.appendChild(sc);
      });
    }
    return engWordsPromise;
  }
  function enhanceEnglishReview(rootEl) {
    if (!rootEl) return;
    ensureEnglishWords().then(function (ew) {
      if (!ew || !rootEl.isConnected) return;
      rootEl.querySelectorAll('.pr-passage, .pr-stem, .pr-opts .ot-text, .pr-sol, .pr-block, .ad-sec p').forEach(function (el) {
        ew.enhance(el, { forceAll: true });
      });
    });
  }

  var OBJ_KINDS = ['选择题', '单选题', '多选题', '阅读', '完形', '新题型'];
  function parseQuestionParts(rawText) {
    var stem = [], opts = [];
    String(rawText || '').split('\n').forEach(function (ln) {
      var m = /^(?:([A-H])[.．、]|[（(]\s*([A-H])\s*[）)])\s*(.*)$/.exec(ln.trim());
      if (m) opts.push({ l: m[1] || m[2], t: m[3] });
      else if (ln.trim()) stem.push(ln);
    });
    return { stem: stem, opts: opts };
  }
  function answerLetters(q) {
    if (!q || ['pending', 'needs_review'].indexOf(q.reviewStatus) >= 0) return '';
    var a = String(q.answer || '').trim();
    if (/^[A-H]{1,4}$/.test(a)) return a;
    if (OBJ_KINDS.indexOf(q.kind) >= 0) {
      var m = a.match(/^(?:答案\s*[：:]\s*)?[（(\[【]\s*([A-H](?:[\s,，、]*[A-H])*)\s*[）)\]】]/i);
      if (m) return m[1].toUpperCase().replace(/[^A-H]/g, '');
    }
    return '';
  }
  function withClozeBlanks(html) {
    return html.replace(/(^|[\s(（\[>])(\d{1,2})\s*[.．]?(?=$|[\s)）\]<,，;；:：])/g, function (m, pre, n) {
      var v = Number(n);
      if (v < 1 || v > 20) return m;
      return pre + '<span class="cloze-blank"><span class="cloze-num">' + n + '</span></span>';
    });
  }
  function passageHTML(text, isCloze, isEnglish) {
    var paras = String(text || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(function (p) {
      return p && !/^-\s*\d+\s*-$/.test(p);
    });
    var pno = 0;
    return paras.map(function (p, i) {
      var h = inline(p.replace(/\n/g, ' '));
      if (isCloze) h = withClozeBlanks(h);
      if (i === 0 && /^Text\s+\d+\s*$/i.test(p)) return '<p class="passage-title">' + h + '</p>';
      if (isEnglish && /^Directions?\s*[:：]/i.test(p)) return '<p class="passage-title">' + h + '</p>';
      if (isEnglish) return '<p class="eng-para"><span class="p-idx" aria-hidden="true">' + (++pno) + '</span>' + h + '</p>';
      return '<p>' + h + '</p>';
    }).join('');
  }
  function smartToTex(raw) {
    var t = String(raw || '').trim();
    if (!t) return '（未填）';
    if (/^\\\([\s\S]*\\\)$/.test(t) || /^\\\[[\s\S]*\\\]$/.test(t)) return esc(t);
    var map = [
      [/∞/g, '\\infty'], [/±/g, '\\pm'], [/≤|<=/g, '\\le'], [/≥|>=/g, '\\ge'], [/≠|!=/g, '\\ne'],
      [/≈/g, '\\approx'], [/→|->/g, '\\to'], [/°/g, '{}^{\\circ}'], [/π/g, '\\pi'],
      [/×/g, '\\times'], [/·/g, '\\cdot'], [/α/g, '\\alpha'], [/β/g, '\\beta'], [/γ/g, '\\gamma'],
      [/δ/g, '\\delta'], [/ε/g, '\\varepsilon'], [/θ/g, '\\theta'], [/λ/g, '\\lambda'], [/μ/g, '\\mu'],
      [/ρ/g, '\\rho'], [/σ/g, '\\sigma'], [/τ/g, '\\tau'], [/φ/g, '\\varphi'], [/ω/g, '\\omega'],
      [/Δ/g, '\\Delta'], [/Ω/g, '\\Omega'],
    ];
    for (var i = 0; i < map.length; i++) t = t.replace(map[i][0], map[i][1]);
    t = t.replace(/(?:sqrt|√)\s*\(([^)]+)\)/gi, '\\sqrt{$1}').replace(/√\s*([0-9a-zA-Z]+)/g, '\\sqrt{$1}');
    if (!/\\d?frac\b/.test(t)) {
      t = t.replace(/(^|[=+\-*\s,(])(-?[A-Za-z0-9\\]+)\s*\/\s*([A-Za-z0-9\\]+)/g, '$1\\dfrac{$2}{$3}');
    }
    if (!/\\/.test(t) && !/[\^_]/.test(t)) return esc(t);
    return '\\(' + esc(t) + '\\)';
  }

  /* 两级结构：详情打开时主视图隐藏，返回时恢复并回到原滚动位置 */
  var detailOpen = false, savedScrollY = 0, detailKeyHandler = null;
  function fmtDate(a) {
    var v = a && (a.createdAt || a.created_at || a.ts || a.time);
    if (!v) return '';
    var d = new Date(v);
    return isNaN(d) ? '' : (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }
  function rate(r) { return r && r.status === 'graded' && Number(r.maxScore) > 0 ? Number(r.score) / Number(r.maxScore) : null; }
  function rateCls(rt, status) {
    if (status === 'failed') return 'sc-fail';
    if (rt === null) return 'sc-none';
    return rt >= 1 ? 'sc-full' : rt >= 0.8 ? 'sc-good' : rt >= 0.5 ? 'sc-mid' : 'sc-low';
  }
  function paperTitle(a) {
    if (a.mode === 'mock' || a.mode === 'ability') return subjectName(a.subject, [a]) + ' · 能力测试';
    if (a.mode === 'exampaper') { var q0e = (a.questions || [])[0] || {}; return (q0e.chapterTitle || subjectName(a.subject, [a])) + ' · 真题模拟'; }
    if (a.mode === 'diagnostic') return subjectName(a.subject, [a]) + ' · 能力自测';
    var q0 = (a.questions || [])[0] || {};
    return q0.chapterTitle || subjectName(a.subject, [a]) + ' · 套卷';
  }
  function paperStats(a) {
    var qs = a.questions || [], graded = 0, score = 0, max = 0, wrong = [];
    qs.forEach(function (q, i) {
      var r = (a.results || {})[q.id], rt = rate(r);
      if (rt === null) return;
      graded++; score += Number(r.score); max += Number(r.maxScore);
      if (rt < 1) wrong.push({ no: i + 1, id: q.id, kp: q.kp || '', kpName: q.kpName || '', chapter: q.chapter || '', chapterTitle: q.chapterTitle || '', kind: q.kind || '', rate: rt });
    });
    return { id: a.id, title: paperTitle(a), subject: a.subject, mode: a.mode, total: qs.length, graded: graded, score: round1(score), max: round1(max), rate: max > 0 ? score / max : null, wrong: wrong };
  }

  function aggregate(papers, keyOf, labelOf) {
    var map = {};
    papers.forEach(function (p) {
      var a = p._attempt;
      (a.questions || []).forEach(function (q) {
        var rt = rate((a.results || {})[q.id]);
        if (rt === null) return;
        var k = keyOf(q, a);
        if (!k) return;
        var e = map[k] || (map[k] = { key: k, label: labelOf(q, a), subject: q.subject || a.subject, chapter: q.chapter || '', kp: q.kp || '', n: 0, full: 0, zero: 0, sum: 0 });
        e.n++; e.sum += rt; if (rt >= 1) e.full++; if (rt <= 0) e.zero++;
      });
    });
    return Object.values(map).map(function (e) { e.avg = e.sum / e.n; e.missRate = (e.n - e.full) / e.n; return e; });
  }
  function bankLink(e) {
    var base = (window.ATLAS_CONFIG && window.ATLAS_CONFIG.bankBase) || 'bank.html';
    if (!e.kp) return '';
    return ' <a href="' + esc(base) + '?subject=' + encodeURIComponent(e.subject) + '&chapter=' + encodeURIComponent(e.chapter) + '&kp=' + encodeURIComponent(e.kp) + '">去题库练这个考点 ↗</a>';
  }
  function buildAdvice(papers, kps, kinds) {
    var out = [];
    var weak = kps.filter(function (e) { return e.n >= 2 && e.missRate >= 0.5; }).sort(function (x, y) { return y.missRate - x.missRate || y.n - x.n; });
    weak.slice(0, 3).forEach(function (e) {
      out.push('优先攻克「' + esc(e.label) + '」：' + e.n + ' 道题里 ' + (e.n - e.full) + ' 道没拿满分，未满分率 ' + pct(e.missRate) + '，平均得分率 ' + pct(e.avg) + '。' + bankLink(e));
    });
    if (papers.length >= 2) {
      var recent = [papers[papers.length - 1], papers[papers.length - 2]];
      var both = {};
      recent[0].wrong.forEach(function (w) { if (w.kpName) both[w.kpName] = true; });
      var again = recent[1].wrong.filter(function (w) { return w.kpName && both[w.kpName]; }).map(function (w) { return w.kpName; });
      again = Array.from(new Set(again)).slice(0, 3);
      if (again.length) out.push('反复错的考点（最近两套都丢分）：' + again.map(esc).join('、') + '。这类题先回看解析、隔 2–3 天再重做错题，比刷新题有效。');
    }
    var latest = papers[papers.length - 1];
    if (latest && latest.wrong.length) {
      var byChapter = {};
      latest.wrong.forEach(function (w) { if (w.chapterTitle) byChapter[w.chapterTitle] = (byChapter[w.chapterTitle] || 0) + 1; });
      var top = Object.entries(byChapter).sort(function (x, y) { return y[1] - x[1]; })[0];
      if (top && top[1] >= 2) out.push('最近一套的错题集中在「' + esc(top[0]) + '」（' + top[1] + ' 道），先把这一章的错题逐道订正，再做下一套。');
    }
    var worstKind = kinds.filter(function (e) { return e.n >= 3; }).sort(function (x, y) { return x.avg - y.avg; })[0];
    if (worstKind && worstKind.avg < 0.7) out.push('题型短板是「' + esc(worstKind.label) + '」：平均得分率只有 ' + pct(worstKind.avg) + '，建议用按知识点模式做该题型的专项练习。');
    if (papers.length >= 3) {
      var rs = papers.map(function (p) { return p.rate; }).filter(function (x) { return x !== null; });
      var prevAvg = rs.slice(0, -1).reduce(function (s, x) { return s + x; }, 0) / (rs.length - 1);
      var last = rs[rs.length - 1];
      if (last < prevAvg - 0.05) out.push('最近一套得分率 ' + pct(last) + '，低于此前平均 ' + pct(prevAvg) + '，先复盘这套的错题号再继续刷新卷。');
      else if (last > prevAvg + 0.05) out.push('最近一套得分率 ' + pct(last) + '，高于此前平均 ' + pct(prevAvg) + '，走势在往上走，保持当前节奏。');
    }
    if (!out.length) out.push('暂时没有突出的薄弱点：样本还少或得分比较稳。继续按套卷推进，错题号会同步累积到这里。');
    return out;
  }
  function summaryText(papers, kps, kinds, gapRows) {
    var lines = ['这是我的套卷作答数据统计（' + papers.length + ' 套）：'];
    var SA0 = window.AtlasSubjectAnalytics || null;
    if (SA0 && state.subject !== 'all' && SA0.config(state.subject)) {
      lines.push('科目：' + SA0.config(state.subject).name + '。' + SA0.aiFocus(state.subject));
      lines.push(SA0.guardLine(state.subject));
    } else {
      lines.push('以下包含多个科目的数据：请按科目分别小结，不得把任何一科的题型、栏目或概念套用到另一科。');
    }
    papers.forEach(function (p, i) {
      lines.push('第' + (i + 1) + '套 ' + p.title + '：得分 ' + p.score + '/' + p.max + '（得分率 ' + (p.rate === null ? '未批改完' : pct(p.rate)) + '），错题号 ' + (p.wrong.map(function (w) { return '第' + w.no + '题'; }).join('、') || '无'));
    });
    if (Array.isArray(gapRows) && gapRows.length) {
      lines.push('目标差距：' + gapRows.map(function (r) {
        return r.name + ' 折算 ' + (r.est == null ? '—' : r.est) + '/' + r.full + (r.tgt != null && r.tgt !== '' ? '（目标 ' + r.tgt + '）' : '');
      }).join('；'));
    }
    if (Array.isArray(kinds) && kinds.length) {
      lines.push('题型得分率：' + kinds.slice(0, 6).map(function (e) { return e.label + ' ' + pct(e.avg) + '（' + e.n + '题）'; }).join('；'));
    }
    var weak = kps.filter(function (e) { return e.n >= 2; }).sort(function (x, y) { return y.missRate - x.missRate; }).slice(0, 6);
    if (weak.length) lines.push('薄弱点统计：' + weak.map(function (e) { return e.label + '（' + e.n + '题，未满分率' + pct(e.missRate) + '，平均得分率' + pct(e.avg) + '）'; }).join('；'));
    lines.push('请严格依据以上数据输出全局 AI 教练诊断报告，不要编造数据里没有的题号或分数。');
    return lines.join('\n');
  }

  async function resetPaper(id, btn) {
    if (!id) return;
    if (!confirm('确定重置这套卷吗？这一次的作答与批改记录会被删除，这套题目的做题记录（做过/错题次数、复盘排期）也会一并清除，可以干净二刷；收藏与手动加入错题本的题保留。删了不能恢复。')) return;
    if (btn) btn.disabled = true;
    try {
      var att = (state.attempts || []).filter(function (x) { return x.id === id; })[0];
      var qids = att && att.questions ? att.questions.map(function (q) { return q.id; }) : [];
      await window.AtlasUser.json('/api/attempts', 'DELETE', { ids: [id] });
      await clearPaperRecords(qids);
      location.reload();
    } catch (err) { alert('重置失败：' + err.message); if (btn) btn.disabled = false; }
  }
  async function clearPaperRecords(qids) {
    try {
      var store = await window.AtlasUser.load('practice', { rec: {} });
      var rec = (store && store.rec) || {}, changed = false;
      (qids || []).forEach(function (id) { if (rec[id]) { delete rec[id]; changed = true; } });
      if (changed) await window.AtlasUser.save('practice', Object.assign({}, store, { rec: rec }));
    } catch (e) {}
    try {
      var rv = await window.AtlasUser.load('review', { sched: {} });
      var sched = (rv && rv.sched) || {}, ch2 = false;
      (qids || []).forEach(function (id) { if (sched[id]) { delete sched[id]; ch2 = true; } });
      if (ch2) await window.AtlasUser.save('review', Object.assign({}, rv, { sched: sched }));
    } catch (e) {}
  }

  /* ---------- 专业看图灯箱（支持放大/缩小/1:1/旋转90°/拖拽/翻页） ---------- */
  var lbState = { el: null, items: [], idx: 0, zoom: 1, rot: 0, tx: 0, ty: 0 };
  function ensureLightbox() {
    if (lbState.el) return lbState.el;
    var el = document.createElement('div');
    el.className = 'lb-modal';
    el.hidden = true;
    el.innerHTML =
      '<div class="lb-bar">' +
        '<span class="lb-title" id="lbTitle"></span>' +
        '<button type="button" id="lbPrev" aria-label="上一张">← 上一张</button>' +
        '<button type="button" id="lbNext" aria-label="下一张">下一张 →</button>' +
        '<button type="button" id="lbZoomOut" aria-label="缩小">－</button>' +
        '<span class="lb-zoom-lbl" id="lbZoomLbl">100%</span>' +
        '<button type="button" id="lbZoomIn" aria-label="放大">＋</button>' +
        '<button type="button" id="lbReset">1:1</button>' +
        '<button type="button" id="lbRotate">旋转 90°</button>' +
        '<a id="lbRaw" href="#" target="_blank" rel="noopener">新窗口 ↗</a>' +
        '<button type="button" id="lbClose">关闭 ×</button>' +
      '</div>' +
      '<div class="lb-stage" id="lbStage">' +
        '<button type="button" class="lb-arrow prev" id="lbArrowPrev" aria-label="上一张">‹</button>' +
        '<img id="lbImg" alt="高清预览" draggable="false">' +
        '<button type="button" class="lb-arrow next" id="lbArrowNext" aria-label="下一张">›</button>' +
      '</div>';
    document.body.appendChild(el);
    lbState.el = el;

    var img = el.querySelector('#lbImg');
    var stage = el.querySelector('#lbStage');
    function applyTf() {
      img.style.transform = 'translate(' + lbState.tx + 'px,' + lbState.ty + 'px) scale(' + lbState.zoom + ') rotate(' + lbState.rot + 'deg)';
      el.querySelector('#lbZoomLbl').textContent = Math.round(lbState.zoom * 100) + '%';
    }
    function showIdx(i) {
      if (!lbState.items.length) return;
      lbState.idx = (i + lbState.items.length) % lbState.items.length;
      lbState.zoom = 1; lbState.rot = 0; lbState.tx = 0; lbState.ty = 0;
      var it = lbState.items[lbState.idx];
      img.src = it.src;
      el.querySelector('#lbTitle').textContent = (it.title || '图片预览') + (lbState.items.length > 1 ? '（' + (lbState.idx + 1) + ' / ' + lbState.items.length + '）' : '');
      el.querySelector('#lbRaw').href = it.src;
      var multi = lbState.items.length > 1;
      el.querySelector('#lbPrev').hidden = !multi;
      el.querySelector('#lbNext').hidden = !multi;
      el.querySelector('#lbArrowPrev').hidden = !multi;
      el.querySelector('#lbArrowNext').hidden = !multi;
      applyTf();
    }
    function zoomBy(factor) {
      lbState.zoom = Math.max(0.5, Math.min(3.5, Math.round(lbState.zoom * factor * 20) / 20));
      if (lbState.zoom <= 1) { lbState.tx = 0; lbState.ty = 0; }
      applyTf();
    }
    el.querySelector('#lbClose').onclick = closeLightbox;
    el.querySelector('#lbZoomIn').onclick = function () { zoomBy(1.25); };
    el.querySelector('#lbZoomOut').onclick = function () { zoomBy(0.8); };
    el.querySelector('#lbReset').onclick = function () { lbState.zoom = 1; lbState.rot = 0; lbState.tx = 0; lbState.ty = 0; applyTf(); };
    el.querySelector('#lbRotate').onclick = function () { lbState.rot = (lbState.rot + 90) % 360; applyTf(); };
    el.querySelector('#lbPrev').onclick = el.querySelector('#lbArrowPrev').onclick = function () { showIdx(lbState.idx - 1); };
    el.querySelector('#lbNext').onclick = el.querySelector('#lbArrowNext').onclick = function () { showIdx(lbState.idx + 1); };
    img.addEventListener('dblclick', function () {
      if (lbState.zoom > 1.1) { lbState.zoom = 1; lbState.tx = 0; lbState.ty = 0; }
      else lbState.zoom = 2;
      applyTf();
    });
    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 0.87);
    }, { passive: false });
    stage.addEventListener('click', function (e) {
      if (e.target === stage) closeLightbox();
    });
    var dragging = false, sx = 0, sy = 0, stx = 0, sty = 0;
    img.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      dragging = true; sx = e.clientX; sy = e.clientY; stx = lbState.tx; sty = lbState.ty;
      img.classList.add('dragging');
    });
    window.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      lbState.tx = stx + (e.clientX - sx);
      lbState.ty = sty + (e.clientY - sy);
      applyTf();
    });
    window.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      img.classList.remove('dragging');
    });
    el._showIdx = showIdx;
    el._zoomBy = zoomBy;
    return el;
  }
  function closeLightbox() {
    if (lbState.el) lbState.el.hidden = true;
  }
  function openLightbox(items, startIdx) {
    if (!items || !items.length) return;
    var el = ensureLightbox();
    lbState.items = items;
    el.hidden = false;
    el._showIdx(startIdx || 0);
  }
  window.addEventListener('keydown', function (e) {
    if (!lbState.el || lbState.el.hidden) return;
    if (e.key === 'Escape') { closeLightbox(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' && lbState.items.length > 1) { lbState.el._showIdx(lbState.idx - 1); e.preventDefault(); }
    else if (e.key === 'ArrowRight' && lbState.items.length > 1) { lbState.el._showIdx(lbState.idx + 1); e.preventDefault(); }
    else if (e.key === '+' || e.key === '=') { lbState.el._zoomBy(1.2); e.preventDefault(); }
    else if (e.key === '-') { lbState.el._zoomBy(0.83); e.preventDefault(); }
    else if (e.key === 'r' || e.key === 'R') { lbState.el.querySelector('#lbRotate').click(); e.preventDefault(); }
  });

  /* ---------- 高级交互图表（平滑折线 + 渐变面积 + 悬浮卡片 + 点击跳转） ---------- */
  function smoothPath(pts) {
    if (!pts.length) return '';
    if (pts.length === 1) return 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
    var d = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[i > 0 ? i - 1 : i];
      var p1 = pts[i];
      var p2 = pts[i + 1];
      var p3 = pts[i + 2 < pts.length ? i + 2 : i + 1];
      var cp1x = p1[0] + (p2[0] - p0[0]) / 6;
      var cp1y = p1[1] + (p2[1] - p0[1]) / 6;
      var cp2x = p2[0] - (p3[0] - p1[0]) / 6;
      var cp2y = p2[1] - (p3[1] - p1[1]) / 6;
      var minY = Math.min(p1[1], p2[1]), maxY = Math.max(p1[1], p2[1]);
      cp1y = Math.max(minY, Math.min(maxY, cp1y));
      cp2y = Math.max(minY, Math.min(maxY, cp2y));
      d += ' C' + cp1x.toFixed(1) + ',' + cp1y.toFixed(1) + ' ' + cp2x.toFixed(1) + ',' + cp2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
    }
    return d;
  }

  function renderLineChart(host) {
    var COLORS = { math: '#B8860B', math2: '#8A6BA8', math3: '#9C6644', english: '#3E6598', english2: '#2F827E', mechanics: '#A8342A', politics: '#3E7A4E' };
    var all = state.attempts.map(function (a) { return paperStats(a); }).filter(function (p) { return p.graded > 0 && p.rate !== null; });
    var bySub = {};
    all.forEach(function (p) { (bySub[p.subject] = bySub[p.subject] || []).push(p); });
    var sids = Object.keys(bySub).filter(function (sid) { return state.subject === 'all' || state.subject === sid; });
    if (!sids.length) { host.innerHTML = '<p class="sub">暂无已批改套卷数据。</p>'; return; }

    var maxN = Math.max.apply(null, sids.map(function (sid) { return bySub[sid].length; }));
    var W = 540, H = 236, L = 44, R = 20, T = 20, B = 36, iw = W - L - R, ih = H - T - B;
    var X = function (i) { return maxN === 1 ? L + iw / 2 : L + iw * i / (maxN - 1); };
    var Y = function (v) { return T + ih * (1 - v); };
    var metaList = [];

    var legend = sids.map(function (sid) {
      var ps = bySub[sid];
      return '<button type="button" class="lg-item" data-lg-sid="' + esc(sid) + '"><i style="background:' + (COLORS[sid] || '#888') + '"></i>' + esc(subjectName(sid, state.attempts)) + '（' + pct(ps[ps.length - 1].rate) + '）</button>';
    }).join('');

    var defs = '<defs>' + sids.map(function (sid) {
      var c = COLORS[sid] || '#888';
      return '<linearGradient id="lgArea-' + esc(sid) + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="' + c + '" stop-opacity=".22"/><stop offset="100%" stop-color="' + c + '" stop-opacity=".01"/></linearGradient>';
    }).join('') + '</defs>';

    var svg = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="各科得分率折线图">' + defs;
    [0, 0.25, 0.5, 0.75, 1].forEach(function (g) {
      svg += '<line x1="' + L + '" y1="' + Y(g) + '" x2="' + (W - R) + '" y2="' + Y(g) + '" stroke="' + (g === 0 ? '#D4CBB8' : '#ECE4D2') + '" stroke-width="1"' + (g > 0 && g < 1 ? ' stroke-dasharray="3 3"' : '') + '/>' +
        '<text x="' + (L - 7) + '" y="' + (Y(g) + 4) + '" text-anchor="end" font-size="10.5" fill="#8A8172">' + Math.round(g * 100) + '%</text>';
    });
    for (var xi = 0; xi < maxN; xi++) {
      svg += '<text x="' + X(xi) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="10.5" fill="#8A8172">第 ' + (xi + 1) + ' 套</text>';
    }
    svg += '<line id="trendGuide" x1="0" y1="' + T + '" x2="0" y2="' + (T + ih) + '" stroke="#B8860B" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>';

    sids.forEach(function (sid) {
      var ps = bySub[sid], color = COLORS[sid] || '#888';
      var pts = ps.map(function (p, i) { return [X(i), Y(p.rate)]; });
      var pathD = smoothPath(pts);
      svg += '<g class="chart-series" data-series="' + esc(sid) + '">';
      if (pts.length > 1 && sids.length === 1) {
        var areaD = pathD + ' L' + pts[pts.length - 1][0].toFixed(1) + ',' + Y(0).toFixed(1) + ' L' + pts[0][0].toFixed(1) + ',' + Y(0).toFixed(1) + ' Z';
        svg += '<path d="' + areaD + '" fill="url(#lgArea-' + esc(sid) + ')"/>';
      }
      if (pts.length > 1) svg += '<path d="' + pathD + '" fill="none" stroke="' + color + '" stroke-width="2.4" stroke-linecap="round"/>';
      ps.forEach(function (p, i) {
        var idx = metaList.length;
        var att = state.attempts.filter(function (a) { return a.id === p.id; })[0];
        metaList.push({ x: pts[i][0], y: pts[i][1], id: p.id, title: p.title, date: fmtDate(att), score: p.score + ' / ' + p.max, rate: pct(p.rate), wrong: p.wrong.length });
        svg += '<circle class="chart-dot" cx="' + pts[i][0].toFixed(1) + '" cy="' + pts[i][1].toFixed(1) + '" r="4.5" fill="' + color + '" stroke="#FFFDF7" stroke-width="2"/>' +
          '<text x="' + pts[i][0].toFixed(1) + '" y="' + (pts[i][1] - 10).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#4A4436">' + pct(p.rate) + '</text>' +
          '<circle class="chart-hit" cx="' + pts[i][0].toFixed(1) + '" cy="' + pts[i][1].toFixed(1) + '" r="14" fill="transparent" data-pt-idx="' + idx + '"/>';
      });
      svg += '</g>';
    });
    svg += '</svg>';
    host.innerHTML = '<div class="chart-legend">' + legend + '</div><div class="chart-wrap">' + svg + '<div class="chart-tip" id="trendTip" hidden></div></div>';

    var tip = host.querySelector('#trendTip');
    var guide = host.querySelector('#trendGuide');
    var wrap = host.querySelector('.chart-wrap');
    host.querySelectorAll('[data-pt-idx]').forEach(function (hit) {
      var m = metaList[Number(hit.dataset.ptIdx)];
      hit.addEventListener('mouseenter', function () {
        if (guide) { guide.setAttribute('x1', m.x.toFixed(1)); guide.setAttribute('x2', m.x.toFixed(1)); guide.setAttribute('visibility', 'visible'); }
        tip.innerHTML = '<b>' + esc(m.title) + '</b><span>得分 ' + esc(m.score) + '（' + esc(m.rate) + '）</span><span>未满分 ' + m.wrong + ' 题' + (m.date ? ' · ' + esc(m.date) : '') + '</span><span class="ct-hint">点击进入该套卷逐题复盘</span>';
        tip.style.left = (m.x / W * 100).toFixed(2) + '%';
        tip.style.top = (m.y / H * 100).toFixed(2) + '%';
        tip.hidden = false;
      });
      hit.addEventListener('mouseleave', function () {
        tip.hidden = true;
        if (guide) guide.setAttribute('visibility', 'hidden');
      });
      hit.addEventListener('click', function () {
        if (m.id) openPaperDetail(m.id, null);
      });
    });

    var pinnedSid = null;
    function applySpotlight(sid) {
      host.querySelectorAll('.chart-series').forEach(function (g) {
        g.style.opacity = (!sid || g.dataset.series === sid) ? '1' : '0.18';
      });
      host.querySelectorAll('[data-lg-sid]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.lgSid === sid);
      });
    }
    host.querySelectorAll('[data-lg-sid]').forEach(function (b) {
      b.addEventListener('mouseenter', function () { if (!pinnedSid) applySpotlight(b.dataset.lgSid); });
      b.addEventListener('mouseleave', function () { if (!pinnedSid) applySpotlight(null); });
      b.addEventListener('click', function () {
        pinnedSid = (pinnedSid === b.dataset.lgSid) ? null : b.dataset.lgSid;
        applySpotlight(pinnedSid);
      });
    });
    if (wrap) wrap.addEventListener('mouseleave', function () { tip.hidden = true; if (guide) guide.setAttribute('visibility', 'hidden'); });
  }

  function renderSubjectChart(host) {
    var FULL = { math: 150, math2: 150, math3: 150, mechanics: 150, english: 100, english2: 100, politics: 100 };
    var all = state.attempts.map(function (a) { var st = paperStats(a); st._attempt = a; return st; }).filter(function (p) { return p.graded > 0 && p.rate !== null; });
    var bySub = {};
    all.forEach(function (p) { (bySub[p.subject] = bySub[p.subject] || []).push(p); });
    var sids = Object.keys(bySub);
    if (!sids.length) { host.innerHTML = '<p class="sub">暂无数据。</p>'; return; }

    var rowH = 54, W = 540, L = 86, R = 74, iw = W - L - R, H = sids.length * rowH + 34;
    var defs = '<defs>' +
      '<linearGradient id="barLatestGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#C89B2B"/><stop offset="100%" stop-color="#A8342A"/></linearGradient>' +
      '<linearGradient id="barAvgGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#8FA0B5"/><stop offset="100%" stop-color="#5E738D"/></linearGradient>' +
    '</defs>';
    var svg = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="各科得分率柱状图">' + defs;
    [0, 0.25, 0.5, 0.75, 1].forEach(function (g) {
      var x = L + iw * g;
      svg += '<line x1="' + x + '" y1="4" x2="' + x + '" y2="' + (H - 22) + '" stroke="#ECE4D2" stroke-width="1"' + (g > 0 && g < 1 ? ' stroke-dasharray="3 3"' : '') + '/>' +
        '<text x="' + x + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10.5" fill="#8A8172">' + Math.round(g * 100) + '%</text>';
    });
    var rowsMeta = [];
    sids.forEach(function (sid, ri) {
      var ps = bySub[sid], latest = ps[ps.length - 1];
      var wsum = ps.reduce(function (sm, p) { return sm + p.graded; }, 0);
      var avg = ps.reduce(function (sm, p) { return sm + p.rate * p.graded; }, 0) / Math.max(1, wsum);
      var y = 8 + ri * rowH;
      var delta = Math.round((latest.rate - avg) * 100);
      var dStr = (delta > 0 ? '+' : '') + delta + '%';
      var dCol = delta >= 0 ? '#2F6B3E' : '#A8342A';
      var tgt = state.targets[sid], full = FULL[sid] || 100;
      var tgtX = (tgt != null && tgt !== '' && Number(tgt) > 0) ? (L + iw * Math.min(1, Number(tgt) / full)) : null;
      rowsMeta.push({
        y: y + rowH / 2, x: L + iw * 0.5, name: subjectName(sid, state.attempts),
        papers: ps.length, graded: wsum, latest: pct(latest.rate), avg: pct(avg),
        delta: dStr, target: tgtX ? (tgt + '/' + full) : null,
      });
      svg += '<g class="chart-bar-row" data-bar-idx="' + ri + '">' +
        '<rect x="0" y="' + (y - 2) + '" width="' + W + '" height="' + (rowH - 4) + '" fill="transparent"/>' +
        '<text x="' + (L - 8) + '" y="' + (y + 18) + '" text-anchor="end" font-size="12" font-weight="700" fill="#4A4436">' + esc(subjectName(sid, state.attempts)) + '</text>' +
        '<rect x="' + L + '" y="' + (y + 4) + '" width="' + iw + '" height="11" rx="5.5" fill="#F2ECE0"/>' +
        '<rect x="' + L + '" y="' + (y + 4) + '" width="' + Math.max(4, iw * latest.rate) + '" height="11" rx="5.5" fill="url(#barLatestGrad)"/>' +
        '<text x="' + (L + Math.max(4, iw * latest.rate) + 6) + '" y="' + (y + 13) + '" font-size="10.5" font-weight="700" fill="#4A4436">最近 ' + pct(latest.rate) + '</text>' +
        '<rect x="' + L + '" y="' + (y + 20) + '" width="' + iw + '" height="11" rx="5.5" fill="#F2ECE0"/>' +
        '<rect x="' + L + '" y="' + (y + 20) + '" width="' + Math.max(4, iw * avg) + '" height="11" rx="5.5" fill="url(#barAvgGrad)"/>' +
        '<text x="' + (L + Math.max(4, iw * avg) + 6) + '" y="' + (y + 29) + '" font-size="10.5" fill="#5E738D">均分 ' + pct(avg) + '</text>' +
        (ps.length > 1 ? '<text x="' + (W - 4) + '" y="' + (y + 21) + '" text-anchor="end" font-size="10.5" font-weight="700" fill="' + dCol + '">' + dStr + '</text>' : '') +
        (tgtX ? '<line x1="' + tgtX.toFixed(1) + '" y1="' + (y + 1) + '" x2="' + tgtX.toFixed(1) + '" y2="' + (y + 34) + '" stroke="#17161A" stroke-width="1.5" stroke-dasharray="2.5 2"/>' : '') +
      '</g>';
    });
    svg += '</svg>';
    host.innerHTML = '<div class="chart-legend"><span class="lg-item"><i style="background:#B8860B"></i>最近一套</span><span class="lg-item"><i style="background:#5E738D"></i>历史均分</span></div>' +
      '<div class="chart-wrap">' + svg + '<div class="chart-tip" id="subTip" hidden></div></div>';
    var tip = host.querySelector('#subTip');
    host.querySelectorAll('[data-bar-idx]').forEach(function (g) {
      var m = rowsMeta[Number(g.dataset.barIdx)];
      g.addEventListener('mouseenter', function () {
        tip.innerHTML = '<b>' + esc(m.name) + '（' + m.papers + ' 套 · ' + m.graded + ' 题）</b>' +
          '<span>最近 ' + esc(m.latest) + ' · 历史均分 ' + esc(m.avg) + '（' + esc(m.delta) + '）</span>' +
          (m.target ? '<span>自设目标：' + esc(m.target) + ' 分</span>' : '');
        tip.style.left = (m.x / W * 100).toFixed(2) + '%';
        tip.style.top = (m.y / H * 100).toFixed(2) + '%';
        tip.hidden = false;
      });
      g.addEventListener('mouseleave', function () { tip.hidden = true; });
    });
  }

  /* ---------- 主总览渲染 ---------- */
  function render() {
    var papers = state.attempts
      .filter(function (a) { return state.subject === 'all' || a.subject === state.subject; })
      .map(function (a) { var s = paperStats(a); s._attempt = a; return s; })
      .filter(function (p) { return p.graded > 0; });
    var has = papers.length > 0;
    ['#overview', '#trendCard', '#subjectCard', '#gapCard', '#kpCard', '#kindCard', '#papersCard', '#adviceCard'].forEach(function (s) {
      var el = $(s); if (el) el.hidden = !has;
    });
    if ($('#chartGrid')) $('#chartGrid').hidden = !has;
    if ($('#insightGrid')) $('#insightGrid').hidden = !has;
    $('#emptyCard').hidden = has;
    if (!has) return;

    var totQ = papers.reduce(function (s, p) { return s + p.graded; }, 0);
    var totRate = papers.reduce(function (s, p) { return s + (p.rate || 0) * p.graded; }, 0) / Math.max(1, totQ);
    var wrongCount = papers.reduce(function (s, p) { return s + p.wrong.length; }, 0);
    var latestRate = papers[papers.length - 1].rate;
    $('#overview').innerHTML = [
      ['已分析套卷', papers.length + ' 套', false],
      ['已批改题量', totQ + ' 题', false],
      ['整体得分率', pct(totRate), true],
      ['未满分题', wrongCount + ' 题', false],
      ['最近一套得分率', latestRate === null ? '—' : pct(latestRate), false],
    ].map(function (x) {
      return '<div class="stat' + (x[2] ? ' accent' : '') + '"><b>' + esc(x[1]) + '</b><span>' + esc(x[0]) + '</span></div>';
    }).join('');

    renderLineChart($('#trend'));
    renderSubjectChart($('#subjectChart'));

    var FULL = { math: 150, math2: 150, math3: 150, mechanics: 150, english: 100, english2: 100, politics: 100 };
    var bySubject = {};
    papers.forEach(function (p) { bySubject[p.subject] = p; });
    var gapRows = [], estSum = 0, tgtSum = 0, allTgt = true;
    Object.keys(bySubject).forEach(function (sid) {
      var p = bySubject[sid], full = FULL[sid] || 100;
      var est = p.rate === null ? null : Math.round(p.rate * full * 10) / 10;
      if (est !== null) estSum += est;
      var tgt = state.targets[sid];
      if (tgt == null || tgt === '') allTgt = false; else tgtSum += Number(tgt) || 0;
      gapRows.push({ sid: sid, name: subjectName(sid, state.attempts), rate: p.rate, est: est, full: full, tgt: tgt });
    });
    if (!gapRows.length) allTgt = false;
    $('#gapList').innerHTML = gapRows.map(function (r) {
      var gap = (r.tgt != null && r.tgt !== '' && r.est !== null) ? Math.round((Number(r.tgt) - r.est) * 10) / 10 : null;
      var gapTxt = gap === null ? '未设目标' : (gap > 0 ? '还差 ' + gap + ' 分' : '已超过目标 ' + Math.abs(gap) + ' 分');
      return '<div class="row"><div class="rhead"><b>' + esc(r.name) + '</b><span>最近得分率 ' + (r.rate === null ? '—' : pct(r.rate)) + ' · 折算 ' + (r.est === null ? '—' : r.est) + ' / ' + r.full + '</span></div>' +
        '<div class="rmeta">目标 <input type="number" min="0" max="' + r.full + '" step="1" value="' + (r.tgt == null ? '' : esc(r.tgt)) + '" data-target="' + esc(r.sid) + '" style="width:76px;padding:3px 7px"> 分 · ' + gapTxt + '</div>' +
        '<div class="bar"><i style="width:' + Math.round((r.est || 0) / r.full * 100) + '%"></i></div></div>';
    }).join('') || '<p class="sub">暂无数据。</p>';
    $('#gapTotal').textContent = gapRows.length
      ? '预估总分约 ' + round1(estSum) + ' 分' +
        (allTgt ? ' · 目标总分 ' + tgtSum + ' 分 · ' + (tgtSum - estSum > 0 ? '还差 ' + round1(tgtSum - estSum) + ' 分' : '已达到目标总分') : ' · 填全各科目标后显示总分差距')
      : '';
    $('#gapList').querySelectorAll('input[data-target]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var sid = inp.getAttribute('data-target');
        if (inp.value === '') delete state.targets[sid];
        else state.targets[sid] = Math.max(0, Number(inp.value) || 0);
        window.AtlasUser.save('goals', { targets: state.targets }).then(function () { render(); }).catch(function () {});
      });
    });

    var SA = window.AtlasSubjectAnalytics || null;
    var subjCfg = SA && state.subject !== 'all' ? SA.config(state.subject) : null;
    var kpTitle = document.querySelector('#kpCard h2');
    if (kpTitle) kpTitle.textContent = subjCfg ? subjCfg.groupTitle : '薄弱知识点';
    var groupMeta = {}, kps;
    if (subjCfg) {
      kps = aggregate(papers, function (q) {
        var g = SA.groupOf(state.subject, q);
        if (!g) return '';
        groupMeta[state.subject + '|' + g.key] = g;
        return state.subject + '|' + g.key;
      }, function (q) {
        var g = SA.groupOf(state.subject, q);
        return g ? g.label : '未归组';
      }).sort(function (x, y) { return y.missRate - x.missRate || y.n - x.n; });
      kps.forEach(function (e) { var g = groupMeta[e.key]; if (g) { e.chapter = g.chapter; e.kp = g.kp; } });
    } else {
      kps = aggregate(papers, function (q) { return q.kp || q.kpName ? (q.subject + '|' + (q.kp || q.kpName)) : ''; }, function (q) { return q.kpName || q.kp || '未标注考点'; })
        .sort(function (x, y) { return y.missRate - x.missRate || y.n - x.n; });
    }
    $('#kpList').innerHTML = kps.slice(0, 12).map(function (e) {
      return '<div class="row"><div class="rhead"><b>' + esc(e.label) + '</b><span>未满分率 ' + pct(e.missRate) + ' · 平均得分率 ' + pct(e.avg) + '</span></div>' +
        '<div class="rmeta">' + e.n + ' 道已批改 · 满分 ' + e.full + ' 道 · 零分 ' + e.zero + ' 道' + bankLink(e) + '</div>' +
        '<div class="bar ' + (e.avg >= 0.8 ? 'good' : e.avg >= 0.5 ? 'mid' : 'low') + '"><i style="width:' + Math.round(e.avg * 100) + '%"></i></div></div>';
    }).join('') || '<p class="sub">暂无数据。</p>';

    var kinds = aggregate(papers, function (q) { return q.kind || ''; }, function (q) { return q.kind || '未标注题型'; })
      .sort(function (x, y) { return x.avg - y.avg; });
    $('#kindList').innerHTML = kinds.map(function (e) {
      return '<div class="row"><div class="rhead"><b>' + esc(e.label) + '</b><span>平均得分率 ' + pct(e.avg) + '</span></div>' +
        '<div class="rmeta">' + e.n + ' 道已批改</div><div class="bar good"><i style="width:' + Math.round(e.avg * 100) + '%"></i></div></div>';
    }).join('') || '<p class="sub">暂无数据。</p>';

    $('#paperList').innerHTML = papers.slice().reverse().map(function (p) {
      var chips = p.wrong.length ? p.wrong.map(function (w) {
        return '<span class="chip' + (w.rate > 0 ? ' part' : '') + '" role="button" tabindex="0" data-open-paper="' + esc(p.id || '') + '" data-goto="' + (w.no - 1) + '" title="' + esc(w.kpName || w.kind) + '">第' + w.no + '题' + (w.kpName ? ' · ' + esc(w.kpName) : '') + (w.rate > 0 ? '（部分分）' : '') + '</span>';
      }).join('') : '<span class="chip" style="border-color:#BFD8C6;color:#3E7A4E;background:#EDF5EF">全部满分</span>';
      var date = fmtDate(p._attempt);
      var cls = p.rate === null ? 'mid' : p.rate >= 0.8 ? 'good' : p.rate >= 0.5 ? 'mid' : 'low';
      return '<div class="paper-entry"><div class="paper-row" role="button" tabindex="0" data-open-paper="' + esc(p.id || '') + '" title="进入做题页式逐题复盘">' +
        '<span class="pr-title">' + esc(p.title) + '</span>' +
        '<span class="pr-meta">已批改 ' + p.graded + '/' + p.total + ' 题 · ' + p.score + '/' + p.max + ' 分</span>' +
        '<span class="pr-rate ' + cls + '">' + (p.rate === null ? '待批改' : pct(p.rate)) + '</span>' +
        (date ? '<span class="pr-date">' + esc(date) + '</span>' : '') +
        '<span class="pr-enter">逐题复盘 →</span></div>' +
        '<div class="chips pr-chips">' + chips + '</div></div>';
    }).join('');
    document.querySelectorAll('#paperList [data-open-paper]').forEach(function (b) {
      var go = function (e) {
        if (e && e.target && e.target !== b && b.contains(e.target) && e.target.hasAttribute('data-goto')) return;
        if (b.dataset.openPaper) openPaperDetail(b.dataset.openPaper, b.dataset.goto != null && b.dataset.goto !== '' ? Number(b.dataset.goto) : null);
      };
      b.addEventListener('click', go);
      b.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
    });

    var advice = buildAdvice(papers, kps, kinds);
    $('#adviceList').innerHTML = advice.map(function (t) { return '<div class="advice">' + t + '</div>'; }).join('');
    var btn = $('#coachBtn');
    var box = $('#coachReply');
    var ovCacheKey = 'atlas.coach.ov.' + state.subject;
    var ovChkKey = 'atlas.coach.chk.ov.' + state.subject;
    function renderOverviewCoach(dataObj) {
      if (!box || !dataObj) return;
      if (window.AtlasCoachReport) {
        window.AtlasCoachReport.render(box, dataObj, {
          checklistKey: ovChkKey,
          context: { source: 'paper-analytics', subject: state.subject }
        });
      } else {
        box.hidden = false;
        box.textContent = cleanAI(dataObj.reply || '');
      }
      btn.textContent = '重新生成 AI 教练诊断报告';
    }
    var cachedOv = null;
    try { cachedOv = JSON.parse(localStorage.getItem(ovCacheKey) || 'null'); } catch (_) {}
    if (cachedOv && (cachedOv.structured || cachedOv.reply)) {
      renderOverviewCoach(cachedOv);
    } else if (box) {
      box.hidden = true;
      box.innerHTML = '';
      btn.textContent = '生成 AI 教练诊断报告';
    }
    btn.onclick = async function () {
      btn.disabled = true; btn.textContent = 'AI 教练诊断中…';
      box.hidden = false; box.innerHTML = '<p class="sub" style="margin:6px 0">AI 教练正在梳理薄弱模块、错因与下周配比…</p>';
      try {
        var data = await window.AtlasUser.json('/api/coach', 'POST', {
          context: { source: 'paper-analytics', subject: state.subject, structured: true },
          messages: [{ role: 'user', content: summaryText(papers, kps, kinds, gapRows) }],
        });
        var savedOv = {
          structured: data.structured || null,
          reply: data.reply || '',
          conversationId: data.conversationId || '',
          updatedAt: Date.now()
        };
        try { localStorage.setItem(ovCacheKey, JSON.stringify(savedOv)); } catch (_) {}
        renderOverviewCoach(savedOv);
      } catch (err) {
        box.textContent = '教练暂时不可用：' + err.message;
        btn.textContent = '重新生成 AI 教练诊断报告';
      }
      btn.disabled = false;
    };
  }

  function renderTabs(subjects) {
    var box = $('#subjectTabs');
    var counts = {};
    state.attempts.forEach(function (a) { counts[a.subject] = (counts[a.subject] || 0) + 1; });
    var mk = function (v, label, n) {
      return '<button role="tab" data-s="' + esc(v) + '" class="' + (state.subject === v ? 'on' : '') + '">' + esc(label) + '<span class="tab-n">' + n + '</span></button>';
    };
    box.innerHTML = mk('all', '全部科目', state.attempts.length) + subjects.map(function (s) {
      return mk(s, subjectName(s, state.attempts), counts[s] || 0);
    }).join('');
    box.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { state.subject = b.getAttribute('data-s'); renderTabs(subjects); render(); });
    });
  }

  /* ---------- 做题页式套卷详情视图 ---------- */
  var MAIN_VIEW_SELS = ['.ahero', '#subjectTabs', '#overview', '#chartGrid', '#insightGrid', '#trendCard', '#subjectCard', '#gapCard', '#kpCard', '#kindCard', '#papersCard', '#adviceCard', '#emptyCard'];
  function showDetailView() {
    if (!detailOpen) { savedScrollY = window.scrollY || window.pageYOffset || 0; detailOpen = true; }
    MAIN_VIEW_SELS.forEach(function (s) { var el = $(s); if (el) el.hidden = true; });
    var main = document.querySelector('.amain');
    if (main) main.classList.add('detail-wide');
  }
  function closePaperDetail() {
    var sec = document.getElementById('paperDetail');
    if (sec) sec.hidden = true;
    if (detailKeyHandler) { window.removeEventListener('keydown', detailKeyHandler); detailKeyHandler = null; }
    detailOpen = false;
    var main = document.querySelector('.amain');
    if (main) main.classList.remove('detail-wide');
    var hero = $('.ahero'); if (hero) hero.hidden = false;
    var tabs = $('#subjectTabs'); if (tabs) tabs.hidden = false;
    render();
    window.scrollTo(0, savedScrollY);
  }

  function figureUrl(f) {
    var src = typeof f === 'string' ? f : (f && f.src) || '';
    if (!src) return '';
    return src.indexOf('.') >= 0 ? 'assets/figs/' + src : 'assets/figs/' + src + '.svg';
  }

  function renderDiagnosisHTML(q, r, isEnglish, colOk, idx) {
    var html = '';
    var graded = r.status === 'graded';
    var failed = r.status === 'failed';
    var isEssay = isEnglish && /作文/.test(q.kind || '');
    var hasGuide = isEssay && graded && colOk('作文提升指导') && !!(r.comments || (Array.isArray(r.grammar) && r.grammar.length) || (Array.isArray(r.upgrades) && r.upgrades.length));

    if (r.manualReview) {
      html += '<div class="pr-manual-badge"><b>已人工复核</b>' +
        (r.aiOriginalScore != null ? '<span>原 AI 评分 ' + round1(r.aiOriginalScore) + ' 分 → 复核为 ' + round1(r.score) + ' 分</span>' : '<span>复核评分 ' + round1(r.score) + ' 分</span>') +
        (r.manualReview.note ? '<span class="pr-manual-note">复核说明：' + esc(r.manualReview.note) + '</span>' : '') +
      '</div>';
    }
    if (failed) {
      html += '<div class="ad-warn"><span>本次批改未成功</span>' + esc(r.error || '服务波动导致批改中断') + ' <button type="button" class="mark-btn" data-regrade="' + esc(q.id) + '">重新批改</button></div>';
    }
    if (r.confidence === 'low' && r.confidenceReason) {
      html += '<div class="ad-warn">复核提示：' + esc(r.confidenceReason) + '</div>';
    }
    if (isEssay && r.metrics && r.metrics.wordCount != null) {
      var m = r.metrics;
      html += '<div class="ad-metrics"><span class="ad-pill">词数 ' + m.wordCount + '（建议 ' + (m.targetMin || 90) + '–' + (m.targetMax || 200) + '）</span>' +
        (m.paragraphCount ? '<span class="ad-pill">' + m.paragraphCount + ' 段</span>' : '') +
        (m.band ? '<span class="ad-pill">' + esc(m.band) + '</span>' : '') + '</div>';
    }
    if (Array.isArray(r.errorTags) && r.errorTags.length) {
      html += '<div class="ad-tags">' + r.errorTags.map(function (t) { return '<span class="ad-tag">' + esc(t) + '</span>'; }).join('') + '</div>';
    }
    if (hasGuide) {
      var guide = '<div class="ad-sec essay-guide"><span>作文提升指导</span>' +
        '<p class="eg-score">分数点评：' + round1(r.score) + ' / ' + round1(r.maxScore) + (r.level ? ' · ' + esc(r.level) : '') + '</p>';
      if (r.comments) guide += '<p>' + esc(cleanAI(r.comments)) + '</p>';
      if (Array.isArray(r.grammar) && r.grammar.length) {
        guide += '<p class="eg-sub">语法纠错</p>' + r.grammar.map(function (g) {
          if (typeof g === 'string') return '<p>' + esc(cleanAI(g)) + '</p>';
          return '<p>' + esc(cleanAI((g.original || '') + (g.corrected ? ' → ' + g.corrected : '') + (g.reason ? '（' + g.reason + '）' : ''))) + '</p>';
        }).join('');
      }
      if (Array.isArray(r.upgrades) && r.upgrades.length) {
        guide += '<p class="eg-sub">句子提升</p>' + r.upgrades.map(function (u) {
          if (typeof u === 'string') return '<p>' + esc(cleanAI(u)) + '</p>';
          return '<p>' + esc(cleanAI((u.original || '') + (u.upgraded ? ' → ' + u.upgraded : '') + (u.note ? '（' + u.note + '）' : ''))) + '</p>';
        }).join('');
      }
      html += guide + '</div>';
    }
    if (r.level) html += '<div class="ad-sec"><span>等级</span><p>' + esc(r.level) + '</p></div>';
    if (r.comments && !hasGuide) html += '<div class="ad-sec"><span>AI 总评</span><p>' + esc(cleanAI(r.comments)) + '</p></div>';
    if (Array.isArray(r.breakdown) && r.breakdown.length) {
      html += '<div class="ad-sec"><span>得分点</span>' + r.breakdown.map(function (b) {
        var bpct = (b.max != null && Number(b.max) > 0 && b.score != null) ? Math.max(0, Math.min(100, Math.round(Number(b.score) / Number(b.max) * 100))) : 0;
        return '<div class="bd-row"><span class="bd-point">' + esc(b.point || '') + '</span><span class="bd-track"><i style="width:' + bpct + '%"></i></span><b>' + (b.score == null ? '' : round1(b.score)) + (b.max == null ? '' : ' / ' + round1(b.max)) + '</b></div>' + (b.comment ? '<p class="bd-comment">' + esc(cleanAI(b.comment)) + '</p>' : '');
      }).join('') + '</div>';
    }
    if (r.dimensions && Object.keys(r.dimensions).length) {
      html += '<div class="ad-sec"><span>维度评分</span>' + Object.keys(r.dimensions).map(function (k) {
        var v = r.dimensions[k], frac = null, txt = '';
        if (v && typeof v === 'object') { if (v.max != null && Number(v.max) > 0 && v.score != null) frac = Number(v.score) / Number(v.max); txt = (v.score != null ? v.score : '') + (v.max != null ? ' / ' + v.max : ''); }
        else if (typeof v === 'string' && /^\s*[\d.]+\s*\/\s*[\d.]+\s*$/.test(v)) { var pp = v.split('/'); frac = Number(pp[0]) / Number(pp[1]); txt = v.trim(); }
        else if (typeof v === 'number') { frac = v > 1 ? null : v; txt = v > 1 ? String(v) : Math.round(v * 100) + '%'; }
        else txt = String(v == null ? '' : v);
        return '<div class="bd-row"><span class="bd-point">' + esc(k) + '</span>' + (frac !== null ? '<span class="bd-track"><i style="width:' + Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%"></i></span>' : '<span class="bd-track"></span>') + '<b>' + esc(txt) + '</b></div>';
      }).join('') + '</div>';
    }
    if (r.missing) html += '<div class="ad-sec"><span>缺失要点</span><p>' + esc(cleanAI(r.missing)) + '</p></div>';
    if (r.suggestions) html += '<div class="ad-sec"><span>改进建议</span><p>' + esc(cleanAI(r.suggestions)) + '</p></div>';
    if (isEnglish && !hasGuide && colOk('语法与表达') && Array.isArray(r.grammar) && r.grammar.length) {
      html += '<div class="ad-sec"><span>语法与表达</span>' + r.grammar.map(function (g) {
        if (typeof g === 'string') return '<p>' + esc(cleanAI(g)) + '</p>';
        return '<p>' + esc(cleanAI((g.original || '') + (g.corrected ? ' → ' + g.corrected : '') + (g.reason ? '（' + g.reason + '）' : ''))) + '</p>';
      }).join('') + '</div>';
    }
    if (isEnglish && !hasGuide && colOk('句子升级') && Array.isArray(r.upgrades) && r.upgrades.length) {
      html += '<div class="ad-sec"><span>句子升级</span>' + r.upgrades.map(function (u) {
        if (typeof u === 'string') return '<p>' + esc(cleanAI(u)) + '</p>';
        return '<p>' + esc(cleanAI((u.original || '') + (u.upgraded ? ' → ' + u.upgraded : '') + (u.note ? '（' + u.note + '）' : ''))) + '</p>';
      }).join('') + '</div>';
    }
    var revisedLabel = '订正要点';
    if (isEnglish) revisedLabel = (q.kind === '翻译' && colOk('参考译文')) ? '参考译文' : (colOk('修改稿') ? '修改稿' : '订正要点');
    if (r.revised) html += '<div class="ad-sec"><span>' + revisedLabel + '</span><p>' + esc(cleanAI(r.revised)) + '</p></div>';
    if (r.deepExplain) html += '<div class="ad-sec"><span>AI 深度解析（强模型）</span><p>' + esc(cleanAI(r.deepExplain)) + '</p></div>';
    html += '<div class="ad-deep" id="adDeep' + idx + '" hidden></div>';
    return html;
  }

  async function openPaperDetail(id, focusIdx) {
    var main = document.querySelector('main') || document.body;
    var sec = document.getElementById('paperDetail');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'paperDetail';
      main.appendChild(sec);
    }
    sec.className = 'pr-shell';
    showDetailView();
    sec.hidden = false;
    sec.innerHTML = '<div class="card"><button type="button" class="btn ghost pd-back" data-back>← 返回学情分析</button><h2>做题详情</h2><p class="sub">正在加载原题与批改详情…</p></div>';
    sec.querySelectorAll('[data-back]').forEach(function (b) { b.addEventListener('click', closePaperDetail); });
    window.scrollTo(0, 0);

    try {
      var attP = window.AtlasUser.json('/api/attempts/' + encodeURIComponent(id));
      var res0 = await attP;
      var a = res0.attempt;
      if (!a) throw new Error('记录不存在');
      if (window.AtlasQuestions) { try { await window.AtlasQuestions.load(a.subject); } catch (e) {} }

      var byId = {};
      ((window.QUESTIONS && window.QUESTIONS.items) || []).forEach(function (it) { byId[it.id] = it; });
      var qs = (a.questions || []).map(function (q) {
        var it = byId[q.id];
        return it ? Object.assign({}, it, q, {
          subject: q.subject || it.subject || a.subject || '',
          text: it.text || q.text || '',
          passage: it.passage || q.passage || '',
          figures: (it.figures && it.figures.length) ? it.figures : (q.figures || []),
          answer: it.answer || q.answer || '',
          steps: (it.steps && it.steps.length) ? it.steps : (q.steps || []),
          pageImage: it.pageImage || q.pageImage || '',
          sourcePdf: it.sourcePdf || q.sourcePdf || '',
          sourcePage: it.sourcePage || q.sourcePage || 1,
          solutionPdf: it.solutionPdf || q.solutionPdf || '',
          solutionPage: it.solutionPage || q.solutionPage || 1,
        }) : Object.assign({ subject: a.subject || '' }, q);
      });

      var isEnglish = ['english', 'english2'].indexOf(a.subject || '') >= 0;
      var SA = window.AtlasSubjectAnalytics || null;
      var anaCfg = SA ? SA.config(a.subject) : null;
      var colOk = function (col) { return !SA || SA.columnAllowed(a.subject, col); };

      var sumGraded = 0, sumScore = 0, sumMax = 0, sumRate = null;
      var cFull = 0, cPart = 0, cZero = 0, cPend = 0;
      function recomputeStats() {
        sumGraded = 0; sumScore = 0; sumMax = 0;
        cFull = 0; cPart = 0; cZero = 0; cPend = 0;
        qs.forEach(function (q) {
          var rr = (a.results || {})[q.id] || {};
          var rt = rate(rr);
          if (rr.status === 'graded' && Number(rr.maxScore) > 0) {
            sumGraded++; sumScore += Number(rr.score); sumMax += Number(rr.maxScore);
            if (rt >= 1) cFull++;
            else if (rt > 0) cPart++;
            else cZero++;
          } else cPend++;
        });
        sumRate = sumMax > 0 ? sumScore / sumMax : null;
        var stAtt = (state.attempts || []).filter(function (x) { return x.id === a.id; })[0];
        if (stAtt) {
          stAtt.results = Object.assign({}, a.results || {});
          stAtt.score = sumScore;
          stAtt.knownMaxScore = sumMax;
          stAtt.status = sumGraded === qs.length ? 'graded' : 'pending';
        }
      }
      recomputeStats();

      var firstWrongIdx = qs.findIndex(function (q) {
        var rr = (a.results || {})[q.id] || {};
        var rt = rate(rr);
        return rr.status === 'failed' || (rt !== null && rt < 1);
      });
      var rvState = {
        viewMode: 'focus',
        filterMode: 'all',
        curIdx: focusIdx != null ? Math.max(0, Math.min(qs.length - 1, focusIdx)) : (firstWrongIdx >= 0 ? firstWrongIdx : 0),
        coachData: (a.coachAnalysis && (a.coachAnalysis.structured || a.coachAnalysis.reply)) ? a.coachAnalysis : null,
        analysisReply: (a.coachAnalysis && a.coachAnalysis.reply) || null,
        sheetOpen: false,
        qaMap: {},
      };

      function matchesFilter(idx) {
        var q = qs[idx]; if (!q) return false;
        var rr = (a.results || {})[q.id] || {};
        var rt = rate(rr);
        if (rvState.filterMode === 'wrong') return rr.status === 'failed' || (rt !== null && rt < 1);
        if (rvState.filterMode === 'full') return rt !== null && rt >= 1;
        if (rvState.filterMode === 'pending') return rr.status === 'failed' || rt === null;
        return true;
      }
      function filteredIndices() {
        var out = [];
        for (var i = 0; i < qs.length; i++) if (matchesFilter(i)) out.push(i);
        return out;
      }

      function renderDetailShell() {
        var indices = filteredIndices();
        if (indices.length && indices.indexOf(rvState.curIdx) < 0) rvState.curIdx = indices[0];
        var headerScore = round1(sumScore) + ' / ' + round1(sumMax) + ' 分 · ' + (sumRate === null ? '待批改' : pct(sumRate));
        sec.innerHTML =
          '<div class="pr-topbar">' +
            '<button type="button" class="btn ghost" data-back>← 返回学情分析</button>' +
            '<div class="pr-top-title"><b>' + esc(paperTitle(a)) + '</b><span>' + esc(headerScore) + ' · 已批改 ' + sumGraded + ' / ' + qs.length + ' 题</span></div>' +
            '<div class="pr-view-tabs" role="tablist">' +
              '<button type="button" data-view="focus" class="' + (rvState.viewMode === 'focus' ? 'on' : '') + '">逐题精看</button>' +
              '<button type="button" data-view="overview" class="' + (rvState.viewMode === 'overview' ? 'on' : '') + '">全卷总览</button>' +
              '<button type="button" data-view="list" class="' + (rvState.viewMode === 'list' ? 'on' : '') + '">整卷列表</button>' +
            '</div>' +
            (rvState.viewMode === 'focus' ? '<button type="button" class="btn ghost pr-toc-btn" id="prTocBtn">答题卡</button>' : '') +
          '</div>' +
          '<div id="prBody"></div>';

        sec.querySelectorAll('[data-back]').forEach(function (b) { b.addEventListener('click', closePaperDetail); });
        sec.querySelectorAll('[data-view]').forEach(function (b) {
          b.addEventListener('click', function () {
            rvState.viewMode = b.dataset.view;
            rvState.sheetOpen = false;
            renderDetailShell();
          });
        });
        var tocBtn = sec.querySelector('#prTocBtn');
        if (tocBtn) tocBtn.addEventListener('click', function () {
          rvState.sheetOpen = !rvState.sheetOpen;
          var sh = sec.querySelector('.pr-sheet');
          if (sh) sh.classList.toggle('open', rvState.sheetOpen);
        });

        var bodyHost = sec.querySelector('#prBody');
        if (rvState.viewMode === 'focus') renderFocusView(bodyHost, indices);
        else if (rvState.viewMode === 'overview') renderOverviewView(bodyHost);
        else renderListView(bodyHost, indices);
      }

      function renderFocusView(host, indices) {
        var idx = rvState.curIdx;
        var q = qs[idx];
        var r = (a.results || {})[q.id] || {};
        var ans = (a.answers || {})[q.id] || {};
        var graded = r.status === 'graded';
        var rt = rate(r);
        var cls = rateCls(rt, r.status);
        var parts = parseQuestionParts(q.text);
        var stdLetters = answerLetters(q);
        var picked = Array.isArray(ans.selected) ? ans.selected.filter(Boolean).map(function (s) { return String(s).toUpperCase(); }) : [];
        var figs = (q.figures || []).map(figureUrl).filter(Boolean);
        var hasPassage = !!(q.passage && q.passage.trim());

        var fCounts = {
          all: qs.length,
          wrong: qs.filter(function (qq) { var rr = (a.results || {})[qq.id] || {}, t = rate(rr); return rr.status === 'failed' || (t !== null && t < 1); }).length,
          full: qs.filter(function (qq) { var t = rate((a.results || {})[qq.id] || {}); return t !== null && t >= 1; }).length,
          pending: qs.filter(function (qq) { var rr = (a.results || {})[qq.id] || {}, t = rate(rr); return rr.status === 'failed' || t === null; }).length,
        };

        var sheetHtml =
          '<aside class="pr-sheet' + (rvState.sheetOpen ? ' open' : '') + '" aria-label="答题卡">' +
            '<div class="pr-sheet-head"><b>答题卡</b><span>' + indices.length + ' / ' + qs.length + ' 题</span></div>' +
            '<div class="pr-filters">' +
              [['all', '全部'], ['wrong', '丢分'], ['full', '满分'], ['pending', '待批']].map(function (f) {
                return '<button type="button" class="pr-filter' + (rvState.filterMode === f[0] ? ' on' : '') + '" data-flt="' + f[0] + '">' + f[1] + ' ' + fCounts[f[0]] + '</button>';
              }).join('') +
            '</div>' +
            '<div class="pr-qgrid">' +
              (indices.length ? indices.map(function (qi) {
                var qq = qs[qi], rr = (a.results || {})[qq.id] || {}, qrt = rate(rr), qcls = rateCls(qrt, rr.status);
                return '<button type="button" class="ad-cell ' + qcls + (qi === idx ? ' cur' : '') + '" data-qidx="' + qi + '" title="第 ' + (qi + 1) + ' 题">' + (qi + 1) + '</button>';
              }).join('') : '<p class="sub" style="grid-column:1/-1;margin:6px 0">该筛选下无题目</p>') +
            '</div>' +
            '<div class="pr-sheet-legend">' +
              '<span><i style="background:#E4F0E7;border-color:#9CC3A6"></i>满分</span>' +
              '<span><i style="background:#FBF0D3;border-color:#E3C878"></i>部分分</span>' +
              '<span><i style="background:#F9E3E1;border-color:#DFA49F"></i>丢分/零分</span>' +
              '<span><i style="background:#F1EEE6"></i>待批</span>' +
            '</div>' +
            '<div class="pr-sheet-acts">' +
              '<button type="button" id="prGoOverview">全卷报告 & AI 教学分析</button>' +
              '<button type="button" class="danger" id="prResetBtn">重置这套（二刷用）</button>' +
            '</div>' +
          '</aside>';

        var srcBtns =
          (q.pageImage ? '<button type="button" class="pr-src-btn" id="prPageImgBtn">原题整页图</button>' : '') +
          (q.sourcePdf ? '<a class="pr-src-btn" href="' + encodeURI(q.sourcePdf) + '#page=' + (q.sourcePage || 1) + '" target="_blank" rel="noopener">原卷 PDF ↗</a>' : '') +
          (q.solutionPdf ? '<a class="pr-src-btn" href="' + encodeURI(q.solutionPdf) + '#page=' + (q.solutionPage || 1) + '" target="_blank" rel="noopener">原解析 PDF ↗</a>' : '');

        var figsHtml = figs.length ? '<div class="pr-figs">' + figs.map(function (u, fi) {
          return '<button type="button" class="pr-fig-btn" data-lb-fig="' + fi + '"><img src="' + esc(u) + '" alt="题图" onerror="this.parentElement.remove()"><span>点击放大配图</span></button>';
        }).join('') + '</div>' : '';

        var stemHtml = parts.stem.length ? '<div class="pr-stem">' + parts.stem.map(function (ln) { return '<p>' + inline(ln) + '</p>'; }).join('') + '</div>' : '';
        var optsHtml = parts.opts.length ? '<div class="pr-opts">' + parts.opts.map(function (o) {
          var isStd = stdLetters.indexOf(o.l) >= 0;
          var isMine = picked.indexOf(o.l) >= 0;
          var clsList = ['pr-opt'];
          if (isMine && isStd) clsList.push('opt-picked-ok');
          else if (isMine && stdLetters && !isStd) clsList.push('opt-wrong');
          else if (isStd) clsList.push('opt-correct');
          var tags = '';
          if (isStd) tags += '<span class="ot-tag ans">正确答案</span>';
          if (isMine) tags += '<span class="ot-tag ' + (isStd || !stdLetters ? 'mine-ok' : 'mine-bad') + '">我的选择</span>';
          return '<div class="' + clsList.join(' ') + '"><span class="ol">' + esc(o.l) + '</span><span class="ot"><span class="ot-text">' + inline(o.t) + '</span></span>' + (tags ? '<span class="ot-tags">' + tags + '</span>' : '') + '</div>';
        }).join('') + '</div>' : '';

        var myAnswerHtml = '';
        if (picked.length && !parts.opts.length) myAnswerHtml += '<div class="ad-sec"><span>我的选择</span><p>' + esc(picked.join('、')) + '</p></div>';
        var work = String(ans.work || '').trim();
        if (work) {
          var workLabel = '我的作答';
          if (isEnglish && q.kind === '翻译') workLabel = '我的译文';
          else if (isEnglish && /作文/.test(q.kind || '')) workLabel = '我的作文';
          if (q.kind === '填空题') {
            var workTex = work.split(/[；;]/).map(function (seg) { return smartToTex(seg); }).join('；');
            myAnswerHtml += '<div class="ad-sec"><span>我的填空作答</span><p>' + workTex + '</p></div>';
          } else {
            myAnswerHtml += '<div class="ad-sec"><span>' + workLabel + '</span><p>' + esc(cleanAI(work)) + '</p></div>';
          }
        }
        var ansImgs = Array.isArray(ans.images) && ans.images.length ? ans.images : (ans.image ? [ans.image] : []);
        if (ansImgs.length) {
          myAnswerHtml += '<div class="ad-sec"><span>作答照片（点击可放大、旋转、逐页查看 · 共 ' + ansImgs.length + ' 页）</span><div class="pr-photos">' +
            ansImgs.map(function (u, pi) {
              return '<button type="button" class="pr-photo-card" data-lb-photo="' + pi + '"><img loading="lazy" decoding="async" src="' + esc(u) + '" alt="作答照片第 ' + (pi + 1) + ' 页"><span class="pr-photo-cap"><span>第 ' + (pi + 1) + ' 页</span><span>放大 ↗</span></span></button>';
            }).join('') + '</div></div>';
        }
        if (!picked.length && !work && !ansImgs.length) {
          myAnswerHtml = '<div class="ad-sec"><span>我的作答</span><p style="color:var(--muted)">本题暂无提交作答记录。</p></div>';
        }

        var solHtml = '';
        if (q.answer || (q.steps && q.steps.length)) {
          solHtml = '<div class="pr-sol">' +
            (q.answer ? '<div class="ad-sec"><span>参考答案</span><p>' + fmt(q.answer) + '</p></div>' : '') +
            ((q.steps && q.steps.length) ? '<div class="ad-sec"><span>完整解析</span><ol class="pr-sol-steps">' + q.steps.map(function (st) { return '<li>' + fmt(st) + '</li>'; }).join('') + '</ol></div>' : '') +
          '</div>';
        }

        var curMaxScore = round1(Number(r.maxScore || q.maxScore || 5));
        var curScoreVal = r.score != null && Number.isFinite(Number(r.score)) ? round1(r.score) : '';
        var revNoteVal = (r.manualReview && r.manualReview.note) ? r.manualReview.note : '';
        var reviewBoxHtml =
          '<div class="pr-review-box" id="prReviewBox" hidden>' +
            '<div class="pr-review-head"><b>人工复核修改评分</b><span>满分 ' + curMaxScore + ' 分</span></div>' +
            '<div class="pr-review-row">' +
              '<label>复核得分：<input type="number" id="prReviewScore" min="0" max="' + curMaxScore + '" step="0.5" value="' + esc(curScoreVal) + '"> / ' + curMaxScore + ' 分</label>' +
              '<div class="pr-review-presets">' +
                '<button type="button" data-rev-preset="0">0 分</button>' +
                '<button type="button" data-rev-preset="half">半分</button>' +
                '<button type="button" data-rev-preset="full">满分</button>' +
              '</div>' +
            '</div>' +
            '<input type="text" class="pr-review-note-in" id="prReviewNote" maxlength="300" placeholder="复核说明（选填，例如：步骤等价应给过程分 / 错判纠正）" value="' + esc(revNoteVal) + '">' +
            '<div class="pr-review-acts">' +
              '<button type="button" class="btn" id="prReviewSave">保存复核评分</button>' +
              (r.manualReview && r.aiOriginalScore != null ? '<button type="button" class="btn ghost" id="prReviewReset">恢复 AI 原分（' + round1(r.aiOriginalScore) + '）</button>' : '') +
              '<span class="pr-review-msg" id="prReviewMsg"></span>' +
            '</div>' +
          '</div>';

        var qaState = rvState.qaMap[q.id] || { conversationId: '', turns: [] };
        rvState.qaMap[q.id] = qaState;
        var qaPanelHtml =
          '<div class="pr-qa-panel" id="prQaPanel">' +
            '<div class="pr-qa-head"><b>答案看不懂？向 AI 追问本题</b><span>紧扣本题题干、解析步骤与你的作答即时答疑</span></div>' +
            '<div class="pr-qa-chips">' +
              '<button type="button" class="pr-qa-chip" data-qa-chip="解析里的关键步骤没看懂，请拆细一步一步讲清楚。">关键步骤拆细讲</button>' +
              '<button type="button" class="pr-qa-chip" data-qa-chip="能不能换一种更直观的方法或思路讲解这道题？">换一种方法讲</button>' +
              '<button type="button" class="pr-qa-chip" data-qa-chip="这道题最容易踩的坑和前提条件是什么？">常见易错点</button>' +
            '</div>' +
            '<div class="pr-qa-thread" id="prQaThread"' + (qaState.turns.length ? '' : ' hidden') + '>' +
              qaState.turns.map(function (t) {
                return '<div class="pr-qa-msg ' + (t.role === 'user' ? 'user' : 'ai') + '">' +
                  '<span class="pr-qa-role">' + (t.role === 'user' ? '我' : 'AI') + '</span>' +
                  '<div class="pr-qa-bubble">' + (t.role === 'user' ? esc(t.content) : fmt(cleanAI(t.content))) + '</div>' +
                '</div>';
              }).join('') +
            '</div>' +
            '<div class="pr-qa-compose">' +
              '<input type="text" id="prQaInput" maxlength="600" placeholder="哪里没看懂？比如：第二步积分换限为什么变成那样？">' +
              '<button type="button" class="btn" id="prQaSend">提问</button>' +
            '</div>' +
          '</div>';

        var questionSideHtml =
          figsHtml + stemHtml + optsHtml +
          '<div class="pr-block">' + myAnswerHtml + renderDiagnosisHTML(q, r, isEnglish, colOk, idx) + '</div>' +
          solHtml +
          '<div class="ad-actions">' +
            '<button type="button" class="mark-btn" data-mark-fav="' + esc(q.id) + '">☆ 收藏</button>' +
            '<button type="button" class="mark-btn" data-mark-wb="' + esc(q.id) + '">＋ 加入错题本</button>' +
            '<button type="button" class="mark-btn" id="prReviewToggle">✎ 人工复核改分</button>' +
            (graded ? '<button type="button" class="mark-btn" data-explain="' + esc(q.id) + '" data-explain-idx="' + idx + '">' + (r.deepExplain ? '重新生成深度解析' : 'AI 深度解析') + '</button>' : '') +
          '</div>' +
          reviewBoxHtml +
          qaPanelHtml;

        var bodyInner = hasPassage
          ? '<div class="pr-split"><aside class="pr-passage"><div class="pr-passage-title">' + (isEnglish ? 'READING PASSAGE' : '材料正文') + '</div>' + passageHTML(q.passage, q.kind === '完形', isEnglish) + '</aside><div class="pr-qmain">' + questionSideHtml + '</div></div>'
          : questionSideHtml;

        var dictBarHtml = isEnglish
          ? '<div class="pr-dict-bar">' +
              '<span class="pr-dict-tip">扇贝式查词 · 原文 / 题干 / 选项 / 解析全词可点，词库无收录自动在线查</span>' +
              '<div class="pr-dict-form">' +
                '<input type="search" id="prDictInput" maxlength="80" placeholder="输入任意英文词或短语在线查义…">' +
                '<button type="button" id="prDictBtn">查词</button>' +
              '</div>' +
            '</div>'
          : '';

        var posInFlt = indices.indexOf(idx);
        var hasPrev = posInFlt > 0;
        var hasNext = posInFlt >= 0 && posInFlt < indices.length - 1;

        var stageHtml =
          '<div class="pr-stage">' +
            '<article class="pr-paper' + (hasPassage ? ' has-passage' : '') + '" id="prPaperCard">' +
              '<div class="pr-qhead">' +
                '<span class="pr-qno">第 ' + (idx + 1) + ' 题 / 共 ' + qs.length + ' 题</span>' +
                '<span class="pr-qmeta">' + esc(q.kind || '') + (q.difficulty ? ' · ' + esc(q.difficulty) : '') + (q.year ? ' · 真题 ' + q.year : '') + (q.kpName ? ' · ' + esc(q.kpName) : '') + '</span>' +
                '<div class="pr-src-links">' + srcBtns + '</div>' +
                '<span class="ad-score ' + cls + '">' + (graded ? round1(r.score) + ' / ' + round1(r.maxScore) : r.status === 'failed' ? '批改失败' : '待批改') + '</span>' +
              '</div>' +
              dictBarHtml +
              bodyInner +
            '</article>' +
            '<div class="pr-nav">' +
              '<button type="button" class="btn ghost" id="prPrevBtn"' + (hasPrev ? '' : ' disabled') + '>← 上一题</button>' +
              '<span class="pr-nav-hint">' + (indices.length ? '当前筛选第 ' + (posInFlt + 1) + ' / ' + indices.length + ' 题 · 支持 ← → 方向键切题' : '当前筛选无题目') + '</span>' +
              '<button type="button" class="btn" id="prNextBtn"' + (hasNext ? '' : ' disabled') + '>下一题 →</button>' +
            '</div>' +
          '</div>';

        host.innerHTML = '<div class="pr-grid">' + sheetHtml + stageHtml + '</div>';

        host.querySelectorAll('[data-flt]').forEach(function (b) {
          b.addEventListener('click', function () {
            rvState.filterMode = b.dataset.flt;
            var ni = filteredIndices();
            if (ni.length && ni.indexOf(rvState.curIdx) < 0) rvState.curIdx = ni[0];
            renderFocusView(host, ni);
          });
        });
        host.querySelectorAll('[data-qidx]').forEach(function (b) {
          b.addEventListener('click', function () {
            rvState.curIdx = Number(b.dataset.qidx);
            rvState.sheetOpen = false;
            renderFocusView(host, indices);
            var card = document.getElementById('prPaperCard');
            if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        });
        var ovBtn = host.querySelector('#prGoOverview');
        if (ovBtn) ovBtn.addEventListener('click', function () { rvState.viewMode = 'overview'; renderDetailShell(); });
        var rstBtn = host.querySelector('#prResetBtn');
        if (rstBtn) rstBtn.addEventListener('click', function () { resetPaper(a.id, rstBtn); });
        var prevBtn = host.querySelector('#prPrevBtn');
        var nextBtn = host.querySelector('#prNextBtn');
        if (prevBtn && hasPrev) prevBtn.addEventListener('click', function () {
          rvState.curIdx = indices[posInFlt - 1];
          renderFocusView(host, indices);
          window.scrollTo(0, 0);
        });
        if (nextBtn && hasNext) nextBtn.addEventListener('click', function () {
          rvState.curIdx = indices[posInFlt + 1];
          renderFocusView(host, indices);
          window.scrollTo(0, 0);
        });

        /* 灯箱绑定：作答照片 / 题图 / 原题整页图 */
        if (ansImgs.length) {
          var photoItems = ansImgs.map(function (u, pi) { return { src: u, title: '第 ' + (idx + 1) + ' 题 · 作答照片 第 ' + (pi + 1) + ' 页' }; });
          host.querySelectorAll('[data-lb-photo]').forEach(function (btn) {
            btn.addEventListener('click', function () { openLightbox(photoItems, Number(btn.dataset.lbPhoto)); });
          });
        }
        if (figs.length) {
          var figItems = figs.map(function (u, fi) { return { src: u, title: '第 ' + (idx + 1) + ' 题 · 配图 ' + (figs.length > 1 ? fi + 1 : '') }; });
          host.querySelectorAll('[data-lb-fig]').forEach(function (btn) {
            btn.addEventListener('click', function () { openLightbox(figItems, Number(btn.dataset.lbFig)); });
          });
        }
        var pageImgBtn = host.querySelector('#prPageImgBtn');
        if (pageImgBtn && q.pageImage) {
          pageImgBtn.addEventListener('click', function () {
            openLightbox([{ src: q.pageImage, title: '第 ' + (idx + 1) + ' 题 · 原题整页扫描' }], 0);
          });
        }

        wireQuestionActions(host, idx, q, r, ans);
        var actBox = host.querySelector('.ad-actions');
        if (window.AtlasMarks && actBox) window.AtlasMarks.wire(actBox);
        var paperEl = document.getElementById('prPaperCard');
        if (window.AtlasKatex) window.AtlasKatex.render(paperEl);
        if (isEnglish && paperEl) {
          enhanceEnglishReview(paperEl);
          var dictIn = paperEl.querySelector('#prDictInput');
          var dictBtn = paperEl.querySelector('#prDictBtn');
          var runLookup = function () {
            var val = String(dictIn && dictIn.value || '').trim();
            if (!val) { if (dictIn) dictIn.focus(); return; }
            ensureEnglishWords().then(function (ew) {
              if (ew && ew.lookupWord) ew.lookupWord(val, dictBtn || dictIn);
            });
          };
          if (dictBtn) dictBtn.addEventListener('click', runLookup);
          if (dictIn) dictIn.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); runLookup(); }
          });
        }
      }

      function renderOverviewView(host) {
        var rVal = sumRate === null ? 0 : Math.max(0, Math.min(1, sumRate));
        var circ = 2 * Math.PI * 44;
        var dash = (circ * rVal).toFixed(1);
        var tot = Math.max(1, qs.length);
        var donut = '<svg viewBox="0 0 110 110" width="112" height="112" role="img" aria-label="本卷得分率">' +
          '<circle cx="55" cy="55" r="44" fill="none" stroke="#EFE9D8" stroke-width="10"/>' +
          '<circle cx="55" cy="55" r="44" fill="none" stroke="' + (rVal >= 0.8 ? '#3E7A4E' : rVal >= 0.5 ? '#B8860B' : '#A8342A') + '" stroke-width="10" stroke-linecap="round" stroke-dasharray="' + dash + ' ' + circ.toFixed(1) + '" transform="rotate(-90 55 55)"/>' +
          '<text x="55" y="53" text-anchor="middle" font-size="22" font-weight="700" fill="#17161A">' + (sumRate === null ? '—' : pct(sumRate)) + '</text>' +
          '<text x="55" y="70" text-anchor="middle" font-size="10.5" fill="#6E675C">总得分率</text>' +
        '</svg>';

        var wrongItems = [];
        qs.forEach(function (qq, qi) {
          var rr = (a.results || {})[qq.id] || {};
          var rt = rate(rr);
          if (rr.status === 'failed' || (rt !== null && rt < 1)) wrongItems.push({ q: qq, r: rr, rt: rt, i: qi });
        });

        host.innerHTML =
          '<div class="pr-ov-top">' +
            '<div class="card pr-donut-card">' + donut + '<b style="margin-top:8px;font-size:15px">' + round1(sumScore) + ' / ' + round1(sumMax) + ' 分</b><span class="sub" style="margin:2px 0 0">已批改 ' + sumGraded + ' / ' + qs.length + ' 题</span></div>' +
            '<div class="card"><h2>得分构成分布</h2><p class="sub">按各题得分完整度分布，点击右侧按钮可直接回到逐题精看。</p>' +
              '<div class="pr-dist-bars">' +
                '<div class="pr-dist-pillbar">' +
                  '<i style="width:' + (cFull / tot * 100).toFixed(1) + '%;background:#3E7A4E"></i>' +
                  '<i style="width:' + (cPart / tot * 100).toFixed(1) + '%;background:#D9A62E"></i>' +
                  '<i style="width:' + (cZero / tot * 100).toFixed(1) + '%;background:#C0453E"></i>' +
                  '<i style="width:' + (cPend / tot * 100).toFixed(1) + '%;background:#D6CEBC"></i>' +
                '</div>' +
                '<div class="pr-dist-legend">' +
                  '<span><i style="background:#3E7A4E"></i>满分 ' + cFull + ' 题</span>' +
                  '<span><i style="background:#D9A62E"></i>部分分 ' + cPart + ' 题</span>' +
                  '<span><i style="background:#C0453E"></i>零分 ' + cZero + ' 题</span>' +
                  '<span><i style="background:#D6CEBC"></i>待批/失败 ' + cPend + ' 题</span>' +
                '</div>' +
              '</div>' +
              '<div class="ad-actions" style="border-top:0;padding-top:10px">' +
                '<button type="button" class="btn" id="ovBackFocus">继续逐题精看 →</button>' +
                '<button type="button" class="btn ghost" id="ovResetBtn">重置这套二刷</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div id="adMastery"></div>' +
          '<div class="card"><h2>AI 教学分析</h2><div class="ad-analysis-bar"><button type="button" class="coach-btn" id="adAnalysisBtn">' + (rvState.coachData ? '重新生成 AI 教学分析' : '生成 AI 教学分析') + '</button><span class="sub" style="margin:0">' + (anaCfg ? '按本科目口径（' + esc(anaCfg.groupTitle) + '）输出结构化诊断、可点跳错题、复盘清单与追问。' : '输出结构化诊断、错因解剖、复盘清单与下周配比，支持直接追问。') + '</span></div>' +
          '<div id="adAnalysis" class="ad-analysis"' + (rvState.coachData ? '' : ' hidden') + '></div></div>' +
          '<div class="card"><h2>未满分 & 异常题速览（' + wrongItems.length + ' 题）</h2>' +
            (wrongItems.length ? wrongItems.map(function (w) {
              return '<div class="row"><div class="rhead"><b>第 ' + (w.i + 1) + ' 题 · ' + esc(w.q.kind || '') + (w.q.kpName ? ' · ' + esc(w.q.kpName) : '') + '</b>' +
                '<button type="button" class="mark-btn" data-jump-q="' + w.i + '">' + (w.r.status === 'failed' ? '批改失败 · 去重批 →' : round1(w.r.score) + ' / ' + round1(w.r.maxScore) + ' · 精看 →') + '</button></div></div>';
            }).join('') : '<p class="sub">本套所有已批改题均已拿满分！</p>') +
          '</div>';

        var mh = host.querySelector('#adMastery');
        if (mh && window.AtlasAssessment) {
          try { window.AtlasAssessment.renderMastery(mh, qs, a.results || {}, { subjectAnalytics: true, subject: a.subject, inline: true }); } catch (e) {}
          if (window.AtlasKatex) window.AtlasKatex.render(mh);
        }
        host.querySelector('#ovBackFocus').onclick = function () { rvState.viewMode = 'focus'; renderDetailShell(); };
        host.querySelector('#ovResetBtn').onclick = function () { resetPaper(a.id, host.querySelector('#ovResetBtn')); };
        host.querySelectorAll('[data-jump-q]').forEach(function (b) {
          b.addEventListener('click', function () {
            rvState.curIdx = Number(b.dataset.jumpQ);
            rvState.viewMode = 'focus';
            renderDetailShell();
          });
        });
        wireAnalysisBtn(host);
        if (rvState.coachData) renderAttemptCoach(host.querySelector('#adAnalysis'), rvState.coachData);
      }

      function renderAttemptCoach(box, dataObj) {
        if (!box || !dataObj) return;
        if (window.AtlasCoachReport) {
          window.AtlasCoachReport.render(box, dataObj, {
            checklistKey: 'atlas.coach.chk.att.' + a.id,
            context: { source: 'attempt-analysis', attemptId: a.id, subject: a.subject },
            onJumpQuestion: function (qNo) {
              rvState.curIdx = Math.max(0, Math.min(qs.length - 1, qNo - 1));
              rvState.viewMode = 'focus';
              renderDetailShell();
            }
          });
        } else {
          box.hidden = false;
          box.innerHTML = '<div class="ad-sec"><span>AI 教学分析</span><p>' + esc(cleanAI(dataObj.reply || '')) + '</p></div>';
          if (window.AtlasKatex) window.AtlasKatex.render(box);
        }
      }

      function buildAttemptCoachPrompt() {
        var lines = [
          '试卷：' + paperTitle(a) + '，科目：' + subjectName(a.subject, [a]) + '，共 ' + qs.length + ' 题，已批改 ' + sumGraded + ' 题，得分 ' + round1(sumScore) + '/' + round1(sumMax) + '（得分率 ' + (sumRate === null ? '待批改' : pct(sumRate)) + '）。',
          '作答分布：满分 ' + cFull + ' 题，部分分 ' + cPart + ' 题，零分 ' + cZero + ' 题，待批/失败 ' + cPend + ' 题。'
        ];
        var sameSubj = (state.attempts || []).filter(function (x) { return x.subject === a.subject && x.id !== a.id; }).map(paperStats).filter(function (p) { return p.rate !== null; });
        if (sameSubj.length && sumRate !== null) {
          var prevP = sameSubj[sameSubj.length - 1];
          lines.push('对比上一套同科（' + prevP.title + '）：得分率 ' + pct(prevP.rate) + ' → 本套 ' + pct(sumRate) + '。');
        }
        if (anaCfg && SA) {
          lines.push(SA.aiFocus(a.subject));
          lines.push(SA.guardLine(a.subject));
          var dimMap = {};
          qs.forEach(function (q) {
            var r = (a.results || {})[q.id] || {};
            if (r.status !== 'graded' || !(Number(r.maxScore) > 0)) return;
            var dName = SA.radarDimFor(a.subject, q);
            if (!dName) return;
            if (!dimMap[dName]) dimMap[dName] = { s: 0, m: 0, n: 0 };
            dimMap[dName].s += Number(r.score);
            dimMap[dName].m += Number(r.maxScore);
            dimMap[dName].n += 1;
          });
          var dimParts = Object.keys(dimMap).map(function (k) {
            var v = dimMap[k];
            return k + ' ' + round1(v.s) + '/' + round1(v.m) + '（' + Math.round(v.s / Math.max(1, v.m) * 100) + '%）';
          });
          if (dimParts.length) lines.push('模块得分汇总：' + dimParts.join('；'));
        }
        qs.forEach(function (q, i) {
          var r = (a.results || {})[q.id] || {};
          var grp = anaCfg ? SA.groupOf(a.subject, q) : null;
          var extra = '';
          if (r.status === 'graded') {
            extra = '得分 ' + r.score + '/' + r.maxScore +
              (r.level ? '，等级 ' + r.level : '') +
              (Array.isArray(r.errorTags) && r.errorTags.length ? '，错因标签：' + r.errorTags.join('、') : '') +
              (r.missing ? '，缺失要点：' + String(r.missing).slice(0, 100) : '') +
              (r.comments ? '，评语：' + String(r.comments).slice(0, 90) : '');
          } else {
            extra = r.status === 'failed' ? '批改失败' : '未批改';
          }
          lines.push('第' + (i + 1) + '题 ' + (grp ? '归组：' + grp.label + '，' : '') + '考点：' + (q.kpName || q.kp || '未标注') + '，题型：' + (q.kind || '') + '，' + extra);
        });
        return lines.join('\n');
      }

      function renderListView(host, indices) {
        host.innerHTML =
          '<div class="card">' +
            '<div class="pr-filters" style="margin-bottom:12px">' +
              [['all', '全部'], ['wrong', '只看丢分'], ['full', '只看满分'], ['pending', '待批/失败']].map(function (f) {
                return '<button type="button" class="pr-filter' + (rvState.filterMode === f[0] ? ' on' : '') + '" data-flt="' + f[0] + '">' + f[1] + '</button>';
              }).join('') +
            '</div>' +
            (indices.length ? indices.map(function (qi) {
              var q = qs[qi], rr = (a.results || {})[q.id] || {}, qrt = rate(rr), qcls = rateCls(qrt, rr.status);
              var parts = parseQuestionParts(q.text);
              var preview = parts.stem.slice(0, 2).join(' ');
              return '<div class="ad-card"><div class="ad-head" data-jump-q="' + qi + '">' +
                '<b>第 ' + (qi + 1) + ' 题</b><span>' + esc(q.kind || '') + (q.kpName ? ' · ' + esc(q.kpName) : '') + '</span>' +
                '<b class="ad-score ' + qcls + '">' + (rr.status === 'graded' ? round1(rr.score) + ' / ' + round1(rr.maxScore) : rr.status === 'failed' ? '批改失败' : '待批改') + '</b>' +
                '<button type="button" class="mark-btn" data-jump-q="' + qi + '">精看原题与解析 →</button></div>' +
                (preview ? '<div class="ad-sec"><p>' + inline(preview) + '</p></div>' : '') +
              '</div>';
            }).join('') : '<p class="sub">当前筛选下没有题目。</p>') +
          '</div>';
        host.querySelectorAll('[data-flt]').forEach(function (b) {
          b.addEventListener('click', function () { rvState.filterMode = b.dataset.flt; renderListView(host, filteredIndices()); });
        });
        host.querySelectorAll('[data-jump-q]').forEach(function (b) {
          b.addEventListener('click', function () {
            rvState.curIdx = Number(b.dataset.jumpQ);
            rvState.viewMode = 'focus';
            renderDetailShell();
          });
        });
        if (window.AtlasKatex) window.AtlasKatex.render(host);
        if (isEnglish) enhanceEnglishReview(host);
      }

      function wireAnalysisBtn(host) {
        var anaBtn = host.querySelector('#adAnalysisBtn');
        if (!anaBtn) return;
        anaBtn.addEventListener('click', function () {
          var box = host.querySelector('#adAnalysis');
          box.hidden = false;
          box.innerHTML = '<p class="sub">AI 教练正在生成结构化教学诊断…</p>';
          anaBtn.disabled = true;
          window.AtlasUser.json('/api/coach', 'POST', {
            context: { source: 'attempt-analysis', attemptId: a.id, subject: a.subject, structured: true },
            messages: [{ role: 'user', content: buildAttemptCoachPrompt() }]
          }).then(function (r) {
            rvState.analysisReply = r.reply || '';
            rvState.coachData = {
              structured: r.structured || null,
              reply: rvState.analysisReply,
              conversationId: r.conversationId || '',
              updatedAt: Date.now()
            };
            a.coachAnalysis = rvState.coachData;
            renderAttemptCoach(box, rvState.coachData);
            anaBtn.textContent = '重新生成 AI 教学分析';
          }).catch(function (e) {
            box.innerHTML = '<p class="sub">分析生成失败：' + esc(e.message) + '</p>';
          }).then(function () { anaBtn.disabled = false; });
        });
      }

      function wireQuestionActions(host, idx, curQ, curRes, curAns) {
        host.querySelectorAll('[data-explain]').forEach(function (b) {
          b.addEventListener('click', async function () {
            var box = document.getElementById('adDeep' + b.dataset.explainIdx);
            if (!box) return;
            box.hidden = false; box.innerHTML = '<p class="sub">强模型正在生成深度解析，稍等…</p>';
            b.disabled = true;
            try {
              var out = await window.AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/explain', 'POST', { questionId: b.dataset.explain, force: true });
              var q = qs[idx];
              a.results = a.results || {};
              a.results[q.id] = Object.assign({}, a.results[q.id] || {}, { deepExplain: out.deepExplain || '' });
              box.innerHTML = '<div class="ad-sec"><span>AI 深度解析（强模型）</span><p>' + esc(cleanAI(out.deepExplain || '')) + '</p></div>';
              if (window.AtlasKatex) window.AtlasKatex.render(box);
              b.textContent = '重新生成深度解析';
            } catch (e) { box.innerHTML = '<p class="sub">生成失败：' + esc(e.message) + '</p>'; }
            b.disabled = false;
          });
        });
        host.querySelectorAll('[data-regrade]').forEach(function (b) {
          b.addEventListener('click', async function () {
            var qid = b.dataset.regrade;
            b.disabled = true; b.textContent = '重批中…';
            try {
              await window.AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/grade', 'POST', { questionId: qid });
              openPaperDetail(a.id, idx);
            } catch (e) {
              b.disabled = false; b.textContent = '重新批改';
              alert('重新批改失败：' + e.message);
            }
          });
        });

        /* 人工复核改分 */
        var revToggle = host.querySelector('#prReviewToggle');
        var revBox = host.querySelector('#prReviewBox');
        if (revToggle && revBox && curQ) {
          var maxSc = round1(Number((curRes && curRes.maxScore) || curQ.maxScore || 5));
          var scInput = host.querySelector('#prReviewScore');
          var noteInput = host.querySelector('#prReviewNote');
          var saveRevBtn = host.querySelector('#prReviewSave');
          var resetRevBtn = host.querySelector('#prReviewReset');
          var msgEl = host.querySelector('#prReviewMsg');
          revToggle.addEventListener('click', function () {
            revBox.hidden = !revBox.hidden;
            revToggle.classList.toggle('on', !revBox.hidden);
            if (!revBox.hidden && scInput) scInput.focus();
          });
          host.querySelectorAll('[data-rev-preset]').forEach(function (pb) {
            pb.addEventListener('click', function () {
              if (!scInput) return;
              var p = pb.dataset.revPreset;
              scInput.value = p === '0' ? '0' : p === 'full' ? String(maxSc) : String(Math.round(maxSc * 5) / 10);
            });
          });
          if (saveRevBtn) saveRevBtn.addEventListener('click', async function () {
            var val = Number(scInput && scInput.value);
            if (!Number.isFinite(val) || val < 0 || val > maxSc) {
              if (msgEl) msgEl.textContent = '请输入 0–' + maxSc + ' 之间的分数';
              return;
            }
            saveRevBtn.disabled = true;
            if (msgEl) msgEl.textContent = '保存中…';
            try {
              var out = await window.AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/review', 'POST', {
                questionId: curQ.id,
                score: val,
                note: noteInput ? noteInput.value : ''
              });
              a.results = a.results || {};
              a.results[curQ.id] = out.result || Object.assign({}, curRes || {}, { score: val, status: 'graded' });
              recomputeStats();
              render();
              renderDetailShell();
            } catch (e) {
              saveRevBtn.disabled = false;
              if (msgEl) msgEl.textContent = '保存失败：' + e.message;
            }
          });
          if (resetRevBtn) resetRevBtn.addEventListener('click', async function () {
            resetRevBtn.disabled = true;
            if (msgEl) msgEl.textContent = '恢复中…';
            try {
              var out = await window.AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/review', 'POST', {
                questionId: curQ.id,
                reset: true
              });
              a.results = a.results || {};
              a.results[curQ.id] = out.result;
              recomputeStats();
              render();
              renderDetailShell();
            } catch (e) {
              resetRevBtn.disabled = false;
              if (msgEl) msgEl.textContent = '恢复失败：' + e.message;
            }
          });
        }

        /* 单题 AI 提问对话栏 */
        var qaPanel = host.querySelector('#prQaPanel');
        if (qaPanel && curQ) {
          var qaState = rvState.qaMap[curQ.id] || (rvState.qaMap[curQ.id] = { conversationId: '', turns: [] });
          var qaThread = host.querySelector('#prQaThread');
          var qaInput = host.querySelector('#prQaInput');
          var qaSend = host.querySelector('#prQaSend');
          var qaBusy = false;

          function appendQaTurn(role, text) {
            if (!qaThread) return null;
            qaThread.hidden = false;
            var d = document.createElement('div');
            d.className = 'pr-qa-msg ' + (role === 'user' ? 'user' : 'ai');
            d.innerHTML = '<span class="pr-qa-role">' + (role === 'user' ? '我' : 'AI') + '</span>' +
              '<div class="pr-qa-bubble">' + (text === null ? '<span class="pr-qa-wait">AI 思考中…</span>' : (role === 'user' ? esc(text) : fmt(cleanAI(text)))) + '</div>';
            qaThread.appendChild(d);
            if (text !== null && role === 'ai' && window.AtlasKatex) window.AtlasKatex.render(d);
            qaThread.scrollTop = qaThread.scrollHeight;
            return d;
          }

          function buildQuestionContext(userQ) {
            var pieces = [
              '当前题目（第 ' + (idx + 1) + ' 题 · ' + subjectName(curQ.subject || a.subject, [a]) + ' · ' + (curQ.kind || '') + (curQ.kpName ? ' · ' + curQ.kpName : '') + '）：',
              curQ.passage ? '【材料/原文】\n' + String(curQ.passage).slice(0, 1500) : '',
              '【题干】\n' + String(curQ.text || '').slice(0, 1800),
              curQ.answer ? '【参考答案】' + String(curQ.answer).slice(0, 800) : '',
              (curQ.steps && curQ.steps.length) ? '【参考解析】\n' + curQ.steps.join('\n').slice(0, 2200) : '',
              (curAns && (curAns.work || (curAns.selected && curAns.selected.length)))
                ? '【我的作答】' + (curAns.work || curAns.selected.join(''))
                : '',
              (curRes && curRes.status === 'graded')
                ? '【批改情况】得分 ' + curRes.score + '/' + curRes.maxScore + (curRes.comments ? '；评语：' + String(curRes.comments).slice(0, 300) : '')
                : '',
              '\n我的问题：' + userQ
            ];
            return pieces.filter(Boolean).join('\n');
          }

          async function sendQa(presetText) {
            var qTxt = String(presetText != null ? presetText : (qaInput && qaInput.value) || '').trim();
            if (!qTxt || qaBusy) return;
            if (presetText == null && qaInput) qaInput.value = '';
            qaBusy = true;
            if (qaSend) qaSend.disabled = true;
            if (qaInput) qaInput.disabled = true;
            appendQaTurn('user', qTxt);
            var waitRow = appendQaTurn('ai', null);
            var isFirst = qaState.turns.length === 0;
            qaState.turns.push({ role: 'user', content: qTxt });
            try {
              var msgContent = isFirst ? buildQuestionContext(qTxt) : qTxt;
              var reqMsgs = qaState.conversationId
                ? [{ role: 'user', content: msgContent }]
                : qaState.turns.map(function (t, ti) {
                    return ti === 0 && t.role === 'user' ? { role: 'user', content: buildQuestionContext(t.content) } : t;
                  });
              var resp = await window.AtlasUser.json('/api/coach', 'POST', {
                conversationId: qaState.conversationId || undefined,
                context: { source: 'question-qa', attemptId: a.id, questionId: curQ.id, subject: curQ.subject || a.subject },
                messages: reqMsgs
              });
              if (resp && resp.conversationId) qaState.conversationId = resp.conversationId;
              var ansTxt = (resp && resp.reply) || '暂无回复，请稍后重试。';
              qaState.turns.push({ role: 'assistant', content: ansTxt });
              if (waitRow) {
                var bub = waitRow.querySelector('.pr-qa-bubble');
                if (bub) bub.innerHTML = fmt(cleanAI(ansTxt));
                if (window.AtlasKatex) window.AtlasKatex.render(waitRow);
              }
            } catch (e) {
              qaState.turns.pop();
              if (waitRow) {
                var errBub = waitRow.querySelector('.pr-qa-bubble');
                if (errBub) errBub.textContent = '提问失败：' + (e && e.message ? e.message : '请稍后重试');
              }
              if (presetText == null && qaInput) qaInput.value = qTxt;
            } finally {
              qaBusy = false;
              if (qaSend) qaSend.disabled = false;
              if (qaInput) { qaInput.disabled = false; qaInput.focus(); }
            }
          }

          qaPanel.querySelectorAll('[data-qa-chip]').forEach(function (ch) {
            ch.addEventListener('click', function () { sendQa(ch.getAttribute('data-qa-chip')); });
          });
          if (qaSend) qaSend.addEventListener('click', function () { sendQa(null); });
          if (qaInput) qaInput.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQa(null); }
          });
        }
      }

      if (detailKeyHandler) window.removeEventListener('keydown', detailKeyHandler);
      detailKeyHandler = function (e) {
        if (!detailOpen || rvState.viewMode !== 'focus') return;
        if (lbState.el && !lbState.el.hidden) return;
        var tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (e.key === 'ArrowLeft') { var prev = sec.querySelector('#prPrevBtn'); if (prev && !prev.disabled) { prev.click(); e.preventDefault(); } }
        else if (e.key === 'ArrowRight') { var next = sec.querySelector('#prNextBtn'); if (next && !next.disabled) { next.click(); e.preventDefault(); } }
      };
      window.addEventListener('keydown', detailKeyHandler);

      renderDetailShell();
    } catch (err) {
      sec.innerHTML = '<div class="card"><button type="button" class="btn ghost pd-back" data-back>← 返回学情分析</button><h2>做题详情</h2><p class="sub">加载失败：' + esc(err.message) + '</p></div>';
      sec.querySelectorAll('[data-back]').forEach(function (b) { b.addEventListener('click', closePaperDetail); });
    }
  }

  async function init() {
    try {
      await window.AtlasUser.ready;
      var goalsP = window.AtlasUser.load('goals', { targets: {} }).catch(function () { return null; });
      var data = await window.AtlasUser.json('/api/attempts?summary=1', 'GET');
      state.attempts = (data.attempts || []).filter(function (a) {
        return a && (a.mode === 'paper' || a.mode === 'exampaper' || a.mode === 'diagnostic' || a.mode === 'mock' || a.mode === 'ability') && Array.isArray(a.questions);
      });
      var subjects = Array.from(new Set(state.attempts.map(function (a) { return a.subject; })));
      var g = await goalsP;
      state.targets = (g && g.targets) || {};
      renderTabs(subjects);
      render();
      var want = new URLSearchParams(location.search).get('attempt');
      if (want) openPaperDetail(want, null);
    } catch (err) {
      $('#alert').textContent = '加载失败：' + err.message + '（请确认已登录）';
      $('#emptyCard').hidden = false;
    }
  }

  init();
})();
