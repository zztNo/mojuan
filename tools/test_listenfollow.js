/* 墨卷 · 听卷跟读（句级高亮 + 自动跟随 + 可关）
   假语音引擎按句自动 onend 把整章飞快念完，验证：默认跟读、句级高亮跟着句子走、
   整段底纹让位、关掉后正文不再动、重开又跟上、念到下一章正文自己翻过去、
   句子跑出视野会拉回来、翻页模式也标句、停止后清干净。
   假书源：内置卷要么章太碎、要么段落不够长，测试里现注册长段与短章两卷。 */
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

/* 假语音：每句 60ms 就 onend。必须先给 onboundary——否则首句「秒结束且没有 boundary」
   会被当成「这台设备没有中文语音」，念一句就停。 */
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
      }, 60);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 长段：句子要够多够长，才有「念到后面把眼睛带下去」的余地。
   短卷两章：验证念完一章正文自己翻到下一章。 */
function seedSource() {
  const LONG = [];
  for (let i = 1; i <= 20; i += 1) {
    LONG.push('这是第' + i + '段。山色空蒙雨亦奇，读到这里已经翻了好几行字，眼睛该往下挪一挪了。'
      + '下文仍在铺陈，讲的是很平常的一件事，却写得一句一顿，念起来有节拍。');
  }
  window.MJ.sources.register({
    id: 'wn:lftest', name: '跟读测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      {
        id: 'lftest', sourceId: 'wn:lftest', title: '跟读长卷', author: '无名氏', category: '古籍',
        online: true, chapters: [{ no: 1, title: '第一章' }]
      },
      {
        id: 'lfshort', sourceId: 'wn:lftest', title: '跟读短卷', author: '无名氏', category: '古籍',
        online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }]
      }
    ],
    getChapterSync: (id, no) => {
      if (id === 'lftest') return LONG.slice();
      return no === 1 ? ['短章第一句。短章第二句。'] : ['第二章第一句。第二章第二句。'];
    },
    getChapterNotes: () => []
  });
}

const seed = (settings) => {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lftest', 'lfshort'],
    progress: { lftest: { ch: 1, pct: 0, updated: 1 }, lfshort: { ch: 1, pct: 0, updated: 1 } },
    settings: Object.assign({ pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2 }, settings || {})
  }));
};

const newPage = async (browser, settings, errs) => {
  const p = await browser.newPage({ viewport: { width: 430, height: 760 } });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, settings || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  return p;
};

/* 听卷页是整页铺开的（expanded），此时正文在背后看不见，跟读不生效。
   点「收起」回到迷你条，才是边听边读的真实场景。 */
const startListen = async (p, id, ch) => {
  await p.evaluate(([b, c]) => { location.hash = '#/reader/' + b + '/' + c; }, [id || 'lftest', ch || 1]);
  await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 10000 });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(240);
  await p.click('[data-action="listen-minimize"]');
  await p.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
};

const expandListen = async (p) => {
  /* 球里还压着一个播放键，点坐标容易点到它；直接派发点击最稳 */
  await p.evaluate(() => document.querySelector('[data-action="listen-expand"]').click());
  await p.waitForSelector('#listen:not([hidden])', { timeout: 4000 });
  await p.waitForTimeout(220);
};

const minimizeListen = async (p) => {
  await p.click('[data-action="listen-minimize"]');
  await p.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
  await p.waitForTimeout(240);
};

const openWhere = async (p) => {
  await expandListen(p);
  await p.evaluate(() => document.querySelector('[data-action="listen-panel"][data-val="where"]').click());
  await p.waitForSelector('#listenPanel .lp-follow-pills', { timeout: 4000 });
};

