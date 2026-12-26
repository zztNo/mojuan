/* 墨卷 · 日常写入的成功提示不再盖掉落盘失败（v229）
   v219–v228 把落盘回报铺到各大入口，但约 50 处 `save(); toast('已…')`
   的后一条成功话会立刻盖掉 warnSave 的真话，冷却期内甚至连真话都不弹。
   这里盯：正常路径文案一字不改、配额满时各入口分岔、冷却期内连续失败、
   读坏锁住分岔、解锁后恢复、封面失败不误报主名册、380/夜墨与既有回执不打架。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));

const KEY = 'mojuan.state.v1';
const COVERS = 'mojuan.covers.v1';
const BAD_STATE = '{"v":5,"shelf":["shijing"],"progress":{"shijing":{"ch":1}}';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const LOCAL = {
  v: 5, shelf: ['shijing'], lastRead: 'shijing', localBooks: [],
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

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: o.height || 940 }, acceptDownloads: true });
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
const lastToast = (p) => p.evaluate(() => {
  const t = document.getElementById('toast');
  return t ? t.textContent.replace(/\s+/g, ' ').trim() : '';
});
const toastsOf = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const gotoHash = async (p, hash) => {
  await p.evaluate((h) => { location.hash = h; }, hash);
  await p.waitForTimeout(240);
};
const saveList = async (p, name) => {
  await gotoHash(p, '#/lists');
  await p.click('[data-action="list-add"]');
  await p.waitForSelector('#listNameInput', { timeout: 6000 });
  await p.fill('#listNameInput', name);
  await p.click('[data-action="list-save"]');
  await p.waitForTimeout(220);
};
const saveProxy = async (p, url) => {
  await gotoHash(p, '#/me');
  await p.fill('#proxyUrlInput', url);
  await p.click('[data-action="proxy-save"]');
  await p.waitForTimeout(220);
};
const saveNote = async (p, txt) => {
  await gotoHash(p, '#/book/shijing');
  await p.click('[data-action="edit-book-note"]');
  await p.waitForSelector('#bookNoteInput', { timeout: 6000 });
  await p.fill('#bookNoteInput', txt);
  await p.click('[data-action="save-book-note"]');
  await p.waitForTimeout(220);
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    console.log('\n[一] 正常路径：成功提示一字不改');
    {
      const { ctx, p, errs } = await scene(browser);
      await saveList(p, '睡前读');
      ok('A1 书单保存照旧说「书单已保存」', (await lastToast(p)) === '书单已保存', await lastToast(p));
      await saveProxy(p, 'http://127.0.0.1:8899');
      ok('A2 代理保存照旧说「本地代理已设置」', /本地代理已设置：http:\/\/127\.0\.0\.1:8899/.test(await lastToast(p)), await lastToast(p));
      await saveNote(p, '读后一记');
      ok('A3 备注保存照旧说「备注已保存」', (await lastToast(p)) === '备注已保存', await lastToast(p));
      ok('A4 三处都真落盘', await p.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('mojuan.state.v1'));
        return s.lists.length === 1 && s.proxyUrl === 'http://127.0.0.1:8899' && s.bookNotes.shijing === '读后一记';
      }));
      ok('A5 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[二] 配额满：三处入口不再说「已保存」，冷却期内连着失败也一样');
    {
      const { ctx, p, errs } = await scene(browser);
      const before = await snapLS(p);
      await p.evaluate(() => { window.__blockState = true; });
      await saveList(p, '睡前读');
      let t = await lastToast(p);
      ok('B1 书单失败改说本机空间不足',
        /本机空间不足/.test(t) && /这次改动没能保存/.test(t) && !/书单已保存/.test(t), t);
      ok('B2 磁盘逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));

      await saveProxy(p, 'http://127.0.0.1:8899');
      t = await lastToast(p);
      ok('B3 冷却期内第二次失败仍说真话，不说「本地代理已设置」',
        /本机空间不足/.test(t) && /这次改动没能保存/.test(t) && !/本地代理已设置/.test(t), t);

      await saveNote(p, '读后一记');
      t = await lastToast(p);
      ok('B4 第三次失败仍不说「备注已保存」',
        /本机空间不足/.test(t) && /这次改动没能保存/.test(t) && !/备注已保存/.test(t), t);
      ok('B5 三次失败磁盘都逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
      ok('B6 无页面报错', errs.length === 0, errs.join(' | '));

      /* 解除故障后同一入口重试，恢复原成功文案且真落盘 */
      await p.evaluate(() => { window.__blockState = false; });
      await saveList(p, '睡前读');
      ok('B7 解除故障后恢复「书单已保存」且真落盘',
        (await lastToast(p)) === '书单已保存'
        && await p.evaluate(() => (JSON.parse(localStorage.getItem('mojuan.state.v1')).lists || []).some((l) => l.name === '睡前读')),
        await lastToast(p));
      await ctx.close();
    }

    console.log('\n[三] 读坏还没留底：分岔说法、下载解锁后恢复');
    {
      const { ctx, p, errs, downloads } = await scene(browser, {
        noState: true, raw: { [KEY]: BAD_STATE }, breakCopy: true
      });
      ok('C1 启动回执说没副本', await p.evaluate(() => !!document.querySelector('#importReport .bk-row')
        && /没副本/.test(document.querySelector('#importReport .bk-row').textContent)));
      await p.click('#importReport .bk-acts [data-action="import-done"]');
      await p.waitForTimeout(320);
      const before = await snapLS(p);
      await saveList(p, '睡前读');
      const t = await lastToast(p);
      ok('C2 分岔说读坏的本机数据还没留底',
        /读坏的本机数据还没留底/.test(t) && /下载原始内容收好/.test(t)
        && !/本机空间不足/.test(t) && !/书单已保存/.test(t), t);
      ok('C3 原坏键一字没动、逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
      ok('C4 无页面报错', errs.length === 0, errs.join(' | '));

      await gotoHash(p, '#/me');
      await p.click('[data-action="boot-report"]');
      await p.waitForSelector('#importReport [data-action="boot-download"]', { timeout: 6000 });
      await p.click('#importReport [data-action="boot-download"]');
      await p.waitForTimeout(380);
      await p.click('#importReport .bk-acts [data-action="import-done"]');
      await p.waitForTimeout(320);
      ok('C5 原始内容已下载', downloads.length > 0, String(downloads.length));
      await saveList(p, '睡前读');
      ok('C6 留底解锁后恢复「书单已保存」', (await lastToast(p)) === '书单已保存', await lastToast(p));
      await ctx.close();
    }

    console.log('\n[四] 封面失败不误报主名册、既有回执不打架');
    {
      const state = Object.assign({}, LOCAL, {
        covers: { shijing: { image: 'data:image/png;base64,AAAA', theme: 'xuan' } }
      });
      const { ctx, p, errs } = await scene(browser, { state });
      /* 先让 ui.storageFull 立起来，「清理封面图」入口才会出现；随后解除主名册拦截，只拦封面键 */
      await p.evaluate(() => { window.__blockState = true; });
      await saveList(p, '临时');
      await p.evaluate(() => {
        window.__blockState = false;
        const rawSet = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (String(k) === 'mojuan.covers.v1') {
            const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
          }
          return rawSet.call(this, k, v);
        };
      });
      await gotoHash(p, '#/me');
      await p.click('[data-action="clean-covers"]');
      await p.waitForSelector('#dangerReview [data-action="danger-go"]', { timeout: 6000 });
      await p.click('#dangerReview [data-action="danger-go"]');
      await p.waitForTimeout(260);
      const t = await lastToast(p);
      ok('D1 封面写不下时沿用既有分岔，不被主名册守卫改写',
        /封面图已清理，但空间仍然不够/.test(t) && !/这次改动没能保存/.test(t), t);
      ok('D2 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser);
      await p.evaluate(() => { window.__blockState = true; });
      await gotoHash(p, '#/me');
      await p.click('[data-action="webdav-config"]');
      await p.waitForSelector('#wdUrl', { timeout: 6000 });
      await p.fill('#wdUrl', 'https://dav.example.com/mojuan/backup.json');
      await p.click('[data-action="wd-save"]');
      await p.waitForTimeout(220);
      const t = await lastToast(p);
      ok('D3 WebDAV 自有真话口径不被守卫改写',
        /WebDAV 配置没能存下：本机空间不足/.test(t), t);
      ok('D4 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser);
      await gotoHash(p, '#/me');
      await p.click('[data-action="reset-data"]');
      await p.waitForSelector('#dangerReview [data-action="danger-go"]', { timeout: 6000 });
      await p.click('#dangerReview [data-action="danger-go"]');
      await p.waitForTimeout(260);
      ok('D5 清空全部数据的 toast 照旧「已恢复初始状态」',
        /已恢复初始状态$/.test(await lastToast(p)), await lastToast(p));
      ok('D6 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[五] 版式：360 窄屏 / 夜墨');
    {
      const { ctx, p, errs } = await scene(browser, { width: 360, height: 780 });
      await p.evaluate(() => { window.__blockState = true; });
      await saveList(p, '睡前读');
      const box = await p.evaluate(() => {
        const t = document.getElementById('toast'), r = t.getBoundingClientRect();
        return { text: t.textContent.trim(), left: r.left, right: r.right, bottom: r.bottom,
          shown: t.classList.contains('show'), color: getComputedStyle(t).color };
      });
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v229_360.png'), fullPage: false });
      ok('E1 360 真话 toast 完整落在屏内', box.shown && box.left >= 0 && box.right <= 360 && box.bottom <= 780
        && /这次改动没能保存/.test(box.text), JSON.stringify(box));
      ok('E2 360 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser, { night: true });
      await p.evaluate(() => { window.__blockState = true; });
      await saveList(p, '睡前读');
      const box = await p.evaluate(() => {
        const t = document.getElementById('toast');
        return { text: t.textContent.trim(), color: getComputedStyle(t).color,
          bg: getComputedStyle(t).backgroundColor };
      });
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v229_night.png'), fullPage: false });
      ok('E3 夜墨真话 toast 可读', /这次改动没能保存/.test(box.text) && box.color && box.bg, JSON.stringify(box));
      ok('E4 夜墨无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log('\n合计 ' + pass + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
