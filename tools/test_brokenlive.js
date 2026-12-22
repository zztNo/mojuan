/* 墨卷 · 读坏清单合成一处 + 目录缓存留底（v225）
   两处收口：① 启动回执开着时又读坏一处正文 / 音色，清单原来停在刚打开那一刻，
   只能关掉再从墨斋常驻入口重开；现在当场补进同一张清单，保留焦点与滚动。
   ② js/source-wikisource.js 的 tocStore() 一句 catch → {}，目录缓存读坏既不留底
   也不挡写回，下次取目录就把唯一一份原文盖掉；现在接进 v221 那本读坏账与写回锁，
   另存 .broken、原键不动、不自动弹回执（可重建），常驻清单按「目录缓存」分岔说。 */
const fs = require('fs');
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const KEY = 'mojuan.state.v1';
const C1 = 'mojuan.content.L1';
const C2 = 'mojuan.content.L2';
const TOC = 'mojuan.toc.v1';
const SRC = 'mojuan.sources.custom';
const VOICE = 'mojuan.voice.v1';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const GOOD1 = JSON.stringify({ title: 'L1', chapters: [{ title: '一', paras: ['L1 正文'] }] });
const GOOD2 = JSON.stringify({ title: 'L2', chapters: [{ title: '一', paras: ['L2 正文'] }] });
const BAD1 = '{"title":"L1","chapters":[{"title":"一","paras":["没写完的正文';
const BAD2 = '{"title":"L2","chapters":[{"title":"一","paras":["另一份没写完';
const BAD_SRC = '{"custom":[{"id":"broken';
const BAD_VOICE = '{"provider":"azure","azure":{"key":"sk-lost-';
const BAD_TOC = '{"hongloumeng":{"t":1760000000000,';
const GOOD_TOC = JSON.stringify({ hongloumeng: { t: Date.now(), titles: ['第一回', '第二回'], pages: ['第一回', '第二回'] } });
const GOOD_VOICE = JSON.stringify({ provider: 'local' });

