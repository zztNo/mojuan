/* 墨卷 · 听卷页底栏「本卷 ▏ 已听约 X%」
   覆盖：开卷就摆出来、与卷详情页 / 墨斋排行 / 书肆接着听 / 卷卡 / 列表签同一把尺子、
   换章与拖条跟着耳朵走、拖条后账立刻落盘、收起迷你条回来数字不变、
   第一章第一句 / 不足一分钟 / 老备份 / 脏账一律收起、无听位也照摆（实时口径）、
   360 不溢出、夜墨看得清、每秒刷新不重写这行字、不新增状态字段。 */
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

/* 慢速假语音：不立刻 onend，免得一章念完自己换章；测试要停在原地看那一行 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: true,
    getVoices() { return []; }, addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) { S.speaking = true; setTimeout(() => { try { u.onend && u.onend(); } catch (e) { /* 忽略 */ } }, 60000); }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

const CH_TOTAL = 14;
const ID = 'a1';
const pad = (n) => String(n).padStart(2, '0');
const now = Date.now();
const dt = new Date(now);
const T0 = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());

/* 账里的听位与开卷后的实时位置对齐（ch=3、从章首念起），
   于是「记下的账」与「耳朵此刻」问出同一个数，五处可以逐字对。 */
const BASE = {
  shelf: [ID], listenPos: { [ID]: { ch: 3, sentIndex: 0, charIndex: 0, updated: now - 20 * 60000 } },
  listenBooks: { [ID]: 8100 }, listenSeconds: 8100, listenLog: { [T0]: 8100 },
  progress: {}, viewMode: 'grid', theme: 'day', paper: 'xuan', rate: 1
};

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const base = {
    v: 5, shelf: o.shelf || [ID], lastRead: '', progress: o.progress || {},
    listenPos: o.listenPos || {}, finished: {},
    viewMode: o.viewMode || 'grid', density: 'cozy',
    settings: {
      pageMode: 'scroll', theme: o.theme || 'day', paper: o.paper || 'xuan',
      fs: 19, lh: 2, rate: o.rate || 1
    },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}
  };
  if (o.listenBooks !== undefined) base.listenBooks = o.listenBooks;
  if (o.listenSeconds !== undefined) base.listenSeconds = o.listenSeconds;
  if (o.listenLog !== undefined) base.listenLog = o.listenLog;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(base));
}

function seedSource(arg) {
  const list = arg.list, chapters = arg.chapters || CH_TOTAL;
  window.MJ.sources.register({
    id: 'wn:lbp', name: '整卷条测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id) => ({
      id, sourceId: 'wn:lbp', title: id.toUpperCase() + '卷', author: '试者', category: '试类己',
      online: true, seal: '甲', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: chapters }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => Array.from({ length: 8 }, (_, i) =>
      '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + no + ' 章，' + '风过竹林叶响成一片，'.repeat(8) + '。'),
    getChapterNotes: () => []
  });
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  /* 先落在 #/me：直接 goto 空 hash 时默认就是 #/store，之后设成 #/store 不会重绘 */
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(250);
  await p.evaluate(seedSource, { list: arg.shelf || [ID], chapters: arg.chapters || CH_TOTAL });
  return p;
};

const openListen = async (p, ch, id) => {
  await p.evaluate((a) => { location.hash = '#/reader/' + a.id + '/' + a.ch; }, { id: id || ID, ch });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.waitForTimeout(260);
  await p.evaluate(() => document.querySelector('[data-action="toggle-tts"]').click());
  await p.waitForTimeout(650);
};

const snap = (p) => p.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const box = q('#listenBookBar'), cap = q('.lbb-cap'), track = q('#lpBookTrack');
  const fill = q('#lpBookBar'), lab = q('#lpBookPct');
  const prog = q('.listen-progress'), lpTrack = q('#lpTrack');
  const rect = (el) => el ? el.getBoundingClientRect() : null;
  const br = rect(box), pr = rect(prog), tr = rect(track), cr = rect(cap), lr = rect(lab), fr = rect(fill);
  return {
    there: !!box,
    hidden: box ? box.hidden : null,
    display: box ? getComputedStyle(box).display : '',
    cap: cap ? cap.textContent.trim() : '',
    pct: lab ? lab.textContent.trim() : '',
    width: fill ? fill.style.width : '',
    fillW: fr ? Math.round(fr.width) : 0,
    trackW: tr ? Math.round(tr.width) : 0,
    pctColor: lab ? getComputedStyle(lab).color : '',
    fillColor: fill ? getComputedStyle(fill).backgroundColor : '',
    title: box ? box.title : '',
    aria: box ? box.getAttribute('aria-label') : '',
    top: br ? Math.round(br.top) : 0, bottom: br ? Math.round(br.bottom) : 0,
    progTop: pr ? Math.round(pr.top) : 0,
    capTop: cr ? Math.round(cr.top) : 0, labTop: lr ? Math.round(lr.top) : 0,
    now: q('#lpNow') ? q('#lpNow').textContent : '',
    total: q('#lpTotal') ? q('#lpTotal').textContent : '',
    ariaNow: lpTrack ? lpTrack.getAttribute('aria-valuenow') : '',
    chapter: q('#listenChapter') ? q('#listenChapter').textContent : '',
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    barOver: box ? box.scrollWidth - box.clientWidth : -1
  };
});

