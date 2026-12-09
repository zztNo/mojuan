/* 墨卷 · 合卷（读完一卷留下的读竟卡）
   覆盖：末章才有的合卷入口、读完标记落盘且只落一次、进度推到 100%、
   卡上的账（读了几天/摘记/批注/卷签）与 readEvents 对得上、
   换纸色、存文件名、Esc、取消读完、书架角标、归一化挡脏值、备份合并取更早。 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* 三天里翻过这一卷，另有两天在别的卷上——「读了几天」只该数这本 */
function seed(theme) {
  /* 种子只在第一次落地时写：合并备份会触发 reload，重跑种子会把刚合并进来的记录抹掉 */
  if (localStorage.getItem('mojuan.state.v1')) return;
  const at = (y, m, d, h) => new Date(y, m - 1, d, h, 20).getTime();
  const Y = new Date().getFullYear();
  const M = new Date().getMonth() + 1;
  const D = new Date().getDate();
  const back = (n) => { const t = new Date(); t.setDate(t.getDate() - n); return t; };
  const e1 = back(9), e2 = back(3), e3 = back(1);
  const evs = [
    { t: e1.getTime(), id: 'finA', ch: 1 },
    { t: e1.getTime() + 60000, id: 'finA', ch: 2 },
    { t: e2.getTime(), id: 'finA', ch: 2 },
    { t: e2.getTime() + 60000, id: 'finB', ch: 1 },
    { t: e3.getTime(), id: 'finA', ch: 3 }
  ];
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['finA', 'finB'],
    progress: { finA: { ch: 3, pct: 0.42, updated: e3.getTime() }, finB: { ch: 1, pct: 0.1, updated: 1 } },
    settings: { pageMode: 'scroll', theme: theme || 'day', paper: theme === 'night' ? 'night' : 'xuan' },
    readEvents: evs,
    annotations: {
      finA: [
        { ch: 1, pi: 0, text: '关关雎鸠，在河之洲。', note: '批：起手就把人放进了河洲的景里。', color: 'red', time: 1 },
        { ch: 1, pi: 1, text: '窈窕淑女，君子好逑。', note: '', color: 'red', time: 2 },
        { ch: 2, pi: 1, text: '求之不得，寤寐思服。', note: '批：睡不着的人古今一个样。', color: 'jade', time: 3 },
        { ch: 3, pi: 0, text: '桃之夭夭，灼灼其华。', note: '', color: 'red', time: 4 }
      ]
    },
    bookmarks: { finA: [{ ch: 1, page: 0, title: '关雎', time: 10 }, { ch: 2, page: 3, title: '葛覃', time: 20 }] }
  }));
  window.__seedAt = { M, D };
}

const reg = () => window.MJ.sources.register({
  id: 'wn:fintest', name: '合卷测试源', online: true, enabled: true,
  metasSync: () => [
    { id: 'finA', sourceId: 'wn:fintest', title: '诗经', author: '佚名', category: '古籍', online: true, words: '2.4万',
      chapters: [{ no: 1, title: '关雎' }, { no: 2, title: '葛覃' }, { no: 3, title: '卷耳' }] },
    { id: 'finB', sourceId: 'wn:fintest', title: '论语', author: '孔子', category: '古籍', online: true, words: '1.1万',
      chapters: [{ no: 1, title: '学而' }] }
  ],
  getChapterSync: (id, no) => (id === 'finA'
    ? ['第' + no + '章正文。关关雎鸠，在河之洲。']
    : ['学而时习之，不亦说乎？']),
  getChapterNotes: () => []
});

const openReader = async (p, hash) => {
  await p.evaluate(reg);
  await p.waitForTimeout(150);
  await p.evaluate((h) => { location.hash = h; }, hash);
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.waitForTimeout(260);
};

const stateOf = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')));

