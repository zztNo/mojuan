/* 墨卷 · 连卷换卷时的衔接
   覆盖：接下一卷时从上次听到的地方接（不从头念）、不再抹掉那一卷的听书位置、
   听卷页那行「上一卷已念完」的来历、播报与 toast、没听过则从第一章起、
   手动换章后那句话收起、书架「接着读」跟着换卷、边听边读时正文自己翻过去。 */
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

/* 假语音：每句 80ms 就 onend，整章几秒念完，连卷才跑得起来。
   必须先给 onboundary——否则「秒结束且没有 boundary」会被当成没有中文语音。 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, __spoke: [],
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) {
      S.__spoke.push(u.text); S.speaking = false;
      setTimeout(() => {
        try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ }
        try { u.onend && u.onend(); } catch (e) { /* 忽略 */ }
      }, 80);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 甲卷两章（短），乙卷三章（第二章够长，接过去之后有时间看清）；
   每句都带编号，才验得出「接的是第几句」而不是碰巧从头念。 */
function seedSource() {
  const b2 = [];
  for (let i = 1; i <= 12; i += 1) b2.push('乙卷第二章第' + i + '句。');
  const b3 = [];
  for (let i = 1; i <= 8; i += 1) b3.push('乙卷第三章第' + i + '句。');
  window.MJ.sources.register({
    id: 'wn:hotest', name: '连卷测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'hA', sourceId: 'wn:hotest', title: '甲卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '甲卷第一章' }, { no: 2, title: '甲卷第二章' }] },
      { id: 'hB', sourceId: 'wn:hotest', title: '乙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '乙卷第一章' }, { no: 2, title: '乙卷第二章' }, { no: 3, title: '乙卷第三章' }] }
    ],
    getChapterSync: (id, no) => {
      if (id === 'hA') return no === 1 ? ['甲卷一之一。甲卷一之二。'] : ['甲卷二之一。甲卷二之二。'];
      if (no === 1) return ['乙卷第一章第1句。'];
      if (no === 2) return b2.slice();
      return b3.slice();
    },
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['hA', 'hB'], progress: {},
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] },
    listenScope: 'series',
    /* 乙卷上次听到第二章第 2 句（sents[0] 是章名，所以下标 2 = 第二章第 2 句） */
    listenPos: o.noPos ? {} : { hB: { ch: 2, sentIndex: 2, charIndex: 0, updated: Date.now() } }
  }));
}

const newPage = async (browser, arg, errs) => {
  const p = await browser.newPage({ viewport: { width: 430, height: 900 } });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  return p;
};

const startA = async (p) => {
  await p.evaluate(() => { location.hash = '#/reader/hA/1'; });
  await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 10000 });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(120);
};

const waitHandoff = async (p) => {
  await p.waitForFunction(() => {
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
    const el = document.querySelector('#listenChapter');
    const spoke = (window.__tts && window.__tts.__spoke) || [];
    return el && /乙卷/.test(el.textContent) && st.lastRead === 'hB'
      && spoke.some((t) => /^乙卷/.test(t) && /句。/.test(t));
  }, null, { timeout: 12000 });
  await p.waitForTimeout(60);
};

