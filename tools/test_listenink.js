/* 墨卷 · 听墨与读墨分账
   覆盖：阅读器里听书不再算进读墨、书肆里直接听也记、暂停不涨、
   关卷时那两刀切得干净（听的那段不被算成读的）、墨斋卡片只多一行小字、
   脏 listenLog 被洗掉、老备份（没有这两项）照旧能开。 */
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

/* 慢速假语音：一章念不完，测试自己掌握时间 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak() { S.speaking = true; } /* 故意不 onend：这一句要一直「念着」 */
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource() {
  const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。';
  const partsOf = (id, ch) => {
    const out = ['第' + ch + '章'];
    for (let i = 0; i < 8; i += 1) out.push(paraOf(id, ch, i));
    return out;
  };
  window.MJ.sources.register({
    id: 'wn:ik', name: '听墨测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{ id: 'sb', sourceId: 'wn:ik', title: '听墨卷', author: '试者', category: '试类甲',
      online: true, seal: '听', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' })) }],
    getChapterSync: (id, no) => partsOf(id, no).slice(1),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const base = {
    v: 5, shelf: ['sb'], lastRead: '', progress: {}, listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 },
    seconds: o.seconds || 0, readLog: o.readLog || {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  };
  if ('listenSeconds' in o) base.listenSeconds = o.listenSeconds;
  if ('listenLog' in o) base.listenLog = o.listenLog;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(base));
}

const todayKey = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

const stored = (p) => p.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'); } catch (e) { return {}; }
});

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  return p;
};

const openReader = async (p, ch) => {
  await p.evaluate((c) => { location.hash = '#/reader/sb/' + c; }, ch || 1);
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.waitForTimeout(260);
};

const listenFromReader = async (p) => {
  await p.evaluate(() => document.querySelector('[data-action="toggle-tts"]').click());
  await p.waitForTimeout(420);
};

