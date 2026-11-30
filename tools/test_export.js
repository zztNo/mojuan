/* 墨卷 · 整卷 EPUB 导出（下载链路回归）
   存在的意义：downloadBlob 曾经有两份参数相反的定义，后一份把前一份覆盖掉，
   导致这里点「整卷 EPUB」直接抛 TypeError（createObjectURL 收到字符串），
   导出悄无声息地失败。这条用例专门守住「点下去真能拿到 .epub」。 */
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
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  await p.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing'],
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      progress: { shijing: { ch: 1, pct: 0.1, updated: 1 } }
    }));
  });

  await p.goto(FILE + '#/reader/shijing/1', { waitUntil: 'load' });
  await p.waitForSelector('[data-action="reader-settings"]');
  await p.click('[data-action="reader-settings"]');
  const btn = await p.waitForSelector('[data-action="export-epub-book"]', { timeout: 8000 });
  ok('E0 阅读设置里有「整卷 EPUB」入口', !!btn, '');

  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 90000 }).catch(() => null),
    btn.click()
  ]);
  ok('E1 点下去真的开始下载', !!dl, 'no download event');
  ok('E2 文件名是「诗经.epub」', !!dl && dl.suggestedFilename() === '诗经.epub',
    dl ? dl.suggestedFilename() : '—');

  /* 下载的文件得有内容（mimetype 必须是第一条 store 条目，zip 头为 PK\x03\x04） */
  let size = 0, head = '';
  if (dl) {
    const fs = require('fs');
    const tmp = path.join(__dirname, '..', '.tmp', 'epub_probe.epub');
    await dl.saveAs(tmp);
    const buf = fs.readFileSync(tmp);
    size = buf.length;
    head = buf.slice(0, 4).toString('hex');
    fs.unlinkSync(tmp);
  }
  ok('E3 文件不是空的（> 100KB）', size > 100000, size + ' B');
  ok('E4 开头是 ZIP 本地文件头 PK\\x03\\x04', head === '504b0304', head);

  await p.waitForTimeout(600);
  const noThrow = errs.filter((t) => /createObjectURL|Blob|download/i.test(t));
  ok('E5 下载过程没有抛错', noThrow.length === 0, noThrow.slice(0, 2).join(' | '));

  console.log('\n导出专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  if (fail) process.exit(1);
})().catch((e) => { console.error('测试异常：', e.message); process.exit(1); });
