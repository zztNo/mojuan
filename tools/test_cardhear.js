/* 墨卷 · 卷卡上「听过 X」这一行
   覆盖：网格卡 / 列表行 / 书肆卡三处露出按卷听时、不足一分钟与无账不摆、
   不依赖 listenPos、读红听青、与「已读 X%」及「读竟」并存、脏账清洗、
   老备份、360 窄屏、夜墨对比。
   本轮是纯展示：不真开听，账直接 seed 进 listenBooks。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

/* 注册一个同步在线源：卡片只用到目录与封面，正文给几段占位即可。
   函数体一律字面量，list 由 evaluate 的第二个参数传进来 */
function seedSource(list) {
  window.MJ.sources.register({
    id: 'wn:ch', name: '卡上听时测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => list.map((id, i) => ({
      id, sourceId: 'wn:ch', title: id.toUpperCase() + '卷', category: '试类甲',
      author: '试者' + (i + 1), online: true, seal: id.charAt(0).toUpperCase(),
      chars: i === 0 ? 99999999 : 1000, words: i === 0 ? '120 万' : '1 万',
      c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#4a3b2f', '#2f4f46'][i % 5],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#2a211a', '#1b2f2a'][i % 5],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => ['第' + no + '章的头一段，风过竹林叶响成一片。', '第二段的话，灯还亮着。'],
    getChapterNotes: () => []
  });
}

function seed(a) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = a || {};
  const base = {
    v: 5, shelf: o.shelf || [], lastRead: '', progress: o.progress || {},
    listenPos: o.listenPos || {}, finished: o.finished || {},
    viewMode: o.viewMode || 'grid', density: o.density || 'cozy',
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: o.paper || 'xuan', fs: 19, lh: 2, rate: 1 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}
  };
  /* 老备份没有这两个字段：不写进 base 才算真的「没有」 */
  if ('listenSeconds' in o) base.listenSeconds = o.listenSeconds;
  if ('listenLog' in o) base.listenLog = o.listenLog;
  if ('listenBooks' in o) base.listenBooks = o.listenBooks;
  localStorage.setItem('mojuan.state.v1', JSON.stringify(base));
}

/* 色相：color-mix() 的计算值是 color(srgb r g b / a)，分量 0–1 */
function hueOf(c) {
  const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(c || '');
  const s = /^color\(srgb ([\d.eE+-]+) ([\d.eE+-]+) ([\d.eE+-]+)/.exec(c || '');
  const hex = /^#([\da-f]{6})$/i.exec(c || '');
  let r, g, b;
  if (m) { r = +m[1]; g = +m[2]; b = +m[3]; }
  else if (s) { r = +s[1] * 255; g = +s[2] * 255; b = +s[3] * 255; }
  else if (hex) { r = parseInt(hex[1].slice(0, 2), 16); g = parseInt(hex[1].slice(2, 4), 16); b = parseInt(hex[1].slice(4, 6), 16); }
  else return -1;
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.02) return -1;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
const isJade = (h) => h >= 60 && h <= 215;
const isRed = (h) => h >= 0 && h <= 45;

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 980 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, arg.seed);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForTimeout(260);
  await p.evaluate(seedSource, arg.list);
  await p.evaluate((h) => { location.hash = h; }, arg.hash || '#/shelf');
  await p.waitForTimeout(780);
  return p;
};

/* 网格卡：按 data-id 抓每张卡的文案与样式 */
const readCards = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.book-card')).map((el) => {
  const hear = el.querySelector('.book-hear');
  const prog = el.querySelector('.book-progress');
  const stamp = el.querySelector('.listen-stamp');
  return {
    id: el.getAttribute('data-id'),
    act: el.getAttribute('data-action'),
    hear: hear ? hear.textContent.replace(/\s+/g, ' ').trim() : '',
    hearColor: hear ? getComputedStyle(hear).color : '',
    hearSW: hear ? hear.scrollWidth : -1,
    hearCW: hear ? hear.clientWidth : -1,
    prog: prog ? prog.textContent.replace(/\s+/g, ' ').trim() : '',
    progColor: prog ? getComputedStyle(prog).color : '',
    stampTitle: stamp ? stamp.getAttribute('title') : '',
    fin: !!el.querySelector('.finish-stamp'),
    inner: Array.from(el.children).map((c) => c.className).filter(Boolean).join('|')
  };
}));

