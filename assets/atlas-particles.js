/* ============================================================
   KAOYAN ATLAS · 旗舰交互式粒子星图引擎（Canvas HiDPI 60fps）
   四层视觉体系：
   1. 呼吸感环境光晕（随所选学科主题色平滑插值）
   2. 远 / 中 / 近三层景深粒子，带平滑正弦漩涡漂移与星芒闪烁
   3. 空间网格邻接星网连线 + 165px 光标引力场与磁吸光丝
   4. 点击星图空白处的冲击波纹与节点散射响应
   支持 document.hidden / reader-open 自动休眠，及 reduced-motion 静态首帧。
   ============================================================ */
(function () {
  'use strict';

  var host = document.getElementById('atlasField');
  if (!host) return;

  var canvas = document.createElement('canvas');
  canvas.className = 'atlas-particle-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';
  host.innerHTML = '';
  host.appendChild(canvas);

  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var DEFAULT_HEX = '#B8860B';
  var SEC_HEX = '#A8342A';
  var TERT_HEX = '#3E6598';

  function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '').trim();
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return [184, 134, 11];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  var curRgb = hexToRgb(DEFAULT_HEX);
  var targetRgb = curRgb.slice();
  var secRgb = hexToRgb(SEC_HEX);
  var tertRgb = hexToRgb(TERT_HEX);

  var W = 0, H = 0, DPR = 1;
  var particles = [];
  var ripples = [];
  var pointer = { x: -9999, y: -9999, active: false };
  var rafId = null;
  var t = 0;

  var reduceMotion = function () {
    return document.documentElement.classList.contains('motion-off') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };

  function makeParticles() {
    var area = Math.max(1, W * H);
    var targetCount = Math.max(46, Math.min(96, Math.round(area / 16500)));
    particles = [];
    for (var i = 0; i < targetCount; i++) {
      var plane = i % 7 === 0 ? 2 : (i % 3 === 0 ? 1 : 0); // 0=far, 1=mid, 2=hero near
      var speed = plane === 2 ? 0.34 : plane === 1 ? 0.22 : 0.13;
      var rad = plane === 2 ? (1.8 + Math.random() * 1.4) : plane === 1 ? (1.1 + Math.random() * 0.9) : (0.7 + Math.random() * 0.6);
      var ang = Math.random() * Math.PI * 2;
      particles.push({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        r: rad,
        plane: plane,
        phase: Math.random() * Math.PI * 2,
        tone: i % 5 === 0 ? 1 : i % 7 === 0 ? 2 : 0, // 0=accent, 1=vermilion, 2=indigo
      });
    }
  }

  function resize() {
    var rect = host.getBoundingClientRect();
    W = Math.max(320, Math.round(rect.width || window.innerWidth));
    H = Math.max(240, Math.round(rect.height || window.innerHeight));
    DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (!particles.length || Math.abs(particles.length - Math.max(46, Math.min(96, Math.round((W * H) / 16500)))) > 12) {
      makeParticles();
    }
  }

  function toneColor(tone, alpha) {
    var rgb = tone === 1 ? secRgb : tone === 2 ? tertRgb : curRgb;
    return 'rgba(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ',' + alpha.toFixed(3) + ')';
  }

  function drawOrbs() {
    var orbs = [
      { x: W * (0.20 + 0.05 * Math.sin(t * 0.004)), y: H * (0.28 + 0.06 * Math.cos(t * 0.003)), r: Math.max(W, H) * 0.32, tone: 0, a: 0.11 },
      { x: W * (0.78 + 0.04 * Math.cos(t * 0.0035)), y: H * (0.32 + 0.05 * Math.sin(t * 0.0045)), r: Math.max(W, H) * 0.28, tone: 2, a: 0.075 },
      { x: W * (0.55 + 0.06 * Math.sin(t * 0.003 + 2)), y: H * (0.76 + 0.04 * Math.cos(t * 0.004 + 1)), r: Math.max(W, H) * 0.26, tone: 1, a: 0.07 },
    ];
    for (var i = 0; i < orbs.length; i++) {
      var o = orbs[i];
      var g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
      g.addColorStop(0, toneColor(o.tone, o.a));
      g.addColorStop(0.55, toneColor(o.tone, o.a * 0.35));
      g.addColorStop(1, toneColor(o.tone, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function stepParticles(animate) {
    for (var k = 0; k < 3; k++) curRgb[k] += (targetRgb[k] - curRgb[k]) * 0.055;
    if (!animate) return;

    t += 1;
    var pullR = 165;
    var pullR2 = pullR * pullR;

    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      var swirlX = Math.sin(t * 0.011 + p.phase + p.y * 0.006) * 0.014;
      var swirlY = Math.cos(t * 0.010 + p.phase + p.x * 0.006) * 0.014;
      p.vx = p.vx * 0.992 + swirlX;
      p.vy = p.vy * 0.992 + swirlY;

      if (pointer.active) {
        var dx = pointer.x - p.x;
        var dy = pointer.y - p.y;
        var d2 = dx * dx + dy * dy;
        if (d2 > 1 && d2 < pullR2) {
          var dist = Math.sqrt(d2);
          var f = (1 - dist / pullR) * 0.022 * (p.plane + 1);
          p.vx += (dx / dist) * f;
          p.vy += (dy / dist) * f;
        }
      }

      var maxV = p.plane === 2 ? 0.95 : p.plane === 1 ? 0.65 : 0.42;
      var sp = Math.hypot(p.vx, p.vy);
      if (sp > maxV) { p.vx = (p.vx / sp) * maxV; p.vy = (p.vy / sp) * maxV; }

      p.x += p.vx;
      p.y += p.vy;
      if (p.x < -24) p.x = W + 24;
      else if (p.x > W + 24) p.x = -24;
      if (p.y < -24) p.y = H + 24;
      else if (p.y > H + 24) p.y = -24;
    }

    for (var ri = ripples.length - 1; ri >= 0; ri--) {
      var rp = ripples[ri];
      rp.r += 5.2;
      rp.alpha *= 0.94;
      if (rp.alpha < 0.015 || rp.r > rp.maxR) ripples.splice(ri, 1);
    }
  }

  function renderFrame(animate) {
    ctx.clearRect(0, 0, W, H);
    stepParticles(animate);
    drawOrbs();

    var linkDist = 132;
    var linkDist2 = linkDist * linkDist;
    var ptrDist = 165;
    var ptrDist2 = ptrDist * ptrDist;

    // 粒子连线（星网结构）
    ctx.lineWidth = 0.85;
    for (var i = 0; i < particles.length; i++) {
      var a = particles[i];
      if (a.plane === 0) continue; // 仅中/近层参与网状连线，保持背景通透
      for (var j = i + 1; j < particles.length; j++) {
        var b = particles[j];
        if (b.plane === 0) continue;
        var dx = a.x - b.x;
        var dy = a.y - b.y;
        var d2 = dx * dx + dy * dy;
        if (d2 < linkDist2) {
          var alpha = (1 - Math.sqrt(d2) / linkDist) * 0.22;
          ctx.strokeStyle = toneColor(a.tone, alpha);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      if (pointer.active) {
        var px = pointer.x - a.x;
        var py = pointer.y - a.y;
        var pd2 = px * px + py * py;
        if (pd2 < ptrDist2) {
          var pa = (1 - Math.sqrt(pd2) / ptrDist) * 0.34;
          ctx.strokeStyle = toneColor(0, pa);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(pointer.x, pointer.y);
          ctx.stroke();
        }
      }
    }

    // 粒子本体与星芒光晕
    for (var k = 0; k < particles.length; k++) {
      var p = particles[k];
      var tw = 0.72 + 0.28 * Math.sin(t * 0.032 + p.phase);
      var baseA = (p.plane === 2 ? 0.62 : p.plane === 1 ? 0.38 : 0.22) * tw;
      if (p.plane === 2) {
        var halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 4.5);
        halo.addColorStop(0, toneColor(p.tone, baseA * 0.45));
        halo.addColorStop(1, toneColor(p.tone, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = toneColor(p.tone, baseA);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 光标微光光环与点击脉冲波纹
    if (pointer.active) {
      var cg = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 85);
      cg.addColorStop(0, toneColor(0, 0.10));
      cg.addColorStop(1, toneColor(0, 0));
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, 85, 0, Math.PI * 2);
      ctx.fill();
    }
    for (var ri = 0; ri < ripples.length; ri++) {
      var rp = ripples[ri];
      ctx.strokeStyle = toneColor(0, rp.alpha);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function loop() {
    if (document.hidden || document.body.classList.contains('reader-open') || reduceMotion()) {
      rafId = null;
      return;
    }
    renderFrame(true);
    rafId = window.requestAnimationFrame(loop);
  }

  function kick() {
    if (reduceMotion()) {
      renderFrame(false);
      return;
    }
    if (!rafId && !document.hidden && !document.body.classList.contains('reader-open')) {
      rafId = window.requestAnimationFrame(loop);
    }
  }

  function pulse(x, y) {
    if (reduceMotion()) return;
    var rect = host.getBoundingClientRect();
    var lx = x - rect.left;
    var ly = y - rect.top;
    ripples.push({ x: lx, y: ly, r: 6, maxR: 210, alpha: 0.42 });
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      var dx = p.x - lx;
      var dy = p.y - ly;
      var d = Math.hypot(dx, dy);
      if (d > 1 && d < 180) {
        var push = (1 - d / 180) * 1.15;
        p.vx += (dx / d) * push;
        p.vy += (dy / d) * push;
      }
    }
    kick();
  }

  var stage = document.getElementById('stage') || window;
  stage.addEventListener('mousemove', function (e) {
    var rect = host.getBoundingClientRect();
    pointer.x = e.clientX - rect.left;
    pointer.y = e.clientY - rect.top;
    pointer.active = true;
  }, { passive: true });
  stage.addEventListener('mouseleave', function () { pointer.active = false; }, { passive: true });
  stage.addEventListener('click', function (e) {
    if (e.target && e.target.closest && e.target.closest('button,a,input,#atlasRail,.panel,.stage-top,.stage-bottom')) return;
    pulse(e.clientX, e.clientY);
  });

  window.addEventListener('resize', function () { resize(); if (reduceMotion()) renderFrame(false); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) kick(); });

  var readerEl = document.getElementById('reader');
  if (readerEl && window.MutationObserver) {
    new MutationObserver(function () {
      if (!document.body.classList.contains('reader-open')) kick();
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  window.AtlasParticles = {
    setAccent: function (hex) { targetRgb = hexToRgb(hex || DEFAULT_HEX); },
    pulse: pulse,
  };

  resize();
  renderFrame(false);
  kick();
})();
