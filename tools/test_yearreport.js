/* 墨卷 · 岁末回望（一年的读墨年报）
   覆盖：入口、抬头、累计与四项小统计、十二月柱、最常开卷时段、
   翻得最多的一天、卷排行、底注口径、年份切换、跨年不串账、Esc 关闭。 */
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
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* 种子全在页面里按「今年」算，跨年也不至于失效 */
const seed = () => {
  const Y = new Date().getFullYear();
  const at = (yy, mm, dd, hh) => new Date(yy, mm - 1, dd, hh, 12, 0, 0).getTime();
  const log = {};
  /* 今年：1 月连读 4 天（每天 30 分），3 月两天 */
  ['01', '02', '03', '04'].forEach((d) => { log[Y + '-01-' + d] = 1800; });
  log[Y + '-03-15'] = 3600;
  log[Y + '-03-16'] = 300;
  /* 去年：只记了 7 分钟，没有翻章记录 */
  log[(Y - 1) + '-05-05'] = 300;
  log[(Y - 1) + '-05-06'] = 120;
  const evs = [];
  /* 3 月 15 日翻 8 章（当天最多） */
  for (let i = 0; i < 8; i++) evs.push({ t: at(Y, 3, 15, 21), id: 'shijing', ch: i + 1 });
  /* 其余分散：夜里 10 条 → 占大头 */
  evs.push({ t: at(Y, 3, 16, 21), id: 'shijing', ch: 9 });
  evs.push({ t: at(Y, 3, 16, 21), id: 'lunyu', ch: 2 });
  evs.push({ t: at(Y, 3, 16, 9), id: 'lunyu', ch: 3 });
  evs.push({ t: at(Y, 3, 17, 9), id: 'daodejing', ch: 1 });
  evs.push({ t: at(Y, 3, 17, 14), id: 'daodejing', ch: 2 });
  /* 去年的一条，不能串进今年的账 */
  evs.push({ t: at(Y - 1, 5, 5, 21), id: 'lunyu', ch: 1 });
  return { Y, log, evs };
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 1000 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  const s = seed();
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript((d) => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing', 'lunyu', 'daodejing'],
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      readLog: d.log, readEvents: d.evs, pinned: []
    }));
  }, s);


  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(900);

  console.log('\n[一] 入口与抬头');
  const entry = await p.evaluate(() => {
    const b = document.querySelector('[data-action="open-year-report"]');
    return { has: !!b, text: b ? b.textContent.trim() : '' };
  });
  ok('Y0 年历区右上角有「回望」入口', entry.has && /回望/.test(entry.text), JSON.stringify(entry));

  await p.click('[data-action="open-year-report"]');
  await p.waitForSelector('#yearReport .yr-card');
  await p.waitForTimeout(300);
  const head = await p.evaluate(() => ({
    title: (document.querySelector('#yearReport .sh-head b') || {}).textContent || '',
    role: document.querySelector('#yearReport .yr-card').getAttribute('role'),
    modal: !!document.querySelector('#yearReport')
  }));
  ok('Y1 弹层抬头是「' + s.Y + ' · 岁末回望」', head.title.indexOf(s.Y + ' · 岁末回望') >= 0, head.title);
  ok('Y2 有 dialog 语义', head.role === 'dialog', head.role);

  console.log('\n[二] 累计与四项小统计');
  const hero = await p.evaluate(() => ({
    n: (document.querySelector('.yr-hero b') || {}).textContent || '',
    unit: (document.querySelector('.yr-hero span') || {}).textContent || '',
    note: (document.querySelector('.yr-hero small') || {}).textContent || '',
    grid: [...document.querySelectorAll('.yr-grid > div')].map((d) => ({
      n: d.querySelector('b').textContent.trim(), l: d.querySelector('span').textContent.trim()
    }))
  }));
  /* 今年 4×1800 + 3600 + 300 = 11100 秒 = 3 小时 5 分 */
  ok('Y3 累计读墨 3 小时 5 分', hero.n === '3' && /小时/.test(hero.unit) && /5 分/.test(hero.unit),
    JSON.stringify({ n: hero.n, u: hero.unit }));
  ok('Y4 抬头小字写明是本年累计', hero.note.indexOf(s.Y + ' 年累计读墨') >= 0, hero.note);
  const g = hero.grid.map((x) => x.n + '/' + x.l);
  ok('Y5 读过 6 天 · 最长连读 4 天', hero.grid[0].n === '6' && hero.grid[1].n === '4', g.join(' '));
  ok('Y6 翻章 13 次（去年那条不算）', hero.grid[2].n === '13', g.join(' '));
  ok('Y7 翻过 3 卷', hero.grid[3].n === '3', g.join(' '));

  console.log('\n[三] 十二月柱');
  const bars = await p.evaluate(() => ({
    total: document.querySelectorAll('.yr-mbar').length,
    on: [...document.querySelectorAll('.yr-mbar')].map((el, i) => (el.classList.contains('on') ? i + 1 : 0)).filter(Boolean),
    tips: [...document.querySelectorAll('.yr-mbar.on')].map((el) => el.getAttribute('title'))
  }));
  ok('Y8 十二根月柱', bars.total === 12, String(bars.total));
  ok('Y9 只有 1 月与 3 月有柱（去年 5 月不算）', bars.on.length === 2 && bars.on[0] === 1 && bars.on[1] === 3,
    JSON.stringify(bars.on));
  ok('Y10 柱子上带「N 月 · 时长」的提示', /^1 月 · 2 小时$/.test(bars.tips[0] || '') && /^3 月 · 1 小时 5 分$/.test(bars.tips[1] || ''),
    JSON.stringify(bars.tips));

  console.log('\n[四] 最常开卷 / 最多一天 / 卷排行');
  const rows = await p.evaluate(() => ({
    rows: [...document.querySelectorAll('.yr-row')].map((r) => ({
      k: r.querySelector('i').textContent.trim(), v: r.querySelector('span').textContent.trim()
    })),
    books: [...document.querySelectorAll('.yr-book-row')].map((r) => ({
      n: r.querySelector('.yr-book-name').textContent.trim(),
      c: r.querySelector('.yr-book-n').textContent.trim()
    })),
    foot: (document.querySelector('.yr-foot') || {}).textContent || ''
  }));
  ok('Y11 最常开卷落在「夜里 18–23 点」', rows.rows[0] && rows.rows[0].k === '最常开卷' && /夜里 18–23 点/.test(rows.rows[0].v),
    JSON.stringify(rows.rows[0]));
  ok('Y12 时段占比 10/13 ≈ 77%', /77%/.test((rows.rows[0] || {}).v || ''), (rows.rows[0] || {}).v);
  ok('Y13 翻得最多的一天是 3 月 15 日 · 8 次', /3 月 15 日/.test((rows.rows[1] || {}).v || '') && /8 次翻章/.test((rows.rows[1] || {}).v || ''),
    JSON.stringify(rows.rows[1]));
  ok('Y14 卷排行头一名是诗经 9 章', rows.books[0] && /诗经/.test(rows.books[0].n) && rows.books[0].c === '9 章',
    JSON.stringify(rows.books[0]));
  ok('Y15 卷排行三行，后两名并列 2 章', rows.books.length === 3
    && rows.books[1].c === '2 章' && rows.books[2].c === '2 章', JSON.stringify(rows.books));
  ok('Y16 底注说明数据口径与不上传', /本机的读墨记录/.test(rows.foot) && /不上传/.test(rows.foot), rows.foot);

  console.log('\n[五] 切到去年');
  const nav = await p.evaluate(() => ({
    prev: !!document.querySelector('[data-action="year-step"][data-val="-1"]'),
    next: !!document.querySelector('[data-action="year-step"][data-val="1"]'),
    prevDisabled: document.querySelector('[data-action="year-step"][data-val="-1"]').disabled,
    nextDisabled: document.querySelector('[data-action="year-step"][data-val="1"]').disabled
  }));
  ok('Y17 有前一年 / 后一年两个按钮', nav.prev && nav.next, JSON.stringify(nav));
  ok('Y18 最新一年时「下一年」不可点、「上一年」可点', !nav.prevDisabled && nav.nextDisabled, JSON.stringify(nav));
  await p.click('[data-action="year-step"][data-val="-1"]');
  await p.waitForTimeout(350);
  const last = await p.evaluate(() => ({
    title: (document.querySelector('#yearReport .sh-head b') || {}).textContent || '',
    n: (document.querySelector('.yr-hero b') || {}).textContent || '',
    unit: (document.querySelector('.yr-hero span') || {}).textContent || '',
    rows: document.querySelectorAll('.yr-row').length,
    books: document.querySelectorAll('.yr-book-row').length,
    evs: (document.querySelectorAll('.yr-grid b')[2] || {}).textContent || '',
    prevDisabled: document.querySelector('[data-action="year-step"][data-val="-1"]').disabled
  }));
  ok('Y19 抬头换成去年', last.title.indexOf((s.Y - 1) + ' · 岁末回望') >= 0, last.title);
  /* 去年只有 300 + 120 = 420 秒 = 7 分钟 */
  ok('Y20 去年不足一小时时按分钟报（7 分钟）', last.n === '7' && /分钟/.test(last.unit), JSON.stringify({ n: last.n, u: last.unit }));
  ok('Y21 去年的翻章不串今年的账（只算去年那 1 次）', last.evs === '1', last.evs);
  ok('Y22 去年只翻过一本，排行只有一行', last.rows === 2 && last.books === 1, JSON.stringify(last));
  ok('Y23 到最早一年后「上一年」不可点', last.prevDisabled === true, String(last.prevDisabled));

  console.log('\n[六] 关闭与遮挡');
  const inert = await p.evaluate(() => {
    const main = document.querySelector('main') || document.querySelector('#app') || document.body.firstElementChild;
    return { inert: main ? main.hasAttribute('inert') : null };
  });
  ok('Y24 弹层打开时主干被设为 inert', inert.inert !== false, JSON.stringify(inert));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(400);
  ok('Y25 Esc 关闭弹层', await p.evaluate(() => !document.querySelector('#yearReport')), '');

  console.log('\n[七] 存成年报图');
  await p.click('[data-action="open-year-report"]');
  await p.waitForSelector('#yearReport .yr-card');
  await p.waitForTimeout(250);
  const hasBtn = await p.evaluate(() => !!document.querySelector('.yr-acts [data-action="year-card"]'));
  ok('Z0 年报底部有「存成图片」', hasBtn, String(hasBtn));
  await p.click('.yr-acts [data-action="year-card"]');
  await p.waitForSelector('#yearCard #yearCanvas');
  await p.waitForTimeout(300);
  const card = await p.evaluate(() => {
    const cv = document.querySelector('#yearCanvas');
    const g = cv.getContext('2d');
    const corner = Array.from(g.getImageData(6, 6, 1, 1).data).slice(0, 3);
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let seal = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - 168) < 14 && Math.abs(d[i + 1] - 56) < 16 && Math.abs(d[i + 2] - 44) < 16) seal++;
    }
    return { w: cv.width, h: cv.height, corner, seal, label: document.querySelector('#yearCard .sh-head b').textContent.trim() };
  });
  ok('Z1 图宽 1080（与书摘卡同宽）', card.w === 1080, String(card.w));
  ok('Z2 高度随内容（≥1200）', card.h >= 1200, String(card.h));
  ok('Z3 白纸底 #f4ecdd', Math.abs(card.corner[0] - 244) < 6 && Math.abs(card.corner[1] - 236) < 6 && Math.abs(card.corner[2] - 221) < 8,
    JSON.stringify(card.corner));
  ok('Z4 年份与朱印用纯朱砂画出来了', card.seal > 3000, String(card.seal));
  ok('Z5 弹层抬头是「年 报 图」', /年\s*报\s*图/.test(card.label), card.label);

  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 8000 }).catch(() => null),
    p.click('[data-action="year-card-save"]')
  ]);
  ok('Z6 保存能下载 PNG，文件名叫「墨卷年报-年份」',
    !!dl && /^墨卷年报-\d{4}\.png$/.test(dl.suggestedFilename()),
    dl ? dl.suggestedFilename() : 'no download');

  await p.click('[data-action="year-card-theme"]');
  await p.waitForTimeout(300);
  const dark = await p.evaluate(() => Array.from(
    document.querySelector('#yearCanvas').getContext('2d').getImageData(6, 6, 1, 1).data).slice(0, 3));
  ok('Z7 换纸色到夜墨（底色 #191716）', Math.abs(dark[0] - 25) < 6 && Math.abs(dark[1] - 23) < 6 && Math.abs(dark[2] - 22) < 6,
    JSON.stringify(dark));

  await p.keyboard.press('Escape');
  await p.waitForTimeout(350);
  const afterOne = await p.evaluate(() => ({
    card: !!document.querySelector('#yearCard'),
    report: !!document.querySelector('#yearReport')
  }));
  ok('Z8 Esc 只关掉年报图，年报本身还在', !afterOne.card && afterOne.report, JSON.stringify(afterOne));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(350);
  ok('Z9 再按 Esc 关掉年报', await p.evaluate(() => !document.querySelector('#yearReport')), '');

  ok('Y26 全程没有脚本报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
