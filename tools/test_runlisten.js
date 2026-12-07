/* 墨卷 · 点「连卷听记」的一行，接着听那一程的末卷
   覆盖：末卷在架上时行是按钮、点了开听卷并从上次听到的那句接、
   末卷已不在架上就点不动、老备份没有 id 也点不动、
   id 表与书名单对不上时宁可整条 id 不收、夜墨下可点的行看得出能点。 */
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
      }, 300);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 只注册 lA / lB 时，丙卷就等于「已不在架上」 */
function seedSource(arg) {
  const withC = !(arg && arg.withoutC);
  const list = [
    { id: 'lA', sourceId: 'wn:rl2', title: '甲卷', author: '无名氏', category: '古籍', online: true,
      chapters: [{ no: 1, title: '甲卷第一章' }] },
    { id: 'lB', sourceId: 'wn:rl2', title: '乙卷', author: '无名氏', category: '古籍', online: true,
      chapters: [{ no: 1, title: '乙卷第一章' }] }
  ];
  if (withC) {
    list.push({ id: 'lC', sourceId: 'wn:rl2', title: '丙卷', author: '无名氏', category: '古籍', online: true,
      chapters: [{ no: 1, title: '丙卷第一章' }, { no: 2, title: '丙卷第二章' }] });
  }
  window.MJ.sources.register({
    id: 'wn:rl2', name: '听记点行测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list,
    getChapterSync: (id, no) => [
      id + '第' + no + '章第1句。', id + '第' + no + '章第2句。', id + '第' + no + '章第3句。'
    ],
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: o.shelf || ['lA', 'lB', 'lC'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    annotations: {},
    listenScope: 'book'
  };
  if (o.runs) st.listenRuns = o.runs;
  if (o.pos) st.listenPos = o.pos;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const RUN_OK = () => ({ at: Date.now() - 3600000, n: 3, names: ['甲卷', '乙卷', '丙卷'], ids: ['lA', 'lB', 'lC'] });

const openMe = async (browser, arg, errs) => {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(320);
  await p.evaluate(seedSource, arg || {});
  await p.waitForTimeout(320);
  /* 书源注进去再走一趟墨斋，书才认得 */
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(300);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(500);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
  const sec = Array.from(document.querySelectorAll('.section'))
    .find((s) => /连卷听记/.test((s.querySelector('.section-title') || {}).textContent || ''));
  if (!sec) return { rows: [], note: '', runs: st.listenRuns || null };
  const rows = Array.from(sec.querySelectorAll('.run-item')).map((r) => {
    const cs = getComputedStyle(r);
    const b = r.getBoundingClientRect();
    return {
      tag: r.tagName,
      act: r.dataset.action || '',
      val: r.dataset.val || '',
      title: r.getAttribute('title') || '',
      actCls: r.classList.contains('is-act'),
      cursor: cs.cursor,
      w: Math.round(b.width), h: Math.round(b.height)
    };
  });
  return {
    rows,
    note: (sec.querySelector('.fin-note') || {}).textContent || '',
    runs: st.listenRuns || null
  };
});

const listenState = (p) => p.evaluate(() => {
  const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
  const root = document.querySelector('#listenRoot');
  return {
    open: !!root && !root.hidden,
    book: (document.querySelector('.listen-book') || {}).textContent || '',
    chapter: (document.querySelector('#listenChapter') || {}).textContent || '',
    spoke: (window.__tts && window.__tts.__spoke) || [],
    pos: (st.listenPos || {}).lC || null,
    lastRead: st.lastRead || ''
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 末卷在架上：这一行点得动，点了接着听');
  const p = await openMe(browser, {
    runs: [RUN_OK()],
    /* sentIndex 是「念到第几句」，sents[0] 是章名，正文第一句在下标 1：
       记 2 才是「念完第 1 句、停在第 2 句」 */
    pos: { lC: { ch: 2, sentIndex: 2, char: 0 } },
    lastRead: 'lA'
  }, errs);
  const a = await snap(p);
  ok('A1 行是按钮', a.rows.length === 1 && a.rows[0].tag === 'BUTTON', a.rows.map((r) => r.tag).join(','));
  ok('A2 动作是 run-listen，值是末卷 id', a.rows[0].act === 'run-listen' && a.rows[0].val === 'lC',
    a.rows[0].act + ' / ' + a.rows[0].val);
  ok('A3 点得动的行有 is-act、鼠标是手型', a.rows[0].actCls && a.rows[0].cursor === 'pointer',
    a.rows[0].actCls + ' / ' + a.rows[0].cursor);
  ok('A4 提示写清点开听哪一卷', /接着听《丙卷》/.test(a.rows[0].title), a.rows[0].title);
  ok('A5 说明里有「点一行」那句', /点一行接着听那一程的末卷/.test(a.note), a.note);
  ok('A6 备份里记下了三卷的 id',
    Array.isArray(a.runs[0].ids) && a.runs[0].ids.join('|') === 'lA|lB|lC', JSON.stringify(a.runs[0]));

  await p.evaluate(() => { const b = document.querySelector('.run-item.is-act'); if (b) b.click(); });
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(420);
  const b = await listenState(p);
  ok('B1 点了就开听卷', b.open, String(b.open));
  ok('B2 开的是那一程的末卷（丙卷）', /丙卷/.test(b.book), b.book);
  ok('B3 停在刚才那一章（第二章）', /丙卷第二章/.test(b.chapter), b.chapter);
  ok('B4 从上次听到的那一句接（第 2 章第 2 句，不是从章首起）',
    (b.spoke[0] || '') === 'lC第2章第2句。', b.spoke[0]);
  ok('B5 那一卷的听位没被抹', b.pos && b.pos.ch === 2, JSON.stringify(b.pos));
  ok('B6 书架的「接着读」跟着换成末卷', b.lastRead === 'lC', b.lastRead);

  console.log('\n[二] 末卷已经不在架上：只当一行账，点不动');
  const p2 = await openMe(browser, { runs: [RUN_OK()], withoutC: true, shelf: ['lA', 'lB'] }, errs);
  const c = await snap(p2);
  ok('C1 行退成 div（不是按钮）', c.rows.length === 1 && c.rows[0].tag === 'DIV', c.rows.map((r) => r.tag).join(','));
  ok('C2 没有动作', !c.rows[0].act, c.rows[0].act);
  ok('C3 鼠标不是手型、没有 is-act', !c.rows[0].actCls && c.rows[0].cursor !== 'pointer',
    c.rows[0].actCls + ' / ' + c.rows[0].cursor);
  ok('C4 说明里不提「点一行」', !/点一行/.test(c.note), c.note);
  ok('C5 账还在（书没了，这一程仍记着）', /连卷念完 3 卷/.test(
    await p2.evaluate(() => (document.querySelector('.run-item .fin-txt b') || {}).textContent || '')), '');

  console.log('\n[三] 老备份没有 id：照旧只当账看');
  const p3 = await openMe(browser, {
    runs: [{ at: Date.now() - 7200000, n: 2, names: ['甲卷', '乙卷'] }]
  }, errs);
  const d = await snap(p3);
  ok('D1 行是 div', d.rows.length === 1 && d.rows[0].tag === 'DIV', d.rows.map((r) => r.tag).join(','));
  ok('D2 没有动作', !d.rows[0].act, d.rows[0].act);
  ok('D3 说明里不提「点一行」', !/点一行/.test(d.note), d.note);
  ok('D4 备份里也没长出 id 来', !d.runs[0].ids, JSON.stringify(d.runs[0]));

  console.log('\n[四] id 表与书名单对不上：整条 id 都不收');
  const p4 = await openMe(browser, {
    runs: [{ at: Date.now() - 600000, n: 2, names: ['甲卷', '乙卷'], ids: ['lA'] }]
  }, errs);
  const e = await snap(p4);
  ok('E1 备份里没有 ids（宁可不点，也别点错卷）', !e.runs[0].ids, JSON.stringify(e.runs[0]));
  ok('E2 行是 div', e.rows.length === 1 && e.rows[0].tag === 'DIV', e.rows.map((r) => r.tag).join(','));
  ok('E3 没有动作', !e.rows[0].act, e.rows[0].act);

  console.log('\n[五] 夜墨下可点的行看得出能点');
  const p5 = await openMe(browser, { runs: [RUN_OK()], theme: 'night' }, errs);
  await p5.waitForTimeout(200);
  const f = await snap(p5);
  ok('F1 夜墨下仍是按钮、仍是手型', f.rows[0].tag === 'BUTTON' && f.rows[0].cursor === 'pointer',
    f.rows[0].tag + ' / ' + f.rows[0].cursor);
  const look = await p5.evaluate(() => {
    const t = document.querySelector('.run-item.is-act .fin-txt b');
    const r = document.querySelector('.run-item.is-act');
    return t ? { color: getComputedStyle(t).color, w: Math.round(r.getBoundingClientRect().width) } : null;
  });
  ok('F2 夜墨下标题有颜色、行撑得开', look && /color|rgb|oklch/.test(look.color) && look.w > 200,
    JSON.stringify(look));

  ok('G1 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
