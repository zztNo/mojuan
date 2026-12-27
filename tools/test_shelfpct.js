/* 书架「读成数 / 听成数」排序
   覆盖：两把尺子各自独立、同源成数口径、算不清 / 没开卷排后面且不编数、
   置顶仍在前、筛选与搜索叠加、排序是会话态逐键零写入、
   360 窄屏与夜墨版式、无页面报错。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const IDS = ['a', 'b', 'c', 'd'];
const TITLES = { a: '甲卷', b: '乙卷', c: '丙卷', d: '丁卷' };
const NOW = 1700000000000;

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const now = Date.now();
  const st = {
    v: 5, shelf: arg.ids || ['a', 'b', 'c', 'd'], lastRead: '', localBooks: [],
    pinned: arg.pinned || [],
    bookTags: arg.tags || {},
    progress: {
      a: { ch: 4, pct: 0, updated: now - 1000 },
      b: { ch: 3, pct: 0, updated: now - 2000 },
      d: { ch: 1, pct: 1, updated: now - 3000 }
    },
    listenPos: {
      d: { ch: 3, sentIndex: 2, charIndex: 100000, updated: now - 4000 },
      c: { ch: 2, sentIndex: 2, charIndex: 100000, updated: now - 5000 },
      /* 第一章第一句：按口径不摆「已听约 X%」，排序时也算不清 */
      b: { ch: 1, sentIndex: 0, charIndex: 0, updated: now - 6000 }
    },
    finished: {}, bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: {}, listenLog: {}, listenBooks: { d: 9000, c: 8000, b: 700 },
    readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 0, listenSeconds: 17700,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: arg.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  };
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

function seedSource(arg) {
  const ids = arg.ids, titles = arg.titles;
  window.MJ.sources.register({
    id: 'wn:shelfpct', name: '成数排序测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ids.map((id) => ({
      id, sourceId: 'wn:shelfpct', title: titles[id], author: '试者', category: '试类',
      online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 4 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => Array.from({ length: 6 }, (_, i) =>
      '第 ' + (i + 1) + ' 段，' + id + ' 卷 ' + no + ' 章，' + '风过竹林叶响成一片，'.repeat(6) + '。'),
    getChapterNotes: () => []
  });
}

