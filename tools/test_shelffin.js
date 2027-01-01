/* 墨卷 · 从「已竟」某一月点「去书架」，只留那一月读完的卷
   覆盖：筛选带过去、条上写明批次与卷数、只看那几卷、清空回到全部、
   离开书架就放下、点分组 chip 也放下、那一月的卷都不在架上时的空话、夜墨可见。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));
const { freezeNodeDate, freezePageDate } = require(path.resolve(__dirname, '../.tmp/freeze_date.js'));
freezeNodeDate('2026-10-15T10:00:00+08:00');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:sf', name: '书架过滤测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['sA', 'sB', 'sC', 'sD', 'sE'].map((x, i) => ({
      id: x, sourceId: 'wn:sf', title: '卷' + '甲乙丙丁戊'[i], author: '无名氏', category: '古籍',
      online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }]
    })),
    getChapterSync: (id, no) => [id + '第' + no + '章第1句。'],
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: o.shelf || ['sA', 'sB', 'sC'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    annotations: {}, finished: o.finished || {}
  };
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const newPage = async (browser, arg, errs) => {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForSelector('.section', { timeout: 15000 });
  await p.waitForTimeout(500);
  return p;
};

const shelfSnap = (p) => p.evaluate(() => {
  const bar = document.querySelector('.shelf-finbar');
  const tag = bar ? bar.querySelector('.shelf-fin-tag') : null;
  return {
    hash: location.hash,
    bar: !!bar,
    tag: tag ? tag.textContent : '',
    tagColor: tag ? getComputedStyle(tag).color : '',
    n: bar ? (bar.querySelector('.shelf-fin-n') || {}).textContent || '' : '',
    clearBtn: bar ? !!bar.querySelector('[data-action="clear-shelf-fin"]') : false,
    ids: Array.from(document.querySelectorAll('#shelfBooks .book-card[data-shelf-card]'))
      .map((e) => e.dataset.id).sort(),
    emptyText: (document.querySelector('.empty p') || {}).textContent || ''
  };
});

/* 已竟那格的抬头与「去书架」上带的月份 */
const finSnap = (p) => p.evaluate(() => {
  const sec = Array.from(document.querySelectorAll('.section'))
    .find((s) => (s.querySelector('.section-title') || {}).textContent
      && /^已竟/.test(s.querySelector('.section-title').textContent));
  if (!sec) return {};
  const more = sec.querySelector('.section-more');
  return {
    head: sec.querySelector('.section-title').textContent,
    moreVal: more ? (more.dataset.val || '') : '',
    months: Array.from(sec.querySelectorAll('.fin-m')).map((b) => b.dataset.val)
  };
});

/* 已竟那格的筛选会一直记着（ui.finMonth 活在会话里），
   所以再点同一个月的柱是「松开」而不是「筛上」——先看它按没按下。 */
