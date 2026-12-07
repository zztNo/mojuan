/* 墨卷 · 书肆首页「接着听」行里那句摘录
   覆盖：摘录跟着听位走（停在哪句摘哪句，不退回段头）、短句往后并成一句、
   超长句按逗号切开后从那一小截起、停在章名上从正文第一句起、
   单个字一句的极短段也说得清、正文取不到不写、360 窄屏与夜墨。 */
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

/* 假语音：立刻 onend。没有它 openListen 会判定「浏览器不支持」 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, __spoke: [],
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) {
      S.__spoke.push(u.text); S.speaking = false;
      setTimeout(() => {
        try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ }
        try { u.onend && u.onend(); } catch (e) { /* 忽略 */ }
      }, 60);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 正文：段是句子的数组，拼起来就是这一段的文字。
   第 0 段四句（第三句往后才是听位）、第 1 段三句都很短（要往后并）、
   第 2 段整段一句 99 字（一句话超过 90 字，会被逗号切成小截）、第 3 段没有句号、
   第 4 段有对白（引号本身不念）。 */
const PARAS = [
  ['他把灯搁在案角。', '窗外竹影扫过窗纸。', '屋里只剩纸页翻动的声音。', '他忽然笑了。'],
  ['好。', '他应了一声。', '把灯挑亮。'],
  /* 这一整段只有最后一个句号：一句话 99 字 → 走进「超过 90 字按逗号收短」那一支 */
  ['他在窗下来回踱步，', '把更漏数了一遍又一遍，', '一更天的时候风停了，', '二更天的时候雨又落下来，',
    '三更天的时候竹叶上积了水，', '四更天的时候远处传来鸡叫，', '五更天的时候天边泛白，',
    '这一夜他一直没有合眼，', '他终于把灯吹灭了。'],
  ['这一段没有句号也照样念得出来'],
  ['「走吧。」他说。', '门外的风灌进来。'],
  /* 一句话八十来字、里头一个逗号都没有：不会被切，只能截 */
  ['他从案上抽出一册旧书翻开第一页看见上面密密麻麻写满了批注有朱笔也有墨笔字迹一深一浅像是隔了许多年才写成的一段话他终于明白这是前人留下来的读书记录']
];
const paraText = (pi) => PARAS[pi].join('');
const partsOf = (ch) => ['第' + ch + '章'].concat(PARAS.map((p) => p.join('')));
/* 第 pi 段（正文段，0 起）在整章里的起点：章标题 + 前面各段 + 段间那个换行 */
const paraStart = (ch, pi) => {
  const ps = partsOf(ch);
  let pos = 0;
  for (let j = 0; j <= pi; j += 1) pos += ps[j].length + 1;
  return pos;
};
const sentOff = (pi, si) => PARAS[pi].slice(0, si).join('').length;
const ciAt = (ch, pi, si, extra) => paraStart(ch, pi) + sentOff(pi, si) + (extra || 0);

function seedSource(arg) {
  /* 参数从 Node 侧传进来：page.evaluate 只序列化函数体，
     外面那些 PARAS / 函数到页面里就是未定义 */
  const paras = arg.paras;
  const partsOfIn = (ch) => ['第' + ch + '章'].concat(paras.map((p) => p.join('')));
  window.MJ.sources.register({
    id: 'wn:ss', name: '摘录测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => arg.list.map((id, i) => ({
      id, sourceId: 'wn:ss', title: id.toUpperCase() + '卷', category: '试类甲',
      author: '试者' + (i + 1), online: true, seal: id.charAt(0).toUpperCase(),
      c1: ['#2f4f46', '#4a3b2f', '#3a3a52', '#5a3b2f'][i % 4],
      c2: ['#1b2f2a', '#2a211a', '#22222f', '#33211a'][i % 4],
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    getChapterSync: (id, no) => (id === 'bl' ? null : partsOfIn(no).slice(1)),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || [], lastRead: '', progress: {}, listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

const openStore = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(520);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(780);
};

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg.seed);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, { list: arg.list, paras: PARAS });
  await openStore(p);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const t = Array.from(document.querySelectorAll('.section-title'))
    .find((x) => /^接着/.test(x.textContent || ''));
  const sec = t ? t.closest('.section') : null;
  if (!sec) return { there: false, rows: [] };
  /* 摘录取「听到「…」」里头的字：外头那对引号是版式加的，不属于正文 */
  const cut = (s) => {
    const m = /^听到「([\s\S]*)」$/.exec((s || '').trim());
    return m ? m[1] : '';
  };
  return {
    there: true,
    rows: Array.from(sec.querySelectorAll('.read-on-row')).map((el) => {
      const ex = el.querySelector('.ro-excerpt');
      return {
        id: el.dataset.id,
        act: el.dataset.action,
        val: el.dataset.val || '',
        meta: (el.querySelector('.ro-meta') || {}).textContent || '',
        raw: ex ? ex.textContent : '',
        ex: cut(ex ? ex.textContent : ''),
        title: el.getAttribute('title') || '',
        over: el.scrollWidth - el.clientWidth,
        exOver: ex ? ex.scrollWidth - ex.clientWidth : 0,
        exLines: ex ? Math.round(ex.getBoundingClientRect().height / 16.6) : 0,
        exColor: ex ? getComputedStyle(ex).color : ''
      };
    })
  };
});

