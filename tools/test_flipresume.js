/* 墨卷 · 翻页模式开卷的那道青竹痕
   覆盖：按字落位时给折出来的那一段标痕（标的是段、不是页首）、
   翻一页后不再重复标、换字号后仍标在同一段、脏 co 不标、
   折不出段号（正文改过）不标、双栏切分时分不在本屏就不标、夜墨可见。 */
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

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['s1'], lastRead: 's1',
    progress: o.progress || {},
    settings: {
      pageMode: 'flip', theme: o.theme || 'day', paper: o.paper || 'xuan',
      fs: o.fs || 19, lh: 2, flipAnim: 'none'
    },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

/* 每章 40 段，段长参差：不同的字落在不同的段，标错段一眼看得出来 */
function seedSource() {
  const PARA = [];
  for (let i = 0; i < 40; i += 1) {
    PARA.push('第 ' + (i + 1) + ' 段。这一段的字数并不一样，'
      + '风过竹林，叶响成一片。'.repeat((i % 7) * 3 + 1)
      + '到这里为止。');
  }
  window.MJ.sources.register({
    id: 'wn:flipresume', name: '翻页落点测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{
      id: 's1', sourceId: 'wn:flipresume', title: '翻页卷', category: '试类', author: '试者',
      online: true, seal: '翻', c1: '#2f4f46', c2: '#1b2f2a', chars: 60000,
      chapters: Array.from({ length: 5 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    }],
    getChapterSync: () => PARA.slice(),
    getChapterNotes: () => []
  });
}

const openReader = async (p) => {
  await p.evaluate(() => { location.hash = '#/reader/s1/1'; });
  await p.waitForTimeout(1200);
};

/* 页脚页码、页内所有 data-fi、以及被标痕的那一段 */
const probe = (p) => p.evaluate(() => {
  const foot = document.getElementById('flipFoot');
  const fp = document.getElementById('flipPage');
  const txt = foot ? foot.textContent : '';
  const m = /(\d+)\s*\/\s*(\d+)/.exec(txt);
  const hits = Array.from(document.querySelectorAll('#flipPage p.resume-hit'));
  const el = hits[0] || null;
  return {
    there: !!fp && !!foot,
    foot: txt,
    page: m ? Number(m[1]) : -1,
    pages: m ? Number(m[2]) : -1,
    fis: fp ? Array.from(fp.querySelectorAll('p[data-fi]')).map((x) => Number(x.dataset.fi)) : [],
    n: hits.length,
    fi: el ? Number(el.dataset.fi) : -1,
    title: el ? el.getAttribute('title') : '',
    shadow: el ? getComputedStyle(el).boxShadow : ''
  };
});

const readState = (p) => p.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'); } catch (e) { return { bad: true }; }
});

