/* 账号中心：TikTok 流媒体风格创作者主页抽屉（全站桌面端统一，App 模式下静默退出）。
 * 视觉与交互流：
 *   - 顶栏头像点击滑出全高右侧抽屉（.hub-drawer + .hub-scrim）
 *   - 创作者主页头：@昵称 + 版本徽标 + 居中渐变环头像 + 目标院校/倒计时/格言 + 三列数据统计（套卷 / 已掌握词 / 倒计时）+ 操作胶囊行
 *   - 三栏底线分段 Tabs：
 *       1) 我的空间（data-htab="space"）：2×3 视觉宫格入口（背词/时间轴/学情/错题本/资料库/社区）+ 未读批改提醒卡片
 *       2) 权益与偏好（data-htab="prefs"）：黑金内测版卡片（兑换 /api/auth/beta）+ 首页模块化开关（TikTok 胶囊拨动开关）+ AI 模型配置
 *       3) 设置与隐私（data-htab="settings"）：分组设置行，点击「修改密码」或「永久注销」平滑推入二级子页（← 返回设置）+ 底部退出登录 */
(function () {
  "use strict";
  var IS_APP = !!(window.AtlasApp || /[?&]app=1(?:&|$)/.test(location.search) || (function () { try { return sessionStorage.getItem("atlas.inApp") === "1"; } catch (e) { return false; } })());
  if (IS_APP) return;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var QUOTES = ["山海可平，功不唐捐。", "日拱一卒，功不唐捐。", "把题做对，把心放稳。", "错题是地图，不是判决。", "今天多算一遍，明天少慌一分。", "上岸不是奇迹，是重复。"];
  var me = null, profile = null, drawer = null, scrim = null, btn = null;
  var adminChecked = false, activeTab = "space", subPage = "";

  function api(path, method, body) {
    return fetch(path, {
      method: method || "GET", credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || d.ok === false) throw new Error(d.error || ("HTTP " + r.status));
        return d;
      });
    });
  }

  function avatarSrc() { return profile && profile.avatarAt ? "/api/profile/avatar?v=" + profile.avatarAt : ""; }
  function initial() { return esc((me && me.nickname ? me.nickname.trim().charAt(0) : "") || "观"); }

  function paintButton() {
    if (!btn) return;
    var src = avatarSrc();
    btn.innerHTML = src
      ? '<img src="' + src + '" alt="我的头像">'
      : '<span class="hub-initial">' + initial() + "</span>";
    btn.title = me ? (me.nickname + " · 个人主页") : "登录";
  }

  function countdownNumber() {
    if (!profile || !profile.examDate) return "--";
    var days = Math.ceil((new Date(profile.examDate + "T00:00:00") - new Date(new Date().toDateString())) / 86400000);
    return days >= 0 ? String(days) : "0";
  }

  function daysChip() {
    if (!profile || !profile.examDate) return "";
    var days = Math.ceil((new Date(profile.examDate + "T00:00:00") - new Date(new Date().toDateString())) / 86400000);
    return days >= 0 ? "距初试 " + days + " 天" : "初试已结束";
  }

  function hydrateStats() {
    if (!drawer) return;
    var pEl = drawer.querySelector("#hubStatPapers");
    var vEl = drawer.querySelector("#hubStatWords");
    var dEl = drawer.querySelector("#hubStatDays");
    if (dEl) dEl.textContent = countdownNumber();

    var applyBoot = function (b) {
      if (b && b.ok) {
        if (pEl && Array.isArray(b.attemptsMeta)) pEl.textContent = String(b.attemptsMeta.length);
        if (vEl && b.states && b.states.vocab && b.states.vocab.rec) {
          var rec = b.states.vocab.rec;
          var known = Object.keys(rec).filter(function (k) { return !/^\d+$/.test(k) && rec[k] && (rec[k].l || 0) >= 3; }).length;
          vEl.textContent = String(known);
        }
        return true;
      }
      return false;
    };

    if (window.__atlasBoot) {
      Promise.resolve(window.__atlasBoot).then(function (b) {
        if (!applyBoot(b)) fallbackStats(pEl, vEl);
      }).catch(function () { fallbackStats(pEl, vEl); });
    } else {
      fallbackStats(pEl, vEl);
    }
  }

  function fallbackStats(pEl, vEl) {
    if (window.AtlasUser && window.AtlasUser.attemptsSummary) {
      window.AtlasUser.attemptsSummary().then(function (d) {
        if (pEl) pEl.textContent = String(((d && d.attempts) || []).length);
      }).catch(function () {});
    }
    if (window.AtlasUser && window.AtlasUser.load) {
      window.AtlasUser.load("vocab", { rec: {} }).then(function (v) {
        var rec = (v && v.rec) || {};
        var known = Object.keys(rec).filter(function (k) { return !/^\d+$/.test(k) && rec[k] && (rec[k].l || 0) >= 3; }).length;
        if (vEl) vEl.textContent = String(known);
      }).catch(function () {});
    }
  }

  function say(msg, ok) {
    var el = drawer && drawer.querySelector("#hubMsg");
    if (el) { el.textContent = msg || ""; el.className = "hub-msg" + (ok ? " ok" : ""); }
  }

  function setTab(tab) {
    activeTab = tab;
    subPage = "";
    if (!drawer) return;
    drawer.querySelectorAll("[data-htab]").forEach(function (b) {
      var on = b.getAttribute("data-htab") === tab;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    });
    drawer.querySelectorAll("[data-hpane]").forEach(function (p) {
      p.hidden = p.getAttribute("data-hpane") !== tab;
    });
    paintSettingsSubpage();
    say("");
  }

  function paintSettingsSubpage() {
    if (!drawer) return;
    var root = drawer.querySelector("#hubSetMain");
    var pwBox = drawer.querySelector("#hubSetPwView");
    var delBox = drawer.querySelector("#hubSetDelView");
    var aiBox = drawer.querySelector("#hubSetAiView");
    if (!root) return;
    root.hidden = !!subPage;
    if (pwBox) pwBox.hidden = subPage !== "pw";
    if (delBox) delBox.hidden = subPage !== "del";
    if (aiBox) aiBox.hidden = subPage !== "ai";
  }

  function buildDrawer() {
    scrim = document.createElement("div");
    scrim.className = "hub-scrim";
    scrim.hidden = true;
    scrim.addEventListener("click", closePanel);

    drawer = document.createElement("aside");
    drawer.className = "hub-drawer";
    drawer.setAttribute("aria-label", "个人创作者主页与设置");
    drawer.hidden = true;

    var target = profile ? esc(profile.school || "") + (profile.majorCode ? " · " + esc(profile.majorCode) + " " + esc(profile.majorName || "") : "") : "";
    var motto = profile && profile.motto ? esc(profile.motto) : QUOTES[Math.floor(Date.now() / 86400000) % QUOTES.length];
    var src = avatarSrc();
    var isBeta = me && (me.edition === "beta" || me.role === "admin");

    drawer.innerHTML =
      '<div class="hub-top">' +
        '<span class="hub-handle">@' + esc(me.nickname || "考研人") + '</span>' +
        '<span class="hub-ed-pill' + (isBeta ? ' pro' : '') + '" id="hubTopEd">' + (me.role === "admin" ? "ADMIN" : (isBeta ? "PRO 内测版" : "标准版")) + '</span>' +
        '<button type="button" class="hub-close" id="hubClose" aria-label="关闭个人中心">✕</button>' +
      '</div>' +

      '<div class="hub-creator">' +
        '<div class="hub-ava-ring" id="hubAva" title="点击编辑资料">' +
          '<div class="hub-ava">' + (src ? '<img src="' + src + '" alt="头像">' : '<span class="hub-initial big">' + initial() + '</span>') + '</div>' +
        '</div>' +
        '<div class="hub-cname">' + esc(me.nickname || "同学") + '</div>' +
        '<div class="hub-bio">' + motto + '</div>' +
        '<div class="hub-chips">' +
          (target ? '<span class="hub-chip">' + target + '</span>' : '') +
          (daysChip() ? '<span class="hub-chip">' + daysChip() + '</span>' : '') +
        '</div>' +

        '<div class="hub-stats">' +
          '<a class="hub-stat" href="analytics.html"><b id="hubStatPapers">--</b><span>套卷记录</span></a>' +
          '<a class="hub-stat" href="vocab.html"><b id="hubStatWords">--</b><span>已掌握词</span></a>' +
          '<button type="button" class="hub-stat" id="hubStatDaysBtn"><b id="hubStatDays">' + esc(countdownNumber()) + '</b><span>距初试天</span></button>' +
        '</div>' +

        '<div class="hub-act-row">' +
          '<button type="button" class="hub-pill primary" id="hubEdit">编辑资料</button>' +
          '<a class="hub-pill" href="community.html">社区主页</a>' +
          '<a class="hub-pill adm" id="hubAdmin" href="admin.html" hidden>管理台</a>' +
        '</div>' +
      '</div>' +

      '<nav class="hub-tabs" role="tablist" aria-label="个人中心分组">' +
        '<button type="button" class="on" data-htab="space" role="tab" aria-selected="true">我的空间</button>' +
        '<button type="button" data-htab="prefs" role="tab" aria-selected="false">权益与偏好</button>' +
        '<button type="button" data-htab="settings" role="tab" aria-selected="false">设置与隐私</button>' +
      '</nav>' +

      '<div class="hub-body">' +
        '<!-- Tab 1: 我的空间 (TikTok 宫格) -->' +
        '<section class="hub-pane" data-hpane="space">' +
          '<a class="hub-inbox-card" href="analytics.html" id="hubInboxItem">' +
            '<span class="hub-ib-badge">消息</span>' +
            '<div class="hub-ib-txt"><b>批改与站内通知</b><span id="hubInboxText">暂无新消息 · 点击看学情记录</span></div>' +
            '<span class="hub-arrow">›</span>' +
          '</a>' +
          '<div class="hub-grid">' +
            '<a class="hub-tile" href="vocab.html"><i class="t-ic">词</i><b>Lazy 背词</b><span>发音 · 提示 · 真题句</span></a>' +
            '<a class="hub-tile" href="timeline.html"><i class="t-ic">史</i><b>政治时间轴</b><span>会议 · 著作 · 背诵遮挡</span></a>' +
            '<a class="hub-tile" href="analytics.html"><i class="t-ic">析</i><b>学情分析</b><span>趋势 · 雷达 · 逐题复盘</span></a>' +
            '<a class="hub-tile" href="wrongbook.html"><i class="t-ic">错</i><b>错题与收藏</b><span>间隔复习 · 导出打印</span></a>' +
            '<a class="hub-tile" href="library.html"><i class="t-ic">库</i><b>我的资料库</b><span>真题讲义 · AI 提题</span></a>' +
            '<a class="hub-tile" href="community.html"><i class="t-ic">社</i><b>研友社区</b><span>经验与分享广场</span></a>' +
          '</div>' +
        '</section>' +

        '<!-- Tab 2: 权益与偏好 -->' +
        '<section class="hub-pane" data-hpane="prefs" hidden>' +
          '<div class="hub-edition-pro" id="hubEdition"></div>' +
          '<div class="hub-group">' +
            '<div class="hub-group-title">首页显示模块</div>' +
            '<label class="hub-switch-row"><span>今日学习计划</span><input type="checkbox" class="tk-switch" data-uipref="plan"></label>' +
            '<label class="hub-switch-row"><span>考试节点时间标</span><input type="checkbox" class="tk-switch" data-uipref="axis"></label>' +
            '<label class="hub-switch-row"><span>每日一题卡片</span><input type="checkbox" class="tk-switch" data-uipref="daily"></label>' +
            '<label class="hub-switch-row"><span>顶栏全局搜索</span><input type="checkbox" class="tk-switch" data-uipref="search"></label>' +
          '</div>' +
        '</section>' +

        '<!-- Tab 3: 设置与隐私（带二级推入页） -->' +
        '<section class="hub-pane" data-hpane="settings" hidden>' +
          '<div id="hubSetMain">' +
            '<div class="hub-group">' +
              '<div class="hub-group-title">账号与安全</div>' +
              '<button type="button" class="hub-list-btn" data-sub="pw"><span>修改登录密码</span><span class="hub-arrow">›</span></button>' +
              '<button type="button" class="hub-list-btn" data-sub="ai"><span>AI 批改模型配置</span><span class="hub-arrow">›</span></button>' +
            '</div>' +
            '<div class="hub-group">' +
              '<div class="hub-group-title">数据与隐私</div>' +
              '<button type="button" class="hub-list-btn" id="hubExport"><span>导出全部个人数据 (JSON)</span><span class="hub-arrow">↓</span></button>' +
              '<button type="button" class="hub-list-btn danger" data-sub="del"><span>永久注销账号</span><span class="hub-arrow">›</span></button>' +
            '</div>' +
            '<button type="button" class="hub-logout" id="hubLogout">退出当前登录</button>' +
          '</div>' +

          '<div class="hub-subview" id="hubSetPwView" hidden>' +
            '<button type="button" class="hub-subback" data-sub="">← 返回设置</button>' +
            '<form id="hubPwForm" class="hub-subform">' +
              '<h3>修改密码</h3>' +
              '<input type="password" id="hubOldPw" placeholder="当前旧密码" autocomplete="current-password">' +
              '<input type="password" id="hubNewPw" placeholder="新密码（8–32 位，含字母与数字）" autocomplete="new-password">' +
              '<input type="password" id="hubNewPw2" placeholder="再次确认新密码" autocomplete="new-password">' +
              '<button type="submit" class="hub-act">确认更新密码</button>' +
            '</form>' +
          '</div>' +

          '<div class="hub-subview" id="hubSetAiView" hidden>' +
            '<button type="button" class="hub-subback" data-sub="">← 返回设置</button>' +
            '<div id="hubAiCfg"></div>' +
          '</div>' +

          '<div class="hub-subview" id="hubSetDelView" hidden>' +
            '<button type="button" class="hub-subback" data-sub="">← 返回设置</button>' +
            '<form id="hubDelForm" class="hub-subform">' +
              '<h3 class="danger">永久注销账号</h3>' +
              '<p class="hub-ed-note" style="margin:0 0 10px">将永久清空全部练习记录、收藏错题、笔记与个人资料库，不可恢复。</p>' +
              '<input type="password" id="hubDelPw" placeholder="输入密码确认注销">' +
              '<button type="submit" class="hub-act danger">确认永久注销</button>' +
            '</form>' +
          '</div>' +
        '</section>' +

        '<p class="hub-msg" id="hubMsg"></p>' +
      '</div>';

    document.body.appendChild(scrim);
    document.body.appendChild(drawer);
    renderEdition();
    hydrateStats();

    if (window.AtlasGradeBg) {
      window.AtlasGradeBg.inbox().then(function (list) {
        var unread = (list || []).filter(function (m) { return !m.read; });
        if (!unread.length) return;
        var t = drawer.querySelector("#hubInboxText");
        if (t) t.textContent = unread.length + " 条未读 · 最新：" + (unread[0].title || "批改完成");
        var item0 = drawer.querySelector("#hubInboxItem");
        if (item0 && unread[0] && unread[0].attemptId) item0.href = "analytics.html?attempt=" + encodeURIComponent(unread[0].attemptId);
        if (btn && !btn.querySelector(".hub-dot")) {
          var dot = document.createElement("span");
          dot.className = "hub-dot";
          btn.appendChild(dot);
        }
      }).catch(function () {});
      var inboxItem = drawer.querySelector("#hubInboxItem");
      if (inboxItem) inboxItem.addEventListener("click", function () { window.AtlasGradeBg.markAllRead().catch(function () {}); });
    }
    if (window.AtlasAiCfg) { var aiMount = drawer.querySelector("#hubAiCfg"); if (aiMount) window.AtlasAiCfg.renderSettings(aiMount); }

    drawer.querySelectorAll("[data-uipref]").forEach(function (cb) {
      var k = cb.getAttribute("data-uipref");
      var prefs = { plan: 1, axis: 1, daily: 1, search: 1 };
      try { var raw = JSON.parse(localStorage.getItem("atlas.uiprefs") || "{}"); Object.keys(prefs).forEach(function (x) { if (raw[x] === 0) prefs[x] = 0; }); } catch (e) {}
      cb.checked = !!prefs[k];
      cb.addEventListener("change", function () {
        if (window.AtlasUiPrefs) window.AtlasUiPrefs.set(k, cb.checked);
        else { prefs[k] = cb.checked ? 1 : 0; try { localStorage.setItem("atlas.uiprefs", JSON.stringify(prefs)); } catch (e) {} }
      });
    });

    drawer.querySelectorAll("[data-htab]").forEach(function (b) {
      b.addEventListener("click", function () { setTab(b.getAttribute("data-htab")); });
    });
    drawer.querySelectorAll("[data-sub]").forEach(function (b) {
      b.addEventListener("click", function () { subPage = b.getAttribute("data-sub"); paintSettingsSubpage(); say(""); });
    });

    drawer.querySelector("#hubClose").onclick = closePanel;
    var openProfileEdit = function () {
      closePanel();
      if (window.AtlasProfile && typeof window.AtlasProfile.open === "function") window.AtlasProfile.open();
      else location.href = "index.html#profile";
    };
    drawer.querySelector("#hubEdit").onclick = openProfileEdit;
    drawer.querySelector("#hubAva").onclick = openProfileEdit;
    drawer.querySelector("#hubStatDaysBtn").onclick = openProfileEdit;

    drawer.querySelector("#hubLogout").onclick = function () {
      api("/api/auth/logout", "POST").catch(function () {}).then(function () { location.href = "login.html"; });
    };
    drawer.querySelector("#hubPwForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var oldPw = drawer.querySelector("#hubOldPw").value, n1 = drawer.querySelector("#hubNewPw").value, n2 = drawer.querySelector("#hubNewPw2").value;
      if (!oldPw) return say("请输入旧密码");
      if (!(n1.length >= 8 && n1.length <= 32)) return say("新密码长度需为 8–32 位");
      if (!/[A-Za-z]/.test(n1) || !/\d/.test(n1)) return say("新密码需同时包含字母和数字");
      if (n1 !== n2) return say("两次输入的新密码不一致");
      api("/api/auth/password", "POST", { oldPassword: oldPw, newPassword: n1 })
        .then(function () { e.target.reset(); say("密码已更新", true); subPage = ""; paintSettingsSubpage(); })
        .catch(function (err) { say(err.message); });
    });
    drawer.querySelector("#hubExport").onclick = function () {
      fetch("/api/auth/export", { credentials: "include" }).then(function (res) {
        if (!res.ok) throw new Error("导出失败（HTTP " + res.status + "）");
        return res.blob();
      }).then(function (blob) {
        var url = URL.createObjectURL(blob), a = document.createElement("a");
        a.href = url; a.download = "kaoyan-atlas-export.json";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
        say("已开始下载 JSON 备份", true);
      }).catch(function (err) { say(err.message); });
    };
    drawer.querySelector("#hubDelForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = drawer.querySelector("#hubDelPw").value;
      if (!pw) return say("请输入密码以确认注销");
      if (!window.confirm("确定要永久注销账号吗？全部学习数据将被删除且不可恢复。")) return;
      if (!window.confirm("最后确认一次：真的要注销并删除全部数据吗？")) return;
      api("/api/auth/delete", "POST", { password: pw })
        .then(function () { alert("账号已注销，感谢使用。"); location.href = "register.html"; })
        .catch(function (err) { say(err.message); });
    });
  }

  function renderEdition() {
    var box = drawer && drawer.querySelector("#hubEdition");
    if (!box) return;
    if (me && (me.edition === "beta" || me.role === "admin")) {
      box.innerHTML =
        '<div class="hub-ed-pro-row"><span class="hub-ed-badge">PRO 内测版权益已激活</span></div>' +
        '<p class="hub-ed-note">已解锁全部历年真题 + 模拟卷 + 肖 1000 + 章节同型题全量包，网页端与 App 权益自动同步。</p>';
      var topBadge = drawer.querySelector("#hubTopEd");
      if (topBadge && me.role !== "admin") { topBadge.textContent = "PRO 内测版"; topBadge.classList.add("pro"); }
      return;
    }
    box.innerHTML =
      '<div class="hub-ed-pro-row"><b>标准版权益</b><span class="hub-ed-badge std">基础版</span></div>' +
      '<p class="hub-ed-note">输入内测码即可升级解锁全量题库与模拟卷，立即全端生效。</p>' +
      '<form id="hubBetaForm"><input type="text" id="hubBetaCode" placeholder="ATLAS-XXXXXX" autocomplete="off" spellcheck="false">' +
      '<button type="submit" class="hub-act">立即兑换</button></form>';
    box.querySelector("#hubBetaForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var code = box.querySelector("#hubBetaCode").value.trim();
      if (!code) return say("请输入内测码");
      api("/api/auth/beta", "POST", { code: code })
        .then(function (d) {
          me.edition = d.edition || "beta";
          renderEdition();
          say("升级成功！刷新页面即可加载全量题库", true);
        })
        .catch(function (err) { say(err.message); });
    });
  }

  function openPanel() {
    if (!drawer) buildDrawer();
    scrim.hidden = false;
    drawer.hidden = false;
    requestAnimationFrame(function () { drawer.classList.add("open"); });
    btn.classList.add("open");
    setTab(activeTab || "space");
    if (!adminChecked) {
      adminChecked = true;
      fetch("/api/admin", { credentials: "include" }).then(function (r) {
        if (r.ok) { var a = drawer.querySelector("#hubAdmin"); if (a) a.hidden = false; }
      }).catch(function () {});
    }
  }
  function closePanel() {
    if (drawer) { drawer.classList.remove("open"); drawer.hidden = true; }
    if (scrim) scrim.hidden = true;
    if (btn) btn.classList.remove("open");
  }

  function mount() {
    var chip = document.getElementById("authChip");
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hub-btn";
    btn.setAttribute("aria-label", "个人中心");
    if (chip && chip.parentElement) {
      chip.parentElement.replaceChild(btn, chip);
    } else {
      var header = document.querySelector("header");
      if (!header) return;
      var wrap = document.createElement("div");
      wrap.className = "hub-wrap";
      wrap.appendChild(btn);
      header.appendChild(wrap);
    }
    if (!me) {
      btn.classList.add("hub-guest");
      btn.innerHTML = '<span class="hub-login">登录</span>';
      btn.onclick = function () { location.href = "login.html?next=" + encodeURIComponent(location.pathname + location.search); };
      return;
    }
    paintButton();
    btn.onclick = function (e) { e.stopPropagation(); drawer && !drawer.hidden ? closePanel() : openPanel(); };
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closePanel(); });
  }

  window.addEventListener("atlas:avatar", function (e) {
    if (!profile) profile = {};
    profile.avatarAt = (e.detail && e.detail.avatarAt) || 0;
    paintButton();
    if (drawer) { drawer.remove(); drawer = null; }
    if (scrim) { scrim.remove(); scrim = null; }
  });
  window.AtlasHub = { refresh: function () { location.reload(); } };

  function boot() {
    if (window.__atlasBoot) {
      Promise.resolve(window.__atlasBoot).then(function (b) {
        if (b && b.ok) {
          me = b.user || null;
          profile = b.profile || null;
          mount();
          return;
        }
        return fallbackBoot();
      }).catch(fallbackBoot);
      return;
    }
    fallbackBoot();
  }
  function fallbackBoot() {
    var mePromise = (window.AtlasUser && window.AtlasUser.ready)
      ? window.AtlasUser.ready.then(function (u) { return { user: u }; }).catch(function () { return { user: null }; })
      : api("/api/auth/me");
    mePromise.then(function (d) {
      me = d.user || null;
      if (!me) { mount(); return; }
      if (window.__profilePromise) {
        return Promise.resolve(window.__profilePromise).then(function (p) { profile = (p && p.profile) || null; }).catch(function () {}).then(mount);
      }
      return api("/api/profile").then(function (p) { profile = p.profile || null; }).catch(function () {}).then(mount);
    }).catch(function () { me = null; mount(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
