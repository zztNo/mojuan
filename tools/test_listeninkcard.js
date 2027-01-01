/* 墨卷 · 墨斋的「听墨」小节
   覆盖：一分钟以内整节不摆、累计与「听过几天 / 最长连听 / 今天」、
   按卷排行（只列架上的卷、不足一分钟不上榜、超过六卷只列前六）、
   柱子按各卷时长归一且是青竹、点一行接着听那一卷、已删的卷只报个数、
   老数据没有 listenLog 时不写「听过 0 天」、360 窄屏不出界、夜墨仍是青竹。 */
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

/* 假语音：一直「念着」，不 onend —— 点排行那一行，浮层要能开起来 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak() { S.speaking = true; }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:ik', name: '听墨测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:ik', title: id.toUpperCase() + '卷', category: '试类甲',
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
  if ('listenSeconds' in o) base.listenSeconds = o.listenSeconds;
  if ('listenLog' in o) base.listenLog = o.listenLog;
  if ('listenBooks' in o) base.listenBooks = o.listenBooks;
  if ('seconds' in o) base.seconds = o.seconds;
  if ('readLog' in o) base.readLog = o.readLog;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(base));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 980 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg.seed);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, arg.list);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(620);
  return p;
};

/* 色相：青竹与读墨的朱砂分开认。
   color-mix() 在浏览器里算成 color(srgb 0.29 0.41 0.35 / .96)，分量是 0–1，得单独认 */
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

