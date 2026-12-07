/* 墨卷 · 书肆首页「接着」里的听卷
   覆盖：只听不读的卷也摆进来、既读又听只摆一行、标题按成分说「接着读 / 接着听 / 接着」、
   听行写「听到第几章第几句」与那句摘录、点一行直接开听并从第 N 句接下去、
   没开口的/已竟的/不在架上的/脏听位都不收、听条用青竹与读条分开、窄屏。 */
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

/* 假语音：立刻 onend，别真等朗读。没有它 openListen 会判定「浏览器不支持」 */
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
      }, 60);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

const BOOKS = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'];

/* 正文得自己造、自己算长度：听位的 charIndex 是「整章第几个字」，
   坐标是（章标题 + 各段，段间一个换行），跟页面里同一套算法 */
const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，风过竹林叶响成一片。';
function partsOf(id, ch) {
  const out = ['第' + ch + '章'];
  for (let i = 0; i < 8; i += 1) out.push(paraOf(id, ch, i));
  return out;
}
/* 第 pi 段（正文段，0 起）在整章里的起点 */
function paraStart(id, ch, pi) {
  const ps = partsOf(id, ch);
  let pos = 0;
  for (let j = 0; j <= pi; j += 1) pos += ps[j].length + 1;
  return pos;
}

function seedSource(list) {
  /* 正文构造函数必须在这个函数里重新定义一遍：page.evaluate 只序列化函数体，
     Node 侧的 partsOf / paraOf 到页面里就是未定义——getChapterSync 的 try/catch
     会把 ReferenceError 吞成 null，症状是「听卷开不出来 / 摘录整段消失」 */
  const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，风过竹林叶响成一片。';
  const partsOf = (id, ch) => {
    const out = ['第' + ch + '章'];
    for (let i = 0; i < 8; i += 1) out.push(paraOf(id, ch, i));
    return out;
  };
  window.MJ.sources.register({
    id: 'wn:ln', name: '听位测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:ln', title: id.toUpperCase() + '卷', category: '试类甲',
      author: '试者' + (i + 1), online: true, seal: id.charAt(0).toUpperCase(),
      c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f', '#2f3a4a', '#43304a', '#3a4a3a'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a', '#1b2230', '#241a2a', '#1a2a1a'][i],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => partsOf(id, no).slice(1).map((t) => t),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || [], lastRead: '', progress: o.progress || {},
    listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    finished: o.finished || {}
  }));
}

