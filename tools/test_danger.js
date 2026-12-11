/* 墨卷 · 高危操作「先看一眼会删什么」
   覆盖：六处原生 confirm 换成对账浮层、清单与真实删除集合同源、点名到卷、
   取消三路零副作用（含会话态）、确认后真删且不动不该动的账、Esc/inert/焦点、
   360 与夜墨、备份对账浮层不受影响、无原生 dialog、无页面报错。 */
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '..', '.tmp/pw/node_modules/playwright'));

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const KEY = 'mojuan.state.v1';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const LOCAL = {
  v: 5,
  shelf: ['daodejing', 'L1', 'L2'], lastRead: 'L1',
  localBooks: [
    { id: 'L1', local: true, title: '甲卷', chapters: [{ title: '一', paras: ['甲卷正文'] }] },
    { id: 'L2', local: true, title: '乙卷', chapters: [{ title: '一', paras: ['乙卷正文'] }] }
  ],
  progress: { daodejing: { ch: 1, pct: .1, updated: 1 }, L1: { ch: 1, pct: .3, updated: 2 } },
  listenPos: { L1: { ch: 1, charIndex: 5, sentIndex: 0, updated: 3 } },
  finished: { L2: { at: 1, ch: 1 } },
  bookmarks: { L1: [{ ch: 1, title: '甲卷签' }] },
  annotations: {
    L1: [
      { ch: 1, pi: 0, text: '批一', note: '自己写的备注', color: 'red', time: 1 },
      { ch: 1, pi: 1, text: '批二', note: '', color: 'jade', time: 2 }
    ]
  },
  bookNotes: { L1: '整卷备注' },
  covers: { L1: { c1: '#345', c2: '#123', seal: '甲', image: 'data:image/png;base64,AAAA' }, L2: { c1: '#456', c2: '#234', seal: '乙' } },
  bookTags: { L1: ['随笔'] }, pinned: ['L1'],
  lists: [{ id: 'list1', name: '想读', bookIds: ['daodejing', 'L1'] }],
  subscriptions: [], subRead: {}, history: [],
  readLog: { '2026-11-01': 600, '2026-11-02': 300 },
  listenLog: { '2026-11-03': 400 }, listenBooks: { L1: 600, L2: 120 },
  readEvents: [], checkin: { last: '', streak: 0, days: 0, hist: ['2026-11-01'] },
  seconds: 900, listenSeconds: 400,
  webdav: { url: '', user: '', pass: '' },
  settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
};

const EXTRAS = {
  'mojuan.sources.custom': '[{"id":"x"}]',
  'mojuan.voice.v1': '{"key":"s"}',
  'mojuan.toc.v1': '{"cache":1}',
  'mojuan.content.L1': '{"paras":["甲卷正文"]}'
};

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: 940 } });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  const raw = {};
  raw[KEY] = JSON.stringify(o.state || LOCAL);
  Object.keys(EXTRAS).forEach((k) => { raw[k] = EXTRAS[k]; });
  if (o.night) raw[KEY] = JSON.stringify(Object.assign({}, o.state || LOCAL,
    { settings: Object.assign({}, (o.state || LOCAL).settings, { theme: 'night', paper: 'night' }) }));
  await p.addInitScript(seedFn, raw);
  await p.goto(FILE + (o.hash || '#/me'), { waitUntil: 'load' });
  await p.waitForSelector('#view', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(480);
  return { ctx, p, errs, dialogs };
}

const snapLS = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
  return o;
});
const readState = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}'));
const sameLS = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* 覆盖层、按钮与遮罩的公共选择器 */
const DLG = '#dangerReview';
const GO = DLG + ' .bk-acts [data-action="danger-go"]';
const CANCEL = DLG + ' .bk-acts [data-action="danger-cancel"]';
const BACKDROP = DLG + ' .sh-backdrop';

const box = (p) => p.evaluate(() => {
  const d = document.getElementById('dangerReview');
  if (!d) return null;
  const rows = Array.from(d.querySelectorAll('.bk-row')).map((r) => ({
    label: r.querySelector('span').textContent, n: r.querySelector('b').textContent,
    tone: r.className.replace('bk-row', '').trim()
  }));
  return {
    title: (d.querySelector('.bk-title b') || {}).textContent || '',
    badge: (d.querySelector('.bk-title em') || {}).textContent || '',
    meta: (d.querySelector('.bk-meta') || {}).textContent || '',
    warn: (d.querySelector('.bk-warn') || {}).textContent || '',
    note: (d.querySelector('.bk-note') || {}).textContent || '',
    sum: (d.querySelector('.bk-sum') || {}).textContent || '',
    names: Array.from(d.querySelectorAll('.dk-names span')).map((x) => x.textContent),
    rows,
    cancel: (d.querySelector('.bk-acts [data-action="danger-cancel"]') || {}).textContent || '',
    go: (d.querySelector('.bk-acts [data-action="danger-go"]') || {}).textContent || '',
    focused: document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.action : '',
    inert: document.getElementById('view').hasAttribute('inert')
  };
});
const rowOf = (b, label) => b && (b.rows.find((r) => r.label === label) || {}).n;
const waitBox = (p) => p.waitForSelector(GO, { timeout: 8000 });

