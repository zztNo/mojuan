/* 墨卷 · 合并备份「先对账，再落笔」
   覆盖：对账单出现与元信息、清单与真实 merge 结果一致、读红听青、
   取消 / Esc / 遮罩零写入、确认后回执、完成重载、覆盖式恢复也摆对账单、
   坏备份与更高版本、同一份备份二次合并、360 / 夜墨、会话态不进 storage、无页面报错。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const KEY = 'mojuan.state.v1';
const EXPORTED_AT = new Date(2026, 10, 20, 10, 0).toISOString();

const LOCAL = {
  v: 5, shelf: ['b1'], lastRead: 'b1',
  localBooks: [{ id: 'L1', title: '本机卷', chapters: [{ title: '一', paras: ['本机正文'] }] }],
  progress: { b1: { ch: 2, pct: 0.2, updated: 100 } },
  listenPos: {}, finished: {}, bookmarks: { b1: [{ ch: 1, title: '本机签' }] },
  annotations: { b1: [{ ch: 1, pi: 0, text: '本机批' }] }, bookNotes: {}, covers: {},
  bookTags: {}, pinned: [], lists: [], subscriptions: [], subRead: {}, history: [],
  readLog: { '2026-11-01': 60 }, listenLog: {}, listenBooks: {}, readEvents: [],
  checkin: { last: '2026-11-01', streak: 1, days: 1, hist: ['2026-11-01'] },
  seconds: 60, listenSeconds: 0,
  settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 }
};

/* 另一台设备：藏卷多一卷、正文多一卷、进度更新、各类笔记与账都补一笔。
   注意 settings.theme 故意写成 night —— 合并绝不能把它带过来。 */
const REMOTE = {
  v: 5, shelf: ['b1', 'b2'], lastRead: 'b2',
  localBooks: [
    { id: 'L1', title: '同名卷', chapters: [{ title: '一', paras: ['另一台的'] }] },
    { id: 'L2', title: '备份卷', chapters: [{ title: '一', paras: ['远道而来的正文'] }] }
  ],
  progress: { b1: { ch: 8, pct: 0.7, updated: 200 }, b2: { ch: 3, pct: 0.1, updated: 150 } },
  listenPos: { b2: { ch: 2, charIndex: 12, sentIndex: 1, updated: 200 } },
  finished: { b2: { at: 100, ch: 3 } },
  bookmarks: { b1: [{ ch: 1, title: '本机签' }, { ch: 4, title: '备份签' }], b2: [{ ch: 1, title: '乙签' }] },
  annotations: { b1: [{ ch: 1, pi: 0, text: '本机批' }, { ch: 3, pi: 1, text: '备份批' }] },
  bookNotes: { b2: '备份那台设备写下的备注' },
  covers: { b2: { seal: '乙', c1: '#345', c2: '#123' } },
  bookTags: { b2: ['随笔'] }, pinned: ['b2'],
  lists: [{ name: '备份书单', ids: ['b2'] }], subscriptions: [{ id: 'sub1', name: '备份订阅' }],
  subRead: { b2: 1 }, history: ['远道'],
  readLog: { '2026-11-01': 60, '2026-11-02': 300 },
  listenLog: { '2026-11-03': 120 }, listenBooks: { b2: 600 },
  readEvents: [{ t: 1730419200000, id: 'b2', ch: 1 }],
  checkin: { last: '2026-11-02', streak: 2, days: 2, hist: ['2026-11-01', '2026-11-02'] },
  seconds: 900, listenSeconds: 600,
  settings: { pageMode: 'scroll', theme: 'night', paper: 'night', fs: 30, lh: 2.3, rate: 2 }
};

function backupObj(over) {
  return Object.assign({
    app: 'mojuan', version: 2, exportedAt: EXPORTED_AT,
    state: JSON.parse(JSON.stringify(REMOTE)),
    contents: {
      L1: { title: '同名卷', chapters: [{ title: '一', paras: ['另一台的'] }] },
      L2: { title: '备份卷', chapters: [{ title: '一', paras: ['远道而来的正文'] }] }
    },
    extras: { 'mojuan.sources.custom': '[{"id":"remote"}]', 'mojuan.voice.v1': '{"remote":1}' }
  }, over || {});
}

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: 940 } });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const raw = {};
  raw[KEY] = JSON.stringify(o.state || LOCAL);
  raw['mojuan.sources.custom'] = '[{"id":"local"}]';
  await p.addInitScript(seedFn, raw);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForSelector('#backupFileInput', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(520);
  return { ctx, p, errs, dialogs };
}

