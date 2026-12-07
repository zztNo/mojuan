/* 墨卷 · 「接着听」行尾那句细到分钟
   覆盖：刚放下手机写「刚刚」、一小时内写「N 分钟前」、同日写「N 小时前」、
   一天以前交回整日口径（昨天 / N 天前 / N 个月前 / N 年前）、
   读行仍是整日口径（同一页两行并排对照）、没记时间就不写、未来时间不出负数、
   窄屏不挤、夜墨可见。 */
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

/* 假语音：openListen 要摸 speechSynthesis，不然判成「浏览器不支持」 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false,
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() {}, pause() {}, cancel() {},
    speak(u) { setTimeout(() => { try { u.onend && u.onend(); } catch (e) { /* 忽略 */ } }, 60); }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
};

const BOOKS = ['n1', 'n2', 'n3', 'n4'];

/* 正文自己造：听位的 charIndex 是「整章第几个字」，与页面同一套坐标
   （章标题 + 各段，段间一个换行）。这边照同样的拼法算一遍，
   好让每行都真有一句摘录（行是最高那一版，窄屏才测得准） */
const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，风过竹林叶响成一片。';
function ciOf(id) {
  let pos = '第3章'.length + 1;
  for (let i = 0; i < 3; i += 1) pos += paraOf(id, 3, i).length + 1;
  return pos + 5;
}