const readRows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.book-row')).map((el) => {
  const tag = el.querySelector('.tag.tag-hear');
  return {
    id: el.getAttribute('data-id'),
    tag: tag ? tag.textContent.replace(/\s+/g, ' ').trim() : '',
    tagBorder: tag ? getComputedStyle(tag).borderTopColor : '',
    done: !!el.querySelector('.tag-done')
  };
}));

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const LIST = ['s1', 's2', 's3', 's4', 's5'];
  /* s1 听了 2 小时 15 分且留了听位；s2 只有 40 秒；s3 恰好 60 秒；
     s4 听了 45 分钟但没留听位；s5 一分没听。 */
  const BASE = {
    list: LIST,
    seed: {
      shelf: LIST, listenSeconds: 13500,
      listenBooks: { s1: 8100, s2: 40, s3: 60, s4: 2700 },
      listenPos: { s1: { ch: 3, sentIndex: 2, charIndex: 120, updated: Date.now() - 60000 } },
      progress: { s1: { ch: 3, pct: 0.4 } }
    }
  };

  console.log('\n[一] 书架网格：五卷里三卷露出听时');
  {
    const p = await newPage(browser, BASE, errs);
    const cards = await readCards(p);
    const by = (id) => cards.find((c) => c.id === id) || {};
    ok('A0 五张卡都在', cards.length === 5, JSON.stringify(cards.map((c) => c.id)));
    ok('A1 s1 写「听过 2 小时 15 分」', by('s1').hear === '听过 2 小时 15 分', by('s1').hear);
    ok('A2 s2 只有 40 秒，不摆这一行', by('s2').hear === '', by('s2').hear);
    ok('A3 s3 恰好 60 秒，写「听过 1 分钟」', by('s3').hear === '听过 1 分钟', by('s3').hear);
    ok('A4 s4 写「听过 45 分钟」', by('s4').hear === '听过 45 分钟', by('s4').hear);
    ok('A5 s5 一分没听，不摆', by('s5').hear === '', by('s5').hear);
    ok('A6 全页恰好三行「听过」', cards.filter((c) => c.hear).length === 3,
      JSON.stringify(cards.filter((c) => c.hear).map((c) => c.id)));
    ok('A7 s4 没有听位也照样摆（只看按卷账，不依赖 listenPos）',
      by('s4').hear !== '' && !by('s4').stampTitle, by('s4').hear + ' / ' + by('s4').stampTitle);
    ok('A8 s1 的「听」印 title 说的是同一笔账',
      /本卷听了 2 小时 15 分/.test(by('s1').stampTitle), by('s1').stampTitle);
    ok('A9 听时那行是青竹，不是朱砂', isJade(hueOf(by('s1').hearColor)), by('s1').hearColor);
    ok('A10 又读又听的 s1：朱砂「已读」与青竹「听过」两行都在',
      /已读/.test(by('s1').prog) && isRed(hueOf(by('s1').progColor)) && !!by('s1').hear,
      by('s1').prog + ' / ' + by('s1').progColor + ' / ' + by('s1').hear);
    ok('A11 新行排在「已读」之后，没插进封面里',
      by('s1').inner.indexOf('book-progress') < by('s1').inner.indexOf('book-hear'), by('s1').inner);
    ok('A12 新行自己不抢点击（卡片仍是 shelf-read 入口）',
      by('s1').act === 'shelf-read', by('s1').act);
    await p.context().close();
  }

  console.log('\n[二] 书肆卡片：账跟着卷走，换个页面不藏起来');
  {
    const p = await newPage(browser, Object.assign({}, BASE, { hash: '#/store' }), errs);
    const cards = await readCards(p);
    const s1 = cards.filter((c) => c.id === 's1');
    const s5 = cards.filter((c) => c.id === 's5');
    ok('B1 「诸卷总览」里 s1 的卡片也写「听过 2 小时 15 分」',
      s1.length > 0 && s1.every((c) => c.hear === '听过 2 小时 15 分'),
      JSON.stringify(s1.map((c) => c.hear)));
    ok('B2 书肆里没听过的 s5 不摆', s5.length > 0 && s5.every((c) => c.hear === ''),
      JSON.stringify(s5.map((c) => c.hear)));
    ok('B3 书肆卡片数量与账无关（不因为多一行就少摆卡）', cards.length >= 5, cards.length);
    const rows = await readRows(p);
    ok('B4 书肆「卷帙长短」的列表行里也有青竹签（同一份账、同一个 bookRow）',
      rows.length > 0 && rows.some((r) => r.id === 's1' && r.tag === '听过 2 小时 15 分'),
      JSON.stringify(rows.map((r) => [r.id, r.tag])));
    await p.context().close();
  }
  {
    /* 卷被移出藏卷后账还在：书肆里再遇见它，仍该认得「这卷听过」 */
    const off = {
      list: LIST, hash: '#/store',
      seed: { shelf: [], listenSeconds: 8100, listenBooks: { s1: 8100 }, listenPos: {} }
    };
    const p = await newPage(browser, off, errs);
    const cards = await readCards(p);
    const s1 = cards.filter((c) => c.id === 's1');
    ok('B5 移出藏卷后，书肆「诸卷总览」里仍写「听过 2 小时 15 分」',
      s1.length > 0 && s1.every((c) => c.hear === '听过 2 小时 15 分'),
      JSON.stringify(s1.map((c) => c.hear)));
    ok('B6 不在架上、又没有听位，也不会冒出「听」印来抢位置',
      s1.every((c) => c.stampTitle === ''), JSON.stringify(s1.map((c) => c.stampTitle)));
    await p.context().close();
  }

  console.log('\n[三] 列表视图：切过去不凭空消失');
  {
    const cfg = Object.assign({}, BASE, { seed: Object.assign({}, BASE.seed, { viewMode: 'list' }) });
    const p = await newPage(browser, cfg, errs);
    const rows = await readRows(p);
    const by = (id) => rows.find((r) => r.id === id) || {};
    ok('C1 列表里五卷都在', rows.length === 5, JSON.stringify(rows.map((r) => r.id)));
    ok('C2 s1 的签写「听过 2 小时 15 分」', by('s1').tag === '听过 2 小时 15 分', by('s1').tag);
    ok('C3 s4 没听位也照样有签', by('s4').tag === '听过 45 分钟', by('s4').tag);
    ok('C4 s2 的 40 秒与 s5 的空账都不摆', by('s2').tag === '' && by('s5').tag === '',
      by('s2').tag + ' / ' + by('s5').tag);
    ok('C5 全页恰好三枚青竹签', rows.filter((r) => r.tag).length === 3,
      JSON.stringify(rows.filter((r) => r.tag).map((r) => r.id)));
    ok('C6 签的边框是青竹', isJade(hueOf(by('s1').tagBorder)), by('s1').tagBorder);
    ok('C7 网格一行、列表一签，两处说的都是同一句', by('s1').tag === '听过 2 小时 15 分', by('s1').tag);
    await p.context().close();
  }

  console.log('\n[四] 与「读竟」并存：读完了也照说听过多久');
  {
    const cfg = Object.assign({}, BASE, {
      seed: Object.assign({}, BASE.seed, {
        finished: { s1: { at: Date.now() - 86400000 } },
        viewMode: 'list'
      })
    });
    const p = await newPage(browser, cfg, errs);
    const rows = await readRows(p);
    const s1 = rows.find((r) => r.id === 's1') || {};
    ok('D1 s1 已读完，仍有「读竟」签', !!s1.done, JSON.stringify(s1));
    ok('D2 读完的卷那笔听时也没被吞掉', s1.tag === '听过 2 小时 15 分', s1.tag);
    const cards = await readCards(p);
    ok('D3 列表视图不误摆网格行', cards.length === 0, cards.length);
    await p.context().close();
  }

  console.log('\n[五] 脏账与老备份：不冒出「听过 NaN 分钟」');
  {
    const dirty = {
      list: LIST, hash: '#/shelf',
      seed: {
        shelf: LIST, listenSeconds: 8100,
        listenBooks: { s1: -100, s2: 'abc', s3: null, s4: '2700', s5: 'Infinity',
          undefined: 9999, null: 8888, '': 7777 },
        listenPos: {}
      }
    };
    const p = await newPage(browser, dirty, errs);
    const cards = await readCards(p);
    const by = (id) => cards.find((c) => c.id === id) || {};
    ok('E1 负数与非数字全被洗掉', by('s1').hear === '' && by('s2').hear === '' && by('s3').hear === '',
      JSON.stringify([by('s1').hear, by('s2').hear, by('s3').hear]));
    ok('E2 字符串数字按数收下（旧备份常见），写「听过 45 分钟」',
      by('s4').hear === '听过 45 分钟', by('s4').hear);
    ok('E3 非有限数（Infinity）与空键不摆', by('s5').hear === '', by('s5').hear);
    ok('E4 全页只一行「听过」，没冒出 NaN / undefined',
      cards.filter((c) => c.hear).length === 1
        && cards.every((c) => !/NaN|undefined/.test(c.hear)),
      JSON.stringify(cards.map((c) => c.hear)));
    await p.context().close();
  }
  {
    const old = {
      list: LIST, hash: '#/shelf',
      seed: { shelf: LIST, listenPos: { s1: { ch: 2, sentIndex: 1, charIndex: 40, updated: Date.now() } } }
    };
    const p = await newPage(browser, old, errs);
    const cards = await readCards(p);
    ok('E5 老备份没有 listenBooks 字段：一行不摆、页面照开',
      cards.length === 5 && cards.every((c) => c.hear === ''), JSON.stringify(cards.map((c) => c.hear)));
    ok('E6 老备份里那枚「听」印仍在（没被新行挤掉）',
      cards.some((c) => /听到第 2 章/.test(c.stampTitle)), JSON.stringify(cards.map((c) => c.stampTitle)));
    await p.context().close();
  }

  console.log('\n[六] 360 窄屏：一行放不下时省略，不撑破网格');
  {
    const cfg = Object.assign({}, BASE, {
      seed: Object.assign({}, BASE.seed, { density: 'compact', listenBooks: { s1: 11700 } })
    });
    const p = await newPage(browser, cfg, errs, 360);
    const r = await p.evaluate(() => {
      const h = document.querySelector('.book-card .book-hear');
      const card = h ? h.closest('.book-card') : null;
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hear: h ? h.textContent.replace(/\s+/g, ' ').trim() : '',
        sw: h ? h.scrollWidth : -1, cw: h ? h.clientWidth : -1,
        cardW: card ? Math.round(card.getBoundingClientRect().width) : -1,
        right: h ? Math.round(h.getBoundingClientRect().right) : -1
      };
    });
    ok('F1 长一点的「3 小时 15 分」也写得下', r.hear === '听过 3 小时 15 分', r.hear);
    ok('F2 整页没有横向溢出', r.overflow <= 0, r.overflow);
    ok('F3 听时那行没超出自己那格', r.sw <= r.cw + 1 && r.right <= 360,
      JSON.stringify(r));
    await p.context().close();
  }
  {
    const cfg = Object.assign({}, BASE, {
      seed: Object.assign({}, BASE.seed, { viewMode: 'list' })
    });
    const p = await newPage(browser, cfg, errs, 360);
    const r = await p.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tags: Array.from(document.querySelectorAll('.tag.tag-hear')).map((t) => t.textContent.trim())
    }));
    ok('F4 360 列表视图里三枚青竹签都在，且没有横向溢出',
      r.overflow <= 0 && r.tags.length === 3, JSON.stringify(r));
    await p.context().close();
  }

  console.log('\n[七] 夜墨：青竹仍认得出，不跟朱砂混');
  {
    const cfg = Object.assign({}, BASE, {
      seed: Object.assign({}, BASE.seed, { theme: 'night', paper: 'night' })
    });
    const p = await newPage(browser, cfg, errs);
    const r = await p.evaluate(() => {
      const h = document.querySelector('.book-card .book-hear');
      const pr = document.querySelector('.book-card .book-progress');
      return {
        theme: document.body.dataset.theme,
        jadeVar: getComputedStyle(document.body).getPropertyValue('--jade').trim(),
        hear: h ? getComputedStyle(h).color : '',
        prog: pr ? getComputedStyle(pr).color : '',
        bar: h ? getComputedStyle(h, '::before').backgroundColor : ''
      };
    });
    /* data-paper 是设在阅读器上的（管正文纸张），书架卡片只认 body 的 data-theme。
       夜墨是否真生效，看 --jade 有没有换成浅青 */
    ok('G0 夜墨确实生效（--jade 换成浅青，不是日间那支深青）',
      r.theme === 'night' && r.jadeVar.toLowerCase() !== '#4c6b5b',
      r.theme + ' / ' + r.jadeVar);
    ok('G1 听时文字仍是青竹', isJade(hueOf(r.hear)), r.hear);
    ok('G2 「已读」仍是朱砂，两笔账颜色分得开',
      isRed(hueOf(r.prog)) && !isJade(hueOf(r.prog)), r.prog);
    ok('G3 那根小竖条也是青竹', isJade(hueOf(r.bar)), r.bar);
    await p.context().close();
  }

  if (errs.length) { console.log('\n页面错误：\n  ' + errs.join('\n  ')); fail += errs.length; }
  console.log('\n通过 ' + pass + ' 条，失败 ' + fail + ' 条');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
