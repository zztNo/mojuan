/* 墨卷 · 「接着读」行尾那句时间
   覆盖：今天/昨天/N 天前/N 个月前/N 年前的口径、按整日算不按小时、
   没记时间就不写（不谎称今天）、未来时间不出负数、结构与布局（360px · 夜墨）。 */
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
  ['a1', '甲卷', '试类甲', '甲作者'],
  ['a2', '乙卷', '试类甲', '乙作者'],
  ['a3', '丙卷', '试类甲', '丙作者'],
  ['a4', '丁卷', '试类甲', '丁作者']
];

/* o.off: { 书 id: 几天前翻的 }；o.noStamp: 哪些书只写章号不写时间 */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const now = Date.now();
  const D = 86400000;
  const off = o.off || {};
  const noStamp = o.noStamp || [];
  const progress = {};
  Object.keys(off).forEach((id) => {
    progress[id] = { ch: 3, pct: 0.2, updated: now - Math.round(off[id] * D) };
  });
  noStamp.forEach((id) => {
    progress[id] = { ch: 3, pct: 0.2 };
  });
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['a1', 'a2', 'a3', 'a4'], lastRead: 'a1', progress,
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

/* 页面里拿不到 Node 侧常量：必须当参数递 */
function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:ago', name: '时间测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map(([id, t, cat, au], i) => ({
      id, sourceId: 'wn:ago', title: t, category: cat, author: au, online: true,
      seal: t.charAt(0), c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a'][i],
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
    rows: Array.from(sec.querySelectorAll('.read-on-row')).map((el) => {
      const ago = el.querySelector('.ro-ago');
      const go = el.querySelector('.ro-go');
      const side = el.querySelector('.ro-side');
      const agoCs = ago ? getComputedStyle(ago) : null;
      return {
        id: el.dataset.id,
        name: (el.querySelector('.ro-name') || {}).textContent || '',
        meta: (el.querySelector('.ro-meta') || {}).textContent || '',
        ago: ago ? ago.textContent : null,
        agoTag: ago ? ago.tagName : '',
        sideHasGo: !!(side && go && side.contains(go)),
        goInRow: !!(go && el.contains(go)),
        /* 时间在「接着读」上头：DOM 里排在它前面 */
        agoBeforeGo: !!(ago && go && (ago.compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING)),
        go: go ? go.textContent : '',
        title: el.getAttribute('title') || '',
        over: el.scrollWidth - el.clientWidth,
        agoColor: agoCs ? agoCs.color : '',
        agoWhite: agoCs ? agoCs.whiteSpace : '',
        agoH: ago ? ago.clientHeight : 0
      };
    })
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 结构：时间在「接着读」右边一列的上头');
  const p = await newPage(browser, { off: { a1: 0, a2: 1, a3: 3 } }, errs);
  const a = await snap(p);
  ok('A1 三卷都还在「接着读」里', a.there && a.rows.length === 3, a.head);
  ok('A2 每行都有那句时间', a.rows.every((r) => r.ago !== null), JSON.stringify(a.rows.map((r) => r.ago)));
  ok('A3 时间是 i 标签（不是加粗的 b）', a.rows.every((r) => r.agoTag === 'I'), JSON.stringify(a.rows.map((r) => r.agoTag)));
  ok('A4 时间与「接着读」同在一列里', a.rows.every((r) => r.sideHasGo && r.goInRow));
  ok('A5 时间排在「接着读」前面', a.rows.every((r) => r.agoBeforeGo));
  ok('A6 「接着读」三个字没被挤走', a.rows.every((r) => r.go === '接着读'), JSON.stringify(a.rows.map((r) => r.go)));
  ok('A7 章的进度照旧写着', a.rows.every((r) => /第 3 章 \/ 共 14 章/.test(r.meta)), a.rows[0].meta);
  ok('A8 title 里也说了哪天翻过', a.rows.every((r) => /翻过/.test(r.title)), a.rows[0].title);

  console.log('\n[二] 口径：今天 / 昨天 / N 天前');
  ok('B1 刚翻过写「今天」', a.rows[0].ago === '今天', a.rows[0].ago);
  ok('B2 昨天翻的写「昨天」，不是「1 天前」', a.rows[1].ago === '昨天', a.rows[1].ago);
  ok('B3 三天前写「3 天前」', a.rows[2].ago === '3 天前', a.rows[2].ago);
  ok('B4 一行里不出现「0 天前」「1 天前」这种笨话',
    a.rows.every((r) => !/^(0|1) 天前$/.test(r.ago || '')), JSON.stringify(a.rows.map((r) => r.ago)));

  console.log('\n[三] 口径：一个月往上按整月整年说');
  const p2 = await newPage(browser, { off: { a1: 29, a2: 40, a3: 800 } }, errs);
  const b = await snap(p2);
  ok('C1 29 天还是按天说（不足一个月）', b.rows[0].ago === '29 天前', b.rows[0].ago);
  ok('C2 40 天说「1 个月前」', b.rows[1].ago === '1 个月前', b.rows[1].ago);
  ok('C3 800 天说「2 年前」', b.rows[2].ago === '2 年前', b.rows[2].ago);
  ok('C4 一句里不出现「月前前」「年前前」这类重复',
    b.rows.every((r) => !/(前){2}/.test(r.ago || '')), JSON.stringify(b.rows.map((r) => r.ago)));

  console.log('\n[四] 老状态里没记时间就不写，不谎称今天');
  const p3 = await newPage(browser, { noStamp: ['a1', 'a2'] }, errs);
  const c = await snap(p3);
  ok('D1 这一格照旧摆出来（章号还在）', c.there && c.rows.length === 2, c.head);
  ok('D2 没时间就不摆那句', c.rows.every((r) => r.ago === null), JSON.stringify(c.rows.map((r) => r.ago)));
  ok('D3 「接着读」仍然在', c.rows.every((r) => r.go === '接着读' && r.sideHasGo));
  ok('D4 title 里也不编时间', c.rows.every((r) => !/翻过/.test(r.title)), c.rows[0].title);

  console.log('\n[五] 钟点走快了（记的时间在明天）也不出负数');
  const p4 = await newPage(browser, { off: { a1: -1 } }, errs);
  const d = await snap(p4);
  ok('E1 未来时间按「今天」算', d.rows[0] && d.rows[0].ago === '今天', d.rows[0] && d.rows[0].ago);
  ok('E2 不出现「-1 天前」', d.rows.every((r) => !/-/.test(r.ago || '')), d.rows.map((r) => r.ago).join(','));

  console.log('\n[六] 窄屏与夜墨');
  const p5 = await newPage(browser, { off: { a1: 0, a2: 1, a3: 400 }, theme: 'night' }, errs, 360);
  const e = await snap(p5);
  ok('F1 360px 下每行不撑破', e.there && e.rows.every((r) => r.over <= 1), JSON.stringify(e.rows.map((r) => r.over)));
  ok('F2 时间那行有颜色（没写成透明）',
    e.rows.every((r) => /\d/.test(r.agoColor) && !/rgba\(0, 0, 0, 0\)/.test(r.agoColor)),
    JSON.stringify(e.rows.map((r) => r.agoColor)));
  ok('F3 时间不抢「接着读」的位置：仍排在它上面', e.rows.every((r) => r.agoBeforeGo));
  ok('F4 时间那句不换行（单行高度，不撑高这一行）',
    e.rows.every((r) => r.agoWhite === 'nowrap' && r.agoH > 0 && r.agoH <= 20),
    JSON.stringify(e.rows.map((r) => [r.agoWhite, r.agoH])));

  ok('Z 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
