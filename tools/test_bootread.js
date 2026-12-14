/* 墨卷 · 读坏本机配置先留底、说真话（v221）
   v216–v220 把「写不下」全改成说真话，可读侧还是 catch 里一句「忽略」：
   load() 解析 mojuan.state.v1 失败就按 {} 启动，界面像数据全没了；更糟的是启动
   迁移 migrateLibrary() 无条件把 {} 写回原键，用户连原始内容都救不回来。这里盯：
   坏串留底、启动不写回、只在真出事时摆回执、副本留不成时暂锁运行期写回、
   下载后解锁、回执三路关闭零副作用、设置页常驻重开入口、360 / 夜墨。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));

const K = {
  state: 'mojuan.state.v1',
  covers: 'mojuan.covers.v1',
  src: 'mojuan.sources.custom',
  off: 'mojuan.sources.off'
};
/* 四个不同的截断串：留底副本必须逐字对得上，不能拿一份去糊弄四处 */
const BAD = {
  [K.state]: '{"v":5,"shelf":["bk1","bk2"],"progress":{"bk1":{"ch":7}},"settings":{"theme":"day"}',
  [K.covers]: '{"bk1":{"image":"data:image/png;base64,iVBORw0KGgoAAA',
  [K.src]: '["MJ.sources.register({ id: \\"half\\", name: \\"半截源\\"',
  [K.off]: '["src-a","src-b"'
};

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

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
/* 故障注入：只让 .broken 副本写不下；顺手记下每一次 Blob，用来验下载内容 */
const FAULTS = () => {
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
  p.on('download', (d) => { downloads.push(d.suggestedFilename()); d.cancel().catch(() => {}); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night' });
  const raw = Object.assign({ [K.state]: JSON.stringify(st) }, o.bad || {});
  await p.addInitScript(seedFn, raw);
  await p.addInitScript(FAULTS);
  if (o.breakCopy) await p.addInitScript(() => { window.__breakCopy = true; });
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(450);
  return { ctx, p, errs, downloads, dialogs };
}

const ls = (p, k) => p.evaluate((x) => localStorage.getItem(x), k);
const hasReport = (p) => p.evaluate(() => !!document.getElementById('importReport'));
const hasBoot = (p) => p.evaluate(() => !!document.querySelector('#importReport .is-boot'));
const reportText = (p) => p.evaluate(() => {
  const r = document.getElementById('importReport');
  return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
});
const rows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importReport .bk-row'))
  .map((x) => ({ key: x.dataset.key || '', text: x.textContent.replace(/\s+/g, ' ').trim() })));
const blobs = (p) => p.evaluate(async () =>
  await Promise.all((window.__mjBlobs || []).map((b) => b.text())));
const toastLog = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const bootRow = (p) => p.evaluate(() => !!document.querySelector('.boot-warn-row'));
const closeDone = async (p) => {
  await p.evaluate(() => {
    const b = document.querySelector('#importReport .bk-acts [data-action="import-done"]');
    if (b) b.click();
  });
  await p.waitForTimeout(330);
};
const clickTheme = async (p) => {
  await p.click('[data-action="toggle-theme"]');
  await p.waitForTimeout(220);
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 正常启动：一行不多、一个数不改');
  {
    const { ctx, p, errs } = await scene(browser, {});
    ok('A1 正常启动不摆回执', !await hasReport(p));
    ok('A2 没有留下 .broken 副本键', (await ls(p, K.state + '.broken')) === null);
    ok('A3 设置页没有读坏入口', !await bootRow(p));
    const raw = await ls(p, K.state);
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { /* 下面断言 */ }
    ok('A4 名册仍是可解析的 JSON', !!parsed && parsed.v === 5);
    await clickTheme(p);
    ok('A5 主题切换照常存档', /"theme"\s*:\s*"night"/.test(await ls(p, K.state)));
    ok('A6 没冒出读坏提示', !/读坏|读不出来/.test(await toastLog(p)), await toastLog(p));
    ok('A7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 名册键坏：留底、启动不写回、回执说真话');
  {
    const { ctx, p, errs } = await scene(browser, { bad: { [K.state]: BAD[K.state] } });
    const t = await reportText(p), rr = await rows(p);
    ok('B1 摆了启动回执', await hasBoot(p));
    ok('B2 抬头说读不出来', /本机数据读不出来/.test(t));
    ok('B3 说清这次按空名册启动', /这次打开用的是空名册/.test(t));
    ok('B4 说清启动没写回原处', /启动这一次没有写回原处/.test(t));
    ok('B5 清单只一行且点名本机名册', rr.length === 1 && rr[0].key === K.state
      && /本机名册/.test(rr[0].text), JSON.stringify(rr));
    ok('B6 清单说副本留成了', /有副本/.test(rr[0].text), rr[0] && rr[0].text);
    ok('B7 副本逐字等于原始坏串', (await ls(p, K.state + '.broken')) === BAD[K.state]);
    ok('B8 原键没被启动迁移覆盖', (await ls(p, K.state)) === BAD[K.state], await ls(p, K.state));
    ok('B9 说明里列出键名', /读不出来的键：/.test(t) && t.includes(K.state));
    ok('B10 副本留成时不谎称锁住', !/暂时不写回/.test(t));
    ok('B11 两个动作键都在', await p.locator('#importReport [data-action="boot-download"]').count() === 1
      && await p.locator('#importReport [data-action="import-done"]').count() >= 1);
    ok('B12 设置页有常驻重开入口', await bootRow(p));
    ok('B13 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 四键全坏：逐处点名、去重、四处副本');
  {
    const { ctx, p, errs } = await scene(browser, { bad: BAD });
    const t = await reportText(p), rr = await rows(p);
    ok('C1 四处都摆进清单', rr.length === 4, JSON.stringify(rr));
    ok('C2 四个键各一行不重复', new Set(rr.map((x) => x.key)).size === 4
      && [K.state, K.covers, K.src, K.off].every((k) => rr.some((x) => x.key === k)), JSON.stringify(rr));
    ok('C3 抬头统计四处', /读不出来 4 处/.test(t), t.slice(0, 160));
    ok('C4 四个标签都在', ['本机名册', '封面', '书源代码', '停用名单']
      .every((s) => rr.some((x) => x.text.includes(s))), JSON.stringify(rr));
    for (const k of [K.state, K.covers, K.src, K.off]) {
      ok('C5-' + k.split('.').pop() + ' 副本逐字一致', (await ls(p, k + '.broken')) === BAD[k]);
      ok('C6-' + k.split('.').pop() + ' 原键没动', (await ls(p, k)) === BAD[k]);
    }
    ok('C7 说明里四个键名都列了', [K.state, K.covers, K.src, K.off].every((k) => t.includes(k)));
    ok('C8 四处副本都留成', /本机副本 4 处/.test(t));
    ok('C9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 解析成功但形状不对：也算读坏，不静默当空');
  {
    const shapes = [
      ['null', K.state, 'null'],
      ['数组给名册键', K.state, '[]'],
      ['数字给名册键', K.state, '123'],
      ['对象给书源数组键', K.src, '{}']
    ];
    for (const [name, key, val] of shapes) {
      const { ctx, p, errs } = await scene(browser, { bad: { [key]: val } });
      const rr = await rows(p);
      ok('D1-' + name + ' 摆回执', await hasBoot(p));
      ok('D2-' + name + ' 点名该键且留副本', rr.some((x) => x.key === key)
        && (await ls(p, key + '.broken')) === val, JSON.stringify(rr));
      ok('D3-' + name + ' 原键没动', (await ls(p, key)) === val);
      ok('D4-' + name + ' 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  }

  console.log('\n[五] 副本也没地方留：暂锁写回、下载后解锁');
  {
    const { ctx, p, errs, downloads } = await scene(browser, {
      bad: { [K.state]: BAD[K.state] }, breakCopy: true
    });
    const t = await reportText(p), rr = await rows(p);
    ok('E1 照样摆回执', await hasBoot(p));
    ok('E2 清单说没副本', /没副本/.test(rr[0] ? rr[0].text : ''), JSON.stringify(rr));
    ok('E3 说清暂时不写回', /暂时不写回这几个键/.test(t));
    ok('E4 要求先下载原始内容', /请先点「下载原始内容」收好/.test(t));
    ok('E5 副本键确实没写进去', (await ls(p, K.state + '.broken')) === null);
    ok('E6 原键还在磁盘上', (await ls(p, K.state)) === BAD[K.state]);
    await closeDone(p);
    ok('E7 关掉回执后设置页仍能重开', await bootRow(p));
    /* 先用 pagehide 的 flushSave 单独触发一次存档：主题切换会紧接着再 toast 一句
       「已切换夜墨模式」，把锁提示盖掉，MutationObserver 只采得到后一句。 */
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await p.waitForTimeout(200);
    const lockLog = await toastLog(p);
    ok('E9 提示说的是没留底而不是配额满', /读坏的本机数据还没留底/.test(lockLog)
      && !/本地存储已满/.test(lockLog), lockLog);
    await clickTheme(p);
    ok('E8 锁住时改设置也没写回原键', (await ls(p, K.state)) === BAD[K.state], await ls(p, K.state));
    await p.click('[data-action="boot-report"]');
    await p.waitForTimeout(200);
    ok('E10 重开回执还是那一处', await hasBoot(p) && (await rows(p)).length === 1);
    await p.click('#importReport [data-action="boot-download"]');
    await p.waitForTimeout(320);
    ok('E11 下载文件名标明是读坏的本机数据',
      downloads.some((n) => /^墨卷-读坏的本机数据-\d{8}-\d{4}\.json$/.test(n || '')), downloads.join(','));
    const bl = await blobs(p);
    let payload = null;
    try { payload = JSON.parse(bl[bl.length - 1]); } catch (e) { /* 下面断言 */ }
    ok('E12 下载内容是合法 JSON 且标明用途', !!payload && payload.app === 'mojuan'
      && payload.kind === 'broken-config', (bl[bl.length - 1] || '').slice(0, 120));
    ok('E13 原始坏串逐字在里面', !!payload && payload.files.length === 1
      && payload.files[0].key === K.state && payload.files[0].text === BAD[K.state]
      && payload.files[0].chars === BAD[K.state].length);
    ok('E14 下载后提示可以正常存档', /就不再拦着存档/.test(await toastLog(p)), await toastLog(p));
    await closeDone(p);
    await clickTheme(p);
    const after = await ls(p, K.state);
    let parsed = null;
    try { parsed = JSON.parse(after); } catch (e) { /* 下面断言 */ }
    ok('E15 解锁后存档真的写回去了', !!parsed && parsed.v === 5 && after !== BAD[K.state], after);
    ok('E16 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[六] 三路关闭：都不写回、都留着重开入口');
  {
    const ways = [
      ['知道了', closeDone],
      ['Esc', async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(330); }],
      ['点遮罩', async (p) => {
        await p.evaluate(() => document.querySelector('#importReport .sh-backdrop').click());
        await p.waitForTimeout(330);
      }]
    ];
    for (const [name, fn] of ways) {
      const { ctx, p, errs } = await scene(browser, { bad: { [K.covers]: BAD[K.covers] } });
      await fn(p);
      ok('F1-' + name + ' 回执关掉了', !await hasReport(p));
      ok('F2-' + name + ' 原键没被写回', (await ls(p, K.covers)) === BAD[K.covers]);
      ok('F3-' + name + ' 副本还在', (await ls(p, K.covers + '.broken')) === BAD[K.covers]);
      ok('F4-' + name + ' 设置页还有重开入口', await bootRow(p));
      ok('F5-' + name + ' 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  }

  console.log('\n[七] 版式：360 窄屏 / 夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { bad: BAD, width: 360, height: 780 });
    const box = await p.evaluate(() => {
      const c = document.querySelector('#importReport .sh-card');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        w: innerWidth, h: innerHeight, sw: c.scrollWidth, cw: c.clientWidth };
    });
    ok('G1 卡片完整在屏内', !!box && box.top >= -1 && box.bottom <= box.h + 1
      && box.left >= -1 && box.right <= box.w + 1, JSON.stringify(box));
    ok('G2 卡片内不横向溢出', !!box && box.sw <= box.cw + 1, JSON.stringify(box));
    ok('G3 两个动作键都在', await p.locator('#importReport .bk-acts .btn').count() === 2);
    const labels = await p.evaluate(() => Array.from(document.querySelectorAll('#importReport .bk-acts .btn'))
      .map((b) => ({ t: b.textContent.trim(), w: b.scrollWidth, cw: b.clientWidth })));
    ok('G4 按钮文字没被裁', labels.every((x) => x.w <= x.cw + 1), JSON.stringify(labels));
    ok('G5 清单四行都在', (await rows(p)).length === 4);
    ok('G6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { bad: BAD, night: true });
    ok('G7 夜墨下照样摆回执', await hasBoot(p));
    const c = await p.evaluate(() => {
      const card = document.querySelector('#importReport .sh-card');
      const warn = document.querySelector('#importReport .bk-warn');
      const row = document.querySelector('.boot-warn-row .st');
      return { bg: getComputedStyle(card).backgroundColor,
        warn: getComputedStyle(warn).backgroundColor,
        entry: row ? getComputedStyle(row).color : '' };
    });
    ok('G8 夜墨下卡片有底色', /rgb|color\(/.test(c.bg), JSON.stringify(c));
    ok('G9 夜墨下警示框有底色', /rgb|color\(/.test(c.warn), JSON.stringify(c));
    ok('G10 夜墨下常驻入口有提亮色', /rgb|color\(/.test(c.entry), JSON.stringify(c));
    ok('G11 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n合计：' + pass + ' 通过，' + fail + ' 失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
