/* 墨卷 · 正文写入最后三条静默入口的三态回报（v219）
   v216 / v218 把 TXT/EPUB/HTML 与 .mjz 的正文写入改成三态，可还有三条入口用旧的
   saveContent()：整本离线缓存（边取边写，最后谎报「断网也能读」）、重新分章、
   漫画图片导入（图比字大得多，最容易写不下）。这里盯：三条都接上三态、缓存
   结果只在真出事时摆回执、清单只按最后一次落盘的那份算、写不下零副作用、
   回执三路关闭不回写、与导入回执不串台、360 / 夜墨。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));
const KEY = 'mojuan.state.v1';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

const LOCAL = {
  v: 5, shelf: [], lastRead: '', localBooks: [], progress: {}, listenPos: {}, finished: {},
  bookmarks: {}, annotations: {}, bookNotes: {}, covers: {}, bookTags: {}, pinned: [], lists: [],
  subscriptions: [], subRead: {}, history: [], readLog: {}, listenLog: {}, listenBooks: {},
  readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 0, listenSeconds: 0,
  webdav: { url: '', user: '', pass: '' }, offline: {},
  settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
};
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const PNG = Buffer.from(IMG.split(',')[1], 'base64');
const imgFiles = (n) => Array.from({ length: n || 2 }, (_, i) =>
  ({ name: 'c_' + (i + 1) + '.png', mimeType: 'image/png', buffer: PNG }));

/* 假书源：12 章，短延迟，供整本离线缓存跑完 */
const SOURCE = `
  window.__calls = [];
  const N = 12;
  const meta = {
    id: 'cache:b1', sourceId: 'cache', title: '缓存探针卷', author: '某人', online: true,
    desc: '测试整本缓存', words: '1万字', chars: 2000,
    chapters: Array.from({ length: N }, (_, i) => ({ no: i + 1, title: '第' + (i + 1) + '章' }))
  };
  MJ.sources.register({
    id: 'cache', name: '缓存探针源', desc: '测试', online: true,
    metasSync: () => [meta],
    getChapter: async (id, no) => {
      window.__calls.push(no);
      await new Promise((r) => setTimeout(r, 8));
      return ['第' + no + '章 缓存正文第一段，内容足够长以便校验渲染。', '第二段。'];
    }
  });
`;

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
/* 故障注入：正文库打不开 / mojuan.content.* 写不下 / 名册写不下；
   顺手用 MutationObserver 攒一份 toast 流水，缓存一趟会连说好几句。 */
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
    if (window.__breakState && String(k) === 'mojuan.state.v1') {
      const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
    }
    return rawSet.call(this, k, v);
  };
  window.__toasts = [];
  new MutationObserver(() => {
    const t = document.getElementById('toast');
    if (t && t.textContent) window.__toasts.push(t.textContent.replace(/\s+/g, ' ').trim());
  }).observe(document, { childList: true, subtree: true, characterData: true });
};

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: o.height || 900 } });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night' });
  await p.addInitScript(seedFn, { [KEY]: JSON.stringify(st) });
  await p.addInitScript(FAULTS);
  await p.goto(FILE + (o.hash || '#/me'), { waitUntil: 'load' });
  await p.waitForTimeout(420);
  if (o.breakIDB) await p.evaluate(() => { window.__breakIDB = true; });
  if (o.breakLS) await p.evaluate(() => { window.__breakLS = true; });
  if (o.breakState) await p.evaluate(() => { window.__breakState = true; });
  return { ctx, p, errs, dialogs };
}

