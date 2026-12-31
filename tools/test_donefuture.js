/* 墨卷 · 读竟与每日开卷的未来日账统一一道闸
   覆盖：备份里混进未来读完时间（钟点走快 / 换机时区）时，书肆「近期读竟」、
   书架「读竟」印章、墨斋「已竟」书架与年份 / 月份分组、读竟卡，以及每日开卷打卡
   全部走 doneDateOf / dayValid / checkinFuture 同一道闸：不印未来年月日、不造未来年、
   不抢「今天读完」的排位、不把未来那天接上连续天数；原键一字不动，360 与夜墨。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));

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
const TODAY = ymd(NOW);
const TODAY_MD = (NOW.getMonth() + 1) + ' 月 ' + NOW.getDate() + ' 日';
const FUT_Y = NOW.getFullYear() + 1;

function seedState(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const p2 = (n) => String(n).padStart(2, '0');
  const k = (d) => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const now = new Date();
  const day = k(now), d1 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const f1 = k(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const f3 = (now.getFullYear() + 1) + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
  const at = (key, h) => new Date(key + 'T' + p2(h) + ':10:00').getTime();
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lA', 'lB', 'lC'], lastRead: '', localBooks: [], pinned: [], bookTags: {},
    progress: { lA: { ch: 4, pct: 1 }, lB: { ch: 4, pct: 1 }, lC: { ch: 4, pct: 1 } },
    listenPos: {}, finished: {
      lA: { at: at(day, 10), ch: 4 },
      lB: { at: at(f1, 12), ch: 4 },
      lC: { at: at(f3, 18), ch: 4 }
    },
    bookmarks: {}, annotations: {}, bookNotes: {}, covers: {},
    readLog: { [day]: 600, [d1]: 300 }, readEvents: [],
    listenLog: {}, listenBooks: {}, listenBookDays: {},
    checkin: { last: f1, days: 12, streak: 9, hist: [d1, f1] },
    seconds: 900, listenSeconds: 0,
    webdav: { url: '', user: '', pass: '' },
    settings: { theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
  }));
}

function seedSource() {
  window.MJ.sources.register({
    id: 'wn:df', name: '读竟未来日测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => ['lA', 'lB', 'lC'].map((id) => ({
      id, sourceId: 'wn:df', title: id === 'lA' ? '甲卷' : (id === 'lB' ? '乙卷' : '丙卷'),
      author: '试者', category: '试类', online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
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
  await p.addInitScript(seedState, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate((h) => { location.hash = h; }, arg.hash || '#/store');
  await p.evaluate(() => window.dispatchEvent(new Event('hashchange')));
  await p.waitForSelector(arg.hash === '#/me' ? '.fin-item' : '.fin-recent', { timeout: 8000 });
  await p.waitForTimeout(240);
  return { ctx, p, errs };
}

const stored = (p) => p.evaluate(() => localStorage.getItem('mojuan.state.v1') || '');
const stateOf = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 书肆「近期读竟」与书架「读竟」印章');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360 });
    const rec = await p.evaluate(() => ({
      names: Array.from(document.querySelectorAll('.fin-recent-name')).map((x) => x.textContent.trim()),
      agos: Array.from(document.querySelectorAll('.fin-recent-ago')).map((x) => x.textContent.trim())
    }));
    ok('A1 近期读竟不把未来读完的卷排在最前，甲卷（今天读完）仍第一',
      rec.names.length === 3 && rec.names[0] === '《甲卷》', JSON.stringify(rec.names));
    ok('A2 近期读竟三卷都按「今天读完」摆，不印未来日期',
      rec.agos.length === 3 && rec.agos.every((x) => x === '今天读完'), JSON.stringify(rec.agos));
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v241_360.png'), fullPage: true });

    await p.evaluate(() => { location.hash = '#/shelf'; });
    await p.waitForSelector('.finish-stamp', { timeout: 8000 });
    const stamps = await p.evaluate(() => Array.from(document.querySelectorAll('.finish-stamp'))
      .map((x) => x.getAttribute('title') || ''));
    ok('A3 书架「读竟」印章的日期都落回今天，不印未来年月日',
      stamps.length === 3 && stamps.every((t) => t.includes(TODAY_MD) && !t.includes(String(FUT_Y))),
      JSON.stringify(stamps));
    ok('A4 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 墨斋「已竟」书架、年份分组与每日开卷打卡');
  {
    const { ctx, p, errs } = await scene(browser, { hash: '#/me', theme: 'night' });
    const me = await p.evaluate(() => {
      const fin = Array.from(document.querySelectorAll('.fin-item small')).map((x) => x.textContent.replace(/\s+/g, ' ').trim());
      return {
        fin,
        years: Array.from(document.querySelectorAll('.fin-year-tog')).map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
        coin: (document.querySelector('.profile-coin') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        sub: (document.querySelector('.profile-sub') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
        btn: (document.querySelector('.checkin-card button') || {}).textContent.replace(/\s+/g, ' ').trim() || ''
      };
    });
    ok('B1 已竟三卷都落回今天「M 月 D 日读完」，不印未来日期',
      me.fin.length === 3 && me.fin.every((t) => t.includes(TODAY_MD) && !t.includes(String(FUT_Y))),
      JSON.stringify(me.fin));
    ok('B2 已竟年份分组不凭空多出未来年',
      me.years.length > 0 && me.years.every((t) => !t.includes(String(FUT_Y))), JSON.stringify(me.years));
    ok('B3 未打卡的连续天数不认未来 streak：抬头显示「—」而非 9',
      me.coin.includes('—') && !me.coin.includes('9'), me.coin);
    ok('B4 未来「已开卷」不冒充今日已打卡，按钮仍可点',
      me.btn.includes('记一笔 · 今日开卷') && !me.btn.includes('今日已开卷'), me.btn);

    const before = await stateOf(p);
    await p.click('.checkin-card button');
    await p.waitForTimeout(240);
    const after = await stateOf(p);
    ok('B5 打卡真落盘：连续 1 天、累计天数不把未来那天加进来、last 回到今天',
      after.checkin.last === TODAY && after.checkin.streak === 1 && after.checkin.days === 12
      && before.checkin.days === 12, JSON.stringify(after.checkin));
    ok('B6 原键里的未来打卡记录一字未删',
      after.checkin.hist.includes(before.checkin.hist[1]) && after.checkin.hist.includes(TODAY),
      JSON.stringify(after.checkin.hist));
    const me2 = await p.evaluate(() => ({
      coin: (document.querySelector('.profile-coin') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
      btn: (document.querySelector('.checkin-card button') || {}).textContent.replace(/\s+/g, ' ').trim() || ''
    }));
    ok('B7 打卡后抬头与按钮立刻改说今天',
      me2.coin.includes('1') && me2.btn.includes('今日已开卷'), JSON.stringify(me2));

    const s0 = await stored(p);
    await p.click('.fin-item');
    await p.waitForSelector('#finishCard', { timeout: 4000 });
    await p.waitForTimeout(220);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(220);
    ok('B8 Esc 收读竟卡逐键零写入',
      !(await p.evaluate(() => !!document.querySelector('#finishCard'))) && await stored(p) === s0);
    await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v241_night.png'), fullPage: true });
    ok('B9 全程无 pageerror / console error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  if (ALL_ERRS.length) { console.log('\n页面错误：\n  ' + ALL_ERRS.join('\n  ')); fail += ALL_ERRS.length; }
  console.log('\n读竟与打卡未来日账专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
