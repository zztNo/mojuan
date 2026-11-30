/* 墨卷 · 在线书整本缓存（离线全书）专项
   假书源 + 12 章，验证：并发取全、落盘 IndexedDB、断网重开仍可读、
   可中途取消、重跑不重复请求、目录抽屉给出已存章数。 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* 书源脚本：12 章，可配延迟与「坏掉」模式（模拟断网后无法取章） */
const SOURCE = (opts) => `
  window.__calls = [];
  window.__badCalls = 0;
  const N = ${opts.total};
  const meta = {
    id: 'cache:b1', sourceId: 'cache', title: '缓存探针卷', author: '某人', online: true,
    desc: '测试整本缓存', words: '1万字', chars: 2000,
    chapters: Array.from({ length: N }, (_, i) => ({ no: i + 1, title: '第' + (i + 1) + '章' }))
  };
  MJ.sources.register({
    id: 'cache', name: '缓存探针源', desc: '测试', online: true,
    metasSync: () => [meta],
    getChapter: async (id, no) => {
      ${opts.broken ? 'window.__badCalls += 1; throw new Error("offline");' : ''}
      window.__calls.push(no);
      await new Promise((r) => setTimeout(r, ${opts.delay}));
      return ['第' + no + '章 缓存正文第一段，内容足够长以便校验渲染。', '第二段。'];
    }
  });
`;

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  await p.goto(FILE, { waitUntil: 'load' });
  await p.waitForTimeout(600);
  await p.evaluate(SOURCE({ total: 12, delay: 40, broken: false }));
  await p.evaluate(() => { location.hash = '#/reader/cache:b1/1'; });
  await p.waitForTimeout(800);

  console.log('\n[一] 缓存全本');
  const openPanel = async () => {
    await p.evaluate(() => { const b = document.querySelector('[data-action="reader-settings"]'); if (b) b.click(); });
    await p.waitForTimeout(400);
  };
  await openPanel();
  const entry = await p.evaluate(() => {
    const b = document.querySelector('[data-action="cache-book"]');
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    return b.textContent.trim();
  });
  ok('CA0 读墨设置里有「离线全书」入口', !!entry && /离线全书/.test(entry), JSON.stringify(entry));

  /* 点下去后立刻量进度条：它必须马上出现，不能等缓存跑完才报 */
  await p.evaluate(() => { const b = document.querySelector('[data-action="cache-book"]'); if (b) b.click(); });
  await p.waitForTimeout(120);
  const bar = await p.evaluate(() => {
    const el = document.getElementById('cacheBar');
    return el ? { text: el.textContent.replace(/\s+/g, ' ').trim(), w: el.querySelector('.cb-track i').style.width } : null;
  });
  ok('CA1 点击后出现进度条，文案带总数', !!bar && /\/12/.test(bar.text), JSON.stringify(bar));

  /* 缓存跑到一半时点取消，另开一本验证（先测取消，再测全量） */
  await p.waitForFunction(() => !document.getElementById('cacheBar'), null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(300);
  const full = await p.evaluate(async () => {
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
    const rec = await new Promise((res, rej) => {
      const rq = indexedDB.open('mojuan-lib', 1);
      rq.onsuccess = () => {
        const db = rq.result;
        const g = db.transaction('books', 'readonly').objectStore('books').get('cache:b1');
        g.onsuccess = () => { db.close(); res(g.result); };
        g.onerror = () => rej(g.error);
      };
      rq.onerror = () => rej(rq.error);
    });
    const withBody = rec && rec.chapters ? rec.chapters.filter((c) => c && c.paras && c.paras.length).length : 0;
    return { calls: window.__calls.length, uniq: new Set(window.__calls).size, off: (st.offline || {})['cache:b1'], withBody };
  });
  ok('CA2 12 章全部取回且不重复请求', full.uniq === 12 && full.calls === 12, JSON.stringify(full));
  ok('CA3 正文真的落进 IndexedDB', full.withBody === 12, 'withBody=' + full.withBody);
  ok('CA4 缓存结果记进 state.offline', !!full.off && full.off.done === 12 && full.off.total === 12, JSON.stringify(full.off));

  /* 重跑一次：已有正文的章不该再发请求 */
  await openPanel();
  await p.evaluate(() => { const b = document.querySelector('[data-action="cache-book"]'); if (b) b.click(); });
  await p.waitForTimeout(1200);
  const again = await p.evaluate(() => window.__calls.length);
  ok('CA5 再点一次不重复抓已缓存的章', again === 12, 'calls=' + again);

  console.log('\n[二] 断网重开');
  /* 换一个「必失败」的同名源：模拟没网。缓存过的章必须照样读得出来 */
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForTimeout(300);
  /* 多语句脚本要走 eval：evaluate 传字符串只当单个表达式求值 */
  await p.evaluate((code) => { (0, eval)(code); }, SOURCE({ total: 12, delay: 10, broken: true }));
  await p.evaluate(() => { location.hash = '#/reader/cache:b1/10'; });
  await p.waitForTimeout(1400);
  const off = await p.evaluate(() => ({
    text: (document.querySelector('.reader-body') || {}).textContent || '',
    bad: window.__badCalls,
    retry: !!document.querySelector('[data-action="reader-retry"]')
  }));
  ok('CA6 断网时第 10 章仍显示缓存正文', /第10章 缓存正文/.test(off.text), JSON.stringify(off.text.slice(0, 80)));
  ok('CA7 命中缓存就不再发请求', off.bad === 0 && !off.retry, 'badCalls=' + off.bad);

  /* 目录抽屉给出已存章数 */
  await p.evaluate(() => { const b = document.querySelector('[data-action="reader-catalog"]'); if (b) b.click(); });
  await p.waitForTimeout(500);
  const cat = await p.evaluate(() => {
    const el = document.querySelector('.cat-off');
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  });
  ok('CA8 目录里写明「已存本机 12/12 章」', /已存本机 12\/12/.test(cat), JSON.stringify(cat));
  await p.evaluate(() => { const b = document.querySelector('[data-action="panel-close"]'); if (b) b.click(); });
  await p.waitForTimeout(200);

  console.log('\n[三] 中途取消');
  /* 新增一本 24 章、每章 150ms，点缓存后马上取消 */
  await p.evaluate(() => {
    const N = 24;
    const meta = {
      id: 'cache:b2', sourceId: 'cache2', title: '慢速探针卷', online: true,
      desc: '取消测试', words: '2万字', chapters: Array.from({ length: N }, (_, i) => ({ no: i + 1, title: '第' + (i + 1) + '章' }))
    };
    window.__slow = 0;
    MJ.sources.register({
      id: 'cache2', name: '慢速源', desc: 't', online: true,
      metasSync: () => [meta],
      getChapter: async (id, no) => {
        window.__slow += 1;
        await new Promise((r) => setTimeout(r, 150));
        return ['第' + no + '章 慢速正文。'];
      }
    });
  });
  await p.evaluate(() => { location.hash = '#/reader/cache:b2/1'; });
  await p.waitForTimeout(600);
  await openPanel();
  await p.evaluate(() => { const b = document.querySelector('[data-action="cache-book"]'); if (b) b.click(); });
  await p.waitForTimeout(400);
  const stopBtn = await p.evaluate(() => {
    const b = document.querySelector('#cacheBar .cb-stop');
    if (!b) return false;
    b.click();
    return true;
  });
  ok('CA9 进度条上有「取消」', stopBtn === true);
  await p.waitForFunction(() => !document.getElementById('cacheBar'), null, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(600);
  const cancelled = await p.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}');
    return { calls: window.__slow, off: (st.offline || {})['cache:b2'], bar: !!document.getElementById('cacheBar') };
  });
  ok('CA10 取消后立刻停下，不再继续抓', cancelled.calls < 24, 'calls=' + cancelled.calls);
  ok('CA11 取消也保留了已完成的部分', !!cancelled.off && cancelled.off.done > 0 && cancelled.off.done < 24,
    JSON.stringify(cancelled.off));
  ok('CA12 取消后进度条收起', cancelled.bar === false);

  ok('CA13 全程无控制台错误', errs.length === 0, errs.join(' | '));

  /* 目录留档：把界面截下来，方便人工看一眼进度条与目录提示 */
  console.log('\n缓存专项：' + pass + ' PASS / ' + fail + ' FAIL');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
