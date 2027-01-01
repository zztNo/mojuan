/* 墨卷 · 逐年对照（把有记录的年份排成一张年表）
   覆盖：入口、抬头、汇总、柱形比例与年份序、同比四态（首年/涨/跌/隔年）、
   行里的天数连读翻章卷数、点年份跳年报、Esc 分层关闭、单年不显示入口。 */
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

/* 四年有账、中间缺一年：
   Y-4 一小时（2 天）/ Y-3 两小时（4 天）/ Y-1 一小时半（3 天）/ Y 一小时（2 天）
   缺的 Y-2 不上表；Y 相对 Y-1 是相邻年，Y-1 相对 Y-3 是隔年 —— 两种口径都能验证 */
const seed = () => {
  const Y = new Date().getFullYear();
  const log = {};
  const put = (yy, days) => { days.forEach((d) => { log[yy + '-' + d] = 1800; }); };
  put(Y - 4, ['02-10', '02-11']);
  put(Y - 3, ['03-01', '03-02', '03-03', '03-04']);
  put(Y - 1, ['06-01', '06-02', '06-03']);
  put(Y, ['01-05', '01-06']);
  const evs = [];
  const at = (yy, mm, dd, hh) => new Date(yy, mm - 1, dd, hh, 20, 0, 0).getTime();
  evs.push({ t: at(Y, 1, 5, 21), id: 'shijing', ch: 1 });
  evs.push({ t: at(Y, 1, 6, 21), id: 'lunyu', ch: 2 });
  evs.push({ t: at(Y, 1, 6, 9), id: 'daodejing', ch: 3 });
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

  console.log('\n[一] 从年报进对照');
  await p.click('[data-action="open-year-report"]');
  await p.waitForSelector('#yearReport .yr-card');
  await p.waitForTimeout(260);
  const entry = await p.evaluate(() => {
    const b = document.querySelector('[data-action="year-compare"]');
    return { has: !!b, text: b ? b.textContent.trim() : '' };
  });
  ok('C0 年报底部有「逐年对照」入口（有两年以上记录才给）', entry.has && /逐年对照/.test(entry.text), JSON.stringify(entry));

  await p.click('[data-action="year-compare"]');
  await p.waitForSelector('#yearCompare .yc-card');
  await p.waitForTimeout(260);
  const head = await p.evaluate(() => ({
    title: (document.querySelector('#yearCompare .sh-head b') || {}).textContent.trim() || '',
    role: document.querySelector('#yearCompare .yc-card').getAttribute('role'),
    aria: document.querySelector('#yearCompare .yc-card').getAttribute('aria-label')
  }));
  ok('C1 抬头是「逐 年 对 照」', head.title === '逐 年 对 照', head.title);
  ok('C2 有 dialog 语义与无障碍名', head.role === 'dialog' && !!head.aria, JSON.stringify(head));

  console.log('\n[二] 汇总与柱形');
  const bars = await p.evaluate(() => [...document.querySelectorAll('.yc-bar')].map((d) => ({
    y: d.querySelector('span').textContent.trim(),
    h: Math.round(d.querySelector('i').getBoundingClientRect().height),
    pc: d.querySelector('i').style.height,
    now: d.classList.contains('now'),
    on: d.classList.contains('on'),
    tip: d.getAttribute('title')
  })));
  const sum = await p.evaluate(() => ({
    b: (document.querySelector('.yc-head b') || {}).textContent.trim() || '',
    s: (document.querySelector('.yc-head small') || {}).textContent.trim() || ''
  }));
  ok('C3 四年各一根柱（缺的那年不上表）', bars.length === 4, String(bars.length));
  ok('C4 柱形按年份从早到晚排', bars.map((b) => b.y).join(',') === [s.Y - 4, s.Y - 3, s.Y - 1, s.Y].join(','), bars.map((b) => b.y).join(','));
  ok('C5 最高的一根是 Y-3', bars[1].h > bars[0].h && bars[1].h > bars[3].h && bars[1].pc === '100%', JSON.stringify(bars.map((b) => b.h)));
  /* 两小时 vs 一小时：柱高该差一倍，不能都挤成差不多高 */
  ok('C6 柱高跟时长成正比（一小时正好是两小时的一半）', Math.abs(bars[3].h * 2 - bars[1].h) <= 2, bars[3].h + ' / ' + bars[1].h);
  ok('C7 有记录的柱子都标 on', bars.every((b) => b.on), JSON.stringify(bars.map((b) => b.on)));
  ok('C8 最新一年标 now', bars[3].now && !bars[2].now, JSON.stringify(bars.map((b) => b.now)));
  ok('C9 汇总写「4 年 · 累计 5 小时 30 分」', sum.b === '4 年 · 累计 5 小时 30 分', sum.b);
  ok('C10 汇总点出最好的一年', sum.s.indexOf('最好的一年是 ' + (s.Y - 3)) >= 0 && /2 小时/.test(sum.s), sum.s);
  ok('C11 柱形 title 带年份与时长', /年 · /.test(bars[1].tip) && /2 小时/.test(bars[1].tip), bars[1].tip);

  console.log('\n[三] 同比四态');
  const rows = await p.evaluate(() => [...document.querySelectorAll('.yc-row')].map((r) => ({
    y: r.querySelector('b').textContent.trim(),
    dur: r.querySelector('em').textContent.trim(),
    cmp: r.querySelector('.yc-cmp').textContent.trim(),
    cls: r.querySelector('.yc-cmp').className.replace('yc-cmp ', ''),
    tip: r.querySelector('.yc-cmp').getAttribute('title'),
    sub: r.querySelector('.yc-row-bot').textContent.trim(),
    bar: r.querySelector('.yc-row-bar i').style.width,
    now: r.classList.contains('now')
  })));
  ok('C12 行数也是四年', rows.length === 4, String(rows.length));
  ok('C13 最早一年没得比，写「—」', rows[0].cmp === '—' && rows[0].cls === 'none', JSON.stringify(rows[0]));
  ok('C14 相邻年翻倍，▲ 100% 用朱砂', rows[1].cmp === '▲ 100%' && rows[1].cls === 'up', JSON.stringify(rows[1]));
  ok('C15 相邻年下滑，▼ 33% 用青', rows[3].cmp === '▼ 33%' && rows[3].cls === 'down', JSON.stringify(rows[3]));
  ok('C16 隔年不算百分比，只标跟上一次记账的年份',
    rows[2].cmp === '隔年 · 较 ' + (s.Y - 3) && rows[2].cls === 'gap', JSON.stringify(rows[2]));
  ok('C17 同比 title 写明跟哪一年比', rows[1].tip.indexOf(String(s.Y - 4)) >= 0 && /较 \d{4} 年/.test(rows[1].tip), rows[1].tip);
  ok('C18 行里有时长', rows[1].dur === '2 小时' && rows[2].dur === '1 小时 30 分' && rows[3].dur === '1 小时', JSON.stringify(rows.map((r) => r.dur)));
  ok('C19 行里带天数、连读、翻章、卷数', rows[3].sub === '2 天 · 连读 2 天 · 3 次翻章 · 3 卷', rows[3].sub);
  ok('C20 行内细条按最大值算宽度', rows[1].bar === '100%' && rows[2].bar === '75%' && rows[0].bar === '50%', JSON.stringify(rows.map((r) => r.bar)));
  ok('C21 最新一年的行标 now', rows[3].now && !rows[2].now, JSON.stringify(rows.map((r) => r.now)));

  console.log('\n[四] 点年份跳年报 / Esc 分层');
  const inert = await p.evaluate(() => document.querySelector('#view').hasAttribute('inert'));
  ok('C22 对照开着时主干让开（inert）', inert === true, String(inert));

  await p.click('.yc-row[data-val="' + (s.Y - 1) + '"]');
  await p.waitForTimeout(320);
  const jump = await p.evaluate(() => ({
    gone: !document.querySelector('#yearCompare'),
    title: (document.querySelector('#yearReport .sh-head b') || {}).textContent || ''
  }));
  ok('C23 点 Y-1 那行，对照关掉、年报换到那一年', jump.gone && jump.title.indexOf(String(s.Y - 1)) >= 0, JSON.stringify(jump));

  await p.click('[data-action="year-compare"]');
  await p.waitForSelector('#yearCompare .yc-card');
  await p.waitForTimeout(200);
  const nowMark = await p.evaluate(() => {
    const n = document.querySelector('.yc-row.now');
    return n ? n.querySelector('b').textContent.trim() : '';
  });
  ok('C24 换了年报年份后，对照里高亮跟着走', nowMark === String(s.Y - 1), nowMark);

  await p.keyboard.press('Escape');
  await p.waitForTimeout(260);
  const esc1 = await p.evaluate(() => ({
    cmp: !!document.querySelector('#yearCompare'),
    rep: !!document.querySelector('#yearReport')
  }));
  ok('C25 第一下 Esc 只关对照，年报还留着', !esc1.cmp && esc1.rep, JSON.stringify(esc1));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  const esc2 = await p.evaluate(() => !!document.querySelector('#yearReport'));
  ok('C26 第二下 Esc 才关年报', esc2 === false, String(esc2));
  const back = await p.evaluate(() => !document.querySelector('#view').hasAttribute('inert'));
  ok('C27 弹层全关后主干恢复可操作', back === true, String(back));

  console.log('\n[五] 只有一年记录时不给入口');
  const p2 = await ctx.newPage();
  await p2.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p2.addInitScript((d) => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing'], settings: { pageMode: 'scroll', theme: 'day' },
      readLog: d, readEvents: [], pinned: []
    }));
  }, { [s.Y + '-01-05']: 1800 });
  await p2.goto(FILE + '#/me', { waitUntil: 'load' });
  await p2.waitForTimeout(800);
  await p2.click('[data-action="open-year-report"]');
  await p2.waitForSelector('#yearReport .yr-card');
  await p2.waitForTimeout(240);
  const single = await p2.evaluate(() => ({
    cmp: !!document.querySelector('[data-action="year-compare"]'),
    card: !!document.querySelector('[data-action="year-card"]')
  }));
  ok('C28 只有一年时不出对照按钮，存图仍可用', single.cmp === false && single.card === true, JSON.stringify(single));

  ok('C29 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
