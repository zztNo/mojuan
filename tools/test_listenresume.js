/* 墨卷 · 续听时把「从这一句念起」在正文里标出来
   覆盖：收起听卷浮层那一刻，正文归位到正在念的那一段并铺一层青竹底、
   三秒里先压住朱砂句底（一句话只该一个「就是这儿」）再交给它接管、
   从头听 / 停在第一句 / 听位在别章 / 正文开着别卷 都不标、
   跟读关着也标一次但不持续跟随、落点痕关掉连归位都不做、
   铺开时念过了好几章的那条路（等正文画好再归位）、翻页模式翻到那一页、夜墨可见。
   故事：一句一段，句子下标与段号一一对应（sentIndex 9 ↔「第9段」），断言才写得死。 */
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

/* 假语音：只报 boundary、不 onend（默认「按住不放」）。
   这样 listen.sentIndex 稳稳停在续听那一句上，断言不必跟假语音抢时间。 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, __spoke: [],
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) {
      S.__spoke.push(u.text); S.speaking = true;
      setTimeout(() => {
        try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ }
      }, 40);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource() {
  /* 一句一段：不出现句号以外的断句标点，句子数 = 段数 + 1（第一句是章标题） */
  const PARAS = [];
  for (let i = 1; i <= 20; i += 1) {
    PARAS.push('第' + i + '段的话，山色空蒙雨亦奇，这里写得长一些，好让这一句占满一整段');
  }
  window.MJ.sources.register({
    id: 'wn:rsm', name: '续听归位源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'rsm', sourceId: 'wn:rsm', title: '续听长卷', author: '无名氏', category: '古籍',
        online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }] },
      { id: 'other', sourceId: 'wn:rsm', title: '别的一卷', author: '无名氏', category: '古籍',
        online: true, chapters: [{ no: 1, title: '第一章' }] }
    ],
    getChapterSync: (id, no) => {
      if (id === 'rsm') return PARAS.map((t) => t.replace('段的话', no === 2 ? '段（第二章）的话' : '段的话'));
      return ['别的卷第一段，风过竹林叶响成一片，这一句也不短，占满整段'];
    },
    getChapterNotes: () => []
  });
}

const seed = (arg) => {
  if (sessionStorage.getItem('mj-rsm-seed')) return;
  sessionStorage.setItem('mj-rsm-seed', '1');
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['rsm', 'other'],
    progress: { rsm: { ch: 1, pct: 0.2, updated: 1 }, other: { ch: 1, pct: 0, updated: 1 } },
    listenPos: o.listenPos || {},
    settings: Object.assign({ pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2 }, o.settings || {})
  }));
};

const newPage = async (browser, arg, errs) => {
  const p = await browser.newPage({ viewport: { width: 430, height: 760 } });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  return p;
};

const openReader = async (p, id) => {
  await p.evaluate((bid) => { location.hash = '#/reader/' + bid + '/1'; }, id || 'rsm');
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 10000 });
  await p.waitForTimeout(260);
};
const scrollToEnd = (p) => p.evaluate(() => {
  const b = document.querySelector('#readerBody');
  b.scrollTop = b.scrollHeight;
  return b.scrollTop;
});
/* 铺开听卷 → 收起（真实的两步：浮层铺开时正文被盖着，看得见字的是收起之后） */
const listenThenMinimize = async (p) => {
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(220);
  await p.click('[data-action="listen-minimize"]');
  await p.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
  await p.waitForTimeout(360); /* 归位（含等正文画好）+ 滚动落定 */
};

