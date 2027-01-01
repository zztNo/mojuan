/* 墨卷 · 已竟月份谱「点柱筛月」
   覆盖：点柱只留这一月、抬头改口、年格标让位、柱谱仍按整年画、再点松开、
   换月、看全年、不动账、点行仍开读竟卡、筛选态不写进备份、夜墨可辨、滚动位置不跳。 */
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

/* 2025 年四卷散在 1 月（两卷）、3 月、11 月；2024 年两卷都在 5 月（故不出柱谱）；今年一卷 */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const at = (y, m, d) => new Date(y, m, d, 12, 0, 0).getTime();
  const st = {
    v: 5, shelf: [], progress: {},
    settings: { pageMode: 'scroll', theme: (arg && arg.theme) || 'day', paper: 'xuan' },
    seconds: 600, readLog: {}, readEvents: [],
    checkin: { last: '', streak: 1, days: 3, hist: [] },
    annotations: { a1: [{ ch: 1, pi: 0, text: '关关雎鸠。', note: '', color: 'red', time: 3 }] },
    finished: {
      a1: { at: at(2025, 0, 3), ch: 1 },
      a2: { at: at(2025, 0, 18), ch: 1 },
      a3: { at: at(2025, 2, 1), ch: 1 },
      a4: { at: at(2025, 10, 20), ch: 1 },
      b1: { at: at(2024, 4, 2), ch: 1 },
      b2: { at: at(2024, 4, 9), ch: 1 },
      c1: { at: Date.now() - 4 * 86400000, ch: 1 }
    }
  };
  st.shelf = Object.keys(st.finished);
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const TITLES = { a1: '诗经', a2: '论语', a3: '庄子', a4: '楚辞', b1: '世说', b2: '文心', c1: '近卷' };

const reg = (list) => {
  window.MJ.sources.register({
    id: 'wn:finpick', name: '筛月测试源', online: true, enabled: true,
    metasSync: () => list.map((x) => ({
      id: x.id, sourceId: 'wn:finpick', title: x.title, author: '佚名',
      category: '古籍', online: true, words: '1万',
      chapters: [{ no: 1, title: '一' }]
    })),
    getChapterSync: () => ['正文一句。'],
    getChapterNotes: () => []
  });
};

const IDS = Object.keys(TITLES);

const openMe = async (p) => {
  await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
  await p.waitForTimeout(260);
  await p.evaluate(reg, IDS.map((id) => ({ id, title: TITLES[id] })));
  await p.waitForTimeout(320);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(560);
};

/* 一次取齐：抬头、年格标、柱谱（几个月、谁按下）、行、说明 */
const snap = (p) => p.evaluate(() => {
  const yrs = Array.from(document.querySelectorAll('.fin-year')).map((el) => ({
    label: (el.querySelector('b') || {}).textContent.trim(),
    cur: !!el.querySelector('.fin-year-cur'),
    pick: (el.querySelector('.fin-year-pick') || {}).textContent || '',
    n: (el.querySelector('.fin-year-n') || {}).textContent.trim()
  }));
  const mbox = document.querySelector('.fin-months');
  const bars = Array.from(document.querySelectorAll('.fin-m')).map((m) => ({
    m: (m.querySelector('b') || {}).textContent,
    on: m.getAttribute('aria-pressed') === 'true',
    peak: m.classList.contains('is-peak'),
    op: Number(getComputedStyle(m).opacity),
    bop: Number(getComputedStyle(m, '::before').opacity),
    label: m.getAttribute('aria-label') || '',
    tag: m.tagName
  }));
  const tip = document.querySelector('.fin-months-tip');
  return {
    head: (Array.from(document.querySelectorAll('.section-title')).map((x) => x.textContent.trim())
      .find((t) => /^已竟/.test(t))) || '',
    years: yrs,
    bars,
    pick: mbox ? mbox.dataset.pick === '1' : false,
    tip: tip ? tip.textContent.trim() : '',
    tipAct: !!(tip && tip.tagName === 'BUTTON'),
    items: Array.from(document.querySelectorAll('.fin-item')).map((x) => x.dataset.val),
    texts: Array.from(document.querySelectorAll('.fin-item')).map((x) => x.innerText.replace(/\n/g, ' · ')),
    note: (document.querySelector('.fin-note') || {}).textContent || ''
  };
});

