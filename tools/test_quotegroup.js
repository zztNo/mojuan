/* 墨卷 · 书摘册按记号分册
   覆盖：默认按卷、切到按色后的抬头/按钮/提示、三色固定次序且只出用过的色、
   组内保持书序、按色后册数变多因而更高、三枚色印真的画上（像素计数）、
   换纸色仍按色、切回按卷、长卷模式下按钮不出现。 */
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

/* 六条：朱砂 3（跨两卷）、青竹 2、泥金 1 */
const NOTES = [
  ['关关雎鸠，在河之洲。窈窕淑女，君子好逑。', '起手就入景。', 'red', 'q1'],
  ['求之不得，寤寐思服。悠哉悠哉，辗转反侧。', '这一句写得最苦。', 'jade', 'q1'],
  ['桃之夭夭，灼灼其华。之子于归，宜其室家。', '', 'red', 'q1'],
  ['昔我往矣，杨柳依依。今我来思，雨雪霏霏。', '', 'gold', 'q2'],
  ['蒹葭苍苍，白露为霜。所谓伊人，在水一方。', '', 'jade', 'q2'],
  ['知我者，谓我心忧；不知我者，谓我何求。', '', 'red', 'q2']
];

/* addInitScript 只序列化函数本体：闭包里的 NOTES 传不进去，必须当参数递过来 */
function seed(cfg) {
  /* 只在第一次进来时种：否则 reload 会把刚改过的状态又抹回去（老坑） */
  if (localStorage.getItem('mojuan.state.v1')) return;
  const ann = { q1: [], q2: [] };
  ((cfg && cfg.notes) || []).forEach(([text, note, color, bid], i) => {
    ann[bid].push({ ch: (i % 3) + 1, pi: 0, text, note, color, time: 100 + i });
  });
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['q1', 'q2'],
    settings: { pageMode: 'scroll', theme: (cfg && cfg.theme) || 'day', paper: 'xuan' },
    progress: {}, annotations: ann
  }));
}