const stateOf = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), KEY);
const reportText = (p) => p.evaluate(() => {
  const r = document.getElementById('importReport');
  return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
});
const hasReport = (p) => p.evaluate(() => !!document.getElementById('importReport'));
const toastLog = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const rowText = (p, label) => p.evaluate((s) => {
  const r = Array.from(document.querySelectorAll('#importReport .bk-row'))
    .find((x) => x.querySelector('span').textContent.trim() === s);
  return r ? r.querySelector('b').textContent.trim() : '';
}, label);
const idbRec = (p, id) => p.evaluate((k) => new Promise((res) => {
  const rq = indexedDB.open('mojuan-lib', 1);
  rq.onsuccess = () => {
    const db = rq.result;
    const g = db.transaction('books', 'readonly').objectStore('books').get(k);
    g.onsuccess = () => { db.close(); res(g.result || null); };
    g.onerror = () => { db.close(); res(null); };
  };
  rq.onerror = () => res(null);
}), id);
const lsRec = (p, id) => p.evaluate((k) => {
  const v = localStorage.getItem('mojuan.content.' + k);
  if (!v) return null;
  try { return JSON.parse(v); } catch (_) { return null; }
}, id);

/* 跑一趟整本缓存：注册假源 → 进 reader → 设置面板点「离线全书」→ 等进度条消失 */
async function runCache(browser, opts) {
  const s = await scene(browser, Object.assign({ hash: '#/me', breakIDB: false }, opts));
  const { p } = s;
  await p.evaluate(SOURCE);
  await p.evaluate(() => { location.hash = '#/reader/cache:b1/1'; });
  await p.waitForTimeout(700);
  await p.evaluate(() => { const b = document.querySelector('[data-action="reader-settings"]'); if (b) b.click(); });
  await p.waitForTimeout(300);
  await p.evaluate(() => { const b = document.querySelector('[data-action="cache-book"]'); if (b) b.click(); });
  await p.waitForFunction(() => !document.getElementById('cacheBar'), null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(320);
  return s;
}

/* 造一本本地卷用于重分章：正文 003 的章名默认规则认不出，导入后是 1 章 */
const TXT = (() => {
  const body = '山中无甲子，寒尽不知年。'.repeat(60);
  return ['正文 001 初入山门', body, '正文 002 拜师学艺', body, '正文 003 下山行脚', body].join('\n');
})();
async function rechapterScene(browser, opts) {
  /* 故障只在「预览完、应用前」打开：一开页就坏会让前面的 TXT 导入先摆一张
     导入回执，把分章面板挡在 inert 后面。 */
  const s = await scene(browser, Object.assign({}, opts, { breakIDB: false, breakLS: false }));
  const { p } = s;
  await p.locator('#fileInput').setInputFiles([{ name: '怪章.txt', mimeType: 'text/plain', buffer: Buffer.from(TXT, 'utf8') }]);
  await p.waitForTimeout(1400);
  const id = await p.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
    return ((st.localBooks || [])[0] || {}).id || '';
  });
  await p.goto(FILE + '#/me');
  await p.waitForTimeout(420);
  await p.evaluate(() => { const b = document.querySelector('[data-action="rechapter-open"]'); if (b) b.click(); });
  await p.waitForTimeout(250);
  await p.locator('#rcRe').fill('正文\\s*\\d+');
  await p.evaluate(() => { const b = document.querySelector('[data-action="rechapter-preview"]'); if (b) b.click(); });
  await p.waitForTimeout(300);
  if (opts && opts.breakIDB) await p.evaluate(() => { window.__breakIDB = true; });
  if (opts && opts.breakLS) await p.evaluate(() => { window.__breakLS = true; });
  await p.evaluate(() => { const b = document.querySelector('[data-action="rechapter-apply"]'); if (b) b.click(); });
  await p.waitForTimeout(900);
  return Object.assign(s, { id });
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 正常缓存：正文库写得下，一个数不打扰');
  {
    const { ctx, p, errs } = await runCache(browser);
    const s = await stateOf(p);
    const rec = await idbRec(p, 'cache:b1');
    ok('A1 不摆缓存回执', !(await hasReport(p)));
    ok('A2 toast 说已全部存到本机、断网也能读',
      /已全部存到本机/.test(await toastLog(p)) && /断网也能读/.test(await toastLog(p)), await toastLog(p));
    ok('A3 离线标记记 12/12', !!s.offline && s.offline['cache:b1']
      && s.offline['cache:b1'].done === 12 && s.offline['cache:b1'].total === 12, JSON.stringify(s.offline));
    ok('A4 正文库里 12 章都有正文', !!rec && rec.chapters.length === 12
      && rec.chapters.every((c) => c.paras && c.paras.length), rec ? String(rec.chapters.length) : 'null');
    ok('A5 没有半路降级 / 写不下的提示',
      !/正文只落在本机存储|这次没存进本机/.test(await toastLog(p)), await toastLog(p));
    ok('A6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 只退回本机存储：摆回执，去向写明');
  {
    const { ctx, p, errs } = await runCache(browser, { breakIDB: true });
    const txt = await reportText(p);
    const rec = await lsRec(p, 'cache:b1');
    const s = await stateOf(p);
    ok('B1 摆回执且抬头是缓存结果', (await hasReport(p)) && /缓存结果 · 有话要说/.test(txt), txt.slice(0, 100));
    ok('B2 最后一次落盘去向写本机存储',
      (await rowText(p, '最后落盘去向')).indexOf('本机存储') >= 0, await rowText(p, '最后落盘去向'));
    ok('B3 警示说正文只落在本机存储', /正文只落在本机存储/.test(txt), txt.slice(0, 260));
    ok('B4 口径写明只按最后一次落盘算', /只按最后一次落盘算/.test(txt), txt.slice(0, 300));
    ok('B5 中途降级次数如实记', /[1-9]\d* \/ \d+ 次/.test(await rowText(p, '降级 / 没写进')),
      await rowText(p, '降级 / 没写进'));
    ok('B6 清单摆出取回章数与没取回章数',
      (await rowText(p, '取回并写进')) === '12 章' && (await rowText(p, '没取回')) === '0 章');
    ok('B7 本机存储里确有 12 章', !!rec && rec.chapters.length === 12, rec ? String(rec.chapters.length) : 'null');
    ok('B8 离线标记仍在', !!s.offline && !!s.offline['cache:b1'], JSON.stringify(s.offline));
    ok('B9 toast 补了降级说明', /正文只落在本机存储/.test(await toastLog(p)), await toastLog(p));
    ok('B10 没取回的章不摆成损失', !/没能进来的/.test(txt), txt.slice(0, 300));
    ok('B11 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 两层都写不下：不谎报断网可读，不留半截正文');
  {
    const { ctx, p, errs } = await runCache(browser, { breakIDB: true, breakLS: true });
    const txt = await reportText(p);
    const s = await stateOf(p);
    const log = await toastLog(p);
    ok('C1 摆回执', await hasReport(p));
    ok('C2 警示说这一趟正文没写进本机', /这一趟正文没写进本机/.test(txt), txt.slice(0, 260));
    ok('C3 去向写没写进本机', (await rowText(p, '最后落盘去向')) === '没写进本机',
      await rowText(p, '最后落盘去向'));
    ok('C4 没写进次数大于零', /^\d+ \/ [1-9]\d* 次$/.test(await rowText(p, '降级 / 没写进')),
      await rowText(p, '降级 / 没写进'));
    ok('C5 离线标记已清掉', !s.offline || !s.offline['cache:b1'], JSON.stringify(s.offline));
    ok('C6 本机存储里没留下半截正文', !(await lsRec(p, 'cache:b1')));
    ok('C7 toast 明说这次没存进本机', /这次没存进本机/.test(log), log);
    ok('C8 toast 不说断网也能读', !/断网也能读/.test(log), log);
    ok('C9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 名册没存下：单独点名，正文照旧算数');
  {
    const { ctx, p, errs } = await runCache(browser, { breakState: true });
    const txt = await reportText(p);
    ok('D1 摆回执', await hasReport(p));
    ok('D2 警示说名册没能存下', /名册没能存下/.test(txt), txt.slice(0, 280));
    ok('D3 清单写名册没存下', (await rowText(p, '名册与标记')) === '没存下',
      await rowText(p, '名册与标记'));
    ok('D4 去向仍是正文库', (await rowText(p, '最后落盘去向')) === '浏览器正文库',
      await rowText(p, '最后落盘去向'));
    ok('D5 正文库里 12 章都在', (await idbRec(p, 'cache:b1')).chapters.length === 12);
    ok('D6 toast 补了名册说明', /名册没能存下/.test(await toastLog(p)), await toastLog(p));
    ok('D7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 回执三路关闭：只收起浮层，不回写任何东西');
  {
    const closes = [
      ['E1 知道了按钮', async (p) => p.evaluate(() => {
        const b = document.querySelector('#importReport .bk-acts [data-action="import-done"]'); if (b) b.click();
      })],
      ['E2 Esc', async (p) => p.keyboard.press('Escape')],
      ['E3 遮罩', async (p) => p.evaluate(() => {
        const b = document.querySelector('#importReport .sh-backdrop'); if (b) b.click();
      })]
    ];
    for (const [label, act] of closes) {
      const { ctx, p, errs } = await runCache(browser, { breakIDB: true });
      const before = JSON.stringify(await stateOf(p));
      const recBefore = JSON.stringify(await lsRec(p, 'cache:b1'));
      await act(p);
      await p.waitForTimeout(320);
      ok(label + ' 浮层收起', !(await hasReport(p)));
      ok(label + ' 状态一字未动', JSON.stringify(await stateOf(p)) === before);
      ok(label + ' 正文一字未动', JSON.stringify(await lsRec(p, 'cache:b1')) === recBefore);
      ok(label + ' 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  }

  console.log('\n[六] 缓存回执与导入回执不串台');
  {
    const { ctx, p, errs } = await runCache(browser, { breakIDB: true });
    const before = await reportText(p);
    ok('F1 起手是缓存回执', /缓存结果 · 有话要说/.test(before), before.slice(0, 90));
    const pack = { app: 'mojuan-volume', version: 1,
      book: { title: '乙卷', author: '本地导入' },
      chapters: [{ title: '第一章', paras: ['关关雎鸠，在河之洲。'] }], notes: {} };
    await p.locator('#fileInput').setInputFiles([{ name: '乙卷.mjz', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(pack), 'utf8') }]);
    await p.waitForTimeout(1300);
    const after = await reportText(p);
    ok('F2 导入回执换掉抬头', /导入结果 · 有话要说/.test(after) && !/缓存结果/.test(after), after.slice(0, 140));
    ok('F3 导入清单点名降级卷', /正文只落在本机存储的/.test(after) && /《乙卷》/.test(after), after.slice(0, 300));
    ok('F4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[七] 重新分章：先写稳再动名册，写不下整趟取消');
  {
    const { ctx, p, errs } = await rechapterScene(browser, {});
    const s = await stateOf(p);
    ok('G1 正常重切成 3 章', s.localBooks[0].chapters.length === 3, JSON.stringify(s.localBooks[0].chapters));
    ok('G2 toast 不带降级字样', !/正文只落在本机存储|已取消/.test(await toastLog(p)), await toastLog(p));
    ok('G3 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs, id } = await rechapterScene(browser, { breakIDB: true });
    const s = await stateOf(p);
    ok('G4 降级仍重切成 3 章', s.localBooks[0].chapters.length === 3, JSON.stringify(s.localBooks[0].chapters));
    ok('G5 toast 明说正文只落在本机存储', /正文只落在本机存储/.test(await toastLog(p)), await toastLog(p));
    const rec = await lsRec(p, id);
    ok('G6 本机存储里是重切后的 3 章', !!rec && rec.chapters.length === 3, rec ? String(rec.chapters.length) : 'null');
    ok('G7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs, id } = await rechapterScene(browser, { breakIDB: true, breakLS: true });
    const s = await stateOf(p);
    ok('G8 两层写不下时不改章数', s.localBooks[0].chapters.length < 3, JSON.stringify(s.localBooks[0].chapters));
    ok('G9 toast 说已取消、原来的分章没动', /已取消 · 原来的分章没动/.test(await toastLog(p)), await toastLog(p));
    const rec = await lsRec(p, id);
    ok('G10 本机存储里没写进半截重切正文', !rec, rec ? String(rec.chapters.length) : 'null');
    ok('G11 分章浮层仍在，可改规则再试',
      await p.evaluate(() => !!document.getElementById('rcRe')));
    ok('G12 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[八] 漫画图片导入：图也是正文，同一条三态链路');
  {
    const { ctx, p, errs } = await scene(browser, {});
    await p.locator('#imageFileInput').setInputFiles(imgFiles(2));
    await p.waitForTimeout(1400);
    const s = await stateOf(p);
    ok('H1 两图导入成一卷', (s.localBooks || []).length === 1 && (s.shelf || []).length === 1,
      JSON.stringify(s.localBooks));
    ok('H2 正常导入不摆回执', !(await hasReport(p)));
    ok('H3 toast 说 2 张图片且不带降级字样',
      /已导入《c_1》· 2 张图片/.test(await toastLog(p)) && !/正文只落在本机存储/.test(await toastLog(p)),
      await toastLog(p));
    ok('H4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { breakIDB: true });
    await p.locator('#imageFileInput').setInputFiles(imgFiles(2));
    await p.waitForTimeout(1400);
    const txt = await reportText(p);
    ok('H5 降级摆回执', await hasReport(p));
    ok('H6 清单按「图」点名', /《c_1》 · 2 图/.test(txt), txt.slice(0, 300));
    ok('H7 toast 补降级说明', /正文只落在本机存储/.test(await toastLog(p)), await toastLog(p));
    ok('H8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { breakIDB: true, breakLS: true });
    await p.locator('#imageFileInput').setInputFiles(imgFiles(2));
    await p.waitForTimeout(1400);
    const s = await stateOf(p);
    const txt = await reportText(p);
    ok('H9 两层写不下不留空壳', (s.localBooks || []).length === 0 && (s.shelf || []).length === 0,
      JSON.stringify({ b: s.localBooks, sh: s.shelf }));
    ok('H10 回执点名到卷与张数', /本机存不下这 2 张图片/.test(txt), txt.slice(0, 300));
    ok('H11 toast 不说已导入', !/已导入《c_1》/.test(await toastLog(p)), await toastLog(p));
    ok('H12 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[九] 版式：360 窄屏 / 夜墨');
  {
    const { ctx, p, errs } = await runCache(browser, { breakIDB: true, width: 360, height: 780 });
    const box = await p.evaluate(() => {
      const c = document.querySelector('#importReport .sh-card');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        w: innerWidth, h: innerHeight, sw: c.scrollWidth, cw: c.clientWidth };
    });
    ok('I1 卡片完整在屏内', !!box && box.top >= -1 && box.bottom <= box.h + 1
      && box.left >= -1 && box.right <= box.w + 1, JSON.stringify(box));
    ok('I2 卡片内不横向溢出', !!box && box.sw <= box.cw + 1, JSON.stringify(box));
    ok('I3 底部按钮在', await p.locator('#importReport .bk-acts .btn').count() === 1);
    ok('I4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await runCache(browser, { breakIDB: true, night: true });
    ok('I5 夜墨下照样摆回执', await hasReport(p));
    const c = await p.evaluate(() => {
      const card = document.querySelector('#importReport .sh-card');
      const warn = document.querySelector('#importReport .bk-warn');
      return { bg: getComputedStyle(card).backgroundColor, warn: getComputedStyle(warn).backgroundColor };
    });
    ok('I6 夜墨下卡片有底色', /rgb|color\(/.test(c.bg), JSON.stringify(c));
    ok('I7 夜墨下警示框有底色', /rgb|color\(/.test(c.warn), JSON.stringify(c));
    ok('I8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n合计：' + pass + ' 通过，' + fail + ' 失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
