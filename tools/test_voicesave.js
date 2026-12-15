/* 墨卷 · 在线音色配置也接上「读坏先留底 / 写不下说真话」（v223）
   mojuan.voice.v1 里可能放着 API key：旧写法读坏悄悄回默认，写不下返回 false
   却被 setConfig 丢掉，宿主照关表单、照说「已切到 Azure · 晓晓」，重启就退回旧配置。
   这里盯：读坏留底逐字、原键零改动、回执按 scope 分支、配额满时三条入口
   说真话且表单留着可重试、副本留不成时锁写回与下载解锁、三路关闭、360/夜墨。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));

const KEY = 'mojuan.state.v1';
const VK = 'mojuan.voice.v1';
const BROKEN = '{"provider":"azure","azure":{"key":"sk-lost-';
const CFG = {
  provider: 'azure',
  azure: { region: 'eastasia', key: 'azure-key-1', voice: 'zh-CN-XiaoxiaoNeural', voice2: '' },
  openai: { base: 'https://api.openai.com/v1', key: '', model: 'tts-1', voice: 'alloy', voice2: '' }
};

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const STATE = {
  v: 5, shelf: ['shijing'], lastRead: 'shijing', localBooks: [],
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
/* 语音 mock：headless 里 speechSynthesis 没有可用音色，照 e2e 那套给个空壳 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, pending: false,
    getVoices() { return []; }, addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; },
    cancel() { S.speaking = false; S.pending = false; },
    speak(u) { S.speaking = false; if (!window.__dropEnd) setTimeout(() => { try { u.onend && u.onend(); } catch (e) {} }, 30); }
  };
  window.__dropEnd = 1;
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
};
/* 故障注入：__blockVoice 拦音色键落盘、__breakCopy 拦 .broken 副本；
   顺手记下 toast 流水与每次 Blob，用来验提示口径和下载内容 */