const sentText = (p) => p.evaluate(() => {
  const el = document.querySelector('#readerBody .lp-sent');
  return el ? el.textContent : '';
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ---------- A. 默认跟读 + 句级高亮 ---------- */
  {
    const p = await newPage(browser, {}, errs);
    const defOn = await p.evaluate(() => {
      const set = JSON.parse(localStorage.getItem('mojuan.state.v1')).settings;
      return set.listenFollow;
    });
    ok('T0 老状态里没有这个键时按「开」算', defOn === undefined || defOn === true, String(defOn));

    await startListen(p);
    await p.waitForSelector('#readerBody .lp-sent', { timeout: 6000 });
    const s1 = await sentText(p);
    const spoke = await p.evaluate(() => (window.__tts.__spoke || []).slice(-1)[0] || '');
    ok('T1 开始听之后正文里出现了这一句的高亮', !!s1.trim(), JSON.stringify(s1));
    /* 假语音念得比人快得多，采样时可能已经念到第 2 段，所以对照「刚念过的那一句」而不是写死第 1 段 */
    ok('T2 高亮的正是正在念的那一句', !!s1 && spoke.indexOf(s1) === 0, JSON.stringify([s1, spoke]));

    const cls = await p.evaluate(() => {
      const el = document.querySelector('#readerBody .lp-sent');
      const par = el.closest('p');
      return { par: par.className, bg: getComputedStyle(par).backgroundImage };
    });
    ok('T3 该段同时带 lp-active 与 lp-follow', /lp-active/.test(cls.par) && /lp-follow/.test(cls.par), JSON.stringify(cls));
    ok('T4 跟读时整段的暖底让给那一句（段落不再铺渐变）', cls.bg === 'none', cls.bg);

    await p.waitForTimeout(900);
    const s2 = await sentText(p);
    ok('T5 句子往后念，高亮跟着换到后面那句', !!s2 && s2 !== s1, JSON.stringify(s2));

    const n = await p.evaluate(() => document.querySelectorAll('#readerBody .lp-sent').length);
    ok('T6 同一时刻只标一处，不会越积越多', n >= 1 && n <= 4, String(n));

    const intact = await p.evaluate(() => {
      const el = document.querySelector('#readerBody .reader-paper p');
      return { txt: el.textContent, marks: el.textContent.split('山色空蒙雨亦奇').length - 1 };
    });
    ok('T7 包了 span 之后正文没丢字也没重影',
      intact.txt.indexOf('这是第1段。山色空蒙雨亦奇') === 0 && intact.marks === 1,
      JSON.stringify(intact).slice(0, 90));

    const hl = await p.evaluate(() => {
      const el = document.querySelector('#readerBody .lp-sent');
      const st = getComputedStyle(el);
      return { bg: st.backgroundColor, cls: el.className };
    });
    ok('T8 那一句确实带着可见的底色（不是只加了个空 class）',
      /lp-sent/.test(hl.cls) && hl.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(hl));
    await p.close();
  }

  /* ---------- B. 关掉跟读 ---------- */
  {
    const p = await newPage(browser, {}, errs);
    await startListen(p);
    await p.waitForSelector('#readerBody .lp-sent', { timeout: 6000 });

    await openWhere(p);
    const pills = await p.evaluate(() => Array.from(document.querySelectorAll('#listenPanel .lp-follow-pills .rs-pill'))
      .map((b) => ({ v: b.dataset.val, on: b.classList.contains('active') })));
    ok('T9 面板里有「跟读 / 只出声」两档，默认停在跟读',
      pills.length === 2 && pills[0].v === 'on' && pills[0].on, JSON.stringify(pills));

    await p.evaluate(() => document.querySelector('#listenPanel [data-action="listen-follow"][data-val="off"]').click());
    await p.waitForTimeout(180);
    await minimizeListen(p);
    ok('T10 点「只出声」后句子高亮撤掉', (await p.evaluate(() => document.querySelectorAll('#readerBody .lp-sent').length)) === 0);
    ok('T11 关掉的状态写进了 settings',
      await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).settings.listenFollow === false));

    await p.waitForTimeout(900);
    const st = await p.evaluate(() => ({
      sent: document.querySelectorAll('#readerBody .lp-sent').length,
      par: (document.querySelector('#readerBody p.lp-active') || {}).className || '',
      bg: (() => { const e = document.querySelector('#readerBody p.lp-active'); return e ? getComputedStyle(e).backgroundImage : ''; })()
    }));
    ok('T12 只出声时不再标句', st.sent === 0, String(st.sent));
    ok('T13 只出声时段落暖底回来了（眼睛还知道念到哪段）',
      /lp-active/.test(st.par) && !/lp-follow/.test(st.par) && st.bg !== 'none', JSON.stringify(st));

    await openWhere(p);
    await p.evaluate(() => document.querySelector('#listenPanel [data-action="listen-follow"][data-val="on"]').click());
    await p.waitForTimeout(180);
    await minimizeListen(p);
    await p.waitForTimeout(240);
    ok('T14 重新打开跟读，句子高亮立刻回来',
      (await p.evaluate(() => document.querySelectorAll('#readerBody .lp-sent').length)) >= 1);
    await p.close();
  }

  /* ---------- C. 句子跑出视野要拉回来 ---------- */
  {
    const p = await newPage(browser, {}, errs);
    await startListen(p);
    await p.waitForSelector('#readerBody .lp-sent', { timeout: 6000 });
    /* 手动把正文推到很后面，让正在念的句子离开视口 */
    await p.evaluate(() => { document.getElementById('readerBody').scrollTop = 2600; });
    await p.waitForTimeout(1600);
    const r = await p.evaluate(() => {
      const el = document.querySelector('#readerBody .lp-sent');
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), vh: innerHeight };
    });
    ok('T15 句子跑出视野后，正文自己把它带回来', !!r && r.bottom > 0 && r.top < r.vh, JSON.stringify(r));
    await p.close();
  }

  /* ---------- D. 念到下一章，正文跟着翻过去 ---------- */
  {
    const p = await newPage(browser, {}, errs);
    await startListen(p, 'lfshort', 1);
    await p.waitForFunction(() => {
      const h = document.querySelector('#readerBody .reader-paper h1');
      return h && h.textContent.indexOf('第二章') === 0;
    }, null, { timeout: 12000 }).catch(() => {});
    /* 章翻过来之后，标句要等下一次渲染节拍（约 1 秒的巡检），别抢在前面采样 */
    await p.waitForSelector('#readerBody .lp-sent', { timeout: 6000 }).catch(() => {});
    const got = await p.evaluate(() => ({
      h: (document.querySelector('#readerBody .reader-paper h1') || {}).textContent || '',
      hash: location.hash,
      sent: (document.querySelector('#readerBody .lp-sent') || {}).textContent || ''
    }));
    ok('T16 短章念完，正文自己翻到下一章', got.h.indexOf('第二章') === 0, JSON.stringify(got));
    ok('T17 翻过去的章里同样标出了正在念的那一句', !!got.sent.trim(), JSON.stringify(got.sent));
    ok('T18 路由也跟着变了（刷新不会退回上一章）', /#\/reader\/lfshort\/2$/.test(got.hash), got.hash);
    await p.close();
  }

  /* ---------- E. 翻页模式也标句 ---------- */
  {
    const p = await newPage(browser, { pageMode: 'flip' }, errs);
    await startListen(p);
    await p.waitForSelector('#flipPage .lp-sent', { timeout: 8000 });
    ok('T19 翻页模式下当前页里也标出了正在念的那一句', true);
    const one = await p.evaluate(() => ({
      n: document.querySelectorAll('#flipPage .lp-sent').length,
      pg: document.querySelectorAll('#flipPage').length
    }));
    ok('T20 只标当前页，不会跨页乱标', one.n >= 1 && one.n <= 4 && one.pg === 1, JSON.stringify(one));
    await p.close();
  }

  /* ---------- F. 停止听卷要清干净 ---------- */
  {
    const p = await newPage(browser, {}, errs);
    await startListen(p);
    await p.waitForSelector('#readerBody .lp-sent', { timeout: 6000 });
    const before = await p.evaluate(() => ({
      sent: document.querySelectorAll('#readerBody .lp-sent').length,
      txt: document.querySelector('#readerBody .reader-paper p').textContent
    }));
    await p.evaluate(() => {
      const b = document.querySelector('[data-action="listen-close"]');
      if (b) b.click();
    });
    await p.waitForTimeout(400);
    const after = await p.evaluate(() => ({
      sent: document.querySelectorAll('#readerBody .lp-sent').length,
      act: document.querySelectorAll('#readerBody .lp-active').length,
      txt: document.querySelector('#readerBody .reader-paper p').textContent
    }));
    ok('T21 停止听卷后句子高亮与段落底纹都撤了', after.sent === 0 && after.act === 0, JSON.stringify(after));
    ok('T22 撤掉高亮后正文与停下之前一字不差', after.txt === before.txt,
      JSON.stringify([before.txt.slice(0, 40), after.txt.slice(0, 40)]));
    await p.close();
  }

  console.log('');
  if (errs.length) { console.log('页面错误：'); errs.forEach((e) => console.log('  ! ' + e)); }
  console.log(`听卷跟读：${pass} 过 / ${fail} 败`);
  await browser.close();
  process.exit(fail || errs.length ? 1 : 0);
})();
