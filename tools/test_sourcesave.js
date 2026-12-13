/* 墨卷 · 书源配置落盘也说真话（v220）
   v216–v219 把正文写入的静默退回全清了，可书源配置还在「catch 里一句忽略」：
   saveCustomSources / markSource 写不下时，四个调用方一律当成功 —— 表单关掉、
   toast 说「书源已接入 / 已停用」，注册表里却留着重启就没的幽灵状态。这里盯：
   配置写入返回真值、写不下零副作用且可重试、两段配置分开报、停用开关回拨、
   启动清理失败的可见警示、360 / 夜墨。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));
const KEY = 'mojuan.state.v1';
const SRC_KEY = 'mojuan.sources.custom';
const OFF_KEY = 'mojuan.sources.off';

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
const JS_CODE = "MJ.sources.register({ id:'tst:js', name:'JS插件源', metasSync: () => [], getChapter: async () => [] });";
const BAD_CODE = 'MJ.sources.register({ id: broken';

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
/* 故障注入：分别拦书源代码键 / 停用名单键 / 名册键；顺便攒 toast 流水 */
const FAULTS = () => {
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    const bad = (window.__breakSrc && String(k) === 'mojuan.sources.custom')
      || (window.__breakOff && String(k) === 'mojuan.sources.off')
      || (window.__breakState && String(k) === 'mojuan.state.v1');
    if (bad) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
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
  const raw = { [KEY]: JSON.stringify(st) };
  if (o.sources) raw[SRC_KEY] = JSON.stringify(o.sources);
  if (o.off) raw[OFF_KEY] = JSON.stringify(o.off);
  await p.addInitScript(seedFn, raw);
  await p.addInitScript(FAULTS);
  if (o.breakSrc || o.breakOff || o.breakState) {
    await p.addInitScript((f) => {
      if (f.breakSrc) window.__breakSrc = true;
      if (f.breakOff) window.__breakOff = true;
      if (f.breakState) window.__breakState = true;
    }, { breakSrc: o.breakSrc, breakOff: o.breakOff, breakState: o.breakState });
  }
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(500);
  return { ctx, p, errs, dialogs };
}
const toastLog = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const srcList = (p) => p.evaluate(() => window.MJ.sources.list().map((s) => s.id));
const srcCodes = (p) => p.evaluate((k) => {
  try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; }
}, SRC_KEY);
const offList = (p) => p.evaluate((k) => {
  try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; }
}, OFF_KEY);
const stateOf = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), KEY);

