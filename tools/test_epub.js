/* 墨卷 · EPUB 导出专项
   1) 直接调 MJ.epub.build()，把生成的包落到磁盘，按 zip 结构逐项校验；
   2) 走真实 UI：点「EPUB」按钮，拦下载，确认文件名与内容可用。 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const TMP = path.join(ROOT, '.tmp');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* ---- 极简 zip 读取：本项目只写 store，够用 ---- */
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('不是 zip：找不到 EOCD');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('中央目录签名不对 @' + p);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const cmtLen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(off + 26);
    const lExtraLen = buf.readUInt16LE(off + 28);
    const dataStart = off + 30 + lNameLen + lExtraLen;
    const data = buf.slice(dataStart, dataStart + csize);
    entries.push({ name, method, crc, size, csize, off, extraLen: lExtraLen, data });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return entries;
}

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

  /* 一本带特殊字符、封面与两章正文的本地卷 */
  const CH = [
    { title: '第一章 <初入>&"山门"', paras: ['山门在云里，石阶三千级。', '他说：“<script>alert(1)</script>” 只是玩笑。', ''] },
    { title: '第二章 剑来', paras: ['剑光如一线秋水。'.repeat(30)] }
  ];
  const COVER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

  await p.goto(FILE, { waitUntil: 'load' });
  await p.waitForTimeout(600);

  console.log('\n[一] 打包器结构');
  const b64 = await p.evaluate(async ({ chapters, cover }) => {
    const blob = window.MJ.epub.build({
      title: '测试墨卷 & <卷>', author: '无名氏', desc: '一本用来校验的书 <含标签>',
      chapters, cover, modified: new Date('2026-01-02T03:04:05Z')
    });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return { b64: btoa(s), type: blob.type, size: blob.size };
  }, { chapters: CH, cover: COVER });

  const outDir = path.join(TMP, 'epub_out');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'built.epub');
  fs.writeFileSync(outFile, Buffer.from(b64.b64, 'base64'));
  ok('EP0 build() 返回 application/epub+zip', b64.type === 'application/epub+zip', b64.type);

  const buf = fs.readFileSync(outFile);
  const entries = readZip(buf);
  const byName = {};
  entries.forEach((e) => { byName[e.name] = e; });

  ok('EP1 是合法 zip（首条为 mimetype，PK\\x03\\x04）',
    entries.length > 0 && entries[0].name === 'mimetype' && buf.readUInt32LE(0) === 0x04034b50,
    JSON.stringify(entries.map((e) => e.name)));

  const mt = byName['mimetype'];
  ok('EP2 mimetype 内容正确、未压缩、无 extra 字段',
    !!mt && mt.data.toString() === 'application/epub+zip' && mt.method === 0 && mt.extraLen === 0
      && mt.off === 0,
    mt ? JSON.stringify({ d: mt.data.toString(), m: mt.method, x: mt.extraLen, off: mt.off }) : 'missing');

  const need = ['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/style.css',
    'OEBPS/ch1.xhtml', 'OEBPS/ch2.xhtml', 'OEBPS/cover.png', 'OEBPS/cover.xhtml', 'OEBPS/toc.ncx'];
  const missing = need.filter((n) => !byName[n]);
  ok('EP3 必需文件齐全（含封面）', missing.length === 0, '缺: ' + missing.join(', '));

  const badCrc = entries.filter((e) => crc32(e.data) !== e.crc);
  ok('EP4 每个条目的 CRC 与实际数据一致', badCrc.length === 0, badCrc.map((e) => e.name).join(', '));

  const container = byName['META-INF/container.xml'] ? byName['META-INF/container.xml'].data.toString() : '';
  ok('EP5 container.xml 指向 OEBPS/content.opf',
    /full-path="OEBPS\/content\.opf"/.test(container), container.slice(0, 80));

  const opf = byName['OEBPS/content.opf'] ? byName['OEBPS/content.opf'].data.toString() : '';
  ok('EP6 opf 是 EPUB3 且带 modified / identifier / language',
    /version="3\.0"/.test(opf) && /dcterms:modified\">2026-01-02T03:04:05Z</.test(opf)
      && /<dc:identifier id="bookid">/.test(opf) && /<dc:language>zh-CN<\/dc:language>/.test(opf));
  ok('EP7 opf 里书名与描述已转义（无裸标签）',
    opf.indexOf('测试墨卷 &amp; &lt;卷&gt;') > 0 && opf.indexOf('一本用来校验的书 &lt;含标签&gt;') > 0
      && opf.indexOf('<dc:title>测试墨卷 & <') < 0, opf.slice(opf.indexOf('<dc:title>'), opf.indexOf('<dc:title>') + 60));
  /* 7 个 item（封面图 / 封面页 / 2 章 / nav / ncx / css），3 个进 spine（封面页 + 2 章） */
  ok('EP8 spine 含封面页与 2 章，manifest 全部有 id',
    (opf.match(/<itemref /g) || []).length === 3
      && (opf.match(/<item /g) || []).length === (opf.match(/<itemref /g) || []).length + 4
      && /<spine toc="ncx">/.test(opf),
    'item=' + (opf.match(/<item /g) || []).length + ' itemref=' + (opf.match(/<itemref /g) || []).length);

  const ch1 = byName['OEBPS/ch1.xhtml'] ? byName['OEBPS/ch1.xhtml'].data.toString() : '';
  ok('EP9 章名与正文里的尖括号被转义，脚本不会被执行',
    /&lt;初入&gt;&amp;&quot;山门&quot;/.test(ch1) && ch1.indexOf('<script>') < 0
      && /&lt;script&gt;alert\(1\)/.test(ch1), ch1.slice(0, 200));
  ok('EP10 空段落不产生空 <p>', (ch1.match(/<p>/g) || []).length === 2,
    String((ch1.match(/<p>/g) || []).length));

  const nav = byName['OEBPS/nav.xhtml'] ? byName['OEBPS/nav.xhtml'].data.toString() : '';
  ok('EP11 nav 目录列出全部章节',
    /epub:type="toc"/.test(nav) && nav.indexOf('剑来') > 0 && nav.indexOf('ch2.xhtml') > 0);

  const ncx = byName['OEBPS/toc.ncx'] ? byName['OEBPS/toc.ncx'].data.toString() : '';
  ok('EP11b 附带 EPUB2 的 toc.ncx，目录项与章数一致',
    /<navMap>/.test(ncx) && (ncx.match(/<navPoint /g) || []).length === 2
      && ncx.indexOf('ch2.xhtml') > 0 && /dtb:uid/.test(ncx),
    String((ncx.match(/<navPoint /g) || []).length));

  console.log('\n[二] 真实界面导出');
  /* state 必须用 addInitScript 在页面脚本之前写入：否则 pagehide 时的
     flushSave() 会把内存里的旧 state 写回去，刚塞的数据当场消失。 */
  const bid = 'local-epub-test';
  await p.addInitScript(({ id, chapters }) => {
    if (sessionStorage.getItem('__epubSeed')) return;
    sessionStorage.setItem('__epubSeed', '1');
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
    st.v = st.v || 5;
    st.localBooks = (st.localBooks || []).filter((b) => b.id !== id);
    st.localBooks.unshift({
      id, local: true, title: '导出:测试/卷', author: '某人', desc: '描述', kind: 'text',
      words: '120字', category: '本地', tags: ['本地导入'], chapters: chapters.map((c) => c.title),
      seal: '导', color: '#222', color2: '#555', motif: 'm1', addedAt: 1
    });
    st.shelf = st.shelf || []; if (!st.shelf.includes(id)) st.shelf.unshift(id);
    st.progress = st.progress || {}; st.progress[id] = { ch: 1, pct: 0, updated: 1 };
    localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
  }, { id: bid, chapters: CH });

  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.reload({ waitUntil: 'load' });
  await p.waitForTimeout(800);
  /* 正文进 IndexedDB（不会被 pagehide 覆盖） */
  await p.evaluate(async ({ id, chapters }) => {
    await new Promise((res, rej) => {
      const rq = indexedDB.open('mojuan-lib', 1);
      rq.onupgradeneeded = () => { const db = rq.result; if (!db.objectStoreNames.contains('books')) db.createObjectStore('books'); };
      rq.onsuccess = () => {
        const db = rq.result;
        const tx = db.transaction('books', 'readwrite');
        tx.objectStore('books').put({ id, chapters }, id);
        tx.oncomplete = () => { db.close(); res(); };
        tx.onerror = () => rej(tx.error);
      };
      rq.onerror = () => rej(rq.error);
    });
  }, { id: bid, chapters: CH });

  const btn = await p.evaluate(() => {
    const b = document.querySelector('[data-action="export-epub"]');
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    return { text: b.textContent.trim(), id: b.dataset.id };
  });
  ok('EP12 本地卷行出现「EPUB」按钮', !!btn && /EPUB/.test(btn.text), JSON.stringify(btn));

  const dl = p.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await p.evaluate(() => { const el = document.querySelector('[data-action="export-epub"]'); if (el) el.click(); });
  const download = await dl;
  let saved = '';
  if (download) {
    saved = path.join(outDir, 'ui.epub');
    await download.saveAs(saved);
  }
  ok('EP13 点击后真的下载了 .epub 文件', !!download && /\.epub$/.test(download.suggestedFilename()),
    download ? download.suggestedFilename() : 'no download');

  /* 标题里的 : / 空格非法字符应被替换成 _ */
  ok('EP14 文件名去掉了系统非法字符',
    !!download && download.suggestedFilename() === '导出_测试_卷.epub',
    download ? download.suggestedFilename() : 'n/a');

  if (saved && fs.existsSync(saved)) {
    const uiEntries = readZip(fs.readFileSync(saved));
    const names = uiEntries.map((e) => e.name);
    ok('EP15 界面导出的包结构与直接调用一致',
      names[0] === 'mimetype' && names.includes('OEBPS/ch2.xhtml') && names.includes('OEBPS/content.opf'),
      names.join(','));
    const uiBody = uiEntries.find((e) => e.name === 'OEBPS/ch1.xhtml');
    ok('EP16 导出内容包含真实正文', !!uiBody && uiBody.data.toString().indexOf('山门在云里') > 0);
  } else {
    ok('EP15 界面导出的包结构与直接调用一致', false, '文件没落地');
    ok('EP16 导出内容包含真实正文', false, '文件没落地');
  }

  console.log('\n[三] 阅读页导出整卷（内置经典）');
  await p.goto(FILE + '#/reader/shijing/1', { waitUntil: 'load' });
  await p.waitForTimeout(1400);
  const hasEntry = await p.evaluate(() => {
    const s = document.querySelector('[data-action="reader-settings"]');
    if (s) s.click();
    return !!s;
  });
  await p.waitForTimeout(500);
  const entry = await p.evaluate(() => {
    const b = document.querySelector('[data-action="export-epub-book"]');
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    return b.textContent.trim();
  });
  ok('EP18 阅读面板有「整卷 EPUB」入口', hasEntry && !!entry, JSON.stringify({ hasEntry, entry }));

  const dl2 = p.waitForEvent('download', { timeout: 20000 }).catch(() => null);
  await p.evaluate(() => { const b = document.querySelector('[data-action="export-epub-book"]'); if (b) b.click(); });
  const d2 = await dl2;
  let saved2 = '';
  if (d2) { saved2 = path.join(outDir, 'builtin.epub'); await d2.saveAs(saved2); }
  ok('EP19 内置经典也能导出成 EPUB 并带书名', !!d2 && /诗经|shijing/.test(d2.suggestedFilename()),
    d2 ? d2.suggestedFilename() : 'no download');

  if (saved2 && fs.existsSync(saved2)) {
    const es = readZip(fs.readFileSync(saved2));
    const chs = es.filter((e) => /^OEBPS\/ch\d+\.xhtml$/.test(e.name));
    const first = chs[0] ? chs[0].data.toString() : '';
    ok('EP20 导出的内置卷有多章且有正文',
      chs.length >= 5 && first.indexOf('<p>') > 0 && first.length > 300,
      '章数=' + chs.length + ' 首章长度=' + first.length);
    const opf2 = (es.find((e) => e.name === 'OEBPS/content.opf') || {}).data;
    ok('EP21 书名与作者写进了元数据',
      !!opf2 && /<dc:title>/.test(opf2.toString()) && /<dc:creator>/.test(opf2.toString()));
  } else {
    ok('EP20 导出的内置卷有多章且有正文', false, '文件没落地');
    ok('EP21 书名与作者写进了元数据', false, '文件没落地');
  }

  ok('EP17 全程无控制台错误', errs.length === 0, errs.join(' | '));

  console.log('\nEPUB 专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
