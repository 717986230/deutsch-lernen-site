// UI/UX 体检：把 docs/UX-CHECKLIST.md 里「已落地」的几条钉成用例，防止以后改着改着又退回去。
//
//  · 防呆：手机上输入框字号 ≥16px（否则 iOS Safari 聚焦时整页放大）
//  · 键盘可达：用 onclick 做的 div/span 都能 Tab 到、Enter 触发（短文逐词 .rd-word 除外）
//  · 弹层：焦点进弹层 → Tab 不外逃 → Esc 关闭后焦点回原按钮；打开期间底层页面不能滚
//  · 减弱动态效果：系统要求减少动态时，JS 里的 smooth 滚动也变成瞬时
//  · 幂等：登录按钮请求中禁用，连点只发一次请求
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize } from 'node:path';
import { getChromium, skipNoBrowser } from './_browser.mjs';
import { stubPro } from './_pro-stub.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8741;
let fail = 0;
const bad = (m) => { console.error('ERROR ' + m); fail++; };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json',
  '.dat': 'application/octet-stream', '.css': 'text/css', '.svg': 'image/svg+xml' };
const srv = createServer((req, res) => {
  const p = join(ROOT, normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, ''));
  if (!p.startsWith(ROOT) || !existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[p.slice(p.lastIndexOf('.'))] || 'application/octet-stream' });
  res.end(readFileSync(p));
});
await new Promise((r) => srv.listen(PORT, r));

const browserEnv = await getChromium();
if (!browserEnv) { skipNoBrowser('触摸目标体检'); srv.close(); process.exit(0); }
const { chromium, launch: launchOpts } = browserEnv;
const browser = await chromium.launch(launchOpts);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const page = await ctx.newPage();
page.on('pageerror', (e) => bad('页面报错 ' + e.message));
await stubPro(page);
await page.addInitScript(() => {
  localStorage.setItem('acct_token', 't1'); localStorage.setItem('annSeen', '["*"]');
  const real = window.fetch;
  window.fetch = function (u) {
    const s = String(u);
    const j = (x) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(x) });
    if (s.indexOf('/api/pro/content') >= 0) return real.apply(this, arguments);   // 会员内容走 Playwright route 桩（_pro-stub）
    if (s.indexOf('/api/me') >= 0) return j({ user: { username: 'u1', nickname: 'U', avatar: '🦊', av_bg: '#58cc02', pro_until: Date.now() + 864e5 }, rank: 1, followers: 0, following: 0 });
    if (s.indexOf('/api/') >= 0) return j({ rev: 1, document: {}, list: [], total: 0, badges: [] });
    return real.apply(this, arguments);
  };
});
await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window._DEC, null, { timeout: 20000 }).catch(() => {});
// 首访的语音包推广是整屏遮罩，会把底下所有控件都判成「被遮挡」——量之前先关掉
await page.addStyleTag({ content: '#boostModal{display:none!important}' });

// 量过、确认不改的：边条式浮标 .beginner-fab 视觉只有 20px 宽，
// 靠左贴边，热区居中撑到 44 会有一半落在屏幕外；改成向右撑开倒是能凑够 44，
// 但它是盖在正文之上的固定浮层，右侧那 24px 会把底下文章的点击全吞掉 ——
// 宁可窄一点。纵向 60px 好按，实测 32.4×60.6。
const EXEMPT = { '🌱 零基础入门': '贴左边缘的竖排浮标，横向撑热区会吞掉正文点击' };


const SECS = 'home pronunciation numbers grammar phrases reading series dialog resto clips kolloc affix quiz spell rank body support pro me en-pron en-num en-grammar wordbook'.split(' ');
for (const sec of SECS) {
  await page.evaluate((s) => showSection(s), sec).catch(() => {});
  await page.waitForTimeout(250);
  const r = await page.evaluate((sec) => {
    const root = document.getElementById(sec); if (!root) return null;
    const vis = (el) => { const b = el.getBoundingClientRect(); return b.width && b.height && getComputedStyle(el).visibility !== 'hidden'; };
    const small = [], nokbd = [];
    root.querySelectorAll('input:not([type=range]):not([type=checkbox]):not([type=radio]),textarea,select').forEach((el) => {
      if (vis(el) && parseFloat(getComputedStyle(el).fontSize) < 16) small.push((el.id || el.className) + ' ' + getComputedStyle(el).fontSize);
    });
    root.querySelectorAll('[onclick]').forEach((el) => {
      if (!vis(el) || /^(BUTTON|A|INPUT|SELECT|LABEL|SUMMARY|TEXTAREA)$/.test(el.tagName) || el.classList.contains('rd-word')) return;
      if (el.getAttribute('tabindex') === null) nokbd.push(el.tagName.toLowerCase() + '.' + el.className);
    });
    return { small, nokbd };
  }, sec);
  if (!r) continue;
  r.small.forEach((x) => bad(`${sec}: 输入框字号 <16px，iOS 聚焦会放大页面：${x}`));
  r.nokbd.slice(0, 3).forEach((x) => bad(`${sec}: 可点元素键盘够不着（无 tabindex）：${x}`));
}

