/* 墨卷 · 导入回执专项
   importFiles 原先只有一句 toast：0 字节 / 超 30MB 的文件被 filter 静默丢掉，
   parseFile 失败只在中途闪一句，正文库写失败静默退回 localStorage，退回又
   写不下时仍把这一卷算成「已导入」——书架摆出一卷点开是空的。
   这里逐项盯：有损失才摆单子、点名到文件与原因、三态回报、失败不留空壳、
   关闭三路零副作用、360 / 夜墨版式，以及正常导入完全不打扰。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
function loadChromium() {
  for (const c of ['playwright', path.join(ROOT, '.tmp/pw/node_modules/playwright')]) {
    try { return require(c).chromium; } catch (_) { /* 换下一个 */ }
  }
  throw new Error('找不到 playwright');
}
const chromium = loadChromium();
const KEY = 'mojuan.state.v1';

const LOCAL = {
  v: 5, shelf: [], lastRead: '', localBooks: [], progress: {}, listenPos: {}, finished: {},
  bookmarks: {}, annotations: {}, bookNotes: {}, covers: {}, bookTags: {}, pinned: [], lists: [],
  subscriptions: [], subRead: {}, history: [], readLog: {}, listenLog: {}, listenBooks: {},
  readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 0, listenSeconds: 0,
  webdav: { url: '', user: '', pass: '' },
  settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
};

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}

/* 故障注入：拦掉正文库打开，或让 mojuan.content.* 落盘抛配额错 */
const FAULTS = () => {
  const rawOpen = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function () {
    if (window.__breakIDB) throw new Error('idb down');
    return rawOpen.apply(this, arguments);
  };
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (window.__breakLS && String(k).indexOf('mojuan.content.') === 0) {
      const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
    }
    return rawSet.call(this, k, v);
  };
};

let pass = 0, fail = 0;
const ok = (n, c, e) => { if (c) pass++; else { fail++; console.log('  ✗ ' + n + (e ? ' :: ' + e : '')); } };

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: o.height || 940 } });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night' });
  await p.addInitScript(seedFn, { [KEY]: JSON.stringify(st) });
  if (o.faults) await p.addInitScript(FAULTS);
  if (o.init) await p.addInitScript(o.init);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForSelector('#fileInput', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(420);
  return { ctx, p, errs, dialogs };
}

const TXT = (name, s) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(s, 'utf8') });
const book = (s) => '第一章 初遇\n\n' + s + '\n\n第二章 出关\n\n' + s;
const stateOf = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), KEY);
const hasReport = (p) => p.evaluate(() => !!document.getElementById('importReport'));
const reportText = (p) => p.evaluate(() => {
  const r = document.getElementById('importReport');
  return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
});
const groups = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importReport .bk-group'))
  .map((g) => ({ h: g.querySelector('h4').textContent.trim(), text: g.textContent.replace(/\s+/g, ' ').trim() })));
const badRows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importReport .ir-row'))
  .map((r) => ({ name: r.querySelector('b').textContent.trim(), why: r.querySelector('span').textContent.trim() })));
const okRows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importReport .bk-row'))
  .map((r) => ({ name: r.querySelector('span').textContent.trim(), n: r.querySelector('b').textContent.trim() })));
