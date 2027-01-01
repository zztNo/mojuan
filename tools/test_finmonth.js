/* 墨卷 · 墨斋「已竟」年格下的月份谱
   覆盖：一年多卷时出柱谱、只列有卷的月、柱高按卷数分档、最盛月着朱砂并写出门道、
   同月两卷与单卷不出谱、各月各一卷的说明、坏日子落今年不造 1970 格、读屏念得全、夜墨可见。 */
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

/* seed 会被序列化进页面执行：外面的常量与函数一律用不到，日期全在函数体里算 */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const mode = (arg && arg.mode) || 'year';
  const at = (y, m, d) => new Date(y, m, d, 12, 0, 0).getTime();
  const st = {
    v: 5, shelf: [],
    progress: {},
    settings: { pageMode: 'scroll', theme: (arg && arg.theme) || 'day', paper: 'xuan' },
    seconds: 600, readLog: {}, readEvents: [],
    checkin: { last: '', streak: 1, days: 3, hist: [] },
    annotations: {}
  };
  const books = [
    ['a1', '诗经', 2025, 1, 3],   /* 2 月 */
    ['a2', '论语', 2025, 1, 18],  /* 2 月 */
    ['a3', '庄子', 2025, 2, 1],   /* 3 月 */
    ['a4', '楚辞', 2025, 4, 9],   /* 5 月 */
    ['a5', '乐府', 2025, 10, 20], /* 11 月 */
    ['b1', '世说', 2024, 0, 2],   /* 1 月 */
    ['b2', '文心', 2024, 0, 20],  /* 1 月，同上一个月 */
    ['e1', '陶集', 2023, 0, 5],
    ['e2', '谢集', 2023, 3, 5],
    ['e3', '鲍集', 2023, 6, 5],
    ['c1', '近卷', 0, 0, 0]       /* 占位，下面换成本年 */
  ];
  const fin = {};
  const today = new Date();
  books.forEach(([id, , y, m, d]) => {
    if (!y) fin[id] = { at: today.getTime() - 3 * 86400000, ch: 1 };
    else if (mode === 'same') { if (id[0] === 'b') fin[id] = { at: at(y, m, d), ch: 1 }; }
    else if (mode === 'even') { if (id[0] === 'e') fin[id] = { at: at(y, m, d), ch: 1 }; }
    else if (mode === 'single') { if (id === 'e1') fin[id] = { at: at(y, m, d), ch: 1 }; }
    else fin[id] = { at: at(y, m, d), ch: 1 };
  });
  if (mode === 'single') {
    /* 只有今年一卷：年格里什么都不该出 */
    fin.c1 = { at: today.getTime() - 3 * 86400000, ch: 1 };
  }
  if (mode === 'bad') {
    /* 日子坏了：空值、字符串、负数、1970 之前 */
    fin.bad1 = { at: '', ch: 1 };
    fin.bad2 = { at: 'zzz', ch: 2 };
    fin.bad3 = { at: -5, ch: 1 };
  }
  st.finished = fin;
  st.shelf = Object.keys(fin);
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const BOOKS = {
  a1: '诗经', a2: '论语', a3: '庄子', a4: '楚辞', a5: '乐府',
  b1: '世说', b2: '文心', e1: '陶集', e2: '谢集', e3: '鲍集', c1: '近卷',
  bad1: '残一', bad2: '残二', bad3: '残三'
};

/* 书名要跟着 ids 一起递进来：页面里读不到外面的 BOOKS（闭包变量不会随函数序列化） */
const reg = (list) => {
  window.MJ.sources.register({
    id: 'wn:finmonth', name: '月份谱测试源', online: true, enabled: true,
    metasSync: () => list.map((x) => ({
      id: x.id, sourceId: 'wn:finmonth', title: x.title, author: '佚名',
      category: '古籍', online: true, words: '1万',
      chapters: [{ no: 1, title: '一' }]
    })),
    getChapterSync: () => ['正文一句。'],
    getChapterNotes: () => []
  });
};

