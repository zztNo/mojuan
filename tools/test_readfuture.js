/* 墨卷 · 读墨未来日账与翻章事件的口径归一
   覆盖：备份里混进未来日（钟点走快 / 换机时区）时，读墨记、读墨年历顶部与最长连读、
   读墨月历翻月范围与本月汇总、当天明细、读墨时间轴、岁末回望与逐年对照、读竟卡，
   以及听墨一年 / 听墨月报里的读墨读时，全部走 readDaySec / readEventOK 同一道闸；
   不新增 state 字段、不改备份格式、三路关闭逐键零写入、360 与夜墨。 */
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
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const NOW = new Date();
const shift = (n) => ymd(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + n));
const DAY = shift(0), D1 = shift(-1);
const F1 = shift(1), F2 = shift(2), F6 = shift(6);
const F3 = (NOW.getFullYear() + 1) + '-' + pad(NOW.getMonth() + 1) + '-' + pad(NOW.getDate());
const SAME_MONTH = F1.slice(0, 7) === DAY.slice(0, 7);
const tsOf = (k, h) => new Date(k + 'T' + pad(h) + ':20:00').getTime();

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const p2 = (n) => String(n).padStart(2, '0');
  const k = (d) => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const now = new Date();
  const day = k(now), d1 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const f1 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const f2 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2));
  const f6 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 6));
  const f3 = (now.getFullYear() + 1) + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
  const ev = (key, ch, h) => ({ t: new Date(key + 'T' + p2(h) + ':20:00').getTime(), id: 'lA', ch });
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: { lA: { ch: 2, charIndex: 40, sentIndex: 2 } },
    finished: {}, bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: {
      [day]: 600, [d1]: 300,
      [f1]: 3600, [f2]: 7200, [f6]: 3600, [f3]: 10800
    },
    readEvents: [
      ev(day, 1, 9), ev(day, 2, 10), ev(d1, 1, 20),
      ev(f1, 3, 9), ev(f1, 4, 10), ev(f2, 3, 11), ev(f6, 4, 12), ev(f3, 4, 13)
    ],
    listenLog: { [day]: 300, [d1]: 120 },
    listenBooks: { lA: 420, lB: 120 },
    listenBookDays: { [day]: { lA: 300 }, [d1]: { lA: 120 } },
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 900, listenSeconds: 420,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  }));
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:rf', name: '读墨未来日测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB'].map((id) => ({
      id, sourceId: 'wn:rf', title: id === 'lA' ? '甲卷' : '乙卷', author: '试者',
      category: '试类', online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 6 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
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
  await p.waitForSelector('.read-log.heat', { timeout: 8000 });
  await p.waitForTimeout(240);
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
const NO_FUTUR = /1 小时|2 小时|3 小时|60 分钟|120 分钟|180 分钟/;

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 读墨记、读墨年历与时间轴');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360 });
    const home = await p.evaluate(() => {
      const rl = document.querySelector('.read-log:not(.heat)');
      const heat = document.querySelector('.read-log.heat');
      const tl = document.querySelector('.timeline');
      return {
        top: (rl.querySelector('.rl-top') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        bars: Array.from(rl.querySelectorAll('.rl-col')).map((x) => x.getAttribute('title') || ''),
        hmTop: (heat.querySelector('.hm-top') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        tips: Array.from(heat.querySelectorAll('.hm-cell')).map((x) => ({
          title: x.getAttribute('title') || '', btn: x.tagName === 'BUTTON', future: x.classList.contains('future')
        })),
        rank: (heat.querySelector('.hm-rank') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        tl: tl ? Array.from(tl.querySelectorAll('.tl-day')).map((x) => x.textContent.replace(/\s+/g, ' ').trim()) : []
      };
    });
    ok('A1 读墨记今日只算今天 10 分钟，不含未来日',
      /今日 10 分钟/.test(home.top) && !NO_FUTUR.test(home.top), home.top);
    ok('A2 读墨记七天柱子 tooltip 不含未来读分钟',
      home.bars.every((t) => !NO_FUTUR.test(t)), JSON.stringify(home.bars.filter((t) => NO_FUTUR.test(t))));
    ok('A3 读墨年历顶部「近半年读 15 分钟 · 读过 2 天 · 最长连读 2 天」不含未来日',
      /近半年读 15 分钟/.test(home.hmTop) && /读过 2 天/.test(home.hmTop)
      && /最长连读 2 天/.test(home.hmTop) && !NO_FUTUR.test(home.hmTop)
      && !/读过 5 天|最长连读 5 天/.test(home.hmTop), home.hmTop);
    const badTips = home.tips.filter((x) => NO_FUTUR.test(x.title) || (x.future && x.btn));
    ok('A4 读墨年历未来格不立按钮、tooltip 不点名未来读分钟',
      badTips.length === 0, JSON.stringify(badTips));
    ok('A5 翻得最多的几卷只算今天与昨天：甲卷 3 章，不含未来 8 章',
      /3 章/.test(home.rank) && !/11 章|8 章/.test(home.rank), home.rank);
    ok('A6 读墨时间轴只摆今天与昨天，没有未来日与未来翻章',
      home.tl.length === 2 && home.tl.every((t) => !NO_FUTUR.test(t))
      && home.tl.some((t) => t.includes('10 分钟')) && home.tl.some((t) => t.includes('5 分钟')),
      JSON.stringify(home.tl));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v240_360.png'), fullPage: true });
    await ctx.close();
  }

  console.log('\n[二] 读墨月历与当天明细');
  {
    const { ctx, p, errs } = await scene(browser, { theme: 'night' });
    await fireAction(p, 'open-month-cal');
    await p.waitForSelector('#monthCal .mc-card');
    await p.waitForTimeout(260);
    const mc = await p.evaluate(() => {
      const c = document.querySelector('#monthCal .mc-card');
      return {
        sum: (c.querySelector('.mc-sum') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        cells: Array.from(c.querySelectorAll('.mc-day')).map((x) => ({
          title: x.getAttribute('title') || '', btn: x.tagName === 'BUTTON', future: x.classList.contains('future')
        })),
        nextDisabled: c.querySelector('.mc-acts [data-action="mc-step"][data-val="1"]').disabled
      };
    });
    ok('B1 读墨月历本月汇总只算到今天：读过 2 天 · 共 15 分钟 · 最长连读 2 天',
      /读过 2 天/.test(mc.sum) && /15 分钟/.test(mc.sum) && /最长连读 2 天/.test(mc.sum)
      && !NO_FUTUR.test(mc.sum), mc.sum);
    ok('B2 月历不翻到未来月，下月按钮禁用', mc.nextDisabled);
    const badCells = mc.cells.filter((x) => (x.future && x.btn) || (x.future && NO_FUTUR.test(x.title)));
    ok('B3 月历未来日不立按钮、不写未来读分钟', badCells.length === 0, JSON.stringify(badCells));
    if (SAME_MONTH) {
      const fut = mc.cells.filter((x) => x.future);
      ok('B4 同月内的未来格子都标「还没到」，不染色',
        fut.length > 0 && fut.every((x) => /还没到/.test(x.title) && !NO_FUTUR.test(x.title)),
        JSON.stringify(fut.map((x) => x.title)));
    } else {
      ok('B4 月末跨月场景：未来日已落在下月，本月格子全不涉及未来读时',
        mc.cells.every((x) => !NO_FUTUR.test(x.title)), '跨月场景');
    }
    const s0 = await stored(p);
    await p.click('#monthCal .mc-acts [data-action="close-month-cal"]');
    await p.waitForSelector('#monthCal', { state: 'detached', timeout: 4000 });
    ok('B5 关闭按钮收月历逐键零写入', await stored(p) === s0);

    await fireAction(p, 'ink-day', DAY);
    await p.waitForSelector('#dayDetail');
    await p.waitForTimeout(220);
    const dd = await p.evaluate(() => document.querySelector('#dayDetail').textContent.replace(/\s+/g, ' ').trim());
    ok('B6 今天明细只算今天读 10 分 · 听 5 分与 2 次翻章，不含未来账',
      /读 10 · 听 5/.test(dd) && /翻了 2 次章/.test(dd) && !NO_FUTUR.test(dd), dd.slice(0, 220));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    ok('B7 Esc 收当天明细逐键零写入', await stored(p) === s0);

    await fireAction(p, 'ink-day', F1);
    await p.waitForTimeout(220);
    const fdd = await p.evaluate(() => {
      const c = document.querySelector('#dayDetail');
      return c ? c.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('B8 未来日叩当天明细：不摆未来读分钟与未来翻章',
      fdd.length > 0 && !NO_FUTUR.test(fdd) && !/读到《/.test(fdd) && /没有留下翻章记录/.test(fdd), fdd.slice(0, 180));
    await p.mouse.click(4, 4);
    await p.waitForSelector('#dayDetail', { state: 'detached', timeout: 4000 });
    ok('B9 遮罩收当天明细逐键零写入', await stored(p) === s0);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v240_night.png'), fullPage: true });
    ok('B10 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 岁末回望、逐年对照与听墨侧读墨读时');
  {
    const { ctx, p, errs } = await scene(browser);
    await fireAction(p, 'open-year-report');
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(260);
    const yr = await p.evaluate(() => {
      const c = document.querySelector('#yearReport .yr-card');
      return {
        hero: (c.querySelector('.yr-hero') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        grid: (c.querySelector('.yr-grid') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        bars: Array.from(c.querySelectorAll('.yr-mbar')).map((x) => x.getAttribute('title') || ''),
        rows: (c.querySelector('.yr-rows') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        head: (c.querySelector('.sh-head') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        text: c.textContent.replace(/\s+/g, ' ').trim()
      };
    });
    ok('C1 岁末回望主数字不含未来读墨：15 分钟 · 读过 2 天 · 最长连读 2 天 · 翻章 3 次',
      /15分钟/.test(yr.hero) && /2读过天数/.test(yr.grid) && /2最长连读/.test(yr.grid)
      && /3翻章次数/.test(yr.grid) && !NO_FUTUR.test(yr.hero + yr.grid), yr.hero + ' | ' + yr.grid);
    ok('C2 年报月柱 tooltip 不含未来月读分钟',
      yr.bars.every((t) => !NO_FUTUR.test(t)), JSON.stringify(yr.bars.filter((t) => NO_FUTUR.test(t))));
    ok('C3 年报「翻得最多的一天」只算到今天，不摆未来日的翻章',
      /2 次翻章/.test(yr.rows) && !NO_FUTUR.test(yr.text), yr.rows);
    const s0 = await stored(p);
    await p.click('#yearReport button[data-action="close-year-report"]');
    await p.waitForSelector('#yearReport', { state: 'detached', timeout: 4000 });
    ok('C4 关闭按钮收年报逐键零写入', await stored(p) === s0);
    ok('C4b 年报翻年不凭空多出未来年',
      !yr.head.includes(String(NOW.getFullYear() + 1)) && !yr.text.includes('逐年对照'), yr.head);

    await fireAction(p, 'open-ink-year');
    await p.waitForSelector('#inkYear .iy-card');
    await p.waitForTimeout(260);
    const iy = await p.evaluate(() => {
      const c = document.querySelector('#inkYear .iy-card');
      return Array.from(c.querySelectorAll('.iy-cell')).map((x) => x.getAttribute('title') || '');
    });
    ok('C5 听墨一年格子 tooltip 里的「也读了」不含未来读分钟',
      iy.every((t) => !NO_FUTUR.test(t)), JSON.stringify(iy.filter((t) => NO_FUTUR.test(t))));
    await p.click('#inkYear button[data-action="close-ink-year"]');
    await p.waitForSelector('#inkYear', { state: 'detached', timeout: 4000 });

    await p.click('.ink-m-col.is-act');
    await p.waitForSelector('#inkMonth .im-card');
    await p.waitForTimeout(260);
    const im = await p.evaluate(() => Array.from(document.querySelectorAll('#inkMonth .im-row'))
      .map((x) => x.getAttribute('title') || ''));
    ok('C6 听墨月报日行里的读墨时长不含未来日',
      im.length === 2 && im.every((t) => !NO_FUTUR.test(t)), JSON.stringify(im));
    ok('C7 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n读墨未来日账专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
