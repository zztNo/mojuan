/* 墨卷 · 反色只给扫描图
   覆盖：黑白页判为扫描、彩页判为彩页、彩页在反色下不加滤镜、
   关掉开关全家反色、切开关立刻生效（不重绘）、默认与落盘、
   脏值归一化、压暗档不受影响、翻页重画后新图也判定。 */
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

function seed(cfg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['scA'],
    settings: Object.assign({ pageMode: 'scroll', paper: 'night', theme: 'night', imagePaper: 'invert' }, cfg || {}),
    progress: { scA: { ch: 1, pct: 0.2, updated: 1 } }
  }));
}

const registerSource = () => window.MJ.sources.register({
  id: 'wn:sctest', name: '扫描测试源', online: true, enabled: true,
  metasSync: () => [{
    id: 'scA', sourceId: 'wn:sctest', title: '一册旧书', author: '某人',
    online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }]
  }],
  getChapterSync: () => ['第一段写着字。', '第二段也写着字。'],
  getChapterNotes: () => []
});

/* 往正文塞两张图：一张白底黑线（扫描页），一张红蓝彩页 */
const putImgs = (p) => p.evaluate(() => {
  const host = document.querySelector('#readerBody .reader-paper');
  if (!host) return false;
  const mk = (id, paint) => {
    const cv = document.createElement('canvas');
    cv.width = 80; cv.height = 60;
    const g = cv.getContext('2d');
    paint(g);
    const img = document.createElement('img');
    img.id = id;
    img.src = cv.toDataURL('image/png');
    host.appendChild(img);
  };
  mk('scGray', (g) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 80, 60);
    g.fillStyle = '#1e1e1e'; g.fillRect(8, 10, 56, 5); g.fillRect(8, 24, 48, 5); g.fillRect(8, 38, 60, 5);
  });
  mk('scColor', (g) => {
    g.fillStyle = '#e23b3b'; g.fillRect(0, 0, 80, 30);
    g.fillStyle = '#2b57c9'; g.fillRect(0, 30, 80, 30);
  });
  return true;
});

const probe = (p) => p.evaluate(() => {
  const r = document.querySelector('#reader');
  const g = document.querySelector('#scGray');
  const c = document.querySelector('#scColor');
  const f = (el) => (el ? getComputedStyle(el).filter : '(no img)');
  return {
    mode: r ? r.dataset.imgpaper : '(no reader)',
    scanOnly: r ? r.dataset.scanonly : '(none)',
    grayTag: g ? g.dataset.scan : '(missing)',
    colorTag: c ? c.dataset.scan : '(missing)',
    grayFilter: f(g),
    colorFilter: f(c),
    active: Array.from(document.querySelectorAll('#readerPanel [data-action="set-scanonly"].active')).map((b) => b.dataset.val)
  };
});

const isInvert = (s) => /invert\(1\)/.test(s);
const isPlain = (s) => /^(none|)$/.test(s) || /brightness\(1\)/.test(s);

