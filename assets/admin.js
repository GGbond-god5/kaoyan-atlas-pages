/* 运营管理台（2026-12 升级版）：健康探测、今日概览、内测码中心、用户筛选/排序、系统配置 */
(function () {
  'use strict';
  var A = window.AtlasAuth;
  var alertEl = document.getElementById('alert');

  function say(msg, ok) {
    A.alertBox(alertEl, msg, ok ? 'ok' : '');
  }

  async function copyText(txt, okMsg) {
    try {
      await navigator.clipboard.writeText(txt);
      say(okMsg || '已复制到剪贴板', true);
      return true;
    } catch (e) {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.cssText = 'position:fixed;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) {}
      document.body.removeChild(ta);
      if (ok) say(okMsg || '已复制到剪贴板', true);
      else say('自动复制被拦截，请手动选中复制');
      return ok;
    }
  }

  async function get(action, extra) {
    var headers = {};
    var t = A.getToken();
    if (A.apiBase && t) headers.Authorization = 'Bearer ' + t;
    var res = await fetch(A.apiBase + '/api/admin?action=' + action + (extra || ''), { headers: headers, credentials: 'include' });
    var data = {};
    try { data = await res.json(); } catch (e) { /* 忽略 */ }
    if (!res.ok || data.ok === false) {
      var err = new Error(data.error || '请求失败（HTTP ' + res.status + '）');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function relTime(iso) {
    if (!iso) return '未记录';
    var diff = Date.now() - new Date(iso).getTime();
    if (isNaN(diff)) return '未记录';
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    return Math.floor(diff / 86400000) + ' 天前';
  }

  /* ---------- 顶部健康探测与分区切换 ---------- */
  async function loadHealth() {
    var box = document.getElementById('admHealth');
    if (!box) return;
    try {
      var res = await fetch(A.apiBase + '/api/health', { credentials: 'include' });
      var h = await res.json().catch(function () { return {}; });
      var dbCls = h.db ? 'ok' : 'bad';
      var aiCls = h.ai ? 'ok' : 'warn';
      var wkCls = h.worker && h.worker.online ? 'ok' : 'warn';
      var wkTxt = h.worker && h.worker.online ? ('ECS Worker 在线' + (h.worker.version ? ' · ' + h.worker.version : '')) : 'ECS Worker 离线';
      box.innerHTML =
        '<span class="adm-badge ' + dbCls + '"><i></i>D1 数据库' + (h.db ? '正常' : '异常') + '</span>' +
        '<span class="adm-badge ok"><i></i>批改引擎 v' + esc(h.gradingVersion || '3.0') + '</span>' +
        '<span class="adm-badge ' + aiCls + '"><i></i>AI ' + (h.ai ? '已配置' : '未配置') + '</span>' +
        '<span class="adm-badge ' + wkCls + '"><i></i>' + esc(wkTxt) + '</span>';
    } catch (e) {
      box.innerHTML = '<span class="adm-badge bad"><i></i>健康检查失败</span>';
    }
  }

  document.getElementById('admNav').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-sec]');
    if (!btn) return;
    var sec = btn.getAttribute('data-sec');
    document.querySelectorAll('#admNav button').forEach(function (b) { b.classList.toggle('on', b === btn); });
    document.querySelectorAll('#adminBody [data-section]').forEach(function (el) {
      el.hidden = sec !== 'all' && el.getAttribute('data-section') !== sec;
    });
  });

  /* ---------- 今日概览 ---------- */
  async function loadStats() {
    var d = await get('stats');
    var s = d.stats || {};
    var ai = s.aiToday || {};
    function aiText(kind) {
      var v = ai[kind];
      return v ? v.calls + ' 次' : '0 次';
    }
    document.getElementById('stats').innerHTML =
      '<div class="stat"><b>' + (s.users || 0) + '</b><span>注册用户</span></div>' +
      '<div class="stat"><b>' + (s.newUsersToday || 0) + '</b><span>今日新增</span></div>' +
      '<div class="stat"><b>' + (s.activeToday || 0) + '</b><span>今日活跃</span></div>' +
      '<div class="stat"><b>' + (s.betaUsers || 0) + '</b><span>内测版用户</span></div>' +
      '<div class="stat"><b>' + (s.betaCodesUnused || 0) + '</b><span>可用内测码</span></div>' +
      '<div class="stat"><b>' + (s.attemptsToday || 0) + '</b><span>今日交卷</span></div>' +
      '<div class="stat"><b>' + aiText('grade') + '</b><span>今日批改</span></div>' +
      '<div class="stat"><b>' + aiText('coach') + '</b><span>今日教练</span></div>' +
      '<div class="stat"><b>' + (s.smsToday || 0) + '</b><span>今日短信</span></div>';
  }

  /* ---------- 用户管理（搜索 / 筛选 / 排序 / 两段式操作） ---------- */
  var usersCache = [];
  function presence(u) {
    if (!u.lastActiveAt) return '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#9a97a3;margin-right:6px"></span>未记录';
    var diff = Date.now() - new Date(u.lastActiveAt).getTime();
    var color = '#9a97a3', label = '离线';
    if (diff <= 10 * 60 * 1000) { color = '#2fbf71'; label = '在线'; }
    else if (diff <= 86400 * 1000) { color = '#e8a13a'; label = '今日活跃'; }
    return '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + color + ';margin-right:6px"></span>' + label +
      '<br><small>' + relTime(u.lastActiveAt) + '</small>';
  }

  async function loadUsers() {
    var d = await get('users');
    usersCache = d.users || [];
    renderUsers();
  }

  function renderUsers() {
    var q = (document.getElementById('userSearch').value || '').trim().toLowerCase();
    var flt = document.getElementById('userFilter').value;
    var sort = document.getElementById('userSort').value;

    var onlineN = 0, betaN = 0;
    usersCache.forEach(function (u) {
      if (u.lastActiveAt && (Date.now() - new Date(u.lastActiveAt).getTime()) <= 10 * 60 * 1000) onlineN++;
      if (u.edition === 'beta' || u.role === 'admin') betaN++;
    });
    document.getElementById('userKpis').innerHTML =
      '<span class="adm-kpi-pill">总数 <b>' + usersCache.length + '</b></span>' +
      '<span class="adm-kpi-pill ok">在线 <b>' + onlineN + '</b></span>' +
      '<span class="adm-kpi-pill">内测/管理 <b>' + betaN + '</b></span>';

    var list = usersCache.filter(function (u) {
      if (q && !(String(u.nickname || '').toLowerCase().indexOf(q) >= 0 || String(u.phoneFull || u.phone || '').indexOf(q) >= 0)) return false;
      var diff = u.lastActiveAt ? (Date.now() - new Date(u.lastActiveAt).getTime()) : Infinity;
      if (flt === 'online') return diff <= 10 * 60 * 1000;
      if (flt === 'active24h') return diff <= 86400 * 1000;
      if (flt === 'beta') return u.edition === 'beta' || u.role === 'admin';
      if (flt === 'normal') return u.edition !== 'beta' && u.role !== 'admin';
      if (flt === 'banned') return !!u.banned;
      return true;
    }).slice();

    list.sort(function (a, b) {
      if (sort === 'active') return String(b.lastActiveAt || '').localeCompare(String(a.lastActiveAt || ''));
      if (sort === 'attempts') return (b.attemptsTotal || 0) - (a.attemptsTotal || 0);
      if (sort === 'ai7d') return (b.aiCalls7d || 0) - (a.aiCalls7d || 0);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    var tb = document.querySelector('#usersTbl tbody');
    if (!list.length) {
      tb.innerHTML = '<tr><td colspan="8">没有匹配条件的用户</td></tr>';
      return;
    }
    tb.innerHTML = list.map(function (u) {
      var st = u.banned ? '<span class="tag bad">已封禁</span>' : (u.role === 'admin' ? '<span class="tag">管理员</span>' : '<span class="tag ok">正常</span>');
      if (!u.banned && u.role !== 'admin' && u.edition === 'beta') st += ' <span class="tag">内测版</span>';
      var btn = u.role === 'admin' ? '' :
        '<button class="btn small" data-ban="' + esc(u.phoneFull) + '" data-on="' + (u.banned ? '0' : '1') + '">' + (u.banned ? '解封' : '封禁') + '</button>';
      var detailBtn = '<button class="btn small ghost" data-detail="' + esc(u.phoneFull) + '">使用记录</button>';
      var edBtn = u.role === 'admin' ? '' :
        '<button class="btn small ghost" data-edition="' + esc(u.phoneFull) + '" data-to="' + (u.edition === 'beta' ? 'normal' : 'beta') + '">' + (u.edition === 'beta' ? '降普通版' : '升内测') + '</button>';
      var attempts = u.attemptsTotal ? u.attemptsTotal + ' 套' + (u.lastAttemptAt ? '<br><small>最近 ' + esc(A.fmtDate(u.lastAttemptAt)) + '</small>' : '') : '—';
      return '<tr><td>' + esc(u.nickname) + '<br><small>' + esc(u.phone) + '</small></td>' +
        '<td>' + esc(A.fmtDate(u.createdAt)) + '</td>' +
        '<td>' + esc(u.lastLoginAt ? A.fmtTime(u.lastLoginAt) : '—') + '</td>' +
        '<td>' + presence(u) + '</td>' +
        '<td>' + attempts + '</td>' +
        '<td>今日 ' + u.aiCallsToday + ' 次<br><small>7 日 ' + (u.aiCalls7d || 0) + ' 次</small></td>' +
        '<td>' + st + '</td><td class="adm-acts">' + detailBtn + edBtn + btn + '</td></tr>';
    }).join('');

    tb.querySelectorAll('[data-ban]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var phone = b.getAttribute('data-ban');
        var on = b.getAttribute('data-on') === '1';
        if (on && b.getAttribute('data-arm') !== '1') {
          b.setAttribute('data-arm', '1');
          b.classList.add('armed');
          b.textContent = '确认封禁？';
          setTimeout(function () {
            if (b.getAttribute('data-arm') === '1') {
              b.setAttribute('data-arm', '0');
              b.classList.remove('armed');
              b.textContent = '封禁';
            }
          }, 3000);
          return;
        }
        try {
          await A.post('/api/admin', { action: on ? 'ban' : 'unban', phone: phone });
          say(on ? '已封禁该账号' : '已解封该账号', true);
          loadUsers();
          loadStats();
        } catch (err) { say(err.message); }
      });
    });
    tb.querySelectorAll('[data-detail]').forEach(function (b) {
      b.addEventListener('click', function () { loadUserDetail(b.getAttribute('data-detail')); });
    });
    tb.querySelectorAll('[data-edition]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var phone = b.getAttribute('data-edition');
        var to = b.getAttribute('data-to');
        if (b.getAttribute('data-arm') !== '1') {
          b.setAttribute('data-arm', '1');
          b.classList.add('armed');
          b.textContent = to === 'beta' ? '确认升内测？' : '确认降普通？';
          setTimeout(function () {
            if (b.getAttribute('data-arm') === '1') {
              b.setAttribute('data-arm', '0');
              b.classList.remove('armed');
              b.textContent = to === 'beta' ? '升内测' : '降普通版';
            }
          }, 3000);
          return;
        }
        b.disabled = true;
        try {
          await A.post('/api/admin', { action: 'user.setEdition', phone: phone, edition: to });
          say(to === 'beta' ? '已升级为内测版' : '已改为普通版', true);
          loadUsers();
          loadStats();
        } catch (err) { say(err.message); b.disabled = false; }
      });
    });
  }

  ['userSearch', 'userFilter', 'userSort'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.addEventListener(id === 'userSearch' ? 'input' : 'change', renderUsers);
  });

  var SUBJECT_LABEL = { math: '数学', english: '英语', politics: '政治', mechanics: '专业课' };
  var KIND_LABEL = { grade: '批改', coach: '教练', extract: '抽题' };

  async function loadUserDetail(phone) {
    var card = document.getElementById('userDetailCard');
    var body = document.getElementById('udBody');
    card.hidden = false;
    body.innerHTML = '<p class="note">加载中…</p>';
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      var d = await get('userDetail', '&phone=' + encodeURIComponent(phone));
      var v = d.detail, a = v.account;
      document.getElementById('udTitle').textContent = (a.nickname || '') + '（' + a.phone + '）';
      var attRows = v.attempts.recent.map(function (r) {
        var name = r.title || (SUBJECT_LABEL[r.subject] || r.subject || '套卷');
        var score = r.gradedQuestions > 0 && r.score != null ? r.score + (r.maxScore ? ' / ' + r.maxScore : '') : '—';
        var st = r.gradedQuestions === 0 ? '未批改' :
          (r.totalQuestions && r.gradedQuestions >= r.totalQuestions ? '已批改' : '部分批改 ' + r.gradedQuestions + '/' + r.totalQuestions + ' 题');
        return '<tr><td>' + esc(r.createdAt ? A.fmtTime(r.createdAt) : '—') + '</td><td>' + esc(name) + '</td><td>' + st + '</td><td>' + score + '</td></tr>';
      }).join('');
      var aiRows = v.aiUsage.map(function (r) {
        return '<tr><td>' + esc(r.day) + '</td><td>' + esc(KIND_LABEL[r.kind] || r.kind) + '</td><td>' + r.calls + ' 次</td><td>' + r.tokens + '</td></tr>';
      }).join('');
      var fileRows = v.files.recent.map(function (f) {
        return '<tr><td>' + esc(f.name) + '</td><td>' + esc(f.createdAt ? A.fmtDate(f.createdAt) : '—') + '</td></tr>';
      }).join('');
      body.innerHTML =
        '<p class="note">注册 ' + esc(A.fmtDate(a.createdAt)) + ' · 最近登录 ' + esc(a.lastLoginAt ? A.fmtTime(a.lastLoginAt) : '—') +
        ' · 最后活跃 ' + esc(relTime(a.lastActiveAt)) + ' · 版本 ' + (a.edition === 'beta' ? '内测版' : '普通版') +
        (a.banned ? ' · <b>已封禁</b>' : '') + '</p>' +
        '<h3>套卷（共 ' + v.attempts.total + ' 套，已批改 ' + v.attempts.graded + ' 套）</h3>' +
        (attRows ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>时间</th><th>套卷</th><th>状态</th><th>得分</th></tr></thead><tbody>' + attRows + '</tbody></table></div>' : '<p class="note">暂无做题记录</p>') +
        '<h3>AI 用量（近 14 天）</h3>' +
        (aiRows ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>日期</th><th>类型</th><th>次数</th><th>Tokens</th></tr></thead><tbody>' + aiRows + '</tbody></table></div>' : '<p class="note">暂无 AI 用量</p>') +
        '<h3>资料库（共 ' + v.files.total + ' 个） · 教练对话 ' + v.coachCount + ' 段</h3>' +
        (fileRows ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>最近文件</th><th>上传时间</th></tr></thead><tbody>' + fileRows + '</tbody></table></div>' : '<p class="note">暂无上传文件</p>');
    } catch (err) {
      body.innerHTML = '<p class="note">' + esc(err.message) + '</p>';
    }
  }
  document.getElementById('udClose').addEventListener('click', function () {
    document.getElementById('userDetailCard').hidden = true;
  });

  /* ---------- 内测码中心（快捷批量生成 / 复制分享文案 / 筛选 / CSV导出 / 批量清理） ---------- */
  var betaCache = [], betaExpanded = false;
  function betaShareMessage(code) {
    return '考研科目大观 内测兑换码：' + code + '\n兑换方式：登录网站 → 点右上角头像 →「版本」区输入上方内测码兑换，刷新页面即可解锁全量真题与模拟卷题库。';
  }
  async function loadBetaCodes() {
    var d = await get('betaCodes');
    betaCache = d.betaCodes || [];
    renderBetaCodes();
  }
  function filteredBetaCodes() {
    var q = (document.getElementById('betaSearch').value || '').trim().toLowerCase();
    var st = document.getElementById('betaStatusFilter').value;
    return betaCache.filter(function (v) {
      if (st === 'unused' && v.usedBy) return false;
      if (st === 'used' && !v.usedBy) return false;
      if (q) {
        var hit = String(v.code || '').toLowerCase().indexOf(q) >= 0 ||
          String(v.note || '').toLowerCase().indexOf(q) >= 0 ||
          String(v.usedBy || '').toLowerCase().indexOf(q) >= 0;
        if (!hit) return false;
      }
      return true;
    });
  }
  function renderBetaCodes() {
    var unusedTotal = betaCache.filter(function (v) { return !v.usedBy; }).length;
    var usedTotal = betaCache.length - unusedTotal;
    document.getElementById('betaKpis').innerHTML =
      '<span class="adm-kpi-pill">总计 <b>' + betaCache.length + '</b></span>' +
      '<span class="adm-kpi-pill ok">可用未兑 <b>' + unusedTotal + '</b></span>' +
      '<span class="adm-kpi-pill">已兑换 <b>' + usedTotal + '</b></span>';

    var matched = filteredBetaCodes();
    var list = betaExpanded ? matched : matched.slice(0, 15);
    var tb = document.querySelector('#betaTbl tbody');
    var rows = list.map(function (v) {
      var st = v.usedBy ? '已被 ' + esc(v.usedBy) + ' 兑换' : '<span class="tag ok">可用</span>';
      var tStr = v.usedAt ? ('兑于 ' + esc(A.fmtTime(v.usedAt))) : ('建于 ' + esc(A.fmtDate(v.createdAt)));
      var acts = '<button type="button" class="btn small ghost" data-copy-beta="' + esc(v.code) + '">复制</button>' +
        (!v.usedBy ? '<button type="button" class="btn small ghost" data-share-beta="' + esc(v.code) + '">发给用户文案</button>' : '') +
        (!v.usedBy ? '<button type="button" class="btn small ghost" data-del-beta="' + esc(v.code) + '">作废</button>' : '');
      return '<tr><td class="adm-code-cell"><code>' + esc(v.code) + '</code></td><td>' + esc(v.note || '—') + '</td><td>' + st + '</td><td><small>' + tStr + '</small></td><td class="adm-acts">' + acts + '</td></tr>';
    });
    if (!matched.length) rows = ['<tr><td colspan="5">当前筛选下没有内测码</td></tr>'];
    if (matched.length > 15) rows.push('<tr><td colspan="5"><button class="btn small ghost" id="betaToggle" type="button">' + (betaExpanded ? '收起（只看最近 15 条）' : '展开全部（共 ' + matched.length + ' 条）') + '</button></td></tr>');
    tb.innerHTML = rows.join('');

    tb.querySelectorAll('[data-copy-beta]').forEach(function (b) {
      b.addEventListener('click', function () { copyText(b.getAttribute('data-copy-beta'), '已复制内测码 ' + b.getAttribute('data-copy-beta')); });
    });
    tb.querySelectorAll('[data-share-beta]').forEach(function (b) {
      b.addEventListener('click', function () { copyText(betaShareMessage(b.getAttribute('data-share-beta')), '已复制兑换说明文案'); });
    });
    tb.querySelectorAll('[data-del-beta]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var code = b.getAttribute('data-del-beta');
        if (b.getAttribute('data-arm') !== '1') {
          b.setAttribute('data-arm', '1');
          b.classList.add('armed');
          b.textContent = '确认作废？';
          setTimeout(function () {
            if (b.getAttribute('data-arm') === '1') {
              b.setAttribute('data-arm', '0');
              b.classList.remove('armed');
              b.textContent = '作废';
            }
          }, 3000);
          return;
        }
        try {
          await A.post('/api/admin', { action: 'betaCodes.delete', code: code });
          say('已作废内测码 ' + code, true);
          loadBetaCodes();
          loadStats();
        } catch (err) { say(err.message); }
      });
    });
    var tg = document.getElementById('betaToggle');
    if (tg) tg.addEventListener('click', function () { betaExpanded = !betaExpanded; renderBetaCodes(); });
  }

  document.querySelectorAll('[data-bcount]').forEach(function (b) {
    b.addEventListener('click', function () {
      document.getElementById('betaCount').value = b.getAttribute('data-bcount');
      document.querySelectorAll('[data-bcount]').forEach(function (x) { x.classList.toggle('on', x === b); });
    });
  });
  document.querySelectorAll('[data-bnote]').forEach(function (b) {
    b.addEventListener('click', function () {
      document.getElementById('betaNote').value = b.getAttribute('data-bnote');
    });
  });
  document.getElementById('betaSearch').addEventListener('input', renderBetaCodes);
  document.getElementById('betaStatusFilter').addEventListener('change', renderBetaCodes);

  document.getElementById('betaCopyAllUnused').addEventListener('click', function () {
    var unused = filteredBetaCodes().filter(function (v) { return !v.usedBy; }).map(function (v) { return v.code; });
    if (!unused.length) return say('当前筛选下没有未使用的内测码');
    copyText(unused.join('\n'), '已复制 ' + unused.length + ' 条未用内测码');
  });

  document.getElementById('betaExportCsv').addEventListener('click', function () {
    var rows = filteredBetaCodes();
    if (!rows.length) return say('没有可导出的内测码');
    var lines = ['code,note,status,usedBy,createdAt,usedAt'].concat(rows.map(function (v) {
      return [v.code, v.note || '', v.usedBy ? 'used' : 'unused', v.usedBy || '', v.createdAt || '', v.usedAt || '']
        .map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(',');
    }));
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'atlas-beta-codes.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    say('已导出 ' + rows.length + ' 条内测码 CSV', true);
  });

  document.getElementById('betaClearFiltered').addEventListener('click', async function () {
    var btn = this;
    var targets = filteredBetaCodes().filter(function (v) { return !v.usedBy; }).map(function (v) { return v.code; }).slice(0, 100);
    if (!targets.length) return say('当前筛选下没有可清理的未用内测码');
    if (btn.getAttribute('data-arm') !== '1') {
      btn.setAttribute('data-arm', '1');
      btn.classList.add('armed');
      btn.textContent = '确认清理 ' + targets.length + ' 条未用码？';
      setTimeout(function () {
        if (btn.getAttribute('data-arm') === '1') {
          btn.setAttribute('data-arm', '0');
          btn.classList.remove('armed');
          btn.textContent = '清理筛选未用码';
        }
      }, 3500);
      return;
    }
    btn.setAttribute('data-arm', '0');
    btn.classList.remove('armed');
    btn.textContent = '清理中…';
    btn.disabled = true;
    try {
      var res = await A.post('/api/admin', { action: 'betaCodes.deleteMany', codes: targets });
      say('已清理 ' + (res.deletedCount || 0) + ' 条未使用内测码', true);
      loadBetaCodes();
      loadStats();
    } catch (err) { say(err.message); }
    btn.disabled = false;
    btn.textContent = '清理筛选未用码';
  });

  document.getElementById('betaForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = document.getElementById('betaGenBtn');
    btn.disabled = true;
    try {
      var count = Math.min(50, Math.max(1, Number(document.getElementById('betaCount').value) || 5));
      var note = document.getElementById('betaNote').value.trim();
      var d = await A.post('/api/admin', { action: 'betaCodes.create', count: count, note: note });
      var codes = d.codes || [];
      var box = document.getElementById('betaNew');
      box.hidden = false;
      box.innerHTML =
        '<div><b>新生成 ' + codes.length + ' 条内测码</b>（已自动复制纯码到剪贴板）：</div>' +
        '<div class="adm-new-codes">' + codes.map(function (c) { return '<code>' + esc(c) + '</code>'; }).join('') + '</div>' +
        '<div class="adm-acts">' +
          '<button type="button" class="btn small ghost" id="copyNewPlain">复制纯码列表</button>' +
          '<button type="button" class="btn small ghost" id="copyNewGuide">复制含兑换说明文案</button>' +
        '</div>';
      document.getElementById('copyNewPlain').onclick = function () { copyText(codes.join('\n'), '已复制全部新内测码'); };
      document.getElementById('copyNewGuide').onclick = function () {
        var txt = codes.length === 1
          ? betaShareMessage(codes[0])
          : ('考研科目大观 内测兑换码（共 ' + codes.length + ' 个，一码一号）：\n' + codes.join('\n') + '\n\n兑换方式：登录后点右上角头像 →「版本」区输入任一内测码兑换，刷新页面即可解锁全量题库。');
        copyText(txt, '已复制含兑换说明的分享文案');
      };
      await copyText(codes.join('\n'), '已生成并复制 ' + codes.length + ' 条新内测码');
      loadBetaCodes();
      loadStats();
    } catch (err) { say(err.message); }
    btn.disabled = false;
  });

  /* ---------- 系统配置与公告 ---------- */
  async function loadAnnouncement() {
    var d = await get('announcement');
    var txt = d.announcement || '';
    document.getElementById('annText').value = txt;
    paintAnnPreview(txt);
  }
  function paintAnnPreview(txt) {
    var el = document.getElementById('annPreview');
    if (!el) return;
    var clean = String(txt || '').trim();
    el.hidden = !clean;
    if (clean) el.textContent = '预览：' + clean;
  }
  document.getElementById('annText').addEventListener('input', function () { paintAnnPreview(this.value); });
  document.getElementById('annForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    try {
      var txt = document.getElementById('annText').value.trim();
      await A.post('/api/admin', { action: 'announcement.set', text: txt });
      paintAnnPreview(txt);
      say(txt ? '公告已保存' : '公告已撤下', true);
    } catch (err) { say(err.message); }
  });
  document.getElementById('annClearBtn').addEventListener('click', async function () {
    document.getElementById('annText').value = '';
    try {
      await A.post('/api/admin', { action: 'announcement.set', text: '' });
      paintAnnPreview('');
      say('公告已撤下', true);
    } catch (err) { say(err.message); }
  });

  async function loadWorkerToken() {
    var d = await get('workerToken');
    document.getElementById('workerTokenState').textContent = d.set ? '令牌已设置，ECS 批改服务可正常领卷。' : '令牌尚未设置，服务器批改未启用。';
  }
  document.getElementById('genWorkerTokenBtn').addEventListener('click', function () {
    var bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    var tok = Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('').slice(0, 32);
    document.getElementById('workerToken').value = tok;
    copyText(tok, '已生成并复制 32 位随机令牌（请点「保存令牌」使之生效）');
  });
  document.getElementById('workerForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    try {
      await A.post('/api/admin', { action: 'workerToken.set', token: document.getElementById('workerToken').value.trim() });
      document.getElementById('workerToken').value = '';
      say('worker 令牌已保存', true);
      loadWorkerToken();
    } catch (err) { say(err.message); }
  });

  async function refreshAll() {
    await Promise.all([loadHealth(), loadStats(), loadUsers(), loadBetaCodes(), loadAnnouncement(), loadWorkerToken()]);
  }
  document.getElementById('refreshAllBtn').addEventListener('click', function () {
    refreshAll().then(function () { say('已刷新全部控制台数据', true); }).catch(function (err) { say(err.message); });
  });

  (async function init() {
    try {
      await get('stats');
    } catch (err) {
      if (err.status === 403) {
        document.getElementById('denied').hidden = false;
        return;
      }
      if (err.status === 401) {
        location.href = 'login.html';
        return;
      }
      say(err.message);
      return;
    }
    document.getElementById('adminBody').hidden = false;
    refreshAll().catch(function (err) { say(err.message); });
  })();
})();
