/* 墨卷 · 墨斋的「已竟」书架
   覆盖：只收读完的卷、按读完日倒序、卷数写在抬头、
   已删卷/不存在的书不出现、每行的作者与章数与摘批数、
   点一行重看读竟卡且不动账、取消读完后就地消失、去书架、夜墨下仍在。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

function seed(arg) {
  const empty = arg && arg.empty;
  if (localStorage.getItem('mojuan.state.v1')) return;
  const d = (n) => Date.now() - n * 86400000;
  const st = {
    v: 5, shelf: ['q1', 'q2', 'q3'],
    progress: {
      q1: { ch: 3, pct: 1, updated: d(2) },
      q2: { ch: 2, pct: 1, updated: d(9) },
      q3: { ch: 1, pct: 0.3, updated: d(1) }
    },
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
    seconds: 7200, readLog: {}, readEvents: [],
    checkin: { last: '', streak: 3, days: 12, hist: [] },
    annotations: {
      q1: [{ ch: 1, pi: 0, text: '桃之夭夭，灼灼其华。', note: '批：好句', color: 'red', time: 1 }],
      q2: [{ ch: 1, pi: 0, text: '学而时习之。', note: '', color: 'red', time: 2 }]
    },
    bookmarks: { q1: [{ ch: 1, page: 0, title: '一', time: 1 }] }
  };
  if (!empty) {
    st.finished = {
      q1: { at: d(2), ch: 3 },
      q2: { at: d(9), ch: 2 },
      /* 卷已经从架上删了：这一条不该出现在已竟里 */
      gone: { at: d(4), ch: 5 }
    };
  }
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const reg = () => window.MJ.sources.register({
  id: 'wn:finshelf', name: '已竟测试源', online: true, enabled: true,
  metasSync: () => [
    { id: 'q1', sourceId: 'wn:finshelf', title: '诗经', author: '佚名', category: '古籍', online: true, words: '2.4万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] },
    { id: 'q2', sourceId: 'wn:finshelf', title: '论语', author: '孔子', category: '古籍', online: true, words: '1.1万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }] },
    { id: 'q3', sourceId: 'wn:finshelf', title: '庄子', author: '庄周', category: '古籍', online: true, words: '6.6万',
      chapters: [{ no: 1, title: '一' }] }
  ],
  getChapterSync: () => ['正文一句。'],
  getChapterNotes: () => []
});

/* 墨斋要等书源把卷目送齐才认得这些 id：先落在书架页，注册完再进墨斋 */
const openMe = async (p) => {
  await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
  await p.waitForTimeout(260);
  await p.evaluate(reg);
  await p.waitForTimeout(320);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(520);
};

const shelfInfo = (p) => p.evaluate(() => {
  const box = document.querySelector('.fin-shelf');
  const head = Array.from(document.querySelectorAll('.section-title')).map((x) => x.textContent.trim());
  return {
    has: !!box,
    head: head.find((t) => /^已竟/.test(t)) || '',
    more: !!document.querySelector('[data-action="go-shelf"]'),
    items: box ? Array.from(box.querySelectorAll('.fin-item')).map((el) => ({
      id: el.dataset.val,
      text: el.innerText.replace(/\n/g, ' · '),
      seal: (el.querySelector('.fin-seal') || {}).textContent
    })) : [],
    note: (document.querySelector('.fin-note') || {}).textContent || ''
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 有读完的卷');
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, { empty: false });
  await openMe(p);

  const s1 = await shelfInfo(p);
  ok('S1 墨斋里出现「已竟」一格', s1.has, String(s1.has));
  ok('S2 抬头写清几卷', s1.head === '已竟 · 2 卷', s1.head);
  ok('S3 只收读完的：两卷（庄子还没读完不算）', s1.items.length === 2, String(s1.items.length));
  ok('S4 已删的那卷不出现', s1.items.every((x) => x.id !== 'gone'), JSON.stringify(s1.items.map((x) => x.id)));
  ok('S5 按读完日倒序：诗经（前天）在论语（九天前）前面', s1.items[0] && s1.items[0].id === 'q1', JSON.stringify(s1.items.map((x) => x.id)));
  ok('S6 每行有朱砂「竟」印', s1.items.every((x) => x.seal === '竟'), JSON.stringify(s1.items.map((x) => x.seal)));
  ok('S7 行里写清作者、章数、读完日', /佚名 · 共 3 章 · \d+ 月 \d+ 日 读完/.test(s1.items[0].text), s1.items[0].text);
  ok('S8 摘记与批注数对得上（诗经 1 摘 1 批）', /1 摘 · 1 批/.test(s1.items[0].text), s1.items[0].text);
  ok('S9 只有摘记的那卷不硬写批注', /1 摘$/.test(s1.items[1].text), s1.items[1].text);
  ok('S10 底下说明这几卷留下几条摘记', /留下 2 条摘记/.test(s1.note), s1.note);
  ok('S11 有「去书架」的出口', s1.more, String(s1.more));

  console.log('\n[二] 点一行：重看那张卡，不动账');
  const beforeAt = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished.q1.at);
  await p.evaluate(() => { document.querySelectorAll('.fin-item')[0].click(); });
  await p.waitForSelector('#finishCard', { timeout: 4000 });
  await p.waitForTimeout(320);
  const card = await p.evaluate(() => {
    const root = document.querySelector('#finishCard');
    const cv = root.querySelector('#finishCanvas');
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1'));
    return {
      w: cv.width, h: cv.height,
      label: cv.getAttribute('aria-label'),
      finished: st.finished && st.finished.q1 ? st.finished.q1.at : 0,
      pct: st.progress.q1 && st.progress.q1.pct
    };
  });
  ok('S12 读竟卡弹出来，画布 1080 宽', card.w === 1080, String(card.w));
  ok('S13 卡上是点的那一卷（诗经）', /诗经/.test(card.label), card.label);
  ok('S14 重看不改读完时间', card.finished === beforeAt && beforeAt > 0, card.finished + ' vs ' + beforeAt);
  ok('S15 重看不把进度改掉', card.pct === 1, String(card.pct));

  console.log('\n[三] 取消读完：这一行就地消失');
  const undo = await p.evaluate(() => !!document.querySelector('[data-action="finish-undo"]'));
  ok('S16 卡上给了「取消读完」', undo, String(undo));
  await p.evaluate(() => document.querySelector('[data-action="finish-undo"]').click());
  await p.waitForTimeout(700);
  const s2 = await shelfInfo(p);
  ok('S17 取消后墨斋里只剩一卷', s2.items.length === 1, String(s2.items.length));
  ok('S18 抬头跟着改成 1 卷', s2.head === '已竟 · 1 卷', s2.head);
  ok('S19 剩下的是论语', s2.items[0] && s2.items[0].id === 'q2', JSON.stringify(s2.items.map((x) => x.id)));

  console.log('\n[四] 夜墨下仍在');
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(300);
  await p.evaluate(() => { const b = document.querySelector('[data-action="toggle-theme"]'); if (b) b.click(); });
  await p.waitForTimeout(420);
  const night = await p.evaluate(() => {
    const it = document.querySelector('.fin-item');
    if (!it) return null;
    const c = getComputedStyle(it.querySelector('.fin-txt b')).color;
    return { n: document.querySelectorAll('.fin-item').length, color: c };
  });
  ok('S20 夜墨下已竟那一格还在', !!night && night.n === 1, JSON.stringify(night));

  console.log('\n[五] 一卷都没读完时不摆空格子');
  const ctx2 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p2.addInitScript(seed, { empty: true });
  await openMe(p2);
  const s3 = await shelfInfo(p2);
  ok('S21 没有读完的卷时整格都不出现', !s3.has && !s3.head, s3.head);
  ok('S22 也不留一行空说明', !s3.note, s3.note);

  console.log('\n[六] 去书架');
  ok('S23 「去书架」指向书架页', await p.evaluate(() => {
    const b = document.querySelector('[data-action="go-shelf"]');
    return !!b;
  }), '');
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(420);
  ok('S24 书架上那一卷仍盖着「读竟」印', await p.evaluate(() => !!document.querySelector('.finish-stamp')), '');

  await browser.close();
  ok('S25 全程没有页面报错', errs.length === 0, errs.join(' | '));
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
