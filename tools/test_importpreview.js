/* 墨卷 · 导入前卷单专项
   v216 的回执是「写完之后交代」，可编码猜错整卷乱码、没认出章名把整本
   并成一章、与藏卷里已有的卷撞名，这三类事写进去再发现就晚了。这里盯：
   只有可疑才摆卷单、正常导入一个数不动、取消三路零写入、逐卷可勾、
   与 v216 回执不打架、解析只做一次、360 / 夜墨版式。 */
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
/* 真·GB18030 字节：UTF-8 严格解码会抛错，打分选出 gb18030 */
const GBK_B64 = 'tdrSu9XCIMm9w8UKCr7JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qho77JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qho77JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qho77JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qhowoKtdq2/tXCINGp0rkKCr7JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qho77JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qho77JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qho77JseDC69C0z8K1xNbQzsTQocu1o6zJvcPFx7DC5MHL0ruzodGpo6zIy8C0yMvN+cTqxOrL6svqoaO+ybHgwuvQtM/CtcTW0M7E0KHLtaOsyb3DxcewwuTBy9K7s6HRqaOsyMvAtMjLzfnE6sTqy+rL6qGjvsmx4MLr0LTPwrXE1tDOxNChy7WjrMm9w8XHsMLkwcvSu7Oh0amjrMjLwLTIy835xOrE6svqy+qhow==';
const GBK = () => ({ name: '旧卷.txt', mimeType: 'text/plain', buffer: Buffer.from(GBK_B64, 'base64') });

const LOCAL = {
  v: 5, shelf: [], lastRead: '', localBooks: [], progress: {}, listenPos: {}, finished: {},
  bookmarks: {}, annotations: {}, bookNotes: {}, covers: {}, bookTags: {}, pinned: [], lists: [],
  subscriptions: [], subRead: {}, history: [], readLog: {}, listenLog: {}, listenBooks: {},
  readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 0, listenSeconds: 0,
  webdav: { url: '', user: '', pass: '' },
  settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
};
const OLD_BOOK = {
  id: 'local-old', local: true, title: '甲卷', author: '本地导入', words: '1.0万',
  chapters: ['第一章 别的'], fingerprint: 'old-fp', motif: 'bamboo', color: '#345', color2: '#456',
  seal: '甲', desc: '旧的一卷', category: '本地', status: '本地', tags: ['本地导入'],
  score: 9, readers: '本地卷', hot: 60, addedAt: 1
};
function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}
let pass = 0, fail = 0;
const ok = (n, c, e) => { if (c) pass++; else { fail++; console.log('  ✗ ' + n + (e ? ' :: ' + e : '')); } };

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: o.height || 940 } });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const st = Object.assign({}, LOCAL, o.state || {});
  if (o.night) st.settings = Object.assign({}, st.settings, { theme: 'night' });
  await p.addInitScript(seedFn, { [KEY]: JSON.stringify(st) });
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForSelector('#fileInput', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(420);
  return { ctx, p, errs, dialogs };
}
const TXT = (name, s) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(s, 'utf8') });
const book = (s) => '第一章 初遇\n\n' + s + '\n\n第二章 出关\n\n' + s;
const stateOf = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), KEY);
const snap = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
  return o;
});
const hasPreview = (p) => p.evaluate(() => !!document.getElementById('importPreview'));
const hasReport = (p) => p.evaluate(() => !!document.getElementById('importReport'));
const previewText = (p) => p.evaluate(() => {
  const r = document.getElementById('importPreview');
  return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
});
const rows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#importPreview .ip-row'))
  .map((r) => ({
    on: !!r.querySelector('.ip-check.on'),
    title: r.querySelector('.ip-main b').textContent.trim(),
    meta: r.querySelector('.ip-main span').textContent.trim(),
    file: r.querySelector('.ip-main small').textContent.trim(),
    flags: Array.from(r.querySelectorAll('.ip-flags i')).map((x) => x.textContent.trim()),
    warn: r.classList.contains('is-warn')
  })));
