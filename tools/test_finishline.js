/* 墨卷 · 读竟卡上的「这一卷最想留下的一句」
   覆盖：取的是最早留下的一条（按 time，不按章序）、只有批注没原文的跳过、
   卡高随行数长（1/2/3 行）、超三行收省略号、无摘记时仍是 1080×920、
   引文真画上了（像素）、换纸色后仍在、读屏标签里也念出来、tip 文案两态。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

const LONG = '昔者庄周梦为胡蝶，栩栩然胡蝶也，自喻适志与，不知周也。俄然觉，则蘧蘧然周也。'
  + '不知周之梦为胡蝶与，胡蝶之梦为周与？周与胡蝶，则必有分矣。此之谓物化。'
  + '且夫水之积也不厚，则其负大舟也无力。覆杯水于坳堂之上，则芥为之舟；置杯焉则胶，水浅而舟大也。'
  + '风之积也不厚，则其负大翼也无力。故九万里则风斯在下矣，而后乃今培风。';

/* addInitScript 只序列化函数本体，闭包里的 LONG 传不进去，必须当参数递过来 */
function seed(arg) {
  const theme = (arg && arg.theme) || 'day';
  const LONG = (arg && arg.long) || '';
  if (localStorage.getItem('mojuan.state.v1')) return;
  const t = Date.now() - 86400000 * 4;
  localStorage.setItem('mojuan.state.v1', JSON.stringify({
    v: 5, shelf: ['q1', 'q2', 'q3', 'q4'],
    progress: {
      q1: { ch: 3, pct: 1, updated: t }, q2: { ch: 3, pct: 1, updated: t },
      q3: { ch: 3, pct: 1, updated: t }, q4: { ch: 3, pct: 1, updated: t }
    },
    settings: { pageMode: 'scroll', theme, paper: theme === 'night' ? 'night' : 'xuan' },
    readEvents: [{ t, id: 'q1', ch: 1 }, { t: t + 1000, id: 'q1', ch: 3 }],
    annotations: {
      /* 最早留下的是第 3 章那条（time 1）——若按章序取，会错取第 1 章那条 */
      q1: [
        { ch: 1, pi: 0, text: '关关雎鸠，在河之洲。', note: '批：起手就入景。', color: 'red', time: 31 },
        { ch: 2, pi: 1, text: '求之不得，寤寐思服。', note: '', color: 'jade', time: 22 },
        { ch: 3, pi: 0, text: '桃之夭夭，灼灼其华。', note: '', color: 'red', time: 1 }
      ],
      /* 只有空白原文的摘记：不该当成「一句」 */
      q2: [{ ch: 1, pi: 0, text: '   ', note: '只有批注，没原文', color: 'red', time: 5 }],
      /* 超长：卡上最多三行，多的收省略号 */
      q3: [{ ch: 1, pi: 0, text: LONG, note: '', color: 'red', time: 7 }],
      /* 一句短的：一行就够，卡不该白白拉长 */
      q4: [{ ch: 2, pi: 0, text: '学而时习之。', note: '', color: 'red', time: 3 }]
    }
  }));
}

const reg = () => window.MJ.sources.register({
  id: 'wn:linetest', name: '留句测试源', online: true, enabled: true,
  metasSync: () => ['q1', 'q2', 'q3', 'q4'].map((id, i) => ({
    id, sourceId: 'wn:linetest', title: ['诗经', '论语', '庄子', '学而'][i],
    author: '佚名', category: '古籍', online: true, words: '1.2万',
    chapters: [{ no: 1, title: '一' }, { no: 2, title: '二' }, { no: 3, title: '三' }]
  })),
  getChapterSync: () => ['正文一句。'],
  getChapterNotes: () => []
});

const openReader = async (p, hash) => {
  await p.evaluate(reg);
  await p.waitForTimeout(400);
  await p.evaluate((h) => { location.hash = h; }, hash);
  await p.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  /* 书的卷目要等源把 metas 送齐才认得出这是末章，末章才有合卷入口 */
  await p.waitForSelector('[data-action="finish-book"]', { timeout: 8000 });
  await p.waitForTimeout(260);
};

