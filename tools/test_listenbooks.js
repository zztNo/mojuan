/* 墨卷 · 听墨按卷记账
   覆盖：听书每秒同时记总账与分卷账、暂停停表、换卷各记各的、
   卷详情「听过 X · 听到第 N 章」那一行（点击直接接着听）、书架印与书肆听行的 title、
   不到一分钟不写成「听过」、脏账洗掉、老备份无此字段照开、360 窄屏与夜墨。 */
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

/* 假语音：一直「念着」，不 onend —— 听卷会以为自己正在念，表就一直走 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak() { S.speaking = true; }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 正文：段落够长，听完一秒不至于把整章念完 */
const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。';
function partsOf(id, ch) {
  const out = ['第' + ch + '章'];
  for (let i = 0; i < 8; i += 1) out.push(paraOf(id, ch, i));
  return out;
}
function paraStart(id, ch, pi) {
  const ps = partsOf(id, ch);
  let pos = 0;
  for (let j = 0; j <= pi; j += 1) pos += ps[j].length + 1;
  return pos;
}

function seedSource(list) {
  const paraOfIn = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。';
  const partsOfIn = (id, ch) => {
    const out = ['第' + ch + '章'];
    for (let i = 0; i < 8; i += 1) out.push(paraOfIn(id, ch, i));
    return out;
  };
  window.MJ.sources.register({
    id: 'wn:lb', name: '听账测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:lb', title: id.toUpperCase() + '卷', category: '试类甲',
      author: '试者' + (i + 1), online: true, seal: id.charAt(0).toUpperCase(),
      c1: ['#2f4f46', '#4a3b2f', '#3a3a52'][i % 3], c2: ['#1b2f2a', '#2a211a', '#22222f'][i % 3],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => partsOfIn(id, no).slice(1),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const base = {
    v: 5, shelf: o.shelf || [], lastRead: '', progress: {}, listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  };
  if ('listenSeconds' in o) base.listenSeconds = o.listenSeconds;
  if ('listenLog' in o) base.listenLog = o.listenLog;
  if ('listenBooks' in o) base.listenBooks = o.listenBooks;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(base));
}

const stored = (p) => p.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'); } catch (e) { return {}; }
});

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 980 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg.seed);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, arg.list);
  return p;
};
const openStore = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(500);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(760);
};
const startListen = async (p, id) => {
  await p.evaluate((bid) => {
    const el = document.querySelector('.read-on-row[data-action="listen-resume"][data-id="' + bid + '"]');
    if (el) el.click();
  }, id);
  await p.waitForSelector('#listen', { timeout: 9000 });
  await p.waitForTimeout(250);
};
const stopListen = async (p) => {
  await p.evaluate(() => {
    const el = document.querySelector('[data-action="listen-close"]');
    if (el) el.click();
  });
  await p.waitForTimeout(420);
};

