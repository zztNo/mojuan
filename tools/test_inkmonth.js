/* 墨卷 · 听墨半年月柱的下钻
   覆盖：哪些月份可按、点开当月明细（汇总 / 每天一行 / 青竹条归一 / 也读了 / 今天）、
   在有账的月份之间翻月、点某天回到当天细节、Esc / 遮罩 / 关闭按钮、
   老备份与脏账（未来日、负数、非法键、字符串数字）、360 窄屏、夜墨、既有入口回归。 */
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

const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; }, addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; },
    cancel() { S.speaking = false; }, speak() { S.speaking = true; }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:im', name: '听墨月账测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:im', title: id.toUpperCase() + '卷', category: '试类乙',
      author: '试者' + (i + 1), online: true, seal: id.charAt(0).toUpperCase(),
      c1: ['#2f4f46', '#4a3b2f', '#3a3a52'][i % 3], c2: ['#1b2f2a', '#2a211a', '#22222f'][i % 3],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => Array.from({ length: 8 }, (_, i) =>
      '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + no + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。'),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const base = {
    v: 5, shelf: o.shelf || [], lastRead: '', progress: {}, listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: o.paper || 'xuan', fs: 19, lh: 2, rate: 1 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  };
  ['listenSeconds', 'listenLog', 'listenBooks', 'seconds', 'readLog'].forEach((k) => {
    if (k in o) base[k] = o[k];
  });
  localStorage.setItem('mojuan.state.v1', JSON.stringify(base));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 980 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg.seed);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, arg.list);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(620);
  return p;
};

/* color-mix() 在浏览器里算成 color(srgb ...)，分量 0–1；#rrggbb 与 rgba() 都要认 */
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

const readCols = (p) => p.evaluate(() => {
  const sec = Array.from(document.querySelectorAll('.section-title')).find((t) => t.textContent.trim() === '听墨');
  if (!sec) return null;
  const root = sec.closest('.section');
  return {
    cols: Array.from(root.querySelectorAll('.ink-m-col')).map((c) => ({
      tag: c.tagName.toLowerCase(), val: c.dataset.val || '', act: c.dataset.action || '',
      title: c.getAttribute('title') || '', label: (c.querySelector('span') || {}).textContent || '',
      zero: c.classList.contains('is-zero'), max: c.classList.contains('is-max'),
      bg: getComputedStyle(c.querySelector('i')).backgroundColor
    })),
    note: root.querySelector('.fin-note').textContent.replace(/\s+/g, ' ').trim(),
    rankActs: Array.from(root.querySelectorAll('.hm-rank-row')).map((r) => r.dataset.action)
  };
});

