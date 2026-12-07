/* 墨卷 · 翻页模式落回原来那一页的第一个字
   覆盖：翻页时记下「这一屏第一个字在整章的第几个字」、同字号重开落回同一页、
   换字号后仍落在原来那段（按字落位比按比例准得多）、老状态只有比例时按比例落位、
   脏字符偏移被挡在门外、滚动与翻页各记各的（pi 与 co 不互相污染）。 */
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
    settings: { pageMode: o.pageMode || 'flip', theme: 'day', paper: 'xuan', fs: o.fs || 19, lh: 2, flipAnim: 'none' },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

/* 每章 40 段，段长参差：比例落位与按字落位会明显分开 */
function seedSource() {
  const PARA = [];
  for (let i = 0; i < 40; i += 1) {
    PARA.push('第 ' + (i + 1) + ' 段。这一段的字数并不一样，'
      + '风过竹林，叶响成一片。'.repeat((i % 7) * 3 + 1)
      + '到这里为止。');
  }
  window.MJ.sources.register({
    id: 'wn:flipanchor', name: '翻页锚点测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{
      id: 's1', sourceId: 'wn:flipanchor', title: '翻页卷', category: '试类', author: '试者',
      online: true, seal: '翻', c1: '#2f4f46', c2: '#1b2f2a',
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

const flipProbe = (p) => p.evaluate(() => {
  const foot = document.getElementById('flipFoot');
  const fp = document.getElementById('flipPage');
  const txt = foot ? foot.textContent : '';
  const m = /(\d+)\s*\/\s*(\d+)/.exec(txt);
  return {
    there: !!fp && !!foot,
    foot: txt,
    page: m ? Number(m[1]) : -1,
    pages: m ? Number(m[2]) : -1,
    head: fp ? (fp.textContent || '').replace(/\s+/g, '').slice(0, 24) : ''
  };
});

const readState = (p) => p.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'); } catch (e) { return { bad: true }; }
});

/* 每次开新页前都把上下文里的 state 调整好：老页卸载时会把内存里的 state 整份写回，
   所以必须先关页、再改、再开 */
const closePage = async (p) => { await p.close(); };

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

  console.log('\n[一] 翻页时记下「这一屏第一个字在整章的第几个字」');
  const ctxPage = await ctx.newPage();
  await ctxPage.addInitScript(seed, {});
  await ctxPage.goto(FILE, { waitUntil: 'load' });
  await ctxPage.evaluate(seedSource);
  await openReader(ctxPage);
  const a0 = await flipProbe(ctxPage);
  ok('A1 翻页模式渲染出来了（有页码）', a0.there && a0.pages > 3, a0.foot);
  for (let i = 0; i < 8; i += 1) {
    await ctxPage.keyboard.press('ArrowRight');
    await ctxPage.waitForTimeout(90);
  }
  await ctxPage.waitForTimeout(1000);
  const a1 = await flipProbe(ctxPage);
  const st1 = await readState(ctxPage);
  const pr1 = (st1.progress || {}).s1 || {};
  ok('A2 翻到了中段（不是第一页）', a1.page > 3, a1.foot);
  ok('A3 进度里记下了字符偏移 co', typeof pr1.co === 'number' && pr1.co > 0, JSON.stringify(pr1));
  ok('A4 比例也照旧记着（老字段没丢）', typeof pr1.pct === 'number' && pr1.pct > 0, String(pr1.pct));
  ok('A5 翻页模式不写段锚点 pi（各记各的）', pr1.pi === undefined, JSON.stringify(pr1));

  console.log('\n[二] 同字号重开，落回同一页');
  const co0 = pr1.co;
  await closePage(ctxPage);
  const p2 = await openWith(ctx, errs, '');
  const b2 = await flipProbe(p2);
  const pr2 = ((await readState(p2)).progress || {}).s1 || {};
  ok('B1 页码与关页前一致', b2.page === a1.page, b2.foot + ' vs ' + a1.foot);
  ok('B2 屏首字的偏移没变（同一屏）', pr2.co === co0, pr2.co + ' vs ' + co0);

  console.log('\n[三] 换成 26px 再开，仍落在原来那段（按字落位，不是按比例）');
  await closePage(p2);
  const p3 = await openWith(ctx, errs, 'raw.settings.fs = 26;');
  const c3 = await flipProbe(p3);
  const pr3 = ((await readState(p3)).progress || {}).s1 || {};
  ok('C1 字号变了以后页数也变了（不是原地不动）', c3.pages !== a1.pages, c3.pages + ' vs ' + a1.pages);
  ok('C2 落点没跑回章首', pr3.co > 0, String(pr3.co));
  ok('C3 落点在原字位之前、且只差不到一页的字数',
    pr3.co <= co0 && co0 - pr3.co < 800, pr3.co + ' vs ' + co0);

  console.log('\n[四] co 优先于 pct：比例被写成错值也不听它的');
  const co26 = pr3.co;
  await closePage(p3);
  const p4 = await openWith(ctx, errs, 'raw.progress.s1.pct = 0.85;');
  const d4 = await flipProbe(p4);
  const pr4 = ((await readState(p4)).progress || {}).s1 || {};
  ok('D1 比例写成 0.85，落点仍是原来那屏（co 说了算）', pr4.co === co26, pr4.co + ' vs ' + co26);
  ok('D2 页码也与按字落位一致', d4.page === c3.page, d4.foot + ' vs ' + c3.foot);

  console.log('\n[五] 去掉 co 就只认比例：落到后面去了（记 co 的理由）');
  await closePage(p4);
  const p5 = await openWith(ctx, errs, 'delete raw.progress.s1.co; raw.progress.s1.pct = 0.85;');
  const e5 = await flipProbe(p5);
  const pr5 = ((await readState(p5)).progress || {}).s1 || {};
  ok('E1 只按比例时落点明显更后', pr5.co > pr4.co + 100, pr5.co + ' vs ' + pr4.co);
  ok('E2 页码也往后挪了', e5.page > d4.page, e5.foot + ' vs ' + d4.foot);

  console.log('\n[六] 备份里的脏字符偏移挡在门外');
  await closePage(p5);
  const p6 = await openWith(ctx, errs, 'raw.progress.s1.co = "abc";');
  const f6 = await flipProbe(p6);
  const pr6 = ((await readState(p6)).progress || {}).s1 || {};
  ok('F1 脏 co 不影响开卷（正文照常、有页码）', f6.there && f6.pages > 3, f6.foot);
  ok('F2 脏 co 被洗掉，落盘时写的是真数', typeof pr6.co === 'number' && pr6.co >= 0, JSON.stringify(pr6));
  ok('F3 脏 co 让位给比例，不会落到章首', pr6.co > 100, String(pr6.co));

  console.log('\n[七] 滚动模式照旧只记段锚点，不串进 co');
  await closePage(p6);
  const p7 = await openWith(ctx, errs, "raw.settings.pageMode = 'scroll';");
  await p7.evaluate(() => {
    const b = document.getElementById('readerBody');
    if (b) b.scrollTop = Math.round((b.scrollHeight - b.clientHeight) * 0.5);
  });
  await p7.waitForTimeout(1300);
  const pr7 = ((await readState(p7)).progress || {}).s1 || {};
  ok('G1 滚动模式记了段锚点', typeof pr7.pi === 'number' && pr7.pi > 0, JSON.stringify(pr7));
  ok('G2 滚动模式不写翻页的 co', pr7.co === undefined, JSON.stringify(pr7));

  ok('Z 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