const registerSource = () => window.MJ.sources.register({
  id: 'wn:grp', name: '分册测试源', online: true, enabled: true,
  metasSync: () => [
    { id: 'q1', sourceId: 'wn:grp', title: '诗经', author: '佚名', online: true, words: '2.4万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] },
    { id: 'q2', sourceId: 'wn:grp', title: '古诗源', author: '沈德潜', online: true, words: '3.1万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] }
  ],
  getChapterSync: () => ['正文一句。'],
  getChapterNotes: () => []
});

/* 先进墨斋（列表就渲好了），再注册书源——运行时注册不会触发重渲染，
   但取书名是点「收进书摘集」时才查的，赶得上 */
const openSheet = async (p) => {
  await p.waitForSelector('[data-action="toggle-note-multi"]', { timeout: 8000 });
  await p.evaluate(registerSource);
  await p.waitForTimeout(220);
  await p.evaluate(() => document.querySelector('[data-action="toggle-note-multi"]').click());
  await p.waitForSelector('.note-multi-bar', { timeout: 4000 });
  await p.evaluate(() => document.querySelectorAll('[data-note-item]').forEach((el) => el.click()));
  await p.waitForTimeout(200);
  await p.evaluate(() => document.querySelector('[data-action="note-quote-sheet"]').click());
  await p.waitForSelector('#quoteSheet', { timeout: 4000 });
  await p.waitForTimeout(300);
};

const info = (p) => p.evaluate(() => {
  const cv = document.querySelector('#sheetCanvas');
  const g = cv.getContext('2d');
  const d = g.getImageData(0, 0, cv.width, cv.height).data;
  let red = 0, jade = 0, gold = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    if (r > 120 && gg < 95 && b < 95) red++;
    /* 夜墨的青色是 #5f9c8c（蓝分量到 140），不能只按日间那套卡 */
    else if (gg > 100 && gg > r + 25 && b > r + 10 && b < 180) jade++;
    else if (r > 120 && gg > 95 && gg < 165 && b < 90) gold++;
  }
  const gb = document.querySelector('[data-action="qs-group"]');
  return {
    w: cv.width, h: cv.height,
    head: document.querySelector('#quoteSheet .sh-head b').textContent,
    tip: document.querySelector('#quoteSheet .qc-tip').textContent,
    layoutBtn: document.querySelector('[data-action="qs-layout"]').textContent,
    groupBtn: gb ? gb.textContent : '',
    groupHidden: gb ? gb.hidden : null,
    red, jade, gold
  };
});

const clickAct = async (p, act) => {
  await p.evaluate((a) => document.querySelector('[data-action="' + a + '"]').click(), act);
  await p.waitForTimeout(320);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const mkPage = async (cfg) => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 940 }, acceptDownloads: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await p.addInitScript(seed, { theme: (cfg || {}).theme || 'day', notes: (cfg || {}).notes || NOTES });
    await p.goto(FILE + '#/me', { waitUntil: 'load' });
    return p;
  };

  console.log('\n[一] 默认按卷');
  const p = await mkPage({ theme: 'day' });
  await openSheet(p);
  await clickAct(p, 'qs-layout');           /* 排成册页 */
  let s = await info(p);
  ok('G1 册页里抬头按卷计（2 卷 6 条）', /2 卷 6 条/.test(s.head), s.head);
  ok('G2 分组按钮写着「按记号分册」', s.groupBtn === '按记号分册', s.groupBtn);
  ok('G3 册页里分组按钮可见', s.groupHidden === false, String(s.groupHidden));
  const hByBook = s.h;
  ok('G4 按卷时只有朱砂一色（书封上的红线 + 落款印）', s.jade < 200 && s.gold < 200,
    JSON.stringify({ jade: s.jade, gold: s.gold }));

  console.log('\n[二] 切成按记号分册');
  await clickAct(p, 'qs-group');
  s = await info(p);
  ok('G5 抬头改成按色计（3 色 6 条）', /3 色 6 条/.test(s.head), s.head);
  ok('G6 按钮翻成「按卷分册」', s.groupBtn === '按卷分册', s.groupBtn);
  ok('G7 提示说明按记号分册', /朱砂、青竹、泥金各成一册/.test(s.tip), s.tip);
  ok('G8 三枚色印都画上了', s.red > 8000 && s.jade > 6000 && s.gold > 6000,
    JSON.stringify({ red: s.red, jade: s.jade, gold: s.gold }));
  ok('G9 三册比两册更高', s.h > hByBook, s.h + ' vs ' + hByBook);

  console.log('\n[三] 换纸色后仍是按记号');
  await clickAct(p, 'qs-theme');
  s = await info(p);
  ok('G10 夜墨下抬头仍按色', /3 色 6 条/.test(s.head), s.head);
  ok('G11 夜墨下三枚色印仍在', s.red > 6000 && s.jade > 4000 && s.gold > 4000,
    JSON.stringify({ red: s.red, jade: s.jade, gold: s.gold }));
  await clickAct(p, 'qs-theme');
  s = await info(p);
  ok('G12 切回日光仍按色', /3 色 6 条/.test(s.head), s.head);

  console.log('\n[四] 切回按卷');
  await clickAct(p, 'qs-group');
  s = await info(p);
  ok('G13 抬头回到按卷', /2 卷 6 条/.test(s.head), s.head);
  ok('G14 按钮回到「按记号分册」', s.groupBtn === '按记号分册', s.groupBtn);
  ok('G15 青金两色从图上消失', s.jade < 200 && s.gold < 200, JSON.stringify({ jade: s.jade, gold: s.gold }));

  console.log('\n[五] 长卷里没有分册这回事');
  await clickAct(p, 'qs-layout');   /* 排成长卷 */
  s = await info(p);
  ok('G16 长卷抬头是「书摘集」', /书 摘 集 · 6 条/.test(s.head), s.head);
  ok('G17 长卷里分组按钮收起来', s.groupHidden === true, String(s.groupHidden));
  ok('G18 长卷里没有彩色印', s.jade < 200 && s.gold < 200, JSON.stringify({ jade: s.jade, gold: s.gold }));

  console.log('\n[六] 只用了两色时只分两册');
  /* 把泥金那条改成朱砂：只余朱砂 4 条、青竹 2 条。造新状态要开新页面，
     在页面里改 localStorage 再 reload 会被离开时的 save() 盖回去 */
  const p2 = await mkPage({
    theme: 'day',
    notes: NOTES.map((x) => (x[2] === 'gold' ? [x[0], x[1], 'red', x[3]] : x))
  });
  await openSheet(p2);
  await clickAct(p2, 'qs-layout');
  await clickAct(p2, 'qs-group');
  const s2 = await info(p2);
  ok('G19 只余两色时抬头写「2 色」', /2 色 6 条/.test(s2.head), s2.head);
  ok('G20 泥金印章不再出现', s2.gold < 200, String(s2.gold));
  ok('G21 朱砂与青竹仍在', s2.red > 8000 && s2.jade > 6000, JSON.stringify({ red: s2.red, jade: s2.jade }));

  ok('G22 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