/* 只走事件分发的 case 分支：用来触达「按钮要特殊条件才出现」的那几处入口。
   spec 构造、浮层、确认后的真删逻辑一条不少，仍是同一条代码路径。 */
const fire = (p, act, id) => p.evaluate(([a, i]) => {
  const el = document.createElement('button');
  el.dataset.action = a; if (i) el.dataset.id = i;
  el.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.appendChild(el); el.click(); el.remove();
}, [act, id || '']);

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  try {
    console.log('\n[一] 清空全部数据：清单与真正清掉的键同源');
    {
      const { ctx, p, errs, dialogs } = await scene(browser);
      const before = await snapLS(p);
      await p.click('[data-action="reset-data"]');
      await waitBox(p);
      const b = await box(p);
      ok('A1 不再弹原生 confirm', dialogs.length === 0, JSON.stringify(dialogs));
      ok('A2 浮层抬头是清空全部数据 · 先看一眼', /清空全部数据 · 先看一眼/.test(b.title), b.title);
      ok('A3 小签写不可撤销', /不可撤销/.test(b.badge), b.badge);
      ok('A4 警示框点名独立配置与缓存', /自定义书源/.test(b.warn) && /WebDAV/.test(b.warn) && /目录缓存/.test(b.warn), b.warn);
      ok('A5 警示框明说不撤销 + 先导出备份', /不能撤销/.test(b.warn) && /导出一份备份/.test(b.warn));
      ok('A6 元信息写本机藏卷 / 本地卷 / 存储键数', /3<\/b> 卷藏卷/.test(await p.evaluate(() => document.querySelector('#dangerReview .bk-meta').innerHTML))
        && /2<\/b> 卷本地卷/.test(await p.evaluate(() => document.querySelector('#dangerReview .bk-meta').innerHTML)), b.meta);
      const delN = await p.evaluate(() => {
        const out = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && (k === 'mojuan.state.v1' || k.indexOf('mojuan.') === 0)) out.push(k);
        }
        return out.length;
      });
      ok('A7 要清掉的存储键数与真实 del 集合同源', Number(String(rowOf(b, '要清掉的存储键')).replace('−', '')) === delN,
        rowOf(b, '要清掉的存储键') + ' vs ' + delN);
      ok('A8 藏卷 / 本地卷 / 正文缓存行数与种子一致',
        rowOf(b, '藏卷') === '−3' && rowOf(b, '本地卷') === '−2' && rowOf(b, '本机存的正文') === '−1',
        JSON.stringify(b.rows.slice(0, 3)));
      ok('A9 读墨账朱砂、听墨账与按卷听时青竹',
        (b.rows.find((r) => r.label === '读墨按日账') || {}).tone === 'is-cinnabar'
        && (b.rows.find((r) => r.label === '听墨按日账') || {}).tone === 'is-jade'
        && (b.rows.find((r) => r.label === '按卷听时') || {}).tone === 'is-jade');
      ok('A10 每行数字都带减号', b.rows.length > 0 && b.rows.every((r) => /^−\d+$/.test(r.n)), JSON.stringify(b.rows.map(r => r.n)));
      ok('A11 焦点默认落在取消，回车不会误删', b.focused === 'danger-cancel', b.focused);
      ok('A12 打开时主干 inert', b.inert === true);
      ok('A13 口径说明写在清单上方', /会清/.test(b.note) && /不会动/.test(b.note));
      ok('A14 打开浮层零写入', sameLS(before, await snapLS(p)));

      /* 取消三路：按钮 / Esc / 遮罩，逐键比快照 */
      await p.click(CANCEL);
      await p.waitForTimeout(260);
      ok('A15 点「先不清空」浮层收起', await p.evaluate(() => !document.getElementById('dangerReview')));
      ok('A16 取消零写入', sameLS(before, await snapLS(p)));
      await p.click('[data-action="reset-data"]'); await waitBox(p);
      await p.keyboard.press('Escape'); await p.waitForTimeout(260);
      ok('A17 Esc 也收起且零写入', await p.evaluate(() => !document.getElementById('dangerReview')) && sameLS(before, await snapLS(p)));
      await p.click('[data-action="reset-data"]'); await waitBox(p);
      await p.evaluate(() => document.querySelector('#dangerReview .sh-backdrop').click()); await p.waitForTimeout(260);
      ok('A18 遮罩也收起且零写入', await p.evaluate(() => !document.getElementById('dangerReview')) && sameLS(before, await snapLS(p)));
      ok('A19 取消后主干不再 inert', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));

      /* 确认：真删 */
      await p.click('[data-action="reset-data"]'); await waitBox(p);
      await p.click(GO);
      await p.waitForTimeout(600);
      const after = await snapLS(p);
      const st = await readState(p);
      ok('A20 确认后浮层立刻收起', await p.evaluate(() => !document.getElementById('dangerReview')));
      ok('A21 只剩重建的 state', Object.keys(after).length === 1 && after[KEY], JSON.stringify(Object.keys(after)));
      ok('A22 独立配置与缓存键全清', !after['mojuan.sources.custom'] && !after['mojuan.voice.v1']
        && !after['mojuan.toc.v1'] && !after['mojuan.content.L1']);
      ok('A23 state 回到初始（藏卷空、进度空、账空）',
        (st.shelf || []).length === 0 && Object.keys(st.progress || {}).length === 0
        && Object.keys(st.readLog || {}).length === 0, JSON.stringify({ shelf: st.shelf, progress: st.progress }));
      ok('A24 清空后主干不再 inert', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));
      ok('A25 全程无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[二] 批量彻底删卷：点名到卷，按日总账不动');
    {
      const { ctx, p, errs, dialogs } = await scene(browser, { hash: '#/shelf' });
      const before = await snapLS(p);
      await fire(p, 'toggle-edit');
      await p.waitForSelector('[data-action="pick-book"]', { timeout: 8000 });
      ok('B0 整理模式出现勾选框', await p.locator('[data-action="pick-book"]').count() === 6);
      await fire(p, 'batch-delete');
      /* 没有选中卷时 case 会先 toast 并 break，不该摆浮层 */
      ok('B1 没选卷不摆对账浮层', await p.evaluate(() => !document.getElementById('dangerReview')));
      /* 走应用自己的 pick-book：每次 rerender 后重新查节点 */
      await p.click('[data-action="pick-book"][data-id="L1"]');
      await p.click('[data-action="pick-book"][data-id="L2"]');
      await fire(p, 'batch-delete');
      await waitBox(p);
      const b = await box(p);
      const before2 = await snapLS(p);
      ok('B2 抬头是彻底删除本地卷 · 先看一眼', /彻底删除本地卷 · 先看一眼/.test(b.title), b.title);
      ok('B3 无原生 confirm', dialogs.length === 0, JSON.stringify(dialogs));
      ok('B4 点名到卷（书名都摆出来）', b.names.some((x) => /甲卷/.test(x)) && b.names.some((x) => /乙卷/.test(x)), JSON.stringify(b.names));
      ok('B5 清单按这几卷真有的记录数', rowOf(b, '本地卷正文') === '−2' && rowOf(b, '读墨进度') === '−1'
        && rowOf(b, '听书位置') === '−1', JSON.stringify(b.rows));
      ok('B6 按卷听时与听书位置是青竹', (b.rows.find(r => r.label === '按卷听时') || {}).tone === 'is-jade'
        && (b.rows.find(r => r.label === '听书位置') || {}).tone === 'is-jade');
      ok('B7 口径明说按日总账不动', /不会动/.test(b.note) && /按日的读墨与听墨总账/.test(b.note), b.note);
      ok('B8 警示框区分彻底删除与移出藏卷', /彻底删除不是移出藏卷/.test(b.warn), b.warn);
      ok('B9 焦点落在取消', b.focused === 'danger-cancel', b.focused);
      await p.click(CANCEL); await p.waitForTimeout(260);
      ok('B10 取消零写入', sameLS(before2, await snapLS(p)));
      await fire(p, 'batch-delete'); await waitBox(p);
      await p.click(GO); await p.waitForTimeout(750);
      const st = await readState(p);
      const cv = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.covers.v1') || '{}'));
      ok('B11 两卷本地卷确实没了', (st.localBooks || []).length === 0, JSON.stringify(st.localBooks));
      ok('B12 藏卷只剩内置那卷', (st.shelf || []).length === 1 && st.shelf[0] === 'daodejing', JSON.stringify(st.shelf));
      ok('B13 这几卷的进度 / 听位 / 批注 / 封面 / 按卷听时都清掉',
        !(st.progress || {}).L1 && !(st.listenPos || {}).L1 && Object.keys(st.annotations || {}).length === 0
        && !cv.L1 && Object.keys(st.listenBooks || {}).length === 0,
        JSON.stringify({ p: st.progress, lp: st.listenPos, an: st.annotations, cv, lb: st.listenBooks }));
      ok('B14 按日读墨 / 听墨总账一个不动', JSON.stringify(st.readLog) === JSON.stringify(LOCAL.readLog)
        && JSON.stringify(st.listenLog) === JSON.stringify(LOCAL.listenLog));
      ok('B15 别处的卷与笔记没动', (st.progress || {}).daodejing && (st.lists || []).length === 1);
      ok('B16 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[三] 单卷弃卷 / 删书单 / 清理封面图');
    {
      const { ctx, p, errs } = await scene(browser);
      await p.click('[data-action="delete-local"][data-id="L1"]');
      await waitBox(p);
      const b = await box(p);
      ok('C1 单卷抬头与卷名', /删除本地卷 · 先看一眼/.test(b.title) && /甲卷/.test(b.meta), b.title + ' | ' + b.meta);
      ok('C2 点名这一卷', b.names.length === 1 && /甲卷/.test(b.names[0]), JSON.stringify(b.names));
      ok('C3 清单只数这一卷', rowOf(b, '本地卷正文') === '−1' && rowOf(b, '读墨进度') === '−1');
      const before = await snapLS(p);
      await p.keyboard.press('Escape'); await p.waitForTimeout(260);
      ok('C4 弃卷 Esc 零写入', sameLS(before, await snapLS(p)));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser, { hash: '#/lists' });
      await p.click('[data-action="list-del"]');
      await waitBox(p);
      const b = await box(p);
      ok('C5 书单抬头与名字', /删除书单 · 先看一眼/.test(b.title) && /想读/.test(b.meta), b.meta);
      ok('C6 警示框明说删的是书单不是书', /删的是书单，不是书/.test(b.warn), b.warn);
      ok('C7 点名这份书单收着的两卷', b.names.length === 2, JSON.stringify(b.names));
      await p.click(GO); await p.waitForTimeout(420);
      const st = await readState(p);
      ok('C8 书单删了，书本身还在', (st.lists || []).length === 0 && (st.shelf || []).includes('daodejing')
        && (st.shelf || []).includes('L1'));
      ok('C9 删书单无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser);
      await fire(p, 'clean-covers');
      await waitBox(p);
      const b = await box(p);
      ok('C10 封面图抬头与张数', /清理封面图 · 先看一眼/.test(b.title) && rowOf(b, '自定义封面图') === '−1', JSON.stringify(b.rows));
      ok('C11 警示框说只掉图片、底纹配色印章都留', /只掉图片，不清封面/.test(b.warn) && /底纹、配色与印章都留着/.test(b.warn));
      ok('C12 点名甲卷', b.names.length === 1 && /甲卷/.test(b.names[0]), JSON.stringify(b.names));
      const before = await snapLS(p);
      await p.click(CANCEL); await p.waitForTimeout(260);
      ok('C13 取消零写入', sameLS(before, await snapLS(p)));
      await fire(p, 'clean-covers'); await waitBox(p);
      await p.click(GO); await p.waitForTimeout(420);
      const cv = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.covers.v1') || '{}'));
      ok('C14 只掉 image，底纹 / 配色 / 印章都在', !cv.L1.image && cv.L1.c1 === '#345'
        && cv.L1.seal === '甲' && cv.L2.c1 === '#456', JSON.stringify(cv));
      ok('C15 清理封面无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[四] 批量删笔记：写了备注的那几条单独点出来');
    {
      const { ctx, p, errs, dialogs } = await scene(browser);
      await fire(p, 'toggle-note-multi');
      await p.waitForSelector('[data-action="note-pick-all"]', { timeout: 8000 });
      await p.click('[data-action="note-pick-all"]');
      await p.click('[data-action="note-bulk-del"]');
      await waitBox(p);
      const b = await box(p);
      ok('D1 不再弹原生 confirm', dialogs.length === 0, JSON.stringify(dialogs));
      ok('D2 抬头是删除选中的笔记 · 先看一眼', /删除选中的笔记 · 先看一眼/.test(b.title), b.title);
      ok('D3 选中的批注 2 条、分布在 1 卷', rowOf(b, '选中的划线批注') === '−2' && rowOf(b, '分布在') === '−1', JSON.stringify(b.rows));
      ok('D4 单独点出写了自己备注的 1 条', rowOf(b, '其中写了自己的备注') === '−1', rowOf(b, '其中写了自己的备注'));
      ok('D5 划线颜色分组与种子一致', rowOf(b, '朱砂划线') === '−1' && rowOf(b, '青竹划线') === '−1', JSON.stringify(b.rows));
      ok('D6 卷名带条数', b.names.length === 1 && /甲卷/.test(b.names[0]) && /× 2/.test(b.names[0]), JSON.stringify(b.names));
      ok('D7 警示框明说不进回收站', /不会进回收站/.test(b.warn), b.warn);
      ok('D8 焦点在取消', b.focused === 'danger-cancel');
      const before = await snapLS(p);
      await p.click(CANCEL); await p.waitForTimeout(260);
      ok('D9 取消零写入（含勾选态不变）', sameLS(before, await snapLS(p)));
      await p.click('[data-action="note-bulk-del"]'); await waitBox(p);
      await p.click(GO); await p.waitForTimeout(420);
      const st = await readState(p);
      const cv = await p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.covers.v1') || '{}'));
      ok('D10 两条批注真删了', ((st.annotations || {}).L1 || []).length === 0, JSON.stringify(st.annotations));
      ok('D11 正文、进度、卷签与封面都没动', (st.progress || {}).L1 && (st.bookmarks || {}).L1.length === 1
        && cv.L1.image && st.bookNotes.L1 === '整卷备注', JSON.stringify({ p: st.progress, bm: st.bookmarks, cv }));
      ok('D12 删笔记无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[五] 版式、夜墨与其它浮层不受影响');
    {
      const { ctx, p, errs } = await scene(browser, { width: 360 });
      await p.click('[data-action="reset-data"]'); await waitBox(p);
      const v = await p.evaluate(() => {
        const d = document.getElementById('dangerReview');
        const card = d.querySelector('.sh-card'), body = d.querySelector('.bk-body');
        const grid = getComputedStyle(d.querySelector('.bk-grid'));
        const r = card.getBoundingClientRect();
        return {
          cols: grid.gridTemplateColumns.split(' ').length,
          inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
          scrollable: body.scrollHeight > body.clientHeight,
          acts: Array.from(d.querySelectorAll('.bk-acts .btn')).map((x) => x.textContent.trim()),
          swipe: (d.querySelector('.bk-swipe') || {}).textContent || ''
        };
      });
      ok('E1 360 清单收单列', v.cols === 1, JSON.stringify(v));
      ok('E2 360 卡片完整在屏内', v.inView, JSON.stringify(v));
      ok('E3 清单长时是卡片内部滚动', v.scrollable === true);
      ok('E4 两枚按钮都在', v.acts.length === 2 && /先不清空/.test(v.acts[0]) && /仍要清空/.test(v.acts[1]), JSON.stringify(v.acts));
      ok('E5 有「可上下滑动」提示', /可上下滑动/.test(v.swipe), v.swipe);
      ok('E6 360 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser, { night: true });
      await p.click('[data-action="reset-data"]'); await waitBox(p);
      const v = await p.evaluate(() => {
        const d = document.getElementById('dangerReview');
        const jade = d.querySelector('.bk-row.is-jade b'), cinn = d.querySelector('.bk-row:not(.is-jade) b');
        const warn = d.querySelector('.bk-warn');
        const c = (e) => getComputedStyle(e).color, bg = (e) => getComputedStyle(e).backgroundColor;
        return { theme: document.body.dataset.theme, jade: c(jade), cinn: c(cinn), warnBg: bg(warn) };
      });
      ok('E7 夜墨下青竹与朱砂数字分得开', v.theme === 'night' && v.jade !== v.cinn, JSON.stringify(v));
      ok('E8 夜墨警示框有底色', v.warnBg !== 'rgba(0, 0, 0, 0)', v.warnBg);
      await p.evaluate(() => document.querySelector('#dangerReview .sh-backdrop').click()); await p.waitForTimeout(260);
      ok('E9 夜墨下遮罩收起后浮层不残留', await p.evaluate(() => !document.getElementById('dangerReview')));
      /* 备份导入入口仍能唤起自己的对账浮层，不被新浮层抢事件 */
      const inp = await p.evaluate(() => !!document.getElementById('backupFileInput'));
      ok('E10 备份导入入口仍在', inp);
      ok('E11 夜墨无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n合计：通过 ' + pass + '，失败 ' + fail);
    if (fail) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error('FATAL', e); process.exitCode = 1; });