const clickBar = async (p, val) => {
  await p.evaluate((v) => {
    const b = document.querySelector('.fin-m[data-val="' + v + '"]');
    if (b) b.click();
  }, val);
  await p.waitForTimeout(320);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 点「1 月」那根柱');
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(seed, {});
  await openMe(p);

  const a0 = await snap(p);
  ok('A0 未筛时三格年格、七卷', a0.years.length === 3 && a0.head === '已竟 · 7 卷', a0.head + ' / ' + a0.years.length);

  const before = await p.evaluate(() => localStorage.getItem('mojuan.state.v1'));
  await clickBar(p, '2025-1');
  const a = await snap(p);

  ok('A1 只留这一年一格', a.years.length === 1 && a.years[0].label === '2025 年', JSON.stringify(a.years));
  /* 行仍按读完日倒序：1 月 18 日的论语在前、1 月 3 日的诗经在后 */
  ok('A2 只列 1 月合上的两卷：论语 · 诗经', a.items.join('|') === 'a2|a1', a.items.join('|'));
  ok('A3 抬头改成「已竟 · 1 月 · 2 卷」', a.head === '已竟 · 1 月 · 2 卷', a.head);
  ok('A4 年格头挂上「1 月」标、卷数跟着改成 2 卷',
    a.years[0].pick === '1 月' && /^2 卷/.test(a.years[0].n), a.years[0].pick + ' / ' + a.years[0].n);
  ok('A5 柱谱仍按整年画（1 · 3 · 11 三月都在，不是只剩一根）',
    a.bars.map((b) => b.m).join('|') === '1|3|11', a.bars.map((b) => b.m).join('|'));
  ok('A6 选中的那根按下（aria-pressed=true），只有它一根',
    a.bars.filter((b) => b.on).length === 1 && a.bars.find((b) => b.m === '1').on,
    JSON.stringify(a.bars.map((b) => [b.m, b.on])));
  ok('A7 柱谱标着正筛着', a.pick, String(a.pick));
  /* 淡的只是柱子（::before），月份数字仍清楚 */
  ok('A8 别月的柱淡下去（柱子透明度低、月份数字仍可读）',
    a.bars.filter((b) => !b.on).every((b) => b.bop < 0.6) && a.bars.find((b) => b.on).bop > 0.9
      && a.bars.every((b) => b.op > 0.9),
    a.bars.map((b) => [b.m, b.bop, b.op].join(':')).join(' '));
  ok('A9 柱是按钮，读屏念得出「1 月 2 卷，再看全部」',
    a.bars.every((b) => b.tag === 'BUTTON')
      && /1 月 2 卷/.test(a.bars.find((b) => b.m === '1').label)
      && /再看全部/.test(a.bars.find((b) => b.m === '1').label),
    a.bars[0].tag + ' / ' + a.bars[0].label);
  ok('A10 右上角换成「看全年」按钮', a.tipAct && a.tip === '看全年', a.tip + ' / ' + a.tipAct);
  ok('A11 说明讲清在看什么、怎么退',
    /只看 1 月合上的 2 卷/.test(a.note) && /看全年/.test(a.note), a.note);
  const after = await p.evaluate(() => localStorage.getItem('mojuan.state.v1'));
  ok('A12 只改看法不动账：备份一个字没变', before === after, String(before === after));

  console.log('\n[二] 换一个月看');
  await clickBar(p, '2025-11');
  const b = await snap(p);
  ok('B1 换成 11 月：只一卷（楚辞）', b.items.join('|') === 'a4', b.items.join('|'));
  ok('B2 抬头跟着换', b.head === '已竟 · 11 月 · 1 卷', b.head);
  ok('B3 这次按下的是 11 月那根', b.bars.filter((x) => x.on).length === 1 && b.bars.find((x) => x.m === '11').on,
    JSON.stringify(b.bars.map((x) => [x.m, x.on])));

  console.log('\n[三] 再点同一根就松开 / 点「看全年」也松开');
  await clickBar(p, '2025-11');
  const c = await snap(p);
  ok('C1 再点一次复原：三格年格、七卷', c.years.length === 3 && c.head === '已竟 · 7 卷',
    c.head + ' / ' + c.years.length);
  ok('C2 没有一根按下', c.bars.every((x) => !x.on), JSON.stringify(c.bars.map((x) => x.on)));
  ok('C3 年格标回到「今年」', c.years[0].cur && !c.years[0].pick, JSON.stringify(c.years[0]));
  ok('C4 说明回到整年那句', /读完的卷按年收在这里/.test(c.note), c.note);

  await clickBar(p, '2025-3');
  await p.evaluate(() => { const b = document.querySelector('.fin-months-tip.is-act'); if (b) b.click(); });
  await p.waitForTimeout(320);
  const d = await snap(p);
  ok('D1 「看全年」点一下就回到整年', d.years.length === 3 && d.head === '已竟 · 7 卷',
    d.head + ' / ' + d.years.length);
  ok('D2 回来时柱谱没有残留按下', d.bars.every((x) => !x.on) && !d.pick, JSON.stringify(d.bars.map((x) => x.on)));

  console.log('\n[四] 筛着的时候点行仍开读竟卡，且不动账');
  await clickBar(p, '2025-1');
  const at0 = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished.a2.at);
  await p.evaluate(() => { document.querySelector('.fin-item[data-val="a2"]').click(); });
  await p.waitForSelector('#finishCard', { timeout: 4000 });
  await p.waitForTimeout(280);
  const card = await p.evaluate(() => {
    const root = document.querySelector('#finishCard');
    const dlg = root && root.querySelector('.sh-card');
    return { open: !!root && !root.hidden, label: (dlg && dlg.getAttribute('aria-label')) || '' };
  });
  ok('E1 读竟卡打开', card.open && /论语/.test(card.label), JSON.stringify(card).slice(0, 100));
  const at1 = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished.a2.at);
  ok('E2 读完时刻没被改写', at0 === at1, at0 + ' → ' + at1);
  await p.evaluate(() => { const b = document.querySelector('#finishCard [data-action="finish-close"]'); if (b) b.click(); });
  await p.waitForTimeout(240);

  console.log('\n[五] 筛选中滚动位置不跳');
  await p.evaluate(() => window.scrollTo(0, 260));
  await p.waitForTimeout(160);
  const y0 = await p.evaluate(() => window.scrollY);
  await clickBar(p, '2025-3');
  const y1 = await p.evaluate(() => window.scrollY);
  ok('F1 点柱后仍停在原处（不跳回页首）', Math.abs(y1 - y0) <= 4, y0 + ' → ' + y1);

  console.log('\n[六] 夜墨下筛选照样看得出');
  const ctx2 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p2.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p2.addInitScript(seed, { theme: 'night' });
  await openMe(p2);
  await clickBar(p2, '2025-1');
  const e = await snap(p2);
  ok('G1 夜墨下也筛得动', e.items.join('|') === 'a2|a1' && e.head === '已竟 · 1 月 · 2 卷',
    e.head + ' / ' + e.items.join('|'));
  const look = await p2.evaluate(() => {
    const on = document.querySelector('.fin-m.is-peak');
    const off = document.querySelector('.fin-m:not(.is-peak)');
    if (!on || !off) return null;
    const g = (el, p) => getComputedStyle(el, p);
    return {
      onBar: g(on, '::before').backgroundColor,
      onW: Math.round(on.getBoundingClientRect().width),
      onNum: getComputedStyle(on.querySelector('b')).color,
      offOp: Number(getComputedStyle(off).opacity),
      offBarOp: Number(getComputedStyle(off, '::before').opacity)
    };
  });
  ok('G2 选中那根有宽度、柱子有颜色', look && look.onW > 8 && /color|rgb|oklch/.test(look.onBar || ''),
    JSON.stringify(look));
  ok('G3 未选中的柱确实淡下去', look && look.offBarOp < 0.6, String(look && look.offBarOp));

  ok('H1 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
