/* 墨卷 · 覆盖式恢复「先看清会丢什么，再落笔」
   覆盖：对账单出现与元信息、会丢 / 会换两组清单与真实落盘同源、读红听青、
   取消三路零写入、确认后回执与完成重载、坏备份零写入、空清单不编数字、
   360 / 夜墨、合并路径不受影响、无页面报错。 */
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

/* 本机：藏卷两卷、两卷本地正文、各样笔记与两天的账都齐 */
const LOCAL = {
  v: 5, shelf: ['b1', 'b3'], lastRead: 'b3',
  localBooks: [
    { id: 'L1', title: '同名卷', chapters: [{ title: '一', paras: ['本机正文'] }] },
    { id: 'L9', title: '本机独有卷', chapters: [{ title: '一', paras: ['只有本机有'] }] }
  ],
  progress: { b1: { ch: 2, pct: 0.2, updated: 100 }, b3: { ch: 5, pct: 0.5, updated: 200 } },
  listenPos: { b3: { ch: 2, charIndex: 12, sentIndex: 1, updated: 200 } },
  finished: { b3: { at: 100, ch: 5 } },
  bookmarks: { b1: [{ ch: 1, title: '本机签一' }, { ch: 2, title: '本机签二' }], b3: [{ ch: 1, title: '本机签三' }] },
  annotations: { b1: [{ ch: 1, pi: 0, text: '本机批一', color: 'jade' }, { ch: 2, pi: 0, text: '本机批二', color: 'gold' }] },
  bookNotes: { b1: '本机备注', b3: '另一条备注' },
  covers: { b1: { seal: '甲', c1: '#345', c2: '#123' } },
  bookTags: { b3: ['随笔'] }, pinned: ['b3'],
  lists: [{ name: '本机书单', ids: ['b3'] }], subscriptions: [{ id: 's1', name: '本机订阅' }],
  subRead: {}, history: [],
  readLog: { '2026-11-01': 600, '2026-11-02': 1200 },
  listenLog: { '2026-11-03': 400, '2026-11-04': 200 },
  listenBooks: { b1: 600, b3: 300 },
  readEvents: [{ t: 1730419200000, id: 'b3', ch: 1 }, { t: 1730505600000, id: 'b1', ch: 2 }],
  checkin: { last: '2026-11-02', streak: 2, days: 2, hist: ['2026-11-01', '2026-11-02'] },
  seconds: 3600, listenSeconds: 1200,
  webdav: { url: 'https://dav.example.test/bak.json', user: 'u', pass: 'p' },
  settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 }
};

/* 备份：更早、更少的一台设备。同名的那几项故意写成不同的值，
   覆盖式该「按备份那份记」，不取大、不相加。 */
const REMOTE = {
  v: 5, shelf: ['b1'], lastRead: 'b1',
  localBooks: [{ id: 'L1', title: '同名卷', chapters: [{ title: '一', paras: ['备份正文'] }] }],
  progress: { b1: { ch: 8, pct: 0.7, updated: 900 } },
  listenPos: {}, finished: {}, bookmarks: { b1: [{ ch: 1, title: '备份签' }] },
  annotations: {}, bookNotes: {}, covers: {}, bookTags: {}, pinned: [],
  lists: [], subscriptions: [], subRead: {}, history: [],
  readLog: { '2026-11-01': 120 }, listenLog: { '2026-11-03': 60 }, listenBooks: { b1: 90 },
  readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] },
  seconds: 600, listenSeconds: 300,
  webdav: { url: '', user: '', pass: '' },
  settings: { pageMode: 'scroll', theme: 'night', paper: 'night', fs: 30, lh: 2.3, rate: 2 }
};

