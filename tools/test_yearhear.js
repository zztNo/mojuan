/* 墨卷 · 岁末回望把听书也认了
   覆盖：听书那一行小字（时长/天数/最多月，只算当年）、大数字仍只算读墨、
   月柱的听书记号与 tooltip、只听没读的那一年翻得到且改口、逐年对照行末的「听 X」、
   全只听没读时的汇总改口、年报图上画出青竹的听书、360 窄屏不溢出。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));
const { freezeNodeDate, freezePageDate } = require(path.resolve(__dirname, '../.tmp/freeze_date.js'));
freezeNodeDate('2026-12-15T10:00:00+08:00');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

function seed(a) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = a || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || [], lastRead: '', progress: {}, listenPos: {}, listenBooks: o.listenBooks || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: o.paper || 'xuan', fs: 19, lh: 2, rate: 1 },
    seconds: 0, readLog: o.readLog || {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {},
    listenSeconds: o.listenSeconds || 0, listenLog: o.listenLog || {}
  }));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-12-15T10:00:00+08:00');
  await p.addInitScript(seed, arg);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(820);
  return p;
};

/* 色相：青竹与朱砂分开认。color-mix() 算出来是 color(srgb r g b / a)，分量 0–1 */
const hueOf = (rgb) => {
  const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(rgb || '');
  const s = /^color\(srgb ([\d.eE+-]+) ([\d.eE+-]+) ([\d.eE+-]+)/.exec(rgb || '');
  const hex = /^#([\da-f]{6})$/i.exec(rgb || '');
  let r, g, b;
  if (m) { r = +m[1]; g = +m[2]; b = +m[3]; }
  else if (s) { r = +s[1] * 255; g = +s[2] * 255; b = +s[3] * 255; }
  else if (hex) { r = parseInt(hex[1].slice(0, 2), 16); g = parseInt(hex[1].slice(2, 4), 16); b = parseInt(hex[1].slice(4, 6), 16); }
  else return -1;
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.02) return -1;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
};
const isJade = (h) => h >= 60 && h <= 215;

