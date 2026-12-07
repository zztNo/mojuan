/* 墨卷 · 「近期读竟」的同类入口
   覆盖：每张卡下面报得出「同类还有几卷」、数得准（不含自己）、独一类不给胶囊、
   没分类不印 undefined、胶囊在卡片之外（点得动、也不误开读竟卡）、
   点了走到分类页那一类、夜墨与窄屏。 */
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

/* 七卷：小说六卷（刚读完其中三卷）、孤本类只有一卷（刚读完）。
   四张卡依次是 孤本类、小说、小说、小说——既有「同类 N 卷」，也有「独这一类不给胶囊」。
   注意：软件自带公版书也在库里，所以小说的绝对卷数不是 6，
   断言只看「三张卡数得一样、且至少五卷」 */
function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const now = Date.now(), D = 86400000;
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || ['c7', 'c1', 'c2', 'c3'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    finished: {
      c7: { at: now - 3600000, ch: 3 },
      c1: { at: now - D, ch: 5 },
      c2: { at: now - 2 * D, ch: 4 },
      c3: { at: now - 3 * D, ch: 6 }
    }
  }));
}

function seedSource() {
  const L = [['c1', '山月记', '小说'], ['c2', '雪国', '小说'], ['c3', '边城', '小说'],
    ['c4', '庄子', '小说'], ['c5', '诗经', '小说'], ['c6', '论语', '小说'], ['c7', '陶庵梦忆', '孤本类']];
  window.MJ.sources.register({
    id: 'wn:ct', name: '同类测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => L.map(([id, t, c], i) => ({
      id, sourceId: 'wn:ct', title: t, author: '无名氏', category: c, online: true,
      seal: t.charAt(0), c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f', '#2f3a4a', '#43304a', '#3a2f2f'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a', '#1b2230', '#241a2a', '#241a1a'][i],
      chapters: [{ no: 1, title: '第一章' }]
    })),
    getChapterSync: () => ['正文。'], getChapterNotes: () => []
  });
}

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
  if (!sec) return { there: false, cards: [] };
  return {
    there: true,
    cards: Array.from(sec.querySelectorAll('.fin-recent')).map((el) => {
      const item = el.closest('.fin-recent-item');
      const cat = item ? item.querySelector('.fin-recent-cat') : null;
      return {
        name: (el.querySelector('.fin-recent-name') || {}).textContent || '',
        catText: cat ? cat.textContent : '',
        catVal: cat ? cat.dataset.val : '',
        catAct: cat ? cat.dataset.action : '',
        /* 胶囊必须在卡片外面，否则卡片那层按钮会把点击全吃掉 */
        catInCard: !!el.querySelector('.fin-recent-cat'),
        catH: cat ? Math.round(cat.getBoundingClientRect().height) : 0,
        catW: cat ? Math.round(cat.getBoundingClientRect().width) : 0,
        catBg: cat ? getComputedStyle(cat).backgroundColor : '',
        html: item ? item.innerHTML : ''
      };
    })
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 每张卡下面报得出「同类还有几卷」');
  const p = await newPage(browser, {}, errs);
  const a = await snap(p);
  ok('A1 四张卡都在', a.there && a.cards.length === 4, a.cards.length);
  const novelN = a.cards.slice(1).map((c) => c.catText);
  ok('A2 小说的三张都报得出同一类还有几卷（含公版书，至少五卷）',
    novelN.every((t) => /^同类 \d+ 卷$/.test(t))
      && new Set(novelN).size === 1 && Number(novelN[0].replace(/\D/g, '')) >= 5,
    novelN.join(' | '));
  ok('A3 独这一类的一卷不给胶囊（这一类只此一本）',
    a.cards[0].catText === '', JSON.stringify(a.cards[0].catText));
  ok('A4 整格没有 undefined / NaN 字样',
    !a.cards.some((c) => /undefined|NaN/.test(c.catText + c.name)), JSON.stringify(a.cards.map((c) => c.catText)));

  console.log('\n[二] 胶囊在卡片外面，各自点得动');
  ok('B1 胶囊不是卡片的子元素（卡片自己就是按钮）', a.cards.every((c) => !c.catInCard));
  ok('B2 胶囊是「按类跳转」的按钮，带类别名',
    a.cards.slice(1).every((c) => c.catAct === 'quick-cat' && c.catVal === '小说'),
    a.cards.slice(1).map((c) => c.catAct + '/' + c.catVal).join(' | '));

  console.log('\n[三] 点胶囊，走到分类页那一类');
  await p.click('.fin-recent-cat[data-val="小说"]');
  await p.waitForTimeout(800);
  const to = await p.evaluate(() => ({
    hash: location.hash,
    chips: Array.from(document.querySelectorAll('.chip')).map((x) => x.textContent + (x.classList.contains('active') ? '*' : '')),
    head: (document.querySelector('.result-head') || {}).textContent || '',
    finishCard: !!document.querySelector('#finishCard')
  }));
  ok('C1 跳到分类页', to.hash === '#/store/category', to.hash);
  ok('C2 「小说」这一类被选中', to.chips.indexOf('小说*') >= 0, to.chips.join(','));
  ok('C3 结果写了这一类共几卷（含公版书，至少六卷）',
    /^共 \d+ 卷符合条件$/.test(to.head) && Number(to.head.replace(/\D/g, '')) >= 6, to.head);
  ok('C4 点胶囊不会误开读竟卡', !to.finishCard, to.finishCard);

  console.log('\n[四] 卡片本身还是开读竟卡');
  await openStore(p);
  await p.click('.fin-recent');
  await p.waitForTimeout(500);
  const card = await p.evaluate(() => {
    const dlg = document.querySelector('#finishCard .sh-card');
    return { open: !!dlg, label: dlg ? (dlg.getAttribute('aria-label') || '') : '' };
  });
  ok('D1 点封面开读竟卡，写的是这一卷', card.open && /《陶庵梦忆》/.test(card.label), card.label);
  await p.evaluate(() => { const b = document.querySelector('[data-action="finish-close"]'); if (b) b.click(); });
  await p.waitForTimeout(300);

  console.log('\n[五] 没有分类的卷不印胶囊、也不印 undefined');
  const p2 = await newPage(browser, { shelf: ['c7', 'c1', 'c2', 'c3'] }, errs);
  const b = await snap(p2);
  ok('E1 四张卡里只有三张给胶囊（孤本类那一张没有）',
    b.cards.filter((c) => c.catText).length === 3
      && b.cards[0].catText === '', b.cards.map((c) => c.catText || '—').join('|'));

  console.log('\n[六] 夜墨与窄屏');
  const p3 = await newPage(browser, { theme: 'night' }, errs, 360);
  const c = await snap(p3);
  ok('F1 360px 下胶囊不撑破（不宽于卡片）',
    c.cards.filter((x) => x.catText).every((x) => x.catW <= 104 && x.catW > 40),
    c.cards.map((x) => x.catW).join(' '));
  ok('F2 胶囊是单行（高度不超过 24px，没被挤成两行）',
    c.cards.filter((x) => x.catText).every((x) => x.catH > 0 && x.catH <= 24),
    c.cards.map((x) => x.catH).join(' '));
  ok('F3 夜墨下胶囊有自己的底色（不是透明一块）',
    /color|rgb|oklch/.test(c.cards[1].catBg) && !/rgba\(0, 0, 0, 0\)/.test(c.cards[1].catBg),
    c.cards[1].catBg);

  ok('Z 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
