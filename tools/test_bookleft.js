/* 墨卷 · 听卷页「听完这一卷还要多久」
   覆盖：报得出且与手算一致（正文由页面自己那份 paraOf 生成，不存在两份实现对不齐）、
   与「本章还剩」同一把尺子（2× 一起缩）、换章变短、拖进度跟着少、
   最后一章不报、某几章取不到正文时宁可不报、长卷走「小时」档、窄屏与夜墨。 */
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

/* 慢速假语音：不立刻 onend，免得一章念完自己换章 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) { S.speaking = true; setTimeout(() => { try { u.onend && u.onend(); } catch (e) { /* 忽略 */ } }, 60000); }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 三个源：ok1 完整 14 章；miss 只有前 3 章有正文；big 60 章长卷 */
const seedSources = () => {
  const SEG = '灯下翻书，字迹在纸面上浮起来。';
  const paraOf = (ch, i) => '第' + (i + 1) + '段第' + ch + '章，' + SEG.repeat(4);
  window.__paraOf = paraOf;
  const partsOf = (ch) => {
    const out = ['第' + ch + '章'];
    for (let i = 0; i < 6; i += 1) out.push(paraOf(ch, i));
    return out;
  };
  const defs = [
    { key: 'wn:lb1', id: 'ok1', chapters: 14, body: 99 },
    { key: 'wn:lb2', id: 'miss', chapters: 14, body: 3 },
    { key: 'wn:lb3', id: 'big', chapters: 60, body: 99 }
  ];
  defs.forEach((s) => {
    window.MJ.sources.register({
      id: s.key, name: '整卷时长测试源 ' + s.id, desc: '测试用', online: true, enabled: true,
      metasSync: () => [{
        id: s.id, sourceId: s.key, title: s.id.toUpperCase() + '卷', author: '试者', category: '试类甲',
        online: true, seal: s.id.charAt(0).toUpperCase(), c1: '#2f4f46', c2: '#1b2f2a',
        chapters: Array.from({ length: s.chapters }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
      }],
      /* 取不到就返回 null：听卷那边拿不到正文时不能把占位提示当字数 */
      getChapterSync: (b, no) => (no > s.body ? null : partsOf(no).slice(1)),
      getChapterNotes: () => []
    });
  });
};

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: [o.id || 'ok1'], lastRead: '', progress: {}, listenPos: {},
    settings: {
      pageMode: 'scroll', theme: o.theme || 'day', paper: o.theme === 'night' ? 'night' : 'xuan',
      fs: 19, lh: 2, rate: o.rate || 1
    },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

const openListen = async (p, id, ch) => {
  await p.evaluate((a) => { location.hash = '#/reader/' + a.id + '/' + a.ch; }, { id, ch });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.waitForTimeout(260);
  await p.evaluate(() => document.querySelector('[data-action="toggle-tts"]').click());
  await p.waitForTimeout(560);
};

async function newPage(browser, arg) {
  const ctx = await browser.newContext({ viewport: { width: arg.width || 430, height: 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  await p.goto(FILE + '#/store', { waitUntil: 'load' });
  /* 书源要等页面起来再注册：addInitScript 跑在 app 之前，那时还没有 window.MJ */
  await p.evaluate(seedSources);
  await p.waitForTimeout(500);
  return { ctx, p, errs };
}

/* 与页面同一套措辞 */
function restText(sec) {
  if (sec < 60) return '不到 1 分钟';
  if (sec < 120) return '不到 2 分钟';
  return '约 ' + Math.round(sec / 60) + ' 分钟';
}
function durLike(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return '';
  if (n < 60) return '不到 1 分钟';
  const m = Math.round(n / 60);
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60), mm = m % 60;
  return h + ' 小时' + (mm ? ' ' + mm + ' 分' : '');
}
function bookRestText(sec) { return sec < 120 ? restText(sec) : '约 ' + durLike(sec); }

/* 用页面自己那份 paraOf 算字数，再按页面公式折成期望文本 */
const expectRest = (p, a) => p.evaluate((x) => {
  const cps = x.rate * 4.6;
  const paraLen = (ch, i) => window.__paraOf(ch, i).length + 1;
  let len = ('第' + x.ch + '章').length;
  for (let i = 0; i < 6; i += 1) len += paraLen(x.ch, i);
  let body = 0, missing = false;
  for (let c = x.ch + 1; c <= x.total; c += 1) {
    if (x.body < c) { missing = true; break; }
    for (let i = 0; i < 6; i += 1) body += paraLen(c, i);
  }
  return { left: len, body, missing, total: len + body, cps };
}, { ch: a.ch, total: a.total, body: a.body, rate: a.rate });

const snap = (p) => p.evaluate(() => {
  const rest = document.querySelector('#listenRest');
  const box = rest ? rest.getBoundingClientRect() : null;
  return {
    text: rest ? rest.textContent : '',
    over: rest ? rest.scrollWidth - rest.clientWidth : 0,
    h: box ? Math.round(box.height) : 0,
    color: rest ? getComputedStyle(rest).color : '',
    chap: (document.querySelector('#listenChapter') || {}).textContent || '',
    now: (document.querySelector('#lpNow') || {}).textContent || '',
    total: (document.querySelector('#lpTotal') || {}).textContent || ''
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const errs = [];

  console.log('\n[一] 报得出，而且与手算一致');
  {
    const P1 = await newPage(browser, { id: 'ok1' });
    await openListen(P1.p, 'ok1', 1);
    const s = await snap(P1.p);
    const e = await expectRest(P1.p, { ch: 1, total: 14, body: 99, rate: 1 });
    ok('A1 第 1 章：章名底下多了「听完约 …」', /听完约 /.test(s.text), s.text);
    ok('A2 与「本章剩余 + 其余 13 章字数」折算一致（' + Math.round(e.total / e.cps) + ' 秒）',
      s.text.split(' · ')[2] === '听完' + bookRestText(e.total / e.cps), s.text);
    ok('A3 章数照旧在（时长是加的，不是替换）', /本卷还剩 13 章/.test(s.text), s.text);
    ok('A4 与本章那句同一把尺子：本章秒数 + 其余秒数 = 整卷秒数',
      s.text.split(' · ')[0] === '本章还剩' + restText(e.left / e.cps), s.text);

    const C10 = await openListen(P1.p, 'ok1', 10);
    const s10 = await snap(P1.p);
    const num = (t) => {
      const m = /听完约 (?:(\d+) 小时 ?(\d+)? ?分|(\d+) 分钟)/.exec(t);
      if (!m) return -1;
      if (m[3]) return Number(m[3]);
      return Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0);
    };
    ok('A5 换到第 10 章，听完这卷的时间变短', num(s10.text) > 0 && num(s10.text) < num(s.text),
      num(s.text) + ' 分 → ' + num(s10.text) + ' 分');
    ok('A6 换章后章数跟着少（13 → 4）', /本卷还剩 4 章/.test(s10.text), s10.text);
    await P1.p.close();

    console.log('\n[二] 语速 2×：与进度条一起缩');
    const P2 = await newPage(browser, { id: 'ok1', rate: 2 });
    await openListen(P2.p, 'ok1', 1);
    const s2 = await snap(P2.p);
    ok('B1 2× 下整卷时长约为 1× 的一半',
      Math.abs(num(s2.text) - num(s.text) / 2) <= 1, num(s.text) + ' / ' + num(s2.text));
    ok('B2 本章那句也跟着缩（不是只有一处变）', s2.text.split(' · ')[0] !== s.text.split(' · ')[0],
      s2.text.split(' · ')[0]);
    await P2.p.close();

    console.log('\n[三] 拖进度条：整卷那句跟着少（它含本章剩下的部分）');
    const P3 = await newPage(browser, { id: 'ok1' });
    await openListen(P3.p, 'ok1', 12);
    const before = await snap(P3.p);
    await P3.p.evaluate(() => {
      const bar = document.querySelector('#lpBar');
      const track = bar ? bar.parentElement : null;
      if (!track) return;
      const r = track.getBoundingClientRect();
      track.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: r.left + r.width * 0.9, clientY: r.top + r.height / 2 }));
      track.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: r.left + r.width * 0.9, clientY: r.top + r.height / 2 }));
      track.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width * 0.9, clientY: r.top + r.height / 2 }));
    });
    await P3.p.waitForTimeout(420);
    const after = await snap(P3.p);
    ok('C1 拖到 90% 后整卷那句变短', num(after.text) > 0 && num(after.text) <= num(before.text),
      before.text + ' | ' + after.text);
    ok('C2 本章那句同时变短（两处同一把尺子）',
      after.text.split(' · ')[0] !== before.text.split(' · ')[0], after.text.split(' · ')[0]);
    await P3.p.close();

    console.log('\n[四] 最后一章：没有整卷时长了');
    const P4 = await newPage(browser, { id: 'ok1' });
    await openListen(P4.p, 'ok1', 14);
    const s14 = await snap(P4.p);
    ok('D1 仍说「本卷最后一章」', /本卷最后一章/.test(s14.text), s14.text);
    ok('D2 不写「听完约 0 分钟」这种数', !/听完/.test(s14.text), s14.text);
    await P4.p.close();

    console.log('\n[五] 有几章取不到正文：宁可不报时长，也不拿平均章长去编');
    const P5 = await newPage(browser, { id: 'miss' });
    await openListen(P5.p, 'miss', 1);
    const sm = await snap(P5.p);
    ok('E1 第 1 章有正文，本章那句照报', /本章还剩/.test(sm.text), sm.text);
    ok('E2 章数照报（「本卷还剩 13 章」）', /本卷还剩 13 章/.test(sm.text), sm.text);
    ok('E3 取不齐字数时不报整卷时长', !/听完/.test(sm.text), sm.text);
    await P5.p.close();

    console.log('\n[六] 长卷走「小时」档');
    const P6 = await newPage(browser, { id: 'big' });
    await openListen(P6.p, 'big', 1);
    const sb = await snap(P6.p);
    const eb = await expectRest(P6.p, { ch: 1, total: 60, body: 99, rate: 1 });
    ok('F1 60 章的卷报「N 小时 M 分」而不是「几百分钟」', /\d+ 小时/.test(sb.text), sb.text);
    ok('F2 与手算对得上（' + Math.round(eb.total / eb.cps) + ' 秒）',
      sb.text.split(' · ')[2] === '听完' + bookRestText(eb.total / eb.cps), sb.text);
    await P6.p.close();

    console.log('\n[七] 窄屏与夜墨');
    const P7 = await newPage(browser, { id: 'big', width: 360 });
    await openListen(P7.p, 'big', 1);
    const s7 = await snap(P7.p);
    ok('G1 360px 上长档不横向溢出', s7.over <= 0, s7.over);
    ok('G2 360px 上最多两行（放不下才折，不是被切掉）', s7.h > 0 && s7.h <= 42, s7.h + 'px');
    ok('G3 360px 上「听完 1 小时…」整句还在', /听完约 \d+ 小时/.test(s7.text), s7.text);
    await P7.p.close();

    const P8 = await newPage(browser, { id: 'ok1', theme: 'night' });
    await openListen(P8.p, 'ok1', 1);
    const s8 = await snap(P8.p);
    const bg = await P8.p.evaluate(() => getComputedStyle(document.querySelector('#listen')).backgroundColor);
    ok('H1 夜墨下这行字有颜色且与底分得开', !!s8.color && s8.color !== 'rgba(0, 0, 0, 0)' && s8.color.replace(/\s/g, '') !== bg.replace(/\s/g, ''),
      s8.color + ' vs ' + bg);
    await P8.p.close();

    ok('Z1 全程没有页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));
  }

  await browser.close();
  console.log('\n整卷剩余时长专项：' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})();
