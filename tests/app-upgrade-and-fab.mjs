import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// 1. Desktop bottom-right floating action buttons must not overlap
const planCss = read('assets/plan.css');
const guideCss = read('assets/guide.css');
const guideJs = read('assets/guide.js');

assert.match(guideCss, /\.gd-fab\s*\{[\s\S]*right:\s*22px;[\s\S]*bottom:\s*78px;/, '.gd-fab stays anchored at right 22px, bottom 78px');
assert.match(planCss, /#railTab\s*\{[\s\S]*right:\s*158px;[\s\S]*bottom:\s*78px;/, '#railTab shifts left to right 158px at bottom 78px to avoid overlapping .gd-fab');
assert.match(planCss, /#atlasRail\s*\{[\s\S]*right:\s*22px;[\s\S]*bottom:\s*136px;/, '#atlasRail expands above the bottom-right buttons');
assert.match(guideJs, /atlasRail[\s\S]*railHide/, 'opening AI guide collapses an open study plan rail');

// 2. App shell & JS must stay strictly inside App (no target="_blank", no window.open, no web-only page bounces)
const appHtml = read('app.html');
const appJs = read('assets/app.js');
const appCss = read('assets/app.css');

assert.ok(!/target\s*=\s*["']_blank["']/i.test(appHtml), 'app.html must not contain target="_blank"');
assert.ok(!/target\s*=\s*["']_blank["']/i.test(appJs), 'assets/app.js must not contain target="_blank"');
assert.ok(!/\bwindow\.open\s*\(/.test(appJs), 'assets/app.js must not call window.open()');

for (const webPage of ['index.html', 'analytics.html', 'wrongbook.html', 'library.html', 'timeline.html', 'admin.html']) {
  assert.ok(!appHtml.includes(webPage), `app.html must not link to web page ${webPage}`);
  assert.ok(!appJs.includes(webPage), `assets/app.js must not navigate to web page ${webPage}`);
}

// 3. App upgrades & backend parity
assert.match(appHtml, /sessionStorage\.setItem\(['"]atlas\.inApp['"],\s*['"]1['"]\)/, 'app.html sets atlas.inApp session marker');
assert.match(appHtml, /\/api\/bootstrap/, 'app.html preloads /api/bootstrap');
assert.match(appHtml, /id="appLightbox"/, 'app.html provides image lightbox modal');
assert.match(appHtml, /data-sub="timeline"/, 'app.html routes timeline to in-App subview');
assert.match(appHtml, /data-sub="admin"/, 'app.html routes admin console to in-App subview');
const practiceSection = appHtml.match(/<section class="view" id="view-practice"[\s\S]*?<\/section>/);
assert.ok(practiceSection && (practiceSection[0].match(/data-start-mode=/g) || []).length === 3, 'App practice view uses streamlined 3-mode selector');

assert.match(appJs, /applyAppHash[\s\S]*__atlasOpenAttempt/, 'applyAppHash routes #attempt= via __atlasOpenAttempt');
assert.match(appJs, /attemptsSummary/, 'App boot uses lightweight attemptsSummary');
assert.match(appJs, /subRenderers\.timeline\s*=/, 'App implements native timeline view');
assert.match(appJs, /subRenderers\.admin\s*=/, 'App implements native admin console');
assert.match(appJs, /\/api\/auth\/beta/, 'App settings supports beta code redemption');
assert.match(appJs, /AtlasAssessment[\s\S]*inline:\s*true/, 'App attempt detail renders inline radar/AI mastery');
assert.match(appCss, /\.qd-qstrip/, 'app.css styles practice-like paper review strip');
assert.match(appCss, /\.lb-modal/, 'app.css styles lightbox modal');

// 4. Shared scripts suppress desktop bars/popups and keep navigation inside App
const siteTools = read('assets/site-tools.js');
const accountHub = read('assets/account-hub.js');
const gradingBg = read('assets/grading-bg.js');
const practiceHtml = read('practice.html');
const practiceJs = read('assets/practice.js');
const loginHtml = read('login.html');
const registerHtml = read('register.html');
const indexHtml = read('index.html');

assert.match(indexHtml, /sessionStorage\.removeItem\(['"]atlas\.inApp['"]\)/, 'desktop index.html clears stale atlas.inApp flag');
assert.match(siteTools, /IS_APP[\s\S]*if \(IS_APP\) return;/, 'site-tools.js skips desktop topbar injection in App mode');
assert.match(accountHub, /IS_APP[\s\S]*if \(IS_APP\) return;/, 'account-hub.js skips desktop avatar bar in App mode');
assert.match(gradingBg, /isAppEnv\(\)[\s\S]*__atlasOpenAttempt[\s\S]*app\.html[\s\S]*#attempt=/, 'grading-bg.js opens attempts in-App instead of analytics.html');
assert.match(practiceJs, /if \(IS_APP\)[\s\S]*app\.html/, 'practice.js keeps links and back navigation inside app.html in App mode');
assert.match(practiceJs, /id="resReviewApp"/, 'practice.js provides App-mode result actions');
assert.match(loginHtml, /__atlasIsApp[\s\S]*app\.html/, 'login.html preserves App flow and defaults to app.html in App mode');
assert.match(registerHtml, /__atlasIsApp[\s\S]*app\.html/, 'register.html preserves App flow and defaults to app.html in App mode');

// 5. Cache-busting service worker updated
const swJs = read('sw.js');
assert.match(swJs, /atlas-sw-v(?:1[2-9]|[2-9]\d)/, 'sw.js VERSION bumped >= atlas-sw-v12');

console.log('app-upgrade-and-fab tests: ALL PASSED');
