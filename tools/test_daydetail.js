/* 墨卷 · 年历当天明细（点格子看当天翻了哪几章）
   覆盖：格子可点范围、弹层抬头与汇总、按卷归拢与去重、时刻排序、
   空记录日只显示时长、Esc 关闭、点「接着读」跳进阅读器。 */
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

const seed = () => {
  /* 在页面里按「当天 09:12」这种整点造时间戳，避免跨时区算错 */
  const at = (backDay, hh, mm) => {
    const d = new Date();
    d.setDate(d.getDate() - backDay);
    d.setHours(hh, mm, 0, 0);
    return d.getTime();
  };
  const ymd = (ts) => {
    const d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const today = ymd(Date.now());
  const yest = ymd(Date.now() - 86400000);
  const d5 = ymd(Date.now() - 5 * 86400000);
  const log = { [today]: 2400, [yest]: 900, [d5]: 300 };  /* d5 只有时长，没有翻章 */
  const evs = [
    { t: at(0, 9, 12), id: 'shijing', ch: 3 },
    { t: at(0, 9, 40), id: 'shijing', ch: 4 },
    { t: at(0, 9, 41), id: 'shijing', ch: 4 },   /* 同章连翻两次，明细里应合并成一条 */
    { t: at(0, 10, 5), id: 'lunyu', ch: 2 },
    { t: at(1, 21, 30), id: 'shijing', ch: 1 }
  ];
  return { log, evs, today, yest, d5 };
};

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 1000 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  const s = seed();
  await p.addInitScript((d) => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing', 'lunyu'],
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      readLog: d.log, readEvents: d.evs, pinned: []
    }));
  }, s);

  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(900);

  console.log('\n[一] 可点的格子');
  const cells = await p.evaluate(() => ({
    on: document.querySelectorAll('.hm-cell.on').length,
    btn: document.querySelectorAll('button.hm-cell[data-action="hm-day"]').length,
    futureBtn: document.querySelectorAll('.hm-cell.future[data-action="hm-day"]').length,
    hint: (document.querySelector('.hm-hint') || {}).textContent || ''
  }));
  ok('DJ0 有记录的三天做成可点墨块', cells.btn === 3 && cells.on === 3, JSON.stringify(cells));
  ok('DJ1 未来日不可点', cells.futureBtn === 0, 'futureBtn=' + cells.futureBtn);
  ok('DJ2 网格下有「点格子」提示', /点任一格/.test(cells.hint), cells.hint);

  console.log('\n[二] 当天明细');
  await p.click(`.hm-cell[data-action="hm-day"][data-val="${s.today}"]`);
  await p.waitForTimeout(320);
  const dd = await p.evaluate(() => {
    const root = document.querySelector('#dayDetail');
    if (!root) return null;
    return {
      open: true,
      head: root.querySelector('.sh-head b').textContent.trim(),
      sum: root.querySelector('.dd-sum').textContent.replace(/\s+/g, ' ').trim(),
      books: [...root.querySelectorAll('.dd-book')].map((b) => ({
        name: b.querySelector('.dd-book-name').textContent.trim(),
        n: b.querySelector('.dd-book-n').textContent.trim(),
        rows: [...b.querySelectorAll('.dd-ch')].map((r) => ({
          time: r.querySelector('i').textContent.trim(),
          no: r.querySelector('.dd-ch-no').textContent.trim(),
          val: r.dataset.val
        }))
      })),
      inertView: document.querySelector('#view').hasAttribute('inert')
    };
  });
  ok('DJ3 点今天弹出明细', !!dd && dd.open, JSON.stringify(dd && dd.open));
  ok('DJ4 抬头写「今天」并带星期', /^今天 · 周[日一二三四五六]$/.test(dd.head), dd.head);
  ok('DJ5 汇总写时长与翻章原始次数（40 分钟 · 4 次，含同章重复）',
    /40 分钟/.test(dd.sum) && /4 次章/.test(dd.sum), dd.sum);
  ok('DJ6 按卷归拢成两卷', dd.books.length === 2 && /诗经/.test(dd.books[0].name) && /论语/.test(dd.books[1].name),
    JSON.stringify(dd.books.map((b) => b.name)));
  ok('DJ7 同章连翻合并，诗经 2 条、论语 1 条',
    dd.books[0].n === '2 章' && dd.books[0].rows.length === 2 && dd.books[1].rows.length === 1,
    JSON.stringify(dd.books.map((b) => b.n)));
  ok('DJ8 时刻按先后排列（09:12 → 09:40）',
    dd.books[0].rows[0].time === '09:12' && dd.books[0].rows[1].time === '09:40',
    JSON.stringify(dd.books[0].rows.map((r) => r.time)));
  ok('DJ9 每行带章节号与跳转参数', dd.books[0].rows[0].no === '第 3 章' && dd.books[1].rows[0].val === 'lunyu|2',
    JSON.stringify(dd.books[1].rows[0]));
  ok('DJ10 弹层打开时主干被设为 inert', dd.inertView === true, 'inert=' + dd.inertView);

  console.log('\n[三] 空记录日 / 关闭 / 跳转');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(320);
  ok('DJ11 Esc 关闭明细', await p.evaluate(() => !document.querySelector('#dayDetail')));

  /* 只有时长、没有翻章记录的一天（种子里的 5 天前） */
  await p.click(`.hm-cell[data-action="hm-day"][data-val="${s.d5}"]`);
  await p.waitForTimeout(300);
  const only = await p.evaluate(() => ({
    head: (document.querySelector('#dayDetail .sh-head b') || {}).textContent || '',
    empty: (document.querySelector('#dayDetail .dd-empty') || {}).textContent || '',
    books: document.querySelectorAll('#dayDetail .dd-book').length
  }));
  ok('DJ12 只有时长没有翻章时给出说明',
    /5 分钟/.test(only.empty) && /没有留下翻章记录/.test(only.empty) && only.books === 0
    && /·/.test(only.head), JSON.stringify(only));

  await p.keyboard.press('Escape');
  await p.waitForTimeout(280);
  await p.click(`.hm-cell[data-action="hm-day"][data-val="${s.today}"]`);
  await p.waitForTimeout(320);
  await p.click('#dayDetail .dd-ch');
  await p.waitForTimeout(1200);
  const jumped = await p.evaluate(() => ({
    hash: location.hash,
    gone: !document.querySelector('#dayDetail'),
    reader: !!document.querySelector('#reader')
  }));
  ok('DJ13 点「接着读」跳到该卷该章', /^#\/reader\/shijing\/3/.test(jumped.hash), jumped.hash);
  ok('DJ14 跳转后明细已收起', jumped.gone === true, 'gone=' + jumped.gone);

  ok('DJ15 全程无脚本错误', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log(`\n年历当天明细专项：${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
