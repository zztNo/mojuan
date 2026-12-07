/* 墨卷 · 读竟卡上的「下一本」
   覆盖：读完的卷给出同类未读数、同作者优先、挑法固定不抽签、
   同类读尽不硬推、没分类不冒充同类、点一下落到那一本详情、
   360px 不撑破、夜墨有底色。 */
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

/* 书源：试类甲三卷（山月记已读完 · 边城 · 李陵），试类乙一卷（雪国已读完），
   还有一卷没有分类。《李陵》与《山月记》同作者，且书名排在《边城》之后——
   按书名死排会挑到《边城》，只有「同作者优先」才挑得到它。 */
const BOOKS = [
  ['n1', '山月记', '试类甲', '中岛敦'],
  ['n3', '边城', '试类甲', '沈从文'],
  ['n5', '李陵', '试类甲', '中岛敦'],
  ['n6', '雪国', '试类乙', '川端康成'],
  ['n7', '无名卷', '', '佚名']
];

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || ['n1', 'n3', 'n5', 'n6', 'n7'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    finished: o.finished || {
      n1: { at: Date.now() - 3600000, ch: 9 },
      n6: { at: Date.now() - 7200000, ch: 4 },
      n7: { at: Date.now() - 10800000, ch: 2 }
    }
  }));
}

/* 页面里的函数拿不到 Node 侧的 BOOKS：必须当参数递进去，否则
   metasSync 一调用就 ReferenceError，源是空的、已竟整格都不出现 */
function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:nx', name: '下一本测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map(([id, t, cat, au], i) => Object.assign({
      id, sourceId: 'wn:nx', title: t, category: cat, author: au, online: true,
      seal: t.charAt(0), c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f', '#2f3a4a'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a', '#1b2230'][i],
      chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }]
    })),
    getChapterSync: () => ['正文。'], getChapterNotes: () => []
  });
}

const list0 = () => BOOKS;
const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, list0());
  return p;
};

/* 已竟里点一条，打开那一卷的读竟卡 */
const openCard = async (p, id) => {
  /* 上一张卡还开着就先合上，否则遮罩会把下面的点击全吃掉 */
  if (await p.evaluate(() => !!document.querySelector('#finishCard .qc-card'))) {
    await p.click('#finishCard .sh-head [data-action="finish-close"]');
    await p.waitForFunction(() => !document.querySelector('#finishCard .qc-card'), null, { timeout: 5000 });
  }
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(650);
  const sel = `.fin-item[data-val="${id}"]`;
  const there = await p.evaluate((s) => !!document.querySelector(s), sel);
  if (!there) return false;
  await p.click(sel);
  await p.waitForTimeout(450);
  return p.evaluate(() => !!document.querySelector('#finishCard .qc-card'));
};

