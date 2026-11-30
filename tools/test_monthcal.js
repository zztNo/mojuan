/* 墨卷 · 读墨月历（可翻月看每天）
   半年热力图每格只有几个像素，能看出「哪天读得多」，看不出「这个月哪天歇了」。
   月历把整月铺开；这条用例守住：格子数与真实天数对得上、有记录的日子能点、
   翻月不越过「最早有记录」与「本月」两头、月历里点出来的当天明细一定盖在月历上面。 */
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

/* 造数据：本月今天 60 分钟、昨天 10 分钟（跨月就不写），两个月前 30 分钟。
   上月故意留空 —— 用来验「空月份也要能翻过去，并老实说一页没翻」。 */
function seedState() {
  const pad = (n) => String(n).padStart(2, '0');
  const key = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const now = new Date();
  const mk = (y, m, d) => new Date(y, m, d);
  const dayKey = (back) => mk(now.getFullYear(), now.getMonth(), now.getDate() - back);
  const log = {};
  const todayK = key(now);
  log[todayK] = 3600;
  const yst = dayKey(1);
  const ystSameMonth = yst.getMonth() === now.getMonth() && yst.getFullYear() === now.getFullYear();
  if (ystSameMonth) log[key(yst)] = 600;
  /* 两个月前那一月的 5 号 */
  const twoAgo = mk(now.getFullYear(), now.getMonth() - 2, 5);
  log[key(twoAgo)] = 1800;
  const ym = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1);
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['shijing'],
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
    progress: {},
    readLog: log,
    readEvents: [{ t: now.getTime(), id: 'shijing', ch: 1 }]
  }));
  return { todayK, ystSameMonth, twoAgoYm: ym(twoAgo), thisYm: ym(now) };
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  await p.addInitScript(seedState);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForSelector('[data-action="open-month-cal"]', { timeout: 8000 });

  const meta = await p.evaluate(() => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const key = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const yst = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const twoAgo = new Date(now.getFullYear(), now.getMonth() - 2, 5);
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return {
      todayK: key(now),
      ystK: key(yst),
      ystSameMonth: yst.getMonth() === now.getMonth(),
      days: new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(),
      twoAgoYm: twoAgo.getFullYear() + '-' + pad(twoAgo.getMonth() + 1),
      prevYm: prev.getFullYear() + '-' + pad(prev.getMonth() + 1),
      thisYm: now.getFullYear() + '-' + pad(now.getMonth() + 1)
    };
  });

  ok('M0 墨斋年历下有「按月看」入口', true);
  await p.click('[data-action="open-month-cal"]');
  await p.waitForSelector('#monthCal .mc-card', { timeout: 4000 });

  const m1 = await p.evaluate(() => {
    const root = document.getElementById('monthCal');
    const days = root.querySelectorAll('.mc-day').length;
    const blanks = root.querySelectorAll('.mc-day.blank').length;
    return {
      title: root.querySelector('.mc-title').textContent.trim(),
      sum: root.querySelector('.mc-sum').textContent.trim(),
      days, blanks,
      lead: new Date(new Date().getFullYear(), new Date().getMonth(), 1).getDay(),
      todayCells: root.querySelectorAll('.mc-day.today').length,
      todayHasData: !!root.querySelector('.mc-day.today[data-action="hm-day"]'),
      nextDis: root.querySelector('[data-action="mc-step"][data-val="1"]').disabled,
      prevDis: root.querySelector('[data-action="mc-step"][data-val="-1"]').disabled
    };
  });
  ok('M1 弹层抬头写成本月', m1.title.includes(meta.thisYm.slice(0, 4) + ' 年') && m1.title.includes(Number(meta.thisYm.slice(5)) + ' 月'), m1.title);
  ok('M2 格子数 = 当月天数 + 前置空白', m1.days === meta.days + m1.lead, m1.days + ' / ' + (meta.days + m1.lead));
  ok('M3 前置空白正好是 1 号是周几', m1.blanks === m1.lead, m1.blanks + ' vs ' + m1.lead);
  ok('M4 今天那格单独描边', m1.todayCells === 1);
  ok('M5 今天有记录，格子可点', m1.todayHasData === true);
  ok('M6 汇总写明本月读过几天', m1.sum.includes('读过') && m1.sum.includes(meta.ystSameMonth ? '2' : '1') + ' 天', m1.sum);
  ok('M7 本月时「下一月」禁用（不给看未来）', m1.nextDis === true);
  ok('M8 有更早的记录，所以「上一月」可用', m1.prevDis === false);

  /* 今天那格显示分钟数、热力档位对得上（60 分钟 = lv3） */
  const cellTxt = await p.evaluate((k) => {
    const el = document.querySelector('.mc-day[data-val="' + k + '"]');
    return el ? { txt: el.textContent.trim(), cls: el.className } : null;
  }, meta.todayK);
  ok('M9 格子里写着日期和当天分钟数', !!cellTxt && cellTxt.txt.includes('60 分'), cellTxt && cellTxt.txt);
  ok('M10 60 分钟落在 lv3 这一档', !!cellTxt && /\blv3\b/.test(cellTxt.cls), cellTxt && cellTxt.cls);

  /* 点今天 → 当天明细，且必须盖在月历之上（同级 z-index 靠 DOM 顺序） */
  await p.click('.mc-day[data-val="' + meta.todayK + '"]');
  await p.waitForSelector('#dayDetail .dd-card', { timeout: 4000 });
  const order = await p.evaluate(() => {
    const cal = document.getElementById('monthCal');
    const dd = document.getElementById('dayDetail');
    if (!cal || !dd) return 'missing';
    /* dd 必须在 cal 之后，否则同 z-index 时会被压住 */
    return (cal.compareDocumentPosition(dd) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'after' : 'before';
  });
  ok('M11 当天明细在 DOM 里排在月历之后（盖在上面）', order === 'after', order);

  /* Esc 先关明细，月历还在 */
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.getElementById('dayDetail'), null, { timeout: 3000 });
  const calStill = await p.evaluate(() => !!document.querySelector('#monthCal .mc-card'));
  ok('M12 Esc 先收当天明细，月历留着', calStill === true);

  /* 翻到上月：应是空月 */
  await p.click('#monthCal [data-action="mc-step"][data-val="-1"]');
  await p.waitForTimeout(120);
  const m2 = await p.evaluate(() => {
    const root = document.getElementById('monthCal');
    return {
      title: root.querySelector('.mc-title').textContent.trim(),
      sum: root.querySelector('.mc-sum').textContent.trim(),
      on: root.querySelectorAll('.mc-day[data-action="hm-day"]').length,
      blank: root.querySelectorAll('.mc-day.blank').length,
      total: root.querySelectorAll('.mc-day').length,
      days: new Date(new Date().getFullYear(), new Date().getMonth(), 0).getDate(),
      nextDis: root.querySelector('[data-action="mc-step"][data-val="1"]').disabled
    };
  });
  ok('M13 翻到上个月，抬头跟着换', m2.title.includes(Number(meta.prevYm.slice(5)) + ' 月'), m2.title);
  ok('M14 上月格子数按上月天数铺', m2.total - m2.blank === m2.days, (m2.total - m2.blank) + ' / ' + m2.days);
  ok('M15 空月份老实说「一页没翻」', m2.sum.includes('一页没翻'), m2.sum);
  ok('M16 空月份里没有可点的日子', m2.on === 0, String(m2.on));
  ok('M17 回到上月后「下一月」可用', m2.nextDis === false);

  /* 用方向键再往前翻到最早那月，那里前一月应禁用 */
  await p.keyboard.press('ArrowLeft');
  await p.waitForTimeout(120);
  const m3 = await p.evaluate(() => {
    const root = document.getElementById('monthCal');
    return {
      title: root.querySelector('.mc-title').textContent.trim(),
      prevDis: root.querySelector('[data-action="mc-step"][data-val="-1"]').disabled,
      on: root.querySelectorAll('.mc-day[data-action="hm-day"]').length
    };
  });
  ok('M18 ← 键也能翻月，翻到最早有记录的那月', m3.title.includes(Number(meta.twoAgoYm.slice(5)) + ' 月'), m3.title);
  ok('M19 最早那月的「上一月」禁用（不翻进空白）', m3.prevDis === true);
  ok('M20 那个月有记录的日子可点', m3.on === 1, String(m3.on));

  /* → 键往回翻 */
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(120);
  const back = await p.evaluate(() => document.querySelector('#monthCal .mc-title').textContent.trim());
  ok('M21 → 键再翻回来', back.includes(Number(meta.prevYm.slice(5)) + ' 月'), back);

  /* 关掉再开：应回到上一次看的月份（粘住的） */
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.getElementById('monthCal'), null, { timeout: 3000 });
  await p.click('[data-action="open-month-cal"]');
  await p.waitForSelector('#monthCal .mc-card');
  const reopen = await p.evaluate(() => document.querySelector('#monthCal .mc-title').textContent.trim());
  ok('M22 再打开还停在刚才看的月份', reopen.includes(Number(meta.prevYm.slice(5)) + ' 月'), reopen);

  ok('M23 全程没有脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
