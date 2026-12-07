/* 墨卷 · 卷卡 / 列表签「已听约 X%」
   覆盖：网格卡、列表行、书肆卡三处露出成数，且与卷详情页 / 听墨排行 / 书肆「接着听」
   同一把尺子；旧「听过 X」文本不被污染；无听位 / 没开口 / 不足一分钟 / 老备份 / 脏账
   一律不摆；章号越大成数越大、最低 1%；360 收进 title 不撑破网格；夜墨；不新增字段。 */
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

const IDS = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'];
const pad = (n) => String(n).padStart(2, '0');
const now = Date.now();
const dt = new Date(now);
const T0 = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());

const POS = {
  a1: { ch: 3, sentIndex: 4, charIndex: 300, updated: now - 20 * 60000 },
  a2: { ch: 6, sentIndex: 2, charIndex: 300, updated: now - 30 * 60000 },
  a3: { ch: 11, sentIndex: 3, charIndex: 300, updated: now - 40 * 60000 },
  a4: { ch: 1, sentIndex: 1, charIndex: 6, updated: now - 50 * 60000 },
  a5: { ch: 1, sentIndex: 0, charIndex: 0, updated: now - 55 * 60000 },
  a7: { ch: 2, sentIndex: 2, charIndex: 100, updated: now - 60 * 60000 },
  a8: { ch: 5, sentIndex: 2, charIndex: 200, updated: now - 70 * 60000 },
  a9: { ch: 2, sentIndex: 1, charIndex: 90, updated: now - 80 * 60000 }
};
/* a6 没有听位（换机并来的账）；a7 不足一分钟；a8 老备份没有按卷账；a9 恰好 60 秒 */
const BOOKS = { a1: 8100, a2: 3600, a3: 1800, a4: 600, a5: 600, a6: 3600, a7: 30, a9: 60 };
const MAIN = {
  shelf: IDS, listenPos: POS, listenBooks: BOOKS,
  listenSeconds: 17790, listenLog: { [T0]: 17790 },
  progress: { a1: { ch: 3, pct: 0.4 } }
};

function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:cp', name: '卷卡成数测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:cp', title: id.toUpperCase() + '卷', category: '试类戊',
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
    v: 5, shelf: o.shelf || [], lastRead: '', progress: o.progress || {},
    listenPos: o.listenPos || {}, finished: o.finished || {},
    viewMode: o.viewMode || 'grid', density: o.density || 'cozy',
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: o.paper || 'xuan', fs: 19, lh: 2, rate: 1 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}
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
  /* 落在 #/me 再切目标页：直接 goto 空 hash 时应用默认就是 #/store，
     之后把 hash 设成 #/store 不会触发路由重绘，书肆会停在注册测试源之前的内置书目 */
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(250);
  await p.evaluate(seedSource, arg.list);
  await p.evaluate((h) => { location.hash = h; }, arg.hash || '#/shelf');
  await p.waitForTimeout(780);
  return p;
};

/* color-mix() 的计算值是 color(srgb r g b / a)，分量 0–1，得单独认 */
const hueOf = (c) => {
  const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(c || '');
  const s = /^color\(srgb ([\d.eE+-]+) ([\d.eE+-]+) ([\d.eE+-]+)/.exec(c || '');
  const hex = /^#([\da-f]{6})$/i.exec(c || '');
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

const readCards = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.book-card')).map((el) => {
  const hear = el.querySelector('.book-hear'), pct = el.querySelector('.book-hear-pct');
  const stamp = el.querySelector('.listen-stamp'), prog = el.querySelector('.book-progress');
  const card = el.getBoundingClientRect();
  return {
    id: el.getAttribute('data-id'), act: el.getAttribute('data-action'),
    hear: hear ? hear.textContent.replace(/\s+/g, ' ').trim() : '',
    hearTitle: hear ? hear.title : '',
    hearSW: hear ? hear.scrollWidth : -1, hearCW: hear ? hear.clientWidth : -1,
    hearColor: hear ? getComputedStyle(hear).color : '',
    pct: pct ? pct.textContent.trim() : '',
    pctVisible: pct ? !!(pct.offsetWidth && pct.offsetHeight) : false,
    pctOver: pct ? pct.scrollWidth - pct.clientWidth : 0,
    pctColor: pct ? getComputedStyle(pct).color : '',
    pctBg: pct ? getComputedStyle(pct).backgroundColor : '',
    sameRow: !!(pct && pct.parentElement && pct.parentElement.classList.contains('book-hear-row')),
    stampTitle: stamp ? stamp.title : '',
    prog: prog ? prog.textContent.replace(/\s+/g, ' ').trim() : '',
    right: Math.round(card.right)
  };
}));

