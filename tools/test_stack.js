/* 墨卷 · 「读墨记」七日柱状图里的读/听堆叠
   覆盖：一根柱子两截（底下读、上面听）、两截按分钟成比例、柱高按总量归一、
   只听的日子整根青竹、只读的日子整根朱砂、两段色相分得开、今天那根更实、
   图例只摆有数据的、顶部那行「另听 X」与目标条只按读算、只听没读时的说明、
   360px 不出界且目标那句不拆行、脏 listenLog 不印负数。 */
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

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const a = arg || {};
  const key = (o) => o.getFullYear() + '-' + String(o.getMonth() + 1).padStart(2, '0')
    + '-' + String(o.getDate()).padStart(2, '0');
  const day = (n) => key(new Date(Date.now() - n * 86400000));
  const read = {}; const lis = {};
  Object.keys(a.read || {}).forEach((n) => { read[day(Number(n))] = a.read[n] * 60; });
  Object.keys(a.heard || {}).forEach((n) => { lis[day(Number(n))] = a.heard[n] * 60; });
  /* listenRaw：原样塞进去的脏账（负数、非法键、非数），考 normalizeState 的清洗 */
  Object.keys(a.listenRaw || {}).forEach((k) => { lis[k === 'today' ? day(0) : k] = a.listenRaw[k]; });
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: [], lastRead: '', progress: {}, listenPos: {},
    settings: { pageMode: 'scroll', theme: a.night ? 'night' : 'day', paper: a.night ? 'night' : 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: read, listenSeconds: 0, listenLog: lis,
    readEvents: {}, bookmarks: {}, checkin: { last: '', streak: 0, days: 0, hist: [] },
    annotations: {}, finished: {}, dailyGoal: a.goal || 30
  }));
}

const snap = (p) => p.evaluate(() => {
  const card = document.querySelector('.read-log');
  if (!card) return { there: false };
  const q = (s) => card.querySelector(s);
  const bars = Array.from(card.querySelectorAll('.rl-col')).map((c) => {
    const bar = c.querySelector('.rl-bar');
    const wrap = c.querySelector('.rl-bar-wrap');
    const br = bar.getBoundingClientRect();
    return {
      label: (c.querySelector('span') || {}).textContent || '',
      title: c.getAttribute('title') || '',
      hPct: bar.style.height,
      barH: br.height, barTop: br.top, barBottom: br.bottom,
      wrapH: wrap.getBoundingClientRect().height,
      trackBg: getComputedStyle(wrap, '::before').backgroundColor,
      barLeft: br.left, barRight: br.right, barW: br.width,
      segs: Array.from(bar.querySelectorAll('.rl-seg')).map((s) => {
        const r = s.getBoundingClientRect();
        return {
          kind: s.classList.contains('rl-seg-read') ? 'read' : 'hear',
          h: r.height, top: r.top, bottom: r.bottom,
          bg: getComputedStyle(s).backgroundColor
        };
      })
    };
  });
  const heard = q('.rl-heard');
  const goal = q('.rl-goal');
  const legend = q('.rl-legend');
  const track = q('.rl-track i');
  return {
    there: true,
    empty: card.classList.contains('rl-empty'),
    topText: (q('.rl-top > div') ? q('.rl-top > div').textContent : '').replace(/\s+/g, ' ').trim(),
    heardText: heard ? heard.textContent.trim() : '',
    heardColor: heard ? getComputedStyle(heard).color : '',
    goalText: goal ? goal.textContent.replace(/\s+/g, ' ').trim() : '',
    goalLines: goal ? goal.getClientRects().length : 0,
    trackW: track ? track.style.width : '',
    trackPx: track ? track.getBoundingClientRect().width : 0,
    legend: legend ? Array.from(legend.querySelectorAll('span')).map((s) => s.textContent.trim()) : null,
    legendColors: legend ? Array.from(legend.querySelectorAll('i')).map((i) => getComputedStyle(i).backgroundColor) : [],
    note: (q('.rl-note') ? q('.rl-note').textContent : '').replace(/\s+/g, ' ').trim(),
    cardText: card.textContent.replace(/\s+/g, ' ').trim(),
    jade: getComputedStyle(document.documentElement).getPropertyValue('--jade').trim(),
    theme: document.body.dataset.theme || '',
    vw: window.innerWidth,
    bars
  };
});

