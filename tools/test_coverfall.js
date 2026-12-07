/* 墨卷 · 封面兜底
   覆盖：书源缺印字/作者/封面色时不出「undefined」、缺色落回墨绿、
   自定义印字与配色照旧、坏颜色（想拼进 SVG 的）被挡下、rgb() 仍放行、
   详情页封面同一个口。 */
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

/* 四卷：一缺全、一带全、一坏色、一 rgb() */
function seedSource() {
  const base = (id, title, extra) => Object.assign({
    id, sourceId: 'wn:cf', title, category: '文学', online: true,
    chapters: [{ no: 1, title: '第一章' }]
  }, extra || {});
  window.MJ.sources.register({
    id: 'wn:cf', name: '封面兜底源', desc: '测试用', online: true, enabled: true,
    metasSync: () => [
      /* 只给书名：印字、作者、两个颜色全缺 */
      base('c1', '山月记'),
      /* 什么都不缺 */
      base('c2', '雪国', { author: '川端', seal: '雪', color: '#123456', color2: '#654321' }),
      /* 颜色想拼出属性：必须落回墨绿 */
      base('c3', '边城', { seal: '边', color: '#fff" onload="alert(1)', color2: '#111' }),
      /* 连分类都没有：元信息行不该印 undefined */
      { id: 'c5', sourceId: 'wn:cf', title: '论语', online: true, chapters: [{ no: 1, title: '第一章' }] },
      /* rgb() 写法也是正经颜色，不该被挡 */
      base('c4', '庄子', { seal: '庄', color: 'rgb(10, 20, 30)', color2: 'rgba(40, 50, 60, 1)' })
    ],
    getChapterSync: (id, no) => [id + '第' + no + '章第1句。'],
    getChapterNotes: () => []
  });
}

function seed() {
  if (localStorage.getItem('mojuan.state.v1')) return;
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['c1', 'c2', 'c3', 'c4', 'c5'], progress: {},
    settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2 },
    seconds: 0, readLog: {}, readEvents: [], bookmarks: {},
    checkin: { last: '', streak: 0, days: 0, hist: [] }, annotations: {}, finished: {}
  }));
}

const newPage = async (browser, errs) => {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed);
  await p.goto(FILE, { waitUntil: 'load' });
  await p.evaluate(seedSource);
  await p.evaluate(() => { location.hash = '#/shelf'; });
  await p.waitForSelector('.book-card', { timeout: 15000 });
  await p.waitForTimeout(500);
  return p;
};

const card = (p, id) => p.evaluate((bid) => {
  const el = document.querySelector(`.book-card[data-id="${bid}"]`);
  if (!el) return null;
  const stops = Array.from(el.querySelectorAll('.cover-art stop')).map((s) => s.getAttribute('stop-color'));
  return {
    html: el.innerHTML,
    seal: (el.querySelector('.cover-seal') || {}).textContent || '',
    author: (el.querySelector('.cover-author') || {}).textContent || '',
    title: (el.querySelector('.cover-title') || {}).textContent || '',
    stops
  };
}, id);

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const p = await newPage(browser, errs);

  console.log('\n[一] 书源什么都缺：不印 undefined');
  const a = await card(p, 'c1');
  ok('A1 书卡画出来了', !!a, '(没有这张卡)');
  ok('A2 印字退回书名首字「山」', a.seal === '山', a.seal);
  ok('A3 作者退回「佚名」', a.author === '佚名', a.author);
  ok('A4 书名照旧', a.title === '山月记', a.title);
  ok('A5 整张卡里没有 undefined 字样', !/undefined/.test(a.html), (a.html.match(/undefined/g) || []).length + ' 处');
  ok('A5b 书卡元信息退回「佚名 · 文学」',
    /佚名 · 文学/.test(a.html), (a.html.match(/bm-text[^<]*<\/span>/) || [''])[0]);
  ok('A6 缺色落回墨绿', a.stops[0] === '#2f4f46' && a.stops[1] === '#1b2f2a', a.stops.join(' → '));

  const a5 = await card(p, 'c5');
  ok('A7 连分类都没有时写「佚名 · 未分类」',
    a5 && /佚名 · 未分类/.test(a5.html), a5 && (a5.html.match(/bm-text[^<]*<\/span>/) || [''])[0]);

  console.log('\n[二] 什么都不缺的：一个字节不改');
  const b = await card(p, 'c2');
  ok('B1 印字仍是书源自带的「雪」', b.seal === '雪', b.seal);
  ok('B2 作者仍是「川端」', b.author === '川端', b.author);
  ok('B3 两个颜色原样落地', b.stops[0] === '#123456' && b.stops[1] === '#654321', b.stops.join(' → '));

  console.log('\n[三] 想拼进 SVG 的坏颜色被挡下');
  const c = await card(p, 'c3');
  ok('C1 印字与书名没被牵连', c.seal === '边' && c.title === '边城', c.seal + ' / ' + c.title);
  ok('C2 坏颜色落回墨绿', c.stops[0] === '#2f4f46', c.stops[0]);
  ok('C3 另一半是好颜色，照用', c.stops[1] === '#111', c.stops[1]);
  ok('C4 没有 onload / alert 这类东西被拼进页面',
    !/onload=/.test(c.html) && !/alert\(/.test(c.html), (c.html.match(/onload=|alert\(/g) || []).join(','));

  console.log('\n[四] rgb() 也是正经颜色，不该被挡');
  const d = await card(p, 'c4');
  ok('D1 rgb() 原样落地', d.stops[0].replace(/\s/g, '') === 'rgb(10,20,30)', d.stops[0]);
  ok('D2 rgba() 也放行', /^rgba\(40,\s*50,\s*60,\s*1\)$/.test(d.stops[1].replace(/\s+/g, ' ')), d.stops[1]);

  console.log('\n[五] 详情页的封面走同一个口');
  await p.evaluate(() => { location.hash = '#/book/c1'; });
  await p.waitForTimeout(700);
  const hero = await p.evaluate(() => {
    const el = document.querySelector('.detail-cover .cover');
    if (!el) return null;
    return {
      seal: (el.querySelector('.cover-seal') || {}).textContent || '',
      author: (el.querySelector('.cover-author') || {}).textContent || '',
      html: el.innerHTML
    };
  });
  ok('E1 详情页封面也在', !!hero, '(没找到封面)');
  ok('E2 详情页同样不印 undefined', hero && hero.seal === '山' && !/undefined/.test(hero.html),
    hero && hero.seal + ' / ' + ((hero.html.match(/undefined/g) || []).length));

  ok('Z 全程无脚本报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  console.log('\n' + (fail ? '✗ ' : '✓ ') + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
