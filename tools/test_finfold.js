/* 墨卷 · 年格头可点收起
   覆盖：「已竟」与「连卷听记」两格的年格头都点得动、收起的只是行不是账、
   柱谱跟着收起、筛着某月时不给收、两格的年各自记（同一年的「已竟」收了不连累「听记」）、
   收起态只活在会话里（不进备份）、离开墨斋再回来还收着、窄屏与夜墨。 */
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
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:fd', name: '年格收起测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'fA', sourceId: 'wn:fd', title: '甲卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '甲卷第一章' }] },
      { id: 'fB', sourceId: 'wn:fd', title: '乙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '乙卷第一章' }] },
      { id: 'fC', sourceId: 'wn:fd', title: '丙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '丙卷第一章' }] },
      { id: 'fD', sourceId: 'wn:fd', title: '丁卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '丁卷第一章' }] }
    ],
    getChapterSync: (id, no) => [id + '第' + no + '章第1句。'],
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const at = (y, m, d) => new Date(y, m - 1, d, 20, 0, 0).getTime();
  const THIS = new Date().getFullYear();
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['fA', 'fB', 'fC', 'fD'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    /* 今年两卷、且分在两个月：柱谱画得出来，才验得了「收起连柱谱一起收」 */
    finished: {
      fA: { at: at(THIS, 7, 3), ch: 4 },
      fB: { at: at(THIS, 3, 9), ch: 5 },
      fC: { at: at(THIS - 1, 6, 1), ch: 3 },
      fD: { at: at(THIS - 2, 2, 7), ch: 2 }
    },
    listenRuns: [
      { at: at(THIS, 4, 2), n: 2, ch: 5, sec: 1200, names: ['甲卷', '乙卷'], ids: ['fA', 'fB'] },
      { at: at(THIS - 1, 9, 3), n: 3, ch: 8, sec: 3600, names: ['甲卷', '乙卷', '丙卷'], ids: ['fA', 'fB', 'fC'] }
    ]
  }));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForSelector('.section', { timeout: 15000 });
  await p.waitForTimeout(400);
  return p;
};

