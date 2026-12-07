/* 墨卷 · 开卷落回原处时那道青竹痕
   覆盖：按段锚点落位才标（按比例落位不标，免得指错段）、标的是 progress.pi 那一段、
   页面里只有一道痕、tooltip 与三秒后自己淡掉、换字体重排不重标、夜墨下看得见。 */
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

const PARAS = [];
for (let i = 0; i < 40; i += 1) {
  PARAS.push('第 ' + i + ' 段的话。这里写着一句能认出来的句子，够长到占满两行，用来验证落位。');
}

/* o.pi 有值就写段锚点；o.onlyPct 只写比例（模拟老状态） */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const pr = { ch: 1, pct: 0.5, updated: Date.now() - 3600000 };
  if (o.pi != null) { pr.pi = o.pi; pr.frac = 0; }
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['r1'], lastRead: 'r1', progress: { r1: pr },
    settings: {
      pageMode: 'scroll', theme: o.theme || 'day', paper: o.paper || 'xuan', fs: 19, lh: 2
    },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:resume', name: '落点测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{
      id: 'r1', sourceId: 'wn:resume', title: '落点的卷', category: '试类', author: '试者',
      online: true, seal: '落', c1: '#2f4f46', c2: '#1b2f2a', chars: 60000,
      chapters: [{ no: 1, title: '第1章' }, { no: 2, title: '第2章' }, { no: 3, title: '第3章' }]
    }],
    getChapterSync: () => window.__PARAS.slice(), getChapterNotes: () => []
  });
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.addInitScript((list) => { window.__PARAS = list; }, PARAS);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  return p;
};

const openReader = async (p) => {
  await p.evaluate(() => { location.hash = '#/reader/r1/1'; });
  await p.waitForTimeout(1000);
};

const snapMark = (p) => p.evaluate(() => {
  const hits = Array.from(document.querySelectorAll('#readerPaper p.resume-hit'));
  const body = document.querySelector('#readerBody');
  const el = hits[0] || null;
  return {
    n: hits.length,
    pi: el ? el.dataset.pi : '',
    title: el ? el.getAttribute('title') : '',
    shadow: el ? getComputedStyle(el).boxShadow : '',
    bg: el ? getComputedStyle(el).backgroundColor : '',
    scrollTop: body ? Math.round(body.scrollTop) : -1,
    /* 落点那一段是不是就在视口顶上（误差一屏以内） */
    atTop: (() => {
      if (!el || !body) return false;
      const r = el.getBoundingClientRect(), br = body.getBoundingClientRect();
      return Math.abs(r.top - br.top) <= 120;
    })(),
    paras: document.querySelectorAll('#readerPaper p[data-pi]').length,
    /* 视口顶端落在第几段（痕迹撤掉之后靠它验落点没丢） */
    topPi: (() => {
      if (!body) return '';
      const line = body.getBoundingClientRect().top + 1;
      let best = '';
      body.querySelectorAll('#readerPaper p[data-pi]').forEach((el) => {
        if (el.getBoundingClientRect().top <= line + 1) best = el.dataset.pi;
      });
      return best;
    })()
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const errs = [];

  console.log('[一] 有段锚点开卷：落点那一段留一道青竹痕');
  const p1 = await newPage(browser, { pi: 8 }, errs);
  await openReader(p1);
  const a1 = await snapMark(p1);
  ok('A0 正文按段落渲染出来了', a1.paras >= 30, String(a1.paras));
  ok('A1 页面里有且只有一道痕', a1.n === 1, String(a1.n));
  ok('A2 标的就是 progress.pi 那一段（第 8 段）', a1.pi === '8', a1.pi);
  ok('A3 那一段就在视口顶端（落位与标记是同一段）', a1.atTop === true, 'scrollTop=' + a1.scrollTop);
  ok('A4 鼠标停上去说得出这是哪儿', a1.title === '上次停在这里', a1.title);
  ok('A5 用的是青竹竖线（inset 阴影），不是朱砂的搜索命中', /inset/.test(a1.shadow), a1.shadow);

  console.log('\n[二] 三秒多之后自己淡掉，不给阅读留尾巴');
  /* openReader 自己等了 1 秒，这里再等 1.4 秒，合计约 2.4 秒——还在 3.2 秒之内 */
  await p1.waitForTimeout(1400);
  const b1 = await snapMark(p1);
  ok('B1 还没有结束（3.2 秒的脉动跑到中段）', b1.n === 1, String(b1.n));
  await p1.waitForTimeout(1000);
  const b2 = await snapMark(p1);
  ok('B2 三秒半之后痕迹撤掉了', b2.n === 0, String(b2.n));
  ok('B3 连同 tooltip 一起撤（不留一个说不明的提示）', b2.title === '', b2.title);
  ok('B4 正文本身没被动过（不是替换节点，只是摘掉一个类）', b2.paras >= 30, String(b2.paras));

  console.log('\n[三] 只有比例的老状态：落位照做，但不留痕（按比例落不准，标了就是骗人）');
  const p2 = await newPage(browser, { onlyPct: true }, errs);
  await openReader(p2);
  const c1 = await snapMark(p2);
  ok('C1 老状态没有那道痕', c1.n === 0, String(c1.n));
  ok('C2 但仍按比例滚到了半程（不是停在章首）', c1.scrollTop > 200, String(c1.scrollTop));

  console.log('\n[四] 换字体重排时不重标：那是「你现在在看这儿」，不是「上次停在这儿」');
  const p3 = await newPage(browser, { pi: 12 }, errs);
  await openReader(p3);
  const d0 = await snapMark(p3);
  ok('D0 刚开卷时有一道痕', d0.n === 1 && d0.pi === '12', d0.pi);
  await p3.waitForTimeout(3600);
  await p3.evaluate(() => {
    const btn = document.querySelector('[data-action="set-fontfamily"][data-val="hei"]');
    if (btn) btn.click();
  });
  await p3.waitForTimeout(700);
  const d1 = await snapMark(p3);
  ok('D1 换字体之后没有再冒出一道痕', d1.n === 0, String(d1.n));
  ok('D2 换字体后仍停在原来那一段（痕迹撤了，位置没丢）', d1.topPi === '12',
    '视口顶端第 ' + d1.topPi + ' 段');

  console.log('\n[五] 夜墨纸下也看得见');
  const p4 = await newPage(browser, { pi: 6, theme: 'night', paper: 'night' }, errs);
  await openReader(p4);
  const e1 = await snapMark(p4);
  ok('E1 深色纸上同样有一道痕', e1.n === 1, String(e1.n));
  ok('E2 竖线不是黑的（青竹跟着主题变浅）', /inset/.test(e1.shadow) && !/rgba\(0, 0, 0/.test(e1.shadow), e1.shadow);

  console.log('\n[六] 页面无脚本错误');
  ok('F1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + '合计 ' + (pass + fail) + ' 条：过 ' + pass + '，败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
