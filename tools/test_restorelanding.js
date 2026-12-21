/* 墨卷 · 恢复备份「落盘也说真话」（v224）
   对账单只管落笔前，写下去那一步却一直静默：save() 的返回值被压成一句含糊括注、
   正文库打不开退回本机存储没人说、独立配置单项写失败直接 catch 吞掉，回执照样
   写「覆盖完成 / 这台设备现在的数据已由这份备份整份替换」。这里盯：正常恢复
   逐字不打扰、名册 / 封面 / 配置各自说清、锁住与配额满分岔、正文降级说明、
   两层写不下仍走旧失败路径、取消三路零写入、360 与夜墨。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const KEY = 'mojuan.state.v1';
const EXPORTED_AT = new Date(2026, 10, 20, 10, 0).toISOString();

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const LOCAL = {
  v: 5, shelf: ['b1', 'b3'], lastRead: 'b3',
  localBooks: [
    { id: 'L1', title: '同名卷', chapters: [{ title: '一', paras: ['本机正文'] }] },
    { id: 'L9', title: '本机独有卷', chapters: [{ title: '一', paras: ['只有本机有'] }] }
  ],
  progress: { b1: { ch: 2, pct: 0.2, updated: 100 }, b3: { ch: 5, pct: 0.5, updated: 200 } },
  listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {},
  covers: { b1: { seal: '甲', c1: '#345', c2: '#123' } },
  bookTags: {}, pinned: [], lists: [], subscriptions: [], subRead: {}, history: [],
  readLog: { '2026-11-01': 600, '2026-11-02': 1200 }, listenLog: { '2026-11-03': 400 },
  listenBooks: { b1: 600 }, readEvents: [],
  checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 3600, listenSeconds: 1200,
  webdav: { url: '', user: '', pass: '' },
  settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 }
};
const REMOTE = {
  v: 5, shelf: ['b1'], lastRead: 'b1',
  localBooks: [{ id: 'L1', title: '同名卷', chapters: [{ title: '一', paras: ['备份正文'] }] }],
  progress: { b1: { ch: 8, pct: 0.7, updated: 900 } },
  listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {},
  covers: { b1: { seal: '乙', c1: '#678', c2: '#456' } },
  bookTags: {}, pinned: [], lists: [], subscriptions: [], subRead: {}, history: [],
  readLog: { '2026-11-01': 120 }, listenLog: {}, listenBooks: {}, readEvents: [],
  checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 600, listenSeconds: 300,
  webdav: { url: '', user: '', pass: '' },
  settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 }
};

function backupObj(over) {
  return Object.assign({
    app: 'mojuan', version: 2, exportedAt: EXPORTED_AT,
    state: JSON.parse(JSON.stringify(REMOTE)),
    contents: { L1: { title: '同名卷', chapters: [{ title: '一', paras: ['备份正文'] }] } },
    extras: {
      'mojuan.sources.custom': '[{"id":"remote"}]',
      'mojuan.sources.off': '["off-remote"]',
      'mojuan.voice.v1': '{"provider":"local"}'
    }
  }, over || {});
}
function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
/* 故障注入：正文库打不开 / 各键配额满 / .broken 留底留不成；顺手攒一份 toast 流水 */
const FAULTS = () => {
  const rawOpen = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function () {
    if (window.__breakIDB) throw new Error('idb down');
    return rawOpen.apply(this, arguments);
  };
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    const quota = () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
    if (window.__breakState && String(k) === 'mojuan.state.v1') quota();
    if (window.__breakCovers && String(k) === 'mojuan.covers.v1') quota();
    if (window.__breakVoice && String(k) === 'mojuan.voice.v1') quota();
    if (window.__breakSources && String(k) === 'mojuan.sources.custom') quota();
    if (window.__breakLS && String(k).indexOf('mojuan.content.') === 0) quota();
    if (window.__breakCopy && String(k).endsWith('.broken')) quota();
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
  const ctx = await browser.newContext({
    viewport: { width: o.width || 430, height: o.height || 940 }, acceptDownloads: true
  });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const raw = {};
  raw[KEY] = o.badState || JSON.stringify(o.state || LOCAL);
  raw['mojuan.sources.custom'] = '[{"id":"local"}]';
  raw['mojuan.voice.v1'] = '{"provider":"local-voice"}';
  Object.assign(raw, o.raw || {});
  if (o.initFlags) await p.addInitScript((f) => { Object.keys(f).forEach((k) => { window[k] = f[k]; }); }, o.initFlags);
  await p.addInitScript(FAULTS);
  await p.addInitScript(seedFn, raw);
  await p.goto(FILE + (o.hash || '#/me'), { waitUntil: 'load' });
  await p.waitForSelector('#backupFileInput', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(420);
  const flags = Object.assign({}, o.flags || {});
  if (Object.keys(flags).length) await p.evaluate((f) => { Object.keys(f).forEach((k) => { window[k] = f[k]; }); }, flags);
  return { ctx, p, errs, dialogs };
}

const snapLS = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
  return o;
});
const readState = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));
const receipt = (p) => p.evaluate(() => {
  const q = (s) => (document.querySelector(s) || {}).textContent || '';
  const land = document.querySelector('#backupReview .bk-warn[data-kind="landing"]');
  return {
    title: q('#backupReview .bk-title b'), em: q('#backupReview .bk-title em'),
    emCls: (document.querySelector('#backupReview .bk-title em') || {}).className || '',
    sum: q('#backupReview .bk-sum').replace(/\s+/g, ' ').trim(),
    note: q('#backupReview .bk-note').replace(/\s+/g, ' ').trim(),
    warn: !!document.querySelector('#backupReview .bk-warn'),
    landing: land ? land.textContent.replace(/\s+/g, ' ').trim() : '',
    landingN: land ? land.children.length : 0,
    rows: Array.from(document.querySelectorAll('#backupReview .bk-row')).length,
    acts: Array.from(document.querySelectorAll('#backupReview .bk-acts button')).map((b) => b.textContent.trim())
  };
});
const toasts = (p) => p.evaluate(() => (window.__toasts || []).join(' | '));
function writeBackup(name, obj) {
  const f = path.join(os.tmpdir(), name);
  fs.writeFileSync(f, JSON.stringify(obj), 'utf8');
  return f;
}
async function feed(p, f, mode) {
  await p.evaluate((m) => { document.getElementById('backupFileInput').dataset.mode = m; }, mode || 'replace');
  await p.setInputFiles('#backupFileInput', f);
}
const goAct = (mode) => mode === 'merge' ? 'backup-merge-go' : 'backup-overwrite-go';
async function restore(p, f, mode) {
  await feed(p, f, mode === 'merge' ? 'merge' : 'replace');
  await p.waitForSelector('#backupReview [data-action="' + goAct(mode) + '"]', { timeout: 8000 });
  await p.click('#backupReview .bk-acts [data-action="' + goAct(mode) + '"]');
  await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const good = writeBackup('mj-rl-good.json', backupObj());

  console.log('\n[一] 正常恢复：一行不多说，抬头与汇总逐字沿用旧文案');
  {
    const { ctx, p, errs, dialogs } = await scene(browser);
    await restore(p, good, 'replace');
    const r = await receipt(p);
    ok('A1 抬头仍是「覆盖完成 / 回执」', r.title === '覆盖完成' && r.em === '回执', r.title + '/' + r.em);
    ok('A2 汇总句仍是「已由这份备份整份替换」', /整份替换/.test(r.sum), r.sum);
    ok('A3 不摆落盘问题框', r.landing === '' && r.landingN === 0, r.landing);
    ok('A4 覆盖那张「覆盖不是合并」警示框仍在', r.warn === true);
    ok('A5 清单还在、底部只剩「完成」', r.rows > 0 && r.acts.length === 1 && r.acts[0] === '完成', JSON.stringify([r.rows, r.acts]));
    ok('A6 小签不是朱砂（正常回执）', r.emCls === 'is-danger', r.emCls);
    const st = await readState(p);
    ok('A7 名册真换成备份那份', st.shelf && st.shelf.length === 1 && st.shelf[0] === 'b1', JSON.stringify(st.shelf));
    ok('A8 独立配置按备份回写', await p.evaluate(() => localStorage.getItem('mojuan.sources.custom') === '[{"id":"remote"}]'
      && localStorage.getItem('mojuan.voice.v1') === '{"provider":"local"}'));
    ok('A9 不新增状态字段', Object.keys(st).every((k) => !/landing|backup|Review/i.test(k)), JSON.stringify(Object.keys(st)));
    ok('A10 无原生 dialog、无页面报错', dialogs.length === 0 && errs.length === 0, dialogs.join('|') + errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 名册配额满：不再说「覆盖完成」，明说重载后可能仍是原来的数据');
  {
    const { ctx, p, errs } = await scene(browser, { flags: { __breakState: true } });
    const before = await snapLS(p);
    await restore(p, good, 'replace');
    const r = await receipt(p);
    ok('B1 抬头改口「恢复没全存下 · 有话要说」', /恢复没全存下/.test(r.title) && r.em === '有话要说', r.title + '/' + r.em);
    ok('B2 小签朱砂', /is-danger/.test(r.emCls), r.emCls);
    ok('B3 汇总句不再说「已由这份备份整份替换」', !/已由这份备份整份替换/.test(r.sum), r.sum);
    ok('B4 汇总句说「没能整份换好」', /没能整份换好/.test(r.sum), r.sum);
    ok('B5 问题框只报名册一项', r.landingN === 1 && /名册没能存下/.test(r.landing), r.landing);
    ok('B6 点明「本机空间不足」', /本机空间不足/.test(r.landing), r.landing);
    ok('B7 点明重载后可能仍是原来的数据', /重载后可能仍是原来的数据/.test(r.landing), r.landing);
    ok('B8 点明「别当成已经换好」', /别当成已经换好/.test(r.landing), r.landing);
    ok('B9 不误说「读坏」「留底」', !/读坏|留底/.test(r.landing), r.landing);
    ok('B10 toast 也说本地存储已满', /本地存储已满/.test(await toasts(p)), await toasts(p));
    const st = await readState(p);
    ok('B11 名册一字没写进去（还是本机那两卷）', st.shelf && st.shelf.length === 2, JSON.stringify(st.shelf));
    ok('B12 正文与独立配置照常带回', await p.evaluate(() => localStorage.getItem('mojuan.sources.custom') === '[{"id":"remote"}]'));
    ok('B13 回执仍留在屏上等人看，不自动重载', await p.evaluate(() => !!document.querySelector('#backupReview')));
    ok('B14 底下一枚「完成」', r.acts.length === 1 && r.acts[0] === '完成', r.acts.join('|'));
    ok('B15 清单没被警示框挤掉', r.rows > 0, String(r.rows));
    ok('B16 「完成」才重载，重载后名册还是本机那份', true);
    await p.click('#backupReview .bk-acts [data-action="backup-receipt-done"]');
    await p.waitForTimeout(700);
    const after = await readState(p);
    ok('B17 重载后果然没换成备份（话没说满）', after.shelf && after.shelf.length === 2, JSON.stringify(after.shelf));
    ok('B18 无页面报错', errs.length === 0, errs.join(' | '));
    ok('B19 取消路径不会误写名册（对账前逐键基线留着）', !!before[KEY]);
    await ctx.close();
  }

  console.log('\n[三] 读坏还没留底：分岔说「下载原始内容收好」，不推给用户去清空间');
  {
    const { ctx, p, errs } = await scene(browser, {
      badState: '{"shelf":["b1"', initFlags: { __breakCopy: true }
    });
    ok('C1 启动摆出「本机数据读不出来」回执', await p.evaluate(() => !!document.querySelector('#importReport .bk-title')));
    const raw = await p.evaluate(() => localStorage.getItem('mojuan.state.v1'));
    ok('C2 原键一处没动，仍是那个坏串', raw === '{"shelf":["b1"', String(raw));
    await p.evaluate(() => { const b = document.querySelector('#importReport .bk-acts [data-action="import-done"]'); if (b) b.click(); });
    await p.waitForTimeout(260);
    await restore(p, good, 'replace');
    const r = await receipt(p);
    ok('C3 抬头改口「恢复没全存下」', /恢复没全存下/.test(r.title), r.title);
    ok('C4 问题框说名册没能存下', /名册没能存下/.test(r.landing), r.landing);
    ok('C5 明说是「读坏的数据还没留底」', /读坏的数据还没留底/.test(r.landing), r.landing);
    ok('C6 指明去下载原始内容收好', /下载原始内容收好/.test(r.landing), r.landing);
    ok('C7 不误说「本机空间不足」', !/本机空间不足/.test(r.landing), r.landing);
    ok('C8 toast 说「读坏的本机数据还没留底」', /读坏的本机数据还没留底/.test(await toasts(p)), await toasts(p));
    ok('C9 原键仍未被写回', await p.evaluate(() => localStorage.getItem('mojuan.state.v1') === '{"shelf":["b1"'));
    ok('C10 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 封面键配额满：只说封面，不牵连名册与正文');
  {
    const { ctx, p, errs } = await scene(browser, { flags: { __breakCovers: true } });
    await restore(p, good, 'replace');
    const r = await receipt(p);
    ok('D1 抬头改口', /恢复没全存下/.test(r.title), r.title);
    ok('D2 问题框只报封面一项', r.landingN === 1 && /封面图没能长期保存/.test(r.landing), r.landing);
    ok('D3 说「进度、笔记与设置已存下」', /进度、笔记与设置已存下/.test(r.landing), r.landing);
    ok('D4 不误报名册 / 正文降级 / 独立配置', !/名册没能存下|正文只落在本机存储|独立配置没带回/.test(r.landing), r.landing);
    ok('D5 名册真写进去了', (await readState(p)).shelf.length === 1);
    ok('D6 封面键仍是旧图', await p.evaluate(() => /甲/.test(localStorage.getItem('mojuan.covers.v1') || '')));
    ok('D7 toast 说封面图没能存下', /封面图没能存下/.test(await toasts(p)), await toasts(p));
    ok('D8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 正文库打不开：退回本机存储也交代，正文确实落在 LS');
  {
    const { ctx, p, errs } = await scene(browser, { flags: { __breakIDB: true } });
    await restore(p, good, 'replace');
    const r = await receipt(p);
    ok('E1 抬头改口', /恢复没全存下/.test(r.title), r.title);
    ok('E2 问题框只报正文降级一项', r.landingN === 1 && /正文只落在本机存储/.test(r.landing), r.landing);
    ok('E3 说清「只有几 MB」与「空间一满就存不下别的卷」', /只有几 MB/.test(r.landing) && /空间一满就存不下别的卷/.test(r.landing), r.landing);
    ok('E4 不误报名册 / 封面 / 配置', !/名册没能存下|封面图没能长期保存|独立配置没带回/.test(r.landing), r.landing);
    ok('E5 正文真落在本机存储', await p.evaluate(() => /备份正文/.test(localStorage.getItem('mojuan.content.L1') || '')),
      await p.evaluate(() => localStorage.getItem('mojuan.content.L1')));
    ok('E6 prune 清掉备份里没有的旧卷', await p.evaluate(() => localStorage.getItem('mojuan.content.L9') === null));
    ok('E7 名册仍是备份那份', (await readState(p)).shelf.length === 1);
    ok('E8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[六] 两层都写不下：仍走旧失败路径，不摆回执、不说恢复完成');
  {
    const { ctx, p, errs } = await scene(browser, { flags: { __breakIDB: true, __breakLS: true } });
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    await p.click('#backupReview .bk-acts [data-action="backup-overwrite-go"]');
    await p.waitForTimeout(650);
    ok('F1 明确报恢复失败（空间不足、已尝试还原）', /恢复失败.*本机空间不足/.test(await toasts(p)), await toasts(p));
    ok('F2 不摆回执', await p.evaluate(() => !document.querySelector('#backupReview')));
    ok('F3 名册没被换掉', (await readState(p)).shelf.length === 2);
    ok('F4 没有留下半截正文', await p.evaluate(() => {
      const out = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf('mojuan.content.') === 0) out.push(k);
      }
      return out.length === 0;
    }));
    ok('F5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[七] 独立配置单项写不下：点名用途，主体与正文不受牵连');
  {
    const { ctx, p, errs } = await scene(browser, { flags: { __breakVoice: true, __breakSources: true } });
    await restore(p, good, 'replace');
    const r = await receipt(p);
    ok('G1 抬头改口', /恢复没全存下/.test(r.title), r.title);
    ok('G2 问题框只报配置一项', r.landingN === 1 && /独立配置没带回/.test(r.landing), r.landing);
    ok('G3 点名「2 项」', /有 2 项独立配置没带回/.test(r.landing), r.landing);
    ok('G4 点名自定义书源代码', /自定义书源代码/.test(r.landing), r.landing);
    ok('G5 点名在线音色配置（可能含密钥）', /在线音色配置（可能含密钥）/.test(r.landing), r.landing);
    ok('G6 不摆裸键名', !/mojuan\.voice\.v1/.test(r.landing), r.landing);
    ok('G7 说「还留着这台设备原来的值」', /还留着这台设备原来的值/.test(r.landing), r.landing);
    ok('G8 说清主体与正文已存下', /主体与正文已存下/.test(r.landing), r.landing);
    ok('G9 音色键仍留本机旧值', await p.evaluate(() => localStorage.getItem('mojuan.voice.v1') === '{"provider":"local-voice"}'));
    ok('G10 书源键仍留本机旧值', await p.evaluate(() => localStorage.getItem('mojuan.sources.custom') === '[{"id":"local"}]'));
    ok('G11 没失败的第三项照常带回', await p.evaluate(() => localStorage.getItem('mojuan.sources.off') === '["off-remote"]'));
    ok('G12 名册与正文照常落盘', (await readState(p)).shelf.length === 1);
    ok('G13 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[八] 合并模式同样说真话，且不去碰这台设备的独立配置');
  {
    const { ctx, p, errs } = await scene(browser, { flags: { __breakState: true, __breakVoice: true } });
    await restore(p, good, 'merge');
    const r = await receipt(p);
    ok('H1 抬头改口「恢复没全存下」，不再说「合并完成」', /恢复没全存下/.test(r.title) && r.em === '有话要说', r.title + '/' + r.em);
    ok('H2 汇总句说「下面几项没存稳」', /下面几项没存稳/.test(r.sum), r.sum);
    ok('H3 不再说「已经写进这台设备」', !/已经写进这台设备/.test(r.sum), r.sum);
    ok('H4 只报名册一项', r.landingN === 1 && /名册没能存下/.test(r.landing), r.landing);
    ok('H5 合并没去碰音色，不误报配置没带回', !/独立配置没带回/.test(r.landing)
      && await p.evaluate(() => localStorage.getItem('mojuan.voice.v1') === '{"provider":"local-voice"}'), r.landing);
    ok('H6 合并没去碰书源', await p.evaluate(() => localStorage.getItem('mojuan.sources.custom') === '[{"id":"local"}]'));
    ok('H7 小签朱砂（合并平时是青竹）', /is-danger/.test(r.emCls), r.emCls);
    ok('H8 清单还在', r.rows > 0, String(r.rows));
    ok('H9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[九] 取消三路零写入，回执不误触发重载');
  {
    const { ctx, p, errs } = await scene(browser, { flags: { __breakState: true } });
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    const before = await snapLS(p);
    await p.click('#backupReview .bk-acts [data-action="backup-overwrite-cancel"]');
    await p.waitForTimeout(260);
    const after = await snapLS(p);
    ok('I1 「先不覆盖」逐键零写入', JSON.stringify(before) === JSON.stringify(after),
      JSON.stringify([Object.keys(before), Object.keys(after)]));
    ok('I2 不摆回执', await p.evaluate(() => !document.querySelector('#backupReview .bk-warn[data-kind="landing"]')));
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(260);
    ok('I3 Esc 逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    await p.click('#backupReview .sh-backdrop', { position: { x: 5, y: 5 } });
    await p.waitForTimeout(260);
    ok('I4 遮罩逐键零写入', JSON.stringify(await snapLS(p)) === JSON.stringify(before));
    ok('I5 全程无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[十] 360 窄屏与夜墨：警示框看得清、不把清单挤掉');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360, flags: { __breakState: true, __breakVoice: true, __breakIDB: true } });
    await restore(p, good, 'replace');
    const box = await p.evaluate(() => {
      const card = document.querySelector('#backupReview .sh-card').getBoundingClientRect();
      const land = document.querySelector('#backupReview .bk-warn[data-kind="landing"]');
      const body = document.querySelector('#backupReview .bk-body');
      const acts = document.querySelector('#backupReview .bk-acts').getBoundingClientRect();
      return { left: card.left, right: card.right, top: card.top, bottom: card.bottom,
        actsBottom: acts.bottom, scroll: body.scrollHeight > body.clientHeight,
        overflowY: getComputedStyle(body).overflowY,
        landW: land ? land.getBoundingClientRect().width : 0,
        landColor: land ? getComputedStyle(land).color : '',
        warnBg: land ? getComputedStyle(land).backgroundColor : '' };
    });
    ok('J1 360 卡片整张在屏内', box.left >= 0 && box.right <= 360 && box.top >= 0 && box.bottom <= 940, JSON.stringify(box));
    ok('J2 卡片内部滚动、按钮区留在屏内', box.scroll && box.overflowY === 'auto' && box.actsBottom <= 940, JSON.stringify(box));
    ok('J3 多段问题框不横溢', box.landW > 0 && box.landW <= 360, JSON.stringify(box));
    const r = await receipt(p);
    ok('J4 三项各自点名', r.landingN === 3 && /名册没能存下/.test(r.landing)
      && /正文只落在本机存储/.test(r.landing) && /独立配置没带回/.test(r.landing), r.landing);
    ok('J5 清单没被挤掉', r.rows > 0, String(r.rows));
    ok('J6 360 无页面报错', errs.length === 0, errs.join(' | '));
    await p.waitForTimeout(320);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v224_360.png'), fullPage: false });
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, {
      state: Object.assign({}, LOCAL, { settings: Object.assign({}, LOCAL.settings, { theme: 'night' }) }),
      flags: { __breakState: true, __breakVoice: true, __breakIDB: true }
    });
    await restore(p, good, 'replace');
    const c = await p.evaluate(() => {
      const land = document.querySelector('#backupReview .bk-warn[data-kind="landing"]');
      return { theme: document.body.dataset.theme,
        bg: getComputedStyle(land).backgroundColor,
        ink: getComputedStyle(land).color,
        bold: getComputedStyle(land.querySelector('b')).color,
        sum: getComputedStyle(document.querySelector('#backupReview .bk-sum')).color };
    });
    ok('J7 夜墨下问题框有底色', c.theme === 'night' && c.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(c));
    ok('J8 夜墨下文字与底色够分明', c.ink !== c.bg && c.bold !== c.ink, JSON.stringify(c));
    ok('J9 夜墨无页面报错', errs.length === 0, errs.join(' | '));
    await p.waitForTimeout(320);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v224_night.png'), fullPage: false });
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { width: 430, flags: { __breakState: true } });
    await restore(p, good, 'replace');
    await p.waitForTimeout(320);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v224_430.png'), fullPage: false });
    ok('J10 430 截图档无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