const STATE = {
  v: 5, shelf: [], lastRead: '',
  localBooks: [
    { id: 'L1', local: true, title: '甲卷', chapters: ['一'], addedAt: 1 },
    { id: 'L2', local: true, title: '乙卷', chapters: ['一'], addedAt: 2 }
  ],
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
const FAULTS = () => {
  /* 单文件离线版主路径：没有 IndexedDB，正文走 localStorage 降级读 */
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
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  p.on('download', (d) => { downloads.push(d); });
  const raw = Object.assign({
    [KEY]: JSON.stringify(o.state || STATE), [C1]: GOOD1, [C2]: GOOD2, [VOICE]: GOOD_VOICE
  }, o.raw || {});
  if (o.initFlags) await p.addInitScript((f) => { Object.keys(f).forEach((k) => { window[k] = f[k]; }); }, o.initFlags);
  await p.addInitScript(FAULTS);
  await p.addInitScript(seedFn, raw);
  await p.goto(FILE + (o.hash || '#/me'), { waitUntil: 'load' });
  await p.waitForTimeout(520);
  return { ctx, p, errs, downloads, dialogs };
}

const ls = (p, k) => p.evaluate((x) => localStorage.getItem(x), k);
const report = (p) => p.evaluate(() => {
  const r = document.getElementById('importReport');
  if (!r) return null;
  const q = (s) => (r.querySelector(s) || {}).textContent || '';
  return {
    meta: q('.bk-meta').replace(/\s+/g, ' ').trim(),
    warn: q('.bk-warn').replace(/\s+/g, ' ').trim(),
    note: q('.bk-note').replace(/\s+/g, ' ').trim(),
    groups: Array.from(r.querySelectorAll('.bk-group h4')).map((x) => x.textContent.trim()),
    rows: Array.from(r.querySelectorAll('.bk-row')).map((x) => ({ key: x.dataset.key || '', text: x.textContent.replace(/\s+/g, ' ').trim() })),
    acts: Array.from(r.querySelectorAll('.bk-acts button')).map((b) => b.textContent.trim()),
    scrollTop: (r.querySelector('.bk-body') || {}).scrollTop || 0,
    focusAct: document.activeElement && document.activeElement.dataset && document.activeElement.dataset.action
  };
});
const blobs = (p) => p.evaluate(async () => await Promise.all((window.__mjBlobs || []).map((b) => b.text())));
const toasts = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const clickAct = (p, act) => p.evaluate((a) => {
  const b = document.querySelector('#importReport [data-action="' + a + '"]');
  if (b) b.click();
}, act);
const gotoHash = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(460); };

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 启动回执开着时新读坏正文：当场补进同一张清单');
  {
    const { ctx, p, errs, downloads, dialogs } = await scene(browser, { raw: { [SRC]: BAD_SRC } });
    const r0 = await report(p);
    ok('A1 启动回执摆出、报 1 处配置', !!r0 && /读不出来 <b>1<\/b> 处/.test(await p.evaluate(() => document.querySelector('#importReport .bk-meta').innerHTML)), r0 && r0.meta);
    ok('A2 清单只有自定义书源那一项', r0.rows.length === 1 && r0.rows[0].key === SRC, JSON.stringify(r0.rows));
    /* 焦点落在「知道了」，把清单区滚一下，验证重绘不丢焦点与滚动 */
    await p.evaluate(() => {
      const b = document.querySelector('#importReport .bk-body');
      if (b) b.scrollTop = 12;
      const act = document.querySelector('#importReport .bk-acts [data-action="import-done"]');
      if (act) act.focus({ preventScroll: true });
    });
    const beforeFocus = await p.evaluate(() => document.activeElement && document.activeElement.dataset.action);
    await ls(p, C2).then((v) => ok('A3 乙卷正文原本是好的', v === GOOD2));
    await p.evaluate((v) => localStorage.setItem('mojuan.content.L2', v), BAD2);
    await gotoHash(p, '#/reader/L2/1');
    const r1 = await report(p);
    ok('A4 回执没被换掉，仍是同一张', await p.evaluate(() => !!document.querySelector('#importReport .is-boot')));
    ok('A5 抬头数字从 1 处变成 2 处', /读不出来 <b>2<\/b> 处/.test(await p.evaluate(() => document.querySelector('#importReport .bk-meta').innerHTML)), r1.meta);
    ok('A6 清单当场补进乙卷正文', r1.rows.length === 2 && r1.rows.some((x) => x.key === C2 && /乙卷.*正文/.test(x.text)), JSON.stringify(r1.rows));
    ok('A7 读不出来的键列表也跟着更新', /mojuan\.content\.L2/.test(r1.note) && /mojuan\.sources\.custom/.test(r1.note), r1.note);
    ok('A8 警示框按正文+配置分岔，不误说空名册', /有 1 卷正文读不出来/.test(r1.warn)
      && /有 1 项配置读不出来/.test(r1.warn) && !/这次打开用的是空名册|内容已丢失/.test(r1.warn), r1.warn);
    ok('A9 原键一处没动', await ls(p, C2) === BAD2);
    ok('A10 坏串另存了 .broken 副本', await ls(p, C2 + '.broken') === BAD2);
    ok('A11 焦点仍在「知道了」', beforeFocus === 'import-done' && r1.focusAct === 'import-done', String(r1.focusAct));
    ok('A12 下载原始内容包含新增那处原文', await (async () => {
      await clickAct(p, 'boot-download');
      await p.waitForTimeout(260);
      const files = await blobs(p);
      const j = files.length && JSON.parse(files[0]);
      return !!(j && j.kind === 'broken-config' && j.files.some((x) => x.key === C2 && x.text === BAD2)
        && j.files.some((x) => x.key === SRC && x.text === BAD_SRC));
    })());
    ok('A13 无页面报错 / 无原生 dialog', errs.length === 0 && dialogs.length === 0, errs.join(' | ') + dialogs.join('|'));
    ok('A14 有下载事件', downloads.length > 0, String(downloads.length));
    await ctx.close();
  }

  console.log('\n[二] 启动回执开着时新读坏音色配置：宿主注入也接上刷新');
  {
    const { ctx, p, errs } = await scene(browser, { raw: { [SRC]: BAD_SRC } });
    const r0 = await report(p);
    ok('B1 起初只有 1 处', r0.rows.length === 1, JSON.stringify(r0.rows));
    await p.evaluate((v) => localStorage.setItem('mojuan.voice.v1', v), BAD_VOICE);
    await p.evaluate(() => { window.MJ.voice.getConfig(); });
    await p.waitForTimeout(180);
    const r1 = await report(p);
    ok('B2 音色读坏当场补进清单', r1.rows.length === 2 && r1.rows.some((x) => x.key === VOICE), JSON.stringify(r1.rows));
    ok('B3 抬头数字变成 2 处', /读不出来 <b>2<\/b> 处/.test(await p.evaluate(() => document.querySelector('#importReport .bk-meta').innerHTML)), r1.meta);
    ok('B4 按单项配置分岔，不误说空名册', /有 2 项配置读不出来/.test(r1.warn) && !/这次打开用的是空名册/.test(r1.warn), r1.warn);
    ok('B5 点名音色配置', /音色配置/.test(r1.warn) && /书源代码/.test(r1.warn), r1.warn);
    ok('B6 音色原键零改动、副本逐字一致', await ls(p, VOICE) === BAD_VOICE && await ls(p, VOICE + '.broken') === BAD_VOICE);
    ok('B7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 回执关掉后再读坏：照旧重新摆出，清单合在一起');
  {
    const { ctx, p, errs } = await scene(browser, { raw: { [SRC]: BAD_SRC } });
    await clickAct(p, 'import-done');
    await p.waitForTimeout(340);
    ok('C1 回执已关', await p.evaluate(() => !document.getElementById('importReport')));
    await p.evaluate((v) => localStorage.setItem('mojuan.content.L1', v), BAD1);
    await gotoHash(p, '#/reader/L1/1');
    const r1 = await report(p);
    ok('C2 新读坏重新摆出回执', !!r1 && await p.evaluate(() => !!document.querySelector('#importReport .is-boot')));
    ok('C3 同一本账合在一起：两处都在', r1.rows.length === 2 && r1.rows.some((x) => x.key === C1) && r1.rows.some((x) => x.key === SRC), JSON.stringify(r1.rows));
    ok('C4 原键零改动', await ls(p, C1) === BAD1 && await ls(p, C1 + '.broken') === BAD1);
    ok('C5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 目录缓存读坏：留底、原键不动、不自动弹、常驻清单分岔说');
  {
    const { ctx, p, errs } = await scene(browser, { raw: { [TOC]: BAD_TOC } });
    ok('D1 不自动摆回执（可重建，不打扰）', await p.evaluate(() => !document.getElementById('importReport')));
    ok('D2 原键一处没动', await ls(p, TOC) === BAD_TOC);
    ok('D3 另存 .broken 副本逐字一致', await ls(p, TOC + '.broken') === BAD_TOC);
    ok('D4 墨斋出现常驻入口', await p.evaluate(() => !!document.querySelector('.boot-warn-row')));
    await p.evaluate(() => { const b = document.querySelector('[data-action="boot-report"]'); if (b) b.click(); });
    await p.waitForTimeout(220);
    const r = await report(p);
    ok('D5 常驻入口能摆出清单', !!r && r.rows.length === 1 && r.rows[0].key === TOC, JSON.stringify(r && r.rows));
    ok('D6 清单分组按「目录缓存」', r.groups.indexOf('读不出来的目录缓存') >= 0, JSON.stringify(r.groups));
    ok('D7 说只影响加载速度、联网会重取', /只影响在线书库目录的加载速度/.test(r.warn) && /联网会重新取/.test(r.warn), r.warn);
    ok('D8 说这不丢书、不用重新导入整卷', /这不丢书，也不用重新导入整卷/.test(r.warn), r.warn);
    ok('D9 不误说「空名册」「别拿它换机」「备份恢复」',
      !/空名册|别拿它换机|用「墨斋 · 卷档管理」的备份恢复/.test(r.warn + r.note), r.warn + r.note);
    ok('D10 提示目录缓存联网会重新取、不用恢复备份', /目录缓存联网会重新取，不用恢复备份/.test(r.note), r.note);
    ok('D11 下载原始内容带走这份留底', await (async () => {
      await clickAct(p, 'boot-download');
      await p.waitForTimeout(240);
      const files = await blobs(p);
      const j = files.length && JSON.parse(files[0]);
      return !!(j && j.files.some((x) => x.key === TOC && x.text === BAD_TOC));
    })());
    await clickAct(p, 'import-done');
    await p.waitForTimeout(320);
    await gotoHash(p, '#/me');
    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 12000 }),
      p.click('[data-action="export-backup"]')
    ]);
    await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
    let obj = null;
    try { obj = JSON.parse(fs.readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, '')); } catch (e) {}
    ok('D12 完整备份也带走这份目录缓存留底', !!obj && obj.brokenCopies
      && obj.brokenCopies[TOC + '.broken'] === BAD_TOC, obj ? JSON.stringify(Object.keys(obj)) : 'no obj');
    ok('D13 导出回执点明带走 1 份读坏留底', /另带走 1 份读坏留底/.test(await p.evaluate(() => {
      const r = document.getElementById('backupExport');
      return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
    })));
    ok('D14 原键仍没动', await ls(p, TOC) === BAD_TOC);
    ok('D15 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 目录缓存副本留不成：锁写回、下载解锁、正常路径零打扰');
  {
    const { ctx, p, errs } = await scene(browser, {
      raw: { [TOC]: BAD_TOC }, initFlags: { __breakCopy: true }
    });
    ok('E1 副本没留成，清单写明「没副本」', await (async () => {
      await p.evaluate(() => { const b = document.querySelector('[data-action="boot-report"]'); if (b) b.click(); });
      await p.waitForTimeout(220);
      const r = await report(p);
      return r && /没副本/.test(r.rows[0].text);
    })());
    await clickAct(p, 'import-done');
    await p.waitForTimeout(320);
    await p.evaluate(() => { window.MJ.wikisource.save('hongloumeng', [{ title: '第一回', page: '第一回' }, { title: '第二回', page: '第二回' }]); });
    ok('E2 原键仍锁着，没被新目录盖掉', await ls(p, TOC) === BAD_TOC);
    ok('E3 提示读坏的本机数据还没留底', /读坏的本机数据还没留底/.test(await toasts(p)), await toasts(p));
    await p.evaluate(() => { const b = document.querySelector('[data-action="boot-report"]'); if (b) b.click(); });
    await p.waitForTimeout(220);
    await clickAct(p, 'boot-download');
    await p.waitForTimeout(260);
    await clickAct(p, 'import-done');
    await p.waitForTimeout(320);
    await p.evaluate(() => { window.MJ.wikisource.save('hongloumeng', [{ title: '第一回', page: '第一回' }, { title: '第二回', page: '第二回' }]); });
    ok('E4 下载解锁后能写回新目录', await (async () => {
      const t = await ls(p, TOC);
      try { const o = JSON.parse(t); return o.hongloumeng && o.hongloumeng.titles.join(',') === '第一回,第二回' && o.hongloumeng.pages.join(',') === '第一回,第二回'; }
      catch (e) { return false; }
    })());
    ok('E5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { raw: { [TOC]: GOOD_TOC } });
    await p.waitForTimeout(240);
    ok('E6 目录缓存是好的：不摆回执、不留副本、常驻入口不亮',
      await p.evaluate(() => !document.getElementById('importReport') && !document.querySelector('.boot-warn-row'))
      && await ls(p, TOC + '.broken') === null);
    await p.evaluate(() => { window.MJ.wikisource.save('hongloumeng', [{ title: '第一回', page: '第一回' }, { title: '第二回', page: '第二回' }]); });
    ok('E7 正常路径照常写回、不打扰', await p.evaluate(() => /第一回/.test(localStorage.getItem('mojuan.toc.v1') || ''))
      && await p.evaluate(() => !document.getElementById('importReport')));
    ok('E8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[六] 回执开着时补进新读坏：360 窄屏与夜墨可读');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360, raw: { [SRC]: BAD_SRC } });
    await p.evaluate((v) => localStorage.setItem('mojuan.content.L2', v), BAD2);
    await gotoHash(p, '#/reader/L2/1');
    await p.waitForTimeout(320);
    const box = await p.evaluate(() => {
      const card = document.querySelector('#importReport .sh-card').getBoundingClientRect();
      const acts = document.querySelector('#importReport .bk-acts').getBoundingClientRect();
      const body = document.querySelector('#importReport .bk-body');
      return { left: card.left, right: card.right, top: card.top, bottom: card.bottom,
        actsBottom: acts.bottom, scroll: body.scrollHeight > body.clientHeight,
        overflowY: getComputedStyle(body).overflowY };
    });
    ok('F1 360 卡片整张在屏内', box.left >= 0 && box.right <= 360 && box.top >= 0 && box.bottom <= 900, JSON.stringify(box));
    ok('F2 按钮区留在屏内，超出时卡片内部滚动', box.actsBottom <= 900 && (!box.scroll || box.overflowY === 'auto'), JSON.stringify(box));
    const r = await report(p);
    ok('F3 两处都在清单里', r.rows.length === 2, JSON.stringify(r.rows));
    ok('F4 360 无页面报错', errs.length === 0, errs.join(' | '));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v225_360.png'), fullPage: false });
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, {
      state: Object.assign({}, STATE, { settings: Object.assign({}, STATE.settings, { theme: 'night' }) }),
      raw: { [SRC]: BAD_SRC, [TOC]: BAD_TOC }
    });
    await p.evaluate(() => { const b = document.querySelector('[data-action="boot-report"]'); if (b) b.click(); });
    await p.waitForTimeout(320);
    const c = await p.evaluate(() => {
      const warn = document.querySelector('#importReport .bk-warn');
      return { theme: document.body.dataset.theme, bg: getComputedStyle(warn).backgroundColor,
        bold: getComputedStyle(warn.querySelector('b')).color,
        ink: getComputedStyle(document.querySelector('#importReport .bk-note')).color };
    });
    ok('F5 夜墨下警示框有底色、文字可读', c.theme === 'night' && c.bg !== 'rgba(0, 0, 0, 0)' && c.bold !== c.ink, JSON.stringify(c));
    ok('F6 夜墨无页面报错', errs.length === 0, errs.join(' | '));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v225_night.png'), fullPage: false });
    await ctx.close();
  }

  await browser.close();
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