const readReport = (p) => p.evaluate(() => {
  const root = document.querySelector('#yearReport');
  if (!root) return null;
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  return {
    title: txt(root.querySelector('.sh-head b')),
    n: txt(root.querySelector('.yr-hero b')),
    unit: txt(root.querySelector('.yr-hero > span')),
    note: txt(root.querySelector('.yr-hero small')),
    hear: txt(root.querySelector('.yr-hear')),
    hearColor: root.querySelector('.yr-hear b') ? getComputedStyle(root.querySelector('.yr-hear b')).color : '',
    grid: [...root.querySelectorAll('.yr-grid > div')].map((d) => txt(d.querySelector('b')) + '/' + txt(d.querySelector('span'))),
    months: [...root.querySelectorAll('.yr-mbar')].map((el, i) => ({
      m: i + 1,
      on: el.classList.contains('on'),
      hear: el.classList.contains('hear'),
      h: (el.querySelector('i') || {}).style ? el.querySelector('i').style.height : '',
      tip: el.getAttribute('title') || '',
      labelColor: el.querySelector('span') ? getComputedStyle(el.querySelector('span')).color : ''
    })),
    foot: txt(root.querySelector('.yr-foot')),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const Y = new Date().getFullYear();
  const P = (yy, mm, dd) => yy + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');

  /* 今年：3 月读了 3 天共 3 小时、5 月读了 30 分钟；听的是 3 月两天共 1 小时 40 分、
     4 月 20 分钟、11 月 10 分钟。去年：读 7 分钟，听 1 小时 30 分（5 月两天）。 */
  const readLog = { [P(Y, 3, 5)]: 3600, [P(Y, 3, 6)]: 3600, [P(Y, 3, 7)]: 3600, [P(Y, 5, 2)]: 1800, [P(Y - 1, 5, 5)]: 420 };
  const listenLog = {
    [P(Y, 3, 5)]: 3000, [P(Y, 3, 6)]: 3000, [P(Y, 4, 10)]: 1200, [P(Y, 11, 20)]: 600,
    [P(Y - 1, 6, 5)]: 3600, [P(Y - 1, 6, 6)]: 1800
  };
  const seedBoth = { readLog, listenLog, listenSeconds: 13200, shelf: [] };

  console.log('\n[一] 年报抬头：大数字仍是读墨，底下另起一行听书');
  {
    const p = await newPage(browser, seedBoth, errs);
    const entry = await p.evaluate(() => {
      const b = [...document.querySelectorAll('[data-action="open-year-report"]')].map((x) => x.textContent.trim());
      return b;
    });
    ok('A0 回望入口至少一处（听墨与年历各一扇门）', entry.filter((t) => /回望/.test(t)).length >= 1, JSON.stringify(entry));
    await p.evaluate(() => document.querySelector('[data-action="open-year-report"]').click());
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(280);
    const r = await readReport(p);
    ok('A1 大数字仍是读墨 3 小时 30 分', r && r.n === '3' && /30 分/.test(r.unit), r && (r.n + ' ' + r.unit));
    ok('A2 抬头小字照旧写「本年累计读墨」，不被听书带偏',
      r && r.note.indexOf(Y + ' 年累计读墨') >= 0 && !/耳朵/.test(r.note), r && r.note);
    ok('A3 听书那一行：2 小时 10 分 · 听过 4 天 · 最多 3 月（1 小时 40 分）',
      r && /听书 2 小时 10 分/.test(r.hear) && /听过 4 天/.test(r.hear) && /最多 3 月/.test(r.hear)
        && /1 小时 40 分/.test(r.hear), r && r.hear);
    ok('A4 听的天数只算今年（去年那两天不算进来）', r && /听过 4 天/.test(r.hear) && !/听过 6 天/.test(r.hear), r && r.hear);
    ok('A5 四格仍是读墨的四格（没被听书占位）',
      r && r.grid[0] === '4/读过天数' && r.grid[1] === '3/最长连读', r && r.grid.join(' '));
    ok('A6 听书那几个数字是青竹', r && isJade(hueOf(r.hearColor)), r && r.hearColor);
    ok('A7 页脚说清听书另记一笔、不算进读墨', r && /听书的时长另记一笔/.test(r.foot) && /不算进读墨/.test(r.foot), r && r.foot);

    console.log('\n[二] 月柱：读过画朱砂，听过点一枚青竹');
    const m3 = r.months[2], m4 = r.months[3], m5 = r.months[4], m11 = r.months[10];
    ok('B1 3 月既读又听：柱子有、月份字转青', m3.on && m3.hear, JSON.stringify(m3));
    ok('B2 3 月提示写「3 小时 · 另听 1 小时 40 分」', /^3 月 · 3 小时 · 另听 1 小时 40 分$/.test(m3.tip), m3.tip);
    ok('B3 4 月只听没读：柱子仍是空的，但标了听', !m4.on && m4.hear && m4.h === '0%', JSON.stringify(m4));
    ok('B4 4 月提示写「未读 · 另听 20 分钟」', /^4 月 · 未读 · 另听 20 分钟$/.test(m4.tip), m4.tip);
    ok('B5 5 月只读没听：提示里不带「另听」', m5.on && !m5.hear && m5.tip.indexOf('另听') < 0, m5.tip);
    ok('B6 11 月只听：h 为空桩、提示带听', !m11.on && m11.hear && /另听 10 分钟/.test(m11.tip), m11.tip);
    ok('B7 听过的那几个月，月份字与别的月份不是一个颜色', m3.hear && m5.hear === false && m3.labelColor !== m5.labelColor,
      m3.labelColor + ' vs ' + m5.labelColor);
    await p.context().close();
  }

  console.log('\n[三] 去年只听没读：那一年翻得到，抬头改口');
  {
    const p = await newPage(browser, seedBoth, errs);
    await p.evaluate(() => document.querySelector('[data-action="open-year-report"]').click());
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(250);
    /* 年份表是「新的在前」，val=-1（左箭头 / 上一年）往回翻一年 */
    await p.evaluate(() => document.querySelector('[data-action="year-step"][data-val="-1"]').click());
    await p.waitForTimeout(300);
    const r = await readReport(p);
    ok('C1 抬头换到去年', r && r.title.indexOf((Y - 1) + ' · 岁末回望') >= 0, r && r.title);
    ok('C2 读墨那一格是 7 分钟（老老实实报）', r && r.n === '7' && /分钟/.test(r.unit), r && (r.n + ' ' + r.unit));
    ok('C3 抬头小字补一句「这一年大半的工夫在耳朵上」', r && /大半的工夫在耳朵上/.test(r.note), r && r.note);
    ok('C4 听书行：1 小时 30 分 · 听过 2 天 · 最多 6 月', r && /听书 1 小时 30 分/.test(r.hear) && /听过 2 天/.test(r.hear) && /最多 6 月/.test(r.hear),
      r && r.hear);
    ok('C5 5 月只读、6 月只听：柱子与青竹各自落在自己那一格',
      r && r.months[4].on && !r.months[4].hear && r.months[5].hear && !r.months[5].on,
      r && JSON.stringify([r.months[4], r.months[5]]));
    await p.context().close();
  }

  console.log('\n[四] 逐年对照：每一行末尾多一笔「听」');
  {
    const p = await newPage(browser, seedBoth, errs);
    await p.evaluate(() => document.querySelector('[data-action="open-year-report"]').click());
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(250);
    await p.evaluate(() => document.querySelector('[data-action="year-compare"]').click());
    await p.waitForSelector('#yearCompare .yc-card');
    await p.waitForTimeout(250);
    const c = await p.evaluate(() => ({
      rows: [...document.querySelectorAll('.yc-row')].map((r) => ({
        y: r.querySelector('b').textContent.trim(),
        dur: r.querySelector('em').textContent.trim(),
        sub: r.querySelector('.yc-row-bot').textContent.replace(/\s+/g, ' ').trim()
      })),
      head: document.querySelector('.yc-head small').textContent.replace(/\s+/g, ' ').trim(),
      foot: document.querySelector('.yc-foot').textContent.replace(/\s+/g, ' ').trim()
    }));
    const cur = c.rows.find((r) => r.y === String(Y)) || {};
    const last = c.rows.find((r) => r.y === String(Y - 1)) || {};
    ok('D1 今年那一行末尾带「听 2 小时 10 分」', /听 2 小时 10 分$/.test(cur.sub), cur.sub);
    ok('D2 去年那一行写 7 分钟，末尾带「听 1 小时 30 分」',
      last.dur === '7 分钟' && /听 1 小时 30 分$/.test(last.sub), JSON.stringify(last));
    ok('D3 汇总仍只报读墨（最好的一年是今年，2 小时 30 分…）', /最好的一年是 20/.test(c.head), c.head);
    ok('D4 页脚说明听书附在行末', /听书的时长另记一笔，附在每一行末尾/.test(c.foot), c.foot);
    await p.context().close();
  }

  console.log('\n[五] 全只听没读：对照的汇总也改口');
  {
    const p = await newPage(browser, {
      listenLog: { [P(Y, 2, 3)]: 1800, [P(Y - 1, 8, 8)]: 2400, [P(Y - 2, 9, 9)]: 1200 },
      listenSeconds: 5400
    }, errs);
    await p.evaluate(() => document.querySelector('[data-action="open-year-report"]').click());
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(250);
    const r = await readReport(p);
    ok('E1 只听没读也翻得开年报（读墨那格是 0 分钟）', r && r.n === '0' && /分钟/.test(r.unit), r && (r.n + ' ' + r.unit));
    ok('E2 听书行写今天的年份那一笔', r && /听书 30 分钟/.test(r.hear), r && r.hear);
    await p.evaluate(() => document.querySelector('[data-action="year-compare"]').click());
    await p.waitForSelector('#yearCompare .yc-card');
    await p.waitForTimeout(250);
    const head = await p.evaluate(() => ({
      small: document.querySelector('.yc-head small').textContent.replace(/\s+/g, ' ').trim(),
      rows: document.querySelectorAll('.yc-row').length
    }));
    ok('E3 三年都在表上（只听也算一年）', head.rows === 3, String(head.rows));
    ok('E4 汇总改口「这几年都只听没读」', /只听没读/.test(head.small), head.small);
    await p.context().close();
  }

  console.log('\n[六] 年报图上也有听书那一笔（画的是青竹）');
  {
    const p = await newPage(browser, seedBoth, errs);
    await p.evaluate(() => document.querySelector('[data-action="open-year-report"]').click());
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(250);
    await p.evaluate(() => document.querySelector('[data-action="year-card"]').click());
    await p.waitForSelector('#yearCanvas');
    await p.waitForTimeout(350);
    const card = await p.evaluate(() => {
      const cv = document.querySelector('#yearCanvas');
      const g = cv.getContext('2d');
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      let jade = 0, seal = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i] - 76) < 26 && Math.abs(d[i + 1] - 107) < 26 && Math.abs(d[i + 2] - 91) < 26) jade++;
        if (Math.abs(d[i] - 168) < 14 && Math.abs(d[i + 1] - 56) < 16 && Math.abs(d[i + 2] - 44) < 16) seal++;
      }
      return { w: cv.width, jade, seal };
    });
    ok('F1 图上确有青竹的字（「另听 …」那一笔）', card.jade > 120, String(card.jade));
    ok('F2 朱砂照旧（年份与柱子没被青竹盖掉）', card.seal > 3000, String(card.seal));
    await p.context().close();
  }

  console.log('\n[七] 360 窄屏：听书那行折行但不溢出');
  {
    const p = await newPage(browser, seedBoth, errs, 360);
    await p.evaluate(() => document.querySelector('[data-action="open-year-report"]').click());
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(280);
    const r = await readReport(p);
    ok('G1 弹层没有横向溢出', r && r.overflow <= 0, r && r.overflow);
    const box = await p.evaluate(() => {
      const el = document.querySelector('.yr-hear');
      const card = document.querySelector('.yr-card');
      if (!el || !card) return null;
      return { sw: el.scrollWidth, cw: el.clientWidth, cardW: Math.round(card.getBoundingClientRect().width) };
    });
    ok('G2 听书那行在卡片宽内折行，没被裁掉', !!box && box.sw <= box.cw + 1 && box.cardW <= 360,
      JSON.stringify(box));
    const headFit = await p.evaluate(() => {
      const h = document.querySelector('.ink-head');
      const s = document.querySelector('.section-head');
      if (!h || !s) return null;
      return { head: Math.round(h.getBoundingClientRect().width), box: Math.round(s.getBoundingClientRect().width) };
    });
    ok('G3 墨斋里「听墨」标题那行也放得下（累计 + 回望）', !!headFit && headFit.head <= headFit.box,
      JSON.stringify(headFit));
    await p.context().close();
  }

  console.log('\n[八] 只听没读：从「听墨」标题上那扇「回望」门也进得去年报');
  {
    const onlyListen = {
      shelf: [], listenSeconds: 5400,
      listenLog: { [P(Y, 6, 5)]: 3600, [P(Y, 6, 6)]: 1800 }
    };
    const p = await newPage(browser, onlyListen, errs);
    const doors = await p.evaluate(() => {
      const all = [...document.querySelectorAll('[data-action="open-year-report"]')];
      return {
        n: all.length,
        inInk: all.filter((b) => !!b.closest('.ink-head')).length,
        heat: !!document.querySelector('.read-log.heat'),
        ink: !!document.querySelector('.ink-card')
      };
    });
    /* v198 起热力图也认听，所以只听没读时「读墨年历」那节照样在、
       上面也有回望入口：一共两扇门，哪一扇都得打得开 */
    ok('H1 只读没读仍在（v198 起热力图叠听），两扇「回望」门都在',
      doors.heat && doors.ink && doors.n === 2, JSON.stringify(doors));
    ok('H2 新添的那扇挂在「听墨」标题行上、挨着累计时长',
      doors.inInk === 1 && doors.n - doors.inInk === 1, JSON.stringify(doors));
    await p.evaluate(() => document.querySelector('.ink-head [data-action="open-year-report"]').click());
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(280);
    const r = await readReport(p);
    ok('H3 年报打得开，听书那行写着 1 小时 30 分 · 听过 2 天',
      r && /听书 1 小时 30 分/.test(r.hear) && /听过 2 天/.test(r.hear), r && r.hear);
    ok('H4 读墨大数字老实写 0 分钟，不把听的算进去',
      r && r.n === '0' && /分钟/.test(r.unit), r && (r.n + ' ' + r.unit));
    ok('H5 抬头改口说这一年大半在耳朵上', r && /大半的工夫在耳朵上/.test(r.note), r && r.note);
    await p.context().close();
  }

  if (errs.length) { console.log('\n页面错误：\n  ' + errs.join('\n  ')); fail += errs.length; }
  console.log('\n通过 ' + pass + ' 条，失败 ' + fail + ' 条');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