const openStore = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(550);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(800);
};

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, BOOKS);
  await openStore(p);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const t = Array.from(document.querySelectorAll('.section-title'))
    .find((x) => /^接着/.test(x.textContent || ''));
  const sec = t ? t.closest('.section') : null;
  const titles = Array.from(document.querySelectorAll('.section-title')).map((x) => x.textContent);
  if (!sec) return { there: false, head: '', rows: [], titles };
  return {
    there: true,
    head: (t.textContent || '').replace(/\s+/g, ' ').trim(),
    titles,
    rows: Array.from(sec.querySelectorAll('.read-on-row')).map((el) => {
      const bar = el.querySelector('.ro-bar i');
      const go = el.querySelector('.ro-go');
      return {
        id: el.dataset.id,
        act: el.dataset.action,
        val: el.dataset.val || '',
        title: el.getAttribute('title') || '',
        name: (el.querySelector('.ro-name') || {}).textContent || '',
        meta: (el.querySelector('.ro-meta') || {}).textContent || '',
        ex: (el.querySelector('.ro-excerpt') || {}).textContent || '',
        go: (go || {}).textContent || '',
        goColor: go ? getComputedStyle(go).color : '',
        barPct: bar ? bar.style.width : '',
        barColor: bar ? getComputedStyle(bar).backgroundColor : '',
        over: el.scrollWidth - el.clientWidth
      };
    })
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = Date.now();
  const MIN = 60000, H = 3600000;

  /* 听位：n1 听到第 3 章第 4 句（在读第 4 段），n2 更早，n4 只在第一章第一句（没开口），
     n5 已竟，n7 整条是脏的 */
  /* sents[0] 是章标题自己那一句，所以「第 4 段」的句号是 5；
     听位的 sentIndex 与 charIndex 必须指向同一处，否则「接着听」和摘录会各说各话 */
  const LISTEN = {
    n1: { ch: 3, sentIndex: 4, charIndex: paraStart('n1', 3, 3) + 5, updated: now - 20 * MIN },
    n2: { ch: 7, sentIndex: 1, charIndex: paraStart('n2', 7, 1) + 2, updated: now - 2 * H },
    n4: { ch: 1, sentIndex: 0, charIndex: 0, updated: now - 3 * H },
    n5: { ch: 14, sentIndex: 5, charIndex: 300, updated: now - 4 * H },
    n6: { ch: 2, sentIndex: 2, charIndex: 120, updated: now - 5 * H },
    n7: { ch: 'abc', sentIndex: -5, charIndex: 'x', updated: -9 }
  };
  const PROGRESS = { n3: { ch: 5, pct: 0.3, updated: now - 30 * MIN } };
  const BASE = {
    shelf: ['n3', 'n1', 'n2', 'n4', 'n5', 'n7'],
    progress: PROGRESS,
    listenPos: LISTEN,
    finished: { n5: { at: now - 86400000, ch: 14 } }
  };

  console.log('\n[一] 只听不读的卷也摆进「接着」，与读过的按时间混排');
  const p = await newPage(browser, BASE, errs);
  const a = await snap(p);
  ok('A1 书肆首页有「接着」这一格', a.there, JSON.stringify(a.titles));
  ok('A2 标题按成分说「接着 · 3 卷」（一卷在读、两卷在听）', a.head === '接着 · 3 卷', a.head);
  ok('A3 只摆三行（没开口的、已竟的、脏位的都不算）', a.rows.length === 3,
    a.rows.map((r) => r.id).join(','));
  ok('A4 按各自上次的时间倒序：n1 20 分钟前 → n3 半小时前 → n2 两小时前',
    a.rows.map((r) => r.id).join(',') === 'n1,n3,n2', a.rows.map((r) => r.id).join(','));
  const n1 = a.rows.find((r) => r.id === 'n1') || {};
  const a3 = a.rows.find((r) => r.id === 'n3') || {};
  ok('A5 听行点下去走听卷（listen-resume），行尾说「接着听」',
    n1.act === 'listen-resume' && n1.go === '接着听', n1.act + ' / ' + n1.go);
  ok('A6 读行照旧走阅读器（continue-read），行尾说「接着读」',
    a3.act === 'continue-read' && a3.go === '接着读', a3.act + ' / ' + a3.go);
  /* 百分比改成整卷口径之后，「第几句」让位给「约几成」——章内位置改由 title 说
     （摘录本身也写着念到哪一段） */
  ok('A7 听行写「听到第 3 章 / 共 14 章 · 已听约 X%」（整卷口径）',
    /^听到第 3 章 \/ 共 14 章 · 已听约 \d+%$/.test(n1.meta), n1.meta);
  ok('A7b 「第 5 句」挪进 title（含章标题那一句）',
    /第 5 句/.test(n1.title), n1.title);
  ok('A8 听行给的是「听到」而不是「读到」',
    /^听到「/.test(n1.ex) && n1.ex.indexOf('读到') < 0, n1.ex);
  ok('A9 摘录正是念到的那一段（第 4 段）',
    n1.ex === '听到「' + paraOf('n1', 3, 3) + '」', n1.ex);
  ok('A10 听行递的章号是 3（否则接不上那一句）', n1.val === '3', n1.val);
  ok('A11 听条用青竹、读条用朱砂，两条路子分得开',
    n1.barColor && a3.barColor && n1.barColor !== a3.barColor,
    n1.barColor + ' vs ' + a3.barColor);
  ok('A12 听条的颜色跟「接着听」同色（同一个青竹）',
    n1.barColor === n1.goColor, n1.barColor + ' vs ' + n1.goColor);
  ok('A13 既读又听的卷只摆一行（n3 没有重复出现）',
    a.rows.filter((r) => r.id === 'n3').length === 1,
    a.rows.map((r) => r.id).join(','));

  console.log('\n[二] 没开口的、已竟的、不在架上的、脏听位都不收');
  ok('B1 只在第一章第一句的卷不算听过（n4 不出现）', a.rows.every((r) => r.id !== 'n4'),
    a.rows.map((r) => r.id).join(','));
  ok('B2 已经读完的卷不出现（n5 不出现）', a.rows.every((r) => r.id !== 'n5'),
    a.rows.map((r) => r.id).join(','));
  ok('B3 不在架上的卷不出现（n6 不出现）', a.rows.every((r) => r.id !== 'n6'),
    a.rows.map((r) => r.id).join(','));
  ok('B4 脏听位（ch:"abc"）也不出现（n7 不出现）', a.rows.every((r) => r.id !== 'n7'),
    a.rows.map((r) => r.id).join(','));
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')));
  ok('B5 脏听位在落盘前就被洗掉了（n7 不会写进状态）', !stored.listenPos.n7,
    JSON.stringify(Object.keys(stored.listenPos || {})));
  ok('B6 干净的那几条一条没丢（n1/n2/n4/n5/n6 都还在）',
    ['n1', 'n2', 'n4', 'n5', 'n6'].every((k) => stored.listenPos[k]),
    JSON.stringify(Object.keys(stored.listenPos || {})));
  ok('B7 洗过的值都是合法数字（章 ≥1、句 ≥0、字 ≥0）',
    Object.keys(stored.listenPos).every((k) => {
      const v = stored.listenPos[k];
      return typeof v.ch === 'number' && v.ch >= 1
        && typeof v.sentIndex === 'number' && v.sentIndex >= 0
        && typeof v.charIndex === 'number' && v.charIndex >= 0;
    }), JSON.stringify(stored.listenPos.n7 || {}));

  console.log('\n[三] 点一行直接开听，并从上次那一句接下去');
  await p.click('.read-on-row[data-id="n1"]');
  await p.waitForSelector('#listen', { timeout: 10000 });
  await p.waitForTimeout(400);
  const d = await p.evaluate(() => ({
    spoken: (window.__tts && window.__tts.__spoke) || [],
    toast: (document.querySelector('#toast') || {}).textContent || '',
    foot: (document.querySelector('#flipFoot') || {}).textContent || ''
  }));
  ok('D1 点听行开出了听卷（没有先落到阅读器里）', !!d, d.foot);
  ok('D2 头两句里就有第 4 段，不是从第一章第一句重念',
    (d.spoken[0] || '').indexOf('第 4 段') >= 0 || (d.spoken[1] || '').indexOf('第 4 段') >= 0,
    JSON.stringify(d.spoken.slice(0, 2)));
  ok('D3 说了「接着上次听到的地方」，没让人以为从章首重念',
    /接着上次听到的地方/.test(d.toast), d.toast);
  await p.context().close();

  console.log('\n[四] 只有听卷时标题说「接着听」');
  const p2 = await newPage(browser, {
    shelf: ['n1', 'n2'], progress: {}, listenPos: LISTEN, finished: {}
  }, errs);
  const c = await snap(p2);
  ok('C1 标题「接着听 · 2 卷」', c.head === '接着听 · 2 卷', c.head);
  ok('C2 两行都是听行', c.rows.every((r) => r.act === 'listen-resume'),
    c.rows.map((r) => r.act).join(','));
  await p2.context().close();

  console.log('\n[五] 全是读卷时标题照旧说「接着读」');
  const p3 = await newPage(browser, {
    shelf: ['n1', 'n2'], listenPos: {},
    progress: {
      n1: { ch: 4, pct: 0.2, updated: now - 1000, pi: 2, frac: 0 },
      n2: { ch: 6, pct: 0.5, updated: now - 2000, pi: 1, frac: 0 }
    }, finished: {}
  }, errs);
  const e = await snap(p3);
  ok('E1 标题「接着读 · 2 卷」', e.head === '接着读 · 2 卷', e.head);
  ok('E2 读行不写「听到」（没混进听的口径）',
    e.rows.every((r) => r.ex.indexOf('听到') < 0), e.rows.map((r) => r.ex).join(' | '));
  await p3.context().close();

  console.log('\n[六] 360 窄屏与夜墨：三行都不撑破');
  const p4 = await newPage(browser, Object.assign({}, BASE, { theme: 'night' }), errs, 360);
  const f = await snap(p4);
  ok('F1 三行都在', f.rows.length === 3, f.rows.length);
  ok('F2 没有一行横向溢出', f.rows.every((r) => r.over <= 1),
    f.rows.map((r) => r.id + ':' + r.over).join(','));
  ok('F3 听行的章号句没被挤成省略号以外的怪样（仍以「听到第」开口）',
    f.rows.filter((r) => r.act === 'listen-resume').every((r) => /^听到第 \d+ 章/.test(r.meta)),
    f.rows.map((r) => r.meta).join(' | '));
  await p4.context().close();

  console.log('\n[七] 页面无脚本错误');
  ok('G1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过，' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();
