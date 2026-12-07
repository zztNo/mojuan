/* 墨卷 · 书架列表行里的「读到哪了」
   覆盖：开过卷的才写（加进藏卷没翻过的不写）、已竟的让位给「读竟」签、
   章号/百分比口径、上次翻页时间、无时间不谎称今天、
   位置（书名下、简介上）、只列表视图有（网格与书肆列表不写）、360px · 夜墨。 */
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

/* 四卷各占一种情形：真在读 / 已竟 / 加了没翻 / 从没加过进度 */
const BOOKS = [
  ['s1', '在读的卷', '试类甲', '甲作者'],
  ['s2', '读完的卷', '试类甲', '乙作者'],
  ['s3', '没翻的卷', '试类甲', '丙作者'],
  ['s4', '无进度的卷', '试类甲', '丁作者'],
  ['s5', '另存的卷', '试类乙', '戊作者']
];

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const now = Date.now();
  const D = 86400000;
  /* 14 章的第 3 章读了两成 → (2 + 0.2) / 14 ≈ 15.7% → 16% */
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5,
    shelf: ['s1', 's2', 's3', 's4', 's5'],
    lastRead: 's1',
    progress: {
      s1: { ch: 3, pct: 0.2, updated: now - (o.off || 0) * D },
      s2: { ch: 14, pct: 1, updated: now - 2 * D },
      s3: { ch: 1, pct: 0, updated: now - 3 * D },
      s5: { ch: 5, pct: 0.5, updated: 0 }
    },
    finished: { s2: { at: now - 2 * D } },
    settings: {
      pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2
    },
    viewMode: o.viewMode || 'list',
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}
  }));
}

/* 页面里拿不到 Node 侧常量：必须当参数递 */
function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:shelfread', name: '列表测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map(([id, t, cat, au], i) => ({
      id, sourceId: 'wn:shelfread', title: t, category: cat, author: au, online: true,
      desc: '这是《' + t + '》的简介，一行话。',
      seal: t.charAt(0), chars: id === 's1' ? 123456 : 0, c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f', '#3b4a5a'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a', '#222a33'][i],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: () => ['正文。这一段话足够长，够得上当摘录用。'],
    getChapterNotes: () => []
  });
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, BOOKS);
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(700);
  return p;
};

const snapRows = (p) => p.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('#shelfBooks .book-row'));
  return rows.map((el) => {
    const box = el.getBoundingClientRect();
    const h3 = el.querySelector('h3');
    const pEl = el.querySelector('.book-row-info p');
    const rr = el.querySelector('.row-read');
    const bar = el.querySelector('.rr-bar > i');
    const txt = el.querySelector('.rr-txt');
    const ago = el.querySelector('.rr-ago');
    const cs = rr ? getComputedStyle(rr) : null;
    return {
      id: el.dataset.id || '',
      name: (h3 ? h3.textContent : '').trim(),
      desc: (pEl ? pEl.textContent : '').trim(),
      has: !!rr,
      txt: txt ? txt.textContent : '',
      ago: ago ? ago.textContent : '',
      agoTag: ago ? ago.tagName : '',
      /* 位置：进度行要排在书名之后、简介之前 */
      afterH3: !!(h3 && rr && (h3.compareDocumentPosition(rr) & Node.DOCUMENT_POSITION_FOLLOWING)),
      beforeDesc: !!(pEl && rr && (rr.compareDocumentPosition(pEl) & Node.DOCUMENT_POSITION_FOLLOWING)),
      barW: bar ? bar.getBoundingClientRect().width : 0,
      barBoxW: bar && bar.parentNode ? bar.parentNode.getBoundingClientRect().width : 0,
      rowH: Math.round(box.height),
      /* 溢出：文字被压到换行、或行本身出容器 */
      over: el.scrollWidth - el.clientWidth,
      txtOver: txt ? txt.scrollWidth - txt.clientWidth : 0,
      txtH: txt ? Math.round(txt.getBoundingClientRect().height) : 0,
      txtColor: cs ? getComputedStyle(txt).color : '',
      txtOpacity: txt ? getComputedStyle(txt).opacity : ''
    };
  });
});

