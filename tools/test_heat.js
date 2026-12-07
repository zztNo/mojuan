/* 墨卷 · 读墨年历（热力图）专项
   造一份半年的每日时长与翻章事件，验证：网格结构、累计/读过天数/最长连读、
   按卷排行顺序、月份标签、没有记录时不渲染这张卡片。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

const seed = () => {
  const now = new Date();
  const mk = (i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const log = {};
  for (let i = 0; i < 12; i++) log[mk(i)] = 1800;          /* 12 天连读，每天 30 分钟 */
  for (let i = 20; i < 40; i += 2) log[mk(i)] = 600;       /* 10 天零散，每天 10 分钟 */
  const evs = [];
  const t0 = Date.now();
  [['shijing', 40], ['lunyu', 28], ['ft1', 16]].forEach(([id, n], bi) => {
    for (let i = 0; i < n; i++) evs.push({ t: t0 - (i * 3600000) - bi * 1000, id, ch: i + 1 });
  });
  return { log, evs, days: Object.keys(log).length };
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 1000 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  const s = seed();
  await p.addInitScript((d) => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing', 'lunyu', 'ft1'],
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      readLog: d.log, readEvents: d.evs,
      localBooks: [{ id: 'ft1', local: true, title: '山海拾遗', author: '甲', kind: 'text', desc: 'd', words: '900字', chapters: ['一'], seal: '山', color: '#334', color2: '#112', motif: 'm1', addedAt: 1 }],
      progress: { shijing: { ch: 3, pct: 0.2, updated: 1 } }, pinned: []
    }));
  }, s);

  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(900);

  console.log('\n[一] 结构');
  const card = await p.evaluate(() => {
    const box = document.querySelector('.read-log.heat');
    if (!box) return null;
    const title = [...document.querySelectorAll('.section-title')].map((t) => t.textContent.trim());
    return {
      hasCard: true,
      titles: title,
      cols: box.querySelectorAll('.hm-col').length,
      cells: box.querySelectorAll('.hm-grid .hm-cell').length,
      months: [...box.querySelectorAll('.hm-months span')].map((x) => x.textContent.trim()).filter(Boolean),
      today: box.querySelectorAll('.hm-cell.today').length,
      top: box.querySelector('.hm-top').textContent.replace(/\s+/g, ' ').trim()
    };
  });
  ok('H0 墨斋出现「读墨年历」卡片', !!card && card.titles.includes('读墨年历'), JSON.stringify(card && card.titles));
  ok('H1 26 周 × 7 天 = 182 格', card.cols === 26 && card.cells === 182, 'cols=' + (card && card.cols) + ' cells=' + (card && card.cells));
  ok('H2 今天的格子被单独标出', card.today === 1, 'today=' + card.today);
  ok('H3 网格上方有月份刻度', card.months.length >= 4 && card.months.every((m) => /^\d+月$/.test(m)),
    JSON.stringify(card.months));

  console.log('\n[二] 统计口径');
  ok('H4 累计时长按每日秒数求和（7 小时 40 分）', /7 小时 40 分/.test(card.top), card.top);
  ok('H5 读过天数与记录一致（22 天）', /读过 22 天/.test(card.top), card.top);
  ok('H6 最长连读算出 12 天', /最长连读 12 天/.test(card.top), card.top);

  const rank = await p.evaluate(() => [...document.querySelectorAll('.hm-rank-row')].map((r) => ({
    name: r.querySelector('.hm-rank-name').textContent.trim(),
    n: r.querySelector('.hm-rank-n').textContent.trim(),
    w: Math.round(parseFloat(r.querySelector('.hm-rank-bar i').style.width))
  })));
  ok('H7 按卷排行按翻章数降序', rank.length === 3 && /诗经/.test(rank[0].name) && /论语/.test(rank[1].name)
    && rank[0].n === '40 章' && rank[1].n === '28 章' && rank[2].n === '16 章', JSON.stringify(rank));
  ok('H8 排行条按比例缩短且第一行占满', rank[0].w === 100 && rank[2].w < rank[1].w && rank[2].w < 100,
    JSON.stringify(rank.map((r) => r.w)));

  console.log('\n[三] 空数据');
  const p2 = await ctx.newPage();
  const errs2 = [];
  p2.on('pageerror', (e) => errs2.push(e.message));
  await p2.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: [], settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' }, readLog: {}, readEvents: []
    }));
  });
  await p2.goto(FILE + '#/me', { waitUntil: 'load' });
  await p2.waitForTimeout(700);
  const empty = await p2.evaluate(() => ({
    heat: !!document.querySelector('.read-log.heat'),
    titles: [...document.querySelectorAll('.section-title')].map((t) => t.textContent.trim())
  }));
  ok('H9 读与听都没有记录时不渲染这张卡片（「读墨记」仍留空态提示）',
    empty.heat === false && !empty.titles.includes('读墨年历') && empty.titles.includes('读墨记'),
    JSON.stringify(empty.titles));
  ok('H10 空数据页无脚本错误', errs2.length === 0, errs2.join(' | '));

  ok('H11 全程无控制台错误', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log(`\n读墨年历专项：${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
