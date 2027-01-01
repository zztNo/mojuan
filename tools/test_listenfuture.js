/* 墨卷 · 听墨未来日账的口径归一
   覆盖：备份里混进未来日（钟点走快 / 换机时区）时，听墨总榜「听过几天 / 最长连听」、
   近半年月柱、月明细与按卷清单、听墨一年翻年与按卷清单、岁末回望听书行与卷榜、
   读墨年历 / 读墨月历格子 tooltip 与顶部听墨汇总、当天明细、卷详情「听过的日子」
   全部走同一道闸；不新增 state 字段、三路关闭逐键零写入、360 与夜墨。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));
const { freezeNodeDate, freezePageDate } = require(path.resolve(__dirname, '../.tmp/freeze_date.js'));
freezeNodeDate('2026-10-15T10:00:00+08:00');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
const ALL_ERRS = [];
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const NOW = new Date();
const shift = (n) => ymd(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + n));
const DAY = shift(0), D1 = shift(-1);
const F1 = shift(2), F2 = shift(6);
const F3 = (NOW.getFullYear() + 1) + '-' + pad(NOW.getMonth() + 1) + '-' + pad(NOW.getDate());

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const p2 = (n) => String(n).padStart(2, '0');
  const k = (d) => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const now = new Date();
  const day = k(now), d1 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const f1 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2));
  const f2 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 6));
  const f3 = (now.getFullYear() + 1) + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lA', 'lB'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: {}, listenPos: { lA: { ch: 2, charIndex: 40, sentIndex: 2 } },
    finished: {}, bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: { [day]: 600, [f1]: 600 }, readEvents: [],
    listenLog: {
      [day]: 420, [d1]: 180,
      [f1]: 3600, [f2]: 7200, [f3]: 10800
    },
    listenBooks: { lA: 480, lB: 120 },
    listenBookDays: {
      [day]: { lA: 300, lB: 120 }, [d1]: { lA: 180 },
      [f1]: { lA: 3600 }, [f2]: { lB: 7200 }, [f3]: { lA: 10800 }
    },
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    seconds: 600, listenSeconds: 600,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  }));
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:lf', name: '听墨未来日测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB'].map((id) => ({
      id, sourceId: 'wn:lf', title: id === 'lA' ? '甲卷' : '乙卷', author: '试者',
      category: '试类', online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 4 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: () => ['风过竹林叶响成一片'],
    getChapterNotes: () => []
  });
}

async function scene(browser, arg) {
  arg = arg || {};
  const ctx = await browser.newContext({ viewport: { width: arg.width || 430, height: arg.height || 940 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => { errs.push('PAGEERROR ' + e.message); ALL_ERRS.push('PAGEERROR ' + e.message); });
  p.on('console', (m) => { if (m.type() === 'error') { errs.push('CONSOLE ' + m.text()); ALL_ERRS.push('CONSOLE ' + m.text()); } });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(seedState, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForSelector('.ink-card', { timeout: 8000 });
  await p.waitForTimeout(240);
  return { ctx, p, errs };
}

const stored = (p) => p.evaluate(() => localStorage.getItem('mojuan.state.v1') || '');
const fireAction = (p, action, val) => p.evaluate((a) => {
  const b = document.createElement('button');
  b.dataset.action = a.action;
  if (a.val !== undefined) b.dataset.val = a.val;
  document.body.appendChild(b);
  b.click();
  b.remove();
}, { action, val });

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 听墨总榜与近半年月柱');
  {
    const { ctx, p, errs } = await scene(browser);
    const ink = await p.evaluate(() => {
      const c = document.querySelector('.ink-card');
      return {
        stats: (c.querySelector('.ink-stats') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        cols: Array.from(c.querySelectorAll('.ink-m-col')).map((x) => ({
          title: x.getAttribute('title') || '', act: x.dataset.action || '', val: x.dataset.val || ''
        })),
        text: c.textContent.replace(/\s+/g, ' ').trim()
      };
    });
    ok('A1 总榜「听过 2 天 · 最长连听 2 天」不含未来日',
      /听过 2 天/.test(ink.stats) && /最长连听 2 天/.test(ink.stats), ink.stats);
    ok('A2 近半年月柱只给有真账的当月开门，未来月不立按钮',
      ink.cols.filter((x) => x.act === 'ink-month').length === 1
      && ink.cols.every((x) => !/1 小时|2 小时|3 小时/.test(x.title)), JSON.stringify(ink.cols));
    ok('A3 总榜说明仍说按卷听墨，不提未来日',
      !/1 小时|2 小时|3 小时/.test(ink.text), ink.text.slice(-160));

    await p.click('.ink-m-col.is-act');
    await p.waitForSelector('#inkMonth .im-card');
    await p.waitForTimeout(260);
    const im = await p.evaluate(() => {
      const c = document.querySelector('#inkMonth .im-card');
      return {
        sum: (c.querySelector('.im-sum') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        rows: Array.from(c.querySelectorAll('.im-book-row')).map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
        dayTips: Array.from(c.querySelectorAll('.im-row')).map((x) => x.getAttribute('title') || ''),
        text: c.textContent.replace(/\s+/g, ' ').trim()
      };
    });
    ok('A4 月明细汇总只算到今天：共 10 分钟 · 听过 2 天',
      /共 10 分钟/.test(im.sum) && /听过 2 天/.test(im.sum), im.sum);
    ok('A5 月报「这月听了哪几卷」只列甲卷 8 分钟、乙卷 2 分钟',
      im.rows.length === 2 && im.rows[0].includes('甲卷') && im.rows[0].includes('8 分钟')
      && im.rows[1].includes('乙卷') && im.rows[1].includes('2 分钟'), JSON.stringify(im.rows));
    ok('A6 月报日行 tooltip 不点名未来日的按卷听墨',
      im.dayTips.length === 2 && im.dayTips.every((t) => !/1 小时|2 小时|3 小时/.test(t)), JSON.stringify(im.dayTips));
    ok('A7 月报里没有未来日时长或「没记下是哪卷」的虚账',
      !/1 小时|2 小时|3 小时|没记下是哪卷/.test(im.text), im.text.slice(-220));
    const s0 = await stored(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(220);
    ok('A8 Esc 收月报逐键零写入', !(await p.evaluate(() => !!document.querySelector('#inkMonth'))) && await stored(p) === s0);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v239_360.png'), fullPage: true });
    await ctx.close();
  }

  console.log('\n[二] 听墨「一年」与岁末回望');
  {
    const { ctx, p, errs } = await scene(browser);
    await fireAction(p, 'open-ink-year');
    await p.waitForSelector('#inkYear .iy-card');
    await p.waitForTimeout(260);
    const iy = await p.evaluate(() => {
      const c = document.querySelector('#inkYear .iy-card');
      return {
        sum: (c.querySelector('.iy-sum') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        btns: Array.from(c.querySelectorAll('button[data-action="ink-year-day"]')).map((b) => b.getAttribute('title') || ''),
        nextDisabled: c.querySelector('[data-action="ink-year-step"][data-val="1"]').disabled,
        text: c.textContent.replace(/\s+/g, ' ').trim()
      };
    });
    ok('B1 听墨一年只算到今天：共 10 分钟 · 听过 2 天',
      /共 10 分钟/.test(iy.sum) && /听过 2 天/.test(iy.sum), iy.sum);
    ok('B2 一年里只有两个可按的格子，明年不凭空出现',
      iy.btns.length === 2 && iy.nextDisabled, JSON.stringify({ n: iy.btns.length, next: iy.nextDisabled }));
    ok('B3 一年格子 tooltip 不点名未来日',
      iy.btns.every((t) => !/1 小时|2 小时|3 小时/.test(t)), JSON.stringify(iy.btns));
    const yr = iy.text;
    ok('B4 一年按卷清单只有甲卷 8 分钟、乙卷 2 分钟',
      yr.includes('甲卷') && yr.includes('8 分钟') && yr.includes('乙卷') && yr.includes('2 分钟')
      && !/1 小时|2 小时|3 小时|没记下是哪卷/.test(yr), yr.slice(0, 260));
    await p.click('#inkYear .sh-backdrop', { force: true });
    await p.waitForTimeout(220);

    await fireAction(p, 'open-year-report');
    await p.waitForSelector('#yearReport .yr-card');
    await p.waitForTimeout(260);
    const y = await p.evaluate(() => {
      const c = document.querySelector('#yearReport .yr-card');
      return {
        hear: (c.querySelector('.yr-hear') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        lbooks: (c.querySelector('.yr-lbooks') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        text: c.textContent.replace(/\s+/g, ' ').trim()
      };
    });
    ok('B5 岁末回望听书行只算今天与昨天：10 分钟 · 2 天',
      /10 分钟/.test(y.text) && /2 天/.test(y.text) && !/1 小时|2 小时|3 小时/.test(y.hear), y.hear);
    ok('B6 年报「今年听了哪几卷」与月报一致，无未来日虚账',
      y.lbooks.includes('甲卷') && y.lbooks.includes('乙卷')
      && !/1 小时|2 小时|3 小时|没记下是哪卷/.test(y.lbooks), y.lbooks);
    await p.click('#yearReport button[data-action="close-year-report"]');
    await p.waitForTimeout(220);
    ok('B7 关闭按钮收年报逐键零写入', !(await p.evaluate(() => !!document.querySelector('#yearReport'))));
    await ctx.close();
  }

  console.log('\n[三] 读墨年历 / 月历、当天明细、卷详情');
  {
    const { ctx, p, errs } = await scene(browser, { theme: 'night' });
    const heat = await p.evaluate(() => {
      const r = document.querySelector('.read-log.heat');
      return {
        tops: (r.querySelector('.hm-top') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        tips: Array.from(r.querySelectorAll('.hm-cell')).map((x) => x.getAttribute('title') || '')
      };
    });
    ok('C1 读墨年历顶部「听过 2 天」不含未来日',
      /听过 2 天/.test(heat.tops) && !/听过 5 天/.test(heat.tops), heat.tops);
    ok('C2 读墨年历格子 tooltip 不点名未来日听墨',
      heat.tips.every((t) => !/1 小时|2 小时|3 小时/.test(t)), JSON.stringify(heat.tips.filter((t) => /1 小时|2 小时|3 小时/.test(t))));

    await fireAction(p, 'open-month-cal');
    await p.waitForSelector('#monthCal .mc-card');
    await p.waitForTimeout(260);
    const mc = await p.evaluate(() => {
      const c = document.querySelector('#monthCal .mc-card');
      return {
        sum: (c.querySelector('.mc-sum') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        tips: Array.from(c.querySelectorAll('.mc-day')).map((x) => x.getAttribute('title') || '')
      };
    });
    ok('C3 读墨月历汇总「另听 10 分钟（2 天）」不含未来日',
      /另听 10 分钟/.test(mc.sum) && /2 天/.test(mc.sum) && !/1 小时|2 小时|3 小时/.test(mc.sum), mc.sum);
    ok('C4 读墨月历格子 tooltip 不点名未来日听墨',
      mc.tips.every((t) => !/1 小时|2 小时|3 小时/.test(t)), JSON.stringify(mc.tips.filter((t) => /1 小时|2 小时|3 小时/.test(t))));
    const s0 = await stored(p);
    await p.click('#monthCal .mc-acts [data-action="close-month-cal"]');
    await p.waitForSelector('#monthCal', { state: 'detached', timeout: 4000 });
    ok('C5 关闭按钮收月历逐键零写入', await stored(p) === s0);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v239_night.png'), fullPage: true });

    /* 未来日直接叩当天明细的门：账上不认，不写「都是听的」也不列书名 */
    await fireAction(p, 'ink-day', F1);
    await p.waitForTimeout(220);
    const dd = await p.evaluate(() => {
      const c = document.querySelector('#dayDetail');
      return c ? c.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('C6 未来日叩当天明细，不摆听墨也不点名书名',
      dd.length > 0 && !/都是听的|这天听了哪几卷|甲卷|乙卷/.test(dd), dd.slice(0, 180));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);

    await p.evaluate(() => { location.hash = '#/book/lA'; });
    await p.waitForSelector('.detail-listen-days', { timeout: 8000 });
    const dl = await p.evaluate(() => document.querySelector('.detail-listen-days').textContent.replace(/\s+/g, ' ').trim());
    ok('C7 卷详情「听过的日子」不列未来日',
      !dl.includes('1 小时') && !dl.includes('3 小时') && !dl.includes('等 '), dl);
    ok('C8 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n听墨未来日账专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
