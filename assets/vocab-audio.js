/* ============================================================
 * 考研词汇共享音频与词典格式化工具（网页端 & App 共用）
 * 提供：
 *   - speakWord(word, opts): 优先标准真人/词典发音（美音/英音可切），失败自动回退 Web Speech API
 *   - speakSentence(sentence, opts): 真题例句整句朗读
 *   - stop(): 停止当前发音
 *   - highlightWord(sentence, word, matchedToken): 安全高亮句子中的目标词及常见屈折形
 *   - formatPosMeanings(rawDm, fallbackM): 解析 ECDICT 多行词性释义为 [{ pos, text }]
 *   - formatForms(exchangeStr): 解析词形变化字符串为 [{ label, value }]
 * ============================================================ */
(function () {
  "use strict";
  if (window.AtlasVocabAudio) return;

  var curAudio = null;
  var curFallbackTimer = 0;
  var playSeq = 0;
  var resolvedUrlCache = {};

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function stop() {
    playSeq++;
    if (curFallbackTimer) {
      clearTimeout(curFallbackTimer);
      curFallbackTimer = 0;
    }
    if (curAudio) {
      try {
        curAudio.onended = null;
        curAudio.onerror = null;
        curAudio.onplaying = null;
        curAudio.pause();
        curAudio.src = "";
      } catch (_) {}
      curAudio = null;
    }
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
  }

  function pickVoice(langCode) {
    try {
      if (!window.speechSynthesis || !window.speechSynthesis.getVoices) return null;
      var voices = window.speechSynthesis.getVoices() || [];
      var target = langCode.toLowerCase();
      var exact = voices.filter(function (v) { return String(v.lang || "").toLowerCase().indexOf(target) === 0; });
      if (!exact.length) exact = voices.filter(function (v) { return String(v.lang || "").toLowerCase().indexOf("en") === 0; });
      if (!exact.length) return null;
      var natural = exact.filter(function (v) { return /natural|neural|google|microsoft|samantha|daniel|karen/i.test(v.name || ""); });
      return natural[0] || exact[0];
    } catch (_) {
      return null;
    }
  }

  function speakViaSpeech(text, opts) {
    if (!text || typeof window === "undefined" || !window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") {
      if (opts && opts.onEnd) opts.onEnd();
      return false;
    }
    try {
      var u = new SpeechSynthesisUtterance(String(text));
      var lang = opts && opts.accent === "uk" ? "en-GB" : "en-US";
      u.lang = lang;
      u.rate = (opts && opts.rate) || 0.92;
      var voice = pickVoice(lang);
      if (voice) u.voice = voice;
      u.onstart = function () { if (opts && opts.onStart) opts.onStart(); };
      u.onend = function () { if (opts && opts.onEnd) opts.onEnd(); };
      u.onerror = function () { if (opts && opts.onEnd) opts.onEnd(); };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      return true;
    } catch (_) {
      if (opts && opts.onEnd) opts.onEnd();
      return false;
    }
  }

  function buildWordAudioUrls(w, accent) {
    var urls = [];
    var slug = String(w || "").trim().toLowerCase();
    var isSingleWord = /^[a-z][a-z'-]{0,40}$/.test(slug);
    var p1 = isSingleWord ? slug.charAt(0) : "";
    var p2 = isSingleWord ? (slug.length >= 2 ? slug.slice(0, 2) : slug) : "";

    function pushUnique(u) {
      if (u && urls.indexOf(u) < 0) urls.push(u);
    }

    var cacheKey = (accent === "uk" ? "uk:" : "us:") + slug;
    if (resolvedUrlCache[cacheKey]) pushUnique(resolvedUrlCache[cacheKey]);

    if (accent === "uk") {
      // Preserve Youdao UK human pronunciation first, then studio dictionary fallbacks
      pushUnique("https://dict.youdao.com/dictvoice?audio=" + encodeURIComponent(w) + "&type=1");
      if (isSingleWord) {
        pushUnique("https://media-audio1.baydn.com/uk/" + p1 + "/" + p2 + "/" + slug + "_v3.mp3");
        pushUnique("https://media-audio1.baydn.com/uk/" + p1 + "/" + p2 + "/" + slug + ".mp3");
      }
    } else {
      // US English: studio human dictionary audio first (HD v3 -> standard mp3), then Youdao fallback
      if (isSingleWord) {
        pushUnique("https://media-audio1.baydn.com/us/" + p1 + "/" + p2 + "/" + slug + "_v3.mp3");
        pushUnique("https://media-audio1.baydn.com/us/" + p1 + "/" + p2 + "/" + slug + ".mp3");
      }
      pushUnique("https://dict.youdao.com/dictvoice?audio=" + encodeURIComponent(w) + "&type=2");
    }
    return urls;
  }

  function speakWord(word, opts) {
    opts = opts || {};
    if (opts.enabled === false) return;
    var w = String(word || "").trim();
    if (!w) return;
    stop();

    var mySeq = playSeq;
    var canAudio = typeof Audio !== "undefined" && w.length <= 48 && !/[<>]/.test(w) && (typeof navigator === "undefined" || navigator.onLine !== false);
    if (!canAudio) {
      speakViaSpeech(w, opts);
      return;
    }

    var accent = opts.accent === "uk" ? "uk" : "us";
    var cacheKey = accent + ":" + w.toLowerCase();
    var urls = buildWordAudioUrls(w, accent);

    function cleanupCur() {
      if (curFallbackTimer) { clearTimeout(curFallbackTimer); curFallbackTimer = 0; }
      if (curAudio) {
        try {
          curAudio.onplaying = null;
          curAudio.onended = null;
          curAudio.onerror = null;
          curAudio.pause();
          curAudio.src = "";
        } catch (_) {}
        curAudio = null;
      }
    }

    function tryUrl(idx) {
      if (mySeq !== playSeq) return;
      if (idx >= urls.length) {
        cleanupCur();
        speakViaSpeech(w, opts);
        return;
      }

      var url = urls[idx];
      var settled = false;
      function advance() {
        if (settled || mySeq !== playSeq) return;
        settled = true;
        cleanupCur();
        tryUrl(idx + 1);
      }

      try {
        var audio = new Audio(url);
        curAudio = audio;
        audio.preload = "auto";
        audio.onplaying = function () {
          if (settled || mySeq !== playSeq) return;
          settled = true;
          if (curFallbackTimer) { clearTimeout(curFallbackTimer); curFallbackTimer = 0; }
          resolvedUrlCache[cacheKey] = url;
          if (opts.onStart) opts.onStart();
        };
        audio.onended = function () {
          if (mySeq !== playSeq) return;
          curAudio = null;
          if (opts.onEnd) opts.onEnd();
        };
        audio.onerror = advance;
        curFallbackTimer = setTimeout(advance, idx === 0 ? 2200 : 1800);
        var p = audio.play();
        if (p && typeof p.catch === "function") p.catch(advance);
      } catch (_) {
        advance();
      }
    }

    tryUrl(0);
  }

  function speakSentence(sentence, opts) {
    opts = opts || {};
    if (opts.enabled === false) return;
    var s = String(sentence || "").trim();
    if (!s) return;
    stop();
    speakViaSpeech(s, {
      accent: opts.accent || "us",
      rate: opts.rate || 0.94,
      onStart: opts.onStart,
      onEnd: opts.onEnd
    });
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function buildWordPattern(word, matchedToken) {
    var forms = [];
    function add(x) {
      var t = String(x || "").trim();
      if (t && forms.indexOf(t) < 0) forms.push(t);
    }
    add(matchedToken);
    var base = String(word || "").trim();
    if (base) {
      add(base);
      if (/^[a-zA-Z]+$/.test(base)) {
        add(base + "s");
        add(base + "es");
        add(base + "ed");
        add(base + "d");
        add(base + "ing");
        add(base + "er");
        add(base + "est");
        add(base + "ly");
        if (base.slice(-1) === "e" && base.length > 2) {
          add(base.slice(0, -1) + "ing");
          add(base.slice(0, -1) + "ed");
          add(base.slice(0, -1) + "ation");
        }
        if (base.slice(-1) === "y" && base.length > 2) {
          add(base.slice(0, -1) + "ies");
          add(base.slice(0, -1) + "ied");
          add(base.slice(0, -1) + "ily");
        }
      }
    }
    if (!forms.length) return null;
    forms.sort(function (a, b) { return b.length - a.length; });
    return new RegExp("\\b(" + forms.map(escapeRegex).join("|") + ")\\b", "gi");
  }

  function highlightWord(sentence, word, matchedToken) {
    var raw = String(sentence || "");
    var re = buildWordPattern(word, matchedToken);
    if (!re) return escHtml(raw);
    var out = "";
    var last = 0;
    var m;
    while ((m = re.exec(raw)) !== null) {
      if (m.index > last) out += escHtml(raw.slice(last, m.index));
      out += '<mark class="vhl">' + escHtml(m[0]) + "</mark>";
      last = m.index + m[0].length;
    }
    if (last < raw.length) out += escHtml(raw.slice(last));
    return out;
  }

  function formatPosMeanings(rawDm, fallbackM) {
    var text = String(rawDm || "").replace(/\\r|\\n/g, "\n").trim();
    if (!text) return fallbackM ? [{ pos: "", text: String(fallbackM).trim() }] : [];
    var lines = text.split(/\r?\n+/).map(function (ln) { return ln.trim(); }).filter(Boolean);
    var general = lines.filter(function (ln) { return !/^\[[^\]]+\]/.test(ln); });
    var picked = general.length ? general : lines;
    var items = picked.map(function (ln) {
      var m = /^([a-z]{1,6}\.)\s*(.*)$/i.exec(ln);
      if (m) return { pos: m[1], text: m[2].trim() };
      return { pos: "", text: ln };
    }).filter(function (x) { return x.text; });
    if (!items.length && fallbackM) return [{ pos: "", text: String(fallbackM).trim() }];
    return items.slice(0, 6);
  }

  var FORM_LABELS = { p: "过去式", d: "过去分词", i: "现在分词", "3": "三单", s: "复数", r: "比较级", t: "最高级" };
  function formatForms(exchangeStr) {
    if (!exchangeStr) return [];
    var out = [];
    String(exchangeStr).split("/").forEach(function (seg) {
      var idx = seg.indexOf(":");
      if (idx <= 0) return;
      var k = seg.slice(0, idx), v = seg.slice(idx + 1).trim();
      if (FORM_LABELS[k] && v) out.push({ label: FORM_LABELS[k], value: v });
    });
    return out;
  }

  window.AtlasVocabAudio = {
    speakWord: speakWord,
    speakSentence: speakSentence,
    stop: stop,
    highlightWord: highlightWord,
    formatPosMeanings: formatPosMeanings,
    formatForms: formatForms
  };
})();
