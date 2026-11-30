/* 墨卷 · 书摘集
   覆盖：整理模式入口、空选与超限的挡回、长图尺寸随条数、按书序而非勾选序、
   抬头条数、换纸色、保存 PNG（文件名/大小/魔数）、Esc 关闭。 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* 13 条起底：超限那一条（>12）才有得测 */
function seedNotes() {
  const texts = [
    '关关雎鸠，在河之洲。', '窈窕淑女，君子好逑。', '参差荇菜，左右流之。',
    '求之不得，寤寐思服。', '悠哉悠哉，辗转反侧。', '桃之夭夭，灼灼其华。',
    '昔我往矣，杨柳依依。', '今我来思，雨雪霏霏。', '蒹葭苍苍，白露为霜。',
    '所谓伊人，在水一方。', '呦呦鹿鸣，食野之苹。', '我有嘉宾，鼓瑟吹笙。',
    '投我以木桃，报之以琼瑶。', '知我者，谓我心忧。'
  ];
  const ann = { shijing: [] };
  texts.forEach((t, i) => {
    /* 前 10 条挂在《诗经》上，后 4 条挂在一个已删除的卷上（书名取「墨卷」），
       跨卷排序才有得试 */
    const bid = i < 10 ? 'shijing' : 'gonebook';
    if (!ann[bid]) ann[bid] = [];
    ann[bid].push({
      ch: Math.floor(i / 3) + 1, pi: i % 3, text: t,
      note: i % 4 === 0 ? '批：这一句最见性情。' : '',
      color: 'red', time: 100 + i
    });
  });
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['shijing'], settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
    progress: { shijing: { ch: 1, pct: 0.1, updated: 1 } }, annotations: ann
  }));
}

