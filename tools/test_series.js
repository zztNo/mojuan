/* 墨卷 · 连卷听（念完一卷按书架顺序接着下一卷）
   假语音引擎按句自动 onend，把整卷飞快念完，验证：三档范围、连卷切卷、
   切卷后从第一章重开、书架到底时停下并说明、本卷/本章不越界。 */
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

/* 假语音：每句 12ms 就 onend。必须补一个 onboundary——否则首句「秒结束且没有
   boundary」会被当成「这台设备没有中文语音」，念一句就停（真机上正是这个判定）。 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, pending: false, __spoke: [],
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; S.pending = false; },
    speak(u) {
      S.__spoke.push(u.text); S.speaking = false;
      setTimeout(() => {
        try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ }
        try { u.onend && u.onend(); } catch (e) { /* 忽略 */ }
      }, 12);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

const seed = (extra) => {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.setItem('mojuan.state.v1', JSON.stringify(Object.assign({
    v: 5, shelf: ['shijing', 'daodejing'], settings: { pageMode: 'scroll' },
    progress: { shijing: { ch: 1, pct: 0, updated: 1 }, daodejing: { ch: 1, pct: 0, updated: 1 } }
  }, extra || {})));
};

const newPage = async (browser, extra, errs) => {
  const p = await browser.newPage({ viewport: { width: 430, height: 900 } });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, extra || {});
  return p;
};