function backupObj(over) {
  return Object.assign({
    app: 'mojuan', version: 2, exportedAt: EXPORTED_AT,
    state: JSON.parse(JSON.stringify(REMOTE)),
    contents: { L1: { title: '同名卷', chapters: [{ title: '一', paras: ['备份正文'] }] } },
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

async function feed(p, f, mode) {
  await p.evaluate((m) => { document.getElementById('backupFileInput').dataset.mode = m; }, mode || 'replace');
  await p.setInputFiles('#backupFileInput', f);
}

const rowsOf = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#backupReview .bk-row'))
  .map((r) => ({ label: r.querySelector('span').textContent.trim(),
    n: r.querySelector('b').textContent.trim(), cls: r.className })));

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const good = writeBackup('mj-bo-good.json', backupObj());

  console.log('\n[一] 对账单：不弹原生 confirm，元信息、口径、清单都说清');
  {
    const { ctx, p, errs, dialogs } = await scene(browser);
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    const head = await p.evaluate(() => ({
      title: (document.querySelector('#backupReview .bk-title b') || {}).textContent || '',
      em: (document.querySelector('#backupReview .bk-title em') || {}).textContent || '',
      emCls: (document.querySelector('#backupReview .bk-title em') || {}).className || '',
      meta: (document.querySelector('#backupReview .bk-meta') || {}).textContent || '',
      warn: (document.querySelector('#backupReview .bk-warn') || {}).textContent || '',
      sum: (document.querySelector('#backupReview .bk-sum') || {}).textContent || '',
      note: (document.querySelector('#backupReview .bk-note') || {}).textContent || '',
      groups: Array.from(document.querySelectorAll('#backupReview .bk-group h4')).map((h) => h.textContent),
      acts: Array.from(document.querySelectorAll('#backupReview .bk-acts button')).map((b) => b.textContent.trim()),
      focused: (document.activeElement || {}).dataset ? document.activeElement.dataset.action : '',
      swipe: getComputedStyle(document.querySelector('#backupReview .bk-swipe')).display,
      swipeText: (document.querySelector('#backupReview .bk-swipe') || {}).textContent || '',
      inert: document.getElementById('view').hasAttribute('inert'),
      modal: (document.querySelector('#backupReview .bk-card') || {}).getAttribute
        ? document.querySelector('#backupReview .bk-card').getAttribute('aria-modal') : '',
      overwriteCls: (document.querySelector('#backupReview .bk-card') || {}).className || ''
    }));
    const rows = await rowsOf(p);
    const byLabel = (s) => rows.find((r) => r.label === s);
    ok('A1 覆盖式不再弹原生 confirm', dialogs.length === 0, JSON.stringify(dialogs));
    ok('A2 抬头写「覆盖恢复 · 先看一眼 / 会整份换掉」', /覆盖恢复/.test(head.title) && head.em === '会整份换掉', head.title + '/' + head.em);
    ok('A3 抬头小签走朱砂危险色', /is-danger/.test(head.emCls), head.emCls);
    ok('A4 卡片标成覆盖式', /is-overwrite/.test(head.overwriteCls), head.overwriteCls);
    ok('A5 元信息写导出日期、备份藏卷 / 正文数、本机现有卷数',
      /2026 年 11 月 20 日/.test(head.meta) && /藏卷 1 卷/.test(head.meta)
      && /本地卷正文 1 卷/.test(head.meta) && /本机现有 2 卷/.test(head.meta), head.meta);
    ok('A6 醒目的「覆盖不是合并 / 不能撤销」警示', /覆盖不是合并/.test(head.warn) && /不能撤销/.test(head.warn), head.warn);
    ok('A7 汇总句说「整份换掉」', /整份换掉/.test(head.sum), head.sum);
    ok('A8 口径说清「会丢」「会换」「不取大、不相加」',
      /会丢/.test(head.note) && /会换/.test(head.note) && /不取大、不相加/.test(head.note), head.note);
    ok('A9 清单只分「会丢在本机」「会一并换掉」两组',
      head.groups.length === 2 && head.groups[0] === '会丢在本机' && head.groups[1] === '会一并换掉', head.groups.join('|'));
    ok('A10 两枚按钮是「先不覆盖 / 仍要覆盖」',
      head.acts.length === 2 && head.acts[0] === '先不覆盖' && head.acts[1] === '仍要覆盖', head.acts.join('|'));
    ok('A11 焦点落在「先不覆盖」，回车不会误按高危键', head.focused === 'backup-overwrite-cancel', head.focused);
    ok('A12 整屏对话框，主干 inert', head.modal === 'true' && head.inert === true, head.modal + '/' + head.inert);
    ok('A13 藏卷 1 卷真的会被丢掉', byLabel('藏卷') && byLabel('藏卷').n === '−1', JSON.stringify(byLabel('藏卷')));
    ok('A14 本机独有的本地卷正文也在清单里', byLabel('本地卷正文') && byLabel('本地卷正文').n === '−1', JSON.stringify(byLabel('本地卷正文')));
    ok('A15 读墨进度 / 听书位置 / 读完标记各丢一笔',
      ['读墨进度', '听书位置', '读完标记'].every((s) => byLabel(s) && byLabel(s).n === '−1'),
      JSON.stringify(['读墨进度', '听书位置', '读完标记'].map(byLabel)));
    ok('A16 卷签与划线批注按条数算', byLabel('卷签') && byLabel('卷签').n === '−2'
      && byLabel('划线批注') && byLabel('划线批注').n === '−2', JSON.stringify([byLabel('卷签'), byLabel('划线批注')]));
    ok('A17 书单 · 订阅 · 置顶三样合一行', byLabel('书单 · 订阅 · 置顶') && byLabel('书单 · 订阅 · 置顶').n === '−3', JSON.stringify(byLabel('书单 · 订阅 · 置顶')));
    ok('A18 读红听青：读墨按日账朱砂、听墨两行青竹',
      byLabel('读墨按日账') && /is-cinnabar/.test(byLabel('读墨按日账').cls)
      && byLabel('听墨按日账') && /is-jade/.test(byLabel('听墨按日账').cls)
      && byLabel('按卷听时') && /is-jade/.test(byLabel('按卷听时').cls),
      JSON.stringify(['读墨按日账', '听墨按日账', '按卷听时'].map(byLabel)));
    ok('A19 会换组说清同名进度与重合那几天的账',
      ['同名卷的读墨进度', '重合那几天的读墨账', '重合那几天的听墨账'].every((s) => byLabel(s) && byLabel(s).n === '⇄1'),
      JSON.stringify(['同名卷的读墨进度', '重合那几天的读墨账', '重合那几天的听墨账'].map(byLabel)));
    ok('A20 设置 / WebDAV / 书源 / 音色都列为会被换掉',
      ['当前阅读设置', 'WebDAV 备份配置', '自定义书源', '在线音色'].every((s) => byLabel(s) && byLabel(s).n === '⇄1'),
      JSON.stringify(['当前阅读设置', 'WebDAV 备份配置', '自定义书源', '在线音色'].map(byLabel)));
    ok('A21 清单里没有 NaN / undefined 或多余的键',
      !rows.some((r) => /NaN|undefined/.test(r.n)) && rows.length >= 20, String(rows.length));
    ok('A22 对账单不往 localStorage 里塞新键',
      Object.keys(await snapLS(p)).every((k) => /^mojuan\.(state|sources|voice|content|covers)/.test(k)),
      JSON.stringify(Object.keys(await snapLS(p))));
    ok('A23 430 下也看得到「可上下滑动」提示（清单同样会截断）',
      head.swipe !== 'none' && /可上下滑动/.test(head.swipeText), head.swipe + '/' + head.swipeText);
    ok('A23b 打开对账单无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 取消三路：点按钮 / Esc / 遮罩，一律零写入');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await snapLS(p);
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    await p.click('#backupReview .bk-acts [data-action="backup-overwrite-cancel"]');
    await p.waitForTimeout(280);
    ok('B1 点「先不覆盖」浮层收起', await p.evaluate(() => !document.getElementById('backupReview')));
    ok('B2 localStorage 一字未改', JSON.stringify(before) === JSON.stringify(await snapLS(p)));
    ok('B3 主干 inert 已撤', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));

    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(280);
    ok('B4 Esc 也能取消', await p.evaluate(() => !document.getElementById('backupReview')));
    ok('B5 Esc 后仍然零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));

    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    await p.evaluate(() => document.querySelector('#backupReview .sh-backdrop').click());
    await p.waitForTimeout(280);
    ok('B6 点遮罩也能取消', await p.evaluate(() => !document.getElementById('backupReview')));
    ok('B7 遮罩后仍然零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));
    ok('B8 取消三路无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 确认 → 回执：清单同一份，本机真被换成备份那份');
  {
    const { ctx, p, errs } = await scene(browser);
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    const preview = await rowsOf(p);
    await p.click('#backupReview .bk-acts [data-action="backup-overwrite-go"]');
    await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
    const receipt = await rowsOf(p);
    const head = await p.evaluate(() => ({
      title: (document.querySelector('#backupReview .bk-title b') || {}).textContent || '',
      em: (document.querySelector('#backupReview .bk-title em') || {}).textContent || '',
      sum: (document.querySelector('#backupReview .bk-sum') || {}).textContent || '',
      note: (document.querySelector('#backupReview .bk-note') || {}).textContent || '',
      warn: !!(document.querySelector('#backupReview .bk-warn')),
      acts: Array.from(document.querySelectorAll('#backupReview .bk-acts button')).map((b) => b.textContent.trim())
    }));
    ok('C1 抬头改口「覆盖完成 / 回执」', head.title === '覆盖完成' && head.em === '回执', head.title + '/' + head.em);
    ok('C2 汇总句说「已由这份备份整份替换」', /整份替换/.test(head.sum), head.sum);
    ok('C3 页脚提示点「完成」重新载入', /重新载入墨卷/.test(head.note), head.note);
    ok('C4 警示框回执里仍在，不把话说满', head.warn === true, String(head.warn));
    ok('C5 底部只剩一枚「完成」', head.acts.length === 1 && head.acts[0] === '完成', head.acts.join('|'));
    ok('C6 回执清单与预览逐项一致（数字与符号都不变）',
      preview.length === receipt.length && preview.every((r, i) =>
        r.label === receipt[i].label && r.n === receipt[i].n), JSON.stringify([preview.length, receipt.length]));
    const st = await readState(p);
    ok('C7 藏卷真的换成备份那一卷（清单说丢 1 卷）',
      st.shelf && st.shelf.length === 1 && st.shelf[0] === 'b1' && st.shelf.indexOf('b3') < 0, JSON.stringify(st.shelf));
    ok('C8 本机独有的进度 / 听位 / 读完标记都不在了',
      !(st.progress && st.progress.b3) && !(st.listenPos && st.listenPos.b3) && !(st.finished && st.finished.b3),
      JSON.stringify([st.progress, st.listenPos, st.finished]));
    ok('C9 同名的进度按备份那份记，不取大', st.progress.b1.ch === 8, JSON.stringify(st.progress.b1));
    ok('C10 重合那天的读墨账变短（不取大、不相加）', st.readLog['2026-11-01'] === 120, JSON.stringify(st.readLog));
    ok('C11 本机多那天的读墨账被清掉', !('2026-11-02' in (st.readLog || {})), JSON.stringify(st.readLog));
    ok('C12 重合那天的听墨账也按备份那份', st.listenLog['2026-11-03'] === 60, JSON.stringify(st.listenLog));
    ok('C13 本机独有的听墨账与按卷听时被清掉',
      !('2026-11-04' in (st.listenLog || {})) && !(st.listenBooks && st.listenBooks.b3), JSON.stringify([st.listenLog, st.listenBooks]));
    ok('C14 设置整份换成备份的夜墨', st.settings.theme === 'night' && st.settings.fs === 30, JSON.stringify(st.settings));
    ok('C15 自定义书源按备份回写', (await p.evaluate(() => localStorage.getItem('mojuan.sources.custom'))) === '[{"id":"remote"}]');
    ok('C16 在线音色按备份回写', (await p.evaluate(() => localStorage.getItem('mojuan.voice.v1'))) === '{"remote":1}');
    ok('C17 本机本地卷正文只留备份那卷',
      st.localBooks && st.localBooks.length === 1 && st.localBooks[0].id === 'L1', JSON.stringify(st.localBooks));
    ok('C18 没有新增状态字段',
      Object.keys(st).every((k) => !/backup|Review|Overwrite/i.test(k)), JSON.stringify(Object.keys(st)));
    ok('C19 回执阶段无页面报错', errs.length === 0, errs.join(' | '));

    await p.click('#backupReview .bk-acts [data-action="backup-receipt-done"]');
    await p.waitForTimeout(900);
    ok('C20 点「完成」后浮层随重载消失', await p.evaluate(() => !document.getElementById('backupReview')));
    const st2 = await readState(p);
    ok('C21 重载后仍是备份那份', st2.shelf.length === 1 && st2.settings.theme === 'night', JSON.stringify(st2.shelf));
    await ctx.close();
  }

  console.log('\n[四] 边界：坏备份、空清单、回执 Esc、合并不受影响');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await snapLS(p);
    const hi = writeBackup('mj-bo-hi.json', backupObj({ version: 99 }));
    const wrong = writeBackup('mj-bo-wrong.json', { hello: 'world' });
    await feed(p, hi, 'replace'); await p.waitForTimeout(350);
    ok('D1 更高版本备份被拒且不摆浮层', await p.evaluate(() => !document.getElementById('backupReview')));
    await feed(p, wrong, 'replace'); await p.waitForTimeout(350);
    ok('D2 非墨卷 JSON 被拒且不摆浮层', await p.evaluate(() => !document.getElementById('backupReview')));
    const bad = path.join(os.tmpdir(), 'mj-bo-bad.json');
    fs.writeFileSync(bad, '{not json', 'utf8');
    await feed(p, bad, 'replace'); await p.waitForTimeout(350);
    ok('D3 坏 JSON 被拒且不摆浮层', await p.evaluate(() => !document.getElementById('backupReview')));
    ok('D4 三种坏备份全程零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));
    ok('D5 坏备份无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    /* 备份与本机一模一样：清单该老实说没东西可丢，一行假数字都不摆 */
    const same = writeBackup('mj-bo-same.json', backupObj({
      state: JSON.parse(JSON.stringify(LOCAL)),
      contents: {
        L1: { title: '同名卷', chapters: [{ title: '一', paras: ['本机正文'] }] },
        L9: { title: '本机独有卷', chapters: [{ title: '一', paras: ['只有本机有'] }] }
      },
      extras: { 'mojuan.sources.custom': '[{"id":"local"}]' }
    }));
    await feed(p, same, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    const empty = await p.evaluate(() => ({
      has: !!document.querySelector('#backupReview .bk-empty'),
      text: (document.querySelector('#backupReview .bk-empty') || {}).textContent || '',
      rows: document.querySelectorAll('#backupReview .bk-row').length
    }));
    ok('D6 没有可丢的内容时老实说清', empty.has && /覆盖不会丢东西/.test(empty.text), JSON.stringify(empty));
    ok('D7 空清单不摆一行假数字', empty.rows === 0, String(empty.rows));
    ok('D8 空清单仍留着警示框', await p.evaluate(() => !!document.querySelector('#backupReview .bk-warn')));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    await p.click('#backupReview .bk-acts [data-action="backup-overwrite-go"]');
    await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(900);
    ok('D9 回执阶段 Esc = 完成并重载', await p.evaluate(() => !document.getElementById('backupReview'))
      && (await readState(p)).shelf.length === 1, JSON.stringify((await readState(p)).shelf));
    ok('D10 Esc 收尾无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    await feed(p, good, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    const m = await p.evaluate(() => ({
      title: (document.querySelector('#backupReview .bk-title b') || {}).textContent || '',
      warn: !!document.querySelector('#backupReview .bk-warn'),
      acts: Array.from(document.querySelectorAll('#backupReview .bk-acts button')).map((b) => b.textContent.trim())
    }));
    ok('D11 合并仍摆原来的「只补不删」对账单', /合并备份/.test(m.title) && m.acts.indexOf('合并进本机') >= 0, JSON.stringify(m));
    ok('D12 合并不摆覆盖的警示框', m.warn === false, String(m.warn));
    ok('D13 合并路径无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 360 窄屏与夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360 });
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    const small = await p.evaluate(() => {
      const card = document.querySelector('#backupReview .bk-card').getBoundingClientRect();
      const body = document.querySelector('#backupReview .bk-body');
      const acts = document.querySelector('#backupReview .bk-acts').getBoundingClientRect();
      const grid = getComputedStyle(document.querySelector('#backupReview .bk-grid')).gridTemplateColumns;
      return { left: card.left, right: card.right, top: card.top, bottom: card.bottom,
        actsBottom: acts.bottom, scroll: body.scrollHeight > body.clientHeight,
        overflowY: getComputedStyle(body).overflowY, grid,
        warn: !!document.querySelector('#backupReview .bk-warn') };
    });
    ok('E1 360 卡片整张在屏内', small.left >= 0 && small.right <= 360 && small.top >= 0 && small.bottom <= 940, JSON.stringify(small));
    ok('E2 清单单列、卡片内部滚动而不是撑出屏',
      small.scroll && small.overflowY === 'auto' && small.grid.split(' ').length === 1, JSON.stringify(small));
    ok('E3 按钮区留在屏内', small.actsBottom <= 940, String(small.actsBottom));
    ok('E4 窄屏仍看得见警示框', small.warn === true);
    ok('E5 360 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { state: Object.assign({}, LOCAL, {
      settings: { pageMode: 'scroll', theme: 'night', paper: 'night', fs: 19, lh: 2, rate: 1 }
    }) });
    await feed(p, good, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]');
    const colors = await p.evaluate(() => {
      const warn = document.querySelector('#backupReview .bk-warn');
      const warnB = document.querySelector('#backupReview .bk-warn b');
      const j = document.querySelector('#backupReview .bk-row.is-jade b');
      const c = document.querySelector('#backupReview .bk-row.is-cinnabar b');
      return {
        theme: document.body.dataset.theme,
        warnBg: getComputedStyle(warn).backgroundColor,
        ink: getComputedStyle(document.querySelector('#backupReview .bk-sum')).color,
        warnB: getComputedStyle(warnB).color,
        jade: j ? getComputedStyle(j).color : '',
        cinnabar: c ? getComputedStyle(c).color : ''
      };
    });
    ok('E6 夜墨下警示框有底色、文字仍可读', colors.theme === 'night'
      && colors.warnBg !== 'rgba(0, 0, 0, 0)' && colors.warnB !== colors.ink, JSON.stringify(colors));
    ok('E7 夜墨下读红听青各自提亮且不相同', !!colors.jade && !!colors.cinnabar
      && colors.jade !== colors.cinnabar, JSON.stringify(colors));
    ok('E8 夜墨无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
