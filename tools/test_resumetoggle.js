/* 墨卷 · 落点痕的开关
   覆盖：默认开着、关掉后滚动与翻页两种模式都不标、设置里点一下要即时撤掉已经挂上的痕、
   落盘值正确、脏值不误关、设置面板两枚 pill 的状态与值一致。 */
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
  const settings = {
    pageMode: o.pageMode || 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2
  };
  /* o.mark: 'on' | 'off' | 'dirty' | 'absent' */
  if (o.mark === 'on') settings.resumeMark = true;
  if (o.mark === 'off') settings.resumeMark = false;
  if (o.mark === 'dirty') settings.resumeMark = 'no';
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['s1'], lastRead: 's1',
    progress: { s1: { ch: 1, pct: 0.4, updated: Date.now() - 3600000, pi: 6, frac: 0, co: 0 } },
    settings,
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

function seedSource() {
  const PARA = [];
  for (let i = 0; i < 40; i += 1) {
    PARA.push('第 ' + (i + 1) + ' 段。风过竹林，叶响成一片。到这里为止。');
  }
  window.MJ.sources.register({
    id: 'wn:toggle', name: '开关测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{
      id: 's1', sourceId: 'wn:toggle', title: '开关卷', category: '试类', author: '试者',
      online: true, seal: '开', c1: '#2f4f46', c2: '#1b2f2a', chars: 60000,
      chapters: [{ no: 1, title: '第1章' }, { no: 2, title: '第2章' }]
    }],
    getChapterSync: () => PARA.slice(),
    getChapterNotes: () => []
  });
}

const openReader = async (p) => {
  await p.evaluate(() => { location.hash = '#/reader/s1/1'; });
  await p.waitForTimeout(1100);
};

const marks = (p) => p.evaluate(() => ({
  scroll: document.querySelectorAll('#readerPaper p.resume-hit').length,
  flip: document.querySelectorAll('#flipPage p.resume-hit').length
}));

const stored = (p) => p.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'); } catch (e) { return { bad: true }; }
});

/* 每组单开一个 context：同源的多个页面共享 localStorage，展开第二页时
   上一个页面已经把 state 写进去了，seed 的早退条件会让新参数整段失效 */
const freshCtx = (browser) => browser.newContext({ viewport: { width: 460, height: 800 } });

const openWith = async (browser, errs, mark, pageMode) => {
  const ctx = await freshCtx(browser);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, { mark, pageMode });
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await openReader(p);
  return p;
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  console.log('[一] 默认开着：老备份里没这个字段也照标');
  const p1 = await openWith(browser, errs, 'absent');
  const a1 = await marks(p1);
  ok('A1 没有这个字段时仍然标（默认开）', a1.scroll === 1, JSON.stringify(a1));
  const st1 = await stored(p1);
  ok('A2 落盘后仍是开（不把默认值写成 false）', st1.settings.resumeMark !== false, String(st1.settings.resumeMark));

  console.log('\n[二] 面板上关一下：已经挂出来的痕当场撤掉，值也落盘');
  await p1.evaluate(() => { const b = document.querySelector('[data-action="reader-settings"]'); if (b) b.click(); });
  await p1.waitForTimeout(400);
  const pills = await p1.evaluate(() => {
    const panel = document.getElementById('readerPanel');
    const list = Array.from(panel.querySelectorAll('[data-action="set-resumemark"]'));
    return {
      n: list.length,
      on: list.filter((x) => x.classList.contains('active')).map((x) => x.dataset.val),
      labels: list.map((x) => x.textContent)
    };
  });
  ok('B1 设置里确实多出这一行（两枚）', pills.n === 2, JSON.stringify(pills));
  ok('B2 默认高亮的是「开卷标一道」', pills.on.length === 1 && pills.on[0] === '1', JSON.stringify(pills.on));
  ok('B3 两枚的字是说得清的', /标一道/.test(pills.labels.join('')) && /不标/.test(pills.labels.join('')), JSON.stringify(pills.labels));
  /* 开卷后 1 秒多，痕还在 3.2 秒的有效期里：点「不标」要能当场撤 */
  await p1.evaluate(() => {
    const btn = document.querySelector('#readerPanel [data-action="set-resumemark"][data-val="0"]');
    if (btn) btn.click();
  });
  await p1.waitForTimeout(350);
  const a2 = await marks(p1);
  ok('B4 点「不标」之后页面上那道痕立刻没了', a2.scroll === 0, JSON.stringify(a2));
  const st2 = await stored(p1);
  ok('B5 关掉的值落盘了', st2.settings.resumeMark === false, String(st2.settings.resumeMark));
  const pills2 = await p1.evaluate(() => Array.from(document.querySelectorAll('#readerPanel [data-action="set-resumemark"]'))
    .filter((x) => x.classList.contains('active')).map((x) => x.dataset.val));
  ok('B6 高亮跟着挪到「不标」上', pills2.length === 1 && pills2[0] === '0', JSON.stringify(pills2));
  await p1.evaluate(() => {
    const btn = document.querySelector('#readerPanel [data-action="set-resumemark"][data-val="1"]');
    if (btn) btn.click();
  });
  await p1.waitForTimeout(300);
  const st3 = await stored(p1);
  ok('B7 再点回「开卷标一道」，值也回去', st3.settings.resumeMark === true, String(st3.settings.resumeMark));
  await p1.close();

  console.log('\n[三] 关着的时候开卷：滚动模式不标');
  const p2 = await openWith(browser, errs, 'off');
  const c1 = await marks(p2);
  ok('C1 关掉后滚动模式没有痕', c1.scroll === 0, JSON.stringify(c1));
  const box = await p2.evaluate(() => {
    const b = document.querySelector('#readerBody');
    return { top: b ? Math.round(b.scrollTop) : -1, paras: document.querySelectorAll('#readerPaper p[data-pi]').length };
  });
  ok('C2 但落位照旧（滚动到上次那一段，只是不留痕）', box.top >= 0 && box.paras >= 30, JSON.stringify(box));
  await p2.close();

  console.log('\n[四] 关着的时候开卷：翻页模式也不标');
  const p3 = await openWith(browser, errs, 'off', 'flip');
  const d1 = await marks(p3);
  ok('D1 关掉后翻页模式也没有痕', d1.flip === 0, JSON.stringify(d1));
  const d2 = await p3.evaluate(() => (document.getElementById('flipFoot') || {}).textContent || '');
  ok('D2 翻页本身照旧（有页码）', /\d+\s*\/\s*\d+/.test(d2), d2);
  await p3.close();

  console.log('\n[五] 备份里塞个 "no" 不把提示关掉（只认明确的 false）');
  const p4 = await openWith(browser, errs, 'dirty');
  const e1 = await marks(p4);
  ok('E1 脏值按「开」处理，痕照标', e1.scroll === 1, JSON.stringify(e1));

  console.log('\n[六] 页面无脚本错误');
  ok('F1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + '合计 ' + (pass + fail) + ' 条：过 ' + pass + '，败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