/* 打开某卷的读竟卡，回来：画布尺寸、读屏标签、tip、以及引文一带有没有墨 */
const openCard = async (p, id) => {
  await openReader(p, '#/reader/' + id + '/3');
  /* 按钮在纸尾，滚动模式下可能被底部进度条压住：直接派发点击，只验行为 */
  await p.evaluate(() => {
    const btn = document.querySelector('[data-action="finish-book"]');
    if (btn) btn.click();
  });
  await p.waitForSelector('#finishCard', { timeout: 5000 });
  await p.waitForTimeout(300);
  const info = await p.evaluate(() => {
    const root = document.querySelector('#finishCard');
    const cv = root.querySelector('#finishCanvas');
    const g = cv.getContext('2d');
    /* 引文一带：y 712–742（首行字身所在），x 300 往右。
       这一带在无引文的卡上是空白——日期在 654、落款横线在 744 以下，
       只有「最想留下的一句」会在这里落墨 */
    const lum = (d) => d[0] * 0.299 + d[1] * 0.587 + d[2] * 0.114;
    const onDark = lum(g.getImageData(6, 6, 1, 1).data) < 128;   /* 夜墨纸：数浅字，反过来 */
    let ink = 0;
    const y0 = 712, y1 = Math.min(742, cv.height);
    for (let y = y0; y < y1; y += 2) {
      for (let x = 300; x < 1040; x += 2) {
        const v = lum(g.getImageData(x, y, 1, 1).data);
        if (onDark ? v > 120 : v < 120) ink++;
      }
    }
    return {
      w: cv.width, h: cv.height, ink,
      label: cv.getAttribute('aria-label'),
      tip: root.querySelector('.qc-tip').textContent.trim(),
      corner: Array.from(g.getImageData(6, 6, 1, 1).data).slice(0, 3),
      url: cv.toDataURL('image/png')
    };
  });
  return info;
};

const closeCard = async (p) => {
  await p.evaluate(() => document.querySelector('[data-action="finish-close"]').click());
  await p.waitForTimeout(280);
};