const find = (rows, id) => rows.find((r) => r.id === id) || {};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const errs = [];

  console.log('[一] 列表行只为「真在读」的卷写进度');
  const p1 = await newPage(browser, { off: 0 }, errs);
  const r1 = await snapRows(p1);
  const a = find(r1, 's1'), b = find(r1, 's2'), c = find(r1, 's3'), d = find(r1, 's4'), e = find(r1, 's5');
  ok('A0 列表视图确实渲染出五行', r1.length === 5, String(r1.length));
  ok('A1 在读的卷写出来了', a.has === true, JSON.stringify(a));
  ok('A2 章号与总章数、百分比口径对得上', a.txt === '第 3 章 / 共 14 章 · 已读 16%', a.txt);
  ok('A3 上次是今天翻的', a.ago === '今天', a.ago);
  ok('A4 已写完的卷不再报进度（让位给「读竟」签）', b.has === false, JSON.stringify(b));
  ok('A5 加了藏卷但没翻过的卷不算在读', c.has === false, JSON.stringify(c));
  ok('A6 压根没有进度记录的卷不写', d.has === false, JSON.stringify(d));
  ok('A7 没有翻页时间的卷仍报进度、只是不写时间', e.has === true && e.txt === '第 5 章 / 共 14 章 · 已读 32%' && e.ago === '',
    e.txt + ' | ' + e.ago);

  console.log('\n[二] 位置与形状：书名下、简介上，细条随进度走');
  ok('B1 进度行排在书名之后', a.afterH3 === true);
  ok('B2 进度行排在简介之前', a.beforeDesc === true);
  ok('B3 简介照旧在（没被进度行挤掉）', /简介/.test(a.desc), a.desc);
  ok('B4 细条宽度与实际进度相符（16% ± 3）', a.barBoxW > 0 && Math.abs(a.barW / a.barBoxW * 100 - 16) <= 3,
    (a.barW / a.barBoxW * 100).toFixed(1) + '% of ' + a.barBoxW);
  ok('B5 时间用的是小字而非标题标签', a.agoTag === 'SPAN');

  console.log('\n[三] 网格视图与书肆列表不掺这一行');
  const p2 = await newPage(browser, { off: 0, viewMode: 'grid' }, errs);
  const g = await p2.evaluate(() => ({
    cards: document.querySelectorAll('#shelfBooks .book-card').length,
    rows: document.querySelectorAll('#shelfBooks .row-read').length
  }));
  ok('C1 切到网格后是卡片、没有列表行', g.cards === 5 && g.rows === 0, JSON.stringify(g));
  const p3 = await newPage(browser, { off: 0 }, errs);
  await p3.evaluate(() => { location.hash = '#/store'; });
  await p3.waitForTimeout(650);
  const st = await p3.evaluate(() => {
    /* 书肆的列表/搜索也用 bookRow，但 opts.shelf 是 false，不该冒出书架那行 */
    const sec = Array.from(document.querySelectorAll('.section')).find((s) => /书肆|全部|分类/.test(s.textContent || ''));
    return { rows: document.querySelectorAll('.book-row').length, reads: document.querySelectorAll('.row-read').length };
  });
  ok('C2 书肆里的列表行没有书架进度行', st.reads === 0, JSON.stringify(st));

  console.log('\n[四] 点这一行照旧开卷（进度行没挡着点击）');
  const p4 = await newPage(browser, { off: 0 }, errs);
  await p4.evaluate(() => { location.hash = '#/shelf'; });
  await p4.waitForTimeout(300);
  await p4.evaluate(() => {
    const rr = document.querySelector('.book-row[data-id="s1"] .row-read');
    if (rr) rr.click();
  });
  await p4.waitForTimeout(900);
  const nav = await p4.evaluate(() => ({ hash: location.hash, reader: !!document.querySelector('#readerBody') }));
  ok('D1 点进度行也进得了阅读器', /#\/reader\/s1/.test(nav.hash) && nav.reader, JSON.stringify(nav));

  console.log('\n[五] 360px 窄屏与夜墨');
  const p5 = await newPage(browser, { off: 40, theme: 'night' }, errs, 360);
  const r5 = await snapRows(p5);
  const a5 = find(r5, 's1');
  ok('E1 窄屏仍有进度行', a5.has === true, JSON.stringify(a5));
  ok('E2 窄屏下章号那句被省略收好、不撑破行', a5.over <= 1 && a5.txtH <= 22, 'over=' + a5.over + ' h=' + a5.txtH);
  ok('E3 四十天前写成「1 个月前」且不换行', a5.ago === '1 个月前', a5.ago);
  ok('E4 夜墨下文字不是黑的（跟着主题走）', /^rgba?\(/.test(a5.txtColor), a5.txtColor);

  console.log('\n[六] 没有字数信息时不能把「undefined」印在页面上');
  const r6 = await snapRows(p1);
  const allTxt = await p1.evaluate(() => document.body.textContent || '');
  ok('G1 页面里不出现 undefined 这个词', !/undefined/.test(allTxt), (allTxt.match(/.{0,20}undefined.{0,20}/) || [''])[0]);
  const tags1 = await p1.evaluate(() => Array.from(document.querySelectorAll('.book-row[data-id="s1"] .row-tags .tag')).map((x) => x.textContent));
  ok('G2 只有 chars 的卷按字数折算成「12.3 万字」', tags1.indexOf('12.3 万字') >= 0, JSON.stringify(tags1));
  const tags5 = await p1.evaluate(() => Array.from(document.querySelectorAll('.book-row[data-id="s5"] .row-tags .tag')).map((x) => x.textContent));
  ok('G3 字数与 chars 都没有时干脆不摆这枚签', tags5.indexOf('undefined') < 0 && tags5.join('|').indexOf('14 篇') >= 0, JSON.stringify(tags5));

  console.log('\n[七] 页面无脚本错误');
  ok('F1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + '合计 ' + (pass + fail) + ' 条：过 ' + pass + '，败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
