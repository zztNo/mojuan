/* 墨卷 · 笔记就地补批注
   覆盖：列表行入口、空批注保存被挡、写入 / 改写 / 清除、Esc 与 Ctrl+Enter、
   焦点回位、搜索跟着新批注、已删卷的笔记照样能改、字数上限、脏序号。 */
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

function seed() {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const t = Date.now() - 86400000 * 3;
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['q1'], progress: { q1: { ch: 3, pct: 0.4, updated: t } },
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
    readEvents: [{ t, id: 'q1', ch: 1 }],
    annotations: {
      q1: [
        { ch: 1, pi: 0, text: '关关雎鸠，在河之洲。窈窕淑女，君子好逑。', note: '起手就入景，四字一顿，读起来像鼓点。', color: 'red', time: 31 },
        { ch: 2, pi: 1, text: '求之不得，寤寐思服。', note: '', color: 'jade', time: 22 },
        { ch: 3, pi: 0, text: '桃之夭夭，灼灼其华。之子于归，宜其室家。', note: '', color: 'gold', time: 9 }
      ],
      /* 卷已经删了：笔记还在，照样要能补批注（书名叫「已删除的卷」） */
      gone: [{ ch: 4, pi: 0, text: '昔我往矣，杨柳依依。', note: '', color: 'red', time: 5 }]
    }
  }));
}

const reg = () => window.MJ.sources.register({
  id: 'wn:ann', name: '批注测试源', online: true, enabled: true,
  metasSync: () => [{
    id: 'q1', sourceId: 'wn:ann', title: '诗经', author: '佚名', category: '古籍', online: true, words: '2.4万',
    chapters: [{ no: 1, title: '关雎' }, { no: 2, title: '葛覃' }, { no: 3, title: '卷耳' }, { no: 4, title: '采薇' }]
  }],
  getChapterSync: () => ['关关雎鸠，在河之洲。窈窕淑女，君子好逑。'],
  getChapterNotes: () => []
});

