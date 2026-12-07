/* 墨卷 · 听行的百分比按整卷算
   覆盖：不再是「这一章听了几成」而是「这一卷听了几成」、章内成数参与折算、
   与读行同一个口径、正文没取到时按章数退、第一章刚开口也写 1%、
   条长与百分比一致、360px 不把百分比挤成省略号。 */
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

const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false,
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; },
    pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) {
      S.speaking = false;
      setTimeout(() => {
        try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ }
        try { u.onend && u.onend(); } catch (e) { /* 忽略 */ }
      }, 60);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 与页面里同一套拼法：正文段 8 段，章标题 1 行，段间各一个换行。
   id 参与正文（「n1 卷」），所以 Node 侧算长度必须用同一本书的 id */
const PARA_N = 8;
const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，风过竹林叶响成一片。';
function ciOf(id, ch, paraIdx, off) {
  let pos = ('第' + ch + '章').length + 1;
  for (let j = 0; j < paraIdx; j += 1) pos += paraOf(id, ch, j).length + 1;
  return pos + off;
}
function expectPct(id, ch, paraIdx, off, total) {
  const base = ('第' + ch + '章').length + 1;
  const clen = PARA_N * (paraOf(id, ch, 0).length + 1);
  const inner = Math.max(0, Math.min(1, (ciOf(id, ch, paraIdx, off) - base) / clen));
  return Math.max(1, Math.min(100, Math.round(((ch - 1 + inner) / total) * 100)));
}

function seedSource(arg) {
  const list = arg.list; const blank = arg.blank || [];
  const paraOf = (id, ch, i) => '第 ' + (i + 1) + ' 段的话，' + id + ' 卷 ' + ch + ' 章，风过竹林叶响成一片。';
  const partsOf = (id, ch) => {
    const out = ['第' + ch + '章'];
    for (let i = 0; i < 8; i += 1) out.push(paraOf(id, ch, i));
    return out;
  };
  const all = list.concat(blank);
  window.MJ.sources.register({
    id: 'wn:lb', name: '听卷百分比测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => all.map((id) => ({
      id, sourceId: 'wn:lb', title: id.toUpperCase() + '卷', category: '试类甲',
      author: '试者', online: true, seal: id.charAt(0).toUpperCase(),
      c1: '#2f4f46', c2: '#1b2f2a',
      chapters: Array.from({ length: 14 }, (_, k) => ({ no: k + 1, title: '第' + (k + 1) + '章' }))
    })),
    /* blank 里的卷取不到正文：hasChapterBody 为 false，模拟「在线源还没缓存这一章」 */
    getChapterSync: (id, no) => (blank.indexOf(id) >= 0 ? [] : partsOf(id, no).slice(1)),
    getChapterNotes: () => []
  });
}

function seed(arg) {
  if (localStorage.getItem('mojuan.state.v1')) return;
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: o.shelf || [], lastRead: '', progress: o.progress || {},
    listenPos: o.listenPos || {},
    settings: { pageMode: 'scroll', theme: o.theme || 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: {}, bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {},
    finished: {}
  }));
}

const openStore = async (p) => {
  await p.evaluate(() => { location.hash = '#/me'; });
  await p.waitForTimeout(520);
  await p.evaluate(() => { location.hash = '#/store'; });
  await p.waitForTimeout(760);
};

