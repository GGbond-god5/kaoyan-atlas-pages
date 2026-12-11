import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 1. manifest.webmanifest start_url must not trigger Cloudflare Pages /index.html -> / 308 redirect
const manifest = JSON.parse(read('manifest.webmanifest'));
assert.equal(manifest.start_url, '/', 'manifest start_url must be canonical "/"');

// 2. _headers allows external studio human audio CDNs in CSP media-src
const headers = read('_headers');
assert.ok(headers.includes('https://media-audio1.baydn.com') && headers.includes('https://dict.youdao.com'),
  '_headers media-src CSP must whitelist baydn and youdao audio hosts');

// 3. sw.js intercepts redirected navigate responses so iPadOS/Safari never fails with redirection error
const swSrc = read('sw.js');
assert.ok(!/['"]\/login\.html['"]/.test(swSrc), 'sw.js CORE must use canonical /login without .html redirect');

let fetchHandler = null;
const swSandbox = {
  location: { origin: 'https://example.test' },
  URL,
  Headers,
  Response,
  caches: {
    open: async () => ({ addAll: async () => {}, put: async () => {} }),
    keys: async () => [],
    delete: async () => {},
    match: async () => null,
  },
  self: {
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener(type, fn) {
      if (type === 'fetch') fetchHandler = fn;
    },
  },
  fetch: async () => {
    // Simulate Cloudflare Pages 308 redirect on /vocab.html -> /vocab
    const res = new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    Object.defineProperty(res, 'redirected', { value: true });
    Object.defineProperty(res, 'url', { value: 'https://example.test/vocab' });
    return res;
  },
};
vm.runInNewContext(swSrc, swSandbox);
assert.equal(typeof fetchHandler, 'function', 'sw.js must register a fetch listener');

let responded = null;
fetchHandler({
  request: { method: 'GET', mode: 'navigate', url: 'https://example.test/vocab.html' },
  respondWith(p) { responded = p; },
});
const outRes = await responded;
assert.equal(outRes.redirected, false, 'Service Worker must never pass through a response with redirected=true');
assert.equal(outRes.status, 302, 'Redirected navigate response must be converted to an explicit 302 Response');
assert.equal(outRes.headers.get('Location'), 'https://example.test/vocab');

// 4. profile-boot.js must guarantee loadAtlas() executes via timeout + finally
const bootSrc = read('assets/profile-boot.js');
assert.ok(bootSrc.includes('Promise.race([') && /finally\s*\{\s*loadAtlas\(\);\s*\}/.test(bootSrc),
  'profile-boot.js must race loadProfile with a timeout and call loadAtlas() in finally');

// 5. No bare unguarded crypto.randomUUID() or showModal() calls in key entry scripts
assert.ok(!/(?<!\.\s*)crypto\.randomUUID\(\)/.test(read('assets/practice.js').replace(/typeof crypto\.randomUUID === "function"\s*\)\s*\?\s*crypto\.randomUUID\(\)/g, '')),
  'practice.js must guard crypto.randomUUID with a fallback');
for (const jsRel of ['assets/profile-boot.js', 'assets/assessment.js', 'assets/lazy.js', 'assets/community.js', 'assets/practice.js']) {
  const src = read(jsRel);
  const unguarded = src.replace(/typeof [^.\s]+\.showModal\s*===\s*["']function["'][^\n]*/g, '');
  assert.ok(!/\.showModal\s*\(/.test(unguarded), `${jsRel} must guard showModal() for older tablet WebViews`);
}

// 6. Core layout CSS files pair every inset: with top/left fallbacks
for (const cssRel of ['assets/atlas.css', 'assets/app.css', 'assets/web.css', 'assets/sidebar.css', 'assets/account-hub.css']) {
  const css = read(cssRel);
  const lines = css.split(/\r?\n/);
  lines.forEach((ln, idx) => {
    if (/\binset\s*:/.test(ln)) {
      const ctx = [lines[idx - 2] || '', lines[idx - 1] || '', ln].join(' ');
      assert.ok(/\btop\s*:/.test(ctx) && /\bleft\s*:/.test(ctx),
        `${cssRel}:${idx + 1} uses inset: without explicit top:/left: fallback`);
    }
  });
}

// 7. Tablet topbar & pinch-zoom compatibility checks
assert.ok(read('assets/sidebar.css').includes('@media (max-width: 1160px) { .top-search { display: none; } }'),
  'sidebar.css must hide top-search <= 1160px so tablet topbar buttons fit');
assert.ok(read('assets/atlas.js').includes('orientationchange') && read('assets/atlas.js').includes('activePointers'),
  'atlas.js must handle tablet orientationchange and two-finger pinch zoom');

console.log('tablet-compat tests: ALL PASSED');
