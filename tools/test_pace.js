/* 读速校准：目录里的「还剩多久读完」按实测速度算 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  /* 造一份存档：藏卷有诗经，读到第 10 章；pace 由每个用例自己给 */
  const seed = (pace) => ({
    v: 5, shelf: ['shijing'],
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
    progress: { shijing: { ch: 10, pct: 0, updated: 1 } },
    pace: pace || {}
  });

  async function openCatalog(pace) {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await p.addInitScript((st) => {
      localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
    }, seed(pace));
    await p.goto(FILE + '#/reader/shijing/10', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="reader-catalog"]');
    await p.click('[data-action="reader-catalog"]');
    await p.waitForSelector('#catalogList li');
    return { p, ctx };
  }
  const etaOf = (p) => p.evaluate(() => {
    const el = document.querySelector('.cat-eta');
    if (!el) return null;
    return {
      text: (el.querySelector('span') || el).textContent.trim(),
      title: el.getAttribute('title') || '',
      cal: !!el.querySelector('.eta-cal'),
      pace: el.classList.contains('cat-eta-pace')
    };
  });

  console.log('\n读速校准');

  /* P0 没有样本：退回 400 字/分，不盖「实测」印 */
  {
    const { p, ctx } = await openCatalog();
    const e = await etaOf(p);
    ok('P0 没有样本时按 400 字/分估算，不带实测印',
      !!e && /还剩 296 章/.test(e.text) && /约/.test(e.text) && !e.cal && !e.pace,
      JSON.stringify(e));
    ok('P1 悬停说明写清了是按字数估的',
      !!e && /400 字/.test(e.title) && /读上两章/.test(e.title), e && e.title);
    await ctx.close();
  }

  /* P2 有样本：按「平均每章」推，盖实测印 */
  {
    const { p, ctx } = await openCatalog({ shijing: { sec: 3600, n: 10 } });
    const e = await etaOf(p);
    /* 平均 360 秒/章，剩 296 章 → 1776 分钟 = 29 小时 36 分 */
    ok('P2 按实测速度估算时长（296 章 × 6 分 ≈ 29 小时 36 分）',
      !!e && /还剩 296 章/.test(e.text) && /29 小时 36 分/.test(e.text), JSON.stringify(e));
    ok('P3 实测估算后面盖一枚「实测」印', !!e && e.cal && e.pace, JSON.stringify(e));
    ok('P4 悬停写明样本来源与平均用时',
      !!e && /平均每章约 6 分钟/.test(e.title) && /10 次样本/.test(e.title), e && e.title);
    await ctx.close();
  }

  /* P5 样本不足（只读过一章）：不下结论，继续按字数估 */
  {
    const { p, ctx } = await openCatalog({ shijing: { sec: 600, n: 1 } });
    const e = await etaOf(p);
    ok('P5 只有 1 次样本时不校准，仍按字数估', !!e && !e.cal && /约/.test(e.text), JSON.stringify(e));
    await ctx.close();
  }

  /* P6 累计时长太短（< 90 秒）：同样不下结论 */
  {
    const { p, ctx } = await openCatalog({ shijing: { sec: 60, n: 5 } });
    const e = await etaOf(p);
    ok('P6 样本总时长不足 90 秒时不校准', !!e && !e.cal, JSON.stringify(e));
    await ctx.close();
  }

  /* P7 短章：平均不到一分钟时按秒说，不四舍五入成「1 分钟」 */
  {
    const { p, ctx } = await openCatalog({ shijing: { sec: 900, n: 30 } });
    const e = await etaOf(p);
    /* 平均 30 秒/章，剩 296 章 → 148 分钟 = 2 小时 28 分 */
    ok('P7 平均每章 30 秒时按秒报（悬停里写 30 秒）',
      !!e && /30 秒/.test(e.title) && /2 小时 28 分/.test(e.text), JSON.stringify(e));
    await ctx.close();
  }

  /* P8 墨斋「读墨记」里报一句读速 */
  {
    const { p, ctx } = await openCatalog({ shijing: { sec: 3600, n: 10 }, daodejing: { sec: 600, n: 4 } });
    await p.keyboard.press('Escape');
    await p.evaluate(() => { location.hash = '#/me'; });
    await p.waitForSelector('.rl-pace', { timeout: 5000 });
    const row = await p.evaluate(() => {
      const el = document.querySelector('.rl-pace');
      return { text: el.textContent.replace(/\s+/g, ' ').trim(), btn: !!el.querySelector('[data-action="reset-pace"]') };
    });
    /* 两卷合计 4200 秒 / 14 次 = 300 秒 */
    ok('P8 读墨记里报出全架平均读速（5 分钟/章 · 14 次样本）',
      /平均每章 5 分钟/.test(row.text) && /14 次样本/.test(row.text), row.text);
    ok('P9 读速行带「重算」按钮', row.btn, JSON.stringify(row));

    await p.click('[data-action="reset-pace"]');
    await p.waitForTimeout(400);
    const after = await p.evaluate(() => ({
      pace: (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').pace) || {},
      row: !!document.querySelector('.rl-pace'),
      toast: [...document.querySelectorAll('.toast')].map((x) => x.textContent).join('|')
    }));
    ok('P10 点「重算」清空样本，读速行随之消失',
      Object.keys(after.pace).length === 0 && !after.row, JSON.stringify(after));
    ok('P11 清空后给一句提示', /读速样本已清空/.test(after.toast), after.toast);
    await ctx.close();
  }

  /* P12 真实的计时：刚进阅读器就翻章（不足 20 秒）不该留下样本 */
  {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await p.addInitScript((st) => { localStorage.setItem('mojuan.state.v1', JSON.stringify(st)); }, seed());
    await p.goto(FILE + '#/reader/shijing/10', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="reader-next"]');
    await p.click('[data-action="reader-next"]');
    await p.waitForTimeout(500);
    const st = await p.evaluate(() => (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').pace) || {});
    ok('P12 停留不足 20 秒就翻章，不记样本', !st.shijing || st.shijing.n === 0, JSON.stringify(st));

    /* P13 把时钟往前拨 50 秒再翻章，就该记下一个样本 */
    await p.evaluate(() => {
      const base = Date.now();
      Date.now = () => base + 50000;
    });
    await p.click('[data-action="reader-next"]');
    await p.waitForTimeout(500);
    const st2 = await p.evaluate(() => (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').pace) || {});
    const s = st2.shijing || {};
    ok('P13 停留够久后翻章，记下一条样本（约 50 秒）',
      s.n === 1 && s.sec >= 45 && s.sec <= 60, JSON.stringify(st2));

    /* P14 样本立刻反映到目录的估算上（读数从字数口径切到实测） */
    await p.click('[data-action="reader-catalog"]');
    await p.waitForSelector('#catalogList li');
    const e = await p.evaluate(() => {
      const el = document.querySelector('.cat-eta');
      return { cal: !!(el && el.querySelector('.eta-cal')), title: (el && el.getAttribute('title')) || '' };
    });
    /* 1 次样本还不够校准（要 ≥2 次），这里应当仍是字数口径 */
    ok('P14 只有 1 次样本时目录仍按字数估', !e.cal, JSON.stringify(e));
    await ctx.close();
  }

  /* P15 长时停留（开着页面去吃饭）不计入：超过 30 分钟作废 */
  {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await p.addInitScript((st) => { localStorage.setItem('mojuan.state.v1', JSON.stringify(st)); }, seed());
    await p.goto(FILE + '#/reader/shijing/10', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="reader-next"]');
    await p.evaluate(() => {
      const base = Date.now();
      Date.now = () => base + 50 * 60000;   /* 50 分钟 */
    });
    await p.click('[data-action="reader-next"]');
    await p.waitForTimeout(500);
    const st = await p.evaluate(() => (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').pace) || {});
    ok('P15 在一章上停了 50 分钟（大概是走开了），不计入样本',
      !st.shijing || st.shijing.n === 0, JSON.stringify(st));
    await ctx.close();
  }

  /* P16 听书时长的不能混进读速样本 */
  {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await p.addInitScript((st) => {
      /* 假语音：念住不放，模拟一直在听 */
      const S = {
        paused: false, speaking: true, getVoices() { return []; },
        addEventListener() {}, removeEventListener() {}, resume() {}, pause() {}, cancel() { S.speaking = false; },
        speak(u) {
          S.speaking = true;
          setTimeout(() => { try { u.onboundary && u.onboundary({ charIndex: 0 }); } catch (e) { /* 忽略 */ } }, 30);
        }
      };
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => S });
      window.speechSynthesis = S;
      localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
    }, seed());
    await p.goto(FILE + '#/reader/shijing/10', { waitUntil: 'load' });
    await p.waitForSelector('[data-action="toggle-tts"]');
    await p.click('[data-action="toggle-tts"]');
    await p.waitForSelector('#listen', { timeout: 8000 });
    await p.click('#listenPlay').catch(() => {});
    await p.waitForTimeout(300);
    await p.evaluate(() => {
      const base = Date.now();
      Date.now = () => base + 120000;
    });
    /* 听书面板盖在阅读器上，翻章按钮点不到，直接走 DOM 点击 */
    await p.evaluate(() => { const b = document.querySelector('[data-action="reader-next"]'); if (b) b.click(); });
    await p.waitForTimeout(600);
    const st = await p.evaluate(() => ({
      pace: (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').pace) || {},
      hash: location.hash
    }));
    /* 先确认这一下真的翻章了，否则「没有样本」只是没点着 */
    ok('P16 听书时翻章照常生效（第 11 章）', /\/11$/.test(st.hash), st.hash);
    ok('P17 边听边读时的停留时长不计入读速样本',
      !st.pace.shijing || st.pace.shijing.n === 0, JSON.stringify(st.pace));
    await ctx.close();
  }

  await browser.close();
  console.log('\n' + (fail ? '✗ ' + fail + ' 条未通过' : '全部通过') + '（' + pass + ' 通过 / ' + fail + ' 失败）');
  process.exit(fail ? 1 : 0);
})();
