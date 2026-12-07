/* 墨卷 · 开卷落回原来那一段
   覆盖：滚动停下就把「视口顶端在哪一段」记进进度、重开落在同一段、
   换字号之后仍落在同一段（正是段锚点存在的理由）、换章清掉锚点、
   老状态只有 ch+pct 时先按比例落位再补记、备份里的脏段号被挡在门外。 */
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

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  const now = Date.now();
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['s1'], lastRead: 's1',
    progress: o.progress || {},
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: o.fs || 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

/* 每章 40 段，段长故意参差：按比例滚与按段落的落点会明显分开 */
function seedSource() {
  const PARA = [];
  for (let i = 0; i < 40; i += 1) {
    PARA.push('第 ' + (i + 1) + ' 段。这一段的字数并不一样，'
      + '风过竹林，叶响成一片。'.repeat((i % 7) * 3 + 1)
      + '到这里为止。');
  }
  window.MJ.sources.register({
    id: 'wn:anchor', name: '段落锚点测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{
      id: 's1', sourceId: 'wn:anchor', title: '锚点卷', category: '试类', author: '试者',
      online: true, seal: '锚', c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 5 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    }],
    getChapterSync: () => PARA.slice(),
    getChapterNotes: () => []
  });
}

const openReader = async (p) => {
  await p.evaluate(() => { location.hash = '#/reader/s1/1'; });
  await p.waitForTimeout(1100);
};

const newPage = async (browser, arg, errs) => {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 820 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg || {});
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await openReader(p);
  return p;
};

/* 视口顶端落在哪一段：跟阅读器里 scrollAnchorOf 同一套判法 */
const probe = (p) => p.evaluate(() => {
  const body = document.getElementById('readerBody');
  const paper = document.getElementById('readerPaper');
  if (!body || !paper) return { there: false };
  const line = body.getBoundingClientRect().top;
  let best = -1;
  Array.from(paper.querySelectorAll('p[data-pi]')).forEach((el) => {
    if (el.getBoundingClientRect().top <= line + 1) best = Number(el.dataset.pi);
  });
  const max = body.scrollHeight - body.clientHeight;
  return {
    there: true,
    pi: best,
    paras: paper.querySelectorAll('p[data-pi]').length,
    top: Math.round(body.scrollTop),
    pct: max > 0 ? body.scrollTop / max : 0,
    max: Math.round(max),
    /* 字号挂在段落上（body 自己的 computed 字号一直是默认值，看不出变化） */
    fs: (paper.querySelector('p[data-pi]') ? getComputedStyle(paper.querySelector('p[data-pi]')).fontSize : '')
  };
});