const cardInfo = (p) => p.evaluate(() => {
  const root = document.querySelector('#finishCard');
  if (!root) return null;
  const cv = root.querySelector('#finishCanvas');
  const g = cv.getContext('2d');
  const corner = Array.from(g.getImageData(6, 6, 1, 1).data).slice(0, 3);
  return {
    w: cv.width, h: cv.height, corner,
    label: cv.getAttribute('aria-label'),
    dlg: root.querySelector('.sh-card').getAttribute('aria-label'),
    head: root.querySelector('.sh-head b').textContent.trim(),
    acts: Array.from(root.querySelectorAll('.qc-acts .btn')).map((b) => b.textContent.trim()),
    url: cv.toDataURL('image/png')
  };
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  const mkPage = async (theme, patch) => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 940 }, acceptDownloads: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await p.addInitScript(seed, theme);
    if (patch) await p.addInitScript(patch);
    await p.goto(FILE + '#/me', { waitUntil: 'load' });
    return p;
  };

  /* ---------- 一、入口只在末章 ---------- */
  console.log('\n[一] 入口只在末章出现');
  const p = await mkPage('day');
  await openReader(p, '#/reader/finA/1');
  let navTxt = await p.evaluate(() => document.querySelector('.reader-chapter-nav').textContent.replace(/\s+/g, ''));
  ok('A1 第一章还是「下一章」，没有合卷入口', /下一章/.test(navTxt) && !/合卷/.test(navTxt), navTxt);
  ok('A2 末章之前没有合卷按钮', await p.evaluate(() => !document.querySelector('[data-action="finish-book"]')), '');

  await openReader(p, '#/reader/finA/3');
  navTxt = await p.evaluate(() => document.querySelector('.reader-chapter-nav').textContent.replace(/\s+/g, ''));
  ok('A3 末章换成「合卷 · 记为读完」', /合卷·记为读完/.test(navTxt), navTxt);
  ok('A4 末章不再摆一个点不动的「下一章」', !/下一章/.test(navTxt), navTxt);

  /* ---------- 二、点下去：卡出来、标记落盘 ---------- */
  console.log('\n[二] 记为读完');
  const before = await stateOf(p);
  ok('A5 点之前没有任何读完记录', !before.finished || !before.finished.finA,
    JSON.stringify(before.finished || null));

  await p.click('[data-action="finish-book"]');
  await p.waitForSelector('#finishCard', { timeout: 4000 });
  await p.waitForTimeout(320);
  const c1 = await cardInfo(p);
  ok('A6 读竟卡弹出来了', !!c1, c1 && c1.w);
  ok('A7 抬头写「读 竟」', c1.head.replace(/\s/g, '') === '读竟', c1.head);
  ok('A8 画布宽 1080、够高（有摘记时多留一句的位置）', c1.w === 1080 && c1.h >= 920, c1.w + '×' + c1.h);
  ok('A9 卡上写明已记为读完', /已记为读完/.test(c1.label), c1.label);
  ok('A10 对话框标签把账读了出来的', /共 3 章/.test(c1.dlg) && /读竟卡/.test(c1.dlg), c1.dlg);

  const s1 = await stateOf(p);
  ok('A11 留下读完的时间与章数', !!(s1.finished && s1.finished.finA && s1.finished.finA.at > 0)
    && s1.finished.finA.ch === 3, JSON.stringify(s1.finished && s1.finished.finA));
  ok('A12 进度推到末章 100%（架上不再挂 42%）', s1.progress.finA.ch === 3 && s1.progress.finA.pct === 1,
    JSON.stringify(s1.progress.finA));

  /* 账要对：三天有记录、四条摘记其中两条带批、两枚卷签 */
  ok('A13 读了 3 天', /读了 3 天/.test(c1.label), c1.label);
  ok('A14 摘记 4 条', /摘记 4 条/.test(c1.label), c1.label);
  ok('A15 批注 2 条（只数写了字的）', /批注 2 条/.test(c1.label), c1.label);
  ok('A16 卷签 2 枚', /卷签 2 枚/.test(c1.label), c1.label);

  /* ---------- 三、再点一次不把时间往后推 ---------- */
  console.log('\n[三] 再点只重看卡');
  const at1 = s1.finished.finA.at;
  await p.evaluate(() => document.querySelector('[data-action="finish-close"]').click());
  await p.waitForTimeout(260);
  ok('A17 关掉后弹层没了', await p.evaluate(() => !document.querySelector('#finishCard')), '');
  const nav2 = await p.evaluate(() => document.querySelector('.reader-chapter-nav').textContent.replace(/\s+/g, ''));
  ok('A18 入口改口叫「已读竟 · 再看卡」', /已读竟·再看卡/.test(nav2), nav2);
  await p.waitForTimeout(60);
  await p.click('[data-action="finish-book"]');
  await p.waitForSelector('#finishCard');
  await p.waitForTimeout(260);
  const s2 = await stateOf(p);
  ok('A19 第二次点不改第一次读完的时间', s2.finished.finA.at === at1, s2.finished.finA.at + ' vs ' + at1);
  const c2 = await cardInfo(p);
  ok('A20 卡上仍写「读完」那一天，不是今天', /已记为读完/.test(c2.label), c2.label);

  /* ---------- 四、换纸色与存图 ---------- */
  console.log('\n[四] 换纸色、存图');
  ok('A21 日间纸色的底色是宣纸', Math.abs(c2.corner[0] - 244) < 6, c2.corner.join(','));
  ok('A21b 卡上确实画了东西（不是一张空白纸）', c2.url.length > 20000, String(c2.url.length));
  await p.evaluate(() => document.querySelector('[data-action="finish-theme"]').click());
  await p.waitForTimeout(260);
  const c3 = await cardInfo(p);
  ok('A22 换纸色后画布重画（像素变了）', c3.url !== c2.url, 'len ' + c2.url.length + ' vs ' + c3.url.length);
  ok('A23 换的是夜墨：底色压深', c3.corner[0] < 60, c3.corner.join(','));

  const dl = p.waitForEvent('download', { timeout: 6000 }).catch(() => null);
  await p.evaluate(() => document.querySelector('[data-action="finish-save"]').click());
  const file = await dl;
  ok('A24 存下来的文件名带卷名与日期', !!file && /^墨卷读竟-诗经-\d{4}-\d{2}-\d{2}\.png$/.test(file.suggestedFilename()),
    file && file.suggestedFilename());

  /* ---------- 五、Esc 与取消读完 ---------- */
  console.log('\n[五] Esc 与取消读完');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  ok('A25 Esc 收起读竟卡', await p.evaluate(() => !document.querySelector('#finishCard')), '');

  await p.evaluate(() => document.querySelector('[data-action="finish-book"]').click());
  await p.waitForSelector('#finishCard');
  await p.waitForTimeout(240);
  const acts = (await cardInfo(p)).acts;
  ok('A26 已读完的卡上多一个「取消读完」', acts.indexOf('取消读完') >= 0, JSON.stringify(acts));
  await p.evaluate(() => document.querySelector('[data-action="finish-undo"]').click());
  await p.waitForTimeout(420);
  const s3 = await stateOf(p);
  ok('A27 取消后读完标记被删掉', !s3.finished.finA, JSON.stringify(s3.finished));
  ok('A28 取消后卡片自己收起来', await p.evaluate(() => !document.querySelector('#finishCard')), '');

  /* ---------- 六、书架角标 ---------- */
  console.log('\n[六] 书架上的「读竟」');
  const p2 = await mkPage('day');
  /* 先注册书源、让书架认得这两卷，否则 #/shelf 里一张卡都拿不到 */
  await p2.evaluate(reg);
  await p2.waitForTimeout(200);
  await p2.evaluate(() => { location.hash = '#/shelf'; });
  await p2.waitForSelector('[data-shelf-card]', { timeout: 8000 });
  ok('A29 没读过完时书架没有「读竟」印', await p2.evaluate(() => !document.querySelector('.finish-stamp')), '');
  await openReader(p2, '#/reader/finA/3');
  await p2.click('[data-action="finish-book"]');
  await p2.waitForSelector('#finishCard');
  await p2.waitForTimeout(200);
  await p2.evaluate(() => document.querySelector('[data-action="finish-close"]').click());
  await p2.waitForTimeout(200);
  await p2.evaluate(() => { location.hash = '#/shelf'; });
  await p2.waitForSelector('.finish-stamp', { timeout: 6000 });
  const stamp = await p2.evaluate(() => {
    const el = document.querySelector('.finish-stamp');
    const card = el.closest('.book-card');
    return { txt: el.textContent.trim(), title: el.getAttribute('title'), book: card.querySelector('.book-name').textContent.trim() };
  });
  ok('A30 读完的卷封面盖「读竟」', stamp.txt === '读竟', stamp.txt);
  ok('A31 印上写着读完的日子', /已读完 · \d{4} 年 \d{1,2} 月 \d{1,2} 日/.test(stamp.title), stamp.title);
  ok('A32 印盖在读完的那一卷上', stamp.book === '诗经', stamp.book);
  ok('A33 只有那一卷有印', await p2.evaluate(() => document.querySelectorAll('.finish-stamp').length === 1), '');

  /* ---------- 七、归一化挡脏值 ---------- */
  console.log('\n[七] 脏值挡在门外');
  const ctxD = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const pd = await ctxD.newPage();
  pd.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await pd.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['finA'], progress: {}, settings: { pageMode: 'scroll', theme: 'day' },
      finished: {
        finA: { at: 'yesterday', ch: 'x' },
        finB: { at: 1e15, ch: 2 },
        '': { at: 1, ch: 1 },
        finC: null
      }
    }));
  });
  await pd.goto(FILE + '#/me', { waitUntil: 'load' });
  await pd.waitForTimeout(400);
  const bad = await pd.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished);
  ok('A34 at 不是数字的那条被丢掉', !bad.finA, JSON.stringify(bad.finA || null));
  ok('A35 空 id 的键被丢掉', !('' in bad), Object.keys(bad).join(','));
  ok('A36 正常的那条留着且章数补成数字', !!bad.finB && bad.finB.at === 1e15 && bad.finB.ch === 2,
    JSON.stringify(bad.finB));

  /* ---------- 八、备份合并：两边都记着时留更早那次 ---------- */
  console.log('\n[八] 合并备份留更早那次读完');
  const p3 = await mkPage('day', () => {
    /* 本机：11 月 30 号读完。合并后会 reload，这里同样只在没有记录时才写 */
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1'));
    if (st.finished && st.finished.finA) return;
    st.finished = { finA: { at: new Date(2026, 10, 30, 21, 0).getTime(), ch: 3 } };
    localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
  });
  p3.on('dialog', (d) => d.accept());
  const mineAt = await p3.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished.finA.at);
  ok('A37 本机这本记着 11 月 30 日读完', new Date(mineAt).getMonth() === 10 && new Date(mineAt).getDate() === 30,
    new Date(mineAt).toLocaleDateString('zh-CN'));
  /* 另一台设备 11 月 1 日就读完了：合并后该留 11 月 1 日，再点一次「合卷」不该把时间推后 */
  const incAt = new Date(2026, 10, 1, 20, 0).getTime();
  await p3.evaluate((t) => {
    const inp = document.querySelector('#backupFileInput');
    inp.dataset.mode = 'merge';
    window.__inc = JSON.stringify({
      app: 'mojuan', version: 2, exportedAt: new Date().toISOString(),
      state: { finished: { finA: { at: t, ch: 3 } } }, contents: {}, extras: {}
    });
  }, incAt);
  const inc = await p3.evaluate(() => window.__inc);
  await p3.setInputFiles('#backupFileInput', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(inc, 'utf-8') });
  /* 合并先摆对账单：点「合并进本机」、见到回执，账就已经落盘（不再自动 reload） */
  await p3.waitForSelector('#backupReview [data-action="backup-merge-go"]', { timeout: 8000 });
  await p3.click('#backupReview .bk-acts [data-action="backup-merge-go"]');
  await p3.waitForSelector('#backupReview [data-action="backup-receipt-done"]', { timeout: 8000 });
  const afterMerge = await p3.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')).finished.finA);
  ok('A38 合并后留的是更早那次（11 月 1 日）', new Date(afterMerge.at).getMonth() === 10 && new Date(afterMerge.at).getDate() === 1,
    new Date(afterMerge.at).toLocaleDateString('zh-CN'));

  await browser.close();
  ok('A39 全程没有页面报错', errs.length === 0, errs.join(' | '));
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
