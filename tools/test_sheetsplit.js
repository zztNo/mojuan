/* 墨卷 · 书摘册「分册另存」
   覆盖：按钮只在册页且分了两册以上时出现、按卷分册各存一张、文件名带册名、
   每张只有那一册的内容（高度远小于整册）、按记号分册换成三种色的文件名、
   长卷模式与只有一册时按钮不出现、存档后 toast 报张数。 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

/* 八条：诗经 3（朱砂 2、青竹 1）、论语 2（泥金 1、青竹 1）、庄子 3（朱砂 1、泥金 2） */
const NOTES = [
  ['关关雎鸠，在河之洲。窈窕淑女，君子好逑。', '起手就入景。', 'red', 'q1'],
  ['求之不得，寤寐思服。悠哉悠哉，辗转反侧。', '', 'jade', 'q1'],
  ['桃之夭夭，灼灼其华。之子于归，宜其室家。', '', 'red', 'q1'],
  ['学而时习之，不亦说乎。有朋自远方来，不亦乐乎。', '', 'gold', 'q2'],
  ['己所不欲，勿施于人。', '这一句可以做一整年的座右铭。', 'jade', 'q2'],
  ['北冥有鱼，其名为鲲。鲲之大，不知其几千里也。', '', 'red', 'q3'],
  ['朝菌不知晦朔，蟪蛄不知春秋。', '', 'gold', 'q3'],
  ['泉涸，鱼相与处于陆，相呴以湿，相濡以沫。', '', 'gold', 'q3']
];

/* addInitScript 只序列化函数本体，闭包里的 NOTES 得当参数递进去 */
function seed(cfg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const ann = { q1: [], q2: [], q3: [] };
  ((cfg && cfg.notes) || []).forEach(([text, note, color, bid], i) => {
    ann[bid].push({ ch: (i % 3) + 1, pi: 0, text, note, color, time: 100 + i });
  });
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['q1', 'q2', 'q3'],
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
    progress: {}, annotations: ann,
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }
  }));
}

const registerSource = () => window.MJ.sources.register({
  id: 'wn:split', name: '分册另存测试源', online: true, enabled: true,
  metasSync: () => [
    { id: 'q1', sourceId: 'wn:split', title: '诗经', author: '佚名', online: true, words: '2.4万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] },
    { id: 'q2', sourceId: 'wn:split', title: '论语', author: '孔子', online: true, words: '1.1万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] },
    { id: 'q3', sourceId: 'wn:split', title: '庄子', author: '庄周', online: true, words: '6.6万',
      chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }] }
  ],
  getChapterSync: () => ['正文一句。'],
  getChapterNotes: () => []
});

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

const clickAct = async (p, act) => {
  await p.evaluate((a) => document.querySelector('[data-action="' + a + '"]').click(), act);
  await p.waitForTimeout(340);
};

const splitBtn = (p) => p.evaluate(() => {
  const b = document.querySelector('[data-action="qs-split"]');
  return b ? { hidden: b.hidden, text: b.textContent, title: b.title } : null;
});

/* PNG 的宽高就写在 IHDR 里：前 8 字节是签名，16..24 是宽高，不必装解码库 */
const pngSize = (file) => {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
};