const readList = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.book-row')).map((el) => {
  const tag = el.querySelector('.tag.tag-hear'), pct = el.querySelector('.tag.tag-pct');
  return {
    id: el.getAttribute('data-id'),
    tag: tag ? tag.textContent.replace(/\s+/g, ' ').trim() : '',
    tagTitle: tag ? tag.title : '',
    pct: pct ? pct.textContent.trim() : '',
    pctVisible: pct ? !!(pct.offsetWidth && pct.offsetHeight) : false,
    pctColor: pct ? getComputedStyle(pct).color : '',
    samePair: !!(pct && tag && pct.parentElement === tag.parentElement
      && pct.parentElement.classList.contains('tag-hear-pair'))
  };
}));

const pageOver = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const by = (arr, id) => arr.find((c) => c.id === id) || {};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 宽屏网格卡：成数与时长并排，两笔账各说各的');
  {
    const p = await newPage(browser, { list: IDS, seed: MAIN }, errs, 600);
    const keysBefore = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort().join(','));
    const cards = await readCards(p);
    const a = by(cards, 'a1');
    ok('A1 有账的七卷仍摆「听过 X」', cards.filter((c) => c.hear).length === 7,
      JSON.stringify(cards.filter((c) => c.hear).map((c) => c.id)));
    ok('A2 a1 那行仍是「听过 2 小时 15 分」，没被成数污染',
      a.hear === '听过 2 小时 15 分', a.hear);
    ok('A3 a1 多出一枚「已听约 N%」小签', /^已听约 \d+%$/.test(a.pct), a.pct);
    ok('A4 小签与时长同一行、看得见、不折行', a.sameRow && a.pctVisible && a.pctOver <= 1,
      [a.sameRow, a.pctVisible, a.pctOver].join('/'));
    ok('A5 小签是青竹、有淡底', isJade(hueOf(a.pctColor)) && !!a.pctBg,
      [a.pctColor, a.pctBg].join(' / '));
    ok('A6 卡片那行没有横向溢出', a.hearSW <= a.hearCW + 1 && a.right <= 600,
      [a.hearSW, a.hearCW, a.right].join('/'));
    ok('A7 整页没有横向溢出', (await pageOver(p)) <= 1);
    ok('A8 「听过 X」的 title 里写着成数', a.hearTitle === a.pct, a.hearTitle);
    ok('A9 封面「听」印的 title 也补上成数', a.stampTitle.includes(a.pct), a.stampTitle);
    ok('A10 卡片仍是「读」的入口，成数不抢点击', a.act === 'shelf-read', a.act);
    ok('A11 读墨的「已读」那行仍在', /已读/.test(a.prog), a.prog);

    /* 与详情页、墨斋排行、书肆「接着听」逐字对一遍 */
    await p.evaluate(() => { location.hash = '#/book/a1'; });
    await p.waitForTimeout(760);
    const detail = await p.evaluate(() => {
      const el = document.querySelector('.dl-pct');
      return el ? el.textContent.trim() : '';
    });
    ok('A12 与卷详情页的成数一字不差', !!detail && detail === a.pct, [detail, a.pct].join(' / '));
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(760);
    const rank = await p.evaluate(() => {
      const el = document.querySelector('.hm-rank-row[data-id="a1"] .hm-rank-pct');
      return el ? el.textContent.trim() : '';
    });
    ok('A13 与墨斋排行的成数一字不差', !!rank && rank === a.pct, [rank, a.pct].join(' / '));
    await p.evaluate(() => { location.hash = '#/store'; });
    await p.waitForTimeout(760);
    const store = await p.evaluate(() => {
      const el = document.querySelector('.read-on-row.is-listen[data-id="a2"] .ro-meta');
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('A14 与书肆「接着听」行说的是同一个数',
      !!store && store.includes(by(cards, 'a2').pct), [store, by(cards, 'a2').pct].join(' / '));
    ok('A15 书肆卡片自己也摆成数（账跟着卷走）',
      (await readCards(p)).some((c) => c.id === 'a1' && c.pct === a.pct));
    const keysAfter = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort().join(','));
    ok('A16 localStorage 没有多出任何新字段', keysAfter === keysBefore, [keysBefore, keysAfter].join(' → '));
    await p.context().close();
  }

  console.log('\n[二] 列表视图：另一枚签，旧签的文本不动');
  {
    const p = await newPage(browser, {
      list: IDS, seed: Object.assign({}, MAIN, { viewMode: 'list' })
    }, errs);
    const rows = await readList(p);
    const a = by(rows, 'a1');
    ok('B1 旧签仍是「听过 2 小时 15 分」', a.tag === '听过 2 小时 15 分', a.tag);
    ok('B2 旁边多一枚「已听约 N%」签', /^已听约 \d+%$/.test(a.pct) && a.pctVisible, a.pct);
    ok('B3 与网格卡同一句话', /^已听约 \d+%$/.test(a.pct), a.pct);
    ok('B4 旧签的 title 里也带成数', a.tagTitle === a.pct, a.tagTitle);
    ok('B5 小签是青竹', isJade(hueOf(a.pctColor)), a.pctColor);
    ok('B5b 两枚签捆在一组，标签行换行时不拆开', a.samePair === true, a.samePair);
    ok('B6 七枚「听过」签都在、页面不溢出',
      rows.filter((r) => r.tag).length === 7 && (await pageOver(p)) <= 1,
      JSON.stringify(rows.filter((r) => r.tag).map((r) => r.id)));
    await p.context().close();
  }

  console.log('\n[三] 不在藏卷里的卷：书肆仍认得这笔账');
  {
    const p = await newPage(browser, {
      list: IDS, hash: '#/store',
      seed: { shelf: [], listenSeconds: 8100, listenBooks: { a1: 8100 }, listenPos: { a1: POS.a1 } }
    }, errs, 600);
    const cards = await readCards(p);
    const a = by(cards, 'a1');
    ok('C1 移出藏卷后书肆卡片仍写「听过 X」', a.hear === '听过 2 小时 15 分', a.hear);
    ok('C2 成数也还在', /^已听约 \d+%$/.test(a.pct), a.pct);
    await p.context().close();
  }

  console.log('\n[四] 边界：算不清、不该显摆的，一律不摆');
  {
    const p = await newPage(browser, { list: IDS, seed: MAIN }, errs, 600);
    const cards = await readCards(p);
    ok('D1 换机并来的账没有听位：只写「听过 1 小时」，不编成数',
      by(cards, 'a6').hear === '听过 1 小时' && by(cards, 'a6').pct === '',
      [by(cards, 'a6').hear, by(cards, 'a6').pct].join('/'));
    ok('D2 听位停在第一章第一句：不摆成数', by(cards, 'a5').pct === '', by(cards, 'a5').pct);
    ok('D3 不足一分钟：整行都不摆',
      by(cards, 'a7').hear === '' && by(cards, 'a7').pct === '', by(cards, 'a7').hear);
    ok('D4 老备份没有按卷账：整行都不摆',
      by(cards, 'a8').hear === '' && by(cards, 'a8').pct === '', by(cards, 'a8').hear);
    ok('D5 恰好 60 秒也有成数（有听位就写）',
      by(cards, 'a9').hear === '听过 1 分钟' && /^已听约 \d+%$/.test(by(cards, 'a9').pct),
      [by(cards, 'a9').hear, by(cards, 'a9').pct].join('/'));
    ok('D6 第一章刚开口最低写 1%，不印「已听约 0%」',
      by(cards, 'a4').pct === '已听约 1%', by(cards, 'a4').pct);
    const n1 = numOf(by(cards, 'a1').pct), n2 = numOf(by(cards, 'a2').pct), n3 = numOf(by(cards, 'a3').pct);
    ok('D7 第 3 / 6 / 11 章成数依次变大', n1 < n2 && n2 < n3 && n3 < 100,
      [n1, n2, n3].join(' < '));
    ok('D8 全页没有「已听约 0%」或 NaN',
      cards.every((c) => !/0%|NaN|undefined/.test(c.pct)), JSON.stringify(cards.map((c) => c.pct)));
    await p.context().close();
  }
  {
    /* 脏账：字符串 / 负数 / Infinity 由 normalizeState 洗掉 */
    const p = await newPage(browser, {
      list: IDS,
      seed: Object.assign({}, MAIN, { listenBooks: { a1: 'Infinity', a2: -9, a3: 'x', a4: 900 } })
    }, errs);
    const cards = await readCards(p);
    ok('D9 脏账洗掉后不凭空摆成数，也不写「听过」',
      by(cards, 'a1').hear === '' && by(cards, 'a1').pct === '', by(cards, 'a1').hear);
    ok('D10 洗剩的合法那一卷照旧写时长与 1%',
      by(cards, 'a4').hear === '听过 15 分钟' && by(cards, 'a4').pct === '已听约 1%',
      [by(cards, 'a4').hear, by(cards, 'a4').pct].join(' / '));
    await p.context().close();
  }

  console.log('\n[五] 430 / 360 窄屏：小签收进 title，不撑破网格');
  {
    const p = await newPage(browser, { list: IDS, seed: MAIN }, errs, 360);
    const cards = await readCards(p);
    const a = by(cards, 'a1');
    ok('E1 360 上小签收起', a.pctVisible === false, a.pctVisible);
    ok('E2 但成数没丢：「听过 X」的 title 里写着', a.hearTitle === a.pct, a.hearTitle);
    ok('E3 「听」印的 title 里也写着', a.stampTitle.includes(a.pct), a.stampTitle);
    ok('E4 旧那行仍是「听过 2 小时 15 分」，也没被截',
      a.hear === '听过 2 小时 15 分' && a.hearSW <= a.hearCW + 1,
      [a.hear, a.hearSW, a.hearCW].join('/'));
    ok('E5 卡片与页面都不溢出', a.right <= 360 && (await pageOver(p)) <= 1, a.right);
    await p.context().close();
  }
  {
    const p = await newPage(browser, {
      list: IDS, seed: Object.assign({}, MAIN, { viewMode: 'list' })
    }, errs, 360);
    const rows = await readList(p);
    ok('E6 360 列表里小签也收起', by(rows, 'a1').pctVisible === false, by(rows, 'a1').pctVisible);
    ok('E7 旧签仍在、title 带成数、页面不溢出',
      by(rows, 'a1').tag === '听过 2 小时 15 分' && by(rows, 'a1').tagTitle === by(rows, 'a1').pct
        && (await pageOver(p)) <= 1, [by(rows, 'a1').tag, by(rows, 'a1').tagTitle].join(' / '));
    await p.context().close();
  }

  {
    /* 430 上一列才百来像素：小签收起，主账一个字不动 */
    const p = await newPage(browser, { list: IDS, seed: MAIN }, errs, 430);
    const cards = await readCards(p);
    const a = by(cards, 'a1');
    ok('E8 430 网格卡上小签收起', a.pctVisible === false, a.pctVisible);
    ok('E9 但「听过 X」完整、title 带成数、那行不溢出',
      a.hear === '听过 2 小时 15 分' && a.hearTitle === a.pct
        && a.hearSW <= a.hearCW + 1 && (await pageOver(p)) <= 1,
      [a.hear, a.hearSW, a.hearCW, a.hearTitle].join('/'));
    await p.context().close();
  }

  console.log('\n[六] 夜墨：小签仍认得出');
  {
    const p = await newPage(browser, {
      list: IDS, seed: Object.assign({}, MAIN, { theme: 'night', paper: 'night' })
    }, errs, 600);
    const cards = await readCards(p);
    const a = by(cards, 'a1');
    ok('F1 夜墨下小签仍是青竹', isJade(hueOf(a.pctColor)), a.pctColor);
    ok('F2 夜墨下小签有底色、不溢出', !!a.pctBg && a.pctOver <= 1 && (await pageOver(p)) <= 1,
      [a.pctBg, a.pctOver].join('/'));
    await p.context().close();
  }
  {
    const p = await newPage(browser, {
      list: IDS, seed: Object.assign({}, MAIN, { theme: 'night', paper: 'night', viewMode: 'list' })
    }, errs);
    const rows = await readList(p);
    ok('F3 夜墨下列表签也是青竹', isJade(hueOf(by(rows, 'a1').pctColor)), by(rows, 'a1').pctColor);
    await p.context().close();
  }

  console.log('\n[七] 页面无脚本错误');
  ok('G1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过，' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();