const snap = (p) => p.evaluate(() => {
  const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
  const hand = document.querySelector('#listenHandoff');
  return {
    book: (document.querySelector('.listen-book') || {}).textContent || '',
    title: (document.querySelector('.listen-top-title') || {}).textContent || '',
    chapter: (document.querySelector('#listenChapter') || {}).textContent || '',
    hand: hand ? hand.innerText.replace(/\n/g, ' ') : '',
    handBox: hand ? hand.getBoundingClientRect().width : 0,
    toast: (document.querySelector('#toast') || {}).textContent || '',
    announce: (document.querySelector('#listenAnnounce') || {}).textContent || '',
    lastRead: st.lastRead || '',
    posB: st.listenPos && st.listenPos.hB ? st.listenPos.hB : null,
    posA: st.listenPos && st.listenPos.hA ? st.listenPos.hA : null,
    spoken: (window.__tts && window.__tts.__spoke ? window.__tts.__spoke : []).slice(),
    hash: location.hash
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 乙卷听过一半：接上次听到的那一句');
  const p = await newPage(browser, {}, errs);
  await startA(p);
  await waitHandoff(p);
  const a = await snap(p);

  ok('A1 换到乙卷（标题与书名都跟上了）', /乙卷/.test(a.book) && /乙卷/.test(a.title), a.title);
  ok('A2 接的是第 2 章，不是从头第一章', a.chapter === '乙卷第二章', a.chapter);
  const firstB = a.spoken.filter((t) => /^乙卷/.test(t) && /句。/.test(t))[0] || '';
  ok('A3 从上次听到的那一句接：乙卷第二章第 2 句', firstB === '乙卷第二章第2句。', firstB);
  ok('A4 没有从第一章、也没有从第 1 句重念', a.spoken.indexOf('乙卷第一章第1句。') < 0
    && a.spoken.indexOf('乙卷第二章第1句。') < 0, JSON.stringify(a.spoken.slice(0, 3)));
  ok('A5 乙卷的听书位置没被抹掉', !!a.posB && Number(a.posB.ch) === 2, JSON.stringify(a.posB));
  ok('A6 听卷页写明这一卷是接过来的', /上一卷《甲卷》已念完/.test(a.hand) && /接着上次听到的第 2 章/.test(a.hand), a.hand);
  ok('A7 这行真的摊得开（不是零宽的隐形行）', a.handBox > 80, String(a.handBox));
  ok('A8 toast 说清接的是第几章', /接着念《乙卷》第 2 章/.test(a.toast), a.toast);
  ok('A9 读屏也收到同一句话', /接着念《乙卷》第 2 章/.test(a.announce), a.announce);
  ok('A10 书架的「接着读」换到乙卷', a.lastRead === 'hB', a.lastRead);

  /* 立刻停住，免得乙卷也念完、toast 被下一句盖掉 */
  await p.evaluate(() => { const b = document.querySelector('[data-action="listen-toggle"]'); if (b) b.click(); });
  await p.waitForTimeout(200);

  console.log('\n[二] 手动换章后，「接过来的」那句话收起');
  await p.evaluate(() => { const b = document.querySelector('[data-action="listen-next"]'); if (b) b.click(); });
  await p.waitForTimeout(500);
  const b2 = await p.evaluate(() => ({
    hand: !!document.querySelector('#listenHandoff'),
    chapter: (document.querySelector('#listenChapter') || {}).textContent || ''
  }));
  ok('B1 换到第 3 章', b2.chapter === '乙卷第三章', b2.chapter);
  ok('B2 那行来历不再显示', b2.hand === false, String(b2.hand));

  console.log('\n[三] 乙卷没听过：从第一章起');
  const p3 = await newPage(browser, { noPos: true }, errs);
  await startA(p3);
  await waitHandoff(p3);
  const c = await snap(p3);
  ok('C1 落在乙卷第一章', c.chapter === '乙卷第一章', c.chapter);
  ok('C2 从第一章第 1 句起念', c.spoken.indexOf('乙卷第一章第1句。') >= 0, JSON.stringify(c.spoken.slice(0, 3)));
  ok('C3 那行写「这卷从第 1 章起」', /这卷从第 1 章起/.test(c.hand), c.hand);
  ok('C4 不谎称「上次听到这里」', !/上次听到/.test(c.toast), c.toast);

  console.log('\n[四] 边听边读：正文跟着翻到乙卷');
  const p4 = await newPage(browser, {}, errs);
  await startA(p4);
  await p4.evaluate(() => { const b = document.querySelector('[data-action="listen-minimize"]'); if (b) b.click(); });
  await p4.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
  await p4.waitForTimeout(100);
  await waitHandoff(p4);
  await p4.waitForTimeout(400);
  const d = await p4.evaluate(() => ({
    hash: location.hash,
    id: (document.querySelector('#readerRoot') || {}).dataset ? document.querySelector('#readerRoot').dataset.currentBook : '',
    has: !!document.querySelector('#readerBody')
  }));
  ok('D1 正文已经翻到乙卷第 2 章', /#\/reader\/hB\/2/.test(d.hash) && d.id === 'hB', JSON.stringify(d));

  ok('E1 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