const readIM = (p) => p.evaluate(() => {
  const root = document.querySelector('#inkMonth');
  if (!root) return null;
  const card = root.querySelector('.im-card');
  const box = card.getBoundingClientRect();
  return {
    title: root.querySelector('.im-title').textContent.replace(/\s+/g, ' ').trim(),
    aria: card.getAttribute('aria-label'),
    sum: root.querySelector('.im-sum').textContent.replace(/\s+/g, ' ').trim(),
    foot: root.querySelector('.im-foot').textContent.replace(/\s+/g, ' ').trim(),
    empty: root.querySelector('.im-empty') ? root.querySelector('.im-empty').textContent.trim() : '',
    rows: Array.from(root.querySelectorAll('.im-row')).map((r) => ({
      val: r.dataset.val,
      day: r.querySelector('.im-day').textContent.replace(/\s+/g, ' ').trim(),
      side: r.querySelector('.im-side b').textContent.replace(/\s+/g, ' ').trim(),
      also: !!r.querySelector('.im-side em'),
      alsoColor: r.querySelector('.im-side em') ? getComputedStyle(r.querySelector('.im-side em')).color : '',
      w: Math.round(r.querySelector('.im-bar i').getBoundingClientRect().width / r.querySelector('.im-bar').getBoundingClientRect().width * 100),
      bg: getComputedStyle(r.querySelector('.im-bar i')).backgroundColor,
      today: r.classList.contains('is-today'),
      title: r.getAttribute('title') || '',
      dayOverflow: r.querySelector('.im-day').scrollWidth - r.querySelector('.im-day').clientWidth
    })),
    prevDisabled: root.querySelector('[data-val="-1"]').disabled,
    nextDisabled: root.querySelector('[data-val="1"]').disabled,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    cardW: Math.round(box.width), cardRight: Math.round(box.right), vw: window.innerWidth,
    text: card.textContent.replace(/\s+/g, ' ')
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (t) => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const now = Date.now();
  const cd = new Date(now);
  const Y = cd.getFullYear(), M = cd.getMonth() + 1, DD = cd.getDate();
  const K = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Y, M - 1 - (5 - i), 1);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  });
  const [K5, K4, K3, K2, K1, K0] = K;
  const d = (ym, day) => ym + '-' + pad(day);
  const T0 = ymd(now);
  const monthName = (ym) => Number(ym.slice(0, 4)) + ' 年 ' + Number(ym.slice(5, 7)) + ' 月';
  const monthLabel = (ym) => Number(ym.slice(5, 7)) + '月';

  console.log('\n[一] 六根柱子：哪些可按、哪些只是展示');
  const llog = {
    [d(K0, 1)]: 600, [T0]: 1500,
    [d(K1, 3)]: 3600, [d(K1, 4)]: 1800, [d(K1, 7)]: 900,
    [d(K2, 11)]: 2400, [d(K2, 12)]: 1200,
    [d(K4, 6)]: 40
  };
  const mainSeed = {
    shelf: ['s1', 's2'],
    listenSeconds: 12000,
    listenBooks: { s1: 6000, s2: 3000 },
    listenLog: llog,
    readLog: { [d(K1, 4)]: 1200 },
    listenPos: { s1: { ch: 3, sentIndex: 2, charIndex: 40, updated: now - 60000 } }
  };
  {
    const p = await newPage(browser, { list: ['s1', 's2'], seed: mainSeed }, errs);
    const c = await readCols(p);
    ok('A0 「听墨」这一节在', !!c);
    ok('A1 半年六根柱子，月份顺序从旧到新', c && c.cols.length === 6
      && c.cols.map((x) => x.label).join(',') === K.map(monthLabel).join(','), c && c.cols.map((x) => x.label).join(','));
    ok('A2 只有有账且满一分钟的三个月是按钮', c && c.cols.filter((x) => x.tag === 'button').length === 3,
      c && JSON.stringify(c.cols.map((x) => x.tag)));
    ok('A3 按钮的 data-val 是那三个月的键', c && c.cols.filter((x) => x.tag === 'button').map((x) => x.val).join(',') === [K2, K1, K0].join(','),
      c && c.cols.filter((x) => x.tag === 'button').map((x) => x.val).join(','));
    ok('A4 按钮都走 ink-month，不是接着听', c && c.cols.filter((x) => x.tag === 'button').every((x) => x.act === 'ink-month'), c && JSON.stringify(c.cols.map((x) => x.act)));
    ok('A5 零听月与不足一分钟的月份仍是 div', c && [K5, K4, K3].every((k) => {
      const x = c.cols.find((z) => z.label === monthLabel(k)); return x && x.tag === 'div' && !x.act;
    }), c && JSON.stringify(c.cols.map((x) => [x.label, x.tag])));
    ok('A6 零听月的 title 老实说「一分没听」', c && c.cols.find((x) => x.label === monthLabel(K3)).title.includes('一分没听'),
      c && c.cols.find((x) => x.label === monthLabel(K3)).title);
    ok('A7 不足一分钟的月份 title 说「不足一分钟」', c && c.cols.find((x) => x.label === monthLabel(K4)).title.includes('不足一分钟'),
      c && c.cols.find((x) => x.label === monthLabel(K4)).title);
    ok('A8 可按的柱子 title 说「点开看这个月」', c && c.cols.filter((x) => x.tag === 'button').every((x) => x.title.includes('点开看这个月')),
      c && JSON.stringify(c.cols.filter((x) => x.tag === 'button').map((x) => x.title)));
    ok('A9 最高的柱子是上月（1 小时 45 分）', c && c.cols.filter((x) => x.max).length === 1 && c.cols.find((x) => x.max).label === monthLabel(K1),
      c && JSON.stringify(c.cols.map((x) => [x.label, x.max])));
    ok('A10 页脚说明点柱子看那个月', c && c.note.includes('点一根柱子看那个月哪几天在听'), c && c.note);
    ok('A11 排行那几行仍是「接着听」，没被柱子抢走', c && c.rankActs.length === 2 && c.rankActs.every((a) => a === 'shelf-listen'),
      c && JSON.stringify(c.rankActs));

    await p.evaluate((k) => document.querySelector('.ink-m-col[data-val="' + k + '"]').click(), K1);
    await p.waitForSelector('#inkMonth .im-card', { timeout: 6000 });
    const im = await readIM(p);
    ok('A12 点上月那根柱子，当月明细弹层开得起来', !!im);
    ok('A13 抬头写年月与「听墨」', im && im.title.includes(monthName(K1)) && im.title.includes('听墨'), im && im.title);
    ok('A14 汇总写共 1 小时 45 分 · 听过 3 天 · 最长连听 2 天',
      im && /共 1 小时 45 分/.test(im.sum) && /听过 3 天/.test(im.sum) && /最长连听 2 天/.test(im.sum), im && im.sum);
    ok('A15 三行，按日子从月初排到月末', im && im.rows.map((r) => r.val).join(',') === [d(K1, 3), d(K1, 4), d(K1, 7)].join(','),
      im && im.rows.map((r) => r.val).join(','));
    ok('A16 三行时长：1 小时 / 30 分钟 / 15 分钟', im && im.rows.map((r) => r.side).join('|') === '1 小时|30 分钟|15 分钟',
      im && im.rows.map((r) => r.side).join('|'));
    ok('A17 青竹条按当月最长那天归一（100 / 50 / 25）',
      im && im.rows.map((r) => r.w).every((w, i) => Math.abs(w - [100, 50, 25][i]) <= 1),
      im && im.rows.map((r) => r.w).join(','));
    ok('A18 条是青竹色，不是朱砂', im && im.rows.every((r) => isJade(hueOf(r.bg))), im && JSON.stringify(im.rows.map((r) => r.bg)));
    ok('A19 又读又听的那天标「也读了」，另两天不标', im && im.rows.map((r) => r.also).join(',') === 'false,true,false',
      im && im.rows.map((r) => r.also).join(','));
    ok('A20 「也读了」是朱砂，读红听青', im && /^\D*(?:rgb|color)/.test(im.rows[1].alsoColor) && !isJade(hueOf(im.rows[1].alsoColor)),
      im && im.rows[1].alsoColor);
    ok('A21 页脚说清按卷的账不记日子（不编书名）', im && im.foot.includes('按卷的账不记日子') && im.foot.includes('只列时长'), im && im.foot);
    ok('A22 弹层里没有冒出任何书名', im && !im.text.includes('S1卷') && !im.text.includes('S2卷'), im && im.text.slice(0, 160));
    ok('A23 每行 title 写明那天听了多久、可点开', im && im.rows.every((r) => r.title.includes('点开看这天的细节')),
      im && JSON.stringify(im.rows.map((r) => r.title)));

    console.log('\n[二] 翻月：只在有账的月份之间走');
    ok('B1 上月在中间，前后都翻得动', im && !im.prevDisabled && !im.nextDisabled,
      im && [im.prevDisabled, im.nextDisabled].join(','));
    await p.evaluate(() => document.querySelector('#inkMonth [data-val="-1"]').click());
    await p.waitForTimeout(120);
    const im2 = await readIM(p);
    ok('B2 往前一月到上上月，抬头跟着换', im2 && im2.title.includes(monthName(K2)), im2 && im2.title);
    ok('B3 上上月共 1 小时 · 听过 2 天', im2 && /共 1 小时/.test(im2.sum) && /听过 2 天/.test(im2.sum), im2 && im2.sum);
    ok('B4 两行，条 100 / 50',
      im2 && im2.rows.length === 2 && im2.rows.map((r) => r.w).every((w, i) => Math.abs(w - [100, 50][i]) <= 1),
      im2 && JSON.stringify(im2.rows.map((r) => r.w)));
    ok('B5 翻到最早那月，往前那枚就禁用了', im2 && im2.prevDisabled && !im2.nextDisabled,
      im2 && [im2.prevDisabled, im2.nextDisabled].join(','));
    await p.evaluate(() => document.querySelector('#inkMonth [data-val="1"]').click());
    await p.evaluate(() => document.querySelector('#inkMonth [data-val="1"]').click());
    await p.waitForTimeout(120);
    const im3 = await readIM(p);
    ok('B6 往后两月到本月，本月抬头带「本月」签', im3 && im3.title.includes(monthName(K0)) && im3.title.includes('本月'), im3 && im3.title);
    ok('B7 本月那行是今天、加粗高亮', im3 && im3.rows.some((r) => r.val === T0 && r.today), im3 && JSON.stringify(im3.rows.map((r) => [r.val, r.today])));
    ok('B8 本月两天的账都在，往后那枚禁用', im3 && im3.rows.length === (d(K0, 1) === T0 ? 1 : 2) && im3.nextDisabled,
      im3 && [im3.rows.length, im3.nextDisabled].join(','));
    ok('B9 零月与不足一分钟的月份翻不到（名单里只有三个月）',
      im3 && im3.prevDisabled === false && im3.title.indexOf(monthName(K4)) < 0, im3 && im3.title);

    console.log('\n[三] 点某一天 → 当天细节，收尾的三条路');
    await p.evaluate(() => document.querySelector('#inkMonth [data-val="-1"]').click());
    await p.waitForTimeout(120);
    await p.evaluate((k) => document.querySelector('#inkMonth .im-row[data-val="' + k + '"]').click(), d(K1, 3));
    await p.waitForSelector('#dayDetail .dd-card', { timeout: 6000 });
    await p.waitForTimeout(420);
    const dd = await p.evaluate(() => ({
      im: !!document.querySelector('#inkMonth'),
      text: (document.querySelector('#dayDetail') || {}).textContent || ''
    }));
    ok('C1 点某天，月账弹层收起、当天明细开起来', !dd.im && /周/.test(dd.text), JSON.stringify(dd).slice(0, 200));
    ok('C2 纯听那天明细写「都是听的」', /都是听的/.test(dd.text), dd.text.replace(/\s+/g, ' ').slice(0, 180));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(420);
    ok('C3 Esc 先收当天明细', !(await p.evaluate(() => !!document.querySelector('#dayDetail'))));
    await p.evaluate((k) => document.querySelector('.ink-m-col[data-val="' + k + '"]').click(), K2);
    await p.waitForSelector('#inkMonth .im-card');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(420);
    ok('C4 Esc 也能收月账弹层', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))));
    await p.evaluate((k) => document.querySelector('.ink-m-col[data-val="' + k + '"]').click(), K2);
    await p.waitForSelector('#inkMonth .im-card');
    await p.evaluate(() => document.querySelector('#inkMonth .sh-backdrop').click());
    await p.waitForTimeout(420);
    ok('C5 点遮罩能收', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))));
    await p.evaluate((k) => document.querySelector('.ink-m-col[data-val="' + k + '"]').click(), K2);
    await p.waitForSelector('#inkMonth .im-card');
    await p.evaluate(() => document.querySelector('#inkMonth [data-action="close-ink-month"]').click());
    await p.waitForTimeout(420);
    ok('C6 关闭按钮能收', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))));
    ok('C7 收起之后主干不再 inert', await p.evaluate(() => !document.querySelector('#view').hasAttribute('inert')));

    console.log('\n[四] 既有入口没被这一轮碰坏');
    await p.evaluate(() => document.querySelector('.ink-card .hm-rank-row').click());
    await p.waitForSelector('#listen', { timeout: 9000 });
    await p.waitForTimeout(260);
    const chTxt = await p.evaluate(() => (document.querySelector('#listenChapter') || {}).textContent || '');
    ok('D1 排行那一行仍能接着听，落在记下的第 3 章', /第3章/.test(chTxt), chTxt);
    const storage = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1'))));
    ok('D2 状态里没冒出新字段（月账只走会话态）', !storage.some((k) => /inkMonth|inkDay/i.test(k)), storage.join(','));
    await p.context().close();
  }

  console.log('\n[五] 老备份、脏账与未来日');
  {
    const p = await newPage(browser, {
      list: ['s1'], seed: { shelf: ['s1'], listenSeconds: 9000, listenBooks: { s1: 9000 } }
    }, errs);
    const c = await readCols(p);
    ok('E1 只有总账、没有按日账时不摆半年轴', c && c.cols.length === 0, c && c.cols.length);
    ok('E2 页脚也不提「点一根柱子」', c && !c.note.includes('点一根柱子'), c && c.note);
    ok('E3 没有可按的月柱', c && c.cols.every((x) => x.tag !== 'button'));
    await p.context().close();
  }
  {
    const lastDay = new Date(Y, M, 0).getDate();
    /* 优先造一个「本月内的未来日」；月末那几天就退到下月 1 日，一样是未来 */
    const nextKey = ymd(new Date(Y, M, 1)).slice(0, 7);
    const fut = DD + 5 <= lastDay ? d(K0, DD + 5) : d(nextKey, 1);
    const p = await newPage(browser, {
      list: ['s1'], seed: { shelf: ['s1'], listenSeconds: 900, listenBooks: { s1: 900 }, listenLog: { [fut]: 900 } }
    }, errs);
    const c = await readCols(p);
    ok('E4 只记着未来那笔时，半年轴不摆（不画一根假柱子）', c && c.cols.length === 0, c && c.cols.length);
    ok('E5 也没有可按的入口', c && c.cols.every((x) => x.tag !== 'button'));
    await p.context().close();
  }
  {
    const p = await newPage(browser, {
      list: ['s1'],
      seed: {
        shelf: ['s1'], listenSeconds: 9000, listenBooks: { s1: 9000 },
        listenLog: { [d(K1, 3)]: '2700', [d(K1, 4)]: -50, '昨天': 9999, '2026-13-40': 9999 }
      }
    }, errs);
    const c = await readCols(p);
    ok('E6 字符串数字按数收下，那个月可点', c && c.cols.some((x) => x.val === K1 && x.tag === 'button'),
      c && JSON.stringify(c.cols.map((x) => [x.val, x.tag])));
    if (c && c.cols.some((x) => x.val === K1)) {
      await p.evaluate((k) => document.querySelector('.ink-m-col[data-val="' + k + '"]').click(), K1);
      await p.waitForSelector('#inkMonth .im-card');
      const im = await readIM(p);
      ok('E7 负数、非法键、非日期键都不进日子清单', im && im.rows.length === 1 && im.rows[0].val === d(K1, 3),
        im && JSON.stringify(im.rows.map((r) => r.val)));
      ok('E8 那一行写 45 分钟，页面没有 NaN / undefined', im && im.rows[0].side === '45 分钟'
        && !/NaN|undefined/.test(im.text), im && [im.rows[0].side, im.text.slice(0, 120)].join(' / '));
    }
    await p.context().close();
  }

  console.log('\n[六] 360 窄屏与夜墨');
  {
    const p = await newPage(browser, { list: ['s1', 's2'], seed: mainSeed }, errs, 360);
    const c = await readCols(p);
    ok('F1 360 上六根柱子仍都在屏内', c && c.cols.length === 6 && c.cols.every((x) => x.label), c && c.cols.length);
    await p.evaluate((k) => document.querySelector('.ink-m-col[data-val="' + k + '"]').click(), K1);
    await p.waitForSelector('#inkMonth .im-card');
    const im = await readIM(p);
    ok('F2 弹层没出屏、页面没有横向溢出', im && im.cardRight <= im.vw && im.overflow <= 0,
      im && [im.cardRight, im.vw, im.overflow].join(','));
    ok('F3 日期列不折行、不被省略号吃掉', im && im.rows.every((r) => r.dayOverflow <= 1),
      im && JSON.stringify(im.rows.map((r) => r.dayOverflow)));
    ok('F4 三列都还在，青竹条看得见', im && im.rows.every((r) => r.w > 0), im && JSON.stringify(im.rows.map((r) => r.w)));
    await p.context().close();
  }
  {
    const p = await newPage(browser, {
      list: ['s1', 's2'], seed: Object.assign({}, mainSeed, { theme: 'night' })
    }, errs);
    await p.evaluate((k) => document.querySelector('.ink-m-col[data-val="' + k + '"]').click(), K1);
    await p.waitForSelector('#inkMonth .im-card');
    const im = await readIM(p);
    ok('G1 夜墨下弹层照旧开得起来', !!im);
    ok('G2 夜墨下条仍是青竹', im && im.rows.every((r) => isJade(hueOf(r.bg))), im && JSON.stringify(im.rows.map((r) => r.bg)));
    const sumColor = await p.evaluate(() => {
      const b = document.querySelector('#inkMonth .im-sum b');
      return b ? getComputedStyle(b).color : '';
    });
    ok('G3 夜墨下汇总数字也走青竹', isJade(hueOf(sumColor)), sumColor);
    await p.context().close();
  }

  await browser.close();
  console.log('\n页面错误：' + (errs.length ? errs.join(' | ') : '无'));
  ok('Z 全程无页面报错', errs.length === 0, errs.join(' | '));
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
