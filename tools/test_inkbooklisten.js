/* 墨卷 · 听墨按卷清单「点一卷接着听」
   覆盖：月报 / 日明细 / 听墨总榜三处按卷行同章号同 title 口径、
   算得清成数才写「已听约 X%」、点行立刻收弹层并开听且不 inert、
   Esc / 遮罩 / 关闭三路逐键零写入、360 与夜墨。 */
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

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: o.listenPos || {}, finished: {}, bookmarks: {},
    annotations: {}, bookNotes: {}, covers: {}, readLog: {},
    listenLog: o.listenLog || {}, listenBooks: o.listenBooks || {},
    listenBookDays: o.listenBookDays || {}, readEvents: [],
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 0, listenSeconds: o.listenSeconds || 0,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  };
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

function seedSource() {
  const names = { lA: '甲卷', lB: '乙卷' };
  window.MJ.sources.register({
    id: 'wn:ibl', name: '听墨接着听测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB'].map((id) => ({
      id, sourceId: 'wn:ibl', title: names[id], author: '试者',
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

const seed = {
  listenBookDays: { [DAY]: { lA: 300, lB: 120 } },
  listenLog: { [DAY]: 420 }, listenBooks: { lA: 300, lB: 120 }, listenSeconds: 420,
  listenPos: { lA: { ch: 2, charIndex: 40, sentIndex: 2 } }
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 月报卷榜：按钮化、同源章号、算不清不报成数');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    const rows = await p.evaluate(() => [...document.querySelectorAll('#inkMonth .im-book-row')].map((r) => ({
      tag: r.tagName.toLowerCase(), act: r.dataset.action, val: r.dataset.val, title: r.getAttribute('title') || ''
    })));
    ok('A1 月报两行都是按钮，走 ink-book-listen',
      rows.length === 2 && rows.every((r) => r.tag === 'button' && r.act === 'ink-book-listen'), JSON.stringify(rows));
    ok('A2 甲卷带听位第 2 章与「已听约 X%」',
      rows[0].val === 'lA|2' && /接着听《甲卷》· 第 2 章 · 已听约 \d+%/.test(rows[0].title), JSON.stringify(rows[0]));
    ok('A3 乙卷没有听位，不编成数',
      rows[1].val === 'lB|1' && /接着听《乙卷》· 第 1 章/.test(rows[1].title) && !/已听约/.test(rows[1].title),
      JSON.stringify(rows[1]));
    /* 与听墨总榜同一套 title 与章号 */
    const rank = await p.evaluate(() => {
      const r = [...document.querySelectorAll('.hm-rank-row')].find((x) => x.dataset.id === 'lA');
      return r ? { val: r.dataset.val, title: r.getAttribute('title') || '' } : null;
    });
    ok('A4 与「听墨」总榜章号和提示逐字同源',
      rank && rank.val === rows[0].val.split('|')[1] && rank.title === rows[0].title, JSON.stringify(rank));

    await p.click('#inkMonth .im-book-row[data-val="lA|2"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(220);
    const after = await p.evaluate(() => ({
      im: !!document.querySelector('#inkMonth'),
      inert: document.querySelector('#listenRoot').hasAttribute('inert'),
      ch: (document.querySelector('#listenChapter') || {}).textContent || ''
    }));
    ok('A5 点月报甲卷立刻收弹层、开听且听卷层不 inert',
      !after.im && !after.inert && /第2章/.test(after.ch), JSON.stringify(after));
    ok('A6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 日明细卷榜：同样点一卷接着听');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    const before = await stored(p);
    await fireAction(p, 'hm-day', DAY);
    await p.waitForSelector('#dayDetail .dd-card', { timeout: 6000 });
    const rows = await p.evaluate(() => [...document.querySelectorAll('#dayDetail .dd-book .dd-ch')].map((r) => ({
      tag: r.tagName.toLowerCase(), act: r.dataset.action, val: r.dataset.val, title: r.getAttribute('title') || '',
      go: (r.querySelector('.dd-ch-go') || {}).textContent || ''
    })));
    ok('B1 日明细「这天听了哪几卷」也是按钮并写「接着听」',
      rows.length === 2 && rows.every((r) => r.tag === 'button' && r.act === 'ink-book-listen' && r.go === '接着听'),
      JSON.stringify(rows));
    ok('B2 与月报、总榜同一套章号与成数口径',
      rows[0].val === 'lA|2' && /已听约 \d+%/.test(rows[0].title) && rows[1].val === 'lB|1' && !/已听约/.test(rows[1].title),
      JSON.stringify(rows));
    await p.click('#dayDetail .dd-book .dd-ch[data-val="lA|2"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(220);
    const after = await p.evaluate(() => ({
      dd: !!document.querySelector('#dayDetail'),
      inert: document.querySelector('#listenRoot').hasAttribute('inert'),
      ch: (document.querySelector('#listenChapter') || {}).textContent || ''
    }));
    ok('B3 点日明细甲卷立刻收弹层、开听且听卷层不 inert',
      !after.dd && !after.inert && /第2章/.test(after.ch), JSON.stringify(after));
    ok('B4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 取消三路逐键零写入');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    const before = await stored(p);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(340);
    ok('C1 月报 Esc 收起且零写入', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))) && (await stored(p)) === before);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.evaluate(() => document.querySelector('#inkMonth .sh-backdrop').click());
    await p.waitForTimeout(340);
    ok('C2 月报遮罩收起且零写入', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))) && (await stored(p)) === before);
    await fireAction(p, 'hm-day', DAY);
    await p.waitForSelector('#dayDetail .dd-card', { timeout: 6000 });
    await p.click('#dayDetail .sh-head [data-action="close-day-detail"]');
    await p.waitForTimeout(340);
    ok('C3 日明细关闭按钮收起且零写入', !(await p.evaluate(() => !!document.querySelector('#dayDetail'))) && (await stored(p)) === before);
    ok('C4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 360 窄屏与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, Object.assign({ width: 360 }, seed));
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    await p.waitForTimeout(260);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v233_360.png'), fullPage: false });
    const box = await p.evaluate(() => {
      const c = document.querySelector('#inkMonth .im-card').getBoundingClientRect();
      const rows = [...document.querySelectorAll('#inkMonth .im-book-row')].map((r) => r.getBoundingClientRect());
      const badge = document.querySelector('.im-title i').getBoundingClientRect();
      const acts = document.querySelector('.im-acts').getBoundingClientRect();
      return {
        over: c.right > innerWidth + 1,
        rowsOK: rows.length === 2 && rows.every((r) => r.right <= c.right + 1),
        headOK: badge.right <= acts.left + 1 && acts.right <= c.right + 1
      };
    });
    ok('D1 360 窄屏两行按钮与「本月」抬头都不挤不溢出', !box.over && box.rowsOK && box.headOK, JSON.stringify(box));
    ok('D2 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, Object.assign({ theme: 'night' }, seed));
    await fireAction(p, 'hm-day', DAY);
    await p.waitForSelector('#dayDetail .dd-card', { timeout: 6000 });
    await p.waitForTimeout(260);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v233_night.png'), fullPage: false });
    const box = await p.evaluate(() => {
      const c = document.querySelector('#dayDetail .dd-card').getBoundingClientRect();
      return { over: c.right > innerWidth + 1, n: document.querySelectorAll('#dayDetail .dd-book .dd-ch').length };
    });
    ok('D3 夜墨日明细两行按钮不横溢', !box.over && box.n === 2, JSON.stringify(box));
    ok('D4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n听墨按卷清单接着听专项：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) process.exit(1);
})();
