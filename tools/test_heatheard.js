/* 墨卷 · 读墨年历叠上听（青竹色阶）
   造一份「只读 / 只听 / 又读又听」三种日子的半年记录，验证：
   格子色相分得开、深浅按总时长分档、顶部统计各说各的、图例按数据取舍、
   纯听的人也能看到这张图、月历与当天明细同样认这两件事。 */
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

/* 颜色解析：computed style 可能是 rgb()/rgba()，也见过 color(srgb …) 与 hex（自定义属性原样带出） */
function parseColor(s) {
  const t = String(s || '').trim();
  let m = t.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  m = t.match(/^color\(srgb\s+([^)]+)\)$/);
  if (m) {
    const p = m[1].trim().split(/\s+/).map(Number);
    return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 };
  }
  m = t.match(/^#([0-9a-f]{6})$/i);
  if (m) { const v = parseInt(m[1], 16); return { r: v >> 16 & 255, g: v >> 8 & 255, b: v & 255, a: 1 }; }
  return null;
}
function hueOf(s) {
  const c = parseColor(s);
  if (!c) return -1;
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.008) return -1;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
function lumOf(s) {
  const c = parseColor(s);
  if (!c) return -1;
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
}
const isGreen = (h) => h >= 90 && h <= 210;
/* 青竹与纸色对半混时色相偏黄绿（约 70°），判断「是不是青竹系」得放宽些；
   朱砂系在 0–30° 一带，两者不会撞上 */
const isJade = (h) => h >= 60 && h <= 215;
const isRed = (h) => h >= 0 && h <= 45;

function seed(opts) {
  const night = !!(opts && opts.night);
  const onlyListen = !!(opts && opts.onlyListen);
  const mk = (i) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  /* 只读：今天前 1/2/3 天，各 30 分钟（连读 3 天）
     只听：前 5/6 天，各 40 分钟
     又读又听：前 8/12 天，读 10 分钟 + 听 60 分钟 */
  const readOnly = [mk(1), mk(2), mk(3)];
  const heardOnly = [mk(5), mk(6)];
  const both = [mk(8), mk(12)];
  const log = {}, hlog = {};
  if (!onlyListen) readOnly.forEach((k) => { log[k] = 1800; });
  heardOnly.forEach((k) => { hlog[k] = 2400; });
  /* 又读又听那两天：只听模式下只写听的那一半 */
  both.forEach((k) => { hlog[k] = 3600; if (!onlyListen) log[k] = 600; });
  return {
    night, onlyListen, readOnly, heardOnly, both,
    state: {
      v: 6,
      shelf: [],
      settings: { pageMode: 'scroll', theme: night ? 'night' : 'day', paper: night ? 'night' : 'xuan' },
      readLog: log, listenLog: hlog, readEvents: []
    }
  };
}

async function newPage(browser, data, width) {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript((st) => {
    if (localStorage.getItem('mojuan.state.v1')) return;
    localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
  }, data.state);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(900);
  return { ctx, p, errs };
}

async function heatInfo(p) {
  return p.evaluate(() => {
    const box = document.querySelector('.read-log.heat');
    if (!box) return null;
    const bg = (el, pseudo) => getComputedStyle(el, pseudo).backgroundColor;
    const q = (s) => Array.from(box.querySelectorAll(s));
    /* 只数网格里的格子：图例里那几枚「听 / 读+听」的样块也带同样的类名 */
    const heard = q('.hm-grid .hm-cell.heard');
    const both = q('.hm-grid .hm-cell.both');
    return {
      cells: q('.hm-grid .hm-cell').length,
      heardN: heard.length,
      bothN: both.length,
      heardBg: heard.map((e) => bg(e)),
      heardTip: heard.map((e) => e.title),
      bothBg: both.map((e) => bg(e)),
      bothEdge: both.map((e) => bg(e, '::after')),
      readOnlyBg: q('button.hm-cell.lv2').filter((e) => !e.classList.contains('heard') && !e.classList.contains('both')).map((e) => bg(e)),
      top: box.querySelector('.hm-top').textContent.replace(/\s+/g, ' ').trim(),
      topHeardColor: (function () {
        const el = box.querySelector('.hm-top b.hm-heard');
        return el ? getComputedStyle(el).color : '';
      })(),
      legendText: box.querySelector('.hm-legend').textContent.replace(/\s+/g, ' ').trim(),
      legendBg: q('.hm-legend .hm-cell').map((e) => bg(e)),
      legendKeys: q('.hm-legend .hm-key').map((e) => e.textContent.trim())
    };
  });
}

