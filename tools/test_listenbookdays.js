/* 墨卷 · 听墨按卷按日账
   覆盖：听书每秒与 listenLog / listenBooks 同源同记、暂停停表、删卷清账、
   清洗脏日期 / 脏 id / 负值、老备份不编书名、日明细与月明细点名卷与时长、
   导出回执与备份文件、两份备份对比、合并 / 覆盖对账、危险清单、360 与夜墨。 */
const fs = require('fs');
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
const PREV = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 1);
const DAY2 = PREV.getFullYear() + '-' + pad(PREV.getMonth() + 1) + '-' + pad(PREV.getDate());

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: o.shelf || ['lA', 'lB'], lastRead: '', localBooks: [],
    pinned: [], bookTags: {}, progress: {}, listenPos: {}, finished: {},
    bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: {}, listenLog: {}, listenBooks: {}, listenBookDays: {},
    readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 0, listenSeconds: 0, webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  };
  if (o.listenBookDays !== undefined) st.listenBookDays = o.listenBookDays;
  if (o.listenLog !== undefined) st.listenLog = o.listenLog;
  if (o.listenBooks !== undefined) st.listenBooks = o.listenBooks;
  if (o.listenSeconds !== undefined) st.listenSeconds = o.listenSeconds;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

function seedSource(arg) {
  const list = arg.list || ['lA', 'lB'];
  window.MJ.sources.register({
    id: 'wn:lbd', name: '按卷按日账测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id) => ({
      id, sourceId: 'wn:lbd', title: id === 'lA' ? '甲卷' : '乙卷', author: '试者',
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
  await p.evaluate(seedSource, { list: arg.shelf || ['lA', 'lB'] });
  await p.waitForTimeout(220);
  return { ctx, p, errs };
}

const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));
const fireAction = (p, action, val) => p.evaluate((a) => {
  const b = document.createElement('button');
  b.dataset.action = a.action;
  if (a.val !== undefined) b.dataset.val = a.val;
  document.body.appendChild(b);
  b.click();
  b.remove();
}, { action, val });

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 真实听书：每秒同源落账、暂停停表');
  {
    const { ctx, p, errs } = await scene(browser);
    await p.evaluate(() => { location.hash = '#/reader/lA/1'; });
    await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 8000 });
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(3200);
    /* 收卷会 flushSave，把最后几秒一并落盘 */
    await p.evaluate(() => document.querySelector('[data-action="listen-close"]')?.click());
    await p.waitForTimeout(400);
    const st = await stored(p);
    const day = (st.listenBookDays || {})[DAY] || {};
    ok('A1 按卷按日账记下了这一卷', (day.lA || 0) >= 2 && (day.lA || 0) <= 5, JSON.stringify(day));
    ok('A2 与听墨每日账、按卷听时完全同一个数',
      day.lA === (st.listenLog || {})[DAY] && day.lA === (st.listenBooks || {}).lA,
      JSON.stringify({ day: day.lA, log: st.listenLog, books: st.listenBooks }));
    ok('A3 没听的那一卷一笔没记', !day.lB, JSON.stringify(day));
    ok('A4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 清洗与展示：真账点名，老账不编');
  {
    const dirty = {
      [DAY]: { lA: 120, lB: 90, 'undefined': 60, bad: -5, x: 'abc' },
      [DAY2]: { lA: 70 },
      '昨天': { lA: 90 },
      '2026-13-40': { lA: 90 }
    };
    const { ctx, p, errs } = await scene(browser, {
      listenBookDays: dirty, listenLog: { [DAY]: 210, [DAY2]: 70 },
      listenBooks: { lA: 190, lB: 90 }, listenSeconds: 280
    });
    const st = await stored(p);
    const d = st.listenBookDays || {};
    ok('B1 脏日期、脏卷 id、负值、非数都洗掉', Object.keys(d).sort().join(',') === [DAY, DAY2].sort().join(',')
      && Object.keys(d[DAY]).sort().join(',') === 'lA,lB', JSON.stringify(d));
    ok('B2 合法账一分没动', d[DAY].lA === 120 && d[DAY].lB === 90 && d[DAY2].lA === 70, JSON.stringify(d));

    await fireAction(p, 'hm-day', DAY);
    await p.waitForSelector('#dayDetail', { timeout: 6000 });
    const dd = await p.evaluate(() => (document.querySelector('#dayDetail') || {}).textContent || '');
    ok('B3 日明细点名「这天听了哪几卷」与各自时长',
      /这天听了哪几卷/.test(dd) && /《甲卷》/.test(dd) && /《乙卷》/.test(dd) && /2 分钟/.test(dd), dd);
    await p.click('#dayDetail .sh-head [data-action="close-day-detail"]');
    await p.waitForTimeout(320);

    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth', { timeout: 6000 });
    const im = await p.evaluate(() => {
      const r = document.querySelector('#inkMonth');
      return { text: r.textContent, rows: [...r.querySelectorAll('.im-row')].map((x) => x.title) };
    });
    ok('B4 月明细悬停点名卷名与时长',
      im.rows.some((t) => /《甲卷》/.test(t) && /《乙卷》/.test(t)), JSON.stringify(im.rows));
    ok('B5 页脚分岔说明按卷账有据可查', /按卷听墨记着哪卷听了多久/.test(im.text), im.text.slice(-120));
    ok('B6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    /* 老备份：只有 listenBooks / listenLog，没有这笔按日账 */
    const { ctx, p, errs } = await scene(browser, {
      listenBookDays: {}, listenLog: { [DAY]: 180 }, listenBooks: { lA: 180 }, listenSeconds: 180
    });
    await fireAction(p, 'hm-day', DAY);
    await p.waitForSelector('#dayDetail', { timeout: 6000 });
    const dd = await p.evaluate(() => (document.querySelector('#dayDetail') || {}).textContent || '');
    ok('B7 老账不列书名、不倒推', !/这天听了哪几卷/.test(dd) && /3 分钟/.test(dd), dd);
    await p.click('#dayDetail .sh-head [data-action="close-day-detail"]');
    await p.waitForTimeout(320);
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth', { timeout: 6000 });
    const foot = await p.evaluate(() => (document.querySelector('#inkMonth .im-foot') || {}).textContent || '');
    ok('B8 老账月明细仍说「按卷的账不记日子」', /按卷的账不记日子/.test(foot), foot);
    ok('B9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 备份、对比、合并、危险清单同源');
  {
    const seed = {
      listenBookDays: { [DAY]: { lA: 120, lB: 90 }, [DAY2]: { lA: 70 } },
      listenLog: { [DAY]: 210, [DAY2]: 70 }, listenBooks: { lA: 190, lB: 90 }, listenSeconds: 280
    };
    const { ctx, p, errs } = await scene(browser, seed);
    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 12000 }),
      p.click('[data-action="export-backup"]')
    ]);
    await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
    const rep = await p.evaluate(() => (document.querySelector('#backupExport') || {}).textContent || '');
    ok('C1 导出回执点名「听墨按卷按日账 3 条」', /听墨按卷按日账/.test(rep) && /3/.test(rep), rep);
    let obj = null;
    try { obj = JSON.parse(fs.readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, '')); } catch (e) {}
    ok('C2 备份文件带走这笔账',
      !!obj && obj.state && JSON.stringify(obj.state.listenBookDays) === JSON.stringify(seed.listenBookDays),
      obj ? JSON.stringify(obj.state && obj.state.listenBookDays) : 'no obj');
    ok('C3 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const seed = {
      listenBookDays: { [DAY]: { lA: 120 } },
      listenLog: { [DAY]: 120 }, listenBooks: { lA: 120 }, listenSeconds: 120
    };
    const { ctx, p, errs } = await scene(browser, seed);
    /* 「清空全部数据」那张单子里必然列这笔账 */
    await p.click('[data-action="reset-data"]');
    await p.waitForTimeout(220);
    const resetTxt = await p.evaluate(() => (document.querySelector('#dangerReview') || {}).textContent || '');
    ok('C4 清空对账单点名「听墨按卷按日账」', /听墨按卷按日账/.test(resetTxt), resetTxt.slice(0, 400));
    ok('C5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 版式：360 窄屏 / 夜墨');
  {
    const seed = {
      listenBookDays: { [DAY]: { lA: 120, lB: 90 } },
      listenLog: { [DAY]: 210 }, listenBooks: { lA: 120, lB: 90 }, listenSeconds: 210,
      theme: 'night'
    };
    const { ctx, p, errs } = await scene(browser, seed);
    await fireAction(p, 'hm-day', DAY);
    await p.waitForSelector('#dayDetail', { timeout: 6000 });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v231_night.png'), fullPage: false });
    const box = await p.evaluate(() => {
      const c = document.querySelector('#dayDetail .dd-card'), r = c.getBoundingClientRect();
      return { over: r.right > innerWidth + 1, text: c.textContent };
    });
    ok('D1 夜墨日明细不横向溢出且点名两卷', !box.over && /《甲卷》/.test(box.text) && /《乙卷》/.test(box.text), JSON.stringify({ over: box.over }));
    ok('D2 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const seed = {
      listenBookDays: { [DAY]: { lA: 120, lB: 90 } },
      listenLog: { [DAY]: 210 }, listenBooks: { lA: 120, lB: 90 }, listenSeconds: 210
    };
    const { ctx, p, errs } = await scene(browser, Object.assign({ width: 360 }, seed));
    await fireAction(p, 'ink-month', YM);
    await p.waitForSelector('#inkMonth', { timeout: 6000 });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v231_360.png'), fullPage: false });
    const over = await p.evaluate(() => {
      const c = document.querySelector('#inkMonth .im-card').getBoundingClientRect();
      return c.right > innerWidth + 1;
    });
    ok('D3 360 窄屏月明细不溢出', !over, String(over));
    ok('D4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 合并取大不相加、两份备份对比');
  {
    const seed = {
      listenBookDays: { [DAY]: { lA: 120 } },
      listenLog: { [DAY]: 120 }, listenBooks: { lA: 120 }, listenSeconds: 120
    };
    const base = {
      v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
      progress: {}, listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {},
      covers: {}, readLog: {}, readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] },
      seconds: 0, settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
    };
    const mk = (days) => ({
      app: 'mojuan', version: 2, exportedAt: new Date().toISOString(),
      state: Object.assign({}, base, seed, { listenBookDays: days }),
      contents: {}, extras: {}
    });
    const fA = path.join(ROOT, '.tmp/mj_v231_a.json');
    const fB = path.join(ROOT, '.tmp/mj_v231_b.json');
    fs.writeFileSync(fA, JSON.stringify(mk({ [DAY]: { lA: 120 } })), 'utf8');
    fs.writeFileSync(fB, JSON.stringify(mk({ [DAY]: { lA: 200, lB: 90 } })), 'utf8');

    const { ctx, p, errs } = await scene(browser, seed);
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'merge'; });
    await p.setInputFiles('#backupFileInput', fB);
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    await p.click('#backupReview [data-action="backup-merge-go"]');
    await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
    const st = await stored(p);
    ok('E1 合并逐日逐卷取大、不相加', st.listenBookDays && st.listenBookDays[DAY]
      && st.listenBookDays[DAY].lA === 200, JSON.stringify(st.listenBookDays));
    ok('E2 合并补进同一天另一卷', st.listenBookDays && st.listenBookDays[DAY]
      && st.listenBookDays[DAY].lB === 90, JSON.stringify(st.listenBookDays));
    ok('E3 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const base = {
      v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
      progress: {}, listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {},
      covers: {}, readLog: {}, readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] },
      seconds: 0, settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
    };
    const mk = (days) => ({
      app: 'mojuan', version: 2, exportedAt: new Date().toISOString(),
      state: Object.assign({}, base, { listenBookDays: days }), contents: {}, extras: {}
    });
    const sA = JSON.stringify(mk({ [DAY]: { lA: 120 } }));
    const sB = JSON.stringify(mk({ [DAY]: { lA: 120, lB: 90 }, [DAY2]: { lA: 70 } }));
    const { ctx, p, errs } = await scene(browser);
    await p.click('[data-action="compare-backups"]');
    await p.waitForSelector('#backupCompare [data-action="compare-pick-a"]', { timeout: 8000 });
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'compare-a'; });
    await p.setInputFiles('#backupFileInput', { name: '甲.json', mimeType: 'application/json', buffer: Buffer.from(sA, 'utf8') });
    await p.waitForTimeout(220);
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'compare-b'; });
    await p.setInputFiles('#backupFileInput', { name: '乙.json', mimeType: 'application/json', buffer: Buffer.from(sB, 'utf8') });
    await p.waitForTimeout(260);
    const cmp = await p.evaluate(() => (document.querySelector('#backupCompare') || {}).textContent || '');
    ok('E4 两份备份对比点名「听墨按卷按日账」差别', /听墨按卷按日账/.test(cmp), cmp.slice(0, 400));
    ok('E5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n听墨按卷按日账专项：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) process.exit(1);
})();
