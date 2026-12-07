/* 墨卷 · 听卷页章名底下那行「这一章还剩多久、这一卷还剩几章」
   覆盖：开卷就报得出来、与进度条右边那个总时长同一把尺子、换语速一起变、
   换章跟着变、最后一章不说「还剩 0 章」、窄屏单行、夜墨看得清、
   每秒的刷新不重写这行字（只在分钟数变了才动 DOM）。 */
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

/* 慢速假语音：不立刻 onend，免得一章念完自己换章，测试要停在原地看那一行 */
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

/* 与页面同一个拼法：章标题一行 + 8 段，段间一个换行（listen.text = parts.join('\n')） */
const PARA_N = 8;
const CH_TOTAL = 14;
const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。';
function chapLen(id, ch) {
  let n = ('第' + ch + '章').length;
  for (let i = 0; i < PARA_N; i += 1) n += paraOf(id, ch, i).length + 1;
  return n;
}
/* 与页面里 listenLeftDur 同一套措辞 */
function restText(sec) {
  if (sec < 60) return '不到 1 分钟';
  if (sec < 120) return '不到 2 分钟';
  return '约 ' + Math.round(sec / 60) + ' 分钟';
}
/* 与页面里 durText 同一套：整卷时长走粗档（「1 小时 20 分」比「80 分钟」好读） */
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
/* 其余各章的正文段字数（不含章标题——listenRestChars 数的就是这些） */
function restBodyChars(id, ch) {
  let n = 0;
  for (let c = ch + 1; c <= CH_TOTAL; c += 1) n += chapLen(id, c) - ('第' + c + '章').length;
  return n;
}
function expectRest(id, ch, rate, fromChar) {
  const len = chapLen(id, ch);
  const left = Math.max(0, len - (fromChar || 0));
  const main = left > 0 ? '本章还剩' + restText(left / (rate * 4.6)) : '本章已念完';
  const rest = CH_TOTAL - ch;
  if (!rest) return main + ' · 本卷最后一章';
  const sec = (left + restBodyChars(id, ch)) / (rate * 4.6);
  return main + ' · 本卷还剩 ' + rest + ' 章 · 听完' + bookRestText(sec);
}

function seedSource(arg) {
  const id = arg.id; const chapters = arg.chapters || CH_TOTAL;
  const paraOf = (b, ch, i) => '第 ' + (i + 1) + ' 段的话，' + b + ' 卷 ' + ch + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。';
  const partsOf = (b, ch) => {
    const out = ['第' + ch + '章'];
    for (let i = 0; i < 8; i += 1) out.push(paraOf(b, ch, i));
    return out;
  };
  window.MJ.sources.register({
    id: 'wn:rs', name: '剩余时长测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{ id, sourceId: 'wn:rs', title: id.toUpperCase() + '卷', author: '试者', category: '试类甲',
      online: true, seal: id.charAt(0).toUpperCase(), c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: chapters }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' })) }],
    getChapterSync: (b, no) => partsOf(b, no).slice(1),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: [o.id || 'sb'], lastRead: '', progress: {}, listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: o.theme === 'night' ? 'night' : 'xuan',
      fs: 19, lh: 2, rate: o.rate || 1 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

const openListen = async (p, ch, id) => {
  await p.evaluate((a) => { location.hash = '#/reader/' + a.id + '/' + a.ch; }, { id: id || 'sb', ch });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.waitForTimeout(260);
  await p.evaluate(() => document.querySelector('[data-action="toggle-tts"]').click());
  await p.waitForTimeout(520);
};

const snap = (p) => p.evaluate(() => {
  const rest = document.querySelector('#listenRest');
  const chap = document.querySelector('#listenChapter');
  const lyric = document.querySelector('#listenLyric');
  const total = document.querySelector('#lpTotal');
  const now = document.querySelector('#lpNow');
  const kids = document.querySelector('#listen main .listen-main') || (chap ? chap.parentElement : null);
  const order = kids ? Array.from(kids.children).map((el) => el.id || el.className) : [];
  const box = rest ? rest.getBoundingClientRect() : null;
  return {
    there: !!rest,
    text: rest ? rest.textContent : '',
    color: rest ? getComputedStyle(rest).color : '',
    over: rest ? rest.scrollWidth - rest.clientWidth : 0,
    h: box ? Math.round(box.height) : 0,
    chap: chap ? chap.textContent : '',
    // 歌词块在不在这一行后面（位置得压得住顺序，不是靠 DOM 顺序猜）
    lyricTop: lyric ? Math.round(lyric.getBoundingClientRect().top) : 0,
    restBottom: box ? Math.round(box.bottom) : 0,
    total: total ? total.textContent : '',
    now: now ? now.textContent : '',
    order
  };
});

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, { id: arg.id || 'sb', chapters: arg.chapters || CH_TOTAL });
  return p;
};

