/* 墨卷 · 连卷听记合拢（v242）
   覆盖：合并备份不再漏掉 listenRuns（按时刻+卷名去重、归一倒序、最多 20 程）、
   导出回执 / 两份备份只读比对 / 合并对账 / 覆盖对账 / 清空危险清单五处点名、
   未来程与坏日子落回今天零点（不印未来年月日、不造未来年格、不抢今天已有程排位，
   原键一字不动）、Esc / 遮罩 / 三路关闭逐键零写入、360 日间 / 夜墨。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const KEY = 'mojuan.state.v1';
let pass = 0, fail = 0;
const ALL_ERRS = [];
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const NOW = new Date();
const TODAY = ymd(NOW);
const TODAY_MD = (NOW.getMonth() + 1) + ' 月 ' + NOW.getDate() + ' 日';
const FUT_Y = NOW.getFullYear() + 1;
const at = (key, h) => new Date(key + 'T' + pad(h) + ':10:00').getTime();
const dayOf = (delta) => ymd(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + delta));
const F1 = dayOf(1), F3 = (NOW.getFullYear() + 1) + '-' + pad(NOW.getMonth() + 1) + '-' + pad(NOW.getDate());
const D1 = dayOf(-1), D2 = dayOf(-2);

function baseState(runs) {
  return {
    v: 5, shelf: ['A', 'B', 'C'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: { [TODAY]: 600 }, readEvents: [],
    listenLog: { [TODAY]: 600 }, listenBooks: {}, listenBookDays: {},
    listenRuns: runs || [],
    checkin: { last: '', streak: 0, days: 0, hist: [] },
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
    id: 'wn:lr', name: '连卷听记测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['A', 'B', 'C'].map((id) => ({
      id, sourceId: 'wn:lr', title: id === 'A' ? '甲卷' : (id === 'B' ? '乙卷' : '丙卷'),
      author: '试者', category: '试类', online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 4 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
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

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const R_TODAY = { at: at(TODAY, 10), n: 2, names: ['甲卷', '乙卷'], ids: ['A', 'B'], ch: 3, sec: 600 };
  const R_F1 = { at: at(F1, 12), n: 2, names: ['丙卷', '丁卷'], ids: ['C', 'D'], ch: 4, sec: 900 };
  const R_F3 = { at: at(F3, 18), n: 2, names: ['戊卷', '己卷'], ids: ['E', 'F'], ch: 2, sec: 300 };
  const R_D1 = { at: at(D1, 9), n: 2, names: ['丙卷', '丁卷'], ids: ['C', 'D'], ch: 2, sec: 400 };
  const R_D2 = { at: at(D2, 8), n: 2, names: ['戊卷', '己卷'], ids: ['E', 'F'], ch: 2, sec: 500 };

  console.log('\n[一] 连卷听记未来日归一：不印未来年月日、不造未来年、不抢今天已有程排位');
  {
    const { ctx, p, errs } = await scene(browser, {
      width: 360, state: baseState([R_TODAY, R_F1, R_F3])
    });
    await p.waitForSelector('.run-item', { timeout: 8000 });
    const r = await p.evaluate(() => ({
      title: (document.querySelector('.section-title') || {}).textContent || '',
      sum: (document.querySelector('.run-sum') || {}).textContent || '',
      metas: Array.from(document.querySelectorAll('.run-item .fin-meta')).map((x) => x.textContent.trim()),
      names: Array.from(document.querySelectorAll('.run-item .fin-txt small')).map((x) => x.textContent.trim()),
      years: Array.from(document.querySelectorAll('.fin-year-tog')).map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
      acts: Array.from(document.querySelectorAll('.run-item')).map((x) => x.tagName)
    }));
    ok('A1 三程都在，总账按归一后的程数照实说',
      /连卷听记 · 3 程/.test(r.title) && /共 6 卷/.test(r.sum), r.title + ' | ' + r.sum);
    ok('A2 未来两程落回今天「M 月 D 日」，不印未来年月日',
      r.metas.length === 3 && r.metas.every((x) => x === TODAY_MD) && !r.metas.join(' ').includes(String(FUT_Y)),
      JSON.stringify(r.metas));
    ok('A3 年份分组不凭空多出未来年',
      r.years.length > 0 && r.years.every((x) => !x.includes(String(FUT_Y))), JSON.stringify(r.years));
    ok('A4 今天 10:00 那程仍排第一，没被未来程抢走',
      /《甲卷》 → 《乙卷》/.test(r.names[0] || '') && r.acts[0] === 'BUTTON', JSON.stringify(r.names));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v242_360.png'), fullPage: true });

    await p.evaluate(() => document.querySelector('.run-item.is-act').click());
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(260);
    const runs1 = (await stateOf(p)).listenRuns || [];
    await p.evaluate(() => document.querySelector('[data-action="listen-close"]').click());
    await p.waitForTimeout(220);
    const runs2 = (await stateOf(p)).listenRuns || [];
    ok('A5 点今天那程接着听《乙卷》，开听与关闭都未动连卷听记原键（含未来程）',
      JSON.stringify(runs1) === JSON.stringify(runs2) && runs2.length === 3);
    await p.evaluate(() => {
      const sw = document.querySelector('[data-action="toggle-theme"]');
      if (sw) sw.click();
    });
    await p.waitForTimeout(220);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v242_night.png'), fullPage: true });
    ok('A6 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 合并备份带走连卷听记：去重、按归一时刻倒序、对账单同源');
  const fMerge = writeBackup('mj-lr-merge.json', backupObj(baseState([R_TODAY, R_D1, R_D2, R_F1])));
  {
    const { ctx, p, errs } = await scene(browser, { state: baseState([R_TODAY]) });
    await feed(p, fMerge, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    ok('B1 合并对账单逐字数出「补上连卷听记 3」',
      await reviewRow(p, '#backupReview', '补上连卷听记') === '3',
      await reviewRow(p, '#backupReview', '补上连卷听记'));
    const s0 = await stored(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(220);
    ok('B2 取消合并逐键零写入', await stored(p) === s0);

    await feed(p, fMerge, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    await p.click('#backupReview [data-action="backup-merge-go"]');
    await p.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
    await p.click('#backupReview .bk-acts [data-action="backup-receipt-done"]');
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 8000 });
    await p.waitForTimeout(300);
    const st = await stateOf(p);
    const keys = (st.listenRuns || []).map((r) => r.at + '|' + r.names.join('|'));
    ok('B3 合并落盘：3 程新账并进来，同一程不重复，共 4 程',
      st.listenRuns.length === 4 && new Set(keys).size === 4, JSON.stringify(keys));
    ok('B4 原键一字未改：未来程的 at 照原样落盘，不替你抹掉或改时间',
      st.listenRuns.some((r) => r.at === R_F1.at) && st.listenRuns.some((r) => r.at === R_TODAY.at),
      JSON.stringify(st.listenRuns.map((r) => r.at)));

    await feed(p, fMerge, 'merge');
    await p.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
    ok('B5 同一份备份二次合并不再重复报「补上连卷听记」',
      await reviewRow(p, '#backupReview', '补上连卷听记') === '',
      await reviewRow(p, '#backupReview', '补上连卷听记'));
    await p.evaluate(() => document.querySelector('#backupReview .sh-backdrop').click());
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 6000 });
    await p.evaluate(() => { location.hash = '#/me'; window.dispatchEvent(new Event('hashchange')); });
    await p.waitForSelector('.run-item', { timeout: 8000 });
    const metas = await p.evaluate(() => Array.from(document.querySelectorAll('.run-item .fin-meta'))
      .map((x) => x.textContent.trim()));
    ok('B6 合并后墨斋 4 程，未来程的日期落回今天、不造未来年',
      metas.length === 4 && metas.filter((x) => x === TODAY_MD).length === 2
      && metas.every((x) => !x.includes(String(FUT_Y))), JSON.stringify(metas));
    const firstNames = await p.evaluate(() =>
      (document.querySelector('.run-item .fin-txt small') || {}).textContent.trim() || '');
    ok('B6b 合并后今天 10:00 那程仍在第一行，未来程没抢排位',
      /《甲卷》 → 《乙卷》/.test(firstNames), firstNames);
    ok('B7 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 五处账目清单点名「连卷听记」：导出回执 / 只读比对 / 覆盖对账 / 清空危险清单');
  const fA = writeBackup('mj-lr-a.json', backupObj(baseState([R_TODAY, R_D1])));
  const fB = writeBackup('mj-lr-b.json', backupObj(baseState([])));
  {
    const { ctx, p, errs } = await scene(browser, { state: baseState([R_TODAY, R_D1]) });
    await feed(p, fB, 'replace');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    ok('C1 覆盖对账点名会丢「连卷听记 2」',
      await reviewRow(p, '#backupReview', '连卷听记') === '−2',
      await reviewRow(p, '#backupReview', '连卷听记'));
    const s0 = await stored(p);
    await p.evaluate(() => document.querySelector('#backupReview .sh-backdrop').click());
    await p.waitForSelector('#backupReview', { state: 'detached', timeout: 6000 });
    ok('C2 覆盖遮罩取消逐键零写入', await stored(p) === s0);

    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 12000 }),
      p.click('[data-action="export-backup"]')
    ]);
    await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
    const exp = await p.evaluate(() => (document.getElementById('backupExport') || {}).textContent.replace(/\s+/g, ' ').trim() || '');
    const rows = Array.from(await p.evaluate(() => Array.from(document.querySelectorAll('#backupExport .bk-row'))
      .map((r) => (r.querySelector('span') || {}).textContent.trim())));
    ok('C3 导出回执点名「连卷听记」2 程', /连卷听记/.test(exp) && rows.includes('连卷听记'), exp.slice(0, 240));
    const expJson = JSON.parse(fs.readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, ''));
    ok('C4 导出文件原样带走 2 程连卷听记', (expJson.state.listenRuns || []).length === 2);
    await p.click('#backupExport .bk-acts [data-action="backup-export-done"]');
    await p.waitForSelector('#backupExport', { state: 'detached', timeout: 6000 });

    await p.click('[data-action="compare-backups"]');
    await p.waitForSelector('#backupCompare .bk-acts [data-action="compare-pick-a"]', { timeout: 8000 });
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'compare-a'; });
    await p.setInputFiles('#backupFileInput', fA);
    await p.waitForTimeout(200);
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'compare-b'; });
    await p.setInputFiles('#backupFileInput', fB);
    await p.waitForTimeout(260);
    const cmp = await p.evaluate(() => Array.from(document.querySelectorAll('#backupCompare .bk-row'))
      .map((r) => (r.querySelector('span') || {}).textContent.trim()));
    ok('C5 两份备份只读比对点名「连卷听记」差异',
      cmp.includes('连卷听记'), JSON.stringify(cmp));
    await p.click('#backupCompare .bk-acts [data-action="backup-compare-close"]');
    await p.waitForSelector('#backupCompare', { state: 'detached', timeout: 6000 });
    ok('C6 只读比对三路关闭之一逐键零写入', await stored(p) === s0);

    await p.evaluate(() => document.querySelector('[data-action="reset-data"]').click());
    await p.waitForSelector('#dangerReview', { timeout: 6000 });
    const dgr = await p.evaluate(() => (document.getElementById('dangerReview') || {}).textContent.replace(/\s+/g, ' ').trim() || '');
    ok('C7 清空危险清单点名「连卷听记」2 程', /连卷听记/.test(dgr) && /2/.test(dgr), dgr.slice(0, 260));
    await p.keyboard.press('Escape');
    await p.waitForSelector('#dangerReview', { state: 'detached', timeout: 6000 });
    ok('C8 清空清单 Esc 取消逐键零写入', await stored(p) === s0);
    ok('C9 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n连卷听记合拢专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
