/* 墨卷 · 书肆首页的「近期读竟」
   覆盖：整格出不出、标题卷数、倒序、最多四卷、相对时间（今天/昨天/N 天）、
   45 天以外的旧账不进、点卡开读竟卡、「看已竟」跳到墨斋并落到那一格、
   没有读竟就不摆这一格、坏日子与已下架的卷不炸、夜墨与窄屏。 */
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

/* 六卷：今天一卷、昨天一卷、6 天前、40 天前（还在 45 天内）、60 天前（出界）、坏日子一卷 */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const now = Date.now(), D = 86400000;
  /* 「今天这卷」用当天零点后一刻，不用 now - 1h：午夜后跑测试时，一小时前
     已经落在昨天，产品按日历日报「昨天读完」是对的，是旧断言跨不过零点。 */
  const todayAt = new Date(); todayAt.setHours(0, 0, 1, 0);
  const fin = {
    q1: { at: todayAt.getTime(), ch: 12 },
    q2: { at: now - D, ch: 9 },
    q3: { at: now - 6 * D, ch: 7 },
    q4: { at: now - 40 * D, ch: 5 },
    q5: { at: now - 60 * D, ch: 3 },
    q6: { at: -1, ch: 4 }
  };
  if (o.empty) { delete fin.q1; delete fin.q2; delete fin.q3; delete fin.q4; }
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    finished: o.empty ? {} : fin
  }));
}

function seedSource() {
  const L = [['q1', '山月记'], ['q2', '雪国'], ['q3', '边城'], ['q4', '庄子'], ['q5', '诗经'], ['q6', '论语']];
  window.MJ.sources.register({
    id: 'wn:rq', name: '近期测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => L.map(([id, t], i) => ({
      id, sourceId: 'wn:rq', title: t, author: '无名氏', category: '古籍', online: true,
      seal: t.charAt(0), c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f', '#2f3a4a', '#43304a'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a', '#1b2230', '#241a2a'][i],
      chapters: [{ no: 1, title: '第一章' }]
    })),
    getChapterSync: () => ['正文。'], getChapterNotes: () => []
  });
}