async function readMc(p) {
  return p.evaluate(() => {
    const g = document.querySelector('.mc-grid');
    if (!g) return null;
    const bg = (el, pseudo) => getComputedStyle(el, pseudo).backgroundColor;
    return {
      title: (document.querySelector('.mc-title') || {}).textContent || '',
      heard: Array.from(g.querySelectorAll('.mc-day.heard')).map((e) => ({ key: e.dataset.val, t: e.textContent.replace(/\s+/g, ''), bg: bg(e) })),
      both: Array.from(g.querySelectorAll('.mc-day.both')).map((e) => ({ key: e.dataset.val, edge: bg(e, '::after') })),
      sum: document.querySelector('.mc-sum').textContent.replace(/\s+/g, ' ').trim()
    };
  });
}
/* 打开月历（或沿用已开着的月份），往前/往后翻，直到翻到有某类格子的那一月。
   测试数据按「今天往前 1–12 天」摆，月初跑起来会落到上个月去，所以不能假设就在本月。 */
async function gotoMonthWith(p, want) {
  const open = await p.evaluate(() => !document.querySelector('#monthCal .mc-grid'));
  if (open) {
    await p.evaluate(() => document.querySelector('[data-action="open-month-cal"]').click());
    await p.waitForTimeout(500);
  }
  let mc = await readMc(p);
  for (let i = 0; i < 6; i++) {
    if (mc && mc[want] && mc[want].length) break;
    const dir = await p.evaluate(() => {
      const prev = document.querySelector('[data-action="mc-step"][data-val="-1"]');
      const next = document.querySelector('[data-action="mc-step"][data-val="1"]');
      if (prev && !prev.disabled) return -1;
      if (next && !next.disabled) return 1;
      return 0;
    });
    if (!dir) break;
    await p.evaluate((d) => document.querySelector('[data-action="mc-step"][data-val="' + d + '"]').click(), dir);
    await p.waitForTimeout(400);
    mc = await readMc(p);
  }
  return mc;
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 一格两件事：色相与深浅');
  const s1 = seed();
  const A = await newPage(browser, s1);
  const h = await heatInfo(A.p);
  ok('A0 读墨年历卡片仍在，182 格', !!h && h.cells === 182, JSON.stringify(h && h.cells));
  ok('A1 只听的日子 2 格、又读又听 2 格', h.heardN === 2 && h.bothN === 2,
    'heard=' + (h && h.heardN) + ' both=' + (h && h.bothN));
  const heardHue = h.heardBg.map(hueOf);
  const readHue = h.readOnlyBg.map(hueOf);
  ok('A2 只听的格子是青竹（色相 90–210）', heardHue.length === 2 && heardHue.every(isGreen),
    JSON.stringify(heardHue));
  ok('A3 只读的格子是朱砂（色相 ≤45）', readHue.length === 3 && readHue.every(isRed),
    JSON.stringify(readHue));
  ok('A4 又读又听的格子底色仍是朱砂', h.bothBg.map(hueOf).every(isRed), JSON.stringify(h.bothBg.map(hueOf)));
  ok('A5 又读又听的格子压一条青竹底边', h.bothEdge.map(hueOf).every(isGreen),
    JSON.stringify(h.bothEdge));
  const tipBoth = h.heardTip.join(' | ');
  ok('A6 只听的格子提示里只说听', /听 40 分钟/.test(tipBoth) && !/读 \d+ 分钟/.test(tipBoth), tipBoth);

  console.log('\n[二] 顶部统计各说各的');
  ok('B1 读的账照旧（3 天 × 30 + 2 天 × 10 = 1 小时 50 分）', /近半年读 1 小时 50 分/.test(h.top), h.top);
  ok('B2 听的账单列（2×40 + 2×60 = 3 小时 20 分）', /另听 3 小时 20 分/.test(h.top), h.top);
  ok('B3 读过 5 天、听过 4 天', /读过 5 天/.test(h.top) && /听过 4 天/.test(h.top), h.top);
  ok('B4 最长连读只按读算（3 天）', /最长连读 3 天/.test(h.top), h.top);
  ok('B5 听的那两个数字用青竹色', isGreen(hueOf(h.topHeardColor)), h.topHeardColor);
  ok('B6 图例加了「听」与「读+听」两枚', h.legendKeys.join(',') === '听,读+听', JSON.stringify(h.legendKeys));
  const lgHue = h.legendBg.map(hueOf);
  ok('B7 图例里的色阶仍是朱砂（读为主）', lgHue.slice(1, 5).every(isRed), JSON.stringify(lgHue));

  console.log('\n[三] 只听不读的人也要看到这张图');
  const s3 = seed({ onlyListen: true });
  const C = await newPage(browser, s3);
  const h3 = await heatInfo(C.p);
  ok('C0 没有 readLog 但有 listenLog 时卡片照样出现', !!h3, h3 ? 'ok' : 'missing');
  ok('C1 只听的日子 4 格，没有朱砂格', h3.heardN === 4 && h3.bothN === 0,
    'heard=' + h3.heardN + ' both=' + h3.bothN);
  ok('C2 顶部写「近半年听 …」不写「读过」也不写「最长连读」',
    /近半年听 3 小时 20 分/.test(h3.top) && !/读过/.test(h3.top) && !/最长连读/.test(h3.top), h3.top);
  ok('C3 听过 4 天', /听过 4 天/.test(h3.top), h3.top);
  const lg3 = h3.legendBg.map(hueOf);
  /* 第一枚是 lv0（纸色底，本来就是没读没听的样子），浅深四档该全是青竹 */
  ok('C4 图例色阶整排转青竹，没有一枚朱砂块', lg3.slice(1).every(isJade), JSON.stringify(lg3));
  ok('C5 纯听时不出「听 / 读+听」那两枚说明（整排已是青竹）', h3.legendKeys.length === 0,
    JSON.stringify(h3.legendKeys));

  console.log('\n[四] 按月看：月历也认这两件事');
  const mc = await gotoMonthWith(A.p, 'heard');
  ok('D0 月历能翻到有「只听」的那一月', !!mc && mc.heard.length === 2,
    (mc && mc.title.trim()) + ' heard=' + (mc && mc.heard.length));
  ok('D1 只听的日子整格青竹', mc.heard.every((x) => isGreen(hueOf(x.bg))), JSON.stringify(mc.heard.map((x) => x.bg)));
  ok('D2 只听的日子格子里写「听40」而不是「40 分」', mc.heard.every((x) => /听40$/.test(x.t)),
    JSON.stringify(mc.heard.map((x) => x.t)));
  ok('D4 月度汇总里读与听分开写', /另听/.test(mc.sum), mc.sum);

  console.log('\n[五] 点某一天：明细里也分读与听');
  await A.p.evaluate((k) => document.querySelector('.mc-day.heard[data-val="' + k + '"]').click(), mc.heard[0].key);
  await A.p.waitForTimeout(450);
  const dd2 = await A.p.evaluate(() => {
    const s = document.querySelector('#dayDetail .dd-sum');
    const em = document.querySelector('#dayDetail .dd-empty');
    return { sum: s ? s.textContent.replace(/\s+/g, ' ').trim() : '', empty: em ? em.textContent.replace(/\s+/g, ' ').trim() : '' };
  });
  ok('E2 纯听那天的明细直接说「都是听的」', /都是听的/.test(dd2.sum) && /都是听的/.test(dd2.empty), dd2.sum + ' / ' + dd2.empty);

  await A.p.evaluate(() => document.querySelector('#dayDetail [data-action="close-day-detail"]').click());
  await A.p.waitForTimeout(350);
  const mc2 = await gotoMonthWith(A.p, 'both');
  /* 种子用的是「今天前 8 / 12 天」：月初时这两天会分属两个月，月历当月只剩一天。
     这里要验的是「有 both 标记的日子都带青竹底边」，不该把当月天数写死成 2。 */
  ok('D3 又读又听的日子有青竹底边', mc2.both.length >= 1 && mc2.both.every((x) => isJade(hueOf(x.edge))),
    JSON.stringify(mc2.both.map((x) => x.edge)));
  await A.p.evaluate((k) => document.querySelector('.mc-day.both[data-val="' + k + '"]').click(), mc2.both[0].key);
  await A.p.waitForTimeout(450);
  const dd = await A.p.evaluate(() => {
    const el = document.querySelector('#dayDetail .dd-sum');
    const em = document.querySelector('#dayDetail .dd-empty');
    return { sum: el ? el.textContent.replace(/\s+/g, ' ').trim() : '', empty: em ? em.textContent.replace(/\s+/g, ' ').trim() : '' };
  });
  ok('E0 又读又听那天的明细写「读 10 · 听 60」', /读 10 · 听 60/.test(dd.sum), dd.sum);
  ok('E1 那天没有翻章记录时，空态说清分钟怎么来的', /读 10 · 听 60/.test(dd.empty), dd.empty);

  console.log('\n[六] 夜墨：青竹亮一档，字要转深');
  const s6 = seed({ night: true });
  const F = await newPage(browser, s6);
  const h6 = await heatInfo(F.p);
  ok('F0 夜墨下青竹格仍是青色', h6.heardBg.map(hueOf).every(isGreen), JSON.stringify(h6.heardBg.map(hueOf)));
  ok('F1 夜墨的青竹比日间亮（同一档背景色不同）', h6.heardBg[0] !== h.heardBg[0],
    h.heardBg[0] + ' vs ' + h6.heardBg[0]);
  await F.p.evaluate(() => document.querySelector('[data-action="open-month-cal"]').click());
  await F.p.waitForTimeout(450);
  const mc6 = await F.p.evaluate(() => {
    const el = document.querySelector('.mc-day.heard.lv3') || document.querySelector('.mc-day.heard.lv4');
    if (!el) return null;
    return { cls: el.className, color: getComputedStyle(el).color };
  });
  ok('F2 夜墨月历里青竹格的字转成深墨（亮底不能再压白字）',
    !!mc6 && lumOf(mc6.color) < 0.42, JSON.stringify(mc6) + ' lum=' + (mc6 && lumOf(mc6.color)));

  console.log('\n[七] 360px 窄屏与错误');
  const G = await newPage(browser, s1, 360);
  const narrow = await G.p.evaluate(() => {
    const top = document.querySelector('.hm-top');
    const w = document.documentElement.clientWidth;
    const over = Array.from(document.querySelectorAll('.read-log.heat, .hm-top, .hm-legend'))
      .filter((e) => e.getBoundingClientRect().right > w + 1).length;
    return { over, w, legendH: top ? top.querySelector('.hm-legend').getBoundingClientRect().height : 0 };
  });
  ok('G0 360px 上热力图不横向溢出', narrow.over === 0, JSON.stringify(narrow));
  ok('G1 图例多了两枚也不会撑到看不见', narrow.legendH > 0 && narrow.legendH < 40, 'h=' + narrow.legendH);

  ok('H0 四个页面全程无控制台错误',
    A.errs.length + C.errs.length + F.errs.length + G.errs.length === 0,
    [].concat(A.errs, C.errs, F.errs, G.errs).join(' | '));

  await browser.close();
  console.log(`\n读墨年历叠听专项：${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
