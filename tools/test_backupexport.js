/* 墨卷 · 导出备份「这份文件里装了什么」回执
   覆盖：回执与下载文件同源、完整性自检（正文库读不出来 / 坏记录 / 空卷）、
   隐私提示、取消三路零写入、WebDAV 上传成功与失败、360 / 夜墨、
   备份格式不变、恢复浮层不受影响、无页面报错。 */
const fs = require('fs');
const os = require('os');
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

const CONTENT_L1 = JSON.stringify({ title: '甲卷', chapters: [{ title: '一', paras: ['甲文'] }] });
const CONTENT_L9 = JSON.stringify({ title: '乙卷', chapters: [{ title: '一', paras: ['乙文'] }] });

const LOCAL = {
  v: 5, shelf: ['b1', 'b2'], lastRead: 'b1',
  localBooks: [
    { id: 'L1', title: '甲卷', chapters: [{ title: '一', paras: ['甲文'] }] },
    { id: 'L9', title: '乙卷', chapters: [{ title: '一', paras: ['乙文'] }] }
  ],
  progress: { b1: { ch: 2, pct: 0.2, updated: 100 } },
  listenPos: { b2: { ch: 1, charIndex: 3, sentIndex: 0, updated: 50 } },
  finished: {}, bookmarks: { b1: [{ ch: 1, title: '签一' }, { ch: 2, title: '签二' }] },
  annotations: { b1: [{ ch: 1, pi: 0, text: '批一', color: 'jade' }] },
  bookNotes: { b1: '本机备注' }, covers: {}, bookTags: {}, pinned: [],
  lists: [{ name: '我的书单', ids: ['b1'] }], subscriptions: [], subRead: {}, history: [],
  readLog: { '2026-11-01': 600, '2026-11-02': 300 },
  listenLog: { '2026-11-03': 120 }, listenBooks: { b2: 300 },
  readEvents: [], checkin: { last: '2026-11-01', streak: 1, days: 1, hist: ['2026-11-01'] },
  seconds: 900, listenSeconds: 120,
  webdav: { url: '', user: '', pass: 'secret' },
  settings: { pageMode: 'scroll', theme: 'day', paper: 'xuan', fs: 19, lh: 2, rate: 1 }
};

function seedFn(raw) {
  if (sessionStorage.getItem('mj-seed')) return;
  sessionStorage.setItem('mj-seed', '1');
  localStorage.clear();
  Object.keys(raw).forEach((k) => localStorage.setItem(k, raw[k]));
}

async function scene(browser, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: { width: o.width || 430, height: 940 },
    acceptDownloads: true
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  const state = o.state || LOCAL;
  const raw = {};
  raw[KEY] = JSON.stringify(state);
  raw['mojuan.sources.custom'] = '[{"id":"x"}]';
  raw['mojuan.sources.off'] = '["wikisource"]';
  raw['mojuan.voice.v1'] = '{"azure":{"key":"sk-test"}}';
  raw['mojuan.content.L1'] = CONTENT_L1;
  raw['mojuan.content.L9'] = CONTENT_L9;
  if (o.extra) Object.assign(raw, o.extra);
  if (o.dropContent) { delete raw['mojuan.content.L1']; delete raw['mojuan.content.L9']; }
  await p.addInitScript(seedFn, raw);
  if (o.init) await p.addInitScript(o.init);
  await p.goto(FILE + '#/me', { waitUntil: 'load' });
  await p.waitForSelector('[data-action="export-backup"]', { timeout: 8000 });
  await p.waitForTimeout(520);
  return { ctx, p, errs };
}

const snapLS = (p) => p.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i); o[k] = localStorage.getItem(k);
  }
  return o;
});

async function exportNow(p) {
  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 12000 }),
    p.click('[data-action="export-backup"]')
  ]);
  await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
  const f = await dl.path();
  const obj = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  return { name: dl.suggestedFilename(), obj };
}

