/* 墨卷 · 正文降级读坏了也先留底、不谎报丢失（v222）
   v221 把四个配置键的读坏改成了「先留底、摆回执」，可正文库降级读还是
   idbFallback('get') 里一句没接住的 JSON.parse。单文件离线版（file://）没有
   IndexedDB，这条正是读正文的主路径：坏串一路抛到 7 个调用点的静默 catch，
   阅读器说「内容已丢失，请重新导入」，而原文其实还在磁盘上——用户照着提示
   重导一次就把它盖掉了。这里盯：留底逐字、原键零改动、回执分组、误导文案
   消失、副本留不成时锁写回与下载解锁、三路关闭、备份带走副本、360/夜墨。 */
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));

const KEY = 'mojuan.state.v1';
const COVERS = 'mojuan.covers.v1';
const C1 = 'mojuan.content.L1';
const C2 = 'mojuan.content.L2';
/* 一卷被截断的正文：留底副本必须逐字对得上 */
const BAD = '{"id":"L1","chapters":[{"title":"第一章","paras":["关关雎鸠';
const GOOD = JSON.stringify({ id: 'L1', chapters: [{ title: '第一章', paras: ['甲文在这儿'] }] });
const GOOD2 = JSON.stringify({ id: 'L2', chapters: [{ title: '第一章', paras: ['乙文在这儿'] }] });

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const BOOKS = [
  { id: 'L1', local: true, title: '甲卷', author: '甲', desc: '本机导入', chapters: ['第一章'],
    tags: ['本地导入', 'TXT'], addedAt: 1 },
  { id: 'L2', local: true, title: '乙卷', author: '乙', desc: '本机导入', chapters: ['第一章'],
    tags: ['本地导入', 'TXT'], addedAt: 2 }
];
const LOCAL = {
  v: 5, shelf: ['L1', 'L2'], lastRead: 'L1', localBooks: BOOKS,
  progress: {}, listenPos: {}, finished: {}, bookmarks: {}, annotations: {},
  bookNotes: {}, covers: {}, bookTags: {}, pinned: [], lists: [], subscriptions: [],
  subRead: {}, history: [], readLog: {}, listenLog: {}, listenBooks: {}, readEvents: [],
  checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 0, listenSeconds: 0,
  webdav: { url: '', user: '', pass: '' }, offline: {},
  settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
};

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
/* 故障注入：模拟单文件版没有正文库；可选让 .broken 副本写不下；
   顺手记下每一次 Blob 与 toast，用来验下载内容与提示口径 */
const FAULTS = () => {
  if (typeof IDBFactory !== 'undefined') {
    IDBFactory.prototype.open = function () { throw new Error('no idb (single-file)'); };
  }
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (window.__breakCopy && String(k).endsWith('.broken')) {
      const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
    }
    return rawSet.call(this, k, v);
  };
  const rawURL = URL.createObjectURL;
  URL.createObjectURL = function (b) {
    (window.__mjBlobs = window.__mjBlobs || []).push(b);
    return rawURL.call(this, b);
  };
  window.__toasts = [];
  new MutationObserver(() => {
    const t = document.getElementById('toast');
    if (t && t.textContent) window.__toasts.push(t.textContent.replace(/\s+/g, ' ').trim());
  }).observe(document, { childList: true, subtree: true, characterData: true });
};

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: { width: o.width || 430, height: o.height || 900 }, acceptDownloads: true
  });
  const p = await ctx.newPage();
  const errs = [], downloads = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  /* 别 cancel：备份那组要读下载文件的内容验 brokenCopies */
  p.on('download', (d) => { downloads.push(d); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night' });
  const raw = Object.assign({
    [KEY]: JSON.stringify(st), [C1]: o.bad1 || GOOD, [C2]: o.bad2 || GOOD2
  }, o.bad || {});
  await p.addInitScript(seedFn, raw);
  await p.addInitScript(FAULTS);
  if (o.breakCopy) await p.addInitScript(() => { window.__breakCopy = true; });
  await p.goto(FILE + (o.hash || '#/reader/L1/1'), { waitUntil: 'load' });
  await p.waitForTimeout(520);
  return { ctx, p, errs, downloads, dialogs };
}

const ls = (p, k) => p.evaluate((x) => localStorage.getItem(x), k);
const hasReport = (p) => p.evaluate(() => !!document.getElementById('importReport'));
const isBoot = (p) => p.evaluate(() => !!document.querySelector('#importReport .is-boot'));
const reportText = (p) => p.evaluate(() => {
  const r = document.getElementById('importReport');
  return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
});
const groups = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importReport .bk-group'))
  .map((g) => (g.querySelector('h4') || {}).textContent || ''));