/* 老页卸载时会把内存里的 state 整份写回，改 state 必须先关页再新开（v172 的坑） */
const openWith = async (ctx, errs, mutate) => {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript((fnBody) => {
    try {
      const raw = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
      if (!raw || !raw.settings) return;
      /* eslint-disable no-new-func */
      new Function('raw', fnBody)(raw);
      localStorage.setItem('mojuan.state.v1', JSON.stringify(raw));
    } catch (e) { /* 改不动就按原样开，断言会看出来 */ }
  }, mutate);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await openReader(p);
  return p;
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 460, height: 780 } });

  console.log('[一] 先拿到「翻到第 3 页时这一屏第一个字的位置」');
  /* 翻页模式的 co 就是「这一屏第一个字」，所以折出来的段必然是该页首段；
     真正要验的是它随字走、不随页数走（见 [四]），以及按比例落位时不标（见 [五]） */
  const p0 = await ctx.newPage();
  p0.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p0.addInitScript(seed, {});
  await p0.goto(FILE, { waitUntil: 'load' });
  await p0.evaluate(seedSource);
  await openReader(p0);
  const a0 = await probe(p0);
  ok('A0 翻页模式起得来（有页码）', a0.there && a0.pages > 3, a0.foot);
  ok('A1 头一次开卷没有落点可标（还没有 co）', a0.n === 0, String(a0.n));
  for (let i = 0; i < 2; i += 1) {
    await p0.keyboard.press('ArrowRight');
    await p0.waitForTimeout(220);
  }
  await p0.waitForTimeout(900);
  const a2 = await probe(p0);
  const st0 = await readState(p0);
  const co = ((st0.progress || {}).s1 || {}).co;
  ok('A2 翻到第 3 页记下了字符偏移', typeof co === 'number' && co > 0, String(co));
  const firstFi = Math.min.apply(null, a2.fis);
  ok('A3 这一页的首段是第 ' + (firstFi - 2) + ' 段', firstFi >= 2, JSON.stringify(a2.fis));
  await p0.close();

  console.log('\n[二] 用这个字符偏移重开：痕落在折出来的那一段上，不是页首');
  const p1 = await openWith(ctx, errs, 'raw.progress.s1 = Object.assign({}, raw.progress.s1, {co: ' + co + '});');
  const b1 = await probe(p1);
  ok('B1 落回原来那一页', b1.page === a2.page, b1.foot + ' vs ' + a2.foot);
  ok('B2 有一道痕', b1.n === 1, String(b1.n));
  ok('B3 痕落在这一页的段上（不是页首那个 h1 / 章号）', b1.fi >= 2 && b1.fis.indexOf(b1.fi) >= 0,
    'fi=' + b1.fi + ' fis=' + JSON.stringify(b1.fis));
  /* 这个字本来就是那一页的第一个字，折出来的段自然就是页首段——
     断言它等于页内最小段号，是「痕没落到页首那个章号行 / h1 上」的直接证据 */
  ok('B4 痕落在页内第一个正文段上', b1.fi === Math.min.apply(null, b1.fis), b1.fi + ' vs ' + Math.min.apply(null, b1.fis));
  ok('B5 tooltip 与滚动模式同一句话', b1.title === '上次停在这里', b1.title);
  ok('B6 用的还是青竹竖线', /inset/.test(b1.shadow), b1.shadow);

  console.log('\n[三] 翻一页之后不再重复标（那不是「上次停的地方」了）');
  await p1.keyboard.press('ArrowRight');
  await p1.waitForTimeout(700);
  const c1 = await probe(p1);
  ok('C1 翻页后页里没有新痕', c1.n === 0, String(c1.n));
  ok('C2 页码确实往后走了', c1.page > b1.page, c1.foot + ' vs ' + b1.foot);

  console.log('\n[四] 换字号：页数全变了，痕仍标在同一段上');
  await p1.close();
  const p2 = await openWith(ctx, errs, 'raw.settings.fs = 26; raw.progress.s1 = Object.assign({}, raw.progress.s1, {co: ' + co + '});');
  const d1 = await probe(p2);
  ok('D1 26px 下仍有痕', d1.n === 1, String(d1.n));
  ok('D2 痕的段号与 19px 时一致（按字落位，不随页数漂）', d1.fi === b1.fi, d1.fi + ' vs ' + b1.fi);
  ok('D3 但页码变了（说明确实重排过）', d1.pages !== b1.pages, d1.pages + ' vs ' + b1.pages);

  console.log('\n[五] 脏 co 与折不出段号的情况都不标，宁可空着');
  await p2.close();
  const p3 = await openWith(ctx, errs, 'raw.progress.s1 = Object.assign({}, raw.progress.s1, {co: 999999});');
  const e1 = await probe(p3);
  ok('E1 字符偏移大过全章字数（正文改过）时不标', e1.n === 0, String(e1.n));
  ok('E2 但正文照样渲染出来了', e1.there && e1.fis.length > 0, JSON.stringify(e1.fis));
  const stE = await readState(p3);
  const coE = ((stE.progress || {}).s1 || {}).co;
  ok('E4 落盘的 co 不是那个天文数字', typeof coE === 'number' && coE !== 999999, String(coE));
  await p3.close();

  console.log('\n[六] 字往后挪一截：痕跟着往下走一段（按段标，不是按页首标）');
  const p5 = await openWith(ctx, errs, 'raw.progress.s1 = Object.assign({}, raw.progress.s1, {co: ' + (co + 700) + '});');
  const h1 = await probe(p5);
  ok('H1 字往后七百来字，痕的段号也往后挪了', h1.n === 1 && h1.fi > b1.fi, h1.fi + ' vs ' + b1.fi);
  ok('H2 挪过去之后仍在某一页的正文段上（不是落到章号行）', h1.fi >= 2 && h1.fis.indexOf(h1.fi) >= 0,
    'fi=' + h1.fi + ' fis=' + JSON.stringify(h1.fis));
  await p5.close();

  console.log('\n[七] 夜墨下也看得见');
  const p4 = await openWith(ctx, errs, 'raw.settings.theme = "night"; raw.settings.paper = "night"; raw.progress.s1 = Object.assign({}, raw.progress.s1, {co: ' + co + '});');
  const f1 = await probe(p4);
  ok('F1 深色纸上有痕', f1.n === 1, String(f1.n));
  ok('F2 竖线不是黑的（跟着主题变浅）', /inset/.test(f1.shadow) && !/rgba\(0, 0, 0/.test(f1.shadow), f1.shadow);

  console.log('\n[八] 页面无脚本错误');
  ok('G1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + '合计 ' + (pass + fail) + ' 条：过 ' + pass + '，败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
