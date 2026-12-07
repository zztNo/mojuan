/* 墨卷 · 书肆首页的「接着读」
   覆盖：只收真开过卷的、按上次翻页倒序、章号与百分比算术、点一行直接进阅读器、
   没开始/已读完/不在架上的都不进、没在读时整格不出、窄屏与夜墨。 */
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
  ['r1', '山月记', '试类甲', '中岛敦'],
  ['r2', '雪国', '试类甲', '川端康成'],
  ['r3', '边城', '试类甲', '沈从文'],
  ['r4', '庄子', '试类乙', '庄周'],
  ['r5', '诗经', '试类乙', '佚名'],
  ['r6', '论语', '试类乙', '孔丘']
];

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const now = Date.now();
  const progress = o.empty ? {} : {
    r1: { ch: 3, pct: 0.42, updated: now - 600000 },   /* 最近翻的：第 3 章读到四成 */
    r2: { ch: 7, pct: 0.1, updated: now - 3600000 },   /* 早一些 */
    r3: { ch: 1, pct: 0, updated: now - 7200000 },     /* 只加了书架、没开卷 */
    r4: { ch: 14, pct: 1, updated: now - 600000 },     /* 已经读完 */
    r6: { ch: 5, pct: 0.3, updated: now - 1000 }       /* 不在架上 */
  };
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['r1', 'r2', 'r3', 'r4', 'r5'], lastRead: 'r1', progress,
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    finished: o.empty ? {} : { r4: { at: now - 86400000, ch: 14 } }
  }));
}

/* 页面里拿不到 Node 侧常量：必须当参数递 */
function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:ro', name: '接着读测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map(([id, t, cat, au], i) => ({
      id, sourceId: 'wn:ro', title: t, category: cat, author: au, online: true,
      seal: t.charAt(0), c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f', '#2f3a4a', '#43304a'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a', '#1b2230', '#241a2a'][i],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: () => ['正文。'], getChapterNotes: () => []
  });
}

const openStore = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(550);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(800);
};

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, BOOKS);
  await openStore(p);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const t = Array.from(document.querySelectorAll('.section-title'))
    .find((x) => /^接着读/.test(x.textContent || ''));
  const sec = t ? t.closest('.section') : null;
  const titles = Array.from(document.querySelectorAll('.section-title')).map((x) => x.textContent);
  if (!sec) return { there: false, head: '', rows: [], titles };
  return {
    there: true,
    head: t.textContent,
    titles,
    first: titles[0] === t.textContent,
    rows: Array.from(sec.querySelectorAll('.read-on-row')).map((el) => {
      const bar = el.querySelector('.ro-bar i');
      const cs = getComputedStyle(el);
      return {
        id: el.dataset.id,
        act: el.dataset.action,
        name: (el.querySelector('.ro-name') || {}).textContent || '',
        meta: (el.querySelector('.ro-meta') || {}).textContent || '',
        cover: !!el.querySelector('.cover'),
        go: (el.querySelector('.ro-go') || {}).textContent || '',
        barPct: bar ? bar.style.width : '',
        over: el.scrollWidth - el.clientWidth,
        bg: cs.backgroundColor,
        nameOver: el.querySelector('.ro-name')
          ? getComputedStyle(el.querySelector('.ro-name')).textOverflow : ''
      };
    })
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 只收真开过卷的，按上次翻页倒序');
  const p = await newPage(browser, {}, errs);
  const a = await snap(p);
  ok('A1 书肆首页有「接着读」这一格', a.there, JSON.stringify(a.titles));
  ok('A2 标题只算在读的两卷（没开卷的、读完的、不在架上的都不算）',
    a.head === '接着读 · 2 卷', a.head);
  ok('A3 摆在书肆最前（快捷分类之前）', a.there && a.first, a.titles.join(' | '));
  ok('A4 两行按上次翻页倒序：山月记在上、雪国在下',
    a.rows.map((r) => r.name).join('') === '《山月记》《雪国》', a.rows.map((r) => r.name).join(''));
  ok('A5 每行都有小封面与「接着读」三字',
    a.rows.every((r) => r.cover && r.go === '接着读'), JSON.stringify(a.rows.map((r) => r.go)));

  console.log('\n[二] 章号与百分比算得对');
  ok('B1 山月记写「第 3 章 / 共 14 章」', /第 3 章 \/ 共 14 章/.test(a.rows[0].meta), a.rows[0].meta);
  ok('B2 山月记的百分比是整卷口径：(2 + 0.42) / 14 ≈ 17%',
    /已读 17%/.test(a.rows[0].meta), a.rows[0].meta);
  ok('B3 进度条宽度跟着这个百分比走', a.rows[0].barPct === '17%', a.rows[0].barPct);
  ok('B4 雪国写「第 7 章 / 共 14 章 · 已读 44%」（(6+0.1)/14）',
    /第 7 章 \/ 共 14 章/.test(a.rows[1].meta) && /已读 44%/.test(a.rows[1].meta), a.rows[1].meta);

  console.log('\n[三] 点一行直接进阅读器，不停详情页');
  await p.click('.read-on-row[data-id="r1"]');
  await p.waitForTimeout(900);
  const c = await p.evaluate(() => ({
    hash: location.hash,
    reader: !!document.querySelector('#readerRoot, .reader-page, [data-reader]')
  }));
  ok('C1 落在阅读器第 3 章（#/reader/r1/3）', c.hash === '#/reader/r1/3', c.hash);
  ok('C2 不是详情页', !/^#\/book/.test(c.hash), c.hash);

  console.log('\n[四] 没有在读的卷就不摆这一格');
  const p2 = await newPage(browser, { empty: true }, errs);
  const d = await snap(p2);
  ok('D1 一卷在读都没有时整格不出', !d.there, JSON.stringify(d.titles));

  console.log('\n[五] 窄屏与夜墨');
  const p3 = await newPage(browser, { theme: 'night' }, errs, 360);
  const e = await snap(p3);
  const r0 = e.rows[0] || {};
  ok('E1 360px 下每行不撑破', e.there && e.rows.every((r) => r.over <= 1), JSON.stringify(e.rows.map((r) => r.over)));
  ok('E2 书名放不下时单行省略', r0.nameOver === 'ellipsis', r0.nameOver);
  ok('E3 夜墨下这一行有底色（不是透明白）',
    /rgb|oklch|color/.test(r0.bg || '') && !/rgba\(0, 0, 0, 0\)/.test(r0.bg || ''), r0.bg);

  ok('Z 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
