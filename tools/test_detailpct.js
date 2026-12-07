/* 墨卷 · 卷详情页「已听约 X%」
   覆盖：成数与墨斋排行 / 书肆「接着听」同一把尺子、章号越大成数越大、
   没听位 / 没开过口 / 不足一分钟 / 老备份 / 脏账一律不摆、点行仍接着听、
   360 收时长但保住章号与成数、夜墨、不新增状态字段、既有入口回归。 */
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

const IDS = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9'];
const pad = (n) => String(n).padStart(2, '0');
const now = Date.now();
const dt = new Date(now);
const T0 = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());

/* 章节正文固定 8 段，成数只跟听位的章号 / 字位走；不依赖真实 TTS */
const POS = {
  k1: { ch: 3, sentIndex: 4, charIndex: 300, updated: now - 20 * 60000 },
  k2: { ch: 6, sentIndex: 2, charIndex: 300, updated: now - 30 * 60000 },
  k3: { ch: 11, sentIndex: 3, charIndex: 300, updated: now - 40 * 60000 },
  k4: { ch: 1, sentIndex: 1, charIndex: 6, updated: now - 50 * 60000 },
  k5: { ch: 1, sentIndex: 0, charIndex: 0, updated: now - 55 * 60000 },
  k7: { ch: 2, sentIndex: 2, charIndex: 100, updated: now - 60 * 60000 },
  k8: { ch: 5, sentIndex: 2, charIndex: 200, updated: now - 70 * 60000 }
};
const BOOKS = { k1: 8100, k2: 3600, k3: 1800, k4: 600, k5: 600, k6: 3600, k7: 30 };
const MAIN = {
  shelf: IDS, listenPos: POS, listenBooks: BOOKS,
  listenSeconds: 18330, listenLog: { [T0]: 18330 }
};

function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:dp', name: '详情页成数测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:dp', title: id.toUpperCase() + '卷', category: '试类丁',
      author: '试者' + (i + 1), online: true, seal: id.charAt(1).toUpperCase(),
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

/* 浏览器会把 color-mix() 算成 color(srgb 0.29 0.41 0.35 / .96)，分量是 0–1，得单独认 */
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
const numOf = (s) => parseInt(String(s || '').replace(/\D/g, ''), 10);

