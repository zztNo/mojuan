/* 墨卷 · 导出 EPUB
   只用浏览器原生能力拼一个 EPUB3：zip 采用「仅存储」（不压缩），
   省掉引入第三方压缩库的几百 KB，也正好满足 EPUB 对 mimetype 的要求
   —— 必须是压缩包第一条、且不压缩、不带 extra field。 */
(function () {
  'use strict';

  /* ---------- CRC32 ---------- */
  let CRC_TABLE = null;
  function crcTable() {
    if (CRC_TABLE) return CRC_TABLE;
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    CRC_TABLE = t;
    return t;
  }
  function crc32(bytes) {
    const t = crcTable();
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  const enc = new TextEncoder();
  function u8(s) { return enc.encode(s); }

  /* ---------- zip（全部 store，无压缩） ---------- */
  function dosTime(d) {
    const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31);
    const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    return { time, date };
  }

  /* files: [{ name, data: Uint8Array }]，name 一律 ASCII，免去 UTF-8 标志位争议 */
  function zipStore(files, when) {
    const dt = dosTime(when || new Date());
    const locals = [];
    const centrals = [];
    let offset = 0;
    files.forEach((f) => {
      const nameBytes = u8(f.name);
      const data = f.data;
      const crc = crc32(data);
      const lh = new Uint8Array(30 + nameBytes.length);
      const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);            /* version needed */
      dv.setUint16(6, 0, true);             /* flags */
      dv.setUint16(8, 0, true);             /* method: store */
      dv.setUint16(10, dt.time, true);
      dv.setUint16(12, dt.date, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);            /* extra len: 必须为 0（mimetype 规范） */
      lh.set(nameBytes, 30);
      locals.push(lh, data);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dt.time, true);
      cv.setUint16(14, dt.date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centrals.push(ch);

      offset += lh.length + data.length;
    });
    const cdSize = centrals.reduce((a, c) => a + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    return new Blob(locals.concat(centrals, [end]), { type: 'application/epub+zip' });
  }

  /* ---------- 文本与图片 ---------- */
  function xml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  }

  /* data URL -> 字节；顺便识别真实格式，别把 png 硬标成 jpg */
  function dataUrlBytes(url) {
    const m = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(String(url || ''));
    if (!m) return null;
    let bin;
    try { bin = atob(m[2]); } catch (e) { return null; }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    const sub = m[1].toLowerCase();
    const ext = sub === 'jpeg' ? 'jpg' : sub === 'svg+xml' ? 'svg' : sub.replace(/[^a-z0-9]/g, '');
    const media = ext === 'jpg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : 'image/' + ext;
    return { bytes: out, ext, media };
  }

  /* 正文段落：去掉控制字符，纯文本一律走 xml() 转义 */
  function parasHtml(paras) {
    return (paras || []).map((p) => {
      const t = String(p).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
      return t ? '<p>' + xml(t) + '</p>' : '';
    }).join('\n');
  }

  const CSS = '@charset "utf-8";\n'
    + 'html { -webkit-text-size-adjust: 100%; }\n'
    + 'body { margin: 0 5%; line-height: 1.75; font-family: serif; }\n'
    + 'h1 { font-size: 1.25em; margin: 1.6em 0 1em; line-height: 1.4; text-align: center; }\n'
    + 'p { margin: 0 0 0.85em; text-indent: 2em; text-align: justify; }\n'
    + '.cover { margin: 0; padding: 0; text-align: center; }\n'
    + '.cover img { max-width: 100%; max-height: 100%; }\n'
    + '.meta { margin-top: 2em; font-size: 0.85em; color: #666; text-align: center; text-indent: 0; }\n';

  /* ---------- 组装 ---------- */
  /* opts: { title, author, desc, chapters:[{title,paras}], cover(dataURL), uuid, modified } */
  function build(opts) {
    const o = opts || {};
    const title = String(o.title || '未命名墨卷');
    const author = String(o.author || '墨卷');
    const chapters = (o.chapters || []).filter((c) => c && (c.paras || []).length);
    if (!chapters.length) throw new Error('没有可以导出的正文');
    const uuid = o.uuid || ('urn:uuid:' + 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : ((r & 3) | 8)).toString(16);
    }));
    const modified = (o.modified instanceof Date ? o.modified : new Date()).toISOString().replace(/\.\d+Z$/, 'Z');

    const files = [];
    /* 规范要求：mimetype 必须是第一条、不压缩、无 extra —— 顺序不能动 */
    files.push({ name: 'mimetype', data: u8('application/epub+zip') });
    files.push({
      name: 'META-INF/container.xml',
      data: u8('<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
        + '  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>\n'
        + '</container>\n')
    });
    files.push({ name: 'OEBPS/style.css', data: u8(CSS) });

    const cover = dataUrlBytes(o.cover);
    if (cover) files.push({ name: 'OEBPS/cover.' + cover.ext, data: cover.bytes });

    const manifest = [];
    const spine = [];
    const navItems = [];
    if (cover) {
      manifest.push('<item id="cover-img" href="cover.' + cover.ext + '" media-type="' + cover.media + '"/>');
      manifest.push('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
      files.push({
        name: 'OEBPS/cover.xhtml',
        data: u8('<?xml version="1.0" encoding="UTF-8"?>\n'
          + '<!DOCTYPE html>\n'
          + '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN">\n'
          + '<head><title>封面</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n'
          + '<body><div class="cover"><img src="cover.' + cover.ext + '" alt="封面"/></div></body></html>\n')
      });
      /* 封面页进 spine，阅读器一打开就是封面 */
      spine.push('<itemref idref="cover" linear="yes"/>');
    }

    chapters.forEach((c, i) => {
      const n = i + 1;
      const href = 'ch' + n + '.xhtml';
      const t = String(c.title || ('第 ' + n + ' 章'));
      manifest.push('<item id="ch' + n + '" href="' + href + '" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="ch' + n + '"/>');
      navItems.push('<li><a href="' + href + '">' + xml(t) + '</a></li>');
      files.push({
        name: 'OEBPS/' + href,
        data: u8('<?xml version="1.0" encoding="UTF-8"?>\n'
          + '<!DOCTYPE html>\n'
          + '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN" xml:lang="zh-CN">\n'
          + '<head><title>' + xml(t) + '</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n'
          + '<body><section epub:type="chapter"><h1>' + xml(t) + '</h1>\n'
          + parasHtml(c.paras) + '\n</section></body></html>\n')
      });
    });

    manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
    manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
    manifest.push('<item id="css" href="style.css" media-type="text/css"/>');

    /* 附一份 EPUB2 的 toc.ncx：EPUB3 只要求 nav.xhtml，但不少老阅读器
       （以及一些「EPUB 转 Kindle」工具）只认 ncx，没有就当没有目录。 */
    const navPoints = chapters.map((c, i) => {
      const n = i + 1;
      return '    <navPoint id="np' + n + '" playOrder="' + n + '">\n'
        + '      <navLabel><text>' + xml(c.title || ('第 ' + n + ' 章')) + '</text></navLabel>\n'
        + '      <content src="ch' + n + '.xhtml"/>\n'
        + '    </navPoint>';
    }).join('\n');
    files.push({
      name: 'OEBPS/toc.ncx',
      data: u8('<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="zh-CN">\n'
        + '  <head>\n'
        + '    <meta name="dtb:uid" content="' + xml(uuid) + '"/>\n'
        + '    <meta name="dtb:depth" content="1"/>\n'
        + '    <meta name="dtb:totalPageCount" content="0"/>\n'
        + '    <meta name="dtb:maxPageNumber" content="0"/>\n'
        + '  </head>\n'
        + '  <docTitle><text>' + xml(title) + '</text></docTitle>\n'
        + '  <navMap>\n' + navPoints + '\n  </navMap>\n'
        + '</ncx>\n')
    });

    files.push({
      name: 'OEBPS/nav.xhtml',
      data: u8('<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<!DOCTYPE html>\n'
        + '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN" xml:lang="zh-CN">\n'
        + '<head><title>目录</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n'
        + '<body><nav epub:type="toc" id="toc"><h1>目录</h1><ol>\n'
        + navItems.join('\n') + '\n</ol></nav></body></html>\n')
    });

    const desc = String(o.desc || '').trim();
    const opf = '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="zh-CN">\n'
      + '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
      + '    <dc:identifier id="bookid">' + xml(uuid) + '</dc:identifier>\n'
      + '    <dc:title>' + xml(title) + '</dc:title>\n'
      + '    <dc:language>zh-CN</dc:language>\n'
      + '    <dc:creator>' + xml(author) + '</dc:creator>\n'
      + (desc ? '    <dc:description>' + xml(desc.slice(0, 2000)) + '</dc:description>\n' : '')
      + '    <meta property="dcterms:modified">' + modified + '</meta>\n'
      + (cover ? '    <meta name="cover" content="cover-img"/>\n' : '')
      + '  </metadata>\n'
      + '  <manifest>\n    ' + manifest.join('\n    ') + '\n  </manifest>\n'
      + '  <spine toc="ncx">\n    ' + spine.join('\n    ') + '\n  </spine>\n'
      + '</package>\n';
    files.push({ name: 'OEBPS/content.opf', data: u8(opf) });

    return zipStore(files, o.modified instanceof Date ? o.modified : new Date());
  }

  window.MJ = window.MJ || {};
  window.MJ.epub = { build, crc32, zipStore };
})();