/* 书肆是默认首页：直接设 #/store 不会重渲染，所以从墨斋折回来 */
const openStore = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(500);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(700);
};

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await openStore(p);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const t = Array.from(document.querySelectorAll('.section-title'))
    .find((x) => /^近期读竟/.test(x.textContent || ''));
  const sec = t ? t.closest('.section') : null;
  if (!sec) return {
    there: false, head: '', cards: [],
    order: Array.from(document.querySelectorAll('.section-title')).map((x) => x.textContent)
  };
  return {
    there: true,
    head: t.textContent,
    more: (sec.querySelector('.section-more') || {}).textContent || '',
    order: Array.from(document.querySelectorAll('.section-title')).map((x) => x.textContent),
    cards: Array.from(sec.querySelectorAll('.fin-recent')).map((el) => ({
      name: (el.querySelector('.fin-recent-name') || {}).textContent || '',
      ago: (el.querySelector('.fin-recent-ago') || {}).textContent || '',
      mark: (el.querySelector('.fin-recent-mark') || {}).textContent || '',
      cover: !!el.querySelector('.cover'),
      w: Math.round(el.getBoundingClientRect().width),
      h: Math.round(el.getBoundingClientRect().height),
      act: el.dataset.action,
      val: el.dataset.val
    }))
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 摆出最近的几卷');
  const p = await newPage(browser, {}, errs);
  const a = await snap(p);
  ok('A1 书肆首页有「近期读竟」这一格', a.there, JSON.stringify(a));
  ok('A2 标题写着近期读了几卷：45 天内四卷（60 天前与坏日子不算）',
    a.head === '近期读竟 · 4 卷', a.head);
  ok('A3 排在「墨客荐卷」之前（刚读完的最该先看见）',
    a.order[0] === '近期读竟 · 4 卷' && a.order[1] === '墨客荐卷', a.order.join(' | '));
  ok('A4 最多摆四卷', a.cards.length === 4, a.cards.length);
  ok('A5 按读完的日子倒序：山月记 → 雪国 → 边城 → 庄子',
    a.cards.map((c) => c.name).join('') === '《山月记》《雪国》《边城》《庄子》',
    a.cards.map((c) => c.name).join(''));
  ok('A6 每张都有封面与一枚朱砂「竟」印',
    a.cards.every((c) => c.cover && c.mark === '竟'), JSON.stringify(a.cards.map((c) => c.mark)));

  console.log('\n[二] 相对时间：说「有多近」，不说「哪一天」');
  ok('B1 当天读完的写「今天读完」', a.cards[0].ago === '今天读完', a.cards[0].ago);
  ok('B2 前一天写「昨天读完」', a.cards[1].ago === '昨天读完', a.cards[1].ago);
  ok('B3 六天前写「6 天前读完」', a.cards[2].ago === '6 天前读完', a.cards[2].ago);
  ok('B4 四十天前收成「1 个月前读完」', a.cards[3].ago === '1 个月前读完', a.cards[3].ago);
  ok('B5 一律不带具体的年月日（那是墨斋的事）',
    a.cards.every((c) => /读完$/.test(c.ago) && !/\d{4} 年|\d+ 月 \d+ 日/.test(c.ago)),
    a.cards.map((c) => c.ago).join(' | '));

  console.log('\n[三] 点一张，重看那天的读竟卡');
  await p.click('.fin-recent');
  await p.waitForTimeout(500);
  const card = await p.evaluate(() => {
    const root = document.querySelector('#finishCard');
    const dlg = root ? root.querySelector('.sh-card') : null;
    return {
      open: !!dlg,
      label: dlg ? (dlg.getAttribute('aria-label') || '') : '',
      text: dlg ? dlg.textContent : ''
    };
  });
  ok('C1 读竟卡弹出来了', card.open, JSON.stringify(card).slice(0, 80));
  ok('C2 卡上写的是点中的那一卷（读屏名里报得出书名）', /《山月记》/.test(card.label), card.label);
  ok('C3 卡上仍留在书肆页（没被顶到别的页）',
    await p.evaluate(() => location.hash) === '#/store', await p.evaluate(() => location.hash));
  await p.evaluate(() => { const b = document.querySelector('[data-action="finish-close"]'); if (b) b.click(); });
  await p.waitForTimeout(300);

  console.log('\n[四] 「看已竟」跳到墨斋的已竟那一格');
  ok('D1 右上角有「看已竟」', /看已竟/.test(a.more), a.more);
  await p.click('.section-more[data-action="go-me-fin"]');
  await p.waitForTimeout(1200);
  const jump = await p.evaluate(() => {
    const t = Array.from(document.querySelectorAll('.section-title'))
      .find((x) => /^已竟/.test(x.textContent || ''));
    const r = t ? t.getBoundingClientRect() : null;
    return { hash: location.hash, found: !!t, top: r ? Math.round(r.top) : -999 };
  });
  ok('D2 落到墨斋页', jump.hash === '#/me', jump.hash);
  ok('D3 已竟那一格已经在视口里（不用自己滚）',
    jump.found && jump.top >= 0 && jump.top < 400, JSON.stringify(jump));

  console.log('\n[五] 没有读竟，就不摆这一格');
  const p2 = await newPage(browser, { empty: true }, errs);
  const b = await snap(p2);
  ok('E1 一卷都没读完时不出现「近期读竟」', !b.there, JSON.stringify(b.head));
  ok('E2 书肆其余各格照旧（没被这一格的空缺弄乱）',
    b.order[0] === '墨客荐卷' && b.order.indexOf('诸卷总览') > 0, b.order.join(' | '));

  console.log('\n[六] 夜墨与窄屏');
  const p3 = await newPage(browser, { theme: 'night' }, errs, 360);
  const c = await snap(p3);
  ok('F1 夜墨下照旧摆出来', c.there && c.cards.length === 4, c.cards.length);
  ok('F2 360px 下卡片不超出视口', c.cards.every((x) => x.w > 60 && x.w <= 360),
    c.cards.map((x) => x.w).join(' '));
  const ink = await p3.evaluate(() => {
    const el = document.querySelector('.fin-recent-ago');
    const mk = document.querySelector('.fin-recent-mark');
    return {
      ago: el ? getComputedStyle(el).color : '',
      mark: mk ? getComputedStyle(mk).backgroundColor : ''
    };
  });
  ok('F3 夜墨下「几日前」有颜色、印章有底色',
    /color|rgb|oklch/.test(ink.ago) && !/rgba\(0, 0, 0, 0\)/.test(ink.ago)
      && /color|rgb|oklch/.test(ink.mark) && !/rgba\(0, 0, 0, 0\)/.test(ink.mark),
    JSON.stringify(ink));

  ok('Z 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