const toSec = (t) => {
  const m = /^(\d+):(\d+)$/.exec(t || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 开卷就摆在章名底下，且与右边那个总时长说同一件事');
  {
    const p = await newPage(browser, { id: 'sb', rate: 1 }, errs);
    await openListen(p, 1);
    const s = await snap(p);
    const want = expectRest('sb', 1, 1, 0);
    ok('A1 章名底下多了一行', s.there && s.text.length > 0, s.text);
    ok('A2 写「' + want + '」', s.text === want, s.text);
    ok('A3 这一行在章名之下、歌词块之上（不是吊在别处）',
      s.restBottom <= s.lyricTop && s.order.indexOf('listenChapter') < s.order.indexOf('listenRest'),
      s.restBottom + ' / ' + s.lyricTop + ' / ' + JSON.stringify(s.order));
    ok('A4 章名照旧在（没被这行挤掉）', s.chap === '第1章', s.chap);
    /* 整章 989 字 ÷ 4.6 = 215 秒，右边写 03:35；左边说「约 4 分钟」，
       两者是同一个人算的（不是又另估一个数） */
    const total = toSec(s.total);
    ok('A5 与右边总时长对得上：' + s.total + ' 也落在「' + want.split(' · ')[0].replace('本章还剩', '') + '」上',
      total > 0 && s.text.split(' · ')[0] === '本章还剩' + restText(total), s.total + ' / ' + s.text);
    ok('A6 这一卷还有 13 章没念', /本卷还剩 13 章/.test(s.text), s.text);
    await p.close();
  }

  console.log('\n[二] 换语速：两处一起变，不是只变一个');
  {
    const p1 = await newPage(browser, { id: 'sb', rate: 1 }, errs);
    await openListen(p1, 1);
    const a = await snap(p1);
    await p1.close();
    const p2 = await newPage(browser, { id: 'sb', rate: 2 }, errs);
    await openListen(p2, 1);
    const b = await snap(p2);
    ok('B1 2× 下这一行也跟着缩短（' + a.text.split(' · ')[0] + ' → ' + b.text.split(' · ')[0] + '）',
      a.text !== b.text && expectRest('sb', 1, 2, 0) === b.text, b.text);
    ok('B2 右边总时长同样缩了一半（' + a.total + ' → ' + b.total + '）',
      toSec(b.total) > 0 && Math.abs(toSec(b.total) - toSec(a.total) / 2) <= 2,
      a.total + ' / ' + b.total);
    ok('B3 左边那一行与新的总时长仍对得上',
      b.text.split(' · ')[0] === '本章还剩' + restText(toSec(b.total)), b.total + ' / ' + b.text);
    await p2.close();
  }

  console.log('\n[三] 换章：章名与「还剩几章」一起走');
  {
    const p = await newPage(browser, { id: 'sb', rate: 1 }, errs);
    await openListen(p, 1);
    await p.evaluate(() => document.querySelector('[data-action="listen-next"]').click());
    await p.waitForTimeout(700);
    const s = await snap(p);
    ok('C1 章名换到第 2 章', s.chap === '第2章', s.chap);
    ok('C2 这一行换成第 2 章的账（' + expectRest('sb', 2, 1, 0) + '）',
      s.text === expectRest('sb', 2, 1, 0), s.text);
    ok('C3 「本卷还剩 12 章」跟着少了一章', /本卷还剩 12 章/.test(s.text), s.text);
    await p.close();
  }

  console.log('\n[四] 最后一章：说「本卷最后一章」，不说「还剩 0 章」');
  {
    const p = await newPage(browser, { id: 'sb', rate: 1 }, errs);
    await openListen(p, CH_TOTAL);
    const s = await snap(p);
    ok('D1 章名是第 14 章', s.chap === '第14章', s.chap);
    ok('D2 写「本卷最后一章」', /本卷最后一章/.test(s.text), s.text);
    ok('D3 不写「还剩 0 章」这种数', !/还剩 0 章/.test(s.text), s.text);
    ok('D4 剩下那一章的时间照报', /^本章还剩/.test(s.text), s.text);
    await p.close();
  }

  console.log('\n[五] 只有一章的卷：也一样说「最后一章」');
  {
    const p = await newPage(browser, { id: 'one', chapters: 1, rate: 1 }, errs);
    await openListen(p, 1, 'one');
    const s = await snap(p);
    ok('E1 章名是第 1 章', s.chap === '第1章', s.chap);
    ok('E2 写「本卷最后一章」（1 章的书也是最后一章）', /本卷最后一章/.test(s.text), s.text);
    await p.close();
  }

  console.log('\n[六] 拖进度条：剩余跟着少，但不乱说');
  {
    const p = await newPage(browser, { id: 'sb', rate: 1 }, errs);
    await openListen(p, 1);
    const before = await snap(p);
    const box = await p.evaluate(() => {
      const r = document.querySelector('#lpTrack').getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width };
    });
    await p.mouse.click(box.x + box.w * 0.5, box.y);
    await p.waitForTimeout(320);
    const after = await snap(p);
    /* 三个档都要认得：拖到一半往往落进「不到 2 分钟」，只认「约 N 分钟」会漏 */
    /* 只看第一段「本章还剩…」：整卷那句里也有「约」，全文取第一个会拿错 */
    const m = (t) => {
      const head = String(t).split(' · ')[0];
      const k = /约 (\d+) 分钟/.exec(head);
      if (k) return Number(k[1]) * 60;
      if (/不到 2 分钟/.test(head)) return 120;
      if (/不到 1 分钟/.test(head)) return 60;
      return -1;
    };
    const mb = m(before.text), ma = m(after.text);
    ok('F1 拖到一半，剩下的时间变少（第 ' + mb + ' 秒档 → 第 ' + ma + ' 秒档）', ma > 0 && mb > ma,
      before.text + ' | ' + after.text);
    ok('F2 剩的不是原来那么多（确实跟着走）', after.text !== before.text, after.text);
    ok('F3 与拖完后的总时长仍对得上', after.text.split(' · ')[0] === '本章还剩' + restText(toSec(after.total) - toSec(after.now)),
      after.total + ' / ' + after.now + ' / ' + after.text);
    await p.close();
  }

  console.log('\n[七] 窄屏与夜墨');
  {
    const p = await newPage(browser, { id: 'sb', rate: 1 }, errs, 360);
    await openListen(p, 1);
    const s = await snap(p);
    ok('G1 360px 上这一行不横向溢出', s.over <= 0, s.over);
    ok('G2 360px 上只有一行高（没折成两行）', s.h > 0 && s.h <= 26, s.h + 'px');
    ok('G3 360px 上百分比/章数都没被切掉', /本卷还剩 \d+ 章/.test(s.text), s.text);
    await p.close();
  }
  {
    const p = await newPage(browser, { id: 'sb', rate: 1, theme: 'night' }, errs);
    await openListen(p, 1);
    const s = await snap(p);
    const bodyBg = await p.evaluate(() => getComputedStyle(document.querySelector('#listen main') || document.body).backgroundColor);
    ok('H1 夜墨下这行字有颜色（不是继承到看不见）', !!s.color && s.color !== 'rgba(0, 0, 0, 0)', s.color);
    ok('H2 夜墨下与底色分得开（不是同色）', s.color.replace(/\s/g, '') !== bodyBg.replace(/\s/g, ''),
      s.color + ' vs ' + bodyBg);
    await p.close();
  }

  console.log('\n[八] 每秒的刷新不重写这行字');
  {
    const p = await newPage(browser, { id: 'sb', rate: 1 }, errs);
    await openListen(p, 1);
    await p.evaluate(() => {
      window.__restMut = 0;
      const el = document.querySelector('#listenRest');
      new MutationObserver(() => { window.__restMut += 1; })
        .observe(el, { childList: true, characterData: true, subtree: true });
    });
    const n1 = await p.evaluate(() => document.querySelector('#lpNow').textContent);
    await p.waitForTimeout(1500);
    const r = await p.evaluate(() => ({
      mut: window.__restMut,
      text: document.querySelector('#listenRest').textContent,
      now: document.querySelector('#lpNow').textContent
    }));
    ok('I1 进度那边的秒数确实在跑（' + n1 + ' → ' + r.now + '）', r.now !== n1, n1 + ' → ' + r.now);
    ok('I2 这一行 1.5 秒里最多只动过一次（跨分钟才会变）', r.mut <= 1, r.mut);
    ok('I3 内容没被刷坏', r.text === expectRest('sb', 1, 1, 0), r.text);
    await p.close();
  }

  ok('Z1 全程没有页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