const pickMonth = async (p, y, m) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(500);
  const sel = `[data-action="fin-month"][data-val="${y}-${m}"]`;
  const on = await p.evaluate((s2) => {
    const b = document.querySelector(s2);
    return !!b && b.getAttribute('aria-pressed') === 'true';
  }, sel);
  if (!on) {
    await p.click(sel);
    await p.waitForTimeout(350);
  }
  await p.click('[data-action="go-shelf"]');
  await p.waitForTimeout(600);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = new Date();
  const THIS = now.getFullYear(), M = now.getMonth() + 1, LAST = THIS - 1;
  const md = (y, m, d) => new Date(y, m - 1, d, 20).getTime();
  const otherM = M > 1 ? M - 1 : 2;

  console.log('\n[一] 已竟筛着某一月，「去书架」把这一月带过去');
  const p = await newPage(browser, {
    shelf: ['sA', 'sB', 'sC'],
    finished: {
      sA: { at: md(THIS, M, 3), ch: 2 },
      sB: { at: md(THIS, M, 5), ch: 2 },
      /* 同年另一月也读完一卷：月份柱要「这一年两个月以上」才画得出来 */
      sC: { at: md(THIS, otherM, 8), ch: 2 }
    }
  }, errs);
  const f0 = await finSnap(p);
  ok('A1 已竟里有这年、这两月的柱', f0.months.indexOf(THIS + '-' + M) >= 0, JSON.stringify(f0.months));
  await pickMonth(p, THIS, M);
  const a = await shelfSnap(p);
  ok('A2 点「去书架」落到书架页', a.hash === '#/shelf', a.hash);
  ok('A3 架上多出一条说明「某年某月已竟」', a.bar && a.tag === THIS + ' 年 ' + M + ' 月已竟', a.tag);
  ok('A4 条上写明架上还剩几卷', a.n === '架上还剩 2 卷', a.n);
  ok('A5 架上只剩那一月读完的两卷', a.ids.join(',') === 'sA,sB', a.ids.join(','));
  ok('A6 条上有「看全部藏卷」的出口', a.clearBtn, String(a.clearBtn));
  ok('A7 说明条是朱砂字（跟已竟同色系）',
    /color|rgb|oklch/.test(a.tagColor) && !/rgba\(0, 0, 0, 0\)/.test(a.tagColor), a.tagColor);

  console.log('\n[二] 清空就回到全部藏卷');
  await p.click('[data-action="clear-shelf-fin"]');
  await p.waitForTimeout(500);
  const b = await shelfSnap(p);
  ok('B1 说明条收起', !b.bar, b.tag);
  ok('B2 三卷都回来了', b.ids.join(',') === 'sA,sB,sC', b.ids.join(','));

  console.log('\n[三] 离开书架就放下：再从底部进书架看到的是全部');
  await pickMonth(p, THIS, M);
  const c1 = await shelfSnap(p);
  ok('C1 又只看那一月（2 卷）', c1.bar && c1.ids.length === 2, c1.ids.join(','));
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(500);
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(600);
  const c2 = await shelfSnap(p);
  ok('C2 走开再回来，条已收起、三卷都在', !c2.bar && c2.ids.join(',') === 'sA,sB,sC',
    c2.bar + ' / ' + c2.ids.join(','));
  ok('C3 不是残留的 localStorage 记录（刷新后也不该有）',
    await p.evaluate(() => !/shelfFin/.test(localStorage.getItem('mojuan.state.v1') || '')), '');

  console.log('\n[四] 点了别的分组，就不再看那一月');
  await pickMonth(p, THIS, M);
  const d1 = await shelfSnap(p);
  ok('D1 先确认还筛着', d1.bar, String(d1.bar));
  await p.click('[data-action="set-shelf-filter"][data-val="all"]');
  await p.waitForTimeout(500);
  const d2 = await shelfSnap(p);
  ok('D2 点「全部」后条收起、三卷都在', !d2.bar && d2.ids.join(',') === 'sA,sB,sC',
    d2.bar + ' / ' + d2.ids.join(','));

  console.log('\n[五] 那一月读完的卷都不在架上：说明白，不摆空架子');
  const p2 = await newPage(browser, {
    shelf: ['sA', 'sB', 'sC'],
    /* 读完的是 sD、sE：书源里还在，但没进藏卷 —— 已竟照记，书架上一卷也没有 */
    finished: { sD: { at: md(THIS, M, 3), ch: 2 }, sE: { at: md(THIS, otherM, 4), ch: 2 } }
  }, errs);
  await pickMonth(p2, THIS, M);
  const e = await shelfSnap(p2);
  ok('E1 说明条仍在，写着架上还剩 0 卷', e.bar && e.n === '架上还剩 0 卷', e.n);
  ok('E2 一张书卡都没有', e.ids.length === 0, e.ids.join(','));
  ok('E3 空话说明是「不在架上」，不是「分组空着」',
    /都不在架上了/.test(e.emptyText) && !/这个分组还空着/.test(e.emptyText), e.emptyText);
  await p2.click('[data-action="clear-shelf-fin"]');
  await p2.waitForTimeout(500);
  const e2 = await shelfSnap(p2);
  ok('E4 从空话里点「看全部藏卷」也回得去', !e2.bar && e2.ids.length === 3, e2.ids.join(','));

  console.log('\n[六] 夜墨下说明条看得见');
  const p3 = await newPage(browser, {
    theme: 'night',
    shelf: ['sA', 'sB', 'sC'],
    finished: {
      sA: { at: md(THIS, M, 3), ch: 2 },
      sB: { at: md(THIS, M, 5), ch: 2 },
      sC: { at: md(THIS, otherM, 6), ch: 2 }
    }
  }, errs);
  await pickMonth(p3, THIS, M);
  const g = await shelfSnap(p3);
  ok('F1 夜墨下条还在、只有两卷', g.bar && g.ids.join(',') === 'sA,sB', g.bar + ' / ' + g.ids.join(','));
  ok('F2 夜墨下说明条有颜色、不是透明',
    /color|rgb|oklch/.test(g.tagColor) && !/rgba\(0, 0, 0, 0\)/.test(g.tagColor), g.tagColor);

  ok('Z 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
