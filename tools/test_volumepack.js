/* 墨卷 · 单卷墨卷包（.mjz）专项
   v216 把 TXT / EPUB / HTML 的正文写入改成三态回报，v217 又加了导入前卷单，
   可 .mjz 这条入口仍用旧的 saveContent()：正文库打不开、退回本机存储又写不下时
   照样把这一卷塞进藏卷，点开是空的；导出侧也不说装了几章、漫画卷没图还照发。
   这里盯：正常导入不打扰、降级写明落在哪儿、两层写不下不留空壳、多选累计、
   笔记随包恢复、导出文案与下载内容同源、漫画缺图当场拦下、360 / 夜墨。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
function loadChromium() {
  for (const c of ['playwright', path.join(ROOT, '.tmp/pw/node_modules/playwright')]) {
    try { return require(c).chromium; } catch (_) { /* 换下一个 */ }
  }
  throw new Error('找不到 playwright');
}
const chromium = loadChromium();
const KEY = 'mojuan.state.v1';

const LOCAL = {
  v: 5, shelf: [], lastRead: '', localBooks: [], progress: {}, listenPos: {}, finished: {},
  bookmarks: {}, annotations: {}, bookNotes: {}, covers: {}, bookTags: {}, pinned: [], lists: [],
  subscriptions: [], subRead: {}, history: [], readLog: {}, listenLog: {}, listenBooks: {},
  readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 0, listenSeconds: 0,
  webdav: { url: '', user: '', pass: '' },
  settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
};
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
function packOf(o) {
  const x = Object.assign({
    app: 'mojuan-volume', version: 1,
    book: { title: '甲卷', author: '本地导入', kind: 'text', desc: '一卷测试用的书' },
    chapters: [{ title: '第一章 起', paras: ['关关雎鸠，在河之洲。', '窈窕淑女，君子好逑。'] },
      { title: '第二章 承', paras: ['蒹葭苍苍，白露为霜。'] }],
    notes: {
      annotations: [{ ch: 1, pi: 0, text: '关关雎鸠，在河之洲。', note: '批一句', color: 'jade', time: 1 }],
      bookmarks: [{ title: '第一章 起', ch: 1, page: 0, time: 1, note: '' }],
      bookNote: '整卷备注'
    }
  }, o || {});
  return x;
}
const MJZ = (name, o) => ({ name: name || '甲卷.mjz', mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(o === null ? null : (o || packOf())), 'utf8') });

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
/* 故障注入：拦掉正文库打开，或让 mojuan.content.* 落盘抛配额错 */
const FAULTS = () => {
  const rawOpen = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function () {
    if (window.__breakIDB) throw new Error('idb down');
    return rawOpen.apply(this, arguments);
  };
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (window.__breakLS && String(k).indexOf('mojuan.content.') === 0) {
      const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
    }
    return rawSet.call(this, k, v);
  };
};
/* 漫画卷但正文里没图片：导出时该当场拦下 */
function comicNoImages(raw) {
  const id = 'local-comic-noimg';
  const meta = {
    id, local: true, kind: 'comic', title: '缺图漫画', author: '我的图片',
    category: '漫画', status: '本地', tags: ['本地导入'], words: '2 图',
    chapters: ['第 1 图', '第 2 图'], addedAt: 1, fingerprint: 'comic-noimg'
  };
  const s = JSON.parse(raw[KEY]);
  s.localBooks = [meta]; s.shelf = [id]; s.progress[id] = { ch: 1, pct: 0, updated: 1 };
  raw[KEY] = JSON.stringify(s);
  raw['mojuan.content.' + id] = JSON.stringify({ id, kind: 'comic',
    chapters: [{ title: '第 1 图', paras: ['（漫画页）'] }, { title: '第 2 图', paras: ['（漫画页）'] }] });
  return raw;
}

let pass = 0, fail = 0;
const ok = (n, c, e) => { if (c) pass++; else { fail++; console.log('  ✗ ' + n + (e ? ' :: ' + e : '')); } };

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: o.height || 940 },
    acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night' });
  let raw = { [KEY]: JSON.stringify(st) };
  if (o.comicNoImages) raw = comicNoImages(raw);
  await p.addInitScript(seedFn, raw);
  if (o.faults) await p.addInitScript(FAULTS);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForSelector('#fileInput', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(420);
  return { ctx, p, errs, dialogs };
}
const stateOf = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), KEY);
const hasReport = (p) => p.evaluate(() => !!document.getElementById('importReport'));
const reportText = (p) => p.evaluate(() => {
  const r = document.getElementById('importReport');
  return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
});
const badRows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importReport .ir-row'))
  .map((r) => ({ name: r.querySelector('b').textContent.trim(), why: r.querySelector('span').textContent.trim() })));