(async () => {
  const errs = [];
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.addInitScript(seed, { theme: 'day', long: LONG });
  await p.goto(FILE + '#/me', { waitUntil: 'load' });

  console.log('\n[一] 取哪一句：最早留下的那条');
  const a = await openCard(p, 'q1');
  ok('L1 读屏标签里有「最想留下的一句」', /最想留下的一句/.test(a.label), a.label);
  ok('L2 取的是 time 最小的那条（第 3 章），不是第 1 章那条', /灼灼其华/.test(a.label) && !/雎鸠/.test(a.label), a.label);
  ok('L3 一句九字排成一行，卡高 1056', a.h === 1000 + 56 && a.w === 1080, a.w + '×' + a.h);
  ok('L4 引文真画在纸上了', a.ink > 30, String(a.ink));
  ok('L5 tip 说清这是最早留下的那条', /最早留下的一条摘记/.test(a.tip), a.tip);
  ok('L6 卡不是空白（画了不少东西）', a.url.length > 20000, String(a.url.length));

  await p.evaluate(() => document.querySelector('[data-action="finish-theme"]').click());
  await p.waitForTimeout(280);
  const a2 = await p.evaluate(() => {
    const cv = document.querySelector('#finishCanvas');
    const g = cv.getContext('2d');
    let ink = 0;
    for (let y = 712; y < Math.min(742, cv.height); y += 2) {
      for (let x = 300; x < 1040; x += 2) {
        const d = g.getImageData(x, y, 1, 1).data;
        if (d[0] * 0.299 + d[1] * 0.587 + d[2] * 0.114 > 120) ink++;   /* 夜墨纸：数浅字 */
      }
    }
    return { h: cv.height, ink, corner: Array.from(g.getImageData(6, 6, 1, 1).data).slice(0, 3) };
  });
  ok('L7 换夜墨后高度不变', a2.h === 1056, String(a2.h));
  ok('L8 夜墨上的句子是浅色的，仍在原处', a2.ink > 30 && a2.corner[0] < 60, a2.ink + ' / ' + a2.corner[0]);
  await closeCard(p);

  console.log('\n[二] 没有原文：不给一句，卡也不拉长');
  const b = await openCard(p, 'q2');
  ok('L9 只有空白原文的摘记不算一句', b.h === 920, String(b.h));
  ok('L10 读屏标签里没有「最想留下的一句」', !/最想留下的一句/.test(b.label), b.label);
  ok('L11 引文一带干净的（没墨）', b.ink === 0, String(b.ink));
  ok('L12 tip 改成提示怎么加一句', /还没留下摘记/.test(b.tip), b.tip);
  await closeCard(p);

  console.log('\n[三] 长句：最多三行，多的收省略号');
  const c = await openCard(p, 'q3');
  ok('L13 两百字压成三行，卡高 1168', c.h === 1000 + 3 * 56, String(c.h));
  ok('L14 三行都画上了（墨比一行时多）', c.ink > a.ink * 2, c.ink + ' vs ' + a.ink);
  ok('L15 读屏标签念的是全文，不是截断后的', /物化/.test(c.label) && /培风/.test(c.label), c.label.slice(0, 40));
  await closeCard(p);

  console.log('\n[四] 短句与老卡尺寸');
  const d = await openCard(p, 'q4');
  ok('L16 短句也是一行高', d.h === 1056, String(d.h));
  ok('L17 短句取的对', /学而时习之/.test(d.label), d.label);
  await closeCard(p);

  /* 无任何摘记的卷：卡还是原来那张 1080×920。
     不能用「页面里改 localStorage 再 reload」——离开页面时 save() 会把改动盖回去，
     另开一个 context 从种子写起才干净。 */
  console.log('\n[五] 一条摘记都没有');
  const ctx2 = await browser.newContext({ viewport: { width: 430, height: 940 } });
  const p5 = await ctx2.newPage();
  p5.on('pageerror', (x) => errs.push('PAGEERROR ' + x.message));
  await p5.addInitScript(() => {
    if (localStorage.getItem('mojuan.state.v1')) return;
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['q4'], progress: { q4: { ch: 3, pct: 1, updated: Date.now() } },
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      readEvents: [{ t: Date.now() - 86400000, id: 'q4', ch: 1 }],
      annotations: { q4: [] }
    }));
  });
  await p5.goto(FILE + '#/me', { waitUntil: 'load' });
  await p5.waitForTimeout(300);
  await p5.evaluate(reg);
  await p5.waitForTimeout(150);
  await p5.evaluate(() => { location.hash = '#/reader/q4/3'; });
  await p5.waitForSelector('#readerBody .reader-paper p', { timeout: 8000 });
  await p5.waitForTimeout(240);
  await p5.click('[data-action="finish-book"]');
  await p5.waitForSelector('#finishCard', { timeout: 5000 });
  await p5.waitForTimeout(300);
  const e = await p5.evaluate(() => {
    const root = document.querySelector('#finishCard');
    const cv = root.querySelector('#finishCanvas');
    const g = cv.getContext('2d');
    let ink = 0;
    const onDark = g.getImageData(6, 6, 1, 1).data[0] < 128;
    for (let y = 712; y < Math.min(742, cv.height); y += 2) {
      for (let x = 300; x < 1040; x += 2) {
        const dd = g.getImageData(x, y, 1, 1).data;
        const v = dd[0] * 0.299 + dd[1] * 0.587 + dd[2] * 0.114;
        if (onDark ? v > 120 : v < 120) ink++;
      }
    }
    return { h: cv.height, ink, label: cv.getAttribute('aria-label') };
  });
  ok('L18 没有摘记时卡高回到 920', e.h === 920, String(e.h));
  ok('L19 没有摘记时也不写那一行小字', e.ink === 0, String(e.ink));
  ok('L20 读屏标签里也没有这一句', !/最想留下的一句/.test(e.label), e.label);

  await browser.close();
  ok('L21 全程没有页面报错', errs.length === 0, errs.join(' | '));
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
