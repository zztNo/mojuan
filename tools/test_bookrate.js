/* 墨卷 · 按卷记语速
   覆盖：默认关（全局）、开开关把当前语速落到本卷、面板内调只改本卷、
   换卷各用各的、连卷续章换书时跟着换语速、关开关后旧值不生效、
   归一化挡住脏值、表上限 40 卷、全局/本卷滑块互不同步。 */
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

/* 假语音：先 onboundary 再 onend，否则首句会被当成「没有中文语音」 */
const TTS_MOCK = () => {
  const S = {
    paused: false, speaking: false,
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    resume() { S.paused = false; }, pause() { S.paused = true; },
    cancel() { S.speaking = false; },
    speak(u) {
      S.speaking = false;
      setTimeout(() => {
        try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ }
        setTimeout(() => { try { u.onend && u.onend(); } catch (e) { /* 忽略 */ } }, 60);
      }, 900);
    }
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
  window.__tts = S;
};

/* 两卷各一章，句子短：A 卷念完能顺到 B 卷（连卷） */
function seedSource() {
  window.MJ.sources.register({
    id: 'wn:brtest', name: '语速测试源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      { id: 'brA', sourceId: 'wn:brtest', title: '甲卷', author: '无名氏', category: '古籍', online: true, chapters: [{ no: 1, title: '第一章' }, { no: 2, title: '第二章' }] },
      { id: 'brB', sourceId: 'wn:brtest', title: '乙卷', author: '无名氏', category: '古籍', online: true, chapters: [{ no: 1, title: '第一章' }] }
    ],
    getChapterSync: (id, no) => (id === 'brA'
      ? (no === 1 ? ['甲卷第一章的一句。'] : ['甲卷第二章的一句。'])
      : ['乙卷第一句。乙卷第二句。']),
    getChapterNotes: () => []
  });
}

const seedState = (patch) => {
  if (sessionStorage.getItem('mj-br-seed')) return;
  sessionStorage.setItem('mj-br-seed', '1');
  const st = {
    v: 5, shelf: ['brA', 'brB'],
    progress: { brA: { ch: 1, pct: 0, updated: 1 }, brB: { ch: 1, pct: 0, updated: 1 } },
    listenScope: 'book',
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 }
  };
  if (patch) st.settings = Object.assign(st.settings, patch);
  localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
};

const newPage = async (browser, patch, errs) => {
  const p = await browser.newPage({ viewport: { width: 430, height: 900 } });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(TTS_MOCK);
  await p.addInitScript(seedState, patch || null);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  return p;
};

const stateOf = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1')) || {});

const startListen = async (p, id) => {
  await p.evaluate((b) => { location.hash = '#/reader/' + b + '/1'; }, id);
  await p.waitForSelector('[data-action="toggle-tts"]', { timeout: 10000 });
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p.click('[data-action="toggle-tts"]');
  await p.waitForSelector('#listen', { timeout: 8000 });
  await p.waitForTimeout(260);
  /* 展开态铺满整屏；收成迷你条才方便继续操作面板 */
  await p.click('[data-action="listen-minimize"]');
  await p.waitForSelector('#listenMini:not([hidden])', { timeout: 4000 });
};

const expandListen = async (p) => {
  await p.evaluate(() => document.querySelector('[data-action="listen-expand"]').click());
  await p.waitForSelector('#listen:not([hidden])', { timeout: 4000 });
  await p.waitForTimeout(220);
};

const openRate = async (p) => {
  await expandListen(p);
  await p.evaluate(() => document.querySelector('[data-action="listen-panel"][data-val="rate"]').click());
  await p.waitForSelector('#listenPanel .rate-box', { timeout: 4000 });
  await p.waitForTimeout(120);
};

const panelInfo = (p) => p.evaluate(() => {
  const box = document.querySelector('#listenPanel .rate-box');
  const sw = document.querySelector('#listenPanel [data-action="toggle-rate-book"]');
  return {
    scope: box ? box.dataset.rateScope || '' : '(none)',
    val: (document.querySelector('#listenPanel .rate-val') || {}).textContent || '',
    sw: sw ? sw.classList.contains('on') : null,
    aria: sw ? sw.getAttribute('aria-checked') : null,
    note: (document.querySelector('#listenPanel .lp-rbook-txt small') || {}).textContent || ''
  };
});

const closeRate = async (p) => {
  await p.evaluate(() => document.querySelector('[data-action="listen-panel-close"]').click());
  await p.waitForTimeout(120);
};

