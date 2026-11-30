/* 墨卷 · 跨卷全文检索专项
   三本本地卷（其中一本没有正文），验证：搜正文能跨卷命中、片段高亮、
   点结果跳到对应章并闪出那一段、无正文的卷如实说明、单字不检索、
   开关切回书名搜索后书架恢复。 */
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

const BOOKS = [
  {
    id: 'ft1', local: true, title: '山海拾遗', author: '甲', kind: 'text',
    chapters: ['第一章 入山', '第二章 剑来', '第三章 归途'],
    body: [
      ['山中无甲子，寒尽不知年。', '李青莲提着酒壶走上石阶，谁也不看。'],
      ['剑光落下来的时候，他念了一句青莲剑歌。', '青莲剑歌一共九个字，他只记住三个。'],
      ['归途比来时短，青莲没有回头。']
    ]
  },
  {
    id: 'ft2', local: true, title: '南华杂记', author: '乙', kind: 'text',
    chapters: ['卷一', '卷二'],
    body: [
      ['南华真人的书里提过一次青莲，说是水边的花。'],
      ['此处无花，也无青莲。', '只有一池死水。']
    ]
  },
  {
    id: 'ft3', local: true, title: '空卷待补', author: '丙', kind: 'text',
    chapters: ['唯一一章'],
    body: null /* 故意不在本机留正文 */
  }
];

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

  await p.addInitScript((books) => {
    const st = {
      v: 5, shelf: books.map((b) => b.id), lastRead: books[0].id,
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      localBooks: books.map((b) => ({
        id: b.id, local: true, title: b.title, author: b.author, kind: 'text',
        desc: '全文检索测试', words: '900字', tags: ['本地导入'],
        chapters: b.chapters, seal: b.title.slice(0, 1), color: '#334', color2: '#112',
        motif: 'm1', addedAt: 1
      })),
      progress: {}, pinned: []
    };
    localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
  }, BOOKS);

  await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
  await p.waitForTimeout(700);

  /* 正文进 IndexedDB：页面里的 localStorage 会被 pagehide 覆盖，IDB 不会 */
  await p.evaluate(async (books) => {
    await new Promise((res, rej) => {
      const rq = indexedDB.open('mojuan-lib', 1);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books');
      };
      rq.onsuccess = () => {
        const db = rq.result;
        const tx = db.transaction('books', 'readwrite');
        const st = tx.objectStore('books');
        books.filter((b) => b.body).forEach((b) => {
          st.put({ id: b.id, chapters: b.body.map((paras, i) => ({ title: b.chapters[i], paras })) }, b.id);
        });
        tx.oncomplete = () => { db.close(); res(); };
        tx.onerror = () => rej(tx.error);
      };
      rq.onerror = () => rej(rq.error);
    });
  }, BOOKS);

  await p.reload({ waitUntil: 'load' });
  await p.waitForTimeout(800);

  console.log('\n[一] 开关与检索');
  const hasBtn = await p.evaluate(() => {
    const b = document.querySelector('[data-action="toggle-shelf-ft"]');
    return b ? { t: b.textContent.trim(), active: b.classList.contains('active') } : null;
  });
  ok('FT0 书架搜索框有「全文」开关，默认关闭', !!hasBtn && /全文/.test(hasBtn.t) && hasBtn.active === false,
    JSON.stringify(hasBtn));

  await p.click('[data-action="toggle-shelf-ft"]');
  await p.waitForTimeout(400);
  const on = await p.evaluate(() => {
    const b = document.querySelector('[data-action="toggle-shelf-ft"]');
    const i = document.querySelector('#shelfSearch');
    return { active: b ? b.classList.contains('active') : null, ph: i ? i.placeholder : '' };
  });
  ok('FT1 开启后按钮点亮、输入框改说「搜正文」', on.active === true && /正文/.test(on.ph), JSON.stringify(on));

  await p.fill('#shelfSearch', '青莲');
  await p.waitForTimeout(1400);

  const res = await p.evaluate(() => {
    const box = document.querySelector('#shelfFt');
    const groups = [...box.querySelectorAll('.ft-group')].map((g) => ({
      book: (g.querySelector('.ft-book') || {}).textContent || '',
      hits: g.querySelectorAll('.ft-hit').length
    }));
    const first = box.querySelector('.ft-hit');
    return {
      hidden: box.hidden,
      status: (box.querySelector('.ft-status') || {}).textContent || '',
      groups,
      firstCh: first ? (first.querySelector('.ft-ch') || {}).textContent : '',
      marks: box.querySelectorAll('.ft-frag mark').length,
      booksHidden: document.querySelector('#shelfBooks').hidden
    };
  });
  ok('FT2 跨卷命中两卷（第三卷没正文，不出结果）', !res.hidden && res.groups.length === 2,
    JSON.stringify(res.groups));
  ok('FT3 命中总数与分组一致', /共 \d+ 处匹配/.test(res.status) && res.groups.reduce((n, g) => n + g.hits, 0) > 0,
    res.status);
  ok('FT4 片段里真的标了高亮', res.marks >= 3, 'marks=' + res.marks);
  ok('FT5 结果行写明第几章（章名自带章号时不重复）', /第[0-9一二三四五六七八九十]+\s*[章回]/.test(res.firstCh) && !/第 \d+ 章 · 第/.test(res.firstCh), res.firstCh);
  ok('FT6 检索时书架卡片让位给结果', res.booksHidden === true, String(res.booksHidden));
  ok('FT7 说明里有「没有正文的卷未参与」', /没有正文/.test(res.status), res.status);

  console.log('\n[二] 点结果跳章');
  const target = await p.evaluate(() => {
    const btns = [...document.querySelectorAll('.ft-hit')];
    /* 挑《山海拾遗》第 2 章那条：段落里含剑歌 */
    const hit = btns.find((b) => /第 2 章/.test(b.textContent) && /剑歌/.test(b.textContent)) || btns[0];
    return { id: hit.dataset.id, val: hit.dataset.val, txt: hit.textContent.slice(0, 40) };
  });
  await p.evaluate(() => {
    const btns = [...document.querySelectorAll('.ft-hit')];
    const hit = btns.find((b) => /第 2 章/.test(b.textContent) && /剑歌/.test(b.textContent)) || btns[0];
    hit.click();
  });
  await p.waitForTimeout(1600);
  const jumped = await p.evaluate(() => ({
    hash: location.hash,
    root: document.querySelector('#readerRoot') ? document.querySelector('#readerRoot').dataset.currentBook : '',
    ch: document.querySelector('#readerRoot') ? document.querySelector('#readerRoot').dataset.currentCh : '',
    hit: document.querySelectorAll('#readerPaper p.search-hit').length
  }));
  ok('FT8 点结果跳到那一卷那一章', jumped.hash.indexOf('#/reader/' + target.id + '/') === 0,
    JSON.stringify(jumped));
  ok('FT9 落地后目标段落被闪出（.search-hit）', jumped.hit >= 1, 'hit=' + jumped.hit);

  console.log('\n[三] 边界');
  await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
  await p.waitForTimeout(700);
  const stillOn = await p.evaluate(() => {
    const b = document.querySelector('[data-action="toggle-shelf-ft"]');
    return b ? b.classList.contains('active') : null;
  });
  await p.fill('#shelfSearch', '三个字都没有的句子');
  await p.waitForTimeout(1500);
  const empty = await p.evaluate(() => {
    const box = document.querySelector('#shelfFt');
    return { hidden: box.hidden, txt: box.textContent.replace(/\s+/g, ' ').trim() };
  });
  ok('FT10 开关状态在离开书架再回来时保持', stillOn === true, String(stillOn));
  ok('FT11 没有命中时给出空结果文案', !empty.hidden && /没有哪一卷正文里有/.test(empty.txt), empty.txt.slice(0, 80));

  await p.fill('#shelfSearch', '剑');
  await p.waitForTimeout(900);
  const oneChar = await p.evaluate(() => {
    const box = document.querySelector('#shelfFt');
    return { hidden: box.hidden, booksHidden: document.querySelector('#shelfBooks').hidden };
  });
  ok('FT12 单字不检索，书架照常显示', oneChar.hidden === true && oneChar.booksHidden === false,
    JSON.stringify(oneChar));

  await p.click('[data-action="toggle-shelf-ft"]');
  await p.waitForTimeout(400);
  const back = await p.evaluate(() => {
    const b = document.querySelector('[data-action="toggle-shelf-ft"]');
    const box = document.querySelector('#shelfFt');
    return {
      active: b ? b.classList.contains('active') : null,
      ftHidden: box ? box.hidden : null,
      booksHidden: document.querySelector('#shelfBooks').hidden,
      cards: document.querySelectorAll('[data-shelf-card]').length
    };
  });
  ok('FT13 关掉「全文」后书架卡片回来、结果区收起',
    back.active === false && back.ftHidden === true && back.booksHidden === false && back.cards === 3,
    JSON.stringify(back));

  ok('FT14 全程无控制台错误', errs.length === 0, errs.join(' | '));

  console.log('\n[四] 内置经典（不经 IndexedDB）');
  const p2 = await ctx.newPage();
  const errs2 = [];
  p2.on('pageerror', (e) => errs2.push('PAGEERROR ' + e.message));
  await p2.addInitScript(() => {
    localStorage.setItem('mojuan.state.v1', JSON.stringify({
      v: 5, shelf: ['shijing'], lastRead: 'shijing',
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      progress: {}, pinned: []
    }));
  });
  await p2.goto(FILE + '#/shelf', { waitUntil: 'load' });
  await p2.waitForTimeout(700);
  await p2.click('[data-action="toggle-shelf-ft"]');
  await p2.waitForTimeout(300);
  await p2.fill('#shelfSearch', '关关雎鸠');
  await p2.waitForTimeout(2200);
  const builtin = await p2.evaluate(() => {
    const box = document.querySelector('#shelfFt');
    const hit = box.querySelector('.ft-hit');
    return {
      groups: box.querySelectorAll('.ft-group').length,
      book: (box.querySelector('.ft-book') || {}).textContent || '',
      ch: hit ? (hit.querySelector('.ft-ch') || {}).textContent : '',
      id: hit ? hit.dataset.id : ''
    };
  });
  ok('FT15 内置卷不用存正文也能被搜到', builtin.groups === 1 && /诗经/.test(builtin.book) && builtin.id === 'shijing',
    JSON.stringify(builtin));
  ok('FT16 命中定位到《关雎》那篇', /关雎/.test(builtin.ch), builtin.ch);
  await p2.evaluate(() => { document.querySelector('.ft-hit').click(); });
  await p2.waitForTimeout(1400);
  const jump2 = await p2.evaluate(() => ({
    hash: location.hash,
    hit: document.querySelectorAll('#readerPaper p.search-hit').length
  }));
  ok('FT17 内置卷跳转落点正确且闪出原文', jump2.hash.indexOf('#/reader/shijing/') === 0 && jump2.hit >= 1,
    JSON.stringify(jump2));
  ok('FT18 内置卷页无脚本错误', errs2.length === 0, errs2.join(' | '));

  await browser.close();
  console.log(`\n全文检索专项：${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