const readDetail = async (p, id, wait) => {
  await p.evaluate((i) => { location.hash = '#/book/' + i; }, id);
  await p.waitForTimeout(wait || 760);
  return p.evaluate(() => {
    const el = document.querySelector('.detail-listen');
    if (!el) return null;
    const q = (s) => el.querySelector(s);
    const pct = q('.dl-pct'), txt = q('.dl-txt'), ch = q('.dl-ch');
    const span = q('.dl-span'), sep = q('.dl-sep'), go = q('.dl-go i');
    return {
      full: el.textContent.replace(/\s+/g, ' ').trim(),
      pct: pct ? pct.textContent.trim() : '',
      pctColor: pct ? getComputedStyle(pct).color : '',
      pctBg: pct ? getComputedStyle(pct).backgroundColor : '',
      pctVisible: pct ? !!(pct.offsetWidth && pct.offsetHeight) : false,
      pctOver: pct ? pct.scrollWidth - pct.clientWidth : 0,
      chTxt: ch ? ch.textContent.replace(/\s+/g, ' ').trim() : '',
      chOver: ch ? ch.scrollWidth - ch.clientWidth : 0,
      spanHidden: span ? getComputedStyle(span).display === 'none' : null,
      spanOver: span ? span.scrollWidth - span.clientWidth : 0,
      sepHidden: sep ? getComputedStyle(sep).display === 'none' : null,
      goHidden: go ? getComputedStyle(go).display === 'none' : null,
      title: el.title, act: el.dataset.action, val: el.dataset.val,
      over: el.scrollWidth - el.clientWidth,
      pageOver: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      txtOver: txt ? txt.scrollWidth - txt.clientWidth : 0,
      color: getComputedStyle(el).color,
      bg: getComputedStyle(el).backgroundColor,
      stats: Array.from(document.querySelectorAll('.detail-stats .stat')).map((s) => s.textContent.replace(/\s+/g, ' ').trim())
    };
  });
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 卷详情页：成数落在哪、长什么样');
  {
    const p = await newPage(browser, { list: IDS, seed: MAIN }, errs);
    const keysBefore = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort().join(','));
    const d = await readDetail(p, 'k1');
    ok('A1 那一行照旧写「听过 2 小时 15 分 · 听到第 3 章」',
      d && /听过 2 小时 15 分/.test(d.full) && /听到第 3 章/.test(d.full), d && d.full);
    ok('A2 多出一枚「已听约 N%」小签', d && /^已听约 \d+%$/.test(d.pct), d && d.pct);
    ok('A3 成数落在十几趴（3/14 章），不是整卷的 100%', d && numOf(d.pct) >= 10 && numOf(d.pct) <= 25, d && d.pct);
    ok('A4 小签是独立的、看得见、不折行', d && d.pctVisible && d.pctOver <= 1, d && [d.pctVisible, d.pctOver].join('/'));
    ok('A5 章号那截完整，没被小签挤成省略号', d && d.chTxt === '听到第 3 章' && d.chOver <= 1,
      d && [d.chTxt, d.chOver].join('/'));
    ok('A6 小签是青竹，不抢朱砂', d && isJade(hueOf(d.pctColor)), d && d.pctColor);
    ok('A7 小签有淡底，跟胶囊底色分得开', d && d.pctBg !== d.bg, d && [d.pctBg, d.bg].join(' / '));
    ok('A8 整行与页面都没有横向溢出', d && d.over <= 1 && d.pageOver <= 1 && d.txtOver <= 1,
      d && [d.over, d.pageOver, d.txtOver].join('/'));
    ok('A9 title 里也带上成数与本卷时长', d && d.title.includes(d.pct) && /本卷听了 2 小时 15 分/.test(d.title),
      d && d.title);
    ok('A10 这一行仍是「接着听」入口，递第 3 章', d && d.act === 'shelf-listen' && d.val === '3',
      d && [d.act, d.val].join('/'));
    ok('A11 读墨那四格没被动过', d && d.stats.length === 4 && d.stats.some((s) => /已读/.test(s)),
      d && d.stats.join(' | '));
    ok('A12 430 上「接着听」三字收起，给整句腾地方', d && d.goHidden === true, d && d.goHidden);
    ok('A13 430 上时长没被截成半截省略号', d && d.spanHidden === false && d.spanOver <= 1,
      d && [d.spanHidden, d.spanOver].join('/'));

    /* 与墨斋排行、书肆「接着听」逐字对一遍：同一把尺子 */
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const rankPct = await p.evaluate(() => {
      const r = document.querySelector('.hm-rank-row[data-id="k1"] .hm-rank-pct');
      return r ? r.textContent.trim() : '';
    });
    ok('A14 与墨斋排行那一卷的成数一字不差', !!rankPct && rankPct === d.pct, [rankPct, d.pct].join(' / '));
    await p.evaluate(() => { location.hash = '#/store'; });
    await p.waitForTimeout(700);
    const storeMeta = await p.evaluate(() => {
      const r = document.querySelector('.read-on-row.is-listen[data-id="k1"] .ro-meta');
      return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('A15 与书肆「接着听」行说的是同一个数', !!storeMeta && storeMeta.includes(d.pct),
      [storeMeta, d.pct].join(' / '));

    console.log('\n[二] 点这一行仍接着听，账一个数不动');
    await readDetail(p, 'k1');
    await p.evaluate(() => document.querySelector('.detail-listen').click());
    await p.waitForSelector('#listen', { timeout: 9000 });
    await p.waitForTimeout(260);
    const chTxt = await p.evaluate(() => (document.querySelector('#listenChapter') || {}).textContent || '');
    ok('B1 点这一行开出听卷，落在记下的第 3 章', /第3章/.test(chTxt), chTxt);
    await p.evaluate(() => {
      const el = document.querySelector('[data-action="listen-close"]');
      if (el) el.click();
    });
    await p.waitForTimeout(420);
    const d2 = await readDetail(p, 'k1');
    ok('B2 开过听卷回来，成数一字未变', d2 && d2.pct === d.pct, d2 && [d2.pct, d.pct].join('/'));
    const keysAfter = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort().join(','));
    ok('B3 localStorage 没有多出任何新字段', keysAfter === keysBefore, [keysBefore, keysAfter].join(' → '));
    await p.context().close();
  }

  console.log('\n[三] 同一把尺子：章号越大成数越大，最低 1%');
  {
    const p = await newPage(browser, { list: IDS, seed: MAIN }, errs);
    const a = await readDetail(p, 'k1');
    const b = await readDetail(p, 'k2');
    const c = await readDetail(p, 'k3');
    ok('C1 第 3 / 6 / 11 章三卷都摆成数', a && b && c && !!(a.pct && b.pct && c.pct),
      [a && a.pct, b && b.pct, c && c.pct].join('/'));
    ok('C2 章号越大成数越大', a && b && c && numOf(a.pct) < numOf(b.pct) && numOf(b.pct) < numOf(c.pct),
      [a && a.pct, b && b.pct, c && c.pct].join(' < '));
    ok('C3 第 11 章也没顶到 100%', c && numOf(c.pct) < 100, c && c.pct);
    const k4 = await readDetail(p, 'k4');
    ok('C4 第一章刚开口最低写 1%，不印「已听约 0%」', k4 && k4.pct === '已听约 1%', k4 && k4.pct);
    ok('C5 小签仍不折行、章号仍完整', k4 && k4.pctOver <= 1 && k4.chTxt === '听到第 1 章',
      k4 && [k4.pctOver, k4.chTxt].join('/'));
    await p.context().close();
  }

  console.log('\n[四] 边界：算不清、不该显摆的，一律不摆');
  {
    const p = await newPage(browser, { list: IDS, seed: MAIN }, errs);
    const k5 = await readDetail(p, 'k5');
    ok('D1 听位还停在第一章第一句（没开过口）不写成数', k5 && k5.pct === '', k5 && k5.pct);
    ok('D2 但那一卷的行仍在，照旧写「听过 X」', k5 && /听过 10 分钟/.test(k5.full), k5 && k5.full);
    const k6 = await readDetail(p, 'k6');
    ok('D3 换机并来的账没有听位，不编成数', k6 && k6.pct === '', k6 && k6.pct);
    ok('D4 仍写「听过 1 小时」，不写「听到第几章」',
      k6 && /听过 1 小时/.test(k6.full) && !/听到第/.test(k6.full), k6 && k6.full);
    const k7 = await readDetail(p, 'k7');
    ok('D5 不到一分钟的账不挂成绩签', k7 && k7.pct === '', k7 && k7.pct);
    ok('D6 只留「听到第 2 章」，不写「听过 0 分钟」',
      k7 && /听到第 2 章/.test(k7.full) && k7.full.indexOf('听过') < 0, k7 && k7.full);
    const k8 = await readDetail(p, 'k8');
    ok('D7 老备份没有按卷账，只写「听到第 5 章」、不摆成数',
      k8 && k8.pct === '' && /听到第 5 章/.test(k8.full) && k8.full.indexOf('听过') < 0, k8 && k8.full);
    const k9 = await readDetail(p, 'k9');
    ok('D8 没听过的卷整行不摆', k9 === null, k9 && k9.full);
    await p.context().close();
  }
  {
    /* 脏账：字符串 / 负数 / Infinity 由 normalizeState 洗掉 */
    const p = await newPage(browser, {
      list: IDS,
      seed: Object.assign({}, MAIN, { listenBooks: { k1: 'Infinity', k2: -9, k3: 'x', k4: 900 } })
    }, errs);
    const d1 = await readDetail(p, 'k1');
    ok('D9 脏账洗掉后不凭空摆成数，也不写听过', d1 && d1.pct === '' && d1.full.indexOf('听过') < 0,
      d1 && d1.full);
    const d4 = await readDetail(p, 'k4');
    ok('D10 洗剩的合法那一卷照旧写时长与成数', d4 && /听过 15 分钟/.test(d4.full) && d4.pct === '已听约 1%',
      d4 && [d4.full, d4.pct].join(' / '));
    await p.context().close();
  }

  console.log('\n[五] 360 窄屏：收起时长，保住章号与成数');
  {
    const p = await newPage(browser, {
      list: IDS, seed: Object.assign({}, MAIN, { listenBooks: Object.assign({}, BOOKS, { k1: 11700 }) })
    }, errs, 360);
    const d = await readDetail(p, 'k1');
    ok('E1 时长段与分隔点在 360 上收起', d && d.spanHidden === true && d.sepHidden === true,
      d && [d.spanHidden, d.sepHidden].join('/'));
    ok('E2 账没丢：文字仍在 DOM 里，title 也照实写「本卷听了 3 小时 15 分」',
      d && /3 小时 15 分/.test(d.full) && /本卷听了 3 小时 15 分/.test(d.title), d && [d.full, d.title].join(' / '));
    ok('E3 成数仍看得见、不折行', d && d.pctVisible && /^已听约 \d+%$/.test(d.pct) && d.pctOver <= 1,
      d && [d.pct, d.pctOver].join('/'));
    ok('E4 章号完整可见', d && d.chTxt === '听到第 3 章' && d.chOver <= 1, d && [d.chTxt, d.chOver].join('/'));
    ok('E5 title 里也带成数', d && d.title.includes(d.pct), d && d.title);
    ok('E6 「接着听」三字收起，只留箭头', d && d.goHidden === true, d && d.goHidden);
    ok('E7 行与页面都不溢出', d && d.over <= 1 && d.pageOver <= 1 && d.txtOver <= 1,
      d && [d.over, d.pageOver, d.txtOver].join('/'));
    await p.context().close();
  }

  console.log('\n[六] 夜墨与既有入口');
  {
    const p = await newPage(browser, {
      list: IDS,
      seed: Object.assign({}, MAIN, { theme: 'night', paper: 'night' })
    }, errs);
    const d = await readDetail(p, 'k1');
    ok('F1 夜墨下小签仍是青竹，不是一股脑变白', d && isJade(hueOf(d.pctColor)), d && d.pctColor);
    ok('F2 夜墨下小签有底色、整行不溢出', d && d.pctBg !== d.bg && d.over <= 1,
      d && [d.pctBg, d.bg, d.over].join(' / '));
    await p.evaluate(() => { location.hash = '#/shelf'; });
    await p.waitForTimeout(720);
    const hear = await p.evaluate(() => {
      const el = document.querySelector('.book-hear');
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('F3 卷卡上的「听过 X」照旧在', /听过 2 小时 15 分/.test(hear), hear);
    await p.context().close();
  }

  console.log('\n[七] 页面无脚本错误');
  ok('G1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过，' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();