const rows = (p) => p.$$('[data-note-item]');

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });

  await p.addInitScript(seedNotes);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });

  console.log('\n[一] 入口与挡回');
  await p.waitForSelector('[data-action="toggle-note-multi"]', { timeout: 8000 });
  ok('X0 笔记页有「整理」入口', true);
  await p.evaluate(() => document.querySelector('[data-action="toggle-note-multi"]').click());
  await p.waitForSelector('.note-multi-bar', { timeout: 4000 });
  ok('X1 整理模式下多选条里有「书摘集」',
    await p.evaluate(() => !!document.querySelector('[data-action="note-quote-sheet"]')));

  /* 一条没勾就点：不该开出弹层 */
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForTimeout(220);
  ok('X2 没勾选时挡住，并提示先勾',
    await p.evaluate(() => !document.querySelector('#quoteSheet')
      && /先勾选/.test((document.querySelector('.toast') || {}).textContent || '')));

  console.log('\n[二] 合成一张长图');
  const pick = async (n) => {
    const list = await rows(p);
    for (let i = 0; i < n && i < list.length; i++) await list[i].click();
    await p.waitForTimeout(120);
  };
  await pick(3);
  ok('X3 勾中 3 条', await p.evaluate(() => document.querySelectorAll('[data-note-item].picked').length) === 3);

  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(260);

  const sheet = await p.evaluate(() => {
    const cv = document.querySelector('#sheetCanvas');
    if (!cv) return null;
    const g = cv.getContext('2d');
    const corner = Array.from(g.getImageData(6, 6, 1, 1).data).slice(0, 3);
    /* 朱砂在整幅只出现在界行、朱印上：数一下有多少像素偏红，判「画上了」 */
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let red = 0;
    for (let i = 0; i < d.length; i += 4 * 37) {
      if (d[i] > 130 && d[i] > d[i + 1] + 40 && d[i] > d[i + 2] + 40) red += 1;
    }
    return {
      w: cv.width, h: cv.height, corner, red,
      head: (document.querySelector('#quoteSheet .sh-head b') || {}).textContent || '',
      tip: (document.querySelector('#quoteSheet .qc-tip') || {}).textContent || '',
      dataUrl: cv.toDataURL('image/png')
    };
  });
  ok('X4 弹层开了，画布按 1080 宽出图', sheet && sheet.w === 1080, JSON.stringify(sheet && sheet.w));
  ok('X5 抬头写着条数', /书 摘 集 · 3 条/.test(sheet.head), sheet.head);
  ok('X6 纸色是米白（不是黑）', sheet.corner[0] > 230 && sheet.corner[1] > 220, JSON.stringify(sheet.corner));
  ok('X7 朱砂界行 / 朱印确实画上了', sheet.red > 20, 'red=' + sheet.red);
  ok('X8 一张长图，高度随条数不少于 760', sheet.h >= 760, 'h=' + sheet.h);
  ok('X9 提示写了「一张长图」', /一张长图/.test(sheet.tip), sheet.tip);

  console.log('\n[三] 按书序排，不按勾选序');
  /* 先关掉，按相反顺序重新勾同样的 3 条：若按勾选序画，两张图不会一样 */
  const firstShot = sheet.dataUrl;
  await p.keyboard.press('Escape');
  await p.waitForTimeout(320);
  ok('X10 Esc 收起书摘集', await p.evaluate(() => !document.querySelector('#quoteSheet')));
  await p.evaluate(() => {
    document.querySelectorAll('[data-note-item].picked').forEach((el) => el.click());
  });
  await p.waitForTimeout(140);
  const list = await rows(p);
  for (let i = 2; i >= 0; i--) await list[i].click();
  await p.waitForTimeout(140);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(240);
  const secondShot = await p.evaluate(() => document.querySelector('#sheetCanvas').toDataURL('image/png'));
  ok('X11 勾选顺序不同，出来的图完全一样（按书的顺序排）', firstShot === secondShot,
    'len ' + firstShot.length + ' vs ' + secondShot.length);

  console.log('\n[四] 条数多了图更长');
  const h3 = await p.evaluate(() => document.querySelector('#sheetCanvas').height);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  await p.evaluate(() => { document.querySelectorAll('[data-note-item].picked').forEach((el) => el.click()); });
  await p.waitForTimeout(140);
  await pick(8);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(240);
  const h8 = await p.evaluate(() => document.querySelector('#sheetCanvas').height);
  ok('X12 8 条比 3 条高', h8 > h3, h3 + ' → ' + h8);
  ok('X13 8 条时抬头也改了', /8 条/.test(await p.evaluate(() => document.querySelector('#quoteSheet .sh-head b').textContent)));

  console.log('\n[五] 超限挡回');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  await p.evaluate(() => { document.querySelectorAll('[data-note-item].picked').forEach((el) => el.click()); });
  await p.waitForTimeout(140);
  await p.evaluate(() => { document.querySelectorAll('[data-note-item]').forEach((el) => el.click()); });
  await p.waitForTimeout(200);
  const pickedN = await p.evaluate(() => document.querySelectorAll('[data-note-item].picked').length);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForTimeout(240);
  ok('X14 勾了 ' + pickedN + ' 条（>12）时挡住并提示',
    await p.evaluate(() => !document.querySelector('#quoteSheet')
      && /一次最多/.test((document.querySelector('.toast') || {}).textContent || '')), 'picked=' + pickedN);

  console.log('\n[六] 换纸色与保存');
  await p.evaluate(() => { document.querySelectorAll('[data-note-item].picked').forEach((el) => el.click()); });
  await p.waitForTimeout(140);
  await pick(4);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(240);
  const dayCorner = await p.evaluate(() => {
    const cv = document.querySelector('#sheetCanvas');
    return Array.from(cv.getContext('2d').getImageData(6, 6, 1, 1).data).slice(0, 3);
  });
  await p.click('[data-action="qs-theme"]');
  await p.waitForTimeout(200);
  const nightCorner = await p.evaluate(() => {
    const cv = document.querySelector('#sheetCanvas');
    return Array.from(cv.getContext('2d').getImageData(6, 6, 1, 1).data).slice(0, 3);
  });
  ok('X15 换纸色把纸换成了夜墨', dayCorner[0] > 200 && nightCorner[0] < 60,
    JSON.stringify([dayCorner, nightCorner]));

  const dl = p.waitForEvent('download', { timeout: 6000 }).catch(() => null);
  await p.click('[data-action="qs-save"]');
  const d = await dl;
  ok('X16 点了保存就下载了一张图', !!d, d ? d.suggestedFilename() : 'no download');
  if (d) {
    const f = await d.path();
    const buf = fs.readFileSync(f);
    ok('X17 文件名带「墨卷书摘集」与日期', /墨卷书摘集-\d{4}-\d{2}-\d{2}\.png/.test(d.suggestedFilename()),
      d.suggestedFilename());
    ok('X18 是真正的 PNG（魔数 89504e47）', buf.slice(0, 4).toString('hex') === '89504e47',
      buf.slice(0, 4).toString('hex'));
    ok('X19 图有内容（> 20KB）', buf.length > 20000, buf.length + ' B');
  }

  console.log('\n[七] 边界');
  /* 关掉，只勾一条：单条也该出得来图，不能只认多条 */
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  await p.evaluate(() => { document.querySelectorAll('[data-note-item].picked').forEach((el) => el.click()); });
  await p.waitForTimeout(140);
  await pick(1);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(240);
  const one = await p.evaluate(() => {
    const cv = document.querySelector('#sheetCanvas');
    return { w: cv.width, h: cv.height, head: document.querySelector('#quoteSheet .sh-head b').textContent };
  });
  ok('X20 一条也画得出，抬头写「1 条」', one.w === 1080 && /1 条/.test(one.head), JSON.stringify(one.head));
  ok('X21 只有一条时高度收到最小 760，不撑成一张空纸', one.h === 760, 'h=' + one.h);

  ok('X22 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