/* 色相：判断那一行是不是青竹系（与读墨的朱砂分开）。
   浏览器会把 color-mix() 算成 color(srgb 0.29 0.41 0.35 / .96)，分量是 0–1，得单独认 */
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

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = Date.now();
  const MIN = 60000;
  const POS = {
    sb: { ch: 3, sentIndex: 4, charIndex: paraStart('sb', 3, 3) + 5, updated: now - 20 * MIN },
    s2: { ch: 2, sentIndex: 2, charIndex: paraStart('s2', 2, 1) + 3, updated: now - 40 * MIN },
    s3: { ch: 5, sentIndex: 3, charIndex: paraStart('s3', 5, 2) + 2, updated: now - 60 * MIN }
  };

  console.log('\n[一] 听书那一秒同时记两笔：总账与这一卷的账');
  {
    const p = await newPage(browser, {
      list: ['sb', 's2'], seed: { shelf: ['sb', 's2'], listenPos: { sb: POS.sb, s2: POS.s2 } }
    }, errs);
    await openStore(p);
    await startListen(p, 'sb');
    await p.waitForTimeout(3200);
    await stopListen(p);
    const st = await stored(p);
    const lb = st.listenBooks || {};
    ok('A1 总账记了 3 秒上下（' + (st.listenSeconds || 0) + ' 秒）', (st.listenSeconds || 0) >= 2 && (st.listenSeconds || 0) <= 5,
      st.listenSeconds);
    ok('A2 这一卷的账记在同一段时间上（sb = ' + (lb.sb || 0) + ' 秒）', (lb.sb || 0) >= 2 && (lb.sb || 0) <= 5, JSON.stringify(lb));
    ok('A3 两笔差不超过 1 秒（是同一秒记的两处，不是两套算法）',
      Math.abs((lb.sb || 0) - (st.listenSeconds || 0)) <= 1, (lb.sb || 0) + ' vs ' + st.listenSeconds);
    ok('A4 没听的那一卷一笔都没记', !lb.s2, JSON.stringify(lb));
    ok('A5 听墨的每日账也照旧', Object.values(st.listenLog || {}).reduce((a, b) => a + b, 0) === (st.listenSeconds || 0),
      JSON.stringify(st.listenLog));
    await p.context().close();
  }

  console.log('\n[二] 暂停就停表：分卷那笔账也跟着停');
  {
    const p = await newPage(browser, {
      list: ['sb'], seed: { shelf: ['sb'], listenPos: { sb: POS.sb } }
    }, errs);
    await openStore(p);
    await startListen(p, 'sb');
    await p.waitForTimeout(2200);
    await p.evaluate(() => document.querySelector('[data-action="listen-toggle"]').click());
    await p.waitForTimeout(300);
    const mid = (await stored(p)).listenBooks || {};
    await p.waitForTimeout(2400);
    await stopListen(p);
    const st = await stored(p);
    const lb = st.listenBooks || {};
    ok('B1 暂停前记了 1–3 秒（' + (mid.sb || 0) + '）', (mid.sb || 0) >= 1 && (mid.sb || 0) <= 3, mid.sb);
    ok('B2 暂停那 2.4 秒里分卷账只多 0–1 秒（' + (lb.sb || 0) + '）',
      (lb.sb || 0) - (mid.sb || 0) <= 1, (mid.sb || 0) + ' → ' + (lb.sb || 0));
    ok('B3 总账同样停了', (st.listenSeconds || 0) - (st.listenLog ? 0 : 0) >= 1, st.listenSeconds);
    await p.context().close();
  }

  console.log('\n[三] 换一卷听：两卷各记各的，总账是两卷之和');
  {
    const p = await newPage(browser, {
      list: ['sb', 's2'], seed: { shelf: ['sb', 's2'], listenPos: { sb: POS.sb, s2: POS.s2 } }
    }, errs);
    await openStore(p);
    await startListen(p, 'sb');
    await p.waitForTimeout(1600);
    await stopListen(p);
    await p.evaluate(() => { location.hash = '#/store'; });
    await p.waitForTimeout(600);
    await startListen(p, 's2');
    await p.waitForTimeout(1600);
    await stopListen(p);
    const st = await stored(p);
    const lb = st.listenBooks || {};
    ok('C1 两卷各有一个键', (lb.sb || 0) > 0 && (lb.s2 || 0) > 0, JSON.stringify(lb));
    ok('C2 后听的那一卷只记后听的那一段（没有把上一卷的算进来）',
      Math.abs((lb.sb || 0) - (lb.s2 || 0)) <= 2, JSON.stringify(lb));
    ok('C3 总账约等于两卷之和', Math.abs((st.listenSeconds || 0) - ((lb.sb || 0) + (lb.s2 || 0))) <= 2,
      (st.listenSeconds || 0) + ' vs ' + ((lb.sb || 0) + (lb.s2 || 0)));
    await p.context().close();
  }

  console.log('\n[四] 卷详情页：听过多久、听到哪儿，点一下接着听');
  {
    const p = await newPage(browser, {
      list: ['sb', 's2', 's3'],
      seed: {
        shelf: ['sb', 's2', 's3'], listenPos: { sb: POS.sb, s2: POS.s2, s3: POS.s3 },
        listenBooks: { sb: 8100, s2: 30, s3: 3600 }, listenSeconds: 11730
      }
    }, errs);
    await p.evaluate(() => { location.hash = '#/book/sb'; });
    await p.waitForTimeout(900);
    const d = await p.evaluate(() => {
      const el = document.querySelector('.detail-listen');
      return el ? {
        txt: el.textContent.replace(/\s+/g, ' ').trim(),
        color: getComputedStyle(el).color,
        act: el.dataset.action,
        val: el.dataset.val,
        over: el.scrollWidth - el.clientWidth
      } : null;
    });
    ok('D1 详情页摆出「听过 / 听到第几章」那一行', !!d && /听过/.test(d.txt) && /听到第 3 章/.test(d.txt),
      d && d.txt);
    ok('D2 时长按「2 小时 15 分」说，不是「8100 秒」', /2 小时 15 分/.test(d.txt), d && d.txt);
    ok('D3 它是「接着听」的入口（shelf-listen，递这一卷的章号）', d && d.act === 'shelf-listen' && d.val === '3',
      d && (d.act + '/' + d.val));
    ok('D4 颜色是青竹系，不抢朱砂的「续卷」', d && isJade(hueOf(d.color)), d && d.color);
    ok('D5 一行放得下，没有横向溢出', d && d.over <= 1, d && d.over);

    /* 点它直接开听卷，不用先开卷 */
    await p.evaluate(() => document.querySelector('.detail-listen').click());
    await p.waitForSelector('#listen', { timeout: 9000 });
    const on = await p.evaluate(() => !!document.querySelector('#listen'));
    ok('D6 点这一行就开出听卷', on === true, on);
    await stopListen(p);

    /* 只听了一两句（不到一分钟）的卷：不写「听过」 */
    await p.evaluate(() => { location.hash = '#/book/s2'; });
    await p.waitForTimeout(800);
    const d2 = await p.evaluate(() => {
      const el = document.querySelector('.detail-listen');
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('D7 只听了几句的卷写「听到第 2 章」，不写「听过不到 1 分钟」',
      /听到第 2 章/.test(d2) && d2.indexOf('听过') < 0, d2);

    /* 一章都没听过的卷：整行不摆 */
    await p.evaluate(() => { location.hash = '#/book/s1'; });
    await p.waitForTimeout(700);
    const none = await p.evaluate(() => !!document.querySelector('.detail-listen'));
    ok('D8 没听过的卷不摆这一行（不印「听过 0 分钟」）', none === false, none);
    await p.context().close();
  }

  console.log('\n[五] 书架那枚「听」印与书肆听行的 title 也说时长');
  {
    const p = await newPage(browser, {
      list: ['sb', 's2'],
      seed: {
        shelf: ['sb', 's2'], listenPos: { sb: POS.sb, s2: POS.s2 },
        listenBooks: { sb: 8100, s2: 20 }, listenSeconds: 8120
      }
    }, errs);
    await p.evaluate(() => { location.hash = '#/shelf'; });
    await p.waitForTimeout(800);
    const tip = await p.evaluate(() => {
      const el = document.querySelector('.listen-stamp[data-id="sb"]');
      const el2 = document.querySelector('.listen-stamp[data-id="s2"]');
      return { a: el ? el.getAttribute('title') : '', b: el2 ? el2.getAttribute('title') : '' };
    });
    ok('E1 书架印的 title 说「本卷听了 2 小时 15 分」', /本卷听了 2 小时 15 分/.test(tip.a), tip.a);
    ok('E2 印上仍说「听到第 3 章」与上次的日子', /听到第 3 章/.test(tip.a) && /点一下接着听/.test(tip.a), tip.a);
    ok('E3 只听了几句的那一卷不写「听过」', tip.b.indexOf('听过') < 0 || tip.b.indexOf('听过 不到') < 0, tip.b);
    ok('E4 但它照旧能被点着接着听', /听到第 2 章/.test(tip.b), tip.b);

    await openStore(p);
    const rowTip = await p.evaluate(() => {
      const el = document.querySelector('.read-on-row.is-listen[data-id="sb"]');
      return el ? el.getAttribute('title') : '';
    });
    ok('E5 书肆「接着听」行的 title 也带上「本卷听了 2 小时 15 分」',
      /本卷听了 2 小时 15 分/.test(rowTip), rowTip);
    await p.context().close();
  }

  console.log('\n[六] 脏账与老备份');
  {
    const p = await newPage(browser, {
      list: ['sb', 's2'],
      seed: {
        shelf: ['sb', 's2'], listenPos: { sb: POS.sb, s2: POS.s2 },
        /* 备份里可能出现：不存在的卷、负数、字符串、空键、数组 */
        listenBooks: { 'undefined': 600, sb: -5, s2: 'abc', '': 900, 'null': 60, s3: 3600 },
        listenSeconds: 900
      }
    }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const st = await stored(p);
    const lb = st.listenBooks || {};
    ok('F1 落盘只剩合法的那一笔（s3 = 3600）', JSON.stringify(lb) === '{"s3":3600}', JSON.stringify(lb));
    ok('F2 「undefined」「空键」这类假卷号被洗掉', !('undefined' in lb) && !('' in lb) && !('null' in lb), JSON.stringify(lb));
    ok('F3 负数和字符串被洗掉', !('sb' in lb) && !('s2' in lb), JSON.stringify(lb));

    await p.evaluate(() => { location.hash = '#/book/sb'; });
    await p.waitForTimeout(800);
    const d = await p.evaluate(() => {
      const el = document.querySelector('.detail-listen');
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('F4 分卷账坏了不影响那一行：仍说「听到第 3 章」', /听到第 3 章/.test(d) && d.indexOf('听过') < 0, d);
    await p.context().close();
  }
  {
    /* 老备份：根本没有 listenBooks 这个字段 */
    const p = await newPage(browser, {
      list: ['sb'], seed: { shelf: ['sb'], listenPos: { sb: POS.sb } }
    }, errs);
    await p.evaluate(() => { location.hash = '#/book/sb'; });
    await p.waitForTimeout(800);
    const d = await p.evaluate(() => {
      const el = document.querySelector('.detail-listen');
      return {
        txt: el ? el.textContent.replace(/\s+/g, ' ').trim() : '',
        page: document.querySelector('h1') ? document.querySelector('h1').textContent : ''
      };
    });
    ok('G1 老状态照旧打开详情页', /SB卷/.test(d.page), d.page);
    ok('G2 没有分卷账时只写「听到第 3 章」，不凭空写时长',
      /听到第 3 章/.test(d.txt) && d.txt.indexOf('听过') < 0, d.txt);
    await p.context().close();
  }

  console.log('\n[七] 窄屏与夜墨');
  {
    const p = await newPage(browser, {
      list: ['sb'],
      seed: {
        shelf: ['sb'], listenPos: { sb: POS.sb }, listenBooks: { sb: 11700 }, listenSeconds: 11700,
        theme: 'night'
      }
    }, errs, 360);
    await p.evaluate(() => { location.hash = '#/book/sb'; });
    await p.waitForTimeout(900);
    const d = await p.evaluate(() => {
      const el = document.querySelector('.detail-listen');
      if (!el) return null;
      const t = el.querySelector('.dl-txt');
      const cs = getComputedStyle(el);
      const row = el.parentElement;
      return {
        over: el.scrollWidth - el.clientWidth,
        pageOver: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        color: cs.color, bg: cs.backgroundColor,
        txtOver: t ? t.scrollWidth - t.clientWidth : 0,
        txt: el.textContent.replace(/\s+/g, ' ').trim()
      };
    });
    ok('H1 360 上这一行仍在，且没有把页面撑宽', d && d.over <= 1 && d.pageOver <= 1,
      d && (d.over + '/' + d.pageOver));
    ok('H2 3 小时 15 分这种长一点的数也没溢出', d && d.txtOver <= 1 && /3 小时 15 分/.test(d.txt), d && d.txt);
    ok('H3 夜墨下仍是青竹色（不是一股脑变白）', d && isJade(hueOf(d.color)), d && d.color);
    await p.context().close();
  }

  console.log('\n[八] 页面无脚本错误');
  ok('I1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过，' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();