const snapLS = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i); o[k] = localStorage.getItem(k);
  }
  return o;
});
const readState = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));

function writeBackup(name, obj) {
  const f = path.join(os.tmpdir(), name);
  fs.writeFileSync(f, JSON.stringify(obj), 'utf8');
  return f;
}

/* 把备份塞进 file input：merge / replace 共用，返回等待浮层的选择器 */
async function feed(p, f, mode) {
  await p.evaluate((m) => { document.getElementById('backupFileInput').dataset.mode = m; }, mode || 'merge');
  await p.setInputFiles('#backupFileInput', f);
}

const rowsOf = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#backupReview .bk-row'))
  .map((r) => ({ label: r.querySelector('span').textContent.trim(),
    n: r.querySelector('b').textContent.trim(), cls: r.className })));

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const good = writeBackup('mj-bm-good.json', backupObj());

  console.log('\n[一] 对账单：出现、元信息、清单与真实合并同源');
  {
    const { ctx, p, errs, dialogs } = await scene(browser);
    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    const head = await p.evaluate(() => ({
      title: (document.querySelector('#backupReview .bk-title b') || {}).textContent || '',
      em: (document.querySelector('#backupReview .bk-title em') || {}).textContent || '',
      meta: (document.querySelector('#backupReview .bk-meta') || {}).textContent || '',
      sum: (document.querySelector('#backupReview .bk-sum') || {}).textContent || '',
      note: (document.querySelector('#backupReview .bk-note') || {}).textContent || '',
      groups: Array.from(document.querySelectorAll('#backupReview .bk-group h4')).map((h) => h.textContent),
      acts: Array.from(document.querySelectorAll('#backupReview .bk-acts button')).map((b) => b.textContent.trim()),
      focused: (document.activeElement || {}).dataset ? document.activeElement.dataset.action : '',
      inert: document.getElementById('view').hasAttribute('inert'),
      modal: (document.querySelector('#backupReview .bk-card') || {}).getAttribute
        ? document.querySelector('#backupReview .bk-card').getAttribute('aria-modal') : '',
      role: (document.querySelector('#backupReview .bk-card') || {}).getAttribute
        ? document.querySelector('#backupReview .bk-card').getAttribute('role') : ''
    }));
    ok('A1 合并不再弹原生 confirm，改摆对账浮层', dialogs.length === 0, JSON.stringify(dialogs));
    ok('A2 抬头写「合并备份 · 先看一眼 / 只补不删」', /合并备份/.test(head.title) && head.em === '只补不删', head.title + '/' + head.em);
    ok('A3 元信息写清导出日期、藏卷数与正文卷数',
      /2026 年 11 月 20 日/.test(head.meta) && /藏卷/.test(head.meta) && /本地卷正文/.test(head.meta), head.meta);
    ok('A4 汇总句说「确认后…会补进这台设备」', /确认后/.test(head.sum) && /补进这台设备/.test(head.sum), head.sum);
    ok('A5 四组标题齐全', head.groups.length === 4 && head.groups[0] === '卷与正文', head.groups.join(','));
    ok('A6 底部两枚按钮：先不合并 / 合并进本机', head.acts.length === 2 && head.acts.join('|') === '先不合并|合并进本机', head.acts.join('|'));
    ok('A7 浮层有 dialog 语义与 aria-modal', head.modal === 'true' && head.role === 'dialog', head.modal + '/' + head.role);
    ok('A8 主干已让开（inert）', head.inert === true);
    ok('A9 键盘焦点落在「合并进本机」', head.focused === 'backup-merge-go', head.focused);
    ok('A10 页脚写明「不会动」与「取大不相加」', /不会动/.test(head.note) && /取大不相加/.test(head.note), head.note);

    const rows = await rowsOf(p);
    console.log('  [debug] 清单 =', JSON.stringify(rows.map((r) => r.label + ':' + r.n)));
    const byLabel = (s) => rows.find((r) => r.label === s);
    ok('A11 补进藏卷 1 卷', byLabel('补进藏卷') && byLabel('补进藏卷').n === '1', JSON.stringify(byLabel('补进藏卷')));
    ok('A12 补进本地卷正文 1 卷（本机已有 L1 不重复）',
      byLabel('补进本地卷正文') && byLabel('补进本地卷正文').n === '1', JSON.stringify(byLabel('补进本地卷正文')));
    ok('A13 更新读墨进度 2 卷（b1 取新 + b2 新增）',
      byLabel('更新读墨进度') && byLabel('更新读墨进度').n === '2', JSON.stringify(byLabel('更新读墨进度')));
    ok('A14 补上读墨按日账 1 天', byLabel('补上读墨按日账') && byLabel('补上读墨按日账').n === '1', JSON.stringify(byLabel('补上读墨按日账')));
    ok('A15 补上听墨按日账 1 天、按卷听时 1 卷',
      byLabel('补上听墨按日账') && byLabel('补上听墨按日账').n === '1'
      && byLabel('补上按卷听时') && byLabel('补上按卷听时').n === '1',
      JSON.stringify([byLabel('补上听墨按日账'), byLabel('补上按卷听时')]));
    ok('A16 读红听青：读墨账朱砂、听墨账青竹',
      byLabel('补上读墨按日账') && /is-cinnabar/.test(byLabel('补上读墨按日账').cls)
      && byLabel('补上听墨按日账') && /is-jade/.test(byLabel('补上听墨按日账').cls),
      JSON.stringify([byLabel('补上读墨按日账'), byLabel('补上听墨按日账')]));
    ok('A17 清单里没有负数 / NaN / undefined', !rows.some((r) => /NaN|undefined|^-/.test(r.n)), JSON.stringify(rows.map((r) => r.n)));
    ok('A18 打开对账单无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 取消三路：点按钮 / Esc / 遮罩，一律零写入');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await snapLS(p);
    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]');
    await p.click('#backupReview .bk-acts [data-action="backup-merge-cancel"]');
    await p.waitForTimeout(280);
    ok('B1 点「先不合并」浮层收起', await p.evaluate(() => !document.getElementById('backupReview')));
    const after1 = await snapLS(p);
    ok('B2 localStorage 一字未改', JSON.stringify(before) === JSON.stringify(after1),
      JSON.stringify(Object.keys(after1).filter((k) => before[k] !== after1[k])));
    ok('B3 主干 inert 已撤', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));

    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(280);
    ok('B4 Esc 也能取消', await p.evaluate(() => !document.getElementById('backupReview')));
    ok('B5 Esc 后仍然零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));

    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]');
    await p.evaluate(() => document.querySelector('#backupReview .sh-backdrop').click());
    await p.waitForTimeout(280);
    ok('B6 点遮罩也能取消', await p.evaluate(() => !document.getElementById('backupReview')));
    ok('B7 遮罩后仍然零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));
    ok('B8 取消三路无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 确认 → 回执：清单同一份，账真落盘，完成才重载');
  {
    const { ctx, p, errs } = await scene(browser);
    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]');
    const preview = await rowsOf(p);
    await p.click('#backupReview .bk-acts [data-action="backup-merge-go"]');
    await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
    const receipt = await rowsOf(p);
    const head = await p.evaluate(() => ({
      title: (document.querySelector('#backupReview .bk-title b') || {}).textContent || '',
      em: (document.querySelector('#backupReview .bk-title em') || {}).textContent || '',
      sum: (document.querySelector('#backupReview .bk-sum') || {}).textContent || '',
      note: (document.querySelector('#backupReview .bk-note') || {}).textContent || '',
      acts: Array.from(document.querySelectorAll('#backupReview .bk-acts button')).map((b) => b.textContent.trim())
    }));
    ok('C1 抬头改口「合并完成 / 回执」', head.title === '合并完成' && head.em === '回执', head.title + '/' + head.em);
    ok('C2 汇总句改说「已经写进这台设备」', /已经写进这台设备/.test(head.sum), head.sum);
    ok('C3 页脚提示点「完成」重新载入', /重新载入墨卷/.test(head.note), head.note);
    ok('C4 底部只剩一枚「完成」', head.acts.length === 1 && head.acts[0] === '完成', head.acts.join('|'));
    ok('C5 回执清单与预览逐项一致（只多一个 +）',
      preview.length === receipt.length && preview.every((r, i) =>
        r.label === receipt[i].label && receipt[i].n === '+' + r.n), JSON.stringify([preview.length, receipt.length]));
    const st = await readState(p);
    ok('C6 藏卷真的取了并集、本机顺序不动', st.shelf && st.shelf[0] === 'b1' && st.shelf.indexOf('b2') > 0, JSON.stringify(st.shelf));
    ok('C7 进度取 updated 更新的那份', st.progress && st.progress.b1 && st.progress.b1.ch === 8, JSON.stringify(st.progress && st.progress.b1));
    ok('C8 设置没被备份的夜墨覆盖', st.settings && st.settings.theme === 'day' && st.settings.fs === 19, JSON.stringify(st.settings));
    ok('C9 本机书源配置没动', (await p.evaluate(() => localStorage.getItem('mojuan.sources.custom'))) === '[{"id":"local"}]');
    ok('C10 本机音色配置没被写成备份的', await p.evaluate(() => localStorage.getItem('mojuan.voice.v1') === null));
    ok('C11 读墨时长取大不相加', st.seconds === 900, String(st.seconds));
    ok('C12 同一天按日账取大（11-01 仍是 60）', st.readLog && st.readLog['2026-11-01'] === 60, JSON.stringify(st.readLog));
    ok('C13 合并时没有新增 storage 键', Object.keys(await snapLS(p)).every((k) => /^mojuan\.(state|covers|sources|voice|content)/.test(k)),
      JSON.stringify(Object.keys(await snapLS(p))));
    ok('C14 回执阶段无页面报错', errs.length === 0, errs.join(' | '));

    await p.click('#backupReview .bk-acts [data-action="backup-receipt-done"]');
    await p.waitForTimeout(900);
    ok('C15 点「完成」后浮层随重载消失', await p.evaluate(() => !document.getElementById('backupReview')));
    const st2 = await readState(p);
    ok('C16 重载后合并结果仍在', st2.shelf && st2.shelf.indexOf('b2') > 0 && st2.seconds === 900, JSON.stringify(st2.shelf));
    await ctx.close();
  }

  console.log('\n[四] 边界：覆盖式恢复也摆对账单、坏备份、二次合并、缺导出时间');
  {
    const { ctx, p, errs, dialogs } = await scene(browser);
    const before = await snapLS(p);
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    ok('D1 覆盖式恢复不再弹原生 confirm', dialogs.length === 0, JSON.stringify(dialogs));
    ok('D2 覆盖式恢复改摆「会整份换掉」的对账单', await p.evaluate(() => {
      const t = (document.querySelector('#backupReview .bk-title b') || {}).textContent || '';
      return /覆盖恢复/.test(t) && !!document.querySelector('#backupReview .bk-warn');
    }));
    await p.click('#backupReview .bk-acts [data-action="backup-overwrite-cancel"]');
    await p.waitForTimeout(260);
    ok('D2b 覆盖式取消同样零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await snapLS(p);
    const hi = writeBackup('mj-bm-hi.json', backupObj({ version: 99 }));
    const wrong = writeBackup('mj-bm-wrong.json', { hello: 'world' });
    await feed(p, hi, 'merge'); await p.waitForTimeout(350);
    ok('D3 更高版本备份被拒且不摆浮层', await p.evaluate(() => !document.getElementById('backupReview')));
    await feed(p, wrong, 'merge'); await p.waitForTimeout(350);
    ok('D4 非墨卷 JSON 被拒且不摆浮层', await p.evaluate(() => !document.getElementById('backupReview')));
    const bad = path.join(os.tmpdir(), 'mj-bm-bad.json');
    fs.writeFileSync(bad, '{not json', 'utf8');
    await feed(p, bad, 'merge'); await p.waitForTimeout(350);
    ok('D5 坏 JSON 被拒且不摆浮层', await p.evaluate(() => !document.getElementById('backupReview')));
    ok('D6 三种坏备份全程零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));
    ok('D7 坏备份无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    /* 本机已经有备份里的一切：清单应老实说「没有可补的」 */
    const full = writeBackup('mj-bm-full.json', backupObj({
      state: JSON.parse(JSON.stringify(LOCAL)),
      contents: { L1: { title: '本机卷', chapters: [{ title: '一', paras: ['本机正文'] }] } }
    }));
    await feed(p, full, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    const empty = await p.evaluate(() => ({
      has: !!document.querySelector('#backupReview .bk-empty'),
      text: (document.querySelector('#backupReview .bk-empty') || {}).textContent || '',
      rows: document.querySelectorAll('#backupReview .bk-row').length
    }));
    ok('D8 没有可补的内容时老实说清，不编数字', empty.has && /没有本机还缺的内容/.test(empty.text), JSON.stringify(empty));
    ok('D9 空清单不摆一行假数字', empty.rows === 0, String(empty.rows));
    const noTime = writeBackup('mj-bm-notime.json', backupObj({ exportedAt: 'not-a-date' }));
    await p.click('#backupReview .bk-acts [data-action="backup-merge-cancel"]');
    await p.waitForTimeout(260);
    await feed(p, noTime, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    ok('D10 导出时间是脏值就写「导出时间未记下」', /导出时间未记下/.test(await p.evaluate(() => document.querySelector('#backupReview .bk-meta').textContent)));
    ok('D11 边界场景无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 版式：360 窄屏 / 夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360 });
    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]');
    const box = await p.evaluate(() => {
      const c = document.querySelector('#backupReview .bk-card').getBoundingClientRect();
      const grid = getComputedStyle(document.querySelector('#backupReview .bk-grid'));
      return { left: c.left, right: c.right, w: c.width, cols: grid.gridTemplateColumns,
        bodyW: document.body.scrollWidth, vw: window.innerWidth };
    });
    ok('E1 360 下卡片完整在屏内', box.left >= 0 && box.right <= 360, JSON.stringify(box));
    ok('E2 360 下清单收成单列', !/\s/.test(box.cols.trim()) || box.cols.split(' ').length === 1, box.cols);
    ok('E3 360 下页面没有横向溢出', box.bodyW <= box.vw + 1, JSON.stringify([box.bodyW, box.vw]));
    ok('E4 窄屏两枚按钮仍完整可见', await p.evaluate(() =>
      Array.from(document.querySelectorAll('#backupReview .bk-acts button')).every((b) => b.getBoundingClientRect().width > 40)));
    ok('E5 窄屏无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { state: Object.assign({}, LOCAL, {
      settings: { pageMode: 'scroll', theme: 'night', paper: 'night', fs: 19, lh: 2, rate: 1 }
    }) });
    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]');
    const colors = await p.evaluate(() => {
      const j = document.querySelector('#backupReview .bk-row.is-jade b');
      const c = document.querySelector('#backupReview .bk-row.is-cinnabar b');
      const em = document.querySelector('#backupReview .bk-title em');
      return { jade: j ? getComputedStyle(j).color : '', cin: c ? getComputedStyle(c).color : '',
        em: em ? getComputedStyle(em).color : '' };
    });
    ok('E6 夜墨下青竹数字提亮（带 #fff 混合）', /color\(srgb|rgb\(/.test(colors.jade), colors.jade);
    ok('E7 夜墨下朱砂数字与「只补不删」小签都提亮', /color\(srgb|rgb\(/.test(colors.cin) && /color\(srgb|rgb\(/.test(colors.em), JSON.stringify(colors));
    ok('E8 夜墨无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n合并备份对账专项：' + pass + ' PASS / ' + fail + ' FAIL');
  if (fail) process.exit(1);
})().catch((e) => { console.error('测试异常：', e.stack || e.message); process.exit(1); });
