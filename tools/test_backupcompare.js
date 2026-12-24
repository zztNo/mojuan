/* 墨卷 · 两份备份比对（v227，只读零写入）
   盯：入口与模态登记、只选一份的提示、两份同源计数与只摆差别、哪份更新、
   读坏留底分岔、坏文件 / 非墨卷 / 更新版本不占位、换掉重算、逐项一样、
   三路关闭与选文件全程零写入、360 与夜墨、无页面报错。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const CHROME = 'C:/Users/15810/AppData/Local/ms-playwright/chromium-1252/chrome-win64/chrome.exe';
const { chromium } = require(path.resolve(ROOT, '.tmp/pw/node_modules/playwright'));

const KEY = 'mojuan.state.v1';
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}

const BASE = {
  v: 5, shelf: ['daodejing', 'L1'], lastRead: 'L1',
  localBooks: [{ id: 'L1', local: true, title: '甲卷', chapters: ['一'] }],
  progress: { daodejing: { ch: 1, pct: .1, updated: 1 } },
  listenPos: {}, finished: {}, bookmarks: {}, annotations: {}, bookNotes: {},
  covers: {}, bookTags: {}, pinned: [], lists: [], subscriptions: [], subRead: {},
  history: [], readLog: {}, listenLog: {}, listenBooks: {}, readEvents: [],
  checkin: { last: '', streak: 0, days: 0, hist: [] }, seconds: 0, listenSeconds: 0,
  webdav: { url: '', user: '', pass: '' },
  settings: { theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1, pageMode: 'scroll' }
};
const makeBackup = (o) => JSON.stringify(Object.assign({
  app: 'mojuan', version: 2, exportedAt: '2026-12-01T10:00:00+08:00',
  state: BASE, contents: {}, extras: {}
}, o || {}));

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({ viewport: { width: o.width || 430, height: o.height || 940 } });
  const p = await ctx.newPage();
  const errs = [], dialogs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await p.addInitScript(seedFn, {
    [KEY]: JSON.stringify(o.state || BASE),
    'mojuan.sources.custom': '[{"id":"x"}]',
    'mojuan.content.L1': '{"id":"L1","chapters":[]}'
  });
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForSelector('#view', { state: 'attached', timeout: 8000 });
  await p.waitForTimeout(420);
  return { ctx, p, errs, dialogs };
}

const snapLS = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
  return o;
});
const sameLS = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const open = async (p) => {
  await p.click('[data-action="compare-backups"]');
  await p.waitForSelector('#backupCompare .bk-acts [data-action="compare-pick-a"]', { timeout: 8000 });
};
const pick = async (p, which, name, text) => {
  await p.evaluate((w) => { document.getElementById('backupFileInput').dataset.mode = 'compare-' + w; }, which);
  await p.setInputFiles('#backupFileInput', { name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
  await p.waitForTimeout(240);
};
const box = (p) => p.evaluate(() => {
  const d = document.getElementById('backupCompare');
  if (!d) return null;
  return {
    title: (d.querySelector('.bk-title b') || {}).textContent || '',
    badge: (d.querySelector('.bk-title em') || {}).textContent || '',
    meta: (d.querySelector('.bk-meta') || {}).textContent || '',
    warn: (d.querySelector('.bk-warn') || {}).textContent || '',
    note: (d.querySelector('.bk-note') || {}).textContent || '',
    text: d.textContent.replace(/\s+/g, ' ').trim(),
    heads: Array.from(d.querySelectorAll('.bk-group h4')).map((x) => x.textContent),
    rows: Array.from(d.querySelectorAll('.bk-row')).map((r) => ({
      label: r.querySelector('span').textContent, n: r.querySelector('b').textContent
    })),
    actions: Array.from(d.querySelectorAll('[data-action]')).map((x) => x.dataset.action),
    focused: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.action : '',
    inert: document.getElementById('view').hasAttribute('inert')
  };
});

const OLD = makeBackup({
  exportedAt: '2026-12-01T10:00:00+08:00',
  state: Object.assign({}, BASE, {
    shelf: ['daodejing', 'L1'],
    readLog: { '2026-12-01': 600 },
    bookmarks: { L1: [{ ch: 1, title: '甲卷签' }] }
  }),
  contents: { L1: { id: 'L1', chapters: [] } },
  extras: { 'mojuan.sources.custom': '[{"id":"x"}]' }
});
const NEW = makeBackup({
  exportedAt: '2026-12-03T18:30:00+08:00',
  state: Object.assign({}, BASE, {
    shelf: ['daodejing', 'L1', 'L2'],
    localBooks: BASE.localBooks.concat([{ id: 'L2', local: true, title: '乙卷', chapters: ['一'] }]),
    readLog: { '2026-12-01': 600, '2026-12-02': 900, '2026-12-03': 1200 },
    listenLog: { '2026-12-02': 400 },
    bookmarks: { L1: [{ ch: 1, title: '甲卷签' }, { ch: 2, title: '第二签' }] }
  }),
  contents: { L1: { id: 'L1', chapters: [] }, L2: { id: 'L2', chapters: [] } },
  extras: {
    'mojuan.sources.custom': '[{"id":"x"}]',
    'mojuan.voice.v1': '{"provider":"local"}'
  },
  brokenCopies: { 'mojuan.sources.custom.broken': '["half' }
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  try {
    console.log('\n[一] 入口与三路关闭：逐键零写入');
    {
      const { ctx, p, errs, dialogs } = await scene(browser);
      const snap = await snapLS(p);
      await open(p);
      const b = await box(p);
      ok('A1 抬头与只看差别小签', /比对两份备份/.test(b.title) && /只看差别/.test(b.badge), b.title + ' ' + b.badge);
      ok('A2 主干 inert、焦点在选第一份', b.inert === true && b.focused === 'compare-pick-a', JSON.stringify({ inert: b.inert, focused: b.focused }));
      ok('A3 打开浮层零写入', sameLS(snap, await snapLS(p)));
      ok('A4 提示依次选两份且只读', /依次选两份导出的 \.json 备份/.test(b.note) && /只读，不改动/.test(b.note), b.note);
      ok('A5 只有选文件与关闭动作，没有恢复/覆盖按钮',
        b.actions.every((a) => ['backup-compare-close', 'compare-pick-a', 'compare-pick-b'].includes(a)),
        JSON.stringify(b.actions));

      await p.click('#backupCompare .bk-acts [data-action="backup-compare-close"]');
      await p.waitForSelector('#backupCompare', { state: 'detached', timeout: 6000 });
      ok('A6 点知道了收起且零写入', sameLS(snap, await snapLS(p)));
      ok('A7 主干不再 inert', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));

      await open(p);
      await p.keyboard.press('Escape');
      await p.waitForSelector('#backupCompare', { state: 'detached', timeout: 6000 });
      ok('A8 Esc 收起且零写入', sameLS(snap, await snapLS(p)));

      await open(p);
      await p.evaluate(() => document.querySelector('#backupCompare .sh-backdrop').click());
      await p.waitForSelector('#backupCompare', { state: 'detached', timeout: 6000 });
      ok('A9 遮罩收起且零写入', sameLS(snap, await snapLS(p)));
      ok('A10 全程无原生弹窗与页面报错', dialogs.length === 0 && errs.length === 0, dialogs.join(' | ') + errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[二] 选两份：同源计数、只摆差别、哪份更新、留底分岔');
    {
      const { ctx, p, errs } = await scene(browser);
      const snap = await snapLS(p);
      await open(p);
      await pick(p, 'a', '旧备份.json', OLD);
      let b = await box(p);
      ok('B1 只选一份时摆出甲', /甲 · 旧备份\.json/.test(b.heads.join(' | ')), JSON.stringify(b.heads));
      ok('B2 提示再选另一份', /再选另一份就能看出差别/.test(b.note), b.note);
      ok('B3 选一份时零写入', sameLS(snap, await snapLS(p)));

      await pick(p, 'b', '新备份.json', NEW);
      b = await box(p);
      ok('B4 两份都摆出名字与时间', /甲 · 旧备份\.json/.test(b.heads.join(' | '))
        && /乙 · 新备份\.json/.test(b.heads.join(' | ')) && /2026-12-01 10:00/.test(b.text)
        && /2026-12-03 18:30/.test(b.text), JSON.stringify(b.heads));
      ok('B5 点出乙更新', /乙更新：按导出时间看，乙晚一些/.test(b.warn), b.warn);
      const vals = {};
      b.rows.forEach((r) => { vals[r.label] = r.n; });
      ok('B6 藏卷 / 本地卷 / 正文按文件真实字段数出来', vals['藏卷'] === '甲 2 · 乙 3'
        && vals['本地卷'] === '甲 1 · 乙 2' && vals['本地卷正文'] === '甲 1 · 乙 2', JSON.stringify(vals));
      ok('B7 读墨按日账与听墨账逐项点名', vals['读墨按日账'] === '甲 1 · 乙 3'
        && vals['听墨按日账'] === '甲 0 · 乙 1', JSON.stringify(vals));
      ok('B8 卷签与独立配置逐项点名', vals['卷签'] === '甲 1 · 乙 2'
        && vals['独立配置'] === '甲 1 · 乙 2', JSON.stringify(vals));
      ok('B9 读坏留底单独点名并说明不写回原键', vals['读坏原文留底'] === '甲 0 · 乙 1'
        && /乙带 1 份读坏原文留底/.test(b.warn) && /恢复时不会写回原键/.test(b.warn), b.warn);
      ok('B10 只摆不一样的项，不摆一样的', Object.keys(vals).length === 8
        && vals['读完标记'] === undefined && vals['封面图'] === undefined, JSON.stringify(Object.keys(vals)));
      ok('B11 汇总甲多 0 项、乙多 8 项', /甲多 0 项、乙多 8 项/.test(b.warn), b.warn);
      ok('B12 明说只比对不改动并指回恢复入口', /只比对，不改动/.test(b.note)
        && /点「从备份恢复」或「合并备份」/.test(b.note), b.note);
      ok('B13 选完两份全程零写入', sameLS(snap, await snapLS(p)));

      await p.click('#backupCompare .bk-acts [data-action="compare-pick-a"]');
      await pick(p, 'a', '新备份.json', NEW);
      b = await box(p);
      ok('B14 换掉甲后逐项一样', /这两份逐项看一样/.test(b.warn) && b.rows.length === 0, b.warn + ' ' + JSON.stringify(b.rows));
      ok('B15 换掉后仍零写入', sameLS(snap, await snapLS(p)));
      ok('B16 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[三] 坏文件 / 非墨卷 / 更新版本：报错且不占位');
    {
      const { ctx, p, errs } = await scene(browser);
      await open(p);
      await pick(p, 'a', '坏.json', '{"app":"mojuan","version":2,"state":{');
      let b = await box(p);
      ok('C1 坏 JSON 明确报错', /不是有效的备份 JSON/.test(await p.evaluate(() => document.getElementById('toast').textContent)));
      ok('C2 坏文件不占甲的位置', /甲 · 还没选/.test(b.heads.join(' | ')), JSON.stringify(b.heads));
      await pick(p, 'a', '别的.json', JSON.stringify({ app: 'other', state: {} }));
      b = await box(p);
      ok('C3 非墨卷备份不占位', /甲 · 还没选/.test(b.heads.join(' | ')) && /这不是墨卷备份文件/.test(await p.evaluate(() => document.getElementById('toast').textContent)));
      await pick(p, 'b', '未来.json', makeBackup({ version: 99 }));
      b = await box(p);
      ok('C4 更新版本备份不占位', /乙 · 还没选/.test(b.heads.join(' | ')) && /更新版本的墨卷/.test(await p.evaluate(() => document.getElementById('toast').textContent)));
      await pick(p, 'a', '旧备份.json', OLD);
      await pick(p, 'b', '新备份.json', NEW);
      b = await box(p);
      ok('C5 报错后仍能正常选两份', /甲 · 旧备份\.json/.test(b.heads.join(' | ')) && /乙 · 新备份\.json/.test(b.heads.join(' | ')));
      ok('C6 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    console.log('\n[四] 版式：360 窄屏 / 夜墨');
    {
      const { ctx, p, errs } = await scene(browser, { width: 360, height: 780 });
      await open(p);
      await pick(p, 'a', '旧备份.json', OLD);
      await pick(p, 'b', '新备份.json', NEW);
      const geom = await p.evaluate(() => {
        const c = document.querySelector('#backupCompare .sh-card');
        const r = c.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
          h: innerHeight, w: innerWidth, sw: c.scrollWidth, cw: c.clientWidth };
      });
      ok('D1 360 卡片完整在屏内且不横溢', geom.top >= -1 && geom.bottom <= geom.h + 1
        && geom.left >= -1 && geom.right <= geom.w + 1 && geom.sw <= geom.cw + 1, JSON.stringify(geom));
      await p.waitForTimeout(320);
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v227_360.png'), fullPage: false });
      ok('D2 360 无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await scene(browser, { state: Object.assign({}, BASE, { settings: Object.assign({}, BASE.settings, { theme: 'night', paper: 'night' }) }) });
      await open(p);
      await pick(p, 'a', '旧备份.json', OLD);
      await pick(p, 'b', '新备份.json', NEW);
      const c = await p.evaluate(() => {
        const card = document.querySelector('#backupCompare .sh-card');
        const warn = document.querySelector('#backupCompare .bk-warn');
        return { bg: getComputedStyle(card).backgroundColor,
          warnBg: getComputedStyle(warn).backgroundColor, warnColor: getComputedStyle(warn).color };
      });
      ok('D3 夜墨下警示框有底色且文字可读', c.warnBg !== 'rgba(0, 0, 0, 0)' && c.warnColor !== c.bg, JSON.stringify(c));
      await p.waitForTimeout(320);
      await p.screenshot({ path: path.join(ROOT, '.tmp/shot_v227_night.png'), fullPage: false });
      ok('D4 夜墨无页面报错', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log('\n合计：通过 ' + pass + '，失败 ' + fail);
  if (fail) process.exitCode = 1;
})();
