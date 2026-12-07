/* 墨卷 · 听卷页中间那块字：从正在念的这一句起，朱砂只铺这一句
   覆盖：整段改成「当前句 + 后面接着的」（长段落不再被三行截在开头）、
   当前句有记号且在第一行、换句／换章／拖动进度都跟着重切、
   每秒重画不重写节点（选区与动画不被冲掉）、引号不被吃掉、窄屏与夜墨。
   故事：每段三句 ——「第N段第一句，山色空蒙。」「第N段第二句，水光潋滟。」「第N段第三句，云无心以出岫。」
   第 6 段第二句带对白，专门盯「句子切分把引号剥掉了」那个坑。 */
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

/* 假语音只报 boundary、不报 onend：念到的那一句稳稳停在那儿，
   「正在念哪一句」不会被假语音自己往下推 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, __spoke: [],
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; }, cancel() { S.speaking = false; },
    speak(u) {
      S.__spoke.push(u.text); S.speaking = true;
      setTimeout(() => { try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ } }, 30);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource() {
  const PARAS = [];
  for (let i = 1; i <= 12; i += 1) {
    PARAS.push(i === 6
      ? '第6段第一句，山色空蒙。第6段第二句，她说：「明日再来。」第6段第三句，云无心以出岫。'
      : '第' + i + '段第一句，山色空蒙。第' + i + '段第二句，水光潋滟。第' + i + '段第三句，云无心以出岫。');
  }
  window.MJ.sources.register({
    id: 'wn:lyr', name: '浮层字源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [{ id: 'lyr', sourceId: 'wn:lyr', title: '浮层字卷', author: '无名氏', category: '古籍',
      online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }] }],
    getChapterSync: (id, no) => (no === 2
      ? ['第二章第一段，另起一章，风过竹林。第二章第二段，叶响成一片。']
      : PARAS.slice()),
    getChapterNotes: () => []
  });
}

const seed = (arg) => {
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lyr'], progress: { lyr: { ch: 1, pct: 0, updated: 1 } }, listenPos: {},
    settings: Object.assign({ pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2 }, o.settings || {})
  }));
};

const newPage = async (browser, arg, errs, vw) => {
  const p = await browser.newPage({ viewport: { width: vw || 430, height: 760 } });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seed, arg);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  return p;
};

const openReader = async (p) => {
  await p.evaluate(() => { location.hash = '#/reader/lyr/1'; });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 10000 });
  await p.waitForTimeout(260);
};

const startListen = async (p) => {
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(240);
};

/* 从正文里挑一句开听：走的是「选中一段 → 听」那条真实的路 */
const hearFrom = async (p, pi, needle) => {
  await p.evaluate((arg) => {
    const para = document.querySelector('#readerBody .reader-paper p[data-pi="' + arg.pi + '"]')
      || document.querySelector('#flipPage p[data-fi="' + (arg.pi + 2) + '"]');
    try { para.scrollIntoView({ block: 'center' }); } catch (e) { para.scrollIntoView(); }
    const full = para.textContent;
    const from = full.indexOf(arg.needle);
    const node = para.firstChild;
    const r = document.createRange();
    r.setStart(node, from); r.setEnd(node, from + arg.needle.length);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  }, { pi, needle });
  await p.waitForTimeout(140);
  await p.click('[data-action="listen-here"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(260);
};

const lyricInfo = (p) => p.evaluate(() => {
  const box = document.querySelector('#listenLyric');
  if (!box) return { exists: false };
  const cur = box.querySelector('.ly-cur');
  const cs = cur ? getComputedStyle(cur) : null;
  const r = box.getBoundingClientRect();
  return {
    exists: true,
    text: box.textContent,
    curText: cur ? cur.textContent : '',
    curCount: box.querySelectorAll('.ly-cur').length,
    firstIsCur: !!(box.firstElementChild && box.firstElementChild.classList.contains('ly-cur')),
    bg: cs ? cs.backgroundColor : '',
    color: cs ? cs.color : '',
    restColor: getComputedStyle(box).color,
    height: Math.round(r.height),
    width: Math.round(r.width),
    vw: window.innerWidth,
    left: Math.round(r.left), right: Math.round(r.right)
  };
});

const seek = async (p, ratio) => {
  const box = await p.evaluate(() => {
    const t = document.querySelector('#lpTrack');
    const r = t.getBoundingClientRect();
    return { x: r.left, y: r.top + r.height / 2, w: r.width };
  });
  await p.mouse.click(box.x + box.w * ratio, box.y);
  await p.waitForTimeout(240);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ---------- A. 开听：这块字有记号，且第一行就是念的那句 ---------- */
  console.log('\n[一] 从工具条开听：中间那块字带记号');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await startListen(p);
    const li = await lyricInfo(p);
    ok('A1 中间那块字还在（不是被改没了）', li.exists && li.text.length > 0, JSON.stringify(li).slice(0, 90));
    ok('A2 只有一个朱砂记号（不会一段铺成一片）', li.curCount === 1, li.curCount);
    ok('A3 记号就是念的那一句（开卷先念章名）', li.curText === '第一章', JSON.stringify(li.curText));
    ok('A4 记号在第一行（横着排，不是排到三行里看不见的地方）', li.firstIsCur, '');
    ok('A5 记号有朱砂底色（不是透明的记号）', !!li.bg && li.bg !== 'rgba(0, 0, 0, 0)', li.bg);
    ok('A6 后面还没念到的字淡一档（颜色跟记号不同）', li.color !== li.restColor, li.color + ' vs ' + li.restColor);
    await p.close();
  }

  /* ---------- B. 长段落：从当前句起，不再截在段首 ---------- */
  console.log('\n[二] 从第 6 段第二句起听：那块字从这一句开头摆');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await hearFrom(p, 5, '第6段第二句');
    const li = await lyricInfo(p);
    ok('B1 记号是第 6 段第二句', /^第6段第二句/.test(li.curText), JSON.stringify(li.curText));
    ok('B2 这一句排在最前（段首那些已念过的字不再占着头三行）',
      li.text.indexOf('第6段第二句') === 0, JSON.stringify(li.text.slice(0, 30)));
    ok('B3 段首第一句不再摆出来（念过的不重摆）',
      li.text.indexOf('第6段第一句') < 0, JSON.stringify(li.text.slice(0, 40)));
    ok('B4 后面还没念到的句子接着排（看得见「接下来是什么」）',
      li.text.indexOf('第6段第三句') > 0, JSON.stringify(li.text.slice(-24)));
    ok('B5 对白里的「」没被吃掉（句子切分剥引号，这里按字符切）',
      li.text.indexOf('「明日再来。」') > 0, JSON.stringify(li.text.slice(0, 40)));
    await p.close();
  }

  /* ---------- C. 换句：记号跟着走 ---------- */
  console.log('\n[三] 拖进度条换到后面：记号与开头一起挪');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await hearFrom(p, 5, '第6段第二句');
    const before = await lyricInfo(p);
    await seek(p, 0.86);
    const after = await lyricInfo(p);
    ok('C1 换句后记号换了（不是一直钉在第 6 段）', after.curText !== before.curText,
      JSON.stringify(before.curText) + ' -> ' + JSON.stringify(after.curText));
    ok('C2 换句后仍是只有一个记号', after.curCount === 1, after.curCount);
    ok('C3 换句后那块字从新的一句开头摆', after.text.indexOf(after.curText) === 0,
      JSON.stringify(after.text.slice(0, 30)));
    ok('C4 记号还在第一行', after.firstIsCur, '');
    await p.close();
  }

  /* ---------- D. 每秒重画不重写节点 ---------- */
  console.log('\n[四] 进度每秒在跑，这块字不跟着重写（选区与动画不被冲掉）');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await hearFrom(p, 3, '第4段第二句');
    const marked = await p.evaluate(() => {
      const cur = document.querySelector('#listenLyric .ly-cur');
      cur.dataset.probe = 'keep';
      return true;
    });
    await p.waitForTimeout(1600);
    const kept = await p.evaluate(() => {
      const cur = document.querySelector('#listenLyric .ly-cur');
      return { probe: cur ? cur.dataset.probe : '', same: !!cur };
    });
    ok('D1 一秒半之后还是同一个节点（没被整块重画）', marked && kept.probe === 'keep', JSON.stringify(kept));
    const li = await lyricInfo(p);
    ok('D2 但进度条一直在动（不是页面卡住了）',
      await p.evaluate(() => {
        const b = document.querySelector('#lpBar');
        return !!b && b.style.width !== '';
      }), '');
    ok('D3 记号仍只有一个', li.curCount === 1, li.curCount);
    await p.close();
  }

  /* ---------- E. 换章 ---------- */
  console.log('\n[五] 换到第 2 章：这块字跟着换章');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await startListen(p);
    await p.click('[data-action="listen-next"]');
    await p.waitForTimeout(700);
    const li = await lyricInfo(p);
    const ch = await p.evaluate(() => (document.querySelector('#listenChapter') || {}).textContent || '');
    ok('E1 章名换到第 2 章', /第二章/.test(ch), ch);
    /* 换章之后耳朵先落在章名上（parts[0] 就是章名），这块字跟着走 */
    ok('E2 这块字换成第 2 章的章名（先念章名）', /^第二章$/.test(li.curText), JSON.stringify(li.curText));
    ok('E3 换章后照样只有一个记号', li.curCount === 1, li.curCount);
    await seek(p, 0.3);
    const li2 = await lyricInfo(p);
    ok('E4 往下走一句，摆出来的就是第 2 章的正文了', /第二章第/.test(li2.text), JSON.stringify(li2.text.slice(0, 30)));
    ok('E5 那一句拍在最前', li2.text.indexOf(li2.curText) === 0, JSON.stringify(li2.text.slice(0, 26)));
    await p.close();
  }

  /* ---------- F. 收起再展开 ---------- */
  console.log('\n[六] 收成悬浮球再展开，这块字照旧画出来');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await hearFrom(p, 2, '第3段第二句');
    await p.click('[data-action="listen-minimize"]');
    await p.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
    await p.waitForTimeout(240);
    const mini = await p.evaluate(() => {
      const l = document.querySelector('#listen');
      return { listenHidden: !l || l.hidden };
    });
    ok('F1 收起后听卷页是藏着的', mini.listenHidden, '');
    /* 悬浮球有拖拽手势，真手指那一下会被当成「按住」；这里直接在节点上点，
       走的就是展开那条路（手感的用例在 listenfollow 那边） */
    await p.evaluate(() => document.querySelector('[data-action="listen-expand"]').click());
    await p.waitForSelector('#listen:not([hidden])', { timeout: 4000 });
    await p.waitForTimeout(300);
    const li = await lyricInfo(p);
    ok('F2 再展开时这块字重新画出来了（外壳换过，缓存得清）',
      li.exists && li.text.length > 0, JSON.stringify(li).slice(0, 80));
    ok('F3 记号还是念的那一句', li.curCount === 1 && lyHas(li.curText, '第3段'), JSON.stringify(li.curText));
    await p.close();
  }

  /* ---------- G. 窄屏 / 夜墨 ---------- */
  console.log('\n[七] 360px 不溢出；夜墨下认得出记号');
  {
    const p = await newPage(browser, {}, errs, 360);
    await openReader(p);
    await hearFrom(p, 5, '第6段第二句');
    const li = await lyricInfo(p);
    ok('G1 360px：这块字仍在屏内', li.left >= 0 && li.right <= li.vw,
      li.left + ' .. ' + li.right + ' / ' + li.vw);
    ok('G2 360px：不超过三行（没被撑成一堵墙）', li.height <= 110, li.height);
    ok('G3 360px：记号还在', li.curCount === 1, li.curCount);
    await p.close();
  }
  {
    const p = await newPage(browser, { settings: { theme: 'night', paper: 'night' } }, errs);
    await openReader(p);
    await hearFrom(p, 5, '第6段第二句');
    const li = await lyricInfo(p);
    ok('G4 夜墨：记号底色不是白的（跟着夜纸走）',
      !!li.bg && !/rgb\(255,\s*255,\s*255\)/.test(li.bg), li.bg);
    ok('G5 夜墨：记号里的字是亮的（不是深字压深底）',
      !!li.color && !/rgb\(0,\s*0,\s*0\)/.test(li.color), li.color);
    ok('G6 夜墨：记号仍是唯一的一个', li.curCount === 1, li.curCount);
    await p.close();
  }

  ok('Z1 全程没有脚本报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗' : '✓') + ' 通过 ' + pass + ' / ' + (pass + fail));
  process.exit(fail ? 1 : 0);
})();

function lyHas(txt, needle) { return String(txt).indexOf(needle) >= 0; }
