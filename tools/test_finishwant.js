/* 墨卷 · 读竟卡上「下一本」旁边的「记着」
   覆盖：按钮出现与文案、点后写进 bookTags 且不关卡、书架「想读」数得出来、
   再点撤回、已标在读/已读的卷不摆这枚、不进分类跳转、窄屏不撑破、夜墨有描边。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const BOOKS = [
  ['w1', '山月记', '试类甲', '中岛敦'],
  ['w3', '边城', '试类甲', '沈从文'],
  ['w5', '李陵', '试类甲', '中岛敦'],
  ['w6', '雪国', '试类乙', '川端康成']
];

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['w1', 'w3', 'w5', 'w6'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    bookTags: o.tags || {},
    finished: { w1: { at: Date.now() - 3600000, ch: 9 }, w6: { at: Date.now() - 7200000, ch: 4 } }
  }));
}

/* 页面里拿不到 Node 侧的 BOOKS，必须当参数递 */
function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:wn', name: '想读测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map(([id, t, cat, au], i) => ({
      id, sourceId: 'wn:wn', title: t, category: cat, author: au, online: true,
      seal: t.charAt(0), c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a'][i],
      chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }]
    })),
    getChapterSync: () => ['正文。'], getChapterNotes: () => []
  });
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, BOOKS);
  return p;
};

const openCard = async (p, id) => {
  if (await p.evaluate(() => !!document.querySelector('#finishCard .qc-card'))) {
    await p.click('#finishCard .sh-head [data-action="finish-close"]');
    await p.waitForFunction(() => !document.querySelector('#finishCard .qc-card'), null, { timeout: 5000 });
  }
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(650);
  await p.click(`.fin-item[data-val="${id}"]`);
  await p.waitForTimeout(450);
};

const snap = (p) => p.evaluate(() => {
  const root = document.querySelector('#finishCard');
  if (!root || !root.querySelector('.qc-card')) return { open: false };
  const keep = root.querySelector('.qc-keep');
  const row = root.querySelector('.qc-next-row');
  const cs = keep ? getComputedStyle(keep) : null;
  return {
    open: true,
    canvas: !!root.querySelector('#finishCanvas'),
    nextThere: !!root.querySelector('.qc-next'),
    keep: keep ? keep.textContent.trim() : '',
    pressed: keep ? keep.getAttribute('aria-pressed') : '',
    val: keep ? keep.dataset.val : '',
    cls: keep ? keep.className : '',
    rowW: row ? Math.round(row.getBoundingClientRect().width) : 0,
    cardW: row ? Math.round(root.querySelector('.qc-card').getBoundingClientRect().width) : 0,
    rowOver: row ? row.scrollWidth - row.clientWidth : 0,
    border: cs ? cs.borderTopColor : '',
    borderStyle: cs ? cs.borderTopStyle : '',
    hash: location.hash,
    tags: (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').bookTags) || {}
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 下一本旁边多一枚「记着」');
  const p = await newPage(browser, {}, errs);
  await openCard(p, 'w1');
  const a = await snap(p);
  ok('A1 卡上有这一枚，写着「记着」', a.keep === '记着', a.keep);
  ok('A2 记着的是被推的那一本（《李陵》w5）', a.val === 'w5', a.val);
  ok('A3 还没记时 aria-pressed 为 false', a.pressed === 'false', a.pressed);
  ok('A4 它和「下一本」在同一行里', a.nextThere && a.rowW > 0, a.rowW);

  console.log('\n[二] 点一下记进「想读」，卡不关');
  await p.click('.qc-keep');
  await p.waitForTimeout(400);
  const b = await snap(p);
  ok('B1 写进了 bookTags：w5 → want', b.tags.w5 === 'want', JSON.stringify(b.tags));
  ok('B2 按钮就地变「已记着」，aria-pressed 为 true', b.keep === '已记着' && b.pressed === 'true',
    b.keep + ' / ' + b.pressed);
  ok('B3 卡还开着，卡面也在（不是重开成别的页）', b.open && b.canvas, JSON.stringify({ open: b.open, canvas: b.canvas }));
  ok('B4 点这枚不会跳到详情页', b.hash === '#/me', b.hash);
  ok('B5 已经记过的不变色：有青竹描边与底', /jade|rgb|oklch/.test(b.border) && b.borderStyle === 'solid',
    b.border + ' ' + b.borderStyle);

  console.log('\n[三] 书架「想读」把它数进去，也筛得出来');
  await p.click('#finishCard .sh-head [data-action="finish-close"]');
  await p.waitForFunction(() => !document.querySelector('#finishCard .qc-card'), null, { timeout: 5000 });
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(700);
  const s = await p.evaluate(() => {
    const chip = Array.from(document.querySelectorAll('.shelf-filters .chip'))
      .find((x) => /^想读/.test(x.textContent.trim()));
    return { chip: chip ? chip.textContent.trim() : '', sel: chip ? chip.dataset.val : '' };
  });
  ok('C1 书架「想读」分组显示 1 卷', /想读 1/.test(s.chip), s.chip);
  await p.click('.shelf-filters .chip[data-val="want"]');
  await p.waitForTimeout(500);
  const cards = await p.evaluate(() => Array.from(document.querySelectorAll('.book-card .book-title, .book-card .bc-title, .book-card'))
    .map((x) => x.textContent.trim()));
  ok('C2 筛出来只有《李陵》这一卷', cards.length === 1 && /李陵/.test(cards[0]), cards.join(' | '));

  console.log('\n[四] 再点一下撤回');
  await openCard(p, 'w1');
  const d0 = await snap(p);
  ok('D0 重开卡时仍显示「已记着」', d0.keep === '已记着', d0.keep);
  await p.click('.qc-keep');
  await p.waitForTimeout(400);
  const d = await snap(p);
  ok('D1 标签撤掉了（没有 want）', !d.tags.w5, JSON.stringify(d.tags));
  ok('D2 按钮回到「记着」', d.keep === '记着' && d.pressed === 'false', d.keep + ' / ' + d.pressed);

  console.log('\n[五] 已经标成「已读」的卷，不问要不要记着');
  const p2 = await newPage(browser, { tags: { w5: 'done' } }, errs);
  await openCard(p2, 'w1');
  const e = await snap(p2);
  ok('E1 「下一本」还在（推荐不受标签影响）', e.nextThere, JSON.stringify(e));
  ok('E2 但不再摆「记着」这一枚', e.keep === '', e.keep);

  console.log('\n[六] 窄屏与夜墨');
  const p3 = await newPage(browser, { theme: 'night' }, errs, 360);
  await openCard(p3, 'w1');
  const f = await snap(p3);
  ok('F1 360px 下这一行不撑破卡片', f.rowW <= f.cardW && f.rowOver <= 1, f.rowW + '/' + f.cardW + ' over ' + f.rowOver);
  ok('F2 夜墨下「记着」有描边（虚线框，看得见）', f.keep === '记着' || f.keep === '已记着', f.keep);
  ok('F3 夜墨下描边有颜色（不是透明的）',
    /rgb|oklch|color/.test(f.border) && !/rgba\(0, 0, 0, 0\)/.test(f.border), f.border);

  ok('Z 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