/* 相对亮度 → 对比度：夜墨下摘录要看得清 */
const lum = (rgb) => {
  const m = /rgba?\(([\d.]+), ?([\d.]+), ?([\d.]+)/.exec(rgb || '');
  const hex = /^#([\da-f]{6})$/i.exec(rgb || '');
  let r, g, b;
  if (m) { r = +m[1]; g = +m[2]; b = +m[3]; }
  else if (hex) { r = parseInt(hex[1].slice(0, 2), 16); g = parseInt(hex[1].slice(2, 4), 16); b = parseInt(hex[1].slice(4, 6), 16); }
  else return -1;
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = Date.now();
  const MIN = 60000;

  console.log('\n[一] 摘录跟着听位走，不退回段头');
  {
    const p = await newPage(browser, {
      list: ['s1', 's2', 's3'],
      seed: {
        shelf: ['s1', 's2', 's3'],
        listenPos: {
          /* s1：第 1 章第 0 段的第 4 句（「他忽然笑了。」） */
          s1: { ch: 1, sentIndex: 4, charIndex: ciAt(1, 0, 3), updated: now - 10 * MIN },
          /* s2：第 2 章第 1 段的开头（「好。」）——短句要往后并 */
          s2: { ch: 2, sentIndex: 1, charIndex: ciAt(2, 1, 0), updated: now - 20 * MIN },
          /* s3：第 3 章第 2 段那个 99 字长句里，第四小截 */
          s3: { ch: 3, sentIndex: 6, charIndex: ciAt(3, 2, 4), updated: now - 30 * MIN }
        }
      }
    }, errs);
    const a = await snap(p);
    const r1 = a.rows.find((r) => r.id === 's1') || {};
    const r2 = a.rows.find((r) => r.id === 's2') || {};
    const r3 = a.rows.find((r) => r.id === 's3') || {};

    ok('A0 三行都在', a.rows.length === 3, a.rows.map((r) => r.id).join(','));
    ok('A1 停在第四句就摘第四句（不是这一段的开头）', r1.ex === '他忽然笑了。', JSON.stringify(r1.ex));
    ok('A2 段首那一句没有混进来', r1.ex.indexOf('他把灯搁在案角') < 0, JSON.stringify(r1.ex));
    ok('A3 与旧口径（段头 30 字）明显不同：不是以段首开头',
      !/^他把灯搁在案角/.test(r1.ex), JSON.stringify(r1.ex));

    ok('A4 短句往后并到几句，凑成一句说得清的话',
      r2.ex === '好。他应了一声。把灯挑亮。', JSON.stringify(r2.ex));
    ok('A5 并句只往同一段里并（没跨段拖上别的段）',
      r2.ex.indexOf('他把灯搁在案角') < 0, JSON.stringify(r2.ex));

    ok('A6 99 字的长句按逗号切开后，从听位那一小截起',
      /^三更天的时候竹叶上积了水，/.test(r3.ex), JSON.stringify(r3.ex));
    ok('A7 长句不把整段当作一句端上来（段长 ' + paraText(2).length + ' 字）',
      r3.ex.length < 40 && r3.ex.indexOf('他在窗下来回踱步') < 0, JSON.stringify(r3.ex));
    ok('A8 切出来的小截太短时补上后一小截，够 16 字就停；末尾补省略号说明还有下文',
      r3.ex === '三更天的时候竹叶上积了水，四更天的时候远处传来鸡叫，…', JSON.stringify(r3.ex));
    ok('A9 摘录仍是「听到「…」」，没混进「读到」',
      /^听到「/.test(r1.raw) && r1.raw.indexOf('读到') < 0, r1.raw);
    ok('A10 递出去的章号还是各自的章（3 号行给 3）', r3.val === '3', r3.val);
    ok('A11 title 里的「第 N 句」照旧', /第 5 句/.test(r1.title), r1.title);
    await p.context().close();
  }

  console.log('\n[二] 停在章名上（刚换章还没开口）从正文第一句起说');
  {
    const p = await newPage(browser, {
      list: ['s1', 's2', 's3'],
      seed: {
        shelf: ['s1', 's2', 's3'],
        listenPos: {
          /* 第 4 章第 0 句 = 章标题自己那一句，charIndex 也指在章首 */
          s1: { ch: 4, sentIndex: 0, charIndex: 0, updated: now - 5 * MIN },
          /* 对白那一句：引号本身不念，摘的是念出来的字 */
          s2: { ch: 5, sentIndex: 3, charIndex: ciAt(5, 4, 0, 1), updated: now - 15 * MIN },
          /* 没逗号的八十来字长句：截到 64 字加一个省略号 */
          s3: { ch: 6, sentIndex: 1, charIndex: ciAt(6, 5, 0, 3), updated: now - 25 * MIN }
        }
      }
    }, errs);
    const b = await snap(p);
    const r1 = b.rows.find((r) => r.id === 's1') || {};
    const r2 = b.rows.find((r) => r.id === 's2') || {};
    const r3 = b.rows.find((r) => r.id === 's3') || {};
    ok('B1 三行都在（第 4 章第 0 句也算开过口）', b.rows.length === 3, b.rows.map((r) => r.id).join(','));
    ok('B2 摘的是正文，不是「第4章」这三个字',
      /^他把灯搁在案角。/.test(r1.ex) && r1.ex.indexOf('第4章') < 0, JSON.stringify(r1.ex));
    ok('B3 章号那句照旧说「听到第 4 章」', /^听到第 4 章 \//.test(r1.meta), r1.meta);

    ok('B4 对白摘的是念出来的字（不带那对引号）',
      /^走吧。/.test(r2.ex) && r2.ex.indexOf('「') < 0, JSON.stringify(r2.ex));
    ok('B5 对白后面那几句同段的话并了进来',
      r2.ex === '走吧。他说。门外的风灌进来。', JSON.stringify(r2.ex));

    const long = paraText(5);
    ok('B6 八十来字的长句截到 64 字 + 一个省略号（不是整句端上来）',
      long.length > 66 && r3.ex === long.slice(0, 64) + '…', r3.ex.length + ' / ' + long.length);
    await p.context().close();
  }

  console.log('\n[三] 正文取不到就不写摘录；段尾没句号的补省略号');
  {
    const p = await newPage(browser, {
      list: ['bl', 's1', 's2'],
      seed: {
        shelf: ['bl', 's1', 's2'],
        listenPos: {
          bl: { ch: 3, sentIndex: 4, charIndex: 200, updated: now - 3 * MIN },
          s1: { ch: 1, sentIndex: 4, charIndex: ciAt(1, 0, 3), updated: now - 9 * MIN },
          s2: { ch: 7, sentIndex: 1, charIndex: ciAt(7, 3, 0), updated: now - 19 * MIN }
        }
      }
    }, errs);
    const c = await snap(p);
    const bl = c.rows.find((r) => r.id === 'bl') || {};
    const good = c.rows.find((r) => r.id === 's1') || {};
    const noDot = c.rows.find((r) => r.id === 's2') || {};
    ok('C1 缺正文的那一行照样摆着（听位还在）', !!bl.id, c.rows.map((r) => r.id).join(','));
    ok('C2 缺正文时不写摘录（不拿「暂未取到正文」冒充）', bl.raw === '', JSON.stringify(bl.raw));
    ok('C3 同一页里正文齐的那一行摘录照旧', good.ex === '他忽然笑了。', JSON.stringify(good.ex));
    ok('C4 段落本身没有句号时，摘完补一个省略号（不让人以为句子被吞了）',
      noDot.ex === paraText(3) + '…', JSON.stringify(noDot.ex));
    await p.context().close();
  }

  console.log('\n[四] 窄屏与夜墨');
  {
    const p = await newPage(browser, {
      list: ['s1', 's2', 's3'],
      theme: 'night',
      seed: {
        shelf: ['s1', 's2', 's3'],
        listenPos: {
          s1: { ch: 1, sentIndex: 4, charIndex: ciAt(1, 0, 3), updated: now - 10 * MIN },
          s2: { ch: 2, sentIndex: 1, charIndex: ciAt(2, 1, 0), updated: now - 20 * MIN },
          s3: { ch: 3, sentIndex: 6, charIndex: ciAt(3, 2, 4), updated: now - 30 * MIN }
        }
      }
    }, errs, 360);
    const d = await snap(p);
    ok('D1 三行都在', d.rows.length === 3, d.rows.length);
    ok('D2 没有一行横向溢出', d.rows.every((r) => r.over <= 1), d.rows.map((r) => r.id + ':' + r.over).join(','));
    ok('D3 摘录仍是单行（长句不把行撑成两行）', d.rows.every((r) => r.exLines <= 1),
      d.rows.map((r) => r.id + ':' + r.exLines).join(','));
    ok('D4 窄屏上摘录也不会把整行挤没（章号那句还在）',
      d.rows.every((r) => r.val !== ''), d.rows.map((r) => r.val).join(','));
    const bg = await p.evaluate(() => getComputedStyle(document.querySelector('.read-on-row')).backgroundColor);
    const ratios = d.rows.map((r) => {
      const a1 = lum(r.exColor), b1 = lum(bg);
      return a1 < 0 || b1 < 0 ? -1 : (Math.max(a1, b1) + 0.05) / (Math.min(a1, b1) + 0.05);
    });
    ok('D5 夜墨下摘录与行底对比度 ≥ 3.5:1', ratios.every((x) => x >= 3.5),
      ratios.map((x) => x.toFixed(2)).join(',') + ' 底=' + bg);
    await p.context().close();
  }

  console.log('\n[五] 页面无脚本错误');
  ok('E1 全程没有 PAGEERROR / CONSOLE error', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过，' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();