const goBtn = (p) => p.evaluate(() => {
  const b = document.querySelector('#importPreview .bk-acts [data-action="import-preview-go"]');
  return b ? { text: b.textContent.trim(), disabled: b.disabled } : null;
});
const send = async (p, files, wait) => {
  await p.locator('#fileInput').setInputFiles(files);
  await p.waitForTimeout(wait || 1000);
};
const spyParse = (p) => p.evaluate(() => {
  window.__parseN = 0;
  const orig = window.MJ.importer.parseFile;
  window.MJ.importer.parseFile = function (f) { window.__parseN++; return orig.call(this, f); };
});
const parseN = (p) => p.evaluate(() => window.__parseN);
const inert = (p) => p.evaluate(() => document.getElementById('view').hasAttribute('inert'));
const clickBackdrop = (p) => p.evaluate(() => {
  const b = document.querySelector('#importPreview .sh-backdrop'); if (b) b.click();
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 正常导入一个数不动，一次也不拦');
  {
    const { ctx, p, errs, dialogs } = await scene(browser);
    await spyParse(p);
    await send(p, [TXT('甲卷.txt', book('关关雎鸠，在河之洲。'.repeat(20)))]);
    ok('A1 单个 UTF-8 不摆卷单', !await hasPreview(p));
    ok('A2 卷确实进了藏卷', (await stateOf(p)).localBooks.length === 1);
    ok('A3 解析只做一次（探测那次直接复用）', await parseN(p) === 1, String(await parseN(p)));
    ok('A4 没有原生 dialog', dialogs.length === 0, JSON.stringify(dialogs));
    await send(p, [TXT('乙卷.txt', book('蒹葭苍苍，白露为霜。'.repeat(24))),
      TXT('丙卷.txt', book('桃之夭夭，灼灼其华。'.repeat(18)))]);
    ok('A5 一次多文件也不摆卷单（不因数量拦人）', !await hasPreview(p));
    ok('A6 三卷都在', (await stateOf(p)).localBooks.length === 3);
    ok('A7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 非 UTF-8 编码：摆卷单，把猜出来的编码摆到台面上');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await snap(p);
    await send(p, [GBK()]);
    ok('B1 摆卷单', await hasPreview(p));
    const t = await previewText(p);
    ok('B2 抬头写「导入前 · 先看一眼」', t.indexOf('导入前 · 先看一眼') >= 0, t.slice(0, 120));
    ok('B3 小签写「还没写进去」', t.indexOf('还没写进去') >= 0);
    ok('B4 元信息与真实结果同源', t.indexOf('选了 1 个文件') >= 0
      && t.indexOf('能读出 1 卷') >= 0 && t.indexOf('其中 1 卷有点可疑') >= 0, t.slice(0, 220));
    const rs = await rows(p);
    ok('B5 一行一卷，写卷名 / 作者 / 编码 / 章数 / 字数', rs.length === 1
      && rs[0].title === '《旧卷》' && rs[0].meta.indexOf('GB18030 / GBK') >= 0
      && rs[0].meta.indexOf('2 章') >= 0 && /696字/.test(rs[0].meta), JSON.stringify(rs));
    ok('B6 不印「字字」', rs[0].meta.indexOf('字字') < 0, rs[0].meta);
    ok('B7 原因点名编码与乱码风险', rs[0].flags.some((s) => s.indexOf('按 GB18030 / GBK 解出来的') >= 0
      && s.indexOf('乱码') >= 0), JSON.stringify(rs[0].flags));
    ok('B8 可疑行有标记', rs[0].warn === true);
    ok('B9 口径写「还没写进本机」', t.indexOf('还没写进本机') >= 0);
    ok('B10 口径写「可疑只是提醒，不是判错」', t.indexOf('可疑只是提醒，不是判错') >= 0);
    ok('B11 按钮写「导入选中的 1 卷」', (await goBtn(p)).text === '导入选中的 1 卷');
    ok('B12 默认焦点在确认按钮', await p.evaluate(() => {
      const a = document.activeElement;
      return !!a && a.dataset.action === 'import-preview-go';
    }));
    ok('B13 主干 inert 让开', await inert(p));
    ok('B14 卷单开着时一个字没写', JSON.stringify(await snap(p)) === JSON.stringify(before));
    ok('B15 藏卷仍是 0 卷', (await stateOf(p)).localBooks.length === 0);
    ok('B16 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 没认出章名：2 万字会被均分成节，落笔前先说');
  {
    const { ctx, p, errs } = await scene(browser);
    const flat = '关关雎鸠，在河之洲，窈窕淑女，君子好逑。'.repeat(1000);
    await send(p, [TXT('长卷.txt', flat)], 1400);
    ok('C1 摆卷单', await hasPreview(p));
    const rs = await rows(p);
    ok('C2 点名「没认出章名」并说明是替你均分的',
      rs.length === 1 && rs[0].flags.some((s) => s.indexOf('没认出章名') >= 0
        && s.indexOf('重分章') >= 0), JSON.stringify(rs));
    ok('C3 行里老实写自动分出的章数', rs[0].meta.indexOf('8 章') >= 0, rs[0].meta);
    await p.click('#importPreview [data-action="import-preview-go"]');
    await p.waitForTimeout(1000);
    ok('C4 确认后真的导进去了', (await stateOf(p)).localBooks.length === 1);
    ok('C5 卷单已收', !await hasPreview(p));
    ok('C6 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 撞名提醒，但「同一个文件重拖」不误报');
  {
    const { ctx, p, errs } = await scene(browser, { state: { localBooks: [OLD_BOOK], shelf: ['local-old'] } });
    await send(p, [TXT('甲卷.txt', book('这次是另一本完全不一样的甲卷。'.repeat(20)))]);
    ok('D1 同名不同内容摆卷单', await hasPreview(p));
    const rs = await rows(p);
    ok('D2 点名「藏卷里已有一卷同名《甲卷》」',
      rs.length === 1 && rs[0].flags.some((s) => s.indexOf('藏卷里已有一卷同名《甲卷》') >= 0), JSON.stringify(rs));
    await p.click('#importPreview .bk-acts [data-action="import-preview-cancel"]');
    await p.waitForTimeout(250);
    ok('D3 取消后旧卷还在、没多出新卷', (await stateOf(p)).localBooks.length === 1);
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    const f = TXT('甲卷.txt', book('关关雎鸠，在河之洲。'.repeat(20)));
    await send(p, [f]);
    ok('D4 第一次正常导入不拦', !await hasPreview(p));
    await send(p, [f]);
    ok('D5 同一个文件重拖不误报撞名', !await hasPreview(p));
    ok('D6 跳过重复后仍只有一卷', (await stateOf(p)).localBooks.length === 1);
    ok('D7 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 取消三路：一个字不写，inert 立刻撤');
  for (const [label, act] of [
    ['先不导入', (p) => p.click('#importPreview .bk-acts [data-action="import-preview-cancel"]')],
    ['Esc', (p) => p.keyboard.press('Escape')],
    ['遮罩', clickBackdrop],
    ['右上角关闭', (p) => p.click('#importPreview .sh-head [data-action="import-preview-cancel"]')]
  ]) {
    const { ctx, p, errs } = await scene(browser);
    const before = await snap(p);
    await send(p, [GBK()]);
    ok(label + ' · 先摆了卷单', await hasPreview(p));
    await act(p); await p.waitForTimeout(260);
    ok(label + ' · 浮层收起', !await hasPreview(p));
    ok(label + ' · 存储逐键未变', JSON.stringify(await snap(p)) === JSON.stringify(before));
    ok(label + ' · inert 撤掉', !await inert(p));
    ok(label + ' · 无页面报错', errs.length === 0, errs.join(' | '));
    /* 取消后再导一次仍能走通：解析缓存没留一个半开的状态 */
    await send(p, [GBK()]);
    ok(label + ' · 取消后再次导入仍能摆单', await hasPreview(p));
    await ctx.close();
  }

  console.log('\n[六] 逐卷可勾：取消哪卷就不导哪卷');
  {
    const { ctx, p, errs } = await scene(browser);
    await send(p, [GBK(), TXT('好卷.txt', book('蒹葭苍苍，白露为霜。'.repeat(20)))]);
    ok('F1 两行都在', (await rows(p)).length === 2);
    ok('F2 默认都勾上', (await rows(p)).every((r) => r.on));
    ok('F3 可疑标记只落在可疑行', (await rows(p)).filter((r) => r.warn).length === 1);
    ok('F4 按钮写「导入选中的 2 卷」', (await goBtn(p)).text === '导入选中的 2 卷');
    await p.click('#importPreview [data-action="import-preview-toggle"][data-idx="0"]');
    const rs2 = await rows(p);
    ok('F5 取消第 0 卷后按钮改口', (await goBtn(p)).text === '导入选中的 1 卷');
    ok('F6 那行标记成 is-off 且未勾', !rs2[0].on);
    ok('F7 焦点还在刚点的那枚勾', await p.evaluate(() => {
      const a = document.activeElement;
      return !!a && a.dataset.action === 'import-preview-toggle' && a.dataset.idx === '0';
    }));
    await p.click('#importPreview [data-action="import-preview-toggle"][data-idx="1"]');
    ok('F8 全取消后按钮禁用', (await goBtn(p)).disabled === true);
    ok('F9 按钮写「导入选中的 0 卷」', (await goBtn(p)).text === '导入选中的 0 卷');
    await p.click('#importPreview [data-action="import-preview-toggle"][data-idx="1"]');
    await p.click('#importPreview [data-action="import-preview-go"]');
    await p.waitForTimeout(1100);
    const st = await stateOf(p);
    ok('F10 只导入选中的那一卷', (st.localBooks || []).length === 1, JSON.stringify(st.localBooks));
    ok('F11 被取消的卷不在藏卷里', !(st.localBooks || []).some((b) => b.title === '旧卷'));
    ok('F12 选中的卷确实进来了', (st.localBooks || []).some((b) => b.title === '好卷'));
    ok('F13 卷单已收、没留回执', !await hasPreview(p) && !await hasReport(p));
    ok('F14 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[七] 与 v216 回执不打架：卷单在前，回执只交代剩下的损失');
  {
    const { ctx, p, errs } = await scene(browser);
    await spyParse(p);
    await send(p, [GBK(), TXT('空白.txt', Buffer.alloc(0))]);
    ok('G1 先摆卷单', await hasPreview(p));
    ok('G2 这时不摆回执', !await hasReport(p));
    ok('G3 0 字节那卷不进卷单（回执会点名）', (await rows(p)).length === 1);
    await p.click('#importPreview [data-action="import-preview-go"]');
    await p.waitForTimeout(1200);
    ok('G4 卷单收起', !await hasPreview(p));
    ok('G5 回执照旧摆出来', await hasReport(p));
    const rt = await p.evaluate(() => {
      const r = document.getElementById('importReport');
      return r ? r.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    ok('G6 回执点名 0 字节文件', rt.indexOf('《空白.txt》') >= 0 && rt.indexOf('0 字节') >= 0, rt.slice(0, 300));
    ok('G7 可疑那卷也真的导进来了', (await stateOf(p)).localBooks.length === 1);
    ok('G8 解析只做一次，不重复解码', await parseN(p) === 1, String(await parseN(p)));
    ok('G9 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[八] 版式：360 窄屏 / 夜墨');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360, height: 780 });
    await send(p, [GBK(), TXT('好卷.txt', book('桃之夭夭，灼灼其华。'.repeat(20)))]);
    const box = await p.evaluate(() => {
      const c = document.querySelector('#importPreview .sh-card');
      const r = c.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        w: innerWidth, h: innerHeight, sw: c.scrollWidth, cw: c.clientWidth };
    });
    ok('H1 卡片完整在屏内', box.top >= -1 && box.bottom <= box.h + 1
      && box.left >= -1 && box.right <= box.w + 1, JSON.stringify(box));
    ok('H2 卡片内不横向溢出', box.sw <= box.cw + 1, JSON.stringify(box));
    const fl = await p.evaluate(() => {
      const r = document.querySelector('#importPreview .ip-row');
      return { rowW: r.clientWidth, flagTop: r.querySelector('.ip-flags').getBoundingClientRect().top,
        mainBottom: r.querySelector('.ip-main').getBoundingClientRect().bottom };
    });
    ok('H3 360 下可疑原因折到整行', fl.flagTop >= fl.mainBottom - 2, JSON.stringify(fl));
    ok('H4 底部两枚按钮都在', await p.locator('#importPreview .bk-acts .btn').count() === 2);
    ok('H5 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, { night: true });
    await send(p, [GBK()]);
    ok('H6 夜墨下照样摆卷单', await hasPreview(p));
    const c = await p.evaluate(() => {
      const card = document.querySelector('#importPreview .sh-card');
      const f = document.querySelector('#importPreview .ip-flags i');
      const em = document.querySelector('#importPreview .bk-title em');
      return { bg: getComputedStyle(card).backgroundColor,
        flag: getComputedStyle(f).color, em: getComputedStyle(em).color };
    });
    ok('H7 夜墨下卡片有底色', /rgb|color\(/.test(c.bg), JSON.stringify(c));
    ok('H8 夜墨下朱砂原因有具体颜色', /rgb|color\(/.test(c.flag), JSON.stringify(c));
    ok('H9 夜墨下青竹小签有具体颜色', /rgb|color\(/.test(c.em), JSON.stringify(c));
    ok('H10 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n合计：' + pass + ' 通过，' + fail + ' 失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
