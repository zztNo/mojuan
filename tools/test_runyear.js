/* 墨卷 · 「连卷听记」按年收
   覆盖：跨年分成几格、年格头写「几程 · 几卷 · 约多久」、今年小标只在今年且着青竹、
   行里只留月日（年份升到格头）、坏日子落回今年、单程也收年、窄屏与夜墨。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:ry', name: '年格测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'yA', sourceId: 'wn:ry', title: '甲卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '甲卷第一章' }] },
      { id: 'yB', sourceId: 'wn:ry', title: '乙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '乙卷第一章' }] },
      { id: 'yC', sourceId: 'wn:ry', title: '丙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '丙卷第一章' }] }
    ],
    getChapterSync: (id, no) => [id + '第' + no + '章第1句。'],
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: o.shelf || ['yA', 'yB', 'yC'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    annotations: {}
  };
  if (o.runs) st.listenRuns = o.runs;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForSelector('.section', { timeout: 15000 });
  await p.waitForTimeout(400);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const sec = Array.from(document.querySelectorAll('.section'))
    .find((s) => (s.querySelector('.section-title') || {}).textContent
      && /连卷听记/.test(s.querySelector('.section-title').textContent));
  if (!sec) return { head: '', groups: [], order: [], rowMeta: [] };
  const shelf = sec.querySelector('.fin-shelf');
  return {
    head: sec.querySelector('.section-title').textContent,
    /* 每一格：年份、今年小标、格头右字 */
    groups: Array.from(sec.querySelectorAll('.fin-year')).map((el) => {
      const chip = el.querySelector('.fin-year-cur');
      const n = el.querySelector('.fin-year-n');
      return {
        year: (el.querySelector('b') || {}).textContent || '',
        cur: !!el.dataset.cur,
        chip: chip ? chip.textContent : '',
        chipColor: chip ? getComputedStyle(chip).color : '',
        n: n ? n.textContent : '',
        w: Math.round(el.getBoundingClientRect().width),
        h: Math.round(el.getBoundingClientRect().height)
      };
    }),
    /* 书架里的顺序：年格头（Y）与程行（R）交替，不该所有头都堆在最上面 */
    order: shelf ? Array.from(shelf.children).map((el) => el.classList.contains('fin-year')
      ? 'Y' + ((el.querySelector('b') || {}).textContent || '')
      : 'R') : [],
    rowMeta: Array.from(sec.querySelectorAll('.run-item .fin-meta')).map((el) => el.textContent)
  };
});