const notes = (p) => p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('mojuan.state.v1'));
  return s.annotations || {};
});
const noteOf = (p, bid, i) => p.evaluate(({ bid, i }) => {
  const s = JSON.parse(localStorage.getItem('mojuan.state.v1'));
  return ((s.annotations || {})[bid] || [])[i];
}, { bid, i });
const cardState = (p) => p.evaluate(() => {
  const el = document.querySelector('#annNote');
  if (!el) return { open: false };
  const r = el.getBoundingClientRect();
  const inp = document.querySelector('#annNoteInput');
  return {
    open: true,
    visible: !el.hidden && r.width > 0 && r.height > 0
      && getComputedStyle(el).position === 'fixed' && r.top <= 2 && r.left <= 2,
    value: inp ? inp.value : '(no input)',
    maxlength: inp ? Number(inp.getAttribute('maxlength')) : 0,
    label: el.querySelector('[role="dialog"]') ? el.querySelector('[role="dialog"]').getAttribute('aria-label') : '',
    clear: !!el.querySelector('[data-action="ann-note-clear"]'),
    quote: (el.querySelector('.ann-note-quote') || {}).textContent || '',
    meta: (el.querySelector('.ann-note-meta') || {}).textContent || '',
    count: (el.querySelector('#annNoteCount') || {}).textContent || ''
  };
});
/* 第 n 行的入口按钮文字（「批注」还是「改批注」） */
const rowBtn = (p, bid, i) => p.evaluate(({ bid, i }) => {
  const b = Array.from(document.querySelectorAll('[data-action="ann-note-open"]'))
    .find((x) => x.dataset.id === bid && Number(x.dataset.val) === i);
  return b ? b.textContent.trim() : '(none)';
}, { bid, i });

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const errs = [];
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript(seed);
  await p.goto(FILE + '#/shelf');
  await p.waitForTimeout(300);
  await p.evaluate(reg);
  await p.waitForTimeout(300);
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(700);

  /* ===== 一、入口 ===== */
  const rows = await p.evaluate(() => document.querySelectorAll('#noteList [data-note-item]').length);
  ok('N1 四条笔记都列出来了', rows === 4, String(rows));
  ok('N2 有批注的那条写「改批注」', await rowBtn(p, 'q1', 0) === '改批注', await rowBtn(p, 'q1', 0));
  ok('N3 没批注的写「批注」', await rowBtn(p, 'q1', 1) === '批注', await rowBtn(p, 'q1', 1));

  /* ===== 二、空白批注：写、存 ===== */
  await p.click('[data-action="ann-note-open"][data-id="q1"][data-val="1"]');
  await p.waitForSelector('#annNote');
  await p.waitForTimeout(320);
  const c1 = await cardState(p);
  ok('N4 弹层是 fixed 全屏、真的可见', c1.open && c1.visible, JSON.stringify(c1));
  ok('N5 空批注时输入框是空的', c1.value === '', c1.value);
  ok('N6 空批注时不摆「清除批注」', c1.clear === false, String(c1.clear));
  ok('N7 卡上带原文', /求之不得/.test(c1.quote), c1.quote);
  ok('N8 卡上写明书名与章', /诗经/.test(c1.meta) && /第 2 章/.test(c1.meta), c1.meta);
  ok('N9 读屏标签里有书名和章', /诗经/.test(c1.label) && /第 2 章/.test(c1.label), c1.label);
  ok('N10 字数上限 600', c1.maxlength === 600, String(c1.maxlength));

  /* 空着保存要被挡住，且不写盘 */
  await p.click('[data-action="ann-note-save"]');
  await p.waitForTimeout(400);
  const c2 = await cardState(p);
  const toast1 = await p.evaluate(() => (document.querySelector('.toast, #toast') || {}).textContent || '');
  ok('N11 空着保存不关弹层', c2.open === true, JSON.stringify(c2.open));
  ok('N12 空着保存给出提示', /写点东西/.test(toast1), toast1);
  ok('N13 空着保存没写盘', (await noteOf(p, 'q1', 1)).note === '', JSON.stringify(await noteOf(p, 'q1', 1)));

  await p.fill('#annNoteInput', '“寤寐思服”四个字里有个“服”，念出来像一声叹。');
  await p.waitForTimeout(160);
  const c3 = await cardState(p);
  ok('N14 字数跟着走', /^2[0-9] \/ 600$/.test(c3.count.trim()) || /\/ 600$/.test(c3.count), c3.count);
  await p.click('[data-action="ann-note-save"]');
  await p.waitForTimeout(700);
  const n1 = await noteOf(p, 'q1', 1);
  ok('N15 保存后批注写进状态', n1.note === '“寤寐思服”四个字里有个“服”，念出来像一声叹。', JSON.stringify(n1.note));
  ok('N16 保存后弹层收起', (await cardState(p)).open === false, 'still open');
  ok('N17 原先的划线没动', n1.text === '求之不得，寤寐思服。' && n1.color === 'jade', JSON.stringify(n1));
  ok('N18 行上的按钮变成「改批注」', await rowBtn(p, 'q1', 1) === '改批注', await rowBtn(p, 'q1', 1));
  const rowTxt = await p.evaluate(() => {
    const el = document.querySelector('[data-note-key="q1:1"]');
    return el ? el.textContent : '';
  });
  ok('N19 行里能看见新批注', /念出来像一声叹/.test(rowTxt), rowTxt.slice(0, 60));
  ok('N20 其它两条笔记一律没动', (await notes(p)).q1.length === 3
    && (await noteOf(p, 'q1', 0)).note === '起手就入景，四字一顿，读起来像鼓点。'
    && (await noteOf(p, 'q1', 2)).note === '', JSON.stringify((await notes(p)).q1));

  /* ===== 三、新批注能被搜到 ===== */
  await p.fill('#noteSearch', '一声叹');
  await p.waitForTimeout(400);
  const vis = await p.evaluate(() => Array.from(document.querySelectorAll('[data-note-item]'))
    .filter((x) => !x.hidden).length);
  ok('N21 用新批注里的词能筛到这一条', vis === 1, String(vis));
  await p.fill('#noteSearch', '');
  await p.waitForTimeout(300);

  /* ===== 四、改写：预填、覆盖 ===== */
  ok('N22 有批注时才会摆「清除批注」按钮', await (async () => {
    await p.click('[data-action="ann-note-open"][data-id="q1"][data-val="1"]');
    await p.waitForSelector('#annNote');
    await p.waitForTimeout(280);
    return (await cardState(p)).clear;
  })() === true, 'no clear button');
  const c4 = await cardState(p);
  ok('N23 改写时预填原批注', /一声叹/.test(c4.value), c4.value);
  await p.fill('#annNoteInput', '改短一点：念着想家。');
  await p.keyboard.press('Control+Enter');
  await p.waitForTimeout(600);
  ok('N24 Ctrl+回车 也能存', (await noteOf(p, 'q1', 1)).note === '改短一点：念着想家。',
    JSON.stringify((await noteOf(p, 'q1', 1)).note));
  ok('N25 Ctrl+回车 后弹层收起', (await cardState(p)).open === false, 'open');

  /* ===== 五、Esc 取消不落盘 ===== */
  await p.click('[data-action="ann-note-open"][data-id="q1"][data-val="2"]');
  await p.waitForSelector('#annNote');
  await p.waitForTimeout(260);
  await p.fill('#annNoteInput', '这条不该被存下来');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(500);
  ok('N26 Esc 收起弹层', (await cardState(p)).open === false, 'open');
  ok('N27 Esc 之后状态没变', (await noteOf(p, 'q1', 2)).note === '', JSON.stringify((await noteOf(p, 'q1', 2)).note));
  ok('N28 取消后仍然写「批注」', await rowBtn(p, 'q1', 2) === '批注', await rowBtn(p, 'q1', 2));

  /* ===== 六、焦点回位 ===== */
  await p.click('[data-action="ann-note-open"][data-id="q1"][data-val="2"]');
  await p.waitForSelector('#annNote');
  await p.waitForTimeout(240);
  await p.fill('#annNoteInput', '比喻用得干净。');
  await p.click('[data-action="ann-note-save"]');
  await p.waitForTimeout(700);
  const focus = await p.evaluate(() => {
    const a = document.activeElement;
    return a ? (a.dataset.action || '') + '|' + (a.dataset.id || '') + '|' + (a.dataset.val || '') : '(none)';
  });
  ok('N29 存完焦点回到那一行的按钮', focus === 'ann-note-open|q1|2', focus);

  /* ===== 七、清除：批注没了，划线还在 ===== */
  await p.click('[data-action="ann-note-open"][data-id="q1"][data-val="2"]');
  await p.waitForSelector('#annNote');
  await p.waitForTimeout(240);
  await p.click('[data-action="ann-note-clear"]');
  await p.waitForTimeout(600);
  const n2 = await noteOf(p, 'q1', 2);
  ok('N30 清除后批注为空', n2.note === '', JSON.stringify(n2.note));
  ok('N31 清除后划线与颜色都还在', n2.text === '桃之夭夭，灼灼其华。之子于归，宜其室家。' && n2.color === 'gold',
    JSON.stringify(n2));
  ok('N32 清除后行上写回「批注」', await rowBtn(p, 'q1', 2) === '批注', await rowBtn(p, 'q1', 2));

  /* ===== 八、卷删了，笔记还在，也要能补 ===== */
  await p.evaluate(() => {
    const b = Array.from(document.querySelectorAll('[data-action="ann-note-open"]')).find((x) => x.dataset.id === 'gone');
    if (b) b.scrollIntoView({ block: 'center' });
  });
  await p.waitForTimeout(200);
  await p.click('[data-action="ann-note-open"][data-id="gone"][data-val="0"]');
  await p.waitForSelector('#annNote');
  await p.waitForTimeout(260);
  const c5 = await cardState(p);
  ok('N33 卷删了也能改批注，书名叫「已删除的卷」', /已删除的卷/.test(c5.meta), c5.meta);
  await p.fill('#annNoteInput', '卷没了，句子还在。');
  await p.click('[data-action="ann-note-save"]');
  await p.waitForTimeout(600);
  ok('N34 已删卷的批注照样落盘', (await noteOf(p, 'gone', 0)).note === '卷没了，句子还在。',
    JSON.stringify((await noteOf(p, 'gone', 0)).note));
  ok('N35 已删卷的条目也没被删掉', (await notes(p)).gone.length === 1, JSON.stringify((await notes(p)).gone));

  /* ===== 九、脏序号：按钮对不上人时不炸 ===== */
  const deadBtn = await p.evaluate(() => {
    /* 直接调一个越界序号，模拟列表已重绘、按钮还是旧的那种情形 */
    const before = document.querySelectorAll('#annNote').length;
    const el = document.querySelector('[data-action="ann-note-open"][data-id="q1"][data-val="1"]');
    if (!el) return 'no btn';
    el.dataset.val = '99';
    el.click();
    return { before, card: !!document.querySelector('#annNote') };
  });
  await p.waitForTimeout(400);
  ok('N36 越界序号只给提示、不弹空卡', deadBtn.card === false, JSON.stringify(deadBtn));
  ok('N37 越界也没写坏状态', (await notes(p)).q1.length === 3, JSON.stringify((await notes(p)).q1.length));

  ok('N38 全程没有脚本报错', errs.length === 0, errs.join(' | '));

  await ctx.close();
  await browser.close();
  console.log('\n笔记批注：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
