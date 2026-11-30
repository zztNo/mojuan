/* 墨卷 · 图版（夜读压暗 / 反色）
   覆盖：默认「随纸张」跟着夜墨走、四档互不串、明确档位不随纸变、
   切纸与切主题时立刻生效、落盘与归一化、只碰正文图不碰界面图标。 */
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
  /* 只在第一次进来时种：否则 reload 会把用户刚改的档位又抹回默认（老坑） */
  if (localStorage.getItem('mojuan.state.v1')) return;
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['imgA'],
    settings: Object.assign({ pageMode: 'scroll', paper: 'xuan', theme: 'day', imagePaper: 'auto' }, cfg || {}),
    progress: { imgA: { ch: 1, pct: 0.2, updated: 1 } }
  }));
}

const registerSource = () => window.MJ.sources.register({
  id: 'wn:imgtest', name: '图版测试源', online: true, enabled: true,
  metasSync: () => [{
    id: 'imgA', sourceId: 'wn:imgtest', title: '带图的一卷', author: '某人',
    online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }]
  }],
  getChapterSync: () => ['第一段写着字。', '第二段也写着字。'],
  getChapterNotes: () => []
});

/* 正文里塞一张图：底色是块白的 dataURL，好在夜墨下一眼看出有没有被压暗 */
const putImg = (p) => p.evaluate(() => {
  const host = document.querySelector('#readerBody .reader-paper');
  if (!host) return false;
  const cv = document.createElement('canvas');
  cv.width = 60; cv.height = 40;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 60, 40);
  g.fillStyle = '#222222'; g.fillRect(10, 10, 40, 4);
  const img = document.createElement('img');
  img.id = 'ipProbe';
  img.src = cv.toDataURL('image/png');
  host.appendChild(img);
  return true;
});

const probe = (p) => p.evaluate(() => {
  const r = document.querySelector('#reader');
  const img = document.querySelector('#ipProbe');
  const svg = document.querySelector('#rbMenu svg') || document.querySelector('.rb-menu svg');
  return {
    mode: r ? r.dataset.imgpaper : '(no reader)',
    filter: img ? getComputedStyle(img).filter : '(no img)',
    svgFilter: svg ? getComputedStyle(svg).filter : '(no svg)',
    hint: (document.querySelector('#imgPaperHint') || {}).textContent || '',
    active: Array.from(document.querySelectorAll('#readerPanel [data-action="set-imgpaper"].active')).map((b) => b.dataset.val)
  };
});