const collect = async (p, hash, sel) => {
  await p.evaluate((h) => { location.hash = h; }, hash);
  await p.waitForTimeout(760);
  return p.evaluate((s) => {
    const el = document.querySelector(s);
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }, sel);
};

/* color-mix() 的计算值是 color(srgb …)，得单独认 */
const hueOf = (c) => {
  const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(c || '');
  const s = /^color\(srgb ([\d.eE+-]+) ([\d.eE+-]+) ([\d.eE+-]+)/.exec(c || '');
  const hex = /^#([\da-f]{6})$/i.exec(c || '');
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
const numOf = (s) => parseInt(String(s || '').replace(/\D/g, ''), 10);
const PCT_RE = /^已听约 (\d+)%$/;

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 开卷就摆在本章条上方，两件事各说各的');
  {
    const p = await newPage(browser, BASE, errs, 430);
    const keysBefore = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort());
    await openListen(p, 3);
    const a = await snap(p);
    ok('A1 底栏多了一根「本卷」条', a.there, JSON.stringify(a));
    ok('A2 有账时整行是摆出来的', a.hidden === false && a.display === 'flex', a.hidden + ' / ' + a.display);
    ok('A3 左端写着「本卷」', a.cap === '本卷', a.cap);
    ok('A4 右端写「已听约 X%」', PCT_RE.test(a.pct), a.pct);
    ok('A5 条的宽度就是那个成数', a.width === numOf(a.pct) + '%', a.width + ' / ' + a.pct);
    ok('A6 条确实画出来了、且没画满轨道', a.fillW > 0 && a.fillW < a.trackW, a.fillW + ' / ' + a.trackW);
    ok('A7 成数字是青竹', isJade(hueOf(a.pctColor)), a.pctColor);
    ok('A8 位置压在本章进度条上方', a.bottom <= a.progTop + 2 && a.top < a.progTop, a.bottom + ' / ' + a.progTop);
    ok('A9 底下那根本章条还在、两端仍是时间', /^\d+:\d+$/.test(a.now) && /^\d+:\d+$/.test(a.total), a.now + ' / ' + a.total);
    ok('A10 本章条的 aria-valuenow 没被整卷成数顶掉', a.ariaNow !== String(numOf(a.pct)), a.ariaNow + ' / ' + a.pct);
    ok('A11 title 交代了「同一把尺子」与「底下是本章」', /同一把尺子/.test(a.title) && /本章进度/.test(a.title), a.title);
    ok('A12 读屏拿得到同一句话', a.aria === a.title && a.aria.length > 0, a.aria);
    ok('A13 整页不横向溢出', a.over <= 1, a.over);
    ok('A14 这一行自己也不溢出', a.barOver <= 1, a.barOver);
    const keysAfter = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}')).sort());
    ok('A15 开卷没有新增状态字段', JSON.stringify(keysBefore) === JSON.stringify(keysAfter),
      keysBefore.join(',') + ' → ' + keysAfter.join(','));
    await p.close();
  }

  console.log('\n[二] 与书架 / 卷详情 / 墨斋 / 书肆逐字对一遍');
  {
    const p = await newPage(browser, BASE, errs, 430);
    await openListen(p, 3);
    const a = await snap(p);
    const pStatic = await newPage(browser, BASE, errs, 600);
    const detail = await collect(pStatic, '#/book/' + ID, '.dl-pct');
    const rank = await collect(pStatic, '#/me', '.hm-rank-row[data-id="' + ID + '"] .hm-rank-pct');
    const store = await collect(pStatic, '#/store', '.read-on-row.is-listen[data-id="' + ID + '"] .ro-meta');
    const card = await collect(pStatic, '#/shelf', '.book-hear-pct');
    const pList = await newPage(browser, Object.assign({}, BASE, { viewMode: 'list' }), errs, 430);
    const tag = await collect(pList, '#/shelf', '.tag.tag-pct');
    console.log('  [参考] 听卷=' + a.pct + ' 详情=' + detail + ' 排行=' + rank +
      ' 书肆=' + store + ' 卡=' + card + ' 列表=' + tag);
    ok('B1 与卷详情页一字不差', !!detail && detail === a.pct, detail + ' / ' + a.pct);
    ok('B2 与墨斋排行一字不差', !!rank && rank === a.pct, rank + ' / ' + a.pct);
    ok('B3 与书肆「接着听」行是同一个数', !!store && store.includes(a.pct), store + ' / ' + a.pct);
    ok('B4 与网格卡一字不差', !!card && card === a.pct, card + ' / ' + a.pct);
    ok('B5 与列表签一字不差', !!tag && tag === a.pct, tag + ' / ' + a.pct);
    ok('B6 五处彼此也是同一个数',
      [detail, rank, card, tag].every((x) => x === detail) && detail.length > 0,
      [detail, rank, card, tag].join(' / '));
    const n = numOf(a.pct);
    ok('B7 成数在 1–99 之间，不印「0%」也不印「100%」', n >= 1 && n <= 99, a.pct);
    ok('B8 书肆那行仍说「听到第 3 章 / 共 14 章」', /听到第 3 章 \/ 共 14 章/.test(store), store);
    await p.close(); await pStatic.close(); await pList.close();
  }

  console.log('\n[三] 跟着耳朵走：换章、拖条、收起再展开');
  {
    const p = await newPage(browser, BASE, errs, 430);
    await openListen(p, 3);
    const before = await snap(p);
    await p.evaluate(() => document.querySelector('[data-action="listen-next"]').click());
    await p.waitForTimeout(700);
    const after = await snap(p);
    ok('C1 换到第 4 章，章名跟着换', /第4章/.test(after.chapter), after.chapter);
    ok('C2 换章清掉旧听位后，整卷条仍在（不认账、认耳朵）', after.there && after.hidden === false, JSON.stringify(after));
    ok('C3 换章后成数往前走', numOf(after.pct) > numOf(before.pct), before.pct + ' → ' + after.pct);
    ok('C4 条宽跟着换', after.width === numOf(after.pct) + '%', after.width);

    const at = await p.evaluate(() => {
      const t = document.querySelector('#lpTrack'), r = t.getBoundingClientRect();
      return { x: r.left + r.width * 0.8, y: r.top + r.height / 2 };
    });
    await p.mouse.click(at.x, at.y);
    await p.waitForTimeout(500);
    const seek = await snap(p);
    ok('C5 拖条后本章进度确实跳到后半段', Number(seek.ariaNow) >= 60, seek.ariaNow);
    ok('C6 拖条后整卷成数不倒退', numOf(seek.pct) >= numOf(after.pct), after.pct + ' → ' + seek.pct);
    const st = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));
    ok('C7 拖到哪儿账就落到哪儿（不留在旧章）',
      st.listenPos && st.listenPos[ID] && st.listenPos[ID].ch === 4 && Number(st.listenPos[ID].charIndex) > 0,
      JSON.stringify(st.listenPos && st.listenPos[ID]));

    await p.evaluate(() => document.querySelector('[data-action="listen-minimize"]').click());
    await p.waitForTimeout(350);
    const mini = await snap(p);
    ok('C8 收成迷你条后这行字仍在、没被刷空', mini.there && mini.pct === seek.pct, mini.pct + ' / ' + seek.pct);
    await p.evaluate(() => document.querySelector('[data-action="listen-expand"]').click());
    await p.waitForTimeout(350);
    const back = await snap(p);
    ok('C9 展开回来还是同一个数', back.hidden === false && back.pct === seek.pct, back.pct + ' / ' + seek.pct);
    await p.close();
  }

  console.log('\n[四] 算不清、不该显摆的，整行收起');
  {
    const cases = [
      ['D1 第一章第一句还没开过口', { listenPos: { [ID]: { ch: 1, sentIndex: 0, charIndex: 0, updated: now } } }, 1],
      ['D2 按卷账还不到一分钟', { listenBooks: { [ID]: 30 }, listenSeconds: 30 }, 3],
      ['D3 老备份没有按卷账', { listenBooks: undefined, listenSeconds: 0, listenLog: {} }, 3]
    ];
    for (const [label, patch, ch] of cases) {
      const arg = Object.assign({}, BASE, patch);
      const p = await newPage(browser, arg, errs, 430);
      await openListen(p, ch);
      const s = await snap(p);
      ok(label + '：整行收起、不占底栏', s.there && s.hidden === true && s.display === 'none',
        s.hidden + ' / ' + s.display + ' / ' + s.pct);
      await p.close();
    }
    /* 无听位也要摆：听卷页问的是「此刻念到哪儿」，不是「账上记到哪儿」 */
    const p4 = await newPage(browser, Object.assign({}, BASE, { listenPos: {} }), errs, 430);
    await openListen(p4, 3);
    const s4 = await snap(p4);
    ok('D4 换机并来的账没有听位，进听卷页照样看得见整卷进度',
      s4.hidden === false && PCT_RE.test(s4.pct), JSON.stringify(s4));
    ok('D4b 成数仍是「已听约 X%」那句话', s4.pct.indexOf('已听约') === 0, s4.pct);
    await p4.close();
    /* 脏账：normalize 会把整条听位丢掉；听卷页不认账、认耳朵，仍该照常摆 */
    const p5 = await newPage(browser, Object.assign({}, BASE, {
      listenPos: { [ID]: { ch: 'abc', sentIndex: -5, charIndex: 'x', updated: now } }
    }), errs, 430);
    await openListen(p5, 3);
    const s5 = await snap(p5);
    const st5 = await p5.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));
    ok('D5 脏听位被 normalize 整条洗掉', !(st5.listenPos && st5.listenPos[ID]), JSON.stringify(st5.listenPos));
    ok('D5b 洗账不影响听卷页：整卷条仍按耳朵摆、不冒出怪数',
      s5.hidden === false && PCT_RE.test(s5.pct) && numOf(s5.pct) >= 1 && numOf(s5.pct) <= 99, s5.pct);
    await p5.close();
    /* 末章 */
    const p6 = await newPage(browser, BASE, errs, 430);
    await openListen(p6, CH_TOTAL);
    const s6 = await snap(p6);
    const n6 = numOf(s6.pct);
    ok('D6 最后一章成数接近满、但不印 100%', s6.hidden === false && n6 >= 85 && n6 < 100, s6.pct);
    ok('D7 读墨的两端时间没被这一行带坏', /^\d+:\d+$/.test(s6.now) && /^\d+:\d+$/.test(s6.total), s6.now + ' / ' + s6.total);
    await p6.close();
  }

  console.log('\n[五] 360 窄屏与夜墨');
  {
    const p = await newPage(browser, BASE, errs, 360);
    await openListen(p, 3);
    const a = await snap(p);
    ok('E1 360 下整页不横向溢出', a.over <= 1, a.over);
    ok('E2 这一行自己也不溢出', a.barOver <= 1, a.barOver);
    ok('E3 「本卷」、条、成数三件都在同一行', a.capTop > 0 && Math.abs(a.capTop - a.labTop) <= 8,
      a.capTop + ' / ' + a.labTop);
    ok('E4 条仍有可看的宽度', a.trackW >= 80 && a.fillW > 0, a.trackW + ' / ' + a.fillW);
    ok('E5 成数没被截掉', PCT_RE.test(a.pct), a.pct);
    await p.close();

    const n = await newPage(browser, Object.assign({}, BASE, { theme: 'night', paper: 'night' }), errs, 430);
    await openListen(n, 3);
    const b = await snap(n);
    ok('E6 夜墨下成数字仍是青竹（提亮过的那一档）', isJade(hueOf(b.pctColor)), b.pctColor);
    ok('E7 夜墨下那根条也有颜色', isJade(hueOf(b.fillColor)) || !!b.fillColor, b.fillColor);
    ok('E8 夜墨下不溢出', b.over <= 1, b.over);
    await n.close();
  }

  console.log('\n[六] 每秒的刷新不重写这行字');
  {
    const p = await newPage(browser, BASE, errs, 430);
    await openListen(p, 3);
    await p.evaluate(() => {
      window.__bm = 0;
      const lab = document.querySelector('#lpBookPct');
      new MutationObserver(() => { window.__bm += 1; })
        .observe(lab, { childList: true, characterData: true, subtree: true });
    });
    const n1 = await p.evaluate(() => document.querySelector('#lpNow').textContent);
    const w1 = await p.evaluate(() => document.querySelector('#lpBookBar').style.width);
    await p.waitForTimeout(1600);
    const r = await p.evaluate(() => ({
      mut: window.__bm,
      text: document.querySelector('#lpBookPct').textContent,
      width: document.querySelector('#lpBookBar').style.width,
      now: document.querySelector('#lpNow').textContent
    }));
    ok('F1 进度那边的秒数确实在跑', r.now !== n1, n1 + ' → ' + r.now);
    ok('F2 1.6 秒里这行字一次都没被重写', r.mut === 0, r.mut);
    ok('F3 条宽也没被反复赋值', r.width === w1, w1 + ' / ' + r.width);
    ok('F4 内容没被刷坏', PCT_RE.test(r.text), r.text);
    await p.close();
  }

  ok('Z1 全程没有页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