async function scene(browser, arg) {
  arg = arg || {};
  const ctx = await browser.newContext({
    viewport: { width: arg.width || 430, height: arg.height || 900 }
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seedState, Object.assign({ ids: IDS }, arg));
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.evaluate(seedSource, { ids: IDS, titles: TITLES });
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForSelector('[data-shelf-card]', { timeout: 8000 });
  await p.waitForTimeout(180);
  return { ctx, p, errs };
}

const snap = (p) => p.evaluate(() => ({
  ids: [...document.querySelectorAll('[data-shelf-card]')].map((x) => x.dataset.id),
  chips: [...document.querySelectorAll('.shelf-sorts .chip')].map((x) => x.textContent.trim()),
  active: ((document.querySelector('.shelf-sorts .chip.active') || {}).textContent || '').trim(),
  hint: ((document.querySelector('.shelf-drag-hint') || {}).textContent || '').trim(),
  scrollable: document.querySelector('.shelf-sorts').classList.contains('is-scrollable'),
  activeVisible: (() => {
    const row = document.querySelector('.shelf-sorts'), el = row.querySelector('.chip.active');
    if (!el) return false;
    const a = el.getBoundingClientRect(), b = row.getBoundingClientRect();
    return a.left >= b.left - 1 && a.right <= b.right + 1;
  })(),
  ownKeys: Object.keys(localStorage).sort().map((k) => k + '=' + localStorage.getItem(k)).join('\n'),
  cardsText: [...document.querySelectorAll('[data-shelf-card]')].map((x) => x.textContent)
}));

const setSort = async (p, val) => {
  await p.click('[data-action="set-shelf-sort"][data-val="' + val + '"]');
  await p.waitForTimeout(180);
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 两把尺子各自独立，算不清不报');
  {
    const { ctx, p, errs } = await scene(browser);
    const s0 = await snap(p);
    ok('A1 排序条多了「读成数」「听成数」两枚', s0.chips.includes('读成数') && s0.chips.includes('听成数'), s0.chips.join('、'));
    ok('A2 切排序前逐键快照已备好', s0.ownKeys.length > 0);

    await setSort(p, 'readpct');
    const s1 = await snap(p);
    ok('A3 读成数按 bookPct 从高到低：甲 75% > 乙 50% > 丁 25% > 丙未开卷',
      s1.ids.join(',') === 'a,b,d,c', s1.ids.join(','));
    ok('A4 读成数高亮与提示说清「不替你估」',
      s1.active === '读成数' && /按读墨成数从高到低/.test(s1.hint) && /不替你估/.test(s1.hint), s1.hint);
    ok('A5 切排序逐键零写入', s1.ownKeys === s0.ownKeys);
    ok('A6 窄屏排序条带可横滑渐隐提示，选中的 chip 自动滚进可见区',
      s1.scrollable === true && s1.activeVisible, JSON.stringify({ scrollable: s1.scrollable, activeVisible: s1.activeVisible }));

    await setSort(p, 'listenpct');
    const s2 = await snap(p);
    ok('A7 听成数按 listenBookPct 从高到低：丁 75% > 丙 50% > 算不清的甲乙排后',
      s2.ids.join(',') === 'd,c,a,b', s2.ids.join(','));
    ok('A8 算不清的卷没被编造成数',
      !/已听约/.test(s2.cardsText[2]) && !/已听约/.test(s2.cardsText[3]),
      s2.cardsText.slice(2).join(' | '));
    ok('A9 听成数高亮与提示说清「不替你估」',
      s2.active === '听成数' && /按听墨成数从高到低/.test(s2.hint) && /不替你估/.test(s2.hint), s2.hint);
    ok('A10 切听成数仍逐键零写入，高亮 chip 可见', s2.ownKeys === s0.ownKeys && s2.activeVisible);
    ok('A11 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 置顶、筛选、搜索叠加');
  {
    const { ctx, p, errs } = await scene(browser, { pinned: ['c'], tags: { a: 'want', b: 'want', c: 'want', d: 'want' } });
    await setSort(p, 'readpct');
    const s1 = await snap(p);
    ok('B1 置顶的卷在读成数下仍排最前', s1.ids[0] === 'c' && s1.ids.join(',') === 'c,a,b,d', s1.ids.join(','));
    await setSort(p, 'listenpct');
    const s2 = await snap(p);
    ok('B2 置顶的卷在听成数下仍排最前', s2.ids[0] === 'c' && s2.ids.join(',') === 'c,d,a,b', s2.ids.join(','));

    /* 筛选只留「想读」之外的卷时：四卷都带 want，改用自动「在读」筛 */
    await p.click('[data-action="set-shelf-filter"][data-val="auto:reading"]');
    await p.waitForTimeout(180);
    const s3 = await snap(p);
    ok('B3 筛选仍按成数顺序排', s3.ids.join(',') === 'd,a,b', s3.ids.join(','));

    await p.click('[data-action="set-shelf-filter"][data-val="all"]');
    await p.waitForTimeout(180);
    await p.fill('#shelfSearch', '乙');
    await p.waitForTimeout(180);
    const s4 = await snap(p);
    ok('B4 搜索只藏卡片不裁排序，四卷仍在 DOM', s4.ids.length === 4, s4.ids.join(','));
    ok('B5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 版式：360 窄屏 / 夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360, height: 780 });
    await setSort(p, 'listenpct');
    await p.mouse.move(0, 0);
    await p.waitForTimeout(260);
    const box = await p.evaluate(() => {
      const row = document.querySelector('.shelf-sorts');
      const hint = document.querySelector('.shelf-drag-hint');
      const r = row.getBoundingClientRect(), h = hint.getBoundingClientRect();
      return {
        scroll: row.scrollWidth - row.clientWidth,
        mask: row.classList.contains('is-scrollable'),
        rowRight: r.right, hintRight: h.right, vw: innerWidth,
        hintTop: h.top, cardsTop: document.querySelector('[data-shelf-card]').getBoundingClientRect().top,
        activeVisible: (() => { const el = document.querySelector('.shelf-sorts .chip.active');
          const a = el.getBoundingClientRect(), r = row.getBoundingClientRect();
          return a.left >= r.left - 1 && a.right <= r.right + 1; })()
      };
    });
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v230_360.png'), fullPage: false });
    ok('C1 360 窄屏排序条可横滑且有渐隐提示', box.scroll > 2 && box.mask, JSON.stringify(box));
    ok('C2 提示行不横向溢出，选中的 chip 可见', box.hintRight <= box.vw && box.activeVisible, JSON.stringify(box));
    ok('C3 提示行在卡片上方', box.hintTop < box.cardsTop, JSON.stringify(box));
    ok('C4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { theme: 'night' });
    await setSort(p, 'readpct');
    await p.mouse.move(0, 0);
    await p.waitForTimeout(260);
    const active = await p.evaluate(() => {
      const el = document.querySelector('.shelf-sorts .chip.active');
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, color: cs.color, text: el.textContent.trim() };
    });
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v230_night.png'), fullPage: false });
    ok('D1 夜墨高亮 chip 与文字对比正常', active.text === '读成数' && active.bg !== active.color, JSON.stringify(active));
    ok('D2 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n书架按成数排序专项：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) process.exit(1);
})();
