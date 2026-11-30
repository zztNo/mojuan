/* 墨卷 · 书摘册（按卷分册的版式）
   覆盖：版式开关的来回切换、抬头/提示/按钮文案、按卷分册后高度随册数而非条数、
   一页最多四条后的续页、换纸色、存文件名、版式在关闭后仍记得、Esc。 */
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

/* cfg.counts 决定每个卷挂几条：册页的高度只跟「分成几页」有关，所以对比组要有
   同样的条数、不同的卷数 */
function seedNotes(cfg) {
  const T = [
    '关关雎鸠，在河之洲。', '窈窕淑女，君子好逑。', '参差荇菜，左右流之。',
    '求之不得，寤寐思服。', '悠哉悠哉，辗转反侧。', '桃之夭夭，灼灼其华。',
    '昔我往矣，杨柳依依。', '今我来思，雨雪霏霏。', '蒹葭苍苍，白露为霜。',
    '所谓伊人，在水一方。'
  ];
  const ann = {};
  let i = 0;
  Object.keys(cfg.counts).forEach((bid) => {
    ann[bid] = [];
    for (let k = 0; k < cfg.counts[bid]; k++) {
      ann[bid].push({
        ch: Math.floor(k / 3) + 1, pi: k % 3, text: T[i % T.length],
        note: k % 2 ? '' : '批：记一笔。', color: 'red', time: 100 + i
      });
      i++;
    }
  });
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: cfg.shelf || Object.keys(cfg.counts), settings: { pageMode: 'scroll', theme: cfg.theme || 'day', paper: 'xuan' },
    progress: {}, annotations: ann
  }));
}

const openSheet = async (p, n) => {
  await p.waitForSelector('[data-action="toggle-note-multi"]', { timeout: 8000 });
  await p.evaluate(() => document.querySelector('[data-action="toggle-note-multi"]').click());
  await p.waitForSelector('.note-multi-bar', { timeout: 4000 });
  if (n === 'all') {
    await p.evaluate(() => document.querySelectorAll('[data-note-item]').forEach((el) => el.click()));
  } else {
    const rows = await p.$$('[data-note-item]');
    for (let i = 0; i < n && i < rows.length; i++) await rows[i].click();
  }
  await p.waitForTimeout(180);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(280);
};

