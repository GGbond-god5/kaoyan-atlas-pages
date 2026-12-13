/* 考研科目大观 · App（移动端独立结构）
 * 五栏：首页 / 题库 / 刷题 / 错题 / 我的。与网页版共用账号、题库与后端接口，
 * 结构独立：首页只放今日任务与入口，目录收进题库逐级展开。
 * 数据：AtlasUser（/api/state、/api/profile、/api/attempts）+ AtlasQuestions 分片。 */
(function () {
  'use strict';
  try { sessionStorage.setItem('atlas.inApp', '1'); } catch (e) {}
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function linkify(s) { return String(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" rel="noopener">$1</a>'); }
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var SUBJECT_NAMES = { math: '数学一', math2: '数学二', math3: '数学三', english: '英语一', english2: '英语二', mechanics: '807 材料力学', politics: '政治' };
  var SUBJECT_ORDER = ['math', 'math2', 'math3', 'english', 'english2', 'mechanics', 'politics'];
  var MODE_LABELS = { paper: '套卷', mock: '能力测试', ability: '能力测试', exampaper: '真题模拟', diagnostic: '能力自测', knowledge: '知识点练习' };

  var state = { user: null, profile: null, practiceRec: {}, bankItems: {}, attempts: null };

  var engWordsAppPromise = null;
  function ensureEnglishWordsApp() {
    if (window.EnglishWords) return Promise.resolve(window.EnglishWords);
    if (!engWordsAppPromise) {
      engWordsAppPromise = new Promise(function (resolve) {
        var sc = document.createElement('script');
        sc.src = 'assets/english-words.js?v=4';
        sc.onload = function () { resolve(window.EnglishWords || null); };
        sc.onerror = function () { resolve(null); };
        document.head.appendChild(sc);
      });
    }
    return engWordsAppPromise;
  }
  function enhanceEnglishApp(rootEl) {
    if (!rootEl) return;
    ensureEnglishWordsApp().then(function (ew) {
      if (!ew || !rootEl.isConnected) return;
      rootEl.querySelectorAll('.qd-passage, .qd-stem, .qd-opts .ot-text, .qd-sec p, .qd-sec li').forEach(function (el) {
        ew.enhance(el, { forceAll: true });
      });
    });
  }

  function toast(msg) {
    var t = $('#appToast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.hidden = true; }, 2200);
  }

  /* ---------- 视图切换 ---------- */
  var VIEWS = ['home', 'bank', 'practice', 'wrong', 'me'];
  function switchView(name) {
    if (VIEWS.indexOf(name) < 0) name = 'home';
    VIEWS.forEach(function (v) { $('#view-' + v).hidden = v !== name; });
    $$('#appTabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === name); });
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    window.scrollTo(0, 0);
    if (name === 'bank') renderBankSubjects();
    if (name === 'wrong') renderWrong();
    if (name === 'me') refreshInboxBadge();
    if (window.AtlasApp && window.AtlasApp.setTab) { try { window.AtlasApp.setTab(name); } catch (e) {} }
  }
  window.__atlasSwitch = switchView;
  $$('#appTabs button').forEach(function (b) {
    b.addEventListener('click', function () { switchView(b.dataset.tab); });
  });
  $('#topAvatar').addEventListener('click', function () { switchView('me'); });

  /* ---------- 首页 ---------- */
  function daysLeft(examDate) {
    if (!examDate) return null;
    var d = new Date(examDate);
    if (isNaN(d)) return null;
    var today = new Date(); today.setHours(0, 0, 0, 0);
    d.setHours(0, 0, 0, 0);
    return Math.round((d - today) / 86400000);
  }

  function renderHero() {
    var p = state.profile || {};
    var user = state.user || {};
    var nick = p.nickname || user.nickname || '考研人';
    $('#heroHello').textContent = '你好，' + nick;
    if (p.motto) $('#heroMotto').textContent = p.motto;
    var left = daysLeft(p.examDate);
    $('#heroDays').textContent = left == null ? '--' : Math.max(0, left);
    var target = [p.school || p.university, p.code || p.programCode, p.major || p.majorName].filter(Boolean).join(' · ');
    $('#heroTarget').textContent = target ? '目标：' + target : '';
    // 我的页
    $('#meName').textContent = nick;
    $('#meMotto').textContent = p.motto || '';
    $('#meTarget').textContent = target ? '目标：' + target : '尚未填写目标院校';
    var ch = nick.charAt(0) || '观';
    $('#topAvatarChar').textContent = ch;
    $('#meAvatarChar').textContent = ch;
    var edEl = document.getElementById('editionText');
    if (edEl) edEl.textContent = (user.edition === 'beta' || user.role === 'admin') ? '内测版' : '普通版';
    // 头像图片（失败则回退到文字）
    [['#topAvatarImg', '#topAvatarChar'], ['#meAvatarImg', '#meAvatarChar']].forEach(function (pair) {
      var img = $(pair[0]);
      if (!img) return;
      img.onload = function () { img.hidden = false; $(pair[1]).hidden = true; };
      img.onerror = function () { img.hidden = true; };
      img.src = '/api/profile/avatar';
    });
  }

  function summarizeAttempt(a) {
    var qs = a.questions || [], graded = 0, score = 0, max = 0;
    qs.forEach(function (q) {
      var r = (a.results || {})[q.id];
      if (r && r.status === 'graded' && Number(r.maxScore) > 0) {
        graded++; score += Number(r.score); max += Number(r.maxScore);
      }
    });
    return { graded: graded, rate: max > 0 ? score / max : null };
  }
  function attemptTitle(a) {
    var subj = SUBJECT_NAMES[a.subject] || a.subject || '套卷';
    return subj + ' · ' + (MODE_LABELS[a.mode] || '套卷');
  }
  function attemptDate(a) {
    var v = a.createdAt || a.created_at || a.ts || a.time;
    if (!v) return '';
    var d = new Date(v);
    if (isNaN(d)) return '';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function renderRecent(attempts) {
    var list = (attempts || []).filter(function (a) {
      return a.mode === 'paper' || a.mode === 'mock' || a.mode === 'ability' || a.mode === 'diagnostic';
    }).slice(-3).reverse();
    var box = $('#recentList');
    if (!list.length) {
      $('#recentEmpty').textContent = '还没有套卷或模考成绩，去刷题页做一套吧。';
      return;
    }
    $('#recentEmpty').hidden = true;
    box.innerHTML = list.map(function (a) {
      var s = summarizeAttempt(a);
      var rate = s.rate == null ? '待批改' : Math.round(s.rate * 100) + '%';
      var cls = s.rate == null ? 'mid' : s.rate >= 0.8 ? 'good' : s.rate >= 0.5 ? 'mid' : 'low';
      return '<div class="recent-row"' + (a.id ? ' data-att="' + esc(a.id) + '"' : '') + '><span class="recent-title">' + esc(attemptTitle(a)) + '</span>' +
        '<span class="recent-rate ' + cls + '">' + rate + '</span>' +
        '<span class="recent-date">' + esc(attemptDate(a)) + '</span></div>';
    }).join('');
  }

  function renderToday() {
    var shown = 0;
    // 错题复习：优先读 review 排程的到期数，读不到则用错题总数
    var reviewDue = null;
    try {
      var rev = state.reviewState || {};
      var now = Date.now(), n = 0, has = false;
      Object.keys(rev).forEach(function (k) {
        var e = rev[k];
        if (e && typeof e === 'object' && typeof e.due === 'number') { has = true; if (e.due <= now) n++; }
      });
      if (has) reviewDue = n;
    } catch (_) { /* 忽略 */ }
    var wrongTotal = Object.keys(state.practiceRec).filter(function (id) {
      var r = state.practiceRec[id]; return r && r.wrong > 0;
    }).length;
    var reviewRow = $('#todayReview');
    if (reviewDue != null && reviewDue > 0) {
      reviewRow.querySelector('.today-text').textContent = '有 ' + reviewDue + ' 道错题到期复习';
      reviewRow.hidden = false; shown++;
    } else if (wrongTotal > 0) {
      reviewRow.querySelector('.today-text').textContent = '错题本里有 ' + wrongTotal + ' 道错题待巩固';
      reviewRow.hidden = false; shown++;
    }
    // 到期单词
    var vocabDue = 0;
    try {
      var vrec = (state.vocabState && state.vocabState.rec) || {};
      var now2 = Date.now();
      Object.keys(vrec).forEach(function (w) {
        var e = vrec[w];
        if (e && e.d <= now2 && e.l < 5) vocabDue++;
      });
    } catch (_) { /* 忽略 */ }
    if (vocabDue > 0) {
      var vr = $('#todayVocab');
      vr.querySelector('.today-text').textContent = '有 ' + vocabDue + ' 个单词到期复习';
      vr.hidden = false; shown++;
    }
    // 今日计划（结构防御性读取）
    try {
      var plan = state.planState || {};
      var days = plan.days || plan.list || [];
      if (Array.isArray(days) && days.length) {
        var t = new Date();
        var key = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
        var day = null;
        days.forEach(function (d) { if (d && (d.date === key || d.day === key)) day = d; });
        if (!day) day = days[0];
        var tasks = (day && (day.tasks || day.items)) || [];
        if (tasks.length) {
          var done = tasks.filter(function (x) { return x && (x.done || x.completed || x.checked); }).length;
          var pr = $('#todayPlan');
          pr.querySelector('.today-text').textContent = '今日计划已完成 ' + done + ' / ' + tasks.length + ' 项';
          pr.hidden = false; shown++;
        }
      }
    } catch (_) { /* 忽略 */ }
    $('#todayEmpty').hidden = shown > 0;
    if (!shown) $('#todayEmpty').textContent = '今天没有到期任务，去刷题页开一套新卷吧。';
  }

  /* ---------- 知识库 ----------
   * 定位与刷题分开：这里只做知识的查与读——科目 → 章节讲义 → 考点，
   * 全部来自图谱数据（assets/data.js），点章节进小说式阅读器精读，
   * 点考点直达讲义对应位置；练题入口留在讲义内与刷题页，不在这里重复。 */
  var bankRendered = false;
  function renderBankSubjects() {
    if (bankRendered) return;
    bankRendered = true;
    wireKbSearch();
    ensureAtlas().then(function (data) {
      var box = $('#subjectList');
      if (!data || !data.subjects) { box.innerHTML = '<div class="today-empty">知识库加载失败，下拉刷新重试。</div>'; return; }
      box.innerHTML = data.subjects.map(function (sub) {
        var kpCount = (sub.chapters || []).reduce(function (n, c) { return n + ((c.kps || []).length); }, 0);
        return '<button type="button" class="subject-row" data-subject="' + esc(sub.id) + '">' +
          '<span class="subject-name">' + esc(sub.name) + '</span>' +
          '<span class="subject-count">' + (sub.chapters || []).length + ' 章 · ' + kpCount + ' 考点</span>' +
          '<span class="subject-arrow">›</span></button>';
      }).join('');
      $$('.subject-row', box).forEach(function (b) {
        b.addEventListener('click', function () { openSubject(b.dataset.subject); });
      });
    }).catch(function () {
      $('#subjectList').innerHTML = '<div class="today-empty">知识库加载失败，检查网络后重试。</div>';
    });
  }

  function wireKbSearch() {
    var inp = document.getElementById('kbSearch');
    if (!inp || inp.dataset.wired) return;
    inp.dataset.wired = '1';
    var timer = null;
    inp.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { paintKbResults(inp.value.trim()); }, 250);
    });
  }
  function paintKbResults(q) {
    var box = document.getElementById('kbResults');
    if (!box) return;
    if (!q) { box.innerHTML = ''; return; }
    if (!atlasData) { box.innerHTML = '<div class="today-empty">知识库还在加载，稍等一下再搜。</div>'; return; }
    var hits = [];
    (atlasData.subjects || []).forEach(function (sub) {
      (sub.chapters || []).forEach(function (ch) {
        if (ch.title && ch.title.indexOf(q) >= 0) hits.push({ sub: sub, ch: ch, kp: null });
        (ch.kps || []).forEach(function (kp) {
          if (kp.name && kp.name.indexOf(q) >= 0) hits.push({ sub: sub, ch: ch, kp: kp });
        });
      });
    });
    if (!hits.length) { box.innerHTML = '<div class="today-empty">没找到「' + esc(q) + '」相关的考点，换个关键词试试。</div>'; return; }
    box.innerHTML = '<div class="card" style="margin-top:10px">' + hits.slice(0, 30).map(function (h2) {
      return '<div class="list-row"><button type="button" class="kp-name-btn" data-kb-go="' + esc(h2.sub.id) + '|' + esc(h2.ch.id) + '|' + esc(h2.kp ? h2.kp.id : '') + '">' + esc(h2.kp ? h2.kp.name : h2.ch.title) + '</button>' +
        '<div class="row-meta">' + esc(h2.sub.name) + ' · ' + esc(h2.ch.title) + (h2.kp ? '' : ' · 整章') + '</div></div>';
    }).join('') + (hits.length > 30 ? '<p class="view-note">只显示前 30 条，换个更具体的词试试。</p>' : '') + '</div>';
    $$('[data-kb-go]', box).forEach(function (b) {
      b.addEventListener('click', function () {
        var parts = b.dataset.kbGo.split('|');
        var meta = resolveChapterMeta(parts[0], parts[1], '');
        openReader(parts[0], parts[1], meta ? meta.chapter.title : '', parts[2] || null);
      });
    });
  }

  function openSubject(subjectId) {
    ensureAtlas().then(function (data) {
      var subj = data && (data.subjects || []).filter(function (x) { return x.id === subjectId; })[0];
      if (!subj) return;
      $('#bankSubjects').hidden = true;
      var detail = $('#bankDetail');
      detail.hidden = false;
      $('#bankDetailTitle').textContent = subj.name + ' · 章节讲义';
      window.scrollTo(0, 0);
      var box = $('#chapterList');
      box.innerHTML = (subj.chapters || []).map(function (ch, idx) {
        var kps = (ch.kps || []).map(function (kp) {
          var tags = [kp.freq, kp.level].filter(Boolean).join(' · ');
          return '<div class="kp-row"><button type="button" class="kp-name-btn" data-read-kp="' + esc(kp.id) + '" data-chapter="' + esc(ch.id) + '" data-title="' + esc(ch.title) + '">' + esc(kp.name) + '</button>' +
            (tags ? '<span class="kp-count">' + esc(tags) + '</span>' : '') + '</div>';
        }).join('');
        var meta = [ch.priority, (ch.kps || []).length + ' 考点', ch.meta].filter(Boolean).join(' · ');
        return '<div class="chapter-block"><button type="button" class="chapter-head" data-ch="' + idx + '">' +
          '<span class="chapter-name">' + esc(ch.title) + '</span>' +
          '<span class="chapter-meta">' + esc(meta) + '</span>' +
          '<span class="chapter-chev">›</span></button>' +
          '<div class="chapter-kps"><div class="chapter-actions"><button type="button" class="kp-read-btn" data-read-chapter="' + esc(ch.id) + '" data-title="' + esc(ch.title) + '">阅读本章讲义</button>' +
          '<a class="kp-practice-btn" href="practice.html?subject=' + esc(subjectId) + '&chapter=' + esc(ch.id) + '&autostart=1&app=1">刷本章题 →</a></div>' + kps + '</div></div>';
      }).join('') || '<div class="today-empty">这一科暂无讲义章节。</div>';
      $$('.chapter-head', box).forEach(function (hd) {
        hd.addEventListener('click', function () { hd.parentElement.classList.toggle('open'); });
      });
      $$('[data-read-chapter]', box).forEach(function (b) {
        b.addEventListener('click', function () { openReader(subjectId, b.dataset.readChapter, b.dataset.title, null); });
      });
      $$('[data-read-kp]', box).forEach(function (b) {
        b.addEventListener('click', function () { openReader(subjectId, b.dataset.chapter, b.dataset.title, b.dataset.readKp); });
      });
    });
  }
  $('#bankBack').addEventListener('click', function () {
    $('#bankDetail').hidden = true;
    $('#bankSubjects').hidden = false;
    window.scrollTo(0, 0);
  });

  /* ---------- 错题 ---------- */
  function renderWrong() {
    var rec = state.practiceRec || {};
    var seen = 0, ok = 0, wrong = 0;
    Object.keys(rec).forEach(function (id) {
      var r = rec[id] || {};
      seen += r.seen || 0;
      ok += r.ok || 0;
      if (r.wrong > 0) wrong++;
    });
    $('#statWrong').textContent = wrong;
    $('#statSeen').textContent = seen;
    $('#statRate').textContent = seen > 0 ? Math.round(ok / seen * 100) + '%' : '--';
  }

  /* ---------- 退出登录 ---------- */
  $('#logoutBtn').addEventListener('click', function () {
    AtlasUser.json('/api/auth/logout', 'POST').catch(function () {}).then(function () {
      location.replace('login.html?next=%2Fapp.html&app=1');
    });
  });

  /* ---------- 小观 AI 向导（App 形态）----------
   * 位置逻辑（参考 LobeChat / Dify 等成熟产品的移动端形态）：
   * 首页一级入口卡（不做悬浮球，不遮挡内容）→ 全屏对话页（底部输入栏 + 图片附件）；
   * 场景入口：阅读器顶栏「问小观」带本章上下文。对话走 /api/coach（home-guide），
   * 与网页版同一位小观、同一套讲题口径。 */
  var gMsgs = [], gCid = null, gImage = null, gBusy = false;
  var gScene = { type: 'home', title: '' };
  var HOME_CHIPS = ['怎么上传自己的资料？', '学情分析在哪看？', '按我的进度，今天先复习什么？', '错题复习是怎么安排的？'];
  var GREETING = '你好，我是小观。可以问我站内功能怎么用（比如上传资料、看学情分析），也可以直接发题目——打字或点「图片」拍照，我按步骤给你讲。';

  function gFmt(s) { return esc(window.AtlasPlain ? window.AtlasPlain.clean(s) : s); }
  function gMath(el) {
    if (window.AtlasKatex && window.AtlasKatex.render) { window.AtlasKatex.render(el); return; }
    if (window.renderMathInElement) {
      try {
        window.renderMathInElement(el, { delimiters: [{ left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }], throwOnError: false });
      } catch (_) { /* 忽略 */ }
    }
  }
  function gAddMsg(role, text, img) {
    var box = $('#guideMsgs');
    var d = document.createElement('div');
    d.className = 'g-msg ' + (role === 'user' ? 'u' : 'a');
    d.innerHTML = gFmt(text || '') + (img ? '<img alt="题目照片" src="' + img + '">' : '');
    box.appendChild(d);
    gMath(d);
    box.scrollTop = box.scrollHeight;
    return d;
  }
  function gCompress(file, cb) {
    var url = URL.createObjectURL(file), im = new Image();
    im.onload = function () {
      URL.revokeObjectURL(url);
      var scale = Math.min(1, 1280 / Math.max(im.width, im.height));
      var c = document.createElement('canvas');
      c.width = Math.round(im.width * scale); c.height = Math.round(im.height * scale);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      cb(c.toDataURL('image/jpeg', 0.82));
    };
    im.onerror = function () { URL.revokeObjectURL(url); cb(null); };
    im.src = url;
  }
  function gRenderChips() {
    var chips = gScene.type === 'reader'
      ? ['讲讲本章的重点和难点', '本章最容易考什么题型？', '帮我总结本章要点']
      : HOME_CHIPS;
    $('#guideChips').innerHTML = chips.map(function (c) {
      return '<button type="button" class="guide-chip">' + esc(c) + '</button>';
    }).join('');
    $$('#guideChips .guide-chip').forEach(function (b) {
      b.addEventListener('click', function () {
        var q = b.textContent;
        if (gScene.type === 'reader' && gScene.title) q = '我正在读《' + gScene.title + '》这一章。' + q;
        gSend(q);
      });
    });
  }
  function openGuide(scene) {
    gScene = scene || { type: 'home', title: '' };
    $('#guideScene').textContent = gScene.type === 'reader'
      ? '正在读《' + (gScene.title || '本章') + '》 · 随问随答'
      : '功能引导 · 解题答疑';
    gRenderChips();
    $('#guideView').hidden = false;
    document.body.style.overflow = 'hidden';
    if (!gMsgs.length && !$('#guideMsgs').children.length) gAddMsg('assistant', GREETING);
  }
  function closeGuide() {
    $('#guideView').hidden = true;
    if ($('#readerView').hidden) document.body.style.overflow = '';
  }
  function gSend(text) {
    text = (text != null ? text : $('#guideInput').value).trim();
    if (gBusy || (!text && !gImage)) return;
    var myImage = gImage;
    gAddMsg('user', text, myImage);
    gMsgs.push({ role: 'user', content: text || '请看这张题目照片，帮我解这道题。', images: myImage ? [myImage] : undefined });
    gImage = null; $('#guidePreview').hidden = true; $('#guideInput').value = '';
    gBusy = true; $('#guideSend').disabled = true;
    var think = gAddMsg('assistant', '小观思考中…');
    think.classList.add('think');
    AtlasUser.json('/api/coach', 'POST', {
      conversationId: gCid || undefined,
      context: { source: 'home-guide', scene: gScene.type, chapterTitle: gScene.title || undefined },
      messages: gMsgs.slice(-20)
    }).then(function (r) {
      gCid = r.conversationId || gCid;
      think.remove();
      gAddMsg('assistant', r.reply || '（没有收到回复，请再试一次）');
      gMsgs.push({ role: 'assistant', content: r.reply || '' });
    }).catch(function (e) {
      think.remove();
      gAddMsg('assistant', '刚才没连上：' + (e.message || '请稍后再试') + '。可以检查网络后再发一次。');
      gMsgs.pop();
    }).finally(function () {
      gBusy = false; $('#guideSend').disabled = false;
    });
  }
  $('#guideCard').addEventListener('click', function (e) {
    if (e.target.closest('[data-guide-chip]')) return;
    openGuide({ type: 'home', title: '' });
  });
  $$('#guideCard [data-guide-chip]').forEach(function (b) {
    b.addEventListener('click', function () {
      openGuide({ type: 'home', title: '' });
      gSend(b.dataset.guideChip);
    });
  });
  $('#guideBack').addEventListener('click', closeGuide);
  $('#guideNew').addEventListener('click', function () {
    gMsgs = []; gCid = null; gImage = null;
    $('#guideMsgs').innerHTML = '';
    $('#guidePreview').hidden = true;
    gAddMsg('assistant', GREETING);
  });
  /* ---------- 小观对话历史：查看 / 继续 / 删除 / 清空 ---------- */
  function fmtHistTime(ts) {
    if (!ts) return '';
    var d = new Date(ts), now = new Date();
    var hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return '今天 ' + hm;
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
  }
  function closeHistory() { $('#historyView').hidden = true; }
  function resetGuideChat() {
    gCid = null; gMsgs = []; gImage = null;
    $('#guideMsgs').innerHTML = '';
    $('#guidePreview').hidden = true;
    gAddMsg('assistant', GREETING);
  }
  function openHistory() {
    $('#historyView').hidden = false;
    var box = $('#historyList');
    box.innerHTML = '<div class="sub-loading">正在加载历史…</div>';
    AtlasUser.json('/api/coach/list').then(function (r) {
      var list = r.conversations || [];
      if (!list.length) { box.innerHTML = '<div class="sub-loading">还没有历史对话。和 小观 聊过的内容会自动存到这里。</div>'; return; }
      box.innerHTML = list.map(function (c) {
        return '<div class="hist-row" data-hist="' + esc(c.id) + '"><div class="hist-main"><div class="hist-title">' + esc(c.title || '对话') + '</div>' +
          '<div class="hist-meta">' + c.count + ' 条消息' + (c.updatedAt ? ' · ' + fmtHistTime(c.updatedAt) : '') + (c.id === gCid ? ' · 当前对话' : '') + '</div></div>' +
          '<button type="button" class="btn-sub hist-del" data-hist-del="' + esc(c.id) + '">删除</button></div>';
      }).join('');
    }).catch(function (e) { box.innerHTML = '<div class="sub-loading">历史加载失败：' + esc(e.message || '') + '</div>'; });
  }
  function loadConversation(id) {
    AtlasUser.json('/api/coach/' + encodeURIComponent(id)).then(function (d) {
      var msgs = (d && d.messages) || [];
      gCid = id; gMsgs = []; gImage = null;
      $('#guideMsgs').innerHTML = '';
      $('#guidePreview').hidden = true;
      msgs.forEach(function (m) {
        if (!m || (m.role !== 'user' && m.role !== 'assistant')) return;
        gMsgs.push({ role: m.role, content: m.content || '', images: m.images });
        gAddMsg(m.role, m.content || '', m.images && m.images[0]);
      });
      if (!gMsgs.length) gAddMsg('assistant', GREETING);
      closeHistory();
      toast('已打开这条对话，可以继续聊');
    }).catch(function (e) { toast('打开失败：' + e.message); });
  }
  $('#guideHistoryBtn').addEventListener('click', openHistory);
  $('#historyBack').addEventListener('click', closeHistory);
  $('#historyList').addEventListener('click', function (e) {
    var del = e.target.closest('[data-hist-del]');
    if (del) {
      e.stopPropagation();
      var id = del.dataset.histDel;
      showConfirm({ title: '删除这条对话？', text: '删除后无法恢复。', okText: '删除' }).then(function (okDel) {
        if (!okDel) return;
        AtlasUser.json('/api/coach/' + encodeURIComponent(id), 'DELETE').then(function () {
          if (id === gCid) resetGuideChat();
          openHistory();
          toast('已删除');
        }).catch(function (err) { toast('删除失败：' + err.message); });
      });
      return;
    }
    var row = e.target.closest('[data-hist]');
    if (row) loadConversation(row.dataset.hist);
  });
  $('#historyClear').addEventListener('click', function () {
    AtlasUser.json('/api/coach/list').then(function (r) {
      var list = r.conversations || [];
      if (!list.length) { toast('没有可清空的历史'); return; }
      showConfirm({ title: '清空全部对话历史？', text: '共 ' + list.length + ' 条，删除后无法恢复。', okText: '全部删除' }).then(function (okAll) {
        if (!okAll) return;
        Promise.all(list.map(function (c) { return AtlasUser.json('/api/coach/' + encodeURIComponent(c.id), 'DELETE').catch(function () {}); })).then(function () {
          resetGuideChat();
          openHistory();
          toast('历史已清空');
        });
      });
    }).catch(function (e) { toast('操作失败：' + e.message); });
  });
  $('#guideSend').addEventListener('click', function () { gSend(); });
  $('#guideInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); gSend(); }
  });
  $('#guidePhoto').addEventListener('click', function () { $('#guideFile').click(); });
  $('#guideFile').addEventListener('change', function () {
    var f = $('#guideFile').files && $('#guideFile').files[0];
    $('#guideFile').value = '';
    if (!f) return;
    gCompress(f, function (d) {
      if (!d) { gAddMsg('assistant', '这张图片没读出来，换一张试试。'); return; }
      gImage = d;
      $('#guidePreviewImg').src = d;
      $('#guidePreview').hidden = false;
    });
  });
  $('#guidePreviewRm').addEventListener('click', function () {
    gImage = null;
    $('#guidePreview').hidden = true;
  });
  $('#readerGuideBtn').addEventListener('click', function () {
    var title = (reader.content && reader.content.title) || (reader.meta && reader.meta.title) || '';
    openGuide({ type: 'reader', title: title });
  });


  /* ---------- App 内功能框架 ----------
   * 首页与「我的」的入口不再跳网页版页面：分析 / 单词 / 错题本 / 资料库 /
   * 社区 / 计划 / 档案 / 设置都在 App 自己的子页面框架里运行，共用同一套
   * 后端接口与状态（与网页版实时同步）。做题引擎与图谱仍是站内页面。 */
  var FULL_SCORES = { math: 150, math2: 150, math3: 150, english: 100, english2: 100, mechanics: 150, politics: 100 };
  var subRenderers = {};
  var subCurrent = null;
  function openSub(name) {
    var r = subRenderers[name];
    if (!r) return;
    subCurrent = name;
    subBackHook = null;
    $('#subTitle').textContent = r.title;
    var body = $('#subBody');
    body.innerHTML = '<div class="sub-loading">正在加载…</div>';
    $('#subView').hidden = false;
    document.body.style.overflow = 'hidden';
    body.scrollTop = 0;
    try { r.render(body); } catch (e) { body.innerHTML = '<div class="sub-loading">打开失败：' + esc(e.message || '') + '</div>'; }
  }
  function closeSub() {
    $('#subView').hidden = true;
    subCurrent = null;
    subBackHook = null;
    if ($('#readerView').hidden && $('#guideView').hidden) document.body.style.overflow = '';
  }
  var subBackHook = null;
  $('#subBack').addEventListener('click', function () {
    var h = subBackHook; subBackHook = null;
    if (h) { try { if (h()) { reportLayer(); return; } } catch (e) { /* 钩子异常时直接关 */ } }
    closeSub();
  });
  /* 浮层（子页面/阅读器/向导/弹窗/灯箱）状态上报原生壳：系统返回键先关最上层浮层，而不是跳页 */
  function anyLayerOpen() {
    var lb = document.getElementById('appLightbox');
    return (lb && !lb.hidden) || !$('#modalScrim').hidden || !$('#historyView').hidden || !$('#guideView').hidden || !$('#readerView').hidden || !$('#subView').hidden;
  }
  function reportLayer() {
    if (window.AtlasApp && window.AtlasApp.setLayerOpen) { try { window.AtlasApp.setLayerOpen(anyLayerOpen()); } catch (e) {} }
  }
  /* App 原生看图灯箱控制器 */
  var appLb = { items: [], idx: 0, zoom: 1, rot: 0, wired: false };
  function applyAppLbTf() {
    var im = document.getElementById('appLbImg');
    var zl = document.getElementById('appLbZoom');
    if (im) im.style.transform = 'scale(' + appLb.zoom + ') rotate(' + appLb.rot + 'deg)';
    if (zl) zl.textContent = Math.round(appLb.zoom * 100) + '%';
  }
  function showAppLbIdx(i) {
    if (!appLb.items.length) return;
    appLb.idx = (i + appLb.items.length) % appLb.items.length;
    appLb.zoom = 1; appLb.rot = 0;
    var it = appLb.items[appLb.idx];
    var im = document.getElementById('appLbImg');
    var tt = document.getElementById('appLbTitle');
    if (im) im.src = it.src;
    if (tt) tt.textContent = (it.title || '预览') + (appLb.items.length > 1 ? '（' + (appLb.idx + 1) + '/' + appLb.items.length + '）' : '');
    var multi = appLb.items.length > 1;
    var pb = document.getElementById('appLbPrev'), nb = document.getElementById('appLbNext');
    if (pb) pb.hidden = !multi;
    if (nb) nb.hidden = !multi;
    applyAppLbTf();
  }
  function closeLightboxApp() {
    var lb = document.getElementById('appLightbox');
    if (lb) lb.hidden = true;
    var im = document.getElementById('appLbImg');
    if (im) im.removeAttribute('src');
    reportLayer();
  }
  function openLightboxApp(items, idx) {
    if (!items || !items.length) return;
    var lb = document.getElementById('appLightbox');
    if (!lb) return;
    if (!appLb.wired) {
      appLb.wired = true;
      document.getElementById('appLbClose').addEventListener('click', closeLightboxApp);
      document.getElementById('appLbIn').addEventListener('click', function () { appLb.zoom = Math.min(3.5, Math.round(appLb.zoom * 1.25 * 20) / 20); applyAppLbTf(); });
      document.getElementById('appLbOut').addEventListener('click', function () { appLb.zoom = Math.max(0.5, Math.round(appLb.zoom * 0.8 * 20) / 20); applyAppLbTf(); });
      document.getElementById('appLbRot').addEventListener('click', function () { appLb.rot = (appLb.rot + 90) % 360; applyAppLbTf(); });
      document.getElementById('appLbPrev').addEventListener('click', function () { showAppLbIdx(appLb.idx - 1); });
      document.getElementById('appLbNext').addEventListener('click', function () { showAppLbIdx(appLb.idx + 1); });
      document.getElementById('appLbStage').addEventListener('click', function (e) { if (e.target === this) closeLightboxApp(); });
    }
    appLb.items = items;
    lb.hidden = false;
    showAppLbIdx(idx || 0);
    reportLayer();
  }
  window.__atlasBack = function () {
    try {
      var lb = document.getElementById('appLightbox');
      if (lb && !lb.hidden) closeLightboxApp();
      else if (!$('#modalScrim').hidden) closeModal(null);
      else if (!$('#historyView').hidden) closeHistory();
      else if (!$('#guideView').hidden) closeGuide();
      else if (!$('#readerView').hidden) { $('#readerView').hidden = true; document.body.style.overflow = ''; }
      else if (!$('#subView').hidden) { document.getElementById('subBack').click(); return true; }
      else return false;
      reportLayer();
      return true;
    } catch (e) { return false; }
  };
  if (window.MutationObserver) {
    var layerObserver = new MutationObserver(function () { reportLayer(); });
    ['subView', 'readerView', 'guideView', 'modalScrim', 'historyView', 'appLightbox'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) layerObserver.observe(el, { attributes: true, attributeFilter: ['hidden'] });
    });
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-sub]');
    if (!t) return;
    e.preventDefault();
    openSub(t.dataset.sub);
  });
  var quickGuideEl = document.getElementById('quickGuide');
  if (quickGuideEl) quickGuideEl.addEventListener('click', function (e) { e.preventDefault(); openGuide({ type: 'home', title: '' }); });

  /* 通用弹窗（确认 / 表单），替代原生 confirm/prompt */
  var modalResolve = null;
  function closeModal(v) {
    $('#modalScrim').hidden = true;
    if (modalResolve) { var r = modalResolve; modalResolve = null; r(v); }
  }
  $('#modalCancel').addEventListener('click', function () { closeModal(null); });
  $('#modalScrim').addEventListener('click', function (e) { if (e.target === this) closeModal(null); });
  function showConfirm(opts) {
    return new Promise(function (resolve) {
      modalResolve = resolve;
      $('#modalTitle').textContent = opts.title || '请确认';
      $('#modalText').textContent = opts.text || '';
      $('#modalFields').innerHTML = '';
      var ok = $('#modalOk');
      ok.textContent = opts.okText || '确定';
      ok.className = 'modal-btn ' + (opts.danger ? 'danger' : 'primary');
      ok.onclick = function () { closeModal(true); };
      $('#modalScrim').hidden = false;
    });
  }
  function showForm(opts) {
    return new Promise(function (resolve) {
      modalResolve = resolve;
      $('#modalTitle').textContent = opts.title || '填写';
      $('#modalText').textContent = opts.text || '';
      $('#modalFields').innerHTML = (opts.fields || []).map(function (f) {
        return '<div><label>' + esc(f.label) + '</label><input class="f-input" id="mf-' + f.id + '" type="' + (f.type || 'text') + '" value="' + esc(f.value || '') + '" placeholder="' + esc(f.placeholder || '') + '" maxlength="' + (f.maxlength || 120) + '"></div>';
      }).join('');
      var ok = $('#modalOk');
      ok.textContent = opts.okText || '确定';
      ok.className = 'modal-btn primary';
      ok.onclick = function () {
        var out = {};
        (opts.fields || []).forEach(function (f) { var el = document.getElementById('mf-' + f.id); out[f.id] = el ? el.value.trim() : ''; });
        closeModal(out);
      };
      $('#modalScrim').hidden = false;
    });
  }
  function plainTextOf(html) {
    var d = document.createElement('div');
    d.innerHTML = String(html || '');
    return (d.textContent || '').replace(/\s+/g, ' ').trim();
  }