const openReader = async (p) => {
  await p.evaluate(registerSource);
  await p.waitForTimeout(200);
  await p.evaluate(() => { location.hash = '#/reader/imgA/1'; });
  await p.waitForSelector('#readerBody .reader-paper', { timeout: 8000 });
  await p.waitForTimeout(400);
  await putImg(p);
  await p.waitForTimeout(150);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const mkPage = async (cfg) => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await p.addInitScript(seed, cfg);
    await p.goto(FILE + '#/me', { waitUntil: 'load' });
    return p;
  };

  console.log('\n[一] 默认：随纸张');
  const p = await mkPage({ imagePaper: 'auto', paper: 'xuan', theme: 'day' });
  await openReader(p);
  let s = await probe(p);
  ok('B0 宣纸下「随纸张」等于原样', s.mode === 'off', s.mode);
  ok('B1 图片没加任何滤镜', /^(none|)$/.test(s.filter) || /brightness\(1\)/.test(s.filter), s.filter);

  console.log('\n[二] 切到夜墨，图自己压暗');
  await p.evaluate(() => document.querySelector('[data-action="reader-settings"]').click());
  await p.waitForTimeout(260);
  await p.click('#readerPanel [data-action="set-paper"][data-val="night"]');
  await p.waitForTimeout(260);
  const beforeImg = await p.evaluate(() => {
    /* 换纸会重画正文，探针图跟着没了，重新塞一张再看 */
    const host = document.querySelector('#readerBody .reader-paper');
    return !!host;
  });
  await putImg(p);
  s = await probe(p);
  ok('B2 夜墨下档位自动变成 dim', s.mode === 'dim', s.mode + ' host=' + beforeImg);
  ok('B3 正文图真的压暗了（brightness < 1）', /brightness\(0\.5\)/.test(s.filter), s.filter);
  ok('B4 界面里的小图标不受影响', /^(none|)$/.test(s.svgFilter), s.svgFilter);

  console.log('\n[三] 四档互不串');
  await p.click('#readerPanel [data-action="set-imgpaper"][data-val="invert"]');
  await p.waitForTimeout(220);
  s = await probe(p);
  ok('B5 选「反色」后档位是 invert', s.mode === 'invert', s.mode);
  ok('B6 图上是 invert 滤镜', /invert\(1\)/.test(s.filter), s.filter);
  ok('B7 反色档的说明换成「白底黑线翻成黑底白字」', /黑底白字/.test(s.hint), s.hint);
  ok('B8 只有「反色」这一个档是亮的', s.active.length === 1 && s.active[0] === 'invert', JSON.stringify(s.active));

  await p.click('#readerPanel [data-action="set-imgpaper"][data-val="off"]');
  await p.waitForTimeout(220);
  await putImg(p);
  s = await probe(p);
  ok('B9 选「原样」后夜墨也不压暗（明确档位压过自动）', s.mode === 'off', s.mode);
  ok('B10 原样档图上是 none', /^(none|)$/.test(s.filter), s.filter);

  await p.click('#readerPanel [data-action="set-imgpaper"][data-val="dim"]');
  await p.waitForTimeout(220);
  await putImg(p);
  s = await probe(p);
  ok('B11 选「压暗」后日光里也压暗（不随纸）', s.mode === 'dim', s.mode);
  await p.click('#readerPanel [data-action="set-paper"][data-val="xuan"]');
  await p.waitForTimeout(240);
  await putImg(p);
  s = await probe(p);
  ok('B12 切回宣纸，压暗档仍压暗', s.mode === 'dim' && /brightness/.test(s.filter), s.mode + ' / ' + s.filter);

  console.log('\n[四] 落盘与记性');
  await p.click('#readerPanel [data-action="set-imgpaper"][data-val="invert"]');
  await p.waitForTimeout(220);
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings.imagePaper);
  ok('B13 选择写进了本机设置', saved === 'invert', String(saved));
  await p.reload({ waitUntil: 'load' });
  await openReader(p);
  s = await probe(p);
  ok('B14 重开还是反色', s.mode === 'invert', s.mode);
  await p.evaluate(() => document.querySelector('[data-action="reader-settings"]').click());
  await p.waitForTimeout(280);
  s = await probe(p);
  ok('B15 重开后设置面板里反色仍是选中态', s.active[0] === 'invert', JSON.stringify(s.active));

  console.log('\n[五] 归一化挡脏值');
  /* 换一个干净的页面种子：在同一个页面里改 localStorage 再 reload 不保险——
     离开页面时墨卷自己会把内存里的设置写回去，正好把手改的那个值盖掉 */
  const ctxD = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const pd = await ctxD.newPage();
  pd.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await pd.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['imgA'], progress: {},
      settings: { pageMode: 'scroll', paper: 'xuan', theme: 'day', imagePaper: 'purple' }
    }));
  });
  await pd.goto(FILE + '#/me', { waitUntil: 'load' });
  await openReader(pd);
  const sd = await probe(pd);
  ok('B16 不认识的档位回落到「随纸张」', sd.mode === 'off' && /^(none|)$/.test(sd.filter),
    sd.mode + ' / ' + sd.filter);
  const norm = await pd.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings.imagePaper);
  ok('B17 也不会把脏值留在本机设置里', norm !== 'purple', String(norm));

  console.log('\n[六] 主题按钮也带得动图版');
  const p2 = await mkPage({ imagePaper: 'auto', paper: 'xuan', theme: 'day' });
  await openReader(p2);
  await p2.evaluate(() => document.querySelector('[data-action="reader-theme-toggle"]').click());
  await p2.waitForTimeout(320);
  await putImg(p2);
  const s2 = await probe(p2);
  ok('B18 底栏切夜墨，图立刻压暗', s2.mode === 'dim', s2.mode);
  await p2.evaluate(() => document.querySelector('[data-action="reader-theme-toggle"]').click());
  await p2.waitForTimeout(320);
  await putImg(p2);
  const s3 = await probe(p2);
  ok('B19 切回日光，图立刻恢复原样', s3.mode === 'off', s3.mode);

  console.log('\n[七] 翻页模式下也在');
  const p3 = await mkPage({ imagePaper: 'invert', paper: 'night', theme: 'night', pageMode: 'flip' });
  await p3.evaluate(registerSource);
  await p3.waitForTimeout(200);
  await p3.evaluate(() => { location.hash = '#/reader/imgA/1'; });
  await p3.waitForSelector('#readerBody .reader-paper', { timeout: 8000 });
  await p3.waitForTimeout(500);
  const flipMode = await p3.evaluate(() => {
    const r = document.querySelector('#reader');
    const fp = document.querySelector('#flipPage') || document.querySelector('.flip-page');
    return { mode: r && r.dataset.imgpaper, hasFlip: !!fp, inReader: !!(fp && r && r.contains(fp)) };
  });
  ok('B20 翻页模式下档位也挂在 #reader 上', flipMode.mode === 'invert', flipMode.mode);
  ok('B21 翻页容器确实在 #reader 里面（选择器才管得到它）', flipMode.inReader === true, JSON.stringify(flipMode));

  ok('B22 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