const openMe = async (p, arg, ids) => {
  const list = ids.map((id) => ({ id, title: BOOKS[id] || id }));
  await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
  await p.waitForTimeout(240);
  await p.evaluate(reg, list);
  await p.waitForTimeout(300);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(560);
};

/* 把每个年格的抬头与它下面的柱谱一起取出来 */
const monthsOf = (p) => p.evaluate(() => {
  const years = Array.from(document.querySelectorAll('.fin-year'));
  return years.map((el) => {
    const bars = Array.from(el.querySelectorAll('.fin-m')).map((m) => ({
      m: (m.querySelector('b') || {}).textContent,
      tag: m.tagName,
      lv: Number(m.dataset.l),
      peak: m.classList.contains('is-peak'),
      h: Math.round(m.getBoundingClientRect().height),
      bw: Math.round(m.getBoundingClientRect().width),
      bar: Math.round((parseFloat(getComputedStyle(m, '::before').height) || 0))
    }));
    const tip = el.querySelector('.fin-months-tip');
    const box = el.querySelector('.fin-months');
    return {
      label: (el.querySelector('b') || {}).textContent.trim(),
      has: !!box,
      bars,
      tip: tip ? tip.textContent.trim() : '',
      aria: box ? box.getAttribute('aria-label') : '',
      role: box ? box.getAttribute('role') : '',
      boxW: box ? Math.round(box.getBoundingClientRect().width) : 0,
      boxH: box ? Math.round(box.getBoundingClientRect().height) : 0,
      barColor: bars.length ? getComputedStyle(el.querySelector('.fin-m.is-peak') || el.querySelector('.fin-m'), '::before').backgroundColor : '',
      // 柱谱之后紧跟着的是这一年的第一条卷
      nextItem: el.nextElementSibling ? el.nextElementSibling.className : ''
    };
  });
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 2025 年五卷散在四个月');
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(seed, { mode: 'year' });
  await openMe(p, {}, ['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'b2', 'c1']);
  const a = await monthsOf(p);
  const y25 = a.find((x) => x.label === '2025 年') || { bars: [] };
  const y24 = a.find((x) => x.label === '2024 年') || { bars: [] };
  const yNow = a.find((x) => x.label === (new Date().getFullYear() + ' 年')) || { bars: [] };

  ok('A1 2025 年那格有月份谱', y25.has, JSON.stringify(y25.label));
  ok('A2 只列有卷的四个月：2 · 3 · 5 · 11',
    y25.bars.map((b) => b.m).join('|') === '2|3|5|11', y25.bars.map((b) => b.m).join('|'));
  ok('A3 最盛的是 2 月，只有它着朱砂', y25.bars.filter((b) => b.peak).length === 1 && y25.bars[0].peak && y25.bars[0].m === '2',
    JSON.stringify(y25.bars.map((b) => [b.m, b.peak])));
  ok('A4 柱高按卷数分档：2 月四档、其余两档',
    y25.bars[0].lv === 4 && y25.bars.slice(1).every((b) => b.lv === 2),
    y25.bars.map((b) => b.lv).join('|'));
  ok('A5 柱画出来真的有高低（2 月比 3 月高）', y25.bars[0].bar > y25.bars[1].bar && y25.bars[1].bar > 0,
    y25.bars.map((b) => b.bar).join('|'));
  ok('A6 最盛月写明「最盛在 2 月」', y25.tip === '最盛在 2 月', y25.tip);
  ok('A7 读屏念得出每月几卷',
    /2025 年每月合上几卷/.test(y25.aria) && /2 月 2 卷/.test(y25.aria) && /11 月 1 卷/.test(y25.aria),
    y25.aria);
  /* 柱子可点（点一下只看这一月），所以整排是 group 而不是一张图，读屏逐根念 */
  ok('A8 柱谱成组念、每根柱是按钮', y25.role === 'group' && y25.bars.every((b) => b.tag === 'BUTTON'),
    y25.role + ' / ' + y25.bars.map((b) => b.tag).join(','));
  ok('A9 柱谱在年格内、紧接着是这一年的卷', /fin-item/.test(y25.nextItem || ''), y25.nextItem);
  ok('A10 柱谱撑满年格宽度、有高度', y25.boxW > 300 && y25.boxH >= 30, y25.boxW + '×' + y25.boxH);

  console.log('\n[二] 同月两卷与单卷：不出柱谱');
  ok('B1 2024 两卷都在 1 月 → 没有柱谱', !y24.has, String(y24.has));
  ok('B2 今年只一卷 → 没有柱谱', !yNow.has, String(yNow.has));
  ok('B3 年格本身还在（柱谱只是不加，不是丢年）', a.length === 3, JSON.stringify(a.map((x) => x.label)));

  console.log('\n[三] 各月各一卷：写明「每月各一卷」，谁也不标朱砂');
  const ctx2 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p2.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p2.addInitScript(seed, { mode: 'even' });
  await openMe(p2, {}, ['e1', 'e2', 'e3']);
  const c = await monthsOf(p2);
  const y23 = c.find((x) => x.label === '2023 年') || { bars: [] };
  ok('C1 三卷三个月 → 三根柱', y23.bars.map((b) => b.m).join('|') === '1|4|7', y23.bars.map((b) => b.m).join('|'));
  ok('C2 各一卷时谁也不着朱砂', y23.bars.every((b) => !b.peak), JSON.stringify(y23.bars.map((b) => b.peak)));
  ok('C3 说明写「每月各一卷」', y23.tip === '每月各一卷', y23.tip);
  ok('C4 三根柱一样高', new Set(y23.bars.map((b) => b.bar)).size === 1, y23.bars.map((b) => b.bar).join('|'));

  console.log('\n[四] 日子坏了：落今年，不造 1970 年格');
  const ctx4 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p4 = await ctx4.newPage();
  p4.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p4.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p4.addInitScript(seed, { mode: 'bad' });
  await openMe(p4, {}, ['bad1', 'bad2', 'bad3', 'c1']);
  const d = await monthsOf(p4);
  const cy = await p4.evaluate(() => new Date().getFullYear());
  ok('D1 只有今年一格', d.length === 1 && d[0].label === cy + ' 年', JSON.stringify(d.map((x) => x.label)));
  ok('D2 没有 1970 年格', !d.some((x) => /1970/.test(x.label)), JSON.stringify(d.map((x) => x.label)));
  ok('D3 三卷坏日子都落在今年格下（都在同一个月，故不出柱谱）', !d[0].has, String(d[0].has));

  console.log('\n[五] 夜墨下柱谱看得见');
  const ctx3 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p3 = await ctx3.newPage();
  p3.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p3.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p3.addInitScript(seed, { mode: 'year', theme: 'night' });
  await openMe(p3, {}, ['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'b2', 'c1']);
  const e = await monthsOf(p3);
  const n25 = e.find((x) => x.label === '2025 年') || { bars: [] };
  ok('E1 夜墨下柱谱还在', n25.has && n25.bars.length === 4, JSON.stringify(n25.bars.map((b) => b.m)));
  /* 浏览器可能回 rgb() 也可能回 color(srgb …)：只看「有颜色定义、且不是全透明」 */
  const bc = n25.barColor || '';
  const alpha = (bc.match(/\/\s*([\d.]+)\s*\)/) || [null, '1'])[1];
  ok('E2 柱子有颜色不是透明', /color|rgb|oklch/.test(bc) && Number(alpha) > 0.1, bc);
  const legible = await p3.evaluate(() => {
    const el = document.querySelector('.fin-m b');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { color: cs.color, size: parseFloat(cs.fontSize) };
  });
  ok('E3 月份数字有颜色、不小于 9px', legible && legible.color !== 'rgba(0, 0, 0, 0)' && legible.size >= 9,
    JSON.stringify(legible));

  ok('F1 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
