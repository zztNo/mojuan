/* 墨卷 · 三处翻页方向归一
   覆盖：岁末回望 year-step 与听墨月报 ink-month-step / 听墨年历 ink-year-step
   同为「-1 往更早、1 往更近」、箭头 / title / aria-label / 禁用态一致、
   三年中间态、逐年对照跳转后导航正确、三路关闭逐键零写入、360 与夜墨。 */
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

const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date();
const Y = NOW.getFullYear();
const DAY = Y + '-' + pad(NOW.getMonth() + 1) + '-' + pad(NOW.getDate());
const PREV = (Y - 1) + '-06-10';
const OLD = (Y - 2) + '-05-10';
const dPM = new Date(Y, NOW.getMonth() - 1, 10);
const dOM = new Date(Y, NOW.getMonth() - 2, 10);
const PM = dPM.getFullYear() + '-' + pad(dPM.getMonth() + 1);
const OM = dOM.getFullYear() + '-' + pad(dOM.getMonth() + 1);
const PMDAY = PM + '-10';
const OMDAY = OM + '-10';

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: {}, finished: {}, bookmarks: {},
    annotations: {}, bookNotes: {}, covers: {}, readLog: o.readLog || {}, readEvents: [],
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
    id: 'wn:ynav', name: '翻页测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB'].map((id) => ({
      id, sourceId: 'wn:ynav', title: names[id], author: '试者',
      category: '试类', online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 4 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: () => ['风过竹林叶响成一片。'],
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
const navOf = (p, sel) => p.evaluate((s) => {
  const root = document.querySelector(s);
  if (!root) return null;
  const prev = root.querySelector('[data-val="-1"]');
  const next = root.querySelector('[data-val="1"]');
  return {
    title: (root.querySelector('.sh-head b') || {}).textContent || '',
    prev: prev ? { disabled: prev.disabled, title: prev.getAttribute('title') || '', label: prev.getAttribute('aria-label') || '', html: prev.innerHTML } : null,
    next: next ? { disabled: next.disabled, title: next.getAttribute('title') || '', label: next.getAttribute('aria-label') || '', html: next.innerHTML } : null
  };
}, sel);

const seed = {
  readLog: { [DAY]: 3600, [PREV]: 1800, [OLD]: 600 },
  listenLog: { [DAY]: 300, [PMDAY]: 120, [OMDAY]: 180, [PREV]: 7200, [OLD]: 1200 },
  listenBooks: { lA: 600, lB: 7200 },
  listenBookDays: { [DAY]: { lA: 300 }, [PMDAY]: { lA: 120 }, [OMDAY]: { lA: 180 }, [PREV]: { lB: 7200 }, [OLD]: { lB: 1200 } },
  listenSeconds: 8700
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 岁末回望：左箭头往更早、右箭头往更近');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    await fireAction(p, 'open-year-report', String(Y));
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(260);
    let n = await navOf(p, '#yearReport .yr-nav');
    ok('A1 最新年：「上一年」可点、「下一年」禁用', !n.prev.disabled && n.next.disabled, JSON.stringify(n));
    ok('A2 左箭头标「上一年」、右箭头标「下一年」',
      n.prev.title === '上一年' && n.next.title === '下一年' && /left/.test(n.prev.html) && /right/.test(n.next.html),
      JSON.stringify(n));
    await p.click('#yearReport [data-action="year-step"][data-val="-1"]');
    await p.waitForTimeout(260);
    n = await navOf(p, '#yearReport .yr-nav');
    const r1 = await p.evaluate(() => ({
      title: (document.querySelector('#yearReport .sh-head b') || {}).textContent || '',
      hear: (document.querySelector('#yearReport .yr-hear') || {}).textContent || '',
      books: [...document.querySelectorAll('#yearReport .yr-lbooks .yr-book-row')].map((x) => x.textContent.trim())
    }));
    ok('A3 点左箭头翻到去年，中间年两个方向都可点',
      r1.title.indexOf(String(Y - 1)) >= 0 && !n.prev.disabled && !n.next.disabled, JSON.stringify({ r1, n }));
    ok('A4 去年听墨账不串今年（乙卷 2 小时）',
      /听书 2 小时/.test(r1.hear) && r1.books.some((x) => /乙卷/.test(x) && /2 小时/.test(x)), JSON.stringify(r1));
    await p.click('#yearReport [data-action="year-step"][data-val="-1"]');
    await p.waitForTimeout(260);
    n = await navOf(p, '#yearReport .yr-nav');
    ok('A5 到最早一年后「上一年」禁用、「下一年」可点', n.prev.disabled && !n.next.disabled, JSON.stringify(n));
    await p.click('#yearReport [data-action="year-step"][data-val="1"]');
    await p.waitForTimeout(260);
    n = await navOf(p, '#yearReport .yr-nav');
    const back = await p.evaluate(() => (document.querySelector('#yearReport .sh-head b') || {}).textContent || '');
    ok('A6 点右箭头往更近翻回去年', back.indexOf(String(Y - 1)) >= 0 && !n.prev.disabled && !n.next.disabled,
      JSON.stringify({ back, n }));
    await p.click('#yearReport [data-action="year-step"][data-val="1"]');
    await p.waitForTimeout(260);
    const cur = await p.evaluate(() => (document.querySelector('#yearReport .sh-head b') || {}).textContent || '');
    ok('A7 再点右箭头回到今年', cur.indexOf(String(Y)) >= 0, cur);
    await ctx.close();
  }

  console.log('\n[二] 与听墨月报、听墨年历方向同源');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    await fireAction(p, 'ink-month', OM);
    await p.waitForSelector('#inkMonth .im-card');
    await p.waitForTimeout(260);
    const m0 = await navOf(p, '#inkMonth .im-acts');
    ok('B1 月报最早一月「上一个月」禁用、「下一个月」可点',
      m0.prev.disabled && !m0.next.disabled && m0.prev.label === '上一个月' && m0.next.label === '下一个月',
      JSON.stringify(m0));
    await p.click('#inkMonth [data-action="ink-month-step"][data-val="1"]');
    await p.waitForTimeout(180);
    await p.click('#inkMonth [data-action="ink-month-step"][data-val="1"]');
    await p.waitForTimeout(180);
    const m1 = await navOf(p, '#inkMonth .im-acts');
    const mTitle = await p.evaluate(() => (document.querySelector('#inkMonth .im-title') || {}).textContent || '');
    ok('B2 月报 val=1 往更近翻月，与年报同一方向', /本月/.test(mTitle) && m1.next.disabled && !m1.prev.disabled,
      JSON.stringify({ mTitle, m1 }));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);

    await fireAction(p, 'open-ink-year', String(Y - 2));
    await p.waitForSelector('#inkYear .iy-card');
    await p.waitForTimeout(260);
    const y0 = await navOf(p, '#inkYear .iy-acts');
    ok('C1 听墨年历最早一年「上一年」禁用、「下一年」可点',
      y0.prev.disabled && !y0.next.disabled && y0.prev.label === '上一年' && y0.next.label === '下一年',
      JSON.stringify(y0));
    await p.click('#inkYear [data-action="ink-year-step"][data-val="1"]');
    await p.waitForTimeout(200);
    const yTitle = await p.evaluate(() => (document.querySelector('#inkYear .iy-title') || {}).textContent || '');
    ok('C2 听墨年历 val=1 往更近翻年', yTitle.indexOf(String(Y - 1)) >= 0, yTitle);
    await ctx.close();
  }

  console.log('\n[三] 逐年对照跳过来后导航仍对');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    await fireAction(p, 'open-year-report', String(Y));
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(260);
    await p.click('#yearReport .yr-acts [data-action="year-compare"]');
    await p.waitForSelector('#yearCompare .yc-card');
    await p.click('#yearCompare [data-action="yc-year"][data-val="' + String(Y - 2) + '"]');
    await p.waitForTimeout(300);
    const n = await navOf(p, '#yearReport .yr-nav');
    const title = await p.evaluate(() => (document.querySelector('#yearReport .sh-head b') || {}).textContent || '');
    ok('D1 对照跳到最早一年后「上一年」禁用', title.indexOf(String(Y - 2)) >= 0 && n.prev.disabled && !n.next.disabled,
      JSON.stringify({ title, n }));
    await ctx.close();
  }

  console.log('\n[四] 三路关闭逐键零写入、360 与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, seed);
    const before = await stored(p);
    await fireAction(p, 'open-year-report', String(Y));
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(260);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    ok('E1 Esc 零写入', !(await p.evaluate(() => !!document.querySelector('#yearReport'))) && await stored(p) === before, '');
    await fireAction(p, 'open-year-report', String(Y));
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(260);
    await p.mouse.click(4, 4);
    await p.waitForTimeout(200);
    ok('E2 遮罩零写入', !(await p.evaluate(() => !!document.querySelector('#yearReport'))) && await stored(p) === before, '');
    await fireAction(p, 'open-year-report', String(Y));
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(260);
    await p.click('#yearReport .sh-head [data-action="close-year-report"]');
    await p.waitForTimeout(200);
    ok('E3 关闭按钮零写入', !(await p.evaluate(() => !!document.querySelector('#yearReport'))) && await stored(p) === before, '');
    await ctx.close();
  }
  for (const arg of [{ width: 360 }, { theme: 'night' }]) {
    const { ctx, p, errs } = await scene(browser, Object.assign({}, seed, arg));
    await fireAction(p, 'open-year-report', String(Y));
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(280);
    const fit = await p.evaluate(() => {
      const n = document.querySelector('#yearReport .yr-nav');
      const c = document.querySelector('#yearReport .yr-card').getBoundingClientRect();
      return !!n && n.getBoundingClientRect().right <= c.right + 1
        && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
    });
    ok(arg.theme ? 'G1 夜墨翻年按钮可读' : 'F1 360 窄屏翻年按钮不溢出', fit, '');
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v235_' + (arg.theme ? 'night' : '360') + '.png'), fullPage: true });
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n三处翻页方向专项：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
