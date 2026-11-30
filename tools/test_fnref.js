/* 墨卷 · 正文注号就地看注
   存在的意义：注文原本只堆在章末，要对照一条注得翻过去再翻回来。
   这里守住三件事：正文里的 [n] 真能变成可点的注号、点开真能看到对的那条注、
   窄屏 / 宽屏都不会把浮窗摆到看不见的地方去。
   假书源：内置离线卷没有校勘记，测试里现注册一个「有注的」在线源。 */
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

const PARAS = [
  '关关雎鸠，在河之洲。[1]',
  '窈窕淑女，君子好逑。[2]',
  '参差荇菜，左右流之。'
];
const NOTES = ['〔1〕雎鸠，水鸟名，相传雌雄情意专一。', '〔2〕好逑，好的配偶。'];

/* 在页面里注册一个带校勘记的书源；metasSync 让 register 顺手把书塞进索引。
   注意：evaluate 只搬函数体，外面的常量在页面里是 undefined，正文得写在函数里面。 */
function seedSource() {
  const PARAS = [
    '关关雎鸠，在河之洲。[1]',
    '窈窕淑女，君子好逑。[2]',
    '参差荇菜，左右流之。'
  ];
  const NOTES = ['〔1〕雎鸠，水鸟名，相传雌雄情意专一。', '〔2〕好逑，好的配偶。'];
  window.MJ.sources.register({
    id: 'wn:notetest', name: '注测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{
      id: 'ntest', sourceId: 'wn:notetest', title: '注测卷', author: '无名氏', category: '古籍',
      online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }]
    }],
    getChapterSync: (id, no) => (no === 1 ? PARAS.slice() : ['第二章正文，没有注。']),
    getChapterNotes: (id, no) => (no === 1 ? NOTES.slice() : [])
  });
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const errs = [];

  /* ---------- 窄屏：整体交互 ---------- */
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  await p.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['ntest'],
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2 },
      progress: { ntest: { ch: 1, pct: 0, updated: 1 } }
    }));
  });
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/reader/ntest/1'; });
  await p.waitForSelector('#readerPaper p[data-pi]', { timeout: 8000 });

  const refs = await p.$$eval('.fn-ref', (els) => els.map((e) => ({
    n: e.dataset.n, txt: e.textContent.trim(), exp: e.getAttribute('aria-expanded'),
    label: e.getAttribute('aria-label')
  })));
  ok('F0 正文里出现两个可点的注号', refs.length === 2, JSON.stringify(refs));
  ok('F1 注号显示成纯数字，不带方括号', refs.map((r) => r.txt).join(',') === '1,2', refs.map((r) => r.txt).join(','));
  ok('F2 注号带 aria-label 与 aria-expanded', refs.every((r) => r.label && r.exp === 'false'), JSON.stringify(refs));
  const leftBracket = await p.$eval('#readerPaper p[data-pi="0"]', (el) => el.textContent.includes('['));
  ok('F3 原文的方括号那一位已被换掉', !leftBracket, 'still has [');
  const tailOk = await p.$eval('#readerPaper p[data-pi="2"]', (el) => el.textContent.includes('参差荇菜'));
  ok('F4 没有注号的段照旧原样显示', tailOk);

  /* 点第一条 */
  await p.evaluate(() => document.querySelector('.fn-ref[data-n="1"]').click());
  await p.waitForSelector('#fnPop:not([hidden])', { timeout: 3000 });
  /* 底卡滑上来有 200ms 动画，量位置前先把它走完，否则量到的是半路上的坐标 */
  await p.waitForTimeout(280);
  await p.evaluate(() => {
    const el = document.getElementById('fnPop');
    el.getAnimations().forEach((a) => { try { a.finish(); } catch (e) { /* 忽略 */ } });
  });
  const pop1 = await p.evaluate(() => {
    const el = document.getElementById('fnPop');
    const r = el.getBoundingClientRect();
    return {
      text: el.querySelector('.fnp-text').textContent,
      no: el.querySelector('.fnp-no').textContent,
      count: (el.querySelector('.fnp-count') || {}).textContent || '',
      sheet: el.classList.contains('as-sheet'),
      paper: el.dataset.paper,
      inView: r.top >= 0 && r.bottom <= window.innerHeight + 1,
      prevDis: el.querySelector('[data-action="fn-step"][data-val="-1"]').disabled,
      nextDis: el.querySelector('[data-action="fn-step"][data-val="1"]').disabled
    };
  });
  ok('F5 点注号弹出浮窗', true);
  ok('F6 浮窗里是第一条注文', pop1.text.includes('雎鸠'), pop1.text);
  ok('F7 抬头写着「注 1」，并标 1 / 2', pop1.no === '注 1' && pop1.count === '1 / 2', pop1.no + '|' + pop1.count);
  ok('F8 浮窗整块都在视口内', pop1.inView);
  ok('F9 窄屏走底部卡片形态', pop1.sheet === true);
  ok('F10 浮窗配色跟着纸张走（xuan）', pop1.paper === 'xuan', pop1.paper);
  ok('F11 第一条时「上一条」禁用、「下一条」可用', pop1.prevDis === true && pop1.nextDis === false,
    pop1.prevDis + '/' + pop1.nextDis);
  const expNow = await p.$eval('.fn-ref[data-n="1"]', (e) => e.getAttribute('aria-expanded'));
  ok('F12 打开后注号标记为展开', expNow === 'true', expNow);

  /* 下一条 */
  await p.evaluate(() => document.querySelector('#fnPop [data-action="fn-step"][data-val="1"]').click());
  const pop2 = await p.evaluate(() => ({
    text: document.querySelector('#fnPop .fnp-text').textContent,
    count: document.querySelector('#fnPop .fnp-count').textContent,
    nextDis: document.querySelector('#fnPop [data-action="fn-step"][data-val="1"]').disabled,
    a1: document.querySelector('.fn-ref[data-n="1"]').getAttribute('aria-expanded'),
    a2: document.querySelector('.fn-ref[data-n="2"]').getAttribute('aria-expanded')
  }));
  ok('F13「下一条」换成第二条注文', pop2.text.includes('好逑'), pop2.text);
  ok('F14 计数与按钮状态跟着走', pop2.count === '2 / 2' && pop2.nextDis === true, pop2.count + '/' + pop2.nextDis);
  ok('F15 展开标记从上一个注号挪到这一个', pop2.a1 === 'false' && pop2.a2 === 'true', pop2.a1 + '/' + pop2.a2);

  /* Esc 关闭并还焦点 */
  await p.keyboard.press('Escape');
  const afterEsc = await p.evaluate(() => ({
    hidden: document.getElementById('fnPop').hidden,
    focused: document.activeElement && document.activeElement.className,
    n: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.n : ''
  }));
  ok('F16 Esc 收起浮窗', afterEsc.hidden === true);
  ok('F17 焦点回到刚才那条注号', String(afterEsc.focused).includes('fn-ref') && afterEsc.n === '2',
    afterEsc.focused + ' n=' + afterEsc.n);

  /* 点外面关 */
  await p.evaluate(() => document.querySelector('.fn-ref[data-n="1"]').click());
  await p.waitForSelector('#fnPop:not([hidden])');
  await p.evaluate(() => document.querySelector('#readerTop').click());
  const closed = await p.evaluate(() => document.getElementById('fnPop').hidden);
  ok('F18 点别处把浮窗收掉', closed === true);

  /* 滚动也收 */
  await p.evaluate(() => document.querySelector('.fn-ref[data-n="1"]').click());
  await p.waitForSelector('#fnPop:not([hidden])');
  await p.evaluate(() => {
    const b = document.getElementById('readerBody');
    b.dispatchEvent(new Event('scroll'));
  });
  await p.waitForTimeout(120);
  const closedByScroll = await p.evaluate(() => document.getElementById('fnPop').hidden);
  ok('F19 正文一滚就收（免得浮窗跟错段）', closedByScroll === true);

  /* 「看本章全部注释」接到原有面板 */
  await p.evaluate(() => document.querySelector('.fn-ref[data-n="2"]').click());
  await p.evaluate(() => document.querySelector('#fnPop [data-action="fn-all"]').click());
  const panel = await p.evaluate(() => {
    const el = document.querySelector('#readerPanel .reader-notes');
    return { has: !!el, head: el ? el.querySelector('.rn-head span').textContent : '', n: el ? el.querySelectorAll('.rn-list li').length : 0 };
  });
  ok('F20「看本章全部注释」打开章末注释面板', panel.has && panel.n === 2, JSON.stringify(panel));
  ok('F21 面板抬头写明条数', panel.head.includes('2 条'), panel.head);
  const popGone = await p.evaluate(() => document.getElementById('fnPop').hidden);
  ok('F22 打开面板时浮窗已撤（不留两层）', popGone === true);
  await p.evaluate(() => document.querySelector('#readerPanel [data-action="panel-close"]').click());

  /* 章末入口还在，且没有注的章不出注号 */
  const entry = await p.$$eval('.ch-notes-entry', (els) => els.map((e) => e.textContent.trim()));
  ok('F23 章末「注释 · 2 条」入口仍在', entry.length === 1 && entry[0].includes('注释 · 2 条'), JSON.stringify(entry));
  await p.evaluate(() => { location.hash = '#/reader/ntest/2'; });
  await p.waitForFunction(() => document.querySelectorAll('.fn-ref').length === 0
    && (document.querySelector('#readerPaper') || { textContent: '' }).textContent.includes('第二章'), null, { timeout: 6000 });
  ok('F24 没有注文的章节不出注号', (await p.$$('.fn-ref')).length === 0);

  /* ---------- 宽屏 + 夜纸：定位与配色 ---------- */
  const ctx2 = await browser.newContext({ viewport: { width: 1180, height: 800 } });
  const q = await ctx2.newPage();
  q.on('pageerror', (e) => errs.push('PAGEERROR(wide) ' + e.message));
  await q.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['ntest'],
      settings: { pageMode: 'scroll', theme: 'night', paper: 'night', fs: 19, lh: 2 },
      progress: { ntest: { ch: 1, pct: 0, updated: 1 } }
    }));
  });
  await q.goto(FILE, { waitUntil: 'load' });
  await q.evaluate(seedSource);
  await q.evaluate(() => { location.hash = '#/reader/ntest/1'; });
  await q.waitForSelector('.fn-ref', { timeout: 8000 });
  await q.evaluate(() => document.querySelector('.fn-ref[data-n="1"]').click());
  await q.waitForSelector('#fnPop:not([hidden])');
  const wide = await q.evaluate(() => {
    const el = document.getElementById('fnPop');
    const a = document.querySelector('.fn-ref[data-n="1"]');
    const r = el.getBoundingClientRect(), ar = a.getBoundingClientRect();
    const bg = getComputedStyle(el).backgroundColor;
    return {
      sheet: el.classList.contains('as-sheet'),
      paper: el.dataset.paper,
      below: r.top >= ar.bottom,
      left: el.style.left, top: el.style.top,
      inView: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
      dark: /rgb\(28, 33, 36\)/.test(bg)
    };
  });
  ok('F25 宽屏不是底部卡片，而是贴着注号的小浮窗', wide.sheet === false, String(wide.sheet));
  ok('F26 宽屏浮窗落在注号下方', wide.below === true);
  ok('F27 宽屏坐标显式算过（不是默认左上角）', !!wide.left && !!wide.top, wide.left + ',' + wide.top);
  ok('F28 宽屏浮窗整块都在视口内', wide.inView === true);
  ok('F29 夜纸下浮窗用夜纸底色', wide.paper === 'night' && wide.dark === true, wide.paper + ' ' + JSON.stringify(wide.dark));

  /* 无注的卷（内置离线书）不该凭空冒出注号 */
  await q.evaluate(() => { location.hash = '#/reader/shijing/1'; });
  await q.waitForFunction(() => (document.querySelector('#readerPaper') || { textContent: '' }).textContent.includes('关关雎鸠'), null, { timeout: 8000 });
  ok('F30 内置离线卷（没有校勘记）一个注号也不出', (await q.$$('.fn-ref')).length === 0);

  ok('F31 全程没有脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
