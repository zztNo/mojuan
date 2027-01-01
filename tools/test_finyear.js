/* 墨卷 · 墨斋「已竟」按年分组
   覆盖：年格顺序倒序、每格卷数与摘记数、今年标、行里不再重复年份、
   跨年时卷仍按读完日倒序、单一年份只一格、点行仍开读竟卡且不动账、夜墨下仍在。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));
const { freezeNodeDate, freezePageDate } = require(path.resolve(__dirname, '../.tmp/freeze_date.js'));
freezeNodeDate('2026-10-15T10:00:00+08:00');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* 跨年：今年一卷、去年两卷、前年一卷。往年用固定日期，今年跟着系统走。
   注意 seed 会被序列化进页面执行，外面的函数与常量用不了，只能写在函数体里 */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const single = arg && arg.single;
  const thisYearAt = Date.now() - 2 * 86400000;
  const y2025a = new Date(2025, 10, 20, 12, 0, 0).getTime();
  const y2025b = new Date(2025, 5, 1, 12, 0, 0).getTime();
  const y2024 = new Date(2024, 2, 5, 12, 0, 0).getTime();
  const st = {
    v: 5, shelf: ['q1', 'q2', 'q3', 'q4'],
    progress: { q1: { ch: 3, pct: 1, updated: Date.now() } },
    settings: { pageMode: 'scroll', theme: (arg && arg.theme) || 'day', paper: 'xuan' },
    seconds: 3600, readLog: {}, readEvents: [],
    checkin: { last: '', streak: 1, days: 9, hist: [] },
    annotations: {
      q1: [{ ch: 1, pi: 0, text: '关关雎鸠。', note: '', color: 'red', time: 3 }],
      q3: [{ ch: 1, pi: 0, text: '子在川上曰。', note: '批：好句', color: 'jade', time: 5 }]
    }
  };
  st.finished = single
    ? { q1: { at: new Date(2023, 7, 9, 12, 0, 0).getTime(), ch: 3 }, q2: { at: new Date(2023, 1, 2, 12, 0, 0).getTime(), ch: 2 } }
    : {
      q1: { at: thisYearAt, ch: 3 },
      q3: { at: y2025a, ch: 1 },
      q4: { at: y2025b, ch: 2 },
      q2: { at: y2024, ch: 2 }
    };
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const reg = () => window.MJ.sources.register({
  id: 'wn:finyear', name: '年格测试源', online: true, enabled: true,
  metasSync: () => [
    { id: 'q1', sourceId: 'wn:finyear', title: '诗经', author: '佚名', category: '古籍', online: true, words: '2.4万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] },
    { id: 'q2', sourceId: 'wn:finyear', title: '论语', author: '孔子', category: '古籍', online: true, words: '1.1万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }] },
    { id: 'q3', sourceId: 'wn:finyear', title: '庄子', author: '庄周', category: '古籍', online: true, words: '6.6万',
      chapters: [{ no: 1, title: '一' }] },
    { id: 'q4', sourceId: 'wn:finyear', title: '楚辞', author: '屈原', category: '古籍', online: true, words: '3.2万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }] }
  ],
  getChapterSync: () => ['正文一句。'],
  getChapterNotes: () => []
});

const openMe = async (p) => {
  await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
  await p.waitForTimeout(260);
  await p.evaluate(reg);
  await p.waitForTimeout(320);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(520);
};

/* 按 DOM 次序把年格与行一起取出来，才验得了「哪一年的卷落在哪一年下面」 */
const rowsOf = (p) => p.evaluate(() => {
  const box = document.querySelector('.fin-shelf');
  const head = Array.from(document.querySelectorAll('.section-title')).map((x) => x.textContent.trim());
  const seq = box ? Array.from(box.children).map((el) => el.classList.contains('fin-year')
    ? { kind: 'year', label: (el.querySelector('b') || {}).textContent.trim(), cur: !!el.querySelector('.fin-year-cur'), n: (el.querySelector('.fin-year-n') || {}).textContent.trim() }
    : { kind: 'item', id: el.dataset.val, text: el.innerText.replace(/\n/g, ' · ') }) : [];
  return {
    has: !!box,
    head: head.find((t) => /^已竟/.test(t)) || '',
    seq,
    years: seq.filter((x) => x.kind === 'year'),
    items: seq.filter((x) => x.kind === 'item'),
    note: (document.querySelector('.fin-note') || {}).textContent || ''
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 跨三年的已竟');
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(seed, {});
  await openMe(p);
  const a = await rowsOf(p);

  const cy = await p.evaluate(() => new Date().getFullYear());
  ok('A1 已竟一格在', a.has, String(a.has));
  ok('A2 抬头仍写总卷数', a.head === '已竟 · 4 卷', a.head);
  ok('A3 三个年份各一格', a.years.length === 3, JSON.stringify(a.years.map((y) => y.label)));
  ok('A4 年格按年份倒序：今年 → 2025 → 2024',
    a.years.map((y) => y.label).join('|') === [cy + ' 年', '2025 年', '2024 年'].join('|'),
    a.years.map((y) => y.label).join('|'));
  ok('A5 每格写清这一年合上几卷', a.years.map((y) => y.n).join('|') === '1 卷 · 1 摘|2 卷 · 1 摘|1 卷',
    a.years.map((y) => y.n).join('|'));
  ok('A6 只有今年那格带「今年」标', a.years.filter((y) => y.cur).length === 1 && a.years[0].cur,
    JSON.stringify(a.years.map((y) => y.cur)));
  ok('A7 四卷都在', a.items.length === 4, String(a.items.length));
  ok('A8 跨年也按读完日倒序：诗经 → 庄子 → 楚辞 → 论语',
    a.items.map((x) => x.id).join('|') === 'q1|q3|q4|q2', a.items.map((x) => x.id).join('|'));
  ok('A9 行里的日子不再重复年份', a.items.every((x) => /\d+ 月 \d+ 日 读完/.test(x.text) && !/\d{4} 年/.test(x.text)),
    a.items[0].text);
  ok('A10 卷落在自己的年格下面（诗经跟今年，论语跟 2024）',
    a.seq[0].label === cy + ' 年' && a.seq[1].id === 'q1' && a.seq[5].label === '2024 年' && a.seq[6].id === 'q2',
    JSON.stringify(a.seq.map((x) => x.kind === 'year' ? x.label : x.id)));
  ok('A11 说明里写了这些年共留下几条摘记', /留下 2 条摘记/.test(a.note), a.note);
  ok('A12 年格里有摘记数（2025 那格 1 摘）', /1 摘/.test(a.years[1].n), a.years[1].n);

  console.log('\n[二] 点行仍开读竟卡，且不动账');
  const before = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished.q2.at);
  await p.evaluate(() => { document.querySelectorAll('.fin-item[data-val="q2"]')[0].click(); });
  await p.waitForSelector('#finishCard', { timeout: 4000 });
  await p.waitForTimeout(300);
  const card = await p.evaluate(() => {
    const root = document.querySelector('#finishCard');
    if (!root) return { open: false };
    const dlg = root.querySelector('.sh-card');
    return {
      open: !root.hidden && root.getAttribute('aria-hidden') !== 'true',
      label: (dlg && dlg.getAttribute('aria-label')) || '',
      active: !!root.querySelector('#finishCanvas')
    };
  });
  ok('B1 读竟卡打开', card.open && card.active, JSON.stringify(card).slice(0, 120));
  ok('B2 开的是论语那一张', /《论语》读竟卡/.test(card.label), card.label.slice(0, 80));
  const after = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished.q2.at);
  ok('B3 只开卡不动账：读完时刻没被改写', before === after, before + ' → ' + after);
  await p.evaluate(() => { const b = document.querySelector('#finishCard [data-action="finish-close"]'); if (b) b.click(); });
  await p.waitForTimeout(220);

  console.log('\n[三] 只读过一年：一格，且没有「今年」标');
  const ctx2 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p2.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p2.addInitScript(seed, { single: true });
  await openMe(p2);
  const c = await rowsOf(p2);
  ok('C1 只有一格年格', c.years.length === 1, JSON.stringify(c.years.map((y) => y.label)));
  ok('C2 年格写 2023 年、两卷', c.years[0] && c.years[0].label === '2023 年' && /^2 卷/.test(c.years[0].n),
    JSON.stringify(c.years[0]));
  ok('C3 往年不加「今年」标', c.years[0] && !c.years[0].cur, String(c.years[0] && c.years[0].cur));
  ok('C4 两行仍在', c.items.length === 2, String(c.items.length));

  console.log('\n[四] 夜墨下照旧');
  const ctx3 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p3 = await ctx3.newPage();
  p3.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p3.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p3.addInitScript(seed, { theme: 'night' });
  await openMe(p3);
  const d = await rowsOf(p3);
  ok('D1 夜墨下年格仍在', d.years.length === 3, JSON.stringify(d.years.map((y) => y.label)));
  const vis = await p3.evaluate(() => {
    const el = document.querySelector('.fin-year-n');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { color: cs.color, w: el.getBoundingClientRect().width };
  });
  ok('D2 年格那行卷数看得见（有宽有颜色）', vis && vis.w > 10 && vis.color !== 'rgba(0, 0, 0, 0)', JSON.stringify(vis));

  ok('E1 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