const groupText = (p, h) => p.evaluate((title) => {
  const g = Array.from(document.querySelectorAll('#importReport .bk-group'))
    .find((x) => x.querySelector('h4').textContent.trim() === title);
  return g ? g.textContent.replace(/\s+/g, ' ').trim() : '';
}, h);
const toastText = (p) => p.evaluate(() => {
  const t = document.querySelector('.toast'); return t ? t.textContent.replace(/\s+/g, ' ').trim() : '';
});
const send = async (p, files, wait) => {
  await p.locator('#fileInput').setInputFiles(files);
  await p.waitForTimeout(wait || 1400);
};
const breakIDB = (p) => p.evaluate(() => { window.__breakIDB = true; });

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 正常墨卷包：一个数不打扰，笔记照旧随包恢复');
  {
    const { ctx, p, errs, dialogs } = await scene(browser);
    await send(p, [MJZ()]);
    ok('A1 不摆导入回执', !(await hasReport(p)));
    const s = await stateOf(p);
    const b = (s.localBooks || []).find((x) => x.title === '甲卷');
    ok('A2 卷真的进了藏卷', !!b && (s.shelf || []).indexOf(b.id) >= 0, JSON.stringify(s.shelf));
    ok('A3 章数按包里的算', !!b && b.chapters.length === 2, JSON.stringify(b && b.chapters));
    ok('A4 划线批注随包恢复', !!b && (s.annotations[b.id] || []).length === 1, JSON.stringify(s.annotations));
    ok('A5 卷签随包恢复', !!b && (s.bookmarks[b.id] || []).length === 1, JSON.stringify(s.bookmarks));
    ok('A6 整卷备注随包恢复', !!b && s.bookNotes[b.id] === '整卷备注', JSON.stringify(s.bookNotes));
    ok('A7 toast 老实写章数与笔记数', /已导入《甲卷》 · 2 章 · 附 2 条笔记/.test(await toastText(p)), await toastText(p));
    ok('A8 没有原生 dialog', dialogs.length === 0, JSON.stringify(dialogs));
    ok('A9 无页面报错', errs.length === 0, errs.join(' | '));
    if (b) {
      await p.goto(FILE + '#/reader/' + b.id + '/1');
      await p.waitForTimeout(600);
      const body = await p.evaluate(() => (document.querySelector('#readerPaper') || {}).textContent || '');
      ok('A10 正文真的读得出来', body.indexOf('关关雎鸠') >= 0, body.slice(0, 40));
    } else ok('A10 正文真的读得出来', false, '卷未导入');
    await ctx.close();
  }

  console.log('\n[二] 正文库打不开：能读，但要说清只落在哪儿');
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await breakIDB(p);
    await send(p, [MJZ()]);
    ok('B1 降级摆回执', await hasReport(p));
    const t = await reportText(p);
    ok('B2 朱砂警示说「1 卷正文只落在本机存储」', t.indexOf('1 卷正文只落在本机存储') >= 0, t.slice(0, 320));
    ok('B3 口径不说导出带不上', t.indexOf('导出备份也带得上') >= 0 && t.indexOf('导出备份也不会') < 0, t.slice(0, 400));
    const weak = await groupText(p, '正文只落在本机存储的');
    ok('B4 点名到卷且写 2 章', weak.indexOf('《甲卷》 · 2 章') >= 0, weak);
    const done = await groupText(p, '这一趟导入成的');
    ok('B5 成功组也在，别只报损失', done.indexOf('《甲卷》') >= 0 && done.indexOf('2 章') >= 0, done);
    const s = await stateOf(p);
    ok('B6 卷照常进藏卷', (s.localBooks || []).length === 1);
    const keys = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.indexOf('mojuan.content.') === 0));
    ok('B7 正文确确实实落在本机存储', keys.length === 1, JSON.stringify(keys));
    ok('B8 元信息写导入 1 卷', t.indexOf('导入 1 卷') >= 0, t.slice(0, 200));
    ok('B9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 两层都写不下：不留空壳（本轮要修的真 bug）');
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await p.evaluate(() => { window.__breakIDB = true; window.__breakLS = true; });
    await send(p, [MJZ('存不下.mjz')]);
    ok('C1 摆回执', await hasReport(p));
    const bad = await badRows(p);
    ok('C2 点名《存不下.mjz》与「没有导入」', bad.length === 1
      && bad[0].name === '《存不下.mjz》' && bad[0].why.indexOf('没有导入') >= 0, JSON.stringify(bad));
    const s = await stateOf(p);
    ok('C3 藏卷里没有空壳', (s.localBooks || []).length === 0 && (s.shelf || []).length === 0, JSON.stringify(s.shelf));
    ok('C4 没写元数据 / 进度 / 笔记', Object.keys(s.annotations || {}).length === 0
      && Object.keys(s.bookmarks || {}).length === 0 && Object.keys(s.progress || {}).length === 0);
    const keys = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.indexOf('mojuan.content.') === 0));
    ok('C5 没留下半截正文', keys.length === 0, JSON.stringify(keys));
    const t = await reportText(p);
    ok('C6 元信息老实说导入 0 卷', t.indexOf('导入 0 卷') >= 0, t.slice(0, 220));
    ok('C7 口径说「失败的不留空壳」', t.indexOf('失败的不留空壳') >= 0, t.slice(0, 400));
    ok('C8 不摆成功组', (await groupText(p, '这一趟导入成的')) === '');
    ok('C9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 跳过重复不算损失，关闭三路零副作用');
  {
    const { ctx, p, errs } = await scene(browser);
    await send(p, [MJZ()]);
    await p.goto(FILE + '#/me'); await p.waitForTimeout(350);
    await send(p, [MJZ()]);
    ok('D1 重复导入不摆回执', !(await hasReport(p)));
    ok('D2 仍然只有一本', (await stateOf(p)).localBooks.length === 1);
    ok('D3 toast 明说跳过了', /已在藏卷里，这次跳过了/.test(await toastText(p)), await toastText(p));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await breakIDB(p);
    await send(p, [MJZ('降级卷.mjz')]);
    const before = await stateOf(p);
    await p.click('#importReport .bk-acts [data-action="import-done"]');
    await p.waitForTimeout(260);
    ok('D4 「知道了」收起回执', !(await hasReport(p)));
    ok('D5 收起不改动已经落盘的账', JSON.stringify(await stateOf(p)) === JSON.stringify(before));
    ok('D6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 坏包：更高版本 / 空正文 / 不是墨卷包');
  {
    const { ctx, p, errs } = await scene(browser);
    await send(p, [MJZ('未来卷.mjz', packOf({ version: 99 }))]);
    ok('E1 更高版本不摆回执（走原来的报错）', !(await hasReport(p)));
    ok('E2 报错点名到文件与原因', /未来卷\.mjz/.test(await toastText(p)) && /更新的墨卷/.test(await toastText(p)), await toastText(p));
    ok('E3 藏卷一个没多', (await stateOf(p)).localBooks.length === 0);
    await send(p, [MJZ('空卷.mjz', packOf({ chapters: [] }))]);
    ok('E4 空正文报错说清', /包里的正文是空的/.test(await toastText(p)), await toastText(p));
    ok('E5 空正文不进藏卷', (await stateOf(p)).localBooks.length === 0);
    await send(p, [MJZ('别的.json', { app: 'some-other-app', version: 1 })]);
    ok('E6 非墨卷包明说不是墨卷包', /不是墨卷包/.test(await toastText(p)), await toastText(p));
    ok('E7 全程没进过藏卷', (await stateOf(p)).localBooks.length === 0);
    ok('E8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[六] 一次选多份包：回执累计，不后一张盖掉前一张');
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await breakIDB(p);
    await send(p, [MJZ('乙卷.mjz', packOf({ book: { title: '乙卷', author: '本地导入', kind: 'text' },
      notes: {} })), MJZ('丙卷.mjz', packOf({ book: { title: '丙卷', author: '本地导入', kind: 'text' },
      notes: {} }))], 2200);
    ok('F1 摆回执', await hasReport(p));
    const t = await reportText(p);
    ok('F2 两卷都点名', t.indexOf('《乙卷》') >= 0 && t.indexOf('《丙卷》') >= 0, t.slice(0, 500));
    ok('F3 元信息写导入 2 卷', t.indexOf('导入 2 卷') >= 0, t.slice(0, 200));
    ok('F4 降级组两卷都在', /2 卷正文只落在本机存储/.test(t), t.slice(0, 360));
    ok('F5 藏卷里真的两卷', (await stateOf(p)).localBooks.length === 2);
    ok('F6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[七] 导出：文案与下载文件同源，漫画缺图当场拦下');
  {
    const { ctx, p, errs } = await scene(browser);
    await send(p, [MJZ()]);
    await p.goto(FILE + '#/me'); await p.waitForTimeout(350);
    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 6000 }).catch(() => null),
      p.click('[data-action="export-volume"]')
    ]);
    ok('G1 单卷导出成 .mjz', !!dl && /\.mjz$/.test(dl.suggestedFilename()), dl && dl.suggestedFilename());
    ok('G2 toast 写清章数与笔记卷签', /已导出《甲卷》 · 2 章 · 含 2 条笔记与卷签/.test(await toastText(p)), await toastText(p));
    if (dl) {
      const f = path.join(ROOT, '.tmp', 'v218_export.mjz');
      await dl.saveAs(f);
      const data = JSON.parse(require('fs').readFileSync(f, 'utf8'));
      ok('G3 下载文件里就是这 2 章', data.chapters && data.chapters.length === 2, JSON.stringify(data.chapters && data.chapters.length));
      ok('G4 笔记与卷签也在包里', data.notes && data.notes.annotations.length === 1
        && data.notes.bookmarks.length === 1 && data.notes.bookNote === '整卷备注');
      ok('G5 仍是 version 1 的墨卷包', data.app === 'mojuan-volume' && Number(data.version) === 1);
    } else { ok('G3 下载文件里就是这 2 章', false, '没有下载'); ok('G4 笔记与卷签也在包里', false, '没有下载'); ok('G5 仍是 version 1 的墨卷包', false, '没有下载'); }
    ok('G6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { comicNoImages: true, faults: true });
    await breakIDB(p);
    let dl = null;
    const waiter = p.waitForEvent('download', { timeout: 2500 }).then((d) => { dl = d; }).catch(() => {});
    await p.click('[data-action="export-volume"]');
    await p.waitForTimeout(700); await waiter;
    ok('G7 漫画缺图不发下载', dl === null);
    ok('G8 明说「只剩占位章，已取消」', /只剩占位章，已取消/.test(await toastText(p)), await toastText(p));
    ok('G9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[八] 漫画卷：单位写「图」，不是「章」');
  {
    const { ctx, p, errs } = await scene(browser, { faults: true });
    await breakIDB(p);
    await send(p, [MJZ('漫画卷.mjz', packOf({
      book: { title: '漫画卷', author: '我的图片', kind: 'comic' },
      chapters: [{ title: '第 1 图', paras: ['（漫画页）'] }, { title: '第 2 图', paras: ['（漫画页）'] }],
      images: [IMG, IMG], notes: {}
    }))]);
    const s = await stateOf(p);
    ok('H1 漫画卷进了藏卷', (s.localBooks || []).length === 1 && s.localBooks[0].kind === 'comic', JSON.stringify(s.localBooks));
    ok('H2 toast 写 2 图', /已导入《漫画卷》 · 2 图/.test(await toastText(p)), await toastText(p));
    ok('H3 降级摆回执', await hasReport(p));
    const weak = await groupText(p, '正文只落在本机存储的');
    ok('H4 降级组写「2 图」', weak.indexOf('《漫画卷》 · 2 图') >= 0, weak);
    const done = await groupText(p, '这一趟导入成的');
    ok('H5 成功组写「2 图」', done.indexOf('2 图') >= 0 && done.indexOf('2 章') < 0, done);
    ok('H6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[九] 版式：360 窄屏 / 夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360, height: 780, faults: true });
    await breakIDB(p);
    await send(p, [MJZ('降级卷.mjz')]);
    const box = await p.evaluate(() => {
      const c = document.querySelector('#importReport .sh-card');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        w: innerWidth, h: innerHeight, sw: c.scrollWidth, cw: c.clientWidth };
    });
    ok('I1 卡片完整在屏内', !!box && box.top >= -1 && box.bottom <= box.h + 1
      && box.left >= -1 && box.right <= box.w + 1, JSON.stringify(box));
    ok('I2 卡片内不横向溢出', !!box && box.sw <= box.cw + 1, JSON.stringify(box));
    ok('I3 底部按钮在', await p.locator('#importReport .bk-acts .btn').count() === 1);
    ok('I4 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { night: true, faults: true });
    await breakIDB(p);
    await send(p, [MJZ()]);
    ok('I5 夜墨下照样摆回执', await hasReport(p));
    const c = await p.evaluate(() => {
      const card = document.querySelector('#importReport .sh-card');
      const warn = document.querySelector('#importReport .bk-warn');
      return { bg: getComputedStyle(card).backgroundColor, warn: getComputedStyle(warn).backgroundColor };
    });
    ok('I6 夜墨下卡片有底色', /rgb|color\(/.test(c.bg), JSON.stringify(c));
    ok('I7 夜墨下警示框有底色', /rgb|color\(/.test(c.warn), JSON.stringify(c));
    ok('I8 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n合计：' + pass + ' 通过，' + fail + ' 失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
