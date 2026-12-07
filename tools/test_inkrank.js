/* 墨卷 · 听墨排行摊开全榜 + 每卷「已听约 X%」
   覆盖：默认六行、点「看全部」摊开（柱尺不重新归一）、收起、焦点与滚动位置、
   成数与书肆「接着听」行同一把尺子、没听位/没开过口不写、360 收进 title、夜墨、
   不超过六卷不摆按钮、不在架上的卷不进全榜、脏账与老备份、既有入口回归。 */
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
    id: 'wn:irk', name: '听墨排行测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:irk', title: id.toUpperCase() + '卷', category: '试类丙',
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

const readRank = (p) => p.evaluate(() => {
  const h = Array.from(document.querySelectorAll('.section-title')).find((t) => t.textContent.trim() === '听墨');
  if (!h) return null;
  const root = h.closest('.section');
  const more = root.querySelector('.ink-rank-more');
  const rows = Array.from(root.querySelectorAll('.hm-rank-row')).map((r) => {
    const bar = r.querySelector('.hm-rank-bar i');
    const pc = r.querySelector('.hm-rank-pct');
    return {
      id: r.dataset.id, act: r.dataset.action,
      name: r.querySelector('.hm-rank-name').textContent.trim(),
      n: r.querySelector('.hm-rank-n').textContent.trim(),
      pct: pc ? pc.textContent.trim() : '',
      pctVisible: pc ? pc.getBoundingClientRect().width > 0 : false,
      pctColor: pc ? getComputedStyle(pc).color : '',
      w: Math.round(bar.getBoundingClientRect().width / r.querySelector('.hm-rank-bar').getBoundingClientRect().width * 100),
      title: r.getAttribute('title') || ''
    };
  });
  return {
    rows,
    title: root.querySelector('.hm-rank-title') ? root.querySelector('.hm-rank-title').textContent.trim() : '',
    note: root.querySelector('.fin-note').textContent.replace(/\s+/g, ' ').trim(),
    more: more ? {
      text: more.textContent.replace(/\s+/g, ' ').trim(), title: more.getAttribute('title') || '',
      act: more.dataset.action, open: more.classList.contains('is-open'),
      transform: getComputedStyle(more.querySelector('.ic')).transform
    } : null,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scrollY: window.scrollY,
    text: root.textContent.replace(/\s+/g, ' ')
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const pad = (n) => String(n).padStart(2, '0');
  const now = Date.now();
  const T0 = (() => { const d = new Date(now); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); })();
  const IDS = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'];
  const books = {};
  IDS.forEach((id, i) => { books[id] = (8 - i) * 900; });
  const mainSeed = {
    shelf: IDS, listenSeconds: 40000, listenLog: { [T0]: 40000 }, listenBooks: books,
    listenPos: {
      a1: { ch: 4, sentIndex: 2, charIndex: 300, updated: now - 60000 },
      a3: { ch: 1, sentIndex: 0, charIndex: 0, updated: now },
      a7: { ch: 10, sentIndex: 3, charIndex: 100, updated: now - 120000 }
    }
  };

  console.log('\n[一] 八卷听过：默认只摆六行，但留一枚「看全部」');
  {
    const p = await newPage(browser, { list: IDS, seed: mainSeed }, errs);
    const k = await readRank(p);
    ok('A0 「听墨」这一节在', !!k);
    ok('A1 默认六行，仍是听得最久的六卷', k && k.rows.length === 6
      && k.rows.map((r) => r.id).join(',') === 'a1,a2,a3,a4,a5,a6', k && k.rows.map((r) => r.id).join(','));
    ok('A2 标题仍是「听得最久的几卷」', k && k.title === '听得最久的几卷', k && k.title);
    ok('A3 底下多一枚「看全部 8 卷」', k && k.more && /看全部 8 卷/.test(k.more.text), k && JSON.stringify(k.more));
    ok('A4 按钮走 ink-rank-toggle，不是接着听', k && k.more && k.more.act === 'ink-rank-toggle', k && k.more && k.more.act);
    ok('A5 按钮 title 说清摊开的是全部八卷', k && k.more && /全部 8 卷/.test(k.more.title), k && k.more && k.more.title);
    ok('A6 折叠时箭头不旋转', k && k.more && (k.more.transform === 'none' || k.more.transform === 'matrix(1, 0, 0, 1, 0, 0)'),
      k && k.more && k.more.transform);
    ok('A7 页脚仍写「只列听得最久的 6 卷」，并说明点得开', k && /只列听得最久的 6 卷/.test(k.note) && /点「看全部」摊开/.test(k.note), k && k.note);
    ok('A8 六行都还能接着听', k && k.rows.every((r) => r.act === 'shelf-listen'));
    const before = k.rows.map((r) => r.w).join(',');

    console.log('\n[二] 摊开全榜：同一把尺子，收得回去');
    await p.evaluate(() => window.scrollTo(0, 760));
    await p.waitForTimeout(120);
    const y0 = await p.evaluate(() => window.scrollY);
    await p.evaluate(() => document.querySelector('.ink-rank-more').click());
    await p.waitForTimeout(420);
    const k2 = await readRank(p);
    ok('B1 八行全在，顺序仍按听时降序', k2 && k2.rows.length === 8
      && k2.rows.map((r) => r.id).join(',') === IDS.join(','), k2 && k2.rows.map((r) => r.id).join(','));
    ok('B2 前六根的柱子一根没变（尺子没重新归一）',
      k2 && k2.rows.slice(0, 6).map((r) => r.w).join(',') === before,
      k2 && [before, k2.rows.map((r) => r.w).join(',')].join(' → '));
    ok('B3 第七、第八根按全局最长的那卷折算（25% / 13%）',
      k2 && Math.abs(k2.rows[6].w - 25) <= 1 && Math.abs(k2.rows[7].w - 13) <= 1,
      k2 && k2.rows.slice(6).map((r) => r.w).join(','));
    ok('B4 标题改口「全部 8 卷 · 按听时排」', k2 && /全部 8 卷/.test(k2.title), k2 && k2.title);
    ok('B5 按钮变成「收起」并旋转箭头', k2 && k2.more && /收起/.test(k2.more.text) && k2.more.open
      && k2.more.transform !== 'none', k2 && JSON.stringify(k2.more));
    ok('B6 页脚改口「已列出全部 8 卷」', k2 && /已列出全部 8 卷/.test(k2.note), k2 && k2.note);
    ok('B7 重绘没把人送回页首（滚动位置留住）', k2 && Math.abs(k2.scrollY - y0) <= 2,
      k2 && [y0, k2.scrollY].join(' → '));
    ok('B8 展开后页面没有横向溢出', k2 && k2.overflow <= 0, k2 && k2.overflow);

    console.log('\n[三] 每卷听了几成：与书肆「接着听」同一把尺子');
    ok('C1 有听位的 a1 写「已听约 X%」', k2 && /^已听约 \d+%$/.test(k2.rows[0].pct), k2 && k2.rows[0].pct);
    ok('C2 没听位的 a2 一个成数都不编', k2 && k2.rows[1].pct === '', k2 && k2.rows[1].pct);
    ok('C3 第一章第一句（还没开口）的 a3 也不写', k2 && k2.rows[2].pct === '', k2 && k2.rows[2].pct);
    ok('C4 a7 听到第 10 章，成数比 a1 大', k2 && parseInt(k2.rows[6].pct.replace(/\D/g, ''), 10) > parseInt(k2.rows[0].pct.replace(/\D/g, ''), 10),
      k2 && [k2.rows[0].pct, k2.rows[6].pct].join(' / '));
    ok('C5 小签是青竹，不是朱砂', k2 && isJade(hueOf(k2.rows[0].pctColor)), k2 && k2.rows[0].pctColor);
    ok('C6 行的 title 也带上成数（窄屏看得到）', k2 && k2.rows[0].title.includes(k2.rows[0].pct), k2 && k2.rows[0].title);
    ok('C7 时长那一格没被成数挤掉', k2 && k2.rows[0].n === '2 小时', k2 && k2.rows[0].n);
    /* 换到书肆，核对同一卷的「接着听」行写的是不是同一个数 */
    await p.evaluate(() => { location.hash = '#/store'; });
    await p.waitForTimeout(620);
    const store = await p.evaluate(() => {
      const r = document.querySelector('.read-on-row.is-listen[data-id="a1"]');
      return r ? (r.querySelector('.ro-meta') || {}).textContent || '' : '';
    });
    ok('C8 书肆「接着听」行的成数与排行一字不差',
      !!store && store.includes(k2.rows[0].pct), [store, k2.rows[0].pct].join(' / '));
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(620);

    console.log('\n[四] 收起、焦点与点击');
    await p.click('.ink-rank-more');
    await p.waitForTimeout(420);
    const k3 = await readRank(p);
    ok('D1 再点收回六行', k3 && k3.rows.length === 6, k3 && k3.rows.length);
    ok('D2 标题与按钮都回到折叠态', k3 && k3.title === '听得最久的几卷' && k3.more && /看全部 8 卷/.test(k3.more.text),
      k3 && [k3.title, k3.more && k3.more.text].join(' / '));
    ok('D3 真实点击后焦点回到同一枚按钮',
      await p.evaluate(() => (document.activeElement || {}).dataset && document.activeElement.dataset.action === 'ink-rank-toggle'));
    await p.evaluate(() => document.querySelector('.hm-rank-row').click());
    await p.waitForSelector('#listen', { timeout: 9000 });
    await p.waitForTimeout(260);
    const chTxt = await p.evaluate(() => (document.querySelector('#listenChapter') || {}).textContent || '');
    ok('D4 点排行那一行仍接着听，落在记下的第 4 章', /第4章/.test(chTxt), chTxt);
    await p.context().close();
  }

  console.log('\n[五] 六卷以内、不在架上的卷、脏账与老备份');
  {
    const p = await newPage(browser, {
      list: ['a1', 'a2', 'a3'],
      seed: {
        shelf: ['a1', 'a2', 'a3'], listenSeconds: 9000,
        listenBooks: { a1: 5400, a2: 2700, a3: 900 }, listenLog: { [T0]: 9000 }
      }
    }, errs);
    const k = await readRank(p);
    ok('E1 只有三卷时不摆「看全部」', k && k.more === null, k && JSON.stringify(k.more));
    ok('E2 三行都在，页脚不提六卷', k && k.rows.length === 3 && !/6 卷/.test(k.note), k && [k.rows.length, k.note].join(' / '));
    await p.context().close();
  }
  {
    const seedGhost = Object.assign({}, mainSeed, {
      listenBooks: Object.assign({}, books, { ghost: 9999 })
    });
    const p = await newPage(browser, { list: IDS, seed: seedGhost }, errs);
    await p.evaluate(() => document.querySelector('.ink-rank-more').click());
    await p.waitForTimeout(320);
    const k = await readRank(p);
    ok('E3 已不在架上的卷不进全榜（仍只有八行）', k && k.rows.length === 8 && !k.rows.some((r) => r.id === 'ghost'),
      k && k.rows.map((r) => r.id).join(','));
    ok('E4 页脚照旧报「另有 1 卷已不在架上」', k && /另有 1 卷已不在架上/.test(k.note), k && k.note);
    ok('E5 展开后标题写「全部 8 卷」，没把不在架上的算进去', k && /全部 8 卷/.test(k.title), k && k.title);
    await p.context().close();
  }
  {
    const p = await newPage(browser, {
      list: IDS,
      seed: {
        shelf: IDS, listenSeconds: 40000,
        listenBooks: Object.assign({}, books, { a2: -50, a5: 'abc', ghost2: 'Infinity' }),
        listenPos: { a1: { ch: 'abc', sentIndex: -3, charIndex: 'xyz' } }
      }
    }, errs);
    const k = await readRank(p);
    ok('E6 脏账不冒出 NaN / undefined / Infinity', k && !/NaN|undefined|Infinity/.test(k.text), k && k.text.slice(0, 180));
    ok('E7 老备份没有按日账时排行照旧在', k && k.rows.length >= 1, k && k.rows.length);
    await p.context().close();
  }

  console.log('\n[六] 360 窄屏与夜墨');
  {
    const p = await newPage(browser, { list: IDS, seed: mainSeed }, errs, 360);
    const k = await readRank(p);
    ok('F1 360 上小签收起来，不把柱子挤没', k && k.rows[0].pct !== '' && k.rows[0].pctVisible === false,
      k && [k.rows[0].pct, k.rows[0].pctVisible].join(' / '));
    ok('F2 但 title 里成数还在', k && k.rows[0].title.includes('已听约'), k && k.rows[0].title);
    ok('F3 折叠态没有横向溢出', k && k.overflow <= 0, k && k.overflow);
    await p.evaluate(() => document.querySelector('.ink-rank-more').click());
    await p.waitForTimeout(320);
    const k2 = await readRank(p);
    ok('F4 360 上摊开八行也不溢出', k2 && k2.rows.length === 8 && k2.overflow <= 0,
      k2 && [k2.rows.length, k2.overflow].join(' / '));
    await p.context().close();
  }
  {
    const p = await newPage(browser, {
      list: IDS, seed: Object.assign({}, mainSeed, { theme: 'night' })
    }, errs);
    const k = await readRank(p);
    ok('G1 夜墨下小签仍是青竹', k && isJade(hueOf(k.rows[0].pctColor)), k && k.rows[0].pctColor);
    const moreColor = await p.evaluate(() => {
      const b = document.querySelector('.ink-rank-more');
      return b ? getComputedStyle(b).color : '';
    });
    ok('G2 夜墨下「看全部」也看得清（青竹字）', isJade(hueOf(moreColor)), moreColor);
    await p.context().close();
  }

  await browser.close();
  console.log('\n页面错误：' + (errs.length ? errs.join(' | ') : '无'));
  ok('Z 全程无页面报错', errs.length === 0, errs.join(' | '));
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
