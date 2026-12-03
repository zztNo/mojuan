/* 墨卷 · 按卷记字号行距
   覆盖：默认关着时改的是全局、开关打开后只记这一卷、换卷各用各的、
   行距同理、面板上写明「只记这一卷」、墨斋里改的仍是默认、
   上限 40 卷、脏值（字号 99、行距 0）挡在门外。 */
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
  const perBook = !!(arg && arg.perBook);
  if (localStorage.getItem('mojuan.state.v1')) return;
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['btA', 'btB'],
    progress: { btA: { ch: 1, pct: 0.2, updated: Date.now() }, btB: { ch: 1, pct: 0.1, updated: Date.now() } },
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, fsPerBook: perBook, fsByBook: {} },
    checkin: { last: '', streak: 0, days: 1, hist: [] }
  }));
}

const reg = () => window.MJ.sources.register({
  id: 'wn:bt', name: '字号测试源', online: true, enabled: true,
  metasSync: () => [
    { id: 'btA', sourceId: 'wn:bt', title: '诗经', author: '佚名', category: '古籍', online: true, words: '2.4万',
      chapters: [{ no: 1, title: '关雎' }, { no: 2, title: '葛覃' }] },
    { id: 'btB', sourceId: 'wn:bt', title: '论语', author: '孔子', category: '古籍', online: true, words: '1.1万',
      chapters: [{ no: 1, title: '学而' }, { no: 2, title: '为政' }] }
  ],
  getChapterSync: () => ['关关雎鸠，在河之洲。窈窕淑女，君子好逑。', '参差荇菜，左右流之。'],
  getChapterNotes: () => []
});

const open = async (p, id) => {
  await p.evaluate(reg);
  await p.waitForTimeout(220);
  await p.evaluate((x) => { location.hash = '#/reader/' + x + '/1'; }, id);
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.waitForTimeout(300);
};

/* 正文实际的字号与行距：读计算样式，才是用户眼睛看到的那个数 */
const typeOf = (p) => p.evaluate(() => {
  const el = document.querySelector('#readerPaper p');
  const cs = el ? getComputedStyle(el) : null;
  return cs ? { fs: Math.round(parseFloat(cs.fontSize) * 10) / 10, lh: Math.round(parseFloat(cs.lineHeight) / parseFloat(cs.fontSize) * 100) / 100 } : null;
});

const openPanel = async (p) => {
  await p.evaluate(() => {
    const b = document.querySelector('[data-action="reader-settings"]');
    if (b) b.click();
  });
  await p.waitForSelector('#readerPanel .rs-row', { timeout: 4000 });
  await p.waitForTimeout(240);
};

const pick = async (p, action, val) => {
  await p.evaluate(([a, v]) => {
    const el = document.querySelector('#readerPanel [data-action="' + a + '"][data-val="' + v + '"]');
    if (el) el.click();
  }, [action, val]);
  await p.waitForTimeout(320);
};

const closePanel = async (p) => {
  await p.evaluate(() => {
    const m = document.querySelector('#readerMask');
    const pa = document.querySelector('#readerPanel');
    if (m) m.hidden = true;
    if (pa) pa.hidden = true;
  });
  await p.waitForTimeout(160);
};