/* 抓一格年格头的全貌：是不是按钮、按没按下、折角朝哪、底下还剩几行几柱 */
const snap = (p, re) => p.evaluate((src) => {
  const rx = new RegExp(src);
  const sec = Array.from(document.querySelectorAll('.section')).find((s) => {
    const t = s.querySelector('.section-title');
    return t && rx.test(t.textContent);
  });
  if (!sec) return { head: '', years: [] };
  const shelf = sec.querySelector('.fin-shelf');
  const out = [];
  if (shelf) {
    Array.from(shelf.children).forEach((el) => {
      if (el.classList.contains('fin-year')) {
        const tog = el.querySelector('.fin-year-tog');
        const ic = el.querySelector('.fin-fold-i');
        const n = el.querySelector('.fin-year-n');
        out.push({
          year: (el.querySelector('b') || {}).textContent || '',
          n: n ? n.textContent : '',
          tag: tog ? tog.tagName : '',
          act: tog ? (tog.dataset.action || '') : '',
          val: tog ? (tog.dataset.val || '') : '',
          expanded: tog ? tog.getAttribute('aria-expanded') : null,
          folded: el.classList.contains('is-folded'),
          innerBtns: tog ? tog.querySelectorAll('button').length : -1,
          innerBars: tog ? tog.querySelectorAll('.fin-m').length : -1,
          bars: el.querySelectorAll('.fin-m').length,
          chev: ic ? getComputedStyle(ic).borderTopColor : '',
          chevTurn: ic ? getComputedStyle(ic).transform : '',
          w: Math.round(el.getBoundingClientRect().width),
          h: Math.round(tog ? tog.getBoundingClientRect().height : 0),
          rows: 0
        });
      } else if (out.length) out[out.length - 1].rows += 1;
    });
  }
  const t = sec.querySelector('.section-title');
  return { head: t ? t.textContent : '', years: out };
}, re);

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const THIS = new Date().getFullYear();
  const LAST = THIS - 1, OLD = THIS - 2;
  const K = (kind, y) => kind + ':' + y;
  const clickFold = async (p, kind, y) => {
    await p.click(`[data-action="fin-fold"][data-val="${K(kind, y)}"]`);
    await p.waitForTimeout(280);
  };

  console.log('\n[一] 已竟：年格头点得动，收起的只是行');
  const p = await newPage(browser, {}, errs);
  const a = await snap(p, '^已竟');
  ok('A1 三年各一格，年份倒序',
    a.years.length === 3 && a.years[0].year === THIS + ' 年'
      && a.years[1].year === LAST + ' 年' && a.years[2].year === OLD + ' 年',
    a.years.map((g) => g.year).join(' | '));
  ok('A2 年格头包在按钮里，带 action 与年号',
    a.years.every((g) => g.tag === 'BUTTON' && g.act === 'fin-fold' && g.val === K('fin', parseInt(g.year, 10))),
    JSON.stringify(a.years.map((g) => g.tag + '/' + g.val)));
  ok('A3 按钮里没有再套按钮、也没把柱子裹进去（否则点柱就变收起）',
    a.years.every((g) => g.innerBtns === 0 && g.innerBars === 0), JSON.stringify(a.years.map((g) => g.innerBtns + '/' + g.innerBars)));
  ok('A4 初始都是展开的（aria-expanded=true、无 is-folded）',
    a.years.every((g) => g.expanded === 'true' && !g.folded), JSON.stringify(a.years.map((g) => g.expanded)));
  ok('A5 收了之前的行数与卷数对得上：今年 2 卷、去年 1 卷',
    a.years[0].rows === 2 && a.years[0].n === '2 卷' && a.years[1].rows === 1,
    JSON.stringify(a.years.map((g) => g.rows + '行/' + g.n)));

  await clickFold(p, 'fin', THIS);
  const b = await snap(p, '^已竟');
  ok('A6 点一下：今年那格的两行都不铺开了', b.years[0].rows === 0, b.years[0].rows);
  ok('A7 收起后 aria-expanded 转 false、格子挂 is-folded',
    b.years[0].expanded === 'false' && b.years[0].folded, b.years[0].expanded + '/' + b.years[0].folded);
  ok('A8 格头右字照旧写着「2 卷」——收的是看，不是账', b.years[0].n === '2 卷', b.years[0].n);
  ok('A9 别的年份不受牵连（去年、前年各 1 行还在）',
    b.years[1].rows === 1 && b.years[2].rows === 1, b.years.map((g) => g.rows).join(','));
  ok('A10 折角从朝下转成朝右',
    /matrix|rotate/.test(b.years[0].chevTurn) && b.years[0].chevTurn !== a.years[0].chevTurn,
    a.years[0].chevTurn + ' → ' + b.years[0].chevTurn);
  ok('A11 格头没被压扁（宽度照旧、高度仍有）',
    b.years[0].w === a.years[0].w && b.years[0].h >= 18, b.years[0].w + '×' + b.years[0].h);

  await clickFold(p, 'fin', THIS);
  const c = await snap(p, '^已竟');
  ok('A12 再点一下：两行回来了', c.years[0].rows === 2 && !c.years[0].folded, c.years[0].rows);
  ok('A13 展开后折角转回朝下、aria 转回 true',
    c.years[0].expanded === 'true' && c.years[0].chevTurn === a.years[0].chevTurn,
    c.years[0].expanded + ' / ' + c.years[0].chevTurn);
  ok('A14 段标题一直写着总卷数，收起不改变它',
    a.head === '已竟 · 4 卷' && b.head === '已竟 · 4 卷' && c.head === '已竟 · 4 卷',
    a.head + ' | ' + b.head + ' | ' + c.head);

  console.log('\n[二] 柱谱跟着收起；筛着某月时不给收');
  ok('B1 今年那格原本画着两根月柱', a.years[0].bars === 2, a.years[0].bars);
  await clickFold(p, 'fin', THIS);
  const d = await snap(p, '^已竟');
  ok('B2 收起后柱谱一并不见（不占那一片高度）', d.years[0].bars === 0, d.years[0].bars);
  await clickFold(p, 'fin', THIS);
  const e0 = await snap(p, '^已竟');
  await p.click(`[data-action="fin-month"][data-val="${THIS}-7"]`);
  await p.waitForTimeout(320);
  const e = await snap(p, '^已竟');
  ok('B3 点柱筛月后抬头写「7 月 · 1 卷」', /已竟 · 7 月 · 1 卷/.test(e.head), e.head);
  ok('B4 筛着月时不摆收起按钮（才筛出来的卷不该被一键藏掉）',
    e.years.length === 1 && e.years[0].tag === 'SPAN' && e.years[0].act === '',
    JSON.stringify(e.years.map((g) => g.tag + '/' + g.act)));
  ok('B5 筛月时的柱谱还在（能换一个月或回全年）', e.years[0].bars === 2, e.years[0].bars);
  await p.click('[data-action="fin-month-all"]');
  await p.waitForTimeout(300);
  const f = await snap(p, '^已竟');
  ok('B6 回全年后收起按钮又回来了，先前那格仍是展开的',
    f.years.length === 3 && f.years[0].tag === 'BUTTON' && !f.years[0].folded
      && e0.years[0].rows === 2, JSON.stringify(f.years.map((g) => g.tag)));

  console.log('\n[三] 连卷听记：同样能收，且与「已竟」各记各的');
  const g0 = await snap(p, '连卷听记');
  ok('C1 听记两格，年份倒序', g0.years.length === 2 && g0.years[0].year === THIS + ' 年',
    g0.years.map((g) => g.year).join(' | '));
  ok('C2 听记的年格头也是按钮，key 前缀是 run',
    g0.years.every((g) => g.tag === 'BUTTON' && g.val === K('run', parseInt(g.year, 10))),
    JSON.stringify(g0.years.map((g) => g.val)));
  ok('C3 已竟那边收过今年，听记这边照旧铺开（key 不串）',
    g0.years[0].rows === 1 && !g0.years[0].folded, g0.years[0].rows + '/' + g0.years[0].folded);
  await clickFold(p, 'run', THIS);
  const g = await snap(p, '连卷听记');
  ok('C4 收起听记今年：那一程的行不见了', g.years[0].rows === 0 && g.years[0].folded, g.years[0].rows);
  ok('C5 格头的账原样留着「1 程 · 2 卷 · 约 20 分钟」',
    g.years[0].n === '1 程 · 2 卷 · 约 20 分钟', g.years[0].n);
  ok('C6 去年那一程还在', g.years[1].rows === 1 && !g.years[1].folded, g.years[1].rows);
  const g2 = await snap(p, '^已竟');
  ok('C7 听记收起时，已竟那边没被跟着收',
    g2.years[0].rows === 2 && !g2.years[0].folded, g2.years[0].rows + '/' + g2.years[0].folded);

  console.log('\n[四] 收起态只活在会话里');
  const raw = await p.evaluate(() => localStorage.getItem('mojuan.state.v1'));
  ok('D1 收起态没写进备份（foldedYear 不在 state 里）', !/foldedYear/.test(raw), raw.slice(0, 60));
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(500);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(600);
  const h = await snap(p, '连卷听记');
  ok('D2 走开再回来，收起的那一年还收着', h.years[0].folded && h.years[0].rows === 0,
    h.years[0].folded + '/' + h.years[0].rows);
  await p.reload({ waitUntil: 'load' });
  await p.waitForTimeout(700);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(700);
  const h2 = await snap(p, '连卷听记');
  ok('D3 整页刷新后回到展开（会话态不留到下次）',
    !h2.years[0].folded && h2.years[0].rows === 1, h2.years[0].folded + '/' + h2.years[0].rows);

  console.log('\n[五] 窄屏与夜墨');
  const p2 = await newPage(browser, { theme: 'night' }, errs, 360);
  const i = await snap(p2, '^已竟');
  ok('E1 360px 下年格头不撑破', i.years.every((g) => g.w <= 360), i.years.map((g) => g.w).join(' '));
  ok('E2 折角点得中（高度够手指按）', i.years.every((g) => g.h >= 18), i.years.map((g) => g.h).join(' '));
  ok('E3 夜墨下折角有颜色', /color|rgb|oklch/.test(i.years[0].chev)
    && !/rgba\(0, 0, 0, 0\)/.test(i.years[0].chev), i.years[0].chev);
  await clickFold(p2, 'fin', THIS);
  const j = await snap(p2, '^已竟');
  ok('E4 夜墨下也收得动，收起后仍只剩一格头', j.years[0].folded && j.years[0].rows === 0,
    j.years[0].folded + '/' + j.years[0].rows);
  ok('E5 收起后窄屏也没被撑破', j.years.every((g) => g.w <= 360), j.years.map((g) => g.w).join(' '));

  ok('Z 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
