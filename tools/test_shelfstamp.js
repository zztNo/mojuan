/* 墨卷 · 书架上那枚「听」印
   覆盖：听过的卷才有印、印上写明听到第几章与日子、点印直接接着听（接着上次那一句）、
   点封面其它地方仍旧进阅读器、与朱砂「读竟」印并存且不打架、夜墨下仍看得见。 */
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

/* 假语音：每句 90ms 就 onend，验「接在哪一句」够用 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, __spoke: [],
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) {
      S.__spoke.push(u.text); S.speaking = false;
      setTimeout(() => {
        try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ }
        try { u.onend && u.onend(); } catch (e) { /* 忽略 */ }
      }, 90);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 诗经：听过第 2 章第 2 句；论语：没听过；庄子：听过第 1 章第 1 句（刚开口也算听过） */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const d = new Date(2026, 10, 20, 12, 0, 0).getTime();
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['q1', 'q2', 'q3'],
    settings: { pageMode: 'scroll', theme: (arg && arg.theme) || 'day', paper: 'xuan' },
    progress: { q1: { ch: 2, pct: 0.4, updated: d } },
    finished: { q1: { at: d, ch: 3 } },
    seconds: 600, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 1, days: 3, hist: [] },
    annotations: {}, listenScope: 'book',
    listenPos: {
      q1: { ch: 2, sentIndex: 2, charIndex: 0, updated: d },
      q3: { ch: 1, sentIndex: 0, charIndex: 0, updated: d }
    }
  }));
}

