/* 墨卷 · 「清空全部数据」与读坏留底说真话（v226）
   旧口径下清空把 .broken 留底算进「本机存的正文」、不提这批唯一原文会永久消失；
   清完 bootBroken 会话账、启动回执与写回锁还留着，清单照说「本机副本 N 处、
   可下载」，没留底时甚至继续拦存档。这里盯：对账分账与警示、取消三路零写入、
   确认后原键与副本全清且解锁、锁写回场景的解锁、已下载后不误报、360 / 夜墨。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));

const KEY = 'mojuan.state.v1';
const COVERS = 'mojuan.covers.v1';
const SRC = 'mojuan.sources.custom';
const TOC = 'mojuan.toc.v1';
const CONTENT = 'mojuan.content.L2';
const BAD_SRC = '["MJ.sources.register({ id: \\"half\\"';
const BAD_TOC = '{"hongloumeng":{"titles":["第一回"';
const BAD_CONTENT = '{"title":"L2","chapters":[{"title":"一","paras":["乙卷正文"';
const BAD_STATE = '{"v":5,"shelf":["bk1","bk2"],"progress":{"bk1":{"ch":7}}';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const LOCAL = {
  v: 5, shelf: ['L2'], lastRead: 'L2', localBooks: [
    { id: 'L2', local: true, title: '乙卷', author: '乙', desc: '本机导入', chapters: ['一'],
      tags: ['本地导入', 'TXT'], addedAt: 1 }
  ],
  progress: {}, listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {},
  covers: {}, bookTags: {}, pinned: [], lists: [], subscriptions: [], subRead: {}, history: [],
  readLog: {}, listenLog: {}, listenBooks: {}, readEvents: [],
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
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (window.__breakCopy && String(k).endsWith('.broken')) {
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
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: 940 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [], dialogs = [], downloads = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  p.on('download', (d) => { downloads.push(d.suggestedFilename()); d.cancel().catch(() => {}); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night', paper: 'night' });
  const raw = Object.assign({}, o.raw || {});
  if (!o.noState) raw[KEY] = JSON.stringify(st);
  await p.addInitScript(seedFn, raw);
  await p.addInitScript(FAULTS);
  if (o.breakCopy) await p.addInitScript(() => { window.__breakCopy = true; });
  if (o.noIDB) await p.addInitScript(() => {
    if (typeof IDBFactory !== 'undefined') IDBFactory.prototype.open = function () { throw new Error('no idb'); };
  });
  await p.goto(FILE + (o.hash || '#/me'), { waitUntil: 'load' });
  await p.waitForSelector('#view', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(480);
  return { ctx, p, errs, dialogs, downloads };
}

const snapLS = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
  return o;
});
const sameLS = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ls = (p, k) => p.evaluate((x) => localStorage.getItem(x), k);
const toasts = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const DLG = '#dangerReview';
const GO = DLG + ' .bk-acts [data-action="danger-go"]';
const CANCEL = DLG + ' .bk-acts [data-action="danger-cancel"]';
const waitBox = (p) => p.waitForSelector(GO, { timeout: 8000 });
const box = (p) => p.evaluate(() => {
  const d = document.getElementById('dangerReview');
  if (!d) return null;
  return {
    title: (d.querySelector('.bk-title b') || {}).textContent || '',
    badge: (d.querySelector('.bk-title em') || {}).textContent || '',
    warn: (d.querySelector('.bk-warn') || {}).textContent || '',
    meta: (d.querySelector('.bk-meta') || {}).textContent || '',
    note: (d.querySelector('.bk-note') || {}).textContent || '',
    rows: Array.from(d.querySelectorAll('.bk-row')).map((r) => ({
      label: r.querySelector('span').textContent, n: r.querySelector('b').textContent,
      tone: r.className.replace('bk-row', '').trim()
    }))
  };
});
const rowOf = (b, label) => b && (b.rows.find((r) => r.label === label) || {}).n;
const bootRow = (p) => p.evaluate(() => !!document.querySelector('.boot-warn-row'));
const hasBootReport = (p) => p.evaluate(() => !!document.querySelector('#importReport .is-boot'));
const closeBootReport = async (p) => {
  await p.click('#importReport .bk-acts [data-action="import-done"]');
  await p.waitForTimeout(330);
};
const clickReset = async (p) => {
  if (await p.evaluate(() => !!document.getElementById('dangerReview'))) {
    await p.click(CANCEL);
    await p.waitForSelector('#dangerReview', { state: 'detached', timeout: 6000 });
  }
  await p.evaluate(() => { if (location.hash !== '#/me') location.hash = '#/me'; });
  await p.waitForSelector('[data-action="reset-data"]', { timeout: 6000 });
  await p.click('[data-action="reset-data"]');
  await waitBox(p);
};
const clickTheme = async (p) => {
  await p.click('[data-action="toggle-theme"]');
  await p.waitForTimeout(220);
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  try {
    console.log('\n[一] 正常清空：无读坏时一行不多说');
    {
      const { ctx, p, errs } = await scene(browser, { raw: { [COVERS]: '{"L2":{"c1":"#345"}}', [SRC]: '[{"id":"x"}]' } });
      await clickReset(p);
      const b = await box(p);
      ok('A1 警示框不提读坏留底', !/读坏的数据|原文留底/.test(b.warn), b.warn);
      ok('A2 清单不摆读坏原文留底行', rowOf(b, '读坏原文留底') === undefined, JSON.stringify(b.rows));
      ok('A3 本机存的正文仍是 0', rowOf(b, '本机存的正文') === undefined);
      await p.click(GO);
      await p.waitForTimeout(480);
      ok('A4 toast 仍是原来的「已恢复初始状态」', /已恢复初始状态$/.test((await toasts(p)).split(' | ').pop()), await toasts(p));
      ok('A5 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[二] 读坏留底存在：对账分账、警示、取消三路零写入、确认清干净且解锁');
    {
      const raw = { [SRC]: BAD_SRC, [TOC]: BAD_TOC, [CONTENT]: BAD_CONTENT };
      const { ctx, p, errs, dialogs } = await scene(browser, { raw, noIDB: true, hash: '#/reader/L2/1' });
      ok('B1 启动回执列出三处读坏', await hasBootReport(p)
        && /读不出来 <b>3<\/b> 处/.test(await p.evaluate(() => document.querySelector('#importReport .bk-meta').innerHTML)));
      ok('B2 三份 .broken 副本都留成了', (await ls(p, SRC + '.broken')) === BAD_SRC
        && (await ls(p, TOC + '.broken')) === BAD_TOC && (await ls(p, CONTENT + '.broken')) === BAD_CONTENT);
      const before = await snapLS(p);
      await closeBootReport(p);
      await clickReset(p);
      const b = await box(p);
      ok('B3 抬头与不可撤销口径没变', /清空全部数据 · 先看一眼/.test(b.title) && /不可撤销/.test(b.badge));
      ok('B4 读坏留底单独计数，与账上三份同源', rowOf(b, '读坏原文留底') === '−3', JSON.stringify(b.rows));
      ok('B5 留底行朱砂标出', (b.rows.find((r) => r.label === '读坏原文留底') || {}).tone === 'is-cinnabar');
      ok('B6 本机存的正文不含 .broken 副本', rowOf(b, '本机存的正文') === '−1', JSON.stringify(b.rows));
      const realN = await p.evaluate(() => {
        let n = 0;
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && (k === 'mojuan.state.v1' || k.indexOf('mojuan.') === 0)) n++;
        }
        return n;
      });
      ok('B7 要清掉的存储键仍含留底副本', rowOf(b, '要清掉的存储键') === '−' + realN, rowOf(b, '要清掉的存储键') + ' vs ' + realN);
      ok('B8 警示点名 3 处没下载收好与 3 份留底', /3 处读坏的数据没下载收好/.test(b.warn)
        && /其中 3 份原文留底/.test(b.warn), b.warn);
      ok('B9 警示明说永久抹掉、找不回也下载不了', /永久抹掉/.test(b.warn)
        && /既找不回也下载不了/.test(b.warn), b.warn);
      ok('B10 给出先下载原始内容的办法', /点「本机数据读不出来」下载原始内容收好，再清空/.test(b.warn), b.warn);
      ok('B11 打开对账单零写入', sameLS(before, await snapLS(p)));

      const ways = [
        ['按钮', async () => { await p.click(CANCEL); }],
        ['Esc', async () => { await p.keyboard.press('Escape'); }],
        ['遮罩', async () => { await p.evaluate(() => document.querySelector('#dangerReview .sh-backdrop').click()); }]
      ];
      for (const [name, fn] of ways) {
        await clickReset(p);
        await fn();
        await p.waitForSelector('#dangerReview', { state: 'detached', timeout: 6000 });
        ok('B12-' + name + ' 收起且逐键零写入',
          await p.evaluate(() => !document.getElementById('dangerReview')) && sameLS(before, await snapLS(p)));
        ok('B13-' + name + ' 常驻入口与留底都还在', await bootRow(p)
          && (await ls(p, CONTENT + '.broken')) === BAD_CONTENT);
      }

      await clickReset(p);
      await p.click(GO);
      await p.waitForTimeout(560);
      const after = await snapLS(p);
      ok('B14 确认后只剩重建的名册', Object.keys(after).length === 1 && !!after[KEY], JSON.stringify(Object.keys(after)));
      ok('B15 三个坏原键与三份留底全清', !after[SRC] && !after[TOC] && !after[CONTENT]
        && !after[SRC + '.broken'] && !after[TOC + '.broken'] && !after[CONTENT + '.broken']);
      ok('B16 启动回执一并收起', !await hasBootReport(p));
      await p.evaluate(() => { location.hash = '#/me'; });
      await p.waitForTimeout(260);
      ok('B17 墨斋不再挂着读坏常驻入口', !await bootRow(p));
      ok('B18 toast 点明留底也一并清掉', /已恢复初始状态；读坏的本机数据与留底也一并清掉/.test(await toasts(p)), await toasts(p));
      await clickTheme(p);
      let st = null;
      try { st = JSON.parse(await ls(p, KEY)); } catch (e) {}
      ok('B19 清空后存档不再被旧锁拦住', !!st && st.settings && st.settings.theme === 'night'
        && !/读坏的本机数据还没留底/.test(await toasts(p)), await toasts(p));
      ok('B20 无原生弹窗与页面报错', dialogs.length === 0 && errs.length === 0, dialogs.join(' | ') + ' ' + errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[三] 副本没留成（锁写回）：对账单分岔、确认即解锁');
    {
      const { ctx, p, errs } = await scene(browser, { noState: true, raw: { [KEY]: BAD_STATE }, breakCopy: true });
      ok('C1 锁住时回执说没副本', await hasBootReport(p)
        && /没副本/.test(await p.evaluate(() => document.querySelector('#importReport .bk-row').textContent)));
      await closeBootReport(p);
      await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await p.waitForTimeout(200);
      ok('C2 清空前存档确实被旧锁拦住', /读坏的本机数据还没留底/.test(await toasts(p)), await toasts(p));
      ok('C3 坏原键一点没动', (await ls(p, KEY)) === BAD_STATE);
      await clickReset(p);
      const b = await box(p);
      ok('C4 警示说副本没能留在磁盘上', /副本没能留在磁盘上/.test(b.warn), b.warn);
      ok('C5 不虚报「读坏原文留底」份数', rowOf(b, '读坏原文留底') === undefined, JSON.stringify(b.rows));
      await p.click(GO);
      await p.waitForTimeout(520);
      ok('C6 坏原键换掉、副本键也没生成', (await ls(p, KEY)) !== BAD_STATE && (await ls(p, KEY + '.broken')) === null);
      await clickTheme(p);
      let st = null;
      try { st = JSON.parse(await ls(p, KEY)); } catch (e) {}
      ok('C7 清空后写回锁真的解开了', !!st && st.settings && st.settings.theme === 'night'
        && !/读坏的本机数据还没留底/.test((await toasts(p)).split(' | ').pop()), await toasts(p));
      ok('C8 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[四] 已下载原始内容后清空：不误报「没下载收好」');
    {
      const { ctx, p, errs, downloads } = await scene(browser, { raw: { [SRC]: BAD_SRC } });
      await p.click('#importReport [data-action="boot-download"]');
      await p.waitForTimeout(320);
      ok('D1 原始内容已交给下载', downloads.length === 1 && /^墨卷-读坏的本机数据-/.test(downloads[0]), downloads.join(','));
      await closeBootReport(p);
      await clickReset(p);
      const b = await box(p);
      ok('D2 留底行数照旧报 1', rowOf(b, '读坏原文留底') === '−1', JSON.stringify(b.rows));
      ok('D3 不误说「没下载收好」', !/没下载收好/.test(b.warn), b.warn);
      await p.click(GO);
      await p.waitForTimeout(480);
      ok('D4 清空后仍无写入锁', (await ls(p, SRC)) === null && (await ls(p, SRC + '.broken')) === null);
      ok('D5 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[五] 版式：360 窄屏 / 夜墨');
    {
      const raw = { [SRC]: BAD_SRC, [TOC]: BAD_TOC };
      const { ctx, p, errs } = await scene(browser, { raw, width: 360, height: 780 });
      await closeBootReport(p);
      await clickReset(p);
      await p.waitForTimeout(320);
      const geom = await p.evaluate(() => {
        const c = document.querySelector('#dangerReview .sh-card');
        const r = c.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
          h: innerHeight, w: innerWidth, sw: c.scrollWidth, cw: c.clientWidth };
      });
      ok('E1 360 卡片完整在屏内且不横溢', geom.top >= -1 && geom.bottom <= geom.h + 1
        && geom.left >= -1 && geom.right <= geom.w + 1 && geom.sw <= geom.cw + 1, JSON.stringify(geom));
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v226_360.png'), fullPage: false });
      ok('E2 留底行与警示都在', /读坏原文留底/.test(await p.evaluate(() => document.getElementById('dangerReview').textContent)));
      ok('E3 360 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const raw = { [SRC]: BAD_SRC, [TOC]: BAD_TOC };
      const { ctx, p, errs } = await scene(browser, { raw, night: true });
      await closeBootReport(p);
      await clickReset(p);
      await p.waitForTimeout(320);
      const c = await p.evaluate(() => {
        const card = document.querySelector('#dangerReview .sh-card');
        const warn = document.querySelector('#dangerReview .bk-warn');
        const row = document.querySelector('#dangerReview .bk-row.is-cinnabar');
        return { bg: getComputedStyle(card).backgroundColor,
          warnBg: getComputedStyle(warn).backgroundColor, warnColor: getComputedStyle(warn).color,
          rowColor: row ? getComputedStyle(row).color : '' };
      });
      ok('E4 夜墨下警示框有底色且文字可读', c.warnBg !== 'rgba(0, 0, 0, 0)' && c.warnColor !== c.bg, JSON.stringify(c));
      await p.waitForTimeout(320);
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v226_night.png'), fullPage: false });
      ok('E5 夜墨无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log('\n合计：通过 ' + pass + '，失败 ' + fail);
  if (fail) process.exitCode = 1;
})();