const rows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importReport .bk-row'))
  .map((x) => ({ key: x.dataset.key || '', text: x.textContent.replace(/\s+/g, ' ').trim() })));
const blobs = (p) => p.evaluate(async () =>
  await Promise.all((window.__mjBlobs || []).map((b) => b.text())));
const toastLog = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const bootRow = (p) => p.evaluate(() => !!document.querySelector('.boot-warn-row'));
const clickAct = (p, act) => p.evaluate((a) => {
  const b = document.querySelector('#importReport [data-action="' + a + '"]');
  if (b) b.click();
}, act);
const closeDone = async (p) => { await clickAct(p, 'import-done'); await p.waitForTimeout(340); };
const closeEsc = async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(340); };
const closeMask = async (p) => {
  await p.evaluate(() => { const m = document.querySelector('#importReport .sh-backdrop'); if (m) m.click(); });
  await p.waitForTimeout(340);
};
const gotoHash = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(420); };

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 正常降级读：一行不多、一个数不改');
  {
    const { ctx, p, errs } = await scene(browser);
    ok('A1 摆出阅读器且正文在屏上', await p.evaluate(() =>
      !!document.getElementById('reader') && document.body.textContent.indexOf('甲文在这儿') >= 0));
    ok('A2 不摆读坏回执', !await hasReport(p));
    ok('A3 没有留下 .broken 副本', await ls(p, C1 + '.broken') === null);
    ok('A4 原键没被改写', await ls(p, C1) === GOOD, await ls(p, C1));
    await gotoHash(p, '#/me');
    ok('A5 设置页没有读坏入口', !await bootRow(p));
    ok('A6 没冒出读坏提示', !/读坏|读不出来|内容已丢失/.test(await toastLog(p)), await toastLog(p));
    ok('A7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 坏串：留底、点名、不谎报丢失');
  {
    const { ctx, p, errs } = await scene(browser, { bad1: BAD });
    ok('B1 摆了读坏回执（运行期也摆）', await hasReport(p) && await isBoot(p));
    const t = await reportText(p);
    ok('B2 抬头说本机数据读不出来', /本机数据读不出来/.test(t));
    ok('B3 说清是正文读不出来、不是内容丢了', /卷正文读不出来/.test(t) && /不是内容丢了/.test(t), t.slice(0, 200));
    ok('B4 明说原文还在、别重新导入', /原文还在磁盘上/.test(t) && /别按「请重新导入」/.test(t));
    const gs = await groups(p);
    ok('B5 清单按「读不出来的正文」分组', gs.some((x) => x.indexOf('读不出来的正文') >= 0), JSON.stringify(gs));
    const rr = await rows(p);
    ok('B6 清单只一行且点名《甲卷》正文', rr.length === 1 && rr[0].key === C1
      && /甲卷/.test(rr[0].text), JSON.stringify(rr));
    ok('B7 清单说副本留成了', /有副本/.test(rr[0] ? rr[0].text : ''), JSON.stringify(rr));
    ok('B8 副本逐字等于原始坏串', await ls(p, C1 + '.broken') === BAD);
    ok('B9 原键一处没动', await ls(p, C1) === BAD, await ls(p, C1));
    ok('B10 说明里列出键名', /读不出来的键：/.test(t) && t.includes(C1));
    ok('B11 两个动作键都在', await p.locator('#importReport .bk-acts .btn').count() === 2);
    ok('B12 另一卷的好正文没被牵连', await ls(p, C2) === GOOD2);
    const tl = await toastLog(p);
    ok('B13 不再叫用户重新导入', !/请重新导入/.test(tl), tl);
    ok('B14 提示说原文没删', /原文没删/.test(tl), tl);
    await gotoHash(p, '#/me');
    ok('B15 设置页有常驻重开入口', await bootRow(p));
    ok('B16 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 形状不对也算读坏，简版老记录不算');
  {
    const shapes = [
      ['数组', '[1,2,3]'], ['null', 'null'], ['字符串', '"abc"'], ['数字', '123']
    ];
    for (const [name, val] of shapes) {
      const { ctx, p, errs } = await scene(browser, { bad1: val });
      const rr = await rows(p);
      ok('C1-' + name + ' 摆回执并登记', await hasReport(p) && rr.length === 1 && rr[0].key === C1,
        JSON.stringify(rr));
      ok('C2-' + name + ' 副本逐字一致', await ls(p, C1 + '.broken') === val);
      ok('C3-' + name + ' 原键没动', await ls(p, C1) === val);
      ok('C4-' + name + ' 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const simple = '{"paras":["老格式正文"]}';
      const { ctx, p, errs } = await scene(browser, { bad1: simple });
      ok('C5 只有 paras 的老记录算能读，不摆回执', !await hasReport(p));
      ok('C6 老记录没留副本', await ls(p, C1 + '.broken') === null);
      ok('C7 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  }

  console.log('\n[四] 配置与正文同时坏：一张合并回执、两组清单');
  {
    const badCfg = '{"L1":{"image":"data:image/png;base64,AAAA';
    const { ctx, p, errs } = await scene(browser, { hash: '#/me', bad1: BAD, bad: { [COVERS]: badCfg } });
    ok('D1 启动先摆纯配置回执', await hasReport(p));
    const t0 = await reportText(p);
    ok('D2 纯配置回执沿用 v221 说法', /这次打开用的是空名册/.test(t0)
      && !/读不出来的正文/.test(t0), t0.slice(0, 160));
    await closeDone(p);
    await gotoHash(p, '#/reader/L1/1');
    const t = await reportText(p), gs = await groups(p), rr = await rows(p);
    ok('D3 开卷后重新摆回执', await hasReport(p));
    ok('D4 合并清单两处、去重不重复', rr.length === 2 && new Set(rr.map((x) => x.key)).size === 2,
      JSON.stringify(rr));
    ok('D5 分组两段都在', gs.some((x) => x.indexOf('读不出来的正文') >= 0)
      && gs.some((x) => x.indexOf('读不出来的配置') >= 0), JSON.stringify(gs));
    ok('D6 两段各说清后果', /卷正文读不出来/.test(t) && /这次打开用的是空名册/.test(t));
    ok('D7 两处副本都逐字一致', await ls(p, C1 + '.broken') === BAD
      && await ls(p, COVERS + '.broken') === badCfg);
    ok('D8 两个原键都没动', await ls(p, C1) === BAD && await ls(p, COVERS) === badCfg);
    ok('D9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 副本留不成：暂锁写回、下载后解锁');
  {
    const { ctx, p, errs } = await scene(browser, { bad1: BAD, breakCopy: true });
    const t = await reportText(p), rr = await rows(p);
    ok('E1 照样摆回执', await hasReport(p));
    ok('E2 清单说没副本', /没副本/.test(rr[0] ? rr[0].text : ''), JSON.stringify(rr));
    ok('E3 说清暂时不写回', /暂时不写回这几个键/.test(t));
    ok('E4 要求先下载原始内容', /请先点「下载原始内容」收好/.test(t));
    ok('E5 副本键确实没写进去', await ls(p, C1 + '.broken') === null);
    ok('E6 原键还在磁盘上', await ls(p, C1) === BAD);
    await clickAct(p, 'boot-download');
    await p.waitForTimeout(260);
    const bl = await blobs(p);
    let payload = null;
    try { payload = JSON.parse((bl[bl.length - 1] || '').replace(/^\uFEFF/, '')); } catch (e) {}
    ok('E7 下载内容是合法 JSON', !!payload && payload.app === 'mojuan');
    ok('E8 正文留底带着 scope 与逐字原文', !!payload && payload.files.length === 1
      && payload.files[0].key === C1 && payload.files[0].scope === 'content'
      && payload.files[0].text === BAD, (bl[bl.length - 1] || '').slice(0, 160));
    ok('E9 下载后提示不再拦着', /就不再拦着存档/.test(await toastLog(p)), await toastLog(p));
    ok('E10 下载没动原键', await ls(p, C1) === BAD);
    /* 锁住/解锁用两个独立场景对比：对同一卷点「弃卷」，看原键会不会被删 */
    await ctx.close();

    const locked = await scene(browser, { bad1: BAD, breakCopy: true, hash: '#/reader/L1/1' });
    await closeDone(locked.p);
    await gotoHash(locked.p, '#/book/L1');
    const lockBefore = await ls(locked.p, C1);
    await locked.p.click('[data-action="delete-local"][data-id="L1"]');
    await locked.p.waitForTimeout(260);
    await locked.p.evaluate(() => {
      const b = document.querySelector('.bk-acts [data-action="danger-go"]'); if (b) b.click();
    });
    await locked.p.waitForTimeout(420);
    ok('E11 锁住时弃卷也没删掉唯一一份原文', await ls(locked.p, C1) === lockBefore && lockBefore === BAD,
      await ls(locked.p, C1));
    ok('E12 提示说的是没留底而不是配额满', /读坏的本机数据还没留底/.test(await toastLog(locked.p)),
      await toastLog(locked.p));
    ok('E13 无页面报错', locked.errs.length === 0, locked.errs.join(' | '));
    await locked.ctx.close();

    const unlocked = await scene(browser, { bad1: BAD, breakCopy: true, hash: '#/reader/L1/1' });
    await clickAct(unlocked.p, 'boot-download');
    await unlocked.p.waitForTimeout(280);
    await closeDone(unlocked.p);
    await gotoHash(unlocked.p, '#/book/L1');
    await unlocked.p.click('[data-action="delete-local"][data-id="L1"]');
    await unlocked.p.waitForTimeout(260);
    await unlocked.p.evaluate(() => {
      const b = document.querySelector('.bk-acts [data-action="danger-go"]'); if (b) b.click();
    });
    await unlocked.p.waitForTimeout(420);
    ok('E14 下载解锁后弃卷才真的删掉原键', await ls(unlocked.p, C1) === null, await ls(unlocked.p, C1));
    ok('E15 无页面报错', unlocked.errs.length === 0, unlocked.errs.join(' | '));
    await unlocked.ctx.close();
  }

  console.log('\n[六] 三路关闭零写入，常驻入口还能重开');
  {
    const ways = [['知道了', closeDone], ['Esc', closeEsc], ['遮罩', closeMask]];
    for (const [name, close] of ways) {
      const { ctx, p, errs } = await scene(browser, { bad1: BAD });
      await close(p);
      ok('F1-' + name + ' 回执关掉了', !await hasReport(p));
      ok('F2-' + name + ' 原键没被写回', await ls(p, C1) === BAD);
      ok('F3-' + name + ' 副本还在', await ls(p, C1 + '.broken') === BAD);
      await gotoHash(p, '#/me');
      ok('F4-' + name + ' 设置页仍有重开入口', await bootRow(p));
      await p.evaluate(() => { const r = document.querySelector('[data-action="boot-report"]'); if (r) r.click(); });
      await p.waitForTimeout(300);
      ok('F5-' + name + ' 重开还是那一处', await hasReport(p) && (await rows(p)).length === 1);
      ok('F6-' + name + ' 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  }

  console.log('\n[七] 完整备份把留底一并带走，正常导出一个数不多');
  {
    const { ctx, p, errs } = await scene(browser, { bad1: BAD, hash: '#/reader/L1/1' });
    await closeDone(p);
    await gotoHash(p, '#/me');
    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 12000 }),
      p.click('[data-action="export-backup"]')
    ]);
    await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
    const f = await dl.path();
    let obj = null;
    try { obj = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {}
    ok('G1 备份是合法 JSON', !!obj && obj.app === 'mojuan');
    ok('G2 brokenCopies 带上正文留底且逐字一致', !!obj && obj.brokenCopies
      && obj.brokenCopies[C1 + '.broken'] === BAD, obj ? JSON.stringify(Object.keys(obj)) : 'no obj');
    ok('G3 导出回执点明带走几份留底', /另带走 1 份读坏留底/.test(await p.evaluate(() => {
      const r = document.getElementById('backupExport');
      return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
    })));
    ok('G4 原键仍没动', await ls(p, C1) === BAD);
    ok('G5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();

    const clean = await scene(browser, { hash: '#/me' });
    const [dl2] = await Promise.all([
      clean.p.waitForEvent('download', { timeout: 12000 }),
      clean.p.click('[data-action="export-backup"]')
    ]);
    const f2 = await dl2.path();
    let obj2 = null;
    try { obj2 = JSON.parse(fs.readFileSync(f2, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {}
    ok('G6 正常导出不多这个字段', !!obj2 && !('brokenCopies' in obj2));
    ok('G7 回执不摆留底那行', !/另带走/.test(await clean.p.evaluate(() => {
      const r = document.getElementById('backupExport');
      return r ? r.textContent : '';
    })));
    ok('G8 无页面报错', clean.errs.length === 0, clean.errs.join(' | '));
    await clean.ctx.close();
  }

  console.log('\n[八] 360 与夜墨：卡片不裁、按钮读得清');
  {
    const narrow = await scene(browser, { bad1: BAD, width: 360, height: 760 });
    const box = await narrow.p.evaluate(() => {
      const c = document.querySelector('#importReport .sh-card');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, h: innerHeight, sw: c.scrollWidth, cw: c.clientWidth };
    });
    ok('H1 卡片完整在屏内', !!box && box.top >= -1 && box.bottom <= box.h + 1, JSON.stringify(box));
    ok('H2 卡片内不横向溢出', !!box && box.sw <= box.cw + 1, JSON.stringify(box));
    const labels = await narrow.p.evaluate(() => Array.from(
      document.querySelectorAll('#importReport .bk-acts .btn')).map((b) => ({
        t: b.textContent.trim(), w: b.scrollWidth, cw: b.clientWidth
      })));
    ok('H3 两个按钮都在且不裁字', labels.length === 2 && labels.every((x) => x.w <= x.cw + 1),
      JSON.stringify(labels));
    ok('H4 清单两组标题都不溢出', await narrow.p.evaluate(() => Array.from(
      document.querySelectorAll('#importReport .bk-group h4')).every((h) => h.scrollWidth <= h.clientWidth + 1)));
    ok('H5 无页面报错', narrow.errs.length === 0, narrow.errs.join(' | '));
    await narrow.ctx.close();

    const night = await scene(browser, { bad1: BAD, night: true });
    ok('H6 夜墨下照样摆回执', await isBoot(night.p));
    const c = await night.p.evaluate(() => {
      const card = document.querySelector('#importReport .sh-card');
      const ghost = document.querySelector('#importReport .bk-acts .btn-ghost');
      const g = (x) => x ? getComputedStyle(x) : null;
      const a = g(card), b = g(ghost);
      return {
        bg: a ? a.backgroundColor : '', ghost: b ? b.color : '',
        theme: document.body.dataset.theme
      };
    });
    ok('H7 夜墨已生效', c.theme === 'night', c.theme);
    ok('H8 卡片与次按钮都有可读颜色', /rgb|color\(/.test(c.bg) && /rgb|color\(/.test(c.ghost),
      JSON.stringify(c));
    await closeDone(night.p);
    await gotoHash(night.p, '#/me');
    const entryColor = await night.p.evaluate(() => {
      const e = document.querySelector('.boot-warn-row .st');
      return e ? getComputedStyle(e).color : '';
    });
    ok('H9 常驻入口有提亮色', /rgb|color\(/.test(entryColor), entryColor);
    ok('H10 无页面报错', night.errs.length === 0, night.errs.join(' | '));
    await night.ctx.close();
  }

  console.log('\n合计：' + pass + ' 通过，' + fail + ' 失败');
  await browser.close();
  if (fail) process.exit(1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
