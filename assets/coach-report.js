/* ============================================================
 * 结构化 AI 教学分析 & 学情教练渲染器（Web 学情页 & App 共用）
 * 功能：
 *   - 渲染五段式诊断报告：诊断结论 / 薄弱归组 / 错因解剖 / 复盘行动清单 / 下周提分配比
 *   - 支持点击题号直达原题精看（onJumpQuestion）、复盘动作打卡持久化（localStorage）
 *   - 支持一键复制纯文本报告与基于本份报告的多轮追问对话（/api/coach）
 *   - 纯文本兜底美化（老数据或结构化降级时，自动高亮并链接题号）
 *   - 不含任何外链或 target="_blank"，App 隔离安全
 * ============================================================ */
(function () {
  'use strict';

  var RATIO_COLORS = ['#A8342A', '#B8860B', '#3E7A4E', '#3E6598'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function cleanText(s) {
    if (window.AtlasPlain && typeof window.AtlasPlain.clean === 'function') {
      return window.AtlasPlain.clean(s);
    }
    return String(s == null ? '' : s).trim();
  }

  function fmtTime(ts) {
    if (!ts) return '';
    try {
      var d = new Date(ts);
      if (isNaN(d.getTime())) return '';
      var pad = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    } catch (_) { return ''; }
  }

  function levelCls(lvl) {
    if (lvl === '冲刺稳健') return 'good';
    if (lvl === '稳步上升') return 'teal';
    if (lvl === '基础急补') return 'bad';
    return 'warn';
  }

  function sevLabel(sev) {
    if (sev === 'high') return '重灾区';
    if (sev === 'low') return '轻度';
    return '中频';
  }

  function qPillsHtml(qs, canJump) {
    if (!Array.isArray(qs) || !qs.length) return '';
    return '<div class="cr-qpills">' + qs.map(function (n) {
      return canJump
        ? '<button type="button" class="cr-qpill" data-cr-jump="' + Number(n) + '">第 ' + Number(n) + ' 题 →</button>'
        : '<span class="cr-qpill static">第 ' + Number(n) + ' 题</span>';
    }).join('') + '</div>';
  }

  function linkQuestionsInEscaped(escapedText, canJump) {
    if (!canJump) return escapedText;
    return escapedText.replace(/第\s*(\d{1,3})\s*题/g, function (m, num) {
      return '<button type="button" class="cr-qpill inline" data-cr-jump="' + Number(num) + '">第 ' + Number(num) + ' 题</button>';
    });
  }

  function loadChecklist(key) {
    if (!key) return {};
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; }
    catch (_) { return {}; }
  }

  function saveChecklist(key, map) {
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(map || {})); } catch (_) {}
  }

  function plainText(data) {
    if (!data) return '';
    if (typeof data === 'string') return cleanText(data);
    if (data.reply && typeof data.reply === 'string' && !data.structured) return cleanText(data.reply);
    var s = data.structured;
    if (!s || !s.verdict) return cleanText(data.reply || '');
    var parts = [];
    parts.push('【核心结论 · ' + (s.verdict.level || '') + '】' + (s.verdict.headline || ''));
    if (s.verdict.scoreSummary) parts.push(s.verdict.scoreSummary);
    if (s.verdict.topPriority) parts.push('头号短板：' + s.verdict.topPriority);
    if (Array.isArray(s.weakClusters) && s.weakClusters.length) {
      parts.push('薄弱模块诊断：\n' + s.weakClusters.map(function (c, i) {
        return (i + 1) + '. ' + c.group + (c.lostSummary ? '（' + c.lostSummary + '）' : '') +
          (c.questions && c.questions.length ? ' [第' + c.questions.join('、') + '题]' : '') +
          '：' + (c.pattern || '') + (c.fix ? ' 建议：' + c.fix : '');
      }).join('\n'));
    }
    if (Array.isArray(s.errorCauses) && s.errorCauses.length) {
      parts.push('错因解剖：\n' + s.errorCauses.map(function (e) {
        return e.tag + '（' + (e.share || '次因') + '）' +
          (e.questions && e.questions.length ? ' [第' + e.questions.join('、') + '题]' : '') +
          '：' + (e.evidence || '') + (e.remedy ? ' 纠偏：' + e.remedy : '');
      }).join('\n'));
    }
    if (Array.isArray(s.actionPlan) && s.actionPlan.length) {
      parts.push('复盘行动清单：\n' + s.actionPlan.map(function (a, i) {
        return '第' + (a.step || i + 1) + '步 ' + (a.title || '') + (a.duration ? '（' + a.duration + '）' : '') +
          (a.questions && a.questions.length ? ' [第' + a.questions.join('、') + '题]' : '') +
          '：' + (a.detail || '');
      }).join('\n'));
    }
    if (s.nextWeek) {
      var rStr = (s.nextWeek.ratios || []).map(function (r) { return r.label + ' ' + r.percent + '%'; }).join(' / ');
      parts.push('下周提分配比（目标 ' + (s.nextWeek.targetRate || '') + '）：' + rStr + '\n' + (s.nextWeek.schedule || ''));
    }
    return parts.join('\n\n').trim();
  }

  function copyString(txt, btn) {
    var done = function () {
      if (!btn) return;
      var old = btn.textContent;
      btn.textContent = '已复制 ✓';
      setTimeout(function () { btn.textContent = old; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done).catch(function () { fallbackCopy(txt); done(); });
    } else { fallbackCopy(txt); done(); }
  }

  function fallbackCopy(txt) {
    try {
      var ta = document.createElement('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    } catch (_) {}
  }

  function render(host, rawData, opts) {
    if (!host) return;
    opts = opts || {};
    var data = (typeof rawData === 'string') ? { reply: rawData, structured: null } : (rawData || {});
    if (!Array.isArray(data.followUpTurns)) data.followUpTurns = [];
    var s = data.structured && data.structured.verdict ? data.structured : null;
    var canJump = typeof opts.onJumpQuestion === 'function';
    var ts = fmtTime(data.updatedAt);
    var checked = loadChecklist(opts.checklistKey);
    var followUps = (s && Array.isArray(s.followUps) && s.followUps.length)
      ? s.followUps
      : ['最该先重做的题目怎么入手？', '同类题再做错怎么定位断点？', '下周时间不够时如何裁剪复盘量？'];

    var bodyHtml = '';
    if (s) {
      var v = s.verdict;
      var clustersHtml = (s.weakClusters && s.weakClusters.length)
        ? '<div class="cr-sec"><div class="cr-sec-head"><b>薄弱模块定位</b><span>按当前科目口径归并</span></div>' +
          '<div class="cr-clusters">' + s.weakClusters.map(function (c) {
            var sev = c.severity === 'high' ? 'high' : c.severity === 'low' ? 'low' : 'medium';
            return '<div class="cr-cluster sev-' + sev + '">' +
              '<div class="cr-cl-top">' +
                '<span class="cr-sev ' + sev + '">' + sevLabel(sev) + '</span>' +
                '<b class="cr-cl-name">' + esc(c.group) + '</b>' +
                (c.lostSummary ? '<span class="cr-cl-lost">' + esc(c.lostSummary) + '</span>' : '') +
              '</div>' +
              qPillsHtml(c.questions, canJump) +
              (c.pattern ? '<p class="cr-cl-txt"><em>规律：</em>' + esc(c.pattern) + '</p>' : '') +
              (c.fix ? '<p class="cr-cl-fix"><em>补救：</em>' + esc(c.fix) + '</p>' : '') +
            '</div>';
          }).join('') + '</div></div>'
        : '';

      var causesHtml = (s.errorCauses && s.errorCauses.length)
        ? '<div class="cr-sec"><div class="cr-sec-head"><b>错因解剖</b><span>只列有数据支撑的类别</span></div>' +
          '<div class="cr-causes">' + s.errorCauses.map(function (c) {
            var shCls = c.share === '主因' ? 'main' : c.share === '偶发' ? 'minor' : 'mid';
            return '<div class="cr-cause">' +
              '<div class="cr-cause-head">' +
                '<span class="cr-share ' + shCls + '">' + esc(c.share || '次因') + '</span>' +
                '<b>' + esc(c.tag) + '</b>' +
              '</div>' +
              qPillsHtml(c.questions, canJump) +
              (c.evidence ? '<p class="cr-cause-ev">' + esc(c.evidence) + '</p>' : '') +
              (c.remedy ? '<p class="cr-cause-rem"><em>纠偏：</em>' + esc(c.remedy) + '</p>' : '') +
            '</div>';
          }).join('') + '</div></div>'
        : '';

      var doneCount = 0;
      var actionsArr = Array.isArray(s.actionPlan) ? s.actionPlan : [];
      actionsArr.forEach(function (a, i) { if (checked[String(a.step || i + 1)]) doneCount++; });
      var actionsHtml = actionsArr.length
        ? '<div class="cr-sec"><div class="cr-sec-head"><b>可执行复盘清单</b><span id="crActProg">已完成 ' + doneCount + ' / ' + actionsArr.length + '</span></div>' +
          '<div class="cr-actions">' + actionsArr.map(function (a, i) {
            var k = String(a.step || i + 1);
            var isDone = !!checked[k];
            return '<div class="cr-step' + (isDone ? ' done' : '') + '" data-cr-step="' + esc(k) + '">' +
              '<label class="cr-step-chk"><input type="checkbox"' + (isDone ? ' checked' : '') + '><span>第 ' + (a.step || i + 1) + ' 步</span></label>' +
              '<div class="cr-step-body">' +
                '<div class="cr-step-top"><b>' + esc(a.title) + '</b>' + (a.duration ? '<span class="cr-dur">' + esc(a.duration) + '</span>' : '') + '</div>' +
                qPillsHtml(a.questions, canJump) +
                (a.detail ? '<p class="cr-step-det">' + esc(a.detail) + '</p>' : '') +
              '</div>' +
            '</div>';
          }).join('') + '</div></div>'
        : '';

      var ratios = (s.nextWeek && Array.isArray(s.nextWeek.ratios)) ? s.nextWeek.ratios : [];
      var nextWeekHtml = s.nextWeek
        ? '<div class="cr-sec cr-nextweek">' +
            '<div class="cr-sec-head"><b>下周时间配比与节奏</b><span class="cr-target">下阶段目标：' + esc(s.nextWeek.targetRate || '') + '</span></div>' +
            (ratios.length
              ? '<div class="cr-ratiobar">' + ratios.map(function (r, idx) {
                  return '<i style="width:' + Number(r.percent) + '%;background:' + RATIO_COLORS[idx % RATIO_COLORS.length] + '" title="' + esc(r.label + ' ' + r.percent + '%') + '"></i>';
                }).join('') + '</div>' +
                '<div class="cr-ratioleg">' + ratios.map(function (r, idx) {
                  return '<span><i style="background:' + RATIO_COLORS[idx % RATIO_COLORS.length] + '"></i>' + esc(r.label) + ' <b>' + Number(r.percent) + '%</b></span>';
                }).join('') + '</div>'
              : '') +
            (s.nextWeek.schedule ? '<p class="cr-schedule">' + esc(s.nextWeek.schedule) + '</p>' : '') +
          '</div>'
        : '';

      bodyHtml =
        '<div class="cr-verdict">' +
          '<div class="cr-v-top">' +
            '<span class="cr-badge ' + levelCls(v.level) + '">' + esc(v.level || '诊断报告') + '</span>' +
            (ts ? '<span class="cr-time">' + esc(ts) + '</span>' : '') +
            '<button type="button" class="cr-copy-btn" id="crCopyBtn">复制报告</button>' +
          '</div>' +
          '<h3 class="cr-headline">' + esc(v.headline) + '</h3>' +
          (v.scoreSummary ? '<p class="cr-v-sum">' + esc(v.scoreSummary) + '</p>' : '') +
          (v.topPriority ? '<div class="cr-priority"><b>头号突破口：</b><span>' + esc(v.topPriority) + '</span></div>' : '') +
        '</div>' +
        clustersHtml + causesHtml + actionsHtml + nextWeekHtml;
    } else {
      var rawReply = cleanText(data.reply || '');
      var paras = rawReply.split(/\n{2,}/).filter(Boolean);
      if (!paras.length && rawReply) paras = [rawReply];
      bodyHtml =
        '<div class="cr-fallback">' +
          '<div class="cr-v-top">' +
            '<span class="cr-badge teal">AI 教学分析</span>' +
            (ts ? '<span class="cr-time">' + esc(ts) + '</span>' : '') +
            '<button type="button" class="cr-copy-btn" id="crCopyBtn">复制报告</button>' +
          '</div>' +
          '<div class="cr-fallback-body">' +
            (paras.length
              ? paras.map(function (p) { return '<p>' + linkQuestionsInEscaped(esc(p), canJump) + '</p>'; }).join('')
              : '<p>暂未生成有效内容，请点击上方按钮重新生成。</p>') +
          '</div>' +
        '</div>';
    }

    var chatHtml =
      '<div class="cr-chat">' +
        '<div class="cr-sec-head"><b>继续追问 AI 教练</b><span>紧扣本份数据继续深挖</span></div>' +
        '<div class="cr-chips">' + followUps.map(function (q) {
          return '<button type="button" class="cr-chip" data-cr-ask="' + esc(q) + '">' + esc(q) + '</button>';
        }).join('') + '</div>' +
        '<div class="cr-thread" id="crThread"' + (data.followUpTurns.length ? '' : ' hidden') + '>' +
          data.followUpTurns.map(function (t) {
            return '<div class="cr-msg ' + (t.role === 'user' ? 'user' : 'ai') + '">' +
              '<span class="cr-mrole">' + (t.role === 'user' ? '我' : '教练') + '</span>' +
              '<div class="cr-mbubble">' + linkQuestionsInEscaped(esc(cleanText(t.content)), canJump) + '</div>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<div class="cr-compose">' +
          '<input type="text" id="crAskInput" maxlength="500" placeholder="比如：第 3 题这种丢分后面该怎么练？">' +
          '<button type="button" id="crAskSend">追问</button>' +
        '</div>' +
      '</div>';

    host.hidden = false;
    host.innerHTML = '<div class="cr-report' + (opts.compact ? ' is-compact' : '') + '">' + bodyHtml + chatHtml + '</div>';

    if (typeof opts.renderMath === 'function') {
      try { opts.renderMath(host); } catch (_) {}
    } else if (window.AtlasKatex && window.AtlasKatex.render) {
      try { window.AtlasKatex.render(host); } catch (_) {}
    }

    var copyBtn = host.querySelector('#crCopyBtn');
    if (copyBtn) copyBtn.addEventListener('click', function () { copyString(plainText(data), copyBtn); });

    if (canJump) {
      host.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-cr-jump]');
        if (!btn) return;
        var qn = Number(btn.getAttribute('data-cr-jump'));
        if (qn > 0) opts.onJumpQuestion(qn);
      });
    }

    host.querySelectorAll('[data-cr-step] input[type="checkbox"]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        var row = chk.closest('[data-cr-step]');
        var k = row && row.getAttribute('data-cr-step');
        if (!k) return;
        if (chk.checked) checked[k] = 1;
        else delete checked[k];
        row.classList.toggle('done', chk.checked);
        saveChecklist(opts.checklistKey, checked);
        var prog = host.querySelector('#crActProg');
        if (prog) {
          var total = host.querySelectorAll('[data-cr-step]').length;
          var done = host.querySelectorAll('[data-cr-step].done').length;
          prog.textContent = '已完成 ' + done + ' / ' + total;
        }
      });
    });

    var inp = host.querySelector('#crAskInput');
    var sendBtn = host.querySelector('#crAskSend');
    var thread = host.querySelector('#crThread');
    var busy = false;

    function appendTurn(role, text) {
      if (!thread) return null;
      thread.hidden = false;
      var div = document.createElement('div');
      div.className = 'cr-msg ' + (role === 'user' ? 'user' : 'ai');
      div.innerHTML = '<span class="cr-mrole">' + (role === 'user' ? '我' : '教练') + '</span>' +
        '<div class="cr-mbubble">' + (text === null ? '<span class="cr-typing">教练思考中…</span>' : linkQuestionsInEscaped(esc(cleanText(text)), canJump)) + '</div>';
      thread.appendChild(div);
      if (text !== null) {
        if (typeof opts.renderMath === 'function') { try { opts.renderMath(div); } catch (_) {} }
        else if (window.AtlasKatex && window.AtlasKatex.render) { try { window.AtlasKatex.render(div); } catch (_) {} }
      }
      thread.scrollTop = thread.scrollHeight;
      return div;
    }

    async function askCoach(qText) {
      var q = String(qText != null ? qText : (inp && inp.value) || '').trim();
      if (!q || busy) return;
      if (qText == null && inp) inp.value = '';
      busy = true;
      if (sendBtn) sendBtn.disabled = true;
      if (inp) inp.disabled = true;
      appendTurn('user', q);
      data.followUpTurns.push({ role: 'user', content: q });
      var waitRow = appendTurn('ai', null);

      try {
        var reqMsgs;
        if (data.conversationId) {
          reqMsgs = [{ role: 'user', content: q }];
        } else {
          var seedReport = plainText(data);
          reqMsgs = (seedReport ? [{ role: 'assistant', content: seedReport }] : []).concat(data.followUpTurns);
        }
        var ctx = Object.assign({}, opts.context || {}, { structured: false });
        var resp = await window.AtlasUser.json('/api/coach', 'POST', {
          conversationId: data.conversationId || undefined,
          context: ctx,
          messages: reqMsgs
        });
        if (resp && resp.conversationId) data.conversationId = resp.conversationId;
        var answer = (resp && resp.reply) || '教练暂时没有返回内容，请再试一次。';
        data.followUpTurns.push({ role: 'assistant', content: answer });
        if (waitRow) {
          var bub = waitRow.querySelector('.cr-mbubble');
          if (bub) bub.innerHTML = linkQuestionsInEscaped(esc(cleanText(answer)), canJump);
          if (typeof opts.renderMath === 'function') { try { opts.renderMath(waitRow); } catch (_) {} }
          else if (window.AtlasKatex && window.AtlasKatex.render) { try { window.AtlasKatex.render(waitRow); } catch (_) {} }
        }
      } catch (err) {
        data.followUpTurns.pop();
        if (waitRow) {
          var errBub = waitRow.querySelector('.cr-mbubble');
          if (errBub) errBub.textContent = '追问失败：' + (err && err.message ? err.message : '请稍后重试');
        }
        if (qText == null && inp) inp.value = q;
      } finally {
        busy = false;
        if (sendBtn) sendBtn.disabled = false;
        if (inp) { inp.disabled = false; inp.focus(); }
      }
    }

    host.querySelectorAll('[data-cr-ask]').forEach(function (chip) {
      chip.addEventListener('click', function () { askCoach(chip.getAttribute('data-cr-ask')); });
    });
    if (sendBtn) sendBtn.addEventListener('click', function () { askCoach(null); });
    if (inp) inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askCoach(null); }
    });
  }

  window.AtlasCoachReport = { render: render, plainText: plainText };
})();
