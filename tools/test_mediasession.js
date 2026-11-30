/* 墨卷 · 锁屏 / 通知栏卡片（MediaSession）
   覆盖：元数据（章名/作者/卷名/封面 PNG 512）、换章后标题跟着换、进度上报、
   快进快退按 15 秒折字数、连卷时最后一章按「下一首」接下一卷、停止后清干净。 */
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

/* 假语音：先 onboundary 再 onend，否则会被判成「这台设备没有中文语音」。
   每句停 700ms，给断言留出「还没自动翻章」的窗口。 */
function TTS() {
  const S = {
    paused: false, speaking: false, __spoke: [],
    getVoices() { return []; }, addEventListener() {}, removeEventListener() {},
    resume() {}, pause() {}, cancel() {},
    speak(u) {
      S.__spoke.push(u.text);
      setTimeout(() => { try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ } }, 30);
      setTimeout(() => { try { u.onend && u.onend(); } catch (e) { /* 忽略 */ } }, 700);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
}

/* 假 mediaSession：把系统那张卡片要读的东西原样记下来 */
function MS() {
  const S = { playbackState: 'none', handlers: {}, sets: 0, posSets: 0, _meta: null };
  Object.defineProperty(S, 'metadata', {
    get: () => S._meta,
    set: (v) => { S._meta = v; S.sets += 1; }
  });
  S.setActionHandler = (k, fn) => { S.handlers[k] = fn; };
  S.setPositionState = (st) => { S.posSets += 1; S.pos = st; };
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, get: () => S });
  window.__ms = S;
}

const PARA_OUT = '山色空蒙雨亦奇，读到这里已经翻了好几行字，眼睛该往下挪一挪了。' +
  '下文仍在铺陈，讲的是很平常的一件事，却写得一句一顿，念起来有节拍。';
function SRC() {
  /* 段落文案必须写在函数体里：p.evaluate(SRC) 只带走这个函数本身，
     引用外面的常量会在页面里变成 undefined → 取章直接抛错 */
  const PARA = '山色空蒙雨亦奇，读到这里已经翻了好几行字，眼睛该往下挪一挪了。'
    + '下文仍在铺陈，讲的是很平常的一件事，却写得一句一顿，念起来有节拍。';
  const mk = (n, tag) => Array.from({ length: 12 }, (_, i) => tag + '第' + (i + 1) + '段。' + PARA);
  window.MJ.sources.register({
    id: 'wn:mstest', name: '锁屏测试源', desc: 't', online: true, enabled: true,
    metasSync: () => [
      { id: 'msA', sourceId: 'wn:mstest', title: '山月记', author: '中岛敦', category: '小说', online: true,
        chapters: [{ no: 1, title: '第一章 · 山月' }, { no: 2, title: '第二章 · 月下' }, { no: 3, title: '第三章 · 归途' }] },
      { id: 'msB', sourceId: 'wn:mstest', title: '光与影', author: '渡边淳一', category: '小说', online: true,
        chapters: [{ no: 1, title: '第一章 · 光' }, { no: 2, title: '第二章 · 影' }] }
    ],
    getChapterSync: (id, no) => mk(no, id === 'msA' ? '甲' : '乙'),
    getChapterNotes: () => []
  });
}

const seed = (scope) => localStorage.setItem('mojuan.state.v1', JSON.stringify({
  v: 5, shelf: ['msA', 'msB'], listenScope: scope,
  settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
  progress: { msA: { ch: 1, pct: 0, updated: 1 } }
}));