async function clearPaperRecordsApp(qids) {
  // 重置二刷：连带清除这套题目的做题记录（practice rec）与复盘排期（review sched），收藏与手动加入错题本保留。
  try {
    var store = await window.AtlasUser.load('practice', { rec: {} });
    var rec = (store && store.rec) || {}; var changed = false;
    (qids || []).forEach(function (id) { if (rec[id]) { delete rec[id]; changed = true; } });
    if (changed) await window.AtlasUser.save('practice', Object.assign({}, store, { rec: rec }));
  } catch (e) {}
  try {
    var rv = await window.AtlasUser.load('review', { sched: {} });
    var sched = (rv && rv.sched) || {}; var ch2 = false;
    (qids || []).forEach(function (id) { if (sched[id]) { delete sched[id]; ch2 = true; } });
    if (ch2) await window.AtlasUser.save('review', Object.assign({}, rv, { sched: sched }));
  } catch (e) {}
}

  function texClean(t) {
    // 列表摘要专用：把 LaTeX 源码转成可读纯文本（公式在摘要里不渲染，避免露出 \sum\limits 这类源码）。
    var s = String(t == null ? '' : t);
    var SYM = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', omega: 'ω', Delta: 'Δ', Gamma: 'Γ', Theta: 'Θ', Lambda: 'Λ', Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω', infty: '∞', sum: '∑', int: '∫', iint: '∬', prod: '∏', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', sim: '∼', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftrightarrow: '⇔', cdot: '·', times: '×', div: '÷', pm: '±', partial: '∂', in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩', ldots: '…', cdots: '⋯' };
    s = s.replace(/\\\(|\\\)|\\\[|\\\]/g, ' ');
    s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2');
    s = s.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)');
    s = s.replace(/\\(varepsilon|vartheta|varphi|alpha|beta|gamma|delta|epsilon|zeta|eta|theta|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|omega|Delta|Gamma|Theta|Lambda|Sigma|Phi|Omega|infty|sum|int|iint|prod|leq|geq|neq|le|ge|ne|approx|sim|to|rightarrow|leftarrow|Rightarrow|Leftrightarrow|cdot|times|div|pm|partial|in|notin|subset|cup|cap|ldots|cdots)\b/g, function (m, k) { return SYM[k] || m; });
    s = s.replace(/\\limits/g, '').replace(/\\left|\\right/g, '').replace(/\\[,;:!]/g, ' ').replace(/\\\\/g, ' ');
    s = s.replace(/\^\{([^{}]*)\}/g, '^($1)').replace(/_\{([^{}]*)\}/g, '_($1)');
    s = s.replace(/\\(?:begin|end)\{[a-zA-Z*]+\}/g, ' ');
    s = s.replace(/\\[a-zA-Z]+/g, '');
    s = s.replace(/[{}]/g, '');
    return s;
  }
  function snippet(text, n) {
    var t = plainTextOf(texClean(text));
    return t.length > n ? t.slice(0, n) + '…' : t;
  }

  /* ---------- 学情分析（App 内：科目筛选 + SVG 趋势图/对比柱状图 + 目标差距 + 成绩明细） ---------- */
  subRenderers.analytics = { title: '学情分析', render: function (body) { renderAnalytics(body); } };
  var anaSubject = 'all';
  var MATH_SPAN_RE_APP = /(\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g;
  var BOLD_RE_APP = /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g;
  function fmtTextApp(s, withBr) {
    return String(s == null ? '' : s).split(MATH_SPAN_RE_APP).map(function (part, i) {
      if (i % 2 === 1) return esc(part);
      var b = esc(part).replace(BOLD_RE_APP, '<strong>$1</strong>');
      return withBr ? b.replace(/\n/g, '<br>') : b;
    }).join('');
  }
  function fmtApp(s) { return fmtTextApp(s, true); }
  function inlineApp(s) { return fmtTextApp(s, false); }
  function smartToTexApp(raw) {
    var t = String(raw || '').trim();
    if (!t) return '（未填）';
    if (/^\\\([\s\S]*\\\)$/.test(t) || /^\\\[[\s\S]*\\\]$/.test(t)) return esc(t);
    var map = [
      [/∞/g, '\\infty'], [/±/g, '\\pm'], [/≤|<=/g, '\\le'], [/≥|>=/g, '\\ge'], [/≠|!=/g, '\\ne'],
      [/≈/g, '\\approx'], [/→|->/g, '\\to'], [/°/g, '{}^{\\circ}'], [/π/g, '\\pi'],
      [/×/g, '\\times'], [/·/g, '\\cdot'], [/α/g, '\\alpha'], [/β/g, '\\beta'], [/γ/g, '\\gamma'],
      [/δ/g, '\\delta'], [/ε/g, '\\varepsilon'], [/θ/g, '\\theta'], [/λ/g, '\\lambda'], [/μ/g, '\\mu'],
      [/ρ/g, '\\rho'], [/σ/g, '\\sigma'], [/τ/g, '\\tau'], [/φ/g, '\\varphi'], [/ω/g, '\\omega'],
      [/Δ/g, '\\Delta'], [/Ω/g, '\\Omega']
    ];
    for (var i = 0; i < map.length; i++) t = t.replace(map[i][0], map[i][1]);
    t = t.replace(/(?:sqrt|√)\s*\(([^)]+)\)/gi, '\\sqrt{$1}').replace(/√\s*([0-9a-zA-Z]+)/g, '\\sqrt{$1}');
    if (!/\\d?frac\b/.test(t)) t = t.replace(/(^|[=+\-*\s,(])(-?[A-Za-z0-9\\]+)\s*\/\s*([A-Za-z0-9\\]+)/g, '$1\\dfrac{$2}{$3}');
    if (!/\\/.test(t) && !/[\^_]/.test(t)) return esc(t);
    return '\\(' + esc(t) + '\\)';
  }
  function parseQPartsApp(rawText) {
    var stem = [], opts = [];
    String(rawText || '').split('\n').forEach(function (ln) {
      var m = /^(?:([A-H])[.．、]|[（(]\s*([A-H])\s*[）)])\s*(.*)$/.exec(ln.trim());
      if (m) opts.push({ l: m[1] || m[2], t: m[3] });
      else if (ln.trim()) stem.push(ln);
    });
    return { stem: stem, opts: opts };
  }
  function ansLettersApp(q) {
    if (!q || ['pending', 'needs_review'].indexOf(q.reviewStatus) >= 0) return '';
    var a = String(q.answer || '').trim();
    if (/^[A-H]{1,4}$/.test(a)) return a;
    if (['选择题', '单选题', '多选题', '阅读', '完形', '新题型'].indexOf(q.kind) >= 0) {
      var m = a.match(/^(?:答案\s*[：:]\s*)?[（(\[【]\s*([A-H](?:[\s,，、]*[A-H])*)\s*[）)\]】]/i);
      if (m) return m[1].toUpperCase().replace(/[^A-H]/g, '');
    }
    return '';
  }
  function passageAppHTML(text, isCloze, isEnglish) {
    var paras = String(text || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(function (p) { return p && !/^-\s*\d+\s*-$/.test(p); });
    var pno = 0;
    return paras.map(function (p, i) {
      var h = inlineApp(p.replace(/\n/g, ' '));
      if (isCloze) {
        h = h.replace(/(^|[\s(（\[>])(\d{1,2})\s*[.．]?(?=$|[\s)）\]<,，;；:：])/g, function (m, pre, n) {
          var v = Number(n);
          return (v < 1 || v > 20) ? m : (pre + '<span class="cloze-blank"><span class="cloze-num">' + n + '</span></span>');
        });
      }
      if (i === 0 && /^Text\s+\d+\s*$/i.test(p)) return '<p class="row-title">' + h + '</p>';
      if (isEnglish && /^Directions?\s*[:：]/i.test(p)) return '<p class="row-title">' + h + '</p>';
      if (isEnglish) return '<p class="eng-para"><span class="p-idx">' + (++pno) + '</span>' + h + '</p>';
      return '<p>' + h + '</p>';
    }).join('');
  }
  function paperAttempts() {
    return (state.attempts || []).filter(function (a) {
      return a.mode === 'paper' || a.mode === 'exampaper' || a.mode === 'mock' || a.mode === 'ability' || a.mode === 'diagnostic';
    }).slice().sort(function (x, y) { return String(y.createdAt || '') > String(x.createdAt || '') ? 1 : -1; });
  }
  function buildAppLineChart(attemptsList) {
    var COLORS = { math: '#B8860B', math2: '#8A6BA8', math3: '#9C6644', english: '#3E6598', english2: '#2F827E', mechanics: '#A8342A', politics: '#3E7A4E' };
    var asc = attemptsList.slice().reverse().map(function (a) { return { a: a, sm: summarizeAttempt(a) }; }).filter(function (x) { return x.sm.graded > 0 && x.sm.rate != null; });
    if (!asc.length) return '<div class="today-empty">完成并批改套卷后，这里将显示得分率趋势折线。</div>';
    var bySub = {};
    asc.forEach(function (x) { (bySub[x.a.subject] = bySub[x.a.subject] || []).push(x); });
    var sids = Object.keys(bySub);
    var maxN = Math.max.apply(null, sids.map(function (s) { return bySub[s].length; }));
    var W = 420, H = 190, L = 38, R = 16, T = 18, B = 28, iw = W - L - R, ih = H - T - B;
    var X = function (i) { return maxN === 1 ? L + iw / 2 : L + iw * i / (maxN - 1); };
    var Y = function (v) { return T + ih * (1 - v); };
    var legend = sids.map(function (s) {
      var arr = bySub[s];
      return '<span class="lg-item"><i style="background:' + (COLORS[s] || '#888') + '"></i>' + esc(SUBJECT_NAMES[s] || s) + ' ' + Math.round(arr[arr.length - 1].sm.rate * 100) + '%</span>';
    }).join('');
    var svg = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '">';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (g) {
      svg += '<line x1="' + L + '" y1="' + Y(g) + '" x2="' + (W - R) + '" y2="' + Y(g) + '" stroke="#ECE4D2" stroke-width="1"' + (g > 0 && g < 1 ? ' stroke-dasharray="3 3"' : '') + '/>' +
        '<text x="' + (L - 5) + '" y="' + (Y(g) + 3.5) + '" text-anchor="end" font-size="9.5" fill="#8A8172">' + Math.round(g * 100) + '%</text>';
    });
    for (var xi = 0; xi < maxN; xi++) svg += '<text x="' + X(xi) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="9.5" fill="#8A8172">#' + (xi + 1) + '</text>';
    sids.forEach(function (sid) {
      var arr = bySub[sid], col = COLORS[sid] || '#888';
      var pts = arr.map(function (x, i) { return [X(i), Y(x.sm.rate)]; });
      if (pts.length > 1) {
        svg += '<polyline fill="none" stroke="' + col + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '"/>';
      }
      arr.forEach(function (x, i) {
        svg += '<circle cx="' + pts[i][0].toFixed(1) + '" cy="' + pts[i][1].toFixed(1) + '" r="4.5" fill="' + col + '" stroke="#FFFDF7" stroke-width="1.6"/>' +
          '<text x="' + pts[i][0].toFixed(1) + '" y="' + (pts[i][1] - 8).toFixed(1) + '" text-anchor="middle" font-size="9.5" font-weight="700" fill="#4A4438">' + Math.round(x.sm.rate * 100) + '%</text>' +
          '<circle cx="' + pts[i][0].toFixed(1) + '" cy="' + pts[i][1].toFixed(1) + '" r="14" fill="transparent" data-att="' + esc(x.a.id) + '" style="cursor:pointer"/>';
      });
    });
    svg += '</svg>';
    return '<div class="chart-legend">' + legend + '</div><div class="chart-wrap">' + svg + '</div><p class="view-note" style="margin-top:4px">点击折线圆点可直达该套卷逐题复盘</p>';
  }
  function buildAppSubjectBars(attemptsList, targets) {
    var bySub = {};
    attemptsList.forEach(function (a) {
      var sm = summarizeAttempt(a);
      if (sm.graded > 0 && sm.rate != null) (bySub[a.subject] = bySub[a.subject] || []).push(sm);
    });
    var sids = Object.keys(bySub);
    if (!sids.length) return '';
    var rowH = 44, W = 400, L = 74, R = 48, iw = W - L - R, H = sids.length * rowH + 22;
    var svg = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '">';
    sids.forEach(function (sid, ri) {
      var arr = bySub[sid], latest = arr[0], avg = arr.reduce(function (s, x) { return s + x.rate; }, 0) / arr.length;
      var y = 6 + ri * rowH, full = FULL_SCORES[sid] || 100, tgt = targets && targets[sid];
      var tgtX = (tgt != null && tgt !== '' && Number(tgt) > 0) ? (L + iw * Math.min(1, Number(tgt) / full)) : null;
      svg += '<text x="' + (L - 6) + '" y="' + (y + 18) + '" text-anchor="end" font-size="11" font-weight="700" fill="#4A4438">' + esc(SUBJECT_NAMES[sid] || sid) + '</text>' +
        '<rect x="' + L + '" y="' + (y + 4) + '" width="' + iw + '" height="9" rx="4.5" fill="#EFE9D8"/>' +
        '<rect x="' + L + '" y="' + (y + 4) + '" width="' + Math.max(4, iw * latest.rate) + '" height="9" rx="4.5" fill="#A8342A"/>' +
        '<text x="' + (W - 4) + '" y="' + (y + 12) + '" text-anchor="end" font-size="10" font-weight="700" fill="#A8342A">' + Math.round(latest.rate * 100) + '%</text>' +
        '<rect x="' + L + '" y="' + (y + 17) + '" width="' + iw + '" height="9" rx="4.5" fill="#EFE9D8"/>' +
        '<rect x="' + L + '" y="' + (y + 17) + '" width="' + Math.max(4, iw * avg) + '" height="9" rx="4.5" fill="#5E738D"/>' +
        '<text x="' + (W - 4) + '" y="' + (y + 25) + '" text-anchor="end" font-size="10" fill="#5E738D">' + Math.round(avg * 100) + '%</text>' +
        (tgtX ? '<line x1="' + tgtX.toFixed(1) + '" y1="' + (y + 1) + '" x2="' + tgtX.toFixed(1) + '" y2="' + (y + 29) + '" stroke="#17161A" stroke-width="1.5" stroke-dasharray="2.5 2"/>' : '');
    });
    svg += '</svg>';
    return '<h2 class="sec-title">各科最近 vs 均分对比</h2><div class="card"><div class="chart-legend"><span class="lg-item"><i style="background:#A8342A"></i>最近一套</span><span class="lg-item"><i style="background:#5E738D"></i>历史均分</span></div><div class="chart-wrap">' + svg + '</div></div>';
  }
  function renderAnalytics(body) {
    var all = paperAttempts();
    var subCounts = {};
    all.forEach(function (a) { subCounts[a.subject] = (subCounts[a.subject] || 0) + 1; });
    var subjects = Object.keys(subCounts);
    if (anaSubject !== 'all' && !subCounts[anaSubject]) anaSubject = 'all';
    var list = anaSubject === 'all' ? all : all.filter(function (a) { return a.subject === anaSubject; });
    var rates = list.map(function (a) { return summarizeAttempt(a).rate; }).filter(function (r) { return r != null; });
    var avg = rates.length ? Math.round(rates.reduce(function (a, b) { return a + b; }, 0) / rates.length * 100) : null;
    var gradedQ = 0;
    list.forEach(function (a) { gradedQ += summarizeAttempt(a).graded; });
    var chips = '<div class="filter-chips">' +
      '<button type="button" class="f-chip' + (anaSubject === 'all' ? ' on' : '') + '" data-ana-s="all">全部 ' + all.length + '</button>' +
      subjects.map(function (s) {
        return '<button type="button" class="f-chip' + (anaSubject === s ? ' on' : '') + '" data-ana-s="' + esc(s) + '">' + esc(SUBJECT_NAMES[s] || s) + ' ' + subCounts[s] + '</button>';
      }).join('') + '</div>';
    var html = chips + '<div class="card stats-strip">' +
      '<div class="stat"><b>' + list.length + '</b><span>套卷 / 模考</span></div>' +
      '<div class="stat"><b>' + (avg == null ? '--' : avg + '%') + '</b><span>平均得分率</span></div>' +
      '<div class="stat"><b>' + gradedQ + '</b><span>已批改题数</span></div></div>';
    html += '<h2 class="sec-title">得分率走势</h2><div class="card">' + buildAppLineChart(list) + '</div>';
    html += '<div id="anaBarMount"></div>';
    html += '<h2 class="sec-title">目标差距（最近一套折算）</h2><div class="card" id="gapCard"><div class="today-empty">正在加载目标…</div></div>';
    html += '<h2 class="sec-title">成绩明细（点选进入做题页式复盘）</h2><div class="card">' + (list.length ? list.map(function (a) {
      var sm = summarizeAttempt(a);
      var rate = sm.rate == null ? '待批改' : Math.round(sm.rate * 100) + '%';
      var cls = sm.rate == null ? 'mid' : sm.rate >= 0.8 ? 'good' : sm.rate >= 0.5 ? 'mid' : 'low';
      return '<div class="recent-row"' + (a.id ? ' data-att="' + esc(a.id) + '"' : '') + '><span class="recent-title">' + esc(attemptTitle(a)) + '</span><span class="recent-rate ' + cls + '">' + rate + '</span><span class="recent-date">' + esc(attemptDate(a)) + '</span></div>';
    }).join('') : '<div class="today-empty">还没有套卷或模考成绩。</div>') + '</div>';
    body.innerHTML = html;
    $$('[data-ana-s]', body).forEach(function (b) {
      b.addEventListener('click', function () { anaSubject = b.dataset.anaS; renderAnalytics(body); });
    });
    AtlasUser.load('goals', { targets: {} }).then(function (g) {
      var targets = (g && g.targets) || {};
      var barMount = document.getElementById('anaBarMount');
      if (barMount) barMount.innerHTML = buildAppSubjectBars(list, targets);
      var latest = {};
      list.forEach(function (a) { if (!latest[a.subject]) latest[a.subject] = a; });
      var sids = Object.keys(latest);
      var card = document.getElementById('gapCard');
      if (!card) return;
      if (!sids.length) { card.innerHTML = '<div class="today-empty">做完一套卷后，这里会对比你的目标分。</div>'; return; }
      card.innerHTML = sids.map(function (sid) {
        var sm = summarizeAttempt(latest[sid]);
        var full = FULL_SCORES[sid] || 100;
        var est = sm.rate == null ? null : Math.round(sm.rate * full * 10) / 10;
        var tgt = targets[sid];
        var gapTxt = est == null ? '待批改' : (tgt == null || tgt === '' ? '未设目标' : (est >= tgt ? '已达目标 ✓' : '还差 ' + (Math.round((tgt - est) * 10) / 10) + ' 分'));
        return '<div class="gap-row"><div class="gap-head"><b>' + esc(SUBJECT_NAMES[sid] || sid) + '</b><span>最近得分率 ' + (sm.rate == null ? '—' : Math.round(sm.rate * 100) + '%') + ' · 折算 ' + (est == null ? '—' : est) + ' / ' + full + '</span></div>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + (est == null ? 0 : Math.min(100, Math.round(est / full * 100))) + '%"></div></div>' +
          '<div class="gap-target">目标 <input type="number" min="0" max="' + full + '" value="' + (tgt == null ? '' : esc(tgt)) + '" data-tgt="' + esc(sid) + '"> 分 · ' + esc(gapTxt) + '</div></div>';
      }).join('') + '<p class="view-note">目标分是你的自设目标，修改后自动保存；不是官方复试线。</p>';
      $$('#gapCard [data-tgt]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          var v = inp.value === '' ? null : Number(inp.value);
          if (v == null) delete targets[inp.dataset.tgt]; else targets[inp.dataset.tgt] = v;
          AtlasUser.save('goals', { targets: targets }).then(function () { toast('目标已保存'); renderAnalytics(body); }).catch(function (e) { toast('保存失败：' + e.message); });
        });
      });
    }).catch(function () { var c = document.getElementById('gapCard'); if (c) c.innerHTML = '<div class="today-empty">目标加载失败。</div>'; });
  }

  /* ---------- 做题详情（App 做题页式套卷复盘 + 看图灯箱 + 六维雷达） ---------- */
  var attemptDetailId = '';
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-att]');
    if (!t) return;
    attemptDetailId = t.dataset.att;
    openSub('attemptDetail');
  });
  window.__atlasOpenAttempt = function (id) {
    if (!id) { openSub('analytics'); return; }
    attemptDetailId = id;
    openSub('attemptDetail');
  };
  subRenderers.attemptDetail = { title: '套卷复盘', render: function (body) { renderAttemptDetail(body); } };
  function attemptFullTime(a) {
    var d = new Date(a.createdAt || a.time || 0);
    if (isNaN(d)) return '';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function cleanText(x) { var t = String(x == null ? '' : x); return window.AtlasPlain ? window.AtlasPlain.clean(t) : t; }
  function figureUrlApp(f) {
    var src = typeof f === 'string' ? f : (f && f.src) || '';
    if (!src) return '';
    return src.indexOf('.') >= 0 ? 'assets/figs/' + src : 'assets/figs/' + src + '.svg';
  }
  function renderAttemptDetail(body) {
    var id = attemptDetailId;
    body.innerHTML = '<div class="sub-loading">正在加载详情…</div>';
    var cached = (state.attempts || []).filter(function (x) { return x.id === id; })[0] || null;
    AtlasUser.json('/api/attempts/' + encodeURIComponent(id)).then(function (r) {
      paintAttemptDetail(body, (r && r.attempt) || cached);
    }).catch(function () { paintAttemptDetail(body, cached); });
  }
  function paintAttemptDetail(body, a) {
    if (!a) { body.innerHTML = '<div class="sub-loading">这条成绩找不到了。</div>'; return; }
    var rawQs = a.questions || [];
    var subjects = [];
    rawQs.forEach(function (q) { if (q.subject && subjects.indexOf(q.subject) < 0) subjects.push(q.subject); });
    if (a.subject && subjects.indexOf(a.subject) < 0) subjects.push(a.subject);
    Promise.all(subjects.map(function (sj) { return AtlasQuestions.load(sj).catch(function () {}); })).then(function () {
      if (subCurrent !== 'attemptDetail') return;
      var byId = {};
      ((window.QUESTIONS && window.QUESTIONS.items) || []).forEach(function (it) { byId[it.id] = it; });
      var qs = rawQs.map(function (q) {
        var it = byId[q.id];
        return it ? Object.assign({}, it, q, {
          subject: q.subject || it.subject || a.subject || '',
          text: it.text || q.text || '',
          passage: it.passage || q.passage || '',
          figures: (it.figures && it.figures.length) ? it.figures : (q.figures || []),
          answer: it.answer || q.answer || '',
          steps: (it.steps && it.steps.length) ? it.steps : (q.steps || []),
          pageImage: it.pageImage || q.pageImage || ''
        }) : Object.assign({ subject: a.subject || '' }, q);
      });
      var SA = window.AtlasSubjectAnalytics || null;
      var colOk = function (col) { return !SA || SA.columnAllowed(a.subject, col); };
      var sumScore = 0, sumMax = 0, sumGraded = 0, cFull = 0, cPart = 0, cZero = 0, cPend = 0, sumRate = null;
      function qRate(r) { return r && r.status === 'graded' && Number(r.maxScore) > 0 ? Number(r.score) / Number(r.maxScore) : null; }
      function qCls(rt, status) {
        if (status === 'failed') return 'sc-fail';
        if (rt == null) return 'sc-none';
        return rt >= 1 ? 'sc-full' : rt >= 0.8 ? 'sc-full' : rt > 0 ? 'sc-mid' : 'sc-low';
      }
      function recalcTotals() {
        sumScore = 0; sumMax = 0; sumGraded = 0; cFull = 0; cPart = 0; cZero = 0; cPend = 0;
        qs.forEach(function (q) {
          var rr = (a.results || {})[q.id] || {}, rt = qRate(rr);
          if (rr.status === 'graded' && Number(rr.maxScore) > 0) {
            sumGraded++; sumScore += Number(rr.score); sumMax += Number(rr.maxScore);
            if (rt >= 1) cFull++; else if (rt > 0) cPart++; else cZero++;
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
      recalcTotals();
      var firstWrong = qs.findIndex(function (q) {
        var rr = (a.results || {})[q.id] || {}, rt = qRate(rr);
        return rr.status === 'failed' || (rt != null && rt < 1);
      });
      var rv = {
        view: 'focus', flt: 'all', idx: firstWrong >= 0 ? firstWrong : 0,
        coachData: (a.coachAnalysis && (a.coachAnalysis.structured || a.coachAnalysis.reply)) ? a.coachAnalysis : null,
        analysisReply: (a.coachAnalysis && a.coachAnalysis.reply) || null,
        qaMap: {}
      };
      function matchFlt(i) {
        var q = qs[i], rr = (a.results || {})[q.id] || {}, rt = qRate(rr);
        if (rv.flt === 'wrong') return rr.status === 'failed' || (rt != null && rt < 1);
        if (rv.flt === 'full') return rt != null && rt >= 1;
        if (rv.flt === 'pending') return rr.status === 'failed' || rt == null;
        return true;
      }
      function fltIndices() {
        var out = [];
        for (var i = 0; i < qs.length; i++) if (matchFlt(i)) out.push(i);
        return out;
      }
      function paintShell() {
        var indices = fltIndices();
        if (indices.length && indices.indexOf(rv.idx) < 0) rv.idx = indices[0];
        var rVal = sumRate == null ? 0 : Math.max(0, Math.min(1, sumRate));
        var circ = 2 * Math.PI * 32, dash = (circ * rVal).toFixed(1), tot = Math.max(1, qs.length);
        var donut = '<svg class="pr-donut" viewBox="0 0 80 80" width="76" height="76">' +
          '<circle cx="40" cy="40" r="32" fill="none" stroke="#EFE9D8" stroke-width="8"/>' +
          '<circle cx="40" cy="40" r="32" fill="none" stroke="' + (rVal >= 0.8 ? '#3E7A4E' : rVal >= 0.5 ? '#B8860B' : '#A8342A') + '" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + dash + ' ' + circ.toFixed(1) + '" transform="rotate(-90 40 40)"/>' +
          '<text x="40" y="44" text-anchor="middle" font-size="16" font-weight="700" fill="#17161A">' + (sumRate == null ? '待批' : Math.round(sumRate * 100) + '%') + '</text></svg>';
        var topCard = '<div class="card"><div class="pr-ov-card">' + donut +
          '<div style="flex:1;min-width:0"><div class="row-title">' + esc(attemptTitle(a)) + '</div>' +
          '<div class="row-meta">' + esc(attemptFullTime(a)) + ' · ' + (sumMax > 0 ? (Math.round(sumScore * 10) / 10) + ' / ' + (Math.round(sumMax * 10) / 10) + ' 分' : '等待 AI 批改') + ' · 已批 ' + sumGraded + '/' + qs.length + ' 题</div>' +
          '<div class="pr-dist-pillbar"><i style="width:' + (cFull / tot * 100).toFixed(1) + '%;background:#3E7A4E"></i><i style="width:' + (cPart / tot * 100).toFixed(1) + '%;background:#D9A62E"></i><i style="width:' + (cZero / tot * 100).toFixed(1) + '%;background:#C0453E"></i><i style="width:' + (cPend / tot * 100).toFixed(1) + '%;background:#D6CEBC"></i></div>' +
          '<div class="pr-dist-legend"><span><i style="background:#3E7A4E"></i>满分 ' + cFull + '</span><span><i style="background:#D9A62E"></i>部分 ' + cPart + '</span><span><i style="background:#C0453E"></i>零分 ' + cZero + '</span><span><i style="background:#D6CEBC"></i>待批 ' + cPend + '</span></div></div></div></div>';
        var modeTabs = '<div class="qd-mode-tabs">' +
          '<button type="button" data-qdv="focus" class="' + (rv.view === 'focus' ? 'on' : '') + '">逐题精看</button>' +
          '<button type="button" data-qdv="overview" class="' + (rv.view === 'overview' ? 'on' : '') + '">总览雷达与 AI 分析</button></div>';

        if (rv.view === 'overview') {
          body.innerHTML = topCard + modeTabs +
            '<div id="qdMastery"></div>' +
            '<div class="card"><div class="row-title">AI 教学分析</div>' +
            '<div class="row-actions"><button type="button" class="btn-sub" id="qdAnalysisBtn">' + (rv.coachData ? '重新生成 AI 教学分析' : '生成 AI 教学分析') + '</button></div>' +
            '<div class="qd-analysis" id="qdAnalysis"' + (rv.coachData ? '' : ' hidden') + '></div></div>' +
            '<div class="card"><div class="row-title">数据管理</div><p class="view-note">重置后这套卷的作答与批改记录会被删除，学情分析、错题统计同步更新，可以干净地二刷；收藏保留。</p>' +
            '<button type="button" class="btn-sub danger" id="qdReset">重置这套（删除记录）</button></div>';
          if (window.AtlasAssessment) {
            var mh = document.getElementById('qdMastery');
            if (mh) {
              try { window.AtlasAssessment.renderMastery(mh, qs.map(function (q) { return q.subject ? q : Object.assign({}, q, { subject: a.subject }); }), a.results || {}, { subjectAnalytics: true, subject: a.subject, inline: true }); } catch (e) {}
              if (window.AtlasKatex) AtlasKatex.render(mh);
            }
          }
          var anaBox = document.getElementById('qdAnalysis');
          function paintAppCoach(dataObj) {
            if (!anaBox || !dataObj) return;
            if (window.AtlasCoachReport) {
              window.AtlasCoachReport.render(anaBox, dataObj, {
                compact: true,
                checklistKey: 'atlas.coach.chk.att.' + a.id,
                context: { source: 'attempt-analysis', attemptId: a.id, subject: a.subject },
                renderMath: gMath,
                onJumpQuestion: function (qNo) {
                  rv.idx = Math.max(0, Math.min(qs.length - 1, qNo - 1));
                  rv.view = 'focus';
                  paintShell();
                }
              });
            } else {
              anaBox.hidden = false;
              anaBox.innerHTML = '<div class="qd-sec"><span>AI 教学分析</span><p>' + fmtApp(cleanText(dataObj.reply || '')) + '</p></div>';
              gMath(anaBox);
            }
          }
          if (rv.coachData) paintAppCoach(rv.coachData);
          var anaBtn = document.getElementById('qdAnalysisBtn');
          if (anaBtn) anaBtn.addEventListener('click', function () {
            var box = document.getElementById('qdAnalysis');
            if (!box) return;
            box.hidden = false; box.innerHTML = '<div class="sub-loading">AI 教练正在生成结构化诊断…</div>';
            anaBtn.disabled = true;
            var pctStr = sumRate == null ? '待批改' : Math.round(sumRate * 100) + '%';
            var lines = [
              '试卷：' + attemptTitle(a) + '，科目：' + (SUBJECT_NAMES[a.subject] || a.subject || '') + '，共 ' + qs.length + ' 题，已批改 ' + sumGraded + ' 题，得分 ' + (Math.round(sumScore * 10) / 10) + '/' + (Math.round(sumMax * 10) / 10) + '（得分率 ' + pctStr + '）。',
              '作答分布：满分 ' + cFull + ' 题，部分分 ' + cPart + ' 题，零分 ' + cZero + ' 题，待批/失败 ' + cPend + ' 题。'
            ];
            if (SA && SA.config(a.subject)) { lines.push(SA.aiFocus(a.subject)); lines.push(SA.guardLine(a.subject)); }
            qs.forEach(function (q, i) {
              var r = (a.results || {})[q.id] || {};
              var grp = SA ? SA.groupOf(a.subject, q) : null;
              lines.push('第' + (i + 1) + '题 ' + (grp ? '归组：' + grp.label + '，' : '') + '考点：' + (q.kpName || q.kp || '未标注') + '，题型：' + (q.kind || '') + '，' + (r.status === 'graded' ? ('得分 ' + r.score + '/' + r.maxScore + (r.level ? '，等级 ' + r.level : '') + (Array.isArray(r.errorTags) && r.errorTags.length ? '，错因标签：' + r.errorTags.join('、') : '') + (r.missing ? '，缺失要点：' + String(r.missing).slice(0, 100) : '') + (r.comments ? '，评语：' + String(r.comments).slice(0, 80) : '')) : '未批改'));
            });
            AtlasUser.json('/api/coach', 'POST', { context: { source: 'attempt-analysis', attemptId: a.id, subject: a.subject, structured: true }, messages: [{ role: 'user', content: lines.join('\n') }] }).then(function (r) {
              rv.analysisReply = r.reply || '';
              rv.coachData = { structured: r.structured || null, reply: rv.analysisReply, conversationId: r.conversationId || '', updatedAt: Date.now() };
              a.coachAnalysis = rv.coachData;
              paintAppCoach(rv.coachData);
              anaBtn.textContent = '重新生成 AI 教学分析';
            }).catch(function (e) { box.innerHTML = '<div class="sub-loading">分析生成失败：' + esc(e.message || '') + '</div>'; })
              .then(function () { anaBtn.disabled = false; });
          });
          var resetBtn = document.getElementById('qdReset');
          if (resetBtn) resetBtn.addEventListener('click', function () {
            showConfirm({ title: '重置这套卷', text: '确定删除这套卷的作答与批改记录吗？这套题目的做题记录与复盘排期也会一并清除，可以干净二刷；收藏保留。', okText: '删除重置', danger: true }).then(function (yes) {
              if (!yes) return;
              AtlasUser.json('/api/attempts', 'DELETE', { ids: [a.id] }).then(async function () {
                await clearPaperRecordsApp((a.questions || []).map(function (q) { return q.id; }));
                state.attempts = (state.attempts || []).filter(function (x) { return x.id !== a.id; });
                toast('已重置，可以二刷了');
                closeSub();
              }).catch(function (e) { toast('重置失败：' + (e.message || '')); });
            });
          });
        } else {
          var fltChips = '<div class="filter-chips">' +
            [['all', '全部 ' + qs.length], ['wrong', '丢分 ' + (cPart + cZero)], ['full', '满分 ' + cFull], ['pending', '待批 ' + cPend]].map(function (f) {
              return '<button type="button" class="f-chip' + (rv.flt === f[0] ? ' on' : '') + '" data-qdf="' + f[0] + '">' + f[1] + '</button>';
            }).join('') + '</div>';
          var qstrip = '<div class="qd-qstrip">' + (indices.length ? indices.map(function (qi) {
            var qq = qs[qi], rr = (a.results || {})[qq.id] || {}, qrt = qRate(rr), cls = qCls(qrt, rr.status);
            return '<button type="button" class="qd-cell ' + cls + (qi === rv.idx ? ' cur' : '') + '" data-qdi="' + qi + '">' + (qi + 1) + '</button>';
          }).join('') : '<span class="row-meta">当前筛选无题目</span>') + '</div>';

          var cardHtml = '';
          if (indices.length && qs[rv.idx]) {
            var q = qs[rv.idx], r = (a.results || {})[q.id] || {}, ans = (a.answers || {})[q.id] || {};
            var isEnglish = ['english', 'english2'].indexOf(q.subject || a.subject || '') >= 0;
            var parts = parseQPartsApp(q.text), stdLetters = ansLettersApp(q);
            var picked = Array.isArray(ans.selected) ? ans.selected.filter(Boolean).map(function (s) { return String(s).toUpperCase(); }) : [];
            var figs = (q.figures || []).map(figureUrlApp).filter(Boolean);
            var ansImgs = Array.isArray(ans.images) && ans.images.length ? ans.images : (ans.image ? [ans.image] : []);
            var graded = r.status === 'graded', rt = qRate(r), scCls = qCls(rt, r.status);
            var h = '<div class="card"><div class="qd-head" style="cursor:default"><b>第 ' + (rv.idx + 1) + ' / ' + qs.length + ' 题</b>' +
              '<span class="qd-kp">' + esc(q.kind || '') + (q.kpName ? ' · ' + esc(q.kpName) : '') + '</span>' +
              '<span class="ad-score ' + scCls + '">' + (graded ? (Math.round(Number(r.score) * 10) / 10) + '/' + (Math.round(Number(r.maxScore) * 10) / 10) : r.status === 'failed' ? '失败' : '待批') + '</span></div>';
            if (isEnglish) {
              h += '<div class="qd-dict-bar">' +
                '<div class="qd-dict-form"><input type="search" id="qdDictInput" maxlength="80" placeholder="输入生词或短语在线查义…"><button type="button" id="qdDictBtn">查词</button></div>' +
                '<div class="qd-dict-tip">原文 / 题干 / 选项全词可点 · 词库未收录自动在线查</div>' +
              '</div>';
            }
            if (q.pageImage) h += '<div class="row-actions" style="margin-bottom:8px"><button type="button" class="btn-sub" id="qdPageImg">原题整页图（放大看）</button></div>';
            if (q.passage && q.passage.trim()) h += '<div class="qd-passage">' + passageAppHTML(q.passage, q.kind === '完形', isEnglish) + '</div>';
            if (figs.length) h += '<div class="qd-figs">' + figs.map(function (u, fi) { return '<button type="button" class="qd-fig-btn" data-qd-fig="' + fi + '"><img src="' + esc(u) + '" alt="题图" onerror="this.parentElement.remove()"><span>放大配图</span></button>'; }).join('') + '</div>';
            if (parts.stem.length) h += '<div class="qd-stem">' + parts.stem.map(function (ln) { return '<p>' + inlineApp(ln) + '</p>'; }).join('') + '</div>';
            if (parts.opts.length) {
              h += '<div class="qd-opts">' + parts.opts.map(function (o) {
                var isStd = stdLetters.indexOf(o.l) >= 0, isMine = picked.indexOf(o.l) >= 0, cL = ['qd-opt'];
                if (isMine && isStd) cL.push('opt-picked-ok');
                else if (isMine && stdLetters && !isStd) cL.push('opt-wrong');
                else if (isStd) cL.push('opt-correct');
                var tags = (isStd ? '<span class="ot-tag ans">正确答案</span>' : '') + (isMine ? '<span class="ot-tag ' + (isStd || !stdLetters ? 'mine-ok' : 'mine-bad') + '">我的选择</span>' : '');
                return '<div class="' + cL.join(' ') + '"><span class="ol">' + esc(o.l) + '</span><span class="ot"><span class="ot-text">' + inlineApp(o.t) + '</span>' + tags + '</span></div>';
              }).join('') + '</div>';
            }
            if (picked.length && !parts.opts.length) h += '<div class="qd-sec"><span>我的选择</span><p>' + esc(picked.join('、')) + '</p></div>';
            var work = String(ans.work || '').trim();
            if (work) {
              var wl = (isEnglish && q.kind === '翻译') ? '我的译文' : (isEnglish && /作文/.test(q.kind || '')) ? '我的作文' : '我的作答';
              h += '<div class="qd-sec"><span>' + wl + '</span><p>' + (q.kind === '填空题' ? work.split(/[；;]/).map(smartToTexApp).join('；') : esc(cleanText(work))) + '</p></div>';
            }
            if (ansImgs.length) {
              h += '<div class="qd-sec"><span>作答照片（点击放大/旋转 · 共 ' + ansImgs.length + ' 页）</span><div class="qd-photos-grid">' +
                ansImgs.map(function (u, pi) { return '<button type="button" class="qd-photo-btn" data-qd-photo="' + pi + '"><img loading="lazy" src="' + esc(u) + '" alt="第' + (pi + 1) + '页"><span>第 ' + (pi + 1) + ' 页</span></button>'; }).join('') + '</div></div>';
            }
            if (r.manualReview) {
              h += '<div class="qd-manual-badge"><b>已人工复核</b>' +
                (r.aiOriginalScore != null ? '<span>原 AI ' + (Math.round(Number(r.aiOriginalScore) * 10) / 10) + ' → ' + (Math.round(Number(r.score) * 10) / 10) + ' 分</span>' : '') +
                (r.manualReview.note ? '<span class="qd-manual-note">说明：' + esc(r.manualReview.note) + '</span>' : '') + '</div>';
            }
            if (r.status === 'failed') h += '<div class="row-actions"><button type="button" class="btn-sub danger" id="qdRegradeBtn">批改失败 · 重新批改</button></div>';
            if (r.level) h += '<div class="qd-sec"><span>等级</span><p>' + esc(r.level) + '</p></div>';
            if (r.comments) h += '<div class="qd-sec"><span>AI 总评</span><p>' + fmtApp(cleanText(r.comments)) + '</p></div>';
            if (Array.isArray(r.breakdown) && r.breakdown.length) {
              h += '<div class="qd-sec"><span>得分点</span>' + r.breakdown.map(function (b) {
                var bp = (b.max != null && Number(b.max) > 0 && b.score != null) ? Math.max(0, Math.min(100, Math.round(Number(b.score) / Number(b.max) * 100))) : 0;
                return '<div class="bd-row"><span>' + esc(b.point || '') + '</span><span class="bd-track"><i style="width:' + bp + '%"></i></span><b>' +
                  (b.score == null ? '' : Math.round(Number(b.score) * 10) / 10) + (b.max == null ? '' : ' / ' + Math.round(Number(b.max) * 10) / 10) + '</b></div>' +
                  (b.comment ? '<p class="bd-comment">' + fmtApp(cleanText(b.comment)) + '</p>' : '');
              }).join('') + '</div>';
            }
            if (r.dimensions && Object.keys(r.dimensions).length) {
              h += '<div class="qd-sec"><span>维度评分</span><p>' + Object.keys(r.dimensions).map(function (k) {
                var v = r.dimensions[k];
                return esc(k) + ' ' + (typeof v === 'object' ? esc(v.score != null ? v.score : JSON.stringify(v)) : esc(v));
              }).join(' · ') + '</p></div>';
            }
            if (r.missing) h += '<div class="qd-sec"><span>缺失要点</span><p>' + fmtApp(cleanText(r.missing)) + '</p></div>';
            if (r.suggestions) h += '<div class="qd-sec"><span>改进建议</span><p>' + fmtApp(cleanText(r.suggestions)) + '</p></div>';
            if (isEnglish && colOk('语法与表达') && Array.isArray(r.grammar) && r.grammar.length) h += '<div class="qd-sec"><span>语法与表达</span>' + r.grammar.map(function (g) {
              if (typeof g === 'string') return '<p>' + esc(cleanText(g)) + '</p>';
              return '<p>' + esc(cleanText((g.original || '') + (g.corrected ? ' → ' + g.corrected : '') + (g.reason ? '（' + g.reason + '）' : ''))) + '</p>';
            }).join('') + '</div>';
            if (isEnglish && colOk('句子升级') && Array.isArray(r.upgrades) && r.upgrades.length) h += '<div class="qd-sec"><span>句子升级</span>' + r.upgrades.map(function (u) {
              if (typeof u === 'string') return '<p>' + esc(cleanText(u)) + '</p>';
              return '<p>' + esc(cleanText((u.original || '') + (u.upgraded ? ' → ' + u.upgraded : '') + (u.note ? '（' + u.note + '）' : ''))) + '</p>';
            }).join('') + '</div>';
            if (r.revised) h += '<div class="qd-sec"><span>' + (isEnglish ? (q.kind === '翻译' ? '参考译文' : '修改稿') : '订正要点') + '</span><p>' + fmtApp(cleanText(r.revised)) + '</p></div>';
            if (q.answer) h += '<div class="qd-sec"><span>参考答案</span><p>' + fmtApp(q.answer) + '</p></div>';
            if (q.steps && q.steps.length) h += '<div class="qd-sec"><span>完整解析</span><ol style="padding-left:18px;margin:4px 0">' + q.steps.map(function (st) { return '<li style="margin:4px 0">' + fmtApp(st) + '</li>'; }).join('') + '</ol></div>';
            if (r.deepExplain) h += '<div class="qd-sec"><span>AI 深度解析（强模型）</span><p>' + fmtApp(cleanText(r.deepExplain)) + '</p></div>';
            var qdMaxSc = Math.round(Number(r.maxScore || q.maxScore || 5) * 10) / 10;
            var qdCurSc = r.score != null && Number.isFinite(Number(r.score)) ? Math.round(Number(r.score) * 10) / 10 : '';
            var qaS = rv.qaMap[q.id] || (rv.qaMap[q.id] = { conversationId: '', turns: [] });
            h += '<div class="qd-actions"><button type="button" class="btn-sub" data-mark-fav="' + esc(q.id) + '">☆ 收藏</button><button type="button" class="btn-sub" data-mark-wb="' + esc(q.id) + '">＋ 加入错题本</button>' +
              '<button type="button" class="btn-sub" id="qdReviewToggle">✎ 人工复核改分</button>' +
              (graded ? '<button type="button" class="btn-sub" id="qdDeepBtn">' + (r.deepExplain ? '重新生成深度解析' : 'AI 深度解析') + '</button>' : '') + '</div>' +
              '<div class="qd-review-box" id="qdReviewBox" hidden>' +
                '<div class="qd-review-row"><label>复核得分：<input type="number" id="qdReviewScore" min="0" max="' + qdMaxSc + '" step="0.5" value="' + esc(qdCurSc) + '"></label><span>/ ' + qdMaxSc + ' 分</span>' +
                '<button type="button" class="btn-sub" data-qdr-preset="0">0分</button><button type="button" class="btn-sub" data-qdr-preset="half">半分</button><button type="button" class="btn-sub" data-qdr-preset="full">满分</button></div>' +
                '<input type="text" class="f-input" id="qdReviewNote" maxlength="300" placeholder="复核说明（选填）" value="' + esc((r.manualReview && r.manualReview.note) || '') + '">' +
                '<div class="row-actions"><button type="button" class="btn-sub" id="qdReviewSave">保存评分</button>' +
                (r.manualReview && r.aiOriginalScore != null ? '<button type="button" class="btn-sub" id="qdReviewReset">恢复 AI 原分</button>' : '') +
                '<span class="row-meta" id="qdReviewMsg"></span></div>' +
              '</div>' +
              '<div class="qd-deep" id="qdDeepBox" hidden></div>' +
              '<div class="qd-qa-panel" id="qdQaPanel">' +
                '<div class="qd-sec" style="margin-top:0"><span>答案看不懂？问 AI 本题</span></div>' +
                '<div class="qd-qa-chips">' +
                  '<button type="button" class="mini-chip" data-qd-qa="解析里的关键步骤没看懂，请拆细一步步讲清楚。">关键步骤拆细讲</button>' +
                  '<button type="button" class="mini-chip" data-qd-qa="换一种更直观的思路讲解这道题">换一种思路讲</button>' +
                  '<button type="button" class="mini-chip" data-qd-qa="这道题最容易踩的坑和条件是什么？">易错点提示</button>' +
                '</div>' +
                '<div class="cr-thread" id="qdQaThread"' + (qaS.turns.length ? '' : ' hidden') + '>' +
                  qaS.turns.map(function (t) {
                    return '<div class="cr-msg ' + (t.role === 'user' ? 'user' : 'ai') + '">' +
                      '<span class="cr-mrole">' + (t.role === 'user' ? '我' : 'AI') + '</span>' +
                      '<div class="cr-mbubble">' + (t.role === 'user' ? esc(t.content) : fmtApp(cleanText(t.content))) + '</div>' +
                    '</div>';
                  }).join('') +
                '</div>' +
                '<div class="cr-compose"><input type="text" id="qdQaInput" maxlength="600" placeholder="哪里没看懂？直接问 AI 本题…"><button type="button" id="qdQaSend">提问</button></div>' +
              '</div>';
            var pos = indices.indexOf(rv.idx);
            h += '<div class="qd-nav"><button type="button" class="btn-sub" id="qdPrev"' + (pos > 0 ? '' : ' disabled') + '>← 上一题</button>' +
              '<button type="button" class="btn-sub" id="qdNext"' + (pos >= 0 && pos < indices.length - 1 ? '' : ' disabled') + '>下一题 →</button></div></div>';
            cardHtml = h;
          }
          body.innerHTML = topCard + modeTabs + fltChips + qstrip + cardHtml;

          $$('[data-qdf]', body).forEach(function (b) { b.addEventListener('click', function () { rv.flt = b.dataset.qdf; paintShell(); }); });
          $$('[data-qdi]', body).forEach(function (b) { b.addEventListener('click', function () { rv.idx = Number(b.dataset.qdi); paintShell(); }); });
          var curQ = indices.length ? qs[rv.idx] : null;
          if (curQ) {
            var curFigs = (curQ.figures || []).map(figureUrlApp).filter(Boolean);
            var curAns = (a.answers || {})[curQ.id] || {};
            var curImgs = Array.isArray(curAns.images) && curAns.images.length ? curAns.images : (curAns.image ? [curAns.image] : []);
            $$('[data-qd-fig]', body).forEach(function (b) {
              b.addEventListener('click', function () {
                openLightboxApp(curFigs.map(function (u, i) { return { src: u, title: '第 ' + (rv.idx + 1) + ' 题配图 ' + (i + 1) }; }), Number(b.dataset.qdFig));
              });
            });
            $$('[data-qd-photo]', body).forEach(function (b) {
              b.addEventListener('click', function () {
                openLightboxApp(curImgs.map(function (u, i) { return { src: u, title: '第 ' + (rv.idx + 1) + ' 题作答第 ' + (i + 1) + ' 页' }; }), Number(b.dataset.qdPhoto));
              });
            });
            var pImgBtn = document.getElementById('qdPageImg');
            if (pImgBtn && curQ.pageImage) pImgBtn.addEventListener('click', function () { openLightboxApp([{ src: curQ.pageImage, title: '第 ' + (rv.idx + 1) + ' 题原题整页' }], 0); });
            var rgBtn = document.getElementById('qdRegradeBtn');
            if (rgBtn) rgBtn.addEventListener('click', function () {
              rgBtn.disabled = true; rgBtn.textContent = '重批中…';
              AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/grade', 'POST', { questionId: curQ.id }).then(function () { renderAttemptDetail(body); })
                .catch(function (e) { toast('重批失败：' + e.message); rgBtn.disabled = false; rgBtn.textContent = '重新批改'; });
            });
            var dpBtn = document.getElementById('qdDeepBtn');
            if (dpBtn) dpBtn.addEventListener('click', function () {
              var dbox = document.getElementById('qdDeepBox');
              if (!dbox) return;
              dbox.hidden = false; dbox.innerHTML = '<div class="sub-loading">强模型正在生成深度解析…</div>';
              dpBtn.disabled = true;
              AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/explain', 'POST', { questionId: curQ.id, force: true }).then(function (out) {
                a.results = a.results || {};
                a.results[curQ.id] = Object.assign({}, a.results[curQ.id] || {}, { deepExplain: out.deepExplain || '' });
                dbox.innerHTML = '<div class="qd-sec"><span>AI 深度解析（强模型）</span><p>' + fmtApp(cleanText(out.deepExplain || '')) + '</p></div>';
                gMath(dbox);
                dpBtn.textContent = '重新生成深度解析';
              }).catch(function (e) { dbox.innerHTML = '<div class="sub-loading">生成失败：' + esc(e.message || '') + '</div>'; })
                .then(function () { dpBtn.disabled = false; });
            });
            var qdRevTg = document.getElementById('qdReviewToggle');
            var qdRevBox = document.getElementById('qdReviewBox');
            if (qdRevTg && qdRevBox) {
              var qdMax = Math.round(Number(((a.results || {})[curQ.id] && (a.results || {})[curQ.id].maxScore) || curQ.maxScore || 5) * 10) / 10;
              var qdScIn = document.getElementById('qdReviewScore');
              var qdNtIn = document.getElementById('qdReviewNote');
              var qdSv = document.getElementById('qdReviewSave');
              var qdRs = document.getElementById('qdReviewReset');
              var qdMsg = document.getElementById('qdReviewMsg');
              qdRevTg.addEventListener('click', function () { qdRevBox.hidden = !qdRevBox.hidden; qdRevTg.classList.toggle('on', !qdRevBox.hidden); });
              $$('[data-qdr-preset]', qdRevBox).forEach(function (pb) {
                pb.addEventListener('click', function () {
                  if (!qdScIn) return;
                  var p = pb.dataset.qdrPreset;
                  qdScIn.value = p === '0' ? '0' : p === 'full' ? String(qdMax) : String(Math.round(qdMax * 5) / 10);
                });
              });
              if (qdSv) qdSv.addEventListener('click', function () {
                var val = Number(qdScIn && qdScIn.value);
                if (!Number.isFinite(val) || val < 0 || val > qdMax) { if (qdMsg) qdMsg.textContent = '请输入 0–' + qdMax + ' 分'; return; }
                qdSv.disabled = true; if (qdMsg) qdMsg.textContent = '保存中…';
                AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/review', 'POST', { questionId: curQ.id, score: val, note: qdNtIn ? qdNtIn.value : '' }).then(function (out) {
                  a.results = a.results || {};
                  a.results[curQ.id] = out.result;
                  recalcTotals();
                  paintShell();
                }).catch(function (e) { qdSv.disabled = false; if (qdMsg) qdMsg.textContent = '失败：' + (e.message || ''); });
              });
              if (qdRs) qdRs.addEventListener('click', function () {
                qdRs.disabled = true; if (qdMsg) qdMsg.textContent = '恢复中…';
                AtlasUser.json('/api/attempts/' + encodeURIComponent(a.id) + '/review', 'POST', { questionId: curQ.id, reset: true }).then(function (out) {
                  a.results = a.results || {};
                  a.results[curQ.id] = out.result;
                  recalcTotals();
                  paintShell();
                }).catch(function (e) { qdRs.disabled = false; if (qdMsg) qdMsg.textContent = '失败：' + (e.message || ''); });
              });
            }
            var qdQaPanel = document.getElementById('qdQaPanel');
            if (qdQaPanel) {
              var qdQa = rv.qaMap[curQ.id] || (rv.qaMap[curQ.id] = { conversationId: '', turns: [] });
              var qdTh = document.getElementById('qdQaThread');
              var qdIn = document.getElementById('qdQaInput');
              var qdSd = document.getElementById('qdQaSend');
              var qdBusy = false;
              function appendQdTurn(role, txt) {
                if (!qdTh) return null;
                qdTh.hidden = false;
                var d = document.createElement('div');
                d.className = 'cr-msg ' + (role === 'user' ? 'user' : 'ai');
                d.innerHTML = '<span class="cr-mrole">' + (role === 'user' ? '我' : 'AI') + '</span>' +
                  '<div class="cr-mbubble">' + (txt === null ? 'AI 思考中…' : (role === 'user' ? esc(txt) : fmtApp(cleanText(txt)))) + '</div>';
                qdTh.appendChild(d);
                if (txt !== null && role === 'ai') gMath(d);
                qdTh.scrollTop = qdTh.scrollHeight;
                return d;
              }
              function buildQdCtx(uq) {
                var r0 = (a.results || {})[curQ.id] || {};
                return [
                  '当前题目（第 ' + (rv.idx + 1) + ' 题 · ' + (SUBJECT_NAMES[curQ.subject || a.subject] || curQ.subject || a.subject || '') + ' · ' + (curQ.kind || '') + '）：',
                  curQ.passage ? '【材料/原文】\n' + String(curQ.passage).slice(0, 1200) : '',
                  '【题干】\n' + String(curQ.text || '').slice(0, 1600),
                  curQ.answer ? '【参考答案】' + String(curQ.answer).slice(0, 700) : '',
                  (curQ.steps && curQ.steps.length) ? '【参考解析】\n' + curQ.steps.join('\n').slice(0, 2000) : '',
                  (curAns && (curAns.work || (curAns.selected && curAns.selected.length))) ? '【我的作答】' + (curAns.work || curAns.selected.join('')) : '',
                  r0.status === 'graded' ? '【批改情况】得分 ' + r0.score + '/' + r0.maxScore + (r0.comments ? '；评语：' + String(r0.comments).slice(0, 250) : '') : '',
                  '\n我的问题：' + uq
                ].filter(Boolean).join('\n');
              }
              function askQd(preset) {
                var qTxt = String(preset != null ? preset : (qdIn && qdIn.value) || '').trim();
                if (!qTxt || qdBusy) return;
                if (preset == null && qdIn) qdIn.value = '';
                qdBusy = true; if (qdSd) qdSd.disabled = true; if (qdIn) qdIn.disabled = true;
                appendQdTurn('user', qTxt);
                var waitR = appendQdTurn('ai', null);
                var first = qdQa.turns.length === 0;
                qdQa.turns.push({ role: 'user', content: qTxt });
                var reqMsgs = qdQa.conversationId
                  ? [{ role: 'user', content: first ? buildQdCtx(qTxt) : qTxt }]
                  : qdQa.turns.map(function (t, ti) { return ti === 0 && t.role === 'user' ? { role: 'user', content: buildQdCtx(t.content) } : t; });
                AtlasUser.json('/api/coach', 'POST', {
                  conversationId: qdQa.conversationId || undefined,
                  context: { source: 'question-qa', attemptId: a.id, questionId: curQ.id, subject: curQ.subject || a.subject },
                  messages: reqMsgs
                }).then(function (resp) {
                  if (resp && resp.conversationId) qdQa.conversationId = resp.conversationId;
                  var ansTxt = (resp && resp.reply) || '暂无回复，请重试。';
                  qdQa.turns.push({ role: 'assistant', content: ansTxt });
                  if (waitR) {
                    var bub = waitR.querySelector('.cr-mbubble');
                    if (bub) bub.innerHTML = fmtApp(cleanText(ansTxt));
                    gMath(waitR);
                  }
                }).catch(function (e) {
                  qdQa.turns.pop();
                  if (waitR) { var eb = waitR.querySelector('.cr-mbubble'); if (eb) eb.textContent = '提问失败：' + (e.message || ''); }
                  if (preset == null && qdIn) qdIn.value = qTxt;
                }).then(function () { qdBusy = false; if (qdSd) qdSd.disabled = false; if (qdIn) qdIn.disabled = false; });
              }
              $$('[data-qd-qa]', qdQaPanel).forEach(function (ch) { ch.addEventListener('click', function () { askQd(ch.dataset.qdQa); }); });
              if (qdSd) qdSd.addEventListener('click', function () { askQd(null); });
              if (qdIn) qdIn.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askQd(null); } });
            }
            var posNow = indices.indexOf(rv.idx);
            var prevB = document.getElementById('qdPrev'), nextB = document.getElementById('qdNext');
            if (prevB && posNow > 0) prevB.addEventListener('click', function () { rv.idx = indices[posNow - 1]; paintShell(); body.scrollTop = 0; });
            if (nextB && posNow >= 0 && posNow < indices.length - 1) nextB.addEventListener('click', function () { rv.idx = indices[posNow + 1]; paintShell(); body.scrollTop = 0; });
            if (window.AtlasMarks) window.AtlasMarks.wire(body);
            if (window.AtlasKatex) AtlasKatex.render(body);
            var curIsEng = ['english', 'english2'].indexOf(curQ.subject || a.subject || '') >= 0;
            if (curIsEng) {
              enhanceEnglishApp(body);
              var qdDictIn = document.getElementById('qdDictInput');
              var qdDictBtn = document.getElementById('qdDictBtn');
              var runQdDict = function () {
                var val = String(qdDictIn && qdDictIn.value || '').trim();
                if (!val) { if (qdDictIn) qdDictIn.focus(); return; }
                ensureEnglishWordsApp().then(function (ew) {
                  if (ew && ew.lookupWord) ew.lookupWord(val, qdDictBtn || qdDictIn);
                });
              };
              if (qdDictBtn) qdDictBtn.addEventListener('click', runQdDict);
              if (qdDictIn) qdDictIn.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') { e.preventDefault(); runQdDict(); }
              });
            }
          }
        }
        $$('[data-qdv]', body).forEach(function (b) {
          b.addEventListener('click', function () { rv.view = b.dataset.qdv; paintShell(); });
        });
      }
      paintShell();
    });
  }

  /* ---------- Lazy 背词（App 内，三段式：出词发音 → 提示释义语境 → 词卡片含真题例句） ---------- */
  var vState = null, vWordList = [], vWordMap = {}, vTopicNotes = {}, vQueue = [], vIdx = 0;
  var vStage = 1, vLastOutcome = '', vSessionStats = { known: 0, fuzzy: 0, unknown: 0 };
  subRenderers.vocab = { title: 'Lazy 背词', render: function (body) { renderVocabHome(body); } };
  function todayKey() { var t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); }
  function shuffleArr(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function vocabAU() {
    return window.AtlasVocabAudio || {
      speakWord: function () {},
      speakSentence: function () {},
      stop: function () {},
      highlightWord: function (s) { return esc(s); },
      formatPosMeanings: function (dm, m) { return m ? [{ pos: '', text: m }] : []; },
      formatForms: function () { return []; }
    };
  }
  function buildVocabIndex() {
    var list = (window.VOCAB && window.VOCAB.words) || [];
    if (!Array.isArray(list)) {
      list = Object.keys(list).map(function (k) { return list[k]; });
    }
    vWordList = list;
    vWordMap = {};
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it && it.w) vWordMap[String(it.w).toLowerCase()] = it;
    }
    vTopicNotes = {};
    ((window.VOCAB && window.VOCAB.topics) || []).forEach(function (t) {
      (t.groups || []).forEach(function (g) {
        (g.words || []).forEach(function (tw) {
          var k = String(tw.w || '').toLowerCase();
          if (!k) return;
          (vTopicNotes[k] = vTopicNotes[k] || []).push({ group: g.name, note: tw.note || tw.m || '' });
        });
      });
    });
  }
  function mergeVocabEnrichment(body) {
    var db = (window.DICTDB && window.DICTDB.w) || {};
    var exdb = window.VOCAB_EX || {};
    for (var i = 0; i < vWordList.length; i++) {
      var w = vWordList[i];
      if (!w || !w.w) continue;
      var k = String(w.w).toLowerCase();
      var d = db[k];
      if (d) {
        if (d[0] && !w.p) w.p = d[0];
        if (d[1] && !w.dm) w.dm = d[1];
        if (d[2] && !/^see\b/i.test(d[2]) && !w.en) w.en = d[2];
        if (d[3] && !w.x) w.x = d[3];
      }
      if (exdb[k] && !w.moreEx) w.moreEx = exdb[k];
    }
    if (subCurrent === 'vocab' && vQueue.length && vIdx < vQueue.length && vStage >= 2 && body) {
      paintVocabCard(body, false);
    }
  }
  function vocabExamplesFor(entry) {
    if (!entry || !entry.w) return [];
    var full = vWordMap[String(entry.w).toLowerCase()] || entry;
    var out = [], seen = {};
    function push(en, cn, src, tok) {
      if (!en) return;
      var norm = String(en).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!norm || seen[norm]) return;
      seen[norm] = 1;
      out.push({ en: en, cn: cn || '', src: src || '真题例句', tok: tok || '' });
    }
    if (full.ex) push(full.ex, full.exCn || '', full.exSrc || '考研真题例句', full.w);
    var mined = (full.moreEx && full.moreEx.length) ? full.moreEx : ((window.VOCAB_EX || {})[String(full.w).toLowerCase()] || []);
    for (var i = 0; i < mined.length; i++) {
      var row = mined[i];
      if (Array.isArray(row)) push(row[0], row[3] || '', row[1] || '考研真题', row[2] || '');
    }
    return out;
  }
  function vocabDueCount() {
    if (!vState) return 0;
    var now = Date.now(), n = 0, rec = vState.rec || {};
    Object.keys(rec).forEach(function (w) {
      if (/^\d+$/.test(w)) return;
      var r = rec[w];
      if (r && (r.d || 0) <= now && (r.l || 0) < 5) n++;
    });
    return n;
  }
  function renderVocabHome(body) {
    vocabAU().stop();
    Promise.all([
      AtlasUser.load('vocab', { rec: {}, star: {}, days: {}, notes: {}, tts: true, accent: 'us' }),
      vWordList.length ? Promise.resolve() : loadScript('assets/vocab-data.js?v=2').then(buildVocabIndex)
    ]).then(function (res) {
      if (subCurrent !== 'vocab') return;
      vState = res[0] || { rec: {}, star: {}, days: {} };
      if (!vState.rec) vState.rec = {};
      if (!vState.star) vState.star = {};
      if (!vState.days) vState.days = {};
      if (!vState.notes) vState.notes = {};
      if (vState.tts === undefined) vState.tts = true;
      if (!vState.accent) vState.accent = 'us';
      state.vocabState = vState;

      Promise.all([
        window.DICTDB ? Promise.resolve() : loadScript('assets/dict-data.js?v=1').catch(function () {}),
        window.VOCAB_EX ? Promise.resolve() : loadScript('assets/vocab-examples.js?v=1').catch(function () {})
      ]).then(function () { mergeVocabEnrichment(body); });

      var rec = vState.rec;
      var learnedKeys = Object.keys(rec).filter(function (k) { return !/^\d+$/.test(k); });
      var mastered = learnedKeys.filter(function (w) { return (rec[w].l || 0) >= 5; }).length;
      var quota = vState.dailyNew || 20;
      var log = (vState.dayLog && vState.dayLog[todayKey()]) || { new: 0, review: 0 };
      var dueN = vocabDueCount();
      var newDone = Math.min(log.new || 0, quota);
      var taskDone = dueN === 0 && (log.new || 0) >= quota;
      var poolVal = vState.pool || 'exam';

      body.innerHTML =
        '<div class="card"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
        '<div class="row-title">每日学习任务</div>' +
        '<div style="display:flex;gap:6px">' +
        '<button type="button" class="btn-sub" id="vocabTtsBtn">' + (vState.tts ? '发音 开' : '发音 关') + '</button>' +
        '<button type="button" class="btn-sub" id="vocabAccentBtn">' + (vState.accent === 'uk' ? '英音' : '美音') + '</button>' +
        '<button type="button" class="btn-sub" id="vocabSetBtn">任务量</button>' +
        '</div></div>' +
        '<div class="row-meta" style="margin-top:6px">新词 ' + (log.new || 0) + ' / ' + quota + ' · 待复习 ' + dueN + ' 词' + (taskDone ? ' · 今日任务已完成 ✓' : '') + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + Math.round(newDone / quota * 100) + '%"></div></div>' +
        '<div class="row-meta">出词自动发音 → 犹豫点「提示」看释义与例句 → 进详情卡查看真题原句；不会的词当组重现巩固。</div></div>' +
        '<div class="card stats-strip">' +
        '<div class="stat"><b>' + dueN + '</b><span>到期复习</span></div>' +
        '<div class="stat"><b>' + (vState.days[todayKey()] || 0) + '</b><span>今日已背</span></div>' +
        '<div class="stat"><b>' + mastered + '</b><span>已掌握</span></div></div>' +
        '<div class="card"><div class="row-title">大纲词汇共 ' + vWordList.length + ' 词 · 已学 ' + learnedKeys.length + ' · 收藏 ' + Object.keys(vState.star).length + '</div>' +
        '<label class="f-label" style="margin-top:8px">背词范围</label>' +
        '<select class="f-select" id="vocabPoolSel">' +
          '<option value="exam"' + (poolVal === 'exam' ? ' selected' : '') + '>真题高频词（优先 2009–2026 真题词）</option>' +
          '<option value="high"' + (poolVal === 'high' ? ' selected' : '') + '>大纲高频词（词频 ≥ 40）</option>' +
          '<option value="star"' + (poolVal === 'star' ? ' selected' : '') + '>我的生词本</option>' +
          '<option value="wrong"' + (poolVal === 'wrong' ? ' selected' : '') + '>错词巩固</option>' +
          '<option value="all"' + (poolVal === 'all' ? ' selected' : '') + '>全部大纲词</option>' +
        '</select></div>' +
        '<button class="btn-main" id="vocabStart" type="button">' + (taskDone ? '今日任务已完成 · 超额再背一组' : '开始 Lazy 背词') + '</button>';

      document.getElementById('vocabPoolSel').addEventListener('change', function () {
        vState.pool = this.value;
        AtlasUser.save('vocab', vState).catch(function () {});
      });
      document.getElementById('vocabTtsBtn').addEventListener('click', function () {
        vState.tts = !vState.tts;
        this.textContent = vState.tts ? '发音 开' : '发音 关';
        AtlasUser.save('vocab', vState).catch(function () {});
        if (!vState.tts) vocabAU().stop();
      });
      document.getElementById('vocabAccentBtn').addEventListener('click', function () {
        vState.accent = vState.accent === 'uk' ? 'us' : 'uk';
        this.textContent = vState.accent === 'uk' ? '英音' : '美音';
        AtlasUser.save('vocab', vState).catch(function () {});
        toast('已切换为' + (vState.accent === 'uk' ? '英音' : '美音'));
      });
      document.getElementById('vocabStart').addEventListener('click', function () { startVocabSession(body, taskDone); });
      document.getElementById('vocabSetBtn').addEventListener('click', function () { renderVocabSettings(body); });
    }).catch(function (e) {
      body.innerHTML = '<div class="sub-loading">单词加载失败：' + esc(e.message || '') + '</div>';
    });
  }
  function vocabPoolList(pool) {
    var rec = vState.rec || {}, star = vState.star || {};
    if (pool === 'high') return vWordList.filter(function (x) { return x && x.f >= 40; });
    if (pool === 'star') return vWordList.filter(function (x) { return x && star[String(x.w).toLowerCase()]; });
    if (pool === 'wrong') return vWordList.filter(function (x) { var r = rec[String(x.w).toLowerCase()]; return r && (r.w || 0) > 0; });
    if (pool === 'exam') {
      return vWordList.filter(function (x) { return x && x.z > 0; }).slice().sort(function (a, b) { return (b.z || 0) - (a.z || 0) || (b.f || 0) - (a.f || 0); });
    }
    return vWordList.slice();
  }
  function buildVocabQueue(n, pool) {
    var now = Date.now(), rec = vState.rec, due = [], fresh = [], later = [];
    vocabPoolList(pool).forEach(function (entry) {
      var w = entry.w;
      var r = rec[w.toLowerCase()];
      if (r && (r.d || 0) <= now && (r.l || 0) < 5) due.push(w);
      else if (!r) fresh.push(w);
      else later.push(w);
    });
    return shuffleArr(due).concat(pool === 'exam' ? fresh : shuffleArr(fresh), shuffleArr(later)).slice(0, n).map(function (w) {
      return { w: w, relearn: false, hinted: false };
    });
  }
  function buildTaskQueue(pool) {
    var now = Date.now(), rec = vState.rec, due = [], fresh = [];
    vocabPoolList(pool).forEach(function (entry) {
      var w = entry.w;
      var r = rec[w.toLowerCase()];
      if (r && (r.d || 0) <= now && (r.l || 0) < 5) due.push(w);
      else if (!r) fresh.push(w);
    });
    var quota = vState.dailyNew || 20;
    var log = (vState.dayLog && vState.dayLog[todayKey()]) || { new: 0, review: 0 };
    var newLeft = Math.max(0, quota - (log.new || 0));
    var reviewCap = Math.max(20, quota * 3 + 10);
    return shuffleArr(due).slice(0, reviewCap).concat((pool === 'exam' ? fresh : shuffleArr(fresh)).slice(0, newLeft)).map(function (w) {
      return { w: w, relearn: false, hinted: false };
    });
  }
  function startVocabSession(body, extra) {
    var pool = (vState && vState.pool) || 'exam';
    vQueue = extra ? buildVocabQueue(20, pool) : buildTaskQueue(pool);
    vIdx = 0;
    vStage = 1;
    vLastOutcome = '';
    vSessionStats = { known: 0, fuzzy: 0, unknown: 0 };
    if (!vQueue.length) {
      body.innerHTML = '<div class="card" style="text-align:center;padding:28px 18px"><div class="row-title">当前范围没有可学单词</div><p class="view-note" style="text-align:center">可切换词库或点下方超额再背一组。</p></div>' +
        '<button class="btn-main" id="vocabExtra" type="button">超额再背一组</button>' +
        '<button class="btn-sub" id="vocabBack" type="button" style="width:100%;height:46px;margin-top:10px">回单词首页</button>';
      document.getElementById('vocabExtra').addEventListener('click', function () { startVocabSession(body, true); });
      document.getElementById('vocabBack').addEventListener('click', function () { renderVocabHome(body); });
      return;
    }
    paintVocabCard(body, true);
  }
  /* 每日任务量设置（扇贝式）：每日新词量 + 按剩余词数算预计完成日期 */
  function renderVocabSettings(body) {
    subBackHook = function () { renderVocabHome(body); return true; };
    var cur = vState.dailyNew || 20;
    var total = vWordList.length || 5529;
    var learned = Object.keys(vState.rec || {}).filter(function (k) { return !/^\d+$/.test(k); }).length;
    var presets = [10, 20, 30, 50, 80, 100, 150];
    function estimate(n) {
      var left = Math.max(0, total - learned);
      if (!n || n <= 0) return '—';
      var days = Math.ceil(left / n);
      var d = new Date(); d.setDate(d.getDate() + days);
      return '剩余 ' + left + ' 词 · 约 ' + days + ' 天学完 · 预计 ' + d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
    }
    body.innerHTML =
      '<div class="card"><div class="row-title">每日新词量</div>' +
      '<p class="view-note">复习词按遗忘曲线到期自动排入（通常约为新词的 2–3 倍），不占新词额度。</p>' +
      '<div class="filter-chips" style="padding-top:6px">' + presets.map(function (n) {
        return '<button type="button" class="f-chip' + (n === cur ? ' on' : '') + '" data-vq="' + n + '">' + n + ' 词/天</button>';
      }).join('') + '</div>' +
      '<label class="f-label">自定义（词/天）</label><input class="f-input" id="vqCustom" type="number" min="1" max="500" value="' + cur + '">' +
      '<div class="row-meta" id="vqEstimate" style="margin-top:10px">' + esc(estimate(cur)) + '</div></div>' +
      '<button class="btn-main" id="vqSave" type="button">保存任务量</button>';
    var picked = cur;
    function paintEst() { document.getElementById('vqEstimate').textContent = estimate(picked); }
    $$('[data-vq]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        picked = Number(b.dataset.vq);
        document.getElementById('vqCustom').value = picked;
        $$('[data-vq]', body).forEach(function (x) { x.classList.toggle('on', Number(x.dataset.vq) === picked); });
        paintEst();
      });
    });
    document.getElementById('vqCustom').addEventListener('input', function () {
      picked = Number(this.value) || 0;
      $$('[data-vq]', body).forEach(function (x) { x.classList.toggle('on', Number(x.dataset.vq) === picked); });
      paintEst();
    });
    document.getElementById('vqSave').addEventListener('click', function () {
      if (!picked || picked < 1) { toast('请填写有效的每日新词量'); return; }
      vState.dailyNew = picked;
      AtlasUser.save('vocab', vState).then(function () { toast('任务量已保存'); renderVocabHome(body); })
        .catch(function (e) { toast('保存失败：' + e.message); });
    });
  }
  function speakAppWord(word, forceAccent) {
    vocabAU().speakWord(word, { enabled: vState.tts !== false, accent: forceAccent || vState.accent || 'us' });
  }
  function scheduleVocabRelearn(item) {
    if (!item || item.relearn) return;
    var at = Math.min(vQueue.length, vIdx + 4);
    vQueue.splice(at, 0, { w: item.w, relearn: true, hinted: false });
  }
  function paintVocabCard(body, autoSpeak) {
    subBackHook = function () { vocabAU().stop(); renderVocabHome(body); return true; };
    if (vIdx >= vQueue.length) {
      vocabAU().stop();
      body.innerHTML = '<div class="card" style="text-align:center;padding:28px 18px"><div class="row-title">这一组完成了</div><p class="view-note" style="text-align:center">共处理 ' + vQueue.length + ' 词 · 认识 ' + vSessionStats.known + ' · 提示后想起 ' + vSessionStats.fuzzy + ' · 需重记 ' + vSessionStats.unknown + '。</p></div>' +
        '<button class="btn-main" id="vocabAgain" type="button">再来一组</button>' +
        '<button class="btn-sub" id="vocabDone" type="button" style="width:100%;height:46px;margin-top:10px">回单词首页</button>';
      document.getElementById('vocabAgain').addEventListener('click', function () { startVocabSession(body, true); });
      document.getElementById('vocabDone').addEventListener('click', function () { renderVocabHome(body); });
      return;
    }
    var item = vQueue[vIdx];
    var w = item.w;
    var entry = vWordMap[w.toLowerCase()] || { w: w, m: '' };
    var starred = !!vState.star[w.toLowerCase()];
    var exs = vocabExamplesFor(entry);
    var au = vocabAU();

    if (vStage === 1 || vStage === 2) {
      var firstEx = exs[0] || null;
      var hintHtml = vStage === 2
        ? '<div class="vapp-hint-box"><div class="vapp-hint-kicker">💡 释义与语境提示</div>' +
          '<div class="vapp-hint-mean">' + esc(entry.m || '') + '</div>' +
          (firstEx ? '<div class="vapp-hint-sent"><span>' + au.highlightWord(firstEx.en, entry.w || w, firstEx.tok) + ' <small style="color:var(--ink3)">[' + esc(firstEx.src) + ']</small></span><button type="button" class="vapp-mini-spk" id="vHintSentSpk">🔊</button></div>' : '') +
          '</div>'
        : '';

      body.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;margin:0 0 8px"><span class="view-note" style="margin:0">第 ' + (vIdx + 1) + ' / ' + vQueue.length + ' · ' + (item.relearn ? '当组巩固' : (vState.rec[w.toLowerCase()] ? '复习' : '新词')) + '</span>' +
        '<span class="view-note" style="margin:0">认识 ' + vSessionStats.known + ' · 模糊 ' + vSessionStats.fuzzy + ' · 生词 ' + vSessionStats.unknown + '</span></div>' +
        '<div class="bar-track" style="margin:0 0 12px"><div class="bar-fill" style="width:' + Math.round(vIdx / vQueue.length * 100) + '%"></div></div>' +
        '<div class="flash-card vapp-prompt" id="flashCard">' +
          '<div class="vapp-top-acts"><button type="button" class="vapp-easy-btn" id="vEasyBtn">斩词</button>' +
          '<button class="flash-star' + (starred ? ' on' : '') + '" id="flashStar" type="button" style="position:static">' + (starred ? '★' : '☆') + '</button></div>' +
          '<div class="flash-word" style="margin-top:8px">' + esc(entry.w || w) + '</div>' +
          '<div class="vapp-phon-row">' +
            '<button type="button" class="vapp-phon-btn" data-vspk="us">美' + (entry.p ? ' /' + esc(entry.p) + '/' : '') + ' 🔊</button>' +
            '<button type="button" class="vapp-phon-btn" data-vspk="uk">英 🔊</button>' +
            (entry.z ? '<span class="vapp-tag">真题 ' + entry.z + '</span>' : '') +
          '</div>' +
          hintHtml +
        '</div>' +
        (vStage === 1
          ? '<div class="grade-btns">' +
              '<button class="grade-btn bad" data-vact="unknown" type="button">不认识</button>' +
              '<button class="grade-btn mid" data-vact="hint" type="button">提示一下</button>' +
              '<button class="grade-btn good" data-vact="known" type="button">认识</button>' +
            '</div>'
          : '<div class="grade-btns" style="grid-template-columns:1fr 1fr">' +
              '<button class="grade-btn bad" data-vact="unknown" type="button">还是不认识（看详情）</button>' +
              '<button class="grade-btn good" data-vact="recalled" type="button">想起来了（看详情）</button>' +
            '</div>');

      $$('[data-vspk]', body).forEach(function (b) {
        b.addEventListener('click', function (e) { e.stopPropagation(); speakAppWord(w, b.dataset.vspk); });
      });
      var hs = document.getElementById('vHintSentSpk');
      if (hs && firstEx) hs.addEventListener('click', function () { au.speakSentence(firstEx.en, { enabled: vState.tts !== false, accent: vState.accent || 'us' }); });
      document.getElementById('flashStar').addEventListener('click', function () {
        var k = w.toLowerCase();
        if (vState.star[k]) delete vState.star[k]; else vState.star[k] = 1;
        AtlasUser.save('vocab', vState).catch(function () {});
        paintVocabCard(body, false);
      });
      document.getElementById('vEasyBtn').addEventListener('click', function () {
        gradeVocab(w, 'easy');
        vSessionStats.known += 1;
        toast('已斩词（5级掌握）');
        vIdx++; vStage = 1;
        paintVocabCard(body, true);
      });
      $$('[data-vact]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          var act = b.dataset.vact;
          if (act === 'hint') {
            item.hinted = true;
            vStage = 2;
            paintVocabCard(body, false);
          } else if (act === 'known') {
            gradeVocab(w, 'known');
            vSessionStats.known += 1;
            vLastOutcome = 'known';
            vStage = 3;
            paintVocabCard(body, false);
          } else if (act === 'recalled') {
            gradeVocab(w, 'fuzzy');
            vSessionStats.fuzzy += 1;
            vLastOutcome = 'fuzzy';
            vStage = 3;
            paintVocabCard(body, false);
          } else if (act === 'unknown') {
            gradeVocab(w, 'unknown');
            vSessionStats.unknown += 1;
            vLastOutcome = 'unknown';
            scheduleVocabRelearn(item);
            vStage = 3;
            paintVocabCard(body, false);
          }
        });
      });
      if (autoSpeak) speakAppWord(w);
    } else {
      var posList = au.formatPosMeanings(entry.dm, entry.m);
      var forms = au.formatForms(entry.x);
      var tnotes = vTopicNotes[w.toLowerCase()] || [];
      var r = vState.rec[w.toLowerCase()];
      var lvl = (r && r.l) || 0;
      body.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;margin:0 0 8px"><span class="view-note" style="margin:0">第 ' + (vIdx + 1) + ' / ' + vQueue.length + ' · 掌握度 ' + lvl + '/5</span>' +
        '<button type="button" class="btn-sub" id="vDetailStar">' + (starred ? '★ 已收藏' : '☆ 生词本') + '</button></div>' +
        '<div class="bar-track" style="margin:0 0 12px"><div class="bar-fill" style="width:' + Math.round(vIdx / vQueue.length * 100) + '%"></div></div>' +
        '<div class="card vapp-det-card">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">' +
            '<div><div class="vapp-det-word">' + esc(entry.w || w) + '</div>' +
            '<div class="vapp-phon-row" style="justify-content:flex-start;margin:4px 0 0">' +
              '<button type="button" class="vapp-phon-btn" data-vspk="us">美' + (entry.p ? ' /' + esc(entry.p) + '/' : '') + ' 🔊</button>' +
              '<button type="button" class="vapp-phon-btn" data-vspk="uk">英 🔊</button>' +
            '</div></div>' +
            '<div style="display:flex;gap:6px">' +
              (vLastOutcome === 'known' ? '<button type="button" class="btn-sub" id="vUndoBtn">记错了</button>' : '') +
              '<button type="button" class="btn-sub" id="vEasyDetBtn">斩词</button>' +
            '</div>' +
          '</div>' +
          '<div class="vapp-sec"><div class="vapp-lbl">词义与词性</div>' +
          posList.map(function (p) { return '<div class="vapp-pos-row">' + (p.pos ? '<span class="vapp-pos">' + esc(p.pos) + '</span>' : '') + '<span>' + esc(p.text) + '</span></div>'; }).join('') +
          (entry.en ? '<div class="row-meta" style="margin-top:6px">EN: ' + esc(entry.en) + '</div>' : '') +
          (forms.length ? '<div class="vapp-forms">' + forms.map(function (f) { return '<span>' + esc(f.label) + '：<b>' + esc(f.value) + '</b></span>'; }).join('') + '</div>' : '') +
          '</div>' +
          '<div class="vapp-sec"><div class="vapp-lbl">真题例句与语境 (' + exs.length + ')</div>' +
          (exs.length
            ? exs.map(function (ex, idx) {
                return '<div class="vapp-ex-card"><div class="vapp-ex-top"><span>' + esc(ex.src) + '</span>' +
                  '<button type="button" class="vapp-mini-spk" data-vsidx="' + idx + '">🔊 朗读</button></div>' +
                  '<p class="vapp-ex-en">' + au.highlightWord(ex.en, entry.w || w, ex.tok) + '</p>' +
                  (ex.cn ? '<p class="vapp-ex-cn">' + esc(ex.cn) + '</p>' : '') +
                '</div>';
              }).join('')
            : '<div class="vapp-ex-card"><p class="vapp-ex-en">' + (entry.en ? esc(entry.en) : '大纲核心词汇，建议结合词根词缀及真题语境记忆。') + '</p><p class="vapp-ex-cn">' + esc(entry.m || '') + '</p></div>') +
          '</div>' +
          ((entry.n || tnotes.length)
            ? '<div class="vapp-sec"><div class="vapp-lbl">考研专题要点</div><div class="vapp-topic-box">' +
              (entry.n ? '<div><b>要点：</b>' + esc(entry.n) + '</div>' : '') +
              tnotes.map(function (tn) { return '<div><b>' + esc(tn.group) + '：</b>' + esc(tn.note) + '</div>'; }).join('') +
              '</div></div>'
            : '') +
          '<div class="vapp-sec"><div class="vapp-lbl">我的助记</div><div style="display:flex;gap:6px">' +
            '<input class="f-input" id="vAppNoteInp" placeholder="记下联想或易混对比…" value="' + esc((vState.notes && vState.notes[w.toLowerCase()]) || '') + '" style="margin:0;flex:1">' +
            '<button type="button" class="btn-sub" id="vAppNoteSave">保存</button>' +
          '</div></div>' +
        '</div>' +
        '<button class="btn-main" id="vNextWordBtn" type="button" style="margin-top:12px">下一个 →</button>';

      $$('[data-vspk]', body).forEach(function (b) { b.addEventListener('click', function () { speakAppWord(w, b.dataset.vspk); }); });
      $$('[data-vsidx]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          var ex = exs[Number(b.dataset.vsidx)];
          if (ex) au.speakSentence(ex.en, { enabled: vState.tts !== false, accent: vState.accent || 'us' });
        });
      });
      document.getElementById('vDetailStar').addEventListener('click', function () {
        var k = w.toLowerCase();
        if (vState.star[k]) delete vState.star[k]; else vState.star[k] = 1;
        AtlasUser.save('vocab', vState).catch(function () {});
        paintVocabCard(body, false);
      });
      var ub = document.getElementById('vUndoBtn');
      if (ub) ub.addEventListener('click', function () {
        var k = w.toLowerCase();
        var rec = vState.rec[k];
        if (rec) { rec.l = 0; rec.w = (rec.w || 0) + 1; rec.d = Date.now(); AtlasUser.save('vocab', vState).catch(function () {}); }
        if (vSessionStats.known > 0) vSessionStats.known -= 1;
        vSessionStats.unknown += 1;
        scheduleVocabRelearn(item);
        toast('已改为需巩固，本组稍后重现');
        vIdx++; vStage = 1;
        paintVocabCard(body, true);
      });
      document.getElementById('vEasyDetBtn').addEventListener('click', function () {
        gradeVocab(w, 'easy');
        toast('已斩词（5级掌握）');
        vIdx++; vStage = 1;
        paintVocabCard(body, true);
      });
      document.getElementById('vAppNoteSave').addEventListener('click', function () {
        if (!vState.notes) vState.notes = {};
        vState.notes[w.toLowerCase()] = document.getElementById('vAppNoteInp').value.trim();
        AtlasUser.save('vocab', vState).then(function () { toast('笔记已保存'); }).catch(function () {});
      });
      document.getElementById('vNextWordBtn').addEventListener('click', function () {
        vIdx++; vStage = 1;
        paintVocabCard(body, true);
      });
    }
  }
  function gradeVocab(word, level) {
    var k = word.toLowerCase();
    var isNew = !vState.rec[k];
    var r = vState.rec[k] || { l: 0, d: 0, seen: 0, ok: 0, w: 0 };
    r.seen = (r.seen || 0) + 1;
    if (level === 'easy') { r.ok = (r.ok || 0) + 1; r.l = 5; }
    else if (level === 'known') { r.ok = (r.ok || 0) + 1; r.l = Math.min(5, (r.l || 0) + 1); }
    else if (level === 'fuzzy') { r.l = Math.max(1, r.l || 0); }
    else { r.l = 0; r.w = (r.w || 0) + 1; }
    var days = [0, 1, 2, 4, 7, 15][r.l] || 15;
    r.d = Date.now() + days * 86400000;
    vState.rec[k] = r;
    vState.days[todayKey()] = (vState.days[todayKey()] || 0) + 1;
    if (!vState.dayLog) vState.dayLog = {};
    var dl = vState.dayLog[todayKey()] || { new: 0, review: 0 };
    if (isNew) dl.new += 1; else dl.review += 1;
    vState.dayLog[todayKey()] = dl;
    state.vocabState = vState;
    AtlasUser.save('vocab', vState).catch(function (e) { toast('同步失败：' + e.message); });
  }

  /* ---------- 错题本（App 内） ---------- */
  var wbCache = null;
  /* 移出错题本：与网页版错题本、App「重置这套」同一口径——手动标记摘除、错次清零（做过/对题统计保留）、艾宾浩斯排期删除 */
  async function removeWrongInApp(id, body, filter) {
    if (wbCache && wbCache.marks && wbCache.marks.wb[id] && window.AtlasMarks) {
      try { await AtlasMarks.toggle('wb', id); } catch (e) {}
      delete wbCache.marks.wb[id];
    }
    try {
      var st = await AtlasUser.load('practice', { rec: {} });
      if (st && st.rec && st.rec[id] && st.rec[id].wrong > 0) { st.rec[id].wrong = 0; await AtlasUser.save('practice', st); state.practiceRec = st.rec; }
    } catch (e) {}
    try {
      var rv = await AtlasUser.load('review', { sched: {} });
      if (rv && rv.sched && rv.sched[id]) { delete rv.sched[id]; await AtlasUser.save('review', rv); }
    } catch (e) {}
    toast('已移出错题本');
    renderWrongbook(body, filter);
  }
  subRenderers.wrongbook = { title: '错题本', render: function (body) { renderWrongbook(body, 'all'); } };
  function renderWrongbook(body, filter) {
    var marksP = window.AtlasMarks ? window.AtlasMarks.load() : Promise.resolve({ fav: {}, wb: {} });
    /* 先拿到做题记录与收藏标记，再按涉及的科目按需加载题库分片（原先无条件全量加载约 15MB）；
       loadForIds 对推断不出或缺题的情况回退全量，最终题目映射与全量加载一致。 */
    var load = wbCache ? Promise.resolve(wbCache) : Promise.all([
      AtlasUser.json('/api/personal/questions').catch(function () { return { questions: [] }; }),
      AtlasUser.load('practice', { rec: {} }),
      marksP
    ]).then(function (res) {
      state.practiceRec = (res[1] && res[1].rec) || state.practiceRec || {};
      var marks = res[2] || { fav: {}, wb: {} };
      var needIds = [];
      Object.keys(state.practiceRec).forEach(function (id) { var r = state.practiceRec[id]; if (r && r.wrong > 0) needIds.push(id); });
      Object.keys(marks.wb || {}).forEach(function (id) { needIds.push(id); });
      Object.keys(marks.fav || {}).forEach(function (id) { needIds.push(id); });
      var loadQ = (window.AtlasQuestions && window.AtlasQuestions.loadForIds)
        ? window.AtlasQuestions.loadForIds(needIds)
        : AtlasQuestions.load('all');
      return loadQ.then(function () {
        var map = {};
        (window.QUESTIONS.items || []).forEach(function (q) { map[q.id] = q; });
        ((res[0] && res[0].questions) || []).forEach(function (q) { if (q && q.id) map[q.id] = q; });
        wbCache = { map: map, marks: marks };
        return wbCache;
      });
    });
    body.innerHTML = '<div class="sub-loading">正在整理错题…</div>';
    load.then(function (data) {
      if (subCurrent !== 'wrongbook') return;
      var rows = Object.keys(state.practiceRec).filter(function (id) {
        var r = state.practiceRec[id]; return r && r.wrong > 0 && data.map[id];
      }).map(function (id) { return { q: data.map[id], r: state.practiceRec[id] }; });
      Object.keys((data.marks && data.marks.wb) || {}).forEach(function (id) {
        if (data.map[id] && !rows.some(function (x) { return x.q.id === id; })) {
          rows.push({ q: data.map[id], r: { wrong: 0, seen: 0, manual: true, last: data.marks.wb[id] } });
        }
      });
      rows.sort(function (a, b) { return (b.r.wrong - a.r.wrong) || ((b.r.last || 0) - (a.r.last || 0)); });
      var favRows = Object.keys((data.marks && data.marks.fav) || {}).filter(function (id) { return data.map[id]; })
        .map(function (id) { return data.map[id]; });
      var subjects = [];
      rows.forEach(function (x) { if (subjects.indexOf(x.q.subject) < 0) subjects.push(x.q.subject); });
      var shown = filter === 'all' ? rows : rows.filter(function (x) { return x.q.subject === filter; });
      var chips = '<div class="filter-chips"><button type="button" class="f-chip' + (filter === 'all' ? ' on' : '') + '" data-wf="all">全部 ' + rows.length + '</button>' +
        subjects.map(function (sid) {
          var n = rows.filter(function (x) { return x.q.subject === sid; }).length;
          return '<button type="button" class="f-chip' + (filter === sid ? ' on' : '') + '" data-wf="' + esc(sid) + '">' + esc(SUBJECT_NAMES[sid] || sid) + ' ' + n + '</button>';
        }).join('') + '</div>';
      body.innerHTML = chips +
        '<a class="btn-main" href="practice.html?review=1&amp;app=1" style="margin-bottom:10px">开始今日复盘（到期错题）</a>' +
        '<a class="btn-main" href="practice.html?wrongbook=1&amp;app=1" style="margin-bottom:12px">刷错题本（全部重练）</a>' +
        '<div class="card">' + (shown.length ? shown.map(function (x, i) {
          var q = x.q;
          return '<div class="list-row"><div class="row-title">' + esc(snippet(q.text, 110)) + '</div>' +
            '<div class="row-meta">' + esc(SUBJECT_NAMES[q.subject] || q.subject || '') + (q.kpName ? ' · ' + esc(q.kpName) : '') + (x.r.manual ? ' · 手动加入错题本' : ' · 错 ' + x.r.wrong + ' 次 · 做过 ' + (x.r.seen || 0) + ' 次') + '</div>' +
            '<div class="row-actions"><button type="button" class="btn-sub" data-wrong-toggle="' + i + '">看答案与解析</button> <button type="button" class="btn-sub" data-wrong-remove="' + esc(q.id) + '">移出错题本</button></div>' +
            '<div class="wrong-detail" id="wd-' + i + '" hidden><b>参考答案：</b>' + fmtApp(q.answer || '暂无') +
            ((q.steps && q.steps.length) ? '<ol>' + q.steps.map(function (st) { return '<li>' + fmtApp(st) + '</li>'; }).join('') + '</ol>' : '') + '</div></div>';
        }).join('') : '<div class="today-empty">这个分类下暂无错题。</div>') + '</div>';
      $$('[data-wf]', body).forEach(function (b) { b.addEventListener('click', function () { renderWrongbook(body, b.dataset.wf); }); });
      $$('[data-wrong-toggle]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          var d = document.getElementById('wd-' + b.dataset.wrongToggle);
          if (d) { d.hidden = !d.hidden; if (!d.hidden) gMath(d); }
        });
      });
      $$('[data-wrong-remove]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          if (!b.dataset.armed) {
            b.dataset.armed = '1';
            var old = b.textContent;
            b.textContent = '确认移出？';
            setTimeout(function () { if (b.isConnected && b.dataset.armed) { delete b.dataset.armed; b.textContent = old; } }, 2600);
            return;
          }
          removeWrongInApp(b.dataset.wrongRemove, body, filter);
        });
      });
      if (favRows.length) {
        var favCard = document.createElement('div');
        favCard.className = 'card';
        favCard.style.marginTop = '12px';
        favCard.innerHTML = '<div class="row-title" style="margin-bottom:8px">我的收藏 · ' + favRows.length + ' 题</div>' + favRows.map(function (q, i) {
          return '<div class="list-row"><div class="row-title">' + esc(snippet(q.text, 110)) + '</div>' +
            '<div class="row-meta">' + esc(SUBJECT_NAMES[q.subject] || q.subject || '') + (q.kpName ? ' · ' + esc(q.kpName) : '') + '</div>' +
            '<div class="row-actions"><button type="button" class="btn-sub" data-fav-toggle="' + i + '">看答案与解析</button> <button type="button" class="btn-sub" data-mark-fav="' + q.id + '">★ 已收藏</button></div>' +
            '<div class="wrong-detail" id="fd-' + i + '" hidden><b>参考答案：</b>' + fmtApp(q.answer || '暂无') +
            ((q.steps && q.steps.length) ? '<ol>' + q.steps.map(function (st) { return '<li>' + fmtApp(st) + '</li>'; }).join('') + '</ol>' : '') + '</div></div>';
        }).join('');
        body.appendChild(favCard);
        $$('[data-fav-toggle]', favCard).forEach(function (b) {
          b.addEventListener('click', function () {
            var d = document.getElementById('fd-' + b.dataset.favToggle);
            if (d) { d.hidden = !d.hidden; if (!d.hidden) gMath(d); }
          });
        });
        if (window.AtlasMarks) window.AtlasMarks.wire(favCard);
      }
    }).catch(function (e) { body.innerHTML = '<div class="sub-loading">错题加载失败：' + esc(e.message || '') + '</div>'; });
  }


  /* ---------- 资料库（App 内） ---------- */
  subRenderers.library = { title: '资料库', render: function (body) { renderLibrary(body); } };
  function subjectLabelOf(sid, customs) {
    if (SUBJECT_NAMES[sid]) return SUBJECT_NAMES[sid];
    var c = (customs || []).filter(function (x) { return x.id === sid; })[0];
    return c ? c.name : (sid || '未分类');
  }
  function renderLibrary(body) {
    body.innerHTML = '<div class="sub-loading">正在加载资料库…</div>';
    Promise.all([
      AtlasUser.json('/api/library'),
      AtlasUser.json('/api/personal/questions').catch(function () { return { questions: [] }; }),
      AtlasUser.json('/api/subjects').catch(function () { return { subjects: [] }; })
    ]).then(function (res) {
      if (subCurrent !== 'library') return;
      var files = (res[0] && res[0].files) || [];
      var questions = (res[1] && res[1].questions) || [];
      var customs = (res[2] && res[2].subjects) || [];
      var opts = SUBJECT_ORDER.map(function (sid) { return '<option value="' + sid + '">' + SUBJECT_NAMES[sid] + '</option>'; }).join('') +
        customs.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>'; }).join('');
      var html = '<div class="card"><div class="row-title">上传资料</div>' +
        '<label class="f-label">选择文件（PDF / 图片 / 文本，≤20 MiB）</label>' +
        '<input class="f-input" type="file" id="libFile">' +
        '<label class="f-label">科目</label><select class="f-select" id="libSubject">' + opts + '</select>' +
        '<button class="btn-sub" id="libAddSubject" type="button" style="margin-top:8px">＋ 新增科目</button>' +
        '<label class="f-label">分类（可选，如「真题」「讲义」）</label><input class="f-input" id="libCat" maxlength="30" placeholder="可不填">' +
        '<button class="btn-main" id="libUpload" type="button" style="margin-top:14px">上传</button>' +
        '<p class="view-note">上传后可直接在 App 内预览原文件、AI 抽题并导入个人题库；抽出的题目会自动同步到网页版与刷题里。</p></div>';
      html += '<h2 class="sec-title">我的资料（' + files.length + '）</h2><div class="card">' + (files.length ? files.map(function (f) {
        var meta = [subjectLabelOf(f.subject, customs), f.category || '', (f.size / 1048576).toFixed(2) + ' MiB', f.status || ''].filter(Boolean).join(' · ');
        return '<div class="list-row"><div class="row-title">' + esc(f.name) + '</div><div class="row-meta">' + esc(meta) + '</div>' +
          '<div class="row-actions"><button type="button" class="btn-sub" data-lib-view="' + esc(f.id) + '" data-lib-name="' + esc(f.name) + '">App 内查看</button>' +
          '<button type="button" class="btn-sub" data-lib-extract="' + esc(f.id) + '" data-lib-name="' + esc(f.name) + '">AI 抽题导入</button>' +
          '<button type="button" class="btn-sub danger" data-lib-del="' + esc(f.id) + '" data-lib-name="' + esc(f.name) + '">删除</button></div></div>';
      }).join('') : '<div class="today-empty">还没有资料，上传第一份吧。</div>') + '</div>';
      html += '<h2 class="sec-title">个人题库（' + questions.length + ' 道）</h2><div class="card">' + (questions.length ? questions.slice(0, 60).map(function (q) {
        return '<div class="list-row"><div class="row-title" style="font-weight:500">' + esc(snippet(q.text, 90)) + '</div>' +
          '<div class="row-meta">' + esc(subjectLabelOf(q.subject, customs)) + (q.kpName ? ' · ' + esc(q.kpName) : '') + '</div>' +
          '<div class="row-actions"><button type="button" class="btn-sub danger" data-q-del="' + esc(q.draftId || String(q.id || '').replace(/^personal-/, '')) + '">删除这道题</button></div></div>';
      }).join('') + (questions.length > 60 ? '<p class="view-note">仅显示前 60 道，全部题目在刷题时可用。</p>' : '') : '<div class="today-empty">个人题库还是空的，抽题导入后会出现在这里。</div>') + '</div>';
      body.innerHTML = html;
      document.getElementById('libAddSubject').addEventListener('click', function () {
        showForm({ title: '新增科目', okText: '添加', fields: [
          { id: 'name', label: '科目名称（1–30 字）', value: '', placeholder: '如：材料科学基础、808 自命题', maxlength: 30 }
        ] }).then(function (v) {
          if (!v || !v.name) return;
          AtlasUser.json('/api/subjects', 'POST', { name: v.name }).then(function (r) {
            if (r && r.subject) {
              var sel = document.getElementById('libSubject');
              var o = document.createElement('option');
              o.value = r.subject.id; o.textContent = r.subject.name;
              sel.appendChild(o); sel.value = r.subject.id;
              customs.push(r.subject);
              toast('已添加并选中「' + r.subject.name + '」');
            }
          }).catch(function (e) { toast('添加失败：' + e.message); });
        });
      });
      document.getElementById('libUpload').addEventListener('click', function () {
        var fi = document.getElementById('libFile');
        var file = fi.files && fi.files[0];
        if (!file) { toast('先选择一个文件'); return; }
        if (file.size > 20 * 1024 * 1024) { toast('这个文件有 ' + (file.size / 1048576).toFixed(1) + ' MiB，超过 20 MiB 上限，请压缩或拆分后再传'); return; }
        var btn = this;
        btn.disabled = true; btn.textContent = '上传中…';
        var fd = new FormData();
        fd.append('file', file);
        fd.append('subject', document.getElementById('libSubject').value);
        fd.append('category', document.getElementById('libCat').value.trim());
        fetch('/api/library', { method: 'POST', credentials: 'include', body: fd }).then(function (r) { return r.json(); }).then(function (j) {
          if (!j || j.ok === false) throw new Error((j && j.error) || '上传失败');
          toast('上传完成');
          renderLibrary(body);
        }).catch(function (e) { toast(e instanceof TypeError ? '上传中断，没有连上服务器：换个稳定的网络重试，扫描版 PDF 较大时先压到 10 MiB 以内' : '上传失败：' + e.message); btn.disabled = false; btn.textContent = '上传'; });
      });
      $$('[data-lib-view]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          var fid = b.dataset.libView, fname = b.dataset.libName || '原文件';
          var url = '/api/library/' + encodeURIComponent(fid);
          if (/\.(png|jpe?g|webp|gif)$/i.test(fname)) {
            openLightboxApp([{ src: url, title: fname }], 0);
            return;
          }
          subBackHook = function () { renderLibrary(body); return true; };
          body.innerHTML = '<div class="sub-loading">正在加载原文件…</div>';
          fetch(url, { credentials: 'include' }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            var ct = (r.headers.get('Content-Type') || '').toLowerCase();
            if (ct.indexOf('image/') >= 0) {
              return r.blob().then(function (blob) {
                var objUrl = URL.createObjectURL(blob);
                renderLibrary(body);
                openLightboxApp([{ src: objUrl, title: fname }], 0);
              });
            }
            if (ct.indexOf('pdf') >= 0 || /\.pdf$/i.test(fname)) {
              body.innerHTML = '<div class="card"><div class="row-title">' + esc(fname) + '</div></div><iframe class="lib-frame" src="' + esc(url) + '"></iframe>';
              return;
            }
            return r.text().then(function (txt) {
              body.innerHTML = '<div class="card"><div class="row-title">' + esc(fname) + '</div></div><pre class="lib-pre">' + esc(txt) + '</pre>';
            });
          }).catch(function (e) { body.innerHTML = '<div class="sub-loading">原文件加载失败：' + esc(e.message || '') + '</div>'; });
        });
      });
      $$('[data-lib-extract]', body).forEach(function (b) {
        b.addEventListener('click', function () { openAppExtract(body, b.dataset.libExtract, b.dataset.libName || '资料'); });
      });
      $$('[data-lib-del]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          showConfirm({ title: '删除资料？', text: '删除「' + b.dataset.libName + '」？它抽出的草稿和已导入的题目会一并删除，无法恢复。', okText: '删除', danger: true }).then(function (ok) {
            if (!ok) return;
            AtlasUser.json('/api/library/' + encodeURIComponent(b.dataset.libDel), 'DELETE').then(function (out) {
              toast('已删除' + (out && out.questions ? '，连同 ' + out.questions + ' 道已导入题目' : ''));
              wbCache = null;
              renderLibrary(body);
            }).catch(function (e) { toast('删除失败：' + e.message); });
          });
        });
      });
      $$('[data-q-del]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          showConfirm({ title: '删除这道题？', text: '把这道题从个人题库删除？', okText: '删除', danger: true }).then(function (ok) {
            if (!ok) return;
            AtlasUser.json('/api/personal/questions', 'DELETE', { draftId: b.dataset.qDel }).then(function () {
              toast('已从个人题库删除');
              wbCache = null;
              renderLibrary(body);
            }).catch(function (e) { toast('删除失败：' + e.message); });
          });
        });
      });
    }).catch(function (e) { body.innerHTML = '<div class="sub-loading">资料库加载失败：' + esc(e.message || '') + '</div>'; });
  }
  function openAppExtract(body, fileId, fileName) {
    subBackHook = function () { renderLibrary(body); return true; };
    body.innerHTML = '<div class="card"><div class="row-title">AI 抽题导入 · ' + esc(fileName) + '</div>' +
      '<p class="view-note" style="margin:6px 0 8px">支持图片、文本和 PDF；抽出后可在下方勾选直接导入个人题库。</p>' +
      '<label class="f-label">页码范围（PDF 可填如 1-4 或留空抽前 4 页）</label>' +
      '<input class="f-input" id="libExPages" placeholder="1-4">' +
      '<button type="button" class="btn-main" id="libExRun" style="margin-top:12px">开始 AI 抽题</button>' +
      '<p class="view-note" id="libExStatus"></p></div>' +
      '<h2 class="sec-title">待导入草稿</h2><div id="libDrafts"><div class="sub-loading">正在读取草稿…</div></div>';
    function paintDrafts() {
      var box = document.getElementById('libDrafts');
      if (!box) return;
      AtlasUser.json('/api/drafts').then(function (out) {
        var list = (out && out.items) || [];
        var fresh = list.filter(function (d) { return !d.imported; });
        if (!list.length) { box.innerHTML = '<div class="card"><div class="today-empty">还没有草稿，点击上方「开始 AI 抽题」即可提取。</div></div>'; return; }
        box.innerHTML = (fresh.length ? '<button type="button" class="btn-main" id="libImportAll" style="margin-bottom:10px">一键导入全部未入库草稿（' + fresh.length + ' 道）</button>' : '') +
          '<div class="card">' + list.slice(0, 50).map(function (d) {
            return '<div class="list-row"><div class="row-title">' + esc(snippet(d.text, 90)) + '</div>' +
              '<div class="row-meta">' + esc(d.kind || '未分类') + (d.kpName ? ' · ' + esc(d.kpName) : '') + (d.imported ? ' · 已入库' : ' · 待导入') + '</div>' +
              '<div class="row-actions">' +
                (!d.imported ? '<button type="button" class="btn-sub" data-dr-imp="' + esc(d.draftId) + '" data-dr-file="' + esc(d.fileId) + '">导入题库</button>' : '') +
                '<button type="button" class="btn-sub danger" data-dr-del="' + esc(d.draftId) + '" data-dr-file="' + esc(d.fileId) + '">删草稿</button></div></div>';
          }).join('') + '</div>';
        var impAll = document.getElementById('libImportAll');
        if (impAll) impAll.addEventListener('click', async function () {
          impAll.disabled = true; impAll.textContent = '导入中…';
          var byFile = {};
          fresh.forEach(function (d) { (byFile[d.fileId] = byFile[d.fileId] || []).push(d); });
          var imported = 0;
          for (var fid in byFile) {
            try {
              var out2 = await AtlasUser.json('/api/library/' + encodeURIComponent(fid) + '/import', 'POST', { items: byFile[fid] });
              imported += out2.imported || 0;
            } catch (e) {}
          }
          toast('已导入 ' + imported + ' 道题目');
          wbCache = null;
          paintDrafts();
        });
        $$('[data-dr-imp]', box).forEach(function (b) {
          b.addEventListener('click', function () {
            var item = list.filter(function (x) { return x.draftId === b.dataset.drImp; })[0];
            if (!item) return;
            b.disabled = true; b.textContent = '导入中…';
            AtlasUser.json('/api/library/' + encodeURIComponent(b.dataset.drFile) + '/import', 'POST', { items: [item] }).then(function (out2) {
              toast('已导入 ' + (out2.imported || 0) + ' 道');
              wbCache = null;
              paintDrafts();
            }).catch(function (e) { toast('导入失败：' + e.message); b.disabled = false; b.textContent = '导入题库'; });
          });
        });
        $$('[data-dr-del]', box).forEach(function (b) {
          b.addEventListener('click', function () {
            AtlasUser.json('/api/library/' + encodeURIComponent(b.dataset.drFile) + '/extract', 'DELETE', { draftId: b.dataset.drDel }).then(function () {
              toast('已删草稿'); paintDrafts();
            }).catch(function (e) { toast('删除失败：' + e.message); });
          });
        });
      }).catch(function (e) { box.innerHTML = '<div class="sub-loading">草稿加载失败：' + esc(e.message || '') + '</div>'; });
    }
    paintDrafts();
    document.getElementById('libExRun').addEventListener('click', async function () {
      var btn = this, st = document.getElementById('libExStatus');
      btn.disabled = true; btn.textContent = '准备文件中…';
      if (st) st.textContent = '正在读取原文件…';
      try {
        var r = await fetch('/api/library/' + encodeURIComponent(fileId), { credentials: 'include' });
        if (!r.ok) throw new Error('原文件读取失败（HTTP ' + r.status + '）');
        var blob = await r.blob();
        var nameLow = String(fileName || '').toLowerCase();
        var payloads = [];
        if (blob.type.indexOf('image/') >= 0 || /\.(png|jpe?g|webp)$/i.test(nameLow)) {
          var bmp = await createImageBitmap(blob);
          var sc = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
          var cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(bmp.width * sc)); cv.height = Math.max(1, Math.round(bmp.height * sc));
          cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
          bmp.close();
          payloads.push({ page: 1, text: '', image: cv.toDataURL('image/jpeg', 0.8) });
        } else if (blob.type === 'application/pdf' || /\.pdf$/i.test(nameLow)) {
          var pdfjs = await import('./assets/pdfjs/pdf.mjs');
          pdfjs.GlobalWorkerOptions.workerSrc = './assets/pdfjs/pdf.worker.mjs';
          var pdf = await pdfjs.getDocument({ data: await blob.arrayBuffer(), cMapUrl: './assets/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: './assets/pdfjs/standard_fonts/' }).promise;
          var rawRng = (document.getElementById('libExPages').value || '1-4').trim();
          var m = rawRng.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
          var a = m ? Math.max(1, Number(m[1])) : 1;
          var b = m ? Math.min(pdf.numPages, Number(m[2] || m[1])) : Math.min(pdf.numPages, 4);
          for (var n = a; n <= b; n++) {
            if (st) st.textContent = '正在准备 PDF 第 ' + n + ' / ' + b + ' 页…';
            var page = await pdf.getPage(n), content = await page.getTextContent();
            var txt = content.items.map(function (x) { return x.str || ''; }).join(' ').trim();
            if (txt.length >= 20) payloads.push({ page: n, text: txt });
            else {
              var vp = page.getViewport({ scale: 1.4 }), cv2 = document.createElement('canvas');
              cv2.width = Math.ceil(vp.width); cv2.height = Math.ceil(vp.height);
              await page.render({ canvasContext: cv2.getContext('2d'), viewport: vp }).promise;
              payloads.push({ page: n, text: txt, image: cv2.toDataURL('image/jpeg', 0.8) });
            }
          }
        } else {
          var t = await blob.text();
          (t.length > 100000 ? t.match(/[\s\S]{1,100000}/g) : [t]).forEach(function (chunk, idx) {
            payloads.push({ page: idx + 1, text: chunk });
          });
        }
        var got = 0;
        for (var i = 0; i < payloads.length; i += 4) {
          var slice = payloads.slice(i, i + 4);
          if (st) st.textContent = 'AI 正在识别第 ' + slice[0].page + '–' + slice[slice.length - 1].page + ' 页…';
          var res = await AtlasUser.json('/api/library/' + encodeURIComponent(fileId) + '/extract', 'POST', { pages: slice });
          got += (res.items || []).length;
        }
        if (st) st.textContent = '提取完成，新增 ' + got + ' 道草稿。';
        toast('提取完成：' + got + ' 道草稿');
        paintDrafts();
      } catch (e) {
        if (st) st.textContent = '提取中断：' + (e.message || '');
        toast('提取失败：' + (e.message || ''));
      } finally {
        btn.disabled = false; btn.textContent = '开始 AI 抽题';
      }
    });
  }

  /* ---------- 社区（App 内） ---------- */
  var cmState = { shares: [], myFiles: [], q: '', subject: '', posts: [], openPost: '', postComments: {}, replyTo: null, postSubject: '' };
  subRenderers.community = { title: '社区', render: function (body) { renderCommunity(body); } };
  subRenderers.inbox = { title: '消息通知', render: function (body) { renderInbox(body); } };
  function refreshInboxBadge() {
    var badge = document.getElementById('inboxBadge');
    if (!badge || !window.AtlasGradeBg) return;
    window.AtlasGradeBg.inbox().then(function (list) {
      var n = list.filter(function (m) { return !m.read; }).length;
      badge.hidden = !n;
      badge.textContent = n > 99 ? '99+' : String(n);
    }).catch(function () {});
  }
  function renderInbox(body) {
    body.innerHTML = '<div class="sub-loading">正在加载消息…</div>';
    if (!window.AtlasGradeBg) { body.innerHTML = '<div class="sub-loading">消息功能不可用。</div>'; return; }
    window.AtlasGradeBg.inbox().then(function (list) {
      if (subCurrent !== 'inbox') return;
      body.innerHTML = list.length ? list.map(function (m) {
        return '<div class="card"><div class="row-title">' + (m.kind === 'grade' ? '批改完成' : '消息') + (m.read ? '' : ' <span class="inbox-dot">新</span>') + '</div>' +
          '<div class="row-meta">' + esc(m.title || '') + ' · ' + esc(window.AtlasGradeBg.relTime(m.at || Date.now())) + '</div>' +
          (m.attemptId ? '<div class="row-actions"><button type="button" class="btn-sub" data-inbox-open="' + esc(m.attemptId) + '">看这套的解析</button></div>' : '') + '</div>';
      }).join('') : '<div class="card"><div class="today-empty">还没有消息。交卷后批改完成会在这里提醒你。</div></div>';
      $$('[data-inbox-open]', body).forEach(function (b) {
        b.addEventListener('click', function () { attemptDetailId = b.dataset.inboxOpen; openSub('attemptDetail'); });
      });
      window.AtlasGradeBg.markAllRead().then(function () { refreshInboxBadge(); });
    }).catch(function () { body.innerHTML = '<div class="sub-loading">消息加载失败。</div>'; });
  }
  function cmApi(method, bodyObj, query) { return AtlasUser.json('/api/community' + (query || ''), method, bodyObj); }
  function cmAvatar(uid, at, name, size) {
    if (at) return '<img class="cm-avatar" src="/api/profile/avatar?uid=' + encodeURIComponent(uid) + '&v=' + at + '" style="width:' + size + 'px;height:' + size + 'px" alt="">';
    return '<span class="cm-avatar cm-avatar-fb" style="width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.42) + 'px">' + esc(String(name || '同').slice(0, 1)) + '</span>';
  }
  function cmDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return isNaN(d) ? '' : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function cmCardHtml(x) {
    var meta = [SUBJECT_NAMES[x.subject] || x.subject || '', x.questions ? x.questions + ' 道题' : '暂无题目', '已被导入 ' + (x.imports || 0) + ' 次', cmDate(x.createdAt)].filter(Boolean).join(' · ');
    var side = x.mine ? '<span class="tag-chip">我的分享</span>' : (x.imported ? '<span class="tag-chip">已导入</span>' : '<button type="button" class="btn-sub" data-cm-import="' + esc(x.id) + '">导入到我的账号</button>');
    return '<article class="cm-card" data-cm-card="' + esc(x.id) + '">' +
      '<div class="cm-head">' + cmAvatar(x.ownerUid, x.ownerAvatarAt, x.owner, 36) +
      '<div class="cm-owner"><b>' + esc(x.owner || '同学') + '</b>' + (x.ownerMotto ? '<span>「' + esc(x.ownerMotto) + '」</span>' : '') + '</div>' +
      '<div>' + side + '</div></div>' +
      '<h3 class="cm-title">' + esc(x.title || '') + '</h3>' +
      (x.note ? '<p class="cm-note">' + esc(x.note) + '</p>' : '') +
      '<div class="row-meta">' + esc(meta) + '</div>' +
      '<div class="cm-actions">' +
      '<button type="button" class="cm-act' + (x.liked ? ' on' : '') + '" data-cm-like="' + esc(x.id) + '">' + (x.liked ? '♥' : '♡') + ' <span>' + (x.likeCount || 0) + '</span></button>' +
      '<button type="button" class="cm-act" data-cm-comments="' + esc(x.id) + '">评论 <span>' + (x.commentCount || 0) + '</span></button>' +
      '</div>' +
      '<div class="cm-comments" data-cm-zone="' + esc(x.id) + '" hidden>' +
      '<div data-cm-list><p class="row-meta">正在加载评论…</p></div>' +
      '<form class="cm-form" data-cm-form="' + esc(x.id) + '"><input maxlength="300" placeholder="写一句鼓励或提问…" autocomplete="off"><button class="btn-sub" type="submit">发送</button></form>' +
      '</div></article>';
  }
  function fmtRel(iso) {
    var t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    var d = Date.now() - t;
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
    if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
    if (d < 604800000) return Math.floor(d / 86400000) + ' 天前';
    var dt = new Date(t);
    return (dt.getMonth() + 1) + '月' + dt.getDate() + '日';
  }
  function avatarHtml2(uid, avatarAt, name) {
    if (avatarAt) return '<img class="post-ava" src="/api/profile/avatar?uid=' + encodeURIComponent(uid) + '" alt="">';
    return '<span class="post-ava post-ava-txt">' + esc(String(name || '同').slice(0, 1)) + '</span>';
  }
  function cmPostHtml(p) {
    var open = cmState.openPost === p.id;
    var comments = cmState.postComments[p.id];
    return '<div class="card post-card"><div class="post-head">' + avatarHtml2(p.authorUid, p.authorAvatarAt, p.author) +
      '<div class="post-who"><b>' + esc(p.author) + '</b><span>' + esc(fmtRel(p.createdAt)) + (p.subject ? ' · ' + esc(SUBJECT_NAMES[p.subject] || p.subject) : '') + '</span></div>' +
      (p.mine ? '<button type="button" class="btn-sub danger" data-post-del="' + esc(p.id) + '">删除</button>' : '') + '</div>' +
      '<p class="post-text">' + linkify(esc(p.text)) + '</p>' +
      '<div class="post-actions">' +
      '<button type="button" class="post-act' + (p.liked ? ' on' : '') + '" data-post-like="' + esc(p.id) + '">' + (p.liked ? '♥' : '♡') + ' ' + (p.likeCount || 0) + '</button>' +
      '<button type="button" class="post-act" data-post-toggle="' + esc(p.id) + '">评论 ' + (p.commentCount || 0) + '</button></div>' +
      (open ? '<div class="post-comments">' +
        (comments == null ? '<div class="sub-loading">加载评论…</div>' : (comments.length ? comments.map(function (c) { return cmCommentHtml(p, c); }).join('') : '<div class="today-empty">还没有评论。</div>')) +
        (cmState.replyTo && cmState.replyTo.postId === p.id ? '<div class="reply-hint">回复 @' + esc(cmState.replyTo.author) + ' <button type="button" data-reply-cancel>取消</button></div>' : '') +
        '<div class="comment-row"><input class="f-input" data-post-input="' + esc(p.id) + '" maxlength="300" placeholder="' + (cmState.replyTo && cmState.replyTo.postId === p.id ? '写下你的回复…' : '写评论…') + '"><button type="button" class="btn-sub" data-post-send="' + esc(p.id) + '">发送</button></div>' +
        '</div>' : '') +
      '</div>';
  }
  function cmCommentHtml(p, c) {
    return '<div class="pcomment"><div class="pcomment-main"><b>' + esc(c.author) + '</b>' +
      (c.parentAuthor ? '<span class="pcomment-re">回复 @' + esc(c.parentAuthor) + '</span>' : '') +
      '<span class="pcomment-time">' + esc(fmtRel(c.createdAt)) + '</span></div>' +
      '<p>' + linkify(esc(c.text)) + '</p>' +
      '<div class="pcomment-acts"><button type="button" data-reply="' + esc(p.id) + '|' + esc(c.id) + '|' + esc(c.author) + '">回复</button>' +
      (c.mine ? '<button type="button" data-pcomment-del="' + esc(p.id) + '|' + esc(c.id) + '">删除</button>' : '') + '</div></div>';
  }
  function repaintFeed(body) {
    var feed = document.getElementById('cmFeed');
    if (feed) feed.innerHTML = cmState.posts.length ? cmState.posts.map(cmPostHtml).join('') : '<div class="card"><div class="today-empty">还没有动态，来发第一条吧。</div></div>';
    wireFeedCards(body);
  }
  function loadPostComments(body, postId) {
    cmApi('GET', null, '?postComments=' + encodeURIComponent(postId)).then(function (d) {
      cmState.postComments[postId] = (d && d.comments) || [];
      if (cmState.openPost === postId) repaintFeed(body);
    }).catch(function () { cmState.postComments[postId] = []; if (cmState.openPost === postId) repaintFeed(body); });
  }
  function wireFeed(body) {
    $$('[data-cm-psubject]', body).forEach(function (b) { b.addEventListener('click', function () { cmState.postSubject = b.dataset.cmPsubject; paintCommunity(body); }); });
    var btn = document.getElementById('cmPostBtn');
    if (btn) btn.addEventListener('click', function () {
      var ta = document.getElementById('cmPostText');
      var text = (ta.value || '').trim();
      if (!text) { toast('先写点内容吧'); return; }
      btn.disabled = true;
      cmApi('POST', { action: 'post', text: text, subject: cmState.postSubject }).then(function (r) {
        if (r && r.post) cmState.posts.unshift(r.post);
        toast('已发布');
        paintCommunity(body);
      }).catch(function (e) { toast('发布失败：' + (e.message || '')); btn.disabled = false; });
    });
    wireFeedCards(body);
  }
  function wireFeedCards(body) {
    $$('[data-post-like]', body).forEach(function (b) { b.addEventListener('click', function () {
      var id = b.dataset.postLike;
      cmApi('POST', { action: 'postLike', id: id }).then(function (r) {
        var p = cmState.posts.filter(function (x) { return x.id === id; })[0];
        if (p && r) { p.liked = r.liked; p.likeCount = r.likeCount; }
        repaintFeed(body);
      }).catch(function (e) { toast(e.message || '操作失败'); });
    }); });
    $$('[data-post-toggle]', body).forEach(function (b) { b.addEventListener('click', function () {
      var id = b.dataset.postToggle;
      if (cmState.openPost === id) { cmState.openPost = ''; cmState.replyTo = null; repaintFeed(body); return; }
      cmState.openPost = id; cmState.replyTo = null;
      repaintFeed(body);
      if (cmState.postComments[id] == null) loadPostComments(body, id);
    }); });
    $$('[data-post-del]', body).forEach(function (b) { b.addEventListener('click', function () {
      var id = b.dataset.postDel;
      showConfirm({ title: '删除动态', text: '这条动态和它的评论、点赞会一并删除，确定吗？', okText: '删除' }).then(function (yes) {
        if (!yes) return;
        cmApi('POST', { action: 'postDelete', id: id }).then(function () {
          cmState.posts = cmState.posts.filter(function (x) { return x.id !== id; });
          toast('已删除'); repaintFeed(body);
        }).catch(function (e) { toast(e.message || '删除失败'); });
      });
    }); });
    $$('[data-reply]', body).forEach(function (b) { b.addEventListener('click', function () {
      var parts = b.dataset.reply.split('|');
      cmState.replyTo = { postId: parts[0], commentId: parts[1], author: parts[2] };
      repaintFeed(body);
      var inp = document.querySelector('[data-post-input="' + parts[0] + '"]');
      if (inp) inp.focus();
    }); });
    var cancel = body.querySelector('[data-reply-cancel]');
    if (cancel) cancel.addEventListener('click', function () { cmState.replyTo = null; repaintFeed(body); });
    $$('[data-pcomment-del]', body).forEach(function (b) { b.addEventListener('click', function () {
      var parts = b.dataset.pcommentDel.split('|');
      cmApi('POST', { action: 'postUncomment', commentId: parts[1] }).then(function () {
        var list = cmState.postComments[parts[0]] || [];
        cmState.postComments[parts[0]] = list.filter(function (c) { return c.id !== parts[1]; });
        var p = cmState.posts.filter(function (x) { return x.id === parts[0]; })[0];
        if (p) p.commentCount = Math.max(0, (p.commentCount || 1) - 1);
        repaintFeed(body);
      }).catch(function (e) { toast(e.message || '删除失败'); });
    }); });
    $$('[data-post-send]', body).forEach(function (b) { b.addEventListener('click', function () {
      var id = b.dataset.postSend;
      var inp = document.querySelector('[data-post-input="' + id + '"]');
      var text = inp ? inp.value.trim() : '';
      if (!text) return;
      var parentId = cmState.replyTo && cmState.replyTo.postId === id ? cmState.replyTo.commentId : '';
      var parentAuthor = cmState.replyTo && cmState.replyTo.postId === id ? cmState.replyTo.author : '';
      cmApi('POST', { action: 'postComment', id: id, text: text, parentId: parentId }).then(function (r) {
        if (r && r.comment) {
          r.comment.parentAuthor = parentAuthor;
          (cmState.postComments[id] = cmState.postComments[id] || []).push(r.comment);
          var p = cmState.posts.filter(function (x) { return x.id === id; })[0];
          if (p) p.commentCount = (p.commentCount || 0) + 1;
        }
        cmState.replyTo = null;
        repaintFeed(body);
      }).catch(function (e) { toast(e.message || '评论失败'); });
    }); });
  }

  function renderCommunity(body) {
    body.innerHTML = '<div class="sub-loading">正在加载社区…</div>';
    cmApi('GET').then(function (data) {
      if (subCurrent !== 'community') return;
      cmState.shares = data.shares || [];
      cmState.myFiles = data.myFiles || [];
      return cmApi('GET', null, '?feed=1').then(function (fd) { cmState.posts = (fd && fd.posts) || []; }).catch(function () { cmState.posts = []; });
    }).then(function () {
      if (subCurrent === 'community') paintCommunity(body);
    }).catch(function (e) { body.innerHTML = '<div class="sub-loading">社区加载失败：' + esc(e.message || '') + '</div>'; });
  }
  function paintCommunity(body) {
    var q = cmState.q.toLowerCase();
    var list = cmState.shares.filter(function (x) {
      if (cmState.subject && (x.subject || '') !== cmState.subject) return false;
      if (q && (x.title + ' ' + (x.note || '') + ' ' + (x.owner || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var subjChips = [''].concat(SUBJECT_ORDER.filter(function (sid) { return cmState.shares.some(function (x) { return x.subject === sid; }); }));
    body.innerHTML =
      '<div class="card post-composer"><textarea class="f-input post-input" id="cmPostText" rows="3" maxlength="500" placeholder="说点什么：备考心得、问题、资料情报……"></textarea>' +
      '<div class="filter-chips" style="margin-top:8px">' + [''].concat(SUBJECT_ORDER).map(function (sid) {
        return '<button type="button" class="f-chip' + (cmState.postSubject === sid ? ' on' : '') + '" data-cm-psubject="' + esc(sid) + '">' + (sid ? (SUBJECT_NAMES[sid] || sid) : '不限科目') + '</button>';
      }).join('') + '</div>' +
      '<button class="btn-main" id="cmPostBtn" type="button">发布动态</button></div>' +
      '<div id="cmFeed">' + (cmState.posts.length ? cmState.posts.map(cmPostHtml).join('') : '<div class="card"><div class="today-empty">还没有动态，来发第一条吧。</div></div>') + '</div>' +
      '<h2 class="sec-title">资料广场</h2>' +
      '<input class="f-input" id="cmSearch" placeholder="搜索分享标题、说明或作者" value="' + esc(cmState.q) + '">' +
      '<div class="filter-chips" style="margin-top:10px">' + subjChips.map(function (sid) {
        return '<button type="button" class="f-chip' + (cmState.subject === sid ? ' on' : '') + '" data-cm-subject="' + esc(sid) + '">' + (sid ? (SUBJECT_NAMES[sid] || sid) : '全部') + '</button>';
      }).join('') + '</div>' +
      '<div id="cmList">' + (list.length ? list.map(cmCardHtml).join('') : '<div class="card"><div class="today-empty">' + (cmState.shares.length ? '没有符合筛选的分享，换个关键词试试。' : '广场还空着，来做第一个分享的人吧。') + '</div></div>') + '</div>' +
      '<h2 class="sec-title">我的资料（分享到广场）</h2><div class="card">' + (cmState.myFiles.length ? cmState.myFiles.map(function (f) {
        var meta = [SUBJECT_NAMES[f.subject] || f.subject || '', f.questions ? '含 ' + f.questions + ' 道已导入题' : '暂无已导入题', (f.size / 1048576).toFixed(2) + ' MiB'].filter(Boolean).join(' · ');
        return '<div class="list-row"><div class="row-title">' + esc(f.name) + '</div><div class="row-meta">' + esc(meta) + '</div>' +
          '<div class="row-actions">' + (f.shareId
            ? '<button type="button" class="btn-sub danger" data-cm-unshare="' + esc(f.shareId) + '">取消分享</button>'
            : '<button type="button" class="btn-sub" data-cm-share="' + esc(f.id) + '" data-cm-name="' + esc(f.name) + '">分享到广场</button>') + '</div></div>';
      }).join('') : '<div class="today-empty">你还没有上传过资料，先到资料库上传一份。</div>') + '</div>';
    var search = document.getElementById('cmSearch');
    var timer = null;
    search.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { cmState.q = search.value.trim(); paintCommunity(body); var s2 = document.getElementById('cmSearch'); if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); } }, 350);
    });
    $$('[data-cm-subject]', body).forEach(function (b) { b.addEventListener('click', function () { cmState.subject = b.dataset.cmSubject; paintCommunity(body); }); });
    wireCommunityList(body);
    wireFeed(body);
    $$('[data-cm-share]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        showForm({ title: '分享到广场', okText: '发布分享', fields: [
          { id: 'title', label: '标题', value: b.dataset.cmName, maxlength: 60 },
          { id: 'note', label: '说明（可选）', value: '', placeholder: '这份资料适合谁、怎么用', maxlength: 200 }
        ] }).then(function (v) {
          if (!v || !v.title) return;
          cmApi('POST', { action: 'share', fileId: b.dataset.cmShare, title: v.title, note: v.note }).then(function () {
            toast('已分享到广场');
            renderCommunity(body);
          }).catch(function (e) { toast('分享失败：' + e.message); });
        });
      });
    });
    $$('[data-cm-unshare]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        showConfirm({ title: '取消分享？', text: '已导入到别人账号的副本不会被收回。', okText: '取消分享', danger: true }).then(function (ok) {
          if (!ok) return;
          cmApi('POST', { action: 'unshare', id: b.dataset.cmUnshare }).then(function () { toast('已取消分享'); renderCommunity(body); })
            .catch(function (e) { toast('取消失败：' + e.message); });
        });
      });
    });
  }
  function wireCommunityList(scope) {
    $$('[data-cm-like]', scope).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.cmLike;
        cmApi('POST', { action: 'like', id: id }).then(function (out) {
          var x = cmState.shares.filter(function (s2) { return String(s2.id) === String(id); })[0];
          if (x) { x.liked = out.liked; x.likeCount = out.likeCount; }
          b.classList.toggle('on', !!out.liked);
          b.innerHTML = (out.liked ? '♥' : '♡') + ' <span>' + (out.likeCount || 0) + '</span>';
        }).catch(function (e) { toast('点赞失败：' + e.message); });
      });
    });
    $$('[data-cm-import]', scope).forEach(function (b) {
      b.addEventListener('click', function () {
        b.disabled = true; b.textContent = '导入中…';
        cmApi('POST', { action: 'import', id: b.dataset.cmImport }).then(function (out) {
          toast('导入完成：' + (out.imported || 0) + ' 道题已进入你的个人题库');
          wbCache = null;
          renderCommunity(document.getElementById('subBody'));
        }).catch(function (e) { toast('导入失败：' + e.message); b.disabled = false; b.textContent = '导入到我的账号'; });
      });
    });
    $$('[data-cm-comments]', scope).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.cmComments;
        var zone = document.querySelector('[data-cm-zone="' + CSS.escape(id) + '"]');
        if (!zone) return;
        zone.hidden = !zone.hidden;
        if (!zone.hidden) loadCmComments(id);
      });
    });
    $$('[data-cm-form]', scope).forEach(function (f) {
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var id = f.dataset.cmForm;
        var input = f.querySelector('input');
        var text = input.value.trim();
        if (!text) return;
        cmApi('POST', { action: 'comment', id: id, text: text }).then(function () {
          input.value = '';
          loadCmComments(id);
        }).catch(function (err) { toast('评论失败：' + err.message); });
      });
    });
  }
  function loadCmComments(id) {
    var zone = document.querySelector('[data-cm-zone="' + CSS.escape(id) + '"]');
    if (!zone) return;
    var list = zone.querySelector('[data-cm-list]');
    cmApi('GET', null, '?comments=' + encodeURIComponent(id)).then(function (data) {
      var comments = data.comments || [];
      list.innerHTML = comments.length ? comments.map(function (c) {
        return '<div class="cm-comment">' + cmAvatar(c.authorUid, c.authorAvatarAt, c.author, 24) +
          '<div style="flex:1;min-width:0"><b>' + esc(c.author || '同学') + '</b> <span class="row-meta">' + esc(cmDate(c.createdAt)) + '</span><div>' + esc(c.text || '') + '</div></div>' +
          (c.mine ? '<button type="button" class="del" data-cm-delcomment="' + esc(c.id) + '" data-cm-shareid="' + esc(id) + '">删除</button>' : '') + '</div>';
      }).join('') : '<p class="row-meta">还没有评论，来做第一个留言的人吧。</p>';
      $$('[data-cm-delcomment]', list).forEach(function (b) {
        b.addEventListener('click', function () {
          cmApi('POST', { action: 'uncomment', commentId: b.dataset.cmDelcomment }).then(function () { loadCmComments(b.dataset.cmShareid); })
            .catch(function (e) { toast('删除失败：' + e.message); });
        });
      });
    }).catch(function (e) { list.innerHTML = '<p class="row-meta">评论加载失败：' + esc(e.message || '') + '</p>'; });
  }

  /* ---------- 学习计划（App 内） ---------- */
  subRenderers.plan = { title: '学习计划', render: function (body) { renderPlan(body); } };

  /* ---------- 刷题直达（精简 3 模式 + 学科差异化卡片 + 题型筛选，传 &app=1 进纯净刷题页） ---------- */
  var SUBJECT_META_APP = {
    math: { accent: '#B8860B', tag: '150分 · 高数/线代/概率', desc: '选择10×5 + 填空6×5 + 解答6（70分），三标签公式键盘 + 竖式叠式解析', kinds: [['all', '全部题型'], ['选择题', '选择题'], ['填空题', '填空题'], ['解答题', '解答题']] },
    math2: { accent: '#8A6BA8', tag: '150分 · 高数/线代', desc: '高数约80% + 线代约20%，三标签公式键盘 + 拍照批改', kinds: [['all', '全部题型'], ['选择题', '选择题'], ['填空题', '填空题'], ['解答题', '解答题']] },
    math3: { accent: '#9C6644', tag: '150分 · 微积分/线代/概率', desc: '侧重经济应用与数理统计，三标签公式键盘 + 竖式叠式解析', kinds: [['all', '全部题型'], ['选择题', '选择题'], ['填空题', '填空题'], ['解答题', '解答题']] },
    english: { accent: '#3E6598', tag: '100分 · 读/译/写', desc: '自然段微标阅读 + 查词段位（青铜/黄金/王者）+ 作文精批', kinds: [['all', '全部题型'], ['完形', '完形'], ['阅读', '阅读'], ['新题型', '新题型'], ['翻译', '翻译'], ['作文', '大小作文']] },
    english2: { accent: '#2F827E', tag: '100分 · 读/译/写', desc: '英二阅读自然段 + 整段翻译 + 图表大作文评分口径', kinds: [['all', '全部题型'], ['完形', '完形'], ['阅读', '阅读'], ['新题型', '新题型'], ['翻译', '翻译'], ['作文', '大小作文']] },
    mechanics: { accent: '#A8342A', tag: '150分 · 807 材料力学', desc: '希腊·力学专用符号键盘（EI / GI_p / σ / τ）+ 力学批改维度', kinds: [['all', '全部题型'], ['选择题', '选择题'], ['填空题', '填空题'], ['计算题', '计算题'], ['简答题', '简答题']] },
    politics: { accent: '#3E7A4E', tag: '100分 · 五板块+背题', desc: '支持专项一键「背题模式」直看考点解析（不计入统计与错题回流）', kinds: [['all', '全部题型'], ['单选题', '单选题'], ['多选题', '多选题'], ['分析题', '分析题']] }
  };
  var startSel = { mode: 'knowledge', paperRule: 'paper', subject: '', kind: 'all', chapter: 'all', kp: '', diff: 'all', source: 'all', peek: false, paper: '' };
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-start-mode]');
    if (!t) return;
    e.preventDefault();
    var m = t.dataset.startMode;
    startSel = {
      mode: m === 'exampaper' ? 'paper' : m,
      paperRule: m === 'exampaper' ? 'exampaper' : 'paper',
      subject: '', kind: 'all', chapter: 'all', kp: '', diff: 'all', source: 'all', peek: false, paper: ''
    };
    var subs = ((state.profile || {}).subjects || []).filter(function (x) { return SUBJECT_NAMES[x]; });
    if (subs.length) startSel.subject = subs[0];
    openSub('start');
  });
  subRenderers.start = { title: '选科定向 · 开始测试', render: function (body) { renderStartPicker(body); } };
  function startUrl() {
    var effectiveMode = startSel.mode === 'paper' ? startSel.paperRule : startSel.mode;
    var q = ['mode=' + effectiveMode, 'subject=' + encodeURIComponent(startSel.subject), 'autostart=1', 'app=1'];
    if (startSel.mode === 'knowledge') {
      if (startSel.kind && startSel.kind !== 'all') q.push('kind=' + encodeURIComponent(startSel.kind));
      if (startSel.chapter && startSel.chapter !== 'all') q.push('chapter=' + encodeURIComponent(startSel.chapter));
      if (startSel.kp) q.push('kp=' + encodeURIComponent(startSel.kp));
      if (startSel.diff && startSel.diff !== 'all') q.push('difficulty=' + encodeURIComponent(startSel.diff));
      if (startSel.source && startSel.source !== 'all') q.push('source=' + encodeURIComponent(startSel.source));
      if (startSel.subject === 'politics' && startSel.peek) q.push('peek=1');
    }
    if (startSel.mode === 'paper') q.push('paper=' + encodeURIComponent(startSel.paper));
    return 'practice.html?' + q.join('&');
  }
  function renderStartPicker(body) {
    var modes = [['knowledge', '专项突破'], ['paper', '套卷演练'], ['ability', '智能模考']];
    var profSubs = ((state.profile || {}).subjects || []).filter(function (x) { return SUBJECT_NAMES[x]; });
    var ordered = profSubs.concat(Object.keys(SUBJECT_NAMES).filter(function (x) { return profSubs.indexOf(x) < 0; }));
    if (!startSel.subject || !SUBJECT_NAMES[startSel.subject]) startSel.subject = ordered[0];
    var smeta = SUBJECT_META_APP[startSel.subject] || SUBJECT_META_APP.math;
    var ruleHtml = startSel.mode === 'paper'
      ? '<label class="f-label">规则</label><div class="filter-chips">' +
        '<button type="button" class="f-chip' + (startSel.paperRule === 'paper' ? ' on' : '') + '" data-pr="paper">自由练习（可看解析）</button>' +
        '<button type="button" class="f-chip' + (startSel.paperRule === 'exampaper' ? ' on' : '') + '" data-pr="exampaper">全真考场模拟（180 分钟封卷）</button></div>'
      : '';
    var startBtnText = startSel.mode === 'ability' ? '开始智能模考' : (startSel.mode === 'paper' && startSel.paperRule === 'exampaper') ? '开始真题模拟' : '开始答题';
    body.innerHTML =
      '<div class="filter-chips" style="padding-top:2px">' + modes.map(function (m) {
        return '<button type="button" class="f-chip' + (startSel.mode === m[0] ? ' on' : '') + '" data-sm="' + m[0] + '">' + m[1] + '</button>';
      }).join('') + '</div>' +
      ruleHtml +
      '<label class="f-label">选择科目</label><div class="subj-pills-app">' + ordered.map(function (x) {
        var mt = SUBJECT_META_APP[x] || { accent: '#A8342A', tag: '' };
        return '<button type="button" class="subj-pill-card' + (startSel.subject === x ? ' on' : '') + '" data-ss="' + x + '" style="--accent:' + mt.accent + '">' +
          '<b>' + SUBJECT_NAMES[x] + '</b><small>' + esc(mt.tag) + '</small></button>';
      }).join('') + '</div>' +
      '<div class="subj-banner-app" style="--accent:' + smeta.accent + '"><b>' + SUBJECT_NAMES[startSel.subject] + ' · ' + esc(smeta.tag) + '</b><span>' + esc(smeta.desc) + '</span></div>' +
      '<div id="startExtra"><div class="sub-loading">正在加载题库…</div></div>' +
      '<button class="btn-main" id="startGo" type="button" disabled style="margin-top:8px">' + startBtnText + '</button>' +
      '<p class="view-note">在 App 里选好后直进纯净作答页，无需再到网页版二次选择。</p>';
    $$('[data-sm]', body).forEach(function (b) { b.addEventListener('click', function () { startSel.mode = b.dataset.sm; startSel.paper = ''; renderStartPicker(body); }); });
    $$('[data-pr]', body).forEach(function (b) { b.addEventListener('click', function () { startSel.paperRule = b.dataset.pr; startSel.paper = ''; renderStartPicker(body); }); });
    $$('[data-ss]', body).forEach(function (b) { b.addEventListener('click', function () { startSel.subject = b.dataset.ss; startSel.kind = 'all'; startSel.chapter = 'all'; startSel.kp = ''; startSel.paper = ''; startSel.peek = false; renderStartPicker(body); }); });
    document.getElementById('startGo').addEventListener('click', function () { location.href = startUrl(); });
    var wantSubject = startSel.subject;
    AtlasQuestions.load(wantSubject).then(function () {
      if (subCurrent !== 'start' || startSel.subject !== wantSubject) return;
      paintStartExtra(body, ((window.QUESTIONS && window.QUESTIONS.items) || []).filter(function (i) { return i.subject === wantSubject; }));
    }).catch(function () {
      var ex = document.getElementById('startExtra');
      if (ex) ex.innerHTML = '<div class="sub-loading">题库加载失败，检查网络后重试。</div>';
    });
  }
  function paintStartExtra(body, items) {
    var ex = document.getElementById('startExtra');
    var go = document.getElementById('startGo');
    if (!ex || !go) return;
    if (startSel.mode === 'ability') {
      ex.innerHTML = '<div class="card"><div class="row-title">' + esc(SUBJECT_NAMES[startSel.subject]) + ' · 智能模考</div>' +
        '<div class="row-meta">从全题库按正式考试结构与难度梯度抽卷组卷 · 限时 180 分钟 · 到时自动交卷批改。</div></div>';
      go.disabled = false;
      return;
    }
    if (startSel.mode === 'paper') {
      var examOnly = startSel.paperRule === 'exampaper';
      var byChapter = {};
      items.forEach(function (i) {
        var c = byChapter[i.chapter] || (byChapter[i.chapter] = { id: i.chapter, title: i.chapterTitle || i.chapter, count: 0, year: 0, mock: false });
        c.count++; if (i.isMock) c.mock = true;
        var y = Number(i.year) || (String(c.title).match(/(19|20)\d{2}/) || [0])[0];
        c.year = Math.max(c.year, Number(y) || 0);
      });
      var papers = Object.keys(byChapter).map(function (k) { return byChapter[k]; })
        .filter(function (p) { return !examOnly || !p.mock; })
        .sort(function (a, b) { return b.year - a.year || b.count - a.count; });
      if (!papers.length) { ex.innerHTML = '<div class="sub-loading">这个科目暂时没有符合该规则的套卷。</div>'; go.disabled = true; return; }
      ex.innerHTML = (examOnly ? '<div class="row-meta" style="margin-bottom:6px">全真考场模拟：限时 180 分钟，交卷前关闭解析与查词。</div>' : '') +
        '<label class="f-label">' + (examOnly ? '选择真题套卷' : '选择套卷') + '</label>' + papers.map(function (p) {
        return '<div class="hist-row" data-paper="' + esc(p.id) + '"><div class="hist-main"><div class="hist-title">' + esc(p.title) + '</div>' +
          '<div class="hist-meta">' + p.count + ' 题' + (p.mock ? ' · 模拟卷' : ' · 真题') + '</div></div>' +
          (startSel.paper === p.id ? '<span class="tag-chip">已选</span>' : '') + '</div>';
      }).join('');
      $$('[data-paper]', ex).forEach(function (row) {
        row.addEventListener('click', function () { startSel.paper = row.dataset.paper; paintStartExtra(body, items); });
      });
      go.disabled = !startSel.paper;
      return;
    }
    /* knowledge：题型 → 章节 → 知识点 → 来源 → 难度 → 政治背题 */
    var smeta = SUBJECT_META_APP[startSel.subject] || SUBJECT_META_APP.math;
    var kinds = smeta.kinds || [['all', '全部题型']];
    if (!kinds.some(function (k) { return k[0] === startSel.kind; })) startSel.kind = 'all';
    var html = '<label class="f-label">题型</label><div class="filter-chips">' + kinds.map(function (k) {
      return '<button type="button" class="f-chip' + (startSel.kind === k[0] ? ' on' : '') + '" data-skind="' + esc(k[0]) + '">' + esc(k[1]) + '</button>';
    }).join('') + '</div>';

    var byTopic = {};
    items.forEach(function (i) {
      var key = i.topicChapter || i.chapter;
      var c = byTopic[key] || (byTopic[key] = { id: key, title: i.topicTitle || i.chapterTitle || key, count: 0 });
      c.count++;
    });
    var chapters = Object.keys(byTopic).map(function (k) { return byTopic[k]; });
    html += '<label class="f-label">章节</label><div class="filter-chips">' +
      '<button type="button" class="f-chip' + (startSel.chapter === 'all' ? ' on' : '') + '" data-sc="all">全部章节</button>' +
      chapters.map(function (c) {
        return '<button type="button" class="f-chip' + (startSel.chapter === c.id ? ' on' : '') + '" data-sc="' + esc(c.id) + '">' + esc(c.title) + ' · ' + c.count + '</button>';
      }).join('') + '</div>';
    if (startSel.chapter !== 'all') {
      var kps = {};
      items.forEach(function (i) {
        if ((i.topicChapter || i.chapter) !== startSel.chapter || !i.kp) return;
        var k = kps[i.kp] || (kps[i.kp] = { id: i.kp, name: i.kpName || i.kp, count: 0 });
        k.count++;
      });
      var kpList = Object.keys(kps).map(function (k) { return kps[k]; });
      if (kpList.length) {
        html += '<label class="f-label">知识点</label><div class="filter-chips">' +
          '<button type="button" class="f-chip' + (!startSel.kp ? ' on' : '') + '" data-sk="">整个章节</button>' +
          kpList.map(function (k) {
            return '<button type="button" class="f-chip' + (startSel.kp === k.id ? ' on' : '') + '" data-sk="' + esc(k.id) + '">' + esc(k.name) + ' · ' + k.count + '</button>';
          }).join('') + '</div>';
      }
    }
    html += '<label class="f-label">来源</label><div class="filter-chips">' +
      [['all', '全部来源'], ['real', '真题'], ['same', '同型题'], ['mock', '模拟卷']].map(function (s) {
        return '<button type="button" class="f-chip' + (startSel.source === s[0] ? ' on' : '') + '" data-ssrc="' + s[0] + '">' + s[1] + '</button>';
      }).join('') + '</div>';
    html += '<label class="f-label">难度</label><div class="filter-chips">' +
      [['all', '全部难度'], ['易', '易'], ['中', '中'], ['难', '难']].map(function (d) {
        return '<button type="button" class="f-chip' + (startSel.diff === d[0] ? ' on' : '') + '" data-sd="' + d[0] + '">' + d[1] + '</button>';
      }).join('') + '</div>';
    if (startSel.subject === 'politics') {
      html += '<label class="peek-opt-row"><input type="checkbox" id="appOptPeek"' + (startSel.peek ? ' checked' : '') + '><span>进入政治专项后默认开启「背题模式」（直看解析，不记错题）</span></label>';
    }
    ex.innerHTML = html;
    $$('[data-skind]', ex).forEach(function (b) { b.addEventListener('click', function () { startSel.kind = b.dataset.skind; paintStartExtra(body, items); }); });
    $$('[data-sc]', ex).forEach(function (b) { b.addEventListener('click', function () { startSel.chapter = b.dataset.sc; startSel.kp = ''; paintStartExtra(body, items); }); });
    $$('[data-sk]', ex).forEach(function (b) { b.addEventListener('click', function () { startSel.kp = b.dataset.sk; paintStartExtra(body, items); }); });
    $$('[data-ssrc]', ex).forEach(function (b) { b.addEventListener('click', function () { startSel.source = b.dataset.ssrc; paintStartExtra(body, items); }); });
    $$('[data-sd]', ex).forEach(function (b) { b.addEventListener('click', function () { startSel.diff = b.dataset.sd; paintStartExtra(body, items); }); });
    var pk = document.getElementById('appOptPeek');
    if (pk) pk.addEventListener('change', function () { startSel.peek = !!pk.checked; });
    go.disabled = false;
  }
  function dayKeyOf(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function phaseOf(daysLeft) {
    if (daysLeft > 45) return { name: '强化推进期', paperEvery: 4, newShare: 0.75 };
    if (daysLeft >= 20) return { name: '真题强化期', paperEvery: 3, newShare: 0.65 };
    if (daysLeft >= 8) return { name: '套卷冲刺期', paperEvery: 2, newShare: 0.45 };
    if (daysLeft >= 0) return { name: '考前复盘期', paperEvery: 2, newShare: 0.3 };
    return { name: '初试已结束', paperEvery: 3, newShare: 0.5 };
  }
  function renderPlan(body) {
    AtlasUser.load('plan', {}).then(function (plan) {
      if (subCurrent !== 'plan') return;
      state.planState = plan || {};
      paintPlan(body, state.planState);
    }).catch(function () { body.innerHTML = '<div class="sub-loading">计划加载失败。</div>'; });
  }
  function paintPlan(body, plan) {
    var key = dayKeyOf(new Date());
    var day = plan && plan.days ? plan.days[key] : null;
    if (!day || !day.tasks) {
      body.innerHTML = '<div class="card"><div class="row-title">还没有本周计划</div><p class="view-note">按你的目标科目、每日时长与最近成绩薄弱点，生成 7 天滚动计划：错题复习打头，套卷日与新题推进交替，英语带单词复习。</p></div>' +
        '<button class="btn-main" id="planGen" type="button">生成本周计划</button>';
      document.getElementById('planGen').addEventListener('click', function () {
        var btn = this;
        btn.disabled = true; btn.textContent = '生成中…';
        generatePlan().then(function (p) { state.planState = p; paintPlan(body, p); toast('计划已生成'); renderToday(); })
          .catch(function (e) { toast('生成失败：' + e.message); btn.disabled = false; btn.textContent = '生成本周计划'; });
      });
      return;
    }
    var doneN = day.tasks.filter(function (t) { return day.done && day.done[t.id]; }).length;
    var tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
    var tDay = plan.days[dayKeyOf(tmr)];
    body.innerHTML =
      '<div class="card"><div class="row-title">' + esc(plan.phase || '') + ' · 每日 ' + fmtHMin(plan.dailyMinutes) + '</div>' +
      '<div class="row-meta">今日已完成 ' + doneN + ' / ' + day.tasks.length + ' 项</div>' +
      '<div class="bar-track"><div class="bar-fill" style="width:' + (day.tasks.length ? Math.round(doneN / day.tasks.length * 100) : 0) + '%"></div></div></div>' +
      '<div class="card">' + day.tasks.map(function (t) {
        var done = !!(day.done && day.done[t.id]);
        var thref = t.href || '';
        if (thref && /^practice\.html\?/.test(thref) && !/[?&]app=1/.test(thref)) thref += '&app=1';
        return '<div class="plan-task' + (done ? ' done' : '') + '"><button type="button" class="plan-check' + (done ? ' done' : '') + '" data-plan-toggle="' + esc(t.id) + '">' + (done ? '✓' : '') + '</button>' +
          '<div class="plan-task-main"><div class="row-title">' + esc(t.label) + (t.mins ? ' <span class="tag-chip">' + t.mins + ' 分钟</span>' : '') + '</div>' +
          '<div class="row-meta">' + esc(t.detail || '') + '</div>' +
          '<div class="row-actions">' + (t.kind === 'vocab' || /^vocab\.html/.test(thref) ? '<button type="button" class="btn-sub" data-sub="vocab">去完成</button>' : (thref ? '<a class="btn-sub" href="' + esc(thref) + '">去完成</a>' : '')) + '</div></div></div>';
      }).join('') + '</div>' +
      (tDay && tDay.tasks ? '<p class="view-note">明日预告：' + tDay.tasks.slice(0, 3).map(function (t) { return esc(t.label); }).join(' · ') + '</p>' : '') +
      '<div style="display:flex;gap:10px"><button class="btn-sub" id="planSettings" type="button" style="flex:1">计划设置</button>' +
      '<button class="btn-sub" id="planRegen" type="button" style="flex:1">重新生成本周计划</button></div>';
    $$('[data-plan-toggle]', body).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.planToggle;
        day.done = day.done || {};
        if (day.done[id]) delete day.done[id]; else day.done[id] = true;
        AtlasUser.save('plan', plan).then(function () { state.planState = plan; paintPlan(body, plan); renderToday(); }).catch(function (e) { toast('保存失败：' + e.message); });
      });
    });
    document.getElementById('planSettings').addEventListener('click', function () { renderPlanSettings(body); });
    document.getElementById('planRegen').addEventListener('click', function () {
      showConfirm({ title: '重新生成计划？', text: '会覆盖当前 7 天计划与勾选进度。', okText: '重新生成' }).then(function (ok) {
        if (!ok) return;
        generatePlan().then(function (p) { state.planState = p; paintPlan(body, p); toast('计划已更新'); renderToday(); });
      });
    });
  }
  /* 计划设置：与网页版 plan.js 规则一致，存 plan.settings */
  function psetNorm(raw) {
    raw = raw || {};
    return {
      hours: Math.max(0, Math.min(24, Number(raw.hours) || 0)),
      paperEvery: [0, 2, 3, 4, 5, 99].indexOf(Number(raw.paperEvery)) >= 0 ? Number(raw.paperEvery) : 0,
      newSharePct: Math.max(0, Math.min(90, Number(raw.newSharePct) || 0)),
      includeReview: raw.includeReview !== false,
      includeVocab: raw.includeVocab !== false,
      restWeekday: Number(raw.restWeekday) >= -1 && Number(raw.restWeekday) <= 6 ? Number(raw.restWeekday) : -1,
      focus: Array.isArray(raw.focus) ? raw.focus.filter(function (x) { return SUBJECT_NAMES[x]; }) : []
    };
  }
  function fmtHMin(min) {
    var h = Math.round((Number(min) || 0) / 60 * 10) / 10;
    return String(h).replace(/\.0$/, '') + ' 小时';
  }
  function generatePlan(stRaw) {
    var st = psetNorm(stRaw != null ? stRaw : (state.planState && state.planState.settings));
    var profile = state.profile || {};
    var subjects = (profile.subjects || []).filter(function (x) { return SUBJECT_NAMES[x]; });
    if (!subjects.length) subjects = ['math', 'english', 'mechanics', 'politics'];
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var exam = profile.examDate ? new Date(profile.examDate + 'T00:00:00') : new Date(today.getTime() + 40 * 86400000);
    var daysLeft = Math.round((exam - today) / 86400000);
    var phase = phaseOf(daysLeft);
    var daily = st.hours > 0 ? Math.max(60, Math.round(st.hours * 60)) : Math.max(60, Number(profile.dailyMinutes) || 240);
    var paperEvery = st.paperEvery || phase.paperEvery;
    var newShare = st.newSharePct > 0 ? st.newSharePct / 100 : phase.newShare;
    var latest = {};
    paperAttempts().forEach(function (a) { if (!latest[a.subject]) latest[a.subject] = a; });
    var weights = subjects.map(function (x) {
      var a = latest[x];
      var rate = a ? summarizeAttempt(a).rate : null;
      var weak = rate == null ? 0.3 : Math.min(0.85, Math.max(0.05, 1 - rate));
      var w = 0.7 + weak;
      if (st.focus.indexOf(x) >= 0) w *= 1.5;
      return w;
    });
    var wsum = weights.reduce(function (a, b) { return a + b; }, 0);
    var reviewDue = 0;
    try {
      var rev = state.reviewState || {}, now = Date.now();
      Object.keys(rev).forEach(function (k) { var e = rev[k]; if (e && typeof e.due === 'number' && e.due <= now) reviewDue++; });
      if (!reviewDue) reviewDue = Object.keys(state.practiceRec || {}).filter(function (id) { return state.practiceRec[id].wrong > 0; }).length;
    } catch (_) { /* 忽略 */ }
    var vocabDue = 0;
    try {
      var vr = (state.vocabState && state.vocabState.rec) || {}, n2 = Date.now();
      Object.keys(vr).forEach(function (w) { var e = vr[w]; if (e && e.d <= n2 && e.l < 5) vocabDue++; });
    } catch (_) { /* 忽略 */ }
    var days = {};
    for (var i = 0; i < 7; i++) {
      var date = new Date(today.getTime() + i * 86400000);
      var key = dayKeyOf(date);
      if (st.restWeekday >= 0 && date.getDay() === st.restWeekday) {
        days[key] = { tasks: [{ id: 'rest', kind: 'rest', label: '休息日', detail: '按你的设置今天不安排任务，自由活动或补觉' }], done: {} };
        continue;
      }
      var tasks = [];
      if (st.includeReview) tasks.push({ id: 'review', kind: 'review', label: '错题复习', detail: i === 0 && reviewDue ? reviewDue + ' 道到期错题（艾宾浩斯回流）' : '清掉当天到期的错题，没有到期就跳过', href: 'practice.html?review=1&app=1' });
      var paperSubject = (paperEvery !== 99 && i % paperEvery === paperEvery - 1) ? subjects[Math.floor(i / paperEvery) % subjects.length] : null;
      subjects.forEach(function (x, si) {
        if (paperSubject === x) {
          tasks.push({ id: 'paper-' + x, kind: 'paper', subject: x, label: SUBJECT_NAMES[x] + ' · 套卷日', detail: '做一整套卷，限时完成，交卷后看学情分析', mins: Math.round(daily * 0.45), href: 'practice.html?subject=' + x + '&app=1' });
        } else {
          var mins = Math.round(daily * newShare * weights[si] / wsum / 5) * 5;
          if (mins >= 20) tasks.push({ id: 'new-' + x, kind: 'new', subject: x, label: SUBJECT_NAMES[x] + ' · 新题推进', detail: '优先练薄弱章节与高频考点', mins: mins, href: 'practice.html?subject=' + x + '&app=1' });
        }
      });
      if (st.includeVocab && (subjects.indexOf('english') >= 0 || subjects.indexOf('english2') >= 0)) {
        tasks.push({ id: 'vocab', kind: 'vocab', label: '单词复习', detail: i === 0 && vocabDue ? vocabDue + ' 个单词到期' : '按遗忘曲线复习到期单词', mins: 20 });
      }
      days[key] = { tasks: tasks, done: {} };
    }
    var plan = { generatedAt: new Date().toISOString(), examDate: profile.examDate || '', daysLeft: daysLeft, phase: phase.name, dailyMinutes: daily, days: days, settings: st };
    return AtlasUser.save('plan', plan).then(function () { return plan; });
  }
  /* 计划设置页（App 内） */
  function renderPlanSettings(body) {
    subBackHook = function () { paintPlan(body, state.planState); return true; };
    var st = psetNorm(state.planState && state.planState.settings);
    var profile = state.profile || {};
    var subjects = (profile.subjects || []).filter(function (x) { return SUBJECT_NAMES[x]; });
    if (!subjects.length) subjects = ['math', 'english', 'mechanics', 'politics'];
    var profileHours = Math.round(((profile.dailyMinutes || 240) / 60) * 10) / 10;
    function opts(list, cur) {
      return list.map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('');
    }
    body.innerHTML =
      '<div class="card"><div class="row-title">计划设置</div>' +
      '<label class="f-label">每日学习时长（小时，留空用档案的 ' + profileHours + ' 小时）</label>' +
      '<input class="f-input" id="pstHours" type="number" min="0" max="24" step="0.5" value="' + (st.hours || '') + '" placeholder="' + profileHours + '">' +
      '<label class="f-label">套卷频率</label><select class="f-input" id="pstPaper">' + opts([[0, '自动（按阶段）'], [2, '每 2 天一套'], [3, '每 3 天一套'], [4, '每 4 天一套'], [5, '每 5 天一套'], [99, '不安排套卷']], st.paperEvery) + '</select>' +
      '<label class="f-label">新题推进占比</label><select class="f-input" id="pstShare">' + opts([[0, '自动（按阶段）'], [30, '30%'], [45, '45%'], [60, '60%'], [75, '75%'], [90, '90%']], st.newSharePct) + '</select>' +
      '<label class="f-label">每周休息日</label><select class="f-input" id="pstRest">' + opts([[-1, '不休息'], [1, '周一'], [2, '周二'], [3, '周三'], [4, '周四'], [5, '周五'], [6, '周六'], [0, '周日']], st.restWeekday) + '</select>' +
      '<label class="f-label">任务包含</label><div class="filter-chips">' +
      '<button type="button" class="f-chip' + (st.includeReview ? ' on' : '') + '" id="pstReview">错题复习</button>' +
      '<button type="button" class="f-chip' + (st.includeVocab ? ' on' : '') + '" id="pstVocab">单词复习</button></div>' +
      '<label class="f-label">重点科目（多排时间）</label><div class="filter-chips">' + subjects.map(function (x) {
        return '<button type="button" class="f-chip pst-focus' + (st.focus.indexOf(x) >= 0 ? ' on' : '') + '" data-fs="' + x + '">' + SUBJECT_NAMES[x] + '</button>';
      }).join('') + '</div></div>' +
      '<button class="btn-main" id="pstSave" type="button">保存并重新生成</button>';
    [['pstReview'], ['pstVocab']].forEach(function (pair) {
      var el = document.getElementById(pair[0]);
      el.addEventListener('click', function () { el.classList.toggle('on'); });
    });
    $$('.pst-focus', body).forEach(function (b) { b.addEventListener('click', function () { b.classList.toggle('on'); }); });
    document.getElementById('pstSave').addEventListener('click', function () {
      var next = psetNorm({
        hours: Number(document.getElementById('pstHours').value) || 0,
        paperEvery: Number(document.getElementById('pstPaper').value),
        newSharePct: Number(document.getElementById('pstShare').value),
        restWeekday: Number(document.getElementById('pstRest').value),
        includeReview: document.getElementById('pstReview').classList.contains('on'),
        includeVocab: document.getElementById('pstVocab').classList.contains('on'),
        focus: $$('.pst-focus.on', body).map(function (b) { return b.dataset.fs; })
      });
      var btn = this; btn.disabled = true; btn.textContent = '生成中…';
      generatePlan(next).then(function (p) { state.planState = p; subBackHook = null; paintPlan(body, p); toast('计划设置已保存'); renderToday(); })
        .catch(function (e) { toast('保存失败：' + e.message); btn.disabled = false; btn.textContent = '保存并重新生成'; });
    });
  }

  /* ---------- 档案（App 内基础编辑） ---------- */
  subRenderers.profile = { title: '档案设置', render: function (body) { renderProfileEdit(body); } };
  function cropAvatarBlob(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        URL.revokeObjectURL(url);
        var side = Math.min(im.width, im.height);
        var c = document.createElement('canvas');
        c.width = 256; c.height = 256;
        c.getContext('2d').drawImage(im, (im.width - side) / 2, (im.height - side) / 2, side, side, 0, 0, 256, 256);
        c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('图片处理失败')); }, 'image/jpeg', 0.88);
      };
      im.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
      im.src = url;
    });
  }
  function renderProfileEdit(body) {
    AtlasUser.json('/api/profile').then(function (r) {
      if (subCurrent !== 'profile') return;
      var p = r.profile || {};
      state.profile = p;
      var curSubs = Array.isArray(p.subjects) && p.subjects.length ? p.subjects.slice() : ['math', 'english', 'politics', 'mechanics'];
      var variants = p.variants || { math: 'math1', english: 'english1' };
      var avatarHtml = p.avatarAt
        ? '<img src="/api/profile/avatar?v=' + p.avatarAt + '" alt="">'
        : '<span class="profile-avatar-fb">' + esc((p.nickname || '观').charAt(0)) + '</span>';
      body.innerHTML =
        '<div class="card"><div class="profile-avatar-row">' + avatarHtml +
          '<div><button class="btn-sub" id="pfAvatarBtn" type="button">更换头像</button>' +
          '<p class="view-note" style="margin:6px 0 0">正方形裁剪后上传，与社区、名片同步。</p></div></div>' +
          '<input type="file" id="pfAvatarFile" accept="image/*" hidden></div>' +
        '<div class="card">' +
          '<label class="f-label">昵称</label><input class="f-input" id="pfNick" maxlength="24" value="' + esc(p.nickname || '') + '">' +
          '<label class="f-label">座右铭（60 字内）</label><input class="f-input" id="pfMotto" maxlength="60" value="' + esc(p.motto || '') + '">' +
          '<label class="f-label">初试日期</label><input class="f-input" id="pfExam" type="date" value="' + esc(p.examDate || '') + '">' +
          '<label class="f-label">每日学习时长（小时）</label><input class="f-input" id="pfDaily" type="number" min="0.5" max="24" step="0.5" value="' + esc(Math.round(((p.dailyMinutes || 240) / 60) * 10) / 10) + '">' +
          '<label class="f-label">目标院校</label><input class="f-input" id="pfSchool" maxlength="40" placeholder="例如：华南理工大学" value="' + esc(p.school || p.university || '') + '">' +
          '<label class="f-label">专业代码</label><input class="f-input" id="pfCode" maxlength="12" placeholder="085500" value="' + esc(p.majorCode || p.code || p.programCode || '') + '">' +
          '<label class="f-label">专业名称</label><input class="f-input" id="pfMajor" maxlength="30" placeholder="机械" value="' + esc(p.majorName || p.major || '') + '">' +
          '<label class="f-label">考试科目</label><div class="filter-chips">' +
          [['math', '数学'], ['english', '英语'], ['politics', '政治'], ['mechanics', '807 材料力学']].map(function (s) {
            return '<button type="button" class="f-chip pf-sub-chip' + (curSubs.indexOf(s[0]) >= 0 ? ' on' : '') + '" data-pf-sub="' + s[0] + '">' + s[1] + '</button>';
          }).join('') + '</div>' +
          '<label class="f-label">数学卷别</label><select class="f-select" id="pfVarMath">' +
          [['math1', '数学一'], ['math2', '数学二'], ['math3', '数学三']].map(function (v) { return '<option value="' + v[0] + '"' + (variants.math === v[0] ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select>' +
          '<label class="f-label">英语卷别</label><select class="f-select" id="pfVarEng">' +
          [['english1', '英语一'], ['english2', '英语二']].map(function (v) { return '<option value="' + v[0] + '"' + (variants.english === v[0] ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select>' +
          '<p class="view-note">App 内可直接修改目标院校与报考科目，保存后自动与网页版同步。</p>' +
        '</div>' +
        '<button class="btn-main" id="pfSave" type="button">保存档案</button>';
      $$('.pf-sub-chip', body).forEach(function (b) { b.addEventListener('click', function () { b.classList.toggle('on'); }); });
      document.getElementById('pfAvatarBtn').addEventListener('click', function () { document.getElementById('pfAvatarFile').click(); });
      document.getElementById('pfAvatarFile').addEventListener('change', function () {
        var f = this.files && this.files[0];
        this.value = '';
        if (!f) return;
        cropAvatarBlob(f).then(function (blob) {
          return fetch('/api/profile/avatar', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
        }).then(function (res) { return res.json(); }).then(function (d) {
          if (!d.ok) throw new Error(d.error || '上传失败');
          toast('头像已更新');
          renderProfileEdit(body);
          AtlasUser.json('/api/profile').then(function (r2) { state.profile = r2.profile || state.profile; renderHero(); }).catch(function () {});
        }).catch(function (e) { toast('头像上传失败：' + e.message); });
      });
      document.getElementById('pfSave').addEventListener('click', function () {
        var btn = this;
        var pickedSubs = $$('.pf-sub-chip.on', body).map(function (b) { return b.dataset.pfSub; });
        if (!pickedSubs.length) { toast('至少选择一门考试科目'); return; }
        var merged = Object.assign({}, p, {
          nickname: document.getElementById('pfNick').value.trim(),
          motto: document.getElementById('pfMotto').value.trim(),
          examDate: document.getElementById('pfExam').value || p.examDate,
          dailyMinutes: Math.max(30, Math.min(1440, Math.round((Number(document.getElementById('pfDaily').value) || 4) * 60))),
          school: document.getElementById('pfSchool').value.trim(),
          majorCode: document.getElementById('pfCode').value.trim(),
          majorName: document.getElementById('pfMajor').value.trim(),
          subjects: pickedSubs,
          variants: { math: document.getElementById('pfVarMath').value, english: document.getElementById('pfVarEng').value }
        });
        btn.disabled = true;
        AtlasUser.json('/api/profile', 'PUT', merged).then(function () {
          state.profile = merged;
          renderHero();
          toast('档案已保存并同步');
          btn.disabled = false;
        }).catch(function (e) { toast('保存失败：' + e.message); btn.disabled = false; });
      });
    }).catch(function (e) { body.innerHTML = '<div class="sub-loading">档案加载失败：' + esc(e.message || '') + '</div>'; });
  }

  /* ---------- 账号设置（App 内） ---------- */
  subRenderers.settings = { title: '账号与版本', render: function (body) { renderSettings(body); } };
  function renderSettings(body) {
    var u = state.user || {};
    var isBeta = u.edition === 'beta' || u.role === 'admin';
    var edText = u.role === 'admin' ? '内测版（管理员）' : (u.edition === 'beta' ? '内测版' : '标准版');
    body.innerHTML =
      '<div class="card"><div class="row-title">我的账号</div>' +
      '<div class="row-meta">昵称：' + esc(u.nickname || '—') + '<br>手机号：' + esc(u.phone || '—') + '<br>当前版本：<strong style="color:var(--ink)">' + esc(edText) + '</strong>' + (u.createdAt ? '<br>注册时间：' + esc(String(u.createdAt).slice(0, 10)) : '') + '</div></div>' +
      '<div class="card"><div class="row-title">版本与内测码兑换</div>' +
      (isBeta
        ? '<p class="view-note" style="margin:6px 0 0">你已解锁内测版全部功能，网页端与 App 权益自动同步。</p>'
        : '<p class="view-note" style="margin:6px 0 8px">输入内测码立即升级内测版（与网页端账号实时同步）。</p>' +
          '<div style="display:flex;gap:8px;align-items:center">' +
          '<input class="f-input" id="stBetaCode" maxlength="32" placeholder="输入内测码（如 ATLAS-XXXX）" style="margin:0;flex:1">' +
          '<button class="btn-main" id="stBetaBtn" type="button" style="width:auto;padding:0 16px;white-space:nowrap">立即兑换</button></div>') +
      '</div>' +
      '<div class="card"><div class="row-title">修改密码</div>' +
      '<label class="f-label">旧密码</label><input class="f-input" id="stOld" type="password" maxlength="32" autocomplete="current-password">' +
      '<label class="f-label">新密码（8–32 位，需含字母和数字）</label><input class="f-input" id="stNew" type="password" maxlength="32" autocomplete="new-password">' +
      '<label class="f-label">确认新密码</label><input class="f-input" id="stNew2" type="password" maxlength="32" autocomplete="new-password">' +
      '<button class="btn-main" id="stPwBtn" type="button" style="margin-top:14px">保存新密码</button></div>' +
      '<div class="card"><div class="row-title">我的数据</div><p class="view-note" style="margin:6px 0 12px">导出账号全部个人数据（档案、刷题与批改记录、个人题库、笔记、教练对话）为 JSON 文件。资料库原文件请在资料库中单独下载。</p>' +
      '<button class="btn-sub" id="stExportBtn" type="button" style="width:100%;height:44px">导出我的数据</button></div>' +
      '<div class="card"><div class="row-title" style="color:var(--ver)">注销账号</div><p class="view-note" style="margin:6px 0 0">注销将永久删除账号及全部个人数据，不可恢复。如只是暂时不用，无需注销。</p>' +
      '<label class="f-label">输入密码确认</label><input class="f-input" id="stDelPw" type="password" maxlength="32" autocomplete="current-password">' +
      '<button class="btn-main" id="stDelBtn" type="button" style="margin-top:12px;background:var(--ver)">永久注销账号</button></div>' +
      '<div id="aiCfgMount"></div>';
    if (window.AtlasAiCfg) window.AtlasAiCfg.renderSettings(document.getElementById('aiCfgMount'));
    var betaBtn = document.getElementById('stBetaBtn');
    if (betaBtn) {
      betaBtn.addEventListener('click', function () {
        var inp = document.getElementById('stBetaCode');
        var code = (inp ? inp.value : '').trim();
        if (!code) { toast('请输入内测码'); return; }
        betaBtn.disabled = true;
        AtlasUser.json('/api/auth/beta', 'POST', { code: code }).then(function (d) {
          state.user.edition = (d && d.edition) || 'beta';
          renderHero();
          toast('兑换成功！已升级为内测版');
          renderSettings(body);
        }).catch(function (e) {
          toast('兑换失败：' + (e.message || '内测码无效'));
          betaBtn.disabled = false;
        });
      });
    }
    document.getElementById('stExportBtn').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      fetch('/api/auth/export', { credentials: 'include' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      }).then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'kaoyan-atlas-backup.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
        toast('已开始导出 JSON 数据');
        btn.disabled = false;
      }).catch(function (e) {
        toast('导出失败：' + (e.message || '请稍后再试'));
        btn.disabled = false;
      });
    });
    document.getElementById('stPwBtn').addEventListener('click', function () {
      var btn = this;
      var oldPw = document.getElementById('stOld').value, nw = document.getElementById('stNew').value, nw2 = document.getElementById('stNew2').value;
      if (!oldPw || !nw) { toast('请填写完整'); return; }
      if (nw !== nw2) { toast('两次新密码不一致'); return; }
      btn.disabled = true;
      AtlasUser.json('/api/auth/password', 'POST', { oldPassword: oldPw, newPassword: nw }).then(function () {
        toast('密码已修改');
        document.getElementById('stOld').value = '';
        document.getElementById('stNew').value = '';
        document.getElementById('stNew2').value = '';
        btn.disabled = false;
      }).catch(function (e) { toast('改密失败：' + e.message); btn.disabled = false; });
    });
    document.getElementById('stDelBtn').addEventListener('click', function () {
      var pw = document.getElementById('stDelPw').value;
      if (!pw) { toast('请输入密码确认'); return; }
      showConfirm({ title: '永久注销账号？', text: '账号及全部个人数据将被永久删除，不可恢复。', okText: '确认注销', danger: true }).then(function (ok) {
        if (!ok) return;
        AtlasUser.json('/api/auth/delete', 'POST', { password: pw }).then(function () { location.replace('login.html?next=%2Fapp.html&app=1'); })
          .catch(function (e) { toast('注销失败：' + e.message); });
      });
    });
  }

  /* ---------- 版本更新入口（原生桥） ---------- */
  if (window.AtlasApp && window.AtlasApp.versionName) {
    try {
      var vEntry = document.getElementById('versionEntry');
      if (vEntry) {
        vEntry.hidden = false;
        document.getElementById('versionText').textContent = '当前 v' + window.AtlasApp.versionName();
        vEntry.addEventListener('click', function (e) { e.preventDefault(); window.AtlasApp.checkUpdate(); });
      }
    } catch (_) { /* 忽略 */ }
  }


  /* ---------- 笔记库（App 内阅读） ----------
   * 替代网页版 Lazy 笔记浮层：列表 → 分章 → 全屏单栏阅读，内容不再被
   * 浮层与列表遮挡。内置笔记为预渲染 HTML（assets/lazy/<章节>.json），
   * 我的笔记走 /api/notes（Markdown，公式按 KaTeX 渲染）。 */
  var notesState = { index: null, groupCache: {}, userNotes: [], view: 'home', groupId: null, query: '' };
  subRenderers.notes = { title: '笔记库', render: function (body) { renderNotesHome(body); } };
  function notesGroupList() {
    var idx = notesState.index;
    if (!idx) return [];
    return (idx.order || []).map(function (gid) {
      var g = idx.groups[gid];
      return g ? { id: gid, subject: g.subject, title: g.title, count: g.count, notes: g.notes || [] } : null;
    }).filter(Boolean);
  }
  function loadNotesIndex() {
    if (notesState.index) return Promise.resolve(notesState.index);
    return loadScript('assets/lazy-index.js').then(function () {
      notesState.index = window.LAZY_INDEX || { order: [], groups: {} };
      return notesState.index;
    });
  }
  function loadUserNotesList() {
    return AtlasUser.json('/api/notes').then(function (d) { notesState.userNotes = d.notes || []; })
      .catch(function () { notesState.userNotes = []; });
  }
  function loadGroupJson(gid) {
    if (notesState.groupCache[gid]) return Promise.resolve(notesState.groupCache[gid]);
    return fetch('assets/lazy/' + encodeURIComponent(gid) + '.json', { credentials: 'include' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { notesState.groupCache[gid] = d; return d; });
  }
  function renderNotesHome(body) {
    subBackHook = null;
    notesState.view = 'home';
    body.innerHTML = '<div class="sub-loading">正在加载笔记…</div>';
    Promise.all([loadNotesIndex(), loadUserNotesList()]).then(function () {
      if (subCurrent !== 'notes') return;
      paintNotesHome(body);
    }).catch(function (e) { body.innerHTML = '<div class="sub-loading">笔记加载失败：' + esc(e.message || '') + '</div>'; });
  }
  function noteRowHtml(n, gid, mine) {
    return '<div class="list-row"><button type="button" class="note-link" data-note-open="' + esc(n.id) + '" data-note-group="' + esc(gid || '') + '" data-note-mine="' + (mine ? '1' : '') + '">' + esc(n.title) + '</button>' +
      '<div class="row-meta">' + (mine ? '我的 · ' : '内置 · ') + esc(n.type || '笔记') + '</div></div>';
  }
  function paintNotesHome(body) {
    var q = notesState.query.trim().toLowerCase();
    var html = '<input class="f-input" id="notesSearch" placeholder="搜索笔记标题…" value="' + esc(notesState.query) + '">';
    if (q) {
      var hits = [];
      notesGroupList().forEach(function (g) { g.notes.forEach(function (n) { if (n.title.toLowerCase().indexOf(q) >= 0) hits.push({ g: g, n: n, mine: false }); }); });
      notesState.userNotes.forEach(function (n) { if ((n.title || '').toLowerCase().indexOf(q) >= 0) hits.push({ g: null, n: n, mine: true }); });
      html += '<div class="card" style="margin-top:12px">' + (hits.length ? hits.map(function (h) {
        return '<div class="list-row"><button type="button" class="note-link" data-note-open="' + esc(h.n.id) + '" data-note-group="' + esc(h.g ? h.g.id : (h.n.chapter || '')) + '" data-note-mine="' + (h.mine ? '1' : '') + '">' + esc(h.n.title) + '</button>' +
          '<div class="row-meta">' + (h.mine ? '我的 · ' : '内置 · ') + esc(h.n.type || '笔记') + (h.g ? ' · ' + esc(h.g.subject + ' ' + h.g.title) : '') + '</div></div>';
      }).join('') : '<div class="today-empty">没有匹配的笔记。</div>') + '</div>';
      body.innerHTML = html;
      wireNotesHome(body);
      return;
    }
    html += '<div style="display:flex;align-items:center;justify-content:space-between;margin:16px 2px 8px"><h2 class="sec-title" style="margin:0">我的笔记</h2><button type="button" class="btn-sub" id="noteNew">＋ 新建笔记</button></div>';
    html += '<div class="card">' + (notesState.userNotes.length ? notesState.userNotes.map(function (n) {
      var g = notesState.index && notesState.index.groups[n.chapter];
      return '<div class="list-row"><button type="button" class="note-link" data-note-open="' + esc(n.id) + '" data-note-group="' + esc(n.chapter || '') + '" data-note-mine="1">' + esc(n.title) + '</button>' +
        '<div class="row-meta">我的 · ' + esc(n.type || '笔记') + (g ? ' · ' + esc(g.subject + ' ' + g.title) : '') + '</div></div>';
    }).join('') : '<div class="today-empty">还没有自己的笔记，点右上角新建一篇。</div>') + '</div>';
    var bySubject = {};
    notesGroupList().forEach(function (g) { (bySubject[g.subject] = bySubject[g.subject] || []).push(g); });
    Object.keys(bySubject).forEach(function (subj) {
      html += '<h2 class="sec-title">' + esc(subj) + '</h2><div class="card">' + bySubject[subj].map(function (g) {
        var mineN = notesState.userNotes.filter(function (n) { return n.chapter === g.id; }).length;
        return '<button type="button" class="note-group-row" data-note-group-open="' + esc(g.id) + '"><span class="note-group-title">' + esc(g.title) + '</span><span class="note-group-count">' + (g.count + mineN) + '</span></button>';
      }).join('') + '</div>';
    });
    body.innerHTML = html;
    wireNotesHome(body);
  }
  function wireNotesHome(body) {
    var search = document.getElementById('notesSearch');
    if (search) {
      var t = null;
      search.addEventListener('input', function () {
        clearTimeout(t);
        t = setTimeout(function () {
          notesState.query = search.value;
          paintNotesHome(body);
          var s2 = document.getElementById('notesSearch');
          if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); }
        }, 300);
      });
    }
    var nb = document.getElementById('noteNew');
    if (nb) nb.addEventListener('click', function () { openNoteEditor(body, null, null); });
    $$('[data-note-group-open]', body).forEach(function (b) { b.addEventListener('click', function () { renderNotesGroup(body, b.dataset.noteGroupOpen); }); });
    wireNoteOpenButtons(body);
  }
  function wireNoteOpenButtons(body) {
    $$('[data-note-open]', body).forEach(function (b) {
      b.addEventListener('click', function () { openNoteReader(body, b.dataset.noteGroup, b.dataset.noteOpen, b.dataset.noteMine === '1'); });
    });
  }
  function renderNotesGroup(body, gid) {
    var g = notesState.index && notesState.index.groups[gid];
    if (!g) { renderNotesHome(body); return; }
    notesState.view = 'group';
    notesState.groupId = gid;
    subBackHook = function () { renderNotesHome(body); return true; };
    var mine = notesState.userNotes.filter(function (n) { return n.chapter === gid; });
    body.innerHTML = '<div class="sub-loading">正在加载本章笔记…</div>';
    loadGroupJson(gid).then(function (data) {
      if (subCurrent !== 'notes') return;
      var notes = (data && data.notes) || [];
      body.innerHTML = '<p class="view-note" style="margin:0 0 8px">' + esc(g.subject + ' · ' + g.title) + '</p>' +
        '<div class="card">' +
        mine.map(function (n) { return noteRowHtml(n, gid, true); }).join('') +
        (notes.length ? notes.map(function (n) { return noteRowHtml(n, gid, false); }).join('') : (mine.length ? '' : '<div class="today-empty">本章暂无笔记。</div>')) +
        '</div>' +
        '<button class="btn-sub" id="noteNewInGroup" type="button" style="width:100%;height:46px">＋ 在本章新建笔记</button>';
      wireNoteOpenButtons(body);
      document.getElementById('noteNewInGroup').addEventListener('click', function () { openNoteEditor(body, null, gid); });
    }).catch(function (e) { body.innerHTML = '<div class="sub-loading">本章笔记加载失败：' + esc(e.message || '') + '</div>'; });
  }
  function openNoteReader(body, gid, noteId, mine) {
    notesState.view = 'read';
    subBackHook = function () {
      if (!notesState.query && gid && notesState.index && notesState.index.groups[gid]) renderNotesGroup(body, gid);
      else renderNotesHome(body);
      return true;
    };
    if (mine) {
      body.innerHTML = '<div class="sub-loading">正在打开笔记…</div>';
      AtlasUser.json('/api/notes/' + encodeURIComponent(noteId)).then(function (d) {
        if (subCurrent !== 'notes') return;
        var n = d.note;
        if (!n) throw new Error('笔记不存在');
        paintNoteReader(body, gid, { id: n.id, title: n.title, type: n.type, mine: true, html: mdToHtmlLite(n.markdown || '') });
      }).catch(function (e) { body.innerHTML = '<div class="sub-loading">笔记加载失败：' + esc(e.message || '') + '</div>'; });
      return;
    }
    loadGroupJson(gid).then(function (data) {
      if (subCurrent !== 'notes') return;
      var n = ((data && data.notes) || []).filter(function (x) { return String(x.id) === String(noteId); })[0];
      if (!n) throw new Error('笔记不存在');
      paintNoteReader(body, gid, { id: n.id, title: n.title, type: n.type, mine: false, html: n.html || '' });
    }).catch(function (e) { body.innerHTML = '<div class="sub-loading">笔记加载失败：' + esc(e.message || '') + '</div>'; });
  }
  function paintNoteReader(body, gid, note) {
    var prev = null, next = null;
    if (!note.mine && gid && notesState.groupCache[gid]) {
      var arr = notesState.groupCache[gid].notes || [];
      var i = arr.findIndex(function (x) { return String(x.id) === String(note.id); });
      if (i > 0) prev = arr[i - 1];
      if (i >= 0 && i < arr.length - 1) next = arr[i + 1];
    }
    body.innerHTML =
      '<div class="note-meta-line">' + esc(note.type || '笔记') + (note.mine ? ' · 我的笔记' : ' · 内置') + '</div>' +
      '<h1 class="note-h1">' + esc(note.title) + '</h1>' +
      (note.mine ? '<div class="row-actions" style="margin-bottom:12px"><button type="button" class="btn-sub" id="noteEdit">编辑</button><button type="button" class="btn-sub danger" id="noteDel">删除</button></div>' : '') +
      '<article class="note-article" id="noteArticle">' + note.html + '</article>' +
      ((prev || next) ? '<div class="reader-bottom in-sub">' +
        '<button type="button" class="reader-nav-btn" id="notePrev"' + (prev ? '' : ' disabled') + '>← 上一篇</button>' +
        '<button type="button" class="reader-nav-btn" id="noteNext"' + (next ? '' : ' disabled') + '>下一篇 →</button></div>' : '');
    var art = document.getElementById('noteArticle');
    if (art) renderReaderMath(art);
    body.scrollTop = 0;
    if (prev) document.getElementById('notePrev').addEventListener('click', function () { openNoteReader(body, gid, prev.id, false); });
    if (next) document.getElementById('noteNext').addEventListener('click', function () { openNoteReader(body, gid, next.id, false); });
    if (note.mine) {
      document.getElementById('noteEdit').addEventListener('click', function () {
        AtlasUser.json('/api/notes/' + encodeURIComponent(note.id)).then(function (d) { openNoteEditor(body, d.note, null); })
          .catch(function (e) { toast('打开编辑失败：' + e.message); });
      });
      document.getElementById('noteDel').addEventListener('click', function () {
        showConfirm({ title: '删除这篇笔记？', text: '删除后无法恢复。', okText: '删除', danger: true }).then(function (ok) {
          if (!ok) return;
          AtlasUser.json('/api/notes/' + encodeURIComponent(note.id), 'DELETE').then(function () {
            toast('已删除');
            loadUserNotesList().then(function () { renderNotesHome(body); });
          }).catch(function (e) { toast('删除失败：' + e.message); });
        });
      });
    }
  }
  function openNoteEditor(body, note, presetGroup) {
    notesState.view = 'edit';
    subBackHook = function () { renderNotesHome(body); return true; };
    var groups = notesGroupList();
    var curGroup = note ? note.chapter : (presetGroup || (groups[0] && groups[0].id) || '');
    var types = ['笔记', '基础知识', '方法', '公式', '错题', '作文模板'];
    body.innerHTML =
      '<label class="f-label">章节</label><select class="f-select" id="neChapter">' + groups.map(function (g) { return '<option value="' + esc(g.id) + '"' + (g.id === curGroup ? ' selected' : '') + '>' + esc(g.subject + ' · ' + g.title) + '</option>'; }).join('') + '</select>' +
      '<label class="f-label">类型</label><select class="f-select" id="neType">' + types.map(function (t) { return '<option' + (note && note.type === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select>' +
      '<label class="f-label">标题</label><input class="f-input" id="neTitle" maxlength="80" placeholder="例如：我的极限计算错题" value="' + esc(note ? note.title : '') + '">' +
      '<label class="f-label">内容（Markdown，公式用 $...$ 或 $$...$$）</label><textarea class="f-input f-textarea" id="neBody" placeholder="写下你的笔记…">' + esc(note ? (note.markdown || '') : '') + '</textarea>' +
      '<button class="btn-main" id="neSave" type="button" style="margin-top:14px">保存笔记</button>';
    document.getElementById('neSave').addEventListener('click', function () {
      var payload = {
        chapter: document.getElementById('neChapter').value,
        type: document.getElementById('neType').value,
        title: document.getElementById('neTitle').value.trim(),
        markdown: document.getElementById('neBody').value
      };
      if (!payload.title || !payload.markdown.trim()) { toast('标题和内容不能为空'); return; }
      var btn = this;
      btn.disabled = true;
      var req = note ? AtlasUser.json('/api/notes/' + encodeURIComponent(note.id), 'PUT', payload) : AtlasUser.json('/api/notes', 'POST', payload);
      req.then(function (d) {
        toast('已保存');
        loadUserNotesList().then(function () {
          var saved = d && d.note;
          if (saved && saved.id) openNoteReader(body, saved.chapter, saved.id, true);
          else renderNotesHome(body);
        });
      }).catch(function (e) { toast('保存失败：' + e.message); btn.disabled = false; });
    });
  }
  /* 轻量 Markdown 渲染（我的笔记用）：标题/列表/引用/代码/粗斜体/链接/图片 + 公式占位保护 */
  function mdToHtmlLite(md) {
    var stash = [];
    var s = String(md || '').replace(/\r\n/g, '\n');
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, function (_, m) { stash.push('\\[' + esc(m.trim()) + '\\]'); return '\u0000M' + (stash.length - 1) + '\u0000'; });
    s = s.replace(/\$([^$\n]+?)\$/g, function (_, m) { stash.push('\\(' + esc(m.trim()) + '\\)'); return '\u0000M' + (stash.length - 1) + '\u0000'; });
    function inline(t) {
      t = esc(t);
      t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
      t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
      t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2">');
      t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" rel="noopener">$1</a>');
      return t;
    }
    var out = [], inUl = false, inOl = false, inCode = false, codeBuf = [];
    function closeLists() { if (inUl) { out.push('</ul>'); inUl = false; } if (inOl) { out.push('</ol>'); inOl = false; } }
    s.split('\n').forEach(function (ln) {
      if (/^```/.test(ln)) {
        if (inCode) { out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>'); codeBuf = []; inCode = false; }
        else { closeLists(); inCode = true; }
        return;
      }
      if (inCode) { codeBuf.push(ln); return; }
      var m;
      if ((m = /^(#{1,4})\s+(.*)$/.exec(ln))) { closeLists(); var lv = Math.min(4, m[1].length + 1); out.push('<h' + lv + '>' + inline(m[2]) + '</h' + lv + '>'); return; }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(ln)) { closeLists(); out.push('<hr>'); return; }
      if ((m = /^>\s?(.*)$/.exec(ln))) { closeLists(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); return; }
      if ((m = /^\s*[-*·]\s+(.*)$/.exec(ln))) { if (!inUl) { closeLists(); out.push('<ul>'); inUl = true; } out.push('<li>' + inline(m[1]) + '</li>'); return; }
      if ((m = /^\s*\d+[.、]\s+(.*)$/.exec(ln))) { if (!inOl) { closeLists(); out.push('<ol>'); inOl = true; } out.push('<li>' + inline(m[1]) + '</li>'); return; }
      if (!ln.trim()) { closeLists(); return; }
      closeLists();
      out.push('<p>' + inline(ln) + '</p>');
    });
    if (inCode) out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
    closeLists();
    return out.join('\n').replace(/\u0000M(\d+)\u0000/g, function (_, i) { return stash[+i]; });
  }

  /* ---------- 小说式阅读器 ----------
   * 结构来自 assets/data.js（window.ATLAS），正文按章懒加载 web/<章节id>.js
   * （window.ATLAS_CH，与网页版阅读器同一份讲义）。全屏沉浸阅读：
   * 左侧抽屉目录（章 + 当前章考点锚点）、底部上一章/下一章、字号三档、阅读进度。 */
  var scriptCache = {};
  function loadScript(src) {
    if (scriptCache[src]) return scriptCache[src];
    scriptCache[src] = new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = src;
      sc.onload = resolve;
      sc.onerror = reject;
      document.head.appendChild(sc);
    });
    return scriptCache[src];
  }
  var atlasData = null;
  function ensureAtlas() {
    if (atlasData) return Promise.resolve(atlasData);
    return loadScript('assets/data.js').then(function () {
      atlasData = window.ATLAS || null;
      return atlasData;
    });
  }
  var chPending = {};
  function ensureChapterContent(id) {
    if (window.ATLAS_CH && window.ATLAS_CH[id]) return Promise.resolve(window.ATLAS_CH[id]);
    if (chPending[id]) return chPending[id];
    chPending[id] = loadScript('web/' + encodeURIComponent(id) + '.js').then(function () {
      var ch = (window.ATLAS_CH || {})[id];
      delete chPending[id];
      if (!ch) throw new Error('讲义加载失败');
      return ch;
    }).catch(function (e) { delete chPending[id]; throw e; });
    return chPending[id];
  }
  function resolveChapterMeta(subjectId, key, title) {
    if (!atlasData) return null;
    var subj = (atlasData.subjects || []).filter(function (s) { return s.id === subjectId; })[0];
    if (!subj) return null;
    var chs = subj.chapters || [];
    var found = chs.filter(function (c) { return c.id === key; })[0]
      || chs.filter(function (c) { return c.title === title; })[0]
      || chs.filter(function (c) { return title && (c.title.indexOf(title) >= 0 || title.indexOf(c.title) >= 0); })[0];
    return found ? { subject: subj, chapter: found } : null;
  }

  var reader = { subject: null, meta: null, content: null, fontIdx: 1 };
  var FONT_SIZES = [16, 17.5, 19];
  var FONT_LABELS = ['字号·小', '字号·标准', '字号·大'];
  try {
    var savedFont = parseInt(localStorage.getItem('atlas.app.readerFont') || '1', 10);
    if (!isNaN(savedFont)) reader.fontIdx = Math.min(2, Math.max(0, savedFont));
  } catch (_) { /* 忽略 */ }
  function applyFont() {
    $('#readerArticle').style.fontSize = FONT_SIZES[reader.fontIdx] + 'px';
    $('#readerFontBtn').textContent = FONT_LABELS[reader.fontIdx];
  }
  $('#readerFontBtn').addEventListener('click', function () {
    reader.fontIdx = (reader.fontIdx + 1) % FONT_SIZES.length;
    try { localStorage.setItem('atlas.app.readerFont', String(reader.fontIdx)); } catch (_) { /* 忽略 */ }
    applyFont();
  });

  function wireReaderBank(article) {
    // 逐考点按钮取消：阅读器只保留底部「练本章题」（章级）。
    $$('.kp-bank', article).forEach(function (x) { x.remove(); });
  }
  function renderReaderMath(article) {
    try {
      if (window.AtlasKatex && window.AtlasKatex.render) { window.AtlasKatex.render(article); return; }
      if (window.renderMathInElement) {
        window.renderMathInElement(article, {
          delimiters: [
            { left: '\\(', right: '\\)', display: false },
            { left: '\\[', right: '\\]', display: true }
          ],
          throwOnError: false
        });
      }
    } catch (_) { /* 公式渲染失败时保留原文 */ }
  }
  function jumpToKp(kpId) {
    if (!kpId) return;
    var t = document.getElementById(kpId);
    if (!t) {
      t = $$('#readerArticle [id]').filter(function (n) {
        return n.id && n.id.slice(-kpId.length) === kpId;
      })[0] || null;
    }
    if (t) setTimeout(function () { t.scrollIntoView({ block: 'start' }); }, 80);
  }
  function openReader(subjectId, chapterKey, chapterTitle, kpId) {
    $('#readerView').hidden = false;
    document.body.style.overflow = 'hidden';
    $('#readerArticle').innerHTML = '<div class="reader-loading">正在打开讲义…</div>';
    $('#readerTitle').textContent = chapterTitle || '章节阅读';
    closeDrawer();
    ensureAtlas().then(function () {
      var resolved = resolveChapterMeta(subjectId, chapterKey, chapterTitle);
      if (!resolved) throw new Error('未找到这一章');
      reader.subject = resolved.subject;
      reader.meta = resolved.chapter;
      return ensureChapterContent(resolved.chapter.id);
    }).then(function (content) {
      reader.content = content;
      paintReader(kpId);
    }).catch(function () {
      $('#readerArticle').innerHTML = '<div class="reader-loading">讲义加载失败，检查网络后重试。</div>';
    });
  }
  function paintReader(kpId) {
    var ch = reader.content, meta = reader.meta;
    $('#readerTitle').textContent = (ch.subjectName || (reader.subject && reader.subject.name) || '') + ' · ' + (ch.title || (meta && meta.title) || '');
    var article = $('#readerArticle');
    article.innerHTML = ch.html || '<div class="reader-loading">这一章暂无讲义内容。</div>';
    wireReaderBank(article);
    renderReaderMath(article);
    applyFont();
    paintNavBtn($('#readerPrev'), ch.prev, '上一章');
    paintNavBtn($('#readerNext'), ch.next, '下一章');
    var pr = $('#readerPractice');
    var pSub = (reader.subject && reader.subject.id) || ch.subject || '';
    var pCh = (meta && meta.id) || ch.id || '';
    if (pSub && pCh) { pr.href = 'practice.html?subject=' + encodeURIComponent(pSub) + '&chapter=' + encodeURIComponent(pCh) + '&app=1'; pr.hidden = false; }
    else pr.hidden = true;
    $('#readerBody').scrollTop = 0;
    $('#readerProgressBar').style.width = '0%';
    buildDrawer();
    if (kpId) jumpToKp(kpId);
  }
  function paintNavBtn(btn, target, label) {
    if (target && target.id) {
      btn.disabled = false;
      btn.textContent = label + ' · ' + (target.title || '');
      btn.onclick = function () { openReader(reader.subject.id, target.id, target.title, null); };
    } else {
      btn.disabled = true;
      btn.textContent = '没有' + label;
      btn.onclick = null;
    }
  }
  function buildDrawer() {
    if (!reader.subject || !reader.meta) return;
    $('#drawerHead').textContent = (reader.subject.name || '') + ' · 目录';
    var cur = reader.meta.id;
    $('#drawerList').innerHTML = (reader.subject.chapters || []).map(function (c) {
      var on = c.id === cur;
      var kps = '';
      if (on && c.kps && c.kps.length) {
        kps = '<div class="drawer-kps">' + c.kps.map(function (k) {
          return '<button type="button" class="drawer-kp" data-kp="' + esc(k.id) + '">' + esc(k.name) + '</button>';
        }).join('') + '</div>';
      }
      return '<button type="button" class="drawer-ch' + (on ? ' on' : '') + '" data-ch="' + esc(c.id) + '" data-title="' + esc(c.title) + '"><span class="no">' + esc(c.no || '') + '</span><span>' + esc(c.title) + '</span></button>' + kps;
    }).join('');
    $$('#drawerList [data-ch]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.ch === cur) { closeDrawer(); return; }
        openReader(reader.subject.id, b.dataset.ch, b.dataset.title, null);
      });
    });
    $$('#drawerList [data-kp]').forEach(function (b) {
      b.addEventListener('click', function () { closeDrawer(); jumpToKp(b.dataset.kp); });
    });
  }
  function openDrawer() { $('#readerDrawer').classList.add('open'); $('#readerScrim').hidden = false; }
  function closeDrawer() {
    var d = $('#readerDrawer');
    if (d) d.classList.remove('open');
    var sc = $('#readerScrim');
    if (sc) sc.hidden = true;
  }
  $('#readerTocBtn').addEventListener('click', openDrawer);
  $('#readerScrim').addEventListener('click', closeDrawer);
  $('#readerBack').addEventListener('click', function () {
    $('#readerView').hidden = true;
    document.body.style.overflow = '';
  });
  $('#readerBody').addEventListener('scroll', function () {
    var b = $('#readerBody');
    var max = b.scrollHeight - b.clientHeight;
    $('#readerProgressBar').style.width = (max > 0 ? Math.min(100, Math.round(b.scrollTop / max * 100)) : 0) + '%';
  });

  /* ---------- 政治史观时间轴（App 内，可收放手风琴卡片 + 会议/著作/名言/人物/专题对比 + 背诵遮挡） ---------- */
  var tlState = { loaded: false, view: 'timeline', era: 'all', hotOnly: false, mask: false, expandAll: false, openMap: {}, q: '' };
  subRenderers.timeline = { title: '政治时间轴', render: function (body) { renderTimelineApp(body); } };
  function renderTimelineApp(body) {
    body.innerHTML = '<div class="sub-loading">正在加载政治时间轴…</div>';
    Promise.all([
      loadScript('assets/timeline-data.js?v=2'),
      loadScript('assets/timeline-links.js?v=2'),
      loadScript('assets/timeline-compendium.js?v=1')
    ]).then(function () {
      if (subCurrent !== 'timeline') return;
      tlState.loaded = true;
      paintTimelineApp(body);
    }).catch(function (e) {
      body.innerHTML = '<div class="sub-loading">时间轴加载失败：' + esc(e && e.message || '请稍后再试') + '</div>';
    });
  }
  function paintTimelineApp(body) {
    var T = window.TIMELINE || { events: [], eras: [] };
    var C = window.TIMELINE_COMPENDIUM || { meetings: [], works: [], quotes: [], figures: [], comparisons: [] };
    var events = (T.events || []).slice().sort(function (a, b) { return (a.year || 0) - (b.year || 0) || String(a.date || '').localeCompare(String(b.date || '')); });
    var eras = T.eras || [];
    var eraColor = {};
    eras.forEach(function (er) { eraColor[er.id] = er.color; });
    var relMap = {};
    (window.TIMELINE_LINKS || []).forEach(function (r) { (relMap[r.event] = relMap[r.event] || []).push(r); });
    var relLabels = { work: '著作', meeting: '会议', thought: '思想', quote: '名言' };
    var views = [
      ['timeline', '时间轴'], ['meetings', '会议'], ['works', '著作'],
      ['quotes', '名言'], ['figures', '人物'], ['comparisons', '专题对比']
    ];
    function mk(html) { return '<span class="tl-mask">' + html + '</span>'; }
    function hit(txt) {
      var q = tlState.q.trim().toLowerCase();
      return !q || String(txt || '').toLowerCase().indexOf(q) >= 0;
    }
    function isOpen(cid) { return !!tlState.expandAll || !!tlState.openMap[cid]; }
    function wrapTlCard(cid, borderCol, headHtml, bodyHtml) {
      var open = isOpen(cid);
      return '<div class="tl-card' + (open ? ' is-open' : '') + '" data-tl-cid="' + esc(cid) + '"' + (borderCol ? ' style="border-left:3px solid ' + esc(borderCol) + '"' : '') + '>' +
        '<button type="button" class="tl-card-head" aria-expanded="' + open + '">' +
          '<div class="tl-card-head-main">' + headHtml + '</div>' +
          '<span class="tl-chev">' + (open ? '收起 ▴' : '展开 ▾') + '</span>' +
        '</button>' +
        '<div class="tl-card-body"' + (open ? '' : ' hidden') + '>' + bodyHtml + '</div>' +
      '</div>';
    }

    body.innerHTML =
      '<div class="search-row" style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<input class="f-input" id="tlSearch" type="search" placeholder="搜会议、著作、名言、人物、避坑…" value="' + esc(tlState.q) + '" style="margin:0;flex:1;min-width:160px">' +
        '<button type="button" class="btn-sub' + (tlState.hotOnly ? ' on' : '') + '" id="tlHotBtn" style="white-space:nowrap">必考★</button>' +
        '<button type="button" class="btn-sub' + (tlState.expandAll ? ' on' : '') + '" id="tlExpandBtn" style="white-space:nowrap">' + (tlState.expandAll ? '全收' : '全展') + '</button>' +
        '<button type="button" class="btn-sub' + (tlState.mask ? ' on' : '') + '" id="tlMaskBtn" style="white-space:nowrap">' + (tlState.mask ? '遮挡 开' : '背诵遮挡') + '</button>' +
      '</div>' +
      '<div class="chips" id="tlViews">' + views.map(function (v) {
        return '<button type="button" class="chip' + (tlState.view === v[0] ? ' on' : '') + '" data-tview="' + v[0] + '">' + v[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="chips" id="tlEras"></div>' +
      '<div id="tlList" class="' + (tlState.mask ? 'tl-mask-on' : '') + '"></div>';

    var eraHost = document.getElementById('tlEras');
    eraHost.innerHTML = '<button type="button" class="chip' + (tlState.era === 'all' ? ' on' : '') + '" data-era="all">全部 (' + events.length + ')</button>' +
      eras.map(function (er) {
        return '<button type="button" class="chip' + (tlState.era === er.id ? ' on' : '') + '" data-era="' + esc(er.id) + '">' + esc(er.name) + '</button>';
      }).join('');

    function paintList() {
      var host = document.getElementById('tlList');
      host.classList.toggle('tl-mask-on', !!tlState.mask);
      var html = '';

      if (tlState.view === 'meetings') {
        var ms = (C.meetings || []).filter(function (m) {
          if (tlState.era !== 'all' && m.era !== tlState.era) return false;
          if (tlState.hotOnly && (m.hot || 0) < 3) return false;
          return hit(m.name + ' ' + m.date + ' ' + m.place + ' ' + m.figures + ' ' + m.first + ' ' + m.core + ' ' + m.trap);
        });
        html = ms.length ? ms.map(function (m, idx) {
          var head = '<div class="tl-date">' + mk(esc(m.date)) + ' · ' + esc(m.place || '') + '</div>' +
            '<div class="tl-title">' + esc(m.name) + '</div>' +
            '<div class="tl-summary-line">' + esc(m.core || '') + '</div>';
          var bHtml = '<div class="tl-summary"><b>人物：</b>' + esc(m.figures || '') + '<br><b>核心：</b>' + esc(m.core || '') + '</div>' +
            '<div class="tl-box exam"><b>首次/标志：</b>' + mk(esc(m.first || '')) + '</div>' +
            '<div class="tl-box trap"><b>避坑：</b>' + mk(esc(m.trap || '')) + '</div>' +
            '<div class="tl-actions"><button type="button" class="tl-btn" data-tl-read="' + esc('politics:' + (m.chapter || 'pol-05') + ':' + (m.kp || '')) + '">读讲义</button>' +
            '<a class="tl-btn" href="practice.html?subject=politics&chapter=' + encodeURIComponent(m.chapter || 'pol-05') + '&kp=' + encodeURIComponent(m.kp || '') + '&app=1">刷题</a></div>';
          return wrapTlCard('m:' + (m.id || idx), eraColor[m.era] || 'var(--ver)', head, bHtml);
        }).join('') : '<div class="empty-note">没有匹配的会议。</div>';
      } else if (tlState.view === 'works') {
        var ws = (C.works || []).filter(function (w) {
          if (tlState.era !== 'all' && w.era !== tlState.era) return false;
          if (tlState.hotOnly && (w.hot || 0) < 3) return false;
          return hit(w.name + ' ' + w.author + ' ' + w.date + ' ' + w.stage + ' ' + w.core + ' ' + w.quote + ' ' + w.examKey + ' ' + w.trap);
        });
        html = ws.length ? ws.map(function (w, idx) {
          var head = '<div class="tl-date">' + mk(esc(w.date)) + ' · ' + esc(w.author) + ' · ' + esc(w.stage || '') + '</div>' +
            '<div class="tl-title">' + esc(w.name) + '</div>' +
            '<div class="tl-summary-line">' + esc(w.core || '') + '</div>';
          var bHtml = (w.quote ? '<div class="tl-box quote">“' + esc(w.quote) + '”</div>' : '') +
            '<div class="tl-summary">' + esc(w.core) + '</div>' +
            '<div class="tl-box exam"><b>考点定位：</b>' + mk(esc(w.examKey)) + '</div>' +
            '<div class="tl-box trap"><b>避坑：</b>' + mk(esc(w.trap)) + '</div>' +
            '<div class="tl-actions"><button type="button" class="tl-btn" data-tl-read="' + esc('politics:' + (w.chapter || 'pol-03') + ':' + (w.kp || '')) + '">读讲义</button>' +
            '<a class="tl-btn" href="practice.html?subject=politics&chapter=' + encodeURIComponent(w.chapter || 'pol-03') + '&kp=' + encodeURIComponent(w.kp || '') + '&app=1">刷题</a></div>';
          return wrapTlCard('w:' + idx, eraColor[w.era] || 'var(--ver)', head, bHtml);
        }).join('') : '<div class="empty-note">没有匹配的著作。</div>';
      } else if (tlState.view === 'quotes') {
        var qs = (C.quotes || []).filter(function (q) {
          if (tlState.era !== 'all' && q.era !== tlState.era) return false;
          return hit(q.text + ' ' + q.by + ' ' + q.source + ' ' + q.date + ' ' + q.examPoint + ' ' + q.trap);
        });
        html = qs.length ? qs.map(function (q, idx) {
          var head = '<div class="tl-date">' + mk(esc(q.by)) + ' · ' + mk(esc(q.date)) + '</div>' +
            '<div class="tl-title" style="font-family:Georgia,\'Noto Serif SC\',serif;font-size:14.5px">“' + esc(q.text) + '”</div>';
          var bHtml = '<div class="tl-summary"><b>出处：</b>' + mk(esc(q.source)) + '</div>' +
            '<div class="tl-box exam"><b>考点：</b>' + mk(esc(q.examPoint)) + '</div>' +
            '<div class="tl-box trap"><b>易混：</b>' + mk(esc(q.trap)) + '</div>' +
            '<div class="tl-actions"><a class="tl-btn" href="practice.html?subject=politics&chapter=' + encodeURIComponent(q.chapter || 'pol-05') + '&kp=' + encodeURIComponent(q.kp || '') + '&app=1">刷对应考点</a></div>';
          return wrapTlCard('q:' + idx, eraColor[q.era] || 'var(--ver)', head, bHtml);
        }).join('') : '<div class="empty-note">没有匹配的名言。</div>';
      } else if (tlState.view === 'figures') {
        var fs = (C.figures || []).filter(function (f) {
          if (tlState.era !== 'all' && f.era !== tlState.era) return false;
          return hit(f.name + ' ' + f.role + ' ' + f.camp + ' ' + (f.deeds || []).join(' ') + ' ' + (f.works || []).join(' '));
        });
        html = fs.length ? fs.map(function (f, idx) {
          var head = '<div class="tl-date">' + esc(f.camp || '') + ' · ' + esc(f.role || '') + '</div>' +
            '<div class="tl-title">' + esc(f.name) + '</div>' +
            '<div class="tl-summary-line">' + esc(f.examPoint || (f.deeds && f.deeds[0]) || '') + '</div>';
          var bHtml = '<div class="tl-summary">' + (f.deeds || []).map(function (d) { return '• ' + mk(esc(d)); }).join('<br>') + '</div>' +
            ((f.works || []).length ? '<div class="tl-box"><b>著作：</b>' + mk(esc(f.works.join('、'))) + '</div>' : '') +
            '<div class="tl-box trap"><b>避坑：</b>' + mk(esc(f.trap || '')) + '</div>';
          return wrapTlCard('f:' + idx, eraColor[f.era] || 'var(--ver)', head, bHtml);
        }).join('') : '<div class="empty-note">没有匹配的人物。</div>';
      } else if (tlState.view === 'comparisons') {
        var cmps = (C.comparisons || []).filter(function (c) {
          return hit(c.title + ' ' + c.subtitle + ' ' + (c.rows || []).map(function (r) { return r.join(' '); }).join(' '));
        });
        html = cmps.length ? cmps.map(function (c, cidx) {
          var head = '<div class="tl-title">' + esc(c.title) + '</div>' +
            '<div class="tl-summary-line">' + esc(c.subtitle || '') + '</div>';
          var bHtml = (c.rows || []).map(function (row) {
            return '<div class="tl-rel" style="margin-top:8px"><strong>' + esc(row[0]) + '</strong><br>' +
              row.slice(1).map(function (cell, idx) {
                return '<div class="row-meta" style="margin-top:2px"><b>' + esc((c.columns || [])[idx + 1] || '') + '：</b>' + mk(esc(cell)) + '</div>';
              }).join('') + '</div>';
          }).join('');
          return wrapTlCard('c:' + (c.id || cidx), 'var(--ver)', head, bHtml);
        }).join('') : '<div class="empty-note">没有匹配的对比专题。</div>';
      } else {
        var list = events.filter(function (ev) {
          if (tlState.era !== 'all' && ev.era !== tlState.era) return false;
          if (tlState.hotOnly && (ev.hot || 0) < 3) return false;
          var extra = (ev.figures || []).map(function (f) { return f.who + ' ' + f.did; }).join(' ') + ' ' +
            (ev.quotes || []).map(function (q) { return q.by + ' ' + q.text; }).join(' ') + ' ' +
            (ev.examPoints || []).join(' ') + ' ' + (ev.traps || []).join(' ') + ' ' +
            (relMap[ev.id] || []).map(function (r) { return (r.name || '') + ' ' + (r.note || '') + ' ' + (r.quote || ''); }).join(' ');
          return hit((ev.title || '') + ' ' + (ev.summary || '') + ' ' + (ev.date || '') + ' ' + extra);
        });
        if (!list.length) {
          html = '<div class="empty-note">没有匹配的时间节点。</div>';
        } else {
          eras.forEach(function (er) {
            var sub = list.filter(function (ev) { return ev.era === er.id; });
            if (!sub.length) return;
            html += '<div class="list-head">' + esc(er.name) + ' · ' + esc(er.range || '') + '</div>';
            sub.forEach(function (ev) {
              var firstLink = (ev.links && ev.links[0]) || {};
              var rels = relMap[ev.id] || [];
              var head = '<div class="tl-date">' + esc(ev.date || ev.year || '') + (ev.hot === 3 ? ' · ★★★' : '') + '</div>' +
                '<div class="tl-title">' + esc(ev.title || '') + '</div>' +
                '<div class="tl-summary-line">' + esc(ev.summary || '') + '</div>';
              var bHtml = '<div class="tl-summary">' + esc(ev.summary || '') + '</div>' +
                ((ev.figures || []).length ? '<div class="tl-box fig"><b>人物事迹：</b>' + ev.figures.map(function (f) { return mk(esc(f.who)) + '：' + esc(f.did); }).join('；') + '</div>' : '') +
                ((ev.quotes || []).length ? '<div class="tl-box quote">' + ev.quotes.map(function (q) { return '“' + esc(q.text) + '” —— ' + mk(esc(q.by)); }).join('<br>') + '</div>' : '') +
                ((ev.examPoints || []).length ? '<div class="tl-box exam"><b>得分点：</b>' + ev.examPoints.map(function (p) { return mk(esc(p)); }).join('；') + '</div>' : '') +
                ((ev.traps || []).length ? '<div class="tl-box trap"><b>避坑：</b>' + ev.traps.map(function (t) { return mk(esc(t)); }).join('；') + '</div>' : '') +
                '<div class="tl-actions">' +
                  (ev.links || []).map(function (lk) {
                    return '<button type="button" class="tl-btn" data-tl-read="' + esc('politics:' + (lk.chapter || '') + ':' + (lk.kp || '')) + '">' + esc(lk.label || '精读讲义') + '</button>';
                  }).join('') +
                  '<a class="tl-btn" href="practice.html?subject=politics&chapter=' + encodeURIComponent(firstLink.chapter || 'pol-05') + '&kp=' + encodeURIComponent(firstLink.kp || '') + '&app=1">刷对应章节</a>' +
                '</div>' +
                (rels.length
                  ? '<div class="tl-rels">' + rels.map(function (r) {
                      return '<div class="tl-rel"><span class="tl-rel-tag">' + esc(relLabels[r.type] || '关联') + '</span> <strong>' + esc(r.name || '') + '</strong>' + (r.date ? ' (' + esc(r.date) + ')' : '') +
                        (r.quote ? '<div class="row-meta" style="color:#1F3A5F">“' + esc(r.quote) + '”</div>' : '') +
                        (r.note ? '<div class="row-meta" style="margin-top:2px">' + esc(r.note) + '</div>' : '') +
                        (r.chapter ? ' <button type="button" class="tl-link-inline" data-tl-read="' + esc('politics:' + r.chapter + ':' + (r.kp || '')) + '">' + esc(r.label || '查看考点') + '</button>' : '') +
                      '</div>';
                    }).join('') + '</div>'
                  : '');
              html += wrapTlCard('ev:' + ev.id, er.color || 'var(--ver)', head, bHtml);
            });
          });
        }
      }

      host.innerHTML = html;
      $$('[data-tl-read]', host).forEach(function (btn) {
        btn.addEventListener('click', function () {
          var parts = (btn.dataset.tlRead || '').split(':');
          openReader(parts[0] || 'politics', parts[1] || '', '', parts[2] || '');
        });
      });
    }

    document.getElementById('tlList').addEventListener('click', function (e) {
      var m = e.target.closest('.tl-mask');
      if (m && tlState.mask) { e.stopPropagation(); m.classList.toggle('revealed'); return; }
      var h = e.target.closest('.tl-card-head');
      if (h) {
        var card = h.closest('[data-tl-cid]');
        if (!card) return;
        var cid = card.dataset.tlCid;
        var bodyEl = card.querySelector('.tl-card-body');
        var open = card.classList.toggle('is-open');
        if (bodyEl) bodyEl.hidden = !open;
        h.setAttribute('aria-expanded', String(open));
        var ch = h.querySelector('.tl-chev');
        if (ch) ch.textContent = open ? '收起 ▴' : '展开 ▾';
        tlState.openMap[cid] = open;
      }
    });
    document.getElementById('tlViews').addEventListener('click', function (e) {
      var b = e.target.closest('[data-tview]'); if (!b) return;
      tlState.view = b.dataset.tview;
      $$('#tlViews .chip', body).forEach(function (c) { c.classList.toggle('on', c === b); });
      paintList();
    });
    eraHost.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-era]');
      if (!btn) return;
      tlState.era = btn.dataset.era;
      $$('.chip', eraHost).forEach(function (c) { c.classList.toggle('on', c === btn); });
      paintList();
    });
    document.getElementById('tlHotBtn').addEventListener('click', function () {
      tlState.hotOnly = !tlState.hotOnly;
      this.classList.toggle('on', tlState.hotOnly);
      paintList();
    });
    document.getElementById('tlExpandBtn').addEventListener('click', function () {
      tlState.expandAll = !tlState.expandAll;
      if (!tlState.expandAll) tlState.openMap = {};
      this.classList.toggle('on', tlState.expandAll);
      this.textContent = tlState.expandAll ? '全收' : '全展';
      paintList();
    });
    document.getElementById('tlMaskBtn').addEventListener('click', function () {
      tlState.mask = !tlState.mask;
      this.classList.toggle('on', tlState.mask);
      this.textContent = tlState.mask ? '遮挡 开' : '背诵遮挡';
      document.getElementById('tlList').classList.toggle('tl-mask-on', tlState.mask);
    });
    document.getElementById('tlSearch').addEventListener('input', function (e) {
      tlState.q = e.target.value;
      paintList();
    });
    paintList();
  }

  /* ---------- 管理控制台（App 内，仅管理员可见） ---------- */
  subRenderers.admin = { title: '管理控制台', render: function (body) { renderAdminApp(body); } };
  function renderAdminApp(body) {
    body.innerHTML = '<div class="sub-loading">正在加载管理数据…</div>';
    var admState = { betaFilter: 'all', userQuery: '' };
    function refreshAll() {
      return Promise.all([
        AtlasUser.json('/api/health').catch(function () { return {}; }),
        AtlasUser.json('/api/admin?action=stats'),
        AtlasUser.json('/api/admin?action=betaCodes&filter=' + encodeURIComponent(admState.betaFilter)),
        AtlasUser.json('/api/admin?action=users&limit=30' + (admState.userQuery ? '&q=' + encodeURIComponent(admState.userQuery) : ''))
      ]).then(function (arr) {
        if (subCurrent !== 'admin') return;
        paintAdminApp(arr[0], arr[1], arr[2], arr[3]);
      }).catch(function (e) {
        body.innerHTML = '<div class="card"><div class="row-title">无管理员权限或加载失败</div><p class="view-note">' + esc(e && e.message || '') + '</p></div>';
      });
    }
    function paintAdminApp(health, stats, beta, usersData) {
      var st = (stats && stats.stats) || stats || {};
      var codes = (beta && beta.codes) || [];
      var users = (usersData && usersData.users) || [];
      body.innerHTML =
        '<div class="card"><div class="row-title">系统概览与健康</div>' +
        '<div class="adm-pills">' +
          '<span class="adm-pill">数据库 ' + esc((health && health.d1) ? '正常' : '未知') + '</span>' +
          '<span class="adm-pill">AI 批改 ' + esc((health && health.ai) ? '就绪' : '待检测') + '</span>' +
          '<span class="adm-pill">总用户 ' + esc(st.totalUsers != null ? st.totalUsers : (st.users != null ? st.users : '—')) + '</span>' +
          '<span class="adm-pill">内测用户 ' + esc(st.betaUsers != null ? st.betaUsers : '—') + '</span>' +
        '</div></div>' +
        '<div class="card"><div class="row-title">内测码管理</div>' +
        '<div class="adm-row">' +
          '<select class="f-select" id="admBetaN" style="margin:0;width:auto"><option value="1">1 个</option><option value="5" selected>5 个</option><option value="10">10 个</option><option value="20">20 个</option><option value="50">50 个</option></select>' +
          '<button class="btn-main" id="admBetaGen" type="button" style="width:auto;padding:0 16px">生成内测码</button>' +
          '<button class="btn-sub danger" id="admBetaPurge" type="button" style="width:auto;padding:0 12px">清未使用</button>' +
        '</div>' +
        '<div id="admCodeList" class="adm-code-list">' +
        (codes.length
          ? codes.slice(0, 30).map(function (c) {
              var used = !!c.usedBy;
              return '<div class="adm-code-item">' +
                '<div><code>' + esc(c.code) + '</code><div class="row-meta">' + (used ? '已兑换：' + esc(c.usedByNickname || c.usedBy) : '未使用') + '</div></div>' +
                '<div class="adm-code-ops">' +
                  '<button type="button" class="btn-sub" data-copy-code="' + esc(c.code) + '">复制</button>' +
                  (!used ? '<button type="button" class="btn-sub danger" data-del-code="' + esc(c.code) + '">删</button>' : '') +
                '</div></div>';
            }).join('')
          : '<div class="empty-note">暂无内测码</div>') +
        '</div></div>' +
        '<div class="card"><div class="row-title">用户管理</div>' +
        '<div class="adm-row"><input class="f-input" id="admUserQ" placeholder="搜昵称或手机号…" value="' + esc(admState.userQuery) + '" style="margin:0;flex:1"><button class="btn-sub" id="admUserGo" type="button" style="width:auto;padding:0 14px">筛选</button></div>' +
        '<div id="admUserList">' +
        (users.length
          ? users.map(function (u) {
              var isBeta = u.edition === 'beta' || u.role === 'admin';
              return '<div class="adm-user-item">' +
                '<div><strong>' + esc(u.nickname || '未命名') + '</strong> <span class="row-meta">' + esc(u.phone || '') + ' · ' + esc(u.edition || 'standard') + (u.banned ? ' · 已封禁' : '') + '</span></div>' +
                '<div class="adm-code-ops">' +
                  (u.role !== 'admin'
                    ? '<button type="button" class="btn-sub" data-set-ed="' + esc(u.id) + '" data-ed="' + (isBeta ? 'standard' : 'beta') + '">' + (isBeta ? '降标准' : '升内测') + '</button>' +
                      '<button type="button" class="btn-sub danger" data-ban-u="' + esc(u.id) + '" data-ban="' + (u.banned ? '0' : '1') + '">' + (u.banned ? '解封' : '封禁') + '</button>'
                    : '<span class="row-meta">管理员</span>') +
                '</div></div>';
            }).join('')
          : '<div class="empty-note">暂无匹配用户</div>') +
        '</div></div>';

      document.getElementById('admBetaGen').addEventListener('click', function () {
        var n = parseInt(document.getElementById('admBetaN').value, 10) || 5;
        AtlasUser.json('/api/admin', 'POST', { action: 'betaCodes.create', count: n }).then(function (r) {
          var created = (r && r.codes) || [];
          toast('已生成 ' + created.length + ' 个内测码');
          refreshAll();
        }).catch(function (e) { toast('生成失败：' + e.message); });
      });
      document.getElementById('admBetaPurge').addEventListener('click', function () {
        showConfirm({ title: '清理全部未使用内测码？', text: '仅删除未兑换的内测码。', okText: '确认清理', danger: true }).then(function (ok) {
          if (!ok) return;
          AtlasUser.json('/api/admin', 'POST', { action: 'betaCodes.deleteMany', scope: 'unused' }).then(function () {
            toast('已清理未使用内测码');
            refreshAll();
          }).catch(function (e) { toast('清理失败：' + e.message); });
        });
      });
      $$('[data-copy-code]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          var txt = b.dataset.copyCode;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () { toast('已复制 ' + txt); }).catch(function () { toast(txt); });
          } else toast(txt);
        });
      });
      $$('[data-del-code]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          AtlasUser.json('/api/admin', 'POST', { action: 'betaCodes.delete', code: b.dataset.delCode }).then(function () {
            toast('已删除');
            refreshAll();
          }).catch(function (e) { toast('删除失败：' + e.message); });
        });
      });
      document.getElementById('admUserGo').addEventListener('click', function () {
        admState.userQuery = document.getElementById('admUserQ').value.trim();
        refreshAll();
      });
      $$('[data-set-ed]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          AtlasUser.json('/api/admin', 'POST', { action: 'user.setEdition', userId: b.dataset.setEd, edition: b.dataset.ed }).then(function () {
            toast('版本已更新');
            refreshAll();
          }).catch(function (e) { toast('操作失败：' + e.message); });
        });
      });
      $$('[data-ban-u]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          var act = b.dataset.ban === '1' ? 'ban' : 'unban';
          AtlasUser.json('/api/admin', 'POST', { action: act, userId: b.dataset.banU }).then(function () {
            toast(act === 'ban' ? '已封禁' : '已解封');
            refreshAll();
          }).catch(function (e) { toast('操作失败：' + e.message); });
        });
      });
    }
    refreshAll();
  }

  /* ---------- 启动与 Hash 路由 ---------- */
  function applyAppHash() {
    var h = (location.hash || '#home').slice(1);
    if (!h) { switchView('home'); return; }
    if (h.indexOf('attempt=') === 0) {
      var aid = decodeURIComponent(h.slice(8));
      switchView('me');
      if (aid) window.__atlasOpenAttempt(aid);
      else openSub('analytics');
      return;
    }
    if (h.indexOf('read=') === 0) {
      var parts = decodeURIComponent(h.slice(5)).split(':');
      openReader(parts[0] || '', parts[1] || '', '', parts[2] || '');
      return;
    }
    if (subRenderers[h]) {
      openSub(h);
      return;
    }
    switchView(h);
  }

  function boot() {
    AtlasUser.ready.then(function (user) {
      state.user = user;
      applyAppHash();
      window.addEventListener('hashchange', applyAppHash);

      var bootPromise = window.__atlasBoot || Promise.resolve(null);
      bootPromise.then(function (bd) {
        if (bd && bd.profile) {
          state.profile = bd.profile;
          renderHero();
          return;
        }
        return AtlasUser.json('/api/profile').then(function (r) {
          state.profile = r.profile || {};
          renderHero();
        });
      }).catch(function () { renderHero(); });

      if (user && user.role === 'admin') {
        $('#adminEntry').hidden = false;
      } else {
        AtlasUser.json('/api/admin').then(function () { $('#adminEntry').hidden = false; }).catch(function () {});
      }

      AtlasUser.load('practice', { rec: {} }).then(function (d) {
        state.practiceRec = (d && d.rec) || {};
        renderToday();
        renderWrong();
      }).catch(function () { renderToday(); });
      AtlasUser.load('vocab', { rec: {} }).then(function (d) { state.vocabState = d || {}; renderToday(); }).catch(function () {});
      AtlasUser.load('review', {}).then(function (d) { state.reviewState = d || {}; renderToday(); }).catch(function () {});
      AtlasUser.load('plan', {}).then(function (d) { state.planState = d || {}; renderToday(); }).catch(function () {});

      var attReq = AtlasUser.attemptsSummary
        ? AtlasUser.attemptsSummary()
        : AtlasUser.json('/api/attempts?summary=1').catch(function () { return AtlasUser.json('/api/attempts'); });
      attReq.then(function (r) {
        state.attempts = (r && r.attempts) || r || [];
        renderRecent(state.attempts);
      }).catch(function () {
        $('#recentEmpty').textContent = '成绩加载失败，稍后重试。';
      });
    }).catch(function () {
      location.replace('login.html?next=%2Fapp.html&app=1');
    });
  }
  boot();
})();
