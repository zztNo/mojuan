/* 书架手动排序：「自定义」排序下拖把手换位置 */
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

const SHELF = ['shijing', 'daodejing', 'lunyu', 'youmengying'];

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  async function open(opts) {
    opts = opts || {};
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await p.addInitScript((st) => {
      /* 只在第一次进来时种数据：reload 时再种一遍会把拖好的顺序覆盖回去 */
      if (sessionStorage.getItem('mj-seeded')) return;
      sessionStorage.setItem('mj-seeded', '1');
      localStorage.setItem('mojuan.state.v1', JSON.stringify(st));
    }, {
      v: 5, shelf: SHELF.slice(),
      pinned: opts.pinned || [],
      bookTags: opts.tags || {},
      settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan' },
      viewMode: opts.viewMode || 'grid'
    });
    await p.goto(FILE + '#/shelf', { waitUntil: 'load' });
    await p.waitForSelector('[data-shelf-card]');
    return { p, ctx };
  }
  /* 只数「真的看得见」的把手：搜索时是把把手藏起来（display:none），DOM 还在 */
  const grips = (p) => p.evaluate(() => [...document.querySelectorAll('.shelf-grip')].filter((el) => el.getClientRects().length).length);
  const order = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').shelf || []);
  const dragTo = async (p, fromSel, toSel) => {
    const a = await p.locator(fromSel).boundingBox();
    const b = await p.locator(toSel).boundingBox();
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await p.mouse.down();
    /* 分几步移动，别一步跳过去——选择器是按位置判的，瞬移也能算对但不像真拖 */
    for (let i = 1; i <= 6; i++) {
      await p.mouse.move(a.x + (b.x - a.x) * i / 6 + 3, a.y + (b.y - a.y) * i / 6 + (b.height - a.height) / 2 * i / 6);
      await p.waitForTimeout(20);
    }
    await p.mouse.up();
    await p.waitForTimeout(350);
  };

  console.log('\n书架手动排序');

  /* S0 切到「自定义」，把手与提示出现 */
  {
    const { p, ctx } = await open();
    const before = await p.evaluate(() => document.querySelectorAll('.shelf-grip').length);
    ok('S0 默认排序下没有把手', before === 0, String(before));
    await p.click('[data-action="set-shelf-sort"][data-val="manual"]');
    await p.waitForTimeout(250);
    const st = await p.evaluate(() => ({
      grips: document.querySelectorAll('.shelf-grip').length,
      cards: document.querySelectorAll('[data-shelf-card]').length,
      hint: (document.querySelector('.shelf-drag-hint') || {}).textContent || '',
      active: (document.querySelector('.shelf-sorts .chip.active') || {}).textContent
    }));
    ok('S1 「自定义」下每卷一个把手', st.grips === st.cards && st.cards === 4, JSON.stringify(st));
    ok('S2 提示写清了怎么拖', /拖住封面左上角/.test(st.hint) && /置顶/.test(st.hint), st.hint);
    ok('S3 排序药丸高亮在「自定义」', st.active === '自定义', String(st.active));

    /* S4 点把手不该把卷打开 */
    await p.click('[data-shelf-card][data-id="shijing"] [data-shelf-grip]');
    await p.waitForTimeout(200);
    const hash = await p.evaluate(() => location.hash);
    ok('S4 点把手不会误开这一卷', /#\/shelf/.test(hash), hash);
    await ctx.close();
  }

  /* S5 拖动：把第 1 卷拖到第 3 卷的位置 */
  {
    const { p, ctx } = await open();
    await p.click('[data-action="set-shelf-sort"][data-val="manual"]');
    await p.waitForTimeout(250);
    await dragTo(p, '[data-shelf-card][data-id="shijing"] [data-shelf-grip]',
      '[data-shelf-card][data-id="lunyu"]');
    const o = await order(p);
    ok('S5 拖到「论语」那张卡上，诗经插到它的位置（第 2 位）',
      o[0] === 'daodejing' && o[1] === 'shijing' && o[2] === 'lunyu', JSON.stringify(o));
    ok('S6 落盘后顺序与画面一致', await p.evaluate(() =>
      [...document.querySelectorAll('[data-shelf-card]')].map((x) => x.dataset.id).join(',')
      === (JSON.parse(localStorage.getItem('mojuan.state.v1') || '{}').shelf || []).join(',')), JSON.stringify(o));
    const toast = await p.evaluate(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent).join('|'));
    ok('S7 松手后给一句「已按你的顺序排好」', /已按你的顺序排好/.test(toast), toast);
    ok('S8 拖完没有留下影分身', await p.evaluate(() => !document.querySelector('.shelf-ghost')));

    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('[data-shelf-card]');
    const o2 = await order(p);
    ok('S9 重新打开顺序还在', o2.join(',') === o.join(','), JSON.stringify(o2));
    await ctx.close();
  }

  /* S10 置顶的卷不会被拖到后面 */
  {
    const { p, ctx } = await open({ pinned: ['shijing'] });
    await p.click('[data-action="set-shelf-sort"][data-val="manual"]');
    await p.waitForTimeout(250);
    const first = await p.evaluate(() => document.querySelector('[data-shelf-card]').dataset.id);
    ok('S10 置顶的卷默认排第一', first === 'shijing', first);
    await dragTo(p, '[data-shelf-card][data-id="shijing"] [data-shelf-grip]',
      '[data-shelf-card][data-id="youmengying"]');
    const o = await order(p);
    ok('S11 置顶的卷拖到后面也会被收回第一位', o[0] === 'shijing', JSON.stringify(o));
    await ctx.close();
  }

  /* S12 列表模式也有把手 */
  {
    const { p, ctx } = await open({ viewMode: 'list' });
    await p.click('[data-action="set-shelf-sort"][data-val="manual"]');
    await p.waitForTimeout(250);
    const n = await p.evaluate(() => document.querySelectorAll('.book-row .shelf-grip.row').length);
    ok('S12 列表模式每行也有把手', n === 4, String(n));
    await ctx.close();
  }

  /* S13 筛选 / 搜索 / 整理时不出现把手，并说明原因 */
  {
    /* 标签要种子时就写进去：页面里改 localStorage 会被 pagehide 的 flushSave 覆盖回去 */
    const { p, ctx } = await open({ tags: { daodejing: 'want' } });
    await p.click('[data-action="set-shelf-sort"][data-val="manual"]');
    await p.waitForTimeout(200);
    await p.click('[data-action="set-shelf-filter"][data-val="want"]');
    await p.waitForTimeout(250);
    const s = { grips: await grips(p), hint: await p.evaluate(() => (document.querySelector('.shelf-drag-hint') || {}).textContent || '') };
    ok('S13 按标签筛选时不摆把手', s.grips === 0, JSON.stringify(s));
    ok('S14 并说清「切回全部才能拖」', /切回「全部」/.test(s.hint), s.hint);

    await p.click('[data-action="set-shelf-filter"][data-val="all"]');
    await p.waitForTimeout(200);
    await p.fill('#shelfSearch', '道');
    await p.waitForTimeout(300);
    ok('S15 搜索时把手收起来', await grips(p) === 0, String(await grips(p)));

    await p.click('[data-action="clear-shelf-search"]');
    await p.waitForTimeout(250);
    await p.click('[data-action="toggle-edit"]');
    await p.waitForTimeout(250);
    ok('S16 整理模式下不摆把手（避免和勾选打架）', await grips(p) === 0, String(await grips(p)));
    await ctx.close();
  }

  /* S17 键盘也能挪 */
  {
    const { p, ctx } = await open();
    await p.click('[data-action="set-shelf-sort"][data-val="manual"]');
    await p.waitForTimeout(250);
    await p.focus('[data-shelf-card][data-id="shijing"] [data-shelf-grip]');
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(350);
    const o = await order(p);
    ok('S17 方向键把第一卷往后挪一格', o[0] === 'daodejing' && o[1] === 'shijing', JSON.stringify(o));
    const focus = await p.evaluate(() => {
      const el = document.activeElement;
      return { grip: !!(el && el.dataset && el.dataset.shelfGrip), card: el && el.closest ? (el.closest('[data-shelf-card]') || {}).dataset : null };
    });
    ok('S18 挪完焦点还在这张卡片的把手上', focus.grip === true && focus.card && focus.card.id === 'shijing', JSON.stringify(focus));
    await p.keyboard.press('ArrowLeft');
    await p.waitForTimeout(350);
    const o2 = await order(p);
    ok('S19 再按左键能移回原位', o2[0] === 'shijing', JSON.stringify(o2));
    await ctx.close();
  }

  /* S21 首尾边界：第一格按左键不动，也不该报错 */
  {
    const { p, ctx } = await open();
    await p.click('[data-action="set-shelf-sort"][data-val="manual"]');
    await p.waitForTimeout(250);
    const before = await order(p);
    await p.focus('[data-shelf-card][data-id="shijing"] [data-shelf-grip]');
    await p.keyboard.press('ArrowLeft');
    await p.waitForTimeout(250);
    const after = await order(p);
    ok('S20 第一格再往左挪没有变化，也没有报错', before.join(',') === after.join(','), JSON.stringify(after));
    await ctx.close();
  }

  await browser.close();
  console.log('\n' + (fail ? '✗ ' + fail + ' 条未通过' : '全部通过') + '（' + pass + ' 通过 / ' + fail + ' 失败）');
  process.exit(fail ? 1 : 0);
})();