async function fillForm(p) {
  await p.click('[data-action="add-source"]');
  await p.waitForTimeout(180);
  await p.fill('#sfId', 'viz-save');
  await p.fill('#sfName', '回执测试源');
  await p.fill('#sfListUrl', FILE);
  await p.fill('#sfBookList', '.book-item');
  await p.fill('#sfBookTitle', 'h3 a');
  await p.fill('#sfBookLink', 'a@href');
}
async function fillJs(p) {
  await p.click('[data-action="add-source-js"]');
  await p.waitForTimeout(180);
  await p.fill('#sourceCode', JS_CODE);
}
const importPayload = (extra) => JSON.stringify({
  app: 'mojuan-sources', version: 1,
  sources: [
    { id: 'imp1', name: '导入书源', group: '测试', listUrl: FILE, bookList: '.b', bookTitle: 'h3', content: '#c' },
    { id: 'rss1', name: '导入订阅', url: FILE, ruleArticles: '.post', ruleTitle: 'h3', ruleLink: 'a@href' }
  ].concat(extra || [])
});
async function sendSources(p, payload) {
  await p.locator('#sourceFileInput').setInputFiles({ name: 's.json', mimeType: 'application/json',
    buffer: Buffer.from(payload === undefined ? importPayload() : payload) });
  await p.waitForTimeout(900);
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 可视化书源正常接入：一个数不打扰');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await srcList(p);
    await fillForm(p);
    await p.click('[data-action="source-form-save"]');
    await p.waitForTimeout(700);
    const codes = await srcCodes(p);
    ok('A1 配置写进独立键且带标记', codes.some((c) => c.indexOf('/* mj-visual:viz-save */') === 0),
      JSON.stringify(codes));
    ok('A2 注册表多了这一源', (await srcList(p)).indexOf('viz-save') >= 0 && before.indexOf('viz-save') < 0);
    ok('A3 表单已关闭', await p.evaluate(() => !document.getElementById('sourceModal')));
    ok('A4 toast 老实说已接入', /书源已接入：回执测试源/.test(await toastLog(p)), await toastLog(p));
    ok('A5 不摆多余警示行', await p.evaluate(() => !document.querySelector('#srcSaveWarn')));
    ok('A6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 可视化书源写不下：不留幽灵源，表单留着可重试');
  {
    const { ctx, p, errs } = await scene(browser, { breakSrc: true });
    const before = await srcList(p);
    await fillForm(p);
    await p.click('[data-action="source-form-save"]');
    await p.waitForTimeout(700);
    ok('B1 表单没被关掉', await p.evaluate(() => !!document.getElementById('sourceModal')));
    ok('B2 注册表回滚到接入前', JSON.stringify(await srcList(p)) === JSON.stringify(before),
      JSON.stringify(await srcList(p)));
    ok('B3 配置键里没留下代码', !(await srcCodes(p)).some((c) => c.indexOf('viz-save') >= 0));
    ok('B4 toast 明说没接入、重启会丢', /书源没能接入：本机空间不足.*重启会丢/.test(await toastLog(p)),
      await toastLog(p));
    ok('B5 toast 不说已接入', !/书源已接入/.test(await toastLog(p)), await toastLog(p));
    ok('B6 书源面板没有该源的开关', await p.evaluate(() =>
      !document.querySelector('[data-action="toggle-source"][data-id="viz-save"]')));
    /* 关掉故障再点一次：同一个表单能直接重试成功 */
    await p.evaluate(() => { window.__breakSrc = false; });
    await p.click('[data-action="source-form-save"]');
    await p.waitForTimeout(700);
    ok('B7 重试后真接入', (await srcList(p)).indexOf('viz-save') >= 0);
    ok('B8 重试后配置落盘', (await srcCodes(p)).some((c) => c.indexOf('viz-save') >= 0));
    ok('B9 重试后表单收起', await p.evaluate(() => !document.getElementById('sourceModal')));
    ok('B10 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] JS 插件源同一条口径');
  {
    const { ctx, p, errs } = await scene(browser);
    await fillJs(p);
    await p.click('[data-action="source-save"]');
    await p.waitForTimeout(700);
    ok('C1 正常接入写进配置键', (await srcCodes(p)).indexOf(JS_CODE) >= 0);
    ok('C2 表单收起且 toast 说已接入',
      await p.evaluate(() => !document.getElementById('sourceModal'))
      && /书源已接入/.test(await toastLog(p)), await toastLog(p));
    ok('C3 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { breakSrc: true });
    const before = await srcList(p);
    await fillJs(p);
    await p.click('[data-action="source-save"]');
    await p.waitForTimeout(700);
    ok('C4 写不下时表单留着', await p.evaluate(() => !!document.getElementById('sourceModal')));
    ok('C5 注册表回滚', JSON.stringify(await srcList(p)) === JSON.stringify(before));
    ok('C6 toast 明说没接入', /书源没能接入：本机空间不足/.test(await toastLog(p)), await toastLog(p));
    await p.evaluate(() => { window.__breakSrc = false; });
    await p.click('[data-action="source-save"]');
    await p.waitForTimeout(700);
    ok('C7 重试后接入成功', (await srcCodes(p)).indexOf(JS_CODE) >= 0);
    ok('C8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 导入书源 JSON：两段配置分开落盘，哪段没存下点哪段');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await srcList(p);
    await sendSources(p);
    const st = await stateOf(p);
    ok('D1 正常导入两段都存下', (await srcList(p)).indexOf('imp1') >= 0
      && (st.subscriptions || []).some((s) => s.id === 'rss1'), JSON.stringify(st.subscriptions));
    ok('D2 toast 写导入完成与两类数量',
      /书源导入完成：1 个书源 · 1 个订阅/.test(await toastLog(p)), await toastLog(p));
    ok('D3 注册表只多一个源', (await srcList(p)).length === before.length + 1);
    ok('D4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { breakSrc: true });
    const before = await srcList(p);
    await sendSources(p);
    const st = await stateOf(p);
    const log = await toastLog(p);
    ok('D5 书源配置没存下时注册表回滚', JSON.stringify(await srcList(p)) === JSON.stringify(before),
      JSON.stringify(await srcList(p)));
    ok('D6 订阅仍照常存下', (st.subscriptions || []).some((s) => s.id === 'rss1'));
    ok('D7 toast 点名书源配置没存下', /书源配置没存下（1 个源只在当前页面有效）/.test(log), log);
    ok('D8 toast 不谎报导入完成', !/书源导入完成/.test(log), log);
    ok('D9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { breakState: true });
    await sendSources(p);
    const log = await toastLog(p);
    ok('D10 名册没存下时书源照常落盘', (await srcCodes(p)).some((c) => c.indexOf('imp1') >= 0));
    ok('D11 toast 点名本机名册没存下', /本机名册没能存下（1 个订阅只在当前页面有效）/.test(log), log);
    ok('D12 不谎报导入完成', !/书源导入完成/.test(log), log);
    ok('D13 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { breakSrc: true, breakState: true });
    /* 跳过的那一条要带配置键、缺 id/name：完全缺字段的项会被 parseSourceImport
       判成「不是墨卷书源配置」整份拒掉，那是另一条防线的报错 */
    await sendSources(p, importPayload([{ listUrl: FILE, bookList: '.b' }]));
    const log = await toastLog(p);
    ok('D14 两段都失败时两类原因都点名',
      /书源配置没存下/.test(log) && /本机名册没能存下/.test(log), log);
    ok('D15 跳过数如实报', /1 个跳过（缺字段）/.test(log), log);
    ok('D16 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 停用 / 启用开关：写不下就拨回去');
  {
    const id = await (async () => {
      const s = await scene(browser);
      const v = (await srcList(s.p))[0];
      await s.ctx.close();
      return v;
    })();
    const { ctx, p, errs } = await scene(browser);
    const sel = '[data-action="toggle-source"][data-id="' + id + '"]';
    ok('E1 面板里能找到这个源的开关', await p.locator(sel).count() === 1, id);
    await p.click(sel);
    await p.waitForTimeout(600);
    ok('E2 停用名单记下这个源', (await offList(p)).indexOf(id) >= 0, JSON.stringify(await offList(p)));
    ok('E3 toast 说已停用', /已停用 /.test(await toastLog(p)), await toastLog(p));
    ok('E4 开关已拨到关', await p.evaluate((q) => {
      const el = document.querySelector(q); return el ? !el.classList.contains('on') : null;
    }, sel));
    await p.click(sel);
    await p.waitForTimeout(600);
    ok('E5 再点一次是启用且名单移除', (await offList(p)).indexOf(id) < 0 && /已启用 /.test(await toastLog(p)),
      await toastLog(p));
    ok('E6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { breakOff: true });
    const id = (await srcList(p))[0];
    const sel = '[data-action="toggle-source"][data-id="' + id + '"]';
    const before = await offList(p);
    await p.click(sel);
    await p.waitForTimeout(600);
    ok('E7 停用名单写不下时一字未动', JSON.stringify(await offList(p)) === JSON.stringify(before));
    ok('E8 会话里的开关拨回去', await p.evaluate((q) => {
      const el = document.querySelector(q); return el ? el.classList.contains('on') : null;
    }, sel));
    ok('E9 toast 明说没能记住', /这次停用没能记住（重启会恢复）/.test(await toastLog(p)), await toastLog(p));
    ok('E10 不谎报已停用', !/已停用 /.test(await toastLog(p)), await toastLog(p));
    ok('E11 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[六] 启动时清理坏代码也写不下：面板上给一行朱砂警示');
  {
    const { ctx, p, errs } = await scene(browser, { sources: [BAD_CODE], breakSrc: true });
    const warn = await p.evaluate(() => {
      const el = document.querySelector('#srcSaveWarn');
      return el ? { text: el.textContent.trim(), color: getComputedStyle(el).color,
        sw: el.scrollWidth, cw: el.clientWidth } : null;
    });
    ok('F1 面板出现警示行', !!warn && /段书源代码载入失败/.test(warn.text), JSON.stringify(warn));
    ok('F2 说明下次还会再试', !!warn && /下次打开还会再试一次/.test(warn.text), warn && warn.text);
    ok('F3 用朱砂色', !!warn && /rgb|color\(/.test(warn.color), warn && warn.color);
    ok('F4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    ok('F5 正常启动不摆警示', await p.evaluate(() => !document.querySelector('#srcSaveWarn')));
    ok('F6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[七] 版式：360 窄屏 / 夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { sources: [BAD_CODE], breakSrc: true,
      width: 360, height: 780 });
    const box = await p.evaluate(() => {
      const el = document.querySelector('#srcSaveWarn');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, w: innerWidth, sw: el.scrollWidth, cw: el.clientWidth };
    });
    ok('G1 警示行在屏内', !!box && box.left >= -1 && box.right <= box.w + 1, JSON.stringify(box));
    ok('G2 不横向溢出', !!box && box.sw <= box.cw + 1, JSON.stringify(box));
    ok('G3 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs, dialogs } = await scene(browser, { sources: [BAD_CODE], breakSrc: true, night: true });
    const c = await p.evaluate(() => {
      const el = document.querySelector('#srcSaveWarn');
      return el ? getComputedStyle(el).color : '';
    });
    ok('G4 夜墨下警示行有前景色', /rgb|color\(/.test(c), c);
    ok('G5 没有原生弹窗', dialogs.length === 0, dialogs.join(' | '));
    ok('G6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n合计：' + pass + ' 通过，' + fail + ' 失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