const RUN = (at, n, ch, sec, names, ids) => ({ at, n, ch, sec, names, ids });
const Y = (y, m, d) => new Date(y, m - 1, d, 20, 0, 0).getTime();

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = new Date();
  const THIS = now.getFullYear();
  const LAST = THIS - 1, OLD = THIS - 2;

  console.log('\n[一] 跨年分三格，倒序');
  const p = await newPage(browser, {
    runs: [
      RUN(new Date().getTime(), 3, 8, 3600, ['甲卷', '乙卷', '丙卷'], ['yA', 'yB', 'yC']),
      RUN(Y(LAST, 6, 9), 2, 5, 1800, ['甲卷', '乙卷'], ['yA', 'yB']),
      RUN(Y(OLD, 11, 2), 4, 10, 5400, ['甲卷', '乙卷', '丙卷', '甲卷'], ['yA', 'yB', 'yC', 'yA'])
    ]
  }, errs);
  const a = await snap(p);
  ok('A1 格头仍写「连卷听记 · 3 程」', a.head === '连卷听记 · 3 程', a.head);
  ok('A2 分成三格，年份倒序（今年在最上）',
    a.groups.length === 3 && a.groups[0].year === THIS + ' 年'
      && a.groups[1].year === LAST + ' 年' && a.groups[2].year === OLD + ' 年',
    a.groups.map((g) => g.year).join(' | '));
  ok('A3 年格头写「几程 · 几卷 · 约多久」',
    a.groups[0].n === '1 程 · 3 卷 · 约 1 小时', a.groups[0].n);
  ok('A4 两年的格头各算各的',
    a.groups[1].n === '1 程 · 2 卷 · 约 30 分钟' && a.groups[2].n === '1 程 · 4 卷 · 约 1 小时 30 分',
    a.groups[1].n + ' / ' + a.groups[2].n);
  ok('A5 年格头混在各自的行前面（不是全堆在顶上）',
    a.order.join(',') === 'Y' + THIS + ' 年,R,Y' + LAST + ' 年,R,Y' + OLD + ' 年,R',
    a.order.join(','));
  ok('A6 行里只留月日，年份不再重复', a.rowMeta.every((t) => /\d+ 月 \d+ 日/.test(t) && !/\d{4} 年/.test(t)),
    a.rowMeta.join(' | '));
  ok('A7 年格头有宽有高（不是空壳）', a.groups.every((g) => g.w > 200 && g.h >= 12),
    a.groups.map((g) => g.w + '×' + g.h).join(' '));

  console.log('\n[二] 「今年」小标只挂在今年那一格、着青竹');
  ok('B1 只有今年那格带 data-cur 与「今年」小标',
    a.groups[0].cur && a.groups[0].chip === '今年'
      && !a.groups[1].cur && !a.groups[1].chip && !a.groups[2].chip,
    a.groups.map((g) => g.cur + '/' + g.chip).join(' | '));
  ok('B2 今年小标是青竹色（跟「已竟」的朱砂分开）',
    /color|rgb|oklch/.test(a.groups[0].chipColor) && !/rgba\(0, 0, 0, 0\)/.test(a.groups[0].chipColor),
    a.groups[0].chipColor);

  console.log('\n[三] 没有时长的那一年：只报程数与卷数');
  const p2 = await newPage(browser, {
    runs: [
      RUN(Y(LAST, 3, 5), 2, 0, 0, ['甲卷', '乙卷'], ['yA', 'yB']),
      RUN(Y(THIS, 3, 5), 3, 0, 0, ['甲卷', '乙卷', '丙卷'], ['yA', 'yB', 'yC'])
    ]
  }, errs);
  const b = await snap(p2);
  ok('B3 老账年格头只写「1 程 · 2 卷」，不补 0 分钟',
    b.groups[0].n === '1 程 · 3 卷' && b.groups[1].n === '1 程 · 2 卷',
    b.groups.map((g) => g.n).join(' | '));

  console.log('\n[四] 坏日子的账在入库时就被挡掉，也不冒 1970 格');
  const p3 = await newPage(browser, {
    runs: [
      RUN(0, 2, 4, 600, ['甲卷', '乙卷'], ['yA', 'yB']),
      RUN('abc', 3, 5, 600, ['甲卷', '乙卷', '丙卷'], ['yA', 'yB', 'yC']),
      RUN(-1, 2, 4, 600, ['甲卷', '乙卷'], ['yA', 'yB']),
      RUN(new Date().getTime(), 2, 4, 600, ['甲卷', '乙卷'], ['yA', 'yB'])
    ]
  }, errs);
  const c = await snap(p3);
  ok('C1 只剩得清日子的那一程，还是只有今年一格',
    c.groups.length === 1 && c.groups[0].year === THIS + ' 年', c.groups.map((g) => g.year).join(' | '));
  ok('C2 这一格的账不含被挡掉的三笔：1 程 · 2 卷', c.groups[0].n === '1 程 · 2 卷 · 约 10 分钟', c.groups[0].n);
  ok('C3 一行还是一行，没有 1970 / NaN 格',
    c.order.join(',') === 'Y' + THIS + ' 年,R'
      && !c.groups.some((g) => /1970|NaN|undefined/.test(g.year + g.n)), c.order.join(',') + ' / ' + JSON.stringify(c.groups));

  console.log('\n[五] 窄屏与夜墨');
  const p4 = await newPage(browser, {
    theme: 'night',
    runs: [
      RUN(new Date().getTime(), 3, 8, 3600, ['甲卷', '乙卷', '丙卷'], ['yA', 'yB', 'yC']),
      RUN(Y(OLD, 11, 2), 4, 10, 5400, ['甲卷', '乙卷', '丙卷', '甲卷'], ['yA', 'yB', 'yC', 'yA'])
    ]
  }, errs, 360);
  const d = await snap(p4);
  ok('D1 夜墨下年格头仍写得出账', d.groups.length === 2 && /程 ·/.test(d.groups[0].n), JSON.stringify(d.groups));
  ok('D2 360px 下年格头不撑破（宽度不超过视口）', d.groups.every((g) => g.w <= 360),
    d.groups.map((g) => g.w).join(' '));
  ok('D3 夜墨下今年小标有颜色', /color|rgb|oklch/.test(d.groups[0].chipColor)
    && !/rgba\(0, 0, 0, 0\)/.test(d.groups[0].chipColor), d.groups[0].chipColor);

  console.log('\n[六] 只有一程：也收成今年一格，格头照写');
  const p5 = await newPage(browser, {
    runs: [RUN(new Date().getTime(), 2, 3, 90, ['甲卷', '乙卷'], ['yA', 'yB'])]
  }, errs);
  const e = await snap(p5);
  ok('E1 一程也有一格「今年」', e.groups.length === 1 && e.groups[0].cur, JSON.stringify(e.groups));
  ok('E2 格头写「1 程 · 2 卷 · 约 2 分钟」', e.groups[0].n === '1 程 · 2 卷 · 约 2 分钟', e.groups[0].n);
  ok('E3 那一行还在、仍写着念完 2 卷', e.order.join(',') === 'Y' + THIS + ' 年,R', e.order.join(','));

  ok('Z 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
