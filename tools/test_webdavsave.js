/* 墨卷 · WebDAV 配置落盘也说真话（v228）
   旧口径下 wd-save / wd-download / wd-merge 无视 save() 结果就发网络请求，
   主名册写不下或读坏还没留底时地址与密码其实没记住，上传成功还会关表单摆回执。
   这里盯：三条路正常落盘、配额满与读坏锁住两路拦住且表单留着、解锁后重试、
   取消三路逐键零写入、360 / 夜墨版式、无页面报错。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));

const KEY = 'mojuan.state.v1';
const BAD_STATE = '{"v":5,"shelf":["bk1","bk2"],"progress":{"bk1":{"ch":7}}';
const WD_URL = 'https://dav.example.com/mojuan/backup-2026.json';
const WD_USER = 'reader';
const WD_PASS = 'top-secret';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const LOCAL = {
  v: 5, shelf: [], lastRead: '', localBooks: [],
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
    if (window.__blockState && String(k) === 'mojuan.state.v1') {
      const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
    }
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
const FETCH_MOCK = () => {
  const raw = window.fetch;
  window.fetch = function (url, opts) {
    const u = String(url);
    if (u.indexOf('dav.example.com') >= 0) {
      window.__wdCalls = (window.__wdCalls || 0) + 1;
      window.__wdMethods = (window.__wdMethods || []).concat((opts && opts.method) || 'GET');
      if ((!opts || opts.method === 'GET')) {
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(window.__wdBackup || '{}') });
      }
      return Promise.resolve({ ok: true, status: 200 });
    }
    return raw.apply(this, arguments);
  };
};

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: 940 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [], downloads = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('download', (d) => { downloads.push(d.suggestedFilename()); d.cancel().catch(() => {}); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night', paper: 'night' });
  const raw = Object.assign({}, o.raw || {});
  if (!o.noState) raw[KEY] = JSON.stringify(st);
  await p.addInitScript(seedFn, raw);
  await p.addInitScript(FAULTS);
  await p.addInitScript(FETCH_MOCK);
  if (o.breakCopy) await p.addInitScript(() => { window.__breakCopy = true; });
  await p.goto(FILE + (o.hash || '#/me'), { waitUntil: 'load' });
  await p.waitForSelector('#view', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(480);
  return { ctx, p, errs, downloads };
}

const snapLS = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
  return o;
});
const readWD = (p) => p.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').webdav; } catch (e) { return null; }
});
const warnOf = (p) => p.evaluate(() => {
  const b = document.getElementById('wdWarn');
  return b && !b.hidden ? b.textContent.replace(/\s+/g, ' ').trim() : '';
});
const toastsOf = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const openForm = async (p) => {
  await p.click('[data-action="webdav-config"]');
  await p.waitForSelector('#wdUrl', { timeout: 6000 });
};
const fillForm = async (p) => {
  await p.fill('#wdUrl', WD_URL);
  await p.fill('#wdUser', WD_USER);
  await p.fill('#wdPass', WD_PASS);
};
const formVals = (p) => p.evaluate(() => ({
  url: (document.getElementById('wdUrl') || {}).value || '',
  user: (document.getElementById('wdUser') || {}).value || '',
  pass: (document.getElementById('wdPass') || {}).value || ''
}));

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    console.log('\n[一] 正常落盘：三条入口照常发请求、摆回执');
    {
      const { ctx, p, errs } = await scene(browser);
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-save"]');
      await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
      const wd = await readWD(p);
      ok('A1 保存并上传后地址、账号、密码都落盘',
        wd && wd.url === WD_URL && wd.user === WD_USER && wd.pass === WD_PASS, JSON.stringify(wd));
      ok('A2 正常路径不摆警示', (await warnOf(p)) === '');
      ok('A3 确实发了一次 PUT', await p.evaluate(() => (window.__wdMethods || []).join(',') === 'PUT'));
      ok('A4 表单收掉、回执在', await p.evaluate(() => !document.getElementById('sourceModal')
        && !!document.getElementById('backupExport')));
      ok('A5 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser);
      await p.evaluate(() => { window.__wdBackup = JSON.stringify({ app: 'mojuan', version: 2, exportedAt: '2026-11-20T10:00:00.000Z', state: JSON.parse(localStorage.getItem('mojuan.state.v1')), contents: {}, extras: {} }); });
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-download"]');
      await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
      const wd = await readWD(p);
      ok('A6 覆盖恢复前配置也落盘', wd && wd.url === WD_URL && wd.pass === WD_PASS, JSON.stringify(wd));
      ok('A7 确实发了一次 GET', await p.evaluate(() => (window.__wdMethods || []).join(',') === 'GET'));
      ok('A8 对账单照常摆出、表单收掉', await p.evaluate(() => !!document.getElementById('backupReview')
        && !document.getElementById('sourceModal')));
      ok('A9 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser);
      await p.evaluate(() => { window.__wdBackup = JSON.stringify({ app: 'mojuan', version: 2, exportedAt: '2026-11-20T10:00:00.000Z', state: JSON.parse(localStorage.getItem('mojuan.state.v1')), contents: {}, extras: {} }); });
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-merge"]');
      await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
      const wd = await readWD(p);
      ok('A10 合并恢复前配置也落盘', wd && wd.url === WD_URL && wd.pass === WD_PASS, JSON.stringify(wd));
      ok('A11 确实发了一次 GET', await p.evaluate(() => (window.__wdMethods || []).join(',') === 'GET'));
      ok('A12 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p } = await scene(browser);
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-save"]');
      await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
      await p.reload({ waitUntil: 'load' });
      await p.waitForSelector('[data-action="webdav-config"]', { timeout: 8000 });
      await openForm(p);
      const f = await formVals(p);
      ok('A13 重载后表单回填真落盘的配置', f.url === WD_URL && f.user === WD_USER && f.pass === WD_PASS, JSON.stringify(f));
      await ctx.close();
    }

    console.log('\n[二] 本机空间不足：三条路都不发请求、表单留着、内存回滚');
    {
      const { ctx, p, errs } = await scene(browser);
      const before = await snapLS(p);
      await p.evaluate(() => { window.__blockState = true; });
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-save"]');
      await p.waitForTimeout(420);
      const w = await warnOf(p), f = await formVals(p), t = await toastsOf(p);
      ok('B1 警示点名本机空间不足与配置没存下',
        /本机空间不足/.test(w) && /没没能存下|没能存下/.test(w) && /WebDAV/.test(w), w);
      ok('B2 明说这次没有上传或恢复', /没有上传或恢复/.test(w), w);
      ok('B3 不发 fetch、不摆回执',
        await p.evaluate(() => !(window.__wdCalls > 0) && !document.getElementById('backupExport')));
      ok('B4 表单留着，输入一字没丢',
        await p.evaluate(() => !!document.getElementById('wdUrl')) && f.url === WD_URL && f.user === WD_USER && f.pass === WD_PASS,
        JSON.stringify(f));
      ok('B5 toast 也说真话', /WebDAV 配置没能存下/.test(t) && /本机空间不足/.test(t), t);
      ok('B6 磁盘逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
      ok('B7 内存回滚，不把没存下的密码带进后续备份',
        await p.evaluate(() => {
          const s = document.querySelector('[data-action="webdav-config"] .st small');
          return !!s && /填一个支持跨域/.test(s.textContent);
        }));
      ok('B8 无页面报错', errs.length === 0, errs.join(' | '));

      /* 解除故障后直接点同一表单重试 */
      await p.evaluate(() => { window.__blockState = false; });
      await p.click('[data-action="wd-save"]');
      await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
      const wd = await readWD(p);
      ok('B9 解锁后同一表单重试即可存下并上传',
        wd && wd.url === WD_URL && wd.pass === WD_PASS
        && await p.evaluate(() => (window.__wdMethods || []).join(',') === 'PUT'));
      ok('B10 成功时警示收掉、表单收掉',
        await p.evaluate(() => !document.getElementById('wdWarn') && !document.getElementById('sourceModal')));
      await ctx.close();
    }
    for (const [act, label, sel] of [
      ['wd-download', '覆盖恢复', '#backupReview [data-action="backup-overwrite-go"]'],
      ['wd-merge', '合并恢复', '#backupReview [data-action="backup-merge-go"]']
    ]) {
      const { ctx, p, errs } = await scene(browser);
      const before = await snapLS(p);
      await p.evaluate(() => { window.__wdBackup = JSON.stringify({ app: 'mojuan', version: 2, exportedAt: '2026-11-20T10:00:00.000Z', state: JSON.parse(localStorage.getItem('mojuan.state.v1')), contents: {}, extras: {} }); window.__blockState = true; });
      await openForm(p); await fillForm(p);
      await p.click('[data-action="' + act + '"]');
      await p.waitForTimeout(420);
      const w = await warnOf(p);
      ok('B11 ' + label + '路径配置没存下也拦住请求与对账',
        /本机空间不足/.test(w) && /没有上传或恢复/.test(w)
        && await p.evaluate(() => !(window.__wdCalls > 0) && !document.getElementById('backupReview')
          && !!document.getElementById('wdUrl')), w);
      ok('B12 ' + label + '路径逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
      ok('B13 ' + label + '路径无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[三] 读坏还没留底：分岔说法、下载解锁后重试');
    {
      const { ctx, p, errs, downloads } = await scene(browser, {
        noState: true, raw: { [KEY]: BAD_STATE }, breakCopy: true
      });
      ok('C1 启动回执说没副本', await p.evaluate(() => !!document.querySelector('#importReport .bk-row')
        && /没副本/.test(document.querySelector('#importReport .bk-row').textContent)));
      await p.click('#importReport .bk-acts [data-action="import-done"]');
      await p.waitForTimeout(320);
      const before = await snapLS(p);
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-save"]');
      await p.waitForTimeout(420);
      const w = await warnOf(p), t = await toastsOf(p);
      ok('C2 警示分岔说读坏的本机数据还没留底',
        /读坏的本机数据还没留底/.test(w) && /WebDAV 地址、账号和密码没能存下/.test(w)
        && /没有上传或恢复/.test(w), w);
      ok('C3 指向下载原始内容收好再重试', /下载原始内容/.test(w), w);
      ok('C4 toast 也说读坏还没留底', /读坏的本机数据还没留底/.test(t), t);
      ok('C5 不发请求、表单留着、密码还在',
        await p.evaluate(() => !(window.__wdCalls > 0) && !!document.getElementById('wdUrl'))
        && (await formVals(p)).pass === WD_PASS);
      ok('C6 原坏键一字没动', (await snapLS(p))[KEY] === BAD_STATE);
      ok('C7 磁盘其余键也没动', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
      ok('C8 无页面报错', errs.length === 0, errs.join(' | '));

      /* 按提示下载原始内容解锁（先收表单，免得模态压住常驻入口） */
      await p.keyboard.press('Escape');
      await p.waitForSelector('#sourceModal', { state: 'detached', timeout: 6000 });
      await p.click('[data-action="boot-report"]');
      await p.waitForSelector('#importReport [data-action="boot-download"]', { timeout: 6000 });
      await p.click('#importReport [data-action="boot-download"]');
      await p.waitForTimeout(380);
      await p.click('#importReport .bk-acts [data-action="import-done"]');
      await p.waitForTimeout(320);
      ok('C9 原始内容已下载', downloads.length > 0, String(downloads.length));
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-save"]');
      await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
      const wd = await readWD(p);
      ok('C10 留底解锁后重试即存下并上传',
        wd && wd.url === WD_URL && wd.user === WD_USER && wd.pass === WD_PASS
        && await p.evaluate(() => (window.__wdMethods || []).join(',') === 'PUT'), JSON.stringify(wd));
      await ctx.close();
    }

    console.log('\n[四] 取消三路逐键零写入');
    {
      const { ctx, p, errs } = await scene(browser);
      const before = await snapLS(p);
      for (const [name, fn] of [
        ['Esc', async () => p.keyboard.press('Escape')],
        ['关闭', async () => p.click('#sourceModal .ce-head [data-action="source-close"]')],
        ['遮罩', async () => p.evaluate(() => document.querySelector('#sourceModal .modal-backdrop').click())]
      ]) {
        await openForm(p); await fillForm(p);
        await fn();
        await p.waitForTimeout(320);
        ok('D ' + name + '收掉表单且不发请求',
          await p.evaluate(() => !document.getElementById('sourceModal') && !(window.__wdCalls > 0)));
        ok('D ' + name + '逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
      }
      ok('D 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[五] 版式：360 窄屏 / 夜墨');
    {
      const { ctx, p, errs } = await scene(browser, { width: 360, height: 780 });
      await p.evaluate(() => { window.__blockState = true; });
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-save"]');
      await p.waitForTimeout(320);
      const box = await p.evaluate(() => {
        const c = document.querySelector('#sourceModal .cover-editor');
        const w = document.getElementById('wdWarn');
        const f = document.querySelector('#sourceModal .ce-foot');
        const r = c.getBoundingClientRect(), fr = f.getBoundingClientRect(), wr = w.getBoundingClientRect();
        const cs = getComputedStyle(w);
        return { cardW: r.width, warnW: wr.width, warnH: wr.height, footBottom: fr.bottom,
          color: cs.color, border: cs.borderTopColor, warnText: w.textContent.trim() };
      });
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v228_360.png'), fullPage: false });
      ok('E1 360 警示留在卡片内、按钮区在屏内',
        box.warnW <= box.cardW && box.warnH > 0 && box.footBottom <= 780, JSON.stringify(box));
      ok('E2 360 警示文字完整', /本机空间不足/.test(box.warnText) && /没有上传或恢复/.test(box.warnText), box.warnText);
      ok('E3 360 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser, { night: true });
      await p.evaluate(() => { window.__blockState = true; });
      await openForm(p); await fillForm(p);
      await p.click('[data-action="wd-save"]');
      await p.waitForTimeout(320);
      const box = await p.evaluate(() => {
        const w = document.getElementById('wdWarn'), b = w.querySelector('b');
        return { color: getComputedStyle(w).color, strong: getComputedStyle(b).color,
          bg: getComputedStyle(w).backgroundColor, text: w.textContent.trim() };
      });
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v228_night.png'), fullPage: false });
      ok('E4 夜墨警示与朱砂加粗都可见', !!box.text && box.color && box.strong && box.color !== box.strong,
        JSON.stringify(box));
      ok('E5 夜墨无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log('\n合计 ' + pass + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