const FAULTS = () => {
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    const quota = () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
    if (window.__blockVoice && String(k) === 'mojuan.voice.v1') quota();
    if (window.__breakCopy && String(k).endsWith('.broken')) quota();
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
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  /* seed 的 Azure key 会让听卷真去请求在线合成，headless 里必然 401；
     这是网络噪声，不是页面报错，别拿它当判据（JS 异常仍走 pageerror） */
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  const st = Object.assign({}, STATE, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night' });
  const raw = Object.assign({ [KEY]: JSON.stringify(st), [VK]: o.voice == null ? JSON.stringify(CFG) : o.voice }, o.bad || {});
  await p.addInitScript(seedFn, raw);
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(FAULTS);
  if (o.blockVoice) await p.addInitScript(() => { window.__blockVoice = true; });
  if (o.breakCopy) await p.addInitScript(() => { window.__breakCopy = true; });
  await p.goto(FILE + (o.hash || '#/reader/shijing/1'), { waitUntil: 'load' });
  await p.waitForTimeout(560);
  return { ctx, p, errs };
}

const ls = (p, k) => p.evaluate((x) => localStorage.getItem(x), k);
const toastLog = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
const isBoot = (p) => p.evaluate(() => !!document.querySelector('#importReport .sh-card.is-boot'));
const bootRow = (p) => p.evaluate(() => !!document.querySelector('.boot-warn-row'));
const cfgText = (p) => p.evaluate(() => (document.querySelector('#importReport') || {}).textContent || '');
const formOpen = (p) => p.evaluate(() => !!document.getElementById('voiceModal'));
async function gotoHash(p, h) { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(430); }
async function closeDone(p) {
  await p.evaluate(() => {
    const b = document.querySelector('#importReport .bk-acts [data-action="import-done"]');
    if (b) b.click();
  });
  await p.waitForTimeout(330);
}
/* 真实链路：阅读器 → 听卷 → 音色面板 → 在线音色配置 */
async function openForm(p) {
  await p.click('[data-action="toggle-tts"]'); await p.waitForTimeout(280);
  await p.click('[data-action="listen-panel"][data-val="voice"]'); await p.waitForTimeout(220);
  await p.click('[data-action="voice-config"]'); await p.waitForTimeout(260);
}
async function fillKey(p, v) {
  await p.fill('#vfKey', v);
}
async function blobsText(p) {
  return p.evaluate(async () => await Promise.all((window.__mjBlobs || []).map((b) => b.text())));
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ===== A：正常保存不打扰 ===== */
  {
    const { ctx, p, errs } = await scene(browser);
    ok('A1 正常启动没有读坏回执', !(await isBoot(p)));
    ok('A2 没有启动警示行', !(await bootRow(p)));
    await openForm(p);
    ok('A3 音色表单能打开', await formOpen(p));
    await fillKey(p, 'azure-key-2');
    await p.click('[data-action="voice-save"]'); await p.waitForTimeout(360);
    ok('A4 保存后表单正常关闭', !(await formOpen(p)));
    const v = await ls(p, VK);
    ok('A5 新密钥真落盘', /azure-key-2/.test(v || ''), v);
    ok('A6 说的是已切到在线音色', /已切到 Azure/.test(await toastLog(p)), await toastLog(p));
    ok('A7 没冒出存档失败提示', !/没能存进本机|还没留底/.test(await toastLog(p)), await toastLog(p));
    ok('A8 没有 .broken 副本', (await ls(p, VK + '.broken')) === null);
    ok('A9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  /* ===== B：配额满时三条入口说真话、表单留着可重试 ===== */
  {
    const { ctx, p, errs } = await scene(browser, { blockVoice: true });
    const before = await ls(p, VK);
    await openForm(p);
    await fillKey(p, 'azure-key-retry');
    await p.click('[data-action="voice-save"]'); await p.waitForTimeout(360);
    ok('B1 写不下不关表单', await formOpen(p));
    ok('B2 原键逐字未改', (await ls(p, VK)) === before, await ls(p, VK));
    ok('B3 说没能存进本机', /音色没能存进本机/.test(await toastLog(p)), await toastLog(p));
    ok('B4 不说已切到', !/已切到 Azure/.test(await toastLog(p)), await toastLog(p));
    ok('B5 明确说重启会丢', /重启会丢/.test(await toastLog(p)), await toastLog(p));

    await p.evaluate(() => { window.__blockVoice = false; window.__toasts = []; });
    await fillKey(p, 'azure-key-retry');
    await p.click('[data-action="voice-save"]'); await p.waitForTimeout(360);
    ok('B6 解除拦截后可直接重试', !(await formOpen(p)));
    ok('B7 重试真的写进原键', /azure-key-retry/.test((await ls(p, VK)) || ''), await ls(p, VK));
    ok('B8 重试成功说已切到', /已切到 Azure/.test(await toastLog(p)), await toastLog(p));
    ok('B9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    /* 切服务商：先存表单再切 provider，两次写任一失败都得说真话 */
    const { ctx, p, errs } = await scene(browser, { blockVoice: true });
    const before = await ls(p, VK);
    await openForm(p);
    await p.click('[data-action="voice-provider"][data-val="openai"]'); await p.waitForTimeout(420);
    ok('C1 切服务商失败也说真话', /音色没能存进本机/.test(await toastLog(p)), await toastLog(p));
    ok('C2 切服务商失败原键零改动', (await ls(p, VK)) === before, await ls(p, VK));
    ok('C3 表单仍在', await formOpen(p));
    ok('C4 面板没被写成在线配置', !/接口地址/.test(await p.evaluate(() => document.body.textContent)), '');
    ok('C4b 失败时不重绘，填的密钥还在', await p.evaluate(() => {
      const k = document.getElementById('vfKey');
      const seg = document.querySelector('.vf-seg .active');
      return !!k && k.value === 'azure-key-1' && !!seg && seg.dataset.val === 'azure';
    }));
    ok('C5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    /* 分角色关闭：不带表单，直接走 listen-slot-online off 分支 */
    const { ctx, p, errs } = await scene(browser, { blockVoice: true });
    const before = await ls(p, VK);
    await p.evaluate(() => {
      const b = document.createElement('button');
      b.dataset.action = 'listen-slot-online'; b.dataset.val = 'off';
      document.body.appendChild(b); b.click();
    });
    await p.waitForTimeout(330);
    ok('D1 关分角色失败说真话', /音色没能存进本机/.test(await toastLog(p)), await toastLog(p));
    ok('D2 不说已改回一个音色', !/已改回一个音色念全篇/.test(await toastLog(p)), await toastLog(p));
    ok('D2b 无表单入口不说表单留着', /腾出空间后再试一次/.test(await toastLog(p)) && !/表单留着/.test(await toastLog(p)), await toastLog(p));
    ok('D3 原键零改动', (await ls(p, VK)) === before, await ls(p, VK));
    ok('D4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  /* ===== E：读坏启动先留底、原键零改动、回执分组 ===== */
  {
    const { ctx, p, errs } = await scene(browser, { voice: BROKEN });
    ok('E1 摆出启动回执', await isBoot(p));
    ok('E2 原键逐字未改', (await ls(p, VK)) === BROKEN, await ls(p, VK));
    ok('E3 副本逐字一致', (await ls(p, VK + '.broken')) === BROKEN, await ls(p, VK + '.broken'));
    const text = await cfgText(p);
    ok('E4 清单点名音色配置', await p.evaluate(() => {
      const r = document.querySelector('#importReport .bk-row[data-key="mojuan.voice.v1"]');
      return r && r.querySelector('span') ? r.querySelector('span').textContent : '';
    }) === '音色配置');
    ok('E4b 警示框点明可能有密钥', /可能存着密钥/.test(text), text.slice(0, 260));
    ok('E5 点名读坏的键', text.includes(VK));
    ok('E6 不说书架进度看着是空的', !/书架、进度与设置这会儿看着是空的/.test(text));
    ok('E7 说有配置读不出来', /有 1 项配置读不出来/.test(text));
    ok('E8 归到读不出来的配置组', /读不出来的配置/.test(text));
    ok('E9 不谎报正文读不出来', !/卷正文读不出来/.test(text));
    ok('E10 副本留成说有副本', /有副本/.test(text));
    ok('E11 原键一处没动', /原键/.test(text) && /一处没动|没写回/.test(text));
    const before = await ls(p, VK);
    await closeDone(p);
    ok('E12 知道了关闭回执', !(await isBoot(p)));
    ok('E13 关闭零写入', (await ls(p, VK)) === before);
    await gotoHash(p, '#/me');
    ok('E14 设置页有常驻重开入口', await bootRow(p));
    await p.click('[data-action="boot-report"]'); await p.waitForTimeout(320);
    ok('E15 常驻入口能重开', await isBoot(p));
    await p.keyboard.press('Escape'); await p.waitForTimeout(320);
    ok('E16 Esc 关闭回执', !(await isBoot(p)));
    ok('E17 Esc 零写入', (await ls(p, VK)) === BROKEN);
    await p.click('[data-action="boot-report"]'); await p.waitForTimeout(320);
    await p.evaluate(() => {
      const b = document.querySelector('#importReport .sh-backdrop'); if (b) b.click();
    });
    await p.waitForTimeout(320);
    ok('E18 遮罩关闭回执', !(await isBoot(p)));
    ok('E19 遮罩零写入', (await ls(p, VK)) === BROKEN);
    ok('E20 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  /* ===== F：副本留不成 → 锁写回 → 下载解锁 ===== */
  {
    const { ctx, p, errs } = await scene(browser, { voice: BROKEN, breakCopy: true });
    ok('F1 仍摆回执', await isBoot(p));
    const text = await cfgText(p);
    ok('F2 据实说没副本', /没副本/.test(text) && /下载原始内容/.test(text));
    ok('F3 原键逐字未改', (await ls(p, VK)) === BROKEN);
    await closeDone(p);
    await openForm(p);
    ok('F4 锁住时表单仍可打开', await formOpen(p));
    /* 读坏后配置回默认 local，这一段表单没有密钥输入框；保存仍会走 setConfig → write */
    await p.click('[data-action="voice-save"]'); await p.waitForTimeout(360);
    ok('F5 锁住时不关表单', await formOpen(p));
    ok('F6 说的是还没留底', /还没留底/.test(await toastLog(p)), await toastLog(p));
    ok('F7 不谎报已切到', !/已切到 Azure/.test(await toastLog(p)), await toastLog(p));
    ok('F8 锁住时原键零改动', (await ls(p, VK)) === BROKEN, await ls(p, VK));

    /* 音色表单是常驻浮层：先关掉它再去墨斋点常驻入口，免得被遮罩挡住 */
    await p.evaluate(() => {
      const b = document.querySelector('#voiceModal [data-action="close-voice-config"]'); if (b) b.click();
    });
    await p.waitForTimeout(220);
    await gotoHash(p, '#/me');
    await p.click('[data-action="boot-report"]'); await p.waitForTimeout(320);
    ok('F9 常驻入口重开回执', await isBoot(p));
    await p.click('[data-action="boot-download"]'); await p.waitForTimeout(420);
    const blobs = await blobsText(p);
    ok('F10 下载内容带逐字原文', blobs.some((t) => t.includes('sk-lost-')), JSON.stringify(blobs).slice(0, 220));
    ok('F11 下载内容带 voice 分组', blobs.some((t) => t.includes('"scope": "voice"') && t.includes('mojuan.voice.v1')));
    ok('F12 下载后给解锁提示', /不再拦着存档/.test(await toastLog(p)), await toastLog(p));
    await closeDone(p);
    await gotoHash(p, '#/reader/shijing/1');
    /* 回到阅读器再走一遍真实入口重试保存，验解锁后同一趟链路能写回 */
    await openForm(p);
    ok('F13 解锁后能重新打开表单', await formOpen(p));
    await p.evaluate(() => { window.__toasts = []; });
    await p.click('[data-action="voice-save"]'); await p.waitForTimeout(360);
    const now = await ls(p, VK);
    ok('F14 解锁后表单关闭', !(await formOpen(p)));
    ok('F15 解锁后原键才被写回', now !== BROKEN && (() => { try { return JSON.parse(now).provider === 'local'; } catch (e) { return false; } })(), now);
    ok('F16 解锁后不说没能存进本机', !/音色没能存进本机|还没留底/.test(await toastLog(p)), await toastLog(p));
    ok('F17 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  /* ===== G：形状不对也不崩、同样留底 ===== */
  for (const [i, val] of ['[1,2]', 'null', '"oops"', '42'].entries()) {
    const { ctx, p, errs } = await scene(browser, { voice: val });
    ok('G' + (i * 2 + 1) + ' 形状 ' + val + ' 摆回执', await isBoot(p));
    ok('G' + (i * 2 + 2) + ' 形状 ' + val + ' 原键零改动且留副本',
      (await ls(p, VK)) === val && (await ls(p, VK + '.broken')) === val && errs.length === 0,
      errs.join(' | '));
    await ctx.close();
  }

  /* ===== H：360 与夜墨 ===== */
  {
    const narrow = await scene(browser, { voice: BROKEN, width: 360 });
    ok('H1 360 下摆回执', await isBoot(narrow.p));
    const geo = await narrow.p.evaluate(() => {
      const t = document.querySelector('#importReport .bk-title b');
      const c = document.querySelector('#importReport .sh-card');
      return { title: t ? t.textContent : '', tw: t ? t.scrollWidth : 0, cw: t ? t.clientWidth : 0,
        cardW: c ? c.getBoundingClientRect().width : 0 };
    });
    ok('H2 360 抬头未被截断', geo.tw <= geo.cw + 1 && /本机数据读不出来/.test(geo.title), JSON.stringify(geo));
    ok('H3 360 卡片在屏内', geo.cardW > 0 && geo.cardW <= 360, JSON.stringify(geo));
    ok('H4 360 无页面报错', narrow.errs.length === 0, narrow.errs.join(' | '));
    await narrow.ctx.close();

    const night = await scene(browser, { voice: BROKEN, night: true });
    ok('H5 夜墨下摆回执', await isBoot(night.p));
    const c = await night.p.evaluate(() => {
      const card = document.querySelector('#importReport .sh-card');
      const ghost = document.querySelector('#importReport .bk-acts .btn-ghost');
      const warn = document.querySelector('#importReport .bk-warn');
      const g = (x) => x ? getComputedStyle(x) : null;
      return { bg: g(card) ? g(card).backgroundColor : '', ghost: g(ghost) ? g(ghost).color : '',
        warn: g(warn) ? g(warn).color : '', theme: document.body.dataset.theme };
    });
    ok('H6 夜墨已生效', c.theme === 'night', c.theme);
    ok('H7 卡片底色与按钮文字都有可读颜色', /rgb|color\(/.test(c.bg) && /rgb|color\(/.test(c.ghost), JSON.stringify(c));
    ok('H8 警示文字有可读颜色', /rgb|color\(/.test(c.warn), JSON.stringify(c));
    ok('H9 无页面报错', night.errs.length === 0, night.errs.join(' | '));
    await night.ctx.close();
  }

  console.log('\n合计：' + pass + ' 通过，' + fail + ' 失败');
  await browser.close();
  if (fail) process.exit(1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