/* 页面给的是 "rgb(r, g, b)" 或 "color(srgb r g b / a)" 两种写法，都收 */
function col(s) {
  if (!s) return { r: 0, g: 0, b: 0, a: 1 };
  /* --jade 这类自定义属性取出来是 #rrggbb，算色相前先摊成 rgb */
  if (s.charAt(0) === '#') {
    const h = s.slice(1);
    const n = h.length === 3 ? h.split('').map((x) => x + x).join('') : h;
    return { r: parseInt(n.slice(0, 2), 16), g: parseInt(n.slice(2, 4), 16), b: parseInt(n.slice(4, 6), 16), a: 1 };
  }
  if (/^rgba?\(/.test(s)) {
    const p = s.replace(/^rgba?\(|\)$/g, '').split(/[,\s\/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  const m = /([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?/.exec(s);
  if (!m) return { r: 0, g: 0, b: 0, a: 1 };
  return { r: Number(m[1]) * 255, g: Number(m[2]) * 255, b: Number(m[3]) * 255, a: m[4] === undefined ? 1 : Number(m[4]) };
}
function hue(s) {
  const c = col(s);
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.0001) return -1;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return ((h * 60) + 360) % 360;
}
function lum(s) {
  const c = col(s);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(760);
  return p;
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ---------- A. 一柱两截 ---------- */
  console.log('\n[一] 同一天既读又听：底下读、上面听');
  {
    /* 两天前：读 45 听 25；三天前只读 22；四天前只听 50 */
    const p = await newPage(browser, { read: { 0: 18, 2: 45, 3: 22 }, heard: { 0: 30, 2: 25, 4: 50 } }, errs);
    const s = await snap(p);
    const both = s.bars.find((b) => b.segs.length === 2);
    ok('A1 那天确实两截', !!both, JSON.stringify(s.bars.map((b) => b.segs.length)));
    if (both) {
      const rd = both.segs.find((x) => x.kind === 'read');
      const hr = both.segs.find((x) => x.kind === 'hear');
      ok('A2 读在下、听在上（读段的底贴着柱底，听段的顶贴着柱顶）',
        Math.abs(rd.bottom - both.barBottom) <= 1.2 && Math.abs(hr.top - both.barTop) <= 1.2,
        `read.bottom=${rd.bottom.toFixed(1)} bar.bottom=${both.barBottom.toFixed(1)} hear.top=${hr.top.toFixed(1)} bar.top=${both.barTop.toFixed(1)}`);
      const ratio = rd.h / both.barH;
      ok('A3 两截按分钟成比例（45:25 → 读占 64.3%）',
        Math.abs(ratio - 45 / 70) < 0.02, (ratio * 100).toFixed(1) + '%');
      ok('A4 柱高按「读 + 听」的总量归一（这天的 70 分钟是全周最高，顶到满格）',
        Math.abs(both.barH - both.wrapH) <= 1.5, both.barH.toFixed(1) + ' / ' + both.wrapH.toFixed(1));
    }
    const onlyRead = s.bars.find((b) => b.segs.length === 1 && b.segs[0].kind === 'read');
    const onlyHear = s.bars.find((b) => b.segs.length === 1 && b.segs[0].kind === 'hear');
    ok('A5 只读的那天整根朱砂（没有多出一截空的青竹）',
      !!onlyRead && Math.abs(onlyRead.segs[0].h - onlyRead.barH) <= 1.2, JSON.stringify(onlyRead && onlyRead.segs));
    ok('A6 只听的那天整根青竹', !!onlyHear && Math.abs(onlyHear.segs[0].h - onlyHear.barH) <= 1.2,
      JSON.stringify(onlyHear && onlyHear.segs));
    ok('A7 柱高按总量比：听 50 分钟那根比读 22 分钟那根高',
      onlyHear && onlyRead && onlyHear.barH > onlyRead.barH + 6,
      (onlyHear ? onlyHear.barH.toFixed(1) : '-') + ' vs ' + (onlyRead ? onlyRead.barH.toFixed(1) : '-'));

    /* ---------- B. 颜色 ---------- */
    const rd = both.segs.find((x) => x.kind === 'read');
    const hr = both.segs.find((x) => x.kind === 'hear');
    const dh = Math.abs(hue(rd.bg) - hue(hr.bg));
    ok('B1 读段朱砂、听段青竹（色相差 > 90°）', dh > 90, hue(rd.bg).toFixed(0) + '° vs ' + hue(hr.bg).toFixed(0) + '°');
    ok('B2 听段色相落在青绿一侧（100°–170°）', hue(hr.bg) > 100 && hue(hr.bg) < 170, hue(hr.bg).toFixed(0) + '°');
    const todayCol = s.bars[6];
    const otherRead = s.bars.find((b) => b.label !== '今' && b.segs.length && b.segs[0].kind === 'read');
    ok('B3 今天那根更实（读段不掺底），往日那根掺淡',
      col(todayCol.segs[0].bg).a >= 0.99 && col(otherRead.segs[0].bg).a < 0.9,
      col(todayCol.segs[0].bg).a + ' / ' + col(otherRead.segs[0].bg).a);
    ok('B4 有听才摆图例，且两个都在', s.legend && s.legend.length === 2 && s.legend.join('') === '读听', JSON.stringify(s.legend));
    const jadeHue = hue(s.jade);
    ok('B5 图例里的青竹与柱子上的听段同一个色', Math.abs(hue(s.legendColors[1]) - jadeHue) < 24,
      hue(s.legendColors[1]).toFixed(0) + '° vs ' + jadeHue.toFixed(0) + '°');

    /* ---------- C. 顶部那行 ---------- */
    ok('C1 顶上写「另听 30 分钟」（带单位，不写裸数字）', /· 另听 30 分钟/.test(s.topText), s.topText);
    ok('C2 「另听」用青竹色（与柱子上的听段同色系）', Math.abs(hue(s.heardColor) - jadeHue) < 24,
      hue(s.heardColor).toFixed(0) + '° vs ' + jadeHue.toFixed(0) + '°');
    ok('C3 目标条只按读算（今天读 18 / 目标 30 → 60%）', Math.abs(parseFloat(s.trackW) - 60) < 0.6, s.trackW);
    ok('C4 听不进目标：文案按读算「还差 12 分钟」，不是听 48 分钟已达成', /还差 12 分钟/.test(s.goalText), s.goalText);
    ok('C5 七根柱子一根不少', s.bars.length === 7, s.bars.length);
    ok('C6 每根柱子的 title 说清两件事', /读 45 分钟 · 听 25 分钟/.test(both.title), both.title);
    ok('D0 空白的那天 title 直说「没读也没听」',
      s.bars.some((b) => /没读也没听/.test(b.title)), s.bars.map((b) => b.title).join(' | '));
    await p.close();
  }

  /* ---------- D. 只说没读 ---------- */
  console.log('\n[二] 只听没读的那一类人');
  {
    const p = await newPage(browser, { heard: { 1: 50, 3: 25 } }, errs);
    const s = await snap(p);
    ok('D1 照样摆出七根柱子（不是一张空图）', !s.empty && s.bars.length === 7, JSON.stringify({ empty: s.empty, n: s.bars.length }));
    ok('D2 每根听过的柱子都是青竹', s.bars.filter((b) => b.segs.length === 1 && b.segs[0].kind === 'hear').length === 2,
      JSON.stringify(s.bars.map((b) => b.segs.map((x) => x.kind))));
    ok('D3 图例只剩「听」，不留一个没有柱子的「读」', s.legend && s.legend.join('') === '听', JSON.stringify(s.legend));
    ok('D4 底下说明那句讲清「绿的那截是听书的时间」', /绿的那截是听书的时间/.test(s.note), s.note);
    ok('D5 说明里点了「听墨」，也点了「不算读墨目标」', /听墨/.test(s.note) && /不算读墨目标/.test(s.note), s.note);
    ok('D6 不再说「这张图只记用眼睛读的那一段」（现在图上就画着听）',
      !/只记用眼睛读的那一段/.test(s.note), s.note);
    ok('D7 顶上仍写「今日 0 分钟」，不拿听的时间冒充读', /今日 0 分钟/.test(s.topText), s.topText);
    await p.close();
  }
  {
    const p = await newPage(browser, {}, errs);
    const s = await snap(p);
    ok('D8 读也没听也没有 → 回到原来那句「翻开任意一卷」', s.empty && /翻开任意一卷/.test(s.cardText), s.cardText.slice(0, 40));
    ok('D9 空图里不摆柱子', s.bars.length === 0, s.bars.length);
    ok('D10 空图里也不提「听墨」', !/听墨/.test(s.cardText), s.cardText.slice(0, 60));
    await p.close();
  }

  /* ---------- E. 归一与比例 ---------- */
  console.log('\n[三] 一根柱子的高矮只比总时长');
  {
    /* 读 60 一天、听 60 一天、读 30 听 30 一天：三根柱子该一样高 */
    const p = await newPage(browser, { read: { 3: 60, 2: 30 }, heard: { 4: 60, 2: 30 } }, errs);
    const s = await snap(p);
    const a = s.bars.find((b) => /2026|20/.test(b.title) && /读 60 分钟$/.test(b.title));
    const b2 = s.bars.find((b) => /听 60 分钟$/.test(b.title));
    const c2 = s.bars.find((b) => b.segs.length === 2);
    ok('E1 读 60 与听 60 两根柱子一样高（横着比的是总时长）',
      a && b2 && Math.abs(a.barH - b2.barH) <= 1.2,
      (a ? a.barH.toFixed(1) : '-') + ' / ' + (b2 ? b2.barH.toFixed(1) : '-'));
    ok('E2 读 30 听 30 那根也一样高', c2 && Math.abs(c2.barH - a.barH) <= 1.2,
      c2 ? c2.barH.toFixed(1) : '-');
    ok('E3 它内部正好对半', c2 && Math.abs(c2.segs[0].h - c2.segs[1].h) <= 1.5,
      c2 ? c2.segs.map((x) => x.h.toFixed(1)).join(' / ') : '-');
    await p.close();
  }

  /* ---------- F. 夜墨 ---------- */
  console.log('\n[四] 夜墨下两截仍分得开');
  {
    const p = await newPage(browser, { night: true, read: { 1: 30 }, heard: { 1: 40 } }, errs);
    const p2 = await newPage(browser, { read: { 1: 30 }, heard: { 1: 40 } }, errs);
    const s = await snap(p);
    const s2 = await snap(p2);
    const bar = s.bars.find((b) => b.segs.length === 2);
    ok('F1 夜墨里仍是一柱两截', !!bar, JSON.stringify(s.bars.map((b) => b.segs.length)));
    if (bar) {
      const rd = bar.segs.find((x) => x.kind === 'read');
      const hr = bar.segs.find((x) => x.kind === 'hear');
      ok('F2 夜墨里两截色相仍差得开', Math.abs(hue(rd.bg) - hue(hr.bg)) > 90,
        hue(rd.bg).toFixed(0) + '° vs ' + hue(hr.bg).toFixed(0) + '°');
      /* 夜墨里朱砂其实比青竹暗（浅绿在黑底上更亮），所以不拿「谁更亮」当记号，
         只要求两截各自与背后的柱槽分得开——都糊进底里就等于没画 */
      const tb = col(bar.trackBg);
      ok('F3 两截都与柱槽分得开（夜墨里不糊在底上）',
        Math.abs(lum(rd.bg) - lum(bar.trackBg)) > 10 && Math.abs(lum(hr.bg) - lum(bar.trackBg)) > 10,
        'read ' + lum(rd.bg).toFixed(0) + ' / hear ' + lum(hr.bg).toFixed(0) + ' / track ' + lum(bar.trackBg).toFixed(0)
        + ' (a=' + tb.a + ')');
      const bar2 = s2.bars.find((x) => x.segs.length === 2);
      ok('F4 确实切到了夜墨（theme=night，且同一段颜色与日间不同）',
        s.theme === 'night' && s2.theme !== 'night' && bar2
        && bar2.segs.find((x) => x.kind === 'read').bg !== rd.bg,
        s.theme + ' / ' + (bar2 ? bar2.segs[0].bg : '-'));
    }
    await p.close(); await p2.close();
  }

  /* ---------- G. 360px ---------- */
  console.log('\n[五] 360px：柱子不出界、顶上那行不拆碎');
  {
    const p = await newPage(browser, { read: { 0: 18, 3: 60 }, heard: { 0: 40, 4: 25 } }, errs, 360);
    const s = await snap(p);
    ok('G1 七根柱子都在屏内', s.bars.every((b) => b.barLeft >= 0 && b.barRight <= s.vw + 0.5),
      s.bars.map((b) => Math.round(b.barLeft) + '-' + Math.round(b.barRight)).join(' '));
    ok('G2 柱子没被挤得过宽（≤ 28px）', s.bars.every((b) => b.barW <= 28.5), s.bars.map((b) => b.barW.toFixed(1)).join(' '));
    ok('G3 「/ 目标…」整段只占一行（不把「12 / 分钟」拆开）', s.goalLines === 1, s.goalLines + ' 行：' + s.goalText);
    ok('G4 「另听 40 分钟」整节不拆行', /另听 40 分钟/.test(s.heardText), s.heardText);
    ok('G5 目标条宽就是读的比例（18/30 = 60%）', Math.abs(parseFloat(s.trackW) - 60) < 0.6, s.trackW);
    await p.close();
  }

  /* ---------- H. 脏账 ---------- */
  console.log('\n[六] 备份里塞进来的脏账');
  {
    const p = await newPage(browser, { read: { 0: 20 }, listenRaw: { today: -600, '2026-13-40': 600, '昨天': 3600 } }, errs);
    const s = await snap(p);
    ok('H1 负数的听账没被画成一段柱子', s.bars.every((b) => b.segs.every((x) => x.h >= 0)), '');
    ok('H2 今天那根只有读段（负的听被洗掉）', s.bars[6].segs.length === 1 && s.bars[6].segs[0].kind === 'read',
      JSON.stringify(s.bars[6].segs));
    ok('H3 柱高里没有 NaN', s.bars.every((b) => !/NaN/.test(b.hPct)), s.bars.map((b) => b.hPct).join(' '));
    ok('H4 不受影响的往日照旧摆着', s.bars.length === 7, s.bars.length);
    await p.close();
  }

  ok('Z1 全程没有页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
