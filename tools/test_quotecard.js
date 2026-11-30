/* 墨卷 · 书摘卡
   覆盖：划词工具条入口、笔记列表入口、画布尺寸与纸色、朱印、换纸色、保存 PNG、Esc 关闭。 */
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

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });

  await p.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing'], settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      progress: { shijing: { ch: 1, pct: 0.1, updated: 1 } },
      annotations: { shijing: [{ ch: 1, pi: 0, text: '关关雎鸠，在河之洲。', note: '起兴', color: 'red', time: 1 }] }
    }));
  });
  await p.goto(FILE + '#/reader/shijing/1', { waitUntil: 'load' });
  await p.waitForSelector('.hl-para, #readerBody p', { timeout: 8000 });

  console.log('\n[一] 划词入口');
  /* 选中正文第一段前 12 个字（programmatic selection 会触发 selectionchange） */
  const picked = await p.evaluate(() => {
    const para = document.querySelector('.hl-para') || document.querySelector('#readerBody p');
    if (!para) return '';
    /* 段落里可能先是个 <mark> 之类，取「第一个够长的文本节点」来选 */
    let node = null;
    const walk = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
    let cur = walk.nextNode();
    while (cur) { if ((cur.textContent || '').trim().length >= 6) { node = cur; break; } cur = walk.nextNode(); }
    if (!node) return '';
    const r = document.createRange();
    const len = Math.min(12, node.textContent.length);
    r.setStart(node, 0); r.setEnd(node, len);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    return String(sel).trim();
  });
  await p.waitForTimeout(120);
  /* 工具条是挂在 pointerup 上的（手指抬起才弹），这里补一次抬起事件 */
  await p.evaluate(() => { document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); });
  await p.waitForTimeout(200);
  ok('Q0 选中正文后浮出工具条并带「书摘」', picked.length > 0
    && await p.evaluate(() => !document.querySelector('#hlPop').hidden
      && !!document.querySelector('[data-action="hl-quote"]')), 'picked=' + picked);

  await p.click('[data-action="hl-quote"]');
  await p.waitForSelector('#quoteCard', { timeout: 4000 });
  await p.waitForTimeout(200);

  const card = await p.evaluate(() => {
    const cv = document.querySelector('#quoteCanvas');
    if (!cv) return null;
    const g = cv.getContext('2d');
    const corner = Array.from(g.getImageData(6, 6, 1, 1).data).slice(0, 3);
    /* 整幅扫一遍找朱印：朱砂色在图上只此一处，落款位置随文字长度浮动 */
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let seal = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - 168) < 8 && Math.abs(d[i + 1] - 56) < 10 && Math.abs(d[i + 2] - 44) < 10) seal++;
    }
    return { w: cv.width, h: cv.height, corner, seal, title: (document.querySelector('.qc-card .sh-head b') || {}).textContent };
  });
  ok('Q1 弹出书摘卡，画布宽 1080', !!card && card.w === 1080, JSON.stringify(card && { w: card.w, h: card.h }));
  ok('Q2 长图高度随文字走（≥820）', card.h >= 820, 'h=' + (card && card.h));
  ok('Q3 默认是浅纸色（宣纸 #f4ecdd）', card.corner[0] === 244 && card.corner[1] === 236 && card.corner[2] === 221,
    JSON.stringify(card.corner));
  ok('Q4 落款处画了朱印', card.seal > 1500, 'sealPixels=' + (card && card.seal));
  ok('Q5 卡头写「书 摘」', /书\s*摘/.test(String(card.title)), String(card.title));

  console.log('\n[二] 换纸色 / 保存');
  await p.click('[data-action="quote-theme"]');
  await p.waitForTimeout(200);
  const night = await p.evaluate(() => {
    const cv = document.querySelector('#quoteCanvas');
    return Array.from(cv.getContext('2d').getImageData(6, 6, 1, 1).data).slice(0, 3);
  });
  ok('Q6 换纸色后转成夜墨底（25,23,22）', night[0] === 25 && night[1] === 23 && night[2] === 22, JSON.stringify(night));

  await p.click('[data-action="quote-theme"]');
  await p.waitForTimeout(150);
  const back = await p.evaluate(() => {
    const cv = document.querySelector('#quoteCanvas');
    return Array.from(cv.getContext('2d').getImageData(6, 6, 1, 1).data).slice(0, 3);
  });
  ok('Q7 再点一次回到白纸', back[0] === 244, JSON.stringify(back));

  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 8000 }).catch(() => null),
    p.click('[data-action="quote-save"]')
  ]);
  ok('Q8 点保存能下载 PNG', !!dl && /\.png$/.test(dl.suggestedFilename()),
    dl ? dl.suggestedFilename() : 'no download');
  ok('Q9 文件名带书名与章节', !!dl && /墨卷书摘/.test(dl.suggestedFilename()) && /诗经/.test(dl.suggestedFilename()),
    dl ? dl.suggestedFilename() : '');

  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  ok('Q10 Esc 关闭书摘卡', await p.evaluate(() => !document.querySelector('#quoteCard')));

  console.log('\n[三] 笔记列表入口');
  await p.evaluate(() => { try { window.getSelection().removeAllRanges(); } catch (e) { /* 忽略 */ } });
  await p.click('[data-action="reader-catalog"]');
  await p.waitForSelector('#catalogList li');
  await p.click('[data-action="open-panel"][data-val="annotation"]');
  await p.waitForSelector('.ann-list .ann-item');
  const hasBtn = await p.evaluate(() => !!document.querySelector('.ann-item [data-action="ann-quote"]'));
  ok('Q11 每条笔记都带「书摘」按钮', hasBtn);
  await p.click('.ann-item [data-action="ann-quote"]');
  await p.waitForSelector('#quoteCard', { timeout: 4000 });
  await p.waitForTimeout(200);
  const fromNote = await p.evaluate(() => ({
    open: !!document.querySelector('#quoteCard'),
    w: document.querySelector('#quoteCanvas').width
  }));
  ok('Q12 从笔记点书摘也能出图', fromNote.open && fromNote.w === 1080, JSON.stringify(fromNote));

  ok('Q13 全程无脚本错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log(`\n书摘卡专项：${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
