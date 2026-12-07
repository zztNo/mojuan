/* 墨卷 · 墨斋的「连卷听记」
   覆盖：连卷念到底后在墨斋记一笔（哪天、几卷、哪些卷）、只念一卷不记、
   同一程不重复记、坏数据被挡在门外、表涨到 20 条只留最近的、夜墨下看得见。 */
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

/* 假语音：每句 80ms 就 onend，几秒念完三卷；先给 onboundary，免被当成「没有中文语音」 */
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
      }, 80);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:ll', name: '听记测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'lA', sourceId: 'wn:ll', title: '甲卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '甲卷第一章' }] },
      { id: 'lB', sourceId: 'wn:ll', title: '乙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '乙卷第一章' }] },
      { id: 'lC', sourceId: 'wn:ll', title: '丙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '丙卷第一章' }] }
    ],
    getChapterSync: (id, no) => [
      id + '第' + no + '章第1句。', id + '第' + no + '章第2句。', id + '第' + no + '章第3句。'
    ],
    getChapterNotes: () => []
  });
}

/* 种子：shelf / theme / runs 都从参数递进来（闭包变量不会跟着函数序列化） */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: o.shelf || ['lA', 'lB', 'lC'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    annotations: {},
    listenScope: 'series'
  };
  if (o.runs) st.listenRuns = o.runs;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const newPage = async (browser, arg, errs) => {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate((id) => { location.hash = '#/reader/' + id + '/1'; }, (arg && arg.shelf && arg.shelf[0]) || 'lA');
  await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 10000 });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(120);
  return p;
};

/* 去墨斋看那一格 */
const gotMe = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(700);
};

