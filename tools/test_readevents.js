/* 墨卷 · 翻章记录与对账口径收口（v243）
   覆盖：导出回执 / 两份备份只读比对 / 合并对账 / 覆盖对账 / 清空危险清单五处点名「翻章记录」；
   覆盖对账把「翻章记录 · 打卡」拆成两行，按身份键与日期求真实差集（同条数不同内容也照实报）；
   合并对账按身份键去重计数；Esc / 遮罩 / 关闭按钮三路逐键零写入；360 日间 / 夜墨。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));
const { freezeNodeDate, freezePageDate } = require(path.resolve(__dirname, '../.tmp/freeze_date.js'));
freezeNodeDate('2026-10-15T10:00:00+08:00');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const KEY = 'mojuan.state.v1';
const ISO = '2026-10-15T10:00:00+08:00';
let pass = 0, fail = 0;
const ALL_ERRS = [];
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const ev = (d, h, id, ch) => ({ t: new Date('2026-10-' + d + 'T' + h + ':10:00+08:00').getTime(), id, ch });
const E1 = ev('15', '09', 'A', 1), E2 = ev('14', '10', 'B', 2), E3 = ev('13', '11', 'C', 3);
const E4 = ev('12', '12', 'D', 4), E5 = ev('11', '13', 'E', 5), E6 = ev('10', '14', 'F', 6);
const D1 = '2026-10-13', D2 = '2026-10-14', D3 = '2026-10-15';
const D4 = '2026-10-10', D5 = '2026-10-11', D6 = '2026-10-12';

function baseState(events, hist) {
  return {
    v: 5, shelf: ['A', 'B', 'C'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: { [D3]: 600 }, readEvents: events || [],
    listenLog: { [D3]: 600 }, listenBooks: {}, listenBookDays: {}, listenRuns: [],
    checkin: { last: '', streak: 0, days: 0, hist: hist || [] },
    seconds: 600, listenSeconds: 600,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  };
}
function backupObj(s) {
  return {
    app: 'mojuan', version: 2, exportedAt: new Date().toISOString(),
    state: s, contents: {}, extras: { 'mojuan.sources.custom': '[{"id":"t"}]' }
  };
}
function writeBackup(name, obj) {
  const f = path.join(os.tmpdir(), name);
  fs.writeFileSync(f, JSON.stringify(obj), 'utf8');
  return f;
}
function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
function seedSource() {
  window.MJ.sources.register({
    id: 'wn:re', name: '翻章记录测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['A', 'B', 'C'].map((id) => ({
      id, sourceId: 'wn:re', title: '卷' + id, author: '试者', category: '试类',
      online: true, chapters: Array.from({ length: 6 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: () => ['风过竹林叶响成一片'],
    getChapterNotes: () => []
  });
}

async function scene(browser, arg) {
  arg = arg || {};
  const ctx = await browser.newContext({
    viewport: { width: arg.width || 430, height: arg.height || 940 }, acceptDownloads: true
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => { errs.push('PAGEERROR ' + e.message); ALL_ERRS.push('PAGEERROR ' + e.message); });
  p.on('console', (m) => { if (m.type() === 'error') { errs.push('CONSOLE ' + m.text()); ALL_ERRS.push('CONSOLE ' + m.text()); } });
  p.on('dialog', (d) => d.accept());
  const raw = {};
  raw[KEY] = JSON.stringify(arg.state || baseState());
  raw['mojuan.sources.custom'] = '[{"id":"t"}]';
  await p.addInitScript(freezePageDate, ISO);
  await p.addInitScript(seedFn, raw);
  await p.goto(FILE + (arg.hash || '#/me'), { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate((h) => { location.hash = h; }, arg.hash || '#/me');
  await p.evaluate(() => window.dispatchEvent(new Event('hashchange')));
  await p.waitForSelector('#backupFileInput', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(300);
  return { ctx, p, errs };
}
const stored = (p) => p.evaluate(() => localStorage.getItem('mojuan.state.v1') || '');
const stateOf = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));
async function feed(p, f, mode) {
  await p.evaluate((m) => { document.getElementById('backupFileInput').dataset.mode = m; }, mode);
  await p.setInputFiles('#backupFileInput', f);
}
const reviewRow = (p, sel, label) => p.evaluate(([s, l]) => {
  const r = Array.from(document.querySelectorAll(s + ' .bk-row'))
    .find((x) => (x.querySelector('span') || {}).textContent.trim() === l);
  return r ? (r.querySelector('b') || {}).textContent.trim() : '';
}, [sel, label]);
const reviewLabels = (p, sel) => p.evaluate((s) => Array.from(document.querySelectorAll(s + ' .bk-row'))
  .map((r) => (r.querySelector('span') || {}).textContent.trim()), sel);
const evKeys = (arr) => (arr || []).map((e) => e.t + '|' + e.id + '|' + e.ch).sort();

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const fFull = writeBackup('mj-re-full.json', backupObj(baseState([E1, E2, E3], [D1, D2, D3])));
  const fOne = writeBackup('mj-re-one.json', backupObj(baseState([E4], [D4])));
  const fOverlap = writeBackup('mj-re-overlap.json', backupObj(baseState([E2, E4, E5], [D2, D4])));
  const fOther = writeBackup('mj-re-other.json', backupObj(baseState([E4, E5, E6], [D4, D5, D6])));

  console.log('\n[一] 导出回执与清空危险清单点名「翻章记录」，360 日间 / 夜墨');
  {
    const { ctx, p, errs } = await scene(browser, {
      width: 360, state: baseState([E1, E2, E3], [D1, D2, D3])
    });
    const s0 = await stored(p);
    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 12000 }),
      p.click('[data-action="export-backup"]')
    ]);
    await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
    ok('A1 导出回执点名「翻章记录 3」',
      await reviewRow(p, '#backupExport', '翻章记录') === '3',
      await reviewRow(p, '#backupExport', '翻章记录'));
    const expJson = JSON.parse(fs.readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, ''));
    ok('A2 导出文件原样带走 3 条翻章记录', (expJson.state.readEvents || []).length === 3);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v243_360.png'), fullPage: true });
    await p.click('#backupExport .bk-acts [data-action="backup-export-done"]');
    await p.waitForSelector('#backupExport', { state: 'detached', timeout: 6000 });
    ok('A3 导出回执关闭逐键零写入', await stored(p) === s0);

    await p.evaluate(() => document.querySelector('[data-action="toggle-theme"]').click());
    await p.waitForTimeout(260);
    await p.evaluate(() => document.querySelector('[data-action="reset-data"]').click());
    await p.waitForSelector('#dangerReview', { timeout: 6000 });
    await p.waitForTimeout(420);
    ok('A4 清空危险清单点名「翻章记录 3」',
      await reviewRow(p, '#dangerReview', '翻章记录') === '−3',
      await reviewRow(p, '#dangerReview', '翻章记录'));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v243_night.png'), fullPage: true });
    await p.evaluate(() => document.querySelector('[data-action="toggle-theme"]').click());
    await p.waitForTimeout(220);
    await p.keyboard.press('Escape');
    await p.waitForSelector('#dangerReview', { state: 'detached', timeout: 6000 });
    ok('A5 清空清单 Esc 取消逐键零写入', await stored(p) === s0);
    ok('A6 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 两份备份只读比对点名「翻章记录」，零写入');
  {
    const { ctx, p, errs } = await scene(browser, { state: baseState([E1, E2, E3], [D1, D2, D3]) });
    const s0 = await stored(p);
    await p.click('[data-action="compare-backups"]');
    await p.waitForSelector('#backupCompare .bk-acts [data-action="compare-pick-a"]', { timeout: 8000 });
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'compare-a'; });
    await p.setInputFiles('#backupFileInput', fFull);
    await p.waitForTimeout(200);
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'compare-b'; });
    await p.setInputFiles('#backupFileInput', fOne);
    await p.waitForTimeout(260);
    const rows = await p.evaluate(() => Array.from(document.querySelectorAll('#backupCompare .bk-row'))
      .map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
    ok('B1 只读比对点名「翻章记录 甲 3 · 乙 1」',
      rows.some((x) => /翻章记录/.test(x) && /甲 3 · 乙 1/.test(x)), JSON.stringify(rows));
    ok('B2 只读比对点名「开卷打卡 甲 3 · 乙 1」',
      rows.some((x) => /开卷打卡/.test(x) && /甲 3 · 乙 1/.test(x)), JSON.stringify(rows));
    await p.click('#backupCompare .bk-acts [data-action="backup-compare-close"]');
    await p.waitForSelector('#backupCompare', { state: 'detached', timeout: 6000 });
    ok('B3 只读比对关闭逐键零写入', await stored(p) === s0);
    ok('B4 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 合并对账按身份键去重计数，落盘后不重不漏');
  {
    const { ctx, p, errs } = await scene(browser, { state: baseState([E1, E2], [D1, D2]) });
    await feed(p, fOverlap, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    ok('C1 合并对账「补上翻章记录 2」（E2 已在本机，不算新账）',
      await reviewRow(p, '#backupReview', '补上翻章记录') === '2',
      await reviewRow(p, '#backupReview', '补上翻章记录'));
    ok('C2 合并对账「补上开卷打卡 1」',
      await reviewRow(p, '#backupReview', '补上开卷打卡') === '1',
      await reviewRow(p, '#backupReview', '补上开卷打卡'));
    const s0 = await stored(p);
    await p.keyboard.press('Escape');
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 6000 });
    ok('C3 取消合并逐键零写入', await stored(p) === s0);

    await feed(p, fOverlap, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    await p.click('#backupReview [data-action="backup-merge-go"]');
    await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
    await p.click('#backupReview .bk-acts [data-action="backup-receipt-done"]');
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 8000 });
    await p.waitForTimeout(280);
    const st = await stateOf(p);
    ok('C4 合并落盘 4 条翻章记录不重不漏',
      evKeys(st.readEvents).join(';') === evKeys([E1, E2, E4, E5]).join(';'),
      JSON.stringify(evKeys(st.readEvents)));
    ok('C5 合并落盘 3 天打卡不重不漏',
      (st.checkin.hist || []).slice().sort().join(',') === [D1, D2, D4].sort().join(','),
      JSON.stringify(st.checkin.hist));

    await feed(p, fOverlap, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    ok('C6 同一份备份二次合并不再报「补上翻章记录」',
      await reviewRow(p, '#backupReview', '补上翻章记录') === '',
      await reviewRow(p, '#backupReview', '补上翻章记录'));
    const s1 = await stored(p);
    await p.evaluate(() => document.querySelector('#backupReview .sh-backdrop').click());
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 6000 });
    ok('C7 二次合并遮罩取消逐键零写入', await stored(p) === s1);
    ok('C8 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 覆盖对账拆成两行，按真实差集计数（同条数不同内容也照实报）');
  {
    const { ctx, p, errs } = await scene(browser, { state: baseState([E1, E2, E3], [D1, D2, D3]) });
    const s0 = await stored(p);
    await feed(p, fOther, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    const labels = await reviewLabels(p, '#backupReview');
    ok('D1 覆盖对账不再把翻章与打卡合成一行',
      labels.includes('翻章记录') && labels.includes('开卷打卡') && !labels.includes('翻章记录 · 打卡'),
      JSON.stringify(labels));
    ok('D2 同是 3 条却全不同：点名会丢「翻章记录 3」',
      await reviewRow(p, '#backupReview', '翻章记录') === '−3',
      await reviewRow(p, '#backupReview', '翻章记录'));
    ok('D3 同是 3 天却全不同：点名会丢「开卷打卡 3」',
      await reviewRow(p, '#backupReview', '开卷打卡') === '−3',
      await reviewRow(p, '#backupReview', '开卷打卡'));
    await p.keyboard.press('Escape');
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 6000 });
    ok('D4 覆盖对账 Esc 取消逐键零写入', await stored(p) === s0);

    await feed(p, fOverlap, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    ok('D5 部分重合时只数真正会丢的「翻章记录 2」与「开卷打卡 2」',
      await reviewRow(p, '#backupReview', '翻章记录') === '−2'
      && await reviewRow(p, '#backupReview', '开卷打卡') === '−2',
      await reviewRow(p, '#backupReview', '翻章记录') + ' / ' + await reviewRow(p, '#backupReview', '开卷打卡'));
    await p.evaluate(() => document.querySelector('#backupReview .sh-backdrop').click());
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 6000 });
    ok('D6 覆盖对账遮罩取消逐键零写入', await stored(p) === s0);

    await feed(p, fOther, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    await p.click('#backupReview [data-action="backup-overwrite-go"]');
    await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
    await p.click('#backupReview .bk-acts [data-action="backup-receipt-done"]');
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 8000 });
    await p.waitForTimeout(280);
    const st = await stateOf(p);
    ok('D7 覆盖落盘后翻章与打卡换成备份那套，与对账单逐条相符',
      evKeys(st.readEvents).join(';') === evKeys([E4, E5, E6]).join(';')
      && (st.checkin.hist || []).slice().sort().join(',') === [D4, D5, D6].join(','),
      JSON.stringify(evKeys(st.readEvents)) + ' | ' + JSON.stringify(st.checkin.hist));
    ok('D8 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n翻章记录与对账口径专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
