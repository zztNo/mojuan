/* 墨卷 · 选中一段，从这句念起
   覆盖：选段弹层里多出的「听」按钮、选中哪句就从哪句的头念起（半句也从句子开头起）、
   整段 / 段首 / 段尾的落点、本章有听位时眼睛仍然说了算、已在听时再点会换起点、
   翻页模式同一套、窄屏弹层不出界（新增按钮把 360px 上的「划线」挤出去过）、夜墨可读。
   故事：每段两句 ——「第N段第一句，山色空蒙雨亦奇。」「第N段第二句，水光潋滟晴方好。」
   一句一「。」，句子切分只按句号，断言才写得死。 */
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

/* 假语音：只报 boundary、不 onend，念到的第一句稳稳留在 __spoke[0]。
   听卷念的每一句都会进 __spoke，所以「从哪一句起」直接读它，不必猜进度条。 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false, __spoke: [],
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; }, cancel() { S.speaking = false; },
    speak(u) {
      S.__spoke.push(u.text); S.speaking = true;
      setTimeout(() => { try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ } }, 40);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

function seedSource() {
  const PARAS = [];
  for (let i = 1; i <= 20; i += 1) {
    PARAS.push('第' + i + '段第一句，山色空蒙雨亦奇。第' + i + '段第二句，水光潋滟晴方好。');
  }
  window.MJ.sources.register({
    id: 'wn:lhi', name: '听起源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'lhi', sourceId: 'wn:lhi', title: '听起长卷', author: '无名氏', category: '古籍',
        online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }] },
      { id: 'other', sourceId: 'wn:lhi', title: '别的一卷', author: '无名氏', category: '古籍',
        online: true, chapters: [{ no: 1, title: '第一章' }] }
    ],
    getChapterSync: (id, no) => (id === 'lhi' ? PARAS.slice()
      : ['别的卷第一段，风过竹林叶响成一片。']),
    getChapterNotes: () => []
  });
}

const seed = (arg) => {
  if (sessionStorage.getItem('mj-lhi-seed')) return;
  sessionStorage.setItem('mj-lhi-seed', '1');
  const o = arg || {};
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['lhi', 'other'],
    progress: { lhi: { ch: 1, pct: 0, updated: 1 } },
    listenPos: o.listenPos || {},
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

const openReader = async (p, id) => {
  await p.evaluate((bid) => { location.hash = '#/reader/' + bid + '/1'; }, id || 'lhi');
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 10000 });
  await p.waitForTimeout(280);
};

/* 在正文里选中一句话：pi 是段号（滚动模式 data-pi，翻页模式 data-fi = pi + 2），
   needle 是这句话的头几个字，len 是选几个字（不给就选 needle 那么长）。 */
const pickText = (p, pi, needle, len) => p.evaluate((arg) => {
  const para = document.querySelector('#readerBody .reader-paper p[data-pi="' + arg.pi + '"]')
    || document.querySelector('#flipPage p[data-fi="' + (arg.pi + 2) + '"]');
  if (!para) return { ok: false, why: 'no para' };
  const full = para.textContent;
  const from = full.indexOf(arg.needle);
  if (from < 0) return { ok: false, why: 'no needle', full };
  const node = para.firstChild;
  if (!node || node.nodeType !== 3) return { ok: false, why: 'no text node' };
  /* 真人是滚到这一段才选得着的；不先滚进来，选区落在屏幕外，
     弹层也会跟着摆到屏幕外（click 会一直等它进视口） */
  try { para.scrollIntoView({ block: 'center' }); } catch (e) { para.scrollIntoView(); }
  const r = document.createRange();
  r.setStart(node, from);
  r.setEnd(node, from + (arg.len || arg.needle.length));
  const s = window.getSelection();
  s.removeAllRanges(); s.addRange(r);
  /* 弹层是 pointerup 上弹的：程序里改完选区得自己补一次，和真手指一样走那条路 */
  document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  return { ok: true, full };
}, { pi, needle, len });

const popInfo = (p) => p.evaluate(() => {
  const pop = document.querySelector('#hlPop');
  if (!pop) return { hidden: true, width: 0, left: 0, right: 0, vw: window.innerWidth, btns: [] };
  const r = pop.getBoundingClientRect();
  return {
    hidden: pop.hidden, width: Math.round(r.width), left: Math.round(r.left),
    right: Math.round(r.right), vw: window.innerWidth, top: Math.round(r.top),
    btns: Array.from(pop.querySelectorAll('.hl-btn')).filter((b) => b.offsetWidth > 0)
      .map((b) => b.textContent.trim()),
    bg: getComputedStyle(pop).backgroundColor, color: getComputedStyle(pop).color
  };
});