const rowsOf = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#backupExport .bk-row'))
  .map((r) => ({ label: r.querySelector('span').textContent.trim(),
    n: r.querySelector('b').textContent.trim(), cls: r.className })));

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });

  console.log('\n[一] 正常导出：回执与下载文件同源');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await snapLS(p);
    const { name, obj } = await exportNow(p);
    const head = await p.evaluate(() => ({
      title: (document.querySelector('#backupExport .bk-title b') || {}).textContent || '',
      em: (document.querySelector('#backupExport .bk-title em') || {}).textContent || '',
      meta: (document.querySelector('#backupExport .bk-meta') || {}).textContent || '',
      okBox: (document.querySelector('#backupExport .bk-ok') || {}).textContent || '',
      warn: !!document.querySelector('#backupExport .bk-warn'),
      priv: (document.querySelector('#backupExport .bk-priv') || {}).textContent || '',
      note: (document.querySelector('#backupExport .bk-note') || {}).textContent || '',
      groups: Array.from(document.querySelectorAll('#backupExport .bk-group h4')).map((h) => h.textContent),
      acts: Array.from(document.querySelectorAll('#backupExport .bk-acts button')).map((b) => b.textContent.trim()),
      focused: (document.activeElement || {}).dataset ? document.activeElement.dataset.action : '',
      modal: (document.querySelector('#backupExport .bk-card') || {}).getAttribute
        ? document.querySelector('#backupExport .bk-card').getAttribute('aria-modal') : '',
      inert: document.getElementById('view').hasAttribute('inert')
    }));
    const rows = await rowsOf(p);
    const byLabel = (s) => rows.find((r) => r.label === s);
    ok('A1 导出后摆回执，不再只有一句 toast', /备份已导出/.test(head.title) && head.em === '先看一眼', head.title + '/' + head.em);
    ok('A2 文件名带日期与时刻', /^墨卷备份-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(name), name);
    ok('A3 元信息写清文件名、时刻、藏卷、正文卷数与配置数',
      new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(head.meta)
      && /藏卷 2 卷/.test(head.meta) && /本地卷正文 2 卷/.test(head.meta) && /独立配置 3 项/.test(head.meta), head.meta);
    ok('A4 完整时摆青竹框、不摆朱砂警示', /这份备份是完整的/.test(head.okBox) && head.warn === false, head.okBox);
    ok('A5 清单与下载文件同源：正文卷数逐字对得上',
      byLabel('本地卷正文') && byLabel('本地卷正文').n === String(Object.keys(obj.contents || {}).length),
      JSON.stringify([byLabel('本地卷正文'), Object.keys(obj.contents || {})]));
    ok('A6 清单里藏卷 / 本地卷 / 进度数字与 state 一致',
      byLabel('藏卷') && byLabel('藏卷').n === '2' && byLabel('本地卷') && byLabel('本地卷').n === '2'
      && byLabel('读墨进度') && byLabel('读墨进度').n === '1', JSON.stringify(rows.slice(0, 5)));
    ok('A7 笔记与账的条数也算得出来',
      byLabel('卷签') && byLabel('卷签').n === '2' && byLabel('划线批注') && byLabel('划线批注').n === '1'
      && byLabel('读墨按日账') && byLabel('读墨按日账').n === '2', JSON.stringify(rows.slice(5, 12)));
    ok('A8 读红听青：读墨朱砂、听墨两行青竹',
      byLabel('读墨按日账') && /is-cinnabar/.test(byLabel('读墨按日账').cls)
      && byLabel('听墨按日账') && /is-jade/.test(byLabel('听墨按日账').cls)
      && byLabel('按卷听时') && /is-jade/.test(byLabel('按卷听时').cls), JSON.stringify(rows.slice(-4)));
    ok('A9 清单分三组，数字不带 + 或 −',
      head.groups.length === 3 && head.groups[0] === '卷与进度'
      && !rows.some((r) => /[+−⇄]/.test(r.n)), head.groups.join('|') + '/' + rows.map((r) => r.n).join(','));
    ok('A10 隐私提示点名 WebDAV 密码与在线音色 API key',
      /WebDAV 密码/.test(head.priv) && /API key/.test(head.priv) && /别随手发给别人/.test(head.priv), head.priv);
    ok('A11 口径说明目录缓存不进备份、文件名带时刻',
      /目录缓存/.test(head.note) && /同一天导出几份也不会混/.test(head.note), head.note);
    ok('A12 整屏对话框，主干 inert，焦点在「完成」',
      head.modal === 'true' && head.inert === true && head.focused === 'backup-export-done',
      JSON.stringify(head.modal + '/' + head.inert + '/' + head.focused));
    ok('A13 底部只有一枚「完成」', head.acts.length === 1 && head.acts[0] === '完成', head.acts.join('|'));
    ok('A14 备份格式没变：version 2、state 完整、contents 合法',
      obj.version === 2 && obj.app === 'mojuan' && !!obj.state && Array.isArray(obj.state.shelf)
      && !!(obj.contents.L1 && obj.contents.L9), JSON.stringify(Object.keys(obj)));
    ok('A15 独立配置键都进了 extras',
      !!obj.extras && Object.keys(obj.extras).length === 3, JSON.stringify(obj.extras && Object.keys(obj.extras)));
    ok('A16 导出不改本机 localStorage 一字', JSON.stringify(before) === JSON.stringify(await snapLS(p)));
    ok('A17 导出无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[二] 自检：正文库读不出来时明白说「不完整」，且导出不会挂住');
  {
    const { ctx, p, errs } = await scene(browser, {
      init: () => {
        const rawOpen = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function () { throw new Error('idb down'); };
        window.__rawOpen = rawOpen;
      }
    });
    const t0 = Date.now();
    const { obj } = await exportNow(p);
    const box = await p.evaluate(() => ({
      warn: (document.querySelector('#backupExport .bk-warn') || {}).textContent || '',
      ok: !!document.querySelector('#backupExport .bk-ok'),
      meta: (document.querySelector('#backupExport .bk-meta') || {}).textContent || ''
    }));
    ok('B1 朱砂警示写明「这份备份不完整」', /这份备份不完整/.test(box.warn), box.warn);
    ok('B2 点名「正文库没读出来」，不拿空话糊弄', /正文库没读出来/.test(box.warn), box.warn);
    ok('B3 明说别拿它换机', /别拿它换机/.test(box.warn), box.warn);
    ok('B4 不再摆「完整」青竹框', box.ok === false, String(box.ok));
    ok('B5 降级后本机存储里的正文仍在文件里', !!(obj.contents && obj.contents.L1 && obj.contents.L9), JSON.stringify(Object.keys(obj.contents || {})));
    ok('B6 回执正文卷数仍与文件一致', /本地卷正文 2 卷/.test(box.meta), box.meta);
    ok('B7 事务失败不会让导出永久挂住', Date.now() - t0 < 12000, String(Date.now() - t0));
    ok('B8 降级导出无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[三] 自检：坏记录被跳过要报出来');
  {
    const { ctx, p, errs } = await scene(browser, { extra: { 'mojuan.content.broken': '{not json' } });
    const { obj } = await exportNow(p);
    const warn = await p.evaluate(() => (document.querySelector('#backupExport .bk-warn') || {}).textContent || '');
    ok('C1 坏记录明确列出「已跳过」', /1 卷正文记录坏了，已跳过/.test(warn), warn);
    ok('C2 有坏记录就判不完整', /这份备份不完整/.test(warn), warn);
    ok('C3 坏键没混进备份正文', !(obj.contents && 'broken' in obj.contents), JSON.stringify(Object.keys(obj.contents || {})));
    ok('C4 坏记录场景无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[四] 空卷与隐私：不虚报、不漏报');
  {
    const { ctx, p, errs } = await scene(browser, { dropContent: true });
    await exportNow(p);
    const r = await p.evaluate(() => ({
      okBox: (document.querySelector('#backupExport .bk-ok') || {}).textContent || '',
      warn: !!document.querySelector('#backupExport .bk-warn'),
      meta: (document.querySelector('#backupExport .bk-meta') || {}).textContent || ''
    }));
    ok('D1 空卷不算「不完整」', r.warn === false && /这份备份是完整的/.test(r.okBox), JSON.stringify(r));
    ok('D2 空卷另说清「本来就没有正文」', /2 卷本地卷本来就没有正文/.test(r.okBox), r.okBox);
    ok('D3 正文卷数老实写 0', /本地卷正文 0 卷/.test(r.meta), r.meta);
    ok('D4 空卷场景无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const clean = JSON.parse(JSON.stringify(LOCAL));
    clean.webdav = { url: '', user: '', pass: '' };
    const raw = { 'mojuan.voice.v1': '{"preset":"huihui"}' };
    const { ctx, p, errs } = await scene(browser, { state: clean, extra: raw });
    await exportNow(p);
    const priv = await p.evaluate(() => !!document.querySelector('#backupExport .bk-priv'));
    ok('D5 没有密码 / API key 时不摆隐私提示', priv === false, String(priv));
    ok('D6 无密钥场景无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[五] 收起三路：按钮 / Esc / 遮罩，一律零写入');
  {
    const { ctx, p, errs } = await scene(browser);
    const before = await snapLS(p);
    await exportNow(p);
    await p.click('#backupExport .bk-acts [data-action="backup-export-done"]');
    await p.waitForTimeout(280);
    ok('E1 点「完成」浮层收起', await p.evaluate(() => !document.getElementById('backupExport')));
    ok('E2 主干 inert 已撤', await p.evaluate(() => !document.getElementById('view').hasAttribute('inert')));
    ok('E3 收起后零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));

    await exportNow(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(280);
    ok('E4 Esc 也能收起', await p.evaluate(() => !document.getElementById('backupExport')));
    ok('E5 Esc 后零写入', JSON.stringify(before) === JSON.stringify(await snapLS(p)));

    await exportNow(p);
    await p.evaluate(() => document.querySelector('#backupExport .sh-backdrop').click());
    await p.waitForTimeout(280);
    ok('E6 点遮罩也能收起', await p.evaluate(() => !document.getElementById('backupExport')));
    ok('E7 收起三路无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[六] WebDAV：上传成功给回执，失败不摆');
  {
    const { ctx, p, errs } = await scene(browser, {
      init: () => {
        const raw = window.fetch;
        window.fetch = function (url, opts) {
          if (String(url).indexOf('dav.example.com') >= 0) {
            window.__wdCalls = (window.__wdCalls || 0) + 1;
            return Promise.resolve({ ok: true, status: 200 });
          }
          return raw.apply(this, arguments);
        };
      }
    });
    await p.click('[data-action="webdav-config"]');
    await p.fill('#wdUrl', 'https://dav.example.com/mojuan/backup-2026.json');
    await p.click('[data-action="wd-save"]');
    await p.waitForSelector('#backupExport [data-action="backup-export-done"]', { timeout: 8000 });
    const h = await p.evaluate(() => ({
      title: (document.querySelector('#backupExport .bk-title b') || {}).textContent || '',
      meta: (document.querySelector('#backupExport .bk-meta') || {}).textContent || '',
      calls: window.__wdCalls || 0
    }));
    ok('F1 上传成功也摆回执，抬头改说「已上传」', /备份已上传/.test(h.title), h.title);
    ok('F2 回执写清去向的文件名', /backup-2026\.json/.test(h.meta) && /WebDAV/.test(h.meta), h.meta);
    ok('F3 确实发了一次上传请求', h.calls === 1, String(h.calls));
    ok('F3b 表单收掉，不跟回执叠两层',
      await p.evaluate(() => !document.getElementById('sourceModal') && !!document.getElementById('backupExport')));
    ok('F4 WebDAV 上传无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, {
      init: () => {
        const raw = window.fetch;
        window.fetch = function (url) {
          if (String(url).indexOf('dav.example.com') >= 0) return Promise.resolve({ ok: false, status: 500 });
          return raw.apply(this, arguments);
        };
      }
    });
    await p.click('[data-action="webdav-config"]');
    await p.fill('#wdUrl', 'https://dav.example.com/mojuan/backup-2026.json');
    await p.click('[data-action="wd-save"]');
    await p.waitForTimeout(900);
    ok('F5 上传失败不摆回执（不把没传出去的说成传了）',
      await p.evaluate(() => !document.getElementById('backupExport')));
    ok('F6 上传失败无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser, {
      init: () => {
        const raw = window.fetch;
        window.fetch = function (url, opts) {
          if (String(url).indexOf('dav.example.com') >= 0 && (!opts || opts.method === 'GET')) {
            return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(window.__wdBackup) });
          }
          return raw.apply(this, arguments);
        };
      }
    });
    await p.evaluate(() => {
      window.__wdBackup = JSON.stringify({
        app: 'mojuan', version: 2, exportedAt: '2026-11-20T10:00:00.000Z',
        state: JSON.parse(localStorage.getItem('mojuan.state.v1')), contents: {}, extras: {}
      });
    });
    await p.click('[data-action="webdav-config"]');
    await p.fill('#wdUrl', 'https://dav.example.com/mojuan/backup-2026.json');
    await p.click('[data-action="wd-download"]');
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    ok('F7 WebDAV 覆盖恢复照样先摆对账单',
      await p.evaluate(() => !!document.getElementById('backupReview')));
    ok('F8 配置表单收掉，不跟对账浮层叠两层',
      await p.evaluate(() => !document.getElementById('sourceModal')));
    ok('F9 取消覆盖零写入，主干不被两层 inert 卡住', await (async () => {
      await p.click('#backupReview .bk-acts [data-action="backup-overwrite-cancel"]');
      await p.waitForTimeout(260);
      return p.evaluate(() => !document.getElementById('backupReview')
        && !document.getElementById('sourceModal')
        && !document.getElementById('view').hasAttribute('inert'));
    })());
    ok('F10 WebDAV 下载无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  console.log('\n[七] 版式：360 窄屏 / 夜墨 / 恢复浮层不受影响');
  {
    const { ctx, p, errs } = await scene(browser, { width: 360 });
    await exportNow(p);
    const small = await p.evaluate(() => {
      const card = document.querySelector('#backupExport .bk-card').getBoundingClientRect();
      const body = document.querySelector('#backupExport .bk-body');
      const acts = document.querySelector('#backupExport .bk-acts').getBoundingClientRect();
      const grid = getComputedStyle(document.querySelector('#backupExport .bk-grid')).gridTemplateColumns;
      return { left: card.left, right: card.right, top: card.top, bottom: card.bottom,
        actsBottom: acts.bottom, scroll: body.scrollHeight > body.clientHeight,
        overflowY: getComputedStyle(body).overflowY, grid };
    });
    ok('G1 360 卡片整张在屏内', small.left >= 0 && small.right <= 360 && small.top >= 0 && small.bottom <= 940, JSON.stringify(small));
    ok('G2 清单单列、卡片内部滚动', small.scroll && small.overflowY === 'auto'
      && small.grid.split(' ').length === 1, JSON.stringify(small));
    ok('G3 按钮区留在屏内', small.actsBottom <= 940, String(small.actsBottom));
    ok('G4 360 无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const night = Object.assign({}, LOCAL, { settings: Object.assign({}, LOCAL.settings, { theme: 'night', paper: 'night' }) });
    const { ctx, p, errs } = await scene(browser, { state: night });
    await exportNow(p);
    const colors = await p.evaluate(() => {
      const okBox = document.querySelector('#backupExport .bk-ok');
      const okB = document.querySelector('#backupExport .bk-ok b');
      const c = document.querySelector('#backupExport .bk-row.is-cinnabar b');
      const j = document.querySelector('#backupExport .bk-row.is-jade b');
      return { theme: document.body.dataset.theme,
        bg: getComputedStyle(okBox).backgroundColor,
        ink: getComputedStyle(document.querySelector('#backupExport .bk-sum')).color,
        okB: getComputedStyle(okB).color,
        cinnabar: c ? getComputedStyle(c).color : '', jade: j ? getComputedStyle(j).color : '' };
    });
    ok('G5 夜墨下青竹框有底色、标题可读', colors.theme === 'night'
      && colors.bg !== 'rgba(0, 0, 0, 0)' && colors.okB !== colors.ink, JSON.stringify(colors));
    ok('G6 夜墨下读红听青各自提亮且不相同',
      !!colors.cinnabar && !!colors.jade && colors.cinnabar !== colors.jade, JSON.stringify(colors));
    ok('G7 夜墨无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, p, errs } = await scene(browser);
    await p.evaluate(() => { document.getElementById('backupFileInput').dataset.mode = 'replace'; });
    const f = path.join(os.tmpdir(), 'mj-be-restore.json');
    fs.writeFileSync(f, JSON.stringify({
      app: 'mojuan', version: 2, exportedAt: new Date().toISOString(),
      state: { v: 5, shelf: ['b1'] }, contents: {}, extras: {}
    }), 'utf8');
    await p.setInputFiles('#backupFileInput', f);
    await p.waitForSelector('#backupReview [data-action="backup-overwrite-go"]', { timeout: 8000 });
    ok('H1 恢复仍摆覆盖对账单，不误弹导出回执',
      await p.evaluate(() => !!document.getElementById('backupReview') && !document.getElementById('backupExport')));
    ok('H2 恢复路径无页面报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log('\n合计 ' + (pass + fail) + ' 条：通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
