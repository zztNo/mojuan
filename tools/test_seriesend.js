/* 墨卷 · 连卷念到架上最后一卷时的收尾小结
   覆盖：三卷连着听完后报「连卷念完 3 卷」、面板留一行走过哪几卷、播报念得全、
   只听完一卷时不谎称「连卷念完」、手动换章后收尾收起、重开一卷重新算、夜墨下看得见。 */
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

/* 假语音：每句 80ms 就 onend，三卷几秒念完，连卷才跑得起来。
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

/* 三卷各一章、每章三句：连卷一路走完用不了两秒 */
function seedSource() {
  window.MJ.sources.register({
    id: 'wn:se', name: '收尾测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'sA', sourceId: 'wn:se', title: '甲卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '甲卷第一章' }] },
      { id: 'sB', sourceId: 'wn:se', title: '乙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '乙卷第一章' }, { no: 2, title: '乙卷第二章' }] },
      /* 丙卷两章：连卷从第 1 章接过来，念到第 2 章末才停——这样「上一章」才有得切，
         收尾行「手动换章就收起」也才验得出来 */
      { id: 'sC', sourceId: 'wn:se', title: '丙卷', author: '无名氏', category: '古籍', online: true,
        chapters: [{ no: 1, title: '丙卷第一章' }, { no: 2, title: '丙卷第二章' }] }
    ],
    getChapterSync: (id, no) => [
      id + '第' + no + '章第1句。', id + '第' + no + '章第2句。', id + '第' + no + '章第3句。'
    ],
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || ['sA', 'sB', 'sC'], progress: {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] },
    annotations: {},
    listenScope: 'series'
  }));
}

const newPage = async (browser, arg, errs) => {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/reader/sA/1'; });
  await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 10000 });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(120);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
  const tr = document.querySelector('#listenTrail');
  const bar = tr ? tr.getBoundingClientRect() : null;
  const play = document.querySelector('#listenPlay');
  return {
    book: (document.querySelector('.listen-book') || {}).textContent || '',
    chapter: (document.querySelector('#listenChapter') || {}).textContent || '',
    trail: tr ? tr.innerText.replace(/\n/g, ' ') : '',
    trailW: bar ? Math.round(bar.width) : 0,
    trailH: bar ? Math.round(bar.height) : 0,
    trailColor: tr ? getComputedStyle(tr).color : '',
    toast: (document.querySelector('#toast') || {}).textContent || '',
    announce: (document.querySelector('#listenAnnounce') || {}).textContent || '',
    playLabel: play ? play.getAttribute('aria-label') : '',
    lastRead: st.lastRead || '',
    spoke: (window.__tts && window.__tts.__spoke) || []
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 三卷连着听到底');
  const p = await newPage(browser, {}, errs);
  await p.waitForSelector('#listenTrail', { timeout: 20000 });
  await p.waitForTimeout(220);
  const a = await snap(p);
  ok('A1 一路走到了丙卷', /丙卷/.test(a.chapter) && /丙卷/.test(a.book), a.book + ' / ' + a.chapter);
  ok('A2 面板留一行收尾：连卷念完 3 卷', /连卷念完 3 卷/.test(a.trail), a.trail);
  ok('A3 这一程走过哪几卷，按接过顺序串起来',
    /《甲卷》/.test(a.trail) && /《乙卷》/.test(a.trail) && /《丙卷》/.test(a.trail)
      && a.trail.indexOf('《甲卷》') < a.trail.indexOf('《乙卷》')
      && a.trail.indexOf('《乙卷》') < a.trail.indexOf('《丙卷》'),
    a.trail);
  ok('A4 收尾行有宽有高（不是空壳）', a.trailW > 120 && a.trailH >= 16, a.trailW + '×' + a.trailH);
  ok('A5 toast 报「连卷念完 3 卷」', /连卷念完 3 卷/.test(a.toast), a.toast);
  ok('A6 读屏念得出卷数与卷名',
    /连卷念完 3 卷/.test(a.announce) && /甲卷/.test(a.announce) && /丙卷/.test(a.announce)
      && /架上已经没有下一卷/.test(a.announce), a.announce);
  ok('A7 停下来了（播放键回到「播放」）', a.playLabel === '播放', a.playLabel);
  ok('A8 三卷都念过', ['sA', 'sB', 'sC'].every((id) => a.spoke.some((t) => t.indexOf(id) === 0)),
    String(a.spoke.length));
  ok('A9 书架的「接着读」停在最后一卷', a.lastRead === 'sC', a.lastRead);

  console.log('\n[二] 手动换章后收尾收起');
  await p.evaluate(() => { const b = document.querySelector('[data-action="listen-prev"]'); if (b) b.click(); });
  await p.waitForTimeout(400);
  const b = await snap(p);
  ok('B1 收尾那行没了', !b.trail, b.trail);
  ok('B2 播报也不再停在「连卷念完」那句上（重画后清空）', !/连卷念完/.test(b.announce), b.announce);

  console.log('\n[三] 只听完一卷：不谎称「连卷念完」');
  const p2 = await newPage(browser, { shelf: ['sA'] }, errs);
  await p2.waitForFunction(() => {
    const t = (document.querySelector('#toast') || {}).textContent || '';
    return /架上已经没有下一卷/.test(t);
  }, null, { timeout: 20000 });
  await p2.waitForTimeout(200);
  const c = await snap(p2);
  ok('C1 toast 只说架上没有下一卷', /架上已经没有下一卷/.test(c.toast), c.toast);
  ok('C2 没有收尾那行', !c.trail, c.trail);
  ok('C3 不提「连卷念完」', !/连卷念完/.test(c.announce), c.announce);

  console.log('\n[四] 重开一卷：这一程重新算');
  await p2.evaluate(() => { const b = document.querySelector('[data-action="listen-close"]'); if (b) b.click(); });
  await p2.waitForTimeout(320);
  const gone = await p2.evaluate(() => !!document.querySelector('#listenRoot'));
  ok('D0 听卷收起了', !gone, String(gone));
  await p2.evaluate(() => { location.hash = '#/reader/sA/1'; });
  await p2.waitForTimeout(400);
  await p2.click('[data-action="toggle-tts"]');
  await p2.waitForSelector('#listen', { timeout: 8000 });
  await p2.waitForTimeout(160);
  const d0 = await snap(p2);
  ok('D1 重新开卷时没有残留的收尾行', !d0.trail, d0.trail);
  await p2.waitForFunction(() => {
    const t = (document.querySelector('#toast') || {}).textContent || '';
    return /架上已经没有下一卷/.test(t);
  }, null, { timeout: 20000 });
  const d = await snap(p2);
  ok('D2 又从这一卷算起：仍只有一卷，不报「连卷念完」', !d.trail && !/连卷念完/.test(d.toast), d.trail + ' / ' + d.toast);

  console.log('\n[五] 夜墨下收尾行看得见');
  const p3 = await newPage(browser, { theme: 'night' }, errs);
  await p3.waitForSelector('#listenTrail', { timeout: 20000 });
  await p3.waitForTimeout(200);
  const e = await snap(p3);
  ok('E1 夜墨下也留了收尾行', /连卷念完 3 卷/.test(e.trail), e.trail);
  ok('E2 收尾行有颜色、宽度撑得开', e.trailW > 120 && /color|rgb|oklch/.test(e.trailColor || ''),
    e.trailColor + ' / ' + e.trailW);

  ok('F1 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