const canvasInfo = (p) => p.evaluate(() => {
  const cv = document.querySelector('#sheetCanvas');
  const g = cv.getContext('2d');
  const corner = Array.from(g.getImageData(6, 6, 1, 1).data).slice(0, 3);
  return {
    w: cv.width, h: cv.height, corner,
    head: document.querySelector('#quoteSheet .sh-head b').textContent,
    btn: document.querySelector('[data-action="qs-layout"]').textContent,
    tip: document.querySelector('#quoteSheet .qc-tip').textContent,
    url: cv.toDataURL('image/png')
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  const mkPage = async (cfg) => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 940 }, acceptDownloads: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await p.addInitScript(seedNotes, cfg);
    await p.goto(FILE + '#/me', { waitUntil: 'load' });
    return p;
  };

  /* 六条诗经 + 两条论语：册页排起来是 2 页 + 1 页 */
  const p = await mkPage({ counts: { shijing: 6, lunyu: 2 } });

  console.log('\n[一] 版式开关');
  await openSheet(p, 'all');
  const roll = await canvasInfo(p);
  ok('A0 书摘集里有「排成册页」按钮', roll.btn.trim() === '排成册页', roll.btn);
  ok('A1 默认还是长卷：抬头叫「书 摘 集」', /书 摘 集 · 8 条/.test(roll.head), roll.head);
  ok('A2 默认提示说的是「一张长图」', /一张长图/.test(roll.tip), roll.tip);

  await p.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await p.waitForTimeout(320);
  const album = await canvasInfo(p);
  ok('A3 点一下换成册页：按钮变成「排成长卷」', album.btn.trim() === '排成长卷', album.btn);
  ok('A4 抬头改叫「书 摘 册 · 2 卷 8 条」', /书 摘 册 · 2 卷 8 条/.test(album.head), album.head);
  ok('A5 提示改说「按卷分册」', /按卷分册/.test(album.tip), album.tip);
  ok('A6 册页画布也是 1080 宽', album.w === 1080, String(album.w));
  ok('A7 册页和长卷不是同一张图', album.url !== roll.url,
    roll.url.length + ' vs ' + album.url.length);

  await p.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await p.waitForTimeout(320);
  const back = await canvasInfo(p);
  ok('A8 再点一下退回长卷，图与最初逐像素一致', back.url === roll.url,
    'len ' + back.url.length + ' vs ' + roll.url.length);
  ok('A9 抬头也跟着退回「书 摘 集」', /书 摘 集 · 8 条/.test(back.head), back.head);

  console.log('\n[二] 分册：高度看册数，不看条数');
  /* 回到册页，再跟「同样的 8 条全在一卷」比：一卷只要 2 页，两卷要 3 页 */
  await p.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await p.waitForTimeout(300);
  const twoBooks = await canvasInfo(p);
  const p2 = await mkPage({ counts: { shijing: 8 } });
  await openSheet(p2, 'all');
  await p2.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await p2.waitForTimeout(300);
  const oneBook = await canvasInfo(p2);
  /* 多出的一页 = 页眉 150 + 翻页 92 + 页底 30，扣掉少排的条间空白，约 240 */
  ok('A10 同为 8 条：两卷的册页比一卷更高（多一个页眉与翻页）',
    twoBooks.h > oneBook.h + 200, oneBook.h + ' → ' + twoBooks.h);
  ok('A11 一卷 8 条正好两页，抬头只写条数、不啰嗦「1 卷」',
    /书 摘 册 · 8 条/.test(oneBook.head) && !/1 卷/.test(oneBook.head), oneBook.head);
  /* 长卷不分册：同样的两组条数相同、卷数不同，高度只差几行字，不该差出一整页 */
  await p2.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await p2.waitForTimeout(300);
  const oneRoll = await canvasInfo(p2);
  await p.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await p.waitForTimeout(300);
  const twoRoll = await canvasInfo(p);
  ok('A12 长卷下两卷与一卷高度几乎一样（长卷不按卷分页）',
    Math.abs(twoRoll.h - oneRoll.h) < 120, oneRoll.h + ' vs ' + twoRoll.h);

  console.log('\n[三] 换纸色在册页里也管用');
  const dayCorner = twoBooks.corner;
  await p.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await p.waitForTimeout(280);
  await p.click('[data-action="qs-theme"]');
  await p.waitForTimeout(280);
  const night = await canvasInfo(p);
  ok('A13 册页换纸色后纸变成夜墨', dayCorner[0] > 200 && night.corner[0] < 60,
    JSON.stringify([dayCorner, night.corner]));
  ok('A14 换纸色不会把版式退回长卷', night.btn.trim() === '排成长卷', night.btn);
  await p.click('[data-action="qs-theme"]');
  await p.waitForTimeout(240);

  console.log('\n[四] 存图');
  const dl = p.waitForEvent('download', { timeout: 6000 }).catch(() => null);
  await p.click('[data-action="qs-save"]');
  const d = await dl;
  ok('A15 册页点保存也下载了一张图', !!d, d ? d.suggestedFilename() : 'no download');
  if (d) {
    const buf = fs.readFileSync(await d.path());
    ok('A16 文件名带「墨卷书摘册」与日期', /墨卷书摘册-\d{4}-\d{2}-\d{2}\.png/.test(d.suggestedFilename()),
      d.suggestedFilename());
    ok('A17 是真正的 PNG（魔数 89504e47）', buf.slice(0, 4).toString('hex') === '89504e47',
      buf.slice(0, 4).toString('hex'));
    ok('A18 图有内容（> 20KB）', buf.length > 20000, buf.length + ' B');
  }

  console.log('\n[五] 记性与收尾');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(320);
  ok('A19 Esc 收起书摘册', await p.evaluate(() => !document.querySelector('#quoteSheet')));
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(260);
  const reopened = await canvasInfo(p);
  ok('A20 再打开还记着上次选的册页', reopened.btn.trim() === '排成长卷', reopened.btn);
  ok('A21 抬头也还是册', /书 摘 册/.test(reopened.head), reopened.head);

  /* 单条也要出得来：一册一页，册页不该只认多条 */
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  await p.evaluate(() => { document.querySelectorAll('[data-note-item].picked').forEach((el) => el.click()); });
  await p.waitForTimeout(160);
  const rows = await p.$$('[data-note-item]');
  await rows[0].click();
  await p.waitForTimeout(140);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(280);
  const one = await canvasInfo(p);
  ok('A22 只有一条时册页也画得出，抬头「书 摘 册 · 1 条」', /书 摘 册 · 1 条/.test(one.head), one.head);
  ok('A23 一条时高度收到最小 760', one.h === 760, 'h=' + one.h);
  ok('A24 一条也画上了朱印与界行（角上是纸色）', one.corner[0] > 200, JSON.stringify(one.corner));

  console.log('\n[六] 册的顺序跟着书架走');
  /* 两张种子只有书架上摆的先后不同。若还按书名首字的编码排，两张图会一模一样；
     按书架排，册的先后就该跟着换 */
  const pA = await mkPage({ counts: { shijing: 3, lunyu: 3 }, shelf: ['shijing', 'lunyu'] });
  await openSheet(pA, 'all');
  await pA.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await pA.waitForTimeout(300);
  const albumA = await canvasInfo(pA);
  const pB = await mkPage({ counts: { shijing: 3, lunyu: 3 }, shelf: ['lunyu', 'shijing'] });
  await openSheet(pB, 'all');
  await pB.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await pB.waitForTimeout(300);
  const albumB = await canvasInfo(pB);
  ok('A25 书架顺序换过来，册页的先后也跟着换', albumA.url !== albumB.url,
    'len ' + albumA.url.length + ' vs ' + albumB.url.length);
  ok('A26 两册一样多（只是先后不同，不是拆并）', albumA.h === albumB.h,
    albumA.h + ' vs ' + albumB.h);
  await pA.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await pA.waitForTimeout(300);
  const rollA = await canvasInfo(pA);
  await pB.evaluate(() => document.querySelector('[data-action="qs-layout"]').click());
  await pB.waitForTimeout(300);
  const rollB = await canvasInfo(pB);
  ok('A27 长卷也按书架排，不按书名', rollA.url !== rollB.url,
    'len ' + rollA.url.length + ' vs ' + rollB.url.length);

  ok('A28 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
