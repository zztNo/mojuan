/* 墨卷 · 「接着读」行里的那半句话
   覆盖：把上次停下那一段的头几个字写出来、文本与段落一致、长段加省略号、
   没有段锚点（老状态 / 没滚过）就不写、段号越界不写、段落太短不写、
   正文取不到时不拿「暂未取到正文」冒充摘录、窄屏单行省略。 */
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

const P0 = '风过竹林，叶响成一片。'.repeat(8);   /* 80 字，前 30 字后要加省略号 */
const P1 = '山月不知心里事。';                    /* 8 字，整句摆得下 */
const P2 = '短句。';                              /* 3 字，太短，不摆 */

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const now = Date.now();
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['q1', 'q2'], lastRead: 'q1',
    progress: o.progress || {
      q1: { ch: 1, pct: 0.3, updated: now - 3600000, pi: 0, frac: 0.2 },
      q2: { ch: 1, pct: 0.3, updated: now - 7200000, pi: 0, frac: 0 }
    },
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

function seedSource() {
  const P = [];
  P[0] = '风过竹林，叶响成一片。'.repeat(8);
  P[1] = '山月不知心里事。';
  P[2] = '短句。';
  for (let i = 3; i < 40; i += 1) P[i] = '第 ' + i + ' 段。此处有文字若干。';
  const meta = (id, title, seal) => ({
    id, title, category: '试类', author: '试者', online: true, seal,
    c1: '#2f4f46', c2: '#1b2f2a',
    chapters: Array.from({ length: 3 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
  });
  window.MJ.sources.register({
    id: 'wn:quote', name: '摘录测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      Object.assign({ sourceId: 'wn:quote' }, meta('q1', '有正文的卷', '有')),
      Object.assign({ sourceId: 'wn:quote' }, meta('q2', '取不到正文的卷', '无'))
    ],
    /* q2 故意取不到正文：模拟在线源还没缓存这一章 */
    getChapterSync: (id) => (id === 'q1' ? P.slice() : []),
    getChapterNotes: () => []
  });
}

const openStore = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(550);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(850);
};

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await openStore(p);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const t = Array.from(document.querySelectorAll('.section-title'))
    .find((x) => /^接着读/.test(x.textContent || ''));
  const sec = t ? t.closest('.section') : null;
  if (!sec) return { there: false, rows: [], text: '' };
  return {
    there: true,
    text: sec.textContent.replace(/\s+/g, ' '),
    rows: Array.from(sec.querySelectorAll('.read-on-row')).map((el) => {
      const ex = el.querySelector('.ro-excerpt');
      const cs = ex ? getComputedStyle(ex) : null;
      return {
        id: el.dataset.id,
        ex: ex ? ex.textContent : null,
        exWhite: cs ? cs.whiteSpace : '',
        exColor: cs ? cs.color : '',
        exFont: cs ? cs.fontFamily : '',
        over: el.scrollWidth - el.clientWidth,
        meta: (el.querySelector('.ro-meta') || {}).textContent || ''
      };
    })
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 上次停在哪儿，就把那半句话写出来');
  const p = await newPage(browser, {}, errs);
  const a = await snap(p);
  const r1 = a.rows.find((r) => r.id === 'q1') || {};
  ok('A1 这一格还在', a.there && a.rows.length === 2, JSON.stringify(a.rows.map((r) => r.id)));
  ok('A2 有正文的那卷写出了「读到……吧」', !!r1.ex, r1.ex);
  ok('A3 摘的就是那一段的头 30 字',
    r1.ex === '读到「' + P0.slice(0, 30) + '…」', JSON.stringify(r1.ex));
  ok('A4 长段后面带省略号（没有把整段倒出来）', /…」$/.test(r1.ex || ''), r1.ex);
  ok('A5 摘录用衬线字（跟正文一个味道，不像标签）',
    /serif|Song|song|Kai|kai/.test(r1.exFont || ''), r1.exFont);
  ok('A6 章号那行还在（摘录是加在它下面，不是替掉它）',
    /第 1 章 \/ 共 3 章/.test(r1.meta), r1.meta);

  console.log('\n[二] 正文取不到的卷不拿提示语冒充摘录');
  const r2 = a.rows.find((r) => r.id === 'q2') || {};
  ok('B1 取不到正文就没有这一句', !r2.ex, r2.ex);
  ok('B2 也不出现「暂未取到正文」这种内部提示', !/暂未取到正文/.test(a.text), a.text.slice(0, 80));
  ok('B3 这一卷本身还在「接着读」里（章号照旧）', /第 1 章 \/ 共 3 章/.test(r2.meta || ''), r2.meta);

  console.log('\n[三] 短段、越界段号、没有段锚点，都不写');
  const p3 = await newPage(browser, {
    progress: {
      q1: { ch: 1, pct: 0.3, updated: Date.now() - 1000, pi: 2, frac: 0 },
      q2: { ch: 1, pct: 0.3, updated: Date.now() - 2000, pi: 99, frac: 0 }
    }
  }, errs);
  const c = await snap(p3);
  ok('C1 3 个字的短段不摆（说不出读了什么）',
    (c.rows.find((r) => r.id === 'q1') || {}).ex === null, JSON.stringify(c.rows.map((r) => r.ex)));
  ok('C2 段号越界也不摆（不拿别的段顶上）',
    (c.rows.find((r) => r.id === 'q2') || {}).ex === null, JSON.stringify(c.rows.map((r) => r.ex)));

  const p4 = await newPage(browser, {
    progress: {
      q1: { ch: 1, pct: 0.3, updated: Date.now() - 1000 },
      q2: { ch: 1, pct: 0.3, updated: Date.now() - 2000 }
    }
  }, errs);
  const d = await snap(p4);
  ok('C3 老状态（只有章号与比例、没段锚点）不硬编一句话',
    d.there && d.rows.every((r) => r.ex === null), JSON.stringify(d.rows.map((r) => r.ex)));
  ok('C4 但这一格照旧摆着', d.there && d.rows.length === 2);

  console.log('\n[四] 翻页模式只记了「第几个字」，也能折回那一段');
  /* 翻页模式的锚点是字符偏移，前面还有「书名 · 作者」与章标题两行，折算段号得把它们补上 */
  const BOOK_PRE = ('有正文的卷' + ' · ' + '试者' + '第1章').length;
  const PARAS = [P0, P1, P2];
  for (let i = 3; i < 40; i += 1) PARAS.push('第 ' + i + ' 段。此处有文字若干。');
  const co5 = BOOK_PRE + PARAS.slice(0, 5).join('').length + 3;
  const p6 = await newPage(browser, {
    progress: {
      q1: { ch: 1, pct: 0.3, updated: Date.now() - 1000, co: co5 },
      q2: { ch: 1, pct: 0.3, updated: Date.now() - 2000, co: 99999 }
    }
  }, errs);
  const f = await snap(p6);
  const f1 = f.rows.find((r) => r.id === 'q1') || {};
  const f2 = f.rows.find((r) => r.id === 'q2') || {};
  ok('E1 只有字符偏移的卷也写出了摘录', !!f1.ex, f1.ex);
  ok('E2 折算出的正是那个字所在的一段',
    f1.ex === '读到「' + PARAS[5].slice(0, 30) + '」', JSON.stringify(f1.ex));
  ok('E3 字符偏移大过全章字数（正文改过）就不猜', !f2.ex, f2.ex);

  console.log('\n[五] 窄屏与夜墨');
  const p5 = await newPage(browser, { theme: 'night' }, errs, 360);
  const e = await snap(p5);
  const e1 = e.rows.find((r) => r.id === 'q1') || {};
  ok('D1 360px 下卡片不撑破', e.there && e.rows.every((r) => r.over <= 1), JSON.stringify(e.rows.map((r) => r.over)));
  ok('D2 摘录单行省略，不换行撑高卡片', e1.exWhite === 'nowrap', e1.exWhite);
  ok('D3 夜墨下摘录有颜色（不是透明）',
    /\d/.test(e1.exColor || '') && !/rgba\(0, 0, 0, 0\)/.test(e1.exColor || ''), e1.exColor);

  ok('Z 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