function seedSource(list) {
  const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，风过竹林叶响成一片。';
  const partsOf = (id, ch) => {
    const out = ['第' + ch + '章'];
    for (let i = 0; i < 8; i += 1) out.push(paraOf(id, ch, i));
    return out;
  };
  window.MJ.sources.register({
    id: 'wn:la', name: '听龄测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:la', title: id.toUpperCase() + '卷', category: '试类甲',
      author: '试者' + (i + 1), online: true, seal: id.charAt(0).toUpperCase(),
      c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f'][i],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a'][i],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => partsOf(id, no).slice(1),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || [], lastRead: '', progress: o.progress || {},
    listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    finished: o.finished || {}
  }));
}

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, BOOKS);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(450);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(750);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const t = Array.from(document.querySelectorAll('.section-title'))
    .find((x) => /^接着/.test(x.textContent || ''));
  const sec = t ? t.closest('.section') : null;
  if (!sec) return { there: false, rows: [] };
  return {
    there: true,
    rows: Array.from(sec.querySelectorAll('.read-on-row')).map((el) => {
      const ago = el.querySelector('.ro-ago');
      const info = el.querySelector('.ro-info');
      return {
        id: el.dataset.id,
        act: el.dataset.action,
        title: el.getAttribute('title') || '',
        ago: ago ? (ago.textContent || '').trim() : '',
        agoColor: ago ? getComputedStyle(ago).color : '',
        infoW: info ? Math.round(info.getBoundingClientRect().width) : 0,
        over: el.scrollWidth - el.clientWidth,
        agoWrap: ago ? ago.getClientRects().length : 0
      };
    })
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = Date.now();
  const MIN = 60000, H = 3600000;
  const D = new Date(now);
  /* 日历日构造：按「昨天 22 点 / 30 天前中午」这种说法取时间点，
     免得跑在半夜时 -25 小时落到前天，断言就跟着时区漂 */
  const calDay = (back, hour) =>
    new Date(D.getFullYear(), D.getMonth(), D.getDate() - back, hour, 0, 0).getTime();

  /* [一] 一小时内：分钟级；同日：小时级；与读行并排对照 */
  console.log('\n[一] 听行细到分钟，读行仍是整日口径');
  const A = {
    shelf: ['n1', 'n2', 'n3'],
    progress: { n3: { ch: 5, pct: 0.3, updated: now - 3 * MIN } },
    listenPos: {
      n1: { ch: 3, sentIndex: 4, charIndex: ciOf('n1'), updated: now - 3 * MIN },
      n2: { ch: 3, sentIndex: 4, charIndex: ciOf('n2'), updated: now - 59 * MIN - 20000 }
    }
  };
  const pa = await newPage(browser, A, errs);
  const a = await snap(pa);
  const r1 = a.rows.find((r) => r.id === 'n1') || {};
  const r2 = a.rows.find((r) => r.id === 'n2') || {};
  const r3 = a.rows.find((r) => r.id === 'n3') || {};
  ok('A1 三分钟前听过写「3 分钟前」', r1.ago === '3 分钟前', r1.ago);
  ok('A2 听行 title 说「3 分钟前听过」', /· 3 分钟前听过$/.test(r1.title), r1.title);
  ok('A3 差 20 秒不满一小时，仍写「59 分钟前」（不提前进位成小时）',
    r2.ago === '59 分钟前', r2.ago);
  ok('A4 同样的三分钟前，读行照旧写「今天」（整日口径没动）',
    r3.ago === '今天', r3.ago);
  ok('A5 读行 title 仍是「今天翻过」', /· 今天翻过$/.test(r3.title), r3.title);
  ok('A6 两种口径同页并排，不打架（一细一粗各就各位）',
    r1.ago === '3 分钟前' && r3.ago === '今天', r1.ago + ' / ' + r3.ago);
  ok('A7 行尾那句仍挂在听行上（不是在 meta 里挤）', r1.ago !== '' && r1.act === 'listen-resume',
    r1.act);

  /* [二] 刚刚 / 未来时间 / 同日小时 */
  console.log('\n[二] 刚放下手机与时钟偏了');
  const h90 = now - 90 * MIN;
  const h90same = new Date(h90).toDateString() === D.toDateString();
  const B = {
    shelf: ['n1', 'n2', 'n3'],
    listenPos: {
      n1: { ch: 3, sentIndex: 4, charIndex: ciOf('n1'), updated: now - 20000 },
      n2: { ch: 3, sentIndex: 4, charIndex: ciOf('n2'), updated: now + 3 * MIN },
      n3: { ch: 3, sentIndex: 4, charIndex: ciOf('n3'), updated: h90 }
    }
  };
  const pb = await newPage(browser, B, errs);
  const b = await snap(pb);
  const b1 = b.rows.find((r) => r.id === 'n1') || {};
  const b2 = b.rows.find((r) => r.id === 'n2') || {};
  const b3 = b.rows.find((r) => r.id === 'n3') || {};
  ok('B1 二十秒前写「刚刚」', b1.ago === '刚刚', b1.ago);
  ok('B2 未来时间（备份还原时钟偏了）也写「刚刚」，不出负数',
    b2.ago === '刚刚', b2.ago);
  ok('B3 九十分钟前（同日）写小时：' + (h90same ? '1 小时前' : '昨天'),
    b3.ago === (h90same ? '1 小时前' : '昨天'), b3.ago);
  ok('B4 小时数是整数不带小数点', b3.ago === '昨天' || /^\d+ 小时前$/.test(b3.ago), b3.ago);

  /* [三] 一天以前交回整日口径 */
  console.log('\n[三] 隔了一天就交回「昨天 / N 天前 / N 个月前」');
  const C = {
    shelf: ['n1', 'n2', 'n3'],
    listenPos: {
      n1: { ch: 3, sentIndex: 4, charIndex: ciOf('n1'), updated: calDay(1, 22) },
      n2: { ch: 3, sentIndex: 4, charIndex: ciOf('n2'), updated: calDay(30, 12) },
      n3: { ch: 3, sentIndex: 4, charIndex: ciOf('n3'), updated: calDay(400, 12) }
    }
  };
  const pc = await newPage(browser, C, errs);
  const c = await snap(pc);
  const c1 = c.rows.find((r) => r.id === 'n1') || {};
  const c2 = c.rows.find((r) => r.id === 'n2') || {};
  const c3 = c.rows.find((r) => r.id === 'n3') || {};
  ok('C1 昨晚十点听的写「昨天」', c1.ago === '昨天', c1.ago);
  ok('C2 三十天前写「1 个月前」', c2.ago === '1 个月前', c2.ago);
  ok('C3 四百天前写「1 年前」', c3.ago === '1 年前', c3.ago);
  ok('C4 老账不写成「9600 小时前」这种死数', !/小时前/.test(c3.ago), c3.ago);

  /* [四] 没记时间、脏值 */
  console.log('\n[四] 没记时间就不写，不谎称「刚刚」');
  const E = {
    shelf: ['n1', 'n2', 'n3', 'n4'],
    listenPos: {
      n1: { ch: 3, sentIndex: 4, charIndex: ciOf('n1') },
      n2: { ch: 3, sentIndex: 4, charIndex: ciOf('n2'), updated: 0 },
      n3: { ch: 3, sentIndex: 4, charIndex: ciOf('n3'), updated: -5000 },
      n4: { ch: 3, sentIndex: 4, charIndex: ciOf('n4'), updated: calDay(5, 12) }
    }
  };
  const pe = await newPage(browser, E, errs);
  const e = await snap(pe);
  const miss = e.rows.filter((r) => r.ago === '').map((r) => r.id).join(',');
  const e4 = e.rows.find((r) => r.id === 'n4') || {};
  /* n3 的 updated 是负数，落盘前就被洗掉了，压根不摆这一行；
     n1（没这个字段）与 n2（updated:0）留在架上，行尾空着 */
  ok('D1 没记时间的两行尾空着（不写「今天」冒充）', miss === 'n1,n2', miss || '（都写了）');
  ok('D2 负时间那条不算听过（洗掉后不摆这一行）', e.rows.every((r) => r.id !== 'n3'),
    e.rows.map((r) => r.id).join(','));
  ok('D3 没时间那几行的 title 里也不带「听过」', e.rows.filter((r) => r.ago === '')
    .every((r) => !/听过/.test(r.title)), JSON.stringify(e.rows.map((r) => r.title)));
  ok('D4 同一格里干净的那一行照写「5 天前」（不是整格都不写）', e4.ago === '5 天前', e4.ago);

  /* [五] 窄屏与夜墨：多出来的两三个字不许把行挤破 */
  console.log('\n[五] 360px 与夜墨');
  const F = {
    shelf: ['n1'], theme: 'night',
    listenPos: { n1: { ch: 3, sentIndex: 4, charIndex: ciOf('n1'), updated: now - 32 * MIN } }
  };
  const pf = await newPage(browser, F, errs, 360);
  const f = await snap(pf);
  const f1 = f.rows[0] || {};
  ok('E1 三十二分钟前写「32 分钟前」', f1.ago === '32 分钟前', f1.ago);
  ok('E2 360px 下整行不溢出', (f1.over || 0) <= 0, f1.over);
  ok('E3 那行小字不折行（单行一枚）', f1.agoWrap === 1, f1.agoWrap);
  ok('E4 中间那列还剩得下字（≥120px）', (f1.infoW || 0) >= 120, f1.infoW);
  ok('E5 夜墨下那行小字有颜色（不是透明）',
    f1.agoColor && f1.agoColor !== 'rgba(0, 0, 0, 0)' && f1.agoColor !== 'transparent', f1.agoColor);

  ok('F1 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();
