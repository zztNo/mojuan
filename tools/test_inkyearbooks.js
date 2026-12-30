/* 墨卷 · 听墨「一年」按卷清单与格子点名
   覆盖：这一年听了哪几卷只按 listenBookDays 当年真账（不拿累计 listenBooks 倒推）、
   按听时降序且不足一分钟不摆、跨年不串、未记下与不在架上照实点名、
   格子悬停点名当天听了哪几卷、与月报 / 总榜同源章号与 title、
   点一卷先收年历再开听、三路关闭逐键零写入、360 与夜墨。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
const ALL_ERRS = [];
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
const Y = NOW.getFullYear();
const DAY = Y + '-' + pad(NOW.getMonth() + 1) + '-' + pad(NOW.getDate());
const PREV = (Y - 1) + '-06-10';

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: o.listenPos || {}, finished: {}, bookmarks: {},
    annotations: {}, bookNotes: {}, covers: {}, readLog: {}, readEvents: [],
    listenLog: o.listenLog || {}, listenBooks: o.listenBooks || {},
    listenBookDays: o.listenBookDays || {},
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 0, listenSeconds: o.listenSeconds || 0,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  }));
}

function seedSource() {
  const names = { lA: '甲卷', lB: '乙卷' };
  window.MJ.sources.register({
    id: 'wn:iyb', name: '听墨年历测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB'].map((id) => ({
      id, sourceId: 'wn:iyb', title: names[id], author: '试者',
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
  p.on('pageerror', (e) => { errs.push('PAGEERROR ' + e.message); ALL_ERRS.push('PAGEERROR ' + e.message); });
  p.on('console', (m) => { if (m.type() === 'error') { errs.push('CONSOLE ' + m.text()); ALL_ERRS.push('CONSOLE ' + m.text()); } });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seedState, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/me'; });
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
const openYear = async (p, y) => {
  await fireAction(p, 'open-ink-year', String(y));
  await p.waitForSelector('#inkYear .iy-card', { timeout: 6000 });
  await p.waitForTimeout(280);
};
const readRows = (p) => p.evaluate(() => [...document.querySelectorAll('#inkYear .im-books-list .im-book-row')].map((r) => ({
  tag: r.tagName.toLowerCase(), act: r.dataset.action, val: r.dataset.val,
  title: r.getAttribute('title') || '', name: (r.querySelector('.im-book-name') || {}).textContent || '',
  sec: (r.querySelector('.im-book-n') || {}).textContent || ''
})));

const seed = {
  listenBookDays: { [DAY]: { lA: 300, lB: 120 } },
  listenLog: { [DAY]: 420 }, listenBooks: { lA: 300, lB: 120 }, listenSeconds: 420,
  listenPos: { lA: { ch: 2, charIndex: 40, sentIndex: 2 } }
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 这一年听了哪几卷：同源真账、降序、点一卷接着听');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    await openYear(p, Y);
    const rows = await readRows(p);
    ok('A1 两行按听时降序（甲卷 5 分钟在前、乙卷 2 分钟在后）',
      rows.length === 2 && /甲卷/.test(rows[0].name) && /5 分钟/.test(rows[0].sec)
        && /乙卷/.test(rows[1].name) && /2 分钟/.test(rows[1].sec), JSON.stringify(rows));
    ok('A2 两行都是按钮，走 ink-book-listen',
      rows.every((r) => r.tag === 'button' && r.act === 'ink-book-listen'), JSON.stringify(rows));
    const rank = await p.evaluate(() => {
      const r = document.querySelector('.hm-rank-row[data-id="lA"]');
      return r ? { val: r.dataset.val, title: r.getAttribute('title') || '' } : null;
    });
    ok('A3 与「听墨」总榜章号和提示逐字同源',
      rank && rows[0].val === 'lA|' + rank.val && rows[0].title === rank.title, JSON.stringify({ rank, r0: rows[0] }));
    const notes = await p.evaluate(() => [...document.querySelectorAll('#inkYear .im-book-note')].map((x) => x.textContent.trim()));
    ok('A4 账目对得上时不摆「没记下 / 不在架上」', notes.length === 0, JSON.stringify(notes));
    const cellTip = await p.evaluate((d) => {
      const b = document.querySelector('#inkYear button[data-action="ink-year-day"][data-val="' + d + '"]');
      return b ? b.getAttribute('title') || '' : '';
    }, DAY);
    ok('A5 当天格子悬停点名两卷与时长', /甲卷》5 分钟/.test(cellTip) && /乙卷》2 分钟/.test(cellTip), cellTip);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v236_430.png'), fullPage: true });
    const beforeClick = await stored(p);
    await p.click('#inkYear .im-book-row[data-val="lA|2"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(160);
    const after = await p.evaluate(() => ({
      yr: !!document.querySelector('#inkYear'),
      inert: document.querySelector('#listenRoot').hasAttribute('inert'),
      chapter: (document.querySelector('#listenChapter') || {}).textContent || ''
    }));
    ok('A6 点甲卷立刻收年历、开听且不 inert',
      !after.yr && !after.inert && /第2章/.test(after.chapter), JSON.stringify(after));
    ok('A7 点着接着听这一瞬间不写本机存档', await stored(p) === beforeClick, '');
    await ctx.close();
  }

  console.log('\n[二] 跨年不串账、不足一分钟不摆、没记下与不在架上照实说');
  {
    const arg = {
      listenBookDays: {
        [DAY]: { lA: 300, lB: 40, ghost: 3600 },
        [PREV]: { lB: 7200 }
      },
      listenLog: { [DAY]: 300 + 40 + 3600 + 600, [PREV]: 7200 },
      listenBooks: { lA: 300, lB: 7540, ghost: 3600 }, listenSeconds: 11740
    };
    const { ctx, p, errs } = await scene(browser, arg);
    await openYear(p, Y);
    const rows = await readRows(p);
    ok('B1 只列今年架上满一分钟的卷（甲卷 5 分钟，乙卷 40 秒不摆）',
      rows.length === 1 && /甲卷/.test(rows[0].name) && /5 分钟/.test(rows[0].sec), JSON.stringify(rows));
    const notes = await p.evaluate(() => [...document.querySelectorAll('#inkYear .im-book-note')].map((x) => x.textContent.trim()));
    ok('B2 未记下是哪卷与已不在架上各点一句',
      notes.some((n) => /另有 10 分钟没记下是哪卷/.test(n))
        && notes.some((n) => /另有 1 卷已不在架上/.test(n)), JSON.stringify(notes));
    ok('B3 去年听的乙卷两小时没算进今年',
      !rows.some((r) => /乙卷/.test(r.name)) && !notes.some((n) => /乙卷/.test(n)), JSON.stringify({ rows, notes }));
    const cellTip = await p.evaluate((d) => {
      const b = document.querySelector('#inkYear button[data-action="ink-year-day"][data-val="' + d + '"]');
      return b ? b.getAttribute('title') || '' : '';
    }, DAY);
    ok('B4 当天格子悬停也不拿不足一分钟的卷充数', /甲卷》5 分钟/.test(cellTip) && !/乙卷/.test(cellTip), cellTip);
    await fireAction(p, 'ink-year-step', '-1');
    await p.waitForTimeout(200);
    const prevRows = await readRows(p);
    ok('B5 翻到去年只列乙卷 2 小时（跨年各算各的）',
      prevRows.length === 1 && /乙卷/.test(prevRows[0].name) && /2 小时/.test(prevRows[0].sec), JSON.stringify(prevRows));
    await ctx.close();
  }

  console.log('\n[三] 老账不倒推：没有 listenBookDays 就一行不多说');
  {
    const arg = {
      listenBookDays: {}, listenBooks: { lA: 3600, lB: 1800 },
      listenLog: { [DAY]: 5400 }, listenSeconds: 5400
    };
    const { ctx, p, errs } = await scene(browser, arg);
    await openYear(p, Y);
    const block = await p.evaluate(() => !!document.querySelector('#inkYear .im-books'));
    const foot = await p.evaluate(() => (document.querySelector('#inkYear .iy-foot') || {}).textContent || '');
    const cellTip = await p.evaluate((d) => {
      const b = document.querySelector('#inkYear button[data-action="ink-year-day"][data-val="' + d + '"]');
      return b ? b.getAttribute('title') || '' : '';
    }, DAY);
    ok('C1 累计按卷听时不倒推成「这一年听了哪几卷」', !block, String(block));
    ok('C2 页脚照旧说老账没有就不列', /老账没有就不列/.test(foot), foot);
    ok('C3 格子 tooltip 不凭空编书名', !/卷》/.test(cellTip), cellTip);
    await ctx.close();
  }

  console.log('\n[四] 三路关闭逐键零写入、360 与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    const before = await stored(p);
    await openYear(p, Y);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    ok('D1 Esc 关掉年历且零写入', !(await p.evaluate(() => !!document.querySelector('#inkYear'))) && await stored(p) === before, '');
    await openYear(p, Y);
    await p.mouse.click(4, 4);
    await p.waitForTimeout(200);
    ok('D2 遮罩关掉年历且零写入', !(await p.evaluate(() => !!document.querySelector('#inkYear'))) && await stored(p) === before, '');
    await openYear(p, Y);
    await p.click('#inkYear .sh-head [data-action="close-ink-year"]');
    await p.waitForTimeout(200);
    ok('D3 关闭按钮关掉年历且零写入', !(await p.evaluate(() => !!document.querySelector('#inkYear'))) && await stored(p) === before, '');
    await ctx.close();
  }
  for (const arg of [{ width: 360 }, { theme: 'night' }]) {
    const { ctx, p, errs } = await scene(browser, Object.assign({}, seed, arg));
    await openYear(p, Y);
    const box = await p.evaluate(() => {
      const c = document.querySelector('#inkYear .iy-card').getBoundingClientRect();
      const rows = [...document.querySelectorAll('#inkYear .im-book-row')].map((r) => r.getBoundingClientRect());
      return { over: c.right > innerWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
        rowsOK: rows.length === 2 && rows.every((r) => r.right <= c.right + 1) };
    });
    ok(arg.theme ? 'E1 夜墨卷榜照常可读' : 'F1 360 窄屏卷行都在卡片内、无横溢',
      !box.over && box.rowsOK, JSON.stringify(box));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v236_' + (arg.theme ? 'night' : '360') + '.png'), fullPage: true });
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n听墨一年按卷清单专项：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
