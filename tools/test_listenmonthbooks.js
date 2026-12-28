/* 墨卷 · 听墨月报「这月听了哪几卷」
   覆盖：只从 listenBookDays 按月聚合（不拿累计 listenBooks 倒推）、与日明细同源、
   翻月分账、不足一分钟不摆、卷已不在架与没记下是哪卷照实说、
   老账不摆这一段、三路关闭逐键零写入、360 窄屏与夜墨。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; }, addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; },
    cancel() { S.speaking = false; }, speak() { S.speaking = true; }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date();
const DAY = NOW.getFullYear() + '-' + pad(NOW.getMonth() + 1) + '-' + pad(NOW.getDate());
const YM = DAY.slice(0, 7);
const PM = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1);
const YM2 = PM.getFullYear() + '-' + pad(PM.getMonth() + 1);

function putDay(days, log, key, bookMap, logSec) {
  if (key > DAY) return;
  log[key] = (log[key] || 0) + logSec;
  if (!days[key]) days[key] = {};
  Object.keys(bookMap).forEach((id) => { days[key][id] = (days[key][id] || 0) + bookMap[id]; });
}

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: o.shelf || ['lA', 'lB', 'lC'], lastRead: '', localBooks: [],
    pinned: [], bookTags: {}, progress: {}, listenPos: {}, finished: {},
    bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: {}, listenLog: o.listenLog || {}, listenBooks: o.listenBooks || {},
    listenBookDays: o.listenBookDays || {}, readEvents: [],
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 0, listenSeconds: o.listenSeconds || 0,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  };
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

function seedSource() {
  const names = { lA: '甲卷', lB: '乙卷', lC: '丙卷' };
  window.MJ.sources.register({
    id: 'wn:imb', name: '月卷榜测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB', 'lC'].map((id) => ({
      id, sourceId: 'wn:imb', title: names[id], author: '试者',
      category: '试类', online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 4 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => Array.from({ length: 6 }, (_, i) =>
      '第 ' + (i + 1) + ' 段，' + id + ' 卷 ' + no + ' 章，' + '风过竹林叶响成一片，'.repeat(6) + '。'),
    getChapterNotes: () => []
  });
}

async function scene(browser, arg) {
  arg = arg || {};
  const ctx = await browser.newContext({ viewport: { width: arg.width || 430, height: arg.height || 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seedState, arg);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.waitForTimeout(220);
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
const readMonth = (p) => p.evaluate(() => {
  const r = document.querySelector('#inkMonth');
  if (!r) return null;
  const card = r.querySelector('.im-card').getBoundingClientRect();
  return {
    text: r.textContent.replace(/\s+/g, ' '),
    books: [...r.querySelectorAll('.im-book-row')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
    notes: [...r.querySelectorAll('.im-book-note')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
    foot: (r.querySelector('.im-foot') || {}).textContent || '',
    rows: [...r.querySelectorAll('.im-row')].map((x) => x.dataset.val),
    over: card.right > innerWidth + 1
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  const days = {}, log = {};
  putDay(days, log, YM + '-01', { lA: 300, lB: 120, lC: 30 }, 450);
  putDay(days, log, DAY, { lA: 180, lB: 60 }, 240);
  putDay(days, log, YM2 + '-10', { lA: 600, lB: 240 }, 840);
  putDay(days, log, YM2 + '-20', { lA: 120, gone: 180 }, 300);
  const main = {
    listenBookDays: days, listenLog: log,
    listenBooks: { lA: 1200, lB: 420, lC: 30, gone: 180 },
    listenSeconds: 1830
  };

  console.log('\n[一] 按月聚合：只认按卷按日账，与日明细同源');
  {
    const { ctx, p, errs } = await scene(browser, main);
    const before = await stored(p);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    const im = await readMonth(p);
    ok('A1 月明细出现「这月听了哪几卷」', /这月听了哪几卷/.test(im.text), im.text.slice(0, 180));
    ok('A2 按卷合计从多到少，甲卷 8 分钟、乙卷 3 分钟',
      im.books.length === 2 && /甲卷.*8 分钟/.test(im.books[0]) && /乙卷.*3 分钟/.test(im.books[1]),
      JSON.stringify(im.books));
    ok('A3 不足一分钟的丙卷不摆', !im.text.includes('《丙卷》'), im.text.slice(0, 200));
    ok('A4 按卷账与当月总账对得上，不多说差额', im.notes.length === 0, JSON.stringify(im.notes));

    await p.click('#inkMonth .im-row[data-val="' + DAY + '"]');
    await p.waitForSelector('#dayDetail .dd-card', { timeout: 6000 });
    const dd = (await p.evaluate(() => document.querySelector('#dayDetail').textContent.replace(/\s+/g, ' ')));
    const curBook = days[DAY] || days[YM + '-01'];
    ok('A5 点开当天仍是同一笔按日账（不按月账编日账）',
      /这天听了哪几卷/.test(dd) && dd.includes('《甲卷》') && dd.includes('《乙卷》')
      && (curBook.lA >= 180 ? /3 分钟/.test(dd) : /5 分钟/.test(dd)), dd.slice(0, 260));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(360);

    await fireAction(p, 'ink-month', YM2);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    const im2 = await readMonth(p);
    ok('A6 翻到上月换成那一月的卷账（甲卷 12 分钟、乙卷 4 分钟）',
      im2.books.length === 2 && /甲卷.*12 分钟/.test(im2.books[0]) && /乙卷.*4 分钟/.test(im2.books[1]),
      JSON.stringify(im2.books));
    ok('A7 已不在架上的那一卷照实点名',
      im2.notes.some((n) => /另有 1 卷已不在架上/.test(n)), JSON.stringify(im2.notes));
    ok('A8 全程逐键零写入', (await stored(p)) === before, 'localStorage changed');
    ok('A9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 老备份：没有按卷按日账就整段不摆');
  {
    const old = {
      listenBookDays: {}, listenLog: { [DAY]: 480 },
      listenBooks: { lA: 480, lB: 300 }, listenSeconds: 480
    };
    const { ctx, p, errs } = await scene(browser, old);
    const before = await stored(p);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    const im = await readMonth(p);
    ok('B1 不摆「这月听了哪几卷」', !/这月听了哪几卷/.test(im.text) && !im.books.length, im.text.slice(0, 180));
    ok('B2 页脚照旧说「按卷的账不记日子，这里只列时长」',
      /按卷的账不记日子/.test(im.foot) && /只列时长/.test(im.foot), im.foot);
    ok('B3 弹层里没有冒出任何书名', !/《甲卷》|《乙卷》|《丙卷》/.test(im.text), im.text.slice(0, 180));
    ok('B4 逐键零写入', (await stored(p)) === before, 'localStorage changed');
    ok('B5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 算不清的那部分照实说，不拿累计账倒推');
  {
    const d2 = {}, l2 = {};
    putDay(d2, l2, DAY, { lA: 300, lB: 120 }, 540);
    const seed = {
      listenBookDays: d2, listenLog: l2,
      listenBooks: { lA: 900, lB: 420, lC: 300 }, listenSeconds: 570
    };
    const { ctx, p, errs } = await scene(browser, seed);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    const im = await readMonth(p);
    ok('C1 真记下的照列（甲卷 5 分钟、乙卷 2 分钟）',
      im.books.length === 2 && /甲卷.*5 分钟/.test(im.books[0]) && /乙卷.*2 分钟/.test(im.books[1]),
      JSON.stringify(im.books));
    ok('C2 没记下是哪卷的那 2 分钟照实点一句',
      im.notes.some((n) => /另有 2 分钟没记下是哪卷/.test(n)) && !/另有 3 分钟/.test(im.text), JSON.stringify(im.notes));
    ok('C3 不拿累计 listenBooks 编出《丙卷》', !im.text.includes('《丙卷》'), im.text.slice(0, 220));
    ok('C4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 三路关闭逐键零写入、360 与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, main);
    const before = await stored(p);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(360);
    ok('D1 Esc 收起且零写入', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))) && (await stored(p)) === before);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.evaluate(() => document.querySelector('#inkMonth .sh-backdrop').click());
    await p.waitForTimeout(360);
    ok('D2 点遮罩收起且零写入', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))) && (await stored(p)) === before);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.click('#inkMonth .im-head [data-action="close-ink-month"]');
    await p.waitForTimeout(360);
    ok('D3 关闭按钮收起且零写入', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))) && (await stored(p)) === before);
    ok('D4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, Object.assign({ width: 360 }, main));
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v232_360.png'), fullPage: false });
    const im = await readMonth(p);
    ok('E1 360 窄屏不横向溢出且卷榜完整', !im.over && im.books.length === 2, JSON.stringify({ over: im.over, books: im.books }));
    ok('E2 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const night = Object.assign({}, main, { theme: 'night' });
    const { ctx, p, errs } = await scene(browser, night);
    await fireAction(p, 'ink-month', YM2);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v232_night.png'), fullPage: false });
    const im = await readMonth(p);
    ok('E3 夜墨卷榜与「已不在架上」照常可读', !im.over && im.books.length === 2 && im.notes.length === 1,
      JSON.stringify({ books: im.books, notes: im.notes }));
    ok('E4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n听墨月报按卷分岔专项：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) process.exit(1);
})();