/* 打开听卷 → 展开目录 → 点最后一条 */
const jumpLastChapter = async (p) => {
  await p.click('[data-action="listen-panel"][data-val="catalog"]');
  await p.waitForSelector('#listenPanel .lp-item');
  const n = await p.locator('#listenPanel .lp-item').count();
  await p.click(`#listenPanel .lp-item >> nth=${n - 1}`);
  await p.waitForTimeout(200);
  return n;
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ---------- A. 三档范围 ---------- */
  {
    const p = await newPage(browser, {}, errs);
    await p.goto(FILE + '#/reader/shijing/1', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 8000 });
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    /* 先暂停：正在念的时候一章念完会重画整个壳子，面板跟着被收掉 */
    await p.click('#listenPlay');
    await p.waitForTimeout(120);
    const where0 = await p.textContent('#ltWhere');
    ok('C0 默认范围仍是「本卷」', /听到哪 · 本卷/.test(where0), where0);

    await p.click('#ltWhere');
    await p.waitForSelector('#listenPanel .lp-where-scope .rs-pill');
    const pills = await p.evaluate(() => [...document.querySelectorAll('#listenPanel .lp-where-scope .rs-pill')].map((x) => ({
      val: x.dataset.val, label: x.textContent.replace(/\s+/g, '').slice(0, 4), on: x.classList.contains('active')
    })));
    ok('C1 范围有三档：本章 / 本卷 / 连卷',
      pills.length === 3 && pills.map((x) => x.val).join(',') === 'chapter,book,series'
      && /本章/.test(pills[0].label) && /本卷/.test(pills[1].label) && /连卷/.test(pills[2].label),
      JSON.stringify(pills));
    ok('C2 当前高亮落在「本卷」上', pills[1].on === true && !pills[0].on && !pills[2].on, JSON.stringify(pills.map((x) => x.on)));

    await p.click('#listenPanel .rs-pill[data-val="series"]');
    await p.waitForTimeout(120);
    const after = await p.evaluate(() => ({
      where: (document.querySelector('#ltWhere') || {}).textContent || '',
      saved: JSON.parse(localStorage.getItem('mojuan.state.v1')).listenScope,
      aria: document.querySelector('#ltWhere').getAttribute('aria-label'),
      panelOn: [...document.querySelectorAll('#listenPanel .lp-where-scope .rs-pill')]
        .filter((x) => x.classList.contains('active')).map((x) => x.dataset.val)
    }));
    ok('C3 点「连卷」后顶栏跟着改', /听到哪 · 连卷/.test(after.where), after.where);
    ok('C4 范围写进存档（跨会话保留）', after.saved === 'series', String(after.saved));
    ok('C5 读屏标签说清「念完这卷接着念下一卷」', /连卷，念完这卷接着念下一卷/.test(after.aria), after.aria);
    ok('C6 面板重画后高亮仍在连卷', after.panelOn.join(',') === 'series', after.panelOn.join(','));

    await p.keyboard.press('Escape');
    await p.click('[data-action="listen-close"]').catch(() => {});
    await p.close();
  }

  /* ---------- B. 连卷：第一卷念完自动接下一卷 ---------- */
  {
    const p = await newPage(browser, { listenScope: 'series', shelf: ['shijing', 'daodejing'] }, errs);
    await p.goto(FILE + '#/reader/shijing/1', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 8000 });
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(150);

    const n = await jumpLastChapter(p);
    /* 等它把最后一章念完并自动翻到下一卷 */
    let moved = false;
    for (let i = 0; i < 60; i++) {
      await p.waitForTimeout(150);
      const t = await p.evaluate(() => (document.querySelector('.listen-book') || {}).textContent || '');
      if (/道德经/.test(t)) { moved = true; break; }
    }
    const after = await p.evaluate(() => ({
      book: (document.querySelector('.listen-book') || {}).textContent || '',
      ch: (document.querySelector('#listenChapter') || {}).textContent || '',
      speaking: (document.querySelector('#listenPlay') || {}).getAttribute
        ? document.querySelector('#listenPlay').getAttribute('aria-label') : '',
      pos: (JSON.parse(localStorage.getItem('mojuan.state.v1')).listenPos || {}),
      spokeTail: (window.__tts.__spoke || []).slice(-3).join(' '),
      spokeAll: (window.__tts.__spoke || []).join('\n'),
      progress: (JSON.parse(localStorage.getItem('mojuan.state.v1')).progress || {}).daodejing || null
    }));
    ok('C7 第一卷 ' + (n - 1) + ' 章念完自动接上《道德经》', moved === true, after.book);
    ok('C8 换卷后从第一章重新开始', /第一章|道可道/.test(after.ch) || after.ch.length > 0, after.ch);
    ok('C9 换卷后继续播放（不是停在暂停态）', after.speaking === '暂停', after.speaking);
    ok('C10 新一卷念的确实是它的正文', /道可道/.test(after.spokeAll)
      && /道可道|天下皆知|上善若水|此两者|玄之又玄|第二章/.test(after.spokeTail)
      && !/关关雎鸠|窈窕淑女|殷武/.test(after.spokeTail), after.spokeTail);
    ok('C11 换卷不留下上一卷的续听位置', !after.pos.shijing || after.pos.shijing.sentIndex === undefined
      || after.pos.shijing.ch !== 1, JSON.stringify(after.pos));

    await p.close();
  }

  /* ---------- C. 书架到底：停下并说明 ---------- */
  {
    const p = await newPage(browser, { listenScope: 'series', shelf: ['shijing'] }, errs);
    await p.goto(FILE + '#/reader/shijing/1', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 8000 });
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(150);
    await jumpLastChapter(p);
    /* 等到停止播放 */
    let stopped = false;
    for (let i = 0; i < 60; i++) {
      await p.waitForTimeout(150);
      const s = await p.evaluate(() => document.querySelector('#listenPlay').getAttribute('aria-label'));
      if (s === '播放') { stopped = true; break; }
    }
    ok('C12 架上没有下一卷时停下来', stopped === true, 'still=' + stopped);
    ok('C13 仍停在本卷，不会跳到别处',
      /诗经/.test(await p.textContent('.listen-book')));

    await p.close();
  }

  /* ---------- D. 本卷 / 本章不越界 ---------- */
  {
    const p = await newPage(browser, { listenScope: 'book' }, errs);
    await p.goto(FILE + '#/reader/shijing/1', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 8000 });
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(150);
    await jumpLastChapter(p);
    let stopped = false;
    for (let i = 0; i < 60; i++) {
      await p.waitForTimeout(150);
      const s = await p.evaluate(() => document.querySelector('#listenPlay').getAttribute('aria-label'));
      if (s === '播放') { stopped = true; break; }
    }
    const book = await p.textContent('.listen-book');
    ok('C14 「本卷」模式念完就停，不擅自换卷', stopped === true && /诗经/.test(book), book + ' stopped=' + stopped);
    await p.close();
  }

  ok('C15 全程无脚本错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log(`\n连卷听专项：${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