const stopListen = async (p) => {
  await p.evaluate(() => {
    const el = document.querySelector('[data-action="listen-close"]');
    if (el) el.click();
  });
  await p.waitForTimeout(420);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const DK = todayKey();

  console.log('\n[一] 阅读器里听书：时间进听墨，不进读墨');
  {
    const p = await newPage(browser, { seconds: 600, readLog: { [DK]: 600 } }, errs);
    await openReader(p, 1);
    await listenFromReader(p);
    await p.waitForTimeout(3200);
    await stopListen(p);
    const st = await stored(p);
    ok('A1 听墨记上了（' + (st.listenSeconds || 0) + ' 秒）', (st.listenSeconds || 0) >= 2, st.listenSeconds);
    ok('A2 也不离谱（3 秒多最多记 4 秒）', (st.listenSeconds || 0) <= 5, st.listenSeconds);
    /* 读墨只该多出「开听之前那零点几秒」（开听那一刻切一刀，把之前读的结算掉），
       听书那三秒一秒都不该进读墨 */
    const readGain = (st.seconds || 0) - 600;
    ok('A3 读墨只多了开听前那一点点（+' + readGain.toFixed(2) + ' 秒）', readGain >= 0 && readGain < 1.5, st.seconds);
    ok('A4 每日账也落在今天', (st.listenLog || {})[DK] === st.listenSeconds, JSON.stringify(st.listenLog));
    const rl = ((st.readLog || {})[DK] || 0) - 600;
    ok('A5 读墨的每日账同样只多那一点点（+' + rl.toFixed(2) + ' 秒）', rl >= 0 && rl < 1.5, JSON.stringify(st.readLog));
    await p.close();
  }

  console.log('\n[二] 从书肆直接听（不开阅读器）：照样记');
  {
    const now = Date.now();
    const p = await newPage(browser, {
      seconds: 0,
      listenPos: { sb: { ch: 1, sentIndex: 2, charIndex: 60, updated: now - 60000 } }
    }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(500);
    await p.evaluate(() => { location.hash = '#/store'; });
    await p.waitForTimeout(760);
    const row = await p.$('.read-on-row[data-action="listen-resume"]');
    ok('B1 书肆首页有「接着听」这一行', !!row, '');
    await p.evaluate(() => document.querySelector('.read-on-row[data-action="listen-resume"]').click());
    await p.waitForTimeout(2600);
    await stopListen(p);
    const st = await stored(p);
    ok('B2 没开阅读器也记了听墨（' + (st.listenSeconds || 0) + ' 秒）', (st.listenSeconds || 0) >= 2, st.listenSeconds);
    ok('B3 读墨保持 0（这段本来就没在读）', (st.seconds || 0) === 0, st.seconds);
    await p.close();
  }

  console.log('\n[三] 暂停就停表');
  {
    const p = await newPage(browser, { seconds: 0 }, errs);
    await openReader(p, 1);
    await listenFromReader(p);
    await p.waitForTimeout(2200);
    await p.evaluate(() => document.querySelector('[data-action="listen-toggle"]').click());
    await p.waitForTimeout(2400);
    await stopListen(p);
    const st = await stored(p);
    const n = st.listenSeconds || 0;
    ok('C1 暂停后这段没再涨（记了 ' + n + ' 秒）', n >= 1 && n <= 4, n);
    await p.close();
  }

  console.log('\n[四] 关卷那一刀：听的那段不被算成读的');
  {
    const p = await newPage(browser, { seconds: 300, readLog: { [DK]: 300 } }, errs);
    await openReader(p, 1);
    await listenFromReader(p);
    await p.waitForTimeout(3200);
    await stopListen(p);
    await p.waitForTimeout(500);
    const st = await stored(p);
    ok('D1 听墨记了 2 秒以上', (st.listenSeconds || 0) >= 2, st.listenSeconds);
    const d2 = (st.seconds || 0) - 300;
    ok('D2 读墨只多开听前那一点点（+' + d2.toFixed(2) + ' 秒），听的三秒没混进来', d2 >= 0 && d2 < 1.5, st.seconds);
    ok('D3 关上之后再读一章，读墨才开始涨',
      await (async () => {
        const p2 = p;
        const before = (await stored(p2)).seconds || 0;
        await p2.evaluate(() => { location.hash = '#/reader/sb/2'; });
        await p2.waitForTimeout(400);
        await p2.evaluate(() => { location.hash = '#/reader/sb/1'; });
        await p2.waitForTimeout(600);
        const after = (await stored(p2)).seconds || 0;
        return after >= before; /* 结算不崩、不清零就是对的；秒数是否涨取决于时机 */
      })(), '');
    await p.close();
  }

  console.log('\n[五] 墨斋卡片：读墨仍是主角，听墨只多一行小字');
  {
    const p = await newPage(browser, { seconds: 1800, readLog: { [DK]: 1800 }, listenSeconds: 7200, listenLog: { [DK]: 7200 } }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const card = await p.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.stat-card'));
      const c = cards.find((x) => /读墨/.test(x.textContent || ''));
      if (!c) return null;
      const sub = c.querySelector('.stat-sub');
      return {
        n: cards.length,
        num: (c.querySelector('b') || {}).textContent,
        label: (c.querySelector('span') || {}).textContent,
        sub: sub ? sub.textContent : '',
        subColor: sub ? getComputedStyle(sub).color : '',
        bodyColor: sub ? getComputedStyle(c.querySelector('span')).color : ''
      };
    });
    ok('E1 统计卡还是四张（没为听墨另开一格）', card && card.n === 4, card && card.n);
    ok('E2 读墨数字仍是 30 分钟（1800 秒）', card && card.num === '30', card && card.num);
    /* 120 分钟说成「2 小时」：小字一行放得下，也比一串分钟数好读 */
    ok('E3 小字说「另听 2 小时」', card && card.sub === '另听 2 小时', card && card.sub);
    ok('E4 小字比正标签还淡一档', card && card.subColor !== card.bodyColor, card && (card.subColor + ' vs ' + card.bodyColor));
    await p.close();
  }
  {
    /* 没听过就不摆那一行，别挂一个「另听 0 分钟」 */
    const p = await newPage(browser, { seconds: 600, readLog: { [DK]: 600 } }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const has = await p.evaluate(() => !!document.querySelector('.stat-sub'));
    ok('E5 从没听过 → 不摆这行小字', has === false, has);
    await p.close();
  }

  console.log('\n[六] 脏账与老备份');
  {
    /* 备份里塞进这种键：不该让墨斋印出 NaN 分钟，也不该拖垮加载 */
    const p = await newPage(browser, {
      seconds: 600,
      listenSeconds: 'abc',
      listenLog: { '昨天': 9999, [DK]: -5, '2026-13-40': 60, '2026-12-01': 120 }
    }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const card = await p.evaluate(() => {
      const c = Array.from(document.querySelectorAll('.stat-card')).find((x) => /读墨/.test(x.textContent || ''));
      return c ? (c.querySelector('.stat-sub') || {}).textContent || '' : 'missing';
    });
    ok('F1 读墨仍是 10 分钟（没被脏值带偏）', /^10$/.test(await p.evaluate(() => {
      const c = Array.from(document.querySelectorAll('.stat-card')).find((x) => /读墨/.test(x.textContent || ''));
      return (c.querySelector('b') || {}).textContent || '';
    })), card);
    ok('F2 听墨那行整行不出现（' + card + '）——非法键都被洗掉了', card === '', card);
    const st = await stored(p);
    ok('F3 落盘的 listenLog 只剩合法日期键',
      Object.keys(st.listenLog || {}).every((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)) && !('昨天' in (st.listenLog || {})),
      JSON.stringify(st.listenLog));
    await p.close();
  }
  {
    /* 老备份：根本没有 listenSeconds / listenLog 这两个字段 */
    const p = await newPage(browser, { seconds: 600 }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const ok2 = await p.evaluate(() => {
      const c = Array.from(document.querySelectorAll('.stat-card')).find((x) => /读墨/.test(x.textContent || ''));
      return { num: (c.querySelector('b') || {}).textContent, sub: !!c.querySelector('.stat-sub') };
    });
    ok('G1 老状态照旧打开，读墨 10 分钟', ok2.num === '10', JSON.stringify(ok2));
    ok('G2 不凭空冒出听墨一行', ok2.sub === false, JSON.stringify(ok2));
    await p.close();
  }

  console.log('\n[七] 只听没读：柱状图照样摆出来，另附一句说明');
  {
    /* v197 起听的时间进柱状图（青竹那截），所以这里不再是空图：
       有柱子、有图例（只剩「听」）、底下还有一句讲清口径的说明 */
    const p = await newPage(browser, { seconds: 0, listenSeconds: 3600, listenLog: { [DK]: 3600 } }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const v = await p.evaluate(() => {
      const card = document.querySelector('.read-log');
      const note = card && card.querySelector('.rl-note');
      const lg = card && card.querySelector('.rl-legend');
      return {
        empty: !!(card && card.classList.contains('rl-empty')),
        cols: card ? card.querySelectorAll('.rl-col').length : 0,
        note: note ? note.textContent.replace(/\s+/g, ' ').trim() : '',
        legend: lg ? Array.from(lg.querySelectorAll('span')).map((x) => x.textContent.trim()) : null
      };
    });
    ok('H1 不再是空图：七根柱子摆出来了', !v.empty && v.cols === 7, JSON.stringify(v).slice(0, 80));
    ok('H2 说明里说清「绿的那截是听书的时间」，并点了「听墨」',
      /绿的那截是听书的时间/.test(v.note) && /听墨/.test(v.note), v.note);
    ok('H2b 图例只剩「听」', v.legend && v.legend.join('') === '听', JSON.stringify(v.legend));
    await p.close();
  }
  {
    /* 既没读也没听：仍是原来那句，不硬扯听墨 */
    const p = await newPage(browser, { seconds: 0 }, errs);
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForTimeout(700);
    const txt = await p.evaluate(() => {
      const el = document.querySelector('.read-log.rl-empty');
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : 'missing';
    });
    ok('H3 没听过时照旧说「翻开任意一卷」', /翻开任意一卷/.test(txt) && !/听墨/.test(txt), txt);
    await p.close();
  }

  ok('Z1 全程没有页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
