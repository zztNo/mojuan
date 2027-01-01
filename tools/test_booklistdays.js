/* 墨卷 · 卷详情「听过的日子」与听墨残余口径收口
   覆盖：卷详情按 listenBookDays 反查这一卷哪几天听过（近到远、最多四枚 + 等 N 天、
   不足一分钟不摆、未来日不摆、老账整行不摆）、点某天看当天明细同源、
   月报页脚在有按卷真账但当月无满一分钟卷时不再说「按卷的账不记日子」、
   听墨总榜近半年月柱 tooltip 与页脚在有按卷真账时说「哪几天听了哪几卷」、
   三路关闭逐键零写入、360 与夜墨。 */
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
const keyOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const back = (n) => keyOf(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n));
const future = keyOf(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 3));
const DAY = back(0), D1 = back(1), D2 = back(2), D3 = back(3), D4 = back(4);
const THIS_YM = NOW.getFullYear() + '-' + pad(NOW.getMonth() + 1);

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const pad2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const now = new Date();
  const day = ymd(now), d1 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const d2 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2));
  const d3 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3));
  const d4 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 4));
  const d5 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 5));
  const fut = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3));
  const zeroMonth = now.getMonth() === 0 ? (now.getFullYear() - 1) + '-12' : now.getFullYear() + '-' + pad2(now.getMonth());
  const zeroDay = zeroMonth + '-15';
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: o.listenPos === undefined ? { lA: { ch: 2, charIndex: 40, sentIndex: 2 } } : o.listenPos,
    finished: {}, bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: {}, readEvents: [],
    listenLog: o.listenLog || { [day]: 420, [d1]: 180, [d2]: 120, [d3]: 60, [zeroDay]: 120 },
    listenBooks: o.listenBooks || { lA: 780, lB: 120 },
    listenBookDays: o.noBookDays ? undefined : (o.listenBookDays === undefined ? {
      [day]: { lA: 300, lB: 120 }, [d1]: { lA: 180 }, [d2]: { lA: 120 }, [d3]: { lA: 60 },
      [d4]: { lA: 30 }, [d5]: { lA: 60 }, [fut]: { lA: 600 }, [zeroDay]: { lGone: 120 }
    } : o.listenBookDays),
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 0, listenSeconds: o.listenSeconds === undefined ? 810 : o.listenSeconds,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  }));
  return { day, d1, d2, d3, d4, fut, zeroDay, zeroMonth };
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:bld', name: '卷详情日子测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB'].map((id) => ({
      id, sourceId: 'wn:bld', title: id === 'lA' ? '甲卷' : '乙卷', author: '试者',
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
  await p.evaluate(() => { location.hash = '#/book/lA'; });
  await p.waitForSelector('.detail-listen', { timeout: 8000 });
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
const daysInfo = (p) => p.evaluate(() => {
  const row = document.querySelector('.detail-listen-days');
  if (!row) return null;
  return {
    text: row.textContent.replace(/\s+/g, ' ').trim(),
    btns: Array.from(row.querySelectorAll('button')).map((b) => ({ val: b.dataset.val, text: b.textContent.trim(), title: b.getAttribute('title') })),
    notes: Array.from(row.querySelectorAll(':scope > span')).map((s) => s.textContent.trim())
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 卷详情「听过的日子」');
  {
    const { ctx, p, errs } = await scene(browser);
    const info = await daysInfo(p);
    ok('A1 卷详情出现「听过的日子」一行', !!info && info.notes.includes('听过的日子'), JSON.stringify(info));
    ok('A2 按日子从近到远只摆四枚', info && info.btns.length === 4
      && info.btns.map((b) => b.val).join(',') === [DAY, D1, D2, D3].join(','), JSON.stringify(info && info.btns));
    ok('A3 每枚写明这天的时长，与按卷按日账同源', info
      && info.btns[0].text.includes('5 分钟') && info.btns[1].text.includes('3 分钟')
      && info.btns[2].text.includes('2 分钟') && info.btns[3].text.includes('1 分钟'), JSON.stringify(info && info.btns));
    ok('A4 超过四天点名「等 5 天」', info && info.notes.includes('等 5 天'), JSON.stringify(info && info.notes));
    ok('A5 不足一分钟与未来日都不摆', info && !info.text.includes(back(4).slice(5))
      && !/600|10 分钟/.test(info.text), info && info.text);
    ok('A6 每枚 title 点名书名与当天时长', info && info.btns[0].title.includes('《甲卷》5 分钟'),
      info && info.btns[0].title);

    const s0 = await stored(p);
    await p.click('.detail-listen-days button[data-val="' + DAY + '"]');
    await p.waitForSelector('#dayDetail .dd-book', { timeout: 5000 });
    const dd = await p.evaluate(() => {
      const r = document.querySelector('#dayDetail');
      const b = r && r.querySelector('.dd-book');
      return { text: b ? b.textContent.replace(/\s+/g, ' ').trim() : '', inert: document.querySelector('#view').hasAttribute('inert') };
    });
    ok('A7 点某天打开当天明细并点名甲卷', /这天听了哪几卷/.test(dd.text) && /甲卷/.test(dd.text) && /5 分钟/.test(dd.text), JSON.stringify(dd));
    ok('A8 明细打开时页面被 inert 收住', dd.inert === true, JSON.stringify(dd));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(260);
    ok('A9 Esc 收明细逐键零写入且不 inert', (await stored(p)) === s0
      && !(await p.evaluate(() => document.querySelector('#view').hasAttribute('inert'))));
    await p.click('.detail-listen-days button[data-val="' + D1 + '"]');
    await p.waitForSelector('#dayDetail .dd-book');
    await p.mouse.click(4, 4);
    await p.waitForTimeout(260);
    ok('A10 遮罩收明细逐键零写入', (await stored(p)) === s0);
    await p.click('.detail-listen-days button[data-val="' + D2 + '"]');
    await p.waitForSelector('#dayDetail .dd-book');
    await p.click('#dayDetail .sh-head [data-action="close-day-detail"]');
    await p.waitForTimeout(260);
    ok('A11 关闭按钮收明细逐键零写入', (await stored(p)) === s0);
    ok('A12 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 老备份没有按卷按日账：整行不摆');
  {
    const { ctx, p, errs } = await scene(browser, { noBookDays: true });
    const info = await daysInfo(p);
    ok('B1 老账卷详情不摆「听过的日子」', info === null, JSON.stringify(info));
    ok('B2 「听过 X」主行照常', await p.evaluate(() => !!document.querySelector('.detail-listen')));
    ok('B3 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 月报页脚与听墨总榜月柱残余老话');
  {
    const { ctx, p, errs } = await scene(browser);
    /* 有按卷账但当月无满一分钟卷：点那个月的柱子看月报页脚 */
    const zeroYm = await p.evaluate(() => {
      const n = new Date();
      const m = n.getMonth() === 0 ? new Date(n.getFullYear() - 1, 11, 15) : new Date(n.getFullYear(), n.getMonth() - 1, 15);
      return m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0');
    });
    await fireAction(p, 'ink-month', zeroYm);
    await p.waitForSelector('#inkMonth .im-foot', { timeout: 5000 });
    const foot = await p.evaluate(() => (document.querySelector('#inkMonth .im-foot') || {}).textContent || '');
    ok('C1 有按卷账但当月无满一分钟卷时改说真话',
      /这个月没有满一分钟的按卷听墨/.test(foot) && !/按卷的账不记日子/.test(foot), foot);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);

    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForSelector('.ink-m-grid .ink-m-col', { timeout: 6000 });
    const ink = await p.evaluate(() => ({
      tips: Array.from(document.querySelectorAll('.ink-m-grid .ink-m-col')).map((e) => e.getAttribute('title') || ''),
      note: (document.querySelector('.ink-card .fin-note') || {}).textContent || ''
    }));
    ok('C2 当月柱子 tooltip 说「哪几天听了哪几卷」',
      ink.tips.some((t) => /哪几天听了哪几卷/.test(t)), JSON.stringify(ink.tips));
    ok('C3 总榜说明补上「哪几卷（老账没有就不列）」', /哪几卷（老账没有就不列）/.test(ink.note), ink.note);
    const s0 = await stored(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);
    ok('C4 逐键零写入', (await stored(p)) === s0);
    ok('C5 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 老账：页脚与月柱照旧说老话');
  {
    const { ctx, p, errs } = await scene(browser, { noBookDays: true });
    await fireAction(p, 'ink-month', THIS_YM);
    await p.waitForSelector('#inkMonth .im-foot');
    const foot = await p.evaluate(() => (document.querySelector('#inkMonth .im-foot') || {}).textContent || '');
    ok('D1 老账月报页脚仍是「按卷的账不记日子」', /按卷的账不记日子/.test(foot), foot);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(240);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForSelector('.ink-m-grid .ink-m-col');
    const ink = await p.evaluate(() => ({
      tips: Array.from(document.querySelectorAll('.ink-m-grid .ink-m-col')).map((e) => e.getAttribute('title') || ''),
      note: (document.querySelector('.ink-card .fin-note') || {}).textContent || ''
    }));
    ok('D2 老账月柱只说「哪几天在听」', ink.tips.some((t) => /哪几天在听/.test(t))
      && !ink.tips.some((t) => /哪几天听了哪几卷/.test(t)), JSON.stringify(ink.tips));
    ok('D3 老账总榜说明不提「哪几卷」', !/哪几卷（老账没有就不列）/.test(ink.note), ink.note);
    ok('D4 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 360 日间与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360 });
    await p.waitForTimeout(180);
    const box = await p.evaluate(() => {
      const c = document.querySelector('.detail-listen-days');
      const btns = Array.from(c.querySelectorAll('button')).map((b) => b.getBoundingClientRect());
      return { over: btns.some((r) => r.right > innerWidth + 1), rows: btns.length };
    });
    ok('E1 360 窄屏「听过的日子」都在屏内', !box.over && box.rows === 4, JSON.stringify(box));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v238_360.png'), fullPage: true });
    await p.click('[data-action="toggle-theme"]');
    await p.waitForTimeout(1400);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v238_night.png'), fullPage: true });
    const night = await p.evaluate(() => {
      const b = document.querySelector('.detail-listen-days button');
      return b ? getComputedStyle(b).color : '';
    });
    ok('E2 夜墨下日子按钮有可读颜色', !!night && night !== 'rgba(0, 0, 0, 0)', night);
    ok('E3 全程无脚本报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n卷详情听过的日子专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