const stopListen = async (p) => {
  await p.evaluate(() => { const b = document.querySelector('[data-action="listen-close"], [data-action="listen-stop"]'); if (b) b.click(); });
  await p.waitForTimeout(320);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });

  /* ---------- A. 默认关：全局一套 ---------- */
  {
    const p = await newPage(browser, null, errs);
    await startListen(p, 'brA');
    await openRate(p);
    const i0 = await panelInfo(p);
    ok('B0 面板里的语速控件标着 book 作用域', i0.scope === 'book', i0.scope);
    ok('B1 默认开关是关的', i0.sw === false && i0.aria === 'false', JSON.stringify(i0));
    ok('B2 关着时说明写「所有卷共用一个语速」', /所有卷共用一个语速/.test(i0.note), i0.note);

    await p.click('#listenPanel .rate-preset[data-val="1.5"]');
    await p.waitForTimeout(200);
    let st = await stateOf(p);
    ok('B3 开关关着时调语速写的是全局', st.settings.rate === 1.5, JSON.stringify(st.settings.rate));
    ok('B4 这时不该往按卷表里写东西', !st.settings.rateByBook || !Object.keys(st.settings.rateByBook).length,
      JSON.stringify(st.settings.rateByBook));
    const i1 = await panelInfo(p);
    ok('B5 面板数字跟到 1.5×', i1.val === '1.5×', i1.val);

    /* ---------- B. 打开开关：当前语速落到本卷 ---------- */
    await p.click('#listenPanel [data-action="toggle-rate-book"]');
    await p.waitForTimeout(240);
    st = await stateOf(p);
    ok('B6 打开开关后本卷记下当前语速', st.settings.ratePerBook === true && st.settings.rateByBook.brA === 1.5,
      JSON.stringify(st.settings.rateByBook));
    const i2 = await panelInfo(p);
    ok('B7 开关变亮，说明写出「记着 1.5×」', i2.sw === true && /记着 1\.5×/.test(i2.note), i2.note);

    await p.click('#listenPanel .rate-preset[data-val="2"]');
    await p.waitForTimeout(200);
    st = await stateOf(p);
    ok('B8 面板里再调只改本卷', st.settings.rateByBook.brA === 2, JSON.stringify(st.settings.rateByBook));
    ok('B9 全局默认没被这次改动带走', st.settings.rate === 1.5, String(st.settings.rate));
    const i3 = await panelInfo(p);
    ok('B10 面板数字跟到 2×', i3.val === '2×', i3.val);

    await closeRate(p);
    await stopListen(p);
    await p.evaluate(() => { location.hash = '#/reader/brB/1'; });
    await p.waitForTimeout(500);
    await startListen(p, 'brB');
    await openRate(p);
    const ib = await panelInfo(p);
    ok('B11 换到乙卷用回全局 1.5×', ib.val === '1.5×', ib.val);
    ok('B12 乙卷说明写「还没单独调过」', /还没单独调过/.test(ib.note), ib.note);

    await p.click('#listenPanel .rate-preset[data-val="0.75"]');
    await p.waitForTimeout(200);
    st = await stateOf(p);
    ok('B13 乙卷的语速单独记一条', st.settings.rateByBook.brB === 0.75 && st.settings.rateByBook.brA === 2,
      JSON.stringify(st.settings.rateByBook));

    /* ---------- C. 换回甲卷：各用各的 ---------- */
    await closeRate(p);
    await stopListen(p);
    await p.evaluate(() => { location.hash = '#/reader/brA/1'; });
    await p.waitForTimeout(400);
    await startListen(p, 'brA');
    await openRate(p);
    const ia = await panelInfo(p);
    ok('B14 回甲卷用回它自己的 2×', ia.val === '2×', ia.val);

    /* ---------- D. 关掉开关：旧值不再生效 ---------- */
    await p.click('#listenPanel [data-action="toggle-rate-book"]');
    await p.waitForTimeout(240);
    st = await stateOf(p);
    ok('B15 关开关后表还留着（下次开还认）', st.settings.ratePerBook === false && st.settings.rateByBook.brA === 2,
      JSON.stringify(st.settings));
    await p.click('#listenPanel .rate-preset[data-val="1"]');
    await p.waitForTimeout(200);
    st = await stateOf(p);
    ok('B16 关着时调语速回到写全局', st.settings.rate === 1 && st.settings.rateByBook.brA === 2,
      JSON.stringify(st.settings));

    /* ---------- E. 全局与面板滑块互不同步 ---------- */
    const dual = await p.evaluate(() => {
      /* 造一个「设置页」那种全局滑块，验证调本卷时它不会被改 */
      const d = document.createElement('div');
      d.innerHTML = '<div class="rate-box" data-rate-box><input data-rate-slider value="1" type="range" min="0.5" max="3" step="0.05"></div>';
      d.id = 'brProbe';
      document.body.appendChild(d);
      return !!document.querySelector('#brProbe [data-rate-slider]');
    });
    ok('B17 准备好一个全局作用域的滑块用于对照', dual === true, String(dual));

    await p.click('#listenPanel [data-action="toggle-rate-book"]');
    await p.waitForTimeout(200);
    await p.click('#listenPanel .rate-preset[data-val="3"]');
    await p.waitForTimeout(220);
    const probe = await p.evaluate(() => ({
      global: document.querySelector('#brProbe [data-rate-slider]').value,
      panel: document.querySelector('#listenPanel .rate-val').textContent,
      st: JSON.parse(localStorage.getItem('mojuan.state.v1')).settings
    }));
    ok('B18 调本卷不动全局滑块', probe.global === '1', probe.global);
    ok('B19 本卷记到 3×，全局仍 1×', probe.st.rateByBook.brA === 3 && probe.st.rate === 1,
      JSON.stringify({ a: probe.st.rateByBook.brA, r: probe.st.rate }));
    await p.evaluate(() => { const n = document.querySelector('#brProbe'); if (n) n.remove(); });
  }

  /* ---------- F. 连卷换书时跟着换语速 ---------- */
  {
    /* 另开一页：甲卷两章，book 模式下念完章一自动进章二；
       趁章二还在念的时候切到「连卷」，章二念完就该接着念乙卷。 */
    const p2 = await newPage(browser, { rateByBook: { brA: 2, brB: 0.75 }, ratePerBook: true }, errs);
    await startListen(p2, 'brA');
    await expandListen(p2);
    await p2.evaluate(() => document.querySelector('[data-action="listen-panel"][data-val="where"]').click());
    await p2.waitForSelector('#listenPanel .lp-where-scope', { timeout: 4000 });
    const setSeries = await p2.evaluate(() => {
      const b = document.querySelector('#listenPanel [data-action="listen-scope"][data-val="series"]');
      if (!b) return false;
      b.click();
      return true;
    });
    await p2.evaluate(() => document.querySelector('[data-action="listen-panel-close"]').click());
    ok('B20 切到「连卷」范围（下一本接着念）', setSeries === true, String(setSeries));
    await p2.waitForTimeout(6500);
    const jumped = await p2.evaluate(() => {
      const mini = document.querySelector('#listenMini');
      const full = document.querySelector('#listen');
      const rate = document.querySelector('#ltRate');
      return {
        text: ((mini && !mini.hidden ? mini.textContent : '') + (full ? full.textContent : '')),
        rate: rate ? rate.textContent : '(no ltRate)'
      };
    });
    ok('B21 连卷念完甲卷自动续到乙卷', /乙卷/.test(jumped.text), jumped.text.replace(/\s+/g, ' ').slice(0, 90));
    ok('B22 换书后语速跟着换成乙卷的 0.75×', /0\.75×/.test(jumped.rate), jumped.rate);
  }

  /* ---------- G. 归一化挡脏值 ---------- */
  {
    const p = await newPage(browser, {
      rateByBook: { good: 1.234, str: '1.5', big: 99, small: 0.2, nil: null, bad: 'x' },
      ratePerBook: 'yes'
    }, errs);
    const st = await stateOf(p);
    ok('B23 越界与非法值被挡掉，只留合法两条', Object.keys(st.settings.rateByBook).length === 2
      && st.settings.rateByBook.good === 1.23 && st.settings.rateByBook.str === 1.5,
      JSON.stringify(st.settings.rateByBook));
    ok('B24 开关按真值归一', st.settings.ratePerBook === true, String(st.settings.ratePerBook));

    /* ---------- H. 表上限 40 ---------- */
    /* 另开一页带上 41 条旧记录：在听卷里调一次语速，新的一条进来后该把最老的两条挤掉 */
    const many = {};
    for (let i = 0; i < 41; i++) many['x' + i] = 1;
    const p3 = await newPage(browser, { rateByBook: many, ratePerBook: true }, errs);
    await startListen(p3, 'brA');
    await openRate(p3);
    await p3.click('#listenPanel .rate-preset[data-val="1.5"]');
    await p3.waitForTimeout(220);
    const capped = await stateOf(p3);
    const keys = Object.keys(capped.settings.rateByBook);
    ok('B25 表涨到 42 条后压回 40 条', keys.length === 40, String(keys.length));
    ok('B26 刚记下的这一卷还在表里', capped.settings.rateByBook.brA === 1.5, JSON.stringify(capped.settings.rateByBook.brA));
    ok('B27 最老的记录被挤掉', !('x0' in capped.settings.rateByBook) && !('x1' in capped.settings.rateByBook),
      JSON.stringify(keys.slice(0, 3)));

    await browser.close();
    ok('B28 全程无脚本报错', errs.length === 0, errs.join(' | '));
    console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
    process.exit(fail ? 1 : 0);
  }
})();
