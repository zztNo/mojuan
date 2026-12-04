/* 墨卷 · 漫画版式（双页对开 / 右起 / 跨页大图）
   覆盖：自动与显式单双页、右起时两图换位、横图独占一屏（含图装好后就地收拢）、
   两页底对齐、漫画面板不摆字号行距、落盘与脏值归一化。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

/* 改完设置面板还摊着（那是设计），要接着点正文得先收起来 */
const closePanel = async (p) => {
  await p.keyboard.press('Escape');
  await p.waitForTimeout(320);
};

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* 调色板：竖页 600×900（比例 0.67，单页漫画的样子），横页 1400×900（1.56，跨页彩页） */
const PAGE = [[600, 900], [600, 900], [1400, 900], [600, 900], [600, 800]];

const makeImages = (p) => p.evaluate((sizes) => sizes.map(([w, h], i) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = ['#e8e0d0', '#dfe7dc', '#e6dce7', '#f0e8da', '#e2e6ea'][i % 5];
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#333'; g.font = 'bold 64px serif';
  g.fillText(String(i + 1), 40, 110);
  return c.toDataURL('image/png').split(',')[1];
}), PAGE);

/* 面板与正文的现况：一屏几张、DOM 次序（data-n）、两页底边、纸张宽 */
const probe = (p) => p.evaluate(() => {
  const pg = document.querySelector('.comic-page');
  if (!pg) return { none: true };
  const imgs = Array.from(pg.querySelectorAll('img'));
  const bottoms = imgs.map((x) => Math.round(x.getBoundingClientRect().bottom));
  return {
    per: pg.dataset.per,
    n: imgs.length,
    order: imgs.map((x) => Number(x.dataset.n)),
    rtl: pg.dataset.rtl === '1',
    dual: pg.classList.contains('dual'),
    bottoms,
    paper: Math.round(document.querySelector('#readerPaper').getBoundingClientRect().width)
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const errs = [];

  /* ===== 一、自动版式：宽屏并排、右起换位、底对齐 ===== */
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(FILE + '#/me');
  await p.waitForTimeout(400);

  const b64 = await makeImages(p);
  await p.locator('#imageFileInput').setInputFiles(b64.map((b, i) =>
    ({ name: 'c_' + (i + 1) + '.png', mimeType: 'image/png', buffer: Buffer.from(b, 'base64') })));
  await p.waitForTimeout(1600);

  const meta = await p.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('mojuan.state.v1'));
    const b = (s.localBooks || [])[0];
    return b ? { id: b.id, kind: b.kind, n: b.chapters.length } : null;
  });
  ok('C1 五张图导入成一卷漫画', !!meta && meta.kind === 'comic' && meta.n === 5, JSON.stringify(meta));
  const id = meta.id;

  await p.goto(FILE + '#/reader/' + id + '/1');
  await p.waitForTimeout(1000);
  const a1 = await probe(p);
  ok('C2 默认自动版式下宽屏并排两页', a1.per === '2' && a1.n === 2 && a1.dual, JSON.stringify(a1));
  ok('C3 左起（默认）：第 1 图在左、第 2 图在右', a1.order.join(',') === '1,2', JSON.stringify(a1.order));
  ok('C4 两页脚下齐平（底对齐）', a1.bottoms.length === 2 && Math.abs(a1.bottoms[0] - a1.bottoms[1]) <= 1,
    JSON.stringify(a1.bottoms));
  ok('C5 并排时纸张放宽', a1.paper > 1000, String(a1.paper));

  /* ===== 二、漫画专用面板 ===== */
  await p.click('[data-action="reader-settings"]');
  await p.waitForSelector('#readerPanel .rs-row');
  await p.waitForTimeout(300);
  const panel = await p.evaluate(() => {
    const pn = document.querySelector('#readerPanel');
    const labels = Array.from(pn.querySelectorAll('.rs-row label')).map((x) => x.textContent.trim());
    return { labels, text: pn.textContent };
  });
  ok('C6 漫画面板有版式 / 方向 / 大图',
    panel.labels.indexOf('版式') >= 0 && panel.labels.indexOf('方向') >= 0 && panel.labels.indexOf('大图') >= 0,
    JSON.stringify(panel.labels));
  ok('C7 漫画面板不摆字号与行距', panel.labels.indexOf('行距') < 0 && !/字号/.test(panel.text),
    JSON.stringify(panel.labels));
  ok('C8 也不摆章名字体与首行缩进', panel.labels.indexOf('章名字体') < 0 && panel.labels.indexOf('首行缩进') < 0,
    JSON.stringify(panel.labels));

  /* ===== 三、右起 ===== */
  await p.click('[data-action="set-comicorder"][data-val="rtl"]');
  await p.waitForTimeout(600);
  const a2 = await probe(p);
  ok('C9 右起：后一张落在左边', a2.order.join(',') === '2,1', JSON.stringify(a2.order));
  ok('C10 右起后仍在双页并排', a2.per === '2' && a2.dual && a2.rtl, JSON.stringify(a2));
  const saved1 = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings);
  ok('C11 右起已落盘', saved1.comicRTL === true, JSON.stringify(saved1.comicRTL));
  const hl = await p.evaluate(() => {
    const on = document.querySelector('#readerPanel .rs-pill[data-action="set-comicorder"].active');
    return on ? on.dataset.val : '';
  });
  ok('C12 面板高亮跟着切到「右起」', hl === 'rtl', hl);
  ok('C12b 面板没被重画冲掉', await p.evaluate(() => {
    const pn = document.querySelector('#readerPanel');
    return !!pn && !pn.hidden && !!pn.querySelector('.rs-pill');
  }), 'panel gone');
  await closePanel(p);

  /* ===== 四、跨页大图：跑到横图那一屏应独占 ===== */
  /* 右起时第 1 屏是 1|2 两图，下一屏直接到第 3 张（横） */
  await p.click('[data-action="reader-next"]');
  await p.waitForTimeout(800);
  const a3 = await probe(p);
  ok('C13 横图独占一屏（没有并排）', a3.per === '1' && a3.n === 1 && !a3.dual, JSON.stringify(a3));
  ok('C14 独占的那张正是第 3 图', a3.order.join(',') === '3', JSON.stringify(a3.order));

  await p.click('[data-action="reader-next"]');
  await p.waitForTimeout(800);
  const a4 = await probe(p);
  /* 右起还开着：DOM 里第 5 图在前（左），第 4 图在后（右） */
  ok('C15 横图之后恢复并排（右起：5 在左、4 在右）', a4.per === '2' && a4.n === 2 && a4.order.join(',') === '5,4',
    JSON.stringify(a4));
  ok('C16 高度不同的两页脚下仍齐平', a4.bottoms.length === 2 && Math.abs(a4.bottoms[0] - a4.bottoms[1]) <= 1,
    JSON.stringify(a4.bottoms));

  /* ===== 五、关掉跨页独占：横图照常配页 ===== */
  await p.click('[data-action="reader-settings"]');
  await p.waitForSelector('#readerPanel .rs-row');
  await p.click('[data-action="set-comicspread"][data-val="0"]');
  await p.waitForTimeout(500);
  await p.evaluate(() => { location.hash = '#/reader/' + document.querySelector('#readerRoot').dataset.currentBook + '/3'; });
  await p.waitForTimeout(900);
  const a5 = await probe(p);
  ok('C17 关掉「跨页大图」后横图也并排', a5.per === '2' && a5.n === 2 && a5.order.join(',') === '4,3',
    JSON.stringify(a5));

  /* ===== 六、显式单页 / 双页，压过窗口宽度 ===== */
  /* 跳章那次重画把面板冲掉了，重新摊开 */
  await p.click('[data-action="reader-settings"]');
  await p.waitForSelector('#readerPanel .rs-pill[data-action="set-comicpages"]');
  await p.waitForTimeout(260);
  await p.click('[data-action="set-comicpages"][data-val="one"]');
  await p.waitForTimeout(600);
  const a6 = await probe(p);
  ok('C18 版式选单页只画一张', a6.per === '1' && a6.n === 1 && a6.order.join(',') === '3', JSON.stringify(a6));

  await p.setViewportSize({ width: 430, height: 900 });
  await p.waitForTimeout(500);
  await p.click('[data-action="set-comicpages"][data-val="two"]');
  await p.waitForTimeout(600);
  const a7 = await probe(p);
  ok('C19 窄屏上显式选双页也照办', a7.per === '2' && a7.n === 2, JSON.stringify(a7));

  await p.click('[data-action="set-comicpages"][data-val="auto"]');
  await p.waitForTimeout(600);
  const a8 = await probe(p);
  ok('C20 回到自动：窄屏退回单页', a8.per === '1' && a8.n === 1, JSON.stringify(a8));

  await closePanel(p);
  const saved2 = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings);
  ok('C21 三样版式都落了盘',
    saved2.comicPages === 'auto' && saved2.comicSpread === false && saved2.comicRTL === true, JSON.stringify(saved2));

  /* ===== 七、文字卷的面板不受影响 ===== */
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(400);
  const txt = await p.evaluate(async () => {
    location.hash = '#/reader/shijing/1';
    return true;
  });
  await p.waitForTimeout(900);
  await p.click('[data-action="reader-settings"]');
  await p.waitForTimeout(400);
  const tpanel = await p.evaluate(() => {
    const pn = document.querySelector('#readerPanel');
    const labels = Array.from(pn.querySelectorAll('.rs-row label')).map((x) => x.textContent.trim());
    return labels;
  });
  ok('C22 文字卷仍是字号 / 行距那一套', tpanel.some((x) => /^字号/.test(x)) && tpanel.indexOf('行距') >= 0,
    JSON.stringify(tpanel));
  /* 文字卷本来就有「版式」（栏数）那一行，所以只查「方向」「大图」这两个漫画专有的 */
  ok('C23 文字卷面板里没有漫画的方向 / 大图', tpanel.indexOf('方向') < 0 && tpanel.indexOf('大图') < 0,
    JSON.stringify(tpanel));
  await ctx.close();

  /* ===== 八、脏值与旧备份 ===== */
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errs.push(e.message));
  await p2.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: [], progress: {},
      settings: { comicPages: 'x', comicRTL: 'yes', comicSpread: undefined, imagePaper: 'nope' }
    }));
  });
  await p2.goto(FILE + '#/me');
  await p2.waitForTimeout(600);
  const clean = await p2.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings);
  ok('C24 版式脏值退回自动', clean.comicPages === 'auto', String(clean.comicPages));
  ok('C25 右起脏值折成布尔', clean.comicRTL === true, String(clean.comicRTL));
  ok('C26 跨页大图缺省时按「开」走', clean.comicSpread === true, String(clean.comicSpread));
  ok('C27 图版脏值同时被挡回自动', clean.imagePaper === 'auto', String(clean.imagePaper));

  ok('C28 全程没有脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n漫画版式：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