/* 读「听墨」这一节：整节文本、排行行、柱子宽度与颜色、页脚说明 */
const readInk = (p) => p.evaluate(() => {
  const titles = Array.from(document.querySelectorAll('.section-title'));
  const h = titles.find((t) => t.textContent.trim() === '听墨');
  if (!h) return null;
  const sec = h.closest('.section');
  const rows = Array.from(sec.querySelectorAll('.hm-rank-row')).map((r) => {
    const bar = r.querySelector('.hm-rank-bar i');
    return {
      id: r.dataset.id,
      name: r.querySelector('.hm-rank-name').textContent.trim(),
      n: r.querySelector('.hm-rank-n').textContent.trim(),
      w: bar ? Math.round(bar.getBoundingClientRect().width / r.querySelector('.hm-rank-bar').getBoundingClientRect().width * 100) : -1,
      bg: bar ? getComputedStyle(bar).backgroundColor : '',
      act: r.dataset.action
    };
  });
  const total = sec.querySelector('.ink-total');
  const stats = sec.querySelector('.ink-stats');
  const note = sec.querySelector('.fin-note');
  const empty = sec.querySelector('.ink-empty');
  const months = Array.from(sec.querySelectorAll('.ink-m-col')).map((c) => {
    const bar = c.querySelector('i');
    return {
      label: (c.querySelector('span') || {}).textContent || '',
      h: bar ? Math.round(bar.getBoundingClientRect().height) : -1,
      bg: bar ? getComputedStyle(bar).backgroundColor : '',
      max: c.classList.contains('is-max'),
      zero: c.classList.contains('is-zero'),
      cur: c.classList.contains('is-cur')
    };
  });
  return {
    months,
    mHead: sec.querySelector('.ink-m-max') ? sec.querySelector('.ink-m-max').textContent.replace(/\s+/g, ' ').trim() : '',
    total: total ? total.textContent.trim() : '',
    stats: stats ? stats.textContent.replace(/\s+/g, ' ').trim() : '',
    note: note ? note.textContent.replace(/\s+/g, ' ').trim() : '',
    empty: empty ? empty.textContent.trim() : '',
    rankTitle: sec.querySelector('.hm-rank-title') ? sec.querySelector('.hm-rank-title').textContent.trim() : '',
    rows,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = Date.now();
  const DAY = 86400000;
  const ymd = (t) => {
    const d = new Date(t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const T0 = ymd(now);
  const T1 = ymd(now - DAY);
  const T2 = ymd(now - 2 * DAY);
  const T5 = ymd(now - 5 * DAY);

  console.log('\n[一] 三笔账摆到一处：累计、听过几天、今天、按卷排行');
  {
    const p = await newPage(browser, {
      list: ['s1', 's2', 's3', 's4'],
      seed: {
        shelf: ['s1', 's2', 's3', 's4'],
        listenSeconds: 9000,
        listenBooks: { s1: 3600, s2: 2700, s3: 1200, s4: 30 },
        listenLog: { [T0]: 1500, [T1]: 2400, [T2]: 1800, [T5]: 600 },
        listenPos: { s1: { ch: 4, sentIndex: 2, charIndex: 40, updated: now - 60000 } }
      }
    }, errs);
    const k = await readInk(p);
    ok('A0 「听墨」这一节在墨斋里', !!k, JSON.stringify(k));
    ok('A1 右上角写累计 2 小时 30 分', k && k.total === '累计 2 小时 30 分', k && k.total);
    ok('A2 听着 4 天、最长连听 3 天、今天 25 分钟',
      k && /听过\s*4\s*天/.test(k.stats) && /最长连听\s*3\s*天/.test(k.stats) && /今天\s*25 分钟/.test(k.stats), k && k.stats);
    ok('A3 排行按听得久的在前（s1 1 小时 → s2 45 分 → s3 20 分）',
      k && k.rows.map((r) => r.id).join(',') === 's1,s2,s3', k && k.rows.map((r) => r.id).join(','));
    ok('A4 不足一分钟的 s4 不上榜', k && !k.rows.some((r) => r.id === 's4'), k && JSON.stringify(k.rows.map((r) => r.id)));
    ok('A5 行里写的是时长，不是章节数',
      k && k.rows.map((r) => r.n).join('|') === '1 小时|45 分钟|20 分钟', k && k.rows.map((r) => r.n).join('|'));
    ok('A6 柱子按各卷时长归一（100 / 75 / 33）', k && k.rows.map((r) => r.w).join(',') === '100,75,33',
      k && k.rows.map((r) => r.w).join(','));
    ok('A7 柱子是青竹，不是读墨的朱砂', k && k.rows.every((r) => isJade(hueOf(r.bg))),
      k && JSON.stringify(k.rows.map((r) => r.bg)));
    ok('A8 排行标题写「听得最久的几卷」', k && k.rankTitle === '听得最久的几卷', k && k.rankTitle);
    ok('A9 页脚说清「与读墨分开记，不进读墨目标」', k && /分开记/.test(k.note) && /不进读墨目标/.test(k.note), k && k.note);
    ok('A10 页脚提点一行能接着听', k && /点一行接着听/.test(k.note), k && k.note);

    /* 点第一行：接着听 s1 的第 4 章（listenPos 里记的那一章） */
    await p.evaluate(() => document.querySelector('.ink-card .hm-rank-row').click());
    await p.waitForSelector('#listen', { timeout: 9000 });
    await p.waitForTimeout(300);
    const chTxt = await p.evaluate(() => (document.querySelector('#listenChapter') || {}).textContent || '');
    ok('A11 点一行直接开听，且落在记下的那一章（第4章）', /第4章/.test(chTxt), chTxt);
    await p.context().close();
  }

  console.log('\n[二] 听不到一分钟：整节不摆');
  {
    const p = await newPage(browser, {
      list: ['s1'],
      seed: { shelf: ['s1'], listenSeconds: 40, listenBooks: { s1: 40 }, listenLog: { [T0]: 40 } }
    }, errs);
    const k = await readInk(p);
    ok('B1 「听墨」整节没出现（不摆一个「累计不到 1 分钟」）', k === null, JSON.stringify(k));
    /* 读墨卡底下那行是 v196 分账时就有的：不到一分钟写「另听不到 1 分钟」，
       不折成「另听 0 分钟」——这一节不摆，那行照旧 */
    const sub = await p.evaluate(() => {
      const el = document.querySelector('.stat-sub');
      return el ? el.textContent.trim() : '';
    });
    ok('B2 读墨卡底下仍只写「另听不到 1 分钟」，不折成 0 分钟', sub === '另听不到 1 分钟', sub);
    await p.context().close();
  }

  console.log('\n[三] 听了几分钟，但哪一卷都没到一分钟：卡片在，榜单空着');
  {
    const p = await newPage(browser, {
      list: ['s1', 's2'],
      seed: { shelf: ['s1', 's2'], listenSeconds: 150, listenBooks: { s1: 30, s2: 20 }, listenLog: { [T0]: 150 } }
    }, errs);
    const k = await readInk(p);
    ok('C1 卡片在（累计 3 分钟）', !!k && k.total === '累计 3 分钟', k && k.total);
    ok('C2 榜单不摆，改成一句「还没有哪一卷听过一分钟」',
      k && k.rows.length === 0 && /还没有哪一卷听过一分钟/.test(k.empty), k && k.empty);
    ok('C3 这时页脚不提「点一行接着听」（没有可点的行）', k && !/点一行接着听/.test(k.note), k && k.note);
    await p.context().close();
  }

  console.log('\n[四] 已删的卷：不上榜，但报个数');
  {
    const p = await newPage(browser, {
      list: ['s1'],
      seed: {
        shelf: ['s1'],
        listenSeconds: 7200,
        listenBooks: { s1: 3600, gone1: 1800, gone2: 900 },
        listenLog: { [T0]: 7200 }
      }
    }, errs);
    const k = await readInk(p);
    ok('D1 只剩架上的 s1 一行', k && k.rows.length === 1 && k.rows[0].id === 's1', k && JSON.stringify(k.rows.map((r) => r.id)));
    ok('D2 累计仍算那两卷听过的时长（2 小时）', k && k.total === '累计 2 小时', k && k.total);
    ok('D3 页脚交代「另有 2 卷已不在架上」', k && /另有\s*2\s*卷已不在架上/.test(k.note), k && k.note);
    await p.context().close();
  }

  console.log('\n[五] 超过六卷：只列听得最久的六卷');
  {
    const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'];
    const books = {};
    ids.forEach((id, i) => { books[id] = (8 - i) * 900; });
    const p = await newPage(browser, {
      list: ids,
      seed: { shelf: ids, listenSeconds: 36000, listenBooks: books, listenLog: { [T0]: 36000 } }
    }, errs);
    const k = await readInk(p);
    ok('E1 只摆六行', k && k.rows.length === 6, k && k.rows.length);
    ok('E2 按顺序取前六卷（a1…a6）', k && k.rows.map((r) => r.id).join(',') === 'a1,a2,a3,a4,a5,a6',
      k && k.rows.map((r) => r.id).join(','));
    ok('E3 页脚说明「只列听得最久的 6 卷」', k && /只列听得最久的 6 卷/.test(k.note), k && k.note);
    await p.context().close();
  }

  console.log('\n[六] 老备份只有总账、没有按日的账：不写「听过 0 天」');
  {
    const p = await newPage(browser, {
      list: ['s1'],
      seed: { shelf: ['s1'], listenSeconds: 5400, listenBooks: {} }
    }, errs);
    const k = await readInk(p);
    ok('F1 卡片还在（累计 1 小时 30 分）', !!k && k.total === '累计 1 小时 30 分', k && k.total);
    ok('F2 不写「听过 0 天」，那行统计整段不摆',
      k && !/听过\s*0\s*天/.test(k.stats) && k.stats === '', k && JSON.stringify(k.stats));
    ok('F3 榜单空着也不报错', k && k.rows.length === 0, k && k.rows.length);
    await p.context().close();
  }

  console.log('\n[七] 360 窄屏：排行一行不挤，柱子还在');
  {
    const p = await newPage(browser, {
      list: ['s1', 's2'],
      seed: {
        shelf: ['s1', 's2'], listenSeconds: 9000,
        listenBooks: { s1: 3600, s2: 2700 },
        listenLog: { [T0]: 1500, [T1]: 2400, [T2]: 1800 }
      }
    }, errs, 360);
    const k = await readInk(p);
    ok('G1 没有横向溢出', k && k.overflow <= 0, k && k.overflow);
    ok('G2 两行都在，柱子宽度仍有区别', k && k.rows.length === 2 && k.rows[0].w > k.rows[1].w,
      k && JSON.stringify(k.rows.map((r) => r.w)));
    const box = await p.evaluate(() => {
      const t = document.querySelector('.ink-total');
      return t ? Math.round(t.getBoundingClientRect().height) : -1;
    });
    ok('G4 右上角「累计…」是单行', box > 0 && box <= 22, box);
    await p.context().close();
  }

  console.log('\n[八] 夜墨：柱子与数字仍是青竹');
  {
    const p = await newPage(browser, {
      list: ['s1', 's2'],
      seed: {
        shelf: ['s1', 's2'], listenSeconds: 9000, theme: 'night', paper: 'night',
        listenBooks: { s1: 3600, s2: 2700 },
        listenLog: { [T0]: 1500, [T1]: 2400, [T2]: 1800 }
      }
    }, errs);
    const k = await readInk(p);
    ok('H1 夜墨下柱子仍是青竹', k && k.rows.every((r) => isJade(hueOf(r.bg))), k && JSON.stringify(k.rows.map((r) => r.bg)));
    const tone = await p.evaluate(() => {
      const t = document.querySelector('.ink-total');
      const b = document.querySelector('.ink-stats b');
      const lum = (s) => {
        const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(s) || [];
        const c = /^color\(srgb ([\d.eE+-]+) ([\d.eE+-]+) ([\d.eE+-]+)/.exec(s) || [];
        let r, g, bl;
        if (m.length) { r = +m[1]; g = +m[2]; bl = +m[3]; }
        else if (c.length) { r = +c[1] * 255; g = +c[2] * 255; bl = +c[3] * 255; }
        else return -1;
        return (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
      };
      const bg = getComputedStyle(document.body).backgroundColor;
      return {
        total: t ? getComputedStyle(t).color : '',
        num: b ? getComputedStyle(b).color : '',
        bgLum: lum(bg), totalLum: t ? lum(getComputedStyle(t).color) : -1, numLum: b ? lum(getComputedStyle(b).color) : -1
      };
    });
    const ratio = (a, b) => {
      const f = (x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
      const l1 = f(Math.max(a, b)), l2 = f(Math.min(a, b));
      return (l1 + 0.05) / (l2 + 0.05);
    };
    ok('H2 夜墨下「累计」与数字都读得清（对比度 ≥ 3.0）',
      ratio(tone.totalLum, tone.bgLum) >= 3 && ratio(tone.numLum, tone.bgLum) >= 3,
      'total ' + ratio(tone.totalLum, tone.bgLum).toFixed(2) + ' / num ' + ratio(tone.numLum, tone.bgLum).toFixed(2));
    await p.context().close();
  }

  console.log('\n[九] 读墨那边不受影响：柱子仍是朱砂');
  {
    const p = await newPage(browser, {
      list: ['s1'],
      seed: {
        shelf: ['s1'], listenSeconds: 9000, listenBooks: { s1: 3600 },
        listenLog: { [T0]: 9000 },
        seconds: 5400, readLog: { [T0]: 5400 }
      }
    }, errs);
    const c = await p.evaluate(() => Array.from(document.querySelectorAll('.read-log.heat .hm-cell'))
      .map((e) => getComputedStyle(e).backgroundColor));
    ok('I1 读墨年历那些格子还是朱砂（没被这一节染成青竹）',
      c.some((x) => hueOf(x) >= 0 && hueOf(x) <= 45), JSON.stringify(c));
    const k = await readInk(p);
    ok('I2 两本账各写各的：听墨 2 小时 30 分、读墨卡写 90 分钟',
      k && k.total === '累计 2 小时 30 分' && (await p.evaluate(() =>
        (document.querySelector('.stat-grid') || {}).textContent.replace(/\s+/g, ' '))).indexOf('90') >= 0, k && k.total);
    await p.context().close();
  }

  console.log('\n[十] 近半年每月：六根柱子，最多的那个月写在角上');
  {
    /* 上月听得最多（6000 秒），本月 1800 秒，两个月前 3000 秒，
       四个月前 120 秒，五个月前一分没听 */
    const md = (off, day) => ymd(new Date(new Date(now).getFullYear(), new Date(now).getMonth() - off, day).getTime());
    const thisM = new Date(now).getMonth() + 1;
    const p = await newPage(browser, {
      list: ['s1', 's2'],
      seed: {
        shelf: ['s1', 's2'], listenSeconds: 10920,
        listenBooks: { s1: 6000, s2: 1800 },
        listenLog: { [md(0, 2)]: 900, [md(0, 3)]: 900, [md(1, 5)]: 2000, [md(1, 6)]: 2000, [md(1, 7)]: 2000,
          [md(2, 8)]: 3000, [md(4, 9)]: 120 }
      }
    }, errs);
    const k = await readInk(p);
    const mono = k ? k.months : [];
    ok('J1 摆出六根柱子，每根底下标着「N 月」', mono.length === 6 && mono.every((m) => /^\d{1,2}月$/.test(m.label)),
      JSON.stringify(mono.map((m) => m.label)));
    ok('J2 最右一根是本月（标「' + thisM + '月」）', mono.length === 6 && mono[5].cur && mono[5].label === thisM + '月',
      mono.length === 6 ? mono[5].label : '');
    const peak = mono.reduce((a, m) => (m.h > a.h ? m : a), mono[0] || { h: -1 });
    ok('J3 最高的那根是上个月，且满格 38px', mono.length === 6 && mono[4].max && mono[4].h === 38,
      mono.length === 6 ? mono[4].label + ' h=' + mono[4].h + ' max=' + mono[4].max : '');
    ok('J4 本月按比例矮一截（1800/6000 → 约 11px）', mono.length === 6 && mono[5].h >= 9 && mono[5].h <= 13,
      mono.length === 6 ? mono[5].h : '');
    /* 空月份那道桩是「一层淡淡的墨」，不是实心的青竹：
       颜色带 alpha（.24），一眼看得出是空的，不会被当成「这个月听了点儿」 */
    const alphaOf = (c) => {
      const m = /\/\s*([\d.]+)\s*\)/.exec(c || '');
      return m ? +m[1] : 1;
    };
    ok('J5 一分没听的那两个月只剩一道 2px 矮桩，且是淡墨不是实心青竹',
      mono.length === 6 && mono.filter((m) => m.zero).length === 2
        && mono.filter((m) => m.zero).every((m) => m.h <= 3 && alphaOf(m.bg) < 0.5 && !m.max),
      JSON.stringify(mono.filter((m) => m.zero).map((m) => [m.h, m.bg])));
    ok('J6 角上说「最多 11…月 · 1 小时 40 分」'.replace('11…', md(1, 5).slice(5, 7)),
      /最多\s*\d{1,2}\s*月/.test(k.mHead) && /1 小时 40 分/.test(k.mHead), k.mHead);
    /* 本月的月份字加粗、并换成青竹（其余月份是灰墨）：灰色本就偏绿，
       光看色相分不出来，所以连字重一起断言 */
    const curLabel = await p.evaluate(() => {
      const a = document.querySelector('.ink-m-col.is-cur span');
      const b = document.querySelector('.ink-m-col:not(.is-cur) span');
      return { w: a ? getComputedStyle(a).fontWeight : '', c: a ? getComputedStyle(a).color : '',
        w2: b ? getComputedStyle(b).fontWeight : '', c2: b ? getComputedStyle(b).color : '' };
    });
    ok('J7 本月那枚月份字加粗、颜色也换成青竹（别的月份是灰墨）',
      curLabel.w !== curLabel.w2 && curLabel.c !== curLabel.c2 && isJade(hueOf(curLabel.c)),
      JSON.stringify(curLabel));
    await p.context().close();
  }

  console.log('\n[十一] 半年里一分没听、只有更早的账：这条时间轴整段不摆');
  {
    const old = ymd(new Date(new Date(now).getFullYear(), new Date(now).getMonth() - 8, 5).getTime());
    const p = await newPage(browser, {
      list: ['s1'],
      seed: { shelf: ['s1'], listenSeconds: 7200, listenBooks: { s1: 7200 }, listenLog: { [old]: 7200 } }
    }, errs);
    const k = await readInk(p);
    ok('K1 卡片还在、累计照写（2 小时）', !!k && k.total === '累计 2 小时', k && k.total);
    ok('K2 六根柱子一根都不摆（不画一排空桩）', k && k.months.length === 0, k && k.months.length);
    ok('K3 排行照旧有那一卷', k && k.rows.length === 1, k && k.rows.length);
    await p.context().close();
  }

  if (errs.length) { console.log('\n页面错误：\n  ' + errs.join('\n  ')); fail += errs.length; }
  console.log('\n通过 ' + pass + ' 条，失败 ' + fail + ' 条');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