const newPage = async (browser, arg, errs, width) => {
  const ctx = await browser.newContext({ viewport: { width: width || 430, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg.seed);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource, { list: arg.list, blank: arg.blank });
  await openStore(p);
  return p;
};

const snap = (p) => p.evaluate(() => {
  const t = Array.from(document.querySelectorAll('.section-title'))
    .find((x) => /^接着/.test(x.textContent || ''));
  const sec = t ? t.closest('.section') : null;
  if (!sec) return { there: false, rows: [] };
  return {
    there: true,
    rows: Array.from(sec.querySelectorAll('.read-on-row')).map((el) => {
      const bar = el.querySelector('.ro-bar i');
      const meta = el.querySelector('.ro-meta');
      return {
        id: el.dataset.id,
        listen: el.classList.contains('is-listen'),
        meta: meta ? meta.textContent : '',
        metaOver: meta ? meta.scrollWidth - meta.clientWidth : 0,
        hasBar: !!bar,
        barPct: bar ? bar.style.width : '',
        barColor: bar ? getComputedStyle(bar).backgroundColor : '',
        ex: (el.querySelector('.ro-excerpt') || {}).textContent || ''
      };
    })
  };
});

const pctOf = (meta) => {
  const m = /已听约 (\d+)%/.exec(meta || '');
  return m ? Number(m[1]) : -1;
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const now = Date.now();
  const MIN = 60000;

  console.log('\n[一] 条与百分比说「这一卷」，不是「这一章」');
  {
    /* 第 3 章第 4 段（0 起第 3 段）往下 5 个字：整卷 ≈ (2 + 0.40) / 14 = 17% */
    const id = 'n1';
    const ci = ciOf(id, 3, 3, 5);
    const want = expectPct(id, 3, 3, 5, 14);
    const p = await newPage(browser, {
      list: [id], blank: [],
      seed: { shelf: [id], listenPos: { [id]: { ch: 3, sentIndex: 4, charIndex: ci, updated: now - 20 * MIN } } }
    }, errs);
    const s = await snap(p);
    const r = s.rows[0] || {};
    ok('A1 摆出这一行', r.id === id, JSON.stringify(s.rows));
    ok('A2 写的是「已听约 ' + want + '%」（整卷口径）', pctOf(r.meta) === want, r.meta);
    ok('A3 不是章内那个数（章内约 40%）', pctOf(r.meta) !== Math.round((ci / (8 * (paraOf(id, 3, 0).length + 1))) * 100), r.meta);
    ok('A4 条长与百分比一致', r.barPct === want + '%', r.barPct);
    ok('A5 meta 仍是「听到第 3 章 / 共 14 章 · …」', /^听到第 3 章 \/ 共 14 章 · 已听约 \d+%$/.test(r.meta), r.meta);
    ok('A6 摘录照旧有', /听到「第 4 段的话/.test(r.ex), JSON.stringify(r.ex));
    await p.close();
  }

  console.log('\n[二] 章内成数真的参与折算：同一章的头与尾差一截');
  {
    const a = 'n1', b = 'n2';
    const p = await newPage(browser, {
      list: [a, b], blank: [],
      seed: {
        shelf: [a, b],
        listenPos: {
          [a]: { ch: 1, sentIndex: 2, charIndex: ciOf(a, 1, 0, 0), updated: now - 3 * MIN },
          [b]: { ch: 1, sentIndex: 2, charIndex: ciOf(b, 1, 7, 24), updated: now - 9 * MIN }
        }
      }
    }, errs);
    const s = await snap(p);
    const ra = s.rows.find((x) => x.id === a) || {};
    const rb = s.rows.find((x) => x.id === b) || {};
    const wa = expectPct(a, 1, 0, 0, 14);
    const wb = expectPct(b, 1, 7, 24, 14);
    ok('B1 第 1 章头一句：' + wa + '%', pctOf(ra.meta) === wa, ra.meta);
    ok('B2 第 1 章第 8 段末：' + wb + '%', pctOf(rb.meta) === wb, rb.meta);
    ok('B3 一头一尾差得出来（不是同一个 1%）', pctOf(rb.meta) > pctOf(ra.meta), ra.meta + ' / ' + rb.meta);
    ok('B4 两条都还没走完第 1 章 → 都 < 10%', pctOf(ra.meta) < 10 && pctOf(rb.meta) < 10, ra.meta + ' / ' + rb.meta);
    await p.close();
  }

  console.log('\n[三] 陷阱：第 1 章听了九成，整卷也只有一成');
  {
    const id = 'n3';
    const ci = ciOf(id, 1, 7, 20);
    const innerPct = Math.round((ci / (8 * (paraOf(id, 1, 0).length + 1))) * 100);
    const p = await newPage(browser, {
      list: [id], blank: [],
      seed: { shelf: [id], listenPos: { [id]: { ch: 1, sentIndex: 22, charIndex: ci, updated: now - MIN } } }
    }, errs);
    const r = (await snap(p)).rows[0] || {};
    ok('C1 章内确实听了九成以上', innerPct >= 90, innerPct + '%');
    ok('C2 整卷只写约 ' + expectPct(id, 1, 7, 20, 14) + '%（不拿章内数冒充）',
      pctOf(r.meta) === expectPct(id, 1, 7, 20, 14), r.meta);
    ok('C3 条也短（不是根满条）', r.barPct === expectPct(id, 1, 7, 20, 14) + '%', r.barPct);
    await p.close();
  }

  console.log('\n[四] 正文还没取到：按「听完的前几章」退，条照画');
  {
    const id = 'x1';
    const p = await newPage(browser, {
      list: [], blank: [id],
      seed: { shelf: [id], listenPos: { [id]: { ch: 5, sentIndex: 3, charIndex: 60, updated: now - 40 * MIN } } }
    }, errs);
    const r = (await snap(p)).rows[0] || {};
    ok('D1 摆出这一行', r.id === id, JSON.stringify(r.id));
    ok('D2 第 5 章 / 共 14 章 → 约 29%（4/14）', pctOf(r.meta) === 29, r.meta);
    ok('D3 条照样画（退成按章数也有意义）', r.hasBar && r.barPct === '29%', r.barPct);
    ok('D4 取不到正文就不写摘录', r.ex === '', JSON.stringify(r.ex));
    await p.close();
  }

  console.log('\n[五] 与读行同一个口径：同位置两卷，百分比对得上');
  {
    /* 读行说 (ch-1+pct)/total，听行说 (ch-1+章内成数)/total——两本内容一样的卷，
       一个只读一个只听，摆在同一格里应该给出同一个数 */
    const rd = 'n4', ln = 'n5';
    const p = await newPage(browser, {
      list: [rd, ln], blank: [],
      seed: {
        shelf: [rd, ln],
        progress: { [rd]: { ch: 3, pct: 0.5, updated: now - 2 * MIN } },
        listenPos: { [ln]: { ch: 3, sentIndex: 9, charIndex: ciOf(ln, 3, 4, 0), updated: now - 6 * MIN } }
      }
    }, errs);
    const s = await snap(p);
    const rr = s.rows.find((x) => x.id === rd) || {};
    const rl = s.rows.find((x) => x.id === ln) || {};
    const readPct = Number((/已读 (\d+)%/.exec(rr.meta) || [])[1]);
    ok('E1 读行这本仍是「已读 18%」（2.5/14）', readPct === 18, rr.meta);
    ok('E2 听行这本在章内一半 → 约 18%', pctOf(rl.meta) === 18, rl.meta);
    ok('E3 两个数一样：同一格里两根条能横着比', pctOf(rl.meta) === readPct, rr.meta + ' / ' + rl.meta);
    ok('E4 读条朱砂、听条青竹（口径统一了，颜色仍分工）',
      !!rr.barColor && !!rl.barColor && rr.barColor !== rl.barColor,
      rr.barColor + ' / ' + rl.barColor);
    await p.close();
  }

  console.log('\n[六] 第一章刚开口几句：写 1%，不写「约 0%」');
  {
    const id = 'n6';
    const p = await newPage(browser, {
      list: [id], blank: [],
      seed: { shelf: [id], listenPos: { [id]: { ch: 1, sentIndex: 1, charIndex: ciOf(id, 1, 0, 2), updated: now - MIN } } }
    }, errs);
    const r = (await snap(p)).rows[0] || {};
    ok('F1 摆出来了（开过口就算）', r.id === id, JSON.stringify(r.id));
    ok('F2 写「已听约 1%」', pctOf(r.meta) === 1, r.meta);
    ok('F3 条有一点点长，不是零宽', r.barPct === '1%', r.barPct);
    await p.close();
  }

  console.log('\n[七] 窄屏：百分比不能被省略号吃掉');
  {
    const a = 'n1', b = 'n2';
    const arg = {
      list: [a, b], blank: [],
      seed: {
        shelf: [a, b],
        listenPos: {
          [a]: { ch: 3, sentIndex: 4, charIndex: ciOf(a, 3, 3, 5), updated: now - 20 * MIN },
          [b]: { ch: 9, sentIndex: 2, charIndex: ciOf(b, 9, 1, 3), updated: now - 90 * MIN }
        }
      }
    };
    for (const w of [430, 360]) {
      const p = await newPage(browser, arg, errs, w);
      const s = await snap(p);
      const rows = s.rows;
      ok('G1 ' + w + 'px：两行都在', rows.length === 2, rows.length);
      ok('G2 ' + w + 'px：meta 完整不被截（scrollWidth <= clientWidth）',
        rows.every((r) => r.metaOver <= 0), JSON.stringify(rows.map((r) => r.metaOver)));
      ok('G3 ' + w + 'px：每行都读得到百分比',
        rows.every((r) => pctOf(r.meta) > 0), JSON.stringify(rows.map((r) => r.meta)));
      ok('G4 ' + w + 'px：行本身不横向溢出', rows.every((r) => r.metaOver <= 0), '');
      await p.close();
    }
  }

  ok('Z1 全程没有页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