/* 收下载：监听必须先挂上再点按钮，点完再等够数（反过来一张也收不到） */
const watch = (p) => {
  const got = [];
  p.on('download', async (d) => {
    const to = path.join(ROOT, '.tmp', 'split-' + got.length + '-' + d.suggestedFilename().replace(/[^\w\u4e00-\u9fa5.-]+/g, '_'));
    try { await d.saveAs(to); got.push({ name: d.suggestedFilename(), file: to }); } catch (e) { /* 忽略 */ }
  });
  return got;
};
const waitFiles = async (p, got, want, ms) => {
  for (let t = 0; t < (ms || 7000); t += 100) {
    if (got.length >= want) break;
    await p.waitForTimeout(100);
  }
  await p.waitForTimeout(400);
  return got;
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const mkPage = async (cfg) => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 940 }, acceptDownloads: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
    await p.addInitScript(seed, { notes: (cfg && cfg.notes) || NOTES });
    await p.goto(FILE + '#/me', { waitUntil: 'load' });
    return p;
  };

  console.log('\n[一] 按卷分册，一册一张');
  const p = await mkPage({});
  await openSheet(p);
  await clickAct(p, 'qs-layout');           /* 排成册页 */
  const whole = await p.evaluate(() => {
    const cv = document.querySelector('#sheetCanvas');
    return { w: cv.width, h: cv.height };
  });
  const b1 = await splitBtn(p);
  ok('S1 册页里出现「分册另存」', !!b1 && b1.hidden === false, JSON.stringify(b1));
  ok('S2 按钮写清存几张（3 册）', /分册另存 3 张/.test(b1.text), b1.text);
  ok('S3 提示里列出三册的书名', /诗经/.test(b1.title) && /论语/.test(b1.title) && /庄子/.test(b1.title), b1.title);

  const got1 = watch(p);
  await clickAct(p, 'qs-split');
  const files = await waitFiles(p, got1, 3);
  ok('S4 存下三张（不是一张整册）', files.length === 3, String(files.length));
  const names = files.map((f) => f.name);
  ok('S5 文件名带册名', names.some((n) => /诗经/.test(n)) && names.some((n) => /论语/.test(n)) && names.some((n) => /庄子/.test(n)),
    JSON.stringify(names));
  ok('S6 文件名都带「墨卷书摘册」前缀与日期', names.every((n) => /^墨卷书摘册-.+-\d{4}-\d{2}-\d{2}\.png$/.test(n)),
    JSON.stringify(names));
  const sizes = files.map((f) => pngSize(f.file)).filter(Boolean);
  ok('S7 三张都是正经 PNG（1080 宽）', sizes.length === 3 && sizes.every((s) => s.w === whole.w), JSON.stringify(sizes.map((s) => [s.w, s.h])));
  ok('S8 每张只装自己那一册：都比整册矮', sizes.every((s) => s.h < whole.h - 40), JSON.stringify([whole.h, sizes.map((s) => s.h)]));
  const names2 = names.slice().sort();
  ok('S9 三张文件各不相同（没有互相覆盖）', new Set(names2).size === 3, JSON.stringify(names2));
  const toast1 = await p.evaluate(() => (document.querySelector('#toast') || {}).textContent || '');
  ok('S10 存完报张数', /分册存下 3 张/.test(toast1), toast1);

  console.log('\n[二] 换成按记号分册，文件名跟着记号走');
  await clickAct(p, 'qs-group');
  const b2 = await splitBtn(p);
  ok('S11 按记号仍是三册', /分册另存 3 张/.test(b2.text), b2.text);
  ok('S12 提示里换成三色', /朱砂/.test(b2.title) && /青竹/.test(b2.title) && /泥金/.test(b2.title), b2.title);
  const got2 = watch(p);
  await clickAct(p, 'qs-split');
  const f2 = await waitFiles(p, got2, 3);
  const n2 = f2.map((x) => x.name);
  ok('S13 三张按记号命名', n2.some((n) => /朱砂/.test(n)) && n2.some((n) => /青竹/.test(n)) && n2.some((n) => /泥金/.test(n)),
    JSON.stringify(n2));

  console.log('\n[三] 长卷模式下没有「册」可存');
  await clickAct(p, 'qs-layout');
  const b3 = await splitBtn(p);
  ok('S14 长卷里按钮收起', b3 && b3.hidden === true, JSON.stringify(b3));

  console.log('\n[四] 只勾一卷：不分册');
  const p2 = await mkPage({ notes: NOTES.filter((n) => n[3] === 'q1') });
  await openSheet(p2);
  await clickAct(p2, 'qs-layout');
  const b4 = await splitBtn(p2);
  ok('S15 只有一册时按钮也收起', b4 && b4.hidden === true, JSON.stringify(b4));

  ok('S16 全程没有页面报错', errs.length === 0, errs.join(' | '));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