const send = async (p, files) => {
  await p.locator('#fileInput').setInputFiles(files);
  await p.waitForTimeout(1150);
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 正常导入完全不打扰');
  {
    const { ctx, p, errs, dialogs } = await scene(browser);
    await send(p, [TXT('甲卷.txt', book('关关雎鸠，在河之洲。'.repeat(20))),
      TXT('乙卷.txt', book('蒹葭苍苍，白露为霜。'.repeat(24)))]);
    ok('A1 两卷都顺利，不摆回执', !(await hasReport(p)));
    const st = await stateOf(p);
    ok('A2 藏卷进两卷', (st.localBooks || []).length === 2 && (st.shelf || []).length === 2,
      JSON.stringify({ b: st.localBooks, s: st.shelf }));
    ok('A3 每卷都切出两章', (st.localBooks || []).every((b) => (b.chapters || []).length === 2),
      JSON.stringify((st.localBooks || []).map((b) => b.chapters)));
    ok('A4 正文真的落在正文库而非 localStorage', await p.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.indexOf('mojuan.content.') === 0).length === 0));
    ok('A5 主干没被 inert 压住', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));
    ok('A6 没有原生 dialog', dialogs.length === 0, JSON.stringify(dialogs));
    ok('A7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 只是跳过重复，也不摆回执');
  {
    const { ctx, p } = await scene(browser);
    await send(p, Array.from({ length: 5 }, () => TXT('同一本.txt', book('甲'.repeat(600)))));
    ok('B1 只留一本', (await stateOf(p)).localBooks.length === 1);
    ok('B2 去重不算损失，不摆回执', !(await hasReport(p)));
    await ctx.close();
  }

  console.log('\n[三] 超大 / 空文件被点名，不再静默丢掉');
  {
    const { ctx, p, errs } = await scene(browser);
    const big = Buffer.alloc(30 * 1024 * 1024 + 1, 0x20);
    await send(p, [
      { name: '好卷.txt', mimeType: 'text/plain', buffer: Buffer.from(book('乙'.repeat(300)), 'utf8') },
      { name: '太空.txt', mimeType: 'text/plain', buffer: big },
      TXT('空白.txt', Buffer.alloc(0))
    ]);
    ok('C1 有损失就摆回执', await hasReport(p));
    const t = await reportText(p);
    ok('C2 抬头写「导入结果 · 有话要说」', t.indexOf('导入结果 · 有话要说') >= 0, t.slice(0, 120));
    ok('C3 朱砂警示说有 2 个文件没能进来', t.indexOf('有 2 个文件没能进来') >= 0, t.slice(0, 260));
    ok('C4 元信息与真实结果同源', t.indexOf('选了 3 个文件') >= 0 && t.indexOf('导入 1 卷') >= 0
      && t.indexOf('跳过重复 0 本') >= 0, t.slice(0, 200));
    const bad = await badRows(p);
    ok('C5 逐一点名两个文件', bad.length === 2 && bad.some((x) => x.name === '《太空.txt》')
      && bad.some((x) => x.name === '《空白.txt》'), JSON.stringify(bad));
    ok('C6 原因分别是超限与 0 字节', bad.some((x) => x.why.indexOf('30MB') >= 0)
      && bad.some((x) => x.why.indexOf('0 字节') >= 0), JSON.stringify(bad));
    const gs = await groups(p);
    ok('C7 分组有「没能进来的」与「这一趟导入成的」', gs.some((g) => g.h === '没能进来的')
      && gs.some((g) => g.h === '这一趟导入成的'), JSON.stringify(gs.map((g) => g.h)));
    const rows = await okRows(p);
    ok('C8 成功清单写卷名与章数', rows.length === 1 && rows[0].name === '《好卷》' && rows[0].n === '2 章',
      JSON.stringify(rows));
    ok('C9 成功那卷真的在藏卷里', (await stateOf(p)).localBooks.length === 1);
    ok('C10 口径写明「失败的不留空壳」', t.indexOf('失败的不留空壳') >= 0);
    ok('C11 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 解析失败点名原因，失败卷不进藏卷');
  {
    const { ctx, p } = await scene(browser);
    /* 纯空白 TXT 会被解析器兜成一章「全文」，不算失败；损坏的 EPUB 才真的抛错 */
    await send(p, [{ name: '坏.epub', mimeType: 'application/epub+zip', buffer: Buffer.from('这不是 EPUB 压缩包', 'utf8') }]);
    ok('D1 摆回执', await hasReport(p));
    const bad = await badRows(p);
    ok('D2 点名文件与 EPUB 原因', bad.length === 1 && bad[0].name === '《坏.epub》'
      && bad[0].why.indexOf('EPUB') >= 0, JSON.stringify(bad));
    const st = await stateOf(p);
    ok('D3 失败卷不进藏卷', (st.localBooks || []).length === 0 && (st.shelf || []).length === 0,
      JSON.stringify({ b: st.localBooks, s: st.shelf }));
    ok('D4 元信息老实说导入 0 卷', (await reportText(p)).indexOf('导入 0 卷') >= 0);
    await ctx.close();
  }

  console.log('\n[五] 正文库打不开：能读，但要说清只落在哪儿');
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await p.evaluate(() => { window.__breakIDB = true; });
    await send(p, [TXT('降级卷.txt', book('丙'.repeat(300)))]);
    ok('E1 降级也摆回执', await hasReport(p));
    const t = await reportText(p);
    ok('E2 朱砂警示说「只落在本机存储」', t.indexOf('1 卷正文只落在本机存储') >= 0, t.slice(0, 320));
    ok('E2b 降级口径不说导出带不上', t.indexOf('导出备份也带得上') >= 0 && t.indexOf('导出备份也不会') < 0, t.slice(0, 400));
    const gs = await groups(p);
    const weak = gs.find((g) => g.h === '正文只落在本机存储的');
    ok('E3 单独一组点名这卷与章数', !!weak && weak.text.indexOf('《降级卷》') >= 0
      && weak.text.indexOf('2 章') >= 0, JSON.stringify(gs));
    ok('E4 正文确实退到了 localStorage', await p.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.indexOf('mojuan.content.') === 0).length === 1));
    ok('E5 卷仍进了藏卷（能读，不假装失败）', (await stateOf(p)).localBooks.length === 1);
    ok('E6 成功清单也有这卷', (await okRows(p)).some((x) => x.name === '《降级卷》'));
    ok('E7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[六] 两层都写不下：不留空壳（本轮要修的真 bug）');
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await p.evaluate(() => { window.__breakIDB = true; window.__breakLS = true; });
    await send(p, [TXT('存不下.txt', book('丁'.repeat(300)))]);
    ok('F1 摆回执', await hasReport(p));
    const bad = await badRows(p);
    ok('F2 点名「本机存不下这卷正文，这卷没有导入」', bad.length === 1
      && bad[0].name === '《存不下.txt》' && bad[0].why.indexOf('没有导入') >= 0, JSON.stringify(bad));
    const st = await stateOf(p);
    ok('F3 localBooks 与 shelf 一卷没多', (st.localBooks || []).length === 0 && (st.shelf || []).length === 0,
      JSON.stringify({ b: st.localBooks, s: st.shelf }));
    ok('F4 没有留下正文键', await p.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.indexOf('mojuan.content.') === 0).length === 0));
    ok('F5 没给这卷记进度', Object.keys(st.progress || {}).length === 0, JSON.stringify(st.progress));
    const ft = await reportText(p);
    ok('F6 元信息老实说导入 0 卷', ft.indexOf('导入 0 卷') >= 0);
    ok('F8 零卷时措辞不别扭', ft.indexOf('这一趟一卷都没进来') >= 0
      && ft.indexOf('当成选的都成了') < 0, ft.slice(0, 260));
    ok('F7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[七] 关闭三路零副作用');
  {
    const { ctx, p, dialogs } = await scene(browser);
    await send(p, [TXT('空的.txt', Buffer.alloc(0))]);
    ok('G1 回执已摆', await hasReport(p));
    ok('G2 焦点默认落在「知道了」', await p.evaluate(() => {
      const a = document.activeElement;
      return !!a && a.dataset.action === 'import-done' && a.closest('.bk-acts') !== null;
    }));
    ok('G3 打开时主干 inert', await p.evaluate(() => document.getElementById('view').hasAttribute('inert')));
    const before = await stateOf(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(280);
    ok('G4 Esc 收起回执', !(await hasReport(p)));
    ok('G5 Esc 后主干 inert 撤销', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));
    ok('G6 Esc 不改数据', JSON.stringify(await stateOf(p)) === JSON.stringify(before));
    await send(p, [TXT('超限.txt', Buffer.alloc(30 * 1024 * 1024 + 1, 0x20))]);
    ok('G7 再摆一次', await hasReport(p));
    await p.click('#importReport .bk-acts [data-action="import-done"]');
    await p.waitForTimeout(280);
    ok('G8 「知道了」收起', !(await hasReport(p)));
    await send(p, [TXT('空的2.txt', Buffer.alloc(0))]);
    await p.evaluate(() => document.querySelector('#importReport .sh-backdrop').click());
    await p.waitForTimeout(280);
    ok('G9 遮罩收起', !(await hasReport(p)));
    ok('G10 全程无原生 dialog', dialogs.length === 0, JSON.stringify(dialogs));
    await ctx.close();
  }

  console.log('\n[八] 混合一趟：成功 / 失败 / 降级 / 重复各归各组');
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await p.evaluate(() => { window.__breakIDB = true; });
    const same = TXT('同名.txt', book('戊'.repeat(300)));
    await send(p, [
      same, same,
      { name: '坏.epub', mimeType: 'application/epub+zip', buffer: Buffer.from('不是压缩包', 'utf8') },
      TXT('空.txt', Buffer.alloc(0))
    ]);
    ok('H1 摆回执', await hasReport(p));
    const t = await reportText(p);
    ok('H2 元信息四个数字都对', t.indexOf('选了 4 个文件') >= 0 && t.indexOf('导入 1 卷') >= 0
      && t.indexOf('跳过重复 1 本') >= 0, t.slice(0, 220));
    const gs = await groups(p);
    ok('H3 三组都在', ['没能进来的', '正文只落在本机存储的', '这一趟导入成的']
      .every((h) => gs.some((g) => g.h === h)), JSON.stringify(gs.map((g) => g.h)));
    ok('H4 没能进来的正好两行', (await badRows(p)).length === 2, JSON.stringify(await badRows(p)));
    ok('H5 导入成的正好一行', (await okRows(p)).length === 1);
    ok('H6 藏卷只多一卷', (await stateOf(p)).localBooks.length === 1);
    ok('H7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[九] 360 窄屏与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360, faults: true });
    await p.evaluate(() => { window.__breakIDB = true; });
    await send(p, [TXT('降级卷.txt', book('己'.repeat(300))), TXT('空.txt', Buffer.alloc(0))]);
    const box = await p.evaluate(() => {
      const c = document.querySelector('#importReport .sh-card');
      const r = c.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
        w: innerWidth, h: innerHeight, docW: document.documentElement.scrollWidth,
        grid: getComputedStyle(document.querySelector('#importReport .bk-grid')).gridTemplateColumns };
    });
    ok('I1 卡片完整在屏内', box.left >= 0 && box.right <= box.w + 1 && box.top >= 0 && box.bottom <= box.h + 1,
      JSON.stringify(box));
    ok('I2 没有横向溢出', box.docW <= box.w + 1, JSON.stringify(box));
    ok('I3 清单收单列', box.grid.split(' ').length === 1, box.grid);
    ok('I4 失败行窄屏折成竖排', await p.evaluate(() =>
      getComputedStyle(document.querySelector('#importReport .ir-row')).flexDirection === 'column'));
    ok('I5 提示可上下滑动', await p.evaluate(() =>
      getComputedStyle(document.querySelector('#importReport .bk-swipe')).display !== 'none'));
    ok('I6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { night: true });
    await send(p, [TXT('空.txt', Buffer.alloc(0))]);
    const c = await p.evaluate(() => {
      const w = document.querySelector('#importReport .bk-warn');
      const b = document.querySelector('#importReport .ir-row b');
      return { bg: getComputedStyle(w).backgroundColor, fg: getComputedStyle(w.querySelector('b')).color,
        nameColor: getComputedStyle(b).color, theme: document.body.dataset.theme };
    });
    ok('I7 夜墨主题生效', c.theme === 'night', JSON.stringify(c));
    ok('I8 警示框底色不是透明', c.bg !== 'rgba(0, 0, 0, 0)' && c.bg !== 'transparent', JSON.stringify(c));
    ok('I9 朱砂标题有具体颜色（兼容 color(srgb …)）', /^(rgb|color\()/.test(c.fg), JSON.stringify(c));
    ok('I10 夜墨无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[十] 与既有浮层不打架');
  {
    const { ctx, p, errs } = await scene(browser);
    await send(p, [TXT('空.txt', Buffer.alloc(0))]);
    ok('J1 导入回执在', await hasReport(p));
    await p.click('#importReport .bk-acts [data-action="import-done"]');
    await p.waitForTimeout(260);
    await p.click('[data-action="export-backup"]');
    await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
    ok('J2 导出回执能独立打开', await p.evaluate(() => !!document.getElementById('backupExport')));
    ok('J3 导入浮层没跟着复活', !(await hasReport(p)));
    ok('J4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n合计 ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