const registerSource = () => window.MJ.sources.register({
  id: 'wn:stamp', name: '听印测试源', online: true, enabled: true,
  metasSync: () => [
    { id: 'q1', sourceId: 'wn:stamp', title: '诗经', author: '佚名', online: true, words: '2.4万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] },
    { id: 'q2', sourceId: 'wn:stamp', title: '论语', author: '孔子', online: true, words: '1.1万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }] },
    { id: 'q3', sourceId: 'wn:stamp', title: '庄子', author: '庄周', online: true, words: '6.6万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }] }
  ],
  /* 章要够长：只三句的话，接上之后一眨眼就念到下一章，章名跟着变，验不到「从第几章起」 */
  getChapterSync: (id, no) => {
    const out = [];
    for (let i = 1; i <= 8; i += 1) out.push(id + '第' + no + '章第' + i + '句。');
    return out;
  },
  getChapterNotes: () => []
});

/* 空书架不画 .book-grid：先把书源注进去，再走一趟墨斋回书架，卷名与章目才认得 */
const openShelf = async (p) => {
  await p.waitForTimeout(320);
  await p.evaluate(registerSource);
  await p.waitForTimeout(320);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(280);
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForSelector('.book-grid', { timeout: 8000 });
  await p.waitForTimeout(360);
};

const cards = (p) => p.evaluate(() => Array.from(document.querySelectorAll('[data-shelf-card]')).map((el) => {
  const id = el.dataset.id || '';
  const stamp = el.querySelector('.listen-stamp');
  const r = stamp ? stamp.getBoundingClientRect() : null;
  const fin = el.querySelector('.finish-stamp');
  const cov = el.querySelector('.cover-wrap');
  const cr = cov ? cov.getBoundingClientRect() : null;
  return {
    id, has: !!stamp,
    text: stamp ? stamp.textContent : '',
    title: stamp ? stamp.getAttribute('title') : '',
    label: stamp ? stamp.getAttribute('aria-label') : '',
    val: stamp ? stamp.dataset.val : '',
    box: r && cr ? { x: Math.round(r.left - cr.left), y: Math.round(r.top - cr.top), w: Math.round(r.width), h: Math.round(r.height), cw: Math.round(cr.width) } : null,
    bg: stamp ? getComputedStyle(stamp).backgroundColor : '',
    fin: !!fin
  };
}));

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const mkPage = async (arg) => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await p.addInitScript(TTS_MOCK);
    await p.addInitScript(seed, arg || {});
    await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
    return p;
  };

  console.log('\n[一] 哪几卷有「听」印');
  const p = await mkPage({});
  await openShelf(p);
  const c = await cards(p);
  const byId = {};
  c.forEach((x) => { byId[x.id] = x; });
  ok('P1 听过第 2 章的诗经有印', byId.q1 && byId.q1.has, JSON.stringify(byId.q1));
  ok('P2 没听过的论语没有印', byId.q2 && byId.q2.has === false, JSON.stringify(byId.q2));
  ok('P3 只在第一章第一句停过的庄子也有印', byId.q3 && byId.q3.has, JSON.stringify(byId.q3));
  ok('P4 印上一个「听」字', byId.q1.text === '听', byId.q1.text);
  ok('P5 提示写明听到第几章', /听到第 2 章/.test(byId.q1.title), byId.q1.title);
  ok('P6 提示里还带着上次听的日子', /11 月 20 日/.test(byId.q1.title), byId.q1.title);
  ok('P7 读屏念得出书名与章号', /诗经/.test(byId.q1.label) && /第 2 章/.test(byId.q1.label), byId.q1.label);
  ok('P8 印上带着「从第几章起」的章号', String(byId.q1.val) === '2', byId.q1.val);
  ok('P9 诗经同时有朱砂「读竟」印：两枚并存', byId.q1.fin === true, String(byId.q1.fin));
  ok('P10 「听」印落在封面左上角，不压未读角标',
    byId.q1.box && byId.q1.box.x < 12 && byId.q1.box.y < 12 && byId.q1.box.w >= 16, JSON.stringify(byId.q1.box));

  console.log('\n[二] 点封面别处：仍旧进阅读器');
  await p.evaluate(() => {
    const el = document.querySelector('[data-shelf-card][data-id="q1"] .book-name');
    el.click();
  });
  await p.waitForTimeout(500);
  const toReader = await p.evaluate(() => ({
    hash: location.hash,
    listen: !!document.querySelector('#listen'),
    reader: !!document.querySelector('#readerBody')
  }));
  ok('P11 进的是阅读器，不是听卷', /#\/reader\/q1/.test(toReader.hash) && toReader.reader && !toReader.listen,
    JSON.stringify(toReader));

  console.log('\n[三] 点印：直接接着听上次那一句');
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(420);
  await p.evaluate(() => { document.querySelector('[data-shelf-card][data-id="q1"] .listen-stamp').click(); });
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(420);
  const lis = await p.evaluate(() => ({
    book: (document.querySelector('.listen-book') || {}).textContent || '',
    chapter: (document.querySelector('#listenChapter') || {}).textContent || '',
    spoken: (window.__tts && window.__tts.__spoke) || [],
    hash: location.hash
  }));
  ok('P12 听卷开在诗经', lis.book === '诗经', lis.book);
  ok('P13 从第 2 章起', lis.chapter === '二', lis.chapter);
  ok('P14 接着上次听到的那一句（第 2 句）', lis.spoken[0] === 'q1第2章第2句。', JSON.stringify(lis.spoken.slice(0, 2)));

  console.log('\n[四] 夜墨下照旧');
  const p2 = await mkPage({ theme: 'night' });
  await openShelf(p2);
  const c2 = await cards(p2);
  const n1 = c2.find((x) => x.id === 'q1');
  ok('P15 夜墨下印仍在', n1 && n1.has, JSON.stringify(n1));
  ok('P16 印是青竹色（不是透明/白色）', n1 && /rgb/.test(n1.bg) && n1.bg !== 'rgba(0, 0, 0, 0)', n1 && n1.bg);
  ok('P17 夜墨下也点得开（宽高都够）', n1 && n1.box && n1.box.w >= 16 && n1.box.h >= 16, JSON.stringify(n1 && n1.box));

  ok('P18 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