const stored = (p) => p.evaluate(() => {
  try { return (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').progress || {}).s1 || null; }
  catch (e) { return { bad: true }; }
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 滚动停下就把「视口顶端在哪一段」记进进度');
  const p1 = await newPage(browser, {}, errs);
  const a0 = await probe(p1);
  ok('A1 正文按段落渲染出来（40 段）', a0.there && a0.paras === 40, a0.paras);
  await p1.evaluate(() => {
    const b = document.getElementById('readerBody');
    b.scrollTop = Math.round((b.scrollHeight - b.clientHeight) * 0.55);
  });
  await p1.waitForTimeout(1300);
  const a1 = await probe(p1);
  const s1 = await stored(p1);
  ok('A2 停在中段（不是章首）', a1.pi > 10, a1.pi);
  ok('A3 进度里记下了段号', s1 && Number(s1.pi) >= 0, JSON.stringify(s1));
  ok('A4 记的段号正是视口顶端那一段', s1 && Number(s1.pi) === a1.pi, (s1 && s1.pi) + ' vs ' + a1.pi);
  ok('A5 段内偏移 0–1 之间', s1 && s1.frac >= 0 && s1.frac <= 1, s1 && s1.frac);
  ok('A6 章号与比例照旧记着（老字段没丢）',
    s1 && Number(s1.ch) === 1 && s1.pct > 0.3 && s1.pct < 0.9, JSON.stringify(s1));

  console.log('\n[二] 重开这一卷，落回同一段');
  await p1.reload({ waitUntil: 'load' });
  await p1.evaluate(seedSource);
  await openReader(p1);
  const a2 = await probe(p1);
  ok('B1 重开后视口顶端仍是原来那一段', a2.there && a2.pi === a1.pi, a2.pi + ' vs ' + a1.pi);
  ok('B2 没有回到章首', a2.top > 100, a2.top);

  console.log('\n[三] 换个字号再开，仍落在同一段（按比例落位就会漂）');
  /* 不能在老页面上改 localStorage 再 reload：卸载时页面会把内存里的 state
     整份落盘，把刚改的字号盖回旧值。先关页，再在同源的 context 里新开一页，
     导航前把字号写进去 */
  const ctx1 = p1.context();
  await p1.close();
  const p3 = await ctx1.newPage();
  p3.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p3.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p3.addInitScript(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
      if (raw && raw.settings) {
        raw.settings.fs = 24;
        localStorage.setItem('mojuan.state.v1', JSON.stringify(raw));
      }
    } catch (e) { /* 读不到就按原样开，反正后面会断言字号 */ }
  });
  await p3.goto(FILE, { waitUntil: 'load' });
  await p3.evaluate(seedSource);
  await openReader(p3);
  const a3 = await probe(p3);
  ok('C0 字号确实变成 24px 了', a3.there && a3.fs === '24px', a3.fs);
  ok('C1 24px 下仍停在原来那一段', a3.there && a3.pi === a1.pi, a3.pi + ' vs ' + a1.pi);
  ok('C2 字号变了，滚动位置也跟着变（不是把旧 scrollTop 硬套上去）',
    a3.top !== a2.top, a3.top + ' vs ' + a2.top);
  ok('C3 这一章的总高度确实变了', a3.max !== a2.max, a3.max + ' vs ' + a2.max);

  console.log('\n[四] 换章就把锚点清掉：新的一章从章首开始');
  await p3.evaluate(() => {
    const btn = document.querySelector('[data-action="reader-next"]');
    if (btn) btn.click();
  });
  await p3.waitForTimeout(1200);
  const s4 = await stored(p3);
  const a4 = await probe(p3);
  ok('D1 换到第 2 章', s4 && Number(s4.ch) === 2, JSON.stringify(s4));
  ok('D2 段号不再跟着走（不拿上一章的段落冒充）', s4 && s4.pi === undefined, JSON.stringify(s4));
  ok('D3 新章停在开头', a4.there && a4.top <= 2, a4.top);

  console.log('\n[五] 老状态只有 ch + pct：先按比例落位，再顺手补记段号');
  const p5 = await newPage(browser, { progress: { s1: { ch: 1, pct: 0.5, updated: Date.now() - 86400000 } } }, errs);
  const b5 = await probe(p5);
  ok('E1 按比例落在中间（不是章首）', b5.there && b5.pi > 8 && b5.pi < 32, b5.pi);
  await p5.waitForTimeout(900);
  const s5 = await stored(p5);
  ok('E2 打开这一会儿就把段号补记上了', s5 && Number(s5.pi) >= 0, JSON.stringify(s5));
  ok('E3 补记的段号与视口一致', s5 && Number(s5.pi) === b5.pi, (s5 && s5.pi) + ' vs ' + b5.pi);

  console.log('\n[六] 备份里的脏段号挡在门外');
  const p6 = await newPage(browser, {
    progress: {
      s1: { ch: 1, pct: 0.4, updated: Date.now() - 3600000, pi: -9, frac: 5 },
      s2: { ch: 1, pct: 0.3, updated: Date.now(), pi: 'abc', frac: 'x' }
    }
  }, errs);
  const c6 = await probe(p6);
  ok('F1 脏段号不影响开卷（没有报错、正文在）', c6.there && c6.paras === 40, JSON.stringify(c6));
  ok('F2 负数段号按「没有」处理，退回按比例落位', c6.top > 100, c6.top);
  await p6.waitForTimeout(900);
  const s6 = await stored(p6);
  ok('F3 落盘时脏段号已被洗掉，写回去的是真段号', s6 && s6.pi >= 0 && s6.pi < 40, JSON.stringify(s6));
  ok('F4 越界的段内偏移也被夹回 0–1', s6 && s6.frac >= 0 && s6.frac <= 1, s6 && s6.frac);

  ok('Z 全程没有页面报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