const marked = (p) => p.evaluate(() => {
  const all = Array.from(document.querySelectorAll('#readerBody .reader-paper p.listen-start'))
    .concat(Array.from(document.querySelectorAll('#flipPage .listen-start')));
  const el = all[0] || null;
  if (!el) return { n: all.length, text: '', inView: false, bg: '', fi: '' };
  const r = el.getBoundingClientRect();
  return {
    n: all.length,
    text: el.textContent || '',
    top: Math.round(r.top), bottom: Math.round(r.bottom),
    inView: r.top > -20 && r.bottom < (window.innerHeight || 800),
    bg: getComputedStyle(el).backgroundColor,
    fi: el.dataset.fi || ''
  };
});
const sentInfo = (p) => p.evaluate(() => {
  const el = document.querySelector('#readerBody .lp-sent, #flipPage .lp-sent');
  if (!el) return { n: 0, bg: '' };
  return { n: document.querySelectorAll('.lp-sent').length, bg: getComputedStyle(el).backgroundColor };
});
const pageText = (p) => p.evaluate(() => {
  const el = document.querySelector('#flipPage');
  return el ? el.textContent : '';
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const POS = { rsm: { ch: 1, sentIndex: 9, charIndex: 0, updated: Date.now() - 3600000 } };

  /* ---------- A. 收起浮层：正文归位到那一句 ---------- */
  console.log('\n[一] 收起听卷浮层，正文先落到「从这一句念起」');
  {
    const p = await newPage(browser, { listenPos: POS }, errs);
    await openReader(p);
    const top0 = await scrollToEnd(p);
    await listenThenMinimize(p);
    const m = await marked(p);
    const now = await p.evaluate(() => document.querySelector('#readerBody').scrollTop);
    const spoke = await p.evaluate(() => (window.__tts.__spoke || [])[0] || '');
    ok('A1 正文里恰有一段带着那道痕', m.n === 1, m.n);
    ok('A2 标的是「接着念」的那一句所在的段（第 9 段）', /^第9段的话/.test(m.text), m.text.slice(0, 24));
    ok('A3 念的也确实是那一句（没从章首重念）', m.text.indexOf(spoke) === 0, JSON.stringify(spoke.slice(0, 18)));
    ok('A4 那一段被拉到眼前（不是停在页底）', m.inView, m.top + '~' + m.bottom);
    ok('A5 页面确实往上滚了', now < top0 - 100, top0 + ' -> ' + now);
    ok('A6 痕是青竹底（有颜色，不是透明）', !!m.bg && m.bg !== 'rgba(0, 0, 0, 0)', m.bg);
    /* 跟读开着时朱砂的句底会在 1 秒内出现；这三秒里得先让位给青竹，
       否则一段上压着两层颜色，谁都看不清 */
    const s1 = await sentInfo(p);
    ok('A7 这三秒里朱砂句底先让位（已有 span、但背景是透明的）',
      s1.n >= 1 && s1.bg === 'rgba(0, 0, 0, 0)', s1.n + ' / ' + s1.bg);
    await p.waitForTimeout(3200);
    const after = await marked(p);
    const s2 = await sentInfo(p);
    ok('A8 三秒后痕自己淡掉（class 撤了）', after.n === 0, after.n);
    ok('A9 淡掉之后朱砂句底接管「正在念这一句」',
      s2.n >= 1 && s2.bg !== 'rgba(0, 0, 0, 0)', s2.n + ' / ' + s2.bg);
    await p.close();
  }

  /* ---------- B. 没有「上次听到哪一句」 ---------- */
  console.log('\n[二] 没有上次的听位：收起也归位，但落在章首那一段，不冒充续听');
  {
    const p = await newPage(browser, { listenPos: {} }, errs);
    await openReader(p);
    await scrollToEnd(p);
    await listenThenMinimize(p);
    const m = await marked(p);
    const toastTxt = await p.evaluate(() => {
      const t = document.querySelector('.toast');
      return t ? t.textContent : '';
    });
    ok('B1 从没听过这一卷：落到第 1 段（不是硬编一个「从第 9 段念起」）',
      m.n === 1 && /^第1段的话/.test(m.text), m.n + ' / ' + m.text.slice(0, 16));
    ok('B2 也不说「接着上次听到的地方」', !/接着上次/.test(toastTxt), JSON.stringify(toastTxt));
    await p.close();
  }
  {
    const p = await newPage(browser, { listenPos: { rsm: { ch: 1, sentIndex: 0, charIndex: 0, updated: 1 } } }, errs);
    await openReader(p);
    await listenThenMinimize(p);
    const m = await marked(p);
    ok('B3 听位停在第一句（等于没开口）→ 仍从第 1 段起', /^第1段的话/.test(m.text), m.text.slice(0, 16));
    await p.close();
  }
  {
    const p = await newPage(browser, { listenPos: { rsm: { ch: 2, sentIndex: 9, charIndex: 0, updated: 1 } } }, errs);
    await openReader(p);
    await listenThenMinimize(p);
    const m = await marked(p);
    ok('B4 听位记在第 2 章、正文开的第 1 章 → 只标第 1 章第 1 段（不跨章瞎标）',
      m.n === 1 && /^第1段的话/.test(m.text), m.n + ' / ' + m.text.slice(0, 16));
    ok('B5 正文仍停在第 1 章',
      await p.evaluate(() => document.querySelector('#readerRoot').dataset.currentCh === '1'), '');
    await p.close();
  }

  /* ---------- C. 跟读关着 / 落点痕关掉 ---------- */
  console.log('\n[三] 「只出声」也标一次；落点痕关掉就什么都不做');
  {
    const p = await newPage(browser, { listenPos: POS, settings: { listenFollow: false } }, errs);
    await openReader(p);
    await scrollToEnd(p);
    await listenThenMinimize(p);
    const m = await marked(p);
    ok('C1 「只出声」也标这一道（耳朵刚挪过来，眼睛得知道在哪儿）', m.n === 1, m.n);
    ok('C2 标的那段就是那一句', /^第9段的话/.test(m.text), m.text.slice(0, 24));
    ok('C3 但不包句、不跟随（正文只有这一次归位）', (await sentInfo(p)).n === 0, '');
    const top1 = await p.evaluate(() => document.querySelector('#readerBody').scrollTop);
    await p.waitForTimeout(1600);
    const top2 = await p.evaluate(() => document.querySelector('#readerBody').scrollTop);
    ok('C4 一秒多之后正文不再动', Math.abs(top2 - top1) < 40, top1 + ' -> ' + top2);
    await p.close();
  }
  {
    const p = await newPage(browser, { listenPos: POS, settings: { resumeMark: false, listenFollow: false } }, errs);
    await openReader(p);
    const top0 = await scrollToEnd(p);
    await listenThenMinimize(p);
    const m = await marked(p);
    const now = await p.evaluate(() => document.querySelector('#readerBody').scrollTop);
    ok('C5 落点痕关掉 → 不标', m.n === 0, m.n);
    ok('C6 「只出声」+ 关掉落点痕：连归位都不做（说好了页面上不冒东西）',
      Math.abs(now - top0) < 40, top0 + ' -> ' + now);
    await p.close();
  }

  /* ---------- D. 铺开时念过了好几章 ---------- */
  console.log('\n[四] 铺开时翻到了第 2 章：收起后正文跟到那一章那一段');
  {
    const p = await newPage(browser, { listenPos: {} }, errs);
    await openReader(p);
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(200);
    await p.click('[data-action="listen-next"]');
    await p.waitForTimeout(500);
    await p.click('[data-action="listen-minimize"]');
    await p.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
    await p.waitForTimeout(700); /* 换章是异步渲染的，归位在等正文画好 */
    const ch = await p.evaluate(() => document.querySelector('#readerRoot').dataset.currentCh);
    const m = await marked(p);
    ok('D1 正文跟到第 2 章', ch === '2', ch);
    ok('D2 第 2 章里也标出了正在念的那一段', m.n === 1, m.n);
    ok('D3 标的是第 2 章的正文（章名不冒充正文段）',
      /（第二章）/.test(m.text), m.text.slice(0, 30));
    await p.close();
  }

  /* ---------- E. 翻页模式 ---------- */
  console.log('\n[五] 翻页模式：翻到那一页再标');
  {
    const p = await newPage(browser, { listenPos: POS, settings: { pageMode: 'flip' } }, errs);
    await openReader(p);
    await listenThenMinimize(p);
    const m = await marked(p);
    const txt = await pageText(p);
    ok('E1 翻页模式下标在 #flipPage 的段上（不是背后那份滚动正文）', m.fi !== '', m.fi);
    ok('E2 标的就是念到的那一段（第 9 段）', /^第9段的话/.test(m.text), m.text.slice(0, 24));
    ok('E3 已经翻到了那一页（不再是章首那几段）', !/第1段的话/.test(txt), '');
    ok('E4 那一页在视口里', m.inView, m.top + '~' + m.bottom);
    await p.close();
  }

  /* ---------- F. 夜墨 ---------- */
  console.log('\n[六] 夜墨下的那道痕');
  {
    /* 夜墨要连纸张一起换（theme 说夜、paper 还是宣纸时正文仍是浅底深字），
       与 test_resumemark 的夜墨用例同一个口径 */
    const p = await newPage(browser, { listenPos: POS, settings: { theme: 'night', paper: 'night' } }, errs);
    await openReader(p);
    await listenThenMinimize(p);
    const theme = await p.evaluate(() => document.body.dataset.theme);
    const m = await marked(p);
    ok('F0 确实是夜墨（不是披着 theme 的浅纸）', theme === 'night', theme);
    ok('F1 夜墨下同样标出来', m.n === 1, m.n);
    ok('F2 深纸上那层青竹底还认得出（不是全透明）',
      !!m.bg && m.bg !== 'rgba(0, 0, 0, 0)', m.bg);
    await p.close();
  }

  ok('G1 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();
