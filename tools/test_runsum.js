/* 墨卷 · 「连卷听记」格头上的总账
   覆盖：几程卷数/章数/时长加总、缺时长只报卷数、坏值不冒出 NaN、
   总账挂在标题右侧且不挤压标题、夜墨下看得见、单程仍报一程。 */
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

/* 三卷书源：行要点得动（末卷在架上）才算真，不过这组只看格头 */
function seedSource() {
  window.MJ.sources.register({
    id: 'wn:rs', name: '总账测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'sA', sourceId: 'wn:rs', title: '甲卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '甲卷第一章' }] },
      { id: 'sB', sourceId: 'wn:rs', title: '乙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '乙卷第一章' }] },
      { id: 'sC', sourceId: 'wn:rs', title: '丙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '丙卷第一章' }] }
    ],
    getChapterSync: (id, no) => [id + '第' + no + '章第1句。'],
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const st = {
    v: 5, shelf: o.shelf || ['sA', 'sB', 'sC'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    annotations: {}
  };
  if (o.runs) st.listenRuns = o.runs;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForSelector('.section', { timeout: 15000 });
  await p.waitForTimeout(400);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const sec = Array.from(document.querySelectorAll('.section'))
    .find((s) => (s.querySelector('.section-title') || {}).textContent
      && /连卷听记/.test(s.querySelector('.section-title').textContent));
  if (!sec) return { head: '', sum: '', sumTip: '' };
  const el = sec.querySelector('.run-sum');
  const t = sec.querySelector('.section-title');
  const head = sec.querySelector('.section-head');
  const box = el && el.getBoundingClientRect();
  const tb = t.getBoundingClientRect();
  const hb = head.getBoundingClientRect();
  return {
    head: t.textContent,
    sum: el ? el.textContent : '',
    sumTip: el ? el.title : '',
    hasSum: !!el,
    rows: sec.querySelectorAll('.run-item').length,
    /* 总账挂在标题右边：左边在标题右侧，右边不超出格头 */
    rightOfTitle: box ? box.left >= tb.right - 1 : false,
    insideHead: box ? box.right <= hb.right + 1 : false,
    topAligned: box ? Math.abs((box.top + box.bottom) / 2 - (tb.top + tb.bottom) / 2) < 14 : false,
    fs: el ? parseFloat(getComputedStyle(el).fontSize) : 0,
    color: el ? getComputedStyle(el).color : '',
    titleFs: parseFloat(getComputedStyle(t).fontSize)
  };
});

const RUN = (n, ch, sec, names, ids, at) => ({
  at, n, ch, sec, names, ids
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 两程加总：卷、章、时长');
  const p = await newPage(browser, {
    runs: [
      RUN(3, 8, 3600, ['甲卷', '乙卷', '丙卷'], ['sA', 'sB', 'sC'], Date.now() - 86400000),
      RUN(5, 12, 5400, ['甲卷', '乙卷', '丙卷', '甲卷', '乙卷'], ['sA', 'sB', 'sC', 'sA', 'sB'], Date.now())
    ]
  }, errs);
  const a = await snap(p);
  ok('A1 抬头仍写着「连卷听记 · 2 程」', a.head === '连卷听记 · 2 程', a.head || '(没有这一格)');
  ok('A2 格头右侧挂出总账「共 8 卷 · 约 2 小时 30 分」', a.sum === '共 8 卷 · 约 2 小时 30 分', a.sum);
  ok('A3 鼠标停上去能看到章数底细', /共念 8 卷、20 章/.test(a.sumTip) && /2 小时 30 分/.test(a.sumTip), a.sumTip);
  ok('A4 总账在标题右边、没超出格头', a.rightOfTitle && a.insideHead,
    'rightOfTitle=' + a.rightOfTitle + ' insideHead=' + a.insideHead);
  ok('A5 总账与标题同一行对齐', a.topAligned, String(a.topAligned));
  ok('A6 总账字号小于标题（不抢名）', a.fs > 0 && a.fs < a.titleFs, a.fs + ' vs ' + a.titleFs);
  ok('A7 两行账还在，没被格头挤掉', a.rows === 2, String(a.rows));

  console.log('\n[二] 老账没有时长、没有章数：只报卷数');
  const p2 = await newPage(browser, {
    runs: [
      RUN(2, 0, 0, ['甲卷', '乙卷'], ['sA', 'sB'], Date.now() - 7200000),
      RUN(2, 0, 0, ['乙卷', '丙卷'], ['sB', 'sC'], Date.now())
    ]
  }, errs);
  const b = await snap(p2);
  ok('B1 只写「共 4 卷」，不硬凑 0 分钟', b.sum === '共 4 卷', b.sum);
  ok('B2 提示里也没有 0 分钟这种话', /共念 4 卷/.test(b.sumTip) && !/0 分钟|不到/.test(b.sumTip), b.sumTip);

  console.log('\n[三] 坏值不冒 NaN');
  const p3 = await newPage(browser, {
    runs: [
      RUN(2, 'x', -100, ['甲卷', '乙卷'], ['sA', 'sB'], Date.now() - 3600000),
      RUN(3, null, 'zzz', ['甲卷', '乙卷', '丙卷'], ['sA', 'sB', 'sC'], Date.now()),
      RUN(2, 6, 120, ['甲卷', '乙卷'], ['sA', 'sB'], Date.now() - 1800000)
    ]
  }, errs);
  const c = await snap(p3);
  ok('C1 卷数照加：共 7 卷', /^共 7 卷/.test(c.sum), c.sum);
  ok('C2 时长只算得清的那一段：约 2 分钟', /约 2 分钟/.test(c.sum), c.sum);
  ok('C3 文案里没有 NaN', !/NaN|undefined|null/.test(c.sum + c.sumTip), c.sum + ' | ' + c.sumTip);

  console.log('\n[四] 一程也报总账；夜墨下看得见');
  const p4 = await newPage(browser, {
    theme: 'night',
    runs: [RUN(4, 9, 1500, ['甲卷', '乙卷', '丙卷', '甲卷'], ['sA', 'sB', 'sC', 'sA'], Date.now())]
  }, errs);
  const d = await snap(p4);
  ok('D1 一程也写「共 4 卷 · 约 25 分钟」', d.sum === '共 4 卷 · 约 25 分钟', d.sum);
  ok('D2 夜墨下总账有颜色、不是透明', /color|rgb|oklch/.test(d.color) && !/rgba\(0, 0, 0, 0\)/.test(d.color), d.color);

  console.log('\n[五] 窄屏（360px）不撑破格头');
  const p5 = await newPage(browser, {
    runs: [
      RUN(3, 8, 3600, ['甲卷', '乙卷', '丙卷'], ['sA', 'sB', 'sC'], Date.now() - 86400000),
      RUN(5, 12, 5400, ['甲卷', '乙卷', '丙卷', '甲卷', '乙卷'], ['sA', 'sB', 'sC', 'sA', 'sB'], Date.now())
    ]
  }, errs, 360);
  const e = await snap(p5);
  ok('E1 窄屏总账仍在格头里', e.hasSum && e.insideHead, 'insideHead=' + e.insideHead);
  ok('E2 窄屏总账不换行、仍是那句话', e.sum === '共 8 卷 · 约 2 小时 30 分', e.sum);

  ok('Z 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
