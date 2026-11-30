/* 墨卷 · 目录正则搜索
   验证：「.*」开关、正则匹配章名、与「未读」筛选叠加、表达式写错时原地报错
   且不清空列表、关掉后回到普通搜索、开关在同一次会话内保持。 */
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

const str = (v) => (v == null ? '' : String(v));

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const p = await browser.newPage({ viewport: { width: 430, height: 900 } });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });

  await p.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing'], settings: { pageMode: 'scroll' },
      progress: { shijing: { ch: 100, pct: 0.2, updated: 1 } }
    }));
  });
  await p.goto(FILE + '#/reader/shijing/100', { waitUntil: 'load' });
  await p.waitForSelector('[data-action="reader-catalog"]', { timeout: 8000 });
  await p.click('[data-action="reader-catalog"]');
  await p.waitForSelector('#catalogList li', { timeout: 8000 });

  const apply = async (q) => {
    await p.fill('#catalogSearch', q);
    await p.waitForTimeout(220);   /* 输入有 120ms 防抖 */
  };
  const seen = () => p.evaluate(() => {
    const lis = [...document.querySelectorAll('#catalogList li')];
    return {
      shown: lis.filter((li) => !li.hidden).length,
      total: lis.length,
      listHidden: !!(document.querySelector('#catalogList') || {}).hidden,
      err: (() => {
        const e = document.querySelector('#catReErr');
        return e && !e.hidden ? e.textContent : '';
      })(),
      noMatch: !(document.querySelector('#catNoMatch') || {}).hidden,
      names: lis.filter((li) => !li.hidden).map((li) => (li.querySelector('.cl-title') || {}).textContent || '')
    };
  });

  console.log('\n[一] 开关本身');
  const t0 = await p.evaluate(() => {
    const b = document.querySelector('.cat-re-btn');
    return b ? { txt: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), on: b.classList.contains('active') } : null;
  });
  ok('R0 目录搜索框里有「.*」开关，默认关闭', !!t0 && t0.txt === '.*' && t0.pressed === 'false' && !t0.on, JSON.stringify(t0));

  const all = await seen();
  ok('R1 打开目录时列表完整', all.shown === all.total && all.total > 100, JSON.stringify({ shown: all.shown, total: all.total }));

  /* 拿一份完整章名表，后面按它算期望命中数 */
  const names = await p.evaluate(() => [...document.querySelectorAll('#catalogList .cl-title')].map((x) => x.textContent));
  const expect3 = names.filter((n) => /^(关雎|卷耳|桃夭)/.test(n)).length;
  ok('R2 章名表可用于比对（含「关雎」）', names.some((n) => /^关雎/.test(n)) && expect3 >= 2, 'expect3=' + expect3);

  await p.click('.cat-re-btn');
  await p.waitForTimeout(150);
  const t1 = await p.evaluate(() => {
    const b = document.querySelector('.cat-re-btn');
    const inp = document.querySelector('#catalogSearch');
    return { pressed: b.getAttribute('aria-pressed'), on: b.classList.contains('active'),
      box: document.querySelector('.cat-search').classList.contains('re-on'), ph: inp.placeholder };
  });
  ok('R3 点开后按钮高亮、aria-pressed 为真', t1.pressed === 'true' && t1.on && t1.box, JSON.stringify(t1));
  ok('R4 输入框提示改成正则示例', /正则/.test(t1.ph) && /\\d\+/.test(t1.ph), t1.ph);

  console.log('\n[二] 正则匹配');
  await apply('^(关雎|卷耳|桃夭)');
  const r1 = await seen();
  ok('R5 「^(关雎|卷耳|桃夭)」按正则命中 ' + expect3 + ' 章', r1.shown === expect3, JSON.stringify({ shown: r1.shown, expect: expect3 }));
  ok('R6 命中的章名都以这三个词开头', r1.names.every((n) => /^(关雎|卷耳|桃夭)/.test(n)), r1.names.slice(0, 3).join(' / '));

  await apply('^\\S+\\s·\\s国风');
  const r2 = await seen();
  ok('R7 「^\\S+\\s·\\s国风」只留国风部分', r2.shown > 0 && r2.names.every((n) => /·\s*国风/.test(n)),
    JSON.stringify({ shown: r2.shown, first: r2.names[0] }));

  const expectEnd = names.filter((n) => /周南$/.test(n)).length;
  await apply('周南$');
  const r3 = await seen();
  ok('R8 用 $ 锚定收尾也生效（' + expectEnd + ' 章以「周南」结尾）',
    expectEnd > 0 && r3.shown === expectEnd && r3.names.every((n) => /周南$/.test(n)),
    JSON.stringify({ shown: r3.shown, expect: expectEnd, names: r3.names.slice(0, 3) }));

  console.log('\n[三] 写错时不清空');
  await apply('(');
  const r4 = await seen();
  ok('R9 表达式写错时原地报错', /正则写错了/.test(r4.err), r4.err);
  ok('R10 报错时列表原样保留（不白屏）', r4.shown === r4.total && r4.listHidden === false,
    JSON.stringify({ shown: r4.shown, total: r4.total, hidden: r4.listHidden }));
  ok('R11 报错时不显示「没有匹配」空态', r4.noMatch === false, 'noMatch=' + r4.noMatch);

  await apply('关雎');
  const r5 = await seen();
  ok('R12 改对后提示自动消失', r5.err === '' && r5.shown >= 1, JSON.stringify({ err: r5.err, shown: r5.shown }));

  console.log('\n[四] 与筛选叠加 / 关闭还原');
  await p.click('[data-action="cat-filter"][data-val="unread"]');
  await p.waitForTimeout(120);
  await apply('^卷耳');
  const r6 = await seen();
  const union = await p.evaluate(() => {
    const lis = [...document.querySelectorAll('#catalogList li')];
    return lis.filter((li) => /^卷耳/.test((li.querySelector('.cl-title') || {}).textContent || '')).length;
  });
  ok('R13 「未读」与正则叠加：已读的卷耳被筛掉',
    r6.shown <= union && r6.shown === 0, JSON.stringify({ shown: r6.shown, allMatch: union }));

  await p.click('[data-action="cat-filter"][data-val="all"]');
  await p.waitForTimeout(120);
  await apply('^(关雎|卷耳|桃夭)');
  const r7 = await seen();
  ok('R14 切回「全部」后正则仍生效', r7.shown === expect3, JSON.stringify({ shown: r7.shown, expect: expect3 }));

  await p.click('.cat-re-btn');
  await p.waitForTimeout(150);
  const plain = await seen();
  const ph2 = await p.evaluate(() => document.querySelector('#catalogSearch').placeholder);
  ok('R15 关掉正则后同一串当纯文本，命中 0', plain.shown === 0 && plain.err === '', JSON.stringify({ shown: plain.shown }));
  ok('R16 关闭后提示语还原', /搜章节名/.test(ph2), ph2);

  console.log('\n[五] 开关保持');
  await p.click('[data-action="panel-close"]');
  await p.waitForTimeout(300);
  await p.click('[data-action="reader-catalog"]');
  await p.waitForSelector('#catalogList li');
  await p.waitForTimeout(120);
  const reopened = await p.evaluate(() => {
    const b = document.querySelector('.cat-re-btn');
    return { on: b.classList.contains('active'), pressed: b.getAttribute('aria-pressed'),
      ph: document.querySelector('#catalogSearch').placeholder };
  });
  ok('R17 关掉正则后重开目录仍是普通模式', reopened.on === false && /搜章节名/.test(reopened.ph), JSON.stringify(reopened));

  await p.click('.cat-re-btn');
  await p.waitForTimeout(150);
  await p.click('[data-action="panel-close"]');
  await p.waitForTimeout(250);
  await p.click('[data-action="reader-catalog"]');
  await p.waitForSelector('#catalogList li');
  const reopened2 = await p.evaluate(() => ({
    on: document.querySelector('.cat-re-btn').classList.contains('active'),
    ph: document.querySelector('#catalogSearch').placeholder
  }));
  ok('R18 打开正则后重开目录仍是正则模式（粘住）', reopened2.on === true && /正则/.test(reopened2.ph), JSON.stringify(reopened2));

  ok('R19 全程无脚本错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log(`\n目录正则专项：${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