const clickHear = async (p) => {
  await p.click('[data-action="listen-here"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(260);
};

const spoke = (p) => p.evaluate(() => (window.__tts.__spoke || []).slice());
const toastText = (p) => p.evaluate(() => {
  const t = document.querySelector('.toast');
  return t ? t.textContent : '';
});
const panelText = (p) => p.evaluate(() => {
  const el = document.querySelector('#listen');
  return el ? el.textContent.replace(/\s+/g, ' ') : '';
});

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ---------- A. 选一句，从这句念起 ---------- */
  console.log('\n[一] 选中第 6 段的第二句，点「听」');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    const sel = await pickText(p, 5, '第6段第二句', 6);
    ok('A0 正文里选得中那句话（不是段落没画出来）', sel.ok, JSON.stringify(sel).slice(0, 80));
    await p.waitForTimeout(120);
    const pi = await popInfo(p);
    ok('A1 选段弹层里多了一个「听」（摆明了不用去猜）',
      pi.btns.indexOf('听') >= 0, JSON.stringify(pi.btns));
    await clickHear(p);
    const sp = await spoke(p);
    ok('A2 念的第一句就是选中的那句', /^第6段第二句/.test(sp[0] || ''), JSON.stringify(sp[0]));
    ok('A3 没从章首重念（第一句里不出现「第一章」和「第1段」）',
      !/第一章|第1段/.test(sp[0] || ''), JSON.stringify(sp[0]));
    ok('A4 只念了这一句（没有顺手把整章倒出来）', sp.length === 1, sp.length);
    ok('A5 说了声「从这句念起」（不是「接着上次听到的地方」）',
      /从这句念起/.test(await toastText(p)), JSON.stringify(await toastText(p)));
    ok('A6 点完弹层收起（不挡着正在念的那一段）',
      (await popInfo(p)).hidden, '');
    ok('A7 听卷浮层铺开了', await p.evaluate(() => !document.querySelector('#listen').hidden), '');
    ok('A8 浮层里摆着的正是这一段', /第6段/.test(await panelText(p)),
      (await panelText(p)).slice(0, 60));
    await p.close();
  }

  /* ---------- B. 整段 / 段首 ---------- */
  console.log('\n[二] 选中整段或段首，都从段首第一句起');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await pickText(p, 2, '第3段第一句，山色空蒙雨亦奇。第3段第二句，水光潋滟晴方好。');
    await p.waitForTimeout(120);
    await clickHear(p);
    const sp = await spoke(p);
    ok('B1 整段选中 → 从这段第一句念起', /^第3段第一句/.test(sp[0] || ''), JSON.stringify(sp[0]));
    ok('B2 整段选中不会把两段都念一遍（起点只有一个）', sp.length === 1, sp.length);
    await p.close();
  }
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await pickText(p, 4, '第5段第一句', 20);
    await p.waitForTimeout(120);
    await clickHear(p);
    ok('B3 只选中段首那句 → 还是从这句起，不往前退到上一段', /^第5段第一句/.test((await spoke(p))[0] || ''),
      JSON.stringify((await spoke(p))[0]));
    await p.close();
  }

  /* ---------- C. 半句 ---------- */
  console.log('\n[三] 选到半句，从这句的头起，不从半句中间开口');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await pickText(p, 7, '水光潋滟', 4);
    await p.waitForTimeout(120);
    const pi = await popInfo(p);
    ok('C1 半句也能弹层（选几个字照样听得成）', !pi.hidden, JSON.stringify(pi));
    await clickHear(p);
    ok('C2 念的是「第8段第二句」的整句，不是「水光潋滟晴方好」的半截',
      /^第8段第二句/.test((await spoke(p))[0] || ''), JSON.stringify((await spoke(p))[0]));
    await p.close();
  }

  /* ---------- D. 本章有听位：眼睛说了算 ---------- */
  console.log('\n[四] 这一章记着「上次听到第 9 句」，但眼睛在第 4 段');
  {
    const POS = { lhi: { ch: 1, sentIndex: 9, charIndex: 0, updated: Date.now() - 7200000 } };
    const p = await newPage(browser, { listenPos: POS }, errs);
    await openReader(p);
    await pickText(p, 3, '第4段第一句', 16);
    await p.waitForTimeout(120);
    await clickHear(p);
    const sp = await spoke(p);
    ok('D1 从眼睛所在的第 4 段念起（没被旧听位拉回第 9 句）', /^第4段第一句/.test(sp[0] || ''),
      JSON.stringify(sp[0]));
    ok('D2 也不说「接着上次听到的地方」', !/接着上次/.test(await toastText(p)),
      JSON.stringify(await toastText(p)));
    await p.close();
  }

  /* ---------- E. 已经在听：再点一次换起点 ---------- */
  console.log('\n[五] 正在听的时候，选另一段再点「听」：起点跟着换');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.waitForTimeout(220);
    const first = (await spoke(p))[0] || '';
    ok('E1 先按工具条的「听」是从章首起（老路子没变）', /第一章|第1段/.test(first), JSON.stringify(first));
    await p.click('[data-action="listen-minimize"]');
    await p.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
    await p.waitForTimeout(200);
    await pickText(p, 10, '第11段第二句', 7);
    await p.waitForTimeout(120);
    await clickHear(p);
    const sp = await spoke(p);
    ok('E2 再点就换成第 11 段那句了', /^第11段第二句/.test(sp[sp.length - 1] || ''),
      JSON.stringify(sp[sp.length - 1]));
    ok('E3 浮层只有一层（没叠出第二个听卷）',
      await p.evaluate(() => document.querySelectorAll('#listen').length) === 1, '');
    await p.close();
  }

  /* ---------- F. 翻页模式 ---------- */
  console.log('\n[六] 翻页模式下选中一段，同样从这句念起');
  {
    const p = await newPage(browser, { settings: { pageMode: 'flip' } }, errs);
    await openReader(p);
    await p.waitForSelector('#flipPage p[data-fi]', { timeout: 8000 });
    await p.waitForTimeout(260);
    const sel = await pickText(p, 2, '第3段第二句', 6);
    if (!sel.ok) {
      /* 第 3 段没落在第一页时退一步：翻到它在的那一页再选 */
      await p.click('[data-action="flip-next"]');
      await p.waitForTimeout(400);
      await pickText(p, 2, '第3段第二句', 6);
    }
    const sel2 = sel.ok ? sel : await pickText(p, 2, '第3段第二句', 6);
    ok('F0 翻页模式里选得中', sel2.ok, JSON.stringify(sel2).slice(0, 80));
    await p.waitForTimeout(140);
    await clickHear(p);
    ok('F1 念的是翻页页面上选中的那一句', /^第3段第二句/.test((await spoke(p))[0] || ''),
      JSON.stringify((await spoke(p))[0]));
    await p.close();
  }

  /* ---------- G. 窄屏与夜墨 ---------- */
  console.log('\n[七] 360px 上弹层不出界；夜墨下可读');
  {
    const p = await newPage(browser, {}, errs, 360);
    await openReader(p);
    await pickText(p, 12, '第13段第二句', 7);
    await p.waitForTimeout(140);
    const pi = await popInfo(p);
    ok('G1 360px：弹层不左出界（四个按钮也摆得下）', pi.left >= 0, pi.left + ' .. ' + pi.right + ' / ' + pi.vw);
    ok('G2 360px：不右出界', pi.right <= pi.vw, pi.right + ' / ' + pi.vw);
    ok('G3 360px：「听」也在按钮里（没被挤掉）', pi.btns.indexOf('听') >= 0, JSON.stringify(pi.btns));
    await clickHear(p);
    ok('G4 窄屏上一样从这句念起', /^第13段第二句/.test((await spoke(p))[0] || ''),
      JSON.stringify((await spoke(p))[0]));
    await p.close();
  }
  {
    const p = await newPage(browser, { settings: { theme: 'night', paper: 'night' } }, errs);
    await openReader(p);
    await pickText(p, 5, '第6段第二句', 6);
    await p.waitForTimeout(140);
    const pi = await popInfo(p);
    ok('G5 夜墨：弹层底色不是白的（跟着纸色走）',
      !!pi.bg && !/rgb\(255,\s*255,\s*255\)/.test(pi.bg), pi.bg);
    ok('G6 夜墨：字色也不是黑的（换成了夜色）',
      !!pi.color && !/rgb\(0,\s*0,\s*0\)/.test(pi.color), pi.color);
    await clickHear(p);
    ok('G7 夜墨下照样念得成', /^第6段第二句/.test((await spoke(p))[0] || ''),
      JSON.stringify((await spoke(p))[0]));
    await p.close();
  }

  /* ---------- H. 不该出现的地方 ---------- */
  console.log('\n[八] 改划线的小弹层里不该有「听」；没选中时也不该冒听卷');
  {
    const p = await newPage(browser, {}, errs);
    await openReader(p);
    await pickText(p, 1, '第2段第一句', 12);
    await p.waitForTimeout(140);
    await p.click('[data-action="hl-save"]');
    await p.waitForTimeout(200);
    /* 点已有的那条划线会弹出「改色 / 批注 / 删除」，那里不该有「听」 */
    await p.click('#readerPaper mark.hl-mark');
    await p.waitForTimeout(220);
    const editBtns = await p.evaluate(() => {
      const pop = document.querySelector('#hlEdit');
      return pop && !pop.hidden
        ? Array.from(pop.querySelectorAll('.hl-btn')).filter((b) => b.offsetWidth > 0).map((b) => b.textContent.trim())
        : null;
    });
    ok('H1 改划线弹层只改划线，不带「听」', editBtns && editBtns.indexOf('听') < 0, JSON.stringify(editBtns));
    ok('H2 也没顺手把听卷打开', await p.evaluate(() => {
      const el = document.querySelector('#listen');
      return !el || el.hidden;
    }), '');
    await p.close();
  }

  ok('Z1 全程没有脚本报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗' : '✓') + ' 通过 ' + pass + ' / ' + (pass + fail));
  process.exit(fail ? 1 : 0);
})();
