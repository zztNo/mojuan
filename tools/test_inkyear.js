/* 墨卷 · 听墨「一年」热力图
   覆盖：入口与开图、一整年的格子 / 分档 / 也读了 / 今天 / 未来 / 补白 / 月份标签、
   只在有账的年份之间翻年、点一格回到当天明细、Esc / 遮罩 / 关闭、
   老备份（只有总账）与脏账（未来日、非法键、负数、不足一分钟）、
   360 横滑、夜墨、会话态不进 storage、既有页面无页面错误。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));
const { freezeNodeDate, freezePageDate } = require(path.resolve(__dirname, '../.tmp/freeze_date.js'));
freezeNodeDate('2026-10-15T10:00:00+08:00');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; }, addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; },
    cancel() { S.speaking = false; }, speak() { S.speaking = true; }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:iy', name: '听墨一年测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:iy', title: id.toUpperCase() + '卷', category: '试类丙',
      author: '试者' + (i + 1), online: true, seal: id.charAt(0).toUpperCase(),
      c1: ['#2f4f46', '#4a3b2f', '#3a3a52'][i % 3], c2: ['#1b2f2a', '#2a211a', '#22222f'][i % 3],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => Array.from({ length: 8 }, (_, i) =>
      '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + no + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。'),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const base = {
    v: 5, shelf: o.shelf || [], lastRead: '', progress: {}, listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: o.paper || 'xuan', fs: 19, lh: 2, rate: 1 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  };
  ['listenSeconds', 'listenLog', 'listenBooks', 'seconds', 'readLog'].forEach((k) => {
    if (k in o) base[k] = o[k];
  });
  localStorage.setItem('mojuan.state.v1', JSON.stringify(base));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 980 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(freezePageDate, '2026-10-15T10:00:00+08:00');
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg.seed);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, arg.list);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(620);
  return p;
};

const hueOf = (rgb) => {
  const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(rgb || '');
  const s = /^color\(srgb ([\d.eE+-]+) ([\d.eE+-]+) ([\d.eE+-]+)/.exec(rgb || '');
  const hex = /^#([\da-f]{6})$/i.exec(rgb || '');
  let r, g, b;
  if (m) { r = +m[1]; g = +m[2]; b = +m[3]; }
  else if (s) { r = +s[1] * 255; g = +s[2] * 255; b = +s[3] * 255; }
  else if (hex) { r = parseInt(hex[1].slice(0, 2), 16); g = parseInt(hex[1].slice(2, 4), 16); b = parseInt(hex[1].slice(4, 6), 16); }
  else return -1;
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.02) return -1;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
};
const isJade = (h) => h >= 60 && h <= 215;

const readIY = (p) => p.evaluate(() => {
  const root = document.querySelector('#inkYear .iy-card');
  if (!root) return null;
  const cells = Array.from(root.querySelectorAll('.iy-grid .iy-cell'));
  const sc = root.querySelector('.iy-scroll');
  const cls = (n) => cells.filter((c) => c.classList.contains(n)).length;
  const step = (v) => {
    const b = root.querySelector('.iy-acts [data-val="' + v + '"]');
    return b ? !!b.disabled : null;
  };
  return {
    title: (root.querySelector('.iy-title') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
    sum: (root.querySelector('.iy-sum') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
    sumColor: root.querySelector('.iy-sum b') ? getComputedStyle(root.querySelector('.iy-sum b')).color : '',
    foot: (root.querySelector('.iy-foot') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
    legend: (root.querySelector('.iy-legend') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
    prevDisabled: step('-1'), nextDisabled: step('1'),
    cols: root.querySelectorAll('.iy-grid .iy-col').length,
    perCol: root.querySelector('.iy-grid .iy-col') ? root.querySelector('.iy-grid .iy-col').children.length : 0,
    months: Array.from(root.querySelectorAll('.iy-months span')).map((s) => s.textContent.trim()).filter(Boolean),
    cells: cells.length, out: cls('is-out'), future: cls('is-future'),
    today: cls('is-today'), both: cls('is-both'),
    btns: Array.from(root.querySelectorAll('button[data-action="ink-year-day"]')).map((b) => ({
      val: b.dataset.val, cls: b.className, title: b.getAttribute('title') || '',
      bg: getComputedStyle(b).backgroundColor
    })),
    text: root.textContent.replace(/\s+/g, ' ').trim(),
    right: Math.round(root.getBoundingClientRect().right),
    left: Math.round(root.getBoundingClientRect().left),
    scroll: sc ? { cw: sc.clientWidth, sw: sc.scrollWidth } : null
  };
});

const pageOver = (p) => p.evaluate(() =>
  Math.max(0, document.documentElement.scrollWidth - window.innerWidth));

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const errs = [];
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (t) => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const dayMs = 86400000;
  const now = Date.now();
  const Y = new Date(now).getFullYear();
  const T0 = ymd(now);
  const d = (y, m, day) => y + '-' + pad(m) + '-' + pad(day);
  const dd = (n) => ymd(new Date(now - n * dayMs));
  const FUT = ymd(new Date(now + 3 * dayMs));
  const K = {
    lv4: dd(5), lv3: dd(4), lv2a: dd(3), lv1a: dd(2), lv1b: dd(60),
    lv2b: dd(10), lv2c: dd(30), today: T0
  };
  const WANT = [K.lv1b, K.lv2c, K.lv2b, K.lv4, K.lv3, K.lv2a, K.lv1a, K.today];
  const L1 = d(Y - 1, 6, 5), L2 = d(Y - 1, 6, 6), L3 = d(Y - 1, 11, 20);
  const P1 = d(Y - 2, 2, 2);
  const jan1 = new Date(Y, 0, 1), dec31 = new Date(Y, 11, 31);
  const start = new Date(jan1.getTime() - jan1.getDay() * dayMs);
  const end = new Date(dec31.getTime() + (6 - dec31.getDay()) * dayMs);
  const WEEKS = Math.floor((end.getTime() - start.getTime()) / dayMs / 7) + 1;

  const LOG = {
    [K.lv1b]: 600, [K.lv2c]: 900, [K.lv2b]: 1800, [K.lv4]: 6000,
    [K.lv3]: 3600, [K.lv2a]: 1800, [K.lv1a]: 600, [K.today]: 1500,
    [L1]: 1200, [L2]: 600, [L3]: 3000, [P1]: 1800,
    /* 脏账：未来日、明年、非法键、负数、字符串数字 */
    [FUT]: 9999, [d(Y + 1, 1, 3)]: 9999, 'x-not-a-date': 5000,
    '2026-13-45': 5000, [dd(20)]: -800
  };
  const MAIN = {
    shelf: ['s1', 's2', 's3'],
    listenSeconds: 30000,
    listenBooks: { s1: 16000, s2: 9000, s3: 5000 },
    listenLog: LOG,
    readLog: { [K.lv3]: 1200, [K.lv2b]: 300 },
    listenPos: { s1: { ch: 3, sentIndex: 2, charIndex: 40, updated: now - 60000 } }
  };
  const open = async (p) => {
    await p.evaluate(() => document.querySelector('[data-action="open-ink-year"]').click());
    await p.waitForSelector('#inkYear .iy-card', { timeout: 6000 });
    await p.waitForTimeout(120);
  };

  console.log('\n[一] 入口与这一整年的格子');
  {
    const p = await newPage(browser, { list: ['s1', 's2', 's3'], seed: MAIN }, errs);
    const head = await p.evaluate(() => {
      const sec = Array.from(document.querySelectorAll('.section-title')).find((t) => t.textContent.trim() === '听墨');
      const h = sec ? sec.closest('.section').querySelector('.ink-head') : null;
      return h ? {
        acts: Array.from(h.querySelectorAll('button')).map((b) => b.dataset.action),
        text: h.textContent.replace(/\s+/g, ' ').trim()
      } : null;
    });
    ok('A1 「听墨」节在，标题右边「一年」与「回望」两扇门都在',
      head && head.acts.join(',') === 'open-ink-year,open-year-report', head && JSON.stringify(head.acts));
    ok('A2 累计那笔总账没被挤掉', head && head.text.includes('累计'), head && head.text);
    const keysBefore = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort());
    await open(p);
    const a = await readIY(p);
    ok('A3 点「一年」浮层开得起来，抬头写年份与「听墨一年」',
      a && a.title.includes(String(Y) + ' 年') && a.title.includes('听墨一年') && a.title.includes('今年'), a && a.title);
    ok('A4 汇总：共 4 小时 40 分 · 听过 8 天 · 最长连听 4 天',
      a && /共 4 小时 40 分/.test(a.sum) && /听过 8 天/.test(a.sum) && /最长连听 4 天/.test(a.sum), a && a.sum);
    ok('A5 汇总里的数字是青竹', a && isJade(hueOf(a.sumColor)), a && a.sumColor);
    ok('A6 整年按周铺开：' + WEEKS + ' 列 × 7 行', a && a.cols === WEEKS && a.perCol === 7,
      a && [a.cols, a.perCol].join(' / '));
    ok('A7 十二个月份标签一个不少', a && a.months.join(',') === Array.from({ length: 12 }, (_, i) => (i + 1) + '月').join(','),
      a && a.months.join(','));
    ok('A8 有账的八天才是按钮，别的都是装饰', a && a.btns.length === 8 && a.btns.every((b) => WANT.indexOf(b.val) >= 0),
      a && JSON.stringify(a.btns.map((b) => b.val)));
    ok('A9 四档深浅按同一把尺子（100/60/30/10 分钟）', a && (() => {
      const lv = (k) => { const b = a.btns.find((x) => x.val === k); return b ? (/\blv(\d)\b/.exec(b.cls) || [])[1] : ''; };
      return lv(K.lv4) === '4' && lv(K.lv3) === '3' && lv(K.lv2a) === '2'
        && lv(K.lv1a) === '1' && lv(K.lv1b) === '1' && lv(K.today) === '2';
    })(), a && JSON.stringify(a.btns.map((b) => [b.val, (/\blv(\d)\b/.exec(b.cls) || [])[1]])));
    ok('A10 最深那格是实色青竹', a && (() => {
      const b = a.btns.find((x) => x.val === K.lv4); return b && isJade(hueOf(b.bg));
    })(), a && (a.btns.find((x) => x.val === K.lv4) || {}).bg);
    ok('A11 也读了的两天点朱砂，其余不点', a && a.both === 2
      && a.btns.filter((b) => b.cls.includes('is-both')).map((b) => b.val).sort().join(',')
        === [K.lv3, K.lv2b].sort().join(','), a && JSON.stringify(a.btns.filter((b) => b.cls.includes('is-both')).map((b) => b.val)));
    ok('A12 今天那一格描了边', a && a.today === 1, a && a.today);
    /* 年末最后一天时今年内已无 future 格，只有跨年的 is-out 补白；两类都不染色、不立按钮 */
    const futureOK = await p.evaluate(() => {
      const cells = Array.from(document.querySelectorAll(
        '#inkYear .iy-grid .iy-cell.is-future, #inkYear .iy-grid .iy-cell.is-out'));
      return cells.length > 0 && cells.every((c) => !c.matches('button') && !/\blv\d\b/.test(c.className));
    });
    ok('A13 未来日留虚框、头尾补白不染色', futureOK, a && [a.future, a.out].join(' / '));
    ok('A14 图例五档青竹 + 「也读了」说明', a && a.legend.includes('少') && a.legend.includes('多') && a.legend.includes('也读了'), a && a.legend);
    ok('A15 页脚说清点一卷接着听、格子悬停点名与读墨年历口径不同',
      a && a.foot.includes('点一卷接着听') && a.foot.includes('格子悬停点名') && a.foot.includes('读墨年历'), a && a.foot);
    ok('A16 浮层里一列书名都不编', a && !a.text.includes('S1卷') && !a.text.includes('S2卷'), a && a.text.slice(0, 120));
    ok('A17 每格 title 写明那天听了多久、可点开', a && a.btns.every((b) => /听 /.test(b.title) && b.title.includes('点开看这天的细节')),
      a && JSON.stringify(a.btns.slice(0, 2).map((b) => b.title)));
    ok('A18 读墨年历还在，没被这张图顶掉', await p.evaluate(() =>
      Array.from(document.querySelectorAll('.section-title')).some((t) => t.textContent.trim() === '读墨年历')));
    ok('A19 430 宽不撑破页面', a && a.left >= 0 && a.right <= 430 && (await pageOver(p)) <= 1,
      a && [a.left, a.right, await pageOver(p)].join(' / '));
    ok('A20 开图后主干已让开（inert）', await p.evaluate(() =>
      !!document.querySelector('#view') && document.querySelector('#view').hasAttribute('inert')));
    const keysAfter = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort());
    ok('A21 不往 storage 里添新字段', keysBefore.join(',') === keysAfter.join(','),
      [keysBefore.join(','), keysAfter.join(',')].join(' → '));

    console.log('\n[二] 只在有账的年份之间翻年');
    ok('B1 今年是最后一年：往后禁用、往前可翻', a && a.nextDisabled === true && a.prevDisabled === false,
      a && [a.prevDisabled, a.nextDisabled].join(','));
    await p.evaluate(() => document.querySelector('#inkYear .iy-acts [data-val="-1"]').click());
    await p.waitForTimeout(120);
    const b = await readIY(p);
    ok('B2 往前一年，抬头换成年份且不再写「今年」',
      b && b.title.includes(String(Y - 1) + ' 年') && !b.title.includes('今年'), b && b.title);
    ok('B3 去年共 1 小时 20 分 · 听过 3 天 · 最长连听 2 天',
      b && /共 1 小时 20 分/.test(b.sum) && /听过 3 天/.test(b.sum) && /最长连听 2 天/.test(b.sum), b && b.sum);
    ok('B4 去年只三格可按，都落在去年', b && b.btns.length === 3
      && b.btns.map((x) => x.val).sort().join(',') === [L1, L2, L3].sort().join(','),
      b && JSON.stringify(b.btns.map((x) => x.val)));
    ok('B5 今年那些格子没被带过去', b && b.btns.every((x) => x.val.slice(0, 4) === String(Y - 1)), b && JSON.stringify(b.btns.map((x) => x.val)));
    await p.evaluate(() => document.querySelector('#inkYear .iy-acts [data-val="-1"]').click());
    await p.waitForTimeout(120);
    const c = await readIY(p);
    ok('B6 再往前到前年，往前那枚禁用', c && c.prevDisabled === true && !c.nextDisabled,
      c && [c.prevDisabled, c.nextDisabled].join(','));
    ok('B7 前年只有一天，30 分钟', c && c.btns.length === 1 && c.btns[0].val === P1 && /共 30 分钟/.test(c.sum),
      c && [JSON.stringify(c.btns), c.sum].join(' / '));
    await p.evaluate(() => document.querySelector('#inkYear .iy-acts [data-val="1"]').click());
    await p.evaluate(() => document.querySelector('#inkYear .iy-acts [data-val="1"]').click());
    await p.waitForTimeout(120);
    const back = await readIY(p);
    ok('B8 往后两下回到今年，八格一格不少', back && back.title.includes(String(Y) + ' 年') && back.btns.length === 8,
      back && [back.title, back.btns.length].join(' / '));
    ok('B9 未来日没能凭空造出明年（往后始终禁用）', back && back.nextDisabled === true, back && back.nextDisabled);

    console.log('\n[三] 点一格 → 当天细节，收尾的三条路');
    await p.evaluate((k) => document.querySelector('#inkYear button[data-action="ink-year-day"][data-val="' + k + '"]').click(), K.today);
    await p.waitForSelector('#dayDetail .dd-card', { timeout: 6000 });
    await p.waitForTimeout(460);
    const ddTxt = await p.evaluate(() => ({
      sum: (document.querySelector('#dayDetail .dd-sum') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
      empty: (document.querySelector('#dayDetail .dd-empty') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
      iy: !!document.querySelector('#inkYear'),
      head: (document.querySelector('#dayDetail .sh-head b') || {}).textContent.trim() || ''
    }));
    ok('C1 点今天那格，一年浮层收起、当天明细开起来', !ddTxt.iy && !!ddTxt.head, JSON.stringify(ddTxt));
    ok('C2 明细写「都是听的」，没把读墨混进来', ddTxt.empty.includes('都是听的') && ddTxt.sum.includes('都是听的'),
      [ddTxt.sum, ddTxt.empty].join(' / '));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(460);
    ok('C3 Esc 关掉当天明细', await p.evaluate(() => !document.querySelector('#dayDetail')));

    await open(p);
    await p.evaluate(() => document.querySelector('#inkYear .sh-backdrop').click());
    await p.waitForTimeout(460);
    ok('C4 点遮罩也能关', await p.evaluate(() => !document.querySelector('#inkYear')));
    await open(p);
    await p.evaluate(() => document.querySelector('#inkYear [data-action="close-ink-year"]:not(.sh-backdrop)').click());
    await p.waitForTimeout(460);
    ok('C5 抬头关闭按钮也能关', await p.evaluate(() => !document.querySelector('#inkYear')));
    await open(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(460);
    ok('C6 Esc 也能直接关掉一年浮层', await p.evaluate(() => !document.querySelector('#inkYear')));
    ok('C7 关掉后主干恢复可用', await p.evaluate(() =>
      !!document.querySelector('#view') && !document.querySelector('#view').hasAttribute('inert')));
    await p.close();
  }

  console.log('\n[四] 边界：算不清、不该显摆的，一律不摆');
  {
    const p = await newPage(browser, {
      list: ['s1'], seed: { shelf: ['s1'], listenSeconds: 9000, listenBooks: { s1: 9000 }, listenLog: {} }
    }, errs);
    const has = await p.evaluate(() => !!document.querySelector('[data-action="open-ink-year"]'));
    ok('E1 只有总账、没记下日子的老备份仍能开门', has);
    if (has) {
      await open(p);
      const e = await readIY(p);
      ok('E2 老实说「这笔总账没记下是哪一天听的」', e && e.sum.includes('没记下是哪一天'), e && e.sum);
      ok('E3 一片空格，一格都不乱点', e && e.btns.length === 0 && e.cells === e.cols * 7, e && [e.btns.length, e.cells].join(' / '));
      ok('E4 只有今年可看，两端都禁用', e && e.prevDisabled && e.nextDisabled, e && [e.prevDisabled, e.nextDisabled].join(','));
    }
    await p.close();
    const p2 = await newPage(browser, {
      list: ['s1'], seed: { shelf: ['s1'], listenSeconds: 30, listenBooks: {}, listenLog: { [T0]: 30 } }
    }, errs);
    ok('E5 整卷账不到一分钟，「听墨」整节不摆，也就没有「一年」入口',
      await p2.evaluate(() => !document.querySelector('[data-action="open-ink-year"]')));
    await p2.close();
    const p3 = await newPage(browser, { list: ['s1', 's2', 's3'], seed: MAIN }, errs);
    await open(p3);
    const e3 = await readIY(p3);
    ok('E6 未来日 / 明年 / 非法键 / 负数都不立按钮',
      e3 && e3.btns.length === 8 && e3.btns.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.val) && WANT.indexOf(x.val) >= 0),
      e3 && JSON.stringify(e3.btns.map((x) => x.val)));
    ok('E7 未来那些格子只留虚框，不写假的时长',
      e3 && e3.btns.every((x) => x.val <= T0), e3 && JSON.stringify(e3.btns.map((x) => x.val)));
    await p3.close();
    const p4 = await newPage(browser, {
      list: ['s1'], seed: Object.assign({}, MAIN, { listenBooks: undefined, shelf: ['s1'] })
    }, errs);
    await open(p4);
    ok('E8 老备份没有 listenBooks，一年照看不误', !!(await readIY(p4)));
    await p4.close();
  }

  console.log('\n[五] 360 窄屏与夜墨');
  {
    const p = await newPage(browser, { list: ['s1', 's2', 's3'], seed: MAIN }, errs, 360);
    await open(p);
    const n = await readIY(p);
    ok('F1 360 下浮层不撑破页面', n && n.left >= 0 && n.right <= 360 && (await pageOver(p)) <= 1,
      n && [n.left, n.right, await pageOver(p)].join(' / '));
    ok('F2 一年的图自身横着滑，格子没被压扁', n && n.scroll && n.scroll.sw > n.scroll.cw && n.cols === WEEKS,
      n && JSON.stringify(n.scroll));
    ok('F3 三枚翻年/关闭按钮都还在', await p.evaluate(() =>
      document.querySelectorAll('#inkYear .iy-acts button').length === 3));
    ok('F8 窄屏页脚提示可以左右滑动', n && n.foot.includes('左右滑动看全年'), n && n.foot);
    const hb = await p.evaluate(() => {
      const t = document.querySelector('#inkYear .iy-title');
      const a = document.querySelector('#inkYear .iy-acts');
      const i = t.querySelector('i');
      return { tr: Math.round(t.getBoundingClientRect().right), al: Math.round(a.getBoundingClientRect().left),
        tagHidden: i ? getComputedStyle(i).display === 'none' : false,
        txt: t.textContent.replace(/\s+/g, ' ').trim() };
    });
    ok('F11 360 抬头不压翻年按钮，「今年」签收起后年份仍在',
      hb.tr <= hb.al + 1 && hb.tagHidden && hb.txt.includes(String(Y) + ' 年'), JSON.stringify(hb));
    await p.close();

    const w = await newPage(browser, { list: ['s1', 's2', 's3'], seed: MAIN }, errs, 760);
    await open(w);
    const wide = await readIY(w);
    const cardW = await w.evaluate(() => Math.round(document.querySelector('#inkYear .iy-card').getBoundingClientRect().width));
    ok('F9 宽屏卡片撑到 680，一年 53 列不必横滑', wide && cardW >= 640
      && wide.scroll && wide.scroll.sw <= wide.scroll.cw + 1,
      wide && [cardW, JSON.stringify(wide.scroll)].join(' / '));
    ok('F10 宽屏十二个月份标签一个不少', wide && wide.months.length === 12, wide && wide.months.join(','));
    await w.close();

    const q = await newPage(browser, {
      list: ['s1', 's2', 's3'], seed: Object.assign({}, MAIN, { theme: 'night', paper: 'night' })
    }, errs);
    await open(q);
    const g = await readIY(q);
    ok('F4 夜墨下最深那格仍是青竹', g && (() => {
      const b = g.btns.find((x) => x.val === K.lv4); return b && isJade(hueOf(b.bg));
    })(), g && (g.btns.find((x) => x.val === K.lv4) || {}).bg);
    ok('F5 夜墨下汇总数字提亮且仍是青竹', g && isJade(hueOf(g.sumColor)), g && g.sumColor);
    ok('F6 夜墨下「也读了」朱砂点还在', g && g.both === 2, g && g.both);
    await q.close();
  }

  console.log('\n[六] 页面无报错');
  ok('G1 全程没有 pageerror / console error', errs.length === 0, errs.slice(0, 4).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