const snap = (p) => p.evaluate(() => {
  const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
  const sec = Array.from(document.querySelectorAll('.section'))
    .find((s) => (s.querySelector('.section-title') || {}).textContent
      && /连卷听记/.test(s.querySelector('.section-title').textContent));
  const rows = sec ? Array.from(sec.querySelectorAll('.run-item')).map((r) => {
    const b = r.getBoundingClientRect();
    return {
      /* b 里还挂着「几章 · 多久」的淡字，取第一个文本节点才是主文案 */
      title: ((r.querySelector('.fin-txt b') || {}).firstChild || {}).textContent || '',
      names: (r.querySelector('.fin-txt small') || {}).textContent || '',
      meta: (r.querySelector('.fin-meta') || {}).textContent || '',
      cost: (r.querySelector('.run-cost') || {}).textContent || '',
      seal: (r.querySelector('.fin-seal') || {}).textContent || '',
      sealColor: r.querySelector('.fin-seal') ? getComputedStyle(r.querySelector('.fin-seal')).backgroundColor : '',
      w: Math.round(b.width), h: Math.round(b.height)
    };
  }) : [];
  return {
    head: sec ? (sec.querySelector('.section-title') || {}).textContent : '',
    /* 格头右侧的总账：卷数 + 时长 */
    sum: sec ? ((sec.querySelector('.run-sum') || {}).textContent || '') : '',
    sumTip: sec ? ((sec.querySelector('.run-sum') || {}).title || '') : '',
    note: sec ? (sec.querySelector('.fin-note') || {}).textContent || '' : '',
    rows,
    runs: st.listenRuns || null,
    finishedSection: !!document.querySelector('.fin-shelf')
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 连卷念到底，墨斋记一笔');
  const p = await newPage(browser, {}, errs);
  await p.waitForSelector('#listenTrail', { timeout: 20000 });
  await p.waitForTimeout(260);
  await gotMe(p);
  const a = await snap(p);
  ok('A1 墨斋多出「连卷听记 · 1 程」', a.head === '连卷听记 · 1 程', a.head || '(没有这一格)');
  ok('A2 记了一行：连卷念完 3 卷', a.rows.length === 1 && a.rows[0].title === '连卷念完 3 卷',
    JSON.stringify(a.rows.map((r) => r.title)));
  ok('A3 行里写着走过哪几卷、按接过顺序',
    /《甲卷》/.test(a.rows[0].names) && /《乙卷》/.test(a.rows[0].names) && /《丙卷》/.test(a.rows[0].names)
      && a.rows[0].names.indexOf('《甲卷》') < a.rows[0].names.indexOf('《乙卷》')
      && a.rows[0].names.indexOf('《乙卷》') < a.rows[0].names.indexOf('《丙卷》'),
    a.rows[0] && a.rows[0].names);
  ok('A4 右边写着这一程结束的日子（M 月 D 日）', /\d+ 月 \d+ 日/.test(a.rows[0].meta), a.rows[0].meta);
  ok('A5 左边一枚青竹「听」印', a.rows[0].seal === '听' && /color|rgb|oklch/.test(a.rows[0].sealColor || ''),
    a.rows[0].seal + ' / ' + a.rows[0].sealColor);
  ok('A6 这一行有宽有高（不是空壳）', a.rows[0].w > 200 && a.rows[0].h >= 28, a.rows[0].w + '×' + a.rows[0].h);
  ok('A7 账记进了备份：一条 3 卷的程',
    Array.isArray(a.runs) && a.runs.length === 1 && a.runs[0].n === 3
      && a.runs[0].names.join('|') === '甲卷|乙卷|丙卷',
    JSON.stringify(a.runs));
  ok('A7b 连卷走过的卷 id 也记下了（点那一行要靠它认卷）',
    Array.isArray(a.runs[0].ids) && a.runs[0].ids.join('|') === 'lA|lB|lC', JSON.stringify(a.runs[0].ids));
  ok('A8 底部说明写着连卷才算一程', /连卷念到架上最后一卷时记一笔/.test(a.note) && /单卷念完不记/.test(a.note),
    a.note);
  ok('A9 三卷各一章，账上记着念完 3 章', a.runs[0].ch === 3, String(a.runs[0].ch));
  ok('A10 行里也写出念了几章', /3 章/.test(a.rows[0].cost), a.rows[0].cost);

  console.log('\n[二] 同一程不重复记');
  /* 收尾后播放已停，再点播放会从当前句接着念到章末，又撞一次收尾 —— 名字一样、时间挨着，应作一次 */
  await p.evaluate(() => { location.hash = '#/reader/lC/1'; });
  await p.waitForTimeout(500);
  await p.evaluate(() => { const b = document.querySelector('#listenPlay'); if (b) b.click(); });
  await p.waitForTimeout(1400);
  await gotMe(p);
  const b = await snap(p);
  ok('B1 仍是 1 程、1 行', b.rows.length === 1 && (b.runs || []).length === 1 && b.head === '连卷听记 · 1 程',
    (b.runs || []).length + ' 条 / ' + b.rows.length + ' 行 / ' + b.head);

  console.log('\n[三] 只念完一卷：不记');
  const p2 = await newPage(browser, { shelf: ['lA'] }, errs);
  await p2.waitForFunction(() => {
    const t = (document.querySelector('#toast') || {}).textContent || '';
    return /架上已经没有下一卷/.test(t);
  }, null, { timeout: 20000 });
  await p2.waitForTimeout(200);
  await gotMe(p2);
  const c = await snap(p2);
  ok('C1 墨斋没有「连卷听记」这一格', !c.head, c.head || '(无)');
  ok('C2 备份里也没落账', !c.runs || c.runs.length === 0, JSON.stringify(c.runs));

  console.log('\n[四] 坏数据挡在门外');
  const bad = [
    { at: Date.now() - 3600000, n: 3, names: ['甲卷', '乙卷', '丙卷'] },   // 好：该留
    { at: 'not-a-date', n: 2, names: ['甲卷', '乙卷'] },                  // 坏日子
    { at: Date.now(), n: 9, names: ['只有一卷'] },                        // 名字只一个
    { at: Date.now(), n: 2, names: [1, 2, null] },                        // 名字不是字符串
    null,                                                                 // 空条目
    { at: Date.now(), n: 2 }                                              // 没名字
  ];
  const p3 = await newPage(browser, { runs: bad }, errs);
  await p3.waitForSelector('#listen', { timeout: 8000 });
  await gotMe(p3);
  const d = await snap(p3);
  ok('D1 只有那条好的留下来', (d.runs || []).length === 1 && d.runs[0].n === 3, JSON.stringify(d.runs));
  ok('D2 卷数按真名字算，不认外面的 n', d.runs[0].n === d.runs[0].names.length, JSON.stringify(d.runs[0]));
  ok('D3 页面上也只有一行', d.rows.length === 1, String(d.rows.length));

  console.log('\n[五] 表涨到 20 条只留最近的');
  const many = [];
  for (let i = 0; i < 25; i += 1) {
    many.push({ at: Date.now() - i * 86400000, n: 2, names: ['卷一' + i, '卷二' + i] });
  }
  const p4 = await newPage(browser, { runs: many }, errs);
  await p4.waitForSelector('#listen', { timeout: 8000 });
  await gotMe(p4);
  const e = await snap(p4);
  ok('E1 只留 20 条', (e.runs || []).length === 20, String((e.runs || []).length));
  ok('E2 留的是最近的 20 条（第 0 条在最前，第 20 条被切掉）',
    /卷一0\b/.test(e.runs[0].names[0]) && !(e.runs.some((r) => r.names[0] === '卷一20')),
    e.runs[0].names.join('|') + ' … ' + e.runs[19].names.join('|'));
  ok('E3 抬头写「连卷听记 · 20 程」', e.head === '连卷听记 · 20 程', e.head);
  ok('E4 页面上也是 20 行', e.rows.length === 20, String(e.rows.length));

  console.log('\n[六] 时长写法');
  const cost = [
    { at: Date.now() - 600000, n: 2, names: ['甲卷', '乙卷'], ch: 24, sec: 4620 },   // 1 小时 17 分
    { at: Date.now() - 7200000, n: 2, names: ['甲卷', '乙卷'], ch: 5, sec: 45 },     // 不到 1 分钟
    { at: Date.now() - 9000000, n: 2, names: ['甲卷', '乙卷'], ch: 2, sec: 120 },    // 2 分钟
    { at: Date.now() - 20000000, n: 2, names: ['甲卷', '乙卷'], ch: 3, sec: 3600 },  // 整 1 小时
    { at: Date.now() - 30000000, n: 2, names: ['甲卷', '乙卷'], ch: 0, sec: 0 },     // 都没有
    { at: Date.now() - 40000000, n: 2, names: ['甲卷', '乙卷'], ch: -3, sec: -9 }    // 坏值
  ];
  const p6 = await newPage(browser, { runs: cost }, errs);
  await p6.waitForSelector('#listen', { timeout: 8000 });
  await gotMe(p6);
  const g = await snap(p6);
  const sub = g.rows.map((r) => r.cost);
  ok('F1 一小时以上写成「H 小时 M 分」', /24 章 · 约 1 小时 17 分/.test(sub[0]), sub[0]);
  ok('F2 不到一分钟就直说，不加「约」', /5 章 · 不到 1 分钟/.test(sub[1]), sub[1]);
  ok('F3 不满一小时写成分钟', /2 章 · 约 2 分钟/.test(sub[2]), sub[2]);
  ok('F4 整点不写「0 分」', /3 章 · 约 1 小时$/.test(sub[3]), sub[3]);
  ok('F5 没有章数时长就什么都不写', sub[4] === '', JSON.stringify(sub[4]));
  ok('F6 坏值被挡掉，也什么都不写', sub[5] === '', JSON.stringify(sub[5]));
  ok('F7 坏值也没写进备份', !g.runs.some((r) => r.ch < 0 || r.sec < 0), JSON.stringify(g.runs.map((r) => [r.ch, r.sec])));

  console.log('\n[七] 夜墨下看得见');
  const p5 = await newPage(browser, { theme: 'night' }, errs);
  await p5.waitForSelector('#listenTrail', { timeout: 20000 });
  await p5.waitForTimeout(200);
  await gotMe(p5);
  const f = await snap(p5);
  ok('F1 夜墨下也记了这一笔', f.rows.length === 1 && /连卷念完 3 卷/.test(f.rows[0].title), f.rows[0] && f.rows[0].title);
  const look = await p5.evaluate(() => {
    const sec = Array.from(document.querySelectorAll('.section'))
      .find((s) => /连卷听记/.test((s.querySelector('.section-title') || {}).textContent || ''));
    if (!sec) return null;
    const t = sec.querySelector('.fin-txt b');
    return { color: getComputedStyle(t).color, size: parseFloat(getComputedStyle(t).fontSize) };
  });
  ok('F2 夜墨下字有颜色、不是透明', look && /color|rgb|oklch/.test(look.color) && look.size >= 12,
    JSON.stringify(look));

  ok('G1 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