const meta = (p) => p.evaluate(() => {
  const m = window.__ms.metadata;
  if (!m) return null;
  return {
    title: m.title, artist: m.artist, album: m.album,
    art: m.artwork && m.artwork[0] ? m.artwork[0].src : '',
    size: m.artwork && m.artwork[0] ? m.artwork[0].sizes : '',
    type: m.artwork && m.artwork[0] ? m.artwork[0].type : ''
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ---- 一、连卷模式：一路往下听 ---- */
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });

  await p.addInitScript(TTS);
  await p.addInitScript(MS);
  await p.addInitScript(seed, 'series');
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(SRC);
  await p.evaluate(() => { location.hash = '#/reader/msA/1'; });
  await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 10000 });
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(400);

  console.log('\n[一] 开卷就有卡片');
  const m1 = await meta(p);
  ok('S0 开卷后 mediaSession 有元数据', !!m1, JSON.stringify(m1));
  ok('S1 标题是这一章的名字', m1 && /第一章 · 山月/.test(m1.title), m1 && m1.title);
  ok('S2 作者写进 artist', m1 && m1.artist === '中岛敦', m1 && m1.artist);
  ok('S3 卷名写进 album', m1 && m1.album === '山月记', m1 && m1.album);
  ok('S4 带封面，而且是 PNG', m1 && /^data:image\/png;base64,/.test(m1.art) && m1.type === 'image/png',
    m1 && (m1.type + ' / ' + m1.art.slice(0, 24)));
  ok('S5 封面声明 512×512', m1 && m1.size === '512x512', m1 && m1.size);
  ok('S6 封面不是空图（> 3000 字符）', m1 && m1.art.length > 3000, m1 && m1.art.length);

  const artSize = await p.evaluate(() => new Promise((res) => {
    const m = window.__ms.metadata;
    const src = m && m.artwork && m.artwork[0] && m.artwork[0].src;
    if (!src) { res(null); return; }
    const img = new Image();
    img.onload = () => res([img.naturalWidth, img.naturalHeight]);
    img.onerror = () => res(null);
    img.src = src;
  }));
  ok('S7 封面解出来确实是 512×512', artSize && artSize[0] === 512 && artSize[1] === 512, JSON.stringify(artSize));

  console.log('\n[二] 进度与动作');
  const pos1 = await p.evaluate(() => window.__ms.pos || null);
  ok('S8 上报了进度（duration/position/playbackRate）',
    !!pos1 && pos1.duration > 0 && pos1.position >= 0 && pos1.position <= pos1.duration && pos1.playbackRate > 0,
    JSON.stringify(pos1));
  ok('S9 注册了播放 / 暂停 / 上下章 / 快进快退',
    await p.evaluate(() => ['play', 'pause', 'stop', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward']
      .every((k) => typeof window.__ms.handlers[k] === 'function')));

  const before = await p.evaluate(() => (window.__ms.pos || {}).position || 0);
  await p.evaluate(() => window.__ms.handlers.seekforward({ seekOffset: 15 }));
  await p.waitForTimeout(260);
  const after = await p.evaluate(() => (window.__ms.pos || {}).position || 0);
  ok('S10 按「前进 15 秒」进度真的往前走了', after > before + 5, before.toFixed(1) + ' → ' + after.toFixed(1));

  await p.evaluate(() => window.__ms.handlers.seekbackward({ seekOffset: 15 }));
  await p.waitForTimeout(260);
  const back = await p.evaluate(() => (window.__ms.pos || {}).position || 0);
  ok('S11 按「后退 15 秒」又退回去了', back < after - 5, after.toFixed(1) + ' → ' + back.toFixed(1));

  console.log('\n[三] 换章，锁屏标题跟着换');
  const sets1 = await p.evaluate(() => window.__ms.sets);
  await p.evaluate(() => window.__ms.handlers.nexttrack());
  await p.waitForTimeout(420);
  const m2 = await meta(p);
  ok('S12 「下一首」跳到第 2 章', m2 && /第二章 · 月下/.test(m2.title), m2 && m2.title);
  ok('S13 元数据重建过一次（不是每句都重建）',
    await p.evaluate(() => window.__ms.sets) === sets1 + 1, sets1 + ' → ' + await p.evaluate(() => window.__ms.sets));

  await p.evaluate(() => window.__ms.handlers.previoustrack());
  await p.waitForTimeout(420);
  const m3 = await meta(p);
  ok('S14 「上一首」回到第 1 章，标题也回来了', m3 && /第一章 · 山月/.test(m3.title), m3 && m3.title);

  console.log('\n[四] 最后一章 + 连卷');
  await p.evaluate(() => window.__ms.handlers.nexttrack());
  await p.waitForTimeout(300);
  await p.evaluate(() => window.__ms.handlers.nexttrack());
  await p.waitForTimeout(420);
  const m4 = await meta(p);
  ok('S15 连按两次到第 3 章', m4 && /第三章 · 归途/.test(m4.title), m4 && m4.title);
  await p.evaluate(() => window.__ms.handlers.nexttrack());
  await p.waitForTimeout(700);
  const m5 = await meta(p);
  ok('S16 最后一章再按「下一首」接了下一卷', m5 && m5.album === '光与影' && /第一章 · 光/.test(m5.title),
    JSON.stringify(m5 && [m5.album, m5.title]));
  ok('S17 换卷后封面也换了（换作者）', m5 && m5.artist === '渡边淳一', m5 && m5.artist);

  console.log('\n[五] 收卷要收干净');
  await p.evaluate(() => window.__ms.handlers.stop());
  await p.waitForTimeout(300);
  const gone = await p.evaluate(() => ({
    meta: window.__ms.metadata, state: window.__ms.playbackState,
    handlers: Object.keys(window.__ms.handlers).filter((k) => typeof window.__ms.handlers[k] === 'function')
  }));
  ok('S18 停止后卡片清空', gone.meta === null, JSON.stringify(gone.meta));
  ok('S19 停止后播放态归为 paused', gone.state === 'paused', gone.state);
  ok('S20 停止后动作全部摘掉（不留空壳回调）', gone.handlers.length === 0, gone.handlers.join(','));

  await ctx.close();

  /* ---- 二、本卷模式：最后一章不该自己跑去下一卷 ---- */
  const ctx2 = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errs.push('PAGEERROR2 ' + e.message));
  await p2.addInitScript(TTS);
  await p2.addInitScript(MS);
  await p2.addInitScript(seed, 'book');
  await p2.goto(FILE, { waitUntil: 'load' });
  await p2.evaluate(SRC);
  await p2.evaluate(() => { location.hash = '#/reader/msA/3'; });
  await p2.waitForSelector('[data-action="toggle-tts"]', { timeout: 10000 });
  await p2.click('[data-action="toggle-tts"]');
  await p2.waitForSelector('#listen', { timeout: 8000 });
  await p2.waitForTimeout(400);
  await p2.evaluate(() => window.__ms.handlers.nexttrack());
  await p2.waitForTimeout(500);
  const mb = await meta(p2);
  ok('S21 「本卷」模式下最后一章按下一首，不乱跳下一卷',
    mb && mb.album === '山月记' && /第三章/.test(mb.title), JSON.stringify(mb && [mb.album, mb.title]));
  await ctx2.close();

  ok('S22 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
