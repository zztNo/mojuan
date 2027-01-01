/* 墨卷 · 读墨年历 / 读墨月历格子悬停点名「这天听了哪几卷」
   覆盖：读+听合并热力图与整月月历的格子 tooltip 复用 heardTipOf()，
   与听墨月报、听墨一年、当天明细逐字同源；不足一分钟不摆、不在架上不列、
   跨月不串、老备份不添字、书名含引号与 & 时属性不破、
   与三路关闭逐键零写入、360 与夜墨。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));
const { freezeNodeDate, freezePageDate } = require(path.resolve(__dirname, '../.tmp/freeze_date.js'));
freezeNodeDate('2026-10-15T10:00:00+08:00');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
const ALL_ERRS = [];
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date();
const Y = NOW.getFullYear();
const DAY = Y + '-' + pad(NOW.getMonth() + 1) + '-' + pad(NOW.getDate());
const YDAY = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 1);
const PREV = YDAY.getFullYear() + '-' + pad(YDAY.getMonth() + 1) + '-' + pad(YDAY.getDate());
const LM = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 15);
const LM_DAY = LM.getFullYear() + '-' + pad(LM.getMonth() + 1) + '-' + pad(LM.getDate());
const LM_YM = LM.getFullYear() + '-' + pad(LM.getMonth() + 1);
const THIS_YM = Y + '-' + pad(NOW.getMonth() + 1);
const TIP = ' · 听了 《甲卷》5 分钟、《乙卷》2 分钟';

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const now = new Date();
  const day = ymd(now);
  const prev = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const lm = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const lmDay = ymd(lm);
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lA', 'lB', 'lX'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: { lA: { ch: 2, charIndex: 30, sentIndex: 1 } }, finished: {},
    bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: o.readLog || { [day]: 1800, [prev]: 600, [lmDay]: 900 },
    readEvents: [],
    listenLog: o.listenLog || { [day]: 420, [prev]: 300, [lmDay]: 240 },
    listenBooks: o.listenBooks || { lA: 420, lB: 300 },
    listenBookDays: o.listenBookDays || (o.noBookDays ? undefined : {
      [day]: { lA: 300, lB: 120 },
      [prev]: { lA: 300 },
      [lmDay]: { lB: 240 }
    }),
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 0, listenSeconds: o.listenSeconds || 960,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  }));
}

function seedSource() {
  const names = { lA: '甲卷', lB: '乙卷', lX: '甲"和&乙' };
  window.MJ.sources.register({
    id: 'wn:htb', name: '格子点名测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB', 'lX'].map((id) => ({
      id, sourceId: 'wn:htb', title: names[id], author: '试者',
      category: '试类', online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 4 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: () => ['风过竹林叶响成一片'],
    getChapterNotes: () => []
  });
}

async function scene(browser, arg) {
  arg = arg || {};
  const ctx = await browser.newContext({ viewport: { width: arg.width || 430, height: arg.height || 940 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => { errs.push('PAGEERROR ' + e.message); ALL_ERRS.push('PAGEERROR ' + e.message); });
  p.on('console', (m) => { if (m.type() === 'error') { errs.push('CONSOLE ' + m.text()); ALL_ERRS.push('CONSOLE ' + m.text()); } });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(seedState, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForSelector('.hm-grid .hm-cell', { timeout: 12000 });
  return { ctx, p, errs };
}

const stored = (p) => p.evaluate(() => localStorage.getItem('mojuan.state.v1') || '');
const fireAction = (p, action, val) => p.evaluate((a) => {
  const b = document.createElement('button');
  b.dataset.action = a.action;
  if (a.val !== undefined) b.dataset.val = a.val;
  document.body.appendChild(b);
  b.click();
  b.remove();
}, { action, val });
const heatTip = (p, key) => p.evaluate((k) => {
  const el = document.querySelector('.hm-grid [data-val="' + k + '"]');
  return el ? el.getAttribute('title') || '' : '';
}, key);
const mcTip = (p, key) => p.evaluate((k) => {
  const el = document.querySelector('#monthCal .mc-day[data-val="' + k + '"]');
  return el ? el.getAttribute('title') || '' : '';
}, key);

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 读墨年历 / 读墨月历与听墨同源点名');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await stored(p);
    const hToday = await heatTip(p, DAY);
    const hPrev = await heatTip(p, PREV);
    const hLm = await heatTip(p, LM_DAY);
    ok('A1 读墨年历今天格子点名两卷与时长', hToday.includes(TIP), hToday);
    ok('A2 昨天格子点名那一卷', hPrev.includes(' · 听了 《甲卷》5 分钟'), hPrev);
    ok('A3 上月那天格子点名乙卷，不串到今天', hLm.includes(' · 听了 《乙卷》4 分钟') && !hLm.includes('甲卷'), hLm);
    ok('A4 同格写清读与听各自时长', /读 30 分钟 · 听 7 分钟/.test(hToday), hToday);

    const hint = await p.evaluate(() => (document.querySelector('.hm-hint') || {}).textContent || '');
    ok('A5 页脚改说「读 / 听的细节」', /点任一格/.test(hint) && /读 \/ 听的细节/.test(hint), hint);

    await fireAction(p, 'ink-month', THIS_YM);
    await p.waitForSelector('#inkMonth .im-row', { timeout: 5000 });
    const imRow = await p.evaluate((k) => {
      const el = document.querySelector('#inkMonth .im-row[data-val="' + k + '"]');
      return el ? el.getAttribute('title') || '' : '';
    }, DAY);
    ok('A6 听墨月报日行与年历格子逐字同源', imRow.includes(TIP), imRow);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);

    await fireAction(p, 'open-ink-year', String(Y));
    await p.waitForSelector('#inkYear .iy-cell', { timeout: 5000 });
    const iyCell = await p.evaluate((k) => {
      const el = document.querySelector('#inkYear .iy-cell[data-val="' + k + '"]');
      return el ? el.getAttribute('title') || '' : '';
    }, DAY);
    ok('A7 听墨一年格子与读墨年历格子逐字同源', iyCell.includes(TIP), iyCell);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);

    await p.click('.hm-cell[data-action="hm-day"][data-val="' + DAY + '"]');
    await p.waitForSelector('#dayDetail .dd-book', { timeout: 5000 });
    const dd = await p.evaluate(() => (document.querySelector('#dayDetail .dd-book') || {}).textContent || '');
    ok('A8 当天明细「这天听了哪几卷」同源两卷', /甲卷/.test(dd) && /乙卷/.test(dd) && /5 分钟/.test(dd) && /2 分钟/.test(dd), dd);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);

    await p.click('[data-action="open-month-cal"]');
    await p.waitForSelector('#monthCal .mc-card', { timeout: 5000 });
    const mToday = await mcTip(p, DAY);
    const mPrev = await mcTip(p, PREV);
    const mHint = await p.evaluate(() => (document.querySelector('#monthCal .mc-hint') || {}).textContent || '');
    ok('A9 读墨月历今天格子点名两卷', mToday.includes(TIP), mToday);
    ok('A10 读墨月历昨天格子点名一卷', mPrev.includes(' · 听了 《甲卷》5 分钟'), mPrev);
    ok('A11 月历页脚同步改说「读 / 听的细节」', /读 \/ 听的细节/.test(mHint), mHint);

    await p.click('#monthCal [data-action="mc-step"][data-val="-1"]');
    await p.waitForTimeout(160);
    const mLm = await mcTip(p, LM_DAY);
    const mHintLm = await p.evaluate(() => (document.querySelector('#monthCal .mc-hint') || {}).textContent || '');
    ok('A12 翻到上月按那天的账点名乙卷', mLm.includes(' · 听了 《乙卷》4 分钟') && !mLm.includes('甲卷'), mLm);
    ok('A13 上月页脚同样说「读 / 听的细节」', /读 \/ 听的细节/.test(mHintLm), mHintLm);

    /* Esc / 遮罩 / 关闭三路逐键零写入 */
    const s0 = await stored(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);
    const s1 = await stored(p);
    ok('A14 Esc 收月历逐键零写入', s1 === s0 && before === s0, s1 === s0 ? '' : 'state changed');

    await p.click('[data-action="open-month-cal"]');
    await p.waitForSelector('#monthCal .mc-card');
    await p.mouse.click(4, 4);
    await p.waitForTimeout(240);
    const s2 = await stored(p);
    ok('A15 遮罩收月历逐键零写入', s2 === s1, s2 === s1 ? '' : 'state changed');

    await p.click('[data-action="open-month-cal"]');
    await p.waitForSelector('#monthCal .mc-card');
    await p.click('#monthCal .mc-acts [data-action="close-month-cal"]');
    await p.waitForTimeout(240);
    const s3 = await stored(p);
    ok('A16 关闭按钮收月历逐键零写入', s3 === s2 && !(await p.evaluate(() => !!document.querySelector('#monthCal'))),
      s3 === s2 ? '' : 'state changed');
    ok('A17 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 老备份没有按卷按日账：一行不多说');
  {
    const { ctx, p, errs } = await scene(browser, { noBookDays: true });
    const hToday = await heatTip(p, DAY);
    const hint = await p.evaluate(() => (document.querySelector('.hm-hint') || {}).textContent || '');
    ok('B1 读墨年历格子不添「听了」', !/听了/.test(hToday) && /听 7 分钟/.test(hToday), hToday);
    ok('B2 年历页脚仍是「翻过的章节」', /翻过的章节/.test(hint) && !/读 \/ 听/.test(hint), hint);
    await p.click('[data-action="open-month-cal"]');
    await p.waitForSelector('#monthCal .mc-card');
    const mToday = await mcTip(p, DAY);
    const mHint = await p.evaluate(() => (document.querySelector('#monthCal .mc-hint') || {}).textContent || '');
    ok('B3 读墨月历格子不添「听了」', !/听了/.test(mToday) && /听 7 分钟/.test(mToday), mToday);
    ok('B4 月历页脚仍是「翻过的章节」', /翻过的章节/.test(mHint) && !/读 \/ 听/.test(mHint), mHint);
    const s0 = await stored(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);
    ok('B5 Esc 收月历逐键零写入', (await stored(p)) === s0);
    ok('B6 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 不足一分钟、不在架上与书名转义');
  {
    const { ctx, p, errs } = await scene(browser, {
      listenBookDays: { [DAY]: { lA: 30, lGone: 300, lX: 120 } }
    });
    const hToday = await heatTip(p, DAY);
    ok('C1 不足一分钟与不在架上的卷都不摆', !/甲卷/.test(hToday) && !/lGone/.test(hToday), hToday);
    ok('C2 书名含引号与 & 时 tooltip 属性完整',
      hToday.includes(' · 听了 《甲"和&乙》2 分钟'), hToday);
    await p.click('[data-action="open-month-cal"]');
    await p.waitForSelector('#monthCal .mc-card');
    const mToday = await mcTip(p, DAY);
    ok('C3 月历格子同样点名转义后的书名', mToday.includes(' · 听了 《甲"和&乙》2 分钟'), mToday);
    ok('C4 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 360 窄屏与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360, theme: 'day' });
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v237_360.png'), fullPage: true });
    await p.click('[data-action="toggle-theme"]');
    await p.waitForTimeout(160);
    await p.click('[data-action="open-month-cal"]');
    await p.waitForSelector('#monthCal .mc-card');
    await p.waitForTimeout(320);
    const box = await p.evaluate(() => {
      const c = document.querySelector('#monthCal .mc-card').getBoundingClientRect();
      const t = document.querySelector('#monthCal .mc-day.today').getBoundingClientRect();
      return { cardRight: c.right, inner: innerWidth, todayRight: t.right, tip: document.querySelector('#monthCal .mc-day.today').getAttribute('title') };
    });
    ok('D1 360 夜墨月历卡片与今天格子都在屏内', box.cardRight <= box.inner + 1 && box.todayRight <= box.inner + 1, JSON.stringify(box));
    ok('D2 夜墨月历今天格子照常点名两卷', box.tip.includes(TIP), box.tip);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v237_night.png'), fullPage: true });
    const s0 = await stored(p);
    await p.mouse.click(4, 4);
    await p.waitForTimeout(240);
    ok('D3 夜墨遮罩关闭逐键零写入', (await stored(p)) === s0);
    ok('D4 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n读墨年历 / 月历格子按卷点名专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