const S = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings);

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 开关关着：改的是全局');
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, { perBook: false });
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(300);

  ok('B1 默认关着按卷记', (await S(p)).fsPerBook === false, '');
  await open(p, 'btA');
  const t1 = await typeOf(p);
  ok('B2 开卷用默认字号 19、行距 2', t1.fs === 19 && t1.lh === 2, JSON.stringify(t1));
  await openPanel(p);
  ok('B3 关着时面板不写「只记这一卷」', !/按卷记/.test(await p.evaluate(() => (document.querySelector('#readerPanel .reader-settings') || {}).innerText || '')), '');
  await pick(p, 'set-font', '21');
  const t2 = await typeOf(p);
  ok('B4 关着时字号立即变 21', t2.fs === 21, JSON.stringify(t2));
  ok('B5 关着时写进全局默认', (await S(p)).fs === 21, String((await S(p)).fs));
  await closePanel(p);

  console.log('\n[二] 打开开关：只记这一卷');
  /* 先翻一章：读过的书才有 lastRead，墨斋里开开关才知道「正在读哪一卷」 */
  await p.evaluate(() => { const b = document.querySelector('[data-action="reader-next"]'); if (b) b.click(); });
  await p.waitForTimeout(420);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(360);
  await p.evaluate(() => { const b = document.querySelector('[data-action="toggle-type-book"]'); if (b) b.click(); });
  await p.waitForTimeout(360);
  const s2 = await S(p);
  ok('B6 开关打开并落盘', s2.fsPerBook === true, String(s2.fsPerBook));
  ok('B7 打开时把当前卷的现状记下来', !!(s2.fsByBook && s2.fsByBook.btA), JSON.stringify(s2.fsByBook));
  const meTxt = await p.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('.setting-row'));
    const row = rows.find((r) => /按卷记字号行距/.test(r.textContent));
    return row ? row.innerText.replace(/\n/g, ' ') : '';
  });
  ok('B8 墨斋里那一行说明改了口', /只记这一卷/.test(meTxt), meTxt);

  await open(p, 'btA');
  await openPanel(p);
  const panelTxt = await p.evaluate(() => (document.querySelector('#readerPanel .reader-settings') || {}).innerText || '');
  ok('B9 面板里写明按卷记', /按卷记/.test(panelTxt), panelTxt.replace(/\n/g, ' ').slice(0, 60));
  await pick(p, 'set-font', '24');
  const t3 = await typeOf(p);
  ok('B10 这一卷字号变 24', t3.fs === 24, JSON.stringify(t3));
  const s3 = await S(p);
  ok('B11 全局默认仍是 21，没被带着走', s3.fs === 21, String(s3.fs));
  ok('B12 记到了这一卷的表里', !!(s3.fsByBook.btA && s3.fsByBook.btA.fs === 24), JSON.stringify(s3.fsByBook.btA));
  const lab = await p.evaluate(() => (document.querySelector('#rsFsLabel') || {}).textContent || '');
  ok('B13 面板上的字号数字跟着改', /24/.test(lab), lab);
  await pick(p, 'set-lh', '2.3');
  const t4 = await typeOf(p);
  ok('B14 这一卷行距变疏朗 2.3', Math.abs(t4.lh - 2.3) < 0.02, JSON.stringify(t4));
  const s4 = await S(p);
  ok('B15 行距也只记这一卷', s4.lh === 2 && s4.fsByBook.btA.lh === 2.3, JSON.stringify({ g: s4.lh, b: s4.fsByBook.btA }));
  await closePanel(p);

  console.log('\n[三] 换一卷：各用各的');
  await open(p, 'btB');
  const t5 = await typeOf(p);
  ok('B16 另一卷回到全局默认 21 / 2', t5.fs === 21 && t5.lh === 2, JSON.stringify(t5));
  ok('B17 那一卷没有自己的记录', await p.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1'));
    return !st.settings.fsByBook.btB;
  }), '');

  await open(p, 'btA');
  const t6 = await typeOf(p);
  ok('B18 回到诗经仍是 24 / 2.3', t6.fs === 24 && Math.abs(t6.lh - 2.3) < 0.02, JSON.stringify(t6));

  console.log('\n[四] 墨斋里改的仍是默认');
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(360);
  await p.evaluate(() => { const b = document.querySelector('[data-action="set-font"][data-val="+"]'); if (b) b.click(); });
  await p.waitForTimeout(300);
  const s5 = await S(p);
  ok('B19 墨斋 A+ 改的是全局默认', s5.fs === 22, String(s5.fs));
  ok('B20 诗经的 24 不动', s5.fsByBook.btA.fs === 24, JSON.stringify(s5.fsByBook.btA));

  console.log('\n[五] 关掉开关：回到一个数');
  await p.evaluate(() => { const b = document.querySelector('[data-action="toggle-type-book"]'); if (b) b.click(); });
  await p.waitForTimeout(340);
  const s6 = await S(p);
  ok('B21 开关关掉了', s6.fsPerBook === false, String(s6.fsPerBook));
  ok('B22 记下的值不丢，只是不再生效', !!(s6.fsByBook.btA && s6.fsByBook.btA.fs === 24), JSON.stringify(s6.fsByBook.btA));
  await open(p, 'btA');
  const t7 = await typeOf(p);
  ok('B23 关掉后诗经用全局 22', t7.fs === 22, JSON.stringify(t7));

  console.log('\n[六] 脏值与上限');
  const ctx2 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p2.addInitScript(() => {
    const book = {};
    for (let i = 0; i < 45; i++) book['z' + String(i).padStart(2, '0')] = { fs: 18, lh: 2 };
    book.bad1 = { fs: 99, lh: 2 };
    book.bad2 = { fs: 18, lh: 0 };
    book.bad3 = 'x';
    book.bad4 = { fs: 'x', lh: 2.3 };
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['btA'], progress: {}, settings: { pageMode: 'scroll', fsPerBook: true, fsByBook: book }
    }));
  });
  await p2.goto(FILE + '#/me', { waitUntil: 'load' });
  await p2.waitForTimeout(420);
  const nb = await p2.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings.fsByBook);
  const keys = Object.keys(nb);
  ok('B24 字号 99 被挡掉，合法的行距留着', !!nb.bad1 && nb.bad1.fs === undefined && nb.bad1.lh === 2, JSON.stringify(nb.bad1 || null));
  ok('B25 行距 0 被挡掉，合法的字号留着', !!nb.bad2 && nb.bad2.lh === undefined && nb.bad2.fs === 18, JSON.stringify(nb.bad2 || null));
  ok('B26 不是对象的那条被挡掉', !nb.bad3, JSON.stringify(nb.bad3 || null));
  ok('B27 字号是文字、行距正常的：只留行距', nb.bad4 && !nb.bad4.fs && nb.bad4.lh === 2.3, JSON.stringify(nb.bad4 || null));
  ok('B28 表最多留 40 卷', keys.length === 40, String(keys.length));
  ok('B29 先来的被挤掉，后到的留着', !nb.z00 && !!nb.z44, keys.slice(0, 2).join(','));

  await browser.close();
  ok('B30 全程没有页面报错', errs.length === 0, errs.join(' | '));
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