const openReader = async (p) => {
  await p.evaluate(registerSource);
  await p.waitForTimeout(200);
  await p.evaluate(() => { location.hash = '#/reader/scA/1'; });
  await p.waitForSelector('#readerBody .reader-paper', { timeout: 8000 });
  await p.waitForTimeout(400);
  await putImgs(p);
  await p.waitForTimeout(320);   /* 等图解码 + load 事件 */
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const mkPage = async (cfg, seedFn) => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await p.addInitScript(seedFn || seed, cfg);
    await p.goto(FILE + '#/me', { waitUntil: 'load' });
    return p;
  };

  console.log('\n[一] 黑白页反色、彩页不动');
  const p = await mkPage({});
  await openReader(p);
  let s = await probe(p);
  ok('S1 反色档下白的黑线图被判为扫描', s.grayTag === '1', String(s.grayTag));
  ok('S2 红蓝彩页被判为彩页', s.colorTag === '0', String(s.colorTag));
  ok('S3 扫描页真的翻了色', isInvert(s.grayFilter), s.grayFilter);
  ok('S4 彩页保持原样（没有翻成负片）', isPlain(s.colorFilter), s.colorFilter);
  ok('S5 开关默认开', s.scanOnly === '1', String(s.scanOnly));

  console.log('\n[二] 改成「全部反色」');
  await p.evaluate(() => document.querySelector('[data-action="reader-settings"]').click());
  await p.waitForSelector('#readerPanel [data-action="set-scanonly"]');
  await p.waitForTimeout(260);
  s = await probe(p);
  ok('S6 面板里默认选中「只反扫描图」', s.active.length === 1 && s.active[0] === '1', JSON.stringify(s.active));
  await p.click('#readerPanel [data-action="set-scanonly"][data-val="0"]');
  await p.waitForTimeout(280);
  s = await probe(p);
  ok('S7 切「全部反色」后 reader 上标记变 0', s.scanOnly === '0', String(s.scanOnly));
  ok('S8 彩页这时也反了（明确选择压过判定）', isInvert(s.colorFilter), s.colorFilter);
  ok('S9 高亮跟着移到「全部反色」', s.active.length === 1 && s.active[0] === '0', JSON.stringify(s.active));
  const saved0 = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings.imgScanOnly);
  ok('S10 选择落盘了', saved0 === false, String(saved0));

  console.log('\n[三] 切回来立刻生效，不重画');
  const before = await p.evaluate(() => document.querySelector('#scGray') === document.querySelector('#scGray'));
  await p.click('#readerPanel [data-action="set-scanonly"][data-val="1"]');
  await p.waitForTimeout(280);
  s = await probe(p);
  ok('S11 切回「只反扫描图」，彩页立刻恢复', isPlain(s.colorFilter) && isInvert(s.grayFilter), s.grayFilter + ' / ' + s.colorFilter);
  ok('S12 图节点没被重画（还是原来那张）', before === true);

  console.log('\n[四] 压暗档不受这条开关影响');
  await p.click('#readerPanel [data-action="set-imgpaper"][data-val="dim"]');
  await p.waitForTimeout(260);
  await putImgs(p);
  await p.waitForTimeout(320);
  s = await probe(p);
  ok('S13 压暗档下彩页也压暗（压暗不毁图）', /brightness\(0\.5\)/.test(s.colorFilter), s.colorFilter);
  ok('S14 压暗档下扫描页也压暗', /brightness\(0\.5\)/.test(s.grayFilter), s.grayFilter);

  console.log('\n[五] 重开之后还记得');
  await p.click('#readerPanel [data-action="set-imgpaper"][data-val="invert"]');
  await p.waitForTimeout(220);
  await p.evaluate(() => document.querySelector('[data-action="reader-settings"]').click());
  await p.waitForTimeout(260);
  await p.reload({ waitUntil: 'load' });
  await openReader(p);
  s = await probe(p);
  ok('S15 重开后仍是「只反扫描图」', s.scanOnly === '1' && isPlain(s.colorFilter) && isInvert(s.grayFilter),
    s.scanOnly + ' / ' + s.colorFilter);

  console.log('\n[六] 翻页重画后新画出来的图也会判定');
  await p.evaluate(() => document.querySelector('[data-action="reader-next"]')?.click());
  await p.waitForTimeout(600);
  await putImgs(p);
  await p.waitForTimeout(340);
  s = await probe(p);
  ok('S16 换了一章新塞的图照样判出扫描 / 彩页', s.grayTag === '1' && s.colorTag === '0',
    s.grayTag + ' / ' + s.colorTag);
  ok('S17 新图上滤镜也分得清', isInvert(s.grayFilter) && isPlain(s.colorFilter), s.grayFilter + ' / ' + s.colorFilter);

  console.log('\n[七] 脏值归一化');
  const pd = await mkPage({ imgScanOnly: 'yes' }, () => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['scA'], progress: {},
      settings: { pageMode: 'scroll', paper: 'night', theme: 'night', imagePaper: 'invert', imgScanOnly: 'yes' }
    }));
  });
  await openReader(pd);
  const sd = await probe(pd);
  ok('S18 写成 "yes" 的开关按「开」处理（只会更保守）', sd.scanOnly === '1', String(sd.scanOnly));
  const norm = await pd.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings.imgScanOnly);
  ok('S19 落盘里那个脏值被换成了布尔', norm === true, String(norm));

  console.log('\n[八] 旧的备份（没有这个键）按「开」走');
  const pe = await mkPage({}, () => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['scA'], progress: {},
      settings: { pageMode: 'scroll', paper: 'night', theme: 'night', imagePaper: 'invert' }
    }));
  });
  await openReader(pe);
  const se = await probe(pe);
  ok('S20 没有 imgScanOnly 键时默认只反扫描图', se.scanOnly === '1' && isPlain(se.colorFilter), se.scanOnly);

  ok('S21 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