// 键盘：测验入口卡（div.card）Enter 能开测验
await page.evaluate(() => showSection('quiz'));
await page.waitForTimeout(250);
await page.focus('#quiz .card[onclick*="startQuiz"]');
await page.keyboard.press('Enter');
await page.waitForTimeout(250);
if (!(await page.evaluate(() => document.querySelectorAll('#mainQuizArea .quiz-opt').length))) bad('测验入口卡按 Enter 没有开始测验');

// 弹层：拼读器
await page.evaluate(() => { showSection('home'); const b = document.createElement('button'); b.id = 'uxOpener'; b.textContent = 'x'; b.onclick = () => phOpen(); document.getElementById('home').prepend(b); });
await page.focus('#uxOpener');
await page.keyboard.press('Enter');
await page.waitForTimeout(250);
let st = await page.evaluate(() => ({ inside: document.getElementById('phModal').contains(document.activeElement), modal: document.querySelector('#phModal [role=dialog]').getAttribute('aria-modal'), of: getComputedStyle(document.documentElement).overflow }));
if (!st.inside) bad('拼读器打开后焦点没进弹层');
if (st.modal !== 'true') bad('拼读器缺 aria-modal');
if (st.of !== 'hidden') bad('拼读器打开时底层页面仍可滚（滚动穿透）');
for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
if (!(await page.evaluate(() => document.getElementById('phModal').contains(document.activeElement)))) bad('Tab 跑出了拼读器弹层（焦点陷阱失效）');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
st = await page.evaluate(() => ({ back: document.activeElement && document.activeElement.id, of: getComputedStyle(document.documentElement).overflow }));
if (st.back !== 'uxOpener') bad('关闭拼读器后焦点没回到原按钮，而是 ' + st.back);
if (st.of === 'hidden') bad('拼读器关了页面还锁着不能滚');

// 减弱动态效果：smooth 滚动应瞬时到位
await page.evaluate(() => showSection('phrases'));
await page.waitForTimeout(300);
const y = await page.evaluate(() => { const l = document.querySelectorAll('#phrases .card'); const el = l[l.length - 1]; window.scrollTo(0, 0); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); return window.pageYOffset; });
if (y < 50) bad('减少动态效果下 scrollIntoView smooth 仍在慢慢滚（立即读到的位置 ' + y + '）');

await browser.close(); srv.close();

// 幂等：登录按钮连点只发一次请求（单独起一页，不带 token，停在登录墙）
{
  const b2 = await chromium.launch(launchOpts);
  const p2 = await b2.newPage();
  let n = 0;
  await p2.route('**/api/login', async (route) => { n++; await new Promise((r) => setTimeout(r, 400)); route.fulfill({ status: 401, contentType: 'application/json', body: '{"err":"x"}' }); });
  const srv2 = createServer((req, res) => {
    const p = join(ROOT, normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, ''));
    if (!p.startsWith(ROOT) || !existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[p.slice(p.lastIndexOf('.'))] || 'application/octet-stream' }); res.end(readFileSync(p));
  });
  await new Promise((r) => srv2.listen(PORT + 1, r));
  await p2.goto(`http://localhost:${PORT + 1}/index.html`, { waitUntil: 'domcontentloaded' });
  const ok = await p2.evaluate(() => { const u = document.getElementById('lgUser'), pw = document.getElementById('lgPass'); if (!u) return false; u.value = 'abc'; pw.value = 'xxxxxx'; acctLogin(); acctLogin(); acctLogin(); return document.querySelector('.acct-btn[onclick="acctLogin()"]').disabled; });
  await p2.waitForTimeout(700);
  const after = await p2.evaluate(() => document.querySelector('.acct-btn[onclick="acctLogin()"]').disabled);
  if (!ok) bad('登录请求中按钮没禁用');
  if (n !== 1) bad('连点三次登录发了 ' + n + ' 次请求（应为 1）');
  if (after) bad('登录失败后按钮没恢复可点');
  await b2.close(); srv2.close();
}

if (fail) { console.error(`✗ UI/UX 体检 ${fail} 项不通过`); process.exit(1); }
console.log('✓ UI/UX 体检通过：输入框字号、键盘可达、弹层焦点/滚动穿透、减弱动态、登录幂等');