const nextSnap = (p) => p.evaluate(() => {
  const root = document.querySelector('#finishCard');
  const btn = root && root.querySelector('.qc-next');
  if (!btn) return { there: false };
  const row = btn.closest('.qc-next-row');
  const k = btn.querySelector('.qc-next-k');
  const t = btn.querySelector('.qc-next-t');
  const cs = getComputedStyle(btn);
  return {
    there: true,
    k: (k || {}).textContent || '',
    t: (t || {}).textContent || '',
    val: btn.dataset.val,
    aria: btn.getAttribute('aria-label'),
    w: Math.round(btn.getBoundingClientRect().width),
    cardW: Math.round(root.querySelector('.qc-card').getBoundingClientRect().width),
    bg: cs.backgroundColor,
    odd: btn.scrollWidth - btn.clientWidth,
    tw: t ? t.scrollWidth - t.clientWidth : 0,
    tEllipsis: t ? getComputedStyle(t).textOverflow : '',
    /* 位置：在画布之后、操作按钮之前。这一行外面裹着 .qc-next-row（旁边还有「记着」），
       所以要看 row 的位置，不是按钮本身 */
    afterCanvas: !!(row && row.previousElementSibling && row.previousElementSibling.tagName === 'CANVAS'),
    beforeActs: !!(row && row.nextElementSibling && row.nextElementSibling.classList.contains('qc-acts'))
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 读完的卷，卡上给出下一本');
  const p = await newPage(browser, {}, errs);
  ok('A0 能打开《山月记》的读竟卡', await openCard(p, 'n1'));
  const a = await nextSnap(p);
  ok('A1 卡上有「下一本」这一行', a.there, JSON.stringify(a));
  ok('A2 左边写着同类还有 2 卷没读（边城、李陵）',
    a.there && /同类还有\s*2\s*卷没读/.test(a.k), a.k);
  ok('A3 挑的是同作者的《李陵》（按书名死排会挑到《边城》）',
    a.there && /《李陵》/.test(a.t), a.t);
  ok('A4 按钮记着那一卷的 id，读屏也念得出书名',
    a.there && a.val === 'n5' && /同类还有 2 卷未读.*李陵/.test(a.aria || ''), a.aria);
  ok('A5 位置在卡面之下、操作按钮之上', a.there && a.afterCanvas && a.beforeActs,
    [a.afterCanvas, a.beforeActs].join(','));
  ok('A6 整行不出卡片（宽度不超过卡面）', a.there && a.w <= a.cardW, a.w + ' / ' + a.cardW);

  console.log('\n[二] 挑法固定：同一本打开两次，推的是同一本');
  /* 关闭按钮有两处（遮罩 + 卡片右上），遮罩被卡面挡着，点右上那枚 */
  await p.click('#finishCard .sh-head [data-action="finish-close"]');
  /* 关卡片有淡出动画，卡片还在 DOM 里就会挡住下面点击：等它真的撤掉 */
  await p.waitForFunction(() => !document.querySelector('#finishCard .qc-card'), null, { timeout: 5000 });
  await p.waitForTimeout(150);
  await openCard(p, 'n1');
  const b2 = await nextSnap(p);
  ok('B1 再开一次还是《李陵》', b2.there && /《李陵》/.test(b2.t), b2.t);
  ok('B2 两次的读屏文案一字不差', b2.there && b2.aria === a.aria,
    (a.aria || '') + ' ≠ ' + (b2.aria || ''));

  console.log('\n[三] 同类读尽就不推');
  ok('C0 能打开《雪国》的读竟卡', await openCard(p, 'n6'));
  const c = await nextSnap(p);
  ok('C1 试类乙只此一卷、且已读完，卡上不出现「下一本」', !c.there, JSON.stringify(c));

  console.log('\n[四] 没分类的卷不冒充「同类」');
  ok('D0 能打开《无名卷》的读竟卡', await openCard(p, 'n7'));
  const d = await nextSnap(p);
  ok('D1 没有分类就不给这一行（不拿全库充同类）', !d.there, JSON.stringify(d));

  console.log('\n[五] 点一下，落到那一本');
  await openCard(p, 'n1');
  await p.click('.qc-next');
  await p.waitForTimeout(700);
  const e = await p.evaluate(() => ({
    hash: location.hash,
    card: !!document.querySelector('#finishCard .qc-card'),
    title: (document.querySelector('.detail-title, .book-hero h1, #view h1') || {}).textContent || '',
    body: (document.querySelector('#view') || {}).textContent || ''
  }));
  ok('E1 跳到了《李陵》的详情（#/book/n5）', e.hash === '#/book/n5', e.hash);
  ok('E2 读竟卡已经关掉', !e.card);
  ok('E3 详情页上确实是《李陵》这一卷', /李陵/.test(e.body), (e.body || '').slice(0, 40));

  console.log('\n[六] 窄屏与夜墨');
  const q = await newPage(browser, { theme: 'night' }, errs, 360);
  await openCard(q, 'n1');
  const f = await nextSnap(q);
  ok('F1 360px 下这一行不撑破卡片', f.there && f.odd <= 1, f.odd);
  ok('F2 书名放不下时单行省略，不换行挤成两行', f.there && f.tEllipsis === 'ellipsis', f.tEllipsis);
  ok('F3 夜墨下这一行有底色（不是透明的）',
    f.there && /rgb|oklch|color/.test(f.bg) && !/rgba\(0, 0, 0, 0\)/.test(f.bg), f.bg);

  ok('Z 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
