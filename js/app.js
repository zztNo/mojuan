/* 墨卷 · 应用逻辑 */
(function () {
  'use strict';
  const D = window.MJ.data;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const view = $('#view');
  const readerRoot = $('#readerRoot');
  const IMP = window.MJ.importer;
  const LOCAL_COLORS = [
    ['#3E5C55', '#1E3733'], ['#6C5878', '#382C43'], ['#8A4B32', '#4B2818'],
    ['#2F4B6E', '#16263C'], ['#5C6B48', '#303B27'], ['#375E68', '#1A333A']
  ];
  const LOCAL_MOTIFS = ['mountain', 'bamboo', 'cloud', 'wave', 'city', 'star', 'flower', 'sword'];
  /* 正文字体：Windows / macOS 字体名都列上，缺哪个自动回退 */
  const FONT_STACKS = {
    song: '"Source Han Serif CN","Source Han Serif SC","Noto Serif CJK SC","Noto Serif SC","Songti SC","STSong","SimSun","宋体",serif',
    hei: '"PingFang SC","Microsoft YaHei","微软雅黑","SimHei","Heiti SC",sans-serif',
    kai: '"Kaiti SC","STKaiti","KaiTi","楷体","SimSun",serif',
    fang: '"FangSong","STFangsong","仿宋","FangSong_GB2312","SimSun",serif'
  };
  const FONT_NAMES = { song: '宋体', hei: '黑体', kai: '楷体', fang: '仿宋' };
  const contentCache = {};
  const chapterInFlight = {};   /* bookId:no -> Promise，防止快速翻章时同一章被并发请求多次 */
  /* 正文缓存必须有上限：一本本地卷正文常在 1–3MB，连开十几本书全留在内存里，
     手机上的标签页很容易被系统回收。这里按「最近使用」排个序，超了就丢最久没碰的
     —— 但正在读的那一卷（state.lastRead）和正在取章的卷永远不动。
     被丢掉的只是内存副本，IndexedDB / localStorage 里的正文还在，下次打开重读即可。 */
  const CACHE_MAX_BOOKS = 6;
  const cacheOrder = [];
  function cacheTouch(id) {
    if (!id) return;
    const i = cacheOrder.indexOf(id);
    if (i >= 0) cacheOrder.splice(i, 1);
    cacheOrder.push(id);
    if (cacheOrder.length > CACHE_MAX_BOOKS) cacheTrim();
  }
  function cacheTrim() {
    while (cacheOrder.length > CACHE_MAX_BOOKS) {
      let victim = -1;
      for (let i = 0; i < cacheOrder.length; i++) {
        const id = cacheOrder[i];
        if (id === state.lastRead) continue;                       /* 正在读的卷 */
        let busy = false;
        for (const k in chapterInFlight) {
          if (k.indexOf(id + '::') === 0) { busy = true; break; }
        }
        if (busy) continue;                                        /* 有章节正在取回 */
        victim = i; break;
      }
      if (victim < 0) break;
      delete contentCache[cacheOrder[victim]];
      cacheOrder.splice(victim, 1);
    }
  }
  let coverUid = 0;
  let readerToken = 0;
  let sourcesReady = Promise.resolve();
  let importing = false;
  /* 断网时 navigator.onLine 为 false；用它决定要不要为在线书发请求、
     以及页面上的提示该说「目录没取回来」还是「现在没有网络」。 */
  function online() { return !(typeof navigator !== 'undefined' && navigator.onLine === false); }

  /* 书源层：书肆 / 藏卷 / 详情 / 阅读器 统一从这里取书
   * 内置公版书、维基文库在线源、本地导入卷，都走同一套接口 */
  const SRC = window.MJ.sources;
  function getBook(id) {
    return SRC.getBook(id) || (state.localBooks || []).find((b) => b.id === id) || null;
  }
  function allBooks() { return SRC.allBooks().concat(state.localBooks || []); }
  function chapterList(b) {
    /* 老备份 / 损坏记录里本地卷可能是 chapters: []，直接返回空数组会让
       chapterList(b)[ch-1].title 抛错。给个「全文」兜底，至少能打开。 */
    if (b.local) {
      const cs = b.chapters || [];
      return cs.length ? cs.map((t, i) => ({ no: i + 1, title: applyS2T(applyClean(t, 'title', b)) }))
        : [{ no: 1, title: '全文' }];
    }
    if (b.chapters && b.chapters.length) {
      /* 阅读规则可只作用标题：目录、翻页、听书都走这里，统一净化 */
      return b.chapters.map((c) => Object.assign({}, c, { title: applyS2T(applyClean(c.title, 'title', b)) }));
    }
    return [{ no: 1, title: '全文' }];
  }
  /* 全书读了多少：progress.pct 只记「本章读到几成」，直接当全书进度显示会大错
   * （读完第 100 章也显示 100%）。这里换算成 (已读章数 + 本章进度) / 总章数。 */
  function bookPct(b) {
    if (!b) return 0;
    const pr = state.progress[b.id];
    if (!pr) return 0;
    const total = Math.max(1, chapterList(b).length);
    const ch = Math.max(1, Math.min(total, Number(pr.ch) || 1));
    const inner = Math.max(0, Math.min(1, Number(pr.pct) || 0));
    return Math.max(0, Math.min(1, (ch - 1 + inner) / total));
  }
  /* 本章的校勘记 / 编者注：由在线书源在取正文时顺手挂在章节对象上。
     内置的离线书没有这类注，返回空数组。 */
  function chapterNotes(b, idx) {
    if (!b) return [];
    const src = SRC.get(b.sourceId);
    if (!src || typeof src.getChapterNotes !== 'function') return [];
    try { return src.getChapterNotes(b.id, idx + 1) || []; } catch (e) { return []; }
  }
  /* 注号 → 注文。书源拆出来的注文长这样：「〔1〕某某当作某某」，正文里则留着
     原来的 [1] 标记。把两边对上，正文里那个 [1] 就能点开就地看，不必翻到章末。
     没编号的校勘句按出现顺序补号：正文里要正好有对应的 [k] 才认，认不上就当没有。 */
  function noteIndex(b, idx) {
    const map = {};
    let seq = 0;
    chapterNotes(b, idx).forEach((raw) => {
      const s = String(raw || '').trim();
      if (!s) return;
      const m = s.match(/^[〔\[(（]\s*(\d{1,3})\s*[〕\])）]\s*([\s\S]*)$/);
      if (m) {
        const n = Number(m[1]);
        if (!map[n] && m[2].trim()) map[n] = m[2].trim();
      } else {
        seq += 1;
        if (!map[seq]) map[seq] = s;
      }
    });
    return map;
  }
  /* 导入阅读 App 导出的净化规则 JSON。认 ReplaceRule 字段，也认墨卷自己的
     {pattern,replacement} 数组；旧文本格式每行一条。返回 null 表示无法识别。 */
  function parseReplaceRules(text) {
    let data;
    try { data = JSON.parse(String(text).replace(/^\uFEFF/, '')); }
    catch (e) {
      // 不是 JSON，按文本格式解析：正则 => 替换 / 文本 :: 替换，# 后是标记
      const lines = String(text).split('\n').map((x) => x.trim()).filter(Boolean);
      if (!lines.length) return null;
      const out = [];
      lines.forEach((line) => {
        const hash = line.indexOf('#');
        const body = (hash >= 0 ? line.slice(0, hash) : line).trim();
        const meta = hash >= 0 ? line.slice(hash + 1) : '';
        const plain = body.indexOf('::') >= 0;
        const parts = plain ? body.split(/\s*::\s*/) : body.split(/\s*(?:=>|==>)\s*/);
        const pattern = (parts[0] || '').trim();
        if (!pattern) return;
        if (!plain) { try { new RegExp(pattern); } catch (e2) { return; } }
        const r = {
          name: '', group: '', pattern, replacement: parts.slice(1).join(plain ? '::' : '=>'),
          isRegex: !plain, isEnabled: meta.indexOf('停用') < 0,
          scopeContent: true, scopeTitle: meta.indexOf('标题') >= 0,
          scope: '', excludeScope: '', flags: 'g'
        };
        const g = meta.match(/组:(\S+)/), sc = meta.match(/源:(\S+)/), ex = meta.match(/排除:(\S+)/);
        if (g) r.group = g[1];
        if (sc) r.scope = sc[1];
        if (ex) r.excludeScope = ex[1];
        out.push(r);
      });
      return out.length ? out : null;
    }
    const arr = Array.isArray(data) ? data
      : (data && Array.isArray(data.replaceRules) ? data.replaceRules
        : (data && Array.isArray(data.rules) ? data.rules : []));
    if (!arr.length) return null;
    return arr.filter((r) => r && typeof r === 'object' && r.pattern).map((r) => ({
      name: String(r.name || ''), group: String(r.group || ''),
      pattern: String(r.pattern), replacement: String(r.replacement || ''),
      isRegex: r.isRegex !== false, isEnabled: r.isEnabled !== false,
      scope: String(r.scope || ''), excludeScope: String(r.excludeScope || ''),
      scopeTitle: r.scopeTitle === true, scopeContent: r.scopeContent !== false,
      flags: r.flags || 'g', order: Number(r.order) || 0
    }));
  }

  /* 内容净化：兼容阅读 App 的替换规则（ReplaceRule）核心字段。
     pattern/replacement + isRegex（false 为纯文本）+ scope（限定书源）+
     scopeTitle/scopeContent（作用标题/正文）+ isEnabled + group。
     旧的纯文本格式「正则 => 替换」在导入时转成对象，这里只认对象。 */
  function ruleMatchesScope(r, b) {
    const source = b ? String(b.sourceId || b.id || '') : '';
    const srcName = b && b.sourceId ? String((SRC.get(b.sourceId) || {}).name || '') : '';
    const inList = (field) => {
      const raw = r[field];
      if (!raw) return false;
      const names = String(raw).split(/[,，]/).map((x) => x.trim()).filter(Boolean);
      return names.some((n) => source === n || srcName === n);
    };
    if (r.scope && !inList('scope')) return false;
    if (r.excludeScope && inList('excludeScope')) return false;
    return true;
  }
  function applyClean(text, kind, b) {
    if (!text) return text;
    const rules = state.settings.cleanRules || [];
    let s = String(text);
    rules.forEach((r) => {
      if (!r || !r.pattern || r.isEnabled === false || !ruleMatchesScope(r, b)) return;
      if (kind === 'title' && r.scopeTitle === false) return;
      if (kind === 'content' && r.scopeContent === false) return;
      const rep = r.replacement || '';
      try {
        if (r.isRegex === false) {
          // 纯文本：split/join 不会把 . * ( ) 当正则元字符
          s = s.split(r.pattern).join(rep);
        } else {
          s = s.replace(new RegExp(r.pattern, r.flags || 'g'), rep);
        }
      } catch (e) { /* 写错的规则跳过，不影响阅读 */ }
    });
    return s;
  }
  /* 简繁转换：在净化之后做，正文与章节标题都走这里 */
  function applyS2T(text) {
    return state.settings.s2t && globalThis.MJ_S2T && typeof MJ_S2T.convert === 'function'
      ? MJ_S2T.convert(text) : text;
  }
  /* 正文段落：跳过占位提示与「本章完」，免得把错误提示洗掉或抹掉章末标记 */
  function cleanParagraphs(paras, b) {
    const rules = (state.settings.cleanRules || []);
    const s2t = state.settings.s2t && globalThis.MJ_S2T;
    if (!rules.length && !s2t) return paras;
    return paras.map((t) => {
      if (!t || /^（(这一章暂未取到|本章内容未能读取)/.test(t) || t.indexOf('（本章完') === 0) return t;
      const s = applyS2T(applyClean(t, 'content', b));
      return s.trim() || t;
    });
  }
  function paragraphs(b, idx) {
    const cleaned = (arr) => cleanParagraphs(arr, b);
    if (b.local) {
      const rec = contentCache[b.id];
      const c = rec && rec.chapters && rec.chapters[idx];
      return cleaned(c && c.paras && c.paras.length ? c.paras : ['本章内容未能读取，请重新导入这卷。']);
    }
    /* 内置源直接同步取；在线源走预取缓存 */
    const sync = SRC.getChapterSync(b.id, idx + 1);
    if (sync && sync.length) return cleaned(sync);
    const rec = contentCache[b.id];
    const c = rec && rec.chapters && rec.chapters[idx];
    if (c && c.paras && c.paras.length) return cleaned(c.paras);
    const why = c && c.error ? '（' + c.error + '）' : '';
    return ['（这一章暂未取到正文' + why + '，点下方「重新取回」再试一次）'];
  }
  /* 这一章现在拿不拿得到正文：paragraphs() 取不到时会塞一句提示当正文，
     听卷不能把提示念出来，也得能分清「空章」和「没取回来」。 */
  function hasChapterBody(b, no) {
    if (!b) return false;
    if (b.local) {
      const rec = contentCache[b.id];
      const c = rec && rec.chapters && rec.chapters[no - 1];
      return !!(c && c.paras && c.paras.length);
    }
    const sync = SRC.getChapterSync(b.id, no);
    if (sync && sync.length) return true;
    const rec = contentCache[b.id];
    const c = rec && rec.chapters && rec.chapters[no - 1];
    return !!(c && c.paras && c.paras.length);
  }
  /* 搜索用：把「现在拿得到」的章节正文摊平成一个数组，取不到的留 null。
     内置卷走同步源（单文件离线版也走这条），在线 / 本地卷走 contentCache。 */
  function loadedParas(b, rec) {
    const total = chapterList(b).length;
    const out = [];
    let any = false;
    for (let i = 0; i < total; i++) {
      const c = rec && rec.chapters && rec.chapters[i];
      if (c && c.paras && c.paras.length) { out.push(c.paras); any = true; continue; }
      let sync = null;
      try { sync = SRC.getChapterSync(b.id, i + 1); } catch (e) { sync = null; }
      if (sync && sync.length) { out.push(sync); any = true; } else out.push(null);
    }
    return any ? out : [];
  }
  /* 连续取章失败时的冷却阶梯：断网时别让翻章 / 全书检索把书源打爆 */
  const CHAPTER_BACKOFF = [0, 3000, 8000, 18000, 30000];
  /* 书源取不到正文时可能返回一句占位提示而不是抛错。这类字符串绝不能当成功
     正文落库：否则冷却阶梯不触发、联网后也永不重取，用户会一直看着那句提示。 */
  const CHAPTER_RETRYABLE_RE = /^（?(需要联网|这一章没取回来|这一章暂未取到|本章内容未能读取)/;
  function isRetryablePlaceholder(paras) {
    return !!(paras && paras.length === 1 && CHAPTER_RETRYABLE_RE.test(String(paras[0] || '').trim()));
  }
  /* 正文按需取：内置书首次打开要加载整本分片，在线源逐章取回 */
  async function ensureChapter(b, no) {
    if (!b || b.local) return;
    const src = SRC.get(b.sourceId);
    if (!src || typeof src.getChapter !== 'function') return;
    if (SRC.getChapterSync(b.id, no)) return;
    const rec = contentCache[b.id] || (contentCache[b.id] = { id: b.id, chapters: [] });
    cacheTouch(b.id);
    const prev = rec.chapters[no - 1];
    if (prev && prev.paras) return;
    /* 冷却期内复用上次的失败标记，不再发请求；用户点「重新取回」会删掉记录，立即放行 */
    if (prev && prev.error && Date.now() < (prev.retryAt || 0)) return;
    /* 同一章已在取回中（目录回写触发的二次 ensure 等），直接复用那次请求 */
    const inflightKey = b.id + '::' + no;
    if (chapterInFlight[inflightKey]) { await chapterInFlight[inflightKey]; return; }
    const task = (async () => {
      try {
        const paras = await src.getChapter(b.id, no);
        if (isRetryablePlaceholder(paras)) {
          /* 按失败记，走冷却阶梯：联网后或点「重新取回」才会再发一次请求 */
          const attempts = Math.min(CHAPTER_BACKOFF.length - 1, ((prev && prev.attempts) || 0) + 1);
          rec.chapters[no - 1] = {
            title: '', paras: null, error: '章节未取回',
            attempts, retryAt: Date.now() + CHAPTER_BACKOFF[attempts]
          };
        } else if (paras && paras.length) {
          rec.chapters[no - 1] = { title: '', paras: paras };
        }
        /* 在线源可能在这一步才拿到真实章节目录，回写到索引 */
        const meta = SRC.getBook(b.id);
        if (meta && meta.chapters && meta.chapters.length <= 1 && paras && paras.length
            && !isRetryablePlaceholder(paras)) {
          const fresh = await src.getBookMeta && await src.getBookMeta(b.id);
          if (fresh && fresh.chapters && fresh.chapters.length > 1) meta.chapters = fresh.chapters;
        }
      } catch (e) {
        /* 别只留一句通用提示：把失败原因写进缓存，渲染处能告诉用户
           是超时 / 书源被停用 / 章节不存在，重试也知道该重试什么。 */
        const raw = (e && e.message ? String(e.message) : '')
          .replace(/[（）\r\n]/g, ' ').trim();
        const attempts = Math.min(CHAPTER_BACKOFF.length - 1, ((prev && prev.attempts) || 0) + 1);
        rec.chapters[no - 1] = {
          title: '', paras: null,
          error: raw ? raw.slice(0, 60) : '取回失败',
          attempts, retryAt: Date.now() + CHAPTER_BACKOFF[attempts]
        };
      }
    })();
    chapterInFlight[inflightKey] = task;
    try { await task; } finally { delete chapterInFlight[inflightKey]; }
  }

  /* ---------- 在线书整本缓存 ----------
     在线源平时只取当前章与下一章，断网就只剩翻过的部分。「离线全书」按 3 路
     并发把整本取回来写进 IndexedDB；打开在线书时先回读这份正文，没网也能读。
     缓存进度挂在页面底部，切到别的页面也看得见，随时能停。 */
  const idbChecked = new Set();
  let cacheJob = null;

  function offlineInfo(id) {
    const o = (state.offline || {})[id];
    return o && Number(o.total) > 0 ? o : null;
  }

  function paintCacheBar(job) {
    let el = document.getElementById('cacheBar');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cacheBar';
      el.className = 'cache-bar';
      el.innerHTML = '<div class="cb-line"><span class="cb-txt"></span>'
        + '<button class="cb-stop" type="button">取消</button></div>'
        + '<div class="cb-track"><i></i></div>';
      el.querySelector('.cb-stop').addEventListener('click', () => {
        if (!cacheJob) return;
        cacheJob.cancel = true;
        const t = el.querySelector('.cb-txt');
        if (t) t.textContent = '正在停下…';
      });
      document.body.appendChild(el);
    }
    const seen = job.done + job.failed;
    const t = el.querySelector('.cb-txt');
    if (t) t.textContent = '离线缓存 ' + seen + '/' + job.total
      + (job.failed ? ' · 失败 ' + job.failed : '');
    const bar = el.querySelector('.cb-track i');
    if (bar) bar.style.width = Math.max(1, Math.round((seen / job.total) * 100)) + '%';
  }

  function dropCacheBar() {
    const el = document.getElementById('cacheBar');
    if (el) el.remove();
  }

  async function cacheWholeBook(id) {
    const b = getBook(id);
    if (!b) return;
    if (b.local) { toast('本地卷本来就在本机，不用缓存'); return; }
    if (cacheJob && cacheJob.id === id) { cacheJob.cancel = true; return; }
    if (cacheJob) { toast('正在缓存另一卷，等它跑完再来'); return; }
    if (b.kind === 'comic') { toast('漫画卷的图片暂不参与整本缓存'); return; }
    const total = chapterList(b).length;
    if (total <= 1) { toast('章目还没取回，先打开一次目录再试'); return; }
    const job = { id, total, done: 0, failed: 0, cancel: false };
    cacheJob = job;
    /* 单独攒一份正文表：contentCache 有 LRU 淘汰，几百章跑下来早期章节
       可能已经被挤出去，直接拿它落盘会漏章。 */
    const prevRec = contentCache[id] || {};
    const store = Array.isArray(prevRec.chapters) ? prevRec.chapters.slice() : [];
    for (let i = 0; i < total; i++) if (!store[i]) store[i] = { title: '', paras: null };
    paintCacheBar(job);
    /* v219：落盘也走三态。缓存是边取边写的活儿，中途每 8 章落一次，真正
       决定「磁盘上现在有哪几章」的是最后一次落盘；中途几次只记次数，别拿
       一次半路的降级去替最后结果说话。旧流程用 saveContent()，idb() 静默
       退回本机存储、写不下也只回 false，最后照样说「已全部存到本机，
       N 章断网也能读」—— 谎报断网可读。 */
    let weakFlushes = 0, deadFlushes = 0, flushCount = 0;
    const flush = async () => {
      const v = await saveContentTracked(id, { id, chapters: store, kind: prevRec.kind });
      flushCount += 1;
      if (v === 'ls') weakFlushes += 1;
      else if (v === 'none') deadFlushes += 1;
      return v;
    };
    let cursor = 1;
    const worker = async () => {
      while (!job.cancel) {
        const no = cursor++;
        if (no > total) return;
        await ensureChapter(b, no);
        const rec = contentCache[id];
        const c = rec && rec.chapters && rec.chapters[no - 1];
        if (c && c.paras && c.paras.length) {
          store[no - 1] = { title: c.title || '', paras: c.paras.slice() };
          job.done += 1;
        } else {
          job.failed += 1;
        }
        paintCacheBar(job);
        if ((job.done + job.failed) % 8 === 0) await flush();
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, total) }, worker));
    const via = await flush();
    dropCacheBar();
    cacheJob = null;
    state.offline = state.offline || {};
    if (via === 'none') {
      /* 两层都写不下：这次没有一份能确认的落盘结果，旧的离线标记不能再挂着 */
      delete state.offline[id];
    } else {
      state.offline[id] = { done: job.done, failed: job.failed, total, at: Date.now() };
    }
    const saveOK = save();
    const head = '《' + b.title + '》';
    if (via === 'none') {
      toast(head + '这次没存进本机（空间不足），' + job.done + '/' + total
        + ' 章只是这会儿能读，别当成断网也读得到');
    } else if (job.cancel) {
      toast('已停下：' + job.done + '/' + total + ' 章存在本机，已取回的部分可以离线读');
    } else if (job.failed) {
      toast(head + '存下 ' + job.done + '/' + total + ' 章 · ' + job.failed
        + ' 章没取回，联网后可以再点一次补齐');
    } else {
      toast(head + '已全部存到本机，' + total + ' 章断网也能读');
    }
    if (via === 'ls') toast(head + '正文只落在本机存储，空间一满就存不下别的卷');
    if (!saveOK) toast('名册没能存下：离线标记关掉页面可能就丢了');
    /* 只有真出事才拦一道：章没取回是网络抖动，toast 已说清并提示可补齐，
       不摆浮层；正文降级 / 两层写不下 / 名册没存下才摆这张回执。 */
    if (via !== 'idb' || !saveOK) {
      showCacheReport({
        title: b.title, total, done: job.done, missed: job.failed, cancel: !!job.cancel,
        via, saveOK, flushCount, weakFlushes, deadFlushes
      });
    }
    return job.done;
  }

  /* ---------- 缓存结果回执：有损失才摆，只按最后一次落盘的那份算 ----------
     复用 #importReport 的容器、关闭键与 Esc / inert 登记，不新造浮层。清单里的
     章数、落盘去向、名册结果全从这一趟 cacheWholeBook 的真实结果现算；会话态
     里的一张单子，不进 state、不改备份格式。 */
  /* v221：读坏本机配置的启动回执。复用 #importReport 容器，关闭键、Esc、
     inert 与 CSS 全不动，跟 v219 的缓存回执同一套路；只在真出事时摆一次。 */
  function paintMixedReport(root, r) {
    const keptN = r.items.filter((x) => x.kept).length;
    const cfg = r.items.filter((x) => x.scope !== 'content' && x.scope !== 'cache');
    const cnt = r.items.filter((x) => x.scope === 'content');
    const cacheItems = r.items.filter((x) => x.scope === 'cache');
    const warn = [];
    if (cnt.length) warn.push('<div><b>有 ' + cnt.length + ' 卷正文读不出来</b>：不是内容丢了，是本机存的那份解不开。'
      + '页面这会儿翻不到字，<b>原文还在磁盘上，一处没删</b>；别按「请重新导入」去盖掉它。</div>');
    if (cfg.length) {
      /* 只坏了音色这类单项配置：名册好好开着，别照搬「空名册」那句 */
      const bootEmpty = cfg.some((x) => x.key === KEY || x.key === COVERS_KEY);
      warn.push(cfg.every((x) => x.scope === 'voice')
        ? '<div><b>有 ' + cfg.length + ' 项配置读不出来</b>：先按默认值用了（'
          + cfg.map((x) => esc(x.label)).join('、')
          + '），没写回原处，原文还在这台机器上，一处没删；这项里可能存着密钥，先别急着改设置。</div>'
        : bootEmpty
          ? '<div><b>这次打开用的是空名册</b>：另有 ' + cfg.length
            + ' 处配置读不出来，墨卷没去猜内容；启动这一次没有写回原处，先别急着改动设置。</div>'
          : '<div><b>有 ' + cfg.length + ' 项配置读不出来</b>：先按默认值用了（'
            + cfg.map((x) => esc(x.label)).join('、')
            + '），没写回原处，原文还在这台机器上，一处没删；先别急着改设置。</div>');
    }
    if (cacheItems.length) {
      warn.push('<div><b>有 ' + cacheItems.length + ' 项在线目录缓存读不出来</b>：'
        + '只影响在线书库目录的加载速度，联网会重新取，<b>原文还在磁盘上，一处没删</b>；这不丢书，也不用重新导入整卷。</div>');
    }
    warn.push('<div><b>先留一份底再动手</b>：'
      + (keptN === r.items.length
        ? '已在本机另存了副本（原键加 .broken），导出的完整备份也会带上；收好之后再导入或缓存才稳妥。'
        : '有的副本没能另存（本机空间不足或内容太大）。墨卷暂时不写回这几个键，'
          + '请先点「下载原始内容」收好，确认存好之后才允许写回。') + '</div>');
    const group = (title, list) => list.length
      ? '<div class="bk-group"><h4>' + title + '</h4><div class="bk-grid">'
        + list.map((x) => '<div class="bk-row" data-key="' + esc(x.key) + '"><span>' + esc(x.label)
          + '</span><b>' + x.len + ' 字 · ' + (x.kept ? '有副本' : '没副本') + '</b></div>').join('')
        + '</div></div>' : '';
    const recoverHint = (cacheItems.length && !cnt.length && !cfg.length)
      ? '<div><b>想找回来</b>：目录缓存联网会重新取，不用恢复备份；想留底也可以先点「下载原始内容」。</div>'
      : '<div><b>想找回来</b>：先在下面下载原始内容收好，再用「墨斋 · 卷档管理」的备份恢复。</div>';
    root.innerHTML = `<div class="sh-backdrop" data-action="import-done"></div>
      <div class="sh-card bk-card is-import is-boot" role="dialog" aria-modal="true" aria-label="本机数据读取回执">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>本机数据读不出来</b><em class="is-danger">先看一眼</em></div>
          <button class="icon-btn" data-action="import-done" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">读不出来 <b>${r.items.length}</b> 处 · 本机副本 <b>${keptN}</b> 处 · 原键 <b>一处没动</b></div>
          <div class="bk-warn">${warn.join('')}</div>
          <div class="bk-note">
            <div><b>不替你猜</b>：坏掉的记录可能是写一半被截断，也可能是别的脚本改过；墨卷不自动修、不自动删。</div>
            ${recoverHint}
            <div>读不出来的键：${r.items.map((x) => esc(x.key)).join('、')}</div>
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          ${group('读不出来的正文', cnt)}${group('读不出来的配置', cfg)}${group('读不出来的目录缓存', cacheItems)}
        </div>
        <div class="bk-acts">
          <button class="btn btn-ghost" data-action="boot-download">下载原始内容</button>
          <button class="btn btn-primary" data-action="import-done">知道了</button>
        </div>
      </div>`;
  }
  function paintBootReport(root, r) {
    /* 含正文、音色或目录缓存读坏时换一组说法：纯配置场景逐字沿用 v221，已有断言照旧 */
    if (r.items.some((x) => x.scope === 'content' || x.scope === 'voice' || x.scope === 'cache')) { paintMixedReport(root, r); return; }
    const keptN = r.items.filter((x) => x.kept).length;
    const warn = [
      '<div><b>这次打开用的是空名册</b>：本机有 ' + r.items.length
        + ' 处配置读不出来，墨卷没去猜内容。书架、进度与设置这会儿看着是空的；'
        + '启动这一次没有写回原处，原来的内容还在这台机器上，一处没删；先别急着改动设置。</div>',
      '<div><b>先留一份底再动手</b>：'
        + (keptN === r.items.length
          ? '已在本机另存了副本（原键加 .broken），导出的完整备份也会带上；之后你一改设置，存档就会写回原处，副本还在。'
          : '有的副本没能另存（本机空间不足或内容太大）。墨卷暂时不写回这几个键，'
            + '请先点「下载原始内容」收好，确认存好之后才允许存档。')
        + '</div>'
    ];
    root.innerHTML = `<div class="sh-backdrop" data-action="import-done"></div>
      <div class="sh-card bk-card is-import is-boot" role="dialog" aria-modal="true" aria-label="本机数据读取回执">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>本机数据读不出来</b><em class="is-danger">先看一眼</em></div>
          <button class="icon-btn" data-action="import-done" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">读不出来 <b>${r.items.length}</b> 处 · 本机副本 <b>${keptN}</b> 处 · 启动时 <b>没写回</b></div>
          <div class="bk-warn">${warn.join('')}</div>
          <div class="bk-note">
            <div><b>不替你猜</b>：坏掉的 JSON 可能是写一半被截断，也可能是别的脚本改过；墨卷不自动修、不自动删，留着原样给你或备份文件去认。</div>
            <div><b>想找回来</b>：去「墨斋 · 卷档管理」用之前的完整备份恢复；恢复会另走对账清单，不会悄悄盖掉现在这份。</div>
            <div>读不出来的键：${r.items.map((x) => esc(x.key)).join('、')}</div>
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          <div class="bk-group"><h4>读不出来的几处</h4><div class="bk-grid">
            ${r.items.map((x) => `<div class="bk-row" data-key="${esc(x.key)}"><span>${esc(x.label)}</span><b>${x.len} 字 · ${x.kept ? '有副本' : '没副本'}</b></div>`).join('')}
          </div></div>
        </div>
        <div class="bk-acts">
          <button class="btn btn-ghost" data-action="boot-download">下载原始内容</button>
          <button class="btn btn-primary" data-action="import-done">知道了</button>
        </div>
      </div>`;
  }
  /* 正文读坏发生在开卷的 await 里：排到微任务里再摆，别和 go('shelf') 抢 DOM。
     启动回执已经开着时，新读坏一处要当场补进同一张清单（保留滚动与焦点），
     别让回执上的数字停在刚打开那一刻；别的回执（导入 / 缓存）照旧不抢。 */
  let brokenReportPending = false;
  let brokenReportGen = 0;
  function refreshBootReport() {
    const r = ui.importReport, root = $('#importReport');
    if (!r || r.kind !== 'boot' || !root) return;
    const act = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.action;
    const body = root.querySelector('.bk-body');
    const scrollTop = body ? body.scrollTop : 0;
    r.items = bootBroken.map((x) => ({ key: x.key, label: x.label, len: x.len, kept: x.kept, scope: x.scope || 'config' }));
    paintImportReport();
    const nextBody = root.querySelector('.bk-body');
    if (nextBody) nextBody.scrollTop = scrollTop;
    if (act) {
      const btn = Array.from(root.querySelectorAll('.bk-acts button')).find((b) => b.dataset.action === act);
      if (btn) btn.focus({ preventScroll: true });
    }
  }
  function scheduleBrokenReport() {
    if (brokenReportPending) return;
    brokenReportPending = true;
    const gen = brokenReportGen;
    Promise.resolve().then(() => {
      brokenReportPending = false;
      if (gen !== brokenReportGen) return;
      if (ui.importReport) { refreshBootReport(); return; }
      /* 目录缓存可重新联网取，不单独为它拦一道；墨斋常驻入口仍能看到清单 */
      if (bootBroken.every((x) => x.scope === 'cache')) return;
      showBootReport();
    });
  }
  function showBootReport() {
    if (!bootBroken.length) return;
    let root = $('#importReport');
    if (!root) { root = document.createElement('div'); root.id = 'importReport'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.importReport = {
      kind: 'boot',
      items: bootBroken.map((x) => ({ key: x.key, label: x.label, len: x.len, kept: x.kept, scope: x.scope || 'config' }))
    };
    paintImportReport();
    syncModalInert();
    const done = root.querySelector('.bk-acts [data-action="import-done"]');
    if (done) done.focus({ preventScroll: true });
  }
  function downloadBootRaw() {
    const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
    const name = '墨卷-读坏的本机数据-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate())
      + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.json';
    const payload = JSON.stringify({
      app: 'mojuan', kind: 'broken-config', at: d.toISOString(),
      files: bootBroken.map((x) => ({ key: x.key, label: x.label, scope: x.scope || 'config', chars: x.len, text: x.raw }))
    }, null, 2);
    if (!downloadText(name, [payload])) { toast('下载没能开始：浏览器拦住了文件保存'); return; }
    bootRawSaved = true;
    toast('原始内容已交给下载，确认文件存好后，墨卷就不再拦着存档了');
  }
  function paintCacheReport(root, r) {
    /* 清单是双列窄格：标签与值都收短，430 / 360 下不把「最后落盘去向」挤成省略号；
       「只有几 MB」这类解释放在上面的警示框里说，不占清单的格子。 */
    const where = { idb: '浏览器正文库', ls: '本机存储', none: '没写进本机' }[r.via] || '没写进本机';
    const warn = [];
    if (r.via === 'none') warn.push('<div><b>这一趟正文没写进本机</b>：正文库打不开，退回本机存储又写不下。'
      + '页面里这会儿能翻到的章只是内存里的，离线标记已经清掉；别按「已存 ' + r.done + ' 章」去断网读。</div>');
    if (r.via === 'ls') warn.push('<div><b>正文只落在本机存储</b>：这台设备没用上浏览器正文库，'
      + '整本挤在只有几 MB 的本机存储里。现在能读，但空间一满就存不下别的卷；换到能正常用正文库的环境再缓存一次更稳妥。</div>');
    if (!r.saveOK) warn.push('<div><b>名册没能存下</b>：离线标记关掉页面可能就丢了，先去「墨斋 · 卷档管理」清出空间。</div>');
    root.innerHTML = `<div class="sh-backdrop" data-action="import-done"></div>
      <div class="sh-card bk-card is-import" role="dialog" aria-modal="true" aria-label="缓存结果回执">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>缓存结果 · 有话要说</b><em class="is-danger">先看一眼</em></div>
          <button class="icon-btn" data-action="import-done" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">《${esc(r.title)}》 · 取回 <b>${r.done}</b>/${r.total} 章 · 没取回 <b>${r.missed}</b> 章 · 中途落盘 <b>${r.flushCount}</b> 次</div>
          ${warn.length ? `<div class="bk-warn">${warn.join('')}</div>` : ''}
          <div class="bk-note">
            <div><b>只按最后一次落盘算</b>：缓存边取边写，磁盘上真有哪几章由最后一次落盘定；中途那几次只记次数，不拿半路的降级替结果说话。</div>
            <div><b>没取回的章不算写失败</b>：那是联网取章的事，toast 里已说清可以再点一次补齐，只有正文没存稳才摆这张单子。</div>
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          <div class="bk-group"><h4>这一趟缓存的账</h4><div class="bk-grid">
            <div class="bk-row"><span>取回并写进</span><b>${r.done} 章</b></div>
            <div class="bk-row"><span>没取回</span><b>${r.missed} 章</b></div>
            <div class="bk-row"><span>最后落盘去向</span><b>${where}</b></div>
            <div class="bk-row"><span>降级 / 没写进</span><b>${r.weakFlushes} / ${r.deadFlushes} 次</b></div>
            <div class="bk-row"><span>名册与标记</span><b>${r.saveOK ? '已存下' : '没存下'}</b></div>
            <div class="bk-row"><span>中途停下</span><b>${r.cancel ? '是' : '否'}</b></div>
          </div></div>
        </div>
        <div class="bk-acts"><button class="btn btn-primary" data-action="import-done">知道了</button></div>
      </div>`;
  }
  function showCacheReport(r) {
    let root = $('#importReport');
    if (!root) { root = document.createElement('div'); root.id = 'importReport'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.importReport = Object.assign({ kind: 'cache' }, r);
    paintImportReport();
    syncModalInert();
    const done = root.querySelector('.bk-acts [data-action="import-done"]');
    if (done) done.focus({ preventScroll: true });
  }

  /* 打开在线书前先把本机存过的正文回读一次（每卷一次），
     否则断网时 contentCache 是空的，明明缓存过也打不开。 */
  async function hydrateOffline(id) {
    if (idbChecked.has(id)) return;
    idbChecked.add(id);
    let rec;
    try { rec = await loadContent(id); } catch (e) { return; }
    if (!rec || !Array.isArray(rec.chapters) || !rec.chapters.length) return;
    const cur = contentCache[id] || (contentCache[id] = { id, chapters: [] });
    rec.chapters.forEach((c, i) => {
      if (c && c.paras && c.paras.length && !(cur.chapters[i] && cur.chapters[i].paras)) cur.chapters[i] = c;
    });
    cacheTouch(id);
  }

  /* 读到一章就顺手把下一章取回来：真翻到下一章时是「翻过去就有字」，
     而不是先看一屏「正在取回」。只在空闲时发一次请求，离线、后台标签、
     正在全书检索、已经离开这一卷时都不做。 */
  let prefetchCancel = null;
  function prefetchNext(b, ch) {
    if (prefetchCancel) { prefetchCancel(); prefetchCancel = null; }
    /* 漫画卷：下一图提前解码，翻页时不白屏 */
    if (b && b.kind === 'comic') {
      const imgs = (contentCache[b.id] || {}).images || [];
      const next = imgs[Number(ch)];
      if (next) { const im = new Image(); im.src = next; }
      return;
    }
    if (!b || b.local || !b.online) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (document.hidden) return;
    const sd = $('#searchDrawer');
    if (sd && !sd.hidden) return;                       /* 全书检索正在跑，别再抢带宽 */
    const next = Number(ch) + 1;
    if (!(next > 1) || next > chapterList(b).length) return;
    if (SRC.getChapterSync(b.id, next)) return;          /* 内置书本来就是同步的 */
    const run = () => {
      prefetchCancel = null;
      const bb = getBook(b.id);
      if (!bb || state.lastRead !== bb.id) return;      /* 已经换卷 / 出阅读器 */
      if (document.hidden) return;
      ensureChapter(bb, next).catch(() => {});
    };
    if (window.requestIdleCallback) {
      const id = requestIdleCallback(run, { timeout: 3000 });
      prefetchCancel = () => cancelIdleCallback(id);
    } else {
      const id = setTimeout(run, 700);
      prefetchCancel = () => clearTimeout(id);
    }
  }

  /* 正文放 IndexedDB，localStorage 只放轻量元数据 */
  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('mojuan-lib', 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('books')) r.result.createObjectStore('books'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  /* file:// 单文件版没有 IndexedDB，降级到 localStorage */
  const LS_PREFIX = 'mojuan.content.';
  /* 正文库打不开时（单文件离线版就是这条路）退回本机存储读整卷正文。
     旧写法 JSON.parse 没接住：坏串一路抛到各调用点的静默 catch 里，界面说
     「内容已丢失，请重新导入」，而原文其实还在磁盘上 —— 用户照着提示重导
     一次就把唯一一份盖掉了。这里只校验 JSON 与「是个对象」，不挑内部字段：
     老记录、只有 paras 的简版记录都算能读，字段完整性由上层自己判断。 */
  function readLSContent(key, id) {
    let raw;
    try { raw = localStorage.getItem(key); }
    catch (e) { return undefined; }
    if (raw == null || raw === '') return undefined;
    let val;
    try {
      val = JSON.parse(raw);
      const shapeOK = !!val && typeof val === 'object' && !Array.isArray(val);
      if (!shapeOK) throw new Error('shape');
    } catch (e) {
      noteBroken(key, contentLabel(id), raw, 'content');
      return undefined;
    }
    return val;
  }
  function idbFallback(method, id, value) {
    const key = LS_PREFIX + id;
    if (method === 'get') return readLSContent(key, id);
    /* 副本没留成、用户也还没下载收好：put / delete 都会盖掉唯一一份原文 */
    if (bootKeyLocked(key)) { bootLockWarn(); return false; }
    if (method === 'put') { localStorage.setItem(key, JSON.stringify(value)); return true; }
    localStorage.removeItem(key); return true;
  }
  function idb(method, id, value) {
    let task;
    try {
      task = openDB().then((db) => new Promise((res, rej) => {
        const tx = db.transaction('books', method === 'get' ? 'readonly' : 'readwrite');
        const req = tx.objectStore('books')[method](...(method === 'put' ? [value, id] : [id]));
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
        tx.oncomplete = () => db.close();
      }));
    } catch (e) { task = Promise.reject(e); }
    return task.catch(() => idbFallback(method, id, value));
  }
  const saveContent = (id, content) => idb('put', id, content);
  const loadContent = (id) => idb('get', id);
  const deleteContent = (id) => idb('delete', id);

  /* 导入专用：要能说清「这卷正文落在哪一层」。idb() 的 catch 会静默退回
     localStorage，调用方接不到任何信号；而退回 localStorage 若又因配额抛错，
     旧流程仍把这一卷算成导入成功，书架摆出一卷点开是空的。这里等事务
     oncomplete 才算写稳、onabort 单独收口，返回 idb / ls / none 三态；
     其它正文读写仍走 idb()，一个数不动。 */
  function saveContentTracked(id, content) {
    return openDB().then((db) => new Promise((res) => {
      let settled = false;
      const done = (v) => {
        if (settled) return; settled = true;
        try { db.close(); } catch (e) { /* 已关 */ }
        res(v);
      };
      const tx = db.transaction('books', 'readwrite');
      tx.objectStore('books').put(content, id);
      tx.oncomplete = () => done('idb');
      tx.onerror = () => done('ls');
      tx.onabort = () => done('ls');
    })).catch(() => 'ls').then((v) => {
      if (v === 'idb') return 'idb';
      /* 单文件版 / 正文库异常：明确退回本机存储，让回执说清后果 */
      try { return idbFallback('put', id, content) ? 'ls' : 'none'; }
      catch (e) { return 'none'; }
    });
  }

  /* 本地卷去重指纹：只用元数据，老备份里没有 fingerprint 的卷也能按同样规则重算。
     正文不进指纹——同一个文件重导字数一致，不同版本字数/章名通常不同。 */
  function localFingerprint(title, author, words, chapterTitles) {
    return [title, author, words, (chapterTitles || []).length,
      String((chapterTitles || [])[0] || '')].join('\u0001');
  }

  /* ---------- 导入前卷单：先扫一眼，只有可疑才拦 ----------
     v216 的回执是「写完之后交代」，可有三类事等写完才发现就晚了：编码猜错
     整卷乱码、没认出章名把整本塞成一章、与藏卷里已有的卷撞了名。这里在
     落笔前把解析结果摆成一张卷单，逐卷可勾；解析只做一次，结果缓存给
     importFiles 复用。正常导入一个数不动、一次也不拦。 */
  const IMPORT_ENC_NAME = {
    'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE',
    'gb18030': 'GB18030 / GBK', 'big5': 'Big5'
  };
  function importProbeFlags(it) {
    const flags = [];
    if (it.enc && it.enc !== 'utf-8') {
      flags.push('按 ' + (IMPORT_ENC_NAME[it.enc] || it.enc) + ' 解出来的，先扫一眼有没有乱码');
    }
    /* parseTxt 认不出章名时会按 2600 字均分成「第一节 / 第 N 节」。
       这种卷导进来章目看着像真的，其实不是原书的章，最该在落笔前说清。 */
    const autoCut = it.chapters.length > 1
      && it.chapters.every((c) => /^第[0-9０-９一二三四五六七八九十]+节$/.test(c.title));
    if (autoCut) {
      flags.push('没认出章名，替你按 ' + it.chapters.length + ' 节均分了；导进来后可用「重分章」改回来');
    } else if (it.chapters.length === 1 && it.chars >= 20000) {
      flags.push('没认出章名，整卷会并成一章');
    }
    if (it.chapters.length > 200) flags.push('分出 ' + it.chapters.length + ' 章，章名可能切碎了');
    const titles = it.chapters.map((c) => c.title);
    const key = localFingerprint(it.title, it.author, it.words, titles);
    const fpOf = (b) => b.fingerprint || localFingerprint(b.title, b.author, b.words, b.chapters || []);
    /* 同一个文件重拖进来是「跳过重复」，不算撞名；同名却是另一本才提醒 */
    const same = (state.localBooks || []).find((b) => b && b.local && b.title === it.title
      && fpOf(b) !== key
      && !(Array.isArray(b.altFingerprints) && b.altFingerprints.indexOf(key) >= 0));
    if (same) flags.push('藏卷里已有一卷同名《' + it.title + '》，这次会另立一卷');
    return flags;
  }
  async function probeImportFiles(files) {
    const items = [];
    const cleanMeta = (v) => String(v || '').replace(/[<>&]/g,
      (c) => ({ '<': '〈', '>': '〉', '&': '＆' }[c]));
    for (const f of files) {
      try {
        const r = await IMP.parseFile(f);
        const chapters = r.chapters.filter((c) => c.paras && c.paras.length);
        /* 解析失败 / 空卷交给 v216 的回执逐一点名，卷单不插手 */
        if (!chapters.length) continue;
        const chars = chapters.reduce((a, c) => a + c.paras.join('').length, 0);
        const it = {
          i: items.length, file: f, r, chapters, chars,
          title: cleanMeta(r.title || f.name.replace(/\.[^.]+$/, '')),
          author: cleanMeta(r.author || '本地导入'),
          words: chars >= 10000 ? (chars / 10000).toFixed(1) + '万' : chars + '字',
          wordsText: chars >= 10000 ? (chars / 10000).toFixed(1) + '万字' : chars + '字',
          enc: r.encoding || '', flags: []
        };
        it.flags = importProbeFlags(it);
        items.push(it);
      } catch (e) { /* 坏文件留给导入回执：那里有文件名与真实原因 */ }
    }
    return items;
  }
  function paintImportPreview() {
    const p = ui.importPreview, root = $('#importPreview');
    if (!p || !root) return;
    const onN = p.items.filter((x) => p.picked.has(x.i)).length;
    const warnN = p.items.filter((x) => x.flags.length && p.picked.has(x.i)).length;
    root.innerHTML = `<div class="sh-backdrop" data-action="import-preview-cancel"></div>
      <div class="sh-card bk-card is-preview" role="dialog" aria-modal="true" aria-label="导入前卷单">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>导入前 · 先看一眼</b><em>还没写进去</em></div>
          <button class="icon-btn" data-action="import-preview-cancel" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">选了 <b>${p.all.length}</b> 个文件 · 能读出 <b>${p.items.length}</b> 卷 · 其中 <b>${warnN}</b> 卷有点可疑 · 藏卷现共 <b>${(state.shelf || []).length}</b> 卷</div>
          <div class="bk-note">
            <div><b>还没写进本机</b>：点「导入选中的」才落笔；「先不导入」/ Esc / 遮罩三条路一个字不动。</div>
            <div><b>可疑只是提醒，不是判错</b>：卷名、章数与编码就是这一眼读出来的样子，看清楚照样能导；不想导哪一卷，取消它前面的勾。</div>
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          <div class="ip-list">${p.items.map((x) => `<div class="ip-row${x.flags.length ? ' is-warn' : ''}${p.picked.has(x.i) ? '' : ' is-off'}">
            <button class="ip-check${p.picked.has(x.i) ? ' on' : ''}" data-action="import-preview-toggle" data-idx="${x.i}"
              aria-pressed="${p.picked.has(x.i)}" aria-label="${p.picked.has(x.i) ? '不导入' : '导入'}《${esc(x.title)}》">${p.picked.has(x.i) ? '✓' : ''}</button>
            <div class="ip-main"><b>《${esc(x.title)}》</b><span>${esc(x.author)} · ${esc(IMPORT_ENC_NAME[x.enc] || x.enc || '编码未记下')} · ${x.chapters.length} 章 · ${esc(x.wordsText)}</span>
              <small>${esc(x.file.name)}</small></div>
            ${x.flags.length ? `<div class="ip-flags">${x.flags.map((s) => `<i>${esc(s)}</i>`).join('')}</div>` : ''}
          </div>`).join('')}</div>
        </div>
        <div class="bk-acts"><button class="btn btn-ghost" data-action="import-preview-cancel">先不导入</button>
          <button class="btn btn-primary" data-action="import-preview-go"${onN ? '' : ' disabled'}>导入选中的 ${onN} 卷</button></div>
      </div>`;
  }
  function showImportPreview(p) {
    let root = $('#importPreview');
    if (!root) { root = document.createElement('div'); root.id = 'importPreview'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.importPreview = p;
    paintImportPreview();
    syncModalInert();
    const go = root.querySelector('.bk-acts [data-action="import-preview-go"]');
    if (go && !go.disabled) go.focus({ preventScroll: true });
  }
  function answerImportPreview(go) {
    const p = ui.importPreview;
    if (!p) return;
    ui.importPreview = null;
    const root = $('#importPreview');
    /* 立刻收掉而不是等淡出：底下主干还压着 inert，导入动作要能马上接着走 */
    if (root) root.remove();
    syncModalInert();
    if (!go) { ui.importProbe = null; return; }
    const keep = new Set(p.items.filter((x) => p.picked.has(x.i)).map((x) => x.file));
    /* 没能通过 filter 的文件照样带下去，v216 的回执要给它们逐一点名 */
    const next = p.all.filter((f) => keep.has(f) || p.good.indexOf(f) < 0);
    if (next.length) importFiles(next);
    else ui.importProbe = null;
  }

  /* 导入本地 TXT / EPUB / HTML */
  async function importFiles(fileList) {
    if (importing) { toast('正在导入，请稍候'); return; }
    const probe = ui.importProbe; ui.importProbe = null;
    const all = Array.from(fileList || []);
    const files = all.filter((f) => f && f.size > 0 && f.size <= 30 * 1024 * 1024);
    /* 0 字节 / 超 30MB 原先被 filter 静默丢掉：选了三个文件只进来两个，
       一句提示都没有。收进回执逐一点名，不猜、不编。 */
    const dropped = all.filter((f) => !f || f.size === 0 || f.size > 30 * 1024 * 1024)
      .map((f) => ({ name: (f && f.name) || '未命名文件',
        why: (!f || f.size === 0) ? '空文件（0 字节）' : '超过单卷 30MB 上限' }));
    if (!files.length && !dropped.length) { toast('请选择 TXT / EPUB / HTML 文件（单卷不超过 30MB）'); return; }
    importing = true;
    const report = { ok: [], failed: [], weak: [], dropped, duplicate: 0, saveOK: true };
    let lastId = null, ok = 0, duplicate = 0;
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      const short = f.name.replace(/\.[^.]+$/, '').slice(0, 12);
      try {
        /* 一次拖进好几卷时，只说「正在解析《x》」看不出还剩几卷，加个序号 */
        toast('正在解析《' + short + '》…' + (files.length > 1 ? '（' + (fi + 1) + ' / ' + files.length + '）' : ''));
        /* 导入前卷单已把这几个文件解析过一遍，直接复用，不重读、不重解码 */
        const r = (probe && probe.get(f)) || await IMP.parseFile(f);
        const chapters = r.chapters.filter((c) => c.paras && c.paras.length);
        if (!chapters.length) throw new Error('文件里没有可读内容');
        const chars = chapters.reduce((a, c) => a + c.paras.join('').length, 0);
        const now = Date.now();
        const id = 'local-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
        const pal = LOCAL_COLORS[ok % LOCAL_COLORS.length];
        const first = (chapters[0].paras[0] || '').slice(0, 60);
        /* 文件名 / EPUB dc:title 可能带 < > &，源头就换成全角，
           否则后面模板里的 ${b.title} 会把标签插进 DOM */
        const cleanMeta = (v) => String(v || '').replace(/[<>&]/g,
          (c) => ({ '<': '〈', '>': '〉', '&': '＆' }[c]));
        const bookTitle = cleanMeta(r.title || short);
        const bookAuthor = cleanMeta(r.author || '本地导入');
        /* 重复拖同一个文件不该堆出几本一模一样的卷：每本都带完整正文副本写进
           IndexedDB，重试几次就把配额吃掉。用书名+作者+字数+章数+首章名做指纹，
           对老备份里没有 fingerprint 字段的卷也能按同样规则重算比对。 */
        const words = chars >= 10000 ? (chars / 10000).toFixed(1) + '万' : chars + '字';
        const dupKey = localFingerprint(bookTitle, bookAuthor, words, chapters.map((c) => c.title));
        /* 重新分章过的卷，主指纹已经按新章名重算；旧指纹留在 altFingerprints 里，
           否则用户重切一次再拖同一个文件进来，就会多出一本一模一样的卷。 */
        const fpOf = (old) => old.fingerprint || localFingerprint(old.title, old.author, old.words, old.chapters || []);
        const dup = (state.localBooks || []).find((old) => old.local
          && (fpOf(old) === dupKey
            || (Array.isArray(old.altFingerprints) && old.altFingerprints.indexOf(dupKey) >= 0)));
        if (dup) {
          duplicate += 1;
          toast('《' + bookTitle + '》已在藏卷里，这次跳过了');
          continue;
        }
        const meta = {
          fingerprint: dupKey,
          id, local: true, title: bookTitle, author: bookAuthor,
          category: '本地', status: '本地', tags: ['本地导入', (r.ext || 'txt').toUpperCase()],
          words,
          score: 9.0, readers: '本地卷', hot: 60,
          motif: LOCAL_MOTIFS[ok % LOCAL_MOTIFS.length], color: pal[0], color2: pal[1],
          seal: bookTitle.replace(/[《》\s]/g, '').charAt(0) || '卷',
          desc: '由本地文件导入，共 ' + chapters.length + ' 章。' + (first ? first + '…' : ''),
          chapters: chapters.map((c) => c.title), addedAt: now
        };
        const via = await saveContentTracked(id, { id, chapters });
        if (via === 'none') {
          /* 正文两层都写不下：绝不再塞一卷点开是空的壳子进藏卷 */
          report.failed.push({ name: f.name, why: '本机存不下这卷正文，这卷没有导入' });
          continue;
        }
        contentCache[id] = { id, chapters };
        cacheTouch(id);
        if (r.cover) { state.covers[id] = { image: r.cover }; markCoversDirty(); }
        state.localBooks.unshift(meta);
        if (!state.shelf.includes(id)) state.shelf.unshift(id);
        state.progress[id] = { ch: 1, pct: 0, updated: now };
        lastId = id; ok += 1;
        report.ok.push({ name: bookTitle, chs: chapters.length });
        if (via === 'ls') report.weak.push({ name: bookTitle, chs: chapters.length });
      } catch (err) {
        const why = (err && err.message) ? err.message : '格式不支持';
        report.failed.push({ name: f.name, why });
        toast('《' + short + '》导入失败：' + why);
      }
    }
    importing = false;
    report.duplicate = duplicate;
    report.saveOK = save();
    if (ok) {
      renderNav(ui.nav);
      toast('已导入 ' + ok + ' 卷 · 藏卷现共 ' + state.shelf.length + ' 卷' +
        (duplicate ? ' · 跳过 ' + duplicate + ' 本重复' : ''));
      go('book/' + lastId);
    }
    /* 有损失才拦一道：正常导入、只是跳过重复，仍是原来那句 toast，不打断日常操作。 */
    if (importNeedsReport(report)) showImportReport(report);
  }

  /* ---------- 导入回执：有损失才摆，逐卷点名 ----------
     导出那边必摆一张回执，导入是天天要用的动作，不能每次都拦一道。
     只有「有卷没进来 / 正文没存稳 / 名册没存下」才摆；全部顺利（含只是
     跳过重复）仍是原来那句 toast。清单逐项从这一趟 importFiles 的真实
     结果现算，不另估一套。 */
  function importNeedsReport(r) {
    return !!(r.failed.length || r.weak.length || r.dropped.length || !r.saveOK);
  }
  function importReportRows(r) {
    const bad = r.failed.concat(r.dropped);
    let html = '';
    if (bad.length) {
      html += '<div class="bk-group"><h4>没能进来的</h4><div class="ir-list">'
        + bad.map((x) => `<div class="ir-row"><b>《${esc(x.name)}》</b><span>${esc(x.why)}</span></div>`).join('')
        + '</div></div>';
    }
    if (r.weak.length) {
      html += '<div class="bk-group"><h4>正文只落在本机存储的</h4><div class="dk-names is-jade">'
        + r.weak.map((x) => `<span>《${esc(x.name)}》 · ${x.chs} ${esc(x.unit || '章')}</span>`).join('')
        + '</div></div>';
    }
    if (r.ok.length) {
      html += '<div class="bk-group"><h4>这一趟导入成的</h4><div class="bk-grid">'
        + r.ok.map((x) => `<div class="bk-row"><span>《${esc(x.name)}》</span><b>${x.chs} ${esc(x.unit || '章')}</b></div>`).join('')
        + '</div></div>';
    }
    return html || '<div class="bk-empty">这一趟没有一卷进到藏卷里。</div>';
  }
  function paintImportReport() {
    const r = ui.importReport, root = $('#importReport');
    if (!r || !root) return;
    /* 缓存回执 / 启动读坏回执共用这个容器：抬头与清单换一套说法，关闭键、Esc、inert 全不动 */
    if (r.kind === 'cache') { paintCacheReport(root, r); return; }
    if (r.kind === 'boot') { paintBootReport(root, r); return; }
    const total = r.ok.length + r.failed.length + r.dropped.length + r.duplicate;
    const badN = r.failed.length + r.dropped.length;
    const warn = [];
    if (badN) warn.push(`<div><b>有 ${badN} 个文件没能进来</b>：${r.ok.length
      ? `别把「已导入 ${r.ok.length} 卷」当成选的都成了。` : '这一趟一卷都没进来。'}下面点名到文件与原因，改好再导一次。</div>`);
    if (r.weak.length) warn.push(`<div><b>另有 ${r.weak.length} 卷正文只落在本机存储</b>：这台设备没用上浏览器正文库，正文挤在只有几 MB 的本机存储里。这卷现在能读、导出备份也带得上，但空间一满就存不下别的卷；建议换到能正常用正文库的环境再导一次。</div>`);
    if (!r.saveOK) warn.push('<div><b>本机存储满了</b>：这趟的名册与进度没能存下，关掉页面可能就丢了，先去「墨斋 · 卷档管理」清出空间。</div>');
    root.innerHTML = `<div class="sh-backdrop" data-action="import-done"></div>
      <div class="sh-card bk-card is-import" role="dialog" aria-modal="true" aria-label="导入结果回执">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>导入结果 · 有话要说</b><em class="is-danger">先看一眼</em></div>
          <button class="icon-btn" data-action="import-done" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">选了 <b>${total}</b> 个文件 · 导入 <b>${r.ok.length}</b> 卷 · 跳过重复 <b>${r.duplicate}</b> 本 · 藏卷现共 <b>${(state.shelf || []).length}</b> 卷</div>
          ${warn.length ? `<div class="bk-warn">${warn.join('')}</div>` : ''}
          <div class="bk-note">
            <div><b>失败的不留空壳</b>：正文两层都写不下的卷不会塞进藏卷，不会摆出一卷点开是空的。</div>
            <div><b>跳过重复不算损失</b>：同一份文件已在藏卷里，只跳过、不摆进这张单子；只有真出事才拦你一道。</div>
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          ${importReportRows(r)}
        </div>
        <div class="bk-acts"><button class="btn btn-primary" data-action="import-done">知道了</button></div>
      </div>`;
  }
  function showImportReport(r) {
    let root = $('#importReport');
    if (!root) { root = document.createElement('div'); root.id = 'importReport'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.importReport = r;
    paintImportReport();
    syncModalInert();
    const done = root.querySelector('.bk-acts [data-action="import-done"]');
    if (done) done.focus({ preventScroll: true });
  }
  function closeImportReport() {
    if (!ui.importReport) return;
    ui.importReport = null;
    const root = $('#importReport');
    if (root) mjExitDo(root, 'mj-fade-out', () => root.remove());
  }

  async function removeLocalBooks(ids) {
    for (const x of ids) {
      try { await deleteContent(x); } catch (e) { /* 记录可能已不存在 */ }
      delete contentCache[x];
      const oi = cacheOrder.indexOf(x); if (oi >= 0) cacheOrder.splice(oi, 1);
      delete state.progress[x];
      delete state.listenPos[x];
      /* 卷都不要了，按卷记的听时也别留着：同一 id 再导入一卷，
         旧卷的听时会被当成新卷的账印在详情页上 */
      if (state.listenBooks) delete state.listenBooks[x];
      if (state.listenBookDays) Object.keys(state.listenBookDays).forEach((d) => {
        if (state.listenBookDays[d]) delete state.listenBookDays[d][x];
      });
      delete state.covers[x]; markCoversDirty();
      delete state.bookmarks[x];
      delete state.annotations[x];
      delete state.bookTags[x];
      delete state.finished[x];
    }
    state.pinned = state.pinned.filter((p) => !ids.includes(p));
    state.localBooks = state.localBooks.filter((b) => !ids.includes(b.id));
    state.shelf = state.shelf.filter((x) => !ids.includes(x));
    if (ids.includes(state.lastRead)) state.lastRead = state.shelf[0] || '';
    save();
  }
  async function deleteLocalBook(id) {
    const b = getBook(id);
    if (!b || !b.local) return;
    if (!await askDanger(dangerBookSpec([id], false))) return;
    await removeLocalBooks([id]);
    renderNav(ui.nav); toast('已删除《' + b.title + '》'); go('shelf');
  }

  /* 分类、榜单并入书肆页签，一级导航只留三项，书肆排第一 */
  const NAV = [
    { key: 'store', label: '书肆', icon: 'store' },
    { key: 'shelf', label: '藏卷', icon: 'shelf' },
    { key: 'me', label: '墨斋', icon: 'user' }
  ];
  /* v221：本机配置读坏时先留底。旧写法 catch 里一句「忽略」就按空库启动，
     界面看着像数据全没了，用户随手一翻页，save() 又把 {} 写回原键 —— 原始
     内容（哪怕只是被截断的半份）连人工抢救的机会都没了。这里只登记会话态、
     不改原键、不进 state、不动备份格式；能不能另存副本也如实说。 */
  const bootBroken = [];
  const BROKEN_COPY_LIMIT = 1000000;
  let bootRawSaved = false;
  /* v222：正文库降级读出来的坏记录也记进同一本账。scope 只用来把清单分成
     「配置 / 正文」两组，留副本、锁写回、下载、常驻入口全共用 v221 那一套。 */
  /* 只认账上登记且副本真留成的那几个键；不能拿「以 .broken 结尾」去猜，
     否则本来就叫 xxx.broken 的普通正文键会被误当成留底、跳过损坏统计。 */
  function brokenCopyKey(k) {
    return bootBroken.some((x) => x.kept && x.key + '.broken' === k);
  }
  function contentKey(id) { return LS_PREFIX + id; }
  function contentBroken(id) {
    const k = contentKey(id);
    return bootBroken.some((x) => x.scope === 'content' && x.key === k);
  }
  function contentLabel(id) {
    let title = String(id).slice(0, 14);
    try {
      const b = (state.localBooks || []).find((x) => x && String(x.id) === String(id));
      if (b && b.title) title = String(b.title).slice(0, 14);
    } catch (e) { /* 启动早期拿不到 state 就用 id，不影响留底 */ }
    return '《' + title + '》正文';
  }
  function noContentHint(id) {
    return contentBroken(id)
      ? '这卷本机存着一份读不出来的正文，先按回执收好原文，别重新导入盖掉它'
      : '这一卷的正文不在本机，无法导出';
  }
  function noteBroken(key, label, raw, scope) {
    if (bootBroken.some((x) => x.key === key)) return;
    let kept = false;
    /* 副本只写新键、不删原键；内容太大就别拿它去顶爆本来就紧的配额 */
    if (raw.length <= BROKEN_COPY_LIMIT) {
      try { localStorage.setItem(key + '.broken', raw); kept = true; }
      catch (_) { /* 副本也写不下：回执里据实说，请用户先下载 */ }
    }
    bootBroken.push({ key, label, raw, len: raw.length, kept, scope });
    if (scope === 'content' || scope === 'voice' || scope === 'cache') scheduleBrokenReport();
  }
  /* 启动期：只要这个键读坏过，就一次都不许写回原处（哪怕副本已经留成）。
     运行期：只有「副本没留成、用户也还没下载收好」才锁写入，避免把唯一一份
     原始内容覆盖掉；正常用户一个数都不会碰到。 */
  function bootKeyBroken(key) { return bootBroken.some((x) => x.key === key); }
  function bootKeyLocked(key) {
    return !bootRawSaved && bootBroken.some((x) => x.key === key && !x.kept);
  }
  function bootLockWarn() {
    /* 走 warnSave 的冷却：翻页高频触发时别把同一句提示刷满屏 */
    warnSave('读坏的本机数据还没留底：先在回执里点「下载原始内容」，收好之后才能写回原处');
  }
  function readLSConfig(key, fallback, label, wantArray) {
    let raw;
    try { raw = localStorage.getItem(key); }
    catch (e) { return fallback; } /* 存储整体不可用：走旧路径，不谎报成「内容坏了」 */
    if (raw == null || raw === '') return fallback;
    let val;
    try {
      val = JSON.parse(raw);
      const shapeOK = wantArray ? Array.isArray(val)
        : !!val && typeof val === 'object' && !Array.isArray(val);
      if (!shapeOK) throw new Error('shape');
    } catch (e) {
      noteBroken(key, label, raw, 'config');
      return fallback;
    }
    return val;
  }
  /* ---------- 状态 ---------- */
  const KEY = 'mojuan.state.v1';
  /* 封面图是几十 KB 一张的 base64，单独存一个键；理由见 save() */
  const COVERS_KEY = 'mojuan.covers.v1';
  const DEFAULTS = {
    /* 藏卷默认空着 —— 这是用户自己攒的书架，不该由程序塞书进来 */
    shelf: [],
    progress: {},
    lastRead: '',
    settings: { theme: 'day', fs: 19, lh: 2, paraGap: 1.1, indent: true, paper: 'xuan', lastDayPaper: 'xuan', font: 'song', chapterFont: '', underlineWidth: 1, cleanRules: [], s2t: false, pageMode: 'flip', flipAnim: 'realistic', columns: 'auto', rate: 1, rateByBook: {}, ratePerBook: false, fsByBook: {}, fsPerBook: false, voiceURI: '', voice2URI: '', listenFollow: true, imagePaper: 'auto', imgScanOnly: true, comicPages: 'auto', comicRTL: false, comicSpread: true, resumeMark: true },
    /* 只记真实开卷记录：hist 存最近 30 天的开卷日期，streak 为连续天数。
     * 旧版这里有 coins（墨币），没有消耗场景，已去掉。 */
    checkin: { last: '', days: 0, streak: 0, hist: [] },
    history: [],
    seconds: 0,
    readLog: {},
    /* 听墨：听书用的时间单独记一账。读墨只算「用眼睛读」的那一段——
       原先两者混在一个数里，开着阅读器听书时听了几小时会算进读墨，
       而从书肆直接开听又一点不记，同一个数字两种口径。 */
    listenSeconds: 0,
    listenLog: {},
    /* 听墨按卷再记一笔：{[id]: 秒}。总账说得清「一共听了多久」，
       说不清「哪几卷听得最多、这一卷搭进去多少工夫」——书架上那枚「听」印、
       书肆「接着听」行想说的是后面这件事。只记听书的秒数，不掺读。 */
    listenBooks: {},
    /* 听墨按卷按日账：{ 'YYYY-MM-DD': { [id]: 秒 } }。listenBooks 只说每卷一共听了多久、
       listenLog 只说每天听了多久，谁也说不出「这天听了哪几卷」。这笔账与两者每秒同记，
       老备份没有就不编；最多留 400 天。 */
    listenBookDays: {},
    /* 阅读事件流：每次翻章记一条 {t, id, ch}，用于时间轴。最多留 500 条。 */
    readEvents: [],
    /* 读速样本：{[id]: {sec, n}}，n 为「读完/离开某章」的次数，sec 为累计秒数。
       只用于估算「还剩多久读完」，不参与任何展示性的统计。 */
    pace: {},
    dailyGoal: 30,
    viewMode: 'grid', density: 'cozy',
    added: {},
    localBooks: [],
    covers: {},
    bookmarks: {},
    annotations: {},
    /* 合卷记录：{[id]: {at, ch}}，只记第一次读完的那一刻；再点「读完」不覆盖它 */
    finished: {},
    listenScope: 'book',
    /* 听书续听位置单独存句子下标，别再和阅读进度 progress.pct 混用：
       后者在滚动模式是 scrollTop 比例、翻页模式是页码比例，不是字符进度。 */
    listenPos: {},
    /* 连卷听记：[{at, n, names}]，每次连卷念到架上最后一卷记一条，最多 20 条。
       只记「连了两卷以上」的——单卷念完是平常事，用不着记账。 */
    listenRuns: [],
    pinned: [],
    bookTags: {},
    /* 整本书的备注（区别于某一段的划线批注） */
    bookNotes: {},
    /* 订阅源：用户自己填的网页列表规则，只用于公版 / 开放获取 / 自有资源 */
    subscriptions: [],
    subRead: {},
    /* 自定义书单：用户自己命名的书 grouping */
    lists: [],
    /* 在线书整本缓存的结果：{[id]: {done, failed, total, at}} */
    offline: {},
    /* WebDAV 备份配置：密码存在本机浏览器里，请勿在公用设备使用 */
    webdav: { url: '', user: '', pass: '' },
    /* 本地代理地址：配合 tools/local_server.py，让书源能取回跨域网页 */
    proxyUrl: ''
  };
  let state = load();
  /* 本地代理：启动时把配置同步给解析工具箱，让书源/订阅请求能走它 */
  if (globalThis.MJ && MJ.sourceKit) MJ.sourceKit.setProxy(state.proxyUrl);
  /* 数据迁移，按版本号各跑一次。
   * v2：老版本存的是虚构书 id（b01…），换成真实书源后取不到书，清掉。
   *     只认「形如 b01 的旧 id」，不按"此刻取不到书"判断——自定义书源临时停用、
   *     在线源还没聚合完成时书会短暂取不到，那种情况抹数据是不可接受的。
   * v3：早期版本给新用户预置了四卷种子书（诗经/道德经/论语/幽梦影），
   *     用户一打开藏卷就看见自己没加过的书。现在藏卷默认空着，这里把种子撤掉；
   *     但只要他真读过、加过书签、置顶或打过标签，就说明这本是他自己的，保留。 */
  const SEED_SHELF = ['shijing', 'daodejing', 'lunyu', 'youmengying'];
  (function migrateLibrary() {
    const ver = Number(state.v) || 0;
    if (ver < 2) {
      const legacy = (id) => /^b\d+$/.test(String(id || ''));
      state.shelf = (state.shelf || []).filter((id) => !legacy(id));
      Object.keys(state.progress || {}).forEach((id) => { if (legacy(id)) delete state.progress[id]; });
      if (legacy(state.lastRead)) state.lastRead = state.shelf[0] || '';
    }
    if (ver < 3) {
      const mine = (id) => !!state.progress[id] || !!(state.bookmarks || {})[id]
        || (state.pinned || []).includes(id) || !!state.bookTags[id];
      const before = (state.shelf || []).length;
      state.shelf = (state.shelf || []).filter((id) => !SEED_SHELF.includes(id) || mine(id));
      if (state.shelf.length !== before && !state.shelf.includes(state.lastRead)) {
        state.lastRead = state.shelf[0] || '';
      }
    }
    /* 翻页动画换成真正的「整页滑动」了：旧默认 'none' 在单页元素上本来就看不出动静，
     * 这里把存量用户一次性升到 'slide'。只做一次，之后用户在设置里选「无动画」要能留住。 */
    if (ver < 4 && state.settings && (!state.settings.flipAnim || state.settings.flipAnim === 'none')) {
      state.settings.flipAnim = 'slide';
    }
    /* v5：「仿真」翻页成为默认。存量用户一次性切过去；之后在设置里改回
       滑动 / 淡入 / 无动画都会留住，因为版本号已经是 5 了。 */
    if (ver < 5 && state.settings && state.settings.flipAnim === 'slide') {
      state.settings.flipAnim = 'realistic';
    }
    state.v = 5;
    /* 迁移结果必须立刻落盘：否则用户把种子书重新加回藏卷后，
     * 下次启动又会因为版本号没升级而被当成种子再删一遍。
     * （此处 save() 还没初始化完，直接写 localStorage；封面走自己的键） */
    try {
      const light = Object.assign({}, state); delete light.covers;
      /* v221：读坏过的键启动时不写回。以前这一下会把截断的原始内容直接盖成空名册，
         用户连「读不出来」和「数据没了」都分不清，更没法拿备份或原文去救。 */
      if (!bootKeyBroken(KEY)) localStorage.setItem(KEY, JSON.stringify(light));
      const cs = state.covers || {};
      if (Object.keys(cs).length && !bootKeyBroken(COVERS_KEY)) {
        localStorage.setItem(COVERS_KEY, JSON.stringify(cs));
      }
    } catch (e) { /* 配额满就下次再说，迁移本身幂等 */ }
  })();
  function normalizeState(raw) {
    try {
      return Object.assign({}, structuredClone(DEFAULTS), raw || {}, {
        settings: (() => {
          const s = Object.assign({}, DEFAULTS.settings, (raw || {}).settings || {});
          /* 按卷语速表必须是新对象：直接沿用 DEFAULTS 里那只会把用户的值写回默认值，
             下次「重置」就等于没重置。顺带把越界/脏值挡在门外（0.5× ~ 3×）。 */
          const src = (raw || {}).settings || {};
          const clean = {};
          if (src.rateByBook && typeof src.rateByBook === 'object') {
            Object.keys(src.rateByBook).forEach((k) => {
              const v = Number(src.rateByBook[k]);
              if (k && Number.isFinite(v) && v >= 0.5 && v <= 3) clean[k] = Math.round(v * 100) / 100;
            });
          }
          s.rateByBook = clean;
          s.ratePerBook = !!src.ratePerBook;
          /* 按卷字号行距：表里每条都得是 {fs, lh}，字号 15–28 之外的不收，
             行距只认 1.7/2/2.3 三档——旧备份里塞个 0 会把正文压成一条线 */
          const tclean = {};
          if (src.fsByBook && typeof src.fsByBook === 'object') {
            Object.keys(src.fsByBook).forEach((k) => {
              const v = src.fsByBook[k];
              if (!k || !v || typeof v !== 'object') return;
              const fs = Math.round(Number(v.fs));
              const lh = Number(v.lh);
              const rec = {};
              if (Number.isFinite(fs) && fs >= 15 && fs <= 28) rec.fs = fs;
              if ([1.7, 2, 2.3].indexOf(lh) >= 0) rec.lh = lh;
              if (rec.fs || rec.lh) tclean[k] = rec;
            });
          }
          /* 表最多 40 卷：备份里带回来一张几千条的表，不该让它一直拖着 */
          const tkeys = Object.keys(tclean);
          if (tkeys.length > 40) tkeys.slice(0, tkeys.length - 40).forEach((k) => delete tclean[k]);
          s.fsByBook = tclean;
          s.fsPerBook = !!src.fsPerBook;
          /* 图版只认这四档，别让旧备份里一个没见过的值把图片画成一片黑 */
          s.imagePaper = ['auto', 'off', 'dim', 'invert'].indexOf(src.imagePaper) >= 0 ? src.imagePaper : 'auto';
          /* 旧备份没有这个键：按「开」走，反色不会把彩页翻成负片 */
          s.imgScanOnly = src.imgScanOnly !== false;
          /* 漫画版式：三档白名单；右起与跨页独占只有「明确关掉」才算关，
             旧备份里没有这两个键，按默认开着走 */
          s.comicPages = ['auto', 'one', 'two'].indexOf(src.comicPages) >= 0 ? src.comicPages : 'auto';
          s.comicRTL = !!src.comicRTL;
          s.comicSpread = src.comicSpread === undefined ? true : !!src.comicSpread;
          return s;
        })(),
        checkin: Object.assign({}, DEFAULTS.checkin, (raw || {}).checkin || {}),
        covers: Object.assign({}, DEFAULTS.covers, (raw || {}).covers || {}),
        bookmarks: Object.assign({}, DEFAULTS.bookmarks, (raw || {}).bookmarks || {}),
        annotations: Object.assign({}, DEFAULTS.annotations, (raw || {}).annotations || {}),
        /* 读完的标记：挡掉「at 是个字符串/NaN」这类脏值，否则读竟卡会显示 1970 年。
           顺手挡掉没 id 的键，并在表涨到 300 卷时只留最近的 300 条。 */
        finished: (() => {
          const src = (raw || {}).finished;
          const out = {};
          if (!src || typeof src !== 'object') return out;
          Object.keys(src).forEach((k) => {
            const v = src[k];
            if (!k || !v || typeof v !== 'object') return;
            const at = Number(v.at);
            if (!(at > 0) || !Number.isFinite(at)) return;
            const ch = Math.max(1, Math.round(Number(v.ch) || 1));
            out[k] = { at, ch };
          });
          const keys = Object.keys(out).sort((a, b) => out[b].at - out[a].at).slice(0, 300);
          const keep = {};
          keys.forEach((k) => { keep[k] = out[k]; });
          return keep;
        })(),
        /* 读墨进度：ch / pct 是全书进度与书架那根条的基础，pi / frac 是「停在哪一段」
           的段锚点（视口顶端那一段 + 段内偏几成）。备份里塞进 NaN、负数或一个
           不可能存在的段号，会让阅读器一开卷就滚到别处，所以这里先挡一遍；
           认不出来的字段原样留着，不吃掉别人往进度里加的扩展数据 */
        progress: (() => {
          const src = (raw || {}).progress;
          const out = {};
          if (!src || typeof src !== 'object') return out;
          Object.keys(src).forEach((k) => {
            const v = src[k];
            if (!k || !v || typeof v !== 'object') return;
            const ch = Math.round(Number(v.ch));
            const pct = Number(v.pct);
            const rec = Object.assign({}, v, {
              ch: Number.isFinite(ch) && ch > 0 ? ch : 1,
              pct: Number.isFinite(pct) ? Math.max(0, Math.min(1, pct)) : 0
            });
            const up = Number(v.updated);
            if (Number.isFinite(up) && up > 0) rec.updated = up; else delete rec.updated;
            /* 段号 / 段内偏移 / 翻页的字符偏移：只认 JSON 里本来就是数字的值。
               null、空串、'abc' 一律当没记过 —— Number(null) 会变成 0，
               那就把「不知道停在哪」错当成「停在开头」。
               段号与段内偏移同生共死：只有段号没有偏移就当停在段首 */
            const pi = v.pi, fr = v.frac, co = v.co;
            if (typeof pi === 'number' && Number.isFinite(pi) && pi >= 0 && pi < 200000) {
              rec.pi = Math.round(pi);
              rec.frac = (typeof fr === 'number' && Number.isFinite(fr)) ? Math.max(0, Math.min(1, fr)) : 0;
            } else { delete rec.pi; delete rec.frac; }
            if (typeof co === 'number' && Number.isFinite(co) && co >= 0 && co < 5000000) rec.co = Math.round(co);
            else delete rec.co;
            out[k] = rec;
          });
          return out;
        })(),
        bookTags: Object.assign({}, DEFAULTS.bookTags, (raw || {}).bookTags || {}),
        bookNotes: Object.assign({}, DEFAULTS.bookNotes, (raw || {}).bookNotes || {}),
        /* 听书位置：章 / 句 / 字三条都得站得住，书架那枚「听」印和续听都靠它。
           备份里塞进 ch:'abc'、负数、NaN 一律不收——留着会让封面挂一枚
           「听到第 1 章」的假印，明明没听过 */
        listenPos: (() => {
          const src = (raw || {}).listenPos;
          const out = {};
          if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
          Object.keys(src).slice(0, 500).forEach((k) => {
            const v = src[k];
            if (!v || typeof v !== 'object') return;
            const ch = Math.round(Number(v.ch));
            if (!(ch >= 1 && ch <= 20000)) return;
            const sent = Math.round(Number(v.sentIndex));
            const ci = Number(v.charIndex);
            const rec = {
              ch,
              sentIndex: sent >= 0 && Number.isFinite(sent) ? sent : 0,
              charIndex: Number.isFinite(ci) && ci >= 0 ? Math.round(ci) : 0
            };
            const at = Number(v.updated);
            if (at > 0 && Number.isFinite(at)) rec.updated = at;
            out[k] = rec;
          });
          return out;
        })(),
        /* 连卷听记：坏日子、卷数对不上、名字不是字符串的，一律不收；
           表涨到 20 条就只留最近的（这是顶多回头看一眼的账，不是档案） */
        listenRuns: (() => {
          const src = (raw || {}).listenRuns;
          if (!Array.isArray(src)) return [];
          return src.map((r) => {
            if (!r || typeof r !== 'object') return null;
            const at = Number(r.at);
            if (!(at > 0) || !Number.isFinite(at)) return null;
            const names = Array.isArray(r.names)
              ? r.names.filter((t) => typeof t === 'string' && t.trim()).slice(0, 12)
              : [];
            if (names.length < 2) return null;
            const rec = { at, n: names.length, names };
            /* id 表要么一个不少地对上书名，要么干脆不收：
               错位一条就会点开另一卷，比不能点更糟 */
            if (Array.isArray(r.ids) && r.ids.length === names.length
              && r.ids.every((x) => typeof x === 'string' && x)) {
              rec.ids = r.ids.slice();
            }
            /* 章数、秒数：非正数、NaN、离谱的大数（超过 24 小时）一概不收 */
            const rc = Number(r.ch), rs = Number(r.sec);
            if (Number.isFinite(rc) && rc > 0 && rc < 100000) rec.ch = Math.round(rc);
            if (Number.isFinite(rs) && rs > 0 && rs < 86400) rec.sec = Math.round(rs);
            return rec;
          }).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, 20);
        })(),
        pinned: Array.isArray((raw || {}).pinned) ? raw.pinned : [],
        subscriptions: Array.isArray((raw || {}).subscriptions) ? raw.subscriptions : [],
        subRead: Object.assign({}, DEFAULTS.subRead, (raw || {}).subRead || {}),
        lists: Array.isArray((raw || {}).lists) ? raw.lists : [],
        webdav: Object.assign({}, DEFAULTS.webdav, (raw || {}).webdav || {}),
        proxyUrl: String((raw || {}).proxyUrl || ''),
        readLog: Object.assign({}, DEFAULTS.readLog, (raw || {}).readLog || {}),
        listenSeconds: Math.max(0, Number((raw || {}).listenSeconds) || 0),
        /* 听墨的每日账：只留真正的日期键，值小于零或不是数的丢掉——
           备份里塞进 {"昨天":"很久"} 这种，统计页会印出 NaN 分钟 */
        listenLog: (function () {
          const src = (raw || {}).listenLog, out = {};
          if (!src || typeof src !== 'object') return out;
          Object.keys(src).forEach((k) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
            const v = Math.max(0, Number(src[k]) || 0);
            if (v > 0) out[k] = v;
          });
          return out;
        })(),
        /* 听墨按卷那笔账：键是卷 id，值是听书的秒数。
           只留正数、有限数；表涨到 200 卷（换机搬备份加上一堆试听）就按秒数留前 200，
           再多的零头本来也不够说「听过一会儿」 */
        listenBooks: (function () {
          const src = (raw || {}).listenBooks, out = {};
          if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
          Object.keys(src).slice(0, 600).forEach((k) => {
            if (!k || k === 'undefined' || k === 'null') return;
            const v = Number(src[k]);
            if (!Number.isFinite(v) || v <= 0) return;
            out[k] = Math.round(v);
          });
          const keys = Object.keys(out);
          if (keys.length <= 200) return out;
          const keep = {};
          keys.sort((a, b) => out[b] - out[a]).slice(0, 200).forEach((k) => { keep[k] = out[k]; });
          return keep;
        })(),
        /* 听墨按卷按日账：只留真正日期键与正数秒数，脏卷 id 与零头丢掉；
           日子涨过 400 天留最近 400 天，免得长期备份越滚越大。 */
        listenBookDays: (function () {
          const src = (raw || {}).listenBookDays, out = {};
          if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
          Object.keys(src).slice(0, 800).forEach((d) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
            const dt = new Date(d + 'T00:00:00');
            if (isNaN(dt.getTime())
              || dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0')
                + '-' + String(dt.getDate()).padStart(2, '0') !== d) return;
            const m = src[d];
            if (!m || typeof m !== 'object' || Array.isArray(m)) return;
            const day = {};
            Object.keys(m).forEach((id) => {
              if (!id || id === 'undefined' || id === 'null') return;
              const v = Number(m[id]);
              if (!Number.isFinite(v) || v <= 0) return;
              day[id] = Math.round(v);
            });
            if (Object.keys(day).length) out[d] = day;
          });
          const ds = Object.keys(out).sort();
          if (ds.length <= 400) return out;
          const keep = {};
          ds.slice(-400).forEach((d) => { keep[d] = out[d]; });
          return keep;
        })(),
        pace: Object.assign({}, DEFAULTS.pace, (raw || {}).pace || {}),
        readEvents: Array.isArray((raw || {}).readEvents) ? raw.readEvents.slice(-500) : []
      });
    } catch (e) { return structuredClone(DEFAULTS); }
  }
  function load() {
    let raw = readLSConfig(KEY, {}, '本机名册');
    let covers = readLSConfig(COVERS_KEY, {}, '封面');
    /* 存量用户的封面还压在主键里：先搬出来，再把主键瘦身写回。
       顺序不能反 —— 先写封面键的话，新旧两份大字符串会同时占着存储，
       本来刚好够用的配额会被这一下顶爆，迁移反而失败。 */
    if (raw.covers && Object.keys(raw.covers).length) {
      covers = Object.assign({}, raw.covers, covers);
      delete raw.covers;
      try {
        /* 读坏过的键不写回：原样留在磁盘上，等用户下载或拿备份来认 */
        if (!bootKeyBroken(KEY)) localStorage.setItem(KEY, JSON.stringify(raw));
        if (!bootKeyBroken(COVERS_KEY)) localStorage.setItem(COVERS_KEY, JSON.stringify(covers));
      } catch (e) { /* 写不进去就留到下次，内存里封面是全的，这次照样能用 */ }
    }
    try {
      const st = normalizeState(raw);
      st.covers = Object.assign({}, st.covers, covers);
      return st;
    } catch (e) { return structuredClone(DEFAULTS); }
  }
  /* localStorage 每源上限：Chrome 约 500 万字符（UTF-16），这里按字符数估，
     只用来分「宽裕 / 偏紧 / 已满」三档，不给用户一个假的精确总量。 */
  const LS_LIMIT = 5000000;
  function storageStats() {
    let chars = 0, coverChars = 0, coverN = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.indexOf('mojuan.') !== 0) continue;
        chars += k.length + (localStorage.getItem(k) || '').length;
      }
    } catch (e) { return null; }
    Object.keys(state.covers || {}).forEach((id) => {
      const c = state.covers[id];
      if (c && c.image) { coverN += 1; coverChars += c.image.length; }
    });
    return { chars, coverChars, coverN, ratio: chars / LS_LIMIT };
  }
  function fmtBytes(bytes) {
    const mb = bytes / 1024 / 1024;
    return mb >= 0.1 ? mb.toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }
  let saveWarned = false, saveWarnAt = 0;
  /* v229：主名册最近一次没写进去时，别让紧跟其后的「已保存 / 已置顶」把真话盖掉。
     记在这里，不靠 warnSave 的冷却提示，所以冷却期内连着失败也照样拦。 */
  let lastSaveFail = null;
  const SAVE_FAIL_WORDS = /没能|失败|不足|留底|没存下|未保存|空间|已满|收好/;
  /* 封面只在被改动时才写自己的键；写失败冷却 30 秒再试，别让每次翻页都
     白序列化几 MB。改动封面的入口统一调 markCoversDirty()。 */
  let coversDirty = false, coverRetryAt = 0;
  function markCoversDirty() { coversDirty = true; }
  function warnSave(text) {
    const now = Date.now();
    if (!saveWarned || now - saveWarnAt > 5000) {
      saveWarned = true; saveWarnAt = now;
      try { toast(text); } catch (_) { /* 忽略 */ }
    }
  }
  /* v224：恢复备份要看清「哪一项没存下」；save() 的布尔返回值给日常调用方照旧，
     这里多带两个 locked 标记，好把「读坏还没留底」与「本机空间不足」分开说。 */
  function saveDetailed() {
    if (globalThis.MJ && MJ.sourceKit) MJ.sourceKit.setProxy(state.proxyUrl);
    /* 封面图跟进度、笔记挤在同一个键里有两个坏处：
       ① 每翻一页存档都要把几 MB 的 base64 重新 stringify 一遍；
       ② 封面把配额占满后整份 setItem 抛异常，连「读到第几页」都一起存不进去，
          丢的是全部改动。拆成两个键，主体始终只有几 KB，互不影响。 */
    const light = Object.assign({}, state);
    delete light.covers;
    let mainOK = true, coverOK = true, mainLocked = false, coverLocked = false;
    if (bootKeyLocked(KEY)) { mainOK = false; mainLocked = true; bootLockWarn(); }
    else {
      try { localStorage.setItem(KEY, JSON.stringify(light)); }
      catch (e) {
        mainOK = false; ui.storageFull = true;
        warnSave('本地存储已满，这次改动没能保存；可到「墨斋 · 卷档管理」导出备份并清理封面图');
      }
    }
    if (coversDirty && Date.now() >= coverRetryAt) {
      if (bootKeyLocked(COVERS_KEY)) { coverOK = false; coverLocked = true; bootLockWarn(); }
      else {
        try {
          localStorage.setItem(COVERS_KEY, JSON.stringify(state.covers || {}));
          coversDirty = false;
        } catch (e) {
          coverOK = false; coverRetryAt = Date.now() + 30000;
          warnSave('封面图没能存下（本机空间不足），进度、笔记与设置不受影响');
        }
      }
      /* 失败必须留着标记：靠 coverRetryAt 节流，冷却过后的下一次存档自动补写。
         早先无条件清掉，结果内存里是新封面、磁盘上永远旧值，重启就丢。 */
    }
    lastSaveFail = mainOK ? null : { at: Date.now(), locked: !!mainLocked };
    return { mainOK, coverOK, mainLocked, coverLocked };
  }
  function save() {
    const r = saveDetailed();
    return r.mainOK && r.coverOK;
  }
  /* 翻页/滚动会高频触发存档，但 state 含封面等大字段，整份 JSON.stringify 很重。
     合并成 500ms 内的最后一次落盘，避免每翻一页都卡一下主线程。
     关键时刻（关页、切后台）改调 flushSave() 立即落盘，不丢进度。 */
  let saveTimer = null;
  function scheduleSave(t) {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, t || 500);
  }
  function flushSave() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } save(); }
  const ui = {
    cat: '全部', status: '全部', sortBy: 'long', rankTab: 'long', banner: 0,
    descOpen: false, nav: 'store', editMode: false, selected: new Set(), longPressed: false,
    coverDraft: null, flipHint: null, flipSwiped: false,
    catalogTab: 'catalog', flipTargetPage: null, flipDir: '',
    shelfFilter: 'all', shelfSort: 'recent', shelfVisibleIds: [], shelfSearch: '',
    noteSearch: '', noteBook: '', noteColor: '', hlColor: 'red', seekDragAt: 0, metaDraft: null,
    noteMulti: false, notePicked: new Set(), noteLimit: 200, paraGroup: 0,
    sheetItems: [], sheetTheme: 'day', sheetMode: 'roll', sheetGroup: 'book', mediaKey: '', mediaPosAt: 0,
    finishBook: '', finishTheme: '', annNote: null,
    finMonth: null,        /* { year, month }：已竟里正筛着的那一月，只活在这次会话里 */
    foldedYear: {},        /* { 'fin:2025': 1, 'run:2025': 1 }：收起不看的年格，同属会话态 */
    shelfFin: null,        /* { year, month }：从已竟「去书架」带过来的那一月，同样不进 storage */
    autoPage: false, autoPageMs: 6000,
    searchHits: [], searchIdx: -1, searchNavOn: false, searchBook: '',
    searchRange: 'all', searchRegex: false, searchErr: '',
    catRegex: false,
    bmNote: -1, panelFrom: null, searchFrom: null, modalFrom: null,
    tocLoading: false, tocFailed: false, tocOffline: false, storageFull: false,
    srcHealth: {}, srcChecking: false, srcSaveWarn: '', comicPer: 1,
    shelfFt: false, ftQ: '', ftBusy: false, pendingHit: null,
    /* 翻页模式开卷按「第几个字」落位时，先把折出来的段号存这儿，
       等这一页真的铺进 DOM 再标那道青竹痕（标完就清，翻页不再重复标） */
    resumePi: -1, resumeArmed: false
  };
  let readerSession = null;
  let lastFocus = null;   /* { hash, key }：跨页返回时把焦点还给原来那个控件 */
  let bannerTimer = null;
  let pendingScroll = 0;
  function rerender() {
    pendingScroll = window.scrollY;
    /* 重渲染会把页面整块换掉，原来按着的那个按钮就没了，焦点掉回 body。
       切分类 / 换排序 / 删卷之后键盘用户得从页首重新 Tab 一遍。
       这里按「动作 + 值」把同一个按钮找回来（找不到就不硬塞）。 */
    const back = restorableFocus();
    render();
    if (back) {
      const again = resolveFocus(back);
      if (again) again.focus({ preventScroll: true });
    }
  }
  /* 页面容器只当「兜底焦点」，不该记成「用户刚才在哪儿」——否则从详情页退回来时会去还原 #view */
  const FOCUS_SKIP_IDS = ['view', 'reader', 'listen', 'catalogDrawer', 'readerPanel', 'searchDrawer'];
  function restorableFocus() {
    const a = document.activeElement;
    if (!a || a === document.body) return null;
    if (a.id) return FOCUS_SKIP_IDS.indexOf(a.id) >= 0 ? null : { id: a.id };
    const act = a.dataset && a.dataset.action;
    if (!act) return null;
    return { action: act, val: a.dataset.val == null ? null : a.dataset.val, bookId: a.dataset.id || null };
  }
  function resolveFocus(key) {
    if (!key) return null;
    if (key.id) return document.getElementById(key.id);
    let list = Array.from(document.querySelectorAll('[data-action="' + key.action + '"]'));
    if (!list.length) return null;
    if (key.bookId) list = list.filter((el) => el.dataset.id === key.bookId);
    if (key.val != null) list = list.filter((el) => (el.dataset.val || '') === key.val);
    /* 同动作的按钮可能有一整页（每张书卡都有「打开」），拿不准就不要抢焦点 */
    if (list.length === 1) return list[0];
    if (key.val != null || key.bookId) return list[0] || null;
    return null;
  }

  /* ---------- 工具 ---------- */
  function icon(n, cls) { return `<svg class="ic ${cls || ''}"><use href="#i-${n}"></use></svg>`; }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  /* 这一排 chip 能横向滚却没任何提示时，末尾那个会被切成半截。
     量一下有没有溢出，有就在右边缘加渐隐。 */
  function markScrollableRows(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('.chip-row').forEach((row) => {
      row.classList.toggle('is-scrollable', row.scrollWidth - row.clientWidth > 2);
    });
  }

  /* 书卡、设置项、目录项这些是用 div/li 做的按钮：鼠标点得动，键盘和读屏却进不去。
     渲染完统一补上 tabindex/role，并按需补一个读得出的名字。
     只处理"[data-action] 但本身不是原生控件"的元素，原生 button 一律不碰。 */
  const NATIVE_CTL = /^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/;
  function a11ySweep(root) {
    if (!root || !root.querySelectorAll) return;
    /* 只取还没补过语义的节点：原来每次 render 都把整页上千个已处理节点
       取回来再在 JS 里跳过，选择器层面过滤掉省一大截。 */
    root.querySelectorAll('[data-action]:not([data-a11y])').forEach((el) => {
      if (NATIVE_CTL.test(el.tagName)) return;
      el.dataset.a11y = '1';
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      /* <ul> 的直接子元素只能是 listitem：给 li 套 role=button 会让读屏把
         整组目录从列表里摘掉，axe 也报 aria-allowed-role + list 两条违规。
         书卡这类容器里还嵌着原生「收下」按钮，自己再当 role=button 就成了
         嵌套交互（axe 报 124 处），读屏用户按 Tab 会撞上两个重叠的按钮。
         这两种都只补 tabindex、不加 role，键盘 Enter/空格靠下面的分派照常工作。 */
      const hasFocusableChild = !!el.querySelector('button, a, input, select, textarea, [tabindex]');
      if (!el.hasAttribute('role') && el.tagName !== 'LI' && !hasFocusableChild) {
        el.setAttribute('role', 'button');
      }
      /* 书卡、设置行整块都是文字，读屏自然能读出名字；
         封面这种只有两三个字甚至没有字的可点块，合成一个完整的名字。 */
      const txt = (el.textContent || '').trim();
      if (!el.hasAttribute('aria-label') && txt.length < 12) {
        const bk = el.dataset.id ? getBook(el.dataset.id) : null;
        const nameMap = { 'open-chapter': '翻到这一章', 'catalog-goto': '翻到这一章', 'banner-dot': '切换推荐' };
        if (bk && el.dataset.action === 'open-book') el.setAttribute('aria-label', '打开《' + bk.title + '》');
        else if (!txt) el.setAttribute('aria-label', nameMap[el.dataset.action] || '操作');
      }
    });
  }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function today() { return ymd(new Date()); }
  function yesterday() { return ymd(new Date(Date.now() - 86400000)); }
  /* 四本账共用的日期闸：合法日期键且不超过今天。
     备份里混进未来日（钟点走快、换机时区），读墨、听墨、读竟与打卡都不认。 */
  function dayValid(k) {
    const key = String(k || '');
    return /^\d{4}-\d{2}-\d{2}$/.test(key) && key <= today();
  }
  /* 听墨按日账的唯一读法：只认合法日期键且不超过今天。
     备份里混进未来日（钟点走快、换机时区），总榜、年历、月报、回望、格子 tooltip
     全都走这一道闸，免得同一份账在不同页各说一套。 */
  function listenDaySec(k) {
    const key = String(k || '');
    if (!dayValid(key)) return 0;
    return Math.max(0, Number((state.listenLog || {})[key]) || 0);
  }
  /* 读墨按日账与翻章事件的唯一读法：与听墨同一道闸，只认合法日期键且不超过今天。
     备份里混进未来日（钟点走快、换机时区），读墨记、年历、月历、时间轴、岁末回望
     与读竟卡全都走这里，免得同一份账在不同页各说一套。 */
  function readDaySec(k) {
    const key = String(k || '');
    if (!dayValid(key)) return 0;
    const v = Number((state.readLog || {})[key]) || 0;
    return Number.isFinite(v) ? Math.max(0, v) : 0;
  }
  function readEventOK(e) {
    if (!e) return false;
    const t = Number(e.t);
    if (!Number.isFinite(t) || t <= 0) return false;
    const d = new Date(t);
    if (isNaN(d.getTime())) return false;
    const k = ymd(d);
    return /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= today();
  }
  function readEventsOK() { return (state.readEvents || []).filter(readEventOK); }
  /* 打卡账里的未来日不算：备份里钟点走快带进来的「明天已开卷」不冒充今天的连续天数，
     也不在下次打卡时把未来那天接上。原键留着不动，只是不认。 */
  function checkinFuture(ck) {
    const last = String((ck || {}).last || '');
    return /^\d{4}-\d{2}-\d{2}$/.test(last) && last > today();
  }
  let toastTimer;
  function toast(msg) {
    if (lastSaveFail && Date.now() - lastSaveFail.at < 1200 && !SAVE_FAIL_WORDS.test(msg)) {
      msg = lastSaveFail.locked
        ? '读坏的本机数据还没留底：这次改动没能保存，先下载原始内容收好'
        : '本机空间不足：这次改动没能保存，先导出备份并清理封面图';
      lastSaveFail = null;
    }
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1900);
  }

  /* 退场过渡：先播一小段动画再真正隐藏 / 清空；期间可以取消（比如立刻又点开面板） */
  const mjExit = new Map();
  function mjExitDo(el, cls, done) {
    if (!el || el.hidden) { if (done) done(); return; }
    mjExitCancel(el);
    el.classList.add(cls);
    const t = setTimeout(() => {
      mjExit.delete(el); el.classList.remove(cls);
      if (done) done();
    }, 180);
    mjExit.set(el, { t, cls });
  }
  function mjExitCancel(el) {
    const old = el && mjExit.get(el);
    if (!old) return;
    clearTimeout(old.t); el.classList.remove(old.cls); mjExit.delete(el);
  }
  let panelCloseTimer = 0;
  function cancelPanelClose() {
    if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = 0; }
    ['#readerMask', '#readerPanel', '#catalogDrawer'].forEach((sel) => mjExitCancel($(sel)));
  }
  const COVER_MOTIFS = D.MOTIFS || [
    ['mountain', '远山'], ['bamboo', '青竹'], ['cloud', '云纹'], ['wave', '潮纹'],
    ['city', '楼阁'], ['star', '星轨'], ['flower', '梅枝'], ['sword', '剑气']
  ];
  const COVER_PALETTES = [
    ['#3E5C55', '#1E3733', '墨绿'], ['#3B4356', '#1B2030', '靛青'], ['#8E5B57', '#4A2E2C', '绛红'],
    ['#2F4B6E', '#16263C', '深蓝'], ['#A2703F', '#5E3E20', '赭石'], ['#5C6B48', '#303B27', '竹青'],
    ['#6C5878', '#382C43', '紫檀'], ['#375E68', '#1A333A', '青碧'], ['#8A4B32', '#4B2818', '唐红'],
    ['#61735F', '#2A352A', '苍青'], ['#8C6438', '#4A3419', '月赭'], ['#6C4C5C', '#32212B', '梦胭']
  ];
  /* 封面那枚印：自定义的 → 书源自带的 → 书名首字 → 「卷」。
     任何一环缺失都不能让封面上白纸黑字地印出「undefined」——那比留白难看多了。
     封面编辑器也走这一个口，打开时输入框里才不会是个 undefined。 */
  function sealOf(b, s) {
    const own = s && s.seal;
    if (own) return own;
    if (b && b.seal) return b.seal;
    return String((b && b.title) || '').replace(/[《》\s]/g, '').charAt(0) || '卷';
  }
  function coverHtml(b, override) {
    const o = Object.assign({}, state.covers[b.id] || {}, override || {});
    const uid = 'c' + (++coverUid);
    const latin = !/[\u4e00-\u9fff]/.test(b.title);
    /* 竖排书名放不下就会顶出封面：六字起收字号，八字起再收一档 */
    const tlen = (b.title || '').length;
    const tcls = latin ? ' latin' : (tlen >= 8 ? ' xlong' : tlen >= 6 ? ' long' : '');
    /* 只放行「合法前缀 + 纯 base64 字符」：原正则只校验开头，后面能拼 ' 闭合
       background-image:url('...') 注入 CSS。base64 不含引号，整串白名单即可。 */
    const pic = o.image && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(o.image) ? o.image : null;
    const art = pic
      ? `<div class="cover-photo" style="background-image:url('${pic}')"></div>`
      : D.motifSvg(o.motif || b.motif, o.color || b.color, o.color2 || b.color2, uid);
    const text = o.hideText ? '' : `<div class="cover-mark">墨卷藏书</div>
      <div class="cover-title${tcls}">${esc(b.title)}</div>
      <div class="cover-author">${esc(b.author || '佚名')}</div>
      <div class="cover-seal">${esc(sealOf(b, o))}</div>`;
    return `<div class="cover ${pic ? 'has-photo' : ''}">${art}<i class="cover-grain" aria-hidden="true"></i>${text}</div>`;
  }
  /* ---------- 自定义封面 ---------- */
  function compressCover(file, done) {
    if (!/^image\//.test(file.type)) { toast('请选择图片文件'); return; }
    if (file.size > 12 * 1024 * 1024) { toast('图片太大，请换一张小于 12MB 的'); return; }
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const W = 300, H = 435;
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        const scale = Math.max(W / img.width, H / img.height);
        const sw = W / scale, sh = H / scale;
        ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, W, H);
        done(cv.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => toast('图片读取失败');
      img.src = fr.result;
    };
    fr.onerror = () => toast('图片读取失败');
    fr.readAsDataURL(file);
  }
  function openCoverEditor(id) {
    const b = getBook(id); if (!b) return;
    const s = state.covers[id] || {};
    ui.coverDraft = {
      id,
      draft: {
        motif: s.motif || b.motif, color: s.color || b.color, color2: s.color2 || b.color2,
        seal: sealOf(b, s), image: s.image || null, hideText: !!s.hideText
      }
    };
    renderCoverEditor();
  }
  function closeCoverEditor() {
    const m = $('#coverModal'); if (m) m.remove();
    ui.coverDraft = null;
  }
  /* 本地卷：改卷名 / 作者 */
  function openMetaEditor(id) {
    const b = getBook(id); if (!b || !b.local) return;
    ui.metaDraft = id;
    let root = $('#metaModal');
    if (!root) { root = document.createElement('div'); root.id = 'metaModal'; document.body.appendChild(root); }
    root.innerHTML = `<div class="modal-backdrop" data-action="meta-close"></div>
      <div class="cover-editor mini-modal">
        <div class="ce-head"><h3>编辑卷册信息</h3>
          <button class="icon-btn" data-action="meta-close" title="关闭">${icon('close')}</button></div>
        <div class="mm-body">
          <label>卷名<input id="metaTitle" maxlength="40" value="${esc(b.title)}" autocomplete="off"></label>
          <label>作者<input id="metaAuthor" maxlength="24" value="${esc(b.author || '')}" autocomplete="off"></label>
          <p class="mm-hint">只改这卷在本设备上的显示名，不会改动原文件；藏卷、封面、搜索会一起更新。</p>
        </div>
        <div class="ce-foot"><div></div>
          <button class="btn btn-ghost" data-action="meta-close">取消</button>
          <button class="btn btn-primary" data-action="meta-save" data-id="${id}">保存</button>
        </div>
      </div>`;
    setTimeout(() => { const t = $('#metaTitle'); if (t) t.focus(); }, 30);
  }
  function closeMetaEditor() {
    const m = $('#metaModal'); if (m) m.remove();
    ui.metaDraft = null;
  }

  /* ---------- 重新分章 ----------
     有些 TXT 的章节标记不在默认规则里（「正文 001」「【第1章】」），导入时被当成
     正文，一整本并成一章。这里把正文拼回文本流，按新规则重切，先预览再落盘。 */
  function openRechapter(id) {
    const b = getBook(id);
    if (!b || !b.local) { toast('只有本地导入的卷可以重新分章'); return; }
    const rec = contentCache[id];
    if (!rec || !Array.isArray(rec.chapters)) { toast('正文还没读出来，稍后再试'); return; }
    ui.rechapter = { id, mode: 're', re: '', size: 4000, preview: null, err: '' };
    renderRechapter();
  }
  function closeRechapter() {
    const m = $('#rechModal'); if (m) m.remove();
    ui.rechapter = null;
  }
  function rechapterReadInputs() {
    const t = ui.rechapter; if (!t) return;
    const reEl = $('#rcRe'), szEl = $('#rcSize');
    if (reEl) t.re = reEl.value;
    if (szEl) t.size = Math.max(500, Math.min(20000, Number(szEl.value) || 4000));
  }
  function renderRechapter() {
    const t = ui.rechapter; if (!t) return;
    const b = getBook(t.id); if (!b) { closeRechapter(); return; }
    const chs = (contentCache[t.id] || {}).chapters || [];
    const chars = chs.reduce((a, c) => a + (c.paras || []).join('').length, 0);
    const avg = chs.length ? Math.round(chars / chs.length) : 0;
    let root = $('#rechModal');
    if (!root) { root = document.createElement('div'); root.id = 'rechModal'; document.body.appendChild(root); }
    const pv = t.preview;
    root.innerHTML = `<div class="modal-backdrop" data-action="rechapter-close"></div>
      <div class="cover-editor mini-modal">
        <div class="ce-head"><h3>重新分章 · 《${esc(b.title)}》</h3>
          <button class="icon-btn" data-action="rechapter-close" title="关闭">${icon('close')}</button></div>
        <div class="mm-body">
          <p class="mm-hint">当前 ${chs.length} 章 · 共 ${chars} 字${avg ? ' · 平均每章 ' + avg + ' 字' : ''}。若章节没认出来，可换一条规则重切。</p>
          <div class="rc-tabs">
            <button class="${t.mode === 're' ? 'active' : ''}" data-action="rechapter-mode" data-val="re">按章节标题</button>
            <button class="${t.mode === 'size' ? 'active' : ''}" data-action="rechapter-mode" data-val="size">按字数均分</button>
          </div>
          ${t.mode === 're'
            ? `<label>章节行正则<input id="rcRe" value="${esc(t.re)}" placeholder="例：正文\\s*\\d+ 或 第[0-9一二三四五六七八九十百千]+[章节]" autocomplete="off" spellcheck="false"></label>
               <p class="mm-hint">行首命中就算章节（不超过 60 字），^ 会自动补上，行尾不用写。正则里想用反斜杠（\\d、\\s）照写即可。</p>`
            : `<label>每节字数<input id="rcSize" type="number" min="500" max="20000" step="500" value="${t.size}" autocomplete="off"></label>
               <p class="mm-hint">按段落边界切，不会把一段话劈成两半；太长或太短的卷可以调大调小。</p>`}
          <div class="rc-prev">${t.err
            ? `<div class="rc-err">${esc(t.err)}</div>`
            : pv
              ? `<b>切出 ${pv.length} 章</b><ol>${pv.slice(0, 6).map((c) => `<li>${esc(c.title)}<i>${c.paras.join('').length} 字</i></li>`).join('')}</ol>${pv.length > 6 ? `<span class="muted">…共 ${pv.length} 章</span>` : ''}`
              : '<span class="muted">先点「预览」看看会切成什么样，确认无误再应用。</span>'}</div>
        </div>
        <div class="ce-foot"><div></div>
          <button class="btn btn-ghost" data-action="rechapter-close">取消</button>
          <button class="btn btn-ghost" data-action="rechapter-preview">预览</button>
          <button class="btn btn-primary" data-action="rechapter-apply" ${pv ? '' : 'disabled'}>应用并重切</button>
        </div>
      </div>`;
  }
  async function applyRechapter() {
    const t = ui.rechapter; if (!t) return;
    const b = getBook(t.id);
    const rec = contentCache[t.id];
    if (!b || !rec) { toast('正文不在了，请重新导入'); closeRechapter(); return; }
    let next;
    try {
      next = MJ.importer.rechapter(rec.chapters || [], t.mode === 'size' ? { size: t.size } : { re: t.re });
    } catch (e) { t.err = e.message || '规则不可用'; t.preview = null; renderRechapter(); return; }
    const n = next.length;
    const rec2 = Object.assign({}, rec, { chapters: next });
    /* v219：与导入同一条三态链路。旧流程用 saveContent()，退回本机存储不吭声；
       两层都写不下时抛错才算数，可那时元数据可能已经被改了一半。这里先写稳再
       动内存与名册，写不下就整趟取消，原来的分章一章不动。 */
    const via = await saveContentTracked(t.id, rec2);
    if (via === 'none') {
      toast('本机存不下重切后的正文，已取消 · 原来的分章没动');
      return;
    }
    contentCache[t.id] = rec2;
    /* 元数据跟着走：章数、字数、指纹（否则同一文件再导入会当成新卷） */
    const chars = next.reduce((a, c) => a + (c.paras || []).join('').length, 0);
    const words = chars >= 10000 ? (chars / 10000).toFixed(1) + '万' : chars + '字';
    /* 旧指纹留在别名校验表里：重切后主指纹按新章名重算，老指纹还能认出同一个文件 */
    const oldFp = b.fingerprint || localFingerprint(b.title, b.author, b.words, (rec.chapters || []).map((c) => c.title));
    if (oldFp) b.altFingerprints = (Array.isArray(b.altFingerprints) ? b.altFingerprints : []).concat([oldFp]).slice(-5);
    b.chapters = next.map((c) => c.title);
    b.words = words;
    b.fingerprint = localFingerprint(b.title, b.author, words, b.chapters);
    b.desc = '由本地文件导入，共 ' + n + ' 章。' + ((next[0].paras[0] || '').slice(0, 60) || '');
    /* 章号变了：超出新章数的进度、卷签、批注会指到不存在的位置，清掉并如实告知 */
    let dropBm = 0, dropAn = 0, moved = false;
    const pr = state.progress[t.id];
    if (pr && (Number(pr.ch) || 0) > n) { pr.ch = n; pr.pct = 0; moved = true; }
    if (state.bookmarks[t.id]) {
      const keep = state.bookmarks[t.id].filter((m) => (Number(m.ch) || 1) <= n);
      dropBm = state.bookmarks[t.id].length - keep.length;
      state.bookmarks[t.id] = keep;
    }
    if (state.annotations[t.id]) {
      const keep = state.annotations[t.id].filter((a) => (Number(a.ch) || 1) <= n);
      dropAn = state.annotations[t.id].length - keep.length;
      state.annotations[t.id] = keep;
    }
    if (state.listenPos) delete state.listenPos[t.id];
    pageCache.clear();
    const okSave = save();
    closeRechapter();
    const extra = [dropBm ? '清理 ' + dropBm + ' 条越界卷签' : '', dropAn ? '清理 ' + dropAn + ' 条越界批注' : '',
      moved ? '进度已移到末章' : '', via === 'ls' ? '正文只落在本机存储' : '',
      okSave ? '' : '名册没能存下'].filter(Boolean).join('，');
    toast('已重切为 ' + n + ' 章' + (extra ? ' · ' + extra : ''));
    rerender();
  }

  /* ---------- 书源：自定义插件 ---------- */
  const CUSTOM_SRC_KEY = 'mojuan.sources.custom';
  const SOURCE_SKELETON = `/* 这是示例骨架，直接保存只会得到一本取不到正文的空壳书。
   请把 id/name、metas 里的书目、getChapter 的请求地址都换成你自己的。
   如果只是想接一个网页书单，用「添加书源（可视化）」填地址与选择器即可。 */
MJ.sources.register({
  id: 'my-source',
  name: '我的书源',
  desc: '一句话说明这个书源',
  online: true,
  async metas() {
    // 返回书目元数据数组，可在这里请求你自己的接口
    return [{
      id: 'my-1', title: '书名', author: '作者', category: '文集', status: '自定义',
      desc: '简介', words: '1.0万', score: 9.0, readers: '本机',
      tags: ['自定义'], chapters: [{ no: 1, title: '全文' }]
    }];
  },
  async getChapter(id, no) {
    const text = await fetch('https://example.com/book/' + encodeURIComponent(id)).then(r => r.text());
    return text.split('\\n').map(s => s.trim()).filter(Boolean);
  }
});`;
  /* 漫画卷：把用户自己的图片合成一卷，图片存 IndexedDB，不上传、不抓取。 */
  async function importComicFiles(fileList) {
    if (importing) { toast('正在导入，请稍候'); return; }
    const files = Array.from(fileList || []).filter((f) => f && /^image\//i.test(f.type) && f.size > 0);
    if (!files.length) { toast('请选择 JPG / PNG / WebP 图片'); return; }
    importing = true;
    try {
      toast('正在整理图片…（0 / ' + files.length + '）');
      const r = await MJ.importer.parseImages(files, (i, n) => {
        if (i % 5 === 0 || i === n) toast('正在压缩图片…（' + i + ' / ' + n + '）');
      });
      const now = Date.now();
      const id = 'local-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
      const base = (files[0].name.replace(/\.[^.]+$/, '') || '图片卷').slice(0, 20);
      const cleanMeta = (v) => String(v || '').replace(/[<>&]/g,
        (c) => ({ '<': '〈', '>': '〉', '&': '＆' }[c]));
      const title = cleanMeta(base) || '我的图片卷';
      /* 章节标题用「第 N 图」，正文放一个占位段；阅读器识别 kind 后改画图片 */
      /* paragraphs() 对 local 书取 rec.chapters[idx].paras，所以每章都要带 paras */
      const chapters = r.images.map((_, i) => ({
        title: '第 ' + (i + 1) + ' 图', paras: ['（漫画页）']
      }));
      const pal = LOCAL_COLORS[(state.localBooks || []).length % LOCAL_COLORS.length];
      const meta = {
        id, local: true, kind: 'comic', title, author: '我的图片',
        category: '漫画', status: '本地', tags: ['本地导入', '图片'],
        words: r.count + ' 图', score: 9, readers: '本机', hot: 60,
        motif: LOCAL_MOTIFS[0], color: pal[0], color2: pal[1],
        seal: title.charAt(0), desc: '由 ' + r.count + ' 张本地图片组成，内容只存在这台设备上。',
        chapters: chapters.map((c) => c.title), addedAt: now
      };
      /* v219：漫画图也是正文，走与 TXT / .mjz 同一条三态链路。图片比文字大得多，
         退回本机存储（只有几 MB）尤其容易写不下；旧流程静默降级，两层都写不下时
         只在 catch 里说「图片导入失败」，还说不清是哪儿没存下。 */
      const rec = { id, kind: 'comic', chapters, images: r.images };
      const via = await saveContentTracked(id, rec);
      const report = { ok: [], failed: [], weak: [], dropped: [], duplicate: 0, saveOK: true };
      if (via === 'none') {
        report.failed.push({ name: title, why: '本机存不下这 ' + r.count + ' 张图片，这一卷没有导入' });
        showVolumeReport(report);
        return;
      }
      contentCache[id] = rec;
      state.localBooks = state.localBooks || [];
      state.localBooks.unshift(meta);
      if (!state.shelf.includes(id)) state.shelf.unshift(id);
      state.progress[id] = { ch: 1, pct: 0, updated: now };
      /* 第一张当封面，压缩过的 dataURL 已经是小图 */
      state.covers[id] = { image: r.images[0] }; markCoversDirty();
      report.saveOK = save();
      report.ok.push({ name: title, chs: r.count, unit: '图' });
      if (via === 'ls') report.weak.push({ name: title, chs: r.count, unit: '图' });
      renderNav(ui.nav);
      toast('已导入《' + title + '》· ' + r.count + ' 张图片'
        + (via === 'ls' ? ' · 正文只落在本机存储' : '')
        + (report.saveOK ? '' : ' · 名册没能存下'));
      go('book/' + id);
      /* 与 .mjz / TXT 同一张回执：只有降级、写不下、名册没存下才摆一道 */
      if (importNeedsReport(report)) showVolumeReport(report);
    } catch (e) {
      toast('图片导入失败：' + (e && e.message ? e.message : '未知错误'));
    } finally { importing = false; }
  }

  /* ---------- 单卷墨卷包（.mjz） ----------
     整库备份适合「整台设备搬走」，但常见的需求是「把这一卷发给朋友」
     或「只把这一卷搬到平板」。墨卷包只装一卷：正文、漫画图、划线批注、
     卷签、整卷备注一起带走；导入时重新生成 id，不动原有藏书。 */
  const VOLUME_APP = 'mojuan-volume', VOLUME_VER = 1;
  const VOLUME_MAX = 80 * 1024 * 1024;

  function volumeFileName(title) {
    const base = String(title || '墨卷').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || '墨卷';
    return base + '.mjz';
  }

  async function exportVolume(id) {
    const b = getBook(id);
    if (!b || !b.local) { toast('只有本地导入的卷能导出成墨卷包'); return; }
    let rec = contentCache[id];
    if (!rec || !rec.chapters) rec = await loadContent(id);
    if (!rec || !rec.chapters || !rec.chapters.length) { toast(noContentHint(id)); return; }
    const comic = b.kind === 'comic' || rec.kind === 'comic';
    const payload = {
      app: VOLUME_APP, version: VOLUME_VER, exportedAt: new Date().toISOString(),
      book: {
        title: b.title, author: b.author, desc: b.desc || '', kind: comic ? 'comic' : 'text',
        words: b.words || '', category: b.category || '', tags: b.tags || [],
        seal: b.seal || '', color: b.color || '', color2: b.color2 || '', motif: b.motif || '',
        cover: (state.covers[id] || {}).image || ''
      },
      chapters: rec.chapters.map((c) => ({ title: c.title, paras: c.paras || [] })),
      images: comic ? (rec.images || []) : [],
      notes: {
        annotations: annotationList(id), bookmarks: bookmarkList(id),
        bookNote: (state.bookNotes || {})[id] || ''
      }
    };
    let json;
    try { json = JSON.stringify(payload); }
    catch (e) { toast('打包失败：这一卷内容过大'); return; }
    /* 图片卷动辄几十兆：先量再写，别让浏览器在 stringify 之后就卡死 */
    if (json.length > VOLUME_MAX) { toast('这一卷超过 80MB，请改用完整备份'); return; }
    /* 漫画卷的图片只在正文库里：图片读不出来还照常发包，导回来就是 N 章
       「（漫画页）」占位文字，一本图都没有却看着像正常卷。当场拦下说清。 */
    if (comic && !payload.images.length) {
      toast('这一卷是漫画卷，但本机没读到图片，导出的包会只剩占位章，已取消');
      return;
    }
    const ok = downloadText(volumeFileName(b.title), [json]);
    const noteN = payload.notes.annotations.length + payload.notes.bookmarks.length;
    toast(ok
      ? '已导出《' + b.title + '》 · ' + (comic ? payload.images.length + ' 图' : payload.chapters.length + ' 章')
        + (noteN ? ' · 含 ' + noteN + ' 条笔记与卷签' : '')
      : '导出失败，请检查下载权限');
  }

  /* 一整卷 -> 标准 EPUB3。本地卷走本机副本，内置卷走同步源，
     在线书源只用已经取回来的章节——没取到的部分明确说清楚，不假装整本。
     正文套用当前净化规则与简繁设置，导出的书和这里读到的一个样。 */
  async function exportEpub(id) {
    const b = getBook(id);
    if (!b) return;
    if (!window.MJ || !MJ.epub) { toast('导出模块没载入，请刷新页面后重试'); return; }
    if (b.kind === 'comic') { toast('漫画卷没有文字版，不能导出 EPUB'); return; }
    let rec = contentCache[id];
    if (b.local && (!rec || !rec.chapters)) {
      try { rec = await loadContent(id); } catch (e) { rec = null; }
    }
    if (b.local && (!rec || !rec.chapters || !rec.chapters.length)) {
      toast(noContentHint(id)); return;
    }
    const titles = chapterList(b);
    const chapters = [];
    let empty = 0;
    for (let i = 0; i < titles.length; i++) {
      let raw;
      if (b.local) {
        const c = rec.chapters[i] || {};
        raw = Array.isArray(c.paras) ? c.paras : [];
      } else {
        raw = paragraphs(b, i) || [];
      }
      /* paragraphs() 取不到正文时会塞一句提示，别把它当正文印进书里 */
      const paras = cleanParagraphs(raw, b)
        .map((p) => String(p || '').trim())
        .filter((p) => p && p.indexOf('本章内容未能读取') !== 0 && p.indexOf('这一章暂未取到') !== 0);
      if (!paras.length) { empty += 1; continue; }
      chapters.push({ title: titles[i] || ('第 ' + (i + 1) + ' 章'), paras });
    }
    if (!chapters.length) { toast('这一卷没有可导出的正文'); return; }
    let blob;
    try {
      blob = MJ.epub.build({
        title: b.title, author: b.author || '', desc: b.desc || '',
        chapters, cover: (state.covers[id] || {}).image || ''
      });
    } catch (e) {
      toast('打包失败：' + ((e && e.message) || '内容异常'));
      return;
    }
    const base = String(b.title || '墨卷').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || '墨卷';
    const ok = downloadBlob(base + '.epub', blob);
    toast(ok
      ? '已导出《' + b.title + '》EPUB · ' + chapters.length + ' 章'
        + (empty ? '（' + empty + ' 章还没取到正文，已跳过）' : '')
      : '导出失败，请检查浏览器下载权限');
  }

  /* 解析墨卷包：任何字段都当作不可信输入，逐项裁剪，坏章直接丢 */
  function parseVolumePack(data) {
    if (!data || data.app !== VOLUME_APP) return null;
    if (Number(data.version) > VOLUME_VER) throw new Error('这个墨卷包来自更新的墨卷，请先升级');
    const book = (data.book && typeof data.book === 'object') ? data.book : {};
    const chapters = (Array.isArray(data.chapters) ? data.chapters : []).map((c) => ({
      title: String((c && c.title) || '').slice(0, 60),
      paras: (Array.isArray(c && c.paras) ? c.paras : []).map((p) => String(p)).filter(Boolean)
    })).filter((c) => c.paras.length);
    if (!chapters.length) throw new Error('包里的正文是空的');
    const images = book.kind === 'comic' && Array.isArray(data.images)
      ? data.images.filter((s) => typeof s === 'string' && s.indexOf('data:image/') === 0)
      : [];
    return { book, chapters, images, notes: (data.notes && typeof data.notes === 'object') ? data.notes : {} };
  }

  /* 一次选好几份墨卷包时，回执要累计而不是后一张盖掉前一张 */
  function showVolumeReport(r) {
    const cur = ui.importReport;
    /* 缓存回执与导入回执不是一张账，别把卷名 concat 到缓存清单上 */
    if (!cur || (cur.kind || 'import') !== (r.kind || 'import')) { showImportReport(r); return; }
    ['ok', 'failed', 'weak', 'dropped'].forEach((k) => { cur[k] = cur[k].concat(r[k]); });
    cur.duplicate += r.duplicate;
    cur.saveOK = cur.saveOK && r.saveOK;
    paintImportReport();
  }
  async function importVolumePack(data, name) {
    const pack = parseVolumePack(data);
    if (!pack) return false;
    const { book, chapters, images, notes } = pack;
    const cleanMeta = (v) => String(v || '').replace(/[<>&]/g,
      (c) => ({ '<': '〈', '>': '〉', '&': '＆' }[c]));
    const title = cleanMeta(book.title) || '未命名墨卷';
    const author = cleanMeta(book.author) || '本地导入';
    const chars = chapters.reduce((a, c) => a + c.paras.join('').length, 0);
    const words = images.length ? images.length + ' 图'
      : (chars >= 10000 ? (chars / 10000).toFixed(1) + '万' : chars + '字');
    /* 和 TXT / EPUB 导入共用同一套指纹：手滑导两次不会堆出两本一样的卷 */
    const dupKey = localFingerprint(title, author, words, chapters.map((c) => c.title));
    const dup = (state.localBooks || []).find((old) => old.local
      && (old.fingerprint || localFingerprint(old.title, old.author, old.words, old.chapters || [])) === dupKey);
    if (dup) { toast('《' + title + '》已在藏卷里，这次跳过了'); return true; }
    /* 与 TXT / EPUB 导入同一条正文写入链路：等事务 oncomplete，退回本机存储
       与两层都写不下都能接到信号。旧流程用 saveContent()，idb() 静默退回
       localStorage，退回又写不下时照样把这一卷塞进藏卷 —— 点开是空的。 */
    const report = { ok: [], failed: [], weak: [], dropped: [], duplicate: 0, saveOK: true };
    const unit = images.length ? '图' : '章';
    const count = images.length || chapters.length;
    const now = Date.now();
    const id = 'local-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    const pal = LOCAL_COLORS[(state.localBooks || []).length % LOCAL_COLORS.length];
    const rec = { id, chapters };
    if (images.length) { rec.kind = 'comic'; rec.images = images; }
    const via = await saveContentTracked(id, rec);
    if (via === 'none') {
      report.failed.push({ name: name || '未命名墨卷包', why: '本机存不下这卷正文，这一卷没有导入' });
      showVolumeReport(report);
      return true;
    }
    contentCache[id] = rec; cacheTouch(id);
    const meta = {
      fingerprint: dupKey, id, local: true, title, author,
      category: cleanMeta(book.category) || (images.length ? '漫画' : '本地'),
      status: '本地',
      tags: Array.isArray(book.tags) ? book.tags.map((t) => cleanMeta(t)).filter(Boolean).slice(0, 4) : ['本地导入'],
      words, score: 9.0, readers: '本地卷', hot: 60,
      motif: book.motif || LOCAL_MOTIFS[0], color: book.color || pal[0], color2: book.color2 || pal[1],
      seal: cleanMeta(book.seal) || title.replace(/[《》\s]/g, '').charAt(0) || '卷',
      desc: cleanMeta(book.desc) || ('由墨卷包导入，共 ' + chapters.length + (images.length ? ' 图。' : ' 章。')),
      chapters: chapters.map((c) => c.title), addedAt: now
    };
    if (images.length) meta.kind = 'comic';
    state.localBooks.unshift(meta);
    if (!state.shelf.includes(id)) state.shelf.unshift(id);
    state.progress[id] = { ch: 1, pct: 0, updated: now };
    const cover = (typeof book.cover === 'string' && book.cover.indexOf('data:image/') === 0)
      ? book.cover : (images[0] || null);
    if (cover) { state.covers[id] = { image: cover }; markCoversDirty(); }
    /* 笔记随卷走：换了设备也要看得见自己划过的句子、写过的想法 */
    const anns = Array.isArray(notes.annotations) ? notes.annotations.filter((a) => a && typeof a.text === 'string') : [];
    if (anns.length) {
      state.annotations[id] = anns.slice(0, 5000).map((a) => ({
        ch: Number(a.ch) || 1, pi: Number(a.pi) || 0, text: String(a.text),
        note: String(a.note || ''), color: ['red', 'jade', 'gold'].includes(a.color) ? a.color : 'red',
        time: Number(a.time) || now
      }));
    }
    const bms = Array.isArray(notes.bookmarks) ? notes.bookmarks.filter((m) => m && m.title) : [];
    if (bms.length) {
      state.bookmarks[id] = bms.slice(0, 500).map((m) => ({
        title: String(m.title), ch: Number(m.ch) || 1, page: Number(m.page) || 0,
        time: Number(m.time) || now, note: String(m.note || '')
      }));
    }
    if (notes.bookNote) state.bookNotes[id] = String(notes.bookNote).slice(0, 4000);
    report.saveOK = save();
    report.ok.push({ name: title, chs: count, unit });
    if (via === 'ls') report.weak.push({ name: title, chs: count, unit });
    renderNav(ui.nav);
    const noteN = (anns.length + bms.length);
    toast('已导入《' + title + '》' + ' · ' + count + ' ' + unit
      + (noteN ? ' · 附 ' + noteN + ' 条笔记' : ''));
    go('book/' + id);
    /* 与 TXT / EPUB 同一张回执：只有「正文没存稳 / 名册没存下」才拦一道，
       正常导入仍是一句 toast。清单与这一趟真正写进去的那一份同源。 */
    if (importNeedsReport(report)) showVolumeReport(report);
    return true;
  }

  /* 导入入口统一走这里：.mjz / .json 先试着当墨卷包，其余交给 TXT / EPUB / HTML 流程 */
  async function handleImportFiles(list) {
    const files = Array.from(list || []);
    const packs = files.filter((f) => /\.(mjz|json)$/i.test(f.name || ''));
    const others = files.filter((f) => packs.indexOf(f) < 0);
    for (const f of packs) {
      if (f.size > VOLUME_MAX) { toast('《' + f.name + '》超过 80MB，未导入'); continue; }
      try {
        let data = null;
        try { data = JSON.parse(await f.text()); } catch (e) { data = null; }
        if (data && data.app === VOLUME_APP) { await importVolumePack(data, f.name); continue; }
        toast('《' + f.name + '》不是墨卷包');
      } catch (err) {
        toast('《' + f.name + '》读取失败：' + (err && err.message ? err.message : '格式不对'));
      }
    }
    if (!others.length) return;
    /* 落笔前先探一遍：解析结果缓存进 ui.importProbe，importFiles 直接复用，
       只有「编码可疑 / 没认出章名 / 撞名」才把卷单摆出来让人勾一遍。 */
    const all = Array.from(others);
    const good = all.filter((f) => f && f.size > 0 && f.size <= 30 * 1024 * 1024);
    const items = await probeImportFiles(good);
    ui.importProbe = new Map(items.map((x) => [x.file, x.r]));
    if (items.some((x) => x.flags.length)) {
      showImportPreview({ items, all, good, picked: new Set(items.map((x) => x.i)) });
      return;
    }
    importFiles(all);
  }

  /* A2 配套：把当前所有自定义书源导出成 JSON，便于备份 / 分享 / 换机迁移。 */
  function exportSources() {
    const list = customSources();
    if (!list.length) { toast('还没有自定义书源可导出'); return; }
    const payload = { app: 'mojuan-sources', version: 1, exportedAt: new Date().toISOString(), sources: list };
    const ok = downloadText('墨卷书源-' + today() + '.json', JSON.stringify(payload, null, 2));
    toast(ok ? '已导出 ' + list.length + ' 个书源' : '导出失败，请检查下载权限');
  }

  /* ---------- 书源可用性检测 ---------- */
  /* 只测可视化书源：它们有确定的目录地址，拉一次书单就知道通不通。
     内置源（公版 / 维基文库）不是「挂没挂」的问题，标成「内置」更诚实；
     探测失败最常见的两种是超时和 CORS，错误串裁短后再显示，别让一行字撑破版。 */
  function shortErr(e) {
    const m = String((e && (e.message || e.name)) || e || '未知错误');
    if (/abort/i.test(m)) return '超时';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '取不到（跨域被拦或断网）';
    return m.length > 22 ? m.slice(0, 22) + '…' : m;
  }
  async function probeSource(s) {
    if (!s._cfg || !s._cfg.listUrl) return { skip: true, msg: '内置源' };
    const t0 = (window.performance && performance.now()) || Date.now();
    const ms = () => Math.round((((window.performance && performance.now()) || Date.now()) - t0));
    try {
      const list = await s.metas();
      const n = Array.isArray(list) ? list.length : 0;
      /* 卷数前面那行「现有 N 卷」已经报过了，这里只说「通没通、多快」 */
      return n ? { ok: true, msg: '通 · ' + ms() + 'ms' } : { ok: false, msg: '目录为空' };
    } catch (e) {
      return { ok: false, msg: shortErr(e) };
    }
  }
  /* 并发 3：再多就容易把本地代理和对方站点一起打挂，也更像在压测别人 */
  async function checkSources() {
    if (ui.srcChecking) return;
    const targets = (SRC.list() || []).filter((s) => s.enabled !== false && s._cfg && s._cfg.listUrl);
    if (!targets.length) { toast('没有可检测的在线书源：内置源无需检测'); return; }
    ui.srcChecking = true;
    ui.srcHealth = {};
    paintHealth();
    let i = 0;
    const worker = async () => {
      while (i < targets.length) {
        const s = targets[i++];
        ui.srcHealth[s.id] = await probeSource(s);
        paintHealth();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    ui.srcChecking = false;
    paintHealth();
    const okN = targets.filter((s) => (ui.srcHealth[s.id] || {}).ok).length;
    toast('检测完成：' + okN + ' / ' + targets.length + ' 个书源可用');
  }
  /* 直接改已有 DOM，不 rerender：检测过程中整页重建会把滚动位置和焦点甩掉 */
  function paintHealth() {
    $$('[data-health-for]').forEach((el) => {
      const h = (ui.srcHealth || {})[el.dataset.healthFor];
      if (!h || h.skip) { el.hidden = true; el.textContent = ''; return; }
      el.hidden = false;
      el.className = 'src-health ' + (h.ok ? 'ok' : 'bad');
      el.textContent = (h.ok ? '✓ ' : '✕ ') + h.msg;
    });
    const hint = $('#srcCheckHint');
    if (!hint) return;
    const done = Object.keys(ui.srcHealth || {}).length;
    hint.textContent = ui.srcChecking
      ? '正在检测…（已完成 ' + done + ' 个）'
      : done ? '已测 ' + done + ' 个 · 再点可重测' : '逐个拉一次目录，看哪个源挂了';
  }

  /* 解析导入的书源 JSON：认墨卷自己的导出格式、纯配置数组 / 单个配置。
     legado 原生书源规则依赖 App 宿主 API，浏览器跑不了，明确提示而不假装支持。 */
  function parseSourceImport(text) {
    let data;
    try { data = JSON.parse(String(text).replace(/^\uFEFF/, '')); }
    catch (e) { throw new Error('不是有效的 JSON 文件'); }
    const arr = Array.isArray(data) ? data
      : (data && Array.isArray(data.sources) ? data.sources
        : (data && typeof data === 'object' ? [data] : []));
    if (!arr.length) throw new Error('文件里没有书源配置');
    const CFG_KEYS = ['listUrl', 'bookList', 'bookTitle', 'bookLink', 'chapterList', 'content', 'ruleArticles'];
    const visual = arr.filter((x) => x && typeof x === 'object' && CFG_KEYS.some((k) => k in x));
    if (visual.length && visual.length === arr.length) {
      return visual.map((c) => ({
        id: String(c.id || '').trim(), name: String(c.name || '').trim(),
        group: String(c.group || ''), desc: String(c.desc || '导入的书源'),
        listUrl: String(c.listUrl || ''), bookList: String(c.bookList || ''),
        bookTitle: String(c.bookTitle || ''), bookLink: String(c.bookLink || ''),
        chapterList: String(c.chapterList || ''), content: String(c.content || ''),
        defaultAuthor: String(c.defaultAuthor || ''), replaceRegex: String(c.replaceRegex || ''),
        ruleArticles: String(c.ruleArticles || ''), ruleTitle: String(c.ruleTitle || ''),
        ruleLink: String(c.ruleLink || ''), url: String(c.url || '')
      }));
    }
    if (arr.some((x) => x && (x.bookSourceName || x.ruleSearch || x.bookSourceUrl))) {
      throw new Error('这是阅读 App 的规则书源，依赖 App 内置脚本环境，浏览器里无法运行；请用「可视化」方式自己配地址与选择器');
    }
    throw new Error('没有识别到墨卷书源配置（需要含 listUrl / bookList / content 等字段）');
  }

  function customSources() {
    return readLSConfig(CUSTOM_SRC_KEY, [], '书源代码', true);
  }
  /* v220：书源配置落盘也要说真话。旧实现 catch 里一句「忽略」，四个调用方
     一律当成保存成功：配额满时表单关掉、toast 说「书源已接入」，注册表里却
     留着一个只在当前页面活着的幽灵源，重启就退回旧版。返回是否真写进磁盘，
     由调用方决定要不要回滚与报错；正常路径一个数不动。 */
  function saveCustomSources(list) {
    if (bootKeyLocked(CUSTOM_SRC_KEY)) return false;
    try { localStorage.setItem(CUSTOM_SRC_KEY, JSON.stringify(list)); return true; }
    catch (e) { return false; }
  }
  const SRC_SAVE_WARN = '本机空间不足，这次没能存进本机（重启会丢）';
  function warnSourceSave(what) {
    if (bootKeyLocked(CUSTOM_SRC_KEY)) { bootLockWarn(); return; }
    toast(what + '：' + SRC_SAVE_WARN);
  }

  async function importSourceJson(file) {
    let cfgs;
    try {
      const txt = await file.text();
      cfgs = parseSourceImport(txt);
    } catch (e) { toast('书源导入失败：' + (e.message || '格式不对')); return; }
    let nBook = 0, nSub = 0, bad = 0;
    const srcBefore = SRC.list().slice();
    const codes = customSources();
    for (const c of cfgs) {
      /* 订阅源配置：有 url + ruleArticles，没有 listUrl */
      if (c.url && c.ruleArticles && !c.listUrl) {
        if (!c.id || !c.name) { bad += 1; continue; }
        state.subscriptions = state.subscriptions || [];
        const i = state.subscriptions.findIndex((s) => s.id === c.id);
        const sub = { id: c.id, name: c.name, url: c.url, ruleArticles: c.ruleArticles, enabled: true };
        if (c.ruleTitle) sub.ruleTitle = c.ruleTitle;
        if (c.ruleLink) sub.ruleLink = c.ruleLink;
        if (i >= 0) state.subscriptions[i] = Object.assign({}, state.subscriptions[i], sub);
        else state.subscriptions.push(sub);
        nSub += 1;
        continue;
      }
      /* 书籍书源：必须有 id / name / listUrl */
      if (!c.id || !c.name || !c.listUrl) { bad += 1; continue; }
      if (!/^[a-zA-Z0-9_-]+$/.test(c.id)) {
        c.id = 'src-' + c.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'src-' + Date.now().toString(36);
      }
      const code = '/* mj-visual:' + c.id + ' */MJ.sources.register(MJ.sourceKit.makeSource('
        + JSON.stringify(c) + '));';
      const r = runSourceCodeSafe(code);
      if (r.err) { bad += 1; continue; }
      const mark = '/* mj-visual:' + c.id + ' */';
      const at = codes.findIndex((x) => x.indexOf(mark) === 0);
      if (at >= 0) codes[at] = code; else codes.push(code);
      nBook += 1;
    }
    const savedSrc = saveCustomSources(codes);
    const savedState = save();
    if (!savedSrc) rollbackSources(srcBefore);
    await SRC.refresh();
    renderNav(ui.nav); rerender();
    /* 两段配置分开落盘：书源代码在独立键、订阅在 state。哪一段没存下就点哪一段，
       不拿「导入完成」盖住半个失败，也说清没存下的那部分只在当前页面有效。 */
    const tail = (bad ? ' · ' + bad + ' 个跳过（缺字段）' : '');
    if (savedSrc && savedState) {
      toast('书源导入完成：' + nBook + ' 个书源' + (nSub ? ' · ' + nSub + ' 个订阅' : '') + tail);
    } else {
      const why = [];
      if (!savedSrc) why.push(bootKeyLocked(CUSTOM_SRC_KEY)
        ? '书源代码读坏了还没留底（先下载原始内容）'
        : '书源配置没存下' + (nBook ? '（' + nBook + ' 个源只在当前页面有效）' : ''));
      if (!savedState) why.push('本机名册没能存下' + (nSub ? '（' + nSub + ' 个订阅只在当前页面有效）' : ''));
      toast('本机空间不足：' + why.join('；') + tail);
    }
  }
  /* 记住被关掉的书源，下次打开还是关着的 */
  const OFF_SRC_KEY = 'mojuan.sources.off';
  function disabledSources() {
    return readLSConfig(OFF_SRC_KEY, [], '停用名单', true);
  }
  function markSource(id, off) {
    if (bootKeyLocked(OFF_SRC_KEY)) return false;
    const list = disabledSources().filter((x) => x !== id);
    if (off) list.push(id);
    try { localStorage.setItem(OFF_SRC_KEY, JSON.stringify(list)); return true; }
    catch (e) { return false; }
  }
  function runSourceCode(code) {
    const fn = new Function('MJ', 'window', '"use strict";\n' + code);
    fn(window.MJ, window);
  }
  /* 自定义书源是用户粘进来的任意 JS：执行到一半抛错时，前面成功的 register
     已经改了全局注册表（带 metasSync 还会顺带污染 index）。原先只在调用处
     catch 一句 toast，幽灵源就留在会话里、磁盘上却什么都没有。这里把
     「执行 + 出错回滚」包成事务，保存与启动恢复走同一条路径。 */
  /* 注册表回滚：执行失败与「代码执行成功但配置没存下」共用一条路，
     否则后者会在会话里留下一个磁盘上没有的幽灵源。 */
  function rollbackSources(before) {
    const keep = new Set(before.map((s) => s.id));
    SRC.list().forEach((s) => { if (!keep.has(s.id)) SRC.unregister(s.id); });
    /* 覆盖过的旧 id 换回原来的对象；register 对已存在 id 只 set，不改 order */
    before.forEach((s) => SRC.register(s));
  }
  function runSourceCodeSafe(code) {
    const before = SRC.list().slice();
    try { runSourceCode(code); }
    catch (e) {
      rollbackSources(before);
      return { err: e, before, after: null };
    }
    return { err: null, before, after: SRC.list() };
  }
  async function restoreCustomSources() {
    const all = customSources(), good = [];
    all.forEach((code) => {
      /* 老备份里可能混进非字符串的占位记录，别当代码执行、更别顺手删掉 */
      if (typeof code !== 'string') { good.push(code); return; }
      const r = runSourceCodeSafe(code);
      if (r.err) console.warn('[sources] 自定义书源载入失败，已回滚', r.err);
      else good.push(code);
    });
    /* 坏代码一次载入失败就会次次失败，直接从列表剔掉，别每次启动都重演一遍 */
    if (good.length !== all.length && !saveCustomSources(good)) {
      /* 清理坏代码也写不下：下次启动还会重演一遍，用户得知道这不是「已经修好了」 */
      console.warn('[sources] 坏书源代码没能清掉', all.length - good.length);
      ui.srcSaveWarn = '有 ' + (all.length - good.length)
        + ' 段书源代码载入失败，本机空间不足没能清掉，下次打开还会再试一次';
    }
    disabledSources().forEach((id) => { if (SRC.get(id)) SRC.setEnabled(id, false); });
    await SRC.refresh();
  }
  function openSourceEditor() {
    let root = $('#sourceModal');
    if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
    root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
      <div class="cover-editor mini-modal">
        <div class="ce-head"><h3>添加自定义书源</h3>
          <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
        <div class="mm-body">
          <label>插件代码<textarea id="sourceCode" spellcheck="false" rows="12">${esc(SOURCE_SKELETON)}</textarea></label>
          <p class="mm-hint">改好书名与你自己的接口地址即可。代码只保存在本机，不会上传；接入后书肆、搜索、藏卷、阅读器都会自动认得它。</p>
        </div>
        <div class="ce-foot"><div></div>
          <button class="btn btn-ghost" data-action="source-close">取消</button>
          <button class="btn btn-primary" data-action="source-save">启用</button>
        </div>
      </div>`;
  }
  function closeSourceEditor() { const m = $('#sourceModal'); if (m) m.remove(); }
  /* A2：可视化书源配置。不预置任何站点，只让用户填地址与选择器。
     保存时生成调用 MJ.sourceKit 的标准插件代码，复用原有的注册 / 回滚 / 备份链路。 */
  function openSourceForm(editId) {
    const old = editId ? SRC.get(editId) : null;
    const c = (old && old._cfg) || {};
    let root = $('#sourceModal');
    if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
    const f = (id, label, val, hint, ph) => `<label>${label}<input id="${id}" value="${esc(val || '')}" placeholder="${esc(ph || '')}" spellcheck="false"></label>${hint ? `<p class="mm-hint">${hint}</p>` : ''}`;
    root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
      <div class="cover-editor mini-modal source-form">
        <div class="ce-head"><h3>${editId ? '编辑书源' : '添加书源（可视化）'}</h3>
          <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
        <div class="mm-body">
          <label>公版站点模板（可选，点选后填入示例地址与选择器，仍需你自行验证）
            <select id="sfTemplate"><option value="">— 自定义 —</option>
              <option value="gutenberg">古登堡计划（英文公版）</option>
              <option value="wikisource">中文维基文库</option>
            </select></label>
          ${f('sfId', '标识 ID（英文/数字，唯一）', c.id || '', '', 'my-src-1')}
          ${f('sfName', '书源名称', c.name || '', '', '我的书库')}
          ${f('sfGroup', '分组', c.group || '', '同一分组的书源可在列表里归在一起。', '自定义')}
          ${f('sfListUrl', '书单页地址', c.listUrl || '', '填入一个网页地址，书源会从这里抓书名与链接。目标站必须允许浏览器跨域访问，否则取不到内容。', 'https://example.com/books')}
          ${f('sfBookList', '书单条目选择器', c.bookList || '', 'CSS 选择器，匹配书单里的每一本书，如 .book-item 或 li.row。', '.book-item')}
          ${f('sfBookTitle', '书名选择器', c.bookTitle || '', '相对每条书目的选择器，留空则取条目文字。', 'h3 a')}
          ${f('sfBookLink', '书链选择器', c.bookLink || '', '取 href 属性，写成 a@href。', 'a@href')}
          ${f('sfChapterList', '章节列表选择器', c.chapterList || '', '书页里每一章链接的选择器。', '.chapter-list a')}
          ${f('sfContent', '正文选择器', c.content || '', '章节页里正文容器的选择器。', '#content')}
          ${f('sfAuthor', '默认作者', c.defaultAuthor || '', '书单里取不到作者时用它兜底。', '网络书源')}
          ${f('sfReplace', '正文清理正则（可选）', c.replaceRegex || '', '匹配到的内容会被删掉，如 广告|免责声明。', '')}
          <p class="mm-hint">本功能只提供一个通用抓取框架，不内置也不推荐任何站点。请仅用于公有领域、开放获取或你自己有权使用的资源；能否读取取决于目标站是否允许跨域访问。</p>
          <button class="link-more" data-action="source-switch-js">改用 JS 代码编辑</button>
          <div id="sfDry" class="sf-dry" hidden></div>
        </div>
        <div class="ce-foot">
          <button class="btn btn-ghost btn-sm" data-action="source-dry-run">${icon('refresh', 'ic-sm')} 试跑一次</button>
          <div style="flex:1"></div>
          <button class="btn btn-ghost" data-action="source-close">取消</button>
          <button class="btn btn-primary" data-action="source-form-save">保存并启用</button>
        </div>
      </div>`;
    a11ySweep(root);
    /* C 方案：只给公版站点的「入口地址示例」，不预置选择器、不保证可用。
       目标站是否允许跨域、页面结构如何，由用户自己打开页面验证。 */
    const tpl = $('#sfTemplate');
    if (tpl) tpl.addEventListener('change', () => {
      const urls = {
        gutenberg: 'https://www.gutenberg.org/ebooks/search/?query=zh',
        wikisource: 'https://zh.wikisource.org/wiki/Special:Search'
      };
      const u = urls[tpl.value];
      if (u && $('#sfListUrl')) { $('#sfListUrl').value = u; toast('已填入示例地址，选择器请按实际页面填写'); }
    });
  }
  function sourceCodeFromForm() {
    const g = (id) => ($('#' + id) || {}).value || '';
    const cfg = {
      id: g('sfId').trim(), name: g('sfName').trim(), group: g('sfGroup').trim(),
      desc: '可视化书源', listUrl: g('sfListUrl').trim(), bookList: g('sfBookList').trim(),
      bookTitle: g('sfBookTitle').trim(), bookLink: g('sfBookLink').trim(),
      chapterList: g('sfChapterList').trim(), content: g('sfContent').trim(),
      defaultAuthor: g('sfAuthor').trim(), replaceRegex: g('sfReplace').trim()
    };
    if (!cfg.id || !cfg.name) throw new Error('标识 ID 与书源名称必填');
    if (!/^[a-zA-Z0-9_-]+$/.test(cfg.id)) throw new Error('标识 ID 只能用英文、数字、下划线和短横线');
    if (cfg.replaceRegex) { try { new RegExp(cfg.replaceRegex); } catch (e) { throw new Error('清理正则写错了'); } }
    return { cfg, code: '/* mj-visual:' + cfg.id + ' */MJ.sources.register(MJ.sourceKit.makeSource(' + JSON.stringify(cfg) + '));' };
  }
  /* 试跑：用表单里的地址与选择器真抓一次，把「命中几本、前几本叫什么」摊开。
     选择器写错最难受的是「保存成功、书肆里却空空如也」，这里一次就能看出断在哪一步。 */
  async function dryRunSource() {
    let cfg;
    try { cfg = sourceCodeFromForm().cfg; } catch (e) { toast(e.message); return; }
    const box = $('#sfDry');
    const paint = (cls, html) => { if (box) { box.hidden = false; box.className = 'sf-dry ' + cls; box.innerHTML = html; } };
    if (!cfg.listUrl) { toast('先填「书单页地址」再试跑'); return; }
    if (/^file:/i.test(cfg.listUrl)) { paint('bad', '本地文件地址（file://）浏览器抓不到，换一个 http(s) 网址。'); return; }
    paint('', '正在取回书单页…');
    const t0 = (window.performance && performance.now()) || Date.now();
    try {
      const html = await MJ.sourceKit.fetchText(cfg.listUrl, null, 15000);
      const list = await MJ.sourceKit.makeSource(cfg).metas();
      const ms = Math.round(((window.performance && performance.now()) || Date.now()) - t0);
      if (!list.length) {
        paint('bad', '取回 ' + html.length + ' 字，但<b>一本都没匹配上</b>（' + ms + 'ms）。'
          + '<br>· 先确认「书单条目选择器」在页面上真能选到东西，写宽一点试（如 a 或 li）'
          + '<br>· 链接选择器一般写 a@href，留空取不到书链');
        return;
      }
      const rows = list.slice(0, 5).map((b) =>
        `<li>${esc(b.title)}<em>${esc(b.url || '')}</em></li>`).join('');
      paint('ok', '取回 ' + html.length + ' 字 · 命中 <b>' + list.length + '</b> 本 · ' + ms + 'ms'
        + '<ol class="sf-dry-list">' + rows + '</ol>'
        + (list.length > 5 ? '<div class="sf-dry-more">只列前 5 本</div>' : ''));
    } catch (e) {
      paint('bad', '取不回来：' + esc(shortErr(e))
        + '<br>常见原因：目标站不允许跨域（可在墨斋配本地代理）、地址写错、或页面需要登录。');
    }
  }
  function renderCoverEditor() {
    const cd = ui.coverDraft; if (!cd) return;
    const b = getBook(cd.id); if (!b) return;
    const d = cd.draft;
    let root = $('#coverModal');
    if (!root) {
      root = document.createElement('div');
      root.id = 'coverModal';
      document.body.appendChild(root);
    }
    root.innerHTML = `<div class="modal-backdrop" data-action="cover-close"></div>
      <div class="cover-editor">
        <div class="ce-head"><h3>更换封面 · ${esc(b.title)}</h3>
          <button class="icon-btn" data-action="cover-close" title="关闭">${icon('close')}</button></div>
        <div class="ce-body">
          <div class="ce-preview" id="cePreview">${coverHtml(b, d)}</div>
          <div class="ce-options">
            <div class="ce-label">上传自己的图</div>
            <button class="btn btn-ghost btn-sm" data-action="cover-upload">${icon('plus', 'ic-sm')} 选择图片（JPG / PNG / WebP）</button>
            <div class="ce-hint">会按比例裁成封面并压缩，只保存在这台设备的浏览器里，不会上传。选了纹样或配色会切回水墨封面。</div>
            <div class="ce-label" style="margin-top:18px">或挑一种水墨纹样</div>
            <div class="ce-motifs">${COVER_MOTIFS.map(([k, l]) =>
              `<button class="ce-chip ${!d.image && d.motif === k ? 'active' : ''}" data-action="cover-motif" data-val="${k}">${l}</button>`).join('')}</div>
            <div class="ce-label">配色</div>
            <div class="ce-colors">${COVER_PALETTES.map(([c1, c2, l]) =>
              `<button class="ce-color ${!d.image && d.color === c1 ? 'active' : ''}" title="${l}" data-action="cover-color" data-val="${c1}" data-val2="${c2}" style="background:linear-gradient(135deg,${c1},${c2})"></button>`).join('')}</div>
            <label class="ce-check"><input type="checkbox" data-action="cover-toggle-text" ${d.hideText ? '' : 'checked'}> 封面上显示卷名与印章</label>
          </div>
        </div>
        <div class="ce-foot">
          <button class="btn btn-ghost btn-sm" data-action="cover-reset">恢复默认</button>
          <div style="flex:1"></div>
          <button class="btn btn-ghost btn-sm" data-action="cover-close">取消</button>
          <button class="btn btn-primary btn-sm" data-action="cover-save">保存封面</button>
        </div>
      </div>`;
  }
  /* ---------- 藏卷整理：批量操作面板 ---------- */
  /* 长按藏卷卡片：自己决定进详情页，还是取消 / 做点别的 */
  function closeShelfMenu() {
    const m = $('#shelfMenu'); if (m) m.remove();
  }
  function openShelfMenu(id) {
    const b = getBook(id); if (!b) return;
    let root = $('#shelfMenu');
    if (!root) { root = document.createElement('div'); root.id = 'shelfMenu'; document.body.appendChild(root); }
    const pinned = state.pinned.includes(id);
    root.innerHTML = `<div class="modal-backdrop" data-action="close-shelf-menu"></div>
      <div class="action-sheet shelf-menu-sheet">
        <div class="as-head"><b>《${esc(b.title)}》</b>
          <button class="icon-btn" data-action="close-shelf-menu" title="关闭">${icon('close')}</button></div>
        <div class="as-body">
          <button class="as-row primary" data-action="shelf-menu-detail" data-id="${id}">${icon('book', 'ic-sm')}<span>展卷细看</span>${icon('right', 'ic-sm')}</button>
          <div class="as-label">还可以</div>
          <div class="as-grid three">
            <button class="as-item" data-action="shelf-menu-pin" data-id="${id}">${icon('star', 'ic-sm')}<span>${pinned ? '取消置顶' : '置顶到最前'}</span></button>
            <button class="as-item" data-action="shelf-menu-remove" data-id="${id}">${icon('trash', 'ic-sm')}<span>移出藏卷</span></button>
            <button class="as-item" data-action="shelf-menu-manage" data-id="${id}">${icon('gridview', 'ic-sm')}<span>批量理卷</span></button>
          </div>
        </div>
        <div class="as-foot"><button class="btn btn-ghost btn-sm" data-action="close-shelf-menu">取消</button></div>
      </div>`;
  }
  function closeShelfActions() { const m = $('#shelfActions'); if (m) m.remove(); }
  function openShelfActions() {
    const ids = Array.from(ui.selected);
    if (!ids.length) { toast('先选几卷'); return; }
    const localIds = ids.filter((x) => (getBook(x) || {}).local);
    /* 导出正文不要求「本地卷」：在线卷只要读过、缓存里有章节，也能导出那几章 */
    const exportableIds = ids.filter((x) => {
      const b = getBook(x); if (!b) return false;
      if (b.local) return true;
      const rec = contentCache[x];
      return !!(rec && rec.chapters && rec.chapters.some(Boolean));
    });
    const allPinned = ids.every((x) => state.pinned.includes(x));
    let root = $('#shelfActions');
    if (!root) {
      root = document.createElement('div');
      root.id = 'shelfActions';
      document.body.appendChild(root);
    }
    root.innerHTML = `<div class="modal-backdrop" data-action="close-shelf-actions"></div>
      <div class="action-sheet">
        <div class="as-head"><b>批量操作 · 已选 ${ids.length} 卷</b>
          <button class="icon-btn" data-action="close-shelf-actions" title="关闭">${icon('close')}</button></div>
        <div class="as-body">
          <div class="as-label">藏卷</div>
          <div class="as-grid">
            <button class="as-item" data-action="bulk-pin" data-val="${allPinned ? 'unpin' : 'pin'}">${icon('star', 'ic-sm')}<span>${allPinned ? '取消置顶' : '置顶到最前'}</span></button>
            <button class="as-item" data-action="batch-remove">${icon('book', 'ic-sm')}<span>移出藏卷</span></button>
          </div>
          <div class="as-label">读墨状态</div>
          <div class="as-grid">
            ${[['want', '想读'], ['reading', '在读'], ['done', '已读'], ['', '清除标记']].map(([k, l]) =>
              `<button class="as-item" data-action="bulk-tag" data-val="${k}">${icon(k ? 'check' : 'close', 'ic-sm')}<span>${l}</span></button>`).join('')}
          </div>
          <button class="as-row" data-action="bulk-reset-progress">${icon('clock', 'ic-sm')}<span>重置这几卷的读墨进度</span>${icon('right', 'ic-sm')}</button>
          <div class="as-label">批量换封面（切回水墨风格）</div>
          <div class="ce-motifs">${COVER_MOTIFS.map(([k, l]) =>
            `<button class="ce-chip" data-action="bulk-cover-motif" data-val="${k}">${l}</button>`).join('')}</div>
          <div class="ce-colors">${COVER_PALETTES.map(([c1, c2, l]) =>
            `<button class="ce-color" title="${l}" data-action="bulk-cover-color" data-val="${c1}" data-val2="${c2}" style="background:linear-gradient(135deg,${c1},${c2})"></button>`).join('')}</div>
          <div class="as-label">导出</div>
          <div class="as-grid">
            <button class="as-item" data-action="bulk-copy-list">${icon('list', 'ic-sm')}<span>复制卷单</span></button>
            <button class="as-item" data-action="bulk-export-list">${icon('brush', 'ic-sm')}<span>下载卷单</span></button>
            <button class="as-item" data-action="bulk-export-books" ${exportableIds.length ? '' : 'disabled'}>${icon('book', 'ic-sm')}<span>导出正文 (${exportableIds.length})</span></button>
          </div>
          ${localIds.length ? `<button class="as-row danger" data-action="batch-delete">${icon('trash', 'ic-sm')}<span>彻底删除这 ${localIds.length} 卷本地卷</span>${icon('right', 'ic-sm')}</button>` : ''}
        </div>
        <div class="as-foot"><button class="btn btn-ghost btn-sm" data-action="close-shelf-actions">完成</button></div>
      </div>`;
  }
  function shelfListText(ids) {
    const lines = ['墨卷 · 卷单', '导出时间：' + new Date().toLocaleString('zh-CN'), '共 ' + ids.length + ' 卷', ''];
    ids.forEach((id, i) => {
      const b = getBook(id); if (!b) return;
      const p = state.progress[id] || {};
      const bp = bookPct(b);
      const t = state.bookTags[id] ? TAG_LABEL[state.bookTags[id]] : '';
      lines.push((i + 1) + '. 《' + b.title + '》 ' + b.author);
      lines.push('   ' + b.category + ' · ' + b.status + ' · ' + b.words +
        (bp > 0 ? ' · 已读 ' + Math.max(1, Math.round(bp * 100)) + '%（第' + (p.ch || 1) + '章）' : '') +
        (t ? ' · ' + t : '') + (state.pinned.includes(id) ? ' · 置顶' : ''));
    });
    return lines.join('\n');
  }
  /* parts 可以是字符串，也可以是「片段数组」：备份文件动辄几 MB，
     '\ufeff' + text 会先把整份 JSON 原样复制一遍再交给 Blob（峰值翻倍），
     改成把 BOM 和正文当成两个片段，浏览器拼 Blob 时不必在 JS 堆里再落一份。 */
  function downloadText(name, parts) {
    try {
      const list = Array.isArray(parts) ? parts : ['\ufeff' + parts];
      const url = URL.createObjectURL(new Blob(list, { type: 'text/plain;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
      return true;
    } catch (e) { return false; }
  }
  function downloadBlob(name, blob) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
      return true;
    } catch (e) { return false; }
  }
  /* ---------- 完整备份 / 恢复（含本地卷正文） ---------- */
  const BACKUP_APP = 'mojuan', BACKUP_VER = 2;
  /* state 之外还有几个独立键：自定义书源（用户手写的代码）、停用的官方源、
     在线音色（含各家 API key）。这些丢了没法重建，必须一起进备份，
     恢复时回写、重置时清掉。目录缓存属于可重建缓存，不进备份但重置会清。 */
  const EXTRA_KEYS = ['mojuan.sources.custom', 'mojuan.sources.off', 'mojuan.voice.v1'];
  /* v224：恢复回执点名用，键名不直接摆给用户看 */
  const EXTRA_LABEL = {
    'mojuan.sources.custom': '自定义书源代码',
    'mojuan.sources.off': '停用的官方源名单',
    'mojuan.voice.v1': '在线音色配置（可能含密钥）'
  };
  function extraLabel(k) { return EXTRA_LABEL[k] || k; }
  /* 恢复完成不等于「都存稳了」：正文可能退回本机存储、主名册 / 封面可能写不下、
     独立配置可能单项失败。逐项从这一趟真实的落盘结果现算，只在真出事时摆。 */
  function landingProblems(l) {
    if (!l) return [];
    const out = [];
    if (!l.mainOK) out.push(l.mainLocked
      ? '<div><b>名册没能存下</b>：本机有读坏的数据还没留底，墨卷暂时不写回原处。先按「本机数据读不出来」那张回执下载原始内容收好，再恢复一次。</div>'
      : '<div><b>名册没能存下</b>：本机空间不足。这会儿页面里看到的是备份那套书架，点「完成」重载后可能仍是原来的数据；别当成已经换好，先清出空间再恢复一次。</div>');
    if (!l.coverOK) out.push(l.coverLocked
      ? '<div><b>封面图没能长期保存</b>：本机有读坏的封面数据还没留底，墨卷暂时不写回；进度、笔记与设置不受影响。</div>'
      : '<div><b>封面图没能长期保存</b>：本机空间不足，重载后可能退回旧封面；进度、笔记与设置已存下。</div>');
    if (l.content === 'ls') out.push('<div><b>正文只落在本机存储</b>：浏览器正文库打不开，这次退回只有几 MB 的本机存储。现在能读，但空间一满就存不下别的卷。</div>');
    if (l.extrasFailed && l.extrasFailed.length) out.push('<div><b>有 ' + l.extrasFailed.length
      + ' 项独立配置没带回</b>：' + esc(l.extrasFailed.map(extraLabel).join('、'))
      + ' 还留着这台设备原来的值；主体与正文已存下，可以再去墨斋手动设置。</div>');
    return out;
  }
  /* 收集正文时把「哪一步没读到」一起带回来：以前 IDB 打不开、事务出错、
     坏记录被跳过都静默吞掉，用户拿到一份悄悄少了正文的备份也毫无察觉。 */
  function collectContents() {
    return new Promise((res) => {
      const out = {}, broken = [];
      let storageOK = true;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(LS_PREFIX) === 0 && !brokenCopyKey(k)) {
            const id = k.slice(LS_PREFIX.length);
            try {
              const v = JSON.parse(localStorage.getItem(k));
              if (v != null) out[id] = v; else broken.push(id);
            } catch (e) { broken.push(id); }
          }
        }
      } catch (e) { storageOK = false; }
      let settled = false;
      const finish = (dbOK) => {
        if (settled) return;
        settled = true;
        res({ contents: out, broken, storageOK, dbOK });
      };
      try {
        openDB().then((db) => {
          let tx;
          try { tx = db.transaction('books', 'readonly'); }
          catch (e) { try { db.close(); } catch (_) {} finish(false); return; }
          const close = () => { try { db.close(); } catch (e) {} };
          const req = tx.objectStore('books').openCursor();
          req.onsuccess = (ev) => {
            const c = ev.target.result;
            if (c) { if (c.value != null) out[String(c.key)] = c.value; c.continue(); }
          };
          tx.oncomplete = () => { close(); finish(true); };
          /* abort 必须单独收口：只写 onerror 时，部分浏览器 abort 不触发 error，
             Promise 会永远 pending，导出就卡在「正在整理备份…」。 */
          tx.onerror = () => { close(); finish(false); };
          tx.onabort = () => { close(); finish(false); };
        }).catch(() => finish(false));
      } catch (e) { finish(false); }
    });
  }
  /* 备份分段序列化：本地下载与 WebDAV 上传共用，避免两处逻辑分叉。
     一份含 20 卷正文的备份可能几十 MB，整份 stringify 峰值 2–3 倍会爆手机，
     所以按「小字段 + 逐卷正文」交给 Blob 原生拼接，堆里只留单卷字符串。 */
  async function buildBackupParts() {
    const { contents, broken, storageOK, dbOK } = await collectContents();
    const extras = {};
    let extrasOK = true;
    /* v222：读坏时另存的 .broken 留底也随备份带走；只写进文件，恢复不回写原键。
       v221 的回执已经这么说了，这里才真正接上。 */
    const brokenCopies = {};
    bootBroken.forEach((x) => {
      if (!x.kept) return;
      try {
        const k = x.key + '.broken';
        const v = localStorage.getItem(k);
        if (v != null) brokenCopies[k] = v;
      } catch (e) { extrasOK = false; }
    });
    EXTRA_KEYS.forEach((k) => {
      try { const v = localStorage.getItem(k); if (v != null) extras[k] = v; }
      catch (e) { extrasOK = false; }
    });
    const parts = ['\ufeff', '{"app":', JSON.stringify(BACKUP_APP),
      ',"version":', String(BACKUP_VER),
      ',"exportedAt":', JSON.stringify(new Date().toISOString()),
      ',"state":', new Blob([JSON.stringify(state)]),
      ',"contents":{'];
    const keys = Object.keys(contents);
    let first = true;
    keys.forEach((k) => {
      const sep = first ? '' : ','; first = false;
      parts.push(new Blob([sep, JSON.stringify(k), ':', JSON.stringify(contents[k])]));
    });
    parts.push('},"extras":', JSON.stringify(extras));
    /* 正常导出一个数不多：只有真有留底时才往后拼这一段 */
    if (Object.keys(brokenCopies).length) {
      parts.push(',"brokenCopies":', JSON.stringify(brokenCopies));
    }
    parts.push('}');
    /* 自检报告与真正拼进文件的那份 contents / extras 同源：回执里报的卷数，
       就是下载下来的 JSON 里能数出来的卷数，不另估一套。 */
    const localIds = new Set((state.localBooks || []).map((b) => b && b.id).filter(Boolean));
    const missing = Array.from(localIds).filter((id) => !(String(id) in contents));
    const secretBits = [];
    if ((state.webdav || {}).pass) secretBits.push('WebDAV 密码');
    try {
      const voice = extras['mojuan.voice.v1'];
      if (voice && /"key"\s*:/i.test(voice)) secretBits.push('在线音色的 API key');
    } catch (e) { /* 配置读不出来时不猜 */ }
    const report = {
      n: keys.length, extrasN: Object.keys(extras).length,
      brokenCopiesN: Object.keys(brokenCopies).length,
      expected: localIds.size, missing: missing.length, broken: broken.length,
      storageOK, dbOK, extrasOK,
      complete: storageOK && dbOK && extrasOK && broken.length === 0,
      secretBits
    };
    return { parts, n: keys.length, extrasN: report.extrasN, report };
  }
  function backupFileName() {
    const d = new Date();
    return '墨卷备份-' + today() + '-' + String(d.getHours()).padStart(2, '0')
      + String(d.getMinutes()).padStart(2, '0') + '.json';
  }
  /* ---------- 导出备份：把「这份文件里装了什么」当场交代清楚 ----------
     恢复那头已有对账单，可导出这头一直只有一句「含 N 卷本地卷正文」：
     IDB 打不开、事务失败、坏记录被跳过都静默吞掉，用户拿到一份悄悄少了
     正文的备份也毫无察觉，等到换机才发现。回执与拼进文件的 contents 同源。 */
  function backupExportRows(report) {
    const s = state, rows = [];
    const keys = (o) => Object.keys(o || {}).length;
    const items = (o) => Object.keys(o || {}).reduce((sum, k) => sum + (Array.isArray(o[k]) ? o[k].length : 0), 0);
    const add = (group, label, n, tone) => { if (n > 0) rows.push({ group, label, n, tone: tone || '' }); };
    add('卷与进度', '藏卷', (s.shelf || []).length);
    add('卷与进度', '本地卷', (s.localBooks || []).length);
    add('卷与进度', '本地卷正文', report.n);
    add('卷与进度', '读墨进度', keys(s.progress));
    add('卷与进度', '听书位置', keys(s.listenPos));
    add('卷与进度', '读完标记', keys(s.finished));
    add('笔记与卷签', '卷签', items(s.bookmarks));
    add('笔记与卷签', '划线批注', items(s.annotations));
    add('笔记与卷签', '整卷备注', keys(s.bookNotes));
    add('笔记与卷签', '封面图', keys(s.covers));
    add('笔记与卷签', '书单与订阅', (s.lists || []).length + (s.subscriptions || []).length);
    add('读墨与听墨的账', '读墨按日账', keys(s.readLog), 'cinnabar');
    add('读墨与听墨的账', '听墨按日账', keys(s.listenLog), 'jade');
    add('读墨与听墨的账', '按卷听时', keys(s.listenBooks), 'jade');
    add('读墨与听墨的账', '听墨按卷按日账', listenBookDayEntries(s), 'jade');
    add('读墨与听墨的账', '翻章记录', (s.readEvents || []).length);
    add('读墨与听墨的账', '连卷听记', (s.listenRuns || []).length, 'jade');
    add('读墨与听墨的账', '开卷打卡', ((s.checkin || {}).hist || []).length);
    return rows;
  }
  function paintBackupExport() {
    const r = ui.backupExport, root = $('#backupExport');
    if (!r || !root) return;
    const { name, report, target } = r;
    const d = new Date();
    const when = d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 '
      + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    let dest = '文件名 <b>' + esc(name) + '</b>';
    if (target === 'webdav') {
      let tail = 'WebDAV';
      try {
        const u = new URL(name, location.href);
        tail = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || 'WebDAV');
      } catch (e) { /* 相对 / 非法 URL 就只说 WebDAV */ }
      dest = '已上传到 WebDAV · <b>' + esc(tail) + '</b>';
    }
    const problems = [];
    if (!report.storageOK) problems.push('本机存储读不出来，部分正文可能没带上');
    if (!report.dbOK) problems.push('浏览器正文库没读出来（打开或读取事务失败）');
    if (!report.extrasOK) problems.push('自定义书源 / 在线音色配置没读全');
    if (report.broken) problems.push(report.broken + ' 卷正文记录坏了，已跳过');
    const stateBox = report.complete
      ? `<div class="bk-ok"><b>这份备份是完整的</b>：本机存储与正文库都读通了，${report.n} 卷正文全部带上。`
        + (report.missing ? '另有 ' + report.missing + ' 卷本地卷本来就没有正文（空卷），不算遗漏。' : '') + '</div>'
      : `<div class="bk-warn"><b>这份备份不完整</b>：${esc(problems.join('；'))}。别拿它换机，先修好存储再导出一次。</div>`;
    const privacy = (report.secretBits && report.secretBits.length)
      ? `<div class="bk-priv">这份备份里含<b>${esc(report.secretBits.join('、'))}</b>，别随手发给别人；放网盘前先想清楚。</div>` : '';
    root.innerHTML = `<div class="sh-backdrop" data-action="backup-export-done"></div>
      <div class="sh-card bk-card is-export" role="dialog" aria-modal="true" aria-label="导出备份回执">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>${target === 'webdav' ? '备份已上传' : '备份已导出'} · 回执</b><em>先看一眼</em></div>
          <button class="icon-btn" data-action="backup-export-done" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">${dest} · <b>${esc(when)}</b> 导出 · 藏卷 <b>${(state.shelf || []).length}</b> 卷 · 本地卷正文 <b>${report.n}</b> 卷 · 独立配置 <b>${report.extrasN}</b> 项</div>
          ${stateBox}
          <div class="bk-sum">这份文件里写了下面这些（浏览器若拦下下载，去下载记录里找这个名字）</div>
          <div class="bk-note">
            <div><b>只带本机有的</b>：目录缓存这类能重建的东西不进备份，恢复时会自动重算。</div>
            <div><b>核对同名文件</b>：文件名带导出日期与时刻，同一天导出几份也不会混。</div>
            ${report.brokenCopiesN ? `<div><b>另带走 ${report.brokenCopiesN} 份读坏留底</b>：只作为原文收在文件里，恢复时不会写回原键。</div>` : ''}
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          ${privacy}
          ${backupRowsHtml(backupExportRows(report), 'receipt', 'export')}
        </div>
        <div class="bk-acts"><button class="btn btn-primary" data-action="backup-export-done">完成</button></div>
      </div>`;
  }
  function showBackupExport(name, report, target) {
    let root = $('#backupExport');
    if (!root) { root = document.createElement('div'); root.id = 'backupExport'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.backupExport = { name, report, target };
    paintBackupExport();
    syncModalInert();
    const done = root.querySelector('.bk-acts [data-action="backup-export-done"]');
    if (done) done.focus({ preventScroll: true });
  }
  function closeBackupExport() {
    if (!ui.backupExport) return;
    ui.backupExport = null;
    const root = $('#backupExport');
    if (root) mjExitDo(root, 'mj-fade-out', () => root.remove());
  }
  /* ---------- 两份备份比对：只读，不写任何本机数据 ----------
     攒了几份备份时，到底恢复哪一份只能靠文件名猜。这里把两份备份里的藏卷、
     正文、笔记、账、配置与读坏留底按导出回执同一套口径数出来，只摆差别，
     不提供恢复按钮、不碰 localStorage / state；想恢复回墨斋走原来的入口。 */
  let backupCompare = null;
  const cKeys = (o) => Object.keys(o || {}).length;
  const cItems = (o) => Object.keys(o || {}).reduce((s, k) => s + (Array.isArray(o[k]) ? o[k].length : 0), 0);
  const CMP_FIELDS = [
    ['藏卷', (o, s) => (s.shelf || []).length],
    ['本地卷', (o, s) => (s.localBooks || []).length],
    ['本地卷正文', (o) => cKeys(o.contents)],
    ['读墨进度', (o, s) => cKeys(s.progress)],
    ['听书位置', (o, s) => cKeys(s.listenPos)],
    ['读完标记', (o, s) => cKeys(s.finished)],
    ['卷签', (o, s) => cItems(s.bookmarks)],
    ['划线批注', (o, s) => cItems(s.annotations)],
    ['整卷备注', (o, s) => cKeys(s.bookNotes)],
    ['封面图', (o, s) => cKeys(s.covers)],
    ['书单与订阅', (o, s) => (s.lists || []).length + (s.subscriptions || []).length],
    ['读墨按日账', (o, s) => cKeys(s.readLog)],
    ['听墨按日账', (o, s) => cKeys(s.listenLog)],
    ['按卷听时', (o, s) => cKeys(s.listenBooks)],
    ['听墨按卷按日账', (o, s) => listenBookDayEntries(s)],
    ['翻章记录', (o, s) => (s.readEvents || []).length],
    ['连卷听记', (o, s) => (s.listenRuns || []).length],
    ['开卷打卡', (o, s) => ((s.checkin || {}).hist || []).length],
    ['独立配置', (o) => cKeys(o.extras)],
    ['读坏原文留底', (o) => cKeys(o.brokenCopies)]
  ];
  function parseBackupForCompare(text, name, size) {
    let obj;
    try { obj = JSON.parse(String(text).replace(/^\uFEFF/, '')); }
    catch (e) { throw new Error('不是有效的备份 JSON'); }
    if (!obj || obj.app !== BACKUP_APP || !obj.state || typeof obj.state !== 'object') {
      throw new Error('这不是墨卷备份文件');
    }
    if (Number(obj.version) > BACKUP_VER) throw new Error('这份备份来自更新版本的墨卷，请先升级后再比对');
    const s = obj.state;
    const d = new Date(obj.exportedAt || '');
    const hasTime = !isNaN(d.getTime());
    const p2 = (n) => String(n).padStart(2, '0');
    const when = hasTime ? d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
      + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) : '未标导出时间';
    return {
      name: name || '未命名文件', size: size || 0, when, ms: hasTime ? d.getTime() : -1,
      stat: CMP_FIELDS.map(([label, fn]) => ({ label, n: Number(fn(obj, s)) || 0 }))
    };
  }
  function paintBackupCompare() {
    const root = $('#backupCompare');
    if (!root || !backupCompare) return;
    const a = backupCompare.a, b = backupCompare.b;
    const sizeText = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
    const statN = (x, label) => { const row = (x.stat || []).find((r) => r.label === label); return row ? row.n : 0; };
    const card = (tag, x) => `<div class="bk-group"><h4>${tag} · ${x ? esc(x.name) : '还没选'}</h4>`
      + (x ? `<div class="bk-meta">${esc(x.when)} · ${sizeText(x.size)} · 藏卷 <b>${statN(x, '藏卷')}</b> · 本地卷正文 <b>${statN(x, '本地卷正文')}</b> · 独立配置 <b>${statN(x, '独立配置')}</b></div>` : '')
      + '</div>';
    const rows = [];
    let aMore = 0, bMore = 0;
    if (a && b) {
      a.stat.forEach((row, i) => {
        const av = row.n, bv = b.stat[i].n;
        if (av === bv) return;
        if (av > bv) aMore++; else bMore++;
        rows.push(`<div class="bk-row"><span>${esc(row.label)}</span><b>甲 ${av} · 乙 ${bv}</b></div>`);
      });
    }
    let box = '';
    if (a && b) {
      const newer = a.ms < 0 || b.ms < 0 ? '有两份没标导出时间，按内容看：'
        : a.ms === b.ms ? '两份导出时间相同：'
          : (a.ms > b.ms ? '甲更新：按导出时间看，甲晚一些。' : '乙更新：按导出时间看，乙晚一些。');
      const same = rows.length === 0;
      const warn = same
        ? '<div><b>这两份逐项看一样</b>：卷数、正文、笔记、账与配置都数得出同样的数。</div>'
        : '<div><b>有 ' + rows.length + ' 项不一样</b>：甲多 ' + aMore + ' 项、乙多 ' + bMore + ' 项；下面只摆不一样的那几行。</div>';
      const bk = [];
      if (a.stat[a.stat.length - 1].n) bk.push('甲带 ' + a.stat[a.stat.length - 1].n + ' 份读坏原文留底');
      if (b.stat[b.stat.length - 1].n) bk.push('乙带 ' + b.stat[b.stat.length - 1].n + ' 份读坏原文留底');
      box = `<div class="bk-warn">${esc(newer)}${warn}${bk.length
        ? '<div>' + esc(bk.join('；')) + '：只是原文留底，恢复时不会写回原键。</div>' : ''}</div>`;
    } else {
      box = '<div class="bk-note"><div><b>只读，不改动</b>：这两份文件只在当前页面里比一比，不会写进本机，也不会替你恢复。</div>'
        + '<div><b>再看一眼</b>：' + (a || b ? '再选另一份就能看出差别。' : '依次选两份导出的 .json 备份。')
        + '想恢复哪一份，回墨斋点「从备份恢复」或「合并备份」。</div></div>';
    }
    root.innerHTML = `<div class="sh-backdrop" data-action="backup-compare-close"></div>
      <div class="sh-card bk-card is-compare" role="dialog" aria-modal="true" aria-label="比对两份备份">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>比对两份备份</b><em>只看差别</em></div>
          <button class="icon-btn" data-action="backup-compare-close" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          ${card('甲', a)}${card('乙', b)}
          ${box}
          ${a && b ? `<div class="bk-group"><h4>不一样的地方</h4><div class="bk-grid">${rows.join('') || '<div class="bk-empty">逐项都一样</div>'}</div></div>`
            + '<div class="bk-note"><div><b>只比对，不改动</b>：想恢复哪一份，回墨斋点「从备份恢复」或「合并备份」；清单按两份文件里的真实字段数出来，不另估一套。</div></div>' : ''}
        </div>
        <div class="bk-acts">
          <button class="btn btn-ghost" data-action="compare-pick-a">${a ? '换掉甲' : '选第一份'}</button>
          <button class="btn btn-ghost" data-action="compare-pick-b">${b ? '换掉乙' : '选第二份'}</button>
          <button class="btn btn-primary" data-action="backup-compare-close">知道了</button>
        </div>
      </div>`;
  }
  function showBackupCompare() {
    let root = $('#backupCompare');
    if (!root) { root = document.createElement('div'); root.id = 'backupCompare'; document.body.appendChild(root); }
    mjExitCancel(root);
    backupCompare = { a: null, b: null };
    paintBackupCompare();
    syncModalInert();
    const first = root.querySelector('.bk-acts [data-action="compare-pick-a"]');
    if (first) first.focus({ preventScroll: true });
  }
  function closeBackupCompare() {
    if (!backupCompare) return;
    backupCompare = null;
    const root = $('#backupCompare');
    if (root) mjExitDo(root, 'mj-fade-out', () => root.remove());
  }
  function pickBackupCompare(which) {
    const inp = $('#backupFileInput');
    if (inp) { inp.dataset.mode = 'compare-' + which; inp.click(); }
  }
  function readBackupCompare(which, f) {
    if (!backupCompare || !f) return;
    const fr = new FileReader();
    fr.onload = () => {
      if (!backupCompare) return;
      try {
        backupCompare[which] = parseBackupForCompare(fr.result, f.name, f.size);
        paintBackupCompare();
      } catch (e) {
        toast('这份没能拿来比对：' + ((e && e.message) || '格式不对'));
      }
    };
    fr.onerror = () => toast('备份文件读取失败');
    fr.readAsText(f, 'utf-8');
  }
  async function exportBackup() {
    toast('正在整理备份…');
    try {
      const { parts, report } = await buildBackupParts();
      const name = backupFileName();
      if (!downloadText(name, parts)) { toast('导出失败，请检查浏览器下载权限'); return; }
      showBackupExport(name, report, 'download');
    } catch (e) {
      toast('导出失败：' + ((e && e.message) || '备份内容无法整理'));
    }
  }
  /* A9 WebDAV：纯前端 fetch PUT/GET，要求目标服务允许跨域（CORS）。
     不是所有 WebDAV 服务都给跨域头，失败会明确提示，不静默。 */
  function webdavAuth() {
    const w = state.webdav || {};
    if (!w.user) return {};
    try { return { Authorization: 'Basic ' + btoa(unescape(encodeURIComponent(w.user + ':' + (w.pass || '')))) }; }
    catch (e) { return {}; }
  }
  async function webdavUpload() {
    const w = state.webdav || {};
    if (!w.url) { toast('先填 WebDAV 地址'); return; }
    try {
      toast('正在整理备份…');
      const { parts, report } = await buildBackupParts();
      const res = await fetch(w.url, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, webdavAuth()), body: new Blob(parts, { type: 'application/json' }) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      /* 表单和回执别叠两层：上传成功后先收掉 WebDAV 配置浮层 */
      if ($('#wdUrl')) closeSourceEditor();
      showBackupExport(w.url, report, 'webdav');
    } catch (e) {
      toast('上传失败：' + ((e && e.message) || '网络或跨域受限') + '（需服务允许 CORS）');
    }
  }
  async function webdavDownload(mode) {
    const w = state.webdav || {};
    if (!w.url) { toast('先填 WebDAV 地址'); return; }
    try {
      const res = await fetch(w.url, { method: 'GET', headers: webdavAuth() });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      /* 拿到备份先收掉配置表单：恢复那边会摆对账浮层，两层叠着看不清也关不干净
         （上传成功那条路 v214 已经收了，下载这头补齐） */
      if ($('#wdUrl')) closeSourceEditor();
      await restoreBackup(text, mode);
    } catch (e) {
      toast('下载失败：' + ((e && e.message) || '网络或跨域受限') + '（需服务允许 CORS）');
    }
  }
  function openWebdavForm() {
    const w = state.webdav || {};
    let root = $('#sourceModal');
    if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
    root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
      <div class="cover-editor mini-modal"><div class="ce-head"><h3>WebDAV 备份</h3>
        <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
      <div class="mm-body">
        <label>完整文件 URL<input id="wdUrl" value="${esc(w.url || '')}" placeholder="https://dav.example.com/mojuan/backup.json"></label>
        <label>账号（可选）<input id="wdUser" value="${esc(w.user || '')}" autocomplete="off"></label>
        <label>密码（可选）<input id="wdPass" type="password" value="${esc(w.pass || '')}" autocomplete="off"></label>
        <p class="mm-hint">账号密码只存本机浏览器，请勿在公用设备使用。目标服务需允许跨域访问，否则会失败；这不是墨卷能绕过的限制。</p>
        <div class="bk-warn" id="wdWarn" hidden></div>
      </div>
      <div class="ce-foot"><div></div>
        <button class="btn btn-ghost" data-action="wd-download">覆盖恢复</button>
        <button class="btn btn-ghost" data-action="wd-merge" title="只补上本机没有的卷与更新的进度">合并</button>
        <button class="btn btn-primary" data-action="wd-save">保存并上传</button></div></div>`;
    a11ySweep(root);
  }
  function webdavFields() {
    return {
      url: (($('#wdUrl') || {}).value || '').trim(),
      user: (($('#wdUser') || {}).value || '').trim(),
      pass: ($('#wdPass') || {}).value || ''
    };
  }
  function webdavWarn(html) {
    const box = $('#wdWarn');
    if (!box) return;
    if (html) { box.innerHTML = html; box.hidden = false; }
    else { box.textContent = ''; box.hidden = true; }
  }
  /* 三条 WebDAV 入口先落盘配置再发请求：主名册没写进去时配置根本没记住，
     这时既不上传也不恢复，内存回滚但表单原样留着，让人改完或留底后再试。 */
  function webdavCommit() {
    const before = Object.assign({}, state.webdav || {});
    state.webdav = webdavFields();
    const d = saveDetailed();
    if (d.mainOK) { webdavWarn(''); return true; }
    state.webdav = before;
    const text = d.mainLocked
      ? '<b>读坏的本机数据还没留底</b>：WebDAV 地址、账号和密码没能存下，这次没有上传或恢复；先在回执里点「下载原始内容」收好，再重试。'
      : '<b>本机空间不足</b>：WebDAV 地址、账号和密码没能存下，这次没有上传或恢复；可到「墨斋 · 卷档管理」导出备份并清理封面图，再重试。';
    webdavWarn(text);
    toast(d.mainLocked ? 'WebDAV 配置没能存下：读坏的本机数据还没留底'
      : 'WebDAV 配置没能存下：本机空间不足');
    return false;
  }

  /* ---------- 合并恢复：只补不删 ----------
   * 覆盖式恢复在多设备上很危险：手机导一份、电脑再导一份，后导的把先导的抹掉。
   * 合并模式一律「并集 + 按时间取新」，冲突时本地优先；设置 / 书源 / 音色这类
   * 跟设备绑定的东西一个都不动，免得在 A 机填好的代理被 B 机的空值冲掉。 */
  function mergeBackupState(cur, inc) {
    const out = normalizeState(JSON.parse(JSON.stringify(cur || {})));
    const haveIds = new Set((out.localBooks || []).map((b) => b && b.id).filter(Boolean));

    /* 藏卷：本地顺序不动，备份里多出来的追加在后面 */
    (inc.shelf || []).forEach((id) => { if (id && out.shelf.indexOf(id) < 0) out.shelf.push(id); });

    /* 进度：updated 更新的那份算数 */
    Object.keys(inc.progress || {}).forEach((id) => {
      const a = out.progress[id], b = inc.progress[id];
      if (!b) return;
      if (!a) { out.progress[id] = b; return; }
      if ((Number(b.updated) || 0) > (Number(a.updated) || 0)) out.progress[id] = b;
    });
    if (!out.lastRead && inc.lastRead) out.lastRead = inc.lastRead;

    /* 本地卷：按 id 并集；正文只写新增的那些（见 restoreBackup 的 payload） */
    (inc.localBooks || []).forEach((b) => {
      if (b && b.id && !haveIds.has(b.id)) { out.localBooks.push(b); haveIds.add(b.id); }
    });

    /* 封面：本地没有才补，已有的不动（本地可能是刚换过的） */
    Object.keys(inc.covers || {}).forEach((id) => { if (!out.covers[id] && inc.covers[id]) out.covers[id] = inc.covers[id]; });

    /* 卷签 / 批注：按内容去重后并集，再按章序排好 */
    const bmKey = (m) => [m.ch, m.page || 0, m.title || ''].join('|');
    const anKey = (a) => [a.ch, a.pi || 0, a.text || ''].join('|');
    [['bookmarks', bmKey], ['annotations', anKey]].forEach(([k, keyOf]) => {
      Object.keys(inc[k] || {}).forEach((bid) => {
        const mine = out[k][bid] || (out[k][bid] = []);
        const seen = new Set(mine.map(keyOf));
        (inc[k][bid] || []).forEach((item) => {
          if (!item) return;
          const kk = keyOf(item);
          if (seen.has(kk)) return;
          seen.add(kk); mine.push(item);
        });
        mine.sort((x, y) => ((Number(x.ch) || 1) - (Number(y.ch) || 1))
          || ((Number(x.pi != null ? x.pi : x.page) || 0) - (Number(y.pi != null ? y.pi : y.page) || 0)));
      });
    });

    /* 整卷备注：本地空着就用备份的；两边都写过就各留一段，别让谁的被静默吃掉 */
    Object.keys(inc.bookNotes || {}).forEach((bid) => {
      const a = String(out.bookNotes[bid] || '').trim();
      const b = String(inc.bookNotes[bid] || '').trim();
      if (!a) { if (b) out.bookNotes[bid] = b; return; }
      if (b && a !== b && a.indexOf(b) < 0) {
        out.bookNotes[bid] = (a + '\n\n—— 来自另一台设备的备注 ——\n' + b).slice(0, 4000);
      }
    });

    /* 标签 / 置顶：并集，本地优先 */
    Object.keys(inc.bookTags || {}).forEach((id) => { if (!out.bookTags[id]) out.bookTags[id] = inc.bookTags[id]; });
    (inc.pinned || []).forEach((id) => { if (id && out.pinned.indexOf(id) < 0) out.pinned.push(id); });

    /* 读完的标记：两边都记着时取更早的那次——第一次读完的时间才是真的，
       另一台设备上再点一次「合卷」不该把它往后推 */
    Object.keys(inc.finished || {}).forEach((id) => {
      const a = out.finished[id], b = inc.finished[id];
      if (!b) return;
      if (!a) { out.finished[id] = b; return; }
      if ((Number(b.at) || 0) < (Number(a.at) || 0)) out.finished[id] = b;
    });

    /* 阅读统计：时长取较大者 —— 相加会把「同一份备份合并两次」算成双倍。
       每日时长按天取大，事件流按 时间+书+章 去重后留最近 500 条。 */
    out.seconds = Math.max(Number(out.seconds) || 0, Number(inc.seconds) || 0);
    Object.keys(inc.readLog || {}).forEach((d) => {
      out.readLog[d] = Math.max(Number(out.readLog[d]) || 0, Number(inc.readLog[d]) || 0);
    });
    /* 听墨同样按天取大，不相加 */
    out.listenSeconds = Math.max(Number(out.listenSeconds) || 0, Number(inc.listenSeconds) || 0);
    out.listenLog = out.listenLog || {};
    Object.keys(inc.listenLog || {}).forEach((d) => {
      out.listenLog[d] = Math.max(Number(out.listenLog[d]) || 0, Number(inc.listenLog[d]) || 0);
    });
    /* 按卷那笔账也是取大：两台设备听同一卷，各家记各家的秒数，
       相加会把同一段时间算两遍 */
    out.listenBooks = out.listenBooks || {};
    Object.keys(inc.listenBooks || {}).forEach((id) => {
      out.listenBooks[id] = Math.max(Number(out.listenBooks[id]) || 0, Number(inc.listenBooks[id]) || 0);
    });
    /* 按日 × 按卷那笔账同样逐日逐卷取大：两边同一天听同一卷，不相加 */
    out.listenBookDays = out.listenBookDays || {};
    Object.keys(inc.listenBookDays || {}).forEach((d) => {
      const im = inc.listenBookDays[d];
      if (!im || typeof im !== 'object') return;
      const om = out.listenBookDays[d] || (out.listenBookDays[d] = {});
      Object.keys(im).forEach((id) => {
        om[id] = Math.max(Number(om[id]) || 0, Number(im[id]) || 0);
      });
    });
    if (Array.isArray(inc.readEvents) && inc.readEvents.length) {
      const seen = new Set((out.readEvents || []).filter(Boolean).map(readEventKey));
      (inc.readEvents || []).forEach((e) => {
        if (!e) return;
        const k = readEventKey(e);
        if (seen.has(k)) return;
        seen.add(k); out.readEvents.push(e);
      });
      out.readEvents.sort((a, b) => (a.t || 0) - (b.t || 0));
      out.readEvents = out.readEvents.slice(-500);
    }

    /* 连卷听记：按「时刻 + 卷名」去重并集，按归一时刻倒序留最近 20 程。
       过去合并整段漏掉这一笔账，换机并来的连卷程在墨斋里一程都不见。 */
    out.listenRuns = Array.isArray(out.listenRuns) ? out.listenRuns : [];
    const runSeen = new Set(out.listenRuns.map(runKey));
    (Array.isArray(inc.listenRuns) ? inc.listenRuns : []).forEach((r) => {
      if (!r || typeof r !== 'object' || !Array.isArray(r.names) || r.names.length < 2) return;
      const k = runKey(r);
      if (runSeen.has(k)) return;
      runSeen.add(k); out.listenRuns.push(r);
    });
    out.listenRuns.sort((a, b) => runDateOf(b) - runDateOf(a));
    out.listenRuns = out.listenRuns.slice(0, 20);

    /* 打卡：日期并集，天数与连续天数取较大者 */
    const ck = inc.checkin || {};
    out.checkin.hist = Array.from(new Set([].concat(out.checkin.hist || [], ck.hist || []))).sort();
    out.checkin.days = Math.max(Number(out.checkin.days) || 0, Number(ck.days) || 0);
    out.checkin.streak = Math.max(Number(out.checkin.streak) || 0, Number(ck.streak) || 0);
    if (String(ck.last || '') > String(out.checkin.last || '')) out.checkin.last = ck.last;

    /* 寻卷关键词：并集，最近 8 条 */
    out.history = Array.from(new Set([].concat(inc.history || [], out.history || []))).slice(0, 8);

    /* 听书位置：取 updated 更新的 */
    Object.keys(inc.listenPos || {}).forEach((id) => {
      const a = out.listenPos[id], b = inc.listenPos[id];
      if (!a || (b && (Number(b.updated) || 0) > (Number(a.updated) || 0))) out.listenPos[id] = b;
    });

    /* 订阅源 / 书单：按 id、按名称并集 */
    const subIds = new Set((out.subscriptions || []).map((s) => s && s.id));
    (inc.subscriptions || []).forEach((s) => { if (s && s.id && !subIds.has(s.id)) { out.subscriptions.push(s); subIds.add(s.id); } });
    const listNames = new Set((out.lists || []).map((l) => l && l.name));
    (inc.lists || []).forEach((l) => { if (l && l.name && !listNames.has(l.name)) { out.lists.push(l); listNames.add(l.name); } });
    Object.keys(inc.subRead || {}).forEach((id) => { if (!out.subRead[id]) out.subRead[id] = inc.subRead[id]; });

    return out;
  }

  /* ---------- 合并备份：先对账，再落笔 ----------
     换机 / 多设备同步是这里最容易出事的一步：旧弹窗只有一句「只补上本机没有的卷」，
     用户既看不出选错没选错文件，合并完一句「正在重新载入」刷新掉，补了什么全无交代。
     这份对账单不另写一套估算：基线 base 与合并结果 merged 都出自同一条
     normalizeState → mergeBackupState 路径，逐项比出来的每一卷，就是等下真写进去的那一卷。 */
  function backupMergeDiff(base, merged, obj) {
    const A = base, B = merged;
    const rows = [];
    const add = (group, label, n, tone) => { if (n > 0) rows.push({ group, label, n, tone: tone || '' }); };
    const addedKeys = (x, y) => Object.keys(y || {}).filter((k) => !(k in (x || {}))).length;
    const changedKeys = (x, y) => Object.keys(y || {}).filter((k) =>
      JSON.stringify((x || {})[k]) !== JSON.stringify((y || {})[k])).length;
    const arrGrown = (x, y) => Math.max(0, (Array.isArray(y) ? y.length : 0) - (Array.isArray(x) ? x.length : 0));
    const itemCount = (o) => Object.keys(o || {}).reduce((s, k) =>
      s + (Array.isArray(o[k]) ? o[k].length : 0), 0);

    /* 正文按「备份里本机还没有的键」数，与下面 restoreBackup 组装 payload 同一口径 */
    const localIds = new Set((A.localBooks || []).map((b) => b && b.id).filter(Boolean));
    add('卷与正文', '补进藏卷', arrGrown(A.shelf, B.shelf));
    add('卷与正文', '补进本地卷正文', Object.keys(obj.contents || {}).filter((k) => !localIds.has(k)).length);

    add('读到哪儿', '更新读墨进度', changedKeys(A.progress, B.progress));
    add('读到哪儿', '更新听书位置', changedKeys(A.listenPos, B.listenPos));
    add('读到哪儿', '补上读完标记', changedKeys(A.finished, B.finished));

    add('笔记与卷签', '补进卷签', Math.max(0, itemCount(B.bookmarks) - itemCount(A.bookmarks)));
    add('笔记与卷签', '补进划线批注', Math.max(0, itemCount(B.annotations) - itemCount(A.annotations)));
    add('笔记与卷签', '补进整卷备注', changedKeys(A.bookNotes, B.bookNotes));
    add('笔记与卷签', '补进封面图', addedKeys(A.covers, B.covers));
    add('笔记与卷签', '补进卷签标签', addedKeys(A.bookTags, B.bookTags));
    add('笔记与卷签', '补进置顶', arrGrown(A.pinned, B.pinned));
    add('笔记与卷签', '补进书单', arrGrown(A.lists, B.lists));
    add('笔记与卷签', '补进订阅', arrGrown(A.subscriptions, B.subscriptions));

    /* 读红听青：这两笔账按天 / 按卷「取大」，变化即那天那卷的账更全了，不是时长翻倍 */
    add('读墨与听墨的账', '补上读墨按日账', changedKeys(A.readLog, B.readLog), 'cinnabar');
    add('读墨与听墨的账', '补上听墨按日账', changedKeys(A.listenLog, B.listenLog), 'jade');
    add('读墨与听墨的账', '补上按卷听时', changedKeys(A.listenBooks, B.listenBooks), 'jade');
    add('读墨与听墨的账', '补上听墨按卷按日账', changedKeys(A.listenBookDays, B.listenBookDays), 'jade');
    const evKeys = (arr) => new Set((Array.isArray(arr) ? arr : []).filter(Boolean).map(readEventKey));
    const aEv = evKeys(A.readEvents), bEv = evKeys(B.readEvents);
    add('读墨与听墨的账', '补上翻章记录', Array.from(bEv).filter((k) => !aEv.has(k)).length);
    add('读墨与听墨的账', '补上连卷听记', arrGrown(A.listenRuns, B.listenRuns), 'jade');
    add('读墨与听墨的账', '补上开卷打卡', arrGrown((A.checkin || {}).hist, (B.checkin || {}).hist));
    return rows;
  }
  /* ---------- 覆盖式恢复：先摆「会丢什么」，再落笔 ----------
     合并只补不删，覆盖却是把本机整份换掉，看漏一眼就再也找不回来。
     与合并那张单子同一条基线：两边都经 normalizeState，逐项比出来的
     就是覆盖后真正不再有的那些；不另写一套估算，也不把「换掉」说成「补上」。 */
  function backupOverwriteDiff(base, incoming, obj, extras) {
    const A = base, B = incoming, rows = [];
    const add = (group, label, n, tone, sign) => { if (n > 0) rows.push({ group, label, n, tone: tone || '', sign: sign || '' }); };
    const keys = (o) => Object.keys(o || {});
    const missing = (x, y) => keys(x).filter((k) => !(k in (y || {}))).length;
    const changed = (x, y) => keys(x).filter((k) => k in (y || {}) && JSON.stringify(x[k]) !== JSON.stringify(y[k])).length;
    const shrunk = (x, y) => Math.max(0, (Array.isArray(x) ? x.length : 0) - (Array.isArray(y) ? y.length : 0));
    const itemCount = (o) => keys(o).reduce((s, k) => s + (Array.isArray(o[k]) ? o[k].length : 0), 0);
    const lostItems = (x, y) => Math.max(0, itemCount(x) - itemCount(y));
    const contents = obj.contents || {};
    const localIds = new Set((A.localBooks || []).map((b) => b && b.id).filter(Boolean));
    const inShelf = new Set((B.shelf || []).map(String));
    const bRuns = new Set((B.listenRuns || []).map(runKey));
    const lose = (label, n, tone) => add('会丢在本机', label, n, tone || 'cinnabar', '−');
    const swap = (label, n, tone) => add('会一并换掉', label, n, tone || '', '⇄');

    lose('藏卷', (A.shelf || []).filter((id) => !inShelf.has(String(id))).length);
    /* 覆盖式会 prune 掉备份 contents 里没有的正文键，本机这几卷的正文就没了 */
    lose('本地卷正文', Array.from(localIds).filter((id) => !(String(id) in contents)).length);
    lose('读墨进度', missing(A.progress, B.progress));
    lose('听书位置', missing(A.listenPos, B.listenPos));
    lose('读完标记', missing(A.finished, B.finished));
    lose('卷签', lostItems(A.bookmarks, B.bookmarks));
    lose('划线批注', lostItems(A.annotations, B.annotations));
    lose('整卷备注', missing(A.bookNotes, B.bookNotes));
    lose('封面图', missing(A.covers, B.covers));
    lose('卷签标签', missing(A.bookTags, B.bookTags));
    lose('书单 · 订阅 · 置顶', shrunk(A.lists, B.lists) + shrunk(A.subscriptions, B.subscriptions) + shrunk(A.pinned, B.pinned));
    lose('读墨按日账', missing(A.readLog, B.readLog));
    lose('听墨按日账', missing(A.listenLog, B.listenLog), 'jade');
    lose('按卷听时', missing(A.listenBooks, B.listenBooks), 'jade');
    lose('听墨按卷按日账', missing(A.listenBookDays, B.listenBookDays), 'jade');
    lose('连卷听记', (A.listenRuns || []).filter((r) => !bRuns.has(runKey(r))).length, 'jade');
    /* 翻章按身份键、打卡按日期求真实差集：两边条数一样但内容不同，也可能整批换掉 */
    const aEv = new Set((A.readEvents || []).filter(Boolean).map(readEventKey));
    const bEv = new Set((B.readEvents || []).filter(Boolean).map(readEventKey));
    const aHist = new Set((A.checkin || {}).hist || []);
    const bHist = new Set((B.checkin || {}).hist || []);
    lose('翻章记录', Array.from(aEv).filter((k) => !bEv.has(k)).length);
    lose('开卷打卡', Array.from(aHist).filter((d) => !bHist.has(d)).length);

    /* 覆盖不取大、不相加：同一天两边都记过，直接按备份那份，可能比本机短 */
    swap('同名卷的读墨进度', changed(A.progress, B.progress));
    swap('重合那几天的读墨账', changed(A.readLog, B.readLog), 'cinnabar');
    swap('重合那几天的听墨账', changed(A.listenLog, B.listenLog), 'jade');
    swap('重合那几天的按卷听墨账', changed(A.listenBookDays, B.listenBookDays), 'jade');
    swap('累计读墨 / 听墨总账', ((Number(A.seconds) || 0) !== (Number(B.seconds) || 0)
      || (Number(A.listenSeconds) || 0) !== (Number(B.listenSeconds) || 0)) ? 1 : 0);
    swap('当前阅读设置', JSON.stringify(A.settings || {}) !== JSON.stringify(B.settings || {}) ? 1 : 0);
    swap('WebDAV 备份配置', JSON.stringify(A.webdav || {}) !== JSON.stringify(B.webdav || {}) ? 1 : 0);
    const ex = extras || {};
    [['mojuan.sources.custom', '自定义书源'], ['mojuan.sources.off', '停用的书源'], ['mojuan.voice.v1', '在线音色']].forEach((pair) => {
      let cur = null;
      try { cur = localStorage.getItem(pair[0]); } catch (e) {}
      swap(pair[1], ex[pair[0]] == null ? (cur == null ? 0 : 1) : (ex[pair[0]] === cur ? 0 : 1));
    });
    return rows;
  }
  function backupRowsHtml(rows, phase, mode) {
    const done = phase === 'receipt', merge = mode === 'merge';
    if (!rows.length) return `<div class="bk-empty">${merge
      ? '这份备份里没有本机还缺的内容，合并不会改动现有数据。'
      : mode === 'export' ? '这台设备还没有可写进备份的内容，导出的是一份空档。'
      : '本机现在的数据与这份备份一致，覆盖不会丢东西。'}</div>`;
    const groups = [];
    rows.forEach((r) => { if (groups.indexOf(r.group) < 0) groups.push(r.group); });
    return groups.map((g) => {
      const rs = rows.filter((r) => r.group === g);
      return `<div class="bk-group"><h4>${esc(g)}</h4><div class="bk-grid">${rs.map((r) => {
        const sign = merge ? (done ? '+' : '') : (r.sign || '');
        return `<div class="bk-row${r.tone ? ' is-' + r.tone : ''}"><span>${esc(r.label)}</span><b>${sign}${r.n}</b></div>`;
      }).join('')}</div></div>`;
    }).join('');
  }
  function paintBackupReview() {
    const r = ui.backupReview, root = $('#backupReview');
    if (!r || !root) return;
    const receipt = r.phase === 'receipt', busy = r.phase === 'busy', merge = r.mode === 'merge';
    const { obj, incoming, diff, n, localN } = r;
    const problems = receipt ? landingProblems(r.landing) : [];
    const t = new Date(obj.exportedAt || '');
    const when = isNaN(t.getTime()) ? '导出时间未记下'
      : t.getFullYear() + ' 年 ' + (t.getMonth() + 1) + ' 月 ' + t.getDate() + ' 日';
    const shelfN = Array.isArray(incoming.shelf) ? incoming.shelf.length : 0;
    const cancelAct = merge ? 'backup-merge-cancel' : 'backup-overwrite-cancel';
    const goAct = merge ? 'backup-merge-go' : 'backup-overwrite-go';
    const closeAct = receipt ? 'backup-receipt-done' : cancelAct;
    const title = problems.length ? '恢复没全存下 · 有话要说'
      : receipt ? (merge ? '合并完成' : '覆盖完成')
      : busy ? (merge ? '正在合并' : '正在覆盖恢复')
      : (merge ? '合并备份 · 先看一眼' : '覆盖恢复 · 先看一眼');
    const em = problems.length ? '有话要说' : receipt ? '回执' : busy ? '请稍候' : (merge ? '只补不删' : '会整份换掉');
    const sum = problems.length
      ? (merge
        ? '备份里本机缺的内容已经并进这台设备，但下面几项没存稳；先看清再点「完成」，别当成全都存好了。'
        : '这一趟没能整份换好：备份的内容已经进到页面里，但下面几项没存稳；先看清再点「完成」，别当成已经换好。')
      : receipt
      ? (merge ? '下面这些已经写进这台设备' : '这台设备现在的数据已由这份备份整份替换，下面这些已经退场或换好')
      : busy ? (merge ? '正在把备份里的内容并进本机…' : '正在用这份备份替换本机数据…')
      : (merge ? '确认后，下面这些会补进这台设备' : '确认后，本机现在的数据会被整份换掉，下面这些不再有。');
    const note = merge ? `
            <div><b>不会动</b>：本机已有的卷与正文、当前设置、自定义书源、在线音色与 WebDAV 配置。</div>
            <div><b>取大不相加</b>：同一天两台设备都读 / 听过的，只记较长的那次，不会算成两倍。</div>
            ${receipt ? '<div>点「完成」重新载入墨卷，之后看到的就是合并后的书架。</div>' : ''}` : `
            <div><b>会丢</b>：朱砂那几行是本机有、备份里没有的；青竹两行是听墨的账，恢复后都不再有。</div>
            <div><b>会换</b>：同名的进度、同日的账、当前设置、自定义书源、在线音色与 WebDAV 配置一律按备份那份记，<b>不取大、不相加</b>——同一天本机记了 1 小时、备份只有 10 分钟，恢复后就是 10 分钟。</div>
            <div>没写进这份备份的正文与笔记不会自己回来，先导出一份留底更稳妥。</div>
            ${receipt ? '<div>点「完成」重新载入墨卷，之后看到的就是备份里的书架。</div>' : ''}`;
    root.innerHTML = `<div class="sh-backdrop" data-action="${closeAct}"></div>
      <div class="sh-card bk-card${merge ? '' : ' is-overwrite'}" role="dialog" aria-modal="true" aria-label="${receipt ? '恢复回执' : (merge ? '合并备份对账' : '覆盖恢复对账')}">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>${title}</b><em${(merge && !problems.length) ? '' : ' class="is-danger"'}>${em}</em></div>
          <button class="icon-btn" data-action="${closeAct}" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">这份备份 <b>${esc(when)}</b> 导出 · 藏卷 <b>${shelfN}</b> 卷 · 本地卷正文 <b>${n}</b> 卷${merge ? '' : ` · 本机现有 <b>${localN}</b> 卷`}</div>
          ${merge ? '' : '<div class="bk-warn"><b>覆盖不是合并</b>：备份里没有的，本机有也一并清掉；这一步不能撤销。先核对上面的导出日期与卷数，选错文件就找不回来了。</div>'}
          <div class="bk-sum">${sum}</div>
          ${problems.length ? '<div class="bk-warn" data-kind="landing">' + problems.join('') + '</div>' : ''}
          <div class="bk-note">${note}
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          ${backupRowsHtml(diff, r.phase, r.mode)}
        </div>
        <div class="bk-acts">
          ${receipt ? '<button class="btn btn-primary" data-action="backup-receipt-done">完成</button>'
          : busy ? `<button class="btn btn-primary" disabled>${merge ? '正在合并' : '正在覆盖'}…</button>`
          : `<button class="btn btn-ghost" data-action="${cancelAct}">${merge ? '先不合并' : '先不覆盖'}</button><button class="btn ${merge ? 'btn-primary' : 'btn-danger-solid'}" data-action="${goAct}">${merge ? '合并进本机' : '仍要覆盖'}</button>`}
        </div>
      </div>`;
  }
  function openBackupReview(mode, obj, incoming, diff, n, localN) {
    return new Promise((resolve) => {
      let root = $('#backupReview');
      if (!root) { root = document.createElement('div'); root.id = 'backupReview'; document.body.appendChild(root); }
      mjExitCancel(root);
      ui.backupReview = { phase: 'review', mode, obj, incoming, diff, n, localN, restored: true, resolve };
      paintBackupReview();
      syncModalInert();
      /* 覆盖是高危操作：焦点落在「先不覆盖」，回车不会误按到「仍要覆盖」 */
      const focusSel = mode === 'merge' ? '[data-action="backup-merge-go"]' : '[data-action="backup-overwrite-cancel"]';
      const btn = root.querySelector('.bk-acts ' + focusSel);
      if (btn) btn.focus({ preventScroll: true });
    });
  }
  const askBackupMerge = (obj, incoming, diff, n, localN) => openBackupReview('merge', obj, incoming, diff, n, localN);
  const askBackupOverwrite = (obj, incoming, diff, n, localN) => openBackupReview('overwrite', obj, incoming, diff, n, localN);
  function answerBackupReview(yes) {
    const r = ui.backupReview;
    if (!r || r.phase !== 'review') return;
    if (yes) {
      /* 留着根节点当回执用：此刻移除会被 mjExitDo 的延时回调把回执一起删掉 */
      ui.backupReview = { phase: 'busy', mode: r.mode, obj: r.obj, incoming: r.incoming, diff: r.diff, n: r.n, localN: r.localN, restored: true };
      paintBackupReview();
    } else {
      ui.backupReview = null;
      const root = $('#backupReview');
      if (root) mjExitDo(root, 'mj-fade-out', () => root.remove());
    }
    if (r.resolve) r.resolve(yes);
  }
  function showBackupReceipt(obj, incoming, diff, n, restored, mode, localN, landing) {
    let root = $('#backupReview');
    if (!root) { root = document.createElement('div'); root.id = 'backupReview'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.backupReview = { phase: 'receipt', mode, obj, incoming, diff, n, localN, restored, landing: landing || null };
    paintBackupReview();
    syncModalInert();
    const done = root.querySelector('[data-action="backup-receipt-done"]');
    if (done) done.focus({ preventScroll: true });
  }
  function clearBackupReview() {
    ui.backupReview = null;
    const root = $('#backupReview');
    if (root) root.remove();
  }
  function finishBackupReceipt() {
    const r = ui.backupReview;
    if (!r || r.phase !== 'receipt') return;
    clearBackupReview();
    location.reload();
  }

  /* ---------- 高危操作：落笔前先摆一张「会删什么」 ----------
     六处删除原来都只有一句原生 confirm：清空全部数据其实连自定义书源、在线音色
     配置与目录缓存一起清，批量删卷只报一个数字，删笔记也不说哪些带自己写的备注。
     清单逐项从当前 state / localStorage 现算，与真正删掉的那批键同一来源；
     浮层只活在会话态，不新增状态字段，取消 / Esc / 遮罩一律零副作用。 */
  const dKeys = (o) => Object.keys(o || {}).length;
  const dItems = (o) => Object.keys(o || {}).reduce((s, k) => s + (Array.isArray(o[k]) ? o[k].length : 0), 0);
  function dRow(rows, group, label, n, tone) { if (n > 0) rows.push({ group, label, n, tone: tone || '' }); }
  function dangerRowsHtml(rows) {
    const groups = [];
    rows.forEach((r) => { if (groups.indexOf(r.group) < 0) groups.push(r.group); });
    if (!groups.length) return '<div class="bk-empty">这一步没有会删掉的内容。</div>';
    return groups.map((g) => `<div class="bk-group"><h4>${esc(g)}</h4><div class="bk-grid">${rows
      .filter((r) => r.group === g)
      .map((r) => `<div class="bk-row${r.tone ? ' is-' + r.tone : ''}"><span>${esc(r.label)}</span><b>−${r.n}</b></div>`)
      .join('')}</div></div>`).join('');
  }
  function dangerNamesHtml(title, names) {
    if (!names || !names.length) return '';
    return `<div class="bk-group"><h4>${esc(title)}</h4><div class="dk-names">${names
      .map((n) => `<span>${esc(n)}</span>`).join('')}</div></div>`;
  }
  function paintDanger() {
    const r = ui.dangerReview, root = $('#dangerReview');
    if (!r || !root) return;
    const s = r.spec;
    root.innerHTML = `<div class="sh-backdrop" data-action="danger-cancel"></div>
      <div class="sh-card bk-card is-danger" role="dialog" aria-modal="true" aria-label="${esc(s.title)}">
        <div class="sh-head bk-head">
          <div class="bk-title"><b>${esc(s.title)}</b><em class="is-danger">${esc(s.badge || '不可撤销')}</em></div>
          <button class="icon-btn" data-action="danger-cancel" aria-label="关闭">${icon('close', 'ic-sm')}</button>
        </div>
        <div class="sh-body bk-body">
          <div class="bk-meta">${s.meta}</div>
          <div class="bk-warn">${s.warn}</div>
          <div class="bk-sum">${esc(s.sum || '确认后，下面这些会一并清掉：')}</div>
          <div class="bk-note">${(s.note || []).map((x) => `<div>${x}</div>`).join('')}
            <div class="bk-swipe">清单看不全时，可上下滑动。</div>
          </div>
          ${dangerNamesHtml(s.namesTitle, s.names)}
          ${dangerRowsHtml(s.rows || [])}
        </div>
        <div class="bk-acts">
          <button class="btn btn-ghost" data-action="danger-cancel">${esc(s.cancel || '先不删')}</button>
          <button class="btn btn-danger-solid" data-action="danger-go">${esc(s.go || '仍要删')}</button>
        </div>
      </div>`;
  }
  function askDanger(spec) {
    return new Promise((resolve) => {
      let root = $('#dangerReview');
      if (root) root.remove();
      root = document.createElement('div'); root.id = 'dangerReview'; document.body.appendChild(root);
      ui.dangerReview = { spec, resolve };
      paintDanger();
      syncModalInert();
      /* 高危操作默认焦点落在取消，回车 / 空格不会误触发删除 */
      const cancel = root.querySelector('.bk-acts [data-action="danger-cancel"]');
      if (cancel) cancel.focus({ preventScroll: true });
    });
  }
  function answerDanger(yes) {
    const r = ui.dangerReview;
    if (!r) return;
    ui.dangerReview = null;
    const root = $('#dangerReview');
    /* 确认后紧接着要重绘主干：浮层不能留到淡出结束，否则主干还被 inert 压着 */
    if (root) {
      if (yes) { mjExitCancel(root); root.remove(); }
      else mjExitDo(root, 'mj-fade-out', () => root.remove());
    }
    syncModalInert();
    if (r.resolve) r.resolve(yes);
  }
  /* 清单与真删同源：这里的每一项都从「这一刻 state / localStorage 里真有的」数出来，
     不是按操作数估的；names 点名到卷，免得「删 3 卷」到最后也不知道删了谁。 */
  function dangerBookSpec(ids, many) {
    const s = state, rows = [];
    const nameOf = (id) => '《' + ((getBook(id) || {}).title || id) + '》';
    const cnt = (fn) => ids.filter(fn).length;
    dRow(rows, '这几卷连同', '本地卷正文', ids.length);
    dRow(rows, '这几卷连同', '读墨进度', cnt((id) => s.progress[id]), 'cinnabar');
    dRow(rows, '这几卷连同', '听书位置', cnt((id) => s.listenPos[id]), 'jade');
    dRow(rows, '这几卷连同', '按卷听时', cnt((id) => s.listenBooks && s.listenBooks[id]), 'jade');
    dRow(rows, '这几卷连同', '听墨按卷按日账', cnt((id) =>
      Object.keys(s.listenBookDays || {}).some((d) => s.listenBookDays[d] && s.listenBookDays[d][id])), 'jade');
    dRow(rows, '这几卷连同', '卷签与划线批注', ids.reduce((n, id) =>
      n + ((s.bookmarks[id] || []).length) + ((s.annotations[id] || []).length), 0));
    dRow(rows, '这几卷连同', '整卷备注与封面', cnt((id) => (s.bookNotes && s.bookNotes[id]) || s.covers[id]));
    dRow(rows, '这几卷连同', '读完标记与卷签标签', cnt((id) => s.finished[id] || s.bookTags[id]));
    dRow(rows, '这几卷连同', '置顶', cnt((id) => (s.pinned || []).includes(id)));
    return {
      title: many ? '彻底删除本地卷 · 先看一眼' : '删除本地卷 · 先看一眼',
      badge: '不可撤销',
      meta: ids.length === 1 ? '这一卷是 <b>' + esc(nameOf(ids[0])) + '</b> · 本机现有 <b>' + (s.shelf || []).length + '</b> 卷藏卷'
        : '选中 <b>' + ids.length + '</b> 卷本地卷 · 本机现有 <b>' + (s.shelf || []).length + '</b> 卷藏卷',
      warn: '<b>彻底删除不是移出藏卷</b>：正文与这台设备上关于这几卷的记录一并抹掉，不能撤销；书肆里内置的卷还在，先导出备份留底更稳妥。',
      note: [
        '<b>会清</b>：下面每一行都按这几卷此刻真有的记录数出来，没有的不摆。',
        '<b>不会动</b>：按日的读墨与听墨总账照旧（那笔记的是日子，不记哪卷），别处的卷与笔记也不动。'
      ],
      namesTitle: many ? '要彻底删掉的卷' : '要删掉的卷',
      names: ids.map(nameOf),
      rows,
      cancel: many ? '先不删' : '先不删',
      go: many ? '仍要彻底删除' : '仍要删除'
    };
  }
  function dangerResetSpec() {
    const s = state, rows = [];
    let del = [], contentN = 0, bkN = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k === KEY || k.indexOf('mojuan.') === 0)) {
          del.push(k);
          /* 读坏时另存的 .broken 留底不是正文卷：别混进「本机存的正文」里 */
          if (k.indexOf('mojuan.content.') === 0 && !brokenCopyKey(k)) contentN++;
          if (brokenCopyKey(k)) bkN++;
        }
      }
    } catch (e) { /* 存储不可用：清单就按 state 里数得清的摆 */ }
    dRow(rows, '卷与正文', '藏卷', (s.shelf || []).length);
    dRow(rows, '卷与正文', '本地卷', (s.localBooks || []).length);
    dRow(rows, '卷与正文', '本机存的正文', contentN);
    dRow(rows, '卷与正文', '读墨进度', dKeys(s.progress), 'cinnabar');
    dRow(rows, '卷与正文', '听书位置', dKeys(s.listenPos), 'jade');
    dRow(rows, '笔记与卷签', '卷签', dItems(s.bookmarks));
    dRow(rows, '笔记与卷签', '划线批注', dItems(s.annotations));
    dRow(rows, '笔记与卷签', '整卷备注', dKeys(s.bookNotes));
    dRow(rows, '笔记与卷签', '封面', dKeys(s.covers));
    dRow(rows, '笔记与卷签', '书单与订阅', (s.lists || []).length + (s.subscriptions || []).length);
    dRow(rows, '读墨与听墨的账', '读墨按日账', dKeys(s.readLog), 'cinnabar');
    dRow(rows, '读墨与听墨的账', '听墨按日账', dKeys(s.listenLog), 'jade');
    dRow(rows, '读墨与听墨的账', '按卷听时', dKeys(s.listenBooks), 'jade');
    dRow(rows, '读墨与听墨的账', '听墨按卷按日账', listenBookDayEntries(s), 'jade');
    dRow(rows, '读墨与听墨的账', '翻章记录', (s.readEvents || []).length);
    dRow(rows, '读墨与听墨的账', '连卷听记', (s.listenRuns || []).length, 'jade');
    dRow(rows, '读墨与听墨的账', '开卷打卡', ((s.checkin || {}).hist || []).length);
    dRow(rows, '独立配置与缓存', '要清掉的存储键', del.length);
    dRow(rows, '独立配置与缓存', '读坏原文留底', bkN, 'cinnabar');
    /* 这批留底是唯一一份读坏原文，清了就再没地方找，得在落笔前说清 */
    let brokenWarn = '';
    if (bootBroken.length && !bootRawSaved) {
      brokenWarn = '<div><b>本机还有 ' + bootBroken.length + ' 处读坏的数据没下载收好</b>'
        + (bkN ? '（其中 ' + bkN + ' 份原文留底）' : '（副本没能留在磁盘上）')
        + '：清空会把坏原键与留底一并永久抹掉，之后既找不回也下载不了；'
        + '先到「墨斋 · 其他」点「本机数据读不出来」下载原始内容收好，再清空。</div>';
    }
    return {
      title: '清空全部数据 · 先看一眼',
      badge: '不可撤销',
      meta: '本机现有 <b>' + (s.shelf || []).length + '</b> 卷藏卷 · <b>' + (s.localBooks || []).length
        + '</b> 卷本地卷 · 共 <b>' + del.length + '</b> 个存储键',
      warn: '<b>清空不是只重置设置</b>：藏卷、进度、笔记、封面、读墨与听墨的账，连同自定义书源、在线音色配置、WebDAV 配置与目录缓存一并清掉，不能撤销；想留底先导出一份备份。'
        + brokenWarn,
      note: [
        '<b>会清</b>：下面每一行都按这台设备此刻真有的记录数出来，包括 <b>mojuan.*</b> 下那些独立配置与缓存键。',
        '<b>不会动</b>：浏览器之外的文件、已经下载过的备份与导出过的图片，都不在这台设备的存储里。'
      ],
      rows,
      cancel: '先不清空',
      go: '仍要清空'
    };
  }
  function dangerNoteSpec(keys) {
    const picked = [];
    keys.forEach((k) => {
      const [bid, idx] = splitNoteKey(k);
      const a = annotationList(bid)[idx];
      if (a) picked.push({ bid, a });
    });
    const books = Array.from(new Set(picked.map((x) => x.bid)));
    const rows = [];
    dRow(rows, '这批笔记', '选中的划线批注', picked.length);
    dRow(rows, '这批笔记', '其中写了自己的备注', picked.filter((x) => String(x.a.note || '').trim()).length);
    dRow(rows, '这批笔记', '分布在', books.length);
    Object.keys(NOTE_COLORS).forEach((c) => {
      dRow(rows, '划线颜色', NOTE_COLORS[c] + '划线', picked.filter((x) => (x.a.color || 'red') === c).length);
    });
    return {
      title: '删除选中的笔记 · 先看一眼',
      badge: '不可撤销',
      meta: '选中 <b>' + picked.length + '</b> 条 · 分布在 <b>' + books.length + '</b> 卷 · 笔记总数 <b>' + dItems(state.annotations) + '</b> 条',
      warn: '<b>删掉的笔记不会进回收站</b>：划线、颜色与自己写的备注一起消失，正文原字还在；不能撤销。',
      note: [
        '<b>不会动</b>：书架、读墨进度、卷签、整卷备注与封面都不在这批里，正文里的字也不删。'
      ],
      namesTitle: '这些卷里的笔记',
      names: books.map((bid) => '《' + (((getBook(bid) || {}).title) || bid) + '》 × ' + picked.filter((x) => x.bid === bid).length),
      rows,
      cancel: '先不删',
      go: '仍要删除'
    };
  }
  function dangerCoverSpec(ids) {
    const rows = [];
    dRow(rows, '会清掉', '自定义封面图', ids.length);
    return {
      title: '清理封面图 · 先看一眼',
      badge: '不可撤销',
      meta: '本机现有 <b>' + dKeys(state.covers) + '</b> 卷封面 · 其中带图片 <b>' + ids.length + '</b> 张',
      warn: '<b>只掉图片，不清封面</b>：照片没了不能撤销；底纹、配色与印章都留着，封面会按原风格重新生成。',
      note: [
        '<b>会留</b>：每卷选过的底纹、配色、印章，以及藏卷、进度、笔记与读墨听墨的账。'
      ],
      namesTitle: '这些卷的照片会被清掉',
      names: ids.map((id) => '《' + (((getBook(id) || {}).title) || id) + '》'),
      rows,
      cancel: '先不清理',
      go: '仍要清理'
    };
  }
  function dangerListSpec(l) {
    const ids = l.bookIds || [];
    const rows = [];
    dRow(rows, '这份书单', '书单', 1);
    dRow(rows, '这份书单', '清单里的卷', ids.length);
    return {
      title: '删除书单 · 先看一眼',
      badge: '不可撤销',
      meta: '书单 <b>' + esc(l.name || '') + '</b> · 收了 <b>' + ids.length + '</b> 卷 · 本机共 <b>' + (state.lists || []).length + '</b> 份书单',
      warn: '<b>删的是书单，不是书</b>：清单不再有，书本身还留在书肆与藏卷里；不能撤销。',
      note: [
        '<b>不会动</b>：书单里那些卷的进度、笔记、封面与读墨的账。'
      ],
      namesTitle: '这份书单收着的卷',
      names: ids.map((id) => '《' + (((getBook(id) || {}).title) || id) + '》'),
      rows,
      cancel: '先不删',
      go: '仍要删除'
    };
  }

  async function restoreBackup(text, mode) {
    let obj;
    try { obj = JSON.parse(String(text).replace(/^\uFEFF/, '')); }
    catch (e) { toast('文件不是有效的备份 JSON'); return; }
    if (!obj || obj.app !== BACKUP_APP || !obj.state || typeof obj.state !== 'object') {
      toast('这不是墨卷备份文件'); return;
    }
    if (Number(obj.version) > BACKUP_VER) {
      toast('这份备份来自更新版本的墨卷，请先升级后再恢复'); return;
    }
    const contents = obj.contents || {};
    const extras = (obj.extras && typeof obj.extras === 'object') ? obj.extras : {};
    const n = Object.keys(contents).length;
    const merge = mode === 'merge';
    /* 两条路都先摆对账单：合并说「会补什么」，覆盖说「会丢什么」。
       base / incoming 同出 normalizeState，清单与等下真写进去的那份是同一套数；
       用户点了确认才往下写，取消 / Esc / 遮罩一律零写入。 */
    let incoming = null, finalMerged = null, finalDiff = [], localN = 0;
    try {
      incoming = normalizeState(obj.state);
      const snapshot = JSON.stringify(state);
      const base = normalizeState(JSON.parse(snapshot));
      localN = Array.isArray(base.shelf) ? base.shelf.length : 0;
      if (merge) {
        finalMerged = mergeBackupState(base, incoming);
        finalDiff = backupMergeDiff(base, finalMerged, obj);
        if (!await askBackupMerge(obj, incoming, finalDiff, n, localN)) return;
      } else {
        finalDiff = backupOverwriteDiff(base, incoming, obj, extras);
        if (!await askBackupOverwrite(obj, incoming, finalDiff, n, localN)) return;
      }
      /* 浮层开着时听书仍在按秒记账：state 若变了，以点确认这一刻的本机状态重算清单，
         回执才不会少报。覆盖式本就是整份替换，这几秒的新账不在备份里，正该算进「会丢」。 */
      if (JSON.stringify(state) !== snapshot) {
        const base2 = normalizeState(JSON.parse(JSON.stringify(state)));
        if (merge) {
          finalMerged = mergeBackupState(base2, incoming);
          finalDiff = backupMergeDiff(base2, finalMerged, obj);
        } else {
          finalDiff = backupOverwriteDiff(base2, incoming, obj, extras);
        }
      }
    } catch (e) {
      clearBackupReview();
      toast('备份内容无法读取：' + (e && e.message ? e.message : '格式不对'));
      return;
    }

    /* 先落正文，再覆盖 state：任何一步失败，旧的 state 和旧正文都还在。
       IDB 事务本身是原子的，所以不做 clear() —— 只 put 新键、删掉备份里
       没有的旧键；一旦事务中止浏览器自动回滚，不会把本地卷清空。
       合并模式只 put 备份里「本机还没有」的那些卷，且绝不删旧键。 */
    const putIDB = async (payload, prune) => {
      try {
        const db = await openDB();
        await new Promise((res, rej) => {
          const tx = db.transaction('books', 'readwrite');
          const st = tx.objectStore('books');
          Object.keys(payload).forEach((k) => st.put(payload[k], k));
          if (!prune) { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error || new Error('正文写入失败')); tx.onabort = () => rej(tx.error || new Error('事务被中止')); return; }
          const stale = [];
          const cur = st.openKeyCursor();
          cur.onsuccess = (ev) => {
            const c = ev.target.result;
            if (!c) { stale.forEach((k) => st.delete(k)); return; }
            if (!(String(c.key) in payload)) stale.push(c.key);
            c.continue();
          };
          tx.oncomplete = () => res();
          tx.onerror = () => rej(tx.error || new Error('正文写入失败'));
          tx.onabort = () => rej(tx.error || new Error('事务被中止'));
        });
        try { db.close(); } catch (e) {}
        return true;
      } catch (e) { return false; }
    };
    const putLS = (payload, prune) => {
      const keys = Object.keys(payload);
      /* localStorage 没有事务：配额在第 N 卷爆掉时，前 N-1 卷已经写进去了。
         先把旧值记下来，失败就整体回滚，否则「原有数据未改动」是一句谎话。 */
      const before = {};
      let written = 0;
      try {
        keys.forEach((k) => { before[LS_PREFIX + k] = localStorage.getItem(LS_PREFIX + k); });
        for (; written < keys.length; written++) {
          localStorage.setItem(LS_PREFIX + keys[written], JSON.stringify(payload[keys[written]]));
        }
        if (prune) {
          const del = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            /* 读坏时另存的 .broken 留底不是正文卷：恢复别顺手把唯一一份原文清掉 */
            if (k && k.indexOf(LS_PREFIX) === 0 && !(k.slice(LS_PREFIX.length) in payload)
              && !brokenCopyKey(k)) del.push(k);
          }
          del.forEach((k) => localStorage.removeItem(k));
        }
        return true;
      } catch (e) {
        /* 先删掉这次写进去的键再还原旧值：新值还占着空间时，旧值更大的话
           回滚自己也会被配额拦下。 */
        try {
          for (let i = 0; i < written; i++) localStorage.removeItem(LS_PREFIX + keys[i]);
          keys.forEach((k) => {
            const key = LS_PREFIX + k;
            if (before[key] != null) localStorage.setItem(key, before[key]);
          });
        } catch (_) { /* 回滚也失败时至少别把页面搞崩，提示里不把话说满 */ }
        return false;
      }
    };
    /* 合并模式：正文只写本机还没有的卷，已有的以本机为准（可能已经重切过章节） */
    let payload = contents, prune = true;
    if (merge) {
      const localIds = new Set((state.localBooks || []).map((b) => b && b.id));
      payload = {};
      Object.keys(contents).forEach((k) => { if (!localIds.has(k)) payload[k] = contents[k]; });
      prune = false;
    }
    try {
      const idbOK = await putIDB(payload, prune);
      if (!idbOK && !putLS(payload, prune)) {
        clearBackupReview();
        toast('恢复失败：本地卷正文没能完整写入（本机空间不足），已尝试还原原有数据；清理空间后再试');
        return;
      }
      /* 用与启动加载同一套规范化，缺字段的旧备份也不会让页面崩。
         内存里的 state 必须一起换：否则 reload 时 pagehide 的 flushSave()
         会把旧 state 写回 localStorage，刚恢复的数据瞬间被覆盖回去。 */
      /* 合并直接用对账时算出的那份结果：预览里报的每一卷，就是这里真正写进去的那一卷。 */
      state = merge ? finalMerged : (incoming || normalizeState(obj.state));
      /* 备份里的封面要写进自己的键；主体走 save() 的瘦身路径，
         免得一份几十 MB 的备份因为封面挤不进配额就把整个恢复判成失败。 */
      markCoversDirty();
      const landing = saveDetailed();
      const restored = landing.mainOK && landing.coverOK;
      landing.content = idbOK ? 'idb' : 'ls';
      landing.extrasFailed = [];
      /* 合并模式不碰书源与音色：那是这台设备自己的配置，不是备份里那台设备的 */
      if (!merge) {
        EXTRA_KEYS.forEach((k) => {
          try {
            if (extras[k] != null) localStorage.setItem(k, extras[k]);
            else localStorage.removeItem(k);
          } catch (e) { landing.extrasFailed.push(k); }
        });
      }
      /* 两条路都不再一闪而过地刷新：把同一份清单改成回执摆给用户，点「完成」再重载。
         账已经落盘，浮层只是让人看清这一趟到底补了 / 丢了什么；没存稳的逐项点名。 */
      showBackupReceipt(obj, incoming, finalDiff, n, restored, merge ? 'merge' : 'overwrite', localN, landing);
    } catch (e) {
      clearBackupReview();
      toast('恢复失败：' + (e && e.message ? e.message : '未知错误'));
    }
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy'); ta.remove();
        return ok;
      } catch (e2) { return false; }
    }
  }
  async function exportLocalBooks(ids) {
    const chunks = [];
    let n = 0, onlineN = 0;
    for (const id of ids) {
      const b = getBook(id); if (!b) continue;
      let rec = contentCache[id];
      /* 在线卷只导出已读进缓存的章节，绝不为了导出去联网抓全书 */
      if (!rec && b.local) { try { rec = await loadContent(id); } catch (e) { rec = null; } }
      if (!rec || !rec.chapters) continue;
      const chs = rec.chapters.filter(Boolean);
      if (!chs.length) continue;
      const online = !b.local;
      if (online) onlineN += 1;
      chunks.push('《' + b.title + '》 ' + b.author + (online ? ' · 已缓存章节' : '') + ' · 共 ' + chs.length + ' 章\n');
      chs.forEach((c) => {
        chunks.push('\n' + c.title + '\n');
        (c.paras || []).forEach((p) => chunks.push('　　' + p + '\n'));
      });
      chunks.push('\n\n————————————\n\n');
      n += 1;
      if (n % 3 === 0) toast('正在整理…已处理 ' + n + ' 卷');
    }
    if (!n) { toast('没有可导出的正文 · 在线卷需先读过几章才有缓存'); return; }
    const header = '墨卷 · 正文导出\n导出时间：' + new Date().toLocaleString('zh-CN')
      + '\n共 ' + n + ' 卷' + (onlineN ? '（其中 ' + onlineN + ' 卷为在线已缓存章节）' : '') + '\n\n';
    const ok = downloadText('墨卷-导出正文.txt', header + chunks.join(''));
    toast(ok ? '已导出 ' + n + ' 卷正文' : '导出失败，请检查浏览器下载权限');
  }
  function bannerArt(b, i) {
    return D.motifSvg(b.motif, b.color, b.color2, 'ban' + i).replace('class="cover-art"', 'class="cover-art banner-art"');
  }
  const TAG_LABEL = { want: '想读', reading: '在读', done: '已读' };
  function miniTags(b) {
    const t = state.bookTags[b.id];
    return (state.pinned.includes(b.id) ? '<span class="mini-tag pin">置顶</span>' : '') +
      (t ? `<span class="mini-tag">${TAG_LABEL[t]}</span>` : '');
  }
  function bookCard(b, opts) {
    opts = opts || {};
    const pr = state.progress[b.id];
    const badge = opts.badge ? `<div class="cover-badge ${opts.ghost ? 'ghost' : ''}">${opts.badge}</div>` : '';
    const bp = bookPct(b);
    const prog = bp > 0 ? `<div class="book-progress">已读 ${Math.max(1, Math.round(bp * 100))}% · 第${pr.ch}章</div>` : '';
    /* 这一卷搭进去多少听时：按卷的账（listenBooks）原先只写在「听」印的 title 里
       （得悬停才看得见）和各卷详情页。卡片上直接摆一行青竹小字，扫一眼书架就分得出
       「坐下来听完的」和「听两句就走的」。只看账、不依赖 listenPos——听位清了账还在；
       不到一分钟不摆，与卷详情页、听墨排行同一条线。 */
    const hear = listenSpanText(b.id);
    /* 「听了多久」与「听了几成」是两笔：成数走 listenPctOf（→ listenBookPct），
       与卷详情页、听墨排行、书肆「接着听」同一把尺子、同一句话。做成与那行字
       平级的独立小签，不塞进 .book-hear 的文本里——旧的那行仍只说时长，
       卡片扫一眼两笔都在。没听位、没开过口、不足一分钟、老备份没有这笔账，
       listenPctOf / listenSpanText 自己会整句不写，不编一个成数。 */
    const hearPct = hear ? listenPctOf(b) : '';
    const hearLine = hear ? `<div class="book-hear-row"><div class="book-hear"${hearPct ? ` title="${esc(hearPct)}"` : ''}>听过 ${esc(hear)}</div>${hearPct ? `<i class="book-hear-pct">${esc(hearPct)}</i>` : ''}</div>` : '';
    /* 藏卷卡角标：未读章节数，红=在读、灰=未开始（对应阅读的红/灰小数字） */
    const total = Math.max(1, chapterList(b).length);
    const unread = Math.max(0, total - (pr ? Math.max(1, Number(pr.ch) || 1) : 1));
    const unreadBadge = opts.shelf && unread > 0
      ? `<span class="unread-badge ${pr ? 'reading' : ''}" title="未读 ${unread} 章">${unread > 99 ? '99+' : unread}</span>` : '';
    /* 读完的卷在封面上盖一枚小小的「读竟」，扫一眼书架就知道哪几卷已经合上了 */
    const fin = (state.finished || {})[b.id];
    const finStamp = fin && opts.shelf ? `<span class="finish-stamp" title="已读完 · ${esc(cnDay(fin.at))}">读竟</span>` : '';
    /* 听过的卷：封面左上盖一枚青竹「听」印。听书位置原先只活在听卷页里，
       书架上看不出哪几卷听过一半；点这枚印直接接着听，不必先开卷再点听卷。
       印与「读竟」分工清楚：朱砂方印说「读完了」，青竹小印说「听过」。 */
    const lpos = opts.shelf ? (state.listenPos || {})[b.id] : null;
    const lch = lpos ? Math.max(1, Math.round(Number(lpos.ch) || 1)) : 0;
    /* 印上说「听到第几章」，也说「这一卷搭进去多久」：
       只报章号时，听了一小时与听了十分钟的卷看起来一模一样 */
    const lspan = hear;
    const listenStamp = lpos
      ? `<button type="button" class="listen-stamp" data-action="shelf-listen" data-id="${b.id}" data-val="${lch}"
           title="听过 · 听到第 ${lch} 章${lspan ? ' · 本卷听了 ' + lspan : ''}${hearPct ? ' · ' + esc(hearPct) : ''}${lpos.updated ? ' · ' + finMD(lpos.updated) : ''}，点一下接着听"
           aria-label="听《${esc(b.title)}》，接着第 ${lch} 章">听</button>` : '';
    const picked = ui.selected.has(b.id);
    const pick = opts.edit
      ? `<div class="pick-box ${picked ? 'on' : ''}" data-action="pick-book" data-id="${b.id}">${picked ? icon('check', 'ic-sm') : ''}</div>`
      : '';
    /* 书肆卡片角上的「收下」：省掉进详情页再点一次，已在藏卷时变成对勾，点一下可移出 */
    const inShelf = state.shelf.includes(b.id);
    const quick = opts.quickAdd && !opts.edit
      ? `<button class="quick-add ${inShelf ? 'on' : ''}" data-action="${inShelf ? 'remove-shelf' : 'add-shelf'}" data-id="${b.id}"
           title="${inShelf ? '已在藏卷 · 点击移出' : '收入藏卷'}" aria-label="${inShelf ? '移出藏卷' : '收入藏卷'}">${icon(inShelf ? 'check' : 'plus', 'ic-sm')}</button>`
      : '';
    const tap = opts.edit ? 'pick-book' : (opts.shelf ? 'shelf-read' : 'open-book');
    const grip = opts.drag
      ? `<button type="button" class="shelf-grip" data-shelf-grip="1" title="拖住它换位置，或用方向键移动" aria-label="调整《${esc(b.title)}》的位置，可拖拽或用方向键">${icon('list', 'ic-sm')}</button>`
      : '';
    return `<div class="book-card ${opts.edit ? 'editable' : ''} ${picked ? 'picked' : ''}" data-action="${tap}" data-id="${b.id}" ${opts.shelf ? 'data-shelf-card="1"' : ''} data-st="${esc(b.title.toLowerCase())}" data-sa="${esc((b.author || '').toLowerCase())}" data-sc="${esc((b.category || '').toLowerCase())}">
      ${grip}
      <div class="cover-wrap">${coverHtml(b)}${badge}${unreadBadge}${finStamp}${listenStamp}${pick}${quick}</div>
      <div class="book-name">${esc(b.title)}</div>
      <div class="book-meta"><span class="bm-text">${esc(b.author || '佚名')} · ${esc(b.category || '未分类')}</span>${miniTags(b)}</div>
      ${prog}${hearLine}
    </div>`;
  }
  /* 搜索命中词高亮：只标第一处，先切片再逐段 esc，不做正则替换，天然防注入 */
  function markText(s, q) {
    const raw = String(s || '');
    if (!q) return esc(raw);
    const i = raw.toLowerCase().indexOf(String(q).toLowerCase());
    if (i < 0) return esc(raw);
    return esc(raw.slice(0, i)) + '<mark class="q-hit">' + esc(raw.slice(i, i + String(q).length))
      + '</mark>' + esc(raw.slice(i + String(q).length));
  }
  function bookRow(b, i, opts) {
    opts = opts || {};
    const picked = ui.selected.has(b.id);
    const pick = opts.edit
      ? `<div class="pick-box row ${picked ? 'on' : ''}" data-action="pick-book" data-id="${b.id}">${picked ? icon('check', 'ic-sm') : ''}</div>`
      : '';
    const tap = opts.edit ? 'pick-book' : (opts.shelf ? 'shelf-read' : 'open-book');
    const grip = opts.drag
      ? `<button type="button" class="shelf-grip row" data-shelf-grip="1" title="拖住它换位置，或用方向键移动" aria-label="调整《${esc(b.title)}》的位置，可拖拽或用方向键">${icon('list', 'ic-sm')}</button>`
      : '';
    /* 列表视图同样露出这一卷的听时：网格卡底下有一行，切到列表不能凭空消失。
       挤进 tags 里比另起一行省地方，青竹边框与「读竟」签分得开。 */
    const hear = listenSpanText(b.id);
    /* 列表签同理：成数是另一枚签，与「听过 X」并排，不混进旧签的文字里 */
    const hearPct = hear ? listenPctOf(b) : '';
    /* 两枚签捆成一组：标签行放不下时一起换到下一行，不会把「已听约 X%」孤零零甩开 */
    const hearTag = hear
      ? `<span class="tag-hear-pair"><span class="tag tag-hear"${hearPct ? ` title="${esc(hearPct)}"` : ''}>听过 ${esc(hear)}</span>${hearPct ? `<span class="tag tag-pct">${esc(hearPct)}</span>` : ''}</span>`
      : '';
    /* 列表视图也得说清「这卷读到哪了」：网格卡上有「已读 42% · 第3章」，
       列表行原先只有书名和简介，自己藏的卷一看全一样，认不出哪本在读。
       只给藏卷、真开过卷、还没读完的写；已读完的册面已有「读竟」签，再报 100% 是废话。 */
    const prog = (() => {
      if (!opts.shelf || opts.edit) return '';
      const pr = state.progress[b.id];
      if (!pr) return '';
      if ((state.finished || {})[b.id]) return '';
      const total = Math.max(1, chapterList(b).length);
      const ch = Math.max(1, Math.min(total, Number(pr.ch) || 1));
      const bp = Math.max(0, Math.min(1, bookPct(b)));
      /* 加了藏卷但没翻过的卷，progress 是 ch:1/pct:0——那不叫在读 */
      if (!(ch > 1 || bp > 0)) return '';
      const pct = Math.max(1, Math.round(bp * 100));
      const ago = readAgo(Number(pr.updated) || 0);
      return `<div class="row-read"><i class="rr-bar"><i style="width:${pct}%"></i></i>
        <span class="rr-txt">第 ${ch} 章 / 共 ${total} 章 · 已读 ${pct}%</span>${ago ? `<span class="rr-ago">${ago}</span>` : ''}</div>`;
    })();
    return `<div class="book-row ${opts.edit ? 'editable' : ''} ${picked ? 'picked' : ''}" data-action="${tap}" data-id="${b.id}" ${opts.shelf ? 'data-shelf-card="1"' : ''} data-st="${esc(b.title.toLowerCase())}" data-sa="${esc((b.author || '').toLowerCase())}" data-sc="${esc((b.category || '').toLowerCase())}">
      ${grip}${pick}
      ${opts.rank ? `<div class="rank-no ${i < 3 ? 'top' : ''}">${i + 1}</div>` : ''}
      <div style="width:62px;flex:none">${coverHtml(b)}</div>
      <div class="book-row-info">
        <h3 role="heading" aria-level="2">${markText(b.title, opts.mark)} <span class="muted" style="font-size:11px;font-weight:400">/ ${markText(b.author, opts.mark)}</span></h3>
        ${prog}
        <p>${opts.hint ? `<b style="color:var(--cinnabar);font-weight:500">${esc(opts.hint)}</b> ` : ''}${esc(b.desc || '')}</p>
        <div class="row-tags"><span class="tag tag-red">${esc(b.status || '已完')}</span><span class="tag">${esc(b.category || '未分类')}</span>
          ${wordsOf(b) ? `<span class="tag">${esc(wordsOf(b))}</span>` : ''}<span class="tag">${chapNum(b)} 篇</span>${(state.finished || {})[b.id] ? '<span class="tag tag-done">读竟</span>' : ''}${hearTag}${miniTags(b)}</div>
      </div>
    </div>`;
  }
  function sectionHead(title, moreText, moreAction, moreVal) {
    return `<div class="section-head"><h2 class="section-title">${title}</h2>
      ${moreText ? `<button class="section-more" data-action="${moreAction}"${moreVal ? ` data-val="${esc(moreVal)}"` : ''}>${moreText} ${icon('right', 'ic-sm')}</button>` : ''}</div>`;
  }
  function go(path) { location.hash = '#/' + path; }
  /* 排序只用真实字段：chars（字数）、chapters.length（篇目）。
   * 旧版按 hot（由字数推算的假热度）和 score（每本都是 9.2）排，已废弃。 */
  function charNum(b) {
    if (b.chars) return b.chars;
    const w = parseFloat(b.words) || 0;
    return Math.round(w * (/万/.test(String(b.words)) ? 10000 : 1));
  }
  function chapNum(b) { return (b.chapters || []).length; }
  /* 字数的「人话」：书源自带 words 就用它，没有就按 chars 折算。
     在线源与某些本地导入卷不带 words，直出 esc(b.words) 会印出「undefined」——
     那是字段名漏到了页面上，不是书的信息。 */
  function wordsOf(b) {
    const w = String((b && b.words) || '').trim();
    if (w) return w;
    const c = charNum(b);
    if (!(c > 0)) return '';
    if (c >= 10000) return String(Math.round(c / 1000) / 10) + ' 万字';
    return c + ' 字';
  }
  function sorted(arr, by) {
    const a = arr.slice();
    if (by === 'short') a.sort((x, y) => charNum(x) - charNum(y));
    else if (by === 'many') a.sort((x, y) => chapNum(y) - chapNum(x));
    else if (by === 'new') a.sort((x, y) => x.id.localeCompare(y.id) * -1);
    else a.sort((x, y) => charNum(y) - charNum(x));
    return a;
  }
  function head(title, en, desc, actionHtml) {
    return `<div class="page-head"><div><h1 class="page-title">${title}<span class="en">${en}</span></h1>
      ${desc ? `<div class="page-desc" style="margin-top:6px">${desc}</div>` : ''}</div>${actionHtml || ''}</div>`;
  }
  const importBtn = () => `<button class="btn btn-ghost btn-sm" data-action="import-books">${icon('plus', 'ic-sm')} 导入本地卷</button>`;

  /* ---------- 页面：藏卷 ---------- */
  function pageShelf() {
    const shelf = state.shelf.map(getBook).filter(Boolean);
    /* 从「已竟」某一月点「去书架」过来：只留那一月读完、又还在架上的卷。
       读完的日子走 finDateOf 同一个口，跟已竟那边算的是同一批，两边不会对不上。
       先只算「哪些 id 算数」，筛选要等排序之后才做（过滤条要排在筛选行后面）。 */
    const finKeep = (() => {
      if (!(ui.shelfFin && Number(ui.shelfFin.year) && Number(ui.shelfFin.month))) return null;
      const fy = Number(ui.shelfFin.year), fm = Number(ui.shelfFin.month);
      const ids = new Set(Object.keys(state.finished || {}).filter((bid) => {
        const d = finDateOf(Number((state.finished[bid] || {}).at) || 0);
        return d.getFullYear() === fy && d.getMonth() + 1 === fm;
      }));
      return { year: fy, month: fm, ids };
    })();
    const lastTitle = (getBook(state.lastRead) || {}).title;
    const shelfSub = !shelf.length
      ? '还没有藏卷 · 去书肆挑一卷，或导入本地卷'
      : `共藏 ${shelf.length} 卷 · ${lastTitle ? '最近读的是《' + esc(lastTitle) + '》' : '挑一卷，从今天读起'}`;
    let html = head('藏卷', 'MY SCROLLS', shelfSub, importBtn());
    /* 空着的时候不摆筛选和整理工具：没书可筛、可整理，摆出来只会让人以为操作坏了 */
    if (!shelf.length) {
      return html + `<div class="empty">${icon('book')}<p>藏卷还空着，去书肆挑一卷，或导入本地卷</p>
        <div class="empty-actions">
          <button class="btn btn-primary" data-go="store">逛逛书肆</button>
          <button class="btn btn-ghost" data-action="import-books">${icon('plus', 'ic-sm')} 导入本地卷</button>
        </div></div>`;
    }
    const last = getBook(state.lastRead);
    const pr = state.progress[state.lastRead] || { ch: 1, pct: 0 };
    if (last && state.shelf.includes(last.id)) {
      const bp = bookPct(last);
      const begun = !!state.progress[last.id] && (((pr.ch || 1) > 1) || bp > 0);
      const pctText = bp > 0 ? Math.max(1, Math.round(bp * 100)) : 0;
      html += `<div class="continue-card" data-action="continue-read" data-id="${last.id}">
        <div>${coverHtml(last)}</div>
        <div class="continue-info">
          <div class="muted" style="font-size:11px;letter-spacing:.16em;margin-bottom:6px">${begun ? '接 着 读' : '待 开 卷'}</div>
          <h3>${esc(last.title)}</h3>
          <div class="last">${esc(chapterList(last)[Math.max(0, Math.min((pr.ch || 1) - 1, chapterList(last).length - 1))].title)} · ${esc(last.author)}</div>
          <div class="progress-line"><i style="width:${Math.round(bp * 100)}%"></i></div>
          <div class="pct">${begun ? '已读 ' + pctText + '%　续卷' : '尚未开卷　开卷'} ${icon('right', 'ic-sm')}</div>
        </div>
      </div>`;
    }
    /* 标签筛选带上卷数，一眼看出每个分组有几卷；空分组点不动 */
    /* 自动分组：按真实进度算未读/在读/已读，和手动 tags 并行，不互相覆盖 */
    const autoGroup = (b) => {
      const pr = state.progress[b.id];
      if (!pr) return 'new';
      const total = Math.max(1, chapterList(b).length);
      const ch = Math.max(1, Number(pr.ch) || 1);
      if ((ch - 1 + (Number(pr.pct) || 0)) >= total) return 'read';
      return 'reading';
    };
    const tagN = (k) => {
      if (k === 'all') return shelf.length;
      if (k.indexOf('auto:') === 0) return shelf.filter((b) => autoGroup(b) === k.slice(5)).length;
      return shelf.filter((b) => state.bookTags[b.id] === k).length;
    };
    html += `<div class="chip-row shelf-filters">${[['all', '全部'], ['want', '想读'], ['reading', '在读'], ['done', '已读']].map(([k, l]) =>
      `<button class="chip ${ui.shelfFilter === k ? 'active' : ''}" data-action="set-shelf-filter" data-val="${k}" ${k !== 'all' && !tagN(k) ? 'disabled' : ''}>${l} ${tagN(k)}</button>`).join('')}</div>`;
    html += `<div class="chip-row shelf-autogroup"><span class="ag-label">自动</span>${[['new', '未读'], ['reading', '在读'], ['read', '已读']].map(([k, l]) =>
      `<button class="chip chip-sm ${ui.shelfFilter === 'auto:' + k ? 'active' : ''}" data-action="set-shelf-filter" data-val="auto:${k}" ${!tagN('auto:' + k) ? 'disabled' : ''}>${l} ${tagN('auto:' + k)}</button>`).join('')}</div>`;
    html += `<div class="chip-row shelf-sorts">${[['recent', '最近阅读'], ['manual', '自定义'], ['name', '书名'], ['added', '添加顺序'], ['readpct', '读成数'], ['listenpct', '听成数']].map(([k, l]) =>
      `<button class="chip ${ui.shelfSort === k ? 'active' : ''}" data-action="set-shelf-sort" data-val="${k}">${l}</button>`).join('')}</div>`;
    /* 过滤器挂着的时候得写明白「现在只看哪一批」，否则少了几卷会以为被删了 */
    const finPick = finKeep
      ? { year: finKeep.year, month: finKeep.month, n: shelf.filter((b) => finKeep.ids.has(b.id)).length }
      : null;
    if (finPick) html += `<div class="chip-row shelf-finbar">
      <span class="shelf-fin-tag">${finPick.year} 年 ${finPick.month} 月已竟</span>
      <span class="shelf-fin-n">架上还剩 ${finPick.n} 卷</span>
      <button class="chip chip-sm" data-action="clear-shelf-fin">看全部藏卷</button></div>`;
    html += `<div class="shelf-search${ui.shelfFt ? ' ft-on' : ''}">${icon('search', 'ic-sm')}<input id="shelfSearch" placeholder="${ui.shelfFt ? '搜正文，在所有已存本机的卷里找' : '搜书名 / 作者 / 分类'}" value="${esc(ui.shelfSearch || '')}" autocomplete="off"><button class="shelf-ft-btn ${ui.shelfFt ? 'active' : ''}" data-action="toggle-shelf-ft" title="不只是书名：到正文里找一句话" aria-pressed="${ui.shelfFt ? 'true' : 'false'}">全文</button><button class="shelf-search-clear" data-action="clear-shelf-search" title="清空" ${ui.shelfSearch ? '' : 'hidden'}>${icon('close', 'ic-sm')}</button></div>`;
    html += `<div id="shelfFt" class="shelf-ft" hidden></div>`;
    html += `<div class="shelf-toolbar"><h2 class="section-title">架上诸卷</h2>
      <div class="shelf-tools">
        <button class="btn btn-ghost btn-sm shelf-organize" data-action="toggle-edit">${icon('settings', 'ic-sm')} <span>整理</span></button>
        <div class="view-toggle">
          <button class="${state.viewMode === 'grid' ? 'active' : ''}" data-action="toggle-view" data-val="grid" title="网格">${icon('gridview', 'ic-sm')}</button>
          <button class="${state.viewMode === 'list' ? 'active' : ''}" data-action="toggle-view" data-val="list" title="列表">${icon('listview', 'ic-sm')}</button>
        </div>
        ${state.viewMode === 'grid' ? `<div class="view-toggle density-toggle">
          <button class="${state.density === 'cozy' ? 'active' : ''}" data-action="set-density" data-val="cozy" title="舒适 · 大封面">舒</button>
          <button class="${state.density === 'compact' ? 'active' : ''}" data-action="set-density" data-val="compact" title="紧凑 · 宽屏更多列">紧</button>
        </div>` : ''}
      </div></div>`;
    /* 比较器里原来每次都线性查 getBook / indexOf，几百卷时是 O(n² log n)。
       先把排序用到的字段建成 Map，比较器只读表。 */
    const shelfPos = new Map((state.shelf || []).map((id, i) => [id, i]));
    const sortMeta = new Map(shelf.map((it) => {
      const g = getBook(it.id) || it;
      const rp = bookPct(g);
      const lp = listenPctNumOf(g) / 100;
      return [it.id, {
        title: g.title || it.title || '',
        pinned: state.pinned.includes(it.id) ? 1 : 0,
        pos: shelfPos.has(it.id) ? shelfPos.get(it.id) : 0,
        updated: (state.progress[it.id] || {}).updated || 0,
        readPct: rp, readHas: rp > 0 ? 1 : 0,
        listenPct: lp, listenHas: lp > 0 ? 1 : 0
      }];
    }));
    let order = shelf.slice().sort((a, b) => {
      const x = sortMeta.get(a.id), y = sortMeta.get(b.id);
      if (x.pinned !== y.pinned) return y.pinned - x.pinned;
      if (ui.shelfSort === 'name') return x.title < y.title ? -1 : 1;
      if (ui.shelfSort === 'added') return x.pos - y.pos;
      if (ui.shelfSort === 'manual') return x.pos - y.pos;
      /* 按成数排只用「算得清」的那把尺子：读墨看 bookPct、听墨看 listenPctNumOf，
         与卡片、卷详情、墨斋同源；没开卷 / 没听位 / 算不清的排在后面，不替用户估数。 */
      if (ui.shelfSort === 'readpct' || ui.shelfSort === 'listenpct') {
        const key = ui.shelfSort === 'readpct' ? 'readPct' : 'listenPct';
        const has = ui.shelfSort === 'readpct' ? 'readHas' : 'listenHas';
        if (x[has] !== y[has]) return y[has] - x[has];
        if (x[has] && x[key] !== y[key]) return y[key] - x[key];
        return y.updated - x.updated;
      }
      return y.updated - x.updated;
    });
    if (ui.shelfFilter === 'all') { /* 不过滤 */ }
    else if (ui.shelfFilter.indexOf('auto:') === 0) {
      const want = ui.shelfFilter.slice(5);
      order = order.filter((b) => autoGroup(b) === want);
    } else order = order.filter((b) => state.bookTags[b.id] === ui.shelfFilter);
    /* 「某一月已竟」的过滤：跟标签筛选叠着用也没关系，两个条件同时满足才留 */
    if (finKeep) order = order.filter((b) => finKeep.ids.has(b.id));
    /* 搜索不在这里裁 order：重渲染若按关键词删卡片，之后删字放宽搜索就再也恢复不了。
       统一由 applyShelfSearch 切 hidden，DOM 里始终保留当前分组的全部卡片。 */
    ui.shelfVisibleIds = order.map((b) => b.id);
    pruneShelfPick();
    /* 手动排序只在「全部 + 没搜索 + 不在整理」时开启：筛掉一部分还敢拖，落点算不准，
       一松手被筛掉的卷会跑到别处去。 */
    const canDrag = ui.shelfSort === 'manual' && !ui.editMode && ui.shelfFilter === 'all' && !ui.shelfSearch && !finPick;
    if (ui.shelfSort === 'manual') {
      html += `<div class="shelf-drag-hint">${canDrag
        ? '拖住封面左上角的把手换位置 · 置顶的卷始终排在最前'
        : '把筛选切回「全部」、清掉搜索，才能拖动排序'}</div>`;
    }
    if (ui.shelfSort === 'readpct' || ui.shelfSort === 'listenpct') {
      html += `<div class="shelf-drag-hint">${ui.shelfSort === 'readpct'
        ? '按读墨成数从高到低排，置顶的卷仍排最前；没开卷或算不清的排在后面，不替你估。'
        : '按听墨成数从高到低排，置顶的卷仍排最前；没听过或算不清的排在后面，不替你估。'}</div>`;
    }
    if (!order.length) {
      /* 筛着某一月却一卷都没有：是那一月读完的卷都下架了，不是「分组空着」 */
      html += finPick
        ? `<div class="empty">${icon('shelf')}<p>${finPick.year} 年 ${finPick.month} 月读完的卷，这会儿都不在架上了</p>
          <button class="btn btn-ghost" data-action="clear-shelf-fin">看全部藏卷</button></div>`
        : `<div class="empty">${icon('search')}<p>这个分组还空着，长按卷册可批量理卷</p>
        <button class="btn btn-ghost" data-action="set-shelf-filter" data-val="all">看全部</button></div>`;
    } else {
      html += `<div id="shelfBooks">` + (state.viewMode === 'grid'
        ? `<div class="book-grid density-${esc(state.density || 'cozy')}${canDrag ? ' drag-on' : ''}">${order.map((b) => bookCard(b, {
            shelf: true, edit: ui.editMode, drag: canDrag,
            badge: b.status === '连载' && (state.progress[b.id] || {}).updated ? '有更新' : ''
          })).join('')}</div>`
        : `<div class="book-list${canDrag ? ' drag-on' : ''}">${order.map((b, i) => bookRow(b, i, { shelf: true, edit: ui.editMode, drag: canDrag })).join('')}</div>`) + `</div>`;
      html += `<div id="shelfNoMatch" class="empty" hidden>${icon('search')}<p>没找到匹配的卷</p><button class="btn btn-ghost" data-action="clear-shelf-search">清空搜索</button></div>`;
    }
    if (ui.editMode) {
      const n = ui.selected.size;
      const vis = ui.shelfVisibleIds;
      const allSel = vis.length > 0 && vis.every((x) => ui.selected.has(x));
      html += `<div class="edit-bar">
        <div class="edit-count">已选 <b>${n}</b> 卷 · 共 ${shelf.length} 卷</div>
        <div class="edit-actions">
          <button class="btn btn-ghost btn-sm" data-action="select-all">${allSel ? '取消全选' : '全选'}</button>
          <button class="btn btn-primary btn-sm" data-action="open-shelf-actions" ${n ? '' : 'disabled'}>${icon('settings', 'ic-sm')} 批量操作 (${n})</button>
          <button class="btn btn-ghost btn-sm" data-action="toggle-edit">完成</button>
        </div>
      </div>`;
    }
    return html;
  }

  /* ---------- 页面：书肆 ---------- */
  function bannerHtml() {
    const b = D.BANNERS[ui.banner];
    const bk = getBook(b.book);
    return `<div class="banner" style="background:linear-gradient(105deg,${b.color},${b.color2})">
      ${bannerArt(b, ui.banner)}
      <div style="position:absolute;inset:0;z-index:0;background:linear-gradient(90deg,rgba(12,16,14,.58) 30%,rgba(12,16,14,.08))"></div>
      <div class="banner-inner">
        <div class="banner-tag">${esc(b.tag)}</div>
        <h2>${esc(b.title)}</h2><p>${esc(b.sub || '')}</p>
        <button class="btn btn-primary btn-sm" data-action="open-book" data-id="${b.book}">开卷细读 ${icon('right', 'ic-sm')}</button>
      </div>
      ${bk ? `<div class="banner-cover" data-action="open-book" data-id="${bk.id}">${coverHtml(bk)}</div>` : ''}
      <div class="banner-dots" role="group" aria-label="书肆推荐切换">${D.BANNERS.map((bn, i) => `<button type="button" class="banner-dot${i === ui.banner ? ' active' : ''}" data-action="banner-dot" data-val="${i}" aria-current="${i === ui.banner ? 'true' : 'false'}" aria-label="第 ${i + 1} 卷：${esc(bn.title)}"></button>`).join('')}</div>
    </div>`;
  }
  /* 分类与榜单并入书肆，用页签切换（子路由 store/category、store/rank） */
  function storeHtml(tab) {
    const desc = {
      home: '每日一卷 · 一卷一世界',
      category: '按心绪挑一卷',
      rank: '长卷短卷，各有所宜'
    }[tab] || '每日一卷 · 一卷一世界';
    const tabs = `<div class="store-tabs">${[
      ['home', '推荐', 'scroll', ''],
      ['category', '分类', 'grid', 'category'],
      ['rank', '卷榜', 'rank', 'rank']
    ].map(([k, label, ic, path]) =>
      `<button class="store-tab ${tab === k ? 'active' : ''}" data-go="store${path ? '/' + path : ''}">${icon(ic, 'ic-sm')}<span>${label}</span></button>`).join('')}</div>`;
    return head('书肆', 'INK MARKET', desc) + tabs +
      (tab === 'category' ? pageCategory() : tab === 'rank' ? pageRank() : pageStore());
  }
  /* ---------- 藏卷搜索：直接切 hidden，不重渲染，保住输入焦点与滚动位置 ---------- */
  let shelfSearchTimer = null, noteSearchTimer = null;
  /* 整理模式的选择集只能包含「此刻看得见」的卷：筛了标签、批量改了标记、搜了关键词之后，
     被筛掉的卷若还留在集合里，编辑条会写「已选 3 卷」屏幕上却只有 1 卷，
     再点「移出藏卷」就把屏幕外那几卷一起移走了（笔记多选早已这样收敛）。 */
  function pruneShelfPick() {
    if (!ui.selected || !ui.selected.size) return;
    const keep = new Set(ui.shelfVisibleIds || []);
    Array.from(ui.selected).forEach((x) => { if (!keep.has(x)) ui.selected.delete(x); });
  }
  function applyShelfSearch(v) {
    ui.shelfSearch = v || '';
    const q = ui.shelfSearch.toLowerCase();
    const vis = [];
    $$('[data-shelf-card]').forEach((el) => {
      const hit = !q || (el.dataset.st || '').includes(q) || (el.dataset.sa || '').includes(q) || (el.dataset.sc || '').includes(q);
      el.hidden = !hit;
      if (hit) vis.push(el.dataset.id);
    });
    ui.shelfVisibleIds = vis; /* 整理/全选只作用于当前可见的卷 */
    pruneShelfPick();
    /* 一搜索就把把手收起来：画面上只剩几卷还让人拖，落点算不准，
       松手可能把没显示的卷挤到别处。清空搜索后把手自己回来。 */
    const wrap = $('#shelfBooks');
    if (wrap) wrap.classList.toggle('drag-off', !!q);
    const empty = $('#shelfNoMatch');
    if (empty) empty.hidden = vis.length > 0 || !q;
    const clr = $('.shelf-search-clear');
    if (clr) clr.hidden = !ui.shelfSearch;
  }

  /* ---------- 书架手动排序：按住把手拖动换位置 ---------- */
  /* 用 Pointer 事件自己实现，不靠 HTML5 拖放——那套在触屏上根本不触发。
     拖动时原卡片留在原位当占位（半透明），另起一个 fixed 的影分身跟着手指走；
     每移动一次就按「离指针最近的格子」把原卡片插进去，松手时读一遍 DOM 顺序。
     置顶的卷永远排在前面：落点若跨过置顶区，会在落盘时被收回置顶区之后。 */
  let shelfDrag = null;
  function shelfCardsIn(grid) {
    return Array.from((grid || document).querySelectorAll('[data-shelf-card]')).filter((el) => !el.hidden);
  }
  function shelfDragStart(card, ev) {
    const rect = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.classList.add('shelf-ghost');
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    ghost.removeAttribute('data-action');
    /* 影分身只是「看着像」：把身份属性摘掉，免得被搜索/选择器当成真的第五张卡 */
    ghost.removeAttribute('data-shelf-card');
    ghost.removeAttribute('data-id');
    document.body.appendChild(ghost);
    card.classList.add('shelf-src');
    shelfDrag = {
      card, ghost,
      dx: ev.clientX - rect.left,
      dy: ev.clientY - rect.top,
      moved: false
    };
    document.body.classList.add('shelf-dragging');
    window.addEventListener('pointermove', shelfDragMove, { passive: true });
    window.addEventListener('pointerup', shelfDragEnd);
    window.addEventListener('pointercancel', shelfDragEnd);
  }
  function shelfDragMove(ev) {
    if (!shelfDrag) return;
    const { card, ghost, dx, dy } = shelfDrag;
    ghost.style.left = (ev.clientX - dx) + 'px';
    ghost.style.top = (ev.clientY - dy) + 'px';
    shelfDrag.moved = true;
    const grid = card.parentElement;
    const list = shelfCardsIn(grid).filter((el) => el !== card);
    if (!list.length) return;
    let best = null, bestD = Infinity;
    list.forEach((el) => {
      const r = el.getBoundingClientRect();
      const d = Math.hypot(r.left + r.width / 2 - ev.clientX, r.top + r.height / 2 - ev.clientY);
      if (d < bestD) { bestD = d; best = el; }
    });
    if (!best) return;
    const r = best.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    /* 上下差得多就按「在目标上沿还是下沿」判，同一行里则按左右判 */
    const before = Math.abs(ev.clientY - cy) > r.height / 4 ? ev.clientY < cy : ev.clientX < cx;
    if (before ? card.nextElementSibling === best : card.previousElementSibling === best) return;
    grid.insertBefore(card, before ? best : best.nextSibling);
  }
  function shelfDragEnd() {
    window.removeEventListener('pointermove', shelfDragMove);
    window.removeEventListener('pointerup', shelfDragEnd);
    window.removeEventListener('pointercancel', shelfDragEnd);
    document.body.classList.remove('shelf-dragging');
    const d = shelfDrag;
    shelfDrag = null;
    if (!d) return;
    if (d.ghost) d.ghost.remove();
    if (d.card) d.card.classList.remove('shelf-src');
    if (!d.moved) return;
    commitShelfOrder(d.card);
  }
  /* 把 DOM 里的顺序写回 state.shelf。置顶的卷稳定地提到最前，
     其它保持用户拖的样子；写完重排一次让画面与存档一致。 */
  function commitShelfOrder(card, focusId) {
    const grid = (card && card.parentElement) || $('#shelfBooks');
    const ids = shelfCardsIn(grid).map((el) => el.dataset.id).filter(Boolean);
    if (!ids.length) return;
    const pinnedSet = new Set(state.pinned || []);
    const head = ids.filter((id) => pinnedSet.has(id));
    const tail = ids.filter((id) => !pinnedSet.has(id));
    const next = head.concat(tail);
    /* 筛掉/搜索时 DOM 里只有一部分卷：把没在画面上的卷按原相对顺序补在末尾，
       绝不因为一次拖拽把它们从藏卷里删掉 */
    const seen = new Set(next);
    (state.shelf || []).forEach((id) => { if (!seen.has(id) && getBook(id)) { seen.add(id); next.push(id); } });
    const changed = next.length !== state.shelf.length || next.some((id, i) => state.shelf[i] !== id);
    if (!changed) return;
    state.shelf = next;
    save();
    /* 键盘移动时说清落在第几卷；拖动时不必每帧报数，松手给一句就好 */
    toast(focusId
      ? `《${(getBook(focusId) || {}).title || ''}》已移到第 ${next.indexOf(focusId) + 1} 卷`
      : '已按你的顺序排好');
    rerender();
    /* 键盘移动后把焦点还给同一张卡片的把手，不然焦点掉回页首，下一步就没法接着按了 */
    if (focusId) requestAnimationFrame(() => {
      const el = document.querySelector(`[data-shelf-card][data-id="${focusId}"] [data-shelf-grip]`);
      if (el) el.focus();
    });
  }
  /* 键盘也能排：把手是按钮，聚焦后按方向键一格一格挪 */
  document.addEventListener('keydown', (e) => {
    const grip = e.target.closest && e.target.closest('[data-shelf-grip]');
    if (!grip) return;
    const dir = (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1
      : (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    const card = grip.closest('[data-shelf-card]');
    if (!card) return;
    const sib = dir < 0 ? card.previousElementSibling : card.nextElementSibling;
    if (!sib || !sib.matches('[data-shelf-card]')) return;
    card.parentElement.insertBefore(dir < 0 ? card : sib, dir < 0 ? sib : card);
    commitShelfOrder(card, card.dataset.id);
  });
  /* 只有按在把手上才开始拖：否则整张卡片是「打开这一卷」，一碰就跑不好用 */
  document.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest && e.target.closest('[data-shelf-grip]');
    if (!grip || e.button > 0) return;
    /* 搜索中/整理中一律不接拖拽（把手这时本该是藏起来的，这里再兜一层） */
    if (ui.shelfSearch || ui.editMode) return;
    const card = grip.closest('[data-shelf-card]');
    if (!card) return;
    e.preventDefault();
    shelfDragStart(card, e);
  }, { passive: false });


  /* 书架搜索原先只认书名/作者/分类。想找「那句写在哪个卷里」得一本本点开翻——
     这里把本机有正文的卷全扫一遍：本地卷、内置卷、在线卷已缓存的部分都算，
     没有正文的卷直接跳过并在结果里说明，不假装「全书都搜过了」。 */
  let ftToken = 0;
  function ftParasFor(b, rec) {
    const total = chapterList(b).length;
    const got = loadedParas(b, rec);
    if (got.length) return got;
    return new Array(total).fill(null);
  }
  function ftSnippet(p, ql) {
    const idx = p.toLowerCase().indexOf(ql);
    if (idx < 0) return '';
    const len = ql.length;
    const s = Math.max(0, idx - 18), e = Math.min(p.length, idx + len + 22);
    const raw = (s > 0 ? '…' : '') + p.slice(s, e) + (e < p.length ? '…' : '');
    /* 先转义再插标记：片段里可能带 < >，直接落 HTML 就成了注入点 */
    const mark = (str) => str.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const pre = mark(raw.slice(0, idx - s + (s > 0 ? 1 : 0)));
    const hit = mark(raw.slice(idx - s + (s > 0 ? 1 : 0), idx - s + (s > 0 ? 1 : 0) + len));
    const post = mark(raw.slice(idx - s + (s > 0 ? 1 : 0) + len));
    return pre + '<mark>' + hit + '</mark>' + post;
  }
  async function runShelfFulltext(q) {
    const box = $('#shelfFt');
    if (!box) return;
    const wrap = $('#shelfBooks');
    const my = ++ftToken;
    ui.ftQ = q || '';
    const clean = (q || '').trim();
    if (clean.length < 2) {
      box.hidden = true; box.innerHTML = '';
      if (wrap) wrap.hidden = false;
      ui.ftBusy = false;
      return;
    }
    box.hidden = false;
    if (wrap) wrap.hidden = true;
    const books = (state.shelf || []).map(getBook).filter(Boolean);
    const ql = clean.toLowerCase();
    const groups = [];
    let total = 0, scanned = 0, noText = 0;
    ui.ftBusy = true;
    box.innerHTML = `<div class="ft-status" id="ftStatus">正在检索…</div>`;
    for (let bi = 0; bi < books.length; bi++) {
      /* box 不在文档里说明已经离开书架页：别再白扫剩下的卷 */
      if (my !== ftToken || !box.isConnected) return;
      const b = books[bi];
      scanned += 1;
      if (b.kind !== 'comic') {
        /* 内置卷正文平时是「用到哪一章才载入」，不预取的话整本都会是空的。
           取第 1 章会顺带把整本分片载进来（返回值用不上，只借这个动作）。 */
        if (!b.local && !b.online) {
          try { await SRC.getChapter(b.id, 1); } catch (e) { /* 取不到就按没正文算 */ }
        }
        let rec = contentCache[b.id];
        const chTotal = chapterList(b).length;
        const inMem = rec && rec.chapters ? rec.chapters.filter((c) => c && c.paras && c.paras.length).length : 0;
        /* 本机副本可能比内存里那份全（离线全书存下的、本地卷的正文都在 IDB 里），
           缺章时补读一次；内存里已有的章更「新」，覆盖回去 */
        if (inMem < chTotal) {
          try {
            const r = await loadContent(b.id);
            if (r && Array.isArray(r.chapters)) {
              const base = { id: b.id, chapters: r.chapters.slice() };
              if (rec && rec.chapters) rec.chapters.forEach((c, i) => { if (c && c.paras && c.paras.length) base.chapters[i] = c; });
              rec = base;
            }
          } catch (e) { /* 读不出来就只搜内存里那部分 */ }
        }
        const chs = ftParasFor(b, rec);
        const titles = chapterList(b);
        const hits = [];
        for (let ci = 0; ci < chs.length && hits.length < 6; ci++) {
          const paras = chs[ci];
          if (!paras || !paras.length) continue;
          let inCh = 0;
          for (let pi = 0; pi < paras.length && inCh < 2; pi++) {
            const p = String(paras[pi] || '');
            if (!p || p.toLowerCase().indexOf(ql) < 0) continue;
            const t = (titles[ci] || {}).title || '';
            /* 章名本身已带「第 X 章」时不再重复前缀，免得写成「第 2 章 · 第二章 剑来」 */
            const label = /^\s*第\s*[0-9一二三四五六七八九十百千零〇两]+\s*[章回节篇]/.test(t)
              ? t
              : '第 ' + (ci + 1) + ' 章' + (t ? ' · ' + t : '');
            hits.push({ ch: ci + 1, pi, label, frag: ftSnippet(p, ql) });
            inCh += 1;
            total += 1;
            if (total >= 150) break;
          }
          if (total >= 150) break;
        }
        if (hits.length) groups.push({ b, hits });
        else if (!chs.some(Boolean)) noText += 1;
      }
      const st = $('#ftStatus');
      if (st) st.textContent = `正在检索… 已看 ${scanned}/${books.length} 卷` + (total ? ` · 命中 ${total} 处` : '');
      /* 每卷让出一帧：几百卷连着扫会把主线程占满，滚动和输入都卡 */
      await new Promise((r) => setTimeout(r, 0));
      if (total >= 150) break;
    }
    if (my !== ftToken) return;
    ui.ftBusy = false;
    if (!groups.length) {
      box.innerHTML = `<div class="ft-empty">${icon('search')}<p>${noText === books.length
        ? '架上的卷都还没有正文在本机'
        : '没有哪一卷正文里有「' + esc(clean) + '」'}</p>
        <small>${noText ? noText + ' 卷没有正文在本机，没参与检索（在线卷可先「离线全书」）' : '试试更短的词，或换一处印象深的句子'}</small></div>`;
      return;
    }
    box.innerHTML = `<div class="ft-status">${groups.length} 卷共 ${total} 处匹配${total >= 150 ? '（只列前 150 处）' : ''}${noText ? ' · ' + noText + ' 卷没有正文，未参与' : ''}</div>`
      + groups.map((g) => `<div class="ft-group">
          <div class="ft-book">《${esc(g.b.title)}》<span>${g.hits.length} 处</span></div>
          ${g.hits.map((h) => `<button class="ft-hit" data-action="ft-jump" data-id="${esc(g.b.id)}" data-val="${h.ch}:${h.pi}">
            <span class="ft-ch">${esc(h.label)}</span>
            <span class="ft-frag">${h.frag}</span></button>`).join('')}
        </div>`).join('');
  }
  function jumpToFtHit(bid, spec) {
    const parts = String(spec || '').split(':');
    const ch = Number(parts[0]) || 1, pi = Number(parts[1]) || 0;
    ui.pendingHit = { book: bid, ch, pi };
    if (state.shelf.includes(bid)) { /* 已在架上 */ }
    const target = '#/reader/' + bid + '/' + ch;
    if (location.hash === target) { render(); return; }
    location.hash = target;
  }

  /* 翻页模式只记「这一屏第一个字在整章的第几个字」，折算成段号要先把翻页正文
     前面那两行（书名 + 章标题）的字数补上 —— flipItems() 就是这么拼的。
     折算不出来（字数对不上、落在标题页）就返回 -1，不猜 */
  function paraAtChar(b, ch, co) {
    const n = Number(co);
    if (!(n >= 0)) return -1;
    const chs = chapterList(b);
    if (!chs[ch - 1]) return -1;
    let acc = (b.title + ' · ' + b.author + String(chs[ch - 1].title)).length;
    if (n < acc) return -1;
    const ps = paragraphs(b, ch - 1);
    for (let i = 0; i < ps.length; i += 1) {
      if (acc + ps[i].length > n) return i;
      acc += ps[i].length;
    }
    return -1;
  }
  /* 「接着读」行里那句「读到……」：上次停下的那一段的头几个字。
     搁了一个月的卷，光看章号想不起来读到哪儿；给半句话就想起来了。
     只在正文此刻就取得到时才写——在线源还没缓存正文时，paragraphs() 会塞一句
     「这一章暂未取到正文」当正文，那不能冒充摘录。 */
  const excerptCache = new Map();
  function readExcerpt(b, ch, pi, co) {
    if (!b || !hasChapterBody(b, ch)) return '';
    const hasPi = Number(pi) >= 0;
    const key = b.id + ':' + ch + ':' + (hasPi ? 'p' + pi : 'c' + co);
    if (excerptCache.has(key)) return excerptCache.get(key);
    let out = '';
    try {
      const i = hasPi ? Number(pi) : paraAtChar(b, ch, co);
      if (i >= 0) {
        const t = String(paragraphs(b, ch - 1)[i] || '').replace(/\s+/g, ' ').trim();
        /* 太短的段（「※※※」「（本章完）」这类）说不清读了什么，宁可不写 */
        if (t.length >= 6) out = t.slice(0, 30) + (t.length > 30 ? '…' : '');
      }
    } catch (e) { out = ''; }
    if (excerptCache.size > 60) excerptCache.clear();
    excerptCache.set(key, out);
    return out;
  }
  /* 听位里「听到第几章第几句」：只有真的开过口才认。
     写 listenPos 的时机是「每句念完」，所以第一章第一句也会留下一条
     {ch:1, sentIndex:0}——那等于还没开始，连卷把它捎上时也不该说「听到这儿」。 */
  function listeningNowOf(b, total) {
    const pos = (state.listenPos || {})[b.id];
    if (!pos) return null;
    const ch = Math.max(1, Math.min(total, Math.round(Number(pos.ch) || 1)));
    const sent = Math.max(0, Math.round(Number(pos.sentIndex) || 0));
    if (ch === 1 && sent === 0) return null;
    return { ch, sent, at: Number(pos.updated) || 0, ci: Math.max(0, Number(pos.charIndex) || 0) };
  }
  /* 这一卷听过多久：listenBooks 里按卷记的秒数。
     listenSeconds 是总账，只说得清「一共听了多久」，
     说不清「这一卷搭进去多少工夫」——卷详情、书架上那枚印要的是后者。 */
  function listenSecOf(id) {
    return Math.max(0, Number((state.listenBooks || {})[id]) || 0);
  }
  /* 「听的时候」那一句：不到一分钟干脆不写（听了一句就走的，不必当账记） */
  function listenSpanText(id) {
    const s = listenSecOf(id);
    return s >= 60 ? durText(s) : '';
  }
  /* 「这一卷听了几成」只有一把尺子：listenBookPct（按整卷字数算）。
     书架、卷详情、墨斋、书肆拿「记下的听位」问它，听卷页底栏那根条拿「此刻念到的字」问它，
     都落到 listenPctNumAt 这一个函数上——一处说 17%、另一处说 42% 的旧毛病不会再回来。
     第一章第一句（还没开过口）一律不摆，最低 1%，不印「已听约 0%」那种像账坏了的话。
     返回 0 表示「这句不该写」：调用方各自决定收成文字，还是把整行藏起来。 */
  function listenPctNumAt(b, ch, ci, sent) {
    if (!b) return 0;
    const c = Math.max(1, Math.round(Number(ch) || 1));
    const n = Math.max(0, Number(ci) || 0);
    const s = Math.max(0, Math.round(Number(sent) || 0));
    if (c === 1 && s === 0 && n === 0) return 0;
    return Math.max(1, Math.min(100, Math.round(listenBookPct(b, c, n) * 100)));
  }
  /* 五处静态展示读的是「记下的那笔账」：换机并来的备份、清过听位的卷都认这本账。 */
  function listenPctNumOf(b) {
    if (!b) return 0;
    const p = (state.listenPos || {})[b.id] || {};
    if (!p.ch) return 0;
    return listenPctNumAt(b, p.ch, p.charIndex, p.sentIndex);
  }
  function listenPctOf(b) {
    const n = listenPctNumOf(b);
    return n ? '已听约 ' + n + '%' : '';
  }
  /* 听卷页是「正在念」的那一屏，得跟着耳朵走：手动换章会把旧听位清掉，
     从目录点回第一章重听时账还停在第三章——只认账的话，这根条会凭空消失或说错地方。
     收卷时 listenStopAll 会强制把账落到当前这一句，那时两边又合成同一个数。 */
  function listenPctNow() {
    if (!listen.active) return 0;
    const b = getBook(listen.bookId); if (!b) return 0;
    return listenPctNumAt(b, listen.ch, listen.charIndex, listen.sentIndex);
  }
  /* 听位的 charIndex 是「整章里第几个字」，坐标跟听书自己拼的 parts
     （章标题 + 各段，段间补一个换行）一致；翻页模式那个 co 前面还多一轮
     「书名 · 作者」，交给 paraAtChar 会整体前移一段，所以这里另算一遍。 */
  function listenParaOf(b, ch, ci) {
    if (!b || !hasChapterBody(b, ch)) return -1;
    const chs = chapterList(b);
    if (!chs[ch - 1]) return -1;
    const n = Number(ci);
    if (!(n >= 0)) return -1;
    const parts = [chs[ch - 1].title].concat(paragraphs(b, ch - 1));
    let pos = 0, hit = -1;
    for (let j = 0; j < parts.length; j += 1) {
      if (pos <= n) hit = j; else break;
      pos += String(parts[j] || '').length + 1;
    }
    return hit >= 1 ? hit - 1 : -1; /* parts[0] 是章标题，不是正文段 */
  }
  /* 「接着听」行里那句「听到……」：上一轮取的是**含听位那一段的头 30 字**，
     于是停在段中间的人被带回段头——明明停在「他却笑了」，行里写的还是这一段的开头，
     摘录与真正的听位各说一处。听书本来就是一句一句念的，这里按听书自己的切句
     （listenSplit，与浮层里那句「跟着耳朵走」的字同一套）取出此刻正在念的那一句。
     太短的句子（「「好。」」「他说。」）单摆出来像句废话，往后并同段的几句凑到 16 字；
     再长就截到 64 字——整段塞进一行反而看不出停在哪。停在章名上（刚换章还没开口）
     不算「听到」，从正文第一句起说。 */
  const listenExCache = new Map();
  function listenExcerptOf(b, ch, ci, sent) {
    if (!b || !hasChapterBody(b, ch)) return '';
    const chs = chapterList(b);
    if (!chs[ch - 1]) return '';
    const n = Number(ci);
    const sIdx = Number(sent);
    const key = b.id + ':' + ch + ':' + (n >= 0 ? 'c' + n : 's' + sIdx);
    if (listenExCache.has(key)) return listenExCache.get(key);
    let out = '';
    try {
      const parts = [chs[ch - 1].title].concat(paragraphs(b, ch - 1));
      const sents = listenSplit(parts);
      let at = -1;
      if (n >= 0) {
        for (let i = 0; i < sents.length; i += 1) {
          if (sents[i].start <= n) at = i; else break;
        }
      }
      if (at < 0 && sIdx >= 0 && sIdx < sents.length) at = sIdx;
      /* 句子的 start 是整章偏移；落在章标题那一句（parts[0]）上就往正文走 */
      while (at >= 0 && at < sents.length && sents[at].para === 0) at += 1;
      if (at >= 0 && at < sents.length) {
        let txt = '';
        const p0 = sents[at].para;
        for (let i = at; i < sents.length && i < at + 4 && sents[i].para === p0; i += 1) {
          txt += String(sents[i].t || '');
          if (txt.replace(/\s+/g, '').length >= 16) break;
        }
        txt = txt.replace(/\s+/g, ' ').trim();
        if (txt.length > 64) txt = txt.slice(0, 64) + '…';
        /* 并到一半停下来的（长句按逗号切、段尾没句号）末尾补一个省略号：
           不补的话「听到「三更天的时候竹叶上积了水，四更天…，」」看着像漏字 */
        else if (txt && !/[。！？…；!?;」』”"]$/.test(txt)) txt += '…';
        out = txt;
      }
    } catch (e) { out = ''; }
    /* 切句万一出岔子（正文异常、整章只有一句不像话的标题），退回旧办法给段首那半句 */
    if (!out) out = readExcerpt(b, ch, listenParaOf(b, ch, ci));
    if (listenExCache.size > 60) listenExCache.clear();
    listenExCache.set(key, out);
    return out;
  }
  function listenChapterChars(b, ch) {
    if (!hasChapterBody(b, ch)) return 0;
    const ps = paragraphs(b, ch - 1);
    let n = 0;
    for (let i = 0; i < ps.length; i += 1) n += String(ps[i] || '').length + 1;
    return n;
  }
  /* 听行那根条按整卷算，与读行同一个口径：(已听完的章 + 本章听了几成) / 总章数。
     原先条只按章内算——同一屏里上一条说「这一卷读了多久」、下一条说「这一章听了多久」，
     两根长度一样高的条却不是一个意思，读者会把它们横着比。
     章内几成按字数算：listenChapterChars 的数各段加段间一个换行（与 listenLoadText 的
     拼法一致），章标题那几字不在里面，所以折算前要先把标题占的位置扣掉。
     正文还没取到（clen 为 0）时退成「前 ch-1 章」——那个数照样成立，只是更保守。 */
  function listenBookPct(b, ch, ci) {
    const total = Math.max(1, chapterList(b).length);
    const c = Math.max(1, Math.min(total, Math.round(Number(ch) || 1)));
    const clen = listenChapterChars(b, c);
    const chs = chapterList(b);
    const base = chs[c - 1] ? String(chs[c - 1].title || '').length + 1 : 0;
    const inner = clen > 0
      ? Math.max(0, Math.min(1, (Math.max(0, Number(ci) || 0) - base) / clen)) : 0;
    return Math.max(0, Math.min(1, (c - 1 + inner) / total));
  }
  /* 「从这一段听起」：把「第几段第几个字」折成整章的字符位置。
     听卷的句子起点是按 parts（章标题 + 各段，段间补一个换行）算出来的，
     这里必须一个字不差地照同一个拼法算，差一个字就会落到上一句 / 下一句去 */
  function listenCharOf(b, ch, pi, off) {
    if (!b || !hasChapterBody(b, ch)) return -1;
    const chs = chapterList(b);
    if (!chs[ch - 1]) return -1;
    const ps = paragraphs(b, ch - 1);
    const i = Number(pi);
    if (!(i >= 0) || i >= ps.length) return -1;
    let pos = String(chs[ch - 1].title || '').length + 1;
    for (let j = 0; j < i; j += 1) pos += String(ps[j] || '').length + 1;
    const o = Math.max(0, Math.min(String(ps[i] || '').length, Math.round(Number(off) || 0)));
    return pos + o;
  }
  function readOnRowHtml(r) {
    const pct = Math.max(1, Math.round(r.pct * 100));
    const ago = readAgo(r.at);
    const ex = readExcerpt(r.b, r.ch, r.pi, r.co);
    return `<button class="read-on-row" data-action="continue-read" data-id="${esc(r.b.id)}"
      title="接着读《${esc(r.b.title)}》· 第 ${r.ch} 章${ago ? ' · ' + ago + '翻过' : ''}">
      <span class="ro-cover">${coverHtml(r.b)}</span>
      <span class="ro-info">
        <b class="ro-name">《${esc(r.b.title)}》</b>
        <small class="ro-meta">第 ${r.ch} 章 / 共 ${r.total} 章 · 已读 ${pct}%</small>
        ${ex ? `<small class="ro-excerpt">读到「${esc(ex)}」</small>` : ''}
        <i class="ro-bar"><i style="width:${pct}%"></i></i>
      </span>
      <span class="ro-side">${ago ? `<i class="ro-ago">${ago}</i>` : ''}<span class="ro-go">接着读</span></span>
    </button>`;
  }
  /* 只听不读的那一卷：听书中途不再往 state.progress 写，只写 listenPos，
     所以纯听的卷原先在书肆首页一个入口都没有，得进藏卷找封面上的「听」印。 */
  function listenOnRowHtml(r) {
    const ago = listenAgo(r.at);
    /* 摘录跟着听位走：听书一句一句念，停在哪句就摘哪句，不退回段头 */
    const ex = listenExcerptOf(r.b, r.ch, r.ci, r.sent);
    /* 整卷口径：听行的条与百分比跟读行一样说「这一卷听了几成」。
       能走到这一行就说明开过口（listeningNowOf 挡掉了第一章第一句），
       所以最低也写 1%——不写「已听约 0%」那种看着像没开始的话 */
    const pct = Math.max(1, Math.min(100, Math.round(listenBookPct(r.b, r.ch, r.ci) * 100)));
    /* 行里那两行字已经排满（章号 + 成数 + 摘录），「这一卷听了多久」放进 title：
       手机上看不到 title，但同一条账在卷详情里摆着，不靠它活着 */
    const span = listenSpanText(r.b.id);
    return `<button class="read-on-row is-listen" data-action="listen-resume" data-id="${esc(r.b.id)}" data-val="${r.ch}"
      title="接着听《${esc(r.b.title)}》· 第 ${r.ch} 章 第 ${r.sent + 1} 句${span ? ' · 本卷听了 ' + span : ''}${ago ? ' · ' + ago + '听过' : ''}">
      <span class="ro-cover">${coverHtml(r.b)}</span>
      <span class="ro-info">
        <b class="ro-name">《${esc(r.b.title)}》</b>
        <small class="ro-meta">听到第 ${r.ch} 章 / 共 ${r.total} 章 · 已听约 ${pct}%</small>
        ${ex ? `<small class="ro-excerpt">听到「${esc(ex)}」</small>` : ''}
        <i class="ro-bar"><i style="width:${pct}%"></i></i>
      </span>
      <span class="ro-side">${ago ? `<i class="ro-ago">${ago}</i>` : ''}<span class="ro-go">接着听</span></span>
    </button>`;
  }
  /* 书肆首页的「接着」：同时开着三四卷的人，最常做的是回到上次停下的地方。
     读过的（有阅读进度）进「接着读」，只听过没读过的进「接着听」，
     既读又听的只摆一行、点进去还是阅读器（读的位置比听的准）。
     按各自上次的时间倒序，最多摆三卷。 */
  function readingNowHtml() {
    const done = state.finished || {};
    const rows = state.shelf.map(getBook).filter(Boolean).map((b) => {
      if (done[b.id]) return null;
      const total = Math.max(1, chapterList(b).length);
      const pr = state.progress[b.id];
      const pct = pr ? Math.max(0, Math.min(1, bookPct(b))) : 0;
      const ch = pr ? Math.max(1, Math.min(total, Number(pr.ch) || 1)) : 1;
      if (pr && (ch > 1 || pct > 0)) {
        return { b, kind: 'read', ch, total, pct, at: Number(pr.updated) || 0,
          pi: Number(pr.pi), co: Number(pr.co), sent: 0, ci: 0 };
      }
      const ln = listeningNowOf(b, total);
      if (!ln) return null;
      return { b, kind: 'listen', ch: ln.ch, total, pct: 0, at: ln.at,
        pi: -1, co: -1, sent: ln.sent, ci: ln.ci };
    }).filter(Boolean).sort((x, y) => y.at - x.at);
    if (!rows.length) return '';
    const nRead = rows.filter((r) => r.kind === 'read').length;
    const title = nRead === rows.length ? '接着读 · ' + rows.length + ' 卷'
      : (nRead === 0 ? '接着听 · ' + rows.length + ' 卷' : '接着 · ' + rows.length + ' 卷');
    return `<div class="section">${sectionHead(title, '去书架', 'go-shelf')}
      <div class="read-on">${rows.slice(0, 3)
        .map((r) => (r.kind === 'listen' ? listenOnRowHtml(r) : readOnRowHtml(r)))
        .join('')}</div></div>`;
  }
  function pageStore() {
    let html = '';
    html += `<div id="bannerBox">${bannerHtml()}</div>`;
    /* 开到一半的卷摆在最前：打开书肆最常做的是「回到上次那一章」，
       而不是重新挑一本。没有在读的卷就整格不出 */
    html += readingNowHtml();
    html += `<div class="quick-cats">
      ${[['诗词', 'book'], ['典籍', 'scroll'], ['蒙学', 'brush'], ['文集', 'grid'],
        ['小说', 'novel'], ['史部', 'history']].map(([c, ic]) =>
        `<button class="quick-cat" data-action="quick-cat" data-val="${c}">${icon(ic)}<span>${c}</span></button>`).join('')}
    </div>`;
    /* 刚合上的几卷摆在这儿：读完一本回书肆找下一本时，
       最想先看见的其实是「我读完了什么」。没有就整格不出 */
    html += recentFinishedHtml();
    html += `<div class="section">${sectionHead('墨客荐卷', '换荐', 'shuffle')}
      <div class="book-hscroll" id="editorPick">${sorted(allBooks(), 'many').slice(0, 8).map((b) => bookCard(b, { badge: charNum(b) >= 100000 ? '长卷' : '', quickAdd: true })).join('')}</div></div>`;
    html += `<div class="section">${sectionHead('为你荐一卷', '换荐', 'shuffle')}
      <div class="book-hscroll" id="forYou">${sorted(allBooks().filter((b) => !state.shelf.includes(b.id)), 'long').slice(0, 7).map((b) => bookCard(b, { quickAdd: true })).join('')}</div></div>`;
    /* 书源可以一个个全停掉，这时一本书都没有；原先直接解引用 daily.id 会抛异常，
       整个 render() 断掉，书肆停在上一个页面甚至白屏。给一个能走通的空态。 */
    const pool = allBooks();
    if (!pool.length) {
      html += `<div class="section">${sectionHead('今日一卷', '', '')}
        <div class="empty">${icon('book')}<p>书源都停用了，眼前暂时没有可荐的卷</p>
        <div class="empty-actions"><button class="btn btn-primary" data-go="me">去墨斋启用书源</button>
        <button class="btn btn-ghost" data-go="shelf">回藏卷</button></div></div></div>`;
    } else {
      const daily = pool[new Date().getDate() % pool.length];
      const dailyInShelf = state.shelf.includes(daily.id);
      html += `<div class="section">${sectionHead('今日一卷', '', '')}
        <div class="daily-card" data-action="open-book" data-id="${daily.id}">
          <div>${coverHtml(daily)}</div>
          <div>
            <div class="muted" style="font-size:11px;letter-spacing:.16em">DAILY PICK · 今 日 展 卷</div>
            <h3>${esc(daily.title)}</h3><div class="byline">${esc(daily.author)} · ${esc(daily.category)}${wordsOf(daily) ? ' · ' + esc(wordsOf(daily)) : ''}</div>
            <p class="desc">${esc(daily.desc)}</p>
            <div style="display:flex;align-items:center;gap:12px">
              <span class="score" style="font-size:20px">${chapNum(daily)}</span><span class="muted" style="font-size:12px">篇${wordsOf(daily) ? ' · ' + esc(wordsOf(daily)) : ''}</span>
              <button class="btn btn-ghost btn-sm" style="margin-left:auto" data-action="${dailyInShelf ? 'open-book' : 'add-shelf'}" data-id="${daily.id}">${icon(dailyInShelf ? 'check' : 'plus', 'ic-sm')} ${dailyInShelf ? '已在藏卷' : '收入藏卷'}</button>
            </div>
          </div>
        </div></div>`;
    }
    html += `<div class="section">${sectionHead('卷帙长短', '看卷榜', 'go-rank')}
      <div class="rank-list">${sorted(allBooks(), 'long').slice(0, 5).map((b, i) => bookRow(b, i, { rank: true })).join('')}</div></div>`;
    html += `<div class="section">${sectionHead('诸卷总览', '', '')}
      <div class="rec-grid">${allBooks().map((b) => bookCard(b, { quickAdd: true })).join('')}</div></div>`;
    return html;
  }

  /* ---------- 页面：分类 ---------- */
  function pageCategory() {
    /* 分类跟着书源里实际有的书走，不用写死 */
    const seen = [];
    allBooks().forEach((b) => { if (b.category && seen.indexOf(b.category) < 0) seen.push(b.category); });
    const cats = ['全部'].concat(seen);
    /* seen 已经从 allBooks() 收过本地卷的「本地」分类，再 push 会出现两个同名
       chip、选中时两个一起高亮；只有旧数据没带 category 时才需要补一个 */
    if (state.localBooks.length && cats.indexOf('本地') < 0) cats.push('本地');
    if (cats.indexOf(ui.cat) < 0) ui.cat = '全部';
    /* 卷源筛选：公版 / 在线 / 本地 是书里真实存在的三档（原「连载、完结」对公版书没有意义） */
    const srcChips = [['全部', '全部卷源'], ['公版', '公版'], ['在线', '在线']]
      .concat(state.localBooks.length ? [['本地', '本地']] : []);
    if (!srcChips.some(([s]) => s === ui.status)) ui.status = '全部';
    let html = '';
    html += `<div class="chip-row" style="margin-bottom:14px">${cats.map((c) =>
      `<button class="chip ${ui.cat === c ? 'active' : ''}" data-action="set-cat" data-val="${c}">${c}</button>`).join('')}</div>`;
    /* 卷源与排序各自成组：原先两组挤在一个 flex 行里，
       窄屏换行后「排序」两个字会掉在卷源那行末尾，看着像卷源的一项 */
    html += `<div class="filter-bar">
      <div class="filter-group"><span class="filter-label">卷源</span>
        <div class="chip-row">${srcChips.map(([s, label]) =>
          `<button class="chip ${ui.status === s ? 'active' : ''}" data-action="set-status" data-val="${s}">${label}</button>`).join('')}</div></div>
      <div class="filter-group"><span class="filter-label">排序</span>
        <div class="chip-row">${[['long', '字数多'], ['short', '字数少'], ['many', '篇目多'], ['new', '上新']].map(([k, l]) =>
          `<button class="chip ${ui.sortBy === k ? 'active' : ''}" data-action="set-sortby" data-val="${k}">${l}</button>`).join('')}</div></div>
    </div>`;
    /* 「连载/完结」这两个状态对公版书没有意义（全部是完结），改成按卷源筛，能真的分出三档 */
    const sourceOf = (b) => (b.local ? '本地' : (b.online ? '在线' : '公版'));
    let list = allBooks().filter((b) => (ui.cat === '全部' || b.category === ui.cat) && (ui.status === '全部' || sourceOf(b) === ui.status));
    list = sorted(list, ui.sortBy);
    html += `<div class="result-head">共 ${list.length} 卷符合条件</div>`;
    html += list.length ? `<div class="book-grid">${list.map((b) => bookCard(b, { quickAdd: true })).join('')}</div>`
      : `<div class="empty">${icon('search')}<p>这个格子里暂时还空着</p><button class="btn btn-ghost" data-action="set-cat" data-val="全部">看看全部</button></div>`;
    return html;
  }

  /* ---------- 页面：榜单 ---------- */
  function pageRank() {
    let html = '';
    html += `<div class="rank-tab-row">${D.RANK_TABS.map((t) =>
      `<button class="rank-tab ${ui.rankTab === t.key ? 'active' : ''}" data-action="set-ranktab" data-val="${t.key}">${t.label}</button>`).join('')}</div>`;
    html += `<div class="rank-note">按卷帙实际的字数与篇目数排列 · 无联网统计，故不设热度榜</div>`;
    const by = ui.rankTab === 'short' || ui.rankTab === 'many' ? ui.rankTab : 'long';
    const list = sorted(allBooks(), by);
    const top3 = list.slice(0, 3);
    html += `<div class="rank-top3">${top3.map((b, i) =>
      `<div><div class="rank-crown">${['榜 首', '亚 卷', '探 花'][i]}</div>${bookCard(b, { quickAdd: true })}</div>`).join('')}</div>`;
    html += `<div class="book-list">${list.slice(3).map((b, i) => bookRow(b, i + 3, { rank: true })).join('')}</div>`;
    return html;
  }

  /* ---------- 页面：搜索 ---------- */
  let searchTimer = null;
  let catalogSearchTimer = null;
  /* 本地导入卷的 chapters 是字符串数组，公版书是 {no,title}；搜索这两处直接读原始
     数组，绕开了 chapterList() 的归一化，得自己把两种形态都认下来。 */
  const chapterTitle = (c) => typeof c === 'string' ? c : String((c && c.title) || '');
  function searchMatch(q) {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    /* 卷名、作者、分类、简介、标签，以及篇目名（搜「逍遥游」「关雎」也能找到所在卷） */
    return allBooks().filter((b) => {
      const hay = [b.title, b.author, b.category, b.desc, ...(b.tags || [])].join(' ').toLowerCase();
      if (hay.includes(s)) return true;
      const chs = b.chapters || [];
      for (let i = 0; i < chs.length; i++) {
        if (chapterTitle(chs[i]).toLowerCase().includes(s)) return true;
      }
      return false;
    });
  }
  /* 命中篇目时，把那一篇的名字带出来给用户看 */
  function searchHint(q, b) {
    const s = q.trim().toLowerCase();
    if (!s) return '';
    const hit = (b.chapters || []).find((c) => chapterTitle(c).toLowerCase().includes(s));
    return hit && !String(b.title).toLowerCase().includes(s) ? `含「${chapterTitle(hit)}」` : '';
  }
  function pageSearch() {
    let html = head('寻卷', 'SEARCH', '输入卷名、墨客或篇目名，篇目也能搜到');
    html += `<div class="search-page">
      <div class="search-input-wrap">${icon('search')}
        <input id="searchInput" type="search" autocomplete="off" placeholder="试试「道德经」或「关雎」" value="">
        <button class="icon-btn" data-action="clear-query" title="清空" aria-label="清空搜索">${icon('close', 'ic-sm')}</button>
      </div>
      <div id="searchBody"></div>
    </div>`;
    return html;
  }
  function renderSearchBody(q) {
    const box = $('#searchBody'); if (!box) return;
    if (!q.trim()) {
      box.innerHTML = `<div class="search-block"><h3 role="heading" aria-level="2">${icon('clock', 'ic-sm')} 最近寻过
          <button class="link-more" style="margin-left:auto" data-action="clear-history">清空</button></h3>
        <div class="history-chips">${state.history.length ? state.history.map((h) =>
          `<button class="chip" data-action="hot-word" data-val="${esc(h)}">${esc(h)}</button>`).join('') : '<span class="muted" style="font-size:12.5px">还没有寻卷记录</span>'}</div></div>
        <div class="search-block"><h3 role="heading" aria-level="2">${icon('search', 'ic-sm')} 不妨从这里找</h3>
        <div class="hot-list">${D.HOT_SEARCH.map((h, i) =>
          `<div class="hot-item" data-action="hot-word" data-val="${esc(h)}"><i>${i + 1}</i><span>${esc(h)}</span></div>`).join('')}</div></div>
        <div class="search-block"><h3 role="heading" aria-level="2">${icon('book', 'ic-sm')} 或许你会喜欢</h3>
        <div class="book-grid">${allBooks().slice(0, 6).map((b) => bookCard(b)).join('')}</div></div>`;
      a11ySweep(box);
      return;
    }
    const list = searchMatch(q);
    box.innerHTML = `<div class="result-head">「${esc(q)}」· 找到 ${list.length} 卷</div>` +
      (list.length ? `<div class="book-list">${list.map((b, i) => bookRow(b, i, { hint: searchHint(q, b), mark: q.trim() })).join('')}</div>`
        : `<div class="empty">${icon('search')}<p>没找到这一卷，换个词试试</p></div>`);
    a11ySweep(box);
  }
  function commitSearch(q) {
    q = q.trim(); if (!q) return;
    state.history = [q, ...state.history.filter((h) => h !== q)].slice(0, 8);
    save();
  }

  /* ---------- 页面：订阅（A1） ---------- */
  let subCache = {};   /* 订阅源 id -> 文章列表，切页不重复抓 */
  function pageSubscribe() {
    let html = `<button class="btn btn-ghost btn-sm" style="margin-bottom:18px" data-action="history-back">${icon('back', 'ic-sm')} 返回</button>`;
    html += head('订阅', 'SUBSCRIBE', '自己接的网页列表 · 只用于公版与你有权使用的资源',
      `<button class="btn btn-ghost btn-sm" data-action="sub-add">${icon('plus', 'ic-sm')} 添加订阅源</button>`);
    const subs = (state.subscriptions || []).filter((s) => s.enabled !== false);
    if (!subs.length) {
      return html + `<div class="empty">${icon('book')}<p>还没有订阅源</p>
        <p class="muted" style="font-size:12px">点右上角「添加订阅源」，填一个网页地址与列表选择器即可</p></div>`;
    }
    html += `<div class="section">${sectionHead('订阅', '', '')}<div class="setting-list">`;
    subs.forEach((s) => {
      const list = subCache[s.id];
      const n = list ? list.length : 0;
      const err = subCache[s.id + ':error'];
      html += `<div class="setting-row">
        ${icon('book')}
        <div class="st">${esc(s.name)}<small>${esc(s.url)}${err ? ' · 取回失败：' + esc(err) : (list ? ' · ' + n + ' 条' : ' · 点右侧刷新')}</small></div>
        <button class="btn btn-ghost btn-sm" data-action="sub-refresh" data-id="${esc(s.id)}">刷新</button>
        <button class="btn btn-ghost btn-sm" data-action="sub-edit" data-id="${esc(s.id)}">编辑</button>
      </div>`;
      if (list) {
        list.forEach((a) => {
          const read = !!state.subRead[a.key];
          html += `<div class="setting-row sub-item ${read ? 'read' : ''}">
            <div class="st" style="cursor:pointer" data-action="sub-open" data-val="${esc(a.key)}">
              ${esc(a.title)}<small>${esc(a.url)}</small></div>
            <button class="btn btn-ghost btn-sm" data-action="sub-toggle-read" data-val="${esc(a.key)}">${read ? '已读' : '未读'}</button>
          </div>`;
        });
      }
    });
    return html + '</div></div>';
  }
  function openSubForm(editId) {
    const old = (state.subscriptions || []).find((s) => s.id === editId) || {};
    let root = $('#sourceModal');
    if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
    const f = (id, label, val, hint, ph) => `<label>${label}<input id="${id}" value="${esc(val || '')}" placeholder="${esc(ph || '')}" spellcheck="false"></label>${hint ? `<p class="mm-hint">${hint}</p>` : ''}`;
    root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
      <div class="cover-editor mini-modal source-form">
        <div class="ce-head"><h3>${editId ? '编辑订阅源' : '添加订阅源'}</h3>
          <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
        <div class="mm-body">
          ${f('sbId', '标识 ID', old.id || '', '', 'rss-1')}
          ${f('sbName', '名称', old.name || '', '', '我的订阅')}
          ${f('sbUrl', '列表页地址', old.url || '', '目标站需允许浏览器跨域访问，否则取不到内容。', 'https://example.com/news')}
          ${f('sbArticles', '条目选择器', old.ruleArticles || '', '匹配每一条，如 .post 或 li.item。', '.post')}
          ${f('sbTitle', '标题选择器', old.ruleTitle || '', '相对每条的选择器，留空取条目文字。', 'h3 a')}
          ${f('sbLink', '链接选择器', old.ruleLink || '', '取 href 写成 a@href。', 'a@href')}
          <p class="mm-hint">只填公版、开放获取或你有权使用的资源；能否读取取决于目标站是否允许跨域访问。</p>
        </div>
        <div class="ce-foot"><div></div>
          <button class="btn btn-ghost" data-action="source-close">取消</button>
          <button class="btn btn-primary" data-action="sub-form-save">保存</button>
        </div>
      </div>`;
    a11ySweep(root);
  }
  /* ---------- 页面：我的书单（A8） ---------- */
  function pageLists() {
    let html = `<button class="btn btn-ghost btn-sm" style="margin-bottom:18px" data-action="history-back">${icon('back', 'ic-sm')} 返回</button>`;
    html += head('书单', 'LISTS', '把书按自己的主题归在一起',
      `<button class="btn btn-ghost btn-sm" data-action="list-add">${icon('plus', 'ic-sm')} 新建书单</button>`);
    const lists = state.lists || [];
    if (!lists.length) {
      return html + `<div class="empty">${icon('book')}<p>还没有书单</p>
        <p class="muted" style="font-size:12px">点右上角新建，再到书详情页把书加进去</p></div>`;
    }
    lists.forEach((l) => {
      const books = (l.bookIds || []).map(getBook).filter(Boolean);
      html += `<div class="section"><div class="section-head"><h2 class="section-title">${esc(l.name)}</h2>
        <button class="section-more" data-action="list-rename" data-id="${esc(l.id)}">改名 ${icon('right', 'ic-sm')}</button>
        <button class="section-more" data-action="list-del" data-id="${esc(l.id)}">删除</button></div>`;
      if (!books.length) {
        html += `<div class="empty" style="padding:20px">这本单子还空着<small style="display:block;margin-top:6px">在书详情页点「加入书单」</small></div></div>`;
        return;
      }
      html += `<div class="book-grid">${books.map((b) => bookCard(b, { quickAdd: false })).join('')}</div></div>`;
    });
    return html;
  }
  function openListEditor(kind, id) {
    let root = $('#sourceModal');
    if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
    const list = (state.lists || []).find((l) => l.id === id);
    const title = kind === 'add' ? '新建书单' : (kind === 'rename' ? '改名书单' : '加入书单');
    let body = '';
    if (kind === 'pick') {
      body = `<p class="mm-hint">选一本单子，把这本书加进去。</p><div class="setting-list">${(state.lists || []).map((l) =>
        `<div class="setting-row" data-action="list-add-book" data-id="${esc(l.id)}" data-val="${esc(id)}">
          ${icon('book')}<div class="st">${esc(l.name)}<small>${(l.bookIds || []).length} 本</small></div>${icon('right', 'ic-sm')}</div>`).join('') || '<div class="empty" style="padding:20px">还没有书单，先去墨斋新建一个</div>'}</div>`;
    } else {
      body = `<label>书单名称<input id="listNameInput" value="${esc(list ? list.name : '')}" placeholder="如：睡前读"></label>`;
    }
    root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
      <div class="cover-editor mini-modal"><div class="ce-head"><h3>${title}</h3>
        <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
      <div class="mm-body">${body}</div>
      <div class="ce-foot"><div></div><button class="btn btn-ghost" data-action="source-close">取消</button>
        ${kind === 'pick' ? '' : `<button class="btn btn-primary" data-action="list-save" data-val="${esc(id || '')}">保存</button>`}</div></div>`;
    a11ySweep(root);
  }

  /* A3 换源：同一本书在不同来源间切换，进度/书签/笔记/标记一起迁过去。
     只匹配「同名书」，不猜；不同来源的 id 不同，进度按 id 存，所以要显式迁移。 */
  function openSwitchSource(id) {
    const cur = getBook(id); if (!cur) return;
    const title = String(cur.title || '').trim();
    const candidates = allBooks().filter((b) => b.id !== id && b.sourceId !== cur.sourceId
      && String(b.title || '').trim() === title);
    let root = $('#sourceModal');
    if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
    const rows = candidates.length ? candidates.map((b) => {
      const srcName = ((SRC.get(b.sourceId) || {}).name) || (b.local ? '本地卷' : '公版');
      return `<div class="setting-row" data-action="switch-source-to" data-id="${esc(b.id)}">
        ${icon(b.online ? 'store' : 'book')}<div class="st">${esc(b.title)}<small>${esc(b.author || '')} · ${esc(srcName)} · ${(b.chapters || []).length} 章</small></div>
        ${icon('right', 'ic-sm')}</div>`;
    }).join('') : `<div class="empty" style="padding:20px">其他来源里没有找到《${esc(title)}》</div>`;
    root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
      <div class="cover-editor mini-modal">
        <div class="ce-head"><h3>换源 · ${esc(title)}</h3>
          <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
        <div class="mm-body"><p class="mm-hint">选另一个来源的同名书，当前进度、书签、笔记与标记会一起带过去。</p>
          <div class="setting-list">${rows}</div></div>
        <div class="ce-foot"><div></div><button class="btn btn-ghost" data-action="source-close">取消</button></div>
      </div>`;
    a11ySweep(root);
  }
  function switchSourceTo(toId) {
    const from = readerRoot.dataset.currentBook || (location.hash.match(/book\/([^/]+)/) || [])[1];
    if (!from || from === toId) { closeSourceEditor(); return; }
    const to = getBook(toId);
    if (!to) { toast('目标书不存在'); return; }
    /* 进度按章号与章内比例迁移，不按百分比硬搬 */
    const p = state.progress[from];
    if (p) {
      state.progress[toId] = Object.assign({}, p, { updated: Date.now() });
      delete state.progress[from];
    }
    ['bookmarks', 'annotations', 'bookTags', 'listenPos', 'bookNotes'].forEach((k) => {
      if (state[k] && state[k][from]) {
        state[k][toId] = state[k][toId] || state[k][from];
        delete state[k][from];
      }
    });
    if (state.pinned && state.pinned.includes(from)) {
      state.pinned = state.pinned.map((x) => x === from ? toId : x);
    }
    if (state.lastRead === from) state.lastRead = toId;
    if (!state.shelf.includes(toId)) state.shelf.unshift(toId);
    closeSourceEditor();
    save(); renderNav(ui.nav);
    go('book/' + toId);
    toast('已换到《' + to.title + '》的另一来源，进度已保留');
  }

  async function refreshSub(id) {
    const s = (state.subscriptions || []).find((x) => x.id === id);
    if (!s) return;
    try {
      subCache[id] = await MJ.subKit.fetchArticles(s);
      delete subCache[id + ':error'];
    } catch (e) {
      delete subCache[id];
      subCache[id + ':error'] = (e && e.message ? e.message : '取回失败').slice(0, 40);
      toast('订阅取回失败：' + subCache[id + ':error']);
    }
    rerender();
  }

  /* ---------- 页面：书籍详情 ---------- */
  function pageBook(id) {
    const b = getBook(id); if (!b) return `<div class="empty">${icon('book')}<p>这一卷找不到了</p>
      <div class="empty-actions"><button class="btn btn-primary" data-go="shelf">回藏卷</button>
      <button class="btn btn-ghost" data-go="store">逛逛书肆</button></div></div>`;
    const inShelf = state.shelf.includes(b.id);
    const pr = state.progress[b.id];
    const chapters = chapterList(b);
    const bp = bookPct(b);
    /* 「读过」看的是真读到哪儿，不是「有没有那条记录」：导入时会先写一条
       {ch:1,pct:0}，只按记录判断就会出现「续卷 · 第 1 章」配「已读 —」的矛盾。 */
    const begun = !!pr && ((pr.ch || 1) > 1 || bp > 0);
    /* 听过这一卷的人，在详情页想看的是「听了多久、听到哪儿」——与书架那枚「听」印、
       书肆「接着听」行同一笔账（listenBooks 按卷记的秒数）。没听过就整行不摆，
       不给一个「听过 0 分钟」。点这一行直接接着听，不必先开卷再点听卷 */
    const lSec = listenSecOf(b.id);
    const lPos = (state.listenPos || {})[b.id];
    const lCh = lPos ? Math.max(1, Math.min(chapters.length, Math.round(Number(lPos.ch) || 1))) : 0;
    const lSpan = lSec >= 60 ? durText(lSec) : '';
    /* 这一卷听了几成：与墨斋排行、书肆「接着听」走同一个 listenPctOf（→ listenBookPct），
       不是另估一套。整行原本就是「按卷账」的一行，所以这笔账不足一分钟、或老备份
       根本没有它时，只留「听到第 N 章」这句轻量提示，不替几秒钟挂一枚成绩签；
       没有听位、或听位还停在第一章第一句，listenPctOf 自己会整句不写。 */
    const lPct = lSpan ? listenPctOf(b) : '';
    /* 时长段单独包一层：窄屏上先收它，章号与成数始终完整，不把「听到第几章」挤成省略号 */
    const lTxt = (lSpan ? `<span class="dl-span">听过 <b>${esc(lSpan)}</b></span><span class="dl-sep"> · </span>` : '')
      + (lCh ? `<span class="dl-ch">听到第 <b>${lCh}</b> 章</span>` : '');
    const lLine = lTxt
      ? `<button class="detail-listen" data-action="shelf-listen" data-id="${esc(b.id)}" data-val="${lCh || 1}"
           title="接着听《${esc(b.title)}》${lCh ? '第 ' + lCh + ' 章' : ''}${lSpan ? ' · 本卷听了 ' + esc(lSpan) : ''}${lPct ? ' · ' + esc(lPct) : ''}">${icon('volume', 'ic-sm')}
           <span class="dl-txt">${lTxt}</span>${lPct ? `<i class="dl-pct">${esc(lPct)}</i>` : ''}<span class="dl-go"><i>接着听</i>${icon('right', 'ic-sm')}</span></button>`
      : '';
    /* 这一卷哪几天听过：与「这天听了哪几卷」互为反面，只认 listenBookDays 真账。
       不足一分钟不摆、老账整行不摆；点某天看那天的读 / 听细节。 */
    const lDays = lSpan ? listenBookDaysOf(b.id) : [];
    const lDayLine = lDays.length
      ? `<div class="detail-listen-days"><span>听过的日子</span>${lDays.slice(0, 4).map((x) => {
          const label = Number(x.day.slice(5, 7)) + ' 月 ' + Number(x.day.slice(8, 10)) + ' 日 ' + durText(x.sec);
          const tip = x.day + ' · 《' + b.title + '》' + durText(x.sec) + ' · 点开看那天的细节';
          return `<button type="button" data-action="ink-day" data-val="${esc(x.day)}" title="${esc(tip)}">${esc(label)}</button>`;
        }).join('')}${lDays.length > 4 ? `<span>等 ${lDays.length} 天</span>` : ''}</div>`
      : '';
    let html = `<button class="btn btn-ghost btn-sm" style="margin-bottom:18px" data-action="history-back">${icon('back', 'ic-sm')} 返回</button>`;
    html += `<div class="detail-hero">
      <div class="detail-cover">${coverHtml(b)}
        <button class="btn btn-ghost btn-sm cover-edit-btn" data-action="open-cover" data-id="${b.id}">${icon('brush', 'ic-sm')} 换封面</button>
      </div>
      <div class="detail-info">
        <div class="muted" style="font-size:11px;letter-spacing:.2em">${esc(b.category || '未分类')} · ${esc(b.status || '来自书源')}</div>
        <h1>${esc(b.title)}</h1>
        <div class="detail-byline">${esc(b.author || '佚名')} · ${b.local ? '本地导入' : (b.online ? '维基文库' : '墨卷公版')}</div>
        <div class="detail-stats">
          <div class="stat"><b>${chapters.length}</b><span>篇目</span></div>
          <div class="stat"><b>${esc(wordsOf(b) || '—')}</b><span>总字数</span></div>
          <div class="stat"><b>${b.local ? (b.tags[1] || 'TXT') : (b.online ? '在线' : '公版')}</b><span>${b.local ? '文件格式' : '卷源'}</span></div>
          <div class="stat"><b>${bp > 0 ? Math.max(1, Math.round(bp * 100)) + '%' : '—'}</b><span>已读</span></div>
        </div>
        ${lLine}
        ${lDayLine}
        <p class="detail-desc ${ui.descOpen ? '' : 'clamp'}" id="bookDesc">${esc(b.desc || '')}</p>
        <button class="link-more" style="align-self:flex-start;margin-bottom:14px" data-action="toggle-desc">${ui.descOpen ? '收起' : '展开简介'} ${icon('right', 'ic-sm')}</button>
        <div class="detail-tags">${(b.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        <div class="detail-actions">
          <button class="btn btn-primary" data-action="start-read" data-id="${b.id}">${icon('book', 'ic-sm')} ${begun ? '续卷 · 第' + Math.min(chapters.length, pr.ch || 1) + '章' : '开卷'}</button>
          <button class="btn btn-ghost" data-action="${inShelf ? 'remove-shelf' : 'add-shelf'}" data-id="${b.id}">
            ${icon(inShelf ? 'check' : 'plus', 'ic-sm')} ${inShelf ? '已在藏卷' : '收入藏卷'}</button>
          <button class="btn btn-ghost btn-sm" data-action="switch-source" data-id="${esc(b.id)}">${icon('store', 'ic-sm')} 换源</button>
          <button class="btn btn-ghost btn-sm" data-action="list-pick" data-id="${esc(b.id)}">${icon('grid', 'ic-sm')} 加入书单</button>
          ${b.local ? `<button class="btn btn-ghost btn-sm btn-danger" data-action="delete-local" data-id="${b.id}">${icon('trash', 'ic-sm')} 弃卷</button>` : ''}
        </div>
        <div class="detail-tag-row">
          <span class="filter-label">标记</span>
          <div class="chip-row">
            ${[['want', '想读'], ['reading', '在读'], ['done', '已读']].map(([k, l]) =>
              `<button class="chip chip-sm ${state.bookTags[b.id] === k ? 'active' : ''}" data-action="set-book-tag" data-id="${b.id}" data-val="${k}">${l}</button>`).join('')}
            ${state.bookTags[b.id] ? `<button class="chip chip-sm" data-action="set-book-tag" data-id="${b.id}" data-val="">清除</button>` : ''}
          </div>
        </div>
      </div>
    </div>`;
    html += `<div class="detail-cols">
      <div class="panel" id="tocPanel">
        <h3 role="heading" aria-level="2">目录 <button class="link-more" data-action="open-catalog" data-id="${b.id}">全部 ${chapters.length} 章 ${icon('right', 'ic-sm')}</button></h3>
        ${b.online && chapters.length <= 1
          ? (ui.tocLoading ? tocLoadingHtml()
            : (ui.tocFailed ? `<div class="toc-status">${icon('info', 'ic-sm')} ${ui.tocOffline ? '现在没有网络，连上后点重试' : '目录没取回来'}
                <button class="btn btn-ghost btn-sm" data-action="retry-toc" data-id="${b.id}">${icon('refresh', 'ic-sm')} 重试</button></div>`
              : `<div class="toc-status">${icon('info', 'ic-sm')} 篇目开卷时联网取回</div>`))
          : `<ul class="chapter-preview">${chapters.slice(0, 6).map((c, i) =>
          `<li data-action="open-chapter" data-id="${b.id}" data-ch="${i + 1}"><span style="color:var(--ink-2)">${esc(c.title)}</span><span>${i === 0 ? '卷首' : ''}</span></li>`).join('')}</ul>`}
      </div>
      <div class="panel">
        <h3 role="heading" aria-level="2">关于此卷</h3>
        ${b.local
          ? `<div class="review"><p>这卷由本地文件导入，正文保存在此设备的浏览器数据库中，不会上传到任何服务器。章节按文件原有标记划分，读墨进度与排版设置和内置卷一致。不想保留时可用上方「弃卷」移除。</p>
              <button class="btn btn-ghost btn-sm" data-action="edit-local" data-id="${b.id}">${icon('brush', 'ic-sm')} 编辑卷名 / 作者</button></div>`
          : b.online
          ? `<div class="review"><p>这卷来自「${esc((SRC.get(b.sourceId) || {}).name || '在线书源')}」，正文在开卷时从公共书库取回，需要联网。读到哪一章就取哪一章，不占本地空间。</p>
              <div class="row-tags" style="margin-top:8px"><span class="tag">公共书库</span><span class="tag">需联网</span></div></div>`
          : `<div class="review"><p>${esc(b.desc || '')}</p>
              <p class="muted" style="font-size:12px;margin-top:8px">作者${esc(b.author || '佚名')}，作品已入公有领域，可自由阅读与分发。全文随墨卷离线内置，断网也能读。</p>
              <div class="row-tags" style="margin-top:8px"><span class="tag">公有领域</span><span class="tag">离线可读</span>${(b.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div></div>`}
        <div class="book-note">
          <h3 role="heading" aria-level="2">我的备注
            <button class="link-more" data-action="edit-book-note" data-id="${esc(b.id)}">${state.bookNotes[b.id] ? '编辑' : '写一条'} ${icon('right', 'ic-sm')}</button></h3>
          ${state.bookNotes[b.id]
            ? `<p class="bn-text">${esc(state.bookNotes[b.id])}</p>`
            : '<p class="muted" style="font-size:12px">读这本书的想法、摘记，写在这里，随时可改。</p>'}
        </div>
      </div>
    </div>`;
    html += `<div class="section">${sectionHead('读过这卷的人也在读', '', '')}
      <div class="book-hscroll">${allBooks().filter((x) => x.id !== b.id && x.category === b.category).concat(allBooks().filter((x) => x.id !== b.id && x.category !== b.category)).slice(0, 8).map((x) => bookCard(x)).join('')}</div></div>`;
    return html;
  }

  /* ---------- 读速校准：把「还剩多久读完」从固定 400 字/分换成你自己的实测 ----------
     做法很朴素：记下「在某一章停留了多久」，离开这一章时记一个样本。剩下的章数 ×
     这卷平均每章用时，就是还要读多久。不按字数算，是因为各卷章长差得太远（诗经一章
     三百字，长篇小说一章五六千字），按字数折算反而更不准。
     样本只收 20 秒到 30 分钟之间的停留：翻两页就走的、开着页面去吃饭的都不算。 */
  const PACE_MIN_SEC = 20;
  const PACE_MAX_SEC = 1800;
  function recordPace(id, sec) {
    if (!id || !(sec >= PACE_MIN_SEC && sec <= PACE_MAX_SEC)) return;
    const p = state.pace[id] || (state.pace[id] = { sec: 0, n: 0 });
    p.sec += sec;
    p.n += 1;
    /* 样本留太多没意义，比例不变地减半，够算平均就行 */
    if (p.n > 400) { p.sec /= 2; p.n = Math.round(p.n / 2); }
  }
  /* 这卷的平均每章用时；样本太少就不下结论，宁可回去用字数估 */
  function paceOf(b) {
    const p = (state.pace || {})[b && b.id];
    if (!p || !(p.n >= 2) || !(p.sec >= 90)) return null;
    const avg = p.sec / p.n;
    if (!(avg >= 8 && avg <= 3600)) return null;
    return { avg, n: p.n };
  }
  /* 全架汇总，用于「读墨记」里报一句读速 */
  function globalPace() {
    let sec = 0, n = 0;
    Object.keys(state.pace || {}).forEach((k) => {
      const p = state.pace[k];
      if (p && p.sec > 0 && p.n > 0) { sec += p.sec; n += p.n; }
    });
    if (!n || sec < 90) return null;
    return { avg: sec / n, n, sec };
  }
  function spanText(min) {
    const h = Math.floor(min / 60), mm = min % 60;
    return h ? h + ' 小时' + (mm ? ' ' + mm + ' 分' : '') : Math.max(1, mm) + ' 分钟';
  }
  /* 每章用时常常不到一分钟（短章、诗），按分钟取整会全部显示成「1 分钟」 */
  function paceLabel(avgSec) {
    const s = Math.round(Number(avgSec) || 0);
    if (s < 60) return Math.max(1, s) + ' 秒';
    return spanText(Math.round(s / 60));
  }

  /* 剩余读时估算。有实测样本就按实测，没有就退回 400 字/分（中文默读的常见速度）。
     字数取卷的 words 字段；没打开过的卷不显示，免得一开目录就是「还剩 40 小时」。
     返回 null 或 {text, basis: 'pace'|'words', avg, n}。 */
  function readEta(b, total, cur, pr) {
    if (!pr || !pr.ch) return null;
    /* 当前章按已读比例扣掉一截，翻到章末时不会多算整整一章 */
    const inner = Math.max(0, Math.min(1, Number(pr.pct) || 0));
    const remain = Math.max(0, total - cur + 1) - inner;
    if (!(remain > 0.05)) return null;
    const left = Math.max(0, total - cur + 1);
    const pace = paceOf(b);
    if (pace) {
      const min = Math.max(1, Math.round(remain * pace.avg / 60));
      return { text: '还剩 ' + left + ' 章 · 约 ' + spanText(min), basis: 'pace', avg: pace.avg, n: pace.n };
    }
    const m = String((b && b.words) || '').match(/([\d.]+)\s*(万|千)?/);
    if (!m) return null;
    const chars = Math.round(Number(m[1]) * (m[2] === '万' ? 10000 : m[2] === '千' ? 1000 : 1));
    if (!chars) return null;
    const prog = ((Math.max(1, Number(pr.ch) || 1) - 1) + inner) / Math.max(1, total);
    const min = Math.round(chars * Math.max(0, 1 - prog) / 400);
    if (min < 1) return null;
    return { text: '还剩 ' + left + ' 章 · 约 ' + spanText(min), basis: 'words', avg: 0, n: 0 };
  }

  function readLogHtml() {
    const goal = Math.max(1, Number(state.dailyGoal) || 30);
    const log = state.readLog || {};
    const hlog = state.listenLog || {};
    const anyRead = Object.keys(log).some((k) => readDaySec(k) > 0);
    const anyHeard = Object.keys(hlog).some((k) => listenDaySec(k) > 0);
    /* 一次都没读过、也没听过的时候，不摆一排零高度的柱子，那看着像加载失败 */
    if (!anyRead && !anyHeard) {
      return `<div class="section">${sectionHead('读墨记', '', '')}
        <div class="read-log rl-empty">
          <p>还没有读墨记录。翻开任意一卷，这里会按日留下痕迹。</p>
          <button class="btn btn-ghost btn-sm" data-action="go-store">${icon('book', 'ic-sm')} 去书肆挑一卷</button>
        </div></div>`;
    }
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const k = ymd(d);
      days.push({
        key: k, label: i === 0 ? '今' : '日一二三四五六'[d.getDay()],
        min: Math.round(readDaySec(k) / 60), heard: Math.round(listenDaySec(k) / 60)
      });
    }
    const todayMin = days[6].min;
    const todayHeard = days[6].heard;
    /* 柱高按「读 + 听」的总时长归一：同一根柱子里的两截说的是同一段时间，
       一根柱子量两件事，横着比才比得准 */
    const max = Math.max(goal, ...days.map((d) => d.min + d.heard), 1);
    const hasHeard = days.some((d) => d.heard > 0);
    const hasRead = days.some((d) => d.min > 0);
    return `<div class="section">${sectionHead('读墨记', '', '')}
      <div class="read-log">
        <div class="rl-top">
          <div>今日 <b>${todayMin}</b> 分钟 ${
            todayHeard ? `<i class="rl-heard">· 另听 ${durText(todayHeard * 60)}</i> ` : ''}<span class="rl-goal">/ 目标 ${goal} 分钟 · ${todayMin >= goal ? '已达成' : '还差 ' + (goal - todayMin) + ' 分钟'}</span></div>
          <div class="rl-goal-chips">${[15, 30, 60, 90].map((g) =>
            `<button class="chip ${goal === g ? 'active' : ''}" data-action="set-goal" data-val="${g}">${g}分</button>`).join('')}</div>
        </div>
        <div class="rl-track"><i style="width:${Math.min(100, todayMin / goal * 100)}%"></i></div>
        <div class="rl-bars">${days.map((d) => {
          const tot = d.min + d.heard;
          const share = tot > 0 ? d.min / tot * 100 : 100;
          const bits = [d.min ? '读 ' + d.min + ' 分钟' : '', d.heard ? '听 ' + d.heard + ' 分钟' : ''].filter(Boolean);
          return `<div class="rl-col" title="${d.key} · ${bits.length ? bits.join(' · ') : '没读也没听'}">
          <div class="rl-bar-wrap"><div class="rl-bar ${d.key === today() ? 'today' : ''}" style="height:${Math.max(3, Math.min(100, tot / max * 100))}%">
            ${d.min ? `<i class="rl-seg rl-seg-read" style="height:${share}%"></i>` : ''}
            ${d.heard ? `<i class="rl-seg rl-seg-hear" style="height:${100 - share}%"></i>` : ''}
          </div></div>
          <span>${d.label}</span></div>`;
        }).join('')}</div>
        ${hasHeard ? `<div class="rl-legend">${hasRead ? '<span><i class="lg-read"></i>读</span>' : ''}<span><i class="lg-hear"></i>听</span></div>` : ''}
        ${anyRead ? '' : '<p class="rl-note">还没有读墨记录——绿的那截是听书的时间，另记在「听墨」里，不算读墨目标。</p>'}
        ${(function paceRow() {
          const gp = globalPace();
          if (!gp) return '';
          return `<div class="rl-pace">
            <span>${icon('clock', 'ic-sm')}读速 · 平均每章 ${paceLabel(gp.avg)}</span>
            <small>${gp.n} 次样本 · 用于估算「还剩多久」</small>
            <button class="btn btn-ghost btn-sm" data-action="reset-pace">重算</button>
          </div>`;
        })()}
      </div></div>`;
  }

  /* 读墨年历：最近半年的每日时长热力图 + 按卷排行。
     数据来自 readLog（每日读的秒数）、listenLog（每日听的秒数）与 readEvents（翻章事件）。
     戴耳机的人不会有 readLog：只听的日子若照旧画成空白，一整年看过去像统计坏了，
     所以色阶按「读 + 听」的总时长分档，色相说这天是读的还是听的。 */
  function readHeatmapHtml() {
    const log = state.readLog || {};
    const hlog = state.listenLog || {};
    if (!Object.keys(log).some((k) => readDaySec(k) > 0)
      && !Object.keys(hlog).some((k) => listenDaySec(k) > 0)) return '';
    const dayMs = 86400000;
    const now = new Date();
    const endDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const WEEKS = 26;
    /* 最后一列是本周：从本周日往前推 WEEKS-1 周，凑成完整的 7 行 */
    const start = new Date(endDay.getTime() - (endDay.getDay() + (WEEKS - 1) * 7) * dayMs);
    const cols = [];
    let accSec = 0, readDays = 0, heardSec = 0, heardDays = 0, mixDays = 0;
    for (let w = 0; w < WEEKS; w++) {
      const cells = [];
      for (let d = 0; d < 7; d++) {
        const cur = new Date(start.getTime() + (w * 7 + d) * dayMs);
        const key = ymd(cur);
        const rSec = readDaySec(key);
        const hSec = listenDaySec(key);
        const rMin = Math.round(rSec / 60), hMin = Math.round(hSec / 60);
        /* 深浅按总时长分档：同一张图上两天的深浅要能横着比，就不能一天一种尺子 */
        const min = rMin + hMin;
        if (rSec) { accSec += rSec; readDays += 1; }
        if (hSec) { heardSec += hSec; heardDays += 1; }
        if (rSec && hSec) mixDays += 1;
        const future = cur > endDay;
        const lv = future ? -1 : (min <= 0 ? 0 : (min < 15 ? 1 : (min < 40 ? 2 : (min < 90 ? 3 : 4))));
        cells.push({
          key, min, rMin, hMin, hSec, lv, future, today: key === today(),
          heardOnly: !rSec && hSec > 0, both: rSec > 0 && hSec > 0
        });
      }
      cols.push(cells);
    }
    /* 最长连续开卷：按日期排序，逐日比对是否相差一天 */
    const sorted = Object.keys(log).filter((k) => readDaySec(k) > 0).sort();
    let best = 0, run = 0, prev = '';
    sorted.forEach((k) => {
      const t = new Date(k + 'T00:00:00').getTime();
      run = (prev && Math.round((t - new Date(prev + 'T00:00:00').getTime()) / dayMs) === 1) ? run + 1 : 1;
      prev = k;
      if (run > best) best = run;
    });
    /* 顶部这行按「有哪样说哪样」拼：只听没读的人不该读到一个「近半年读 0 分钟」 */
    const tops = [];
    if (readDays) tops.push('近半年读 <b>' + fmtDur(accSec) + '</b>');
    if (heardDays) tops.push((readDays ? '另听' : '近半年听') + ' <b class="hm-heard">' + fmtDur(heardSec) + '</b>');
    if (readDays) tops.push('读过 <b>' + readDays + '</b> 天');
    if (heardDays) tops.push('听过 <b class="hm-heard">' + heardDays + '</b> 天');
    if (readDays) tops.push('最长连读 <b>' + best + '</b> 天');
    const topLine = tops.join(' · ');
    /* 按卷排行：拿翻章事件数当「读得多」的粗略指标，够了，也不额外记账 */
    const byBook = new Map();
    const evDays = new Set();
    readEventsOK().forEach((e) => {
      if (!e.id) return;
      byBook.set(e.id, (byBook.get(e.id) || 0) + 1);
      evDays.add(ymd(new Date(e.t)));
    });
    const rank = Array.from(byBook.entries())
      .map(([id, n]) => ({ b: getBook(id), n }))
      .filter((x) => x.b)
      .sort((a, b) => b.n - a.n)
      .slice(0, 5);
    const rankMax = rank.length ? rank[0].n : 1;
    const bookDay = listenBookDayEntries() > 0;
    return `<div class="section">${sectionHead('读墨年历', '回望', 'open-year-report')}
      <div class="read-log heat">
        <div class="hm-top">
          <div>${topLine}</div>
          <div class="hm-legend"><span>少</span>${[0, 1, 2, 3, 4].map((l) =>
            `<i class="hm-cell${readDays ? '' : ' heard'} lv${l}"></i>`).join('')}<span>多</span>${
            heardDays && readDays ? '<span class="hm-key"><i class="hm-cell heard lv2"></i>听</span>' : ''}${
            mixDays ? '<span class="hm-key"><i class="hm-cell lv3 both"></i>读+听</span>' : ''}</div>
        </div>
        <div class="hm-months" aria-hidden="true">${cols.map((cells, i) => {
          const m = Number(cells[0].key.slice(5, 7));
          const prev = i ? Number(cols[i - 1][0].key.slice(5, 7)) : -1;
          return `<span>${m !== prev ? m + '月' : ''}</span>`;
        }).join('')}</div>
        <div class="hm-grid" aria-label="近半年每日读墨与听书时长热力图">
          ${cols.map((cells) => `<div class="hm-col">${cells.map((c) => {
            /* 有记录的日子可以点开看当天翻了哪几章；空白日与未来日只是装饰 */
            const on = !c.future && (c.min > 0 || evDays.has(c.key));
            const cls = `hm-cell lv${c.lv < 0 ? 0 : c.lv}${c.heardOnly ? ' heard' : ''}${c.both ? ' both' : ''}`
              + `${c.future ? ' future' : ''}${c.today ? ' today' : ''}${on ? ' on' : ''}`;
            const bits = [c.rMin ? '读 ' + c.rMin + ' 分钟' : '', c.hMin ? '听 ' + c.hMin + ' 分钟' : ''].filter(Boolean);
            /* 与听墨一年、听墨月报同一套按卷点名：这天有真账才写书名与时长，老账不补白 */
            const tip = c.key + (c.future ? '' : ' · ' + (bits.length ? bits.join(' · ') : '未读也没听')
              + (c.hSec ? esc(heardTipOf(c.key)) : '')) + (on ? ' · 点击看细节' : '');
            return on
              ? `<button class="${cls}" data-action="hm-day" data-val="${c.key}" title="${tip}" aria-label="${tip}"></button>`
              : `<i class="${cls}" title="${tip}"></i>`;
          }).join('')}</div>`).join('')}
        </div>
        <div class="hm-foot">
          ${readDays || heardDays || evDays.size
            ? `<span class="hm-hint">点任一格，看那天${bookDay && (readDays || heardDays) ? '读 / 听的细节' : '翻过的章节'}</span>`
            : '<span class="hm-hint">半年的格子太挤，按月看更清楚</span>'}
          <button class="hm-month-btn" data-action="open-month-cal">按月看 ${icon('right', 'ic-sm')}</button>
        </div>
        ${rank.length ? `<div class="hm-rank"><div class="hm-rank-title">翻得最多的几卷</div>
          ${rank.map((r) => `<div class="hm-rank-row"><span class="hm-rank-name">《${esc(r.b.title)}》</span>
            <span class="hm-rank-bar"><i style="width:${Math.max(6, Math.round(r.n / rankMax * 100))}%"></i></span>
            <span class="hm-rank-n">${r.n} 章</span></div>`).join('')}</div>` : ''}
      </div></div>`;
  }

  /* ---------- 读墨月历（整月一格一天，可翻月） ----------
     半年热力图每格只有几个像素，看「哪天读得多」可以，看「这个月到底哪天歇了」太费眼。
     月历按整月铺开：一格里写日期和当天时长，颜色沿用同一套深浅，点日子还是走当天明细。 */
  function ymOf(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
  /* 能翻到哪几个月：从最早有记录的那月起，到本月止。中间没记录的月份也留着，
     翻过去是一片空白 —— 那本身就是「那个月没读」的信息，比跳过更诚实。 */
  function calMonthRange() {
    const set = new Set();
    Object.keys(state.readLog || {}).forEach((k) => { if (readDaySec(k) > 0) set.add(k.slice(0, 7)); });
    /* 只听不读的月份也得能翻到：否则月历的第一页就是「没读过」的月份，往前一页全灰 */
    Object.keys(state.listenLog || {}).forEach((k) => { if (listenDaySec(k) > 0) set.add(k.slice(0, 7)); });
    readEventsOK().forEach((e) => set.add(ymOf(new Date(e.t))));
    const cur = ymOf(new Date());
    set.add(cur);
    const all = Array.from(set).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort();
    return { first: all[0], last: cur };
  }
  function shiftYm(ym, d) {
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    const t = new Date(y, m - 1 + d, 1);
    return ymOf(t);
  }
  function monthStats(ym) {
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    const days = new Date(y, m, 0).getDate();
    let sec = 0, readDays = 0, hSec = 0, hDays = 0, best = 0, run = 0, prevT = 0;
    for (let d = 1; d <= days; d += 1) {
      const k = ym + '-' + String(d).padStart(2, '0');
      const s = readDaySec(k);
      const hs = listenDaySec(k);
      if (hs) { hSec += hs; hDays += 1; }
      if (!s) { run = 0; prevT = 0; continue; }
      sec += s; readDays += 1;
      const t = new Date(k + 'T00:00:00').getTime();
      run = (prevT && Math.round((t - prevT) / 86400000) === 1) ? run + 1 : 1;
      prevT = t;
      if (run > best) best = run;
    }
    return { sec, readDays, best, days, hSec, hDays };
  }
  function fmtDur(sec) {
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    if (!h) return m + ' 分钟';
    return m ? h + ' 小时 ' + m + ' 分' : h + ' 小时';
  }
  function openMonthCal(ym) {
    let root = $('#monthCal');
    if (!root) { root = document.createElement('div'); root.id = 'monthCal'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.calYm = /^\d{4}-\d{2}$/.test(String(ym || '')) ? ym : (ui.calYm || ymOf(new Date()));
    paintMonthCal();
    syncModalInert();
  }
  function paintMonthCal() {
    const root = $('#monthCal');
    if (!root) return;
    const ym = ui.calYm || ymOf(new Date());
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    const range = calMonthRange();
    const evDays = new Set();
    readEventsOK().forEach((e) => evDays.add(ymd(new Date(e.t))));
    const days = new Date(y, m, 0).getDate();
    const lead = new Date(y, m - 1, 1).getDay();
    const tkey = today();
    const cells = [];
    for (let i = 0; i < lead; i += 1) cells.push('<i class="mc-day blank" aria-hidden="true"></i>');
    for (let d = 1; d <= days; d += 1) {
      const key = ym + '-' + String(d).padStart(2, '0');
      const rSec = readDaySec(key);
      const hSec = listenDaySec(key);
      const rMin = Math.round(rSec / 60), hMin = Math.round(hSec / 60);
      const min = rMin + hMin;
      const on = !(key > tkey) && (min > 0 || evDays.has(key));
      const lv = !on ? 0 : (min < 15 ? 1 : (min < 40 ? 2 : (min < 90 ? 3 : 4)));
      /* 又读又听的格子：朱砂底 + 一条青竹底边；只听的日子整格转青竹 */
      const kind = (rSec && hSec) ? ' both' : (!rSec && hSec ? ' heard' : '');
      const cls = 'mc-day lv' + lv + kind + (key === tkey ? ' today' : '') + (key > tkey ? ' future' : '');
      const bits = [rMin ? '读 ' + rMin + ' 分钟' : '', hMin ? '听 ' + hMin + ' 分钟' : ''].filter(Boolean);
      /* 与读墨年历、听墨一年、听墨月报同一套按卷点名，老账没有就不添字 */
      const label = m + ' 月 ' + d + ' 日 · ' + (bits.length ? bits.join(' · ') : (key > tkey ? '还没到' : '未读也没听'))
        + (key <= tkey && hSec ? esc(heardTipOf(key)) : '') + (on ? ' · 点击看细节' : '');
      const span = rSec ? rMin + ' 分' : (hSec ? '听' + hMin : '');
      const inner = '<i>' + d + '</i><span>' + span + '</span>';
      cells.push(on
        ? '<button type="button" class="' + cls + '" data-action="hm-day" data-val="' + key + '" title="' + label + '" aria-label="' + label + '">' + inner + '</button>'
        : '<div class="' + cls + '" title="' + label + '">' + inner + '</div>');
    }
    const bookDay = listenBookDayEntries() > 0;
    const st = monthStats(ym);
    const sum = st.readDays
      ? '本月读过 <b>' + st.readDays + '</b> 天 · 共 <b>' + esc(fmtDur(st.sec)) + '</b>'
        + (st.hDays ? ' · 另听 <b>' + esc(fmtDur(st.hSec)) + '</b>（' + st.hDays + ' 天）' : '')
        + ' · 最长连读 <b>' + st.best + '</b> 天'
      : (st.hDays
        ? '本月没读，另听 <b>' + esc(fmtDur(st.hSec)) + '</b> · 听过 <b>' + st.hDays + '</b> 天'
        : (ym === range.last ? '这个月还没有读墨记录' : '这个月一页没翻'));
    const canPrev = ym > range.first, canNext = ym < range.last;
    root.innerHTML = `<div class="sh-backdrop" data-action="close-month-cal"></div>
      <div class="sh-card mc-card" role="dialog" aria-label="读墨月历">
        <div class="sh-head mc-head">
          <div class="mc-title"><b>${y} 年 ${m} 月</b>${ym === range.last ? '<em>本月</em>' : ''}</div>
          <div class="mc-acts">
            <button class="icon-btn" data-action="mc-step" data-val="-1" ${canPrev ? '' : 'disabled'} aria-label="上一月">‹</button>
            <button class="icon-btn" data-action="mc-step" data-val="1" ${canNext ? '' : 'disabled'} aria-label="下一月">›</button>
            <button class="icon-btn" data-action="close-month-cal" title="关闭">${icon('close', 'ic-sm')}</button>
          </div>
        </div>
        <div class="sh-body mc-body">
          <div class="mc-sum">${sum}</div>
          <div class="mc-week" aria-hidden="true">${'日一二三四五六'.split('').map((w) => `<span>${w}</span>`).join('')}</div>
          <div class="mc-grid">${cells.join('')}</div>
          <div class="mc-hint">${(st.readDays || st.hDays) ? '点有记录的日子，看那天' + (bookDay && st.hDays ? '读 / 听的细节' : '翻过的章节') : (ym === range.last ? '读一会儿再回来看' : '')}</div>
        </div>
      </div>`;
  }
  function stepMonthCal(d) {
    if (!d || !ui.calYm) return;
    const range = calMonthRange();
    const next = shiftYm(ui.calYm, d);
    /* 不翻到未来的月份，也不越过最早有记录的那月：再往前全是空白，翻着只剩失望 */
    if (next < range.first || next > range.last) return;
    ui.calYm = next;
    paintMonthCal();
    const btn = $('#monthCal [data-action="mc-step"][data-val="' + d + '"]');
    if (btn && !btn.disabled) btn.focus();
  }
  function closeMonthCal() {
    const r = $('#monthCal');
    if (r) mjExitDo(r, 'mj-fade-out', () => r.remove());
  }

  /* ---------- 页面：我的 ---------- */
  /* ---------- 键盘捷径说明 ---------- */
  function openShortcutHelp() {
    let root = $('#shortcutHelp');
    if (!root) { root = document.createElement('div'); root.id = 'shortcutHelp'; document.body.appendChild(root); }
    mjExitCancel(root);
    const groups = [
      ['随处可用', [['1 / 2 / 3', '书肆 / 藏卷 / 墨斋'], ['/', '去书肆搜卷'],
        ['? 或 F1', '打开这份说明'], ['Esc', '关闭面板 / 清空搜索 / 收起听卷']]],
      ['读墨时', [['← / →', '翻页；滚动模式为上一章 / 下一章'],
        ['空格 / PageDown', '往后翻；滚动模式滚一屏（到底再按换下一章）'],
        ['Shift+空格 / PageUp', '往回翻；滚动模式往回滚一屏'],
        ['↑ / ↓', '滚动模式下上下滚一点'],
        ['t', '打开听卷'], ['c', '目录 / 卷签 / 笔记'],
        ['s', '字号与纸张设置'], ['n', '切换夜墨 / 日光'], ['Esc', '退出阅读器']]],
      ['划词与笔记', [['选中一段文字', '浮出「划线 / 批注 / 书摘」工具条'],
        ['Esc', '收起工具条 / 清空笔记搜索']]],
      ['听卷时', [['空格', '播放 / 暂停'], ['← / →', '上一章 / 下一章'],
        ['进度条上 ← / →', '快退 / 快进一小段'], ['Esc', '收成迷你条（再按一次停止）']]]
    ];
    root.innerHTML = `<div class="sh-backdrop" data-action="close-shortcut-help"></div>
      <div class="sh-card" role="dialog" aria-label="键盘捷径说明">
        <div class="sh-head"><b>键 盘 捷 径</b>
          <button class="icon-btn" data-action="close-shortcut-help" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">${groups.map(([g, rows]) => `<div class="sh-group"><h4>${esc(g)}</h4>${rows.map(([k, d]) =>
          `<div class="sh-row"><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join('')}</div>`).join('')}</div>
      </div>`;
    syncModalInert();
  }
  function closeShortcutHelp() {
    const r = $('#shortcutHelp');
    if (r) mjExitDo(r, 'mj-fade-out', () => r.remove());
  }

  /* 年历点某天：列出那天翻了哪几章。数据全在 readEvents（每次翻章一条，带时间戳），
     按卷归拢、卷内按章去重，点任一条直接接着读。 */
  function openDayDetail(day) {
    let root = $('#dayDetail');
    if (!root) { root = document.createElement('div'); root.id = 'dayDetail'; }
    /* 每次打开都挪到 body 末尾：月历里点日子时，先开着的月历与它同级 z-index，
       不靠后插入就会被压住，点出明细却看不见 */
    document.body.appendChild(root);
    mjExitCancel(root);
    const rMin = Math.round(readDaySec(day) / 60);
    const hMin = Math.round(listenDaySec(day) / 60);
    const min = rMin + hMin;
    const evs = readEventsOK().filter((e) => ymd(new Date(e.t)) === day);
    const byBook = new Map();
    evs.forEach((e) => {
      if (!e.id) return;
      if (!byBook.has(e.id)) byBook.set(e.id, new Map());
      const m = byBook.get(e.id);
      if (!m.has(e.ch)) m.set(e.ch, e.t);
    });
    const fmt = (ts) => new Date(ts).toTimeString().slice(0, 5);
    const dayTxt = day === today() ? '今天'
      : (day === ymd(new Date(Date.now() - 86400000)) ? '昨天'
        : Number(day.slice(5, 7)) + ' 月 ' + Number(day.slice(8, 10)) + ' 日');
    const dayWk = '日一二三四五六'[new Date(day + 'T00:00:00').getDay()];
    let body;
    if (!byBook.size) {
      body = `<div class="dd-empty">这天记了 <b>${min || 0}</b> 分钟${hMin ? (rMin ? `（读 ${rMin} · 听 ${hMin}）` : '（都是听的）') : ''}，没有留下翻章记录。</div>`;
    } else {
      body = Array.from(byBook.entries()).map(([id, chs]) => {
        const b = getBook(id);
        const list = Array.from(chs.entries()).sort((a, c) => a[1] - c[1]);
        /* 目录没取回来时 chapterList 只给「全文」，别把兜底标题当章名 */
        const titleOf = (ch) => {
          if (!b) return '';
          const cs = chapterList(b);
          const it = cs[ch - 1];
          return it && it.title && it.title !== '全文' ? it.title : '';
        };
        return `<div class="dd-book">
          <div class="dd-book-head"><span class="dd-book-name">《${esc(b ? b.title : id)}》</span>
            <span class="dd-book-n">${list.length} 章</span></div>
          ${list.map(([ch, t]) => {
            const ttl = titleOf(ch);
            return `<button class="dd-ch" data-action="day-open" data-val="${esc(id)}|${ch}">
              <i>${fmt(t)}</i><span class="dd-ch-no">第 ${ch} 章</span>${ttl ? `<span class="dd-ch-ttl">${esc(ttl)}</span>` : ''}
              <em class="dd-ch-go">接着读</em></button>`;
          }).join('')}</div>`;
      }).join('');
    }
    /* 按卷听墨的按日账：有真账才列书名与时长；老备份没有这笔账就一行不多说，
       绝不拿累计的 listenBooks 倒推「这天听了哪卷」。与「听墨」总榜一样点一行接着听。 */
    const heardBooks = listenBookDayOf(day);
    const heardHtml = heardBooks.length
      ? `<div class="dd-book">
          <div class="dd-book-head"><span class="dd-book-name">这天听了哪几卷</span>
            <span class="dd-book-n">${heardBooks.length} 卷</span></div>
          ${heardBooks.map((x) => {
            const g = listenBookGoAttr(x.b);
            return `<button type="button" class="dd-ch" data-action="ink-book-listen" data-val="${esc(x.b.id)}|${g.ch}"
              title="${esc(g.title)}"><i>听</i><span class="dd-ch-no">《${esc(x.b.title)}》</span>
              <span class="dd-ch-ttl">${esc(durText(x.sec))}</span><em class="dd-ch-go">接着听</em></button>`;
          }).join('')}
        </div>`
      : '';
    root.innerHTML = `<div class="sh-backdrop" data-action="close-day-detail"></div>
      <div class="sh-card dd-card" role="dialog" aria-label="${dayTxt}读墨细节">
        <div class="sh-head"><b>${dayTxt} · 周${dayWk}</b>
          <button class="icon-btn" data-action="close-day-detail" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">
          <div class="dd-sum"><b>${min || 0}</b> 分钟${hMin ? `<i class="dd-heard">${rMin ? '读 ' + rMin + ' · 听 ' + hMin : '都是听的'}</i>` : ''}${evs.length ? ` · 翻了 <b>${evs.length}</b> 次章` : ''}</div>
          ${body}${heardHtml}
        </div>
      </div>`;
    syncModalInert();
  }
  function closeDayDetail(now) {
    const r = $('#dayDetail');
    if (!r) return;
    if (now) { mjExitCancel(r); r.remove(); syncModalInert(); }
    else mjExitDo(r, 'mj-fade-out', () => r.remove());
  }

  /* 岁末回望：用已有的 readLog（每日秒数）与 readEvents（翻章事件）算一年的读墨账。
     不做长期记账、不上传任何东西，每个数字都能在年历与时间轴上对上。 */
  const YEAR_SLOTS = [
    ['深夜 23–5 点', (h) => h >= 23 || h < 5],
    ['清晨 5–8 点', (h) => h >= 5 && h < 8],
    ['上午 8–12 点', (h) => h >= 8 && h < 12],
    ['午后 12–18 点', (h) => h >= 12 && h < 18],
    ['夜里 18–23 点', (h) => h >= 18 && h < 23]
  ];
  function yearList() {
    const tkey = today();
    const ys = new Set();
    Object.keys(state.readLog || {}).forEach((k) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && k <= tkey && (Number(state.readLog[k]) || 0) > 0) ys.add(k.slice(0, 4));
    });
    readEventsOK().forEach((e) => ys.add(ymd(new Date(e.t)).slice(0, 4)));
    /* 只听没读的那一年也算一年：不然「去年我一页没读、但听完了三卷」在回望里
       连一格都没有，往前翻也翻不到。未来日走 listenDaySec 同一道闸，不凭空多出一年。 */
    Object.keys(state.listenLog || {}).forEach((k) => { if (listenDaySec(k) > 0) ys.add(k.slice(0, 4)); });
    return Array.from(ys).sort().reverse();
  }
  function yearStats(year) {
    const y = String(year);
    const log = state.readLog || {};
    const byMonth = new Array(12).fill(0);
    const daySec = {};
    let sec = 0;
    Object.keys(log).forEach((k) => {
      if (k.slice(0, 4) !== y) return;
      const s = readDaySec(k);
      if (!s) return;
      sec += s; daySec[k] = s;
      const m = Number(k.slice(5, 7));
      if (m >= 1 && m <= 12) byMonth[m - 1] += s;
    });
    /* 连读只在这一年里算：跨年的连续天数归后一年，免得两边各吹一遍 */
    const keys = Object.keys(daySec).sort();
    let best = 0, run = 0, prevT = 0;
    keys.forEach((k) => {
      const t = new Date(k + 'T00:00:00').getTime();
      run = (prevT && Math.round((t - prevT) / 86400000) === 1) ? run + 1 : 1;
      prevT = t;
      if (run > best) best = run;
    });
    /* 听书那一笔另算：listenLog 与 readLog 同形（每日秒数），只是账本分开。
       一年里听了多少、听过几天、最长连听、哪个月听得最多——口径与读墨一一对应，
       但绝不并进 sec：年报那个大数字仍是「用眼睛读的」，听在底下另起一行。 */
    const llog = state.listenLog || {};
    const lByMonth = new Array(12).fill(0);
    const lDay = {};
    let lSec = 0;
    Object.keys(llog).forEach((k) => {
      if (String(k).slice(0, 4) !== y) return;
      const s = listenDaySec(k);
      if (!s) return;
      lSec += s; lDay[k] = s;
      const m = Number(String(k).slice(5, 7));
      if (m >= 1 && m <= 12) lByMonth[m - 1] += s;
    });
    let lBest = 0, lrun = 0, lPrevT = 0;
    Object.keys(lDay).sort().forEach((k) => {
      const t = new Date(k + 'T00:00:00').getTime();
      lrun = (lPrevT && Math.round((t - lPrevT) / 86400000) === 1) ? lrun + 1 : 1;
      lPrevT = t;
      if (lrun > lBest) lBest = lrun;
    });
    const lPeak = lByMonth.reduce((a, n, i) => (n > lByMonth[a] ? i : a), 0);
    const evs = readEventsOK().filter((e) => new Date(e.t).getFullYear() === Number(y));
    const byBook = new Map(), byDay = new Map(), slots = new Array(YEAR_SLOTS.length).fill(0);
    evs.forEach((e) => {
      const d = new Date(e.t);
      if (e.id) byBook.set(e.id, (byBook.get(e.id) || 0) + 1);
      const k = ymd(d);
      byDay.set(k, (byDay.get(k) || 0) + 1);
      const h = d.getHours();
      YEAR_SLOTS.forEach(([, f], i) => { if (f(h)) slots[i] += 1; });
    });
    const topSlot = slots.reduce((a, n, i) => (n > slots[a] ? i : a), 0);
    const topByBook = Array.from(byBook.entries())
      .map(([id, n]) => ({ b: getBook(id), n }))
      .filter((x) => x.b).sort((a, b) => b.n - a.n).slice(0, 3);
    const topByDay = Array.from(byDay.entries()).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1)).slice(0, 2);
    return {
      sec, days: keys.length, byMonth, best, evs,
      topSlot, slotPct: evs.length ? Math.round(slots[topSlot] / evs.length * 100) : 0,
      topByBook, topByDay, slots,
      lSec, lDays: Object.keys(lDay).length, lBest, lByMonth, lPeak,
      lBooks: listenRangeBooks(y)
    };
  }
  /* 分钟数写成「3 小时 20 分」，不足一分钟也老实说 0 分钟 */
  function minText(sec) {
    const min = Math.round(Math.max(0, sec) / 60);
    const h = Math.floor(min / 60), m = min % 60;
    return h ? h + ' 小时' + (m ? ' ' + m + ' 分' : '') : m + ' 分钟';
  }
  function openYearReport(year) {
    const years = yearList();
    const fallback = years[0] || String(new Date().getFullYear());
    const cur = String(year || ui.yearReport || fallback);
    ui.yearReport = cur;
    let root = $('#yearReport');
    if (!root) { root = document.createElement('div'); root.id = 'yearReport'; document.body.appendChild(root); }
    mjExitCancel(root);
    const st = yearStats(cur);
    /* 耳朵上的时间比眼睛多出三倍，才在抬头小字后面点一句：
       否则「累计读墨」这个说法会让人以为这一年只读了那 7 分钟 */
    const earYear = st.lSec >= 60 && st.lSec > st.sec * 3;
    const hh = Math.floor(st.sec / 3600), mm = Math.round((st.sec % 3600) / 60);
    const monthMax = Math.max(1, ...st.byMonth);
    const monthNow = Number(cur) === new Date().getFullYear() ? new Date().getMonth() : -1;
    const idx = years.indexOf(cur);
    /* 年份表新的在前：-1（左箭头 / 上一年）往更早翻、1（右箭头 / 下一年）往更近翻，
       与听墨月报、听墨年历的翻页方向一致 */
    const nav = years.length > 1 ? `<div class="yr-nav">
      <button class="icon-btn" data-action="year-step" data-val="-1" title="上一年" ${idx < 0 || idx >= years.length - 1 ? 'disabled' : ''}>${icon('left', 'ic-sm')}</button>
      <button class="icon-btn" data-action="year-step" data-val="1" title="下一年" ${idx <= 0 ? 'disabled' : ''}>${icon('right', 'ic-sm')}</button>
    </div>` : '';
    const empty = !st.sec && !st.evs.length && !st.lSec;
    const bars = `<div class="yr-months" role="img" aria-label="${esc(cur)} 年每月读墨时长">
      ${st.byMonth.map((s, i) => {
        const on = s > 0;
        /* 那个月听过就点一笔「另听 X」：柱子仍只画读墨（这是读墨年报），
           但一个月只听没读时，得有个地方说清「柱子空着不是没碰过书」 */
        const l = st.lByMonth[i] || 0;
        const tip = i + 1 + ' 月 · ' + (on ? minText(s) : '未读') + (l ? ' · 另听 ' + minText(l) : '');
        return `<div class="yr-mbar${on ? ' on' : ''}${l ? ' hear' : ''}${i === monthNow ? ' now' : ''}" title="${esc(tip)}">
          <i style="height:${on ? Math.max(4, Math.round(s / monthMax * 100)) : 0}%"></i><span>${i + 1}</span></div>`;
      }).join('')}</div>`;
    /* 听书那行小字：只在真听过时摆。三个月以下的零碎不必抬到年报上来 */
    const hearLine = st.lSec >= 60
      ? `<div class="yr-hear" title="最长连听 ${st.lBest} 天"><span>听书 <b>${esc(minText(st.lSec))}</b></span><span>听过 <b>${st.lDays}</b> 天</span><span>最多 <b>${st.lPeak + 1} 月</b>（${esc(minText(st.lByMonth[st.lPeak]))}）</span></div>`
      : '';
    const rows = [];
    if (st.evs.length) {
      rows.push(['最常开卷', YEAR_SLOTS[st.topSlot][0] + ' · 占 ' + st.slotPct + '%']);
      if (st.topByDay.length) {
        const [d, n] = st.topByDay[0];
        rows.push(['翻得最多的一天', Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8, 10)) + ' 日 · ' + n + ' 次翻章']);
      }
    }
    const books = st.topByBook.length ? `<div class="yr-books"><div class="yr-books-title">今年翻得最多的几卷</div>
      ${st.topByBook.map((r) => `<div class="yr-book-row"><span class="yr-book-name">《${esc(r.b.title)}》</span>
        <span class="yr-book-n">${r.n} 章</span></div>`).join('')}</div>` : '';
    /* 「今年听了哪几卷」只认这一年的 listenBookDays 真账，与当天明细、月报同一条线；
       老备份没有这笔账就整段不摆，绝不拿累计 listenBooks 按占比倒推。 */
    const lb = st.lBooks;
    const lRest = Math.max(0, lb.total - lb.booked);
    const hearBooks = lb.rows.length ? `<div class="yr-books yr-lbooks">
        <div class="yr-books-title">今年听了哪几卷</div>
        ${lb.rows.map((r) => {
          const g = listenBookGoAttr(r.b);
          return `<button type="button" class="yr-book-row is-act" data-action="ink-book-listen" data-val="${esc(r.b.id)}|${g.ch}"
            title="${esc(g.title)}"><span class="yr-book-name">《${esc(r.b.title)}》</span>
            <span class="yr-book-n">${esc(durText(r.sec))}</span></button>`;
        }).join('')}
        ${lRest >= 60 ? `<div class="yr-book-note">另有 ${esc(durText(lRest))}没记下是哪卷</div>` : ''}
        ${lb.gone ? `<div class="yr-book-note">另有 ${lb.gone} 卷已不在架上</div>` : ''}
      </div>` : '';
    const body = empty
      ? `<div class="yr-empty">${icon('clock')}<p>${esc(cur)} 年还没有翻过一页。<br><small>读上几页，这里会自己攒出成绩。</small></p></div>
        ${years.length > 1 ? `<div class="yr-acts yr-acts-c"><button class="btn btn-sm" data-action="year-compare">${icon('clock', 'ic-sm')} 往年的账还在 · 逐年对照</button></div>` : ''}`
      : `<div class="yr-hero"><b>${hh ? hh : mm}</b><span>${hh ? '小时' + (mm ? ' ' + mm + ' 分' : '') : '分钟'}</span>
          <small>${esc(cur)} 年累计读墨${earYear ? '（这一年大半的工夫在耳朵上）' : ''}</small>${hearLine}</div>
        <div class="yr-grid">
          <div><b>${st.days}</b><span>读过天数</span></div>
          <div><b>${st.best}</b><span>最长连读</span></div>
          <div><b>${st.evs.length}</b><span>翻章次数</span></div>
          <div><b>${st.topByBook.length}</b><span>翻过的卷</span></div>
        </div>
        ${bars}
        ${rows.length ? `<div class="yr-rows">${rows.map(([k, v]) =>
          `<div class="yr-row"><i>${esc(k)}</i><span>${esc(v)}</span></div>`).join('')}</div>` : ''}
        ${books}
        ${hearBooks}
        <div class="yr-foot">按本机的读墨记录统计${st.evs.length >= 480 ? '；翻章只留最近 500 条，次数会偏少' : ''}${
          st.lSec ? '；听书的时长另记一笔，不算进读墨' : ''}，不上传任何数据。</div>
        <div class="yr-acts">${years.length > 1 ? `<button class="btn btn-sm" data-action="year-compare">${icon('clock', 'ic-sm')} 逐年对照</button>` : ''}<button class="btn btn-primary btn-sm" data-action="year-card">${icon('brush', 'ic-sm')} 存成图片</button></div>`;
    root.innerHTML = `<div class="sh-backdrop" data-action="close-year-report"></div>
      <div class="sh-card yr-card" role="dialog" aria-label="${esc(cur)} 年读墨回望">
        <div class="sh-head"><b>${esc(cur)} · 岁末回望</b>${nav}
          <button class="icon-btn" data-action="close-year-report" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">${body}</div>
      </div>`;
    syncModalInert();
  }
  function closeYearReport(now) {
    const r = $('#yearReport');
    if (!r) return;
    if (now) { mjExitCancel(r); r.remove(); syncModalInert(); }
    else mjExitDo(r, 'mj-fade-out', () => r.remove());
  }
  /* 逐年对照：把有记录的年份排成一张年表。
     柱形只比总量，行里才给同比；同比只跟上一年算，断年就老实留白，
     免得「较两年前」被读成「较去年」。仍然只读本机 readLog。 */
  function yearCompareRows() {
    return yearList().slice().reverse().map((y) => {
      const st = yearStats(y);
      return { y, sec: st.sec, days: st.days, best: st.best, evs: st.evs.length, books: st.topByBook.length, lSec: st.lSec };
    });
  }
  function openYearCompare() {
    const rows = yearCompareRows();
    let root = $('#yearCompare');
    if (!root) { root = document.createElement('div'); root.id = 'yearCompare'; document.body.appendChild(root); }
    mjExitCancel(root);
    const max = Math.max(1, ...rows.map((r) => r.sec));
    const total = rows.reduce((n, r) => n + r.sec, 0);
    const cur = String(ui.yearReport || (rows.length ? rows[rows.length - 1].y : new Date().getFullYear()));
    const bestRow = rows.reduce((a, r) => (r.sec > (a ? a.sec : -1) ? r : a), null);
    const bars = rows.length ? `<div class="yc-bars" role="img" aria-label="逐年读墨时长">
      ${rows.map((r) => {
        const h = r.sec > 0 ? Math.max(6, Math.round(r.sec / max * 100)) : 0;
        return `<div class="yc-bar${r.y === cur ? ' now' : ''}${r.sec ? ' on' : ''}" title="${esc(r.y)} 年 · ${r.sec ? esc(minText(r.sec)) : '未读'}">
          <i style="height:${h}%"></i><span>${esc(r.y)}</span></div>`;
      }).join('')}</div>` : '';
    const list = rows.map((r, i) => {
      const prev = rows[i - 1];
      /* 隔年（上一年压根没记）就不算百分比：跨两年的涨幅容易被读成同比 */
      const adjacent = prev && String(Number(r.y) - 1) === prev.y;
      let cmp = '<span class="yc-cmp none">—</span>';
      if (prev && prev.sec > 0) {
        if (!adjacent) {
          cmp = `<span class="yc-cmp gap" title="上一年没有记录">隔年 · 较 ${esc(prev.y)}</span>`;
        } else {
          const d = Math.round((r.sec - prev.sec) / prev.sec * 100);
          cmp = d > 0 ? `<span class="yc-cmp up" title="较 ${esc(prev.y)} 年">▲ ${d}%</span>`
            : d < 0 ? `<span class="yc-cmp down" title="较 ${esc(prev.y)} 年">▼ ${Math.abs(d)}%</span>`
              : `<span class="yc-cmp flat" title="较 ${esc(prev.y)} 年">持平</span>`;
        }
      }
      const w = r.sec > 0 ? Math.max(3, Math.round(r.sec / max * 100)) : 0;
      const sub = [r.days + ' 天', '连读 ' + r.best + ' 天', r.evs + ' 次翻章', r.books + ' 卷'].join(' · ')
        + (r.lSec >= 60 ? ' · 听 ' + minText(r.lSec) : '');
      return `<button class="yc-row${r.y === cur ? ' now' : ''}" data-action="yc-year" data-val="${esc(r.y)}" title="看 ${esc(r.y)} 年的岁末回望">
        <span class="yc-row-top"><b>${esc(r.y)}</b>${cmp}<em>${r.sec ? esc(minText(r.sec)) : '未读'}</em></span>
        <span class="yc-row-bar"><i style="width:${w}%"></i></span>
        <span class="yc-row-bot">${esc(sub)}</span>
      </button>`;
    }).join('');
    const body = rows.length
      ? `<div class="yc-head"><b>${rows.length} 年 · 累计 ${esc(minText(total))}</b>
          <small>${bestRow && bestRow.sec ? '最好的一年是 ' + esc(bestRow.y) + '（' + esc(minText(bestRow.sec)) + '）'
            : (rows.some((r) => r.lSec >= 60) ? '这几年都只听没读，听的那笔附在每行末尾' : '这几年都还没有翻开过')}</small></div>
        ${bars}
        <div class="yc-list">${list}</div>
        <div class="yc-foot">按本机的读墨记录统计，只算有记录的年份；断年不硬算同比，只标出跟上一次记账的年份${rows.some((r) => r.lSec >= 60) ? '；听书的时长另记一笔，附在每一行末尾' : ''}。不上传任何数据。</div>`
      : `<div class="yr-empty">${icon('clock')}<p>还没有任何一年的账。<br><small>读上几页，明年今日就有得比了。</small></p></div>`;
    root.innerHTML = `<div class="sh-backdrop" data-action="close-year-compare"></div>
      <div class="sh-card yc-card" role="dialog" aria-label="逐年读墨对照">
        <div class="sh-head"><b>逐 年 对 照</b>
          <button class="icon-btn" data-action="close-year-compare" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">${body}</div>
      </div>`;
    syncModalInert();
  }
  function closeYearCompare() {
    const r = $('#yearCompare');
    if (r) r.remove();
  }
  /* 年报图：把岁末回望排成一张 1080 宽的图，跟书摘卡共用纸色与朱印。
     整张 Canvas 手绘，不引图片库，断网与离线单文件都能存。 */
  const YEAR_CARD_W = 1080;
  function paintYearCard(canvas, year) {
    if (!canvas) return;
    const cur = String(year || ui.yearReport || new Date().getFullYear());
    const st = yearStats(cur);
    const earYear = st.lSec >= 60 && st.lSec > st.sec * 3;
    const night = ui.yearCardTheme === 'night';
    const C = night
      ? { bg: '#191716', ink: '#e9e2d4', sub: '#8c8478', line: 'rgba(233,226,212,.16)', seal: '#b8503f', bar: 'rgba(184,80,63,.46)', jade: '#8fb39d' }
      : { bg: '#f4ecdd', ink: '#2a2622', sub: '#8b8173', line: 'rgba(42,38,34,.14)', seal: '#a8382c', bar: 'rgba(168,56,44,.40)', jade: '#4c6b5b' };
    const serif = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
    const W = YEAR_CARD_W, padX = 96;
    const innerW = W - padX * 2;
    const hh = Math.floor(st.sec / 3600), mm = Math.round((st.sec % 3600) / 60);
    const rows = [];
    if (st.evs.length) {
      rows.push(['最常开卷', YEAR_SLOTS[st.topSlot][0] + ' · 占 ' + st.slotPct + '%']);
      if (st.topByDay.length) {
        const [d, n] = st.topByDay[0];
        rows.push(['翻得最多的一天', Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8, 10)) + ' 日 · ' + n + ' 次翻章']);
      }
    }
    const books = st.topByBook;
    const lb = st.lBooks;
    const lRest = Math.max(0, lb.total - lb.booked);
    const lNotes = (lRest >= 60 ? 1 : 0) + (lb.gone ? 1 : 0);
    /* 高度按内容预算出来再开画布：canvas 一旦画上去改尺寸就全白 */
    const H = 150 + 130 + 150 + 170 + 300
      + (rows.length ? rows.length * 62 + 14 : 0)
      + (books.length ? 58 + books.length * 56 : 0)
      + (lb.rows.length ? 76 + lb.rows.length * 56 + lNotes * 34 : 0)
      + 230;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

    /* 抬头小字 + 年份 */
    let y = 140;
    ctx.fillStyle = C.sub; ctx.font = '26px ' + serif;
    ctx.fillText('墨 卷 · 岁 末 回 望', padX, y);
    y += 116;
    ctx.fillStyle = C.seal; ctx.font = '88px ' + serif;
    ctx.fillText(cur, padX, y);

    /* 累计：大数字 + 单位 + 小注 */
    y += 110;
    const big = hh ? String(hh) : String(mm);
    ctx.fillStyle = C.ink; ctx.font = '76px ' + serif;
    ctx.fillText(big, padX, y);
    const bw = ctx.measureText(big).width;
    ctx.fillStyle = C.sub; ctx.font = '30px ' + serif;
    ctx.fillText(hh ? ('小时' + (mm ? ' ' + mm + ' 分' : '')) : '分钟', padX + bw + 16, y);
    ctx.font = '24px ' + serif;
    ctx.fillText(st.sec ? ('这一年累计读墨' + (earYear ? '（大半在耳朵上）' : ''))
      : (st.lSec >= 60 ? '这一年没怎么读，只听' : '这一年还没有翻开过'), padX, y + 38);
    /* 听书那一笔摆在同一条线的右端：图上只有一笔账，但纸上得说清另有一笔 */
    if (st.lSec >= 60) {
      ctx.textAlign = 'right';
      ctx.fillStyle = C.jade; ctx.font = '26px ' + serif;
      ctx.fillText('另听 ' + minText(st.lSec) + ' · 听过 ' + st.lDays + ' 天', padX + innerW, y + 38);
      ctx.textAlign = 'left';
    }

    /* 四格 */
    y += 78;
    const cells = [[st.days, '读过天数'], [st.best, '最长连读'], [st.evs.length, '翻章次数'], [books.length, '翻过的卷']];
    const cw = innerW / 4;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, y); ctx.lineTo(padX + innerW, y); ctx.stroke();
    cells.forEach(([n, l], i) => {
      const cx = padX + cw * i + cw / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = C.ink; ctx.font = '52px ' + serif;
      ctx.fillText(String(n), cx, y + 72);
      ctx.fillStyle = C.sub; ctx.font = '22px ' + serif;
      ctx.fillText(l, cx, y + 108);
      if (i) {
        ctx.strokeStyle = C.line;
        ctx.beginPath(); ctx.moveTo(padX + cw * i, y + 26); ctx.lineTo(padX + cw * i, y + 118); ctx.stroke();
      }
    });
    ctx.textAlign = 'left';
    ctx.strokeStyle = C.line;
    ctx.beginPath(); ctx.moveTo(padX, y + 140); ctx.lineTo(padX + innerW, y + 140); ctx.stroke();

    /* 十二月柱 */
    const baseY = y + 146 + 196;
    const monthMax = Math.max(1, ...st.byMonth);
    const gap = 12, barW = (innerW - gap * 11) / 12;
    const monthNow = Number(cur) === new Date().getFullYear() ? new Date().getMonth() : -1;
    st.byMonth.forEach((s, i) => {
      const bx = padX + (barW + gap) * i;
      const h = s > 0 ? Math.max(8, Math.round(s / monthMax * 180)) : 0;
      if (h) {
        ctx.fillStyle = i === monthNow ? C.seal : C.bar;
        ctx.fillRect(bx, baseY - h, barW, h);
      }
      ctx.fillStyle = C.sub; ctx.font = '20px ' + serif; ctx.textAlign = 'center';
      ctx.fillText(String(i + 1), bx + barW / 2, baseY + 30);
      ctx.textAlign = 'left';
    });
    y = baseY + 62;

    /* 两行摘要 + 卷排行 */
    if (rows.length) {
      y += 24;
      rows.forEach(([k, v]) => {
        ctx.fillStyle = C.sub; ctx.font = '26px ' + serif;
        ctx.fillText(k, padX, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = C.ink; ctx.font = '28px ' + serif;
        ctx.fillText(quoteFit(ctx, v, innerW - 260), padX + innerW, y);
        ctx.textAlign = 'left';
        y += 62;
      });
    }
    if (books.length) {
      y += 26;
      ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
      ctx.fillText('今年翻得最多的几卷', padX, y);
      y += 50;
      books.forEach((r) => {
        ctx.fillStyle = C.ink; ctx.font = '30px ' + serif;
        ctx.fillText(quoteFit(ctx, '《' + r.b.title + '》', innerW - 120), padX, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
        ctx.fillText(r.n + ' 章', padX + innerW, y);
        ctx.textAlign = 'left';
        y += 56;
      });
    }

    /* 听墨按卷清单与弹窗同源：只认这一年的 listenBookDays 真账 */
    if (lb.rows.length) {
      y += 26;
      ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
      ctx.fillText('今年听了哪几卷', padX, y);
      y += 50;
      lb.rows.forEach((r) => {
        ctx.fillStyle = C.ink; ctx.font = '30px ' + serif;
        ctx.fillText(quoteFit(ctx, '《' + r.b.title + '》', innerW - 180), padX, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = C.jade; ctx.font = '24px ' + serif;
        ctx.fillText(durText(r.sec), padX + innerW, y);
        ctx.textAlign = 'left';
        y += 56;
      });
      if (lRest >= 60) {
        ctx.fillStyle = C.sub; ctx.font = '22px ' + serif;
        ctx.fillText('另有 ' + durText(lRest) + '没记下是哪卷', padX, y + 8);
        y += 34;
      }
      if (lb.gone) {
        ctx.fillStyle = C.sub; ctx.font = '22px ' + serif;
        ctx.fillText('另有 ' + lb.gone + ' 卷已不在架上', padX, y + 8);
        y += 34;
      }
    }

    /* 落款：短横线 + 朱印 + 一行小字 */
    const yRule = H - 176;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, yRule); ctx.lineTo(padX + 136, yRule); ctx.stroke();
    const sealS = 88, sealY = yRule + 34;
    ctx.fillStyle = C.seal; ctx.fillRect(padX, sealY, sealS, sealS);
    ctx.fillStyle = night ? '#191716' : '#f6f0e4';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '46px ' + serif;
    ctx.fillText('墨', padX + sealS / 2, sealY + sealS / 2 + 2);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const tx = padX + sealS + 34;
    ctx.fillStyle = C.ink; ctx.font = '36px ' + serif;
    ctx.fillText('墨卷', tx, sealY + 38);
    ctx.fillStyle = C.sub; ctx.font = '26px ' + serif;
    ctx.fillText(cur + ' 年 岁末回望', tx, sealY + 78);
  }
  function openYearCard() {
    const cur = String(ui.yearReport || yearList()[0] || new Date().getFullYear());
    ui.yearCardTheme = state.settings.theme === 'night' ? 'night' : 'day';
    let root = $('#yearCard');
    if (!root) { root = document.createElement('div'); root.id = 'yearCard'; document.body.appendChild(root); }
    mjExitCancel(root);
    root.innerHTML = `<div class="sh-backdrop" data-action="year-card-close"></div>
      <div class="sh-card qc-card" role="dialog" aria-label="${esc(cur)} 年读墨年报图">
        <div class="sh-head"><b>年 报 图</b>
          <button class="icon-btn" data-action="year-card-close" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">
          <canvas id="yearCanvas" class="qc-canvas" role="img" aria-label="${esc(cur)} 年读墨年报"></canvas>
          <div class="qc-acts">
            <button class="btn btn-ghost btn-sm" data-action="year-card-theme">换纸色</button>
            <button class="btn btn-primary btn-sm" data-action="year-card-save">保存图片</button>
          </div>
          <div class="qc-tip">存成 PNG 可以直接发出去；长按图片也能另存。</div>
        </div>
      </div>`;
    syncModalInert();
    paintYearCard($('#yearCanvas'), cur);
  }
  function closeYearCard() {
    const r = $('#yearCard');
    if (r) mjExitDo(r, 'mj-fade-out', () => r.remove());
  }
  function saveYearCard() {
    const cv = $('#yearCanvas');
    if (!cv || !cv.width) { toast('图片还没画好'); return; }
    const cur = String(ui.yearReport || '');
    const name = ('墨卷年报-' + cur + '.png').replace(/[\\/:*?"<>|\s]+/g, '-');
    const done = (blob) => {
      if (!blob) { toast('生成图片失败'); return; }
      if (downloadBlob(name, blob)) toast('年报图已存下');
      else toast('这个浏览器存不了图片');
    };
    if (cv.toBlob) cv.toBlob(done, 'image/png');
    else toast('这个浏览器存不了图片');
  }

  /* ---------- 合卷：读完一卷，留一张读竟卡 ----------
     这几个数全从已有记录里算出来：readEvents 记着每次翻章、批注与卷签本来就有、
     字数取卷的 words。不新增任何采集，也不上传。
     「读了几天」用的是读墨记录里真有这一卷的日子，不是从开卷到合卷的自然日——
     六月开卷、十二月才读完的书，说「读了两百天」是假话。 */
  const FINISH_CARD_W = 1080;
  /* 读完的日子与坏日子同一条退路：空值、字符串、负数或钟点走快带进来的未来日，
     一律落回今天零点——不印未来年月日、不造出未来年格与未来月柱，
     也不让未来读完的卷凭空抢走「今天刚读完」的排位。原键一字不动。 */
  function doneDateOf(ts) {
    const n = Number(ts);
    const d = Number.isFinite(n) && n > 0 ? new Date(n) : null;
    if (!d || isNaN(d.getTime()) || !dayValid(ymd(d))) {
      const t = new Date(); t.setHours(0, 0, 0, 0); return t;
    }
    return d;
  }
  function cnDay(ts) {
    const d = doneDateOf(ts);
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
  }
  function finishStats(b) {
    if (!b) return null;
    const mark = (state.finished || {})[b.id] || null;
    const total = Math.max(1, chapterList(b).length);
    const evs = readEventsOK().filter((e) => e.id === b.id);
    const daySet = new Set(evs.map((e) => ymd(new Date(Number(e.t)))));
    let firstAt = 0;
    evs.forEach((e) => { const t = Number(e.t); if (t > 0 && (!firstAt || t < firstAt)) firstAt = t; });
    const rawAt = mark ? Number(mark.at) || 0 : 0;
    const at = rawAt > 0 && dayValid(ymd(new Date(rawAt))) ? rawAt : 0;
    /* 老用户可能没有 readEvents（事件流是后来才有的）：退回用完卷那一刻，不编日期 */
    const startAt = firstAt || at || Date.now();
    const d0 = new Date(startAt); d0.setHours(0, 0, 0, 0);
    const d1 = new Date(at || Date.now()); d1.setHours(0, 0, 0, 0);
    const span = Math.max(0, Math.round((d1 - d0) / 86400000)) + 1;
    const ann = annotationList(b.id) || [];
    /* 卷首留句：取最早留下的一条摘记。不挑「最好」的那条——机器挑不出好，
       但「最早」是这卷里第一次让人停笔的地方，它自己会说话。 */
    const firstAnn = ann.filter((x) => x && String(x.text || '').trim())
      .sort((x, y) => (Number(x.time) || 0) - (Number(y.time) || 0))[0] || null;
    return {
      at, startAt, total,
      chapters: mark ? Math.max(1, Math.round(Number(mark.ch) || total)) : total,
      days: Math.max(1, daySet.size),
      span,
      quotes: ann.filter((x) => x && x.text).length,
      noted: ann.filter((x) => x && String(x.note || '').trim()).length,
      marks: (bookmarkList(b.id) || []).length,
      chars: charNum(b),
      line: firstAnn
        ? { text: String(firstAnn.text).replace(/\s+/g, ' ').trim(), ch: Number(firstAnn.ch) || 1 }
        : null
    };
  }
  function paintFinishCard(canvas, b) {
    if (!canvas || !b) return;
    const st = finishStats(b);
    const night = ui.finishTheme === 'night';
    const C = night
      ? { bg: '#191716', ink: '#e9e2d4', sub: '#8c8478', line: 'rgba(233,226,212,.16)', seal: '#b8503f' }
      : { bg: '#f4ecdd', ink: '#2a2622', sub: '#8b8173', line: 'rgba(42,38,34,.14)', seal: '#a8382c' };
    const serif = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
    const W = FINISH_CARD_W, padX = 96, innerW = W - padX * 2;
    /* 高度先算：有摘记时卡上要多一段「最想留下的一句」，最多三行，长的收成省略号。
       无摘记就还是原来的 920，老卡的样子一分不变。 */
    canvas.width = W;
    const ctx = canvas.getContext('2d');
    let qLines = [];
    if (st.line) {
      ctx.font = '34px ' + serif;
      qLines = quoteWrap(ctx, st.line.text, innerW - 44);
      if (qLines.length > 3) {
        qLines = qLines.slice(0, 3);
        qLines[2] = quoteFit(ctx, qLines[2] + '…', innerW - 44);
      }
    }
    const H = qLines.length ? 1000 + qLines.length * 56 : 920;
    canvas.height = H;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

    /* 抬头 + 右上角一枚「竟」印 */
    ctx.fillStyle = C.sub; ctx.font = '26px ' + serif;
    ctx.fillText('墨 卷 · 合 卷', padX, 140);
    const sealS = 116, sealX = W - padX - sealS, sealY = 96;
    ctx.fillStyle = C.seal;
    ctx.fillRect(sealX, sealY, sealS, sealS);
    ctx.fillStyle = night ? '#191716' : '#f6f0e4';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '58px ' + serif;
    ctx.fillText('竟', sealX + sealS / 2, sealY + sealS / 2 + 3);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

    /* 书名 + 作者 + 规模：书名太长就收一档字号，绝不截断到认不出 */
    ctx.fillStyle = C.ink;
    let fs = 72;
    ctx.font = fs + 'px ' + serif;
    const title = '《' + b.title + '》';
    while (fs > 40 && ctx.measureText(title).width > innerW - sealS - 30) {
      fs -= 4; ctx.font = fs + 'px ' + serif;
    }
    ctx.fillText(quoteFit(ctx, title, innerW - sealS - 30), padX, 258);
    ctx.fillStyle = C.sub; ctx.font = '28px ' + serif;
    ctx.fillText(quoteFit(ctx, b.author || '佚名', innerW), padX, 306);
    const wan = st.chars >= 10000 ? (Math.round(st.chars / 1000) / 10) + ' 万字' : (st.chars ? st.chars + ' 字' : '');
    ctx.font = '24px ' + serif;
    ctx.fillText('共 ' + st.total + ' 章' + (wan ? ' · ' + wan : ''), padX, 344);

    /* 四格：读完的账 */
    const gy = 392;
    ctx.strokeStyle = C.line;
    ctx.beginPath(); ctx.moveTo(padX, gy); ctx.lineTo(padX + innerW, gy); ctx.stroke();
    const cells = [[st.days, '读了天数'], [st.span, '跨度天数'], [st.quotes, '摘记'], [st.noted || st.marks, st.noted ? '批注' : '卷签']];
    const cw = innerW / 4;
    cells.forEach(([n, l], i) => {
      const cx = padX + cw * i + cw / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = C.ink; ctx.font = '52px ' + serif;
      ctx.fillText(String(n), cx, gy + 72);
      ctx.fillStyle = C.sub; ctx.font = '22px ' + serif;
      ctx.fillText(l, cx, gy + 108);
      if (i) {
        ctx.strokeStyle = C.line;
        ctx.beginPath(); ctx.moveTo(padX + cw * i, gy + 26); ctx.lineTo(padX + cw * i, gy + 118); ctx.stroke();
      }
    });
    ctx.textAlign = 'left';
    ctx.beginPath(); ctx.moveTo(padX, gy + 140); ctx.lineTo(padX + innerW, gy + 140); ctx.stroke();

    /* 两句日期：开卷与读完 */
    ctx.fillStyle = C.sub; ctx.font = '26px ' + serif;
    ctx.fillText('开卷', padX, gy + 208);
    ctx.fillStyle = C.ink; ctx.font = '32px ' + serif;
    ctx.fillText(cnDay(st.startAt), padX + 108, gy + 208);
    ctx.fillStyle = C.sub; ctx.font = '26px ' + serif;
    ctx.fillText('读完', padX, gy + 262);
    ctx.fillStyle = C.ink; ctx.font = '32px ' + serif;
    ctx.fillText(st.at ? cnDay(st.at) : '今日', padX + 108, gy + 262);

    /* 最想留下的一句：朱砂竖线 + 三行以内的原文，底下一行小字说清出处 */
    if (qLines.length) {
      const qy = gy + 322;
      ctx.fillStyle = C.sub; ctx.font = '21px ' + serif;
      ctx.fillText('这 一 卷 最 想 留 下 的 一 句', padX, qy);
      const ty = qy + 46;
      const th = qLines.length * 56;
      ctx.fillStyle = C.seal;
      ctx.fillRect(padX, ty - 30, 4, th + 4);
      ctx.fillStyle = C.ink; ctx.font = '34px ' + serif;
      qLines.forEach((ln, i) => ctx.fillText(ln, padX + 34, ty + i * 56));
      ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
      ctx.fillText('—— 第 ' + st.line.ch + ' 章 · 这卷里最早留下的一条', padX + 34, ty + th + 20);
    }

    /* 落款：短横线 + 朱印 + 一行小字 */
    const yRule = H - 176;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, yRule); ctx.lineTo(padX + 136, yRule); ctx.stroke();
    const ss = 88, sy = yRule + 34;
    ctx.fillStyle = C.seal; ctx.fillRect(padX, sy, ss, ss);
    ctx.fillStyle = night ? '#191716' : '#f6f0e4';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '46px ' + serif;
    ctx.fillText('墨', padX + ss / 2, sy + ss / 2 + 2);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const tx = padX + ss + 34;
    ctx.fillStyle = C.ink; ctx.font = '36px ' + serif;
    ctx.fillText('墨卷', tx, sy + 38);
    ctx.fillStyle = C.sub; ctx.font = '26px ' + serif;
    ctx.fillText('卷末合卷 · ' + cnDay(st.at || Date.now()), tx, sy + 78);
  }
  /* 记为读完：第一次点才落时间，之后再点只把卡重看一遍。
     顺手把进度推到末章 100%——既然说读完了，架上就不该还挂「已读 78%」。 */
  function finishBook(b) {
    if (!b) return;
    if (!state.finished) state.finished = {};
    const total = Math.max(1, chapterList(b).length);
    if (!state.finished[b.id]) {
      state.finished[b.id] = { at: Date.now(), ch: total };
      state.progress[b.id] = { ch: total, pct: 1, updated: Date.now() };
      save();
      /* 入口就地改口：不重排正文，只在按钮上把「记为读完」换成「再看卡」 */
      $$('[data-action="finish-book"]').forEach((btn) => {
        btn.classList.add('is-done');
        btn.textContent = '已读竟 · 再看卡';
      });
      toast('已记为读完 ·《' + b.title + '》');
    }
    openFinishCard(b);
  }
  function unfinishBook(b) {
    if (!b || !(state.finished || {})[b.id]) return;
    delete state.finished[b.id];
    save();
    toast('已取消读完标记');
    closeFinishCard();
    rerender();
  }
  /* 合上一卷，下一本该翻哪本：同一类里还没读完的，同作者排前面，
     再按书名定序。挑法固定、不随机——「下一本」每次点开都换一本，
     像抽签，反倒没人信它。同类一本未读都没有时返回 null，不硬推。 */
  function nextReadOf(b) {
    if (!b) return null;
    const cat = String(b.category || '').trim();
    const author = String(b.author || '').trim();
    /* 没有分类就谈不上「同类」：宁可不出这一行，也不拿全库冒充 */
    if (!cat) return null;
    const done = state.finished || {};
    const pool = allBooks().filter((x) => x && x.id !== b.id && !done[x.id]
      && String(x.category || '').trim() === cat);
    if (!pool.length) return null;
    pool.sort((x, y) => {
      const ax = author && x.author === author ? 0 : 1;
      const ay = author && y.author === author ? 0 : 1;
      if (ax !== ay) return ax - ay;
      return String(x.title || '').localeCompare(String(y.title || ''), 'zh');
    });
    return { book: pool[0], n: pool.length };
  }
  function openFinishCard(b) {
    if (!b) return;
    ui.finishBook = b.id;
    if (!ui.finishTheme) ui.finishTheme = state.settings.theme === 'night' ? 'night' : 'day';
    let root = $('#finishCard');
    if (!root) { root = document.createElement('div'); root.id = 'finishCard'; document.body.appendChild(root); }
    mjExitCancel(root);
    const done = !!(state.finished || {})[b.id];
    /* 读完了才谈下一本；没读完就推荐，像是在催 */
    const nx = done ? nextReadOf(b) : null;
    /* 卡上画的是数，读屏只看得见标签：把概要写进 aria-label，不然视障用户只听到「一张图」 */
    const st = finishStats(b);
    const sum = '《' + b.title + '》读竟卡：共 ' + st.total + ' 章，读了 ' + st.days + ' 天，摘记 '
      + st.quotes + ' 条，批注 ' + st.noted + ' 条，卷签 ' + st.marks + ' 枚'
      + (st.line ? '；最想留下的一句：' + st.line.text : '');
    root.innerHTML = `<div class="sh-backdrop" data-action="finish-close"></div>
      <div class="sh-card qc-card" role="dialog" aria-label="${esc(sum)}">
        <div class="sh-head"><b>读 竟</b>
          <button class="icon-btn" data-action="finish-close" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">
          <canvas id="finishCanvas" class="qc-canvas" role="img" aria-label="${esc(sum)}${done ? '（已记为读完）' : ''}"></canvas>
          ${nx ? (() => {
            /* 记着：把下一本先贴上「想读」，等有心情再翻。已经标成在读/已读的
               就不摆这枚——那一卷早有归属，再问一遍「要不要记着」是多余的 */
            const tag = (state.bookTags || {})[nx.book.id] || '';
            const keep = tag === 'want';
            return `<div class="qc-next-row">
            <button class="qc-next" data-action="finish-next" data-val="${esc(nx.book.id)}"
              aria-label="同类还有 ${nx.n} 卷未读，下一本《${esc(nx.book.title)}》">
              <span class="qc-next-k">同类还有 <b>${nx.n}</b> 卷没读</span>
              <em class="qc-next-t">下一本 ·《${esc(nx.book.title)}》</em>${icon('right', 'ic-sm')}
            </button>${(!tag || keep) ? `<button class="qc-keep${keep ? ' is-on' : ''}"
              data-action="finish-want" data-val="${esc(nx.book.id)}" aria-pressed="${keep}"
              title="${keep ? '取消「想读」标记' : '先记进「想读」，以后再读'}">${keep ? '已记着' : '记着'}</button>` : ''}
          </div>`;
          })() : ''}
          <div class="qc-acts">
            <button class="btn btn-ghost btn-sm" data-action="finish-theme">换纸色</button>
            <button class="btn btn-primary btn-sm" data-action="finish-save">保存图片</button>
            ${done ? '<button class="btn btn-ghost btn-sm btn-danger" data-action="finish-undo">取消读完</button>' : ''}
          </div>
          <div class="qc-tip">这一卷的账：读了几天、留下几条摘记，都在卡上。${st.line ? '卡上那句是你在这卷里最早留下的一条摘记——不挑最好的，挑最早的。' : '这卷还没留下摘记，选中一段文字划线，卡上就会多出一句。'}</div>
        </div>
      </div>`;
    syncModalInert();
    paintFinishCard($('#finishCanvas'), b);
  }
  function closeFinishCard() {
    const r = $('#finishCard');
    if (r) mjExitDo(r, 'mj-fade-out', () => r.remove());
  }
  /* ---------- 笔记就地补批注 ----------
     攒下半本书的划线以后，「我的笔记」里想给某一条补一句，原先得跳回正文那一章、
     找到那句话、再重划一次才能写——为了写十个字跑三屏。这里摊一张小卡就地写：
     原文在上、批注在下，存完接着看下一条。改、清除走同一条路，列表不倒序。 */
  const ANN_NOTE_MAX = 600;
  function openAnnNote(bid, idx) {
    const list = (state.annotations || {})[bid] || [];
    const a = list[idx];
    if (!a) { toast('这条笔记已经不在列表里了'); return; }
    ui.annNote = { bid, idx };
    let root = $('#annNote');
    if (!root) { root = document.createElement('div'); root.id = 'annNote'; document.body.appendChild(root); }
    mjExitCancel(root);
    const bt = (getBook(bid) || {}).title || '已删除的卷';
    const quote = a.text.length > 110 ? a.text.slice(0, 110) + '…' : a.text;
    root.innerHTML = `<div class="sh-backdrop" data-action="ann-note-cancel"></div>
      <div class="sh-card ann-note-card" role="dialog" aria-label="给《${esc(bt)}》第 ${a.ch} 章这条划线的批注">
        <div class="sh-head"><b>批 注</b>
          <button class="icon-btn" data-action="ann-note-cancel" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">
          <div class="ann-note-quote"><i class="ann-dot hl-${esc(a.color || 'red')}"></i>${esc(quote)}</div>
          <div class="ann-note-meta">《${esc(bt)}》 · 第 ${a.ch} 章${a.note ? ' · 已有批注' : ''}</div>
          <textarea id="annNoteInput" rows="4" maxlength="${ANN_NOTE_MAX}" placeholder="写点想法…">${esc(a.note || '')}</textarea>
          <div class="ann-note-count" id="annNoteCount">${(a.note || '').length} / ${ANN_NOTE_MAX}</div>
          <div class="qc-acts">
            ${a.note ? '<button class="btn btn-ghost btn-sm btn-danger" data-action="ann-note-clear">清除批注</button>' : ''}
            <button class="btn btn-ghost btn-sm" data-action="ann-note-cancel">取消</button>
            <button class="btn btn-primary btn-sm" data-action="ann-note-save">保存</button>
          </div>
        </div>
      </div>`;
    syncModalInert();
    const inp = $('#annNoteInput');
    if (inp) {
      inp.addEventListener('input', () => {
        const c = $('#annNoteCount');
        if (c) c.textContent = inp.value.length + ' / ' + ANN_NOTE_MAX;
      });
      /* 批注要换行，回车不能当提交；Ctrl/⌘ + 回车才是「写完存下」 */
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); saveAnnNote(); }
      });
      /* 接在末尾等，方便接着写；不整段选中，改一半的批注不该被回车一下全抹掉 */
      inp.focus({ preventScroll: true });
      const n = inp.value.length;
      try { inp.setSelectionRange(n, n); } catch (e) { /* 忽略 */ }
    }
  }
  function closeAnnNote() {
    const r = $('#annNote');
    ui.annNote = null;
    if (r) mjExitDo(r, 'mj-fade-out', () => r.remove());
  }
  /* 存完把焦点送回刚才那一行：用键盘一路改下来的人，不必再从页首 Tab 一遍 */
  function focusAnnRow(t) {
    if (!t) return;
    const btn = $$('[data-action="ann-note-open"]').find((x) =>
      x.dataset.id === t.bid && Number(x.dataset.val) === t.idx);
    if (btn) btn.focus({ preventScroll: true });
  }
  function saveAnnNote() {
    const t = ui.annNote;
    const inp = $('#annNoteInput');
    if (!t || !inp) return;
    const txt = inp.value.trim();
    /* 空的保存多半是想删掉批注，但「不写」和「删掉」是两件事——让它走明写着的「清除批注」 */
    if (!txt) { toast('写点东西再保存；要撤掉批注点「清除批注」'); inp.focus(); return; }
    const list = (state.annotations || {})[t.bid] || [];
    const a = list[t.idx];
    if (!a) { closeAnnNote(); return; }
    if ((a.note || '') === txt) { closeAnnNote(); toast('批注没变'); return; }
    a.note = txt;
    save();
    closeAnnNote();
    rerender();
    focusAnnRow(t);
    toast('批注已存');
  }
  function clearAnnNote() {
    const t = ui.annNote;
    if (!t) return;
    const list = (state.annotations || {})[t.bid] || [];
    const a = list[t.idx];
    closeAnnNote();
    if (!a || !a.note) return;
    a.note = '';
    save();
    rerender();
    focusAnnRow(t);
    toast('批注已清除，划线还在');
  }
  function saveFinishCard() {
    const cv = $('#finishCanvas');
    if (!cv || !cv.width) { toast('图片还没画好'); return; }
    const b = getBook(ui.finishBook);
    const name = ('墨卷读竟-' + ((b && b.title) || '一卷') + '-' + today() + '.png').replace(/[\\/:*?"<>|\s]+/g, '-');
    const done = (blob) => {
      if (!blob) { toast('生成图片失败'); return; }
      if (downloadBlob(name, blob)) toast('读竟卡已存下');
      else toast('这个浏览器存不了图片');
    };
    if (cv.toBlob) cv.toBlob(done, 'image/png');
    else toast('这个浏览器存不了图片');
  }


  /* 阅读记录时间轴：按天聚合读墨时长与翻章事件，展示最近有记录的 7 天。
     数据来自已有的 state.readLog（每日秒数）与 state.readEvents（翻章事件）。 */
  function readTimelineHtml() {
    const evs = readEventsOK();
    if (!evs.length && !Object.keys(state.readLog || {}).some((k) => readDaySec(k) > 0)) return '';
    /* 把事件按「日期」分组 */
    const byDay = new Map();
    evs.forEach((e) => {
      const d = ymd(new Date(e.t));
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(e);
    });
    const days = Array.from(byDay.keys()).sort().reverse().slice(0, 7);
    if (!days.length) return '';
    const fmt = (ts) => new Date(ts).toTimeString().slice(0, 5);
    return `<div class="section">${sectionHead('读墨时间轴', '', '')}
      <div class="timeline">${days.map((d) => {
        const min = Math.round(readDaySec(d) / 60);
        const list = (byDay.get(d) || []).slice(-6).reverse();
        const label = d === today() ? '今天' : (d === ymd(new Date(Date.now() - 86400000)) ? '昨天' : d.slice(5));
        return `<div class="tl-day"><div class="tl-head"><b>${label}</b>
          <button class="tl-more" data-action="hm-day" data-val="${d}" title="看这天翻了哪几章">明细 ›</button>
          <span>${min ? min + ' 分钟' : '—'}</span></div>
          <div class="tl-items">${list.length ? list.map((e) => {
            const b = getBook(e.id);
            return `<div class="tl-item"><i>${fmt(e.t)}</i><span>读到《${esc(b ? b.title : e.id)}》第 ${e.ch} 章</span></div>`;
          }).join('') : '<div class="tl-item muted">这天没有翻章记录</div>'}</div></div>`;
      }).join('')}</div></div>`;
  }

  /* ---------- 墨斋的「已竟」书架 ----------
     读完的卷不再只靠书架角上一枚小印认，墨斋单开一格收着：
     按读完的日子倒序，点一条就重看那天的读竟卡。
     卷被删了、书源撤了的，这里自动不出现——不报错，也不留空行。 */

  /* 一年一格。读完的日子会横跨好几年：一年一年收着，
     翻起来才看得出「哪年合上的卷多」，也免得每行都重复一个年份。 */
  /* 日子坏了、或钟点走快带进未来日，一律落回今天零点（与 doneDateOf 同一道闸）。
     年份与月份都从这一个口取，否则年份算今年、月份却算成 1970 年 1 月或明年。 */
  function finDateOf(ts) { return doneDateOf(ts); }
  function finYearOf(ts) { return finDateOf(ts).getFullYear(); }
  /* 只写月日：年份已经升到年格上去了 */
  function finMD(ts) {
    const d = finDateOf(ts);
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
  }
  /* 距今多远，按整日算不按小时：早上翻的卷到晚上仍是「今天」，
     否则会写成「0 天前」。ts 不是正数（老状态里没记时间）就返回空串，
     让调用方自己决定不写这一句，而不是谎称「今天」 */
  function agoText(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((day(new Date()) - day(d)) / 86400000);
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days < 30) return days + ' 天前';
    if (days < 365) return Math.round(days / 30) + ' 个月前';
    return Math.round(days / 365) + ' 年前';
  }
  /* 几天前读完的：书肆里说「昨天读完」比「12 月 6 日读完」更像人话——
     那里问的不是「哪一天」，是「有多近」 */
  function finAgo(ts) {
    const s = agoText(ts);
    return s ? s + '读完' : '今天读完';
  }
  /* 「接着读」行尾那句：这一卷上次是什么时候翻的 */
  function readAgo(ts) { return agoText(ts); }
  /* 「接着听」行尾那句要细到分钟。听书是一口气听下去的：
     早上出门一路听，晚上回来该看见「9 小时前」而不是笼统一句「今天」；
     刚把手机放下倒杯水，回来该看见「刚刚」——这两个时刻在整日口径里
     长得一模一样，而它们对「要不要接着听」的意思完全不同。
     一天以前交回 agoText：隔了几天，「3 天前」比「74 小时前」清楚。 */
  function listenAgo(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const diff = Date.now() - n;
    /* 未来时间（备份还原时时钟偏了）按「刚刚」算，不出负数 */
    if (diff < 60000) return '刚刚';
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return mins + ' 分钟前';
    const d = new Date(n), now = new Date();
    if (d.toDateString() === now.toDateString()) return Math.floor(diff / 3600000) + ' 小时前';
    return agoText(ts);
  }
  /* 这一类里还有几卷（不含这一本自己）：读完一本最想问的就是
     「这路子还有别的吗」，把数报在手边，省得自己去分类页数 */
  function sameCatN(b) {
    if (!b || !b.category) return 0;
    return allBooks().filter((x) => x.category === b.category && x.id !== b.id).length;
  }
  /* 书肆首页的「近期读竟」：读完一卷再回来找下一本，是这儿最常发生的事。
     只摆最近 45 天合上的几卷（最多 4 卷），久了就不摆——半年前的旧账
     冒充「近期」，不如去墨斋慢慢翻。 */
  function recentFinishedHtml() {
    const fin = state.finished || {};
    const since = Date.now() - 45 * 86400000;
    const rows = Object.keys(fin).map((id) => {
      const b = getBook(id), m = fin[id];
      if (!b || !m) return null;
      const at = Number(m.at) || 0;
      /* 坏日子、未来日与 45 天前的旧账都不按原时刻摆：
         前两者落回今天零点，不冒充「近期」里刚读完的那一卷 */
      const day = at > 0 ? doneDateOf(at).getTime() : 0;
      if (!(at > 0) || day < since) return null;
      return { b, at: day };
    }).filter(Boolean).sort((x, y) => y.at - x.at);
    if (!rows.length) return '';
    /* 同类那个小胶囊是卡片之外的兄弟按钮：卡片本身已经是 button，
       里面再套一个 button，点哪儿都只算外层的 */
    const item = (r) => {
      const n = sameCatN(r.b);
      return `<div class="fin-recent-item">
        <button class="fin-recent" data-action="open-finish-card" data-val="${esc(r.b.id)}"
          title="重看《${esc(r.b.title)}》的读竟卡">
          <span class="cover-wrap">${coverHtml(r.b)}<i class="fin-recent-mark">竟</i></span>
          <b class="fin-recent-name">《${esc(r.b.title)}》</b>
          <small class="fin-recent-ago">${esc(finAgo(r.at))}</small>
        </button>${n ? `<button class="fin-recent-cat" data-action="quick-cat" data-val="${esc(r.b.category)}"
          title="看「${esc(r.b.category)}」这一类里的 ${n} 卷">同类 ${n} 卷</button>` : ''}</div>`;
    };
    return `<div class="section">${sectionHead('近期读竟 · ' + rows.length + ' 卷', '看已竟', 'go-me-fin')}
      <div class="book-hscroll fin-recents">${rows.slice(0, 4).map(item).join('')}</div></div>`;
  }
  function finGroups(rows) {
    const map = new Map();
    rows.forEach((r) => {
      const y = finYearOf(r.at);
      if (!map.has(y)) map.set(y, []);
      map.get(y).push(r);
    });
    return Array.from(map.keys()).sort((a, b) => b - a).map((y) => {
      const g = map.get(y);
      return { year: y, rows: g, quotes: g.reduce((a, r) => a + r.quotes, 0) };
    });
  }
  /* 这一年里哪个月合上的卷多：只列有卷的月份，排成一排细柱。
     一年读完七八卷的人，柱子高低就看出是匀着读、还是攒在某一月里读完的。 */
  function finMonths(rows) {
    const bins = new Array(12).fill(0);
    rows.forEach((r) => { bins[finDateOf(r.at).getMonth()] += 1; });
    const top = Math.max.apply(null, bins);
    const list = bins.map((n, i) => ({ m: i + 1, n })).filter((x) => x.n > 0);
    return { list, top, peak: bins.indexOf(top) + 1 };
  }
  /* 柱谱：一月一格，柱子按这一月几卷分四档高低，最盛那月着朱砂。
     只有一年只读了两三卷、还都攒在同一个月时，柱谱看不出形状，索性不出。
     pick 是正被筛着的月份：只有它着朱砂、并按下，右上角换成「看全年」。 */
  function finMonthsHtml(g, pick) {
    if (g.rows.length < 2) return '';
    const mo = finMonths(g.rows);
    if (mo.list.length < 2) return '';
    const peak = pick || (mo.top > 1 ? mo.peak : 0);
    const bars = mo.list.map((x) => {
      const lv = mo.top <= 1 ? 2 : Math.max(1, Math.round((x.n / mo.top) * 4));
      const on = x.m === pick;
      const cls = 'fin-m' + (x.m === peak ? ' is-peak' : '') + (on ? ' is-on' : '');
      return `<button class="${cls}" data-l="${lv}" data-action="fin-month" data-val="${g.year}-${x.m}"
        aria-pressed="${on ? 'true' : 'false'}" aria-label="${x.m} 月 ${x.n} 卷${on ? '，再看全部' : '，只看这一月'}"
        title="${x.m} 月 · ${x.n} 卷 · ${on ? '再看全部' : '只看这一月'}"><b>${x.m}</b></button>`;
    }).join('');
    const label = g.year + ' 年每月合上几卷：' + mo.list.map((x) => x.m + ' 月 ' + x.n + ' 卷').join('，')
      + '。点一根柱只看那一月。';
    const tip = pick
      ? '<button class="fin-months-tip is-act" data-action="fin-month-all">看全年</button>'
      : (peak ? `<span class="fin-months-tip">最盛在 ${peak} 月</span>`
        : '<span class="fin-months-tip">每月各一卷</span>');
    return `<div class="fin-months"${pick ? ' data-pick="1"' : ''} role="group" aria-label="${esc(label)}">${bars}${tip}</div>`;
  }
  /* 年格头点一下就把这一年收起来：读上几年，账就长了，
     想看今年得先滚过全部旧账。收起的是「看」不是「账」——
     格头照旧写着这一年几卷，只是行不铺开。会话态，不进备份。 */
  function finFoldKey(kind, year) { return kind + ':' + year; }
  function finIsFolded(kind, year) { return !!ui.foldedYear[finFoldKey(kind, year)]; }
  /* 年格头：年份、小标、细线、右字裹在一个按钮里（点一下收/展）。
     柱谱与行都是它的兄弟——button 里套 button 是点不动的。 */
  function finYearHead(kind, year, o) {
    const folded = !!o.fold && finIsFolded(kind, year);
    const core = `<b>${year} 年</b>${o.badge || ''}<span class="fin-year-rule"></span>`
      + `<span class="fin-year-n">${o.n}</span>`;
    const head = o.fold
      ? `<button class="fin-year-tog" data-action="fin-fold" data-val="${finFoldKey(kind, year)}"
          aria-expanded="${folded ? 'false' : 'true'}"
          title="${folded ? '展开 ' + year + ' 年' : '收起 ' + year + ' 年，只留这一行账'}">${core}<i class="fin-fold-i" aria-hidden="true"></i></button>`
      : `<span class="fin-year-tog">${core}</span>`;
    return `<div class="fin-year${kind === 'run' ? ' run-year' : ''}${folded ? ' is-folded' : ''}"`
      + `${o.cur ? ' data-cur="1"' : ''}>${head}${folded ? '' : (o.extra || '')}</div>`;
  }
  function finishedShelfHtml() {
    const fin = state.finished || {};
    const rows = Object.keys(fin).map((id) => {
      const b = getBook(id), m = fin[id];
      if (!b || !m) return null;
      const st = finishStats(b);
      return {
        b, at: doneDateOf(Number(m.at) || 0).getTime(),
        total: st ? st.total : Math.max(1, Math.round(Number(m.ch) || 1)),
        quotes: st ? st.quotes : 0,
        noted: st ? st.noted : 0
      };
    }).filter(Boolean).sort((x, y) => y.at - x.at);
    if (!rows.length) return '';
    const qs = rows.reduce((a, r) => a + r.quotes, 0);
    const thisYear = new Date().getFullYear();
    /* 点月份柱就地筛：只留这一年、这一月合上的卷。柱谱仍按整年画（否则只剩一根），
       被筛掉的月份柱淡着，好让人随时换一个月看。 */
    let groups = finGroups(rows);
    let pick = 0;
    if (ui.finMonth && Number(ui.finMonth.year) && Number(ui.finMonth.month)) {
      const keep = groups.filter((g) => g.year === Number(ui.finMonth.year)).map((g) => {
        const l = g.rows.filter((r) => finDateOf(r.at).getMonth() + 1 === Number(ui.finMonth.month));
        return l.length ? { year: g.year, rows: l, all: g.rows, quotes: l.reduce((a, r) => a + r.quotes, 0) } : null;
      }).filter(Boolean);
      /* 那一月已经没卷了（书撤了、备份倒了）：当没筛，不摆一格空架子 */
      if (keep.length) { groups = keep; pick = Number(ui.finMonth.month); }
      else ui.finMonth = null;
    }
    const shown = groups.reduce((a, g) => a + g.rows.length, 0);
    const itemHtml = (r) => `<button class="fin-item" data-action="open-finish-card" data-val="${r.b.id}" title="重看《${esc(r.b.title)}》的读竟卡">
          <span class="fin-seal">竟</span>
          <span class="fin-txt"><b>《${esc(r.b.title)}》</b>
            <small>${esc(r.b.author || '佚名')} · 共 ${r.total} 章 · ${finMD(r.at)} 读完</small></span>
          <span class="fin-meta">${r.quotes ? r.quotes + ' 摘' : ''}${r.noted ? ' · ' + r.noted + ' 批' : ''}</span>
        </button>`;
    const head = pick
      ? '已竟 · ' + pick + ' 月 · ' + shown + ' 卷'
      : '已竟 · ' + rows.length + ' 卷';
    /* 只筛着某一月时，「去书架」顺手把这一月带过去：那一月的卷都在架上哪儿，
       从这儿点一下就能顺着看；没筛就照旧只是去书架 */
    return `<div class="section">${sectionHead(head, '去书架', 'go-shelf',
      pick ? groups[0].year + '-' + pick : '')}
      <div class="fin-shelf">${groups.map((g) => {
        const folded = finIsFolded('fin', g.year);
        return finYearHead('fin', g.year, {
          cur: g.year === thisYear,
          badge: pick ? `<i class="fin-year-pick">${pick} 月</i>`
            : (g.year === thisYear ? '<i class="fin-year-cur">今年</i>' : ''),
          n: g.rows.length + ' 卷' + (g.quotes ? ' · ' + g.quotes + ' 摘' : ''),
          /* 正筛着某一月时不收：收了就看不见刚筛出来的那几卷 */
          fold: !pick,
          extra: pick ? finMonthsHtml({ year: g.year, rows: g.all }, pick) : finMonthsHtml(g, 0)
        }) + (folded ? '' : g.rows.map(itemHtml).join(''));
      }).join('')}</div>
      <div class="fin-note">${pick
        ? `只看 ${pick} 月合上的 ${shown} 卷，点柱谱上的「看全年」回到整年。`
        : `读完的卷按年收在这里，点一条重看那天的读竟卡。${qs ? '这些年里留下 ' + qs + ' 条摘记。' : ''}`
          + `${groups.length > 1 ? '年份点一下能收起，收起的不占地方。' : ''}`}</div>
    </div>`;
  }
  /* ---------- 墨斋的「连卷听记」 ----------
     连卷一路念到架上最后一卷，是这软件里最费时间的一件事，
     可它原先只在收尾那一刻的 toast 里活几秒，刷新就没了。
     这里按程记一行：哪天、念完几卷、都是哪几卷。
     单卷念完不记——那是平常听完一卷，不算「一程」。
     年头一多就按年收（跟「已竟」一个形状）：二十行摊在一起，
     看不出哪一年连卷走得最勤；收了年，年份只说一次，行里只留月日。 */
  /* 这一程的分量：念了几章、听了多久。卷数只说「翻过几本」，
     章数与时间才说得清「这一程花了多少工夫」 */
  function durText(sec) {
    const n = Math.max(0, Math.round(Number(sec) || 0));
    if (!n) return '';
    if (n < 60) return '不到 1 分钟';
    const m = Math.round(n / 60);
    if (m < 60) return m + ' 分钟';
    const h = Math.floor(m / 60), mm = m % 60;
    return h + ' 小时' + (mm ? ' ' + mm + ' 分' : '');
  }
  /* 连卷听记的去重键：时刻 + 卷名，合并两份备份时认同一程，不重复摆 */
  function runKey(r) {
    return (Number(r && r.at) || 0) + '|' + (Array.isArray(r && r.names) ? r.names.join('|') : '');
  }
  /* 连卷听记的唯一读法：与读竟 doneDateOf 同一道闸，未来程与坏日子落回今天零点。
     不印未来年月日、不造未来年格、不抢今天已有程的排位，也不让一程听账凭空消失；
     排序与分组都从这一处取，原键一字不动。 */
  function runOK(r) {
    if (!r || typeof r !== 'object') return false;
    if (!(Number(r.n) >= 2) || !Array.isArray(r.names) || r.names.length < 2) return false;
    const t = Number(r.at);
    return Number.isFinite(t) && t > 0 && !isNaN(new Date(t).getTime());
  }
  function runDateOf(r) { return doneDateOf(r.at).getTime(); }
  function runsOK() {
    return (Array.isArray(state.listenRuns) ? state.listenRuns : [])
      .filter(runOK)
      .sort((a, b) => runDateOf(b) - runDateOf(a));
  }
  function runCost(r) {
    const bits = [];
    if (r.ch > 0) bits.push(r.ch + ' 章');
    const d = durText(r.sec);
    /* 「不到 1 分钟」前面再加个「约」就别扭了：就这么点工夫，不用估 */
    if (d) bits.push(/^不到/.test(d) ? d : '约 ' + d);
    return bits.join(' · ');
  }
  /* 几程加起来的账：程数只说「连卷走过几趟」，
     卷数、章数、时间才说得清「这些日子里一共搭进去多少工夫」 */
  function runsTotal(runs) {
    return (Array.isArray(runs) ? runs : []).reduce((a, r) => {
      a.n += Number(r.n) || 0;
      a.ch += Number(r.ch) || 0;
      a.sec += Number(r.sec) || 0;
      return a;
    }, { n: 0, ch: 0, sec: 0 });
  }
  /* 一年一格：程数、卷数、时长都收在格头；日子坏掉的落回今天那一年
     （跟「已竟」同一个口取日期，免得年份算今年、行里却写着 1970 年） */
  function runGroups(runs) {
    const map = new Map();
    runs.forEach((r) => {
      const y = finYearOf(r.at);
      if (!map.has(y)) map.set(y, []);
      map.get(y).push(r);
    });
    return Array.from(map.keys()).sort((a, b) => b - a).map((y) => {
      const g = map.get(y);
      return { year: y, runs: g, tot: runsTotal(g) };
    });
  }
  /* 这一程的末卷还在架上吗：在就返回 id，能点着接着听；不在就没有可点的行 */
  function runLiveId(r) {
    const lastId = (Array.isArray(r.ids) && r.ids.length === r.names.length)
      ? r.ids[r.ids.length - 1] : '';
    return lastId && getBook(lastId) ? lastId : '';
  }
  function listenRunsHtml() {
    const runs = runsOK();
    if (!runs.length) return '';
    /* 格头右边挂总账：每一行说一趟，格头说这些年一共。字小、不抢标题 */
    const tot = runsTotal(runs);
    const totDur = durText(tot.sec);
    const sum = '共 ' + tot.n + ' 卷' + (totDur ? ' · ' + (/^不到/.test(totDur) ? totDur : '约 ' + totDur) : '');
    const sumTip = '这几程共念 ' + tot.n + ' 卷' + (tot.ch ? '、' + tot.ch + ' 章' : '') + (totDur ? '，' + totDur : '');

    const rowHtml = (r) => {
      /* 末卷还在架上才点得动：那一程停在哪儿，就是从那本接着听。
         卷已删、书源撤了、或是老备份里没有 id 的，就只当一行账看 */
      const lastId = runLiveId(r);
      const live = lastId ? getBook(lastId) : null;
      /* 章数与时长跟在「念完几卷」后面（淡字），卷名那行就留给卷名：
         挤在同一行时，三个书名一占，后面的「几章、多久」正好被截掉 */
      const cost = runCost(r);
      const names = r.names.map((t) => '《' + t + '》').join(' → ');
      const inner = `<span class="fin-seal run-seal">听</span>
          <span class="fin-txt"><b>连卷念完 ${r.n} 卷${cost ? `<i class="run-cost">${esc(cost)}</i>` : ''}</b>
            <small title="${esc(names)}">${esc(names)}</small></span>
          <span class="fin-meta">${finMD(r.at)}</span>`;
      return live
        ? `<button class="fin-item run-item is-act" data-action="run-listen" data-val="${esc(lastId)}"
            title="接着听《${esc(live.title)}》">${inner}</button>`
        : `<div class="fin-item run-item">${inner}</div>`;
    };
    const thisYear = new Date().getFullYear();
    /* 年格头：一年走了几程、多少卷、搭进去多久。这一格是「听」的账，
       所以「今年」那枚小标跟着换成青竹，不跟着上面的「已竟」一路朱砂。
       点一下收起这一年，跟「已竟」一样 */
    const yearHead = (g) => {
      const d = durText(g.tot.sec);
      const n = g.runs.length + ' 程 · ' + g.tot.n + ' 卷'
        + (d ? ' · ' + (/^不到/.test(d) ? d : '约 ' + d) : '');
      return finYearHead('run', g.year, {
        cur: g.year === thisYear,
        badge: g.year === thisYear ? '<i class="fin-year-cur">今年</i>' : '',
        n: esc(n), fold: true
      });
    };
    /* 年份多于一个才提「能收起」：只有一年时收起没意义，说了反成噪音 */
    const groups = runGroups(runs);
    return `<div class="section"><div class="section-head">
      <h2 class="section-title">连卷听记 · ${runs.length} 程</h2>
      <span class="run-sum" title="${esc(sumTip)}">${esc(sum)}</span>
      </div>
      <div class="fin-shelf">${groups
        .map((g) => yearHead(g) + (finIsFolded('run', g.year) ? '' : g.runs.map(rowHtml).join(''))).join('')}</div>
      <div class="fin-note">连卷念到架上最后一卷时记一笔${runs.some((r) => runLiveId(r))
        ? '，点一行接着听那一程的末卷' : ''}。单卷念完不记——那是平常听完一卷，不算一程。${
        groups.length > 1 ? '年份点一下能收起。' : ''}</div>    </div>`;
  }
  /* ---------- 墨斋的「听墨」 ----------
     v196 把听的时间从读墨里切出来单记，v201 又把账落到每一卷上；
     可这两笔账一直没有住处：总账缩成读墨卡底下那行「另听 X 分钟」，
     按卷的账只在各自卷详情里认得出。想知道「一共听了多久、哪几卷听得最久」，
     得一本一本点进去。这一节把两笔账摆到一处：累计、听过几天、按卷排行。
     一分钟以内整节不摆——听了一句就走的，不算听过什么。
     排行只列还在架上的卷（删掉的卷没有名字可写），柱子的深浅按各卷时长归一。 */
  /* 近半年每月听了多少：listenLog 是每日的秒数，按月加总就有。
     这一节原先只有「一共」与「哪几卷」，没有时间轴——「这个月听得比上个月多吗」
     得去翻七日柱状图，而那张只有七天。这里补一条半年的尺：六根柱子、
     月份标在底下、最多的那个月写在角上。只听没读的日子也算——数的是耳朵的时间。 */
  function listenMonths() {
    const log = state.listenLog || {};
    const keys = Object.keys(log);
    const now = new Date();
    const out = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      let sec = 0;
      const tkey = today();
      /* 备份里混进未来的日子、或键长得不像日期：不进任何一根柱子，也不进那个月的明细 */
      keys.forEach((k) => {
        if (String(k).slice(0, 7) === key && /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= tkey)
          sec += Math.max(0, Number(log[k]) || 0);
      });
      out.push({ key, m: d.getMonth() + 1, sec, cur: i === 0 });
    }
    return out;
  }
  function listenInkHtml() {
    const total = Math.max(0, Number(state.listenSeconds) || 0);
    if (total < 60) return '';
    const log = state.listenLog || {};
    const days = Object.keys(log).filter((k) => listenDaySec(k) > 0).sort();
    /* 最长连听：与读墨年历那边同一套算法（逐日比对是否相差一天），只是数据换成听 */
    let best = 0, run = 0, prev = '';
    days.forEach((k) => {
      const t = new Date(k + 'T00:00:00').getTime();
      run = (prev && Math.round((t - new Date(prev + 'T00:00:00').getTime()) / 86400000) === 1) ? run + 1 : 1;
      prev = k;
      if (run > best) best = run;
    });
    const all = Object.keys(state.listenBooks || {})
      .map((id) => ({ b: getBook(id), sec: Math.max(0, Number(state.listenBooks[id]) || 0) }))
      .filter((r) => r.sec >= 60);
    const rows = all.filter((r) => r.b).sort((a, b) => b.sec - a.sec);
    const gone = all.length - rows.length;
    const TOP = 6;
    /* 超过六卷时默认仍只摆前六，但不再是一堵墙：点「看全部」摊开整张榜。
       展开后柱子的尺子仍是「最久的那一卷」，不按当前这几行重新归一——
       否则后半段的柱子会忽然长回去，横着就比不得了。 */
    const allOn = !!ui.inkRankAll && rows.length > TOP;
    const top = allOn ? rows : rows.slice(0, TOP);
    const max = rows.length ? rows[0].sec : 1;
    const todaySec = listenDaySec(today());
    const stat = [];
    if (days.length) stat.push('听过 <b>' + days.length + '</b> 天');
    if (best > 1) stat.push('最长连听 <b>' + best + '</b> 天');
    /* 今天听的在读墨记那张柱状图上也看得见，这里只补一句「今天」——
       当天一分钟都没听就整段不写，不留一个「今天 0 分钟」占地方 */
    if (todaySec >= 60) stat.push('今天 <b>' + durText(todaySec) + '</b>');
    const rowHtml = (r) => {
      /* 「已听约 X%」放在时长后面，与书肆「接着听」行同一个算法、同一句话。
         没有听位的卷（换机并来的账、听位清过）只写时长，不编一个成数。 */
      const g = listenBookGoAttr(r.b);
      return `<button class="hm-rank-row is-act" data-action="shelf-listen" data-id="${esc(r.b.id)}" data-val="${g.ch}"
        title="${esc(g.title)}">
        <span class="hm-rank-name">《${esc(r.b.title)}》</span>
        <span class="hm-rank-bar"><i style="width:${Math.max(6, Math.round(r.sec / max * 100))}%"></i></span>
        <span class="hm-rank-n">${esc(durText(r.sec))}</span>${g.pct ? `<i class="hm-rank-pct">${esc(g.pct)}</i>` : ''}</button>`;
    };
    const rankMore = rows.length > TOP
      ? `<button class="ink-rank-more${allOn ? ' is-open' : ''}" data-action="ink-rank-toggle"
          title="${allOn ? '收起，仍只看最久的六卷' : '摊开全部 ' + rows.length + ' 卷，按听时排'}">${allOn ? '收起' : '看全部 ' + rows.length + ' 卷'} ${icon('right', 'ic-sm')}</button>`
      : '';
    const notes = ['听书的时长与读墨分开记，不进读墨目标' + (top.length ? '；点一行接着听那一卷' : '')];
    if (rows.length > TOP) notes.push(allOn
      ? '已列出全部 ' + rows.length + ' 卷，点「收起」回到前六'
      : '只列听得最久的 ' + TOP + ' 卷，点「看全部」摊开');
    if (gone) notes.push('另有 ' + gone + ' 卷已不在架上');
    /* 半年那六根柱子：最高的那根满格 38px，其余按比例；一分没听的月份留一道
       2px 的中性矮桩（不是青竹——那等于说「这个月听了点儿」）。半年的账全空时
       整段不摆（老备份只有总账，底下会是一排空桩）。 */
    const months = listenMonths();
    const mMax = Math.max(0, ...months.map((m) => m.sec));
    const mPeak = months.reduce((a, m) => (m.sec > a.sec ? m : a), months[0]);
    /* 有账的月份做成可按的柱子：点开那个月的听墨明细。
       一分没听的、以及零碎到不足一分钟的月份只留柱子不摆按钮——
       与「听墨」整节、卷详情页同一条口径，不为一个空弹层开门。 */
    const monthBlock = mMax > 0 ? `<div class="ink-months">
        <div class="ink-m-head"><span>近半年每月</span><span class="ink-m-max">最多 <b>${mPeak.m} 月</b> ${esc(durText(mPeak.sec))}</span></div>
        <div class="ink-m-grid">
          ${months.map((m) => {
            const can = m.sec >= 60;
            /* 有按卷按日账时说清「哪几天听了哪几卷」，老账仍只说「哪几天在听」 */
            const mDayBooks = can && listenRangeBooks(m.key).booked >= 60;
            const tip = m.m + ' 月 · ' + (m.sec ? durText(m.sec) : '一分没听')
              + (can ? (mDayBooks ? ' · 点开看这个月哪几天听了哪几卷' : ' · 点开看这个月哪几天在听') : (m.sec ? ' · 不足一分钟' : ''));
            const open = can ? 'button type="button"' : 'div';
            const close = can ? 'button' : 'div';
            const act = can ? ` data-action="ink-month" data-val="${m.key}" aria-label="${esc(tip)}"` : '';
            return `<${open} class="ink-m-col${m.sec === mMax ? ' is-max' : ''}${m.sec ? '' : ' is-zero'}${m.cur ? ' is-cur' : ''}${can ? ' is-act' : ''}" title="${esc(tip)}"${act}>
            <i style="height:${m.sec ? Math.max(3, Math.round(m.sec / mMax * 38)) : 2}px"></i>
            <span>${m.m}月</span></${close}>`;
          }).join('')}
        </div></div>` : '';
    if (monthBlock) notes.push('点一根柱子看那个月哪几天在听'
      + (months.some((m) => m.sec >= 60 && listenRangeBooks(m.key).booked >= 60)
        ? '、哪几卷（老账没有就不列）' : ''));
    return `<div class="section"><div class="section-head">
      <h2 class="section-title">听墨</h2>
      <span class="ink-head">
        <span class="ink-total">累计 ${esc(durText(total))}</span>
        <button class="section-more" data-action="open-ink-year" title="把这一年的听墨按天铺开，点一格看那天">一年 ${icon('right', 'ic-sm')}</button>
        <button class="section-more" data-action="open-year-report" title="看这一年的岁末回望（听书也算进去了）">回望 ${icon('right', 'ic-sm')}</button>
      </span>
      </div>
      <div class="ink-card">
        ${stat.length ? `<div class="ink-stats">${stat.join('<i>·</i>')}</div>` : ''}
        ${monthBlock}
        ${top.length ? `<div class="hm-rank jade">
          <div class="hm-rank-title">${allOn ? '全部 ' + rows.length + ' 卷 · 按听时排' : (rows.length > 1 ? '听得最久的几卷' : '听得最久的一卷')}</div>
          ${top.map(rowHtml).join('')}${rankMore}</div>`
        : '<div class="ink-empty">还没有哪一卷听过一分钟。</div>'}
        <div class="fin-note">${esc(notes.join('。'))}。</div>
      </div></div>`;
  }

  /* ---------- 听墨：顺着一根月柱走进那个月 ----------
     半年那六根柱子只说「这个月一共听了多久」，答不出「哪几天戴过耳机」。
     这里把同一笔 listenLog 按天摊开：一行一天、一根青竹条、点某天回到当天细节。
     按卷按日账（listenBookDays）有真账时悬停与当天明细点名书名，老账没有就不列。 */
  function listenMonthDays(ym) {
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    if (!(y >= 1970 && m >= 1 && m <= 12)) return [];
    const last = new Date(y, m, 0).getDate();
    const tkey = today();
    const out = [];
    for (let d = 1; d <= last; d += 1) {
      const key = ym + '-' + String(d).padStart(2, '0');
      /* 钟点走快、或备份里混进未来的日子：不摆。负数与脏值由 normalizeState 洗过，这里再夹一道 */
      if (key > tkey) continue;
      const sec = listenDaySec(key);
      if (sec < 1) continue;
      out.push({
        key, d, wk: '日一二三四五六'[new Date(y, m - 1, d).getDay()],
        sec, rsec: readDaySec(key),
        books: listenBookDayOf(key)
      });
    }
    return out;
  }
  /* 能翻到哪几个月：与柱子上可按的那些月同一份名单，零碎不足一分钟的不在里头。
     不像读墨月历那样把没记录的月份也留着——这里翻的是「有账的月」，不是日历。 */
  function listenMonthKeys() {
    return listenMonths().filter((m) => m.sec >= 60).map((m) => m.key);
  }
  /* 某月 / 某年按卷听墨：只把 listenBookDays 里这段时间（'YYYY-MM' 或 'YYYY'）
     的真账按卷加起来，绝不拿累计的 listenBooks 按占比倒推。
     rows 是架上还能对上号且满一分钟的卷，gone 是满一分钟但卷已不在架上，
     booked 是按卷记下的总秒数，total 是这段时间的听墨总账，
     两者之差就是没记下是哪卷的部分，照实说、不猜。 */
  function listenRangeBooks(prefix) {
    const p = String(prefix || '');
    const src = state.listenBookDays || {};
    const log = state.listenLog || {};
    const tkey = today();
    const sum = {};
    let booked = 0, total = 0;
    const days = new Set(Object.keys(log).concat(Object.keys(src)));
    days.forEach((key) => {
      if (String(key).slice(0, p.length) !== p || key > tkey) return;
      total += listenDaySec(key);
      const m = src[key];
      if (!m || typeof m !== 'object') return;
      Object.keys(m).forEach((id) => {
        const s = Math.max(0, Number(m[id]) || 0);
        if (!s) return;
        booked += s;
        sum[id] = (sum[id] || 0) + s;
      });
    });
    const all = Object.keys(sum).map((id) => ({ b: getBook(id), sec: sum[id] }));
    return {
      rows: all.filter((x) => x.b && x.sec >= 60).sort((a, b) => b.sec - a.sec),
      gone: all.filter((x) => !x.b && x.sec >= 60).length,
      booked, total
    };
  }
  function listenMonthBooks(ym) { return listenRangeBooks(ym); }
  function listenYearBooks(y) { return listenRangeBooks(String(y)); }
  function openListenMonth(ym) {
    const keys = listenMonthKeys();
    if (keys.indexOf(String(ym)) < 0) return;
    let root = $('#inkMonth');
    if (!root) { root = document.createElement('div'); root.id = 'inkMonth'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.inkMonth = String(ym);
    paintListenMonth();
    syncModalInert();
  }
  function paintListenMonth() {
    const root = $('#inkMonth');
    const ym = ui.inkMonth;
    if (!root || !ym) return;
    const keys = listenMonthKeys();
    const idx = keys.indexOf(ym);
    if (idx < 0) return;
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    const rows = listenMonthDays(ym);
    const total = rows.reduce((a, r) => a + r.sec, 0);
    const max = Math.max(1, ...rows.map((r) => r.sec));
    /* 这个月内的最长连听：与「听墨」卡片同一套逐日比对，只是尺子缩到一个月 */
    let best = 0, run = 0, prev = 0;
    rows.forEach((r) => {
      const t = new Date(r.key + 'T00:00:00').getTime();
      run = (prev && Math.round((t - prev) / 86400000) === 1) ? run + 1 : 1;
      prev = t;
      if (run > best) best = run;
    });
    const tkey = today();
    const isCur = ym === tkey.slice(0, 7);
    const mb = listenMonthBooks(ym);
    const rest = Math.max(0, mb.total - mb.booked);
    const sum = rows.length
      ? `共 <b>${esc(durText(total))}</b> · 听过 <b>${rows.length}</b> 天`
        + (best > 1 ? ` · 最长连听 <b>${best}</b> 天` : '')
      : '这笔总账没记下是哪一天，摆不出日子';
    /* 「这月听了哪几卷」只认这个月按卷按日账里的真账；老账没有就整段不摆，
       哪部分没记下是哪卷也照实点一句，不拿累计 listenBooks 补白。 */
    const booksBlock = mb.rows.length ? `<div class="im-books">
        <div class="im-books-title">这月听了哪几卷</div>
        <div class="im-books-list">${mb.rows.map((r) => {
          const g = listenBookGoAttr(r.b);
          return `<button type="button" class="im-book-row" data-action="ink-book-listen" data-val="${esc(r.b.id)}|${g.ch}"
            title="${esc(g.title)}"><span class="im-book-name">《${esc(r.b.title)}》</span>
            <span class="im-book-n">${esc(durText(r.sec))}</span></button>`;
        }).join('')}</div>
        ${rest >= 60 ? `<div class="im-book-note">另有 ${esc(durText(rest))}没记下是哪卷</div>` : ''}
        ${mb.gone ? `<div class="im-book-note">另有 ${mb.gone} 卷已不在架上</div>` : ''}
      </div>` : '';
    root.innerHTML = `<div class="sh-backdrop" data-action="close-ink-month"></div>
      <div class="sh-card im-card" role="dialog" aria-label="${y} 年 ${m} 月听墨明细">
        <div class="sh-head im-head">
          <div class="im-title"><b>${y} 年 ${m} 月</b><em>听墨</em>${isCur ? '<i>本月</i>' : ''}</div>
          <div class="im-acts">
            <button class="icon-btn" data-action="ink-month-step" data-val="-1" ${idx > 0 ? '' : 'disabled'} aria-label="上一个月">‹</button>
            <button class="icon-btn" data-action="ink-month-step" data-val="1" ${idx < keys.length - 1 ? '' : 'disabled'} aria-label="下一个月">›</button>
            <button class="icon-btn" data-action="close-ink-month" title="关闭">${icon('close', 'ic-sm')}</button>
          </div>
        </div>
        <div class="sh-body im-body">
          <div class="im-sum">${sum}</div>
          ${booksBlock}
          <div class="im-list">${rows.length ? rows.map((r) => {
            const dt = durText(r.sec);
            return `<button type="button" class="im-row${r.key === tkey ? ' is-today' : ''}" data-action="ink-day" data-val="${r.key}"
            title="${m} 月 ${r.d} 日 · ${esc(dt)}${esc(heardTipOf(r.key))}${r.rsec ? ' · 这天也读过书' : ''} · 点开看这天的细节">
            <span class="im-day">${m} 月 ${r.d} 日 <i>周${r.wk}</i></span>
            <span class="im-bar"><i style="width:${Math.max(4, Math.round(r.sec / max * 100))}%"></i></span>
            <span class="im-side"><b>${esc(dt)}</b>${r.rsec ? '<em>也读了</em>' : ''}</span></button>`;
          }).join('') : '<div class="im-empty">那一笔没记下是哪天听的。</div>'}</div>
          <div class="im-foot">${mb.rows.length
            ? '点某一天看那天的细节，点一卷接着听 · 按卷听墨记着哪卷听了多久（老账没有就不列）'
            : (listenBookDayEntries() > 0
              ? '点某一天看那天的细节 · 这个月没有满一分钟的按卷听墨，这里只列时长'
              : '点某一天看那天的细节 · 按卷的账不记日子，这里只列时长')}</div>
        </div>
      </div>`;
  }
  function closeListenMonth(now) {
    const r = $('#inkMonth');
    if (!r) return;
    if (now) { mjExitCancel(r); r.remove(); syncModalInert(); }
    else mjExitDo(r, 'mj-fade-out', () => r.remove());
  }

  /* ---------- 听墨：把一整年按天铺开 ----------
     半年六根柱子说「哪个月听得多」，当月明细说「那个月的哪几天」，再往上一层就没了。
     读墨年历铺的是近半年、按「读+听」合起来上色；这里是听墨自己的一年：
     只认 listenLog 那一笔耳朵的账，一年一张、可翻年、点一格回到当天明细。
     年份也从账里来——没听过的年不留一整片空图。格子本身不写书名；
     点开那天后，listenBookDays 有账才列「这天听了哪几卷」，老账绝不倒推。 */
  function listenYearKeys() {
    const log = state.listenLog || {};
    const set = new Set([String(new Date().getFullYear())]);
    Object.keys(log).forEach((k) => {
      /* 未来日、非法键、零账：与月柱同一道闸，别让备份里的脏数据凭空多出一年 */
      if (listenDaySec(k) <= 0) return;
      set.add(k.slice(0, 4));
    });
    return Array.from(set).sort();
  }
  function listenYearData(y) {
    const tkey = today();
    const dayMs = 86400000;
    const jan1 = new Date(y, 0, 1), dec31 = new Date(y, 11, 31);
    /* 头尾补齐整周：第一列从 1 月 1 日所在周的周日起，最后一列到 12 月 31 日那周的周六 */
    const start = new Date(jan1.getTime() - jan1.getDay() * dayMs);
    const end = new Date(dec31.getTime() + (6 - dec31.getDay()) * dayMs);
    const weeks = Math.floor((end.getTime() - start.getTime()) / dayMs / 7) + 1;
    let sec = 0, days = 0, best = 0, run = 0, prev = 0;
    const cols = [];
    for (let w = 0; w < weeks; w += 1) {
      const cells = [];
      for (let d = 0; d < 7; d += 1) {
        const cur = new Date(start.getTime() + (w * 7 + d) * dayMs);
        const key = ymd(cur);
        const inYear = cur.getFullYear() === y;
        const future = key > tkey;
        const s = inYear && !future ? listenDaySec(key) : 0;
        const rs = readDaySec(key);
        const min = Math.round(s / 60);
        /* 一年的深浅只用一把尺子，横着才比得了；与读墨年历那四档同一个门槛 */
        const lv = !inYear || future ? -1
          : (s <= 0 ? 0 : (min < 15 ? 1 : (min < 40 ? 2 : (min < 90 ? 3 : 4))));
        if (s > 0) {
          sec += s; days += 1;
          const t = new Date(key + 'T00:00:00').getTime();
          run = (prev && Math.round((t - prev) / dayMs) === 1) ? run + 1 : 1;
          prev = t;
          if (run > best) best = run;
        } else { run = 0; prev = 0; }
        cells.push({ key, inYear, future, s, rs, lv, today: key === tkey });
      }
      cols.push(cells);
    }
    /* 月份只写在「这一列头一次跨进新月」的地方，不每周都印一个数字 */
    let lastM = 0;
    const monthLabels = cols.map((cells) => {
      const first = cells.find((c) => c.inYear);
      const m = first ? Number(first.key.slice(5, 7)) : 0;
      const label = m && m !== lastM ? m + '月' : '';
      if (m) lastM = m;
      return label;
    });
    return { cols, monthLabels, sec, days, best };
  }
  function openListenYear(y) {
    const keys = listenYearKeys();
    const want = String(y || keys[keys.length - 1]);
    if (keys.indexOf(want) < 0) return;
    let root = $('#inkYear');
    if (!root) { root = document.createElement('div'); root.id = 'inkYear'; document.body.appendChild(root); }
    mjExitCancel(root);
    ui.inkYear = want;
    paintListenYear();
    syncModalInert();
  }
  function paintListenYear() {
    const root = $('#inkYear');
    const y = Number(ui.inkYear);
    if (!root || !(y >= 1970)) return;
    const keys = listenYearKeys();
    const idx = keys.indexOf(String(y));
    if (idx < 0) return;
    const data = listenYearData(y);
    const isCur = y === new Date().getFullYear();
    const sum = data.days
      ? `共 <b>${esc(durText(data.sec))}</b> · 听过 <b>${data.days}</b> 天`
        + (data.best > 1 ? ` · 最长连听 <b>${data.best}</b> 天` : '')
      : '这笔总账没记下是哪一天听的，画不出格子';
    /* 「这一年听了哪几卷」只认这一年的 listenBookDays 真账，与月报、岁末回望同源；
       老备份没有就整段不摆，绝不拿累计 listenBooks 倒推。 */
    const lb = listenRangeBooks(String(y));
    const lRest = Math.max(0, lb.total - lb.booked);
    const hearBooks = lb.rows.length ? `<div class="im-books">
        <div class="im-books-title">这一年听了哪几卷</div>
        <div class="im-books-list">${lb.rows.map((r) => {
          const g = listenBookGoAttr(r.b);
          return `<button type="button" class="im-book-row" data-action="ink-book-listen" data-val="${esc(r.b.id)}|${g.ch}"
            title="${esc(g.title)}"><span class="im-book-name">《${esc(r.b.title)}》</span>
            <span class="im-book-n">${esc(durText(r.sec))}</span></button>`;
        }).join('')}</div>
        ${lRest >= 60 ? `<div class="im-book-note">另有 ${esc(durText(lRest))}没记下是哪卷</div>` : ''}
        ${lb.gone ? `<div class="im-book-note">另有 ${lb.gone} 卷已不在架上</div>` : ''}
      </div>` : '';
    const cellHtml = (c) => {
      if (!c.inYear || c.future) {
        const cls = 'iy-cell ' + (c.inYear ? 'is-future' : 'is-out');
        const tip = c.inYear ? c.key + ' · 还没到' : '';
        return `<i class="${cls}"${tip ? ` title="${tip}"` : ''} aria-hidden="true"></i>`;
      }
      const cls = `iy-cell lv${c.lv}${c.rs ? ' is-both' : ''}${c.today ? ' is-today' : ''}`;
      const bits = [c.s ? '听 ' + durText(c.s) : '', c.rs ? '也读了 ' + durText(c.rs) : ''].filter(Boolean);
      /* 与月报日行、读墨年历 / 月历共用一套按卷点名：这天有真账才写书名与时长，老账不补白 */
      const tip = c.key + ' · ' + (bits.length ? bits.join(' · ') : '一分没听')
        + (c.s ? heardTipOf(c.key) : '') + (c.s ? ' · 点开看这天的细节' : '');
      return c.s
        ? `<button type="button" class="${cls} is-act" data-action="ink-year-day" data-val="${c.key}"
            title="${esc(tip)}" aria-label="${esc(tip)}"></button>`
        : `<i class="${cls}" title="${esc(tip)}" aria-hidden="true"></i>`;
    };
    root.innerHTML = `<div class="sh-backdrop" data-action="close-ink-year"></div>
      <div class="sh-card iy-card" role="dialog" aria-label="${y} 年听墨一年">
        <div class="sh-head iy-head">
          <div class="iy-title"><b>${y} 年</b><em>听墨一年</em>${isCur ? '<i>今年</i>' : ''}</div>
          <div class="iy-acts">
            <button class="icon-btn" data-action="ink-year-step" data-val="-1" ${idx > 0 ? '' : 'disabled'} aria-label="上一年">‹</button>
            <button class="icon-btn" data-action="ink-year-step" data-val="1" ${idx < keys.length - 1 ? '' : 'disabled'} aria-label="下一年">›</button>
            <button class="icon-btn" data-action="close-ink-year" title="关闭">${icon('close', 'ic-sm')}</button>
          </div>
        </div>
        <div class="sh-body iy-body">
          <div class="iy-sum">${sum}</div>
          ${hearBooks}
          <div class="iy-legend"><span>少</span>${[0, 1, 2, 3, 4].map((l) =>
            `<i class="iy-cell lv${l}"></i>`).join('')}<span>多</span>
            <span class="iy-key"><i class="iy-cell lv2 is-both"></i>也读了</span></div>
          <div class="iy-scroll">
            <div class="iy-months" aria-hidden="true">${data.monthLabels.map((m) => `<span>${m}</span>`).join('')}</div>
            <div class="iy-grid" aria-label="${y} 年每日听墨时长热力图">
              ${data.cols.map((cells) => `<div class="iy-col">${cells.map(cellHtml).join('')}</div>`).join('')}
            </div>
          </div>
          <div class="iy-foot">点一格看那天读 / 听的细节，点一卷接着听 · 格子悬停点名那天听了哪几卷（老账没有就不列）；读墨年历那边是读与听合起来算的。<span class="iy-swipe">窄屏可左右滑动看全年。</span></div>
        </div>
      </div>`;
  }
  function closeListenYear(now) {
    const r = $('#inkYear');
    if (!r) return;
    if (now) { mjExitCancel(r); r.remove(); syncModalInert(); }
    else mjExitDo(r, 'mj-fade-out', () => r.remove());
  }
  function pageMe() {
    /* 开卷 = 有阅读记录的书（打开过就算）；读过篇目 = 每本读过的章数累加 */
    const opened = Object.keys(state.progress || {}).length;
    const chapterCount = Object.values(state.progress || {}).reduce((a, p) =>
      a + Math.max(0, (Number(p.ch) || 1) - 1 + ((Number(p.pct) || 0) > 0 ? 1 : 0)), 0);
    const ckFuture = checkinFuture(state.checkin);
    const done = !ckFuture && state.checkin.last === today();
    const streak = ckFuture ? 0 : (state.checkin.streak || 0);
    const hist = Array.isArray(state.checkin.hist) ? state.checkin.hist : [];
    /* 听墨单列：读墨只算用眼睛读的那一段，听的那几个小时另记一笔。
       没听过就不摆这一行——空着一个「另听 0 分钟」只是噪声。
       用了 durText：「2 小时 15 分」比「135 分钟」好读，也与连卷听记那边一个说法 */
    const listenSec = Math.max(0, Number(state.listenSeconds) || 0);
    const listenDur = listenSec > 0 ? durText(listenSec) : '';
    const listenSub = !listenDur ? ''
      : (/^不到/.test(listenDur) ? '另听' + listenDur : '另听 ' + listenDur);
    let html = head('墨斋', 'MY INK STUDIO', '读墨这件小事，值得记一笔', importBtn());
    html += `<div class="profile-card">
      <div class="profile-avatar">墨</div>
      <div><div class="profile-name">墨友 · 墨客</div><div class="profile-sub">${state.checkin.days ? '已与墨卷相伴 ' + state.checkin.days + ' 天' : '今日初见，尚未开卷'}</div></div>
      <div class="profile-coin"><b>${streak || '—'}</b><span>连续开卷</span></div>
    </div>`;
    html += `<div class="stat-grid">
      <div class="stat-card"><b>${state.shelf.length}</b><span>藏书（卷）</span></div>
      <div class="stat-card"><b>${Math.round(state.seconds / 60)}</b><span>读墨（分钟）</span>${
        listenSub ? `<small class="stat-sub">${listenSub}</small>` : ''}</div>
      <div class="stat-card"><b>${chapterCount}</b><span>读过篇目</span></div>
      <div class="stat-card"><b>${opened}</b><span>开卷（卷）</span></div>
    </div>`;
    html += finishedShelfHtml();
    html += listenRunsHtml();
    html += listenInkHtml();
    html += readLogHtml();
    html += readHeatmapHtml();
    html += readTimelineHtml();
    html += `<div class="section">${sectionHead('每日开卷', '', '')}
      <div class="checkin-card">
        <div class="checkin-days">${[6, 5, 4, 3, 2, 1, 0].map((i) => {
          const d = new Date(Date.now() - i * 86400000);
          const on = hist.indexOf(ymd(d)) >= 0;
          return `<div class="day-dot ${on ? 'done' : ''} ${i === 0 ? 'today' : ''}"><i>${on ? '✓' : ''}</i><span>${i === 0 ? '今' : '周' + '日一二三四五六'[d.getDay()]}</span></div>`;
        }).join('')}</div>
        <button class="btn ${done ? 'btn-ghost' : 'btn-primary'}" data-action="checkin" ${done ? 'disabled' : ''}>
          ${icon(done ? 'check' : 'brush', 'ic-sm')} ${done ? '今日已开卷' : '记一笔 · 今日开卷'}</button>
      </div></div>`;
    html += `<div class="section">${sectionHead('读墨设置', '', '')}
      <div class="setting-list">
        <div class="setting-row">${icon('moon')}<div class="st">夜墨模式<small>护眼深色，适合夜里展卷</small></div>
          <button class="switch ${state.settings.theme === 'night' ? 'on' : ''}" data-action="toggle-theme" aria-label="夜墨模式"></button></div>
        <div class="setting-row">${icon('settings')}<div class="st">正文字号<small>当前 ${state.settings.fs}px · 在读墨器里也能调</small></div>
          <div style="display:flex;gap:8px"><button class="btn btn-ghost btn-sm" data-action="set-font" data-val="-">A-</button>
          <button class="btn btn-ghost btn-sm" data-action="set-font" data-val="+">A+</button></div></div>
        <div class="setting-row">${icon('settings')}<div class="st">按卷记字号行距<small>${state.settings.fsPerBook ? '读墨器里调的字号行距只记这一卷，别的卷仍用上面的默认' : '所有卷共用一个字号；打开后每卷各记各的'}</small></div>
          <button class="switch ${state.settings.fsPerBook ? 'on' : ''}" data-action="toggle-type-book" role="switch"
            aria-checked="${state.settings.fsPerBook}" aria-label="按卷记字号行距"></button></div>
        <div class="setting-row">${icon('brush')}<div class="st">正文字体<small>当前 ${FONT_NAMES[state.settings.font] || '宋体'} · 在读墨器里也能调</small></div>
          <div class="rs-pills">${Object.keys(FONT_NAMES).map((k) =>
            `<button class="rs-pill ${state.settings.font === k ? 'active' : ''}" data-action="set-fontfamily" data-val="${k}" style="padding:5px 8px;font-size:11.5px">${FONT_NAMES[k]}</button>`).join('')}</div></div>
        <div class="setting-row">${icon('book')}<div class="st">读墨方式<small>左右翻页 / 上下滚动，读墨器里也能改</small></div>
          <div class="rs-pills">${[['flip', '翻页'], ['scroll', '滚动']].map(([k, l]) =>
            `<button class="rs-pill ${state.settings.pageMode === k ? 'active' : ''}" data-action="set-pagemode" data-val="${k}" style="padding:5px 9px;font-size:11.5px">${l}</button>`).join('')}</div></div>
        <div class="setting-row">${icon('brush')}<div class="st">默认纸张<small>宣纸 / 青竹 / 羊皮 / 夜墨</small></div>
          <div class="rs-pills">${[['xuan', '宣纸'], ['bamboo', '青竹'], ['sheep', '羊皮'], ['night', '夜墨']].map(([k, l]) =>
            `<button class="rs-pill ${state.settings.paper === k ? 'active' : ''}" data-action="set-paper" data-val="${k}" style="padding:5px 9px;font-size:11.5px">${l}</button>`).join('')}</div></div>
        <div class="setting-row rate-standalone">${rateSliderHtml(state.settings.rate, '朗读语速 · 按住圆点拖动，最高 3 倍速')}</div>
        <div class="setting-row">${icon('book')}<div class="st">离线读墨<small>已缓存全部内置卷目，断网也能读</small></div>
          <span class="tag tag-red">已开启</span></div>
      </div></div>`;
    if (state.localBooks.length) {
      html += `<div class="section" id="localList">${sectionHead('本地卷册 · ' + state.localBooks.length, '', '')}
        <div class="setting-list">
          ${state.localBooks.map((b) => `<div class="setting-row local-row">
            <div class="local-thumb" style="background:${b.color}">${esc(b.seal)}</div>
            <div class="st" style="cursor:pointer" data-action="open-book" data-id="${b.id}">《${esc(b.title)}》<small>${b.chapters.length} 章 · ${esc(b.words || '')} · ${esc(b.author || '')}</small></div>
            <div class="local-acts">
            ${b.kind === 'comic' ? '' : `<button class="btn btn-ghost btn-sm" data-action="rechapter-open" data-id="${b.id}" title="章节没认出来时可以重新切分">分章</button>`}
            <button class="btn btn-ghost btn-sm" data-action="export-volume" data-id="${b.id}" title="导出成墨卷包，可换设备导入">墨卷包</button>
            ${b.kind === 'comic' ? '' : `<button class="btn btn-ghost btn-sm" data-action="export-epub" data-id="${b.id}" title="导出成 EPUB，可在手机阅读器或 Kindle 里读">EPUB</button>`}
            <button class="btn btn-ghost btn-sm btn-danger" data-action="delete-local" data-id="${b.id}">删除</button>
            </div>
          </div>`).join('')}
        </div>
        <div class="muted" style="font-size:11.5px;margin-top:10px;line-height:1.8">正文保存在本设备的浏览器数据库中，不会上传；换设备或清理浏览器数据会丢失，请保留原文件。点「墨卷包」可把这卷连同正文、漫画图与笔记打包带走，换设备导入即可；点「EPUB」导出一份标准电子书，手机阅读器与 Kindle 都能打开。</div>
      </div>`;
    }
    const bmAll = [];
    Object.keys(state.bookmarks || {}).forEach((bid) => {
      (state.bookmarks[bid] || []).forEach((m, i) => bmAll.push({ bid, m, i }));
    });
    if (bmAll.length) {
      html += `<div class="section">${sectionHead('我的卷签 · ' + bmAll.length, '', '')}
        <div class="setting-list">
          ${bmAll.map(({ bid, m, i }) => `<div class="setting-row">
            <div class="st" style="cursor:pointer" data-action="open-bookmark" data-id="${bid}" data-ch="${m.ch}" data-val="${i}">《${esc((getBook(bid) || {}).title || '已删除的卷')}》<small>${esc(m.title)} · 第 ${m.ch} 章${m.page ? ' · 第 ' + (m.page + 1) + ' 页' : ''}</small>${m.note ? `<i class="bm-note">${esc(m.note)}</i>` : ''}</div>
            <button class="btn btn-ghost btn-sm btn-danger" data-action="bookmark-del-global" data-id="${bid}" data-val="${i}">删除</button>
          </div>`).join('')}
        </div></div>`;
    }
    const annAll = [];
    Object.keys(state.annotations || {}).forEach((bid) => {
      (state.annotations[bid] || []).forEach((a, i) => annAll.push({ bid, a, i }));
    });
    if (annAll.length) {
      annAll.sort((x, y) => (y.a.time || 0) - (x.a.time || 0));
      const noteBooks = [];
      annAll.forEach(({ bid }) => { if (!noteBooks.includes(bid)) noteBooks.push(bid); });
      html += `<div class="section">${sectionHead('我的笔记 · ' + annAll.length, ui.noteMulti ? '完成' : '整理', 'toggle-note-multi')}
        <div class="shelf-search">${icon('search', 'ic-sm')}<input id="noteSearch" placeholder="搜原文 / 批注 / 书名" value="${esc(ui.noteSearch || '')}" autocomplete="off">
          <select id="noteBookFilter" class="note-book-filter" aria-label="按卷筛选">
            <option value="">全部卷</option>
            ${noteBooks.map((bid) => `<option value="${esc(bid)}" ${ui.noteBook === bid ? 'selected' : ''}>《${esc((getBook(bid) || {}).title || bid)}》</option>`).join('')}
          </select>
          <button class="shelf-search-clear" data-action="clear-note-search" title="清空" ${ui.noteSearch ? '' : 'hidden'}>${icon('close', 'ic-sm')}</button></div>
        <div class="chip-row note-color-row">
          <button class="chip ${ui.noteColor ? '' : 'active'}" data-action="set-note-color" data-val="">全部 ${annAll.length}</button>
          ${[['red', '朱砂'], ['jade', '青竹'], ['gold', '泥金']].map(([k, l]) => {
            const n = annAll.filter((x) => (x.a.color || 'red') === k).length;
            return `<button class="chip ${ui.noteColor === k ? 'active' : ''}" data-action="set-note-color" data-val="${k}" ${n ? '' : 'disabled'}>${l} ${n}</button>`;
          }).join('')}
        </div>
        ${ui.noteMulti ? `<div class="note-multi-bar">
          <button class="btn btn-ghost btn-sm" data-action="note-pick-all" id="notePickAll">全选</button>
          <span class="note-pick-count" id="notePickCount">已选 ${ui.notePicked.size} 条</span>
          <span class="note-multi-colors" title="给选中笔记改色">${[['red', '朱砂'], ['jade', '青竹'], ['gold', '泥金']].map(([k, l]) =>
            `<button class="hl-dot hl-${k}" data-action="note-bulk-color" data-val="${k}" title="改为${l}" aria-label="改为${l}"></button>`).join('')}</span>
          <span class="nmb-acts">
            <button class="btn btn-ghost btn-sm" data-action="note-quote-sheet" title="把勾中的几条合成一张长图">${icon('brush', 'ic-sm')} 书摘集</button>
            <button class="btn btn-ghost btn-sm btn-danger" data-action="note-bulk-del">${icon('trash', 'ic-sm')} 删除</button>
          </span>
        </div>` : ''}
        <div class="setting-list" id="noteList">
          ${(function noteRows() {
            /* 一次只渲染一批，避免几万条笔记堆出十万个 DOM 节点。
               筛选命中落在批次外时，applyNoteFilter() 会扩 ui.noteLimit 重渲染。 */
            return annAll.slice(0, ui.noteLimit).map(({ bid, a, i }) => {
            const bt = (getBook(bid) || {}).title || '已删除的卷';
            const frag = a.text.length > 42 ? a.text.slice(0, 42) + '…' : a.text;
            const hay = (bt + ' ' + a.text + ' ' + (a.note || '') + ' 第' + a.ch + '章').toLowerCase();
            const key = bid + ':' + i;
            const on = ui.notePicked.has(key);
            return `<div class="setting-row${ui.noteMulti ? ' note-multi' : ''}${on ? ' picked' : ''}" data-note-item="1" data-note-book="${esc(bid)}" data-note-key="${esc(key)}" data-note-color="${esc(a.color || 'red')}" data-note-search="${esc(hay)}">
              ${ui.noteMulti ? `<span class="note-pick ${on ? 'on' : ''}">${on ? icon('check', 'ic-sm') : ''}</span>` : ''}
              <div class="st" style="cursor:pointer" data-action="open-annotation" data-id="${esc(bid)}" data-val="${i}">《${esc(bt)}》<small><i class="ann-dot hl-${esc(a.color || 'red')}"></i>${esc(frag)}${a.note ? ' · 批注：' + esc(a.note) : ''} · 第 ${a.ch} 章</small></div>
              <button class="btn btn-ghost btn-sm" data-action="ann-note-open" data-id="${esc(bid)}" data-val="${i}" title="${a.note ? '改这条批注' : '给这条划线补一句批注'}">${a.note ? '改批注' : '批注'}</button>
              <button class="btn btn-ghost btn-sm btn-danger" data-action="annotation-del-global" data-id="${esc(bid)}" data-val="${i}">删除</button>
            </div>`;
            }).join('');
          })()}
        </div>
        ${annAll.length > ui.noteLimit ? `<button class="btn btn-ghost note-more" data-action="note-more">还有 ${annAll.length - ui.noteLimit} 条 · 显示更多</button>` : ''}
        <div id="noteNoMatch" class="cat-empty" hidden>没有匹配的笔记<br><small>换个词，或把「按卷」切回全部卷</small></div></div>`;
    }
    html += `<div class="section">${sectionHead('卷档管理', '', '')}
      <div class="setting-list">
        ${(function storageRow() {
          const st = storageStats();
          if (!st) return '';
          /* 三档：已满（save 失败过）> 偏紧（>75%）> 宽裕。
             封面图是最容易撑爆配额的一块，单独报出来，并给一个一键清理。 */
          const full = !!ui.storageFull || st.ratio >= 1;
          const tight = !full && st.ratio >= 0.75;
          const tip = full ? '已写不进去，先导出备份再清理'
            : tight ? '接近浏览器上限，建议清理或导出备份'
              : '余量充足';
          /* 封面超过总量两成时才报具体占用，否则「已用 0.1 MB · 封面图占 0.1 MB」
             这种重复数字对用户没有信息量。 */
          const coverHeavy = st.coverN > 0 && st.coverChars > st.chars * 0.2;
          const canClean = st.coverN > 0 && (full || tight);
          return `<div class="setting-row${full ? ' storage-full' : tight ? ' storage-tight' : ''}">
            ${icon('clock')}<div class="st">本地存储<small>已用 ${fmtBytes(st.chars * 2)}${st.coverN ? ' · 封面图 ' + st.coverN + ' 张' : ''}${coverHeavy ? '（占 ' + fmtBytes(st.coverChars * 2) + '）' : ''} · ${tip}</small></div>
            ${canClean ? `<button class="btn btn-ghost btn-sm" data-action="clean-covers">清理封面</button>` : ''}
          </div>`;
        })()}
        <div class="setting-row" data-action="export-backup">${icon('clock')}<div class="st">导出完整备份<small>藏卷、进度、笔记、封面、设置、自定义书源与在线音色、本地卷正文，存成一个 JSON 文件</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="import-backup">${icon('book')}<div class="st">从备份恢复<small>选择之前导出的 .json，会覆盖当前所有数据</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="merge-backup">${icon('book')}<div class="st">合并备份（只补不删）<small>换设备、多台同步时用：只补上本机没有的卷与更新的进度，已有的内容与设置不动</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="compare-backups">${icon('clock')}<div class="st">比对两份备份<small>选两份导出的 .json，只看哪份更新、哪份多带了什么；只读，不改动本机数据</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="export-book-notes">${icon('brush')}<div class="st">导出书籍备注<small>把每本书的整书备注整理成一个 TXT</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="webdav-config">${icon('store')}<div class="st">WebDAV 云备份<small>${state.webdav && state.webdav.url ? '已配置 · 可上传 / 恢复' : '填一个支持跨域的 WebDAV 地址，上传或恢复备份'}</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="export-annotations">${icon('brush')}<div class="st">导出划线与批注<small>${noteFilterActive() ? '按「我的笔记」当前的搜索 / 按卷 / 颜色筛选导出' : '把所有卷的笔记整理成一个 TXT'}，方便留存或搬运</small></div>${icon('right', 'ic-sm')}</div>
      </div></div>`;
    html += `<div class="section">${sectionHead('书源', '', '')}
      <div class="setting-list">
        <div class="setting-row proxy-row">
          ${icon('settings')}<div class="st">本地代理地址<small>填 tools/local_server.py 的地址（如 http://127.0.0.1:8899），书源才能取回跨域网页。仅转发你指定的地址，内容不过第三方。</small>
            <div class="proxy-input-row"><input id="proxyUrlInput" value="${esc(state.proxyUrl || '')}" placeholder="http://127.0.0.1:8899" spellcheck="false"><button class="btn btn-ghost btn-sm" data-action="proxy-save">保存</button></div>
          </div>
        </div>
        ${SRC.list().map((s) => {
          const n = SRC.allBooks().filter((b) => b.sourceId === s.id).length;
          const group = s.group ? ' · ' + esc(s.group) : '';
          const dup = (s._cfg && s._cfg.listUrl)
            ? SRC.list().filter((x) => x !== s && x._cfg && x._cfg.listUrl === s._cfg.listUrl).length : 0;
          const h = (ui.srcHealth || {})[s.id];
          return `<div class="setting-row">
            ${icon(s.online ? 'store' : 'book')}
            <div class="st">${esc(s.name)}<small>${esc(s.desc)}${group}${dup ? ' · ⚠ 与 ' + dup + ' 个源同地址' : ''} · 现有 ${n} 卷${s.online ? ' · 需联网' : ' · 离线可读'}<span class="src-health ${h && h.ok ? 'ok' : 'bad'}" data-health-for="${esc(s.id)}" ${h && !h.skip ? '' : 'hidden'}>${h && !h.skip ? (h.ok ? '✓ ' : '✕ ') + esc(h.msg) : ''}</span></small></div>
            ${s._cfg ? `<button class="btn btn-ghost btn-sm" data-action="source-edit" data-id="${esc(s.id)}">编辑</button>` : ''}
            <button class="switch ${s.enabled === false ? '' : 'on'}" data-action="toggle-source" data-id="${esc(s.id)}" aria-label="${esc(s.name)}"></button>
          </div>`;
        }).join('')}
        <div class="setting-row${ui.srcChecking ? ' src-checking' : ''}" data-action="check-sources">${icon('refresh')}<div class="st">检测书源可用性<small id="srcCheckHint">${ui.srcChecking ? '正在检测…' : Object.keys(ui.srcHealth || {}).length ? '已测 ' + Object.keys(ui.srcHealth).length + ' 个 · 再点可重测' : '逐个拉一次目录，看哪个源挂了'}</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="add-source">${icon('plus')}<div class="st">添加书源（可视化）<small>填网页地址与选择器即可，不需要写代码；仅用于公版或你有权使用的资源</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="add-source-js">${icon('brush')}<div class="st">添加书源（JS 插件）<small>高级用法：自己写 MJ.sources.register 代码，完全自定义取书逻辑</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="import-source-json">${icon('book')}<div class="st">导入书源 / 订阅 JSON<small>选一个 .json 文件批量导入书源与订阅配置</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="export-sources">${icon('brush')}<div class="st">导出书源<small>把自定义书源存成 JSON，方便备份或换机</small></div>${icon('right', 'ic-sm')}</div>
      </div>${ui.srcSaveWarn ? `<div class="muted src-warn" id="srcSaveWarn">${esc(ui.srcSaveWarn)}</div>` : ''}</div>`;
    html += `<div class="section">${sectionHead('其他', '', '')}
      <div class="setting-list">
        ${bootBroken.length ? `<div class="setting-row boot-warn-row" data-action="boot-report">${icon('book')}<div class="st">本机数据读不出来<small>有 ${bootBroken.length} 处本机数据没读出来 · 点开看清单、下载原始内容</small></div>${icon('right', 'ic-sm')}</div>` : ''}
        <div class="setting-row" data-action="import-books">${icon('plus')}<div class="st">导入本地卷<small>TXT / EPUB / MD / HTML / 墨卷包（.mjz），支持多选</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="import-comic">${icon('grid')}<div class="st">导入图片成漫画卷<small>选自己电脑里的 JPG / PNG / WebP，按顺序合成一卷；内容只存本机</small></div>${icon('right', 'ic-sm')}</div>
        ${state.localBooks.length ? `<div class="setting-row" data-action="go-local-list">${icon('trash')}<div class="st">整理 / 删除已导入的卷<small>已导入 ${state.localBooks.length} 本，可单本删除；藏卷里长按卷册可批量理卷</small></div>${icon('right', 'ic-sm')}</div>` : ''}
        <div class="setting-row" data-action="go-shelf">${icon('shelf')}<div class="st">管理我的藏卷</div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-go="subscribe">${icon('book')}<div class="st">我的订阅<small>自己接的网页列表 · 仅用于公版与你有权使用的资源</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-go="lists">${icon('grid')}<div class="st">我的书单<small>把书按自己的主题归在一起</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="open-shortcut-help">${icon('settings')}<div class="st">键盘捷径<small>按 ? 随时打开，桌面上读墨更快</small></div>${icon('right', 'ic-sm')}</div>
        <div class="setting-row" data-action="reset-data">${icon('trash')}<div class="st">清空本地读墨数据<small>藏卷、进度与设置将恢复初始状态</small></div>${icon('right', 'ic-sm')}</div>
      </div></div>`;
    html += `<div class="about-line">墨卷 MO JUAN · 一卷在手，人间可读<br>公版典藏 · 全文离线内置 · 书源可扩展</div>`;
    return html;
  }

  /* ---------- 阅读器 ---------- */
  /* 正文取不到时，书源返回的是一句提示而不是真章节。
     认出来单独渲染成「取不到 + 重试」，别让人对着括号里的一行字读。 */
  const READER_ERR_RE = /^（?(需要联网|这一章没取回来|这一章暂未取到|这一章暂无|这卷没有|本章内容未能读取)/;
  function chapterErrMsg(b, ch) {
    const ps = paragraphs(b, ch - 1);
    if (ps.length !== 1) return '';
    const t = ps[0];
    return READER_ERR_RE.test(t) ? t.replace(/^（/, '').replace(/）$/, '') : '';
  }
  function readerHtml(b, ch) {
    const hidx = buildHlIndex(b.id);
    const chapters = chapterList(b);
    const cur = chapters[ch - 1];
    const paras = paragraphs(b, ch - 1);
    const notes = chapterNotes(b, ch - 1);
    /* 注文表：正文里的 [n] 就靠它变成可点的注号；没有注就整块跳过 */
    const nidx = notes.length ? noteIndex(b, ch - 1) : null;
    const pr = state.progress[b.id] || { ch: 1, pct: 0 };
    const pct = pr.ch === ch ? pr.pct : 0;
    const errMsg = chapterErrMsg(b, ch);
    /* 漫画卷一次一图，不走文字分页；图片从内容记录里取 */
    const isComic = b.kind === 'comic';
    const comicImgs = isComic && contentCache[b.id] ? (contentCache[b.id].images || []) : [];
    const comicImg = comicImgs[ch - 1] || null;
    /* 宽屏两台并排：一张一页的漫画在 27 寸屏上会缩成细长纸带，
       两图并排正好接近实体书的对开。没有下一张时不硬拆，免得留半屏空白。 */
    let comicTwo = isComic && comicCols() === 2 && !!comicImgs[ch];
    /* 跨页大图（扉页、彩页）塞进半屏只剩邮票大：知道是横的就让它独占一屏。
       配到的那一对里只要混着横图，也只显示前一张，横图另起一屏 */
    if (comicTwo && state.settings.comicSpread && (comicWide(b.id, ch) || comicWide(b.id, ch + 1))) comicTwo = false;
    const comicNext = comicTwo ? comicImgs[ch] : null;
    const comicRTL = comicTwo && !!state.settings.comicRTL;
    ui.comicPer = comicTwo ? 2 : 1;
    /* 右起：后一张落在左边（DOM 里先出现），屏幕上就是「左后右前」，跟日漫的翻法一致。
       data-n 记住这张是第几图——宽高比、就地收拢都按它认，不按 DOM 次序认 */
    const ctag = (src, n) => `<img${n === ch ? ' id="comicImg"' : ' class="comic-img2"'} data-n="${n}" src="${src}" alt="第 ${n} 图" draggable="false">`;
    const curTag = comicImg ? ctag(comicImg, ch) : '';
    const nextTag = comicNext ? ctag(comicNext, ch + 1) : '';
    const comicTags = comicRTL ? nextTag + curTag : curTag + nextTag;
    /* 只有一句提示时分页没有意义，直接走滚动布局 */
    const flip = state.settings.pageMode === 'flip' && !errMsg && !isComic;
    const errBlock = `<div class="reader-error">
            ${icon('info', 'ic-lg')}
            <p>${esc(errMsg)}</p>
            <button class="btn btn-primary btn-sm" data-action="reader-retry">${icon('refresh', 'ic-sm')} 重新取回</button>
            <p class="re-hint">${b.online ? '内置的' + allBooks().filter((x) => !x.online).length + '卷公版书随墨卷离线保存，断网也能读。' : ''} 连续失败会自动放慢重试，点上方按钮可立即再试。</p>
          </div>`;
    const bodyInner = flip
      ? `<div class="reader-paper flip-paper" id="readerPaper">
          <div class="flip-page flip-adj" id="flipAdj" hidden aria-hidden="true"></div>
          <div class="flip-page" id="flipPage"><div class="reader-loading">正 在 分 页 …</div></div>
          <div class="flip-page flip-back" id="flipBack" hidden aria-hidden="true"></div>
          <div class="flip-shade" id="flipShade" hidden aria-hidden="true"></div>
          <div class="flip-foot" id="flipFoot">—</div>
        </div>`
      : `<div class="reader-paper" id="readerPaper">
          <div class="reader-chapter-no">${esc(b.title)} · ${esc(b.author || '佚名')}</div>
          <h1>${esc(cur.title)}</h1>
          ${errMsg ? errBlock : (isComic
            ? `<div class="comic-page${comicTwo ? ' dual' : ''}" data-ch="${ch}" data-per="${comicTwo ? 2 : 1}"${comicRTL ? ' data-rtl="1"' : ''}>
                ${comicTags || '<div class="reader-error"><p>这一图没能读取，请重新导入这卷</p></div>'}
               </div>
               <div class="comic-tools" id="comicTools">
                 <button class="btn btn-ghost btn-sm" data-action="comic-zoom" data-val="-" title="缩小">−</button>
                 <button class="btn btn-ghost btn-sm" data-action="comic-zoom" data-val="fit" title="适应宽度">适应</button>
                 <button class="btn btn-ghost btn-sm" data-action="comic-zoom" data-val="+" title="放大">＋</button>
                 <button class="btn btn-ghost btn-sm" data-action="comic-crop" title="切边：跳过留白">切边</button>
               </div>`
            : paras.map((p, j) => `<p class="${p.indexOf('（本章完') === 0 ? 'end-note' : ''}" data-pi="${j}">${noteRefsHtml(highlightHtml(p, b.id, ch, j, hidx), nidx)}</p>`).join(''))}
          ${notes.length && !errMsg ? `<button class="ch-notes-entry" data-action="open-notes">${icon('list', 'ic-sm')} 注释 · ${notes.length} 条</button>` : ''}
          ${state.settings.pageMode === 'para' ? `<div class="para-nav">
            <button class="btn btn-ghost btn-sm" data-action="para-prev">${icon('left', 'ic-sm')} 上一段</button>
            <span id="paraTip">—</span>
            <button class="btn btn-ghost btn-sm" data-action="para-next">下一段 ${icon('right', 'ic-sm')}</button>
          </div>` : ''}
          <div class="reader-chapter-nav">
            <button data-action="reader-prev" ${ch <= 1 ? 'disabled' : ''}>${icon('left', 'ic-sm')} 上一章</button>
            <button data-action="reader-catalog">目录</button>
            ${ch >= chapters.length
              ? `<button class="rb-finish${(state.finished || {})[b.id] ? ' is-done' : ''}" data-action="finish-book" data-val="${b.id}">${(state.finished || {})[b.id] ? '已读竟 · 再看卡' : '合卷 · 记为读完'}</button>`
              : `<button data-action="reader-next">下一章 ${icon('right', 'ic-sm')}</button>`}
          </div>
        </div>`;
    const inShelf = state.shelf.includes(b.id);
    const night = state.settings.paper === 'night';
    /* 进度条单独一行：上一章 / 可拖动滑块 / 下一章；菜单栏在进度条下面，和番茄一致 */
    const bottom = `<div class="rb-seek">
        <div class="rb-seek-row">
          <button class="rb-step" data-action="reader-step" data-val="-1" title="上一章">上一章</button>
          <div class="rb-track" id="rbTrack" role="slider" tabindex="0" aria-label="全卷读墨进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="rb-rail"><i id="rbBar"></i></div>
            <span class="rb-thumb" id="rbThumb"></span>
            <span class="rb-bubble" id="rbBubble" hidden></span>
          </div>
          <button class="rb-step" data-action="reader-step" data-val="1" title="下一章">下一章</button>
        </div>
        <div class="rb-info" id="rbLabel">—</div>
      </div>
      <div class="rb-menu" id="rbMenu">
        <button class="rb-mbtn" data-action="reader-catalog" title="目录 / 卷签 / 笔记">${icon('list')}<span>目录</span></button>
        <button class="rb-mbtn ${inShelf ? 'is-on' : ''}" data-action="reader-shelf-toggle" id="shelfBtn" data-on="${inShelf}" title="加入 / 移出藏卷">${icon(inShelf ? 'check' : 'plus')}<span>${inShelf ? '已在藏卷' : '收入藏卷'}</span></button>
        <button class="rb-mbtn" data-action="toggle-bookmark" id="bmBtn" title="添加 / 移除卷签">${icon('star')}<span>珍藏</span></button>
        <button class="rb-mbtn" data-action="toggle-tts" id="ttsBtn" title="打开听卷界面">${icon('volume')}<span>听卷</span></button>
        <button class="rb-mbtn" data-action="reader-theme-toggle" id="themeBtn" data-on="${night}" title="切换夜墨 / 日光">${icon(night ? 'sun' : 'moon')}<span>${night ? '日间' : '夜间'}</span></button>
        <button class="rb-mbtn" data-action="reader-settings" title="字号与纸张">${icon('settings')}<span>设置</span></button>
        <button class="rb-mbtn" data-action="auto-page" id="autoPageBtn" title="自动翻页">${icon('play')}<span>自动翻页</span></button>
        <button class="rb-mbtn" data-action="reader-search" title="在本书中搜索">${icon('search')}<span>搜索</span></button>
      </div>`;
    /* tabindex="-1"：抽屉关掉后焦点要能回到阅读器本身，否则会掉到 body（读屏会从头念） */
    return `<div class="reader mode-${flip ? 'flip' : 'scroll'}" id="reader" tabindex="-1" data-paper="${state.settings.paper}" data-imgpaper="${imagePaperMode()}">
      <div class="sr-announce" id="readerAnnounce" role="status" aria-live="polite" aria-atomic="true"></div>
      <div class="reader-top" id="readerTop">
        <button class="icon-btn" data-action="reader-back" title="返回">${icon('back')}</button>
        <div class="rt-title">${esc(b.title)}</div>
        <div class="rt-chapter">${esc(cur.title)}</div>
      </div>
      <div class="reader-body" id="readerBody">${bodyInner}</div>
      <div class="reader-bottom" id="readerBottom">${bottom}</div>
      <div class="reader-mask" id="readerMask" hidden></div>
      <div id="readerPanel" hidden></div>
      <div class="catalog-drawer" id="catalogDrawer" hidden></div>
      <div class="search-drawer" id="searchDrawer" hidden></div>
      <div class="search-nav" id="searchNav" hidden>
        <button class="sn-btn" data-action="search-nav-prev" aria-label="上一处" title="上一处">‹</button>
        <span class="sn-count" id="searchNavCount">—</span>
        <button class="sn-btn" data-action="search-nav-next" aria-label="下一处" title="下一处">›</button>
        <button class="sn-x" data-action="search-nav-close" aria-label="结束检索" title="结束检索">${icon('close', 'ic-sm')}</button>
      </div>
      <div class="hl-pop" id="hlPop" hidden>
        <button class="hl-btn" data-action="hl-save">划线</button>
        <button class="hl-btn" data-action="hl-note-open">批注</button>
        <button class="hl-btn" data-action="hl-quote">书摘</button>
        <button class="hl-btn" data-action="listen-here" title="从这一段念起" aria-label="从这一段念起">听</button>
        <span class="hl-colors" id="hlColors">${[['red', '朱砂'], ['jade', '青竹'], ['gold', '泥金']].map(([k, l]) =>
          `<button class="hl-dot hl-${k} ${ui.hlColor === k ? 'active' : ''}" data-action="hl-color" data-val="${k}" title="${l}" aria-label="${l}"></button>`).join('')}</span>
        <div class="hl-note" id="hlNote" hidden>
          <textarea id="hlNoteInput" rows="2" placeholder="写点想法（可留空）"></textarea>
          <button class="hl-btn primary" data-action="hl-save-note">保存</button>
        </div>
      </div>
      <div class="hl-pop hl-edit" id="hlEdit" hidden>
        <span class="hl-colors" id="hlEditColors">${[['red', '朱砂'], ['jade', '青竹'], ['gold', '泥金']].map(([k, l]) =>
          `<button class="hl-dot hl-${k}" data-action="hl-edit-color" data-val="${k}" title="改为${l}" aria-label="改为${l}"></button>`).join('')}</span>
        <button class="hl-btn" data-action="hl-edit-note">批注</button>
        <button class="hl-btn danger" data-action="hl-edit-del">删除</button>
        <div class="hl-note" id="hlEditNote" hidden>
          <textarea id="hlEditNoteInput" rows="2" placeholder="写点想法"></textarea>
          <button class="hl-btn primary" data-action="hl-edit-note-save">保存</button>
        </div>
      </div>
    </div>`;
  }
  /* 顶栏与阅读器共用一套夜间切换：theme 与 paper 必须同步，
     否则书城是夜墨、阅读器纸色还是浅的（或反过来）。 */
  function toggleNight() {
    const night = state.settings.theme !== 'night';
    if (night) {
      if (state.settings.paper !== 'night') state.settings.lastDayPaper = state.settings.paper || 'xuan';
      state.settings.paper = 'night';
    } else state.settings.paper = state.settings.lastDayPaper || 'xuan';
    state.settings.theme = night ? 'night' : 'day';
    save(); applyTheme();
    /* 纸变了，「随纸张」的图版也得跟着变：夜墨压暗，日光还原本色 */
    applyImagePaper();
    if ($('#reader')) { applyReaderStyle(); syncReaderMenu(); }
    return night;
  }
  /* ---------- 按卷记字号行距 ----------
     文言小字可以密排，白话小说大字松排才读得进；共用一个数，翻一本就得重设一次。
     表只存真动过的那几卷，最多 40 卷；阅读设置面板里改的是「这一卷」，
     墨斋设置里改的仍是所有卷的默认。 */
  const TYPE_BOOK_MAX = 40;
  const FS_MIN = 15, FS_MAX = 28;
  const LH_STEPS = [1.7, 2, 2.3];
  function curBookId() {
    const root = $('#readerRoot');
    if (root && root.dataset.currentBook) return root.dataset.currentBook;
    /* 从 hash 直进阅读器时 lastRead 还没写（那条记录在翻章时才落），路由才是最准的 */
    const m = (location.hash || '').match(/#\/reader\/([^/]+)/);
    return (m && decodeURIComponent(m[1])) || state.lastRead || '';
  }
  function bookTypeOf(id) {
    if (!id) return null;
    const v = (state.settings.fsByBook || {})[id];
    if (!v || typeof v !== 'object') return null;
    const fs = Number(v.fs), lh = Number(v.lh);
    const out = {};
    if (Number.isFinite(fs) && fs >= FS_MIN && fs <= FS_MAX) out.fs = Math.round(fs);
    if (LH_STEPS.indexOf(lh) >= 0) out.lh = lh;
    return (out.fs || out.lh) ? out : null;
  }
  function rememberBookType(id, patch) {
    if (!id) return;
    const m = Object.assign({}, state.settings.fsByBook || {});
    const cur = m[id] && typeof m[id] === 'object' ? Object.assign({}, m[id]) : {};
    if (patch && patch.fs) cur.fs = Math.round(patch.fs);
    if (patch && patch.lh) cur.lh = patch.lh;
    if (cur.fs || cur.lh) m[id] = cur;
    const keys = Object.keys(m);
    if (keys.length > TYPE_BOOK_MAX) keys.slice(0, keys.length - TYPE_BOOK_MAX).forEach((k) => delete m[k]);
    state.settings.fsByBook = m;
  }
  /* 正文实际用的字号行距：本卷有记录就用本卷的，没有才落到墨斋里的默认 */
  function readerType() {
    const t = state.settings.fsPerBook ? bookTypeOf(curBookId()) : null;
    return {
      fs: (t && t.fs) || state.settings.fs,
      lh: (t && t.lh) || state.settings.lh
    };
  }
  function applyReaderStyle() {
    const r = $('#reader'); if (!r) return;
    const paper = r.querySelector('#readerPaper');
    const ty = readerType();
    paper.style.setProperty('--fs', ty.fs + 'px');
    paper.style.setProperty('--lh', ty.lh);
    paper.style.setProperty('--ff', FONT_STACKS[state.settings.font] || FONT_STACKS.song);
    /* 章名字体可单独选，留空则随正文 */
    paper.style.setProperty('--chapter-ff', state.settings.chapterFont
      ? (FONT_STACKS[state.settings.chapterFont] || FONT_STACKS.song) : 'inherit');
    paper.style.setProperty('--hl-underline', (state.settings.underlineWidth || 1) + 'px');
    /* 段距 / 首行缩进：老存档没有这两项，缺省就是原来的 1.1em + 缩进两字 */
    paper.style.setProperty('--para-gap', (Number(state.settings.paraGap) || 1.1) + 'em');
    paper.style.setProperty('--indent', state.settings.indent === false ? '0' : '2em');
    r.dataset.paper = state.settings.paper;
    /* 图版也在这里落一次：翻页/换章重画后 DOM 是全新的，
       模板里没写这两个属性的话反色会一声不响地消失 */
    r.dataset.imgpaper = imagePaperMode();
    r.dataset.scanonly = state.settings.imgScanOnly === false ? '0' : '1';
  }
  /* A6 按段落：滚动布局上一次显示 3 段，用 class 控制显隐（不用 hidden，
     免得和高亮刷新按 data-pi 查找打架）。不改变已有滚动 / 翻页模式。 */
  const PARA_PER_GROUP = 3;
  function paraGroupCount() {
    const n = $$('#readerPaper p[data-pi]').length;
    return Math.max(1, Math.ceil(n / PARA_PER_GROUP));
  }
  function applyParaGroup() {
    const body = $('#readerBody'); if (!body) return;
    const ps = $$('#readerPaper p[data-pi]');
    const total = paraGroupCount();
    if (ui.paraGroup < 0) ui.paraGroup = 0;
    if (ui.paraGroup >= total) ui.paraGroup = total - 1;
    ps.forEach((el, i) => {
      el.classList.toggle('para-hidden', Math.floor(i / PARA_PER_GROUP) !== ui.paraGroup);
    });
    const tip = $('#paraTip');
    if (tip) tip.textContent = (ui.paraGroup + 1) + ' / ' + total + ' 组';
  }
  function flipParaGroup(dir) {
    const total = paraGroupCount();
    const next = ui.paraGroup + dir;
    const bid = readerRoot.dataset.currentBook;
    const ch = Number(readerRoot.dataset.currentCh) || 1;
    if (next >= total) {
      if (ch < chapterList(getBook(bid)).length) { ui.paraGroup = 0; switchChapter(bid, ch + 1); }
      else toast('已经是最后一章了');
      return;
    }
    if (next < 0) {
      if (ch > 1) { ui.paraGroup = 9999; switchChapter(bid, ch - 1); }
      else toast('已经是第一章了');
      return;
    }
    ui.paraGroup = next;
    applyParaGroup();
    const body = $('#readerBody'); if (body) body.scrollTop = 0;
  }

  /* ---------- 左右翻页：按当前窗口与字号把整章切成页 ---------- */
  let flipState = { pages: [], page: 0, id: null, ch: 0 };
  function flipItems(b, ch) {
    const arr = [
      { text: b.title + ' · ' + b.author, type: 'no', idx: 0 },
      { text: chapterList(b)[ch - 1].title, type: 'h1', idx: 1 }
    ];
    paragraphs(b, ch - 1).forEach((t) => arr.push({ text: t, type: t.indexOf('（本章完') === 0 ? 'end' : 'p', idx: arr.length }));
    /* 校勘记单独占末尾一行入口，点开在面板里看：翻页模式下没法就地展开，
       硬塞在正文里又会挤掉一整页的字 */
    const notes = chapterNotes(b, ch - 1);
    if (notes.length) arr.push({ text: '注释 · ' + notes.length + ' 条', type: 'notes', idx: arr.length });
    return arr;
  }
  function paginate(items, W, H) {
    const m = document.createElement('div');
    m.className = 'reader-paper flip-measure';
    m.style.width = W + 'px';
    const mty = readerType();
    m.style.setProperty('--fs', mty.fs + 'px');
    m.style.setProperty('--lh', mty.lh);
    m.style.setProperty('--ff', FONT_STACKS[state.settings.font] || FONT_STACKS.song);
    m.style.setProperty('--para-gap', (Number(state.settings.paraGap) || 1.1) + 'em');
    m.style.setProperty('--indent', state.settings.indent === false ? '0' : '2em');
    document.body.appendChild(m);
    const clsOf = (type) => (type === 'end' ? 'end-note' : type === 'no' ? 'reader-chapter-no' : type === 'notes' ? 'ch-notes-entry' : '');
    const nodeOf = (type) => document.createElement(type === 'h1' ? 'h1' : type === 'no' ? 'div' : 'p');
    const setIndent = (el, type, indent) => {
      if (type === 'p' || type === 'end' || type === 'notes') el.style.textIndent = indent ? 'var(--indent, 2em)' : '0';
    };

    /* 阶段 0：五种类型的 marginBottom 固定不变，先「写一批、读一批」算好，
       后面几百段都不用再碰 getComputedStyle。标签与 class 必须和真正渲染时一致。 */
    const types = ['no', 'h1', 'p', 'end', 'notes'];
    const mMargin = {}, probes = {};
    types.forEach((type) => {
      const el = nodeOf(type); el.className = clsOf(type);
      m.appendChild(el); probes[type] = el;
    });
    types.forEach((type) => { mMargin[type] = parseFloat(getComputedStyle(probes[type]).marginBottom) || 0; });

    /* 阶段 1+2：分批「整批写 → 整批读」，每批只触发一次布局。
       原来每段都是「写 textContent → 读 offsetHeight」，一章几百次强制同步布局；
       分 64 段一批，既把次数降到 N/64，又不像一次建 N 个节点那样吃内存。 */
    const heights = [];
    const BATCH = 64;
    for (let start = 0; start < items.length; start += BATCH) {
      const end = Math.min(start + BATCH, items.length);
      const batch = [];
      for (let k = start; k < end; k++) {
        const it = items[k];
        const el = nodeOf(it.type);
        el.className = clsOf(it.type);
        setIndent(el, it.type, it.type === 'p');
        el.textContent = it.text;
        m.appendChild(el);
        batch.push(el);
      }
      batch.forEach((el, j) => heights.push(el.offsetHeight + mMargin[items[start + j].type]));
      batch.forEach((el) => el.remove());
    }

    /* 只有「单段比一页还长」需要二分切块时才逐次测量，绝大多数章节用不到 */
    function measure(type, text, indent) {
      const el = probes[type];
      el.textContent = text;
      setIndent(el, type, indent);
      return el.offsetHeight + mMargin[type];
    }
    const pages = [];
    let cur = [], used = 0;
    const flush = () => { if (cur.length) { pages.push(cur); cur = []; used = 0; } };
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      let rest = it.text, first = true;
      const h = heights[i];
      if (h <= H - used) {
        cur.push({ text: rest, type: it.type, indent: it.type === 'p', idx: it.idx });
        used += h;
        continue;
      }
      if (h <= H) {
        flush();
        cur.push({ text: rest, type: it.type, indent: it.type === 'p', idx: it.idx });
        used = h;
        continue;
      }
      /* 注释入口就一行：实在放不下就整行挪到下一页，别按字数腰斩 */
      if (it.type !== 'p' && it.type !== 'end') {
        flush();
        cur.push({ text: rest, type: it.type, indent: false, idx: it.idx });
        used = h;
        continue;
      }
      /* 单段比一页还长：二分找能放下的最大字数 */
      while (rest.length) {
        const avail = H - used;
        if (avail < 30) { flush(); continue; }
        let lo = 1, hi = rest.length, best = 0, bestH = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const h = measure('p', rest.slice(0, mid), first);
          if (h <= avail) { best = mid; bestH = h; lo = mid + 1; }
          else hi = mid - 1;
        }
        if (!best) best = Math.min(rest.length, 20);
        const chunk = rest.slice(0, best);
        cur.push({ text: chunk, type: 'p', indent: first, idx: it.idx });
        /* bestH 就是 rest.slice(0, best) 的高度，二分里已经量过，省掉一次强制布局 */
        used += bestH || measure('p', chunk, first);
        rest = rest.slice(best);
        first = false;
        if (rest.length) flush();
      }
    }
    flush();
    m.remove();
    return pages.length ? pages : [[{ text: '（本章暂无内容）', type: 'p', indent: false }]];
  }
  /* 分页结果缓存：同一章在同一排版参数下会被反复重算（调字号来回切、退出重进、
     翻章回来、窗口 resize）。key 里带内容与排版签名，正文或样式一变自动失效。 */
  const pageCache = new Map();
  function flipSig(items) {
    let len = 0, hash = 0;
    for (let i = 0; i < items.length; i++) {
      len += items[i].text.length;
      hash = (hash * 31 + items[i].text.length + items[i].type.charCodeAt(0)) | 0;
    }
    return items.length + ':' + len + ':' + hash;
  }
  function paginateCached(items, W, H, bookId, ch) {
    const st = state.settings;
    const key = [bookId, ch, W, H, st.fs, st.lh, st.font, st.paper,
      Number(st.paraGap) || 1.1, st.indent === false ? 0 : 1, flipSig(items)].join('|');
    const hit = pageCache.get(key);
    if (hit) return hit;
    const pages = paginate(items, W, H);
    if (pageCache.size >= 24) pageCache.clear(); /* 长卷别把内存吃住 */
    pageCache.set(key, pages);
    return pages;
  }

  /* 一页的内容。翻页动画要同时摆两页，所以抽出来给「当前页」和「旁边那页」共用 */
  function pageInner(pos) {
    const page = flipState.pages[pos];
    if (!page) return '';
    const hidx = buildHlIndex(flipState.id);
    /* 分页是按纯文本量出来的（[n] 比注号按钮宽），少算不会溢出，
       多算一行顶多页尾留白 —— 所以这里放心换成可点的注号 */
    const nidx = noteIndex(getBook(flipState.id), flipState.ch - 1);
    return page.map((it) => {
      if (it.type === 'no') return `<div class="reader-chapter-no" data-fi="${it.idx}">${esc(it.text)}</div>`;
      if (it.type === 'h1') return `<h1 data-fi="${it.idx}">${esc(it.text)}</h1>`;
      if (it.type === 'notes') return `<button class="ch-notes-entry" data-action="open-notes" data-fi="${it.idx}">${icon('list', 'ic-sm')} ${esc(it.text)}</button>`;
      return `<p class="${it.type === 'end' ? 'end-note' : ''}" data-fi="${it.idx}" style="${it.indent ? '' : 'text-indent:0'}">${noteRefsHtml(highlightHtml(it.text, flipState.id, flipState.ch, it.idx - 2, hidx), nidx)}</p>`;
    }).join('');
  }
  /* ---------- 宽屏双栏 ----------
     宽屏上一屏只摆一页，中间大片留白，翻得也快。双栏把一屏当两页使：
     分页按「半宽」量，翻页步长变成两页，页脚写成「3–4 / 12」。
     per 由当前版面宽度决定（设置里可选单栏 / 双栏 / 自动），不跨章缓存。 */
  const SPREAD_GAP = 56;
  function flipPer() { return flipState.per || 1; }
  function flipLastStart() {
    const n = flipState.pages.length, per = flipPer();
    return n ? Math.floor((n - 1) / per) * per : 0;
  }
  /* 一屏该摆几页：看视口宽度而不是纸张宽度——纸张宽度正是这里决定的。
     宽屏双栏要放宽纸张上限（720 → 1180），否则两栏各只剩 290px，比手机还窄。 */
  function wantCols() {
    const m = state.settings.columns || 'auto';
    if (m === 'one') return 1;
    const vw = window.innerWidth || document.documentElement.clientWidth || 9999;
    return vw >= (m === 'two' ? 760 : 1000) ? 2 : 1;
  }
  /* 漫画双图并排时一次翻两图，否则会绊在已被并排显示的那张上 */
  function comicPer() {
    const pg = $('.comic-page');
    return pg ? Number(pg.dataset.per || 1) : 1;
  }
  /* 漫画版式：'auto' 跟着窗口宽度（跟文字栏数同一套规矩），单页 / 双页是显式要求，
     哪怕手机屏上两页挤成邮票也照办——用户点的那一下就是他的意思 */
  const COMIC_PAGES = ['auto', 'one', 'two'];
  /* 一眼看出是不是跨页：单页漫画的宽高比在 0.6–0.75 之间，副封面、跨页彩页
     一摊开就是 1.4 往上。1.15 卡在两者中间，不会误伤偏方的单页 */
  const COMIC_SPREAD_R = 1.15;
  /* 已经量过的宽高比：卷号|图号 → w/h。只在内存里，换页重画时不必再等图解码 */
  const comicAspect = new Map();
  function comicCols() {
    const m = COMIC_PAGES.indexOf(state.settings.comicPages) >= 0 ? state.settings.comicPages : 'auto';
    if (m === 'one') return 1;
    if (m === 'two') return 2;
    return wantCols();
  }
  function comicWide(id, ch) {
    const a = comicAspect.get(id + '|' + ch);
    return typeof a === 'number' && a >= COMIC_SPREAD_R;
  }
  /* 图装好之后做两件事：记住宽高比（下一屏配页就用得上）；
     若这一屏已经并排、却发现其中有横图，就地收成一图——不整页重画，
     滚动位置、缩放、切边都还在。留哪一张按 data-n 认：右起时 DOM 第一张是后一页 */
  function bindComicImages() {
    const pg = $('.comic-page'); if (!pg) return;
    const id = readerRoot.dataset.currentBook;
    const ch = Number(readerRoot.dataset.currentCh) || 1;
    $$('.comic-page img').forEach((im) => {
      const note = () => {
        noteImgScan(im);
        const n = Number(im.dataset.n) || ch;
        if (!im.naturalWidth || !im.naturalHeight) return;
        comicAspect.set(id + '|' + n, im.naturalWidth / im.naturalHeight);
        const cur = $('.comic-page');
        if (!state.settings.comicSpread || !cur || cur.dataset.per !== '2' || cur.dataset.settled) return;
        const imgs = $$('.comic-page img');
        const wide = imgs.some((x) => x.naturalWidth && x.naturalWidth / x.naturalHeight >= COMIC_SPREAD_R);
        if (!wide) return;
        cur.dataset.settled = '1';
        imgs.forEach((x) => { if (Number(x.dataset.n) !== ch) x.remove(); });
        cur.dataset.per = '1';
        cur.classList.remove('dual');
        ui.comicPer = 1;
      };
      if (im.complete && im.naturalWidth) note();
      else im.addEventListener('load', note, { once: true });
    });
  }
  /* 版式改了要重画正文：一屏该放几张图、谁在左谁在右，都在渲染时定死。
     面板和遮罩就长在 #readerRoot 里，重画会把它们一起冲掉——所以开着面板重画时
     要顺手摊回来，不然刚点的那一下等于把面板关了 */
  function repaintReader(keepPanel) {
    const id = readerRoot.dataset.currentBook;
    const ch = Number(readerRoot.dataset.currentCh) || 1;
    const b = getBook(id);
    if (!b || !$('#reader')) return;
    readerRoot.innerHTML = readerHtml(b, ch);
    a11ySweep(readerRoot);
    applyReaderStyle();
    bindComicImages();
    if (keepPanel) openPanel('settings');
    if (readerRoot.dataset.mode === 'para') { ui.paraGroup = 0; applyParaGroup(); }
    requestAnimationFrame(() => paginateAndRender(b, ch, readerToken));
  }
  /* 上下图/上下章共用：漫画按「屏」走，文字按章走。
     并排显示到最后一屏时，再点下一章不该把自己重渲染成落单的最后一张。 */
  function comicGo(dir) {
    const id = readerRoot.dataset.currentBook; if (!id) return;
    const ch = Number(readerRoot.dataset.currentCh) || 1;
    const comic = !!$('.comic-page');
    if (!comic) { switchChapter(id, ch + dir); return; }
    const total = chapterList(getBook(id)).length;
    const next = ch + dir * comicPer();
    if (next < 1) { toast('已经是第一图了'); return; }
    if (next > total) { toast('已经是最后一图了'); return; }
    switchChapter(id, next);
  }
  /* 栏数定了才能量宽：类加上去之后再读 clientWidth，只触发一次布局 */
  function applyCols(per) {
    const paper = $('#readerPaper');
    if (paper) paper.classList.toggle('dual', per === 2);
    return per;
  }
  /* 分页 + 定栏数走一处：短章（只有一页）硬拆两栏会留半屏空白，
     这时退回单栏整幅排版；栏数一变纸张宽也变，宽度得重新量。 */
  function paginateFlip(fp, items, H, bookId, ch) {
    let per = applyCols(wantCols());
    let W = fp.clientWidth;
    let colW = per === 2 ? Math.max(160, Math.floor((W - SPREAD_GAP) / 2)) : W;
    let pages = paginateCached(items, colW, H, bookId, ch);
    if (per === 2 && pages.length < 2) {
      per = applyCols(1);
      W = fp.clientWidth;
      colW = W;
      pages = paginateCached(items, W, H, bookId, ch);
    }
    return { pages, per, colW };
  }
  function spreadInner(pos) {
    const per = flipPer();
    if (per !== 2) return pageInner(pos);
    const colW = flipState.colW || 0;
    return `<div class="flip-spread" style="--col-w:${colW}px">`
      + `<div class="flip-col">${pageInner(pos)}</div>`
      + `<div class="flip-col">${pageInner(pos + 1)}</div></div>`;
  }
  /* 落定某一页：换内容、页脚、进度。直接跳页与动画收尾都走这里 */
  function commitPage(pos) {
    const fp = $('#flipPage'); if (!fp) return;
    const per = flipPer(), n = flipState.pages.length;
    /* 双栏时 page 永远停在「一屏的第一页」，跳页 / 进度条给来任意页码都先归位 */
    const start = Math.max(0, Math.min(flipLastStart(), Math.floor(pos / per) * per));
    flipState.page = start;
    fp.innerHTML = spreadInner(start);
    const foot = $('#flipFoot');
    if (foot) {
      const to = Math.min(start + per, n);
      const label = per > 1 && to > start + 1 ? (start + 1) + '–' + to : String(start + 1);
      foot.innerHTML = `第 ${flipState.ch} 章 · <b>${label}</b> / ${n} 页`;
    }
    /* 双栏时 page 是「一屏的第一页」，末屏起点可能小于 n-1，按它算比例才能走到 100% */
    const pct = flipLastStart() > 0 ? start / flipLastStart() : 0;
    /* 页码比例只在页数不变时准：字号一改页数全变，同一个比例会落到另一页去。
       所以另记一个「这一屏第一个字在整章的第几个字」，下次开卷按字落位 */
    state.progress[flipState.id] = {
      ch: flipState.ch, pct, updated: Date.now(),
      co: flipCharOffset(flipState.pages, start)
    };
    state.lastRead = flipState.id;
    scheduleSave();
    updateReaderSeek();
    syncBookmarkBtn();
    /* 开卷按字落位那一次，给折出来的段落标一道青竹痕；标完就清，之后翻页不再标。
       那一段若不在这一屏（双栏切分、正文改过），就干脆不标——标到页首会指错段 */
    if (ui.resumeArmed) {
      ui.resumeArmed = false;
      const mark = fp.querySelector('p[data-fi="' + (ui.resumePi + 2) + '"]');
      ui.resumePi = -1;
      if (mark) markResume(mark);
    }
  }
  function renderFlipPage(dir) {
    const fp = $('#flipPage'); if (!fp || !flipState.pages.length) return;
    fp.className = 'flip-page';
    fp.style.transform = '';
    commitPage(flipState.page);
    if (!dir) return;
    /* 换章时没有「上一页」可摆，就让新章从翻过去的那一侧滑进来，衔接上翻页的手感 */
    void fp.offsetWidth;
    if (animMode() === 'fade' || animMode() === 'realistic') fp.classList.add('anim-fade-' + dir);
    else if (animMode() === 'slide') fp.classList.add('anim-slide-' + dir);
  }

  /* ---------- 翻页动画：整页滑动 ---------- */
  const FLIP_EASE = 'cubic-bezier(.22,.68,.36,1)';
  let flipBusy = false;
  /* 把「旁边那页」铺好，并放到屏幕外对应的那一侧 */
  function ensureAdj(pos, dir, W) {
    const adj = $('#flipAdj'); if (!adj) return null;
    adj.innerHTML = spreadInner(pos);
    adj.hidden = false;
    adj.style.transform = 'translate3d(' + (dir * W) + 'px,0,0)';
    return adj;
  }
  function clearAdj() {
    const adj = $('#flipAdj');
    if (!adj) return;
    adj.hidden = true; adj.innerHTML = ''; adj.style.transform = '';
  }
  /* 点击 / 键盘翻页：新页从一侧滑入、旧页滑出，两页一起动才是完整的翻页 */
  function flipSlide(delta) {
    const fp = $('#flipPage'), adj = $('#flipAdj');
    const np = flipState.page + delta * flipPer();
    if (!fp || !adj || flipBusy || np < 0 || np > flipLastStart()) return false;
    /* 老 WebView 没有 Web Animations，别把翻页卡死在这里，交给调用方直接换页 */
    if (typeof fp.animate !== 'function') return false;
    const W = fp.clientWidth || 1;
    flipBusy = true;
    ensureAdj(np, delta, W);
    const a1 = fp.animate(
      [{ transform: 'translate3d(0,0,0)' }, { transform: 'translate3d(' + (-delta * W) + 'px,0,0)' }],
      { duration: 240, easing: FLIP_EASE, fill: 'both' });
    const a2 = adj.animate(
      [{ transform: 'translate3d(' + (delta * W) + 'px,0,0)' }, { transform: 'translate3d(0,0,0)' }],
      { duration: 240, easing: FLIP_EASE, fill: 'both' });
    const finish = () => {
      if (!flipBusy) return;
      flipBusy = false;
      commitPage(np);
      fp.style.transform = '';
      clearAdj();
      a1.cancel(); a2.cancel();
    };
    a2.onfinish = finish;
    /* 兜底：切到后台时 onfinish 不一定来，别把翻页卡在锁上 */
    setTimeout(() => { if (flipBusy) finish(); }, 240 + 140);
    return true;
  }
  /* 上下滚动模式里按空格 / PageDown 滚一屏；已经到头还往前，就像翻页那样换章，
     否则用户会以为按键失灵。滚到底再换章也符合「读到本章末」的直觉。 */
  function scrollReaderBody(body, dy, pageStep) {
    const max = Math.max(0, body.scrollHeight - body.clientHeight);
    const before = body.scrollTop;
    const to = Math.max(0, Math.min(max, before + dy));
    body.scrollTop = to; /* .reader-body 带 scroll-behavior:smooth，这里是带动画滚 */
    if (!pageStep || Math.abs(to - before) >= 1) return;
    const id = readerRoot.dataset.currentBook;
    const ch = Number(readerRoot.dataset.currentCh);
    switchChapter(id, ch + (dy > 0 ? 1 : -1));
  }
  /* 版面此刻到底是不是翻页：在线章取不到正文时会临时降级成滚动版，
     可设置里仍然是「左右翻页」。点击左右、空格、方向键、进度条都要按真实版面走，
     否则会推着上一本书留下的 flipState 空转，翻到页尾还会把阅读器切到另一卷去。 */
  /* 自动翻页：一个定时器统一驱动三种读墨模式，前进一步复用各自已有的逻辑。
     到最后一章末停住，不无限空转。 */
  let autoPageTimer = null;
  function autoPageStop() {
    if (autoPageTimer) { clearInterval(autoPageTimer); autoPageTimer = null; }
    ui.autoPage = false;
    syncReaderMenu();
  }
  function autoPageStep() {
    if (!$('#reader')) { autoPageStop(); return; }
    const mode = readerRoot.dataset.mode;
    if (mode === 'para') { flipParaGroup(1); return; }
    if (mode === 'flip') {
      if (flipState.pages.length && flipState.page < flipLastStart()) {
        commitPage(flipState.page + flipPer());
      } else {
        const id = readerRoot.dataset.currentBook, ch = Number(readerRoot.dataset.currentCh) || 1;
        const b = getBook(id);
        if (b && ch < chapterList(b).length) switchChapter(id, ch + 1);
        else autoPageStop();
      }
      return;
    }
    /* 滚动：滚一屏；到底则下一章，末章停 */
    const body = $('#readerBody');
    if (!body) return;
    const max = Math.max(0, body.scrollHeight - body.clientHeight);
    if (body.scrollTop + 2 < max) { scrollReaderBody(body, body.clientHeight * 0.86, false); return; }
    const id = readerRoot.dataset.currentBook, ch = Number(readerRoot.dataset.currentCh) || 1;
    const b = getBook(id);
    if (b && ch < chapterList(b).length) switchChapter(id, ch + 1);
    else autoPageStop();
  }
  function autoPageToggle() {
    if (ui.autoPage) { autoPageStop(); return; }
    ui.autoPage = true;
    if (autoPageTimer) clearInterval(autoPageTimer);
    autoPageTimer = setInterval(autoPageStep, Math.max(1000, ui.autoPageMs || 6000));
    syncReaderMenu();
    toast('自动翻页已开启 · 每 ' + Math.round((ui.autoPageMs || 6000) / 1000) + ' 秒一页，再点按钮停止');
  }

  function readerFlipMode() {
    return !!$('#reader') && readerRoot.dataset.mode === 'flip';
  }
  function flipBy(delta) {
    const fs = flipState;
    if (!fs.pages.length || flipBusy) return;
    /* 翻页会把整页 HTML 换掉，注号元素一并没了，浮窗得先撤 */
    if (delta) closeFnPop();
    /* 页码状态必须属于当前这一卷这一章：降级版面、刚换章、换卷的空档里都可能对不上 */
    if (fs.id !== readerRoot.dataset.currentBook || fs.ch !== (Number(readerRoot.dataset.currentCh) || 1)) return;
    const np = fs.page + delta * flipPer();
    const totalCh = chapterList(getBook(fs.id)).length;
    if (np < 0) {
      if (fs.ch > 1) { ui.flipHint = 'last'; ui.flipDir = 'prev'; switchChapter(fs.id, fs.ch - 1); }
      else toast('已经是第一页了');
      return;
    }
    if (np > flipLastStart()) {
      if (fs.ch < totalCh) { ui.flipDir = 'next'; switchChapter(fs.id, fs.ch + 1); }
      else toast('已经是最后一页了');
      return;
    }
    if (animMode() === 'slide' && flipSlide(delta)) return;
    if (animMode() === 'realistic' && flipRealistic(delta)) return;
    fs.page = np;
    renderFlipPage(animMode() === 'fade' ? (delta > 0 ? 'next' : 'prev') : '');
  }

  /* ---------- 仿真翻页：当前页就是一张纸，绕左侧书脊翻过去 ----------
     正面 #flipPage、背面 #flipBack 各转一个方向，靠 backface-visibility 决定谁可见；
     底下 #flipAdj 是翻过去之后露出的那一页，#flipShade 是书脊阴影 + 纸面受光。 */
  const REAL_3D_OK = (() => {
    try { return !!(window.CSS && CSS.supports && CSS.supports('backface-visibility', 'hidden')
      && CSS.supports('perspective', '1000px')); } catch (_) { return false; }
  })();
  function animMode() {
    const a = state.settings.flipAnim;
    /* CSS 的 reduced-motion 只压得住 CSS 动画；翻页用的是 Element.animate()，
       得在这里一并关掉，别让开了「减少动态效果」的用户仍被 240ms 动画晃到 */
    try {
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return 'none';
    } catch (_) { /* 老 WebView 没有 matchMedia */ }
    /* 老 WebView 撑不起 3D：静默退回整页滑动，别让翻页直接失效 */
    return a === 'realistic' && !REAL_3D_OK ? 'slide' : a;
  }
  function realLayers() {
    const paper = $('#readerPaper'), fp = $('#flipPage'), back = $('#flipBack'),
      adj = $('#flipAdj'), shade = $('#flipShade');
    return (paper && fp && back && adj && shade) ? { paper, fp, back, adj, shade } : null;
  }
  function realPose(dir, p) {
    /* 只掀到 90°：书脊在屏幕左缘，翻过 90° 纸就整个跑到屏幕外了，
       而且背面的反印字会和底下那页的文字叠成双重曝光。让纸立起来、
       底下的新页从右边一点点露出来，才是单栏全宽版式里最像真书的翻法。
       往前翻则从立起的 -90° 放平到 0°，把上一页盖回来。 */
    const q = Math.min(1, Math.max(0, p));
    /* 正角 = 纸向后（远离眼睛）掀起，右缘往书脊收缩；
       负角会把纸朝观察者翻、被透视放大，文字会挤成一条，方向是反的。 */
    const ang = dir > 0 ? 90 * q : 90 - 90 * q;
    return {
      fp: 'rotateY(' + ang.toFixed(2) + 'deg)',
      /* 纸全程不透明：一旦给它做淡出插值，中途就会变成半透明，
         底下那页的字会透上来，两页文字叠成双重曝光。立到 90° 时
         纸本身已被透视压成一条线，看不见，不需要再淡。 */
      shade: 0.42 * Math.sin(Math.PI * q)
    };
  }
  function realAt(L, dir, p) {
    const q = realPose(dir, p);
    L.fp.style.transform = q.fp;
    L.shade.style.opacity = String(q.shade);
  }
  function realPrepare(pos, dir) {
    const L = realLayers(); if (!L) return null;
    const cur = flipState.page;
    /* 往后翻：底下摆目标页，正面（当前页）翻走后露出来；
       往前翻：底下摆当前页，正面换成目标页，从书脊翻回来盖住。 */
    L.adj.innerHTML = spreadInner(dir > 0 ? pos : cur);
    L.fp.innerHTML = spreadInner(dir > 0 ? cur : pos);
    L.adj.hidden = false; L.shade.hidden = false;
    L.back.hidden = true; L.back.innerHTML = '';
    L.adj.style.transform = '';
    L.paper.classList.add('realistic');
    realAt(L, dir, 0);
    return L;
  }
  function realClear() {
    const L = realLayers(); if (!L) return;
    L.paper.classList.remove('realistic');
    L.fp.style.transform = ''; L.fp.style.opacity = '';
    L.back.style.transform = ''; L.back.style.opacity = '';
    L.back.hidden = true; L.back.innerHTML = '';
    L.shade.hidden = true; L.shade.style.opacity = '0';
    clearAdj();
  }
  /* 三个图层同步播一段 3D 动画；onfinish 不靠谱时用定时器兜底 */
  function realAnimate(L, dir, p0, p1, dur, done) {
    if (typeof L.fp.animate !== 'function') { done(); return; }
    const poses = [p0, (p0 + p1) / 2, p1].map((p) => realPose(dir, p));
    const opt = { duration: dur, easing: FLIP_EASE, fill: 'both' };
    const kf = (extra) => poses.map((q, i) => Object.assign({ offset: i / 2 }, extra(q)));
    const a1 = L.fp.animate(kf((q) => ({ transform: q.fp })), opt);
    const a2 = L.shade.animate(kf((q) => ({ opacity: q.shade })), opt);
    let ended = false;
    const finish = () => {
      if (ended) return; ended = true;
      a1.cancel(); a2.cancel();
      done();
    };
    a1.onfinish = finish;
    setTimeout(finish, dur + 120);
  }
  function flipRealistic(delta) {
    const L0 = realLayers(); if (!L0 || flipBusy) return false;
    const np = flipState.page + delta * flipPer();
    if (np < 0 || np > flipLastStart()) return false;
    if (typeof L0.fp.animate !== 'function' || !REAL_3D_OK) return false;
    const L = realPrepare(np, delta); if (!L) return false;
    flipBusy = true;
    realAnimate(L, delta, 0, 1, 300, () => {
      flipBusy = false;
      commitPage(np);
      realClear();
    });
    return true;
  }
  function realDragSettle(dir, dx, W, done) {
    const L = realLayers(); if (!L) return;
    const target = flipState.page + dir * flipPer();
    const go = done && target >= 0 && target <= flipLastStart();
    const p0 = Math.max(0, Math.min(1, (-dx * dir) / W));
    if (typeof L.fp.animate !== 'function') {
      realClear(); if (go) commitPage(target); return;
    }
    flipBusy = true;
    realAnimate(L, dir, p0, go ? 1 : 0, go ? 220 : 180, () => {
      flipBusy = false;
      if (go) commitPage(target);
      realClear();
    });
  }
  /* 跟手翻页：手指压住往左/右推，两页跟着走；松手看「推得够远 / 甩得够快」决定翻过去还是弹回。
     这样按住后左右摆动也有连续反馈，而不是甩完才知道翻没翻。 */
  function bindFlipDrag(body) {
    let d = null, raf = 0;
    const clampDx = (dx, W) => Math.max(-W * 0.98, Math.min(W * 0.98, dx));
    const paint = () => {
      raf = 0;
      if (!d || !d.active) return;
      if (d.mode === 'real') {
        const L = realLayers(); if (!L) return;
        realAt(L, d.dir, Math.max(0, Math.min(1, (-d.pend * d.dir) / d.W)));
        return;
      }
      const fp = $('#flipPage'), adj = $('#flipAdj');
      if (fp) fp.style.transform = 'translate3d(' + d.pend + 'px,0,0)';
      if (adj) adj.style.transform = 'translate3d(' + (d.dir * d.W + d.pend) + 'px,0,0)';
    };
    body.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (flipBusy || !flipState.pages.length) return;
      if (d && d.active) { abortDrag(); return; }
      if (d) d = null;
      if (ev.target.closest('button, a, mark.hl-mark')) return;
      if ($('#hlPop') && !$('#hlPop').hidden) return;
      if (window.getSelection && String(window.getSelection()).trim()) return;
      d = { x: ev.clientX, y: ev.clientY, pid: ev.pointerId, dir: 0, W: 0, lock: false, active: false,
        pend: 0, lastX: ev.clientX, lastT: performance.now(), v: 0 };
    });
    body.addEventListener('pointermove', (ev) => {
      if (!d || d.dead || ev.pointerId !== d.pid) return;
      /* 长按选词时手指一动就是拖选择手柄，别抢过来当翻页 */
      if (window.getSelection && String(window.getSelection()).trim()) { d.dead = true; return; }
      const dy = ev.clientY - d.y;
      if (!d.lock) {
        const dx0 = ev.clientX - d.x;
        if (Math.abs(dx0) < 8 && Math.abs(dy) < 8) return;
        /* 竖着划就当没这回事，交回给原来的点击/选择逻辑 */
        if (Math.abs(dx0) <= Math.abs(dy) * 1.1) { d.dead = true; return; }
        const dir = dx0 < 0 ? 1 : -1;
        const fp = $('#flipPage'), adj = $('#flipAdj');
        const np = flipState.page + dir;
        /* 到头了：这次不跟手，但留着 d 好把松手那下 click 压掉 */
        if (!fp || !adj || np < 0 || np >= flipState.pages.length) { d.dead = true; return; }
        d.W = fp.clientWidth || 1;
        d.mode = animMode() === 'realistic' && REAL_3D_OK && typeof fp.animate === 'function' ? 'real' : 'slide';
        if (d.mode === 'real') realPrepare(np, dir);
        else ensureAdj(np, dir, d.W);
        d.dir = dir; d.lock = true; d.active = true;
        ui.flipSwiped = true;
        body.classList.add('flip-dragging');
        try { body.setPointerCapture(ev.pointerId); } catch (_) {}
      }
      /* 拖回起点再往另一边摆：把对侧那页换过来，两个方向都能跟手 */
      const want = ev.clientX < d.x ? 1 : -1;
      const npWant = flipState.page + want * flipPer();
      if (want !== d.dir && Math.abs(ev.clientX - d.x) > 20 && npWant >= 0 && npWant <= flipLastStart()) {
        d.dir = want;
        if (d.mode === 'real') realPrepare(npWant, want);
        else ensureAdj(npWant, want, d.W);
      }
      const now = performance.now(), dt = now - d.lastT;
      if (dt > 0) d.v = (ev.clientX - d.lastX) / dt;
      d.lastX = ev.clientX; d.lastT = now;
      d.pend = clampDx(ev.clientX - d.x, d.W);
      if (!raf) raf = requestAnimationFrame(paint); /* 一帧只挪一次 */
      if (ev.cancelable) ev.preventDefault();
    }, { passive: false });
    /* 第二根手指按下来（或驱动重复派发 pointerdown）时，前一次跟手必须先安全收尾：
       直接覆盖 d 会让铺好的邻页图层永远留着，flipSwiped 也没人复位，下一次点按
       会被当成「松手那下 click」吞掉。只清理、不提交页码。 */
    const abortDrag = () => {
      const cur = d; d = null;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      body.classList.remove('flip-dragging');
      if (!cur || !cur.active) return;
      if (cur.mode === 'real') realClear(); else clearAdj();
      const fp = $('#flipPage'); if (fp) fp.style.transform = '';
      ui.flipSwiped = true;
      setTimeout(() => { ui.flipSwiped = false; }, 350);
    };
    const end = (ev) => {
      if (!d) return;
      const cur = d; d = null;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      body.classList.remove('flip-dragging');
      const cancelled = ev.type === 'pointercancel';
      const raw = cancelled ? cur.lastX : ev.clientX;
      /* 手指确实挪过位置：松手那一下的 click 不能再翻一页 / 折叠工具栏，
         否则「想往前拖但已在第一页」会反手翻到下一页 */
      if (Math.abs(raw - cur.x) > 8) {
        ui.flipSwiped = true;
        setTimeout(() => { ui.flipSwiped = false; }, 350);
      }
      if (!cur.active) return;
      const dx = clampDx(raw - cur.x, cur.W);
      const far = Math.abs(dx) > Math.min(cur.W * 0.26, 96);
      const flick = Math.abs(cur.v) > 0.32 && Math.sign(cur.v) === Math.sign(dx);
      /* dx 必须落在目标页那一侧（dir=1 时是负数），往回拖不管拖多远都是弹回。
         pointercancel 是系统掐断手势（来电 / 切后台 / 系统返回手势），不是用户
         松手：只能弹回，绝不能按最后位移判定成甩页并写进度。 */
      const toward = dx * -cur.dir > 0;
      flipDragSettle(cur.dir, dx, cur.W, !cancelled && toward && Math.abs(dx) > 14 && (far || flick));
      setTimeout(() => { ui.flipSwiped = false; }, 350);
    };
    body.addEventListener('pointerup', end);
    body.addEventListener('pointercancel', end);
  }
  /* 松手后的收尾：翻过去或弹回来，200ms 左右，不拖沓 */
  function flipDragSettle(dir, dx, W, done) {
    if (animMode() === 'realistic' && REAL_3D_OK) return realDragSettle(dir, dx, W, done);
    const fp = $('#flipPage'), adj = $('#flipAdj');
    if (!fp || !adj) return;
    const target = flipState.page + dir * flipPer();
    const go = done && target >= 0 && target <= flipLastStart();
    /* 老 WebView：没有动画就直接落位，至少行为是对的 */
    if (typeof fp.animate !== 'function') {
      fp.style.transform = '';
      clearAdj();
      if (go) commitPage(target);
      return;
    }
    const to = done ? -dir * W : 0;
    const dur = done ? 200 : 170;
    const a1 = fp.animate(
      [{ transform: 'translate3d(' + dx + 'px,0,0)' }, { transform: 'translate3d(' + to + 'px,0,0)' }],
      { duration: dur, easing: FLIP_EASE, fill: 'both' });
    const a2 = adj.animate(
      [{ transform: 'translate3d(' + (dir * W + dx) + 'px,0,0)' }, { transform: 'translate3d(' + (dir * W + to) + 'px,0,0)' }],
      { duration: dur, easing: FLIP_EASE, fill: 'both' });
    flipBusy = true;
    const finish = () => {
      if (!flipBusy) return;
      flipBusy = false;
      if (go) commitPage(target);
      fp.style.transform = '';
      clearAdj();
      a1.cancel(); a2.cancel();
    };
    a2.onfinish = finish;
    setTimeout(() => { if (flipBusy) finish(); }, dur + 140);
  }
  /* ---------- 阅读进度条：全书比例、可拖动、跨章跳转 ---------- */
  function clamp01(x) { return Math.max(0, Math.min(1, x)); }
  function readerOverall() {
    const id = readerRoot.dataset.currentBook; if (!id) return 0;
    const b = getBook(id); if (!b) return 0;
    const total = Math.max(1, chapterList(b).length);
    const ch = Math.max(1, Number(readerRoot.dataset.currentCh) || 1);
    let inner = 0;
    if (state.settings.pageMode === 'flip' && flipState.id === id && flipState.ch === ch && flipState.pages.length > 1)
      inner = flipState.page / Math.max(1, flipLastStart());
    else inner = (state.progress[id] || {}).pct || 0;
    return clamp01((ch - 1 + clamp01(inner)) / total);
  }
  function ratioToChapter(ratio, total) {
    const pos = clamp01(ratio) * total;
    const ch = Math.min(total, Math.floor(pos) + 1);
    let inner = pos - (ch - 1);
    if (ratio >= 1) inner = 1;
    return { ch, inner: clamp01(inner) };
  }
  function syncReaderMenu() {
    const id = readerRoot.dataset.currentBook; if (!id) return;
    const inShelf = state.shelf.includes(id);
    const sb = $('#shelfBtn');
    if (sb && sb.dataset.on !== String(inShelf)) {
      sb.dataset.on = String(inShelf);
      sb.classList.toggle('is-on', inShelf);
      sb.innerHTML = icon(inShelf ? 'check' : 'plus') + `<span>${inShelf ? '已在藏卷' : '收入藏卷'}</span>`;
    }
    const night = state.settings.paper === 'night';
    const tb = $('#themeBtn');
    if (tb && tb.dataset.on !== String(night)) {
      tb.dataset.on = String(night);
      tb.innerHTML = icon(night ? 'sun' : 'moon') + `<span>${night ? '日间' : '夜间'}</span>`;
    }
    const ap = $('#autoPageBtn');
    if (ap && ap.dataset.on !== String(!!ui.autoPage)) {
      ap.dataset.on = String(!!ui.autoPage);
      ap.classList.toggle('is-on', !!ui.autoPage);
      ap.innerHTML = icon(ui.autoPage ? 'pause' : 'play')
        + `<span>${ui.autoPage ? '停止翻页' : '自动翻页'}</span>`;
    }
  }
  function updateReaderSeek() {
    const id = readerRoot.dataset.currentBook; if (!id) return;
    const b = getBook(id); if (!b) return;
    const total = chapterList(b).length;
    const ch = Math.max(1, Number(readerRoot.dataset.currentCh) || 1);
    const pct = readerOverall();
    const bar = $('#rbBar'), thumb = $('#rbThumb'), label = $('#rbLabel'), track = $('#rbTrack');
    if (bar) bar.style.width = (pct * 100) + '%';
    if (thumb) thumb.style.left = (pct * 100) + '%';
    if (track) track.setAttribute('aria-valuenow', Math.round(pct * 100));
    if (label) label.innerHTML = `第 ${ch} / ${total} 章 · ${esc((chapterList(b)[ch - 1] || {}).title || '')} <b>${Math.round(pct * 100)}%</b>`;
    syncReaderMenu();
  }
  function previewSeek(ratio) {
    const b = getBook(readerRoot.dataset.currentBook); if (!b) return;
    const total = chapterList(b).length;
    const { ch } = ratioToChapter(ratio, total);
    const bar = $('#rbBar'), thumb = $('#rbThumb'), bubble = $('#rbBubble'), label = $('#rbLabel');
    if (bar) bar.style.width = (ratio * 100) + '%';
    if (thumb) thumb.style.left = (ratio * 100) + '%';
    if (bubble) {
      bubble.textContent = `第 ${ch} 章 · ${Math.round(ratio * 100)}%`;
      bubble.style.left = (ratio * 100) + '%';
      bubble.hidden = false;
    }
    if (label) label.innerHTML = `松手跳至 · 第 ${ch} / ${total} 章 <b>${Math.round(ratio * 100)}%</b>`;
  }
  function seekToRatio(ratio) {
    const id = readerRoot.dataset.currentBook; if (!id) return;
    const b = getBook(id); if (!b) return;
    const total = chapterList(b).length;
    const { ch, inner } = ratioToChapter(ratio, total);
    const cur = Math.max(1, Number(readerRoot.dataset.currentCh) || 1);
    if (ch !== cur) { switchChapter(id, ch, inner); return; }
    if (readerFlipMode() && flipState.pages.length) {
      flipState.page = Math.min(flipState.pages.length - 1, Math.round(inner * (flipState.pages.length - 1)));
      renderFlipPage('next');
    } else {
      const bd = $('#readerBody');
      if (bd) bd.scrollTop = inner * (bd.scrollHeight - bd.clientHeight);
    }
    updateReaderSeek();
  }
  let seekDrag = null;
  document.addEventListener('pointerdown', (e) => {
    const track = e.target.closest && e.target.closest('#rbTrack');
    if (!track || e.button > 0) return;
    e.preventDefault();
    const rect = track.getBoundingClientRect();
    seekDrag = { rect, ratio: clamp01((e.clientX - rect.left) / rect.width) };
    ui.seekDragAt = Date.now();
    track.classList.add('dragging');
    try { track.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    previewSeek(seekDrag.ratio);
  });
  document.addEventListener('pointermove', (e) => {
    if (!seekDrag) return;
    seekDrag.ratio = clamp01((e.clientX - seekDrag.rect.left) / seekDrag.rect.width);
    previewSeek(seekDrag.ratio);
  });
  function finishSeek(cancel) {
    if (!seekDrag) return;
    const d = seekDrag; seekDrag = null;
    ui.seekDragAt = Date.now();
    const track = $('#rbTrack');
    if (track) track.classList.remove('dragging');
    const bubble = $('#rbBubble'); if (bubble) bubble.hidden = true;
    if (cancel) updateReaderSeek();
    else { seekToRatio(d.ratio); setTimeout(updateReaderSeek, 80); }
  }
  document.addEventListener('pointerup', () => finishSeek(false));
  document.addEventListener('pointercancel', () => finishSeek(true));
  document.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.id === 'rbTrack' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); e.stopImmediatePropagation();
      seekToRatio(clamp01(readerOverall() + (e.key === 'ArrowRight' ? 0.02 : -0.02)));
    }
    /* 听卷进度条：Tab 能停到它上面，方向键就该能调，不然它只是一块看得见摸不着的色条 */
    if (document.activeElement && document.activeElement.id === 'lpTrack' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); e.stopImmediatePropagation();
      const cur = listen.text ? listen.charIndex / listen.text.length : 0;
      listenSeekRatio(cur + (e.key === 'ArrowRight' ? 0.02 : -0.02));
    }
  });

  /* ---------- 卷签 ---------- */
  function bookmarkList(id) { return state.bookmarks[id] || []; }

  /* ---------- 划线 / 批注 ---------- */
  function annotationList(id) { return state.annotations[id] || []; }
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  const HL_COLORS = ['red', 'jade', 'gold'];
  /* 渲染整章前先按「章:段」把全书划线建成一张表。
     原来每段都 filter 一遍全书笔记（几百段 × 几百条 = 十几万次比较），
     现在建表 O(M)、每段查表 O(1)。表只在单次渲染内使用，不必操心失效。 */
  function buildHlIndex(bid) {
    const idx = new Map();
    annotationList(bid).forEach((a) => {
      if (!a.text) return;
      const q = esc(String(a.text).trim());
      if (!q) return;
      const k = a.ch + ':' + a.pi;
      let m = idx.get(k);
      if (!m) { m = new Map(); idx.set(k, m); }
      if (!m.has(q)) m.set(q, HL_COLORS.includes(a.color) ? a.color : 'red');
    });
    return idx;
  }
  /* 把本章本段的所有划线一次性套 <mark>：先 esc 再单次正则替换，
     既防 XSS，又避免多条重叠划线把已插入的标签二次拆坏。
     第 5 个参数是可选的预建索引；不传时退回只扫本段的局部构建（单段刷新用）。 */
  function highlightHtml(raw, bid, ch, pi, hidx) {
    const out = esc(raw);
    let map = hidx ? hidx.get(ch + ':' + pi) : null;
    if (!map) {
      map = new Map();
      annotationList(bid).filter((a) => a.ch === ch && a.pi === pi && a.text).forEach((a) => {
        const q = esc(String(a.text).trim());
        if (q && !map.has(q)) map.set(q, HL_COLORS.includes(a.color) ? a.color : 'red');
      });
    }
    if (!map.size) return out;
    const qs = Array.from(map.keys()).sort((x, y) => y.length - x.length);
    const re = new RegExp('(' + qs.map(escRe).join('|') + ')', 'g');
    return out.replace(re, (m) => '<mark class="hl-mark hl-' + (map.get(m) || 'red') + '">' + m + '</mark>');
  }
  /* 正文里的 [n] → 可点的注号。只认注文表里真有的编号；先按标签切开再替换，
     免得改到 <mark class="hl-red"> 这类属性值里的方括号。 */
  function noteRefsHtml(html, map) {
    if (!html || !map) return html;
    return String(html).split(/(<[^>]*>)/).map((seg) => {
      if (!seg || seg.charAt(0) === '<') return seg;
      return seg.replace(/\[(\d{1,3})\]/g, (m, d) => {
        const n = Number(d);
        if (!Object.prototype.hasOwnProperty.call(map, n)) return m;
        return '<button type="button" class="fn-ref" data-action="fn-open" data-n="' + n
          + '" aria-label="注 ' + n + '" aria-expanded="false" title="就地看注 ' + n + '">' + n + '</button>';
      });
    }).join('');
  }
  /* ---------- 就地看注 ----------
     注文本来就是一章末尾的几行小字，为看一条注翻到章末再翻回来太折腾。
     点正文里的注号，在它旁边浮一张小卡：同章的上一条 / 下一条随手切换，
     要看全貌再去「看本章全部注释」的整块面板。窄屏退化成底部卡片，够得着大指头。 */
  let fnPop = null;   /* {n, map, keys, anchor} */
  /* 切注时若目标注号在视口外，程序要滚一下；那一次 scroll 不该算「用户滚了」。
     用一次性计数而不是时间窗：时间窗会把紧接着的真滚动也吞掉。 */
  let fnScrollSkip = 0, fnScrollSkipTimer = 0;
  function armScrollSkip() {
    fnScrollSkip = 1;
    clearTimeout(fnScrollSkipTimer);
    /* 兜底：元素已在视口内时 scrollIntoView 不出事件，这次配额过一会儿自动作废 */
    fnScrollSkipTimer = setTimeout(() => { fnScrollSkip = 0; }, 320);
  }
  function ensureFnPop() {
    let el = $('#fnPop');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'fnPop';
    el.className = 'fn-pop';
    el.hidden = true;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '注释');
    document.body.appendChild(el);
    return el;
  }
  function placeFnPop() {
    const el = $('#fnPop');
    if (!el || el.hidden || !fnPop || !fnPop.anchor) return;
    const w = window.innerWidth;
    /* 窄屏从底部推上来：贴着正文那一小格，字号小、又被手指挡着，不如直接给张卡 */
    if (w <= 560) { el.classList.add('as-sheet'); el.style.left = ''; el.style.top = ''; return; }
    el.classList.remove('as-sheet');
    const sw = Math.min(360, w - 24);
    el.style.width = sw + 'px';
    const r = fnPop.anchor.getBoundingClientRect();
    const h = el.offsetHeight;
    const vh = window.innerHeight;
    const left = Math.max(12, Math.min(w - sw - 12, r.left + r.width / 2 - sw / 2));
    let top = r.bottom + 10;
    if (top + h > vh - 12) top = Math.max(12, r.top - h - 10);
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
  }
  function paintFnPop() {
    const el = ensureFnPop();
    if (!fnPop) return;
    /* 浮窗挂在 body 上，读不到 .reader 里的纸张变量，把 paper 抄一份过去配色 */
    el.dataset.paper = state.settings.paper || 'xuan';
    const st = fnPop, i = st.keys.indexOf(st.n), many = st.keys.length > 1;
    el.innerHTML = '<div class="fnp-head"><span class="fnp-no">注 ' + st.n + '</span>'
      + (many ? '<span class="fnp-sep" aria-hidden="true">·</span><span class="fnp-count">'
        + (i + 1) + ' / ' + st.keys.length + '</span>' : '')
      + '<span class="fnp-acts">'
      + (many ? '<button type="button" class="fnp-btn" data-action="fn-step" data-val="-1"'
        + (i <= 0 ? ' disabled' : '') + ' aria-label="上一条注释">‹</button>'
        + '<button type="button" class="fnp-btn" data-action="fn-step" data-val="1"'
        + (i >= st.keys.length - 1 ? ' disabled' : '') + ' aria-label="下一条注释">›</button>' : '')
      + '<button type="button" class="fnp-btn" data-action="fn-close" aria-label="关闭注释">' + icon('close', 'ic-sm') + '</button>'
      + '</span></div>'
      + '<p class="fnp-text">' + esc(st.map[st.n]) + '</p>'
      + '<button type="button" class="fnp-more" data-action="fn-all">看本章全部注释</button>';
    el.hidden = false;
    placeFnPop();
  }
  function openFnPop(anchor) {
    const b = getBook(readerRoot.dataset.currentBook); if (!b) return;
    const ch = Number(readerRoot.dataset.currentCh) || 1;
    const map = noteIndex(b, ch - 1);
    const n = Number(anchor.dataset.n);
    if (!map[n]) return;
    if (fnPop && fnPop.anchor && fnPop.anchor !== anchor) fnPop.anchor.setAttribute('aria-expanded', 'false');
    fnPop = { n, map, keys: Object.keys(map).map(Number).sort((x, y) => x - y), anchor };
    anchor.setAttribute('aria-expanded', 'true');
    paintFnPop();
  }
  function stepFnPop(d) {
    if (!fnPop) return;
    const n = fnPop.keys[fnPop.keys.indexOf(fnPop.n) + d];
    if (!n) return;
    /* 正文里有对应注号就把锚点挪过去，浮窗跟着走；没有（注文多于正文标记）就留在原处 */
    const next = $$('#readerPaper .fn-ref, #flipPage .fn-ref').filter((el) => Number(el.dataset.n) === n)[0];
    if (next && next !== fnPop.anchor) {
      fnPop.anchor.setAttribute('aria-expanded', 'false');
      next.setAttribute('aria-expanded', 'true');
      fnPop.anchor = next;
      const nr = next.getBoundingClientRect();
      /* 已经在眼前就别滚了：白滚一下会顺手把自己这条 scroll 监听点着 */
      if (nr.top < 0 || nr.bottom > window.innerHeight) {
        armScrollSkip();
        next.scrollIntoView({ block: 'nearest' });
      }
    }
    fnPop.n = n;
    paintFnPop();
  }
  function closeFnPop(refocus) {
    const el = $('#fnPop');
    const was = !!(el && !el.hidden);
    const anchor = fnPop && fnPop.anchor;
    if (el) { el.hidden = true; el.innerHTML = ''; }
    if (anchor) {
      anchor.setAttribute('aria-expanded', 'false');
      /* 键盘关掉浮窗后焦点要回到那个注号上，否则落回 body，接着 Tab 得从头走 */
      if (was && refocus) anchor.focus();
    }
    fnPop = null;
    return was;
  }
  /* 只重刷受影响的那一段（或翻页拆出来的几块），不整页重渲染，滚动位置不丢 */
  function refreshHlParas(bid, ch, pi) {
    /* 重刷走的是纯文本，注号按钮会被抹掉，得照着注文表再套一次。
       取文本前先把注号还原成 [n]：按钮的 textContent 只剩一个数字，
       直接拿来重刷会把方括号吃掉，第二次刷新就再也对不上注了。 */
    const nidx = noteIndex(getBook(bid), ch - 1);
    $$('#readerPaper p[data-pi="' + pi + '"], #flipPage p[data-fi="' + (pi + 2) + '"]').forEach((el) => {
      const clone = el.cloneNode(true);
      $$('.fn-ref', clone).forEach((b) => {
        b.parentNode.replaceChild(document.createTextNode('[' + b.dataset.n + ']'), b);
      });
      el.innerHTML = noteRefsHtml(highlightHtml(clone.textContent, bid, ch, pi), nidx);
    });
  }
  const NOTE_COLORS = { red: '朱砂', jade: '青竹', gold: '泥金' };
  /* 笔记总览的筛选同样走 DOM hidden，不重渲染，输入焦点和滚动都在 */
  function applyNoteFilter() {
    const q = (ui.noteSearch || '').toLowerCase();
    const bk = ui.noteBook || '';
    const col = ui.noteColor || '';
    let shown = 0;
    $$('[data-note-item]').forEach((el) => {
      const hit = (!q || (el.dataset.noteSearch || '').includes(q)) && (!bk || el.dataset.noteBook === bk)
        && (!col || (el.dataset.noteColor || 'red') === col);
      el.hidden = !hit;
      if (hit) shown += 1;
    });
    /* 笔记列表按批渲染，命中可能落在还没渲染的后面几百条里。当前批次一条都没中
       时去全量找一遍；真有命中就把 limit 放到覆盖它，重渲染后本函数会再跑一次，
       那时 shown>0 便不再扩张，不会递归。 */
    if (!shown && (q || bk || col)) {
      let total = 0, hitTotal = 0;
      Object.keys(state.annotations || {}).forEach((bid) => {
        (state.annotations[bid] || []).forEach((a) => {
          total += 1;
          if ((bk && bid !== bk) || (col && (a.color || 'red') !== col)) return;
          const bt = (getBook(bid) || {}).title || '已删除的卷';
          const hay = (bt + ' ' + a.text + ' ' + (a.note || '') + ' 第' + a.ch + '章').toLowerCase();
          if (!q || hay.includes(q)) hitTotal += 1;
        });
      });
      if (hitTotal && ui.noteLimit < total) {
        ui.noteLimit = total;
        const pos = ($('#noteSearch') || {}).selectionStart;
        rerender();
        const inp = $('#noteSearch');
        if (inp) { inp.focus({ preventScroll: true }); if (pos != null) inp.setSelectionRange(pos, pos); }
        return;
      }
    }
    const nm = $('#noteNoMatch'); if (nm) nm.hidden = shown > 0;
    const clr = $('.shelf-search-clear'); if (clr) clr.hidden = !ui.noteSearch;
    if (ui.noteMulti) {
      /* 筛掉的条目要从勾选集合里去掉：否则「已选 N 条」包含看不见的笔记，
         点删除会把它们一起删掉，属于静默数据丢失。 */
      const visible = new Set();
      $$('[data-note-item]').forEach((el) => { if (!el.hidden) visible.add(el.dataset.noteKey); });
      ui.notePicked.forEach((k) => { if (!visible.has(k)) ui.notePicked.delete(k); });
      syncNotePickBar();
    }
  }
  /* 批量整理：勾选状态直接改 DOM，不整页重渲染，输入框焦点和滚动位置都不动 */
  function noteKeyOf(bid, idx) { return bid + ':' + idx; }
  function splitNoteKey(k) {
    const p = k.lastIndexOf(':');
    return [k.slice(0, p), Number(k.slice(p + 1))];
  }
  function syncNotePickBar() {
    const c = $('#notePickCount'); if (c) c.textContent = '已选 ' + ui.notePicked.size + ' 条';
    const all = $('#notePickAll');
    if (all) {
      const vis = $$('[data-note-item]').filter((el) => !el.hidden);
      all.textContent = vis.length && vis.every((el) => ui.notePicked.has(el.dataset.noteKey)) ? '取消全选' : '全选';
    }
  }
  function paintNotePick(el) {
    const on = ui.notePicked.has(el.dataset.noteKey);
    el.classList.toggle('picked', on);
    const box = el.querySelector('.note-pick');
    if (box) { box.classList.toggle('on', on); box.innerHTML = on ? icon('check', 'ic-sm') : ''; }
    return on;
  }
  function toggleNotePick(el) {
    const k = el.dataset.noteKey;
    if (ui.notePicked.has(k)) ui.notePicked.delete(k); else ui.notePicked.add(k);
    paintNotePick(el);
    syncNotePickBar();
  }
  function applyNoteBulkColor(col) {
    if (!ui.notePicked.size) { toast('先勾选要改色的笔记'); return; }
    const touched = [];
    ui.notePicked.forEach((k) => {
      const [bid, idx] = splitNoteKey(k);
      const a = annotationList(bid)[idx];
      if (a) { a.color = col; touched.push({ bid, a }); }
    });
    if (!touched.length) { toast('这些笔记已经不在了'); return; }
    save();
    $$('[data-note-item]').forEach((el) => {
      if (!ui.notePicked.has(el.dataset.noteKey)) return;
      const d = el.querySelector('.ann-dot'); if (d) d.className = 'ann-dot hl-' + col;
      /* applyNoteFilter 读的是 DOM 上的 data-note-color，只改圆点会让刚改完色的
         笔记在新颜色筛选下永远找不到（数据还在，界面里却筛不出来） */
      el.dataset.noteColor = col;
    });
    /* chip 的计数与 disabled 是渲染时算死的，改完色要跟着刷新，
       否则「青竹 0」仍是禁用态，用户连这个筛选都点不进去 */
    const cnt = { red: 0, jade: 0, gold: 0 };
    $$('[data-note-item]').forEach((el) => {
      const c = el.dataset.noteColor || 'red';
      if (c in cnt) cnt[c] += 1;
    });
    $$('.note-color-row .chip[data-val]').forEach((chip) => {
      const k = chip.dataset.val;
      if (!(k in cnt)) return;
      chip.textContent = NOTE_COLORS[k] + ' ' + cnt[k];
      chip.disabled = cnt[k] === 0;
    });
    /* 笔记面板是开在阅读器里的，正文里的划线颜色要同步刷一下 */
    const cur = readerRoot.dataset.currentBook;
    if (cur) touched.filter((t) => t.bid === cur).forEach((t) => refreshHlParas(cur, t.a.ch, t.a.pi));
    /* 正按颜色筛时，改完色这些条目已不属于当前筛选，收起勾选并重筛，避免列表与筛选条件自相矛盾 */
    if (ui.noteColor) { ui.notePicked.clear(); rerender(); }
    toast('已改为' + NOTE_COLORS[col] + ' · ' + touched.length + ' 条');
  }
  async function applyNoteBulkDelete() {
    if (!ui.notePicked.size) { toast('先勾选要删除的笔记'); return; }
    if (!await askDanger(dangerNoteSpec(new Set(ui.notePicked)))) return;
    const byBook = new Map();
    ui.notePicked.forEach((k) => {
      const [bid, idx] = splitNoteKey(k);
      if (!byBook.has(bid)) byBook.set(bid, []);
      byBook.get(bid).push(idx);
    });
    let curTouched = [];
    byBook.forEach((idxs, bid) => {
      const list = annotationList(bid).slice();
      idxs.sort((x, y) => y - x).forEach((i) => { if (list[i]) curTouched.push({ bid, a: list[i] }); list.splice(i, 1); });
      state.annotations[bid] = list;
    });
    save();
    ui.notePicked.clear();
    ui.noteMulti = false;
    const cur = readerRoot.dataset.currentBook;
    if (cur) curTouched.filter((t) => t.bid === cur).forEach((t) => refreshHlParas(cur, t.a.ch, t.a.pi));
    rerender();
    /* 报真正删掉的条数：勾选里若混着已失效的索引，别拿勾选项数虚报 */
    toast('已删除 ' + curTouched.length + ' 条笔记');
  }
  /* 把散在各卷的划线/批注收成一个 TXT，方便留存或搬到别处。
     onlyFiltered：遵守「我的笔记」当前的搜索词 / 按卷 / 按颜色筛选，无筛选时即全量。 */
  function notePassFilter(bid, a) {
    const q = (ui.noteSearch || '').toLowerCase();
    const b = getBook(bid);
    const hay = (((b && b.title) || bid) + ' ' + a.text + ' ' + (a.note || '') + ' 第' + a.ch + '章').toLowerCase();
    return (!q || hay.includes(q))
      && (!ui.noteBook || ui.noteBook === bid)
      && (!ui.noteColor || (a.color || 'red') === ui.noteColor);
  }
  function noteFilterActive() { return !!(ui.noteSearch || ui.noteBook || ui.noteColor); }
  function exportAnnotations(onlyFiltered) {
    const filtering = !!onlyFiltered && noteFilterActive();
    const lines = ['墨卷 · 划线与批注', '导出时间：' + new Date().toLocaleString('zh-CN')];
    if (filtering) {
      const bits = [];
      if (ui.noteSearch) bits.push('搜索「' + ui.noteSearch + '」');
      if (ui.noteBook) bits.push('《' + (((getBook(ui.noteBook) || {}).title) || ui.noteBook) + '》');
      if (ui.noteColor) bits.push(NOTE_COLORS[ui.noteColor] || '朱砂');
      lines.push('筛选条件：' + bits.join(' · '));
    }
    lines.push('');
    let n = 0;
    Object.keys(state.annotations || {}).forEach((bid) => {
      const list = annotationList(bid).filter((a) => (!filtering || notePassFilter(bid, a)));
      if (!list.length) return;
      const b = getBook(bid);
      lines.push('《' + ((b && b.title) || bid) + '》' + (b && b.author ? ' · ' + b.author : ''));
      list.slice().sort((x, y) => x.ch - y.ch || x.pi - y.pi || x.time - y.time).forEach((a) => {
        lines.push('  第 ' + a.ch + ' 章 · 第 ' + (a.pi + 1) + ' 段 · ' + (NOTE_COLORS[a.color || 'red'] || '朱砂'));
        lines.push('  原文：' + a.text);
        if (a.note) lines.push('  批注：' + a.note);
        lines.push('  ' + new Date(a.time).toLocaleDateString('zh-CN'));
        lines.push('');
        n += 1;
      });
      lines.push('');
    });
    if (!n) { toast(filtering ? '当前筛选下没有笔记' : '还没有划线或批注'); return; }
    toast(downloadText('墨卷笔记-' + today() + '.txt', lines.join('\n'))
      ? (filtering ? '已导出筛选结果 ' + n + ' 条' : '已导出 ' + n + ' 条笔记')
      : '导出失败，请检查浏览器下载权限');
  }
  let hlDraft = null;
  function hideHlPop() {
    const p = $('#hlPop'); if (p) p.hidden = true;
    const n = $('#hlNote'); if (n) n.hidden = true;
    hlDraft = null;
  }
  /* 点正文里已有的划线：就地改色、改批注、删除，不必绕去笔记列表 */
  let hlEditTarget = null;
  function hideHlEdit() {
    const p = $('#hlEdit'); if (p) p.hidden = true;
    const n = $('#hlEditNote'); if (n) n.hidden = true;
    hlEditTarget = null;
  }
  function openHlEdit(markEl) {
    const bid = readerRoot.dataset.currentBook; if (!bid || !markEl) return;
    const para = markEl.closest('#readerPaper p[data-pi], #flipPage p[data-fi]');
    if (!para) return;
    const pi = para.dataset.pi != null ? Number(para.dataset.pi) : Number(para.dataset.fi) - 2;
    const ch = Number(readerRoot.dataset.currentCh) || 1;
    const list = annotationList(bid);
    const idx = list.findIndex((a) => a.ch === ch && a.pi === pi && a.text === markEl.textContent);
    if (idx < 0) return;
    const pop = $('#hlEdit'); if (!pop) return;
    hideHlPop();
    hlEditTarget = { bid, ch, pi, idx };
    const col = list[idx].color || 'red';
    $$('#hlEditColors .hl-dot').forEach((b) => b.classList.toggle('active', b.dataset.val === col));
    const ta = $('#hlEditNoteInput'); if (ta) ta.value = list[idx].note || '';
    const n = $('#hlEditNote'); if (n) n.hidden = true;
    const r = markEl.getBoundingClientRect();
    const below = r.bottom + 132 < window.innerHeight;
    pop.dataset.below = below ? '1' : '0';
    pop.hidden = false;
    placePopCenter(pop, r.left + r.width / 2);
    pop.style.top = (below ? r.bottom + 8 : Math.max(10, r.top - 8)) + 'px';
  }
  /* 目标索引可能因为中间删过别的笔记而错位，落笔前先核对一遍 */
  function hlEditMutate(mut) {
    if (!hlEditTarget) return null;
    const t = hlEditTarget;
    const list = annotationList(t.bid);
    const a = list[t.idx];
    if (!a || a.ch !== t.ch || a.pi !== t.pi) { hideHlEdit(); return null; }
    mut(a, list);
    save();
    refreshHlParas(t.bid, a.ch, a.pi);
    return a;
  }
  const hlParaOf = (n) => {
    const el = n && (n.nodeType === 3 ? n.parentElement : n);
    return el && el.closest ? el.closest('#readerPaper p[data-pi], #flipPage p[data-fi]') : null;
  };
  /* 选段弹层是按内容撑宽的，窄屏上比视口还宽：得按它的实际宽度收边。
     原先拿写死的 132 去夹，三个按钮时就有一点点出界，加上「听」之后
     360px 上左边的「划线」被切掉了一截——多一个按钮就夹不住了 */
  function placePopCenter(pop, cx) {
    if (!pop) return;
    const w = pop.offsetWidth || 0;
    const half = Math.min(w, window.innerWidth - 12) / 2 + 6;
    pop.style.left = Math.max(half, Math.min(window.innerWidth - half, cx)) + 'px';
  }
  /* 跨段选择：按段落切开，每段各取一段文字。
     划线是按「章:段:原文」存的，只有逐段对齐才能画出连续的几条高亮。 */
  function splitSelectionByPara(sel) {
    const paper = $('#readerPaper');
    if (!paper || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const out = [];
    Array.from(paper.querySelectorAll('p[data-pi], p[data-fi]')).forEach((el) => {
      if (!range.intersectsNode(el)) return;
      const pi = el.dataset.pi != null ? Number(el.dataset.pi) : Number(el.dataset.fi) - 2;
      if (isNaN(pi) || pi < 0) return;
      const r = document.createRange();
      r.selectNodeContents(el);
      /* 把整段的范围钳到选区里：起点取两者较后的，终点取两者较前的 */
      if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(range.startContainer, range.startOffset);
      if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(range.endContainer, range.endOffset);
      const t = String(r).replace(/\s+/g, ' ').trim();
      if (t) out.push({ pi, text: t });
    });
    return out.length ? out : null;
  }
  function onReaderSelection() {
    if (!readerRoot.dataset.currentBook) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const text = String(sel).trim();
    if (!text) return;
    const para = hlParaOf(sel.anchorNode), endPara = hlParaOf(sel.focusNode);
    if (!para || !endPara) return;
    const piOf = (el) => (el.dataset.pi != null ? Number(el.dataset.pi) : Number(el.dataset.fi) - 2);
    const b = getBook(readerRoot.dataset.currentBook); if (!b) return;
    /* 同一段内的选区直接过；跨段则逐段拆开。
       翻页模式会把长段拆成多块，两块其实还是同一段（pi 相同），照旧当一段处理。 */
    let parts = null;
    if (para !== endPara && piOf(para) !== piOf(endPara)) {
      parts = splitSelectionByPara(sel);
      if (!parts || parts.length < 2) return;
      if (parts.reduce((n, p) => n + p.text.length, 0) > 1200) { toast('选段太长了，分两次划吧'); return; }
    } else if (text.length > 500) return;
    const pi = piOf(para);
    if (isNaN(pi) || pi < 0) return;
    hlDraft = { bid: b.id, ch: Number(readerRoot.dataset.currentCh) || 1, pi, text: parts ? parts[0].text : text, parts };
    hideHlEdit();
    const pop = $('#hlPop'), note = $('#hlNote'); if (!pop) return;
    const saveBtn = pop.querySelector('[data-action="hl-save"]');
    if (saveBtn) saveBtn.textContent = parts ? '划线 · ' + parts.length + ' 段' : '划线';
    const r = sel.getRangeAt(0).getBoundingClientRect();
    const below = r.bottom + 120 < window.innerHeight;
    pop.dataset.below = below ? '1' : '0';
    pop.hidden = false;
    placePopCenter(pop, r.left + r.width / 2);
    pop.style.top = (below ? r.bottom + 8 : Math.max(10, r.top - 8)) + 'px';
    if (note) note.hidden = true;
  }
  function saveHl(note) {
    if (!hlDraft) return;
    const d = hlDraft;
    const list = state.annotations[d.bid] || (state.annotations[d.bid] = []);
    const col = ui.hlColor || 'red';
    /* 跨段时逐段落库；批注只挂第一段，免得同一条想法在笔记列表里出现三次 */
    const items = d.parts && d.parts.length ? d.parts : [{ pi: d.pi, text: d.text }];
    let added = 0;
    items.forEach((it, i) => {
      const nt = i === 0 ? (note || '') : '';
      const dup = list.some((a) => a.ch === d.ch && a.pi === it.pi && a.text === it.text
        && (a.note || '') === nt && (a.color || 'red') === col);
      if (dup) return;
      list.push({ ch: d.ch, pi: it.pi, text: it.text, note: nt, color: col, time: Date.now() });
      added += 1;
    });
    if (added) save();
    items.forEach((it) => refreshHlParas(d.bid, d.ch, it.pi));
    hideHlPop();
    try { window.getSelection().removeAllRanges(); } catch (e) { /* 忽略 */ }
    if (items.length > 1) toast(added ? '已划 ' + items.length + ' 段' : '这几段已经记下了');
    else toast(added ? (note ? '批注已存' : '已划线') : '这条已经记下了');
  }
  function annotationHtml(b) {
    const list = annotationList(b.id);
    if (!list.length) return '<div class="cat-empty">还没有划线或批注<br><small>在正文里选中一段文字，就能划线、写批注</small></div>';
    const items = list.map((a, i) => ({ a, i }))
      .sort((x, y) => x.a.ch - y.a.ch || x.a.pi - y.a.pi || x.a.time - y.a.time);
    return `<div class="catalog-list ann-list">${items.map(({ a, i }) => `
      <li class="ann-item has-acts" data-action="annotation-goto" data-val="${i}">
        <div class="ann-text"><i class="ann-dot hl-${esc(a.color || 'red')}"></i>${esc(a.text.length > 64 ? a.text.slice(0, 64) + '…' : a.text)}</div>
        ${a.note ? `<div class="ann-note">${esc(a.note)}</div>` : ''}
        <div class="ann-meta">第 ${a.ch} 章 · 第 ${a.pi + 1} 段 · ${new Date(a.time).toLocaleDateString('zh-CN')}</div>
        <div class="ann-acts">
          <button class="bm-del" data-action="ann-quote" data-val="${i}" title="做成书摘图">${icon('brush', 'ic-sm')}</button>
          <button class="bm-del" data-action="annotation-del" data-val="${i}" title="删除">${icon('trash', 'ic-sm')}</button>
        </div>
      </li>`).join('')}</div>`;
  }
  /* ---------- 书摘卡：把选中（或划线里）的一段话排成一张图片 ----------
     纯 Canvas 手绘，不引任何图片库：一张 1080 宽的长图，纸色 + 内框 +
     竖引号 + 落款（书名 · 章名）+ 一枚朱印。只是「把已经有的文字重新排一遍」，
     所以断网、离线单文件都能用。 */
  const QUOTE_W = 1080;
  const QUOTE_MAX = 420;   /* 再长就不像书摘、像整章截屏了 */
  /* 按字符折行：中文没有词边界，逐字量宽最稳；句读不另起一行（挤在行尾） */
  function quoteWrap(ctx, text, maxW) {
    const out = [];
    const noStart = '，。、；：！？）」』”’…·%';
    let line = '';
    Array.from(text).forEach((ch) => {
      if (ch === '\n') { out.push(line); line = ''; return; }
      const next = line + ch;
      if (line && ctx.measureText(next).width > maxW) {
        if (noStart.indexOf(ch) >= 0) { out.push(next); line = ''; return; }
        out.push(line); line = ch;
      } else line = next;
    });
    if (line) out.push(line);
    return out;
  }
  function quoteFit(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }
  function paintQuoteCard(canvas) {
    if (!canvas) return;
    const night = ui.quoteTheme === 'night';
    const C = night
      ? { bg: '#191716', ink: '#e9e2d4', sub: '#8c8478', line: 'rgba(233,226,212,.16)', seal: '#b8503f' }
      : { bg: '#f4ecdd', ink: '#2a2622', sub: '#8b8173', line: 'rgba(42,38,34,.14)', seal: '#a8382c' };
    const text = ui.quoteText || '';
    const W = QUOTE_W;
    const serif = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
    /* 先量：字数多了自动缩字号，行高跟着走，宁可字小一点也不要一张巨图 */
    const fs = text.length > 240 ? 34 : (text.length > 120 ? 40 : 44);
    const lh = Math.round(fs * 1.92);
    const padX = 96;
    const maxW = W - padX * 2;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = fs + 'px ' + serif;
    const lines = quoteWrap(probe, text, maxW);
    const textTop = 300;
    const footH = 250;
    const H = Math.max(820, textTop + (lines.length - 1) * lh + 60 + footH);
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    /* 册页边：一道细内框 */
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    /* 引文左侧一道朱砂细线，像册页的界行：比放一个大引号省地方，也不会和首字打架 */
    ctx.globalAlpha = night ? .5 : .32; ctx.fillStyle = C.seal;
    ctx.fillRect(60, textTop - fs * 0.96, 4, (lines.length - 1) * lh + fs * 1.46);
    ctx.globalAlpha = 1;
    /* 正文 */
    ctx.fillStyle = C.ink; ctx.font = fs + 'px ' + serif;
    lines.forEach((ln, i) => ctx.fillText(ln, padX, textTop + i * lh));
    /* 落款：一道短横线 + 朱印 + 书名 / 章名。只靠底下留白会显得头重脚轻，
       短书摘更容易看出问题，所以线固定在版心底部（长文时正好跟着长高）。 */
    const yRule = H - 176;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, yRule); ctx.lineTo(padX + 136, yRule); ctx.stroke();
    const sealX = padX, sealY = yRule + 34, sealS = 88;
    ctx.fillStyle = C.seal; ctx.fillRect(sealX, sealY, sealS, sealS);
    /* 印里的字用纸色：夜墨原来跟纸一样深，压在朱砂上只有 3:1，印心像块空方块 */
    ctx.fillStyle = night ? '#f2ebdd' : '#f6f0e4';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '46px ' + serif;
    ctx.fillText('墨', sealX + sealS / 2, sealY + sealS / 2 + 2);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const tx = sealX + sealS + 34;
    const tw = W - tx - padX;
    ctx.fillStyle = C.ink;
    ctx.font = '36px ' + serif;
    ctx.fillText(quoteFit(ctx, ui.quoteBook || '墨卷', tw), tx, sealY + 38);
    ctx.fillStyle = C.sub;
    ctx.font = '26px ' + serif;
    ctx.fillText(quoteFit(ctx, ui.quoteCh || '', tw), tx, sealY + 78);
  }
  function openQuoteCard(text, bookTitle, chTitle) {
    const t = String(text || '').replace(/\s+\n/g, '\n').trim();
    if (!t) { toast('先选中一段文字'); return; }
    ui.quoteText = t.length > QUOTE_MAX ? t.slice(0, QUOTE_MAX) + '…' : t;
    ui.quoteBook = bookTitle || '墨卷';
    ui.quoteCh = chTitle || '';
    ui.quoteTheme = state.settings.theme === 'night' ? 'night' : 'day';
    let root = $('#quoteCard');
    if (!root) { root = document.createElement('div'); root.id = 'quoteCard'; document.body.appendChild(root); }
    mjExitCancel(root);
    root.innerHTML = `<div class="sh-backdrop" data-action="quote-close"></div>
      <div class="sh-card qc-card" role="dialog" aria-label="书摘卡">
        <div class="sh-head"><b>书 摘</b>
          <button class="icon-btn" data-action="quote-close" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">
          <canvas id="quoteCanvas" class="qc-canvas" role="img"
            aria-label="书摘图预览：${esc(t.slice(0, 24))}"></canvas>
          <div class="qc-acts">
            <button class="btn btn-ghost btn-sm" data-action="quote-theme">换纸色</button>
            <button class="btn btn-primary btn-sm" data-action="quote-save">保存图片</button>
          </div>
          <div class="qc-tip">存成 PNG，可以直接发到聊天里；长按图片也能另存。</div>
        </div>
      </div>`;
    syncModalInert();
    paintQuoteCard($('#quoteCanvas'));
  }
  function closeQuoteCard() {
    const r = $('#quoteCard');
    if (r) mjExitDo(r, 'mj-fade-out', () => r.remove());
  }
  function saveQuoteCard() {
    const cv = $('#quoteCanvas');
    if (!cv || !cv.width) { toast('图片还没画好'); return; }
    /* 按钮写的是「保存图片」就只保存。桌面 Chrome 也有 navigator.share，
       走它反而弹一个系统分享面板，跟按钮的意思对不上，还容易被拦。 */
    const name = ('墨卷书摘-' + (ui.quoteBook || '') + (ui.quoteCh ? '-' + ui.quoteCh : '') + '.png')
      .replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 80);
    const done = (blob) => {
      if (!blob) { toast('生成图片失败'); return; }
      /* 用统一的 downloadBlob(name, blob)：曾经这里另有一份参数相反的副本，
         把整卷导出 EPUB 的下载整个弄坏了，别再复制一份。 */
      if (downloadBlob(name, blob)) toast('书摘图已存下');
      else toast('这个浏览器存不了图片');
    };
    if (cv.toBlob) cv.toBlob(done, 'image/png');
    else toast('这个浏览器存不了图片');
  }

  /* ---------- 书摘集：勾一批划线，合成一张长图 ----------
     单张书摘卡一次只说一段话。攒了半本书的划线，想一起留给谁看，就得
     一条条存、一条条发。这里把勾中的那几条排在同一张纸上：一条一段，各带
     卷名章名，条与条之间只留白和一道短界，像抄在一册纸上的一叠摘记。 */
  const QUOTE_SHEET_MAX = 12;
  const QUOTE_SHEET_TEXT_MAX = 300;   /* 单条引文的上限，再长就成了整章截屏 */
  const ALBUM_PAGE_MAX = 4;           /* 册页一页最多几条：再多字号就得缩，分册也就白分了 */
  /* 长卷与册页共用的纸色：两处若各写一套，换纸色时总有一边不改 */
  function sheetPalette() {
    const night = ui.sheetTheme === 'night';
    return night
      ? { night: true, bg: '#191716', ink: '#e9e2d4', sub: '#8c8478', line: 'rgba(233,226,212,.16)', seal: '#b8503f',
          jade: '#5f9c8c', gold: '#c9a24f' }
      : { night: false, bg: '#f4ecdd', ink: '#2a2622', sub: '#8b8173', line: 'rgba(42,38,34,.14)', seal: '#a8382c',
          jade: '#3e6f63', gold: '#9a7b34' };
  }
  const SHEET_SERIF = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
  /* 勾选顺序是手指点出来的顺序，印在纸上却该按书的顺序读下去：
     卷与卷之间依着书架从上到下，同卷内按章、段排。分册时页的顺序
     也就跟书架上摆的一致，不会因为书名首字的编码大小颠三倒四 */
  function sheetItemsFromKeys(keys) {
    const out = [];
    const shelfAt = {};
    (state.shelf || []).forEach((id, i) => { shelfAt[id] = i; });
    (keys || []).forEach((k) => {
      const [bid, idx] = splitNoteKey(k);
      const a = annotationList(bid)[idx];
      if (!a || !a.text) return;
      const b = getBook(bid);
      out.push({
        text: a.text, note: a.note || '', bid: bid,
        book: (b && b.title) || '墨卷', ch: a.ch || 1, pi: a.pi || 0, time: a.time || 0,
        color: HL_COLORS.indexOf(a.color) >= 0 ? a.color : 'red',
        at: shelfAt[bid] === undefined ? 1e6 : shelfAt[bid]   /* 已从书架删掉的卷排最后 */
      });
    });
    out.sort((x, y) => (x.at - y.at)
      || (x.book === y.book ? 0 : (x.book < y.book ? -1 : 1))
      || x.ch - y.ch || x.pi - y.pi);
    return out;
  }
  function paintQuoteSheet(canvas, items) {
    if (!canvas) return;
    const list = items || [];
    const C = sheetPalette();
    const W = QUOTE_W;
    const serif = SHEET_SERIF;
    const padX = 96;
    const maxW = W - padX * 2;
    const probe = document.createElement('canvas').getContext('2d');
    /* 条数一多就缩字号：十几条都用 44px 的话，一张图长到手机上滚三屏还看不全 */
    const bodyFs = list.length > 6 ? 30 : 34;
    const bodyLh = Math.round(bodyFs * 1.86);
    const noteFs = Math.max(21, bodyFs - 7);
    const noteLh = Math.round(noteFs * 1.72);

    /* 先把每条的排版量出来：画布尺寸一定就改不了，只能一次算准 */
    const blocks = list.map((it) => {
      let t = String(it.text || '').trim();
      if (t.length > QUOTE_SHEET_TEXT_MAX) t = t.slice(0, QUOTE_SHEET_TEXT_MAX) + '…';
      let nt = String(it.note || '').trim();
      if (nt.length > 140) nt = nt.slice(0, 140) + '…';
      probe.font = bodyFs + 'px ' + serif;
      const lines = quoteWrap(probe, t, maxW);
      probe.font = noteFs + 'px ' + serif;
      const noteIndent = noteFs * 1.45;
      const noteLines = nt ? quoteWrap(probe, nt, maxW - noteIndent) : [];
      const h = (lines.length - 1) * bodyLh + bodyFs
        + (noteLines.length ? 22 + (noteLines.length - 1) * noteLh + noteFs : 0)
        + 42;   /* 落款那一行，与正文之间留一口气 */
      return { it, lines, noteLines, noteIndent, h };
    });
    const headTop = 128, headH = 96;
    const gap = 88;   /* 条与条只靠留白分隔：中间那道短横线看着像落款的下划线，反而零碎 */
    const tailH = 236;
    const bodyH = blocks.reduce((acc, b) => acc + b.h, 0) + Math.max(0, blocks.length - 1) * gap;
    const H = Math.max(760, headTop + headH + bodyH + tailH);
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    /* 抬头：左边小字「墨 卷 · 书 摘」，右边一句条数，中间一道细线收住 */
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.fillStyle = C.sub;
    ctx.font = '27px ' + serif;
    ctx.fillText('墨 卷 · 书 摘', padX, headTop);
    ctx.textAlign = 'right';
    ctx.font = '24px ' + serif;
    ctx.fillText('共 ' + list.length + ' 条', W - padX, headTop);
    ctx.textAlign = 'left';
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, headTop + 34); ctx.lineTo(W - padX, headTop + 34); ctx.stroke();

    let y = headTop + headH;
    blocks.forEach((b) => {
      const lineH = (b.lines.length - 1) * bodyLh + bodyFs;
      /* 引文左侧一道朱砂界行，与单张书摘卡同一处笔触 */
      ctx.globalAlpha = C.night ? .5 : .32; ctx.fillStyle = C.seal;
      ctx.fillRect(padX - 36, y + bodyFs * 0.16, 4, lineH * 0.92);
      ctx.globalAlpha = 1;
      ctx.fillStyle = C.ink; ctx.font = bodyFs + 'px ' + serif;
      b.lines.forEach((ln, k) => ctx.fillText(ln, padX, y + k * bodyLh + bodyFs));
      let ny = y + lineH;
      if (b.noteLines.length) {
        ny += 22;
        ctx.fillStyle = C.sub; ctx.font = noteFs + 'px ' + serif;
        ctx.fillText('按', padX, ny + noteFs);
        b.noteLines.forEach((ln, k) => ctx.fillText(ln, padX + b.noteIndent, ny + k * noteLh + noteFs));
      }
      /* 落款：右对齐的一行小字，出处比引文轻一档 */
      ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
      ctx.textAlign = 'right';
      const src = '——《' + (b.it.book || '墨卷') + '》' + (b.it.ch ? '· 第 ' + b.it.ch + ' 章' : '');
      ctx.fillText(quoteFit(ctx, src, maxW), W - padX, y + b.h);
      ctx.textAlign = 'left';
      y += b.h + gap;
    });

    /* 尾：短横线 + 朱印 + 「墨卷」+ 一句条数与日期，跟上头收个口 */
    const ty = y - gap + 46;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, ty); ctx.lineTo(padX + 136, ty); ctx.stroke();
    const sealX = padX, sealY = ty + 34, sealS = 88;
    ctx.fillStyle = C.seal; ctx.fillRect(sealX, sealY, sealS, sealS);
    /* 印里的字用纸色：夜墨原来跟纸一样深，压在朱砂上只有 3:1，印心像块空方块 */
    ctx.fillStyle = C.night ? '#f2ebdd' : '#f6f0e4';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '46px ' + serif;
    ctx.fillText('墨', sealX + sealS / 2, sealY + sealS / 2 + 2);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const tx = sealX + sealS + 34;
    const tw = W - tx - padX;
    ctx.fillStyle = C.ink; ctx.font = '36px ' + serif;
    ctx.fillText('墨 卷', tx, sealY + 38);
    ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
    const d = new Date();
    ctx.fillText(quoteFit(ctx, '共 ' + list.length + ' 条 · '
      + d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日', tw), tx, sealY + 76);
  }
  /* ---------- 书摘册：按卷分册，每卷另起一页 ----------
     长卷把十几条排成一条竖直的长带，条数一多只能缩字号，越缩越像一列清单。
     分册换个排法：同一卷的摘记收在一页上，页眉盖一枚小书封、写上书名，
     翻过去才是下一卷。凑在一起看，就是一册自己抄的手记。 */
  /* 只有一卷时别再报「1 卷」——一个人多半只有一本在读的书，这话是废话 */
  function albumCountText(nGroups, n, byColor) {
    if (nGroups <= 1) return n + ' 条';
    return nGroups + (byColor ? ' 色 ' : ' 卷 ') + n + ' 条';
  }
  /* 依着已排好的书序把条目并成册；同名不同卷（id 不同）不会混在一册里 */
  function sheetBooks(items) {
    const out = [];
    (items || []).forEach((it) => {
      const key = it.bid || it.book || '';
      const last = out[out.length - 1];
      if (last && last.key === key) { last.items.push(it); return; }
      out.push({ key, book: it.book || '墨卷', items: [it] });
    });
    return out;
  }
  /* 记号分册：三色固定次序（朱砂→青竹→泥金），只出现真的用过的颜色。
     组内保持传进来的书序——三色各有各的用途的人，翻册子时心里有三条线。 */
  const SHEET_COLORS = [['red', '朱砂', '朱'], ['jade', '青竹', '青'], ['gold', '泥金', '金']];
  function sheetGroups(items) {
    const list = items || [];
    if (ui.sheetGroup !== 'color') return sheetBooks(list);
    return SHEET_COLORS.map(([k, label, mark]) => ({
      key: k, book: label, mark, color: k,
      items: list.filter((it) => (it.color || 'red') === k)
    })).filter((g) => g.items.length);
  }
  function paintAlbumCover(g, x, y, s, book, C, serif) {
    g.fillStyle = C.night ? '#221f1d' : '#efe6d4';
    g.fillRect(x, y, s, s);
    g.strokeStyle = C.line; g.lineWidth = 2;
    g.strokeRect(x + 1, y + 1, s - 2, s - 2);
    g.strokeRect(x + 9, y + 9, s - 18, s - 18);   /* 内细框：书封上那种双线 */
    const first = String(book || '墨').replace(/[《》〈〉\s]/g, '').slice(0, 1) || '墨';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = C.ink; g.font = Math.round(s * 0.42) + 'px ' + serif;
    g.fillText(first, x + s / 2, y + s * 0.42);
    g.fillStyle = C.seal; g.globalAlpha = C.night ? .78 : .62;
    g.fillRect(x + s / 2 - 13, y + s * 0.74, 26, 3);
    g.globalAlpha = 1;
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  }
  /* 按记号分册时，页眉那枚不画书封，画一枚该色的印——朱砂的句子就盖朱印 */
  function paintAlbumSeal(g, x, y, s, group, C, serif) {
    /* 朱砂在调色板里叫 seal（落款那枚印用的就是它），青竹与泥金同名 */
    const ink = group.color === 'red' ? C.seal : (group.color ? C[group.color] : '');
    if (!ink) { paintAlbumCover(g, x, y, s, group.book, C, serif); return; }
    g.fillStyle = ink;
    g.fillRect(x, y, s, s);
    g.strokeStyle = C.night ? 'rgba(233,226,212,.34)' : 'rgba(248,244,234,.52)';
    g.lineWidth = 2;
    g.strokeRect(x + 8, y + 8, s - 16, s - 16);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = C.night ? '#f2ebdd' : '#f8f4ea';
    g.font = Math.round(s * 0.46) + 'px ' + serif;
    g.fillText(group.mark || String(group.book).slice(0, 1), x + s / 2, y + s * 0.52);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  }
  function paintQuoteAlbum(canvas, items) {
    if (!canvas) return;
    const list = items || [];
    const C = sheetPalette();
    const W = QUOTE_W;
    const serif = SHEET_SERIF;
    const padX = 92;
    const maxW = W - padX * 2;
    const probe = document.createElement('canvas').getContext('2d');
    const headTop = 128, headH = 96;
    const covS = 104;          /* 页眉上的小书封 */
    const pgap = 92;           /* 册与册之间留白，中间点三个点当翻页 */
    const lineGap = 34;
    const tailH = 236;
    const books = sheetGroups(list);
    const byColor = ui.sheetGroup === 'color';
    /* 一页最多 4 条：再多字号就得缩，分册也就白分了。超出的接一页，页眉挂「接上页」 */
    const pages = [];
    books.forEach((bk) => {
      for (let i = 0; i < bk.items.length; i += ALBUM_PAGE_MAX) {
        pages.push({
          book: bk.book, mark: bk.mark, color: bk.color, cont: i > 0,
          items: bk.items.slice(i, i + ALBUM_PAGE_MAX)
        });
      }
    });

    function layout(bodyFs) {
      const bodyLh = Math.round(bodyFs * 1.86);
      const noteFs = Math.max(21, bodyFs - 7);
      const noteLh = Math.round(noteFs * 1.72);
      const pg = pages.map((p) => {
        const blocks = p.items.map((it) => {
          let t = String(it.text || '').trim();
          if (t.length > QUOTE_SHEET_TEXT_MAX) t = t.slice(0, QUOTE_SHEET_TEXT_MAX) + '…';
          let nt = String(it.note || '').trim();
          if (nt.length > 140) nt = nt.slice(0, 140) + '…';
          probe.font = bodyFs + 'px ' + serif;
          const lines = quoteWrap(probe, t, maxW);
          probe.font = noteFs + 'px ' + serif;
          const noteIndent = noteFs * 1.45;
          const noteLines = nt ? quoteWrap(probe, nt, maxW - noteIndent) : [];
          const h = (lines.length - 1) * bodyLh + bodyFs
            + (noteLines.length ? 22 + (noteLines.length - 1) * noteLh + noteFs : 0)
            + 42;
          return { it, lines, noteLines, noteIndent, h };
        });
        const headH2 = covS + 46;
        const bodyH = blocks.reduce((a, b) => a + b.h, 0) + Math.max(0, blocks.length - 1) * lineGap;
        /* color/mark 要带下去：页眉那枚色印就是靠它决定颜色与字，
           这里重建对象时漏了，色印会一声不响退回成书封 */
        return {
          book: p.book, mark: p.mark, color: p.color, cont: p.cont, items: p.items,
          blocks, headH: headH2, bodyH, h: headH2 + bodyH + 30
        };
      });
      const total = pg.reduce((a, b) => a + b.h, 0) + Math.max(0, pg.length - 1) * pgap;
      return { pages: pg, bodyFs, bodyLh, noteFs, noteLh, H: Math.max(760, headTop + headH + total + tailH) };
    }
    let L = layout(34);
    /* 十二册一起排能到两万像素，手机相册都打不开；收一档字号换得开 */
    if (L.H > 15000) L = layout(30);

    const H = L.H;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    /* 抬头比长卷多一个「册」字：底下已经是分册的排法，别还叫长图 */
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.fillStyle = C.sub; ctx.font = '27px ' + serif;
    ctx.fillText('墨 卷 · 书 摘 册', padX, headTop);
    ctx.textAlign = 'right'; ctx.font = '24px ' + serif;
    ctx.fillText('共 ' + albumCountText(books.length, list.length, byColor), W - padX, headTop);
    ctx.textAlign = 'left'; ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, headTop + 34); ctx.lineTo(W - padX, headTop + 34); ctx.stroke();

    let y = headTop + headH;
    L.pages.forEach((pg, pi) => {
      if (pi > 0) {
        ctx.fillStyle = C.sub; ctx.globalAlpha = .42;
        /* 上页底已经留了 30 白，三点别落在缝的正中（那样上头挤、下头空） */
        const cy = y - pgap + 30 + (pgap - 30) / 2;
        [-24, 0, 24].forEach((dx) => {
          ctx.beginPath(); ctx.arc(W / 2 + dx, cy, 5, 0, Math.PI * 2); ctx.fill();
        });
        ctx.globalAlpha = 1;
      }
      /* 页眉：书封 + 书名 + 这一页几条，底下压一道细线 */
      paintAlbumSeal(ctx, padX, y, covS, pg, C, serif);
      ctx.textAlign = 'left';
      ctx.fillStyle = C.ink; ctx.font = '38px ' + serif;
      ctx.fillText(quoteFit(ctx, pg.book, maxW - covS - 34), padX + covS + 34, y + 48);
      ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
      ctx.fillText((pg.cont ? '接上页 · ' : '') + pg.items.length + ' 条', padX + covS + 34, y + 86);
      ctx.strokeStyle = C.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(padX, y + covS + 22); ctx.lineTo(W - padX, y + covS + 22); ctx.stroke();

      /* 引文左边那道竖线跟着这一册的颜色走：青竹册里挂朱线，色就成了空话 */
      const accent = pg.color === 'red' ? C.seal : (pg.color ? C[pg.color] : C.seal);
      let by = y + pg.headH;
      pg.blocks.forEach((b) => {
        const lineH = (b.lines.length - 1) * L.bodyLh + L.bodyFs;
        ctx.globalAlpha = C.night ? .5 : .32; ctx.fillStyle = accent;
        ctx.fillRect(padX - 36, by + L.bodyFs * 0.16, 4, lineH * 0.92);
        ctx.globalAlpha = 1;
        ctx.fillStyle = C.ink; ctx.font = L.bodyFs + 'px ' + serif;
        b.lines.forEach((ln, k) => ctx.fillText(ln, padX, by + k * L.bodyLh + L.bodyFs));
        let ny = by + lineH;
        if (b.noteLines.length) {
          ny += 22;
          ctx.fillStyle = C.sub; ctx.font = L.noteFs + 'px ' + serif;
          ctx.fillText('按', padX, ny + L.noteFs);
          b.noteLines.forEach((ln, k) => ctx.fillText(ln, padX + b.noteIndent, ny + k * L.noteLh + L.noteFs));
        }
        ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
        ctx.textAlign = 'right';
        const src = '——《' + (b.it.book || '墨卷') + '》' + (b.it.ch ? ' · 第 ' + b.it.ch + ' 章' : '');
        ctx.fillText(quoteFit(ctx, src, maxW), W - padX, by + b.h);
        ctx.textAlign = 'left';
        by += b.h + lineGap;
      });
      y += pg.h + pgap;
    });

    const ty = y - pgap + 46;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(padX, ty); ctx.lineTo(padX + 136, ty); ctx.stroke();
    const sealX = padX, sealY = ty + 34, sealS = 88;
    ctx.fillStyle = C.seal; ctx.fillRect(sealX, sealY, sealS, sealS);
    ctx.fillStyle = C.night ? '#f2ebdd' : '#f6f0e4';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '46px ' + serif;
    ctx.fillText('墨', sealX + sealS / 2, sealY + sealS / 2 + 2);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const tx = sealX + sealS + 34;
    ctx.fillStyle = C.ink; ctx.font = '36px ' + serif;
    ctx.fillText('墨 卷', tx, sealY + 38);
    ctx.fillStyle = C.sub; ctx.font = '24px ' + serif;
    const d = new Date();
    ctx.fillText(quoteFit(ctx, albumCountText(books.length, list.length, byColor) + ' · '
      + d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日', W - tx - padX), tx, sealY + 76);
  }
  /* 两种排法共用一个画布：换版式、换纸色都走这里，别各画各的 */
  function paintSheet(canvas, items) {
    if (ui.sheetMode === 'album') paintQuoteAlbum(canvas, items);
    else paintQuoteSheet(canvas, items);
  }
  function syncSheetChrome() {
    const root = $('#quoteSheet');
    if (!root) return;
    const n = (ui.sheetItems || []).length;
    const album = ui.sheetMode === 'album';
    const b = root.querySelector('.sh-head b');
    if (b) b.textContent = album
      ? ('书 摘 册 · ' + albumCountText(sheetGroups(ui.sheetItems).length, n, ui.sheetGroup === 'color'))
      : ('书 摘 集 · ' + n + ' 条');
    const btn = root.querySelector('[data-action="qs-layout"]');
    if (btn) btn.textContent = album ? '排成长卷' : '排成册页';
    /* 「按卷 / 按记号」只在册页里说得通：长卷从头排到尾，没有册可分 */
    const byColor = ui.sheetGroup === 'color';
    const gbtn = root.querySelector('[data-action="qs-group"]');
    if (gbtn) {
      gbtn.hidden = !album;
      gbtn.textContent = byColor ? '按卷分册' : '按记号分册';
    }
    const tip = root.querySelector('.qc-tip');
    if (tip) tip.textContent = album
      ? (byColor
        ? '按记号分册：朱砂、青竹、泥金各成一册，页眉盖一枚同色的印。一页排满四条就接下一页。'
        : '按卷分册：每卷另起一页，页眉上盖一枚小书封，一卷里只收这一卷的摘记。一页排满四条就接下一页。')
      : '一张长图，按书的顺序排，每条都带着卷名章名。存下来直接发出去就行，不用一张张传。';
    /* 「分册另存」只在册页、且真的分了册时才有意义：
       只有一册就没有「这一册」可选，长卷更没有册 */
    const groups = album ? sheetGroups(ui.sheetItems) : [];
    const sbtn = root.querySelector('[data-action="qs-split"]');
    if (sbtn) {
      sbtn.hidden = !album || groups.length < 2;
      sbtn.textContent = '分册另存 ' + groups.length + ' 张';
      sbtn.title = '按现在的分法各存一张，文件名带册名：' + groups.map((g) => g.book).join('、');
      sbtn.setAttribute('aria-label', '分册另有：把 ' + groups.length + ' 册分别存成一张图片');
    }
  }
  function openQuoteSheet(items) {
    const list = (items || []).filter((x) => x && x.text);
    if (!list.length) { toast('先勾选要收进书摘集的笔记'); return; }
    if (list.length > QUOTE_SHEET_MAX) {
      toast('一次最多 ' + QUOTE_SHEET_MAX + ' 条，先少勾几条');
      return;
    }
    ui.sheetItems = list;
    ui.sheetTheme = state.settings.theme === 'night' ? 'night' : 'day';
    let root = $('#quoteSheet');
    if (!root) { root = document.createElement('div'); root.id = 'quoteSheet'; document.body.appendChild(root); }
    mjExitCancel(root);
    root.innerHTML = `<div class="sh-backdrop" data-action="qs-close"></div>
      <div class="sh-card qc-card qs-card" role="dialog" aria-label="书摘集">
        <div class="sh-head"><b>书 摘 集 · ${list.length} 条</b>
          <button class="icon-btn" data-action="qs-close" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <div class="sh-body">
          <canvas id="sheetCanvas" class="qc-canvas qs-canvas" role="img"
            aria-label="书摘集预览：${esc(list.slice(0, 3).map((x) => x.text.slice(0, 10)).join(' / '))} 等 ${list.length} 条"></canvas>
          <div class="qc-acts">
            <button class="btn btn-ghost btn-sm" data-action="qs-layout">排成册页</button>
            <button class="btn btn-ghost btn-sm" data-action="qs-group" hidden>按记号分册</button>
            <button class="btn btn-ghost btn-sm" data-action="qs-split" hidden>分册另存</button>
            <button class="btn btn-ghost btn-sm" data-action="qs-theme">换纸色</button>
            <button class="btn btn-primary btn-sm" data-action="qs-save">保存图片</button>
          </div>
          <div class="qc-tip">一张长图，按书的顺序排，每条都带着卷名章名。存下来直接发出去就行，不用一张张传。</div>
        </div>
      </div>`;
    syncModalInert();
    syncSheetChrome();
    paintSheet($('#sheetCanvas'), ui.sheetItems);
  }
  function closeQuoteSheet() {
    const r = $('#quoteSheet');
    if (r) mjExitDo(r, 'mj-fade-out', () => r.remove());
  }
  function saveQuoteSheet() {
    const cv = $('#sheetCanvas');
    if (!cv || !cv.width) { toast('图片还没画好'); return; }
    const album = ui.sheetMode === 'album';
    const name = ((album ? '墨卷书摘册-' : '墨卷书摘集-') + today() + '.png').replace(/[\\/:*?"<>|\s]+/g, '-');
    const n = (ui.sheetItems || []).length;
    cv.toBlob((blob) => {
      if (!blob) { toast('生成图片失败'); return; }
      if (downloadBlob(name, blob)) toast((album ? '书摘册已存下 · ' : '书摘集已存下 · ') + n + ' 条');
      else toast('这个浏览器存不了图片');
    }, 'image/png');
  }
  /* 分册另存：勾了五卷的摘记排成一册，发出去太重，收的人也不见得只关心这几卷。
     按现在的分册（按卷或按记号）一册一张，文件名带册名——想发哪册发哪册，
     一册里排满四条的接页仍在同一张图里，不会把一卷拆成半张。 */
  function sheetSplitParts(items) {
    return sheetGroups(items || []).map((g) => {
      const cv = document.createElement('canvas');
      paintSheet(cv, g.items);
      return { name: g.book || '墨卷', canvas: cv, n: g.items.length };
    }).filter((p) => p.canvas.width && p.canvas.height);
  }
  function saveQuoteSheetSplit() {
    if (ui.sheetMode !== 'album') { toast('先排成册页，才有册可分'); return; }
    const parts = sheetSplitParts(ui.sheetItems);
    if (parts.length < 2) { toast('只有一册，直接存整张就行'); return; }
    const stamp = today();
    let i = 0, saved = 0;
    const step = () => {
      if (i >= parts.length) {
        toast(saved ? '分册存下 ' + saved + ' 张' : '这个浏览器存不了图片');
        return;
      }
      const p = parts[i++];
      p.canvas.toBlob((blob) => {
        if (blob) {
          const nm = ('墨卷书摘册-' + p.name + '-' + stamp + '.png').replace(/[\\/:*?"<>|\s]+/g, '-');
          if (downloadBlob(nm, blob)) saved += 1;
        }
        /* 连着点太密，有的浏览器只认第一张：一张一张来，中间歇一口气 */
        setTimeout(step, 280);
      }, 'image/png');
    };
    step();
  }

  function bookKey() {
    return {
      id: readerRoot.dataset.currentBook,
      ch: Number(readerRoot.dataset.currentCh) || 1,
      page: readerRoot.dataset.mode === 'flip' ? flipState.page : 0
    };
  }
  /* 章号才是卷签的身份。页码只在翻页模式有意义：滚动模式恒为 0，
     字号或窗口一变又会重排。先按 (章, 页) 精确找，找不到就退回同章，
     否则切一次阅读模式星标就熄灭，再点还会添一条重复的卷签。 */
  function bookmarkIndex(list, k) {
    let i = list.findIndex((m) => m.ch === k.ch && (m.page || 0) === k.page);
    if (i < 0) i = list.findIndex((m) => m.ch === k.ch);
    return i;
  }
  function currentBookmark() {
    const k = bookKey();
    const list = bookmarkList(k.id);
    const i = bookmarkIndex(list, k);
    return i >= 0 ? list[i] : null;
  }
  function syncBookmarkBtn() {
    const el = $('#bmBtn'); if (el) el.classList.toggle('bm-on', !!currentBookmark());
  }
  function toggleBookmark() {
    const k = bookKey(); if (!k.id) return;
    const list = bookmarkList(k.id).slice();
    const idx = bookmarkIndex(list, k);
    if (idx >= 0) { list.splice(idx, 1); toast('已移除卷签'); }
    else {
      const b = getBook(k.id);
      list.unshift({
        ch: k.ch, page: k.page, pct: (state.progress[k.id] || {}).pct || 0,
        title: chapterList(b)[k.ch - 1].title, time: Date.now(), note: ''
      });
      toast('已添加卷签');
    }
    state.bookmarks[k.id] = list; save(); syncBookmarkBtn();
    const drawer = $('#catalogDrawer');
    if (drawer && !drawer.hidden) openPanel(ui.catalogTab);
  }

  /* ---------- 朗读语速：可拖动滑杆 0.5× ~ 3× ---------- */
  const RATE_MIN = 0.5, RATE_MAX = 3;
  function clampRate(v) {
    const n = Number(v);
    return isNaN(n) ? 1 : Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(n * 20) / 20));
  }
  function fmtRate(v) { return String(Math.round(Number(v) * 100) / 100); }
  function ratePct(v) { return ((clampRate(v) - RATE_MIN) / (RATE_MAX - RATE_MIN) * 100).toFixed(2) + '%'; }
  function rateSliderHtml(cur, label, scope) {
    const v = clampRate(cur);
    return `<div class="rate-box" data-rate-box${scope ? ` data-rate-scope="${esc(scope)}"` : ''}>
      <div class="rate-top"><span>${label || '按住圆点拖动'}</span><b class="rate-val">${fmtRate(v)}×</b></div>
      <input class="rate-range" type="range" min="${RATE_MIN}" max="${RATE_MAX}" step="0.05"
        value="${v}" style="--rate-pct:${ratePct(v)}" data-rate-slider aria-label="朗读语速">
      <div class="rate-scale"><span>0.5×</span><span>1×</span><span>2×</span><span>3×</span></div>
      <div class="rate-presets">${[0.75, 1, 1.5, 2, 3].map((r) =>
        `<button class="rate-preset ${Math.abs(v - r) < 0.001 ? 'active' : ''}" data-action="set-rate" data-val="${r}">${r}×</button>`).join('')}</div>
    </div>`;
  }
  function fillRateTrack(inp) { inp.style.setProperty('--rate-pct', ratePct(inp.value)); }
  /* scope 为空 = 全局那套控件；'book' = 听卷面板里这一卷的控件。
     不同 scope 的滑块互不同步，否则在听卷里调本卷会把设置页的全局值一起画走。 */
  function syncRateUI(r, scope) {
    r = clampRate(r);
    const want = scope || '';
    $$('[data-rate-box]').forEach((box) => {
      if ((box.dataset.rateScope || '') !== want) return;
      const inp = box.querySelector('[data-rate-slider]');
      if (inp) { inp.value = r; fillRateTrack(inp); }
      const v = box.querySelector('.rate-val'); if (v) v.textContent = fmtRate(r) + '×';
      box.querySelectorAll('.rate-preset').forEach((b) => b.classList.toggle('active', Math.abs(Number(b.dataset.val) - r) < 0.001));
    });
    const t = $('#ltRate'); if (t) t.textContent = '语速 ' + fmtRate(r) + '×';
  }
  /* 按卷记语速：不同卷念起来手感不一样——文言要慢，白话小说可以快。
     表只存真调过的那几卷，最多 40 卷，别让它在本机慢慢长成一张无用的表。 */
  const RATE_BOOK_MAX = 40;
  function bookRateOf(id) {
    if (!id) return 0;
    const v = Number((state.settings.rateByBook || {})[id]);
    return Number.isFinite(v) && v > 0 ? clampRate(v) : 0;
  }
  function rememberBookRate(id, r) {
    if (!id) return;
    const m = Object.assign({}, state.settings.rateByBook || {});
    m[id] = clampRate(r);
    const keys = Object.keys(m);
    if (keys.length > RATE_BOOK_MAX) keys.slice(0, keys.length - RATE_BOOK_MAX).forEach((k) => delete m[k]);
    state.settings.rateByBook = m;
  }
  /* scoped：听卷面板里调的只记到这一卷，全局默认不动。
     若两处都写，「按卷记语速」调一本就把所有卷都改了，开关等于没有。 */
  /* 语速控件是不是听卷面板里的那一个：只有它才按卷记 */
  function rateScoped(el) {
    const box = el && el.closest && el.closest('[data-rate-box]');
    return !!(box && box.dataset.rateScope === 'book');
  }
  function applyRate(v, scoped) {
    const r = clampRate(v);
    const bid = scoped && listen.active ? listen.bookId : '';
    const toBook = !!(bid && state.settings.ratePerBook);
    if (toBook) rememberBookRate(bid, r);
    else state.settings.rate = r;
    save();
    listen.rate = r;
    /* 改的是全局就两处一起画（听书面板此刻显示的正是这个生效值）；
       改的是本卷就只画面板，全局默认保持原样 */
    if (toBook) syncRateUI(r, 'book');
    else { syncRateUI(r, ''); syncRateUI(r, 'book'); }
    if (listen.active) {
      if (listen.playing) listenSpeak(true);
      listenRenderDynamic();
    }
  }

  /* ---------- 听卷：句子级朗读（走浏览器内置语音） ----------
   * 之前是整章一次性丢给 speechSynthesis：长文本会被 Chromium 静默截断，
   * 暂停要等整段合成完，进度条也只能靠 boundary 估算。
   * 现在按句排队：一句一合成，句间自然衔接，暂停/换语速立刻生效，
   * 顺带能记住「听到第几句」，下次接着听。 */
  let listen = {
    active: false, expanded: true, playing: false,
    bookId: null, ch: 1, paras: [], text: '',
    sents: [], sentIndex: 0,
    charIndex: 0, paraIndex: 0,
    rate: 1, voiceURI: '', voice2URI: '', slot: 'nar', timerMin: 0, timerAt: 0, scope: 'book', fadeOut: false,
    elapsed: 0, startedAt: 0, lastStart: 0, boundaryOK: false,
    remoteOff: false,
    dragging: false,
    prevOverflow: '',
    /* 自愈用：本句开口时刻、最近一次「有动静」的时刻、连续卡住次数 */
    sentAt: 0, lastBeat: 0, stall: 0,
    /* 进 bfcache 前是否在播：重新现身时用它决定要不要自动接着念 */
    pausedByHide: false,
    /* 正在取回下一章：这期间不念、不跟随、不巡检，界面只说「在取」 */
    busy: false,
    /* 连卷刚接过来的一卷：上一卷叫什么、从第几章接、是不是接到了上次听到的地方。
       手动换章、重开听卷就清掉——它只解释「这一卷是怎么来的」 */
    handoff: null,
    /* 这一程连卷走过的卷名，按接过来的先后排；收尾时用来说「连卷念完几卷」。
       只活在这一程里：开卷重新算，停止听书就清空，不写进备份 */
    trail: [],
    /* 与 trail 一一对应的卷 id：记进墨斋以后靠它，点那一行能接着听末卷。
       书重名的时候只能靠 id 认——「庄子」可以是两个版本 */
    trailIds: [],
    /* 这一程念了几章、念了多久：卷数说不清「花了多少工夫」。
       章数是准的（每念完一章加一），秒数是每秒巡检时累加的——估个大概，
       文案里就写「约」，不装作掐着表算过 */
    runCh: 0,
    runSec: 0,
    /* 走到架上最后一卷、停了下来：界面留一行收尾小结，手动换章就收起 */
    trailEnd: false
  };
  /* 朗读范围：本章 = 念完这一章停；本卷 = 接着念下一章；连卷 = 念完这卷按书架顺序接着下一卷。
     旧版本只存 chapter / book，所以 book 的含义没变，只是显示名从「全书」改成了「本卷」。 */
  const SCOPES = ['chapter', 'book', 'series'];
  const SCOPE_NAMES = { chapter: '本章', book: '本卷', series: '连卷' };
  function scopeName(k) { return SCOPE_NAMES[k] || SCOPE_NAMES.book; }
  let ttsGen = 0, listenTimer = null, listenTick = null, keepAudio = null, lastCommit = 0;
  let listenFadeTimer = null;
  let listenReviveTimer = null;
  /* 在线音色：合成的音频、正在播的 <audio>、失败回退标记 */
  let remoteAudio = null, remoteUrl = null, remoteWarned = false;
  const audioCache = new Map();
  const VOICE = () => (window.MJ && window.MJ.voice) || null;
  /* v223：在线音色配置（含 API key）也用 v221/v222 那本读坏账与写回锁 */
  function bindVoiceHost() {
    const v = VOICE();
    if (!v || !v.setHost) return;
    v.setHost({ onBroken: noteBroken, locked: bootKeyLocked, lockWarn: bootLockWarn });
    try { v.getConfig(); } catch (e) { /* 启动主动读一次，好把读坏的音色凑进清单 */ }
  }
  /* v225：维基文库目录缓存也接进同一本读坏账与写回锁 */
  function bindTocHost() {
    const w = window.MJ && window.MJ.wikisource;
    if (!w || !w.setHost) return;
    w.setHost({ onBroken: noteBroken, locked: bootKeyLocked, lockWarn: bootLockWarn });
    try { w.read(); } catch (e) { /* 启动主动读一次，把读坏的目录缓存凑进清单 */ }
  }
  const SILENT_WAV = 'data:audio/wav;base64,UklGRmQGAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YUAGAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA';

  const speechOK = () => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

  /* 系统语音按可用性排序：带 Natural/Neural 的在线音色最好，
     SAPI 那批（Huihui/Kangkang/Yaoyao）是拼接式的，念白话还行、念文言很硬。 */
  function voiceTier(v) {
    const n = (v.name || '').toLowerCase();
    if (/natural|neural|online|premium|enhanced|google|siri/.test(n)) return 0;
    if (/huihui|kangkang|yaoyao|sapi|espeak|compact|pico/.test(n)) return 2;
    /* Windows 上凡是「Microsoft xxx - Language (Country)」又不带 Natural/Online 的，都是老式 SAPI 拼接音
       （David / Mark / Zira / Huihui / Kangkang / Yaoyao 全在此列）。名字里没有 sapi 字样，只能靠这个特征认。 */
    if (/^microsoft/.test(n) && / - /.test(n)) return 2;
    return 1;
  }
  function voiceTag(v) {
    const t = voiceTier(v);
    if (t === 0) return '<small>自然语音</small>';
    if (t === 2) return '<small>机械音</small>';
    return '';
  }
  function listenVoices() {
    if (!speechOK()) return [];
    const all = speechSynthesis.getVoices() || [];
    const zh = all.filter((v) => /zh|cmn|Chinese/i.test(v.lang + ' ' + v.name));
    const list = zh.length ? zh : all;
    return dedupeVoices(list.slice().sort((a, b) => voiceTier(a) - voiceTier(b)));
  }
  /* 面板要「设备里有什么就让人看见什么」：中文音色排前面，其它语言另起一组跟在后面。
     以前只列中文，用户装的粤语/日语/英语音色在面板里根本看不到，像是没有。
     但设备里也塞了不少"看着是多一个、其实是同一个"的条目，一律列出来只是噪音：
       · 中文 SAPI 的 Huihui / Yaoyao / Kangkang 常常是同一个拼接引擎换名字，念出来一模一样；
       · 英语的 David / Mark / Zira 这类机械音对读中文古籍毫无用处。
     所以：同语言 + 同档位只留一个（正在用的那个永远保留），其它语言的机械音整组不收。
     机械音不再按性别区分——SAPI 那几个（Huihui / Yaoyao / Kangkang）本来就是同一个引擎换了三个名字，
     名字里那点性别暗示在设备上并不作数（Kangkang 实际念出来也不是男声），留着只会让人多试一次。 */
  function voiceKey(v) {
    const tier = voiceTier(v);
    return String(v.lang || '').toLowerCase().replace(/_/g, '-') + '|' + tier + '|' + (tier === 2 ? '' : voiceGender(v));
  }
  function dedupeVoices(list) {
    const seen = new Set();
    return list.filter((v) => {
      /* 旁白和对话选中的那两个永远留着，否则同类音色会被去重成只剩一个，
         用户选完对话音色再打开面板，那个音色就「不见了」 */
      if (listen.voiceURI && v.voiceURI === listen.voiceURI) return true;
      if (listen.voice2URI && v.voiceURI === listen.voice2URI) return true;
      const k = voiceKey(v);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  function listenVoiceGroups() {
    if (!speechOK()) return { zh: [], other: [] };
    const all = speechSynthesis.getVoices() || [];
    const zh = [], other = [];
    all.forEach((v) => {
      if (/^(zh|cmn)/i.test(v.lang || '') || /chinese|中文|普通话|國語|国语/i.test(v.name || '')) zh.push(v);
      else other.push(v);
    });
    const byTier = (a, b) => voiceTier(a) - voiceTier(b) || String(a.name).localeCompare(String(b.name));
    return {
      zh: dedupeVoices(zh.sort(byTier)),
      other: dedupeVoices(other.filter((v) => voiceTier(v) !== 2 || v.voiceURI === listen.voiceURI).sort(byTier))
    };
  }
  const TIER_LABEL = ['自然', '通用', '机械'];

  /* 系统音色的名字动辄「Microsoft Huihui - Chinese (Simplified, PRC)」「Google 普通话（中国大陆）」，
     一屏列下来全是型号和地区码，反而看不出最该知道的两件事：男声还是女声、音质什么档。
     所以列表里只显示「女声 · 自然」这样的短标签，语言压成两字，序号用来区分同名音色；
     完整原名保留在 title 里，想核对型号时悬停即可。 */
  const VOICE_FEMALE = /(huihui|yaoyao|xiaoxiao|xiaoyi|xiaochen|xiaohan|xiaomeng|xiaomo|xiaoxuan|xiaorui|xiaoshuang|xiaoyan|xiaoyou|xiaozhen|xiaobei|xiaoni|hiujin|tingting|meijia|sinji|tianran|lili|female|女声|女)/i;
  const VOICE_MALE = /(yunxi|yunyang|yunjian|yunfeng|yunhao|yunjie|yunye|yunze|yunxia|\bmale\b|男声|男)/i;
  function voiceGender(v) {
    const n = String(v.name || '');
    if (VOICE_FEMALE.test(n)) return '女';
    if (VOICE_MALE.test(n)) return '男';
    return '';
  }
  const LANG_SHORT = {
    zh: '中文', yue: '粤语', cmn: '中文', ja: '日语', en: '英语', ko: '韩语',
    fr: '法语', de: '德语', es: '西语', ru: '俄语', it: '意语', pt: '葡语',
    th: '泰语', vi: '越语', ar: '阿语', nl: '荷语', pl: '波语', tr: '土语'
  };
  function voiceLangShort(v) {
    const lang = String(v.lang || '').toLowerCase().replace(/_/g, '-');
    const base = lang.split('-')[0];
    if (base === 'zh') {
      if (/-(hk|mo|yue)/.test(lang) || /cantonese|粤|粵/i.test(v.name || '')) return '粤语';
      if (/-tw/.test(lang)) return '台湾';
      return '中文';
    }
    return LANG_SHORT[base] || (base ? base.toUpperCase() : '未知');
  }
  /* 列表里那一行主文案：性别 + 音质档；性别推不出来就只说档位 */
  function voiceLabel(v) {
    const tier = TIER_LABEL[voiceTier(v)];
    const g = voiceGender(v);
    return g ? g + '声 · ' + tier : tier + '音色';
  }
  /* Chrome 第一次取语音列表常常是空的，等系统把列表吐出来再刷一次面板，别让用户以为没音色 */
  if (speechOK() && typeof speechSynthesis.addEventListener === 'function') {
    speechSynthesis.addEventListener('voiceschanged', () => {
      const p = $('#listenPanel');
      if (p && !p.hidden && p.dataset.kind === 'voice') listenPanel('voice');
    });
  }
  function listenPickVoice() {
    const vs = listenVoices();
    if (!vs.length) return null;
    const saved = vs.find((x) => x.voiceURI === listen.voiceURI);
    if (saved) return saved;
    const best = vs[0];
    if (best) listen.voiceURI = best.voiceURI;
    return best || null;
  }
  /* 分角色朗读：引号里的话换另一个音色念。
     本地看 voice2URI，在线看配置里的 voice2（两边各存各的，切换服务商不会互相覆盖）。
     对话音色丢了（换设备 / 卸载语音包 / 与旁白撞嗓）就退回旁白音色，不至于突然没声。 */
  function listenOnlinePair() {
    const v = VOICE();
    if (!v || !v.voicePair) return null;
    return v.voicePair();
  }
  function listenDialogueOn() {
    if (listenRemoteOn()) {
      const p = listenOnlinePair();
      return !!(p && p.dia && p.dia !== p.main);
    }
    return !!listen.voice2URI;
  }
  /* 在线模式下「这一句该用哪个音色」：对白且配了对话音色才换嗓 */
  function listenRemoteVoiceId(dia) {
    const p = listenOnlinePair();
    if (!p) return '';
    if (dia && p.dia && p.dia !== p.main) return p.dia;
    return p.main;
  }
  function listenVoiceFor(dia) {
    if (!dia || !listen.voice2URI) return listenPickVoice();
    const vs = listenVoices();
    return vs.find((x) => x.voiceURI === listen.voice2URI) || listenPickVoice();
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  }
  /* 切句：先按段落，再按句末标点；超过 90 字的再用逗号收短，
     免得一句话合成十几秒，暂停和跳句都变迟钝。
     顺带标出「这句是不是引号里的话」——分角色朗读靠它换音色。 */
  const SENT_RE_SRC = '[^。！？；!?;…]+[。！？；!?;…」』”’"]*';
  const QUOTE_RE = /「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|‘[^’]*’/g;
  function listenSplit(parts) {
    const sents = [];
    let offset = 0;
    /* 一段文字按句末标点断句，dia 标记整段断出来的句子是不是对白 */
    const pushSeg = (text, base, pi, dia) => {
      const re = new RegExp(SENT_RE_SRC, 'g');
      let m;
      while ((m = re.exec(text)) !== null) {
        const seg = m[0];
        if (!seg.trim()) continue;
        const at = base + m.index;
        if (seg.length > 90) {
          let cursor = 0;
          /* 不用后顾断言：旧 Safari / 老 WebView 解析整段脚本时会直接抛 SyntaxError */
          (seg.match(/[^，、：,:]*[，、：,:]|[^，、：,:]+/g) || []).forEach((piece) => {
            if (!piece) return;
            sents.push({ t: piece, start: at + cursor, para: pi, dia });
            cursor += piece.length;
          });
        } else {
          sents.push({ t: seg, start: at, para: pi, dia });
        }
      }
    };
    parts.forEach((p, pi) => {
      /* 只认成对的引号；落单的引号当普通文字，免得后半段全被当成对白 */
      const re = new RegExp(QUOTE_RE.source, 'g');
      let last = 0, m;
      while ((m = re.exec(p)) !== null) {
        if (m.index > last) pushSeg(p.slice(last, m.index), offset + last, pi, false);
        const raw = m[0];
        const lead = raw.length - raw.replace(/^[「『“‘"]/, '').length;
        const tail = raw.length - raw.replace(/[」』”’"]$/, '').length;
        const inner = raw.slice(lead, raw.length - tail);
        /* 引号本身不念出来，只念里面的字 */
        if (inner.trim()) pushSeg(inner, offset + m.index + lead, pi, true);
        last = m.index + raw.length;
      }
      if (last < p.length) pushSeg(p.slice(last), offset + last, pi, false);
      offset += p.length + 1;
    });
    return sents;
  }
  function listenLoadText() {
    const b = getBook(listen.bookId); if (!b) return false;
    const parts = [chapterList(b)[listen.ch - 1].title].concat(paragraphs(b, listen.ch - 1));
    let pos = 0;
    /* 每段在全章文本里的起点：句子的 start 是整章偏移，减掉段首才是段内位置，
       句级高亮要靠它把「正在念的这句」对回 DOM 里的文字 */
    listen.paraBase = [];
    listen.paras = parts.map((p) => { listen.paraBase.push(pos); pos += p.length + 1; return p; });
    listen.text = parts.join('\n');
    listen.sents = listenSplit(parts);
    listen.sentIndex = 0; listen.charIndex = 0; listen.paraIndex = 0;
    listen.elapsed = 0; listen.boundaryOK = false;
    return !!listen.text;
  }
  /* 上次听到哪一句：只认听书自己存的句子下标。
     以前拿 state.progress.pct 乘正文长度来估字符位置，但那个 pct 在滚动模式是
     scrollTop 比例、翻页模式是页码比例，用户边听边翻两页再回来就漂到别处去了。 */
  function listenResumeIndex() {
    if (!listen.sents.length) return 0;
    const pos = (state.listenPos || {})[listen.bookId];
    if (!pos || pos.ch !== listen.ch) return 0;
    const i = Math.max(0, Math.min(listen.sents.length - 1, Number(pos.sentIndex) || 0));
    /* 听到尾巴就从头来，别停在最后一句反复念 */
    return i > 0 && i < listen.sents.length - 1 ? i : 0;
  }
  /* 听卷页中间那块字：原先整段一铺，段落一长就被三行截断在开头，
     耳朵念到第五句时眼前还停在第一句；也没有任何标记指出「念的是哪一句」。
     现在从正在念的这一句起往后摆：第一行就是耳朵里那句（永远看得见），
     后面接着排还没念到的字、颜色淡一档，朱砂底只铺在正在念的那一句上。
     切的位置按字符算，不按句子拼回去——句子切分把引号剥掉了
     （「引号本身不念出来」），拼回来会丢对白的「」。 */
  function listenLyricHtml(pi, si) {
    const para = String(listen.paras[pi] || '');
    if (!para) return '';
    const base = Number(listen.paraBase[pi]) || 0;
    const idx = [];
    listen.sents.forEach((s, i) => { if (s.para === pi) idx.push(i); });
    const at = si >= 0 ? idx.indexOf(si) : -1;
    if (at < 0) return esc(para);
    const from = Math.max(0, listen.sents[idx[at]].start - base);
    const nxt = idx[at + 1] != null ? listen.sents[idx[at + 1]] : null;
    let to = nxt ? Math.max(from, nxt.start - base) : para.length;
    /* 对白的开引号是被切到后一句开头去的（「引号本身不念出来」），标到「她说：」就停，
       记号外头会剩一个孤零零的「。把紧挨着的开引号并进这一句——
       它虽然不出声，摆在记号里才读得通 */
    while (to < para.length && '「『“‘"'.indexOf(para.charAt(to)) >= 0) to += 1;
    return '<span class="ly-cur">' + esc(para.slice(from, to)) + '</span>' + esc(para.slice(to));
  }
  /* 每秒都在重画进度，这块字只在「换段 / 换句」时才重写，免得每秒钟丢一次选区与动画 */
  let lyricKey = '';
  function renderListenLyric() {
    const lyric = $('#listenLyric');
    if (!lyric) return;
    const s = listen.sents[listen.sentIndex];
    const pi = s ? s.para : listen.paraIndex;
    const key = listen.ch + ':' + pi + ':' + (s ? listen.sentIndex : -1);
    if (key === lyricKey) return;
    lyricKey = key;
    lyric.innerHTML = listenLyricHtml(pi, s ? listen.sentIndex : -1);
  }
  function listenRenderDynamic() {
    if (!listen.active) return;
    const total = listen.text.length / Math.max(1, listen.rate * 4.6);
    const elapsed = listen.elapsed + (listen.playing && listen.startedAt ? (Date.now() - listen.startedAt) / 1000 : 0);
    const bar = $('#lpBar'); if (bar) bar.style.width = (listen.text ? Math.min(100, listen.charIndex / listen.text.length * 100) : 0) + '%';
    /* 进度条是 role=slider：读屏要知道走到哪儿了，光靠 width 它读不出来 */
    const track = $('#lpTrack');
    if (track) {
      const pct = listen.text ? Math.round(Math.min(1, listen.charIndex / listen.text.length) * 100) : 0;
      track.setAttribute('aria-valuenow', String(pct));
      track.setAttribute('aria-valuetext', pct + '%，' + fmtTime(elapsed) + ' / ' + fmtTime(total));
    }
    const now = $('#lpNow'); if (now) now.textContent = fmtTime(elapsed);
    const all = $('#lpTotal'); if (all) all.textContent = fmtTime(total);
    /* 上面那根青竹说「这一卷听到哪儿」，下面朱砂那根说「这一章念到哪儿」。
       成数走 listenPctNumAt（→ listenBookPct），与书架、卷详情、墨斋同一把尺子；
       不够一分钟的账、还没开过口的卷，整行收起，不占底栏的地方。
       只在成数变了才动 DOM：每秒的重画不该把这行字与条重排一遍。 */
    const bookBar = $('#listenBookBar');
    if (bookBar) {
      const bb = getBook(listen.bookId);
      const n = bb && listenSpanText(bb.id) ? listenPctNow() : 0;
      const hide = !n;
      if (bookBar.hidden !== hide) bookBar.hidden = hide;
      if (n) {
        const fill = $('#lpBookBar');
        if (fill && fill.style.width !== n + '%') fill.style.width = n + '%';
        const lab = $('#lpBookPct');
        const word = '已听约 ' + n + '%';
        if (lab && lab.textContent !== word) lab.textContent = word;
        const tip = '这一卷已听约 ' + n + '%，与书架、卷详情、墨斋同一把尺子；底下朱砂那根是本章进度';
        if (bookBar.title !== tip) {
          bookBar.title = tip;
          bookBar.setAttribute('aria-label', tip);
        }
      }
    }
    const play = $('#listenPlay');
    if (play) {
      play.innerHTML = icon(listen.playing ? 'pause' : 'play', 'ic-lg');
      play.setAttribute('aria-label', listen.playing ? '暂停' : '播放');
    }
    const lmPlay = $('#lmPlay'); if (lmPlay) lmPlay.innerHTML = icon(listen.playing ? 'pause' : 'play');
    /* 迷你条常显定时剩余：后台听书时不用展开就知道还有多久停 */
    const lmTimer = $('#lmTimer');
    if (lmTimer) {
      const on = !!listen.timerMin && !!listen.timerAt;
      lmTimer.hidden = !on;
      if (on) lmTimer.textContent = listen.fadeOut ? '收尾' : '⏱' + Math.max(1, Math.ceil((listen.timerAt - Date.now()) / 60000)) + '分';
    }
    renderListenLyric();
    const cover = $('#listenCover'); if (cover) cover.classList.toggle('playing', listen.playing);
    /* 章名跟着 listen.ch 走：换章取回期间至少让人看见「在取哪一章」 */
    const chEl = $('#listenChapter');
    if (chEl) {
      const bb = getBook(listen.bookId);
      const title = bb ? ((chapterList(bb)[listen.ch - 1] || {}).title || '') : '';
      const text = title + (listen.busy ? ' · 正在取回…' : '');
      if (chEl.textContent !== text) chEl.textContent = text;
    }
    /* 章名底下那一行：每秒算一遍，但只在分钟数变了才写 DOM——
       每分钟一次的跳动不吵，一秒钟一次的重排会把这块字抖得看不清 */
    const restEl = $('#listenRest');
    if (restEl) {
      const rest = listenRestText();
      if (restEl.textContent !== rest) restEl.textContent = rest;
    }
    const rate = $('#ltRate'); if (rate) rate.textContent = '语速 ' + fmtRate(listen.rate) + '×';
    /* 一个键同时背「范围」和「定时」两件事：有定时就把更紧急的倒计时顶上去，
       没定时显示范围；剩不到一分钟直接报秒，免得挂着一个「0 分」像坏了。 */
    const where = $('#ltWhere');
    if (where) {
      const left = listen.timerAt ? listen.timerAt - Date.now() : 0;
      where.textContent = listen.fadeOut ? '即将收卷'
        : (!listen.timerMin ? '听到哪 · ' + scopeName(listen.scope)
          : (left >= 60000 ? '听到哪 · ' + Math.ceil(left / 60000) + '分'
            : '听到哪 · ' + Math.max(1, Math.ceil(left / 1000)) + '秒'));
      where.setAttribute('aria-label', '朗读范围 ' + scopeName(listen.scope) + (listen.scope === 'chapter' ? '，念完即停'
        : (listen.scope === 'series' ? '，念完这卷接着念下一卷' : '，接着念下一章'))
        + (listen.timerMin ? '；定时 ' + listen.timerMin + ' 分钟' : '；未设定时') + '，点开可修改');
    }
    const tLeft = $('#ltTimerLeft');
    if (tLeft) {
      const txt = listenTimerLeftText();
      if (tLeft.textContent !== txt) tLeft.textContent = txt;
    }
    const t = $('#ttsBtn'); if (t) t.classList.toggle('tts-on', listen.active);
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = listen.playing ? 'playing' : 'paused'; } catch (e) { /* 忽略 */ }
      /* 换章之后锁屏标题得跟着换：原来只在 renderListen 时设过一次，
         一路念下去，锁屏永远停在开卷那一章 */
      listenMediaMeta();
      listenMediaPos();
    }
    /* 边听边读：翻页模式自动翻到朗读段所在页；滚动模式收起时才滚动跟随。
       正在取下一章时正文还是旧的，跟随只会把眼睛带到错的地方。 */
    if (!listen.busy) listenFollowPara();
  }
  let lastFollow = 0, lastLP = null;
  /* 听书时尽量不让设备锁屏熄火：WakeLock 比静音音轨保活更优雅，不支持的浏览器自动跳过，
     原有 keepAlive 静音音轨仍作兜底 */
  let wakeLock = null;
  async function listenWakeLock() {
    if (!listen.playing) return;
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* 不支持或被拒都不影响 */ }
  }
  function listenReleaseWakeLock() {
    if (wakeLock) { try { wakeLock.release(); } catch (e) { /* 忽略 */ } wakeLock = null; }
  }
  document.addEventListener('visibilitychange', () => {
    if (!listen.playing || document.hidden) return;
    listenWakeLock();
    /* 手机锁屏 / 切走一阵再回来：先把 paused 解开，再看有没有动静。
       后台被掐断时浏览器一个回调都不给，只能靠自己补一句。 */
    listenEnsureResumed();
    clearTimeout(listenReviveTimer);
    listenReviveTimer = setTimeout(listenRevive, 800);
  });
  /* ---------- 边听边看：把「正在念的那一句」在正文里标出来 ---------- */
  /* 跟读开关：关掉就只出声，正文一页都不动。存在 settings 里，下次进来还认。 */
  function listenFollowOn() { return state.settings.listenFollow !== false; }
  let lpSentHost = null, lpSentKey = '', lpSentSpans = null;
  /* 放开上一次包的那句：把 span 换回纯文本节点再 normalize，
     否则反复包下去会把一段拆成几十个文本节点，取位置越算越慢。 */
  function lpClearSentence() {
    if (lpSentHost && lpSentHost.isConnected) {
      const spans = lpSentHost.querySelectorAll('.lp-sent');
      spans.forEach((sp) => {
        try { sp.parentNode.replaceChild(document.createTextNode(sp.textContent), sp); } catch (e) { /* 忽略 */ }
      });
      if (spans.length) lpSentHost.normalize();
      lpSentHost.classList.remove('lp-follow');
    }
    lpSentHost = null; lpSentKey = ''; lpSentSpans = null;
  }
  /* 句子在段里的位置。先按算好的字符偏移去对——多数时候一次就对；
     对不上（净化规则改过字、注号按钮把文本切碎过）就退回按原文找。 */
  function lpFindSentence(el, text, start, base) {
    const want = text || '';
    if (!want) return null;
    const txt = el.textContent;
    const guess = start - (Number(base) || 0);
    const tries = [want, want.trim()];
    for (let i = 0; i < tries.length; i++) {
      const w = tries[i];
      if (!w) continue;
      if (guess >= 0 && txt.substr(guess, w.length) === w) return [guess, guess + w.length];
    }
    for (let i = 0; i < tries.length; i++) {
      const w = tries[i];
      if (!w) continue;
      const k = txt.indexOf(w);
      if (k >= 0) return [k, k + w.length];
    }
    return null;
  }
  /* 把 [a,b) 这段字符包成若干 .lp-sent：句子可能跨过 <mark>（划线）与注号按钮，
     一个 Range 包不住跨节点，就按文本节点逐个包，视觉上仍是连续的一条。 */
  function lpWrapRange(el, a, b) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    const segs = [];
    let off = 0, n;
    while ((n = walker.nextNode())) {
      const len = n.data.length;
      if (off + len > a && off < b) segs.push({ n, s: off, e: off + len });
      off += len;
    }
    const out = [];
    segs.forEach((x) => {
      const from = Math.max(a, x.s) - x.s;
      const to = Math.min(b, x.e) - x.s;
      if (to <= from) return;
      try {
        const r = document.createRange();
        r.setStart(x.n, from);
        r.setEnd(x.n, to);
        const sp = document.createElement('span');
        sp.className = 'lp-sent';
        r.surroundContents(sp);
        out.push(sp);
      } catch (e) { /* 极端结构包不住就跳过这段，别为一句高亮把正文搞坏 */ }
    });
    return out;
  }
  /* 用户正拖着选字 / 开着划线编辑时不去动 DOM：一包 span，选区就散了 */
  function lpBusyByUser() {
    const he = $('#hlEdit');
    if (he && !he.hidden) return true;
    const sel = window.getSelection && window.getSelection();
    return !!(sel && sel.rangeCount && !sel.isCollapsed);
  }
  function lpPaintSentence(host, s) {
    if (!host || !s) return null;
    const key = listen.ch + ':' + listen.sentIndex;
    if (lpSentHost === host && lpSentKey === key
      && lpSentSpans && lpSentSpans.length && lpSentSpans[0].isConnected) return lpSentSpans;
    /* 先看用户在不在选字：正在选的时候连清都不能清，一改 DOM 选区就没了 */
    if (lpBusyByUser()) return null;
    lpClearSentence();
    const base = (listen.paraBase || [])[s.para] || 0;
    const rg = lpFindSentence(host, s.t, s.start, base);
    if (!rg) return null;
    const spans = lpWrapRange(host, rg[0], rg[1]);
    if (!spans.length) return null;
    lpSentHost = host; lpSentKey = key; lpSentSpans = spans;
    host.classList.add('lp-follow');
    return spans;
  }
  /* 只在这一句已经离开舒服的位置时才滚：句短时每句都居中，页面会一直抖 */
  function lpEnsureVisible(spans) {
    if (!spans || !spans.length) return false;
    const a = spans[0].getBoundingClientRect();
    const b = spans[spans.length - 1].getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const out = b.bottom > vh * 0.84 || a.top < vh * 0.12;
    if (!out) return false;
    const now = Date.now();
    if (now - lastFollow < 700) return false;
    lastFollow = now;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try { spans[0].scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' }); }
    catch (e) { spans[0].scrollIntoView(); }
    return true;
  }
  function listenScrollToPara() {
    const b = getBook(listen.bookId); if (!b) return;
    if (readerRoot.dataset.currentBook !== b.id) return;
    const paras = readerRoot.querySelectorAll('#readerBody .reader-paper p');
    const s = listen.sents[listen.sentIndex];
    const pi = s ? s.para : listen.paraIndex;
    const target = paras[Math.max(0, pi - 1)];
    if (!target) return;
    /* 段落底纹：与滚动解耦，段落一切换就更新（Windows SAPI 不触发 onboundary
       时也有句子归属信息，靠的是 s.para，不是 paraIndex）。 */
    if (target !== lastLP) {
      if (lastLP) { lastLP.classList.remove('lp-active'); lastLP.classList.remove('lp-follow'); }
      target.classList.add('lp-active');
      lastLP = target;
    }
    if (!listenFollowOn()) { lpClearSentence(); return; }
    const spans = lpPaintSentence(target, s);
    if (!spans) return;
    lpEnsureVisible(spans);
  }
  /* 翻页模式听书跟随：当前朗读段落不在可视页时，自动翻到那一页并高亮，
     翻过去之后同样把「正在念的那一句」标出来。翻页没有滚动条，只能靠翻页
     把眼睛的落点带过去——否则只能干听。 */
  function listenFlipFollow() {
    const b = getBook(listen.bookId); if (!b) return;
    if (state.settings.pageMode !== 'flip' || !$('#reader') || !flipState.pages.length) return;
    if (flipState.id !== b.id || flipState.ch !== listen.ch) return;
    const s = listen.sents[listen.sentIndex];
    const targetIdx = (s ? s.para : listen.paraIndex) + 1; // parts[0]=标题→h1(idx1)，段j→flipItems idx(2+j)=para+1
    let page = -1;
    for (let p = 0; p < flipState.pages.length; p++) {
      if (flipState.pages[p].some((it) => it.idx === targetIdx)) { page = p; break; }
    }
    if (page < 0) return;
    if (page !== flipState.page) { flipState.page = page; renderFlipPage(); }
    const fp = $('#flipPage'); if (!fp) return;
    fp.querySelectorAll('.lp-active').forEach((el) => el.classList.remove('lp-active'));
    fp.querySelectorAll('[data-fi="' + targetIdx + '"]').forEach((el) => el.classList.add('lp-active'));
    if (!listenFollowOn()) { lpClearSentence(); return; }
    const host = fp.querySelector('[data-fi="' + targetIdx + '"]');
    /* 翻页是整页重画的，上一次包的 span 连着 DOM 一起没了，这里必然重包一遍 */
    lpClearSentence();
    lpPaintSentence(host, s);
  }
  function listenFollowPara() {
    const b = getBook(listen.bookId); if (!b) return;
    /* 正在拖悬浮球时别顺手滚正文：手上一动、页面一跳，感觉就像球被拽住了 */
    if (listen.dragging) return;
    if (readerRoot.dataset.currentBook !== b.id) return;
    /* 按真实版面：降级成滚动版时别再往翻页那条路上撞 */
    if (readerFlipMode()) { listenFlipFollow(); return; }
    if (listen.expanded) return;
    listenScrollToPara();
  }
  /* 每句结束把进度落盘（节流），退出后再进来能接着听。
     state.progress 仍跟着朗读走，方便「边听边读」；但续听只认 listenPos。 */
  function listenCommitProgress(force) {
    if (!listen.active || !listen.text) return;
    const now = Date.now();
    if (!force && now - lastCommit < 1200) return;
    lastCommit = now;
    /* 不再写 state.progress：那里是阅读器的「页码/滚动比例」，
       听书的「字符比例」写进去会让 paginateAndRender / 卷签定位跳错位置。
       听书位置只存 listenPos；阅读进度由翻页 / 滚动自己维护。 */
    state.lastRead = listen.bookId;
    if (!state.listenPos) state.listenPos = {};
    state.listenPos[listen.bookId] = {
      ch: listen.ch, sentIndex: listen.sentIndex, charIndex: listen.charIndex, updated: now
    };
    save();
  }
  function listenRemoteOn() {
    const v = VOICE();
    return !!(v && v.active() && !listen.remoteOff);
  }
  function listenDropAudio() {
    if (remoteAudio) {
      remoteAudio.onended = null; remoteAudio.ontimeupdate = null; remoteAudio.onerror = null;
      try { remoteAudio.pause(); } catch (e) { /* 忽略 */ }
      remoteAudio = null;
    }
    if (remoteUrl) { try { URL.revokeObjectURL(remoteUrl); } catch (e) { /* 忽略 */ } remoteUrl = null; }
  }
  /* 缓存键必须带音色：分角色开着时同一句话旁白、对白各合成一遍，
     键里不带音色会让一句对白复用旁白那份音频（听着就是没换嗓）。 */
  function listenCacheKey(text, vid) {
    const v = VOICE();
    const c = v && v.active();
    let who = 'local';
    if (c) who = (c.provider === 'azure' ? 'az:' : 'oai:') + (vid || (c.provider === 'azure' ? c.azure.voice : c.openai.voice));
    else if (vid) who = 'sys:' + vid;
    return who + '|' + listen.rate + '|' + text;
  }
  /* 合成的句子音频存进 IndexedDB：同一句不重复计费，听过的章节断网也能重听 */
  const AUDIO_DB = 'mojuan-audio';
  let audioDB = null, audioWrites = 0;
  function openAudioDB() {
    if (audioDB) return audioDB;
    audioDB = new Promise((res) => {
      try {
        const rq = indexedDB.open(AUDIO_DB, 1);
        rq.onupgradeneeded = () => { const db = rq.result; if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips'); };
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => res(null);
      } catch (e) { res(null); }
    });
    return audioDB;
  }
  function audioIDB(mode, fn) {
    return openAudioDB().then((db) => {
      if (!db) return null;
      return new Promise((res) => {
        try {
          const tx = db.transaction('clips', mode);
          const store = tx.objectStore('clips');
          const rq = fn(store);
          if (rq) { rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null); }
          else { tx.oncomplete = () => res(null); tx.onerror = () => res(null); }
        } catch (e) { res(null); }
      });
    });
  }
  function audioCachedGet(key) { return audioIDB('readonly', (st) => st.get(key)); }
  function audioCachedPut(key, blob) {
    audioWrites += 1;
    audioIDB('readwrite', (st) => st.put({ blob, ts: Date.now() }, key));
    /* 每写 20 条修剪一次，别让缓存无限长 */
    if (audioWrites % 20 === 0) audioPrune();
  }
  function audioPrune(limitKB) {
    const max = limitKB || 120 * 1024;   /* 120MB 上限 */
    /* 原来一次性把全部音频 Blob 读回内存再算总量；
       改成 openCursor 逐条只记 key / ts / size，峰值内存不再随缓存大小涨。 */
    openAudioDB().then((db) => {
      if (!db) return;
      const rows = [];
      let total = 0;
      const tx = db.transaction('clips', 'readonly');
      const cur = tx.objectStore('clips').openCursor();
      cur.onsuccess = (ev) => {
        const c = ev.target.result;
        if (!c) {
          /* 这里拿的是 openAudioDB() 缓存的共享连接，绝不能 close：关掉之后
             所有 audioIDB 的 transaction 都会抛 InvalidStateError 并被静默吞掉，
             第 20 句起缓存全废，同一句反复重新合成（重复计费）。 */
          if (total <= max || !rows.length) return;
          const drop = Math.max(1, Math.ceil(rows.length * 0.25));
          rows.sort((a, b) => a.ts - b.ts).slice(0, drop)
            .forEach((r) => audioIDB('readwrite', (st) => st.delete(r.k)));
          return;
        }
        const v = c.value || {};
        total += v.blob ? v.blob.size / 1024 : 0;
        rows.push({ k: c.key, ts: v.ts || 0 });
        c.continue();
      };
      cur.onerror = () => { try { db.close(); } catch (_) {} };
    }).catch(() => { /* IDB 不可用时直接跳过清理 */ });
  }
  async function listenSynth(text, dia) {
    const vid = listenRemoteVoiceId(dia);
    const key = listenCacheKey(text, vid);
    const mem = audioCache.get(key);
    if (mem) return mem;
    const p = (async () => {
      const rec = await audioCachedGet(key);
      if (rec && rec.blob) return rec.blob;
      const v = VOICE();
      if (!v || !v.active()) throw new Error('没有在线音色');
      const blob = await v.synth(text, { rate: listen.rate, voice: vid });
      audioCachedPut(key, blob);
      return blob;
    })();
    audioCache.set(key, p);
    try {
      const blob = await p;
      audioCache.set(key, blob);
      if (audioCache.size > 90) audioCache.delete(audioCache.keys().next().value);
      return blob;
    } catch (e) {
      audioCache.delete(key);
      throw e;
    }
  }
  function listenPrefetch(idx) {
    if (!listenRemoteOn()) return;
    const s = listen.sents[idx];
    if (!s) return;
    listenSynth(s.t, !!s.dia).catch(() => { /* 预取失败不吵，播到那句再处理 */ });
  }
  /* 在线音色失败：说一声，然后本次听卷改用系统语音继续念，别让用户卡住 */
  function listenRemoteFallback(msg) {
    listen.remoteOff = true;
    listen.playing = false;
    listenDropAudio();
    if (!remoteWarned) {
      remoteWarned = true;
      toast((msg || '在线音色不可用') + '，先用系统语音接着念');
    }
    listenSpeak(true);
  }
  /* ---------- 朗读自愈：切后台 / 锁屏 / 来电打断后回来，别只剩一个哑巴播放键 ----------
   * 三种现场浏览器都不会给回调：
   *   ① 页面隐藏一阵后 Chrome 会把 speechSynthesis 置成 paused，回前台仍是 paused，
   *      speak() 只往队列里塞东西，一声不出；
   *   ② 来电 / 别的 App 抢走音频，utterance 收到 interrupted 就没了下文，playing 还挂着 true；
   *   ③ 长句合成后 onend 偶发不回调（Chromium 老毛病），进度永远停在那一句上。
   * 办法：每句开口记 sentAt，boundary / onend / 音频 timeupdate 记 lastBeat；
   * 每秒巡检，超出这句的合理时长还没动静就原地重讲这一句 —— 进度不丢，用户不用动手。 */
  function listenEnsureResumed() {
    if (!speechOK()) return;
    try { if (speechSynthesis.paused) speechSynthesis.resume(); } catch (e) { /* 忽略 */ }
  }
  function listenBeat() { listen.lastBeat = Date.now(); }
  /* 一句最慢能念多久：中文约 4.5 字/秒，语速乘进去，再宽放 6 秒给慢合成 */
  function listenBudget(chars) {
    return Math.max(6000, (chars / (4.5 * Math.max(0.5, listen.rate))) * 1000 + 6000);
  }
  /* 原地重讲当前句。不走 listenSpeak 是为了保住 sentIndex / 已听时长 */
  function listenRespeak() {
    if (!listen.active || !listen.playing) return;
    /* 连续重讲说明环境真的不给念（通话中、音频被长期占用），别无限重试 */
    listen.stall += 1;
    if (listen.stall > 3) {
      listen.playing = false;
      listenReleaseWakeLock();
      toast('朗读一直被打断，已暂停');
      listenRenderDynamic();
      return;
    }
    const gen = ++ttsGen;
    listenDropAudio();
    try {
      if (speechOK()) {
        /* 队列里可能还挂着一条没头没尾的 utterance，不清掉新的 speak 会排在它后面 */
        if (speechSynthesis.paused) speechSynthesis.resume();
        speechSynthesis.cancel();
      }
    } catch (e) { /* 忽略 */ }
    listen.sentAt = Date.now(); listen.lastBeat = listen.sentAt;
    listenPlaySent(gen);
  }
  function listenWatchdog() {
    if (listen.busy) return;
    if (!listen.active || !listen.playing || listen.fadeOut) return;
    const s = listen.sents[listen.sentIndex];
    if (!s) return;
    if (remoteAudio && !remoteAudio.paused && !remoteAudio.ended) return; /* 音频在走，别插嘴 */
    const now = Date.now();
    if (now - (listen.lastBeat || listen.sentAt || now) < listenBudget(s.t.length)) return;
    listenRespeak();
  }
  /* 回前台时更急一点：后台断掉的话 lastBeat 早就停在断开那一刻了 */
  function listenRevive() {
    if (listen.busy) return;
    if (!listen.active || !listen.playing || listen.fadeOut) return;
    listenEnsureResumed();
    if (remoteAudio && !remoteAudio.paused && !remoteAudio.ended) return;
    const s = listen.sents[listen.sentIndex];
    const grace = s ? Math.min(8000, listenBudget(s.t.length) / 2) : 4000;
    if (Date.now() - (listen.lastBeat || 0) > grace) listenRespeak();
  }
  async function listenPlayRemote(gen, s) {
    listen.playing = true;
    listenRenderDynamic();
    let blob;
    try {
      blob = await listenSynth(s.t, !!s.dia);
    } catch (e) {
      if (gen !== ttsGen || !listen.active) return;
      listenRemoteFallback(e && e.message);
      return;
    }
    if (gen !== ttsGen || !listen.active) return;
    listenDropAudio();
    remoteUrl = URL.createObjectURL(blob);
    const a = new Audio(remoteUrl);
    remoteAudio = a;
    remoteAudio.dataset.sent = String(listen.sentIndex);
    a.onended = () => {
      if (gen !== ttsGen) return;
      listen.stall = 0;
      listenDropAudio();
      listen.sentIndex += 1;
      const nx = listen.sents[listen.sentIndex];
      listen.charIndex = nx ? nx.start : listen.text.length;
      listen.paraIndex = nx ? nx.para : Math.max(0, listen.paras.length - 1);
      listenCommitProgress();
      listenRenderDynamic();
      listenPlaySent(gen);
    };
    a.ontimeupdate = () => {
      if (gen !== ttsGen) return;
      const d = a.duration;
      listenBeat();
      if (!d || !isFinite(d)) return;
      const pct = Math.max(0, Math.min(1, a.currentTime / d));
      listen.charIndex = Math.min(listen.text.length - 1, s.start + Math.floor(s.t.length * pct));
      listen.paraIndex = s.para;
      listenRenderDynamic();
    };
    a.onerror = () => { if (gen === ttsGen) listenRemoteFallback('音频播放失败'); };
    try {
      await a.play();
    } catch (e) {
      if (gen !== ttsGen) return;
      listenRemoteFallback('浏览器拦住了自动播放，点一下播放键');
      return;
    }
    listenPrefetch(listen.sentIndex + 1);
  }
  function listenSpeak(resume) {
    if (listen.busy) return;
    if (!listen.sents.length) return;
    if (!listenRemoteOn() && !speechOK()) return;
    const gen = ++ttsGen;
    listenDropAudio();
    try { if (speechOK()) speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
    if (!resume) { listen.sentIndex = 0; listen.elapsed = 0; listen.charIndex = 0; }
    listen.playing = true;
    listen.stall = 0;
    listenWakeLock();
    listen.startedAt = Date.now();
    listen.boundaryOK = false;
    listenPlaySent(gen);
  }
  function listenPlaySent(gen) {
    if (gen !== ttsGen || !listen.active) return;
    /* 定时收尾：当前这句已在 onend 里念完，不再排下一句，本地与在线音色两条路径都走这里 */
    if (listen.fadeOut) { listenFinishFade(); return; }
    const s = listen.sents[listen.sentIndex];
    if (!s) { listenChapterDone(); return; }
    if (listenRemoteOn()) { listenPlayRemote(gen, s); return; }
    /* 后台回来时 speechSynthesis 可能还停在 paused，先解开，否则下面这句不会出声 */
    listenEnsureResumed();
    const u = new SpeechSynthesisUtterance(s.t);
    u.lang = 'zh-CN'; u.rate = listen.rate;
    const v = listenVoiceFor(!!s.dia); if (v) u.voice = v;
    u.onboundary = (ev) => {
      if (gen !== ttsGen) return;
      listen.boundaryOK = true;
      listenBeat();
      listen.charIndex = Math.min(listen.text.length - 1, s.start + (ev.charIndex || 0));
      listen.paraIndex = s.para;
      listenRenderDynamic();
    };
    u.onend = () => {
      if (gen !== ttsGen || !listen.active) return;
      /* 第一句秒结束且没有任何 boundary：多半是没有可用的中文语音 */
      if (!listen.boundaryOK && listen.sentIndex === 0 && Date.now() - listen.startedAt < 1600) {
        listen.playing = false;
        toast('这台设备没有可用的中文语音，暂时无法朗读');
        listenRenderDynamic();
        return;
      }
      listen.stall = 0;
      listenBeat();
      listen.sentIndex += 1;
      const nx = listen.sents[listen.sentIndex];
      listen.charIndex = nx ? nx.start : listen.text.length;
      listen.paraIndex = nx ? nx.para : Math.max(0, listen.paras.length - 1);
      listenCommitProgress();
      listenRenderDynamic();
      listenPlaySent(gen);
    };
    u.onerror = (ev) => {
      if (gen !== ttsGen) return;
      const kind = ev && ev.error;
      /* canceled 是主动取消（换句 / 暂停 / 停止），不用管；
         interrupted 是系统打断（来电、切后台、别的 App 抢音频）——
         录音队列已经空了，可页面还挂着「正在播」，不重讲的话回来就是个哑巴播放键。 */
      if (kind === 'canceled') return;
      if (kind === 'interrupted') {
        if (!listen.playing) return;
        setTimeout(() => {
          if (gen === ttsGen && listen.active && listen.playing) listenRespeak();
        }, 800);
        return;
      }
      listen.playing = false;
      listenRenderDynamic();
      if (kind === 'not-allowed') toast('需要先点一下播放');
    };
    try {
      listen.sentAt = Date.now(); listen.lastBeat = listen.sentAt;
      speechSynthesis.speak(u);
      listen.lastStart = Date.now();
      listenRenderDynamic();
    } catch (e) { listen.playing = false; toast('朗读启动失败'); listenRenderDynamic(); }
  }
  function listenPause() {
    /* 手动暂停就取消这次收尾，之后再点播放能继续听 */
    clearTimeout(listenFadeTimer); listenFadeTimer = null; listen.fadeOut = false;
    clearTimeout(listenReviveTimer); listenReviveTimer = null;
    ttsGen += 1;
    listenDropAudio();
    try { speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
    if (listen.startedAt) { listen.elapsed += (Date.now() - listen.startedAt) / 1000; listen.startedAt = 0; }
    listen.playing = false;
    listen.stall = 0;
    listenReleaseWakeLock();
    listenCommitProgress();
    listenRenderDynamic();
  }
  function listenToggle() { listen.playing ? listenPause() : listenSpeak(true); }
  function listenSentStep(delta) {
    if (!listen.sents.length) return;
    const i = Math.max(0, Math.min(listen.sents.length - 1, listen.sentIndex + delta));
    listen.sentIndex = i;
    const s = listen.sents[i];
    listen.charIndex = s ? s.start : 0;
    listen.paraIndex = s ? s.para : 0;
    if (listen.playing) listenSpeak(true); else listenRenderDynamic();
  }
  function listenChapterDone() {
    if (listen.startedAt) { listen.elapsed += (Date.now() - listen.startedAt) / 1000; listen.startedAt = 0; }
    /* 这一程念完一章就记一章：换卷、换章都还算在这一程里 */
    listen.runCh = (Number(listen.runCh) || 0) + 1;
    listen.charIndex = listen.text.length;
    const b = getBook(listen.bookId);
    /* 「只读本章」：本章念完就停，不自动续下一章；手动点下一章仍可继续 */
    if (listen.scope !== 'chapter' && b && listen.ch < chapterList(b).length) { listenGoChapter(listen.ch + 1, true); return; }
    /* 「连卷」：这一卷的最后一章也念完了，按书架顺序接着念下一卷的第一章 */
    if (listen.scope === 'series' && b) {
      const nb = listenNextBook(listen.bookId);
      if (nb) { listenGoBook(nb); return; }
      listenEndSeries(b);
      return;
    }
    listen.playing = false;
    toast(listen.scope === 'chapter' ? '这一章读完了' : '这一卷读完了');
    listenRenderDynamic();
  }
  /* 连卷走到架上最后一卷：这一程念了几卷，收尾时交代一句再停，
     顺手在墨斋记一笔（见 logListenRun）——收尾那句话几十秒就散，
     账要留得比 toast 久。
     原来这里会先报「架上已经没有下一卷了」再被「这卷念完了」盖掉，
     两句话抢同一个 toast，等于白说。 */
  function listenEndSeries(b) {
    const trail = (listen.trail || []).slice();
    const ids = (listen.trailIds || []).slice();
    /* 末卷还没进表（末章就在开卷那一本里听完的）就地补上，两张表一起补 */
    if (b && trail.indexOf(b.title) < 0) { trail.push(b.title); ids.push(b.id); }
    listen.trail = trail;
    listen.trailIds = ids;
    listen.playing = false;
    listen.trailEnd = trail.length >= 2;
    renderListen();   /* 先重画，收尾那行才出得来（播报节点也跟着换新） */
    if (!listen.trailEnd) {
      toast('架上已经没有下一卷了');
      listenAnnounce('这卷念完了，架上没有下一卷');
      return;
    }
    const n = trail.length;
    logListenRun(trail, ids, listen.runSec, listen.runCh);
    /* 说「念完」不说「听完」：接过来的那几卷只念了上次之后的那部分，全须全尾的不多 */
    toast('连卷念完 ' + n + ' 卷');
    /* 书名念多了耳朵会累：最多念三本，剩下的用「等」带过 */
    listenAnnounce('连卷念完 ' + n + ' 卷：' + trail.slice(0, 3).join('、')
      + (n > 3 ? '，等' : '') + '。架上已经没有下一卷了');
    listenRenderDynamic();
  }
  /* 连卷念完记一笔：收尾那句 toast 一刷新就没了，墨斋里得留个痕迹。
     同一程里念到章末会再触发一次（用户又点了播放），名字一样、时间又挨着，就并作一次。 */
  function logListenRun(names, ids, sec, ch) {
    const list = (names || []).filter((t) => typeof t === 'string' && t.trim()).slice(0, 12);
    if (list.length < 2) return;
    /* id 只在与书名单一一对上时才存：对不上的话点那一行会开错卷 */
    const idl = (Array.isArray(ids) && ids.length === list.length)
      ? ids.map((x) => String(x || '')) : [];
    const runs = Array.isArray(state.listenRuns) ? state.listenRuns : [];
    const key = list.join('|');
    const last = runs[0];
    if (last && Array.isArray(last.names) && last.names.join('|') === key
      && Math.abs(Date.now() - (Number(last.at) || 0)) < 30 * 60000) return;
    const rec = { at: Date.now(), n: list.length, names: list };
    if (idl.length) rec.ids = idl.slice(0, 12);
    /* 章数与时长只是这一程的「分量」：数得出来就记，数不出来（老路径没算）就不写 */
    const rc = Math.round(Number(ch) || 0);
    const rs = Math.round(Number(sec) || 0);
    if (rc > 0) rec.ch = rc;
    if (rs > 0) rec.sec = rs;
    runs.unshift(rec);
    state.listenRuns = runs.slice(0, 20);
    save();
  }
  /* 一程听过的卷串成一行：多了就截，别把章名挤下去 */
  function trailNames(list) {
    const names = list.slice(0, 4).map((t) => '《' + t + '》');
    return names.join(' → ') + (list.length > 4 ? ' 等 ' + list.length + ' 卷' : '');
  }
  /* 连卷听的「下一卷」：只认藏卷书架的先后顺序（那才是用户自己排的阅读顺序），
     书肆里临时点开、不在架上的卷不参与，免得放着放着跳到莫名其妙的一本。
     顺带跳过架上已删除、或目录为空的卷。 */
  function listenNextBook(id) {
    const shelf = Array.isArray(state.shelf) ? state.shelf : [];
    const i = shelf.indexOf(id);
    const rest = i >= 0 ? shelf.slice(i + 1) : shelf.slice();
    for (let k = 0; k < rest.length; k++) {
      if (rest[k] === id) continue;
      const nb = getBook(rest[k]);
      if (nb && chapterList(nb).length) return nb;
    }
    return null;
  }
  /* 连卷接到的那一卷，上次听到哪儿了：只认听书自己存的句子下标。
     从第一章第一句起的不算「听过」——连卷把它捎上时本来就该从头念，
     写一句「接着上次听到的地方」反而是谎话。 */
  function listenHandoffPos(nb) {
    if (!nb) return null;
    const pos = (state.listenPos || {})[nb.id];
    if (!pos) return null;
    const total = chapterList(nb).length;
    const ch = Math.round(Number(pos.ch) || 0);
    if (!(ch >= 1 && ch <= total)) return null;
    const sent = Math.max(0, Math.round(Number(pos.sentIndex) || 0));
    if (ch === 1 && sent === 0) return null;
    return { ch, sentIndex: sent };
  }
  /* 不拆播放器，只把「念哪本书」换掉：取正文、重画壳子、接着念。
     那一卷上次听过一半，就从听到的那一句接下去——连卷是「顺着往下听」，
     不是「从头再放一遍」；顺带不再抹掉它的听书位置（以前无条件 delete，
     一本听到一半的卷被连卷捎上，记忆就没了）。 */
  async function listenGoBook(nb) {
    if (!nb || !listen.active) return;
    const from = getBook(listen.bookId);
    const pos = listenHandoffPos(nb);
    const chs = chapterList(nb);
    let target = pos ? Math.min(chs.length, pos.ch) : 1;
    listen.busy = true; listen.charIndex = 0; listen.paraIndex = 0;
    renderListen();
    if (!nb.local && !hasChapterBody(nb, target)) await ensureChapter(nb, target);
    listen.busy = false;
    if (!listen.active) return;
    /* 想接的那一章没取回来：退一步从第一章起；第一章也没有才认输 */
    if (!hasChapterBody(nb, target) && target !== 1 && hasChapterBody(nb, 1)) target = 1;
    if (!hasChapterBody(nb, target)) {
      listen.playing = false;
      renderListen();
      toast('《' + nb.title + '》' + (target > 1 ? '第 ' + target + ' 章' : '第一章') + '还没取回正文，连卷停在这里');
      return;
    }
    listen.bookId = nb.id;
    listen.ch = target;
    /* 连卷换到下一本：这一本有自己的语速就换上，没有就回全局 */
    if (state.settings.ratePerBook) listen.rate = clampRate(bookRateOf(nb.id) || state.settings.rate);
    listen.elapsed = 0; listen.startedAt = 0;
    listenLoadText();
    const at = pos ? listenResumeIndex() : 0;
    if (at > 0) {
      const s = listen.sents[at];
      listen.sentIndex = at;
      listen.charIndex = s ? s.start : 0;
      listen.paraIndex = s ? s.para : 0;
    }
    listen.handoff = {
      title: from ? from.title : '',
      ch: target,
      resume: at > 0
    };
    /* 这一程连卷走过的卷：只记接过的那一本，重名不重复记，太长就停记。
       trailIds 跟着一起走，两个表必须一样长——对不上就没法点回那一卷 */
    listen.trailIds = Array.isArray(listen.trailIds) ? listen.trailIds : [];
    if (listen.trail.indexOf(nb.title) < 0 && listen.trail.length < 12) {
      listen.trail.push(nb.title); listen.trailIds.push(nb.id);
    }
    listen.trailEnd = false;
    /* 书架的「接着听 / 接着读」跟着换到这一卷，别还停在刚念完的那本上 */
    state.lastRead = nb.id;
    save();
    renderListen();
    listenAnnounce('接着念《' + nb.title + '》第 ' + target + ' 章' + (at > 0 ? '，上次听到这里' : ''));
    toast(at > 0 ? '接着念《' + nb.title + '》第 ' + target + ' 章，上次听到这里' : '接着念《' + nb.title + '》');
    /* 边听边读、正文正摊在上一卷末章：连卷换卷了，正文也跟着翻过去，
       否则下一卷已经在念，眼前还是上本的末页。 */
    if (!listen.expanded && !document.hidden && $('#reader') && from && readerRoot.dataset.currentBook === from.id) {
      go('reader/' + nb.id + '/' + target);
    } else {
      listenSyncReaderCh();
    }
    /* 接到了上次听到的那一句就别再让它从头起：listenSpeak(false) 会把句标清零 */
    listenSpeak(at > 0);
  }
  /* ---------- 锁屏 / 通知栏卡片 ----------
     手机听书时真正的遥控器是锁屏那一块：标题、封面、进度、上一章下一章。
     没有这层，一锁屏就只能掏出手机重新打开；有了却只写个书名，跟没写差不多。 */
  const mediaArt = {};   /* 'bookId|day' / 'bookId|night' -> PNG dataURL */
  /* 一张 512×512 的小书封：纸色、细内框、书名首字、卷名、朱印。
     锁屏只给它 64–128 像素，画太细的东西一律看不见，所以只留住「哪一卷」这件事。 */
  function mediaArtwork(b) {
    if (!b) return null;
    const day = state.settings.theme !== 'night';
    const key = b.id + (day ? '|day' : '|night');
    if (mediaArt[key] !== undefined) return mediaArt[key] || null;
    try {
      const cv = document.createElement('canvas');
      cv.width = 512; cv.height = 512;
      const g = cv.getContext('2d');
      const serif = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
      const bg = day ? '#f4ecdd' : '#191716';
      const ink = day ? '#2a2622' : '#e9e2d4';
      const sub = day ? '#8b8173' : '#8c8478';
      const seal = day ? '#a8382c' : '#b8503f';
      g.fillStyle = bg; g.fillRect(0, 0, 512, 512);
      g.strokeStyle = day ? 'rgba(42,38,34,.16)' : 'rgba(233,226,212,.18)';
      g.lineWidth = 3; g.strokeRect(26, 26, 460, 460);
      const title = String(b.title || '墨卷');
      const first = title.replace(/[《》〈〉\s]/g, '').slice(0, 1) || '墨';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = ink; g.font = '230px ' + serif;
      g.fillText(first, 256, 212);
      g.fillStyle = sub; g.font = '32px ' + serif;
      g.fillText(quoteFit(g, title, 392), 256, 352);
      g.fillStyle = seal; g.fillRect(222, 388, 68, 68);
      /* 印里的字用纸色：夜墨若沿用它自己的深底同色，压在朱砂上只剩 3:1，
         锁屏缩到 64 像素时印心就是一块空的 */
      g.fillStyle = day ? '#f6f0e4' : '#f2ebdd'; g.font = '36px ' + serif;
      g.fillText('墨', 256, 423);
      mediaArt[key] = cv.toDataURL('image/png');
    } catch (e) { mediaArt[key] = ''; }
    return mediaArt[key] || null;
  }
  /* 字/秒：与进度条的估算共用一套，别一个说 4.6 一个字、另一个说 5.6 */
  function listenCharsPerSec() { return Math.max(1, (clampRate(listen.rate) || 1) * 4.6); }
  /* 剩余时长怎么说：两分钟以内只报「不到 N 分钟」——这一段正好是进度条上
     看得见分秒的地方，再折成「约 1 分钟」会把 86 秒说少一半，反倒对不上；
     两分钟往上才进「约 N 分钟」的粗档，那时差几十秒没人会计较。 */
  function listenLeftDur(sec) {
    const s = Math.max(0, Number(sec) || 0);
    if (s < 60) return '不到 1 分钟';
    if (s < 120) return '不到 2 分钟';
    return '约 ' + durText(s);
  }
  /* 整卷还剩多久：本章剩的字（精确）+ 其余各章的字数合计，与进度条同一把尺子。
     其余章的字数直接数 contentCache 里的原始段落，不走 paragraphs()——
     那一趟会逐段跑正则净化与简繁转换，一千章的书全洗一遍要好几秒，
     而这里要的只是一个「约」。反过来，**只要有一章还算不出字数，整卷就不报时长**：
     拿「平均每章」乘剩余章数是编的，前几章是序、后几章是附录的卷会差出半小时。
     算出来的和按「书 + 从哪章起」缓存，翻页、换章才重算，不跟着每秒的进度重来。 */
  function listenRestChars(b, ch) {
    const key = b.id + ':' + ch;
    if (listen.restKey === key) return listen.restChars;
    listen.restKey = key; listen.restChars = -1;
    const rec = contentCache[b.id];
    const total = chapterList(b).length;
    let n = 0;
    for (let c = ch + 1; c <= total; c += 1) {
      const item = rec && rec.chapters && rec.chapters[c - 1];
      let ps = (item && item.paras && item.paras.length) ? item.paras : null;
      if (!ps && !b.local) {
        let sync = null;
        try { sync = SRC.getChapterSync(b.id, c); } catch (e) { sync = null; }
        if (sync && sync.length) ps = sync;
      }
      if (!ps) { listen.restChars = -1; return -1; }
      for (let i = 0; i < ps.length; i += 1) n += String(ps[i] || '').length + 1;
    }
    listen.restChars = n;
    return n;
  }
  /* 整卷时长不进「不到 N 分钟」那个细档：那是给本章收尾用的，
     一卷听完起码几十分钟，说「约 1 小时 20 分」才像句话 */
  function listenBookDur(sec) {
    const s = Math.max(0, Number(sec) || 0);
    return s < 120 ? listenLeftDur(s) : '约 ' + durText(s);
  }
  /* 章名底下那一行：这一章还剩多久，这一卷还剩几章、听完大概还要多久。
     时长拿 listenCharsPerSec() 折算——与进度条右边那个总时长同一把尺子，
     不另造一个估算（换语速时两边一起变，读者才不会觉得数字对不上）。 */
  function listenRestText() {
    if (!listen.active) return '';
    const b = getBook(listen.bookId);
    const chs = b ? chapterList(b) : [];
    const cps = listenCharsPerSec();
    const left = Math.max(0, String(listen.text || '').length - (Number(listen.charIndex) || 0));
    const bits = [left > 0 ? '本章还剩' + listenLeftDur(left / cps) : '本章已念完'];
    if (chs.length > listen.ch) {
      bits.push('本卷还剩 ' + (chs.length - listen.ch) + ' 章');
      const rest = b ? listenRestChars(b, listen.ch) : -1;
      if (rest > 0) bits.push('听完' + listenBookDur((left + rest) / cps));
    } else if (chs.length) bits.push('本卷最后一章');
    return bits.join(' · ');
  }
  /* 元数据只在换章、换卷时重建：每句都 new 一次 MediaMetadata，
     安卓上会把锁屏卡片刷得直闪。 */
  function listenMediaMeta() {
    if (!('mediaSession' in navigator)) return;
    const b = getBook(listen.bookId); if (!b) return;
    const key = listen.bookId + ':' + listen.ch;
    if (ui.mediaKey === key) return;
    const list = chapterList(b);
    const ch = list[Math.max(0, Math.min(list.length - 1, listen.ch - 1))] || {};
    const art = mediaArtwork(b);
    try {
      /* artwork 只能在构造时传：MediaMetadata.artwork 是只读的，
         构造完再赋值会被静默丢掉，锁屏上仍然是空白方块 */
      const init = {
        title: ch.title || ('第 ' + listen.ch + ' 章'),
        artist: b.author || '佚名',
        album: b.title || '墨卷'
      };
      if (art) init.artwork = [{ src: art, sizes: '512x512', type: 'image/png' }];
      navigator.mediaSession.metadata = new MediaMetadata(init);
      ui.mediaKey = key;
    } catch (e) { /* 老浏览器没有 MediaMetadata，就当没这层 */ }
  }
  /* 锁屏进度条：按「已念字数 / 全章字数」报位置。语速是估的，
     只求一个大致的位置感，不准也无妨——句子边缘的精确跳转在面板里。 */
  function listenMediaPos(force) {
    const ms = navigator.mediaSession;
    if (!ms || !ms.setPositionState) return;
    const total = listen.text ? listen.text.length : 0;
    if (!total) return;
    const now = Date.now();
    /* 每秒都报一次没意义，锁屏也不会画得那么勤；4 秒一次够用 */
    if (!force && now - (ui.mediaPosAt || 0) < 4000) return;
    ui.mediaPosAt = now;
    const cps = listenCharsPerSec();
    const dur = Math.max(2, total / cps);
    const pos = Math.min(dur, Math.max(0, (listen.charIndex || 0) / cps));
    try {
      ms.setPositionState({ duration: dur, position: pos, playbackRate: clampRate(listen.rate) || 1 });
    } catch (e) { /* 参数不合规就算了，锁屏进度条不重要到要打断朗读 */ }
  }
  /* 锁屏的「后退 15 秒」是时长，朗读里只有字符位置：按语速折成字数再找句首 */
  function listenSeekByChars(delta) {
    if (!listen.text || !listen.sents.length) return;
    const want = Math.max(0, Math.min(listen.text.length - 1, (listen.charIndex || 0) + delta));
    let hit = 0;
    listen.sents.forEach((sn, k) => { if (sn.start <= want) hit = k; });
    listen.sentIndex = hit;
    const hs = listen.sents[hit];
    listen.charIndex = hs ? hs.start : 0;
    listen.paraIndex = hs ? hs.para : 0;
    listenMediaPos(true);
    if (listen.playing) listenSpeak(true); else listenRenderDynamic();
  }
  /* 锁屏 / 通知栏 / 耳机按键：没有这层，手机一锁屏就断，还得掏出来点播放 */
  function listenMediaSession(on) {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!on) {
      ui.mediaKey = ''; ui.mediaPosAt = 0;
      try { ms.playbackState = 'paused'; ms.metadata = null; } catch (e) { /* 忽略 */ }
      ['play', 'pause', 'stop', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward'].forEach((k) => {
        try { ms.setActionHandler(k, null); } catch (e) { /* 忽略 */ }
      });
      return;
    }
    const b = getBook(listen.bookId); if (!b) return;
    listenMediaMeta();
    listenMediaPos(true);
    try {
      ms.setActionHandler('play', () => { if (!listen.playing) listenSpeak(true); });
      ms.setActionHandler('pause', () => listenPause());
      ms.setActionHandler('stop', () => listenStopAll());
      ms.setActionHandler('previoustrack', () => { if (listen.ch > 1) listenGoChapter(listen.ch - 1, true); });
      /* 下一章：最后一章上按「下一首」时，若听的是「连卷」，就顺着书架接下一卷——
         跟念完一章自动续章是同一套规矩，别让锁屏和面板各说各话。 */
      ms.setActionHandler('nexttrack', () => {
        const bb = getBook(listen.bookId); if (!bb) return;
        if (listen.ch < chapterList(bb).length) { listenGoChapter(listen.ch + 1, true); return; }
        if (listen.scope === 'series') { const nb = listenNextBook(listen.bookId); if (nb) listenGoBook(nb); }
      });
      /* 系统给的按钮写的是「15 秒」，那就真退 15 秒；原来一句一句挪，按一次只回去四秒 */
      ms.setActionHandler('seekbackward', (d) => {
        const sec = (d && Number(d.seekOffset)) || 15;
        listenSeekByChars(-Math.round(sec * listenCharsPerSec()));
      });
      ms.setActionHandler('seekforward', (d) => {
        const sec = (d && Number(d.seekOffset)) || 15;
        listenSeekByChars(Math.round(sec * listenCharsPerSec()));
      });
    } catch (e) { /* 忽略 */ }
  }
  /* 静音循环音轨：让系统认为页面正在放音，隐藏标签页/锁屏时不容易被挂起 */
  function listenKeepAlive(on) {
    if (on) {
      if (!keepAudio) {
        keepAudio = document.createElement('audio');
        keepAudio.src = SILENT_WAV;
        keepAudio.loop = true;
        keepAudio.volume = 0.01;
        keepAudio.setAttribute('playsinline', '');
        keepAudio.preload = 'auto';
        keepAudio.style.display = 'none';
        document.body.appendChild(keepAudio);
      }
      keepAudio.play().catch(() => { /* 静音播放被拦就随它 */ });
    } else if (keepAudio) {
      try { keepAudio.pause(); } catch (e) { /* 忽略 */ }
      keepAudio.remove();
      keepAudio = null;
    }
  }
  /* 边听边读时念到了下一章：正文还停在上一章，跟读就无从跟起，把它一起翻过去。
     只在阅读器正开着这一卷、且听卷是收起的迷你条状态时做——听卷页铺开时正文在背后
     看不见，翻它只是白白记一条翻章记录。 */
  function listenSyncReaderCh() {
    if (!listen.active || listen.expanded) return false;
    if (document.hidden || !$('#reader')) return false;
    if (readerRoot.dataset.currentBook !== listen.bookId) return false;
    if (Number(readerRoot.dataset.currentCh) === listen.ch) return false;
    go('reader/' + listen.bookId + '/' + listen.ch);
    /* 换到新章之后同样要落到「正在念的那一段」，不然正文停在章首、耳朵已经在后面 */
    listenAlignWhenReady();
    return true;
  }
  /* 把眼睛带到「正在念的这一句」。续听那一刻最要紧：耳朵已经跳到上次停的地方，
     正文却还停在几段之前（跟读关着时正文压根不动），一收起浮层就发现眼睛和耳朵
     不在同一处——只有一句 toast 说不清「到底是哪一句」。所以这里做一次归位：
     滚动模式把那段拉到中间，翻页模式翻到那一页，再在那段上铺一层青竹底。
     只归位这一次，之后跟不跟仍由「跟读 / 只出声」那个开关说了算。 */
  function listenAlignToSentence() {
    const b = getBook(listen.bookId); if (!b) return false;
    if (!listen.active || document.hidden || !$('#reader')) return false;
    if (state.settings.resumeMark === false) return false;
    if (readerRoot.dataset.currentBook !== b.id) return false;
    if (Number(readerRoot.dataset.currentCh) !== listen.ch) return false;
    const s = listen.sents[listen.sentIndex];
    const pi = s ? s.para : listen.paraIndex;
    if (readerFlipMode()) {
      /* 翻页模式的段号与滚动模式不同：flipItems 前两行是「书名 · 作者」与章标题，
         段 j 落在 idx = j + 2，所以这里是 pi + 1（pi 是 parts 里的段号，标题占 0） */
      if (flipState.id !== b.id || flipState.ch !== listen.ch) return false;
      const idx = Math.max(0, pi) + 1;
      let page = -1;
      for (let p = 0; p < flipState.pages.length; p += 1) {
        if (flipState.pages[p].some((it) => it.idx === idx)) { page = p; break; }
      }
      if (page < 0) return false;
      if (page !== flipState.page) { flipState.page = page; renderFlipPage(); }
      const fp = $('#flipPage'); if (!fp) return false;
      const host = fp.querySelector('[data-fi="' + idx + '"]');
      if (!host) return false;
      markListenStart(host);
      return true;
    }
    const paras = readerRoot.querySelectorAll('#readerBody .reader-paper p');
    /* parts[0] 是章标题，正文第一段对的是 p[0]，所以段号要减一 */
    const el = paras[Math.max(0, pi - 1)];
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { el.scrollIntoView(); }
    markListenStart(el);
    return true;
  }
  /* 收起浮层那一刻往往正赶上换章：正文是异步画出来的，点下「收起」时新章还没排完。
     所以在正文真正确认是这一卷这一章之后才归位，最多等两秒；中途又把浮层铺开、
     或者正文根本不是这一卷，就放弃——不在错的页面上标错的段。 */
  function listenAlignWhenReady() {
    let left = 34;
    const step = () => {
      if (!listen.active || listen.expanded) return;
      if (!$('#reader') || readerRoot.dataset.currentBook !== listen.bookId) return;
      if (Number(readerRoot.dataset.currentCh) !== listen.ch) {
        left -= 1;
        if (left > 0) setTimeout(step, 60);
        return;
      }
      listenAlignToSentence();
    };
    step();
  }
  async function listenGoChapter(ch, autoplay) {
    const b = getBook(listen.bookId); if (!b) return;
    const target = Math.max(1, Math.min(chapterList(b).length, ch));
    const prev = listen.ch;
    listen.ch = target;
    /* 在线书换到还没取回来的章节：先说一声在取，别停在新章名 + 旧音频那种半吊子状态；
       实在取不回来也得老实承认，否则就成了「一键没声」的假播放。 */
    if (!b.local && !hasChapterBody(b, target)) {
      listen.busy = true;
      listen.charIndex = 0; listen.paraIndex = 0;
      renderListen();
      await ensureChapter(b, target);
      listen.busy = false;
      if (!listen.active) return;
    }
    if (!hasChapterBody(b, target)) {
      listen.ch = prev;
      listen.playing = false;
      listen.stall = 0;
      listenReleaseWakeLock();
      renderListen();
      toast(b.local ? '这一章没有可朗读的内容' : '这一章没取回来，连上网络再试');
      return;
    }
    listenLoadText();
    if (state.listenPos) delete state.listenPos[listen.bookId]; /* 换章从头听 */
    listen.handoff = null; /* 自己动手换了章，「连卷接过来」那句话就不作数了 */
    listen.trailEnd = false; /* 收尾小结算翻篇：又念起来了，不必再交代上一程 */
    save();
    renderListen();
    /* renderListen 会把播报节点整个换掉，所以这句要放在它后面 */
    const meta = chapterList(b)[target - 1] || {};
    listenAnnounce('第 ' + target + ' 章' + (meta.title ? '，' + meta.title : ''));
    listenSyncReaderCh();
    if (autoplay || listen.playing) listenSpeak(false);
    else listenRenderDynamic();
  }
  /* 听卷页自己的读屏播报。阅读器那个 #readerAnnounce 在听卷打开时整块是 inert 的，
     念不出来——换章、改范围、设定时这些只弹 toast 的动作，读屏用户等于什么都没收到。 */
  function listenAnnounce(text) {
    if (!text) return;
    const el = $('#listenAnnounce');
    if (el) el.textContent = '';
    setTimeout(() => {
      const live = $('#listenAnnounce');
      if (live && listen.active) live.textContent = text;
    }, 30);
  }
  function listenShell(b) {
    const chs = chapterList(b);
    return `<div class="listen" id="listen" tabindex="-1" role="dialog" aria-modal="true"
        aria-label="听卷 · ${esc(b.title)}" data-paper="${state.settings.paper}">
      <div class="listen-top">
        <button class="icon-btn" data-action="listen-minimize" title="收起听卷（继续播放）" aria-label="收起听卷，继续播放">${icon('close')}</button>
        <div class="listen-top-title">听 卷 · ${esc(b.title)}</div>
        <button class="icon-btn" data-action="listen-minimize" title="收起，边听边读" aria-label="收起，边听边读">${icon('minimize')}</button>
      </div>
      <div class="sr-announce" id="listenAnnounce" role="status" aria-live="polite" aria-atomic="true"></div>
      <div class="listen-main">
        <div class="listen-cover" id="listenCover">${coverHtml(b)}</div>
        <div class="listen-book">${esc(b.title)}</div>
        <div class="listen-author">${esc(b.author || '佚名')}</div>
        ${listen.handoff && listen.handoff.title ? `<div class="listen-handoff" id="listenHandoff">
          上一卷《${esc(listen.handoff.title)}》已念完 · ${listen.handoff.resume
            ? '接着上次听到的第 ' + listen.handoff.ch + ' 章' : '这卷从第 ' + listen.handoff.ch + ' 章起'}</div>` : ''}
        <div class="listen-chapter" id="listenChapter">${esc(chs[listen.ch - 1].title)}</div>
        <div class="listen-rest" id="listenRest"></div>
        ${listen.trailEnd && (listen.trail || []).length >= 2 ? `<div class="listen-trail" id="listenTrail">
          连卷念完 ${listen.trail.length} 卷 · ${esc(trailNames(listen.trail))}</div>` : ''}
        <div class="listen-lyric" id="listenLyric"></div>
      </div>
      <div class="listen-bottom">
        <div class="listen-bookbar" id="listenBookBar" hidden>
          <span class="lbb-cap">本卷</span>
          <span class="lbb-track" id="lpBookTrack"><i id="lpBookBar"></i></span>
          <span class="lbb-pct" id="lpBookPct"></span>
        </div>
        <div class="listen-progress">
          <span id="lpNow">00:00</span>
          <div class="progress-line" data-action="listen-seek" id="lpTrack" role="slider" tabindex="0"
            aria-label="朗读进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="0%"><i id="lpBar"></i></div>
          <span id="lpTotal">--:--</span>
        </div>
        <div class="listen-buttons">
          <button class="icon-btn lg" data-action="listen-prev" title="上一章" aria-label="上一章">${icon('stepback')}</button>
          <button class="listen-play" data-action="listen-toggle" id="listenPlay"
            aria-label="${listen.playing ? '暂停' : '播放'}">${icon(listen.playing ? 'pause' : 'play', 'ic-lg')}</button>
          <button class="icon-btn lg" data-action="listen-next" title="下一章" aria-label="下一章">${icon('stepforward')}</button>
        </div>
        <div class="listen-tools">
          <button data-action="listen-panel" data-val="rate" id="ltRate">语速 ${fmtRate(listen.rate)}×</button>
          <button data-action="listen-panel" data-val="voice">音色</button>
          <i class="lt-break" aria-hidden="true"></i>
          <button data-action="listen-panel" data-val="where" id="ltWhere" title="朗读范围与定时停止">听到哪 · ${scopeName(listen.scope)}</button>
          <button data-action="listen-panel" data-val="catalog">目录</button>
        </div>
        <div id="listenPanel" class="listen-panel" hidden></div>
      </div>
    </div>
    <div class="listen-mini" id="listenMini" hidden>
      <button class="lm-close" data-action="listen-close" title="停止听书" aria-label="停止听书">${icon('close', 'ic-sm')}</button>
      <div class="lm-ball" data-action="listen-expand" title="展开听卷">
        <div class="lm-cover">${coverHtml(b)}</div>
        <button class="lm-play" data-action="listen-toggle" id="lmPlay" title="播放 / 暂停">${icon(listen.playing ? 'pause' : 'play')}</button>
        <span class="lm-timer" id="lmTimer" hidden></span>
      </div>
    </div>`;
  }
  function renderListen() {
    const b = getBook(listen.bookId); if (!b || !listen.active) return;
    let root = $('#listenRoot');
    if (!root) { root = document.createElement('div'); root.id = 'listenRoot'; document.body.appendChild(root); }
    root.innerHTML = listenShell(b);
    lyricKey = ''; /* 外壳刚换过，中间那块字是新节点，得允许它再画一次 */
    const l = $('#listen'), m = $('#listenMini');
    if (l) l.hidden = !listen.expanded;
    if (m) {
      m.hidden = listen.expanded;
      if (!listen.expanded) {
        if (state.listenMiniPos) {
          /* 用户拖到了自己喜欢的位置，尊重之 */
          m.style.left = state.listenMiniPos.left + 'px';
          m.style.top = state.listenMiniPos.top + 'px';
          m.style.right = 'auto';
          m.style.bottom = 'auto';
        } else {
          /* 默认左下角：浮在底部工具区 / 底部导航之上，别盖住入口 */
          const rb = $('#readerBottom'), bn = $('#bottomNav');
          m.style.left = ''; m.style.right = ''; m.style.top = '';
          m.style.bottom = (rb || bn)
            ? `calc(${Math.ceil((rb || bn).getBoundingClientRect().height)}px + 10px + env(safe-area-inset-bottom))`
            : '';
        }
      } else {
        m.style.bottom = '';
      }
      setupMiniDrag();
    }
    listenRenderDynamic();
    if (listen.active) listenMediaSession(true);
    syncListenInert();
    /* 展开成全屏听卷页时把焦点交给它，不然键盘/spell 还停在背后的阅读器上 */
    if (listen.expanded && l && !l.hidden && !l.contains(document.activeElement)) {
      l.focus({ preventScroll: true });
    }
  }
  /* 听卷页展开时铺满整屏（fixed inset:0），背后内容照样在 Tab 序列与无障碍树里。
     这里按「是否展开」给主干让路；收起成迷你条就还回去。 */
  /* 跳到整章的第 ratio 段（0–1）：拖动进度条与键盘左右键共用。
     落到「句」的起点，不从半句话中间切。 */
  function listenSeekRatio(ratio) {
    if (!listen.text || !listen.sents.length) return;
    ratio = Math.max(0, Math.min(1, ratio || 0));
    const target = Math.floor(ratio * listen.text.length);
    let hit = 0;
    listen.sents.forEach((sn, k) => { if (sn.start <= target) hit = k; });
    listen.sentIndex = hit;
    const hs = listen.sents[hit];
    listen.charIndex = hs ? hs.start : 0;
    listen.paraIndex = hs ? hs.para : 0;
    listen.elapsed = ratio * (listen.text.length / Math.max(1, listen.rate * 4.6));
    /* 拖到哪儿就把账落到哪儿：底栏「本卷」那根条读的是记下的听位，
       不立刻落盘的话，本章条已经跳了、整卷条还停在旧地方，同屏两根条会打架 */
    listenCommitProgress(true);
    if (listen.playing) listenSpeak(true); else listenRenderDynamic();
  }
  function listenFullOpen() { return !!(listen.active && listen.expanded); }
  function syncListenInert() {
    const on = listenFullOpen();
    ['#view', '.topbar', '#bottomNav', '.sidebar'].forEach((sel) => {
      const el = $(sel); if (!el) return;
      if (on) { el.setAttribute('inert', ''); el.setAttribute('aria-hidden', 'true'); }
      else if (!readerRoot.dataset.currentBook) { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); }
    });
    const rd = $('#reader');
    if (rd) {
      if (on) { rd.setAttribute('inert', ''); rd.setAttribute('aria-hidden', 'true'); }
      else { rd.removeAttribute('inert'); rd.removeAttribute('aria-hidden'); }
    }
  }
  /* 悬浮球拖动：逐帧只写一次 transform（走合成层，不触发布局），
     宽高与活动范围在按下时量一次，避免「写样式→读 offsetWidth→再写」的强制重排 */
  function setupMiniDrag() {
    const mini = $('#listenMini'); if (!mini || mini.hidden) return;
    let startX = 0, startY = 0, originL = 0, originT = 0;
    let dragging = false, moved = false, pid = 0;
    let maxL = 0, maxT = 0, curL = 0, curT = 0, wantL = 0, wantT = 0, raf = 0;
    let saved = null;

    const paint = () => {
      raf = 0;
      if (curL === wantL && curT === wantT) return; /* 位置没动就别碰样式 */
      curL = wantL; curT = wantT;
      mini.style.transform = 'translate3d(' + (curL - originL) + 'px,' + (curT - originT) + 'px,0)';
    };
    /* 收尾时把最后一帧补上，否则松手会少走几个像素、看着像「粘」了一下 */
    const flush = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } paint(); };

    const onDown = (e) => {
      if (e.target.closest('.lm-close') || e.target.closest('.lm-play')) return; /* 按钮各自处理 */
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const r = mini.getBoundingClientRect();
      saved = { left: mini.style.left, top: mini.style.top, right: mini.style.right, bottom: mini.style.bottom };
      dragging = true; moved = false; pid = e.pointerId;
      /* 先把 right/bottom 定位换成 left/top，拖动期间只用 transform 推着走 */
      mini.style.left = r.left + 'px'; mini.style.top = r.top + 'px';
      mini.style.right = 'auto'; mini.style.bottom = 'auto';
      mini.style.transform = 'translate3d(0,0,0)';
      originL = curL = wantL = r.left;
      originT = curT = wantT = r.top;
      maxL = Math.max(4, window.innerWidth - r.width - 4);
      maxT = Math.max(4, window.innerHeight - r.height - 4);
      startX = e.clientX; startY = e.clientY;
      listen.dragging = true;
      mini.classList.add('dragging');
      try { mini.setPointerCapture(pid); } catch (_) {}
    };

    const onMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 6) moved = true;
      if (!moved) return;
      wantL = Math.max(4, Math.min(maxL, originL + dx));
      wantT = Math.max(4, Math.min(maxT, originT + dy));
      if (!raf) raf = requestAnimationFrame(paint); /* 一帧只画一次，高刷屏也不重复干活 */
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      listen.dragging = false;
      try { mini.releasePointerCapture(pid); } catch (_) {}
      mini.classList.remove('dragging');
      if (!moved) {
        /* 只是点了一下：样式原封不动退回去，别把响应式定位改成死坐标 */
        if (saved) { mini.style.left = saved.left; mini.style.top = saved.top; mini.style.right = saved.right; mini.style.bottom = saved.bottom; }
        mini.style.transform = '';
        return;
      }
      /* 把 transform 的最终位移落回 left/top，同一帧内完成，不会闪 */
      flush();
      mini.style.left = curL + 'px';
      mini.style.top = curT + 'px';
      mini.style.transform = '';
      state.listenMiniPos = { left: Math.round(curL), top: Math.round(curT) };
      save();
      /* 拖完这次 click 别误触“展开” */
      mini.addEventListener('click', (ev) => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
    };

    mini.addEventListener('pointerdown', onDown);
    mini.addEventListener('pointermove', onMove);
    mini.addEventListener('pointerup', onUp);
    mini.addEventListener('pointercancel', onUp);
  }
  function listenPanel(kind) {
    const p = $('#listenPanel'); if (!p) return;
    p.dataset.kind = kind;
    p.hidden = false;
    const head = (t) => `<div class="lp-head"><span>${t}</span><button class="icon-btn" data-action="listen-panel-close" title="关闭">${icon('close', 'ic-sm')}</button></div>`;
    if (kind === 'rate') {
      const b = getBook(listen.bookId);
      const on = !!state.settings.ratePerBook;
      const own = on ? bookRateOf(listen.bookId) : 0;
      const who = b ? '《' + esc(b.title) + '》' : '这一卷';
      const note = !on
        ? '关着：所有卷共用一个语速，在墨斋设置里调'
        : (own
          ? who + '记着 ' + fmtRate(own) + '×；关掉就回到全局 ' + fmtRate(state.settings.rate) + '×'
          : who + '还没单独调过，在这里调一次就记下');
      p.innerHTML = head('朗读语速') + rateSliderHtml(listen.rate, '按住圆点拖动 · 0.5× ~ 3×', 'book')
        + `<div class="lp-group">这一卷</div>
        <div class="lp-rbook">
          <div class="lp-rbook-txt"><b>按卷记语速</b><small>${note}</small></div>
          <button class="switch ${on ? 'on' : ''}" data-action="toggle-rate-book" role="switch"
            aria-checked="${on}" aria-label="按卷记语速"></button>
        </div>`;
    } else if (kind === 'voice') {
      const g = listenVoiceGroups();
      const vs = g.zh.length ? g.zh : g.other;
      const allMeh = vs.length && vs.every((v) => voiceTier(v) === 2);
      const vv = VOICE();
      const onlineLabel = vv ? vv.activeLabel() : '';
      const onlineBtn = `<button class="lp-online ${onlineLabel ? 'on' : ''}" data-action="voice-config">${onlineLabel ? '在线音色 · ' + esc(onlineLabel) : '启用在线音色（需自备 key）'}${icon('right', 'ic-sm')}</button>`;
      const tip = onlineLabel
        ? ''
        : (!vs.length
          ? '<div class="lp-empty">没有检测到可用语音，可在系统设置里安装中文语音包</div>'
          : (allMeh ? '<div class="lp-empty">这台设备只装了早期机械音，念白话尚可、念文言会比较生硬。上面可以启用在线音色，或者装一个自然语音包。</div>' : ''));
      /* 每个音色右侧给一个试听键：标签只有「女声 · 自然」，实际嗓音还得听一耳朵才准 */
      const slot = listen.slot === 'dia' && listen.voice2URI ? 'dia' : 'nar';
      const curURI = slot === 'dia' ? listen.voice2URI : listen.voiceURI;
      const row = (v, no) => `<div class="lp-row">
          <button class="lp-item ${curURI === v.voiceURI ? 'active' : ''}" data-action="listen-voice" data-val="${esc(v.voiceURI)}" title="${esc(v.name)}">${voiceLabel(v)}<small>${voiceLangShort(v)} · ${no + 1}</small></button>
          <button class="lp-try" data-action="listen-voice-try" data-val="${esc(v.voiceURI)}" title="试听这个音色">${icon('volume', 'ic-sm')}</button>
        </div>`;
      const group = (title, list) => list.length
        ? `<div class="lp-group">${title}</div><div class="lp-list">${list.map(row).join('')}</div>`
        : '';
      /* 分角色：引号里的话换一个音色念。只有设备里至少两个中文音色时才有意义，
         否则点「对话」也挑不出不同的声音，白占一行。 */
      const nameOf = (uri) => {
        const hit = vs.concat(g.other).find((x) => x.voiceURI === uri);
        return hit ? voiceLabel(hit) : '未选';
      };
      const dualReady = vs.length >= 2;
      /* 在线音色没有「设备语音包」这一层，对话音色存在配置里（voice2），
         所以这一栏换成「关 / 打开设置」，别把系统音色的三档直接搬过来。 */
      const pair = listenOnlinePair();
      const pairOn = !!(pair && pair.dia && pair.dia !== pair.main);
      const slotBar = onlineLabel
        ? `<div class="lp-group">分角色朗读</div><div class="rs-pills lp-slots lp-slots-2">
            <button class="rs-pill ${pairOn ? '' : 'active'}" data-action="listen-slot-online" data-val="off">关闭<small>一个音色念全篇</small></button>
            <button class="rs-pill ${pairOn ? 'active' : ''}" data-action="listen-slot-online" data-val="pick">对话换嗓<small>${pairOn ? esc(vv.labelOf(pair.provider, pair.dia).split(' · ')[0]) : '未选音色'}</small></button>
          </div>
          <div class="lp-empty">对白音色在「在线音色」里选；选了之后引号里的话自动换那个嗓子，旁白不变。</div>`
        : dualReady
        ? `<div class="lp-group">分角色朗读</div><div class="rs-pills lp-slots">
            <button class="rs-pill ${!listen.voice2URI ? 'active' : ''}" data-action="listen-slot" data-val="off">关闭<small>一个音色念全篇</small></button>
            <button class="rs-pill ${listen.voice2URI && slot === 'nar' ? 'active' : ''}" data-action="listen-slot" data-val="nar">旁白<small>${esc(nameOf(listen.voiceURI))}</small></button>
            <button class="rs-pill ${listen.voice2URI && slot === 'dia' ? 'active' : ''}" data-action="listen-slot" data-val="dia">对话<small>${listen.voice2URI ? esc(nameOf(listen.voice2URI)) : '引号里的话'}</small></button>
          </div>`
        : '';
      /* 提示放列表上方：面板高度有限，放下面要滚动才看得见 */
      p.innerHTML = head('音色 · ' + (g.zh.length + g.other.length) + ' 个') + onlineBtn + slotBar + tip
        + group('中文音色', g.zh)
        + group(g.zh.length ? '其它语言' : '音色', g.other)
        + (g.other.length && g.zh.length ? '<div class="lp-empty">文言文建议用中文音色；其它语言念中文会走音。</div>' : '');
    } else if (kind === 'where') {
      /* 「范围」和「定时」其实都在回答「听到哪儿停」：一个管念到哪一章收，一个管念到几点收。
         以前一个是一键切换、一个藏在面板里，两处找、两套操作。合成一页，各自带上说明。 */
      const scopePills = [['chapter', '本章', '念完这章就停'], ['book', '本卷', '接着念下一章'], ['series', '连卷', '念完接着下一卷']].map(([k, l, tip]) =>
        `<button class="rs-pill ${listen.scope === k ? 'active' : ''}" data-action="listen-scope" data-val="${k}" aria-pressed="${listen.scope === k}">${l}<small>${tip}</small></button>`).join('');
      const timerPills = [[0, '不开启'], [15, '15 分钟'], [30, '30 分钟'], [45, '45 分钟'], [60, '60 分钟'], [90, '90 分钟']].map(([m, l]) =>
        `<button class="rs-pill ${listen.timerMin === m ? 'active' : ''}" data-action="listen-timer" data-val="${m}" aria-pressed="${listen.timerMin === m}">${l}</button>`).join('');
      /* 跟读：边听边看时正文要不要跟着挪。有人听书是为了让眼睛歇着、手里干别的，
         替他滚动反而是打扰；也有人正对着屏读，句子跑出视野就没法跟。做成明摆的开关。 */
      const fOn = listenFollowOn();
      const followPills = `<div class="lp-group">边听边看</div><div class="rs-pills lp-follow-pills">
        <button class="rs-pill ${fOn ? 'active' : ''}" data-action="listen-follow" data-val="on" aria-pressed="${fOn}">跟读<small>念到哪句，正文跟到哪句</small></button>
        <button class="rs-pill ${!fOn ? 'active' : ''}" data-action="listen-follow" data-val="off" aria-pressed="${!fOn}">只出声<small>正文不动，自己看自己的</small></button>
      </div>`;
      p.innerHTML = head('听到哪儿')
        + '<div class="lp-group">朗读范围</div><div class="rs-pills lp-where-scope">' + scopePills + '</div>'
        + followPills
        + '<div class="lp-group">定时停止</div>'
        + `<div class="lp-empty" id="ltTimerLeft">${listenTimerLeftText()}</div>`
        + '<div class="rs-pills">' + timerPills + '</div>';
    } else {
      const b = getBook(listen.bookId);
      p.innerHTML = head('目录 · 共 ' + chapterList(b).length + ' 章') +
        `<div class="lp-list">${chapterList(b).map((c, i) =>
          `<button class="lp-item ${i + 1 === listen.ch ? 'active' : ''}" data-action="listen-chapter" data-val="${i + 1}">${esc(c.title)}</button>`).join('')}</div>`;
    }
  }
  /* ---------- 听卷音色：在线音色配置（可选，自备 key） ---------- */
  const VOICE_PROVIDERS = [['local', '系统语音'], ['azure', 'Azure'], ['openai', 'OpenAI 兼容']];
  function voiceField(label, inner) { return `<label class="vf-row"><span>${label}</span>${inner}</label>`; }
  /* 合成过的句子会存下来：同一句不再计费，听过的章节断网也能重听 */
  function voiceCacheRow() {
    return `<div class="vf-cache"><span id="vfCacheSize">听书音频缓存：统计中…</span>
      <button class="btn btn-ghost btn-sm" data-action="voice-clear-audio">清除</button></div>`;
  }
  function voiceCacheInfo() {
    const el = document.getElementById('vfCacheSize');
    if (!el) return;
    /* 只统计大小，别把上百 MB 音频整批读回内存：用游标逐条累加 */
    openAudioDB().then((db) => {
      if (!db) { el.textContent = '听书音频缓存：不可用'; return; }
      let n = 0, sz = 0;
      const cur = db.transaction('clips', 'readonly').objectStore('clips').openCursor();
      cur.onsuccess = (ev) => {
        const c = ev.target.result;
        if (!c) {
          try { db.close(); } catch (_) {}
          el.textContent = n
            ? '听书音频缓存：' + n + ' 句 · '
              + (sz >= 1048576 ? (sz / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(sz / 1024)) + ' KB')
            : '听书音频缓存：还没有';
          return;
        }
        n += 1;
        sz += c.value && c.value.blob ? c.value.blob.size : 0;
        c.continue();
      };
      cur.onerror = () => {
        try { db.close(); } catch (_) {}
        el.textContent = '听书音频缓存：统计失败';
      };
    }).catch(() => { el.textContent = '听书音频缓存：不可用'; });
  }
  function voiceModalHtml() {
    const v = VOICE(); if (!v) return '';
    const c = v.getConfig();
    const p = c.provider;
    /* 对话音色：留空＝不分角色。和旁白选同一个时按单音色念，保存后会提示。 */
    const v2sel = (cur, list) => `<select id="vfVoice2"><option value="">不启用 · 一个音色念全篇</option>${
      list.map(([id, label]) => `<option value="${id}" ${cur === id ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
    let body = '';
    if (p === 'local') {
      body = '<p class="vf-note">用设备自带的语音，零流量、离线可用。音色取决于系统装了什么语音包。想在听卷界面看这台设备具体有哪几个音色，打开「音色」面板就行。</p>';
    } else if (p === 'azure') {
      body = voiceField('区域', `<select id="vfRegion">${['eastasia', 'southeastasia', 'eastus', 'westus2', 'japaneast', 'northeurope'].map((r) => `<option ${c.azure.region === r ? 'selected' : ''}>${r}</option>`).join('')}</select>`)
        + voiceField('密钥', `<input id="vfKey" type="password" autocomplete="off" placeholder="Azure 语音服务的密钥" value="${esc(c.azure.key)}">`)
        + voiceField('音色', `<select id="vfVoice">${v.AZURE_VOICES.map(([id, label]) => `<option value="${id}" ${c.azure.voice === id ? 'selected' : ''}>${label}</option>`).join('')}</select>`)
        + voiceField('对话音色', v2sel(c.azure.voice2, v.AZURE_VOICES))
        + '<p class="vf-note">Azure 每月 50 万字符免费，按一章八千字算够听六十多章。选一个「对话音色」，引号里的话就换那个嗓子念；分角色时每句单独合成，同一个句子旁白与对白各算一次字符。密钥只存在这台设备的浏览器里，不会上传到任何地方。</p>'
        + voiceCacheRow();
    } else {
      body = voiceField('接口地址', `<input id="vfBase" type="url" placeholder="https://api.openai.com/v1" value="${esc(c.openai.base)}">`)
        + voiceField('密钥', `<input id="vfKey" type="password" autocomplete="off" placeholder="sk-..." value="${esc(c.openai.key)}">`)
        + voiceField('模型', `<input id="vfModel" placeholder="tts-1" value="${esc(c.openai.model)}">`)
        + voiceField('音色', `<select id="vfVoice">${v.OPENAI_VOICES.map(([id, label]) => `<option value="${id}" ${c.openai.voice === id ? 'selected' : ''}>${label}</option>`).join('')}</select>`)
        + voiceField('对话音色', v2sel(c.openai.voice2, v.OPENAI_VOICES))
        + '<p class="vf-note">任何兼容 OpenAI <code>/audio/speech</code> 的服务都能填，接口地址写到 <code>/v1</code> 那一层。选一个「对话音色」，引号里的话就换那个嗓子念；分角色时每句单独合成，按句计费。密钥只存在这台设备上。</p>'
        + voiceCacheRow();
    }
    return `<div class="as-head"><b>听卷音色</b><button class="icon-btn" data-action="close-voice-config" title="关闭">${icon('close')}</button></div>
      <div class="as-body">
        <div class="vf-seg">${VOICE_PROVIDERS.map(([k, l]) => `<button class="${p === k ? 'active' : ''}" data-action="voice-provider" data-val="${k}">${l}</button>`).join('')}</div>
        ${body}
      </div>
      <div class="as-foot" style="gap:8px">
        <button class="btn btn-ghost btn-sm" data-action="voice-test">试听一句</button>
        <button class="btn btn-primary btn-sm" data-action="voice-save">保存</button>
      </div>`;
  }
  function renderVoiceModal() {
    const root = $('#voiceModal');
    if (!root) return;
    root.innerHTML = `<div class="modal-backdrop" data-action="close-voice-config"></div><div class="action-sheet">${voiceModalHtml()}</div>`;
  }
  function openVoiceConfig() {
    if (!VOICE()) { toast('语音模块没加载'); return; }
    let root = $('#voiceModal');
    if (!root) { root = document.createElement('div'); root.id = 'voiceModal'; document.body.appendChild(root); }
    renderVoiceModal();
    root.hidden = false;
    document.body.style.overflow = 'hidden';
    voiceCacheInfo();
  }
  function closeVoiceConfig() {
    const root = $('#voiceModal'); if (root) root.remove();
    document.body.style.overflow = (listen.active || $('#reader')) ? 'hidden' : '';
  }
  /* 老模块 / 测试桩的 setConfig 直接返回 cfg，按成功处理；新模块返回 {saved, locked} */
  function voiceSaveResult(r) {
    if (!r) return { saved: false, locked: false };
    if (typeof r.saved === 'boolean') return { saved: r.saved, locked: !!r.locked };
    return { saved: true, locked: false };
  }
  function voiceSaveWarn(locked, form) {
    toast(locked
      ? '在线音色读坏的内容还没留底：先在回执里点「下载原始内容」，收好之后才能改音色'
      : '音色没能存进本机：本机空间不足，这次改动重启会丢；'
        + (form === false ? '腾出空间后再试一次' : '表单留着，可以再试一次'));
  }
  /* 只把表单里当前这一家的值写回去，切服务商时不丢已填的 key */
  function voiceSaveForm() {
    const v = VOICE(); if (!v) return null;
    const c = v.getConfig();
    const g = (id) => { const el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
    const patch = { provider: c.provider };
    if (c.provider === 'azure') {
      const main = g('vfVoice') || 'zh-CN-XiaoxiaoNeural';
      patch.azure = { region: g('vfRegion') || 'eastasia', key: g('vfKey'), voice: main, voice2: g('vfVoice2') };
    } else if (c.provider === 'openai') {
      const main = g('vfVoice') || 'alloy';
      patch.openai = { base: g('vfBase') || 'https://api.openai.com/v1', key: g('vfKey'), model: g('vfModel') || 'tts-1', voice: main, voice2: g('vfVoice2') };
    }
    const res = voiceSaveResult(v.setConfig(patch));
    if (!res.saved) return res; /* 没存下就别再拿旧值说话，免得把失败提示盖掉 */
    /* 对话音色与旁白撞成同一个，等于没分角色：说一声，别让用户以为坏了 */
    const now = v.getConfig();
    const cfg = now.provider === 'azure' ? now.azure : now.openai;
    if (cfg.voice2 && cfg.voice2 === cfg.voice) {
      toast('对话音色与旁白相同，仍按一个音色念');
    }
    return res;
  }
  /* 「听到哪儿」面板里那一行说明：每秒跟着走，别让「还剩 14:31」定在那儿不动 */
  function listenTimerLeftText() {
    if (!listen.timerMin) return '睡前听一段，到点会等这一句念完再停，不会硬断在半句上';
    if (listen.fadeOut) return '正在收尾，这一句念完就停';
    const left = Math.max(0, (listen.timerAt - Date.now()) / 1000);
    return '还剩 ' + fmtTime(left) + '，到点会等这一句念完再停';
  }
  /* 定时到点。
     原来是用一个 setTimeout 一次排满整段时长，两个隐患：手机切后台 / 锁屏时定时器会被
     节流或冻结，到点早过了才醒；暂停时 fadeOut 被取消，定时却再也不会重新武装，
     按钮就一直卡在「定时 0 分」。改成每秒巡检 timerAt，慢一秒但不会丢。 */
  function listenTimerCheck() {
    if (!listen.active || !listen.timerMin || !listen.timerAt || listen.fadeOut) return;
    if (Date.now() < listen.timerAt) return;
    if (!listen.playing) {
      /* 早就暂停了，本来就没声可停：悄悄把定时清掉，别留一个 0 分的幽灵 */
      listen.timerMin = 0; listen.timerAt = 0;
      listenRenderDynamic();
      return;
    }
    listen.fadeOut = true;
    toast('定时到了，等这一句念完就收');
    listenAnnounce('定时到了，这一句念完就停');
    listenRenderDynamic();
    /* 超长句兜底：15 秒后无论如何收尾，避免一直停不下来 */
    listenFadeTimer = setTimeout(() => { if (listen.active && listen.fadeOut) listenFinishFade(); }, 15000);
  }
  /* 定时到点不硬断：等当前这句自然念完再收尾；15 秒兜底防超长句卡住 */
  function listenFinishFade() {
    clearTimeout(listenFadeTimer); listenFadeTimer = null;
    clearTimeout(listenReviveTimer); listenReviveTimer = null;
    if (!listen.fadeOut || !listen.active) return;
    listen.fadeOut = false;
    ttsGen += 1;
    try { if (speechOK()) speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
    listenDropAudio();
    if (listen.startedAt) { listen.elapsed += (Date.now() - listen.startedAt) / 1000; listen.startedAt = 0; }
    listen.timerMin = 0; listen.timerAt = 0;
    listen.playing = false;
    listenReleaseWakeLock();
    listenCommitProgress();
    /* timerMin / fadeOut 都已归零，这一句刷新会把底栏键从「即将收卷」还原成范围文案 */
    listenRenderDynamic();
    toast('定时结束，听卷已收');
  }
  function listenStopAll() {
    clearTimeout(listenFadeTimer); listenFadeTimer = null; listen.fadeOut = false;
    clearTimeout(listenReviveTimer); listenReviveTimer = null;
    ttsGen += 1;
    try { if (speechOK()) speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
    clearTimeout(listenTimer); clearInterval(listenTick);
    listenDropAudio();
    listenCommitProgress(true); /* 强制补上最后一句，别被 1.2s 节流吃掉 */
    /* 收听这一刀同样要切干净：此刻 active 还是 true，这次结算只把起点拨到
       现在、不往读墨里记（听的那段已由 listenAddSecond 记过），
       紧接着的 active=false 之后，阅读器再结算就是从零开始 */
    if (readerSession) accrueReadTime(Date.now());
    listen.active = false; listen.playing = false; listen.expanded = true;
    listen.pausedByHide = false;
    listen.trail = []; listen.trailIds = []; listen.trailEnd = false; /* 这一程到此为止 */
    listen.timerMin = 0; listen.timerAt = 0;
    listenMediaSession(false);
    listenKeepAlive(false);
    const l = $('#listenRoot'); if (l) l.remove();
    const t = $('#ttsBtn'); if (t) t.classList.remove('tts-on');
    if (lastLP) { try { lastLP.classList.remove('lp-active'); lastLP.classList.remove('lp-follow'); } catch (e) { /* 忽略 */ } lastLP = null; }
    $$('#flipPage .lp-active').forEach((el) => el.classList.remove('lp-active'));
    lpClearSentence();
    listenReleaseWakeLock();
    document.body.style.overflow = listen.prevOverflow || '';
    /* 听卷页撤了，把背后被它让开的阅读器 / 页面收回来 */
    syncListenInert();
  }
  async function openListen(id, ch, atChar) {
    const b = getBook(id); if (!b) return;
    if (!speechOK()) { toast('当前浏览器不支持语音朗读'); return; }
    if (b.local && !contentCache[id]) {
      try { const rec = await loadContent(id); if (rec && rec.chapters) { contentCache[id] = rec; cacheTouch(id); } } catch (e) { /* 忽略 */ }
    }
    if (!listen.active) {
      /* 开听这一刀要切在「读墨」与「听墨」之间：先把此前用眼睛读的那一段结算掉，
         否则它会在 active 变 true 后的第一次结算里被当成「听着的时间」跳过，白白丢掉 */
      if (readerSession) accrueReadTime(Date.now());
      listen.prevOverflow = document.body.style.overflow;
      try { history.pushState({ mojuanListen: true }, ''); } catch (e) { /* 忽略 */ }
    }
    listen.active = true; listen.expanded = true;
    listen.handoff = null; /* 从头开一卷：跟连卷接过来的那一卷无关了 */
    listen.trail = [b.title]; listen.trailIds = [id]; listen.trailEnd = false; /* 这一程从这本书算起 */
    listen.runCh = 0; listen.runSec = 0;
    listen.bookId = id; listen.ch = Math.max(1, Math.min(chapterList(b).length, ch || (state.progress[id] || {}).ch || 1));
    if (!b.local && !hasChapterBody(b, listen.ch)) {
      await ensureChapter(b, listen.ch);
      listen.ch = Math.max(1, Math.min(chapterList(b).length, listen.ch));
    }
    /* 按卷记语速开着时，这一卷有自己的一套就先用它 */
    listen.rate = clampRate((state.settings.ratePerBook && bookRateOf(id)) || state.settings.rate);
    listen.scope = SCOPES.indexOf(state.listenScope) >= 0 ? state.listenScope : 'book';
    listen.voiceURI = state.settings.voiceURI || '';
    listen.voice2URI = state.settings.voice2URI || '';
    /* 每次重新打开听卷都再试一次在线音色，别因为上次失败就永远不用 */
    listen.remoteOff = false;
    remoteWarned = false;
    /* 正文没到手时别开卷：原来会把「这一章暂未取到正文」的提示当成正文念出来 */
    if (!hasChapterBody(b, listen.ch)) {
      listen.active = false;
      document.body.style.overflow = listen.prevOverflow || '';
      toast(b.local ? '这一章没有可朗读的内容' : '这一章还没取回正文，先到目录里重新取回');
      return;
    }
    listenLoadText();
    /* 起点有两个来源：
       1) 调用方指了个字位（选中一段点「听」）——就从那一个字所在的那句念起，
          选到半句也从这句的头念起，不从半句中间开口；
       2) 没指——同一章有听位就从上次那一句接着听，听完的从头来。 */
    let fromChar = -1;
    if (Number.isFinite(atChar) && atChar >= 0) {
      const n = Math.round(Number(atChar));
      for (let i = 0; i < listen.sents.length; i += 1) {
        if (listen.sents[i].start <= n) fromChar = i; else break;
      }
    }
    const resumeAt = listenResumeIndex();
    const startAt = fromChar >= 0 ? fromChar : resumeAt;
    if (startAt > 0) {
      const rs = listen.sents[startAt];
      listen.sentIndex = startAt;
      listen.charIndex = rs ? rs.start : 0;
      listen.paraIndex = rs ? rs.para : 0;
    }
    lastCommit = 0;
    document.body.style.overflow = 'hidden';
    renderListen();
    listenMediaSession(true);
    listenKeepAlive(true);
    listenSpeak(true);
    if (fromChar >= 0) toast('从这句念起');
    else if (resumeAt > 0) toast('接着上次听到的地方');
    clearInterval(listenTick);
    listenTick = setInterval(() => {
      if (!listen.active) return;
      /* 正在念、页面又没躲到后台，这一秒算进这一程的时长。
         不看 pausedByHide 的话，切走一个钟头回来会把一小时都记成「听了一小时」 */
      if (listen.playing && !listen.pausedByHide && !document.hidden) {
        listen.runSec += 1;
        listenAddSecond();
      }
      listenTimerCheck();
      listenRenderDynamic();
      /* 每秒顺带巡检：onend 丢了的句子在这里被捞回来 */
      listenWatchdog();
    }, 1000);
  }

  /* 字号 / 行距 / 窗口尺寸变化时，按当前阅读位置重新分页 */
  /* 当前页第一个字在整章里的字符偏移：重排的锚点 */
  function flipCharOffset(pages, idx) {
    let off = 0;
    for (let i = 0; i < idx && i < pages.length; i += 1) {
      for (const it of pages[i]) off += it.text.length;
    }
    return off;
  }
  function flipPageAtOffset(pages, off) {
    let acc = 0;
    for (let i = 0; i < pages.length; i += 1) {
      let len = 0;
      for (const it of pages[i]) len += it.text.length;
      if (acc + len > off) return i;
      acc += len;
    }
    return Math.max(0, pages.length - 1);
  }
  function reflowFlip() {
    if (state.settings.pageMode !== 'flip' || !$('#reader') || !flipState.pages.length) return;
    const b = getBook(flipState.id); if (!b) return;
    const fp = $('#flipPage'); if (!fp) return;
    /* 用「当前页第一个字在全章的偏移」当锚点。字号一变页数全变，
       按页码比例定位会漂到别处，按字数锚点能稳稳停在原来读到的那句话上。 */
    const anchor = flipCharOffset(flipState.pages, flipState.page);
    applyCols(wantCols());
    const W = fp.clientWidth, H = fp.clientHeight;
    if (W < 60 || H < 80) return;
    const pg = paginateFlip(fp, flipItems(b, flipState.ch), H, b.id, flipState.ch);
    flipState.pages = pg.pages;
    flipState.per = pg.per;
    flipState.colW = pg.colW;
    flipState.page = flipPageAtOffset(pg.pages, anchor);
    renderFlipPage('');
  }
  /* 连点字号 / 行距时，只在停手后重排一次：每次点击都整章重算会把界面拖住，
     而中间那些状态用户根本来不及看 */
  let reflowTimer = null;
  function scheduleReflow() {
    if (reflowTimer) clearTimeout(reflowTimer);
    reflowTimer = setTimeout(() => { reflowTimer = null; reflowFlip(); }, 110);
  }
  /* 把「最新滚动读数」写回 state.progress（只改内存，不落盘）。
     滚动事件里只记 scrollTop，scrollHeight/clientHeight 到真正要算时才读，
     免得每一帧滚动都去摸三处 layout。返回是否真的写入了。 */
  function commitScrollProbe() {
    const sp = ui.scrollProbe;
    if (!sp) return false;
    const el = sp.body;
    /* 章节已换掉 / 阅读器已卸载时，旧节点算出来的比例会把新章进度写坏 */
    if (!el || !document.contains(el) || readerRoot.dataset.currentBook !== sp.id) return false;
    const max = el.scrollHeight - el.clientHeight;
    if (!(max > 0)) return false;
    const pct = Math.min(1, Math.max(0, (sp.top || 0) / max));
    const prev = state.progress[sp.id];
    /* 已经记着段锚点、比例又没动，就没什么可写的。
       但老状态里只有 ch + pct 的卷要补记一次锚点，否则永远升不上来 */
    const hadAnchor = prev && Number(prev.pi) >= 0;
    if (prev && prev.ch === sp.ch && hadAnchor && Math.abs((prev.pct || 0) - pct) < 0.0005) return false;
    /* 顺手记下视口顶端落在哪一段、段内偏了几成：只存 ch + pct 的话，
       换个字号再打开，同一个比例会指向别处（一屏能装的行数变了），
       漂出好几段——「接着读」就落不到原来那句话上了 */
    const a = scrollAnchorOf(el);
    const rec = { ch: sp.ch, pct, updated: Date.now() };
    if (a && a.pi != null) { rec.pi = Number(a.pi); rec.frac = a.frac; }
    state.progress[sp.id] = rec;
    state.lastRead = sp.id;
    return true;
  }
  /* 滚动模式下「正在读的那一段」：视口顶端落在哪一段、偏了几成。
     字号 / 行距 / 字体一变整章重排，按滚动比例还原会漂出好几段（视口能装的行数变了），
     按段落还原才真的停在原来那句话上。 */
  function scrollAnchorOf(body) {
    const paper = $('#readerPaper');
    if (!body || !paper) return null;
    const line = body.getBoundingClientRect().top;
    const ps = paper.querySelectorAll('p[data-pi]');
    if (!ps.length) return null;
    let best = null, frac = 0;
    for (let i = 0; i < ps.length; i += 1) {
      const r = ps[i].getBoundingClientRect();
      if (r.top > line + 1) break;
      best = ps[i];
      frac = r.height > 0 ? Math.min(1, Math.max(0, (line - r.top) / r.height)) : 0;
    }
    if (!best) { best = ps[0]; frac = 0; }
    return { pi: best.dataset.pi, frac };
  }
  /* 落回上次那一段时，给那一段留一道青竹痕：没有这道痕，读者只看到「位置好像不对」，
     以为落错了地方。落位本身是对的，缺的是「就是这儿」的一句话——这里用一道竖线说，
     不用弹层、不推挤正文，三秒后自己淡掉，读下去就当没出现过 */
  let resumeTimer = null;
  function markResume(el) {
    if (!el) return;
    /* 设置里关掉就不标：静读的人不希望页面上自己冒出东西。
       只有明确写了 false 才关——老备份里没有这个字段，脏值也不该把提示关掉 */
    if (state.settings.resumeMark === false) return;
    el.classList.remove('resume-hit');
    void el.offsetWidth; /* 清一下让动画从头播 */
    el.classList.add('resume-hit');
    el.setAttribute('title', '上次停在这里');
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      if (el.isConnected) { el.classList.remove('resume-hit'); el.removeAttribute('title'); }
    }, 3200);
  }
  /* 续听时给「从这句念起」的那一段铺一层青竹底：听是耳朵先到、眼睛后到，
     光弹一句 toast 说明不了「到底是哪一句」。只做底色、不碰 box-shadow——
     听书本身在那一段留着朱砂竖线（正在念这一段），两道痕一左一底各说一件事，
     互不覆盖。同样受落点痕那个开关管：说了不想页面上冒东西的人，这里也不冒。 */
  let listenStartTimer = null;
  function markListenStart(el) {
    if (!el) return;
    if (state.settings.resumeMark === false) return;
    el.classList.remove('listen-start');
    void el.offsetWidth;
    el.classList.add('listen-start');
    if (listenStartTimer) clearTimeout(listenStartTimer);
    listenStartTimer = setTimeout(() => {
      listenStartTimer = null;
      if (el.isConnected) el.classList.remove('listen-start');
    }, 3000);
  }
  function applyScrollAnchor(body, a, mark) {
    const el = body && body.querySelector('#readerPaper p[data-pi="' + a.pi + '"]');
    if (!el) return false;
    const r = el.getBoundingClientRect(), br = body.getBoundingClientRect();
    body.scrollTop = Math.max(0, r.top - br.top + body.scrollTop + a.frac * r.height);
    if (mark) markResume(el);
    return true;
  }
  /* 改完字号 / 行距后的统一收尾：翻页模式重排；滚动模式保住原来的阅读位置 */
  function restyleReader() {
    const body = $('#readerBody');
    const isFlip = readerFlipMode();
    let ratio = 0, anchor = null;
    if (!isFlip && body) {
      const max = body.scrollHeight - body.clientHeight;
      ratio = max > 0 ? body.scrollTop / max : 0;
      anchor = scrollAnchorOf(body);
    }
    applyReaderStyle();
    if (isFlip) { scheduleReflow(); return; }
    /* 滚动模式不会重新渲染节点，字号一变浏览器就地重排，scrollTop 数值不变但位置会挪，
       所以按段落锚点把它拉回原处（等下一帧，布局算完再设） */
    if (body) {
      requestAnimationFrame(() => {
        if (anchor && applyScrollAnchor(body, anchor)) return;
        const max = body.scrollHeight - body.clientHeight;
        if (max > 0) body.scrollTop = Math.round(ratio * max);
      });
    }
  }
  let readTimer = null;
  function stopReadClock() { if (readTimer) { clearInterval(readTimer); readTimer = null; } }
  function accrueReadTime(now) {
    if (!readerSession) return;
    const sec = Math.max(0, (now - readerSession.start) / 1000);
    /* 听着的时候阅读器还开着，但这段工夫不是「用眼睛读」的——
       时间由 listenTick 记进听墨，这里只把计时起点拨过去，
       否则同一小时会在读墨与听墨里各记一遍（原先正是读墨一栏吃掉全部听书时长） */
    if (!listen.active) {
      state.seconds += sec;
      state.readLog = state.readLog || {};
      const d = today();
      state.readLog[d] = (state.readLog[d] || 0) + sec;
    }
    readerSession.start = now;
  }
  /* 听墨：每秒 1 秒。与 listenTick 里那句 runSec += 1 同一个门槛
     （正在念、没切到后台、页面也没躲在后面），听书页与书肆里开听都记。
     只动内存，落盘交给原有的 save 节奏与关卷时那一次。 */
  function listenAddSecond() {
    state.listenSeconds = (Number(state.listenSeconds) || 0) + 1;
    state.listenLog = state.listenLog || {};
    const d = today();
    state.listenLog[d] = (Number(state.listenLog[d]) || 0) + 1;
    /* 按卷那笔账要 bookId：听卷里的 listen.bookId 一直有值（没有它开不了口），
       这里仍守一道，免得脏状态下往 listenBooks['undefined'] 上记 */
    state.listenBooks = state.listenBooks || {};
    const bid = listen.bookId;
    if (bid) {
      state.listenBooks[bid] = (Number(state.listenBooks[bid]) || 0) + 1;
      /* 与 listenLog[d]、listenBooks[bid] 同一秒同一笔：往后「这天听了哪几卷」
         有真账可说，老账没有就照旧不列书名，不倒推、不编。 */
      state.listenBookDays = state.listenBookDays || {};
      const dm = state.listenBookDays[d] || (state.listenBookDays[d] = {});
      dm[bid] = (Number(dm[bid]) || 0) + 1;
    }
  }
  /* 听墨各处的按卷行共用一个「接着听」口径：章号取听位，成数算不清就不写。
     日明细、月报与「听墨」总榜都从这里取，不各写一套。 */
  function listenBookGoAttr(b) {
    const p = (state.listenPos || {})[b.id] || {};
    const ch = Math.max(1, Math.round(Number(p.ch) || 1));
    const pct = listenPctOf(b);
    return { ch, pct, title: '接着听《' + b.title + '》· 第 ' + ch + ' 章' + (pct ? ' · ' + pct : '') };
  }
  /* 某一天按卷听墨：不足一分钟不摆，未来日不摆，与按卷听时、日明细同一条线。 */
  function listenBookDayOf(day) {
    const key = String(day || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key > today()) return [];
    const m = (state.listenBookDays || {})[key];
    if (!m || typeof m !== 'object') return [];
    return Object.keys(m)
      .map((id) => ({ b: getBook(id), sec: Math.max(0, Number(m[id]) || 0) }))
      .filter((x) => x.b && x.sec >= 60)
      .sort((a, b) => b.sec - a.sec);
  }
  /* 某天按卷听墨的悬停点名：读墨年历、读墨月历、听墨月报、听墨一年共用这一句。
     有真账才添字，老账没有就不列，绝不拿累计 listenBooks 倒推。 */
  function heardTipOf(day) {
    const heard = listenBookDayOf(day);
    return heard.length
      ? ' · 听了 ' + heard.map((x) => '《' + x.b.title + '》' + durText(x.sec)).join('、')
      : '';
  }
  /* 这一卷哪几天听过：listenBookDays 的按卷反查，按日子从近到远，
     不足一分钟不摆、未来日不摆；老备份没有这笔账就返回空，不拿累计 listenBooks 倒推。 */
  function listenBookDaysOf(id) {
    const tkey = today();
    const src = state.listenBookDays || {};
    return Object.keys(src)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= tkey)
      .map((d) => ({ day: d, sec: Math.max(0, Number((src[d] || {})[id]) || 0) }))
      .filter((x) => x.sec >= 60)
      .sort((a, b) => b.day.localeCompare(a.day));
  }
  function listenBookDayEntries(s) {
    const src = (s || state).listenBookDays || {};
    return Object.keys(src).reduce((n, d) =>
      n + (src[d] && typeof src[d] === 'object' ? Object.keys(src[d]).length : 0), 0);
  }
  /* 翻章记录的唯一身份键：时刻 + 卷 + 章。合并去重与覆盖对账都用这把键，
     免得「同样多条却不是同一批」被长度差报成 0 条丢失。 */
  function readEventKey(e) {
    return (e && e.t) + '|' + (e && e.id) + '|' + (e && e.ch);
  }
  function startReadClock(id, ch) {
    stopReadClock();
    if (!readerSession || readerSession.book !== id) readerSession = { book: id, ch: ch || 1, start: Date.now(), chStart: Date.now() };
    /* 每分钟落一次盘：中途关掉标签页也不会把这段阅读时长丢掉 */
    readTimer = setInterval(() => {
      if (!readerSession || !$('#reader')) { stopReadClock(); return; }
      accrueReadTime(Date.now());
      save();
    }, 60000);
  }
  /* 把「在这一章停留了多久」结算成一个读速样本，并把计时起点拨到现在。
     换章、关卷、切到后台都走它，这样在后台待着的时间不会被算进阅读。 */
  function markVisit(now) {
    if (!readerSession) return;
    const from = readerSession.chStart || readerSession.start;
    /* 听书走的是同一个计时器，但「听一章」和「读一章」的时长完全不是一回事，
       混进样本会把读速拉得很慢。听的时候只拨计时起点，不记样本。 */
    if (!listen.active) recordPace(readerSession.book, Math.max(0, (now - from) / 1000));
    readerSession.chStart = now;
  }
  function settleSession() {
    stopReadClock();
    if (!readerSession) return;
    accrueReadTime(Date.now());
    markVisit(Date.now());
    readerSession = null; save();
  }
  /* 切到别的标签页 / 手机锁屏时停表，否则读墨记会被凭空灌满时间。
     后台标签的定时器只是被浏览器节流成每分钟一次，并不会停。 */
  document.addEventListener('visibilitychange', () => {
    if (!readerSession) return;
    if (document.hidden) {
      accrueReadTime(Date.now());
      /* 这一章的停留先结算掉，否则切出去放着的那几个小时会被算成「读得很慢」 */
      markVisit(Date.now());
      commitScrollProbe();
      flushSave();
      stopReadClock();
    } else if ($('#reader')) {
      startReadClock(readerSession.book);
      if (readerSession) readerSession.chStart = Date.now();
    }
  });
  window.addEventListener('pagehide', (e) => {
    if (readerSession) { accrueReadTime(Date.now()); markVisit(Date.now()); stopReadClock(); }
    /* 关页/刷新前把最后一次翻页、滚动进度立即落盘，否则节流中的存档会丢 */
    commitScrollProbe();
    flushSave();
    if (!listen.active) return;
    /* 进 bfcache 的页面会被原样还原，这会儿把听卷销毁掉，用户切回来就只剩个空阅读器。
       这种场合只暂停、留状态，等 pageshow 自己接着念；真关页才收摊。 */
    if (e && e.persisted) {
      listen.pausedByHide = listen.playing;
      if (listen.playing) listenPause();
      return;
    }
    listenStopAll();
  });
  window.addEventListener('pageshow', (e) => {
    if (!e || !e.persisted || !listen.active || !listen.pausedByHide) return;
    listen.pausedByHide = false;
    listenSpeak(true);
  });
  function paginateAndRender(b, ch, token, dir) {
    if (token !== readerToken) return;
    const body = $('#readerBody');
    const pr = state.progress[b.id];
    if (state.settings.pageMode === 'flip') {
      const fp = $('#flipPage'); if (!fp) return;
      applyCols(wantCols());
      const W = fp.clientWidth, H = fp.clientHeight;
      if (W < 60 || H < 80) return;
      const pg = paginateFlip(fp, flipItems(b, ch), H, b.id, ch);
      const pages = pg.pages;
      /* 上次没消费完的落点标记不许带过来：换章 / 换卷时它已经失效了 */
      ui.resumeArmed = false;
      ui.resumePi = -1;
      let page = 0;
      if (ui.flipHint === 'last') page = pages.length - 1;
      else if (pr && pr.ch === ch && Number(pr.co) >= 0 && pr.co <= flipCharOffset(pages, pages.length)) {
        /* 按「第一个字」落位：换了字号页数全变，比例会漂，字数不会 */
        page = flipPageAtOffset(pages, pr.co);
        /* 落位是准的，但翻页时一屏就是一整页，读者看不出这一屏是不是上次那一屏。
           顺着这个字折回段号，等这一页铺进 DOM 就给那一段留同样的青竹痕。
           折不出段号（正文改过）就不标，宁可空着也不指错段 */
        const rp = paraAtChar(b, ch, pr.co);
        if (!ui.pendingHit && rp >= 0) { ui.resumePi = rp; ui.resumeArmed = true; }
      } else if (pr && pr.ch === ch && pr.pct > 0) page = Math.min(pages.length - 1, Math.round(pr.pct * (pages.length - 1)));
      if (ui.flipTargetPage != null) { page = Math.min(pages.length - 1, ui.flipTargetPage); ui.flipTargetPage = null; }
      ui.flipHint = null;
      flipState = { pages, page, id: b.id, ch, per: pg.per, colW: pg.colW };
      renderFlipPage(dir || '');
    } else {
      ui.flipTargetPage = null; /* 滚动分支不消费它，留着会污染下次切回翻页模式 */
      /* 先按段锚点落位：字号 / 行距 / 字体换过之后，ch + pct 的比例已经指不准原处，
         只有段落锚点能稳稳停在原来那句话上。锚点找不到（换了正文、书源重抓过、
         老状态里压根没记）才退回按比例滚 */
      const anchor = (pr && pr.ch === ch && Number(pr.pi) >= 0)
        ? { pi: pr.pi, frac: Number(pr.frac) || 0 } : null;
      /* 从全文检索跳进来时不标——那会儿朱砂的命中闪已经说明了「找的是这里」，
         两道痕叠在一段上互相打岔 */
      const resumed = !!(anchor && applyScrollAnchor(body, anchor, !ui.pendingHit));
      if (!resumed && pr && pr.ch === ch && pr.pct > 0) {
        body.scrollTop = pr.pct * (body.scrollHeight - body.clientHeight);
      }
      updateReaderSeek();
      syncBookmarkBtn();
    }
    /* 从书架「全文」跳进来的：等这一页渲染完再把那一段滚到眼前并闪一下 */
    const ph = ui.pendingHit;
    if (ph && ph.book === b.id && Number(ph.ch) === Number(ch)) {
      ui.pendingHit = null;
      setTimeout(() => { if (token === readerToken) focusSearchHit(ph.pi); }, 240);
    }
  }
  /* 换章后给读屏一句提示：视觉上正文整块换掉了，焦点却还停在「下一章」按钮上，
     读屏不播报的话用户根本不知道已经换到哪一章。只在章号真的变了时播
     （同一章内翻页不打断），首次进卷交给 #reader 的聚焦播报。
     顺手同步 document.title：多标签页 / 装成独立窗口之后，标题栏能看出在读哪一卷。 */
  const APP_TITLE = '墨卷 · 一卷在手，人间可读';
  function announceChapter(b, ch, prevCh) {
    const cur = chapterList(b)[ch - 1];
    const name = cur && cur.title ? String(cur.title) : '';
    const rd = $('#reader');
    if (rd) rd.setAttribute('aria-label', b.title + ' · 第 ' + ch + ' 章' + (name ? ' · ' + name : ''));
    document.title = name ? b.title + ' · ' + name + ' · 墨卷' : b.title + ' · 墨卷';
    if (prevCh == null || String(prevCh) === String(ch)) return;
    const el = $('#readerAnnounce');
    if (!el) return;
    /* 同一句重复也要重播：先清空，下一拍再写，读屏才会重念 */
    el.textContent = '';
    setTimeout(() => { el.textContent = '已到第 ' + ch + ' 章' + (name ? '，' + name : ''); }, 30);
  }
  async function showReader(id, ch) {
    const token = ++readerToken;
    let b = getBook(id);
    if (!b) { /* 在线书源还没聚合完，等一下再找一次 */
      try { await sourcesReady; } catch (e) { /* 忽略 */ }
      b = getBook(id);
    }
    if (!b) { toast('这一卷找不到了'); go('shelf'); return; }
    let flipMode = state.settings.pageMode === 'flip';
    const prevBook = readerRoot.dataset.currentBook;
    const prevMode = readerRoot.dataset.mode;
    const prevCh = readerRoot.dataset.currentCh;
    /* 同一本书、同样是翻页模式时换章：只重算分页，不重建 DOM，省掉「正在分页」占位帧 */
    let canReuse = flipMode && b.kind !== 'comic' && prevBook === id && prevMode === 'flip' && !!$('#reader') && !!$('#flipPage');
    readerRoot.dataset.currentBook = id;
    /* 在线书的章目是懒取的，此刻只有「开卷取回」占位，不能拿它来钳制章号 */
    const placeholder = b.online && chapterList(b).length <= 1;
    ch = Math.max(1, ch || 1);
    if (!placeholder) ch = Math.min(chapterList(b).length, ch);
    readerRoot.dataset.currentCh = ch;
    if (b.local && !contentCache[id]) {
      canReuse = false;
      document.body.style.overflow = 'hidden';
      readerRoot.innerHTML = `<div class="reader" data-paper="${state.settings.paper}" data-imgpaper="${imagePaperMode()}"><div class="reader-loading">正 在 展 卷 …</div></div>`;
      try {
        const rec = await loadContent(id);
        if (token !== readerToken) return;
        if (!rec || !rec.chapters) throw new Error('内容已丢失');
        contentCache[id] = rec;
        cacheTouch(id);
      } catch (e) {
        toast(contentBroken(id)
          ? '这卷本机存着一份读不出来的正文，原文没删；先按回执收好，别重新导入盖掉它'
          : '本地卷内容读取失败，请重新导入');
        go('shelf'); return;
      }
    }
    /* 在线书：先把之前「离线全书」存下的正文回读进来，没网也能接着读。
       内置卷走同步分片，不碰 IndexedDB。 */
    if (!b.local && b.online) {
      await hydrateOffline(id);
      if (token !== readerToken) return;
    }
    /* 正文不在内存里：内置书要加载整本分片，在线源逐章取回 */
    if (!b.local) {
      const src = SRC.get(b.sourceId);
      const hasAsync = src && typeof src.getChapter === 'function';
      const cached = contentCache[id] && contentCache[id].chapters[ch - 1];
      if (hasAsync && !SRC.getChapterSync(id, ch) && !cached) {
        canReuse = false;
        document.body.style.overflow = 'hidden';
        readerRoot.innerHTML = `<div class="reader" data-paper="${state.settings.paper}" data-imgpaper="${imagePaperMode()}"><div class="reader-loading">正 在 展 卷 …</div></div>`;
      }
      if (hasAsync) {
        await ensureChapter(b, ch);
        if (token !== readerToken) return;
        const total = chapterList(b).length;
        if (ch > total) {
          ch = total;
          readerRoot.dataset.currentCh = ch;
          await ensureChapter(b, ch);
          if (token !== readerToken) return;
        }
      }
    }
    if (token !== readerToken) return;
    /* 正文到手后再判断：只有一句「取不到正文」的提示时分页没有意义，走滚动布局显示错误块。
       这一步必须放在取回正文之后，否则会把「还没取回来」误判成取不到。 */
    if (flipMode && chapterErrMsg(b, ch)) flipMode = false;
    /* 在线书翻章要等取正文，读到本章末再翻会卡一下。这里闲时把下一章先取回来。 */
    if (b.online && ch < chapterList(b).length) ensureChapter(b, ch + 1);
    readerRoot.dataset.mode = flipMode ? 'flip' : (state.settings.pageMode === 'para' ? 'para' : 'scroll');
    /* 章号若被钳到范围内（手输 999、或在线书章目少于预期），把地址栏也改回来，
     * 免得复制出去/存成书签的链接指向不存在的章 */
    const cur = parseRoute();
    if (cur.name === 'reader' && (cur.id !== id || Number(cur.ch) !== ch)) {
      try { history.replaceState(null, '', '#/reader/' + id + '/' + ch); } catch (e) { /* file:// 忽略 */ }
    }
    /* 换章：先把在上一章停留的时长结算成读速样本，再开始给新的一章计时。
       结算完立刻排一次落盘——样本只在内存里的话，这时候关页就白记了。 */
    if (readerSession && readerSession.book === id && readerSession.ch !== ch) {
      markVisit(Date.now());
      readerSession.ch = ch;
      scheduleSave();
    }
    if (!readerSession || readerSession.book !== id) { settleSession(); startReadClock(id, ch); }
    /* 换章 / 换卷前把上一章那次的滚动读数结算掉，再清空：
       否则留在 ui 里的旧读数会在关页时把新章的进度写成旧位置 */
    commitScrollProbe();
    ui.scrollProbe = null;
    const dir = ui.flipDir || '';
    ui.flipDir = '';
    if (canReuse) {
      document.body.style.overflow = 'hidden';
      announceChapter(b, ch, prevBook === id ? prevCh : null);
      paginateAndRender(b, ch, token, dir);
      setTimeout(() => { if (token === readerToken) prefetchNext(b, ch); }, 0);
      return;
    }
    document.body.style.overflow = 'hidden';
    readerRoot.innerHTML = readerHtml(b, ch);
    a11ySweep(readerRoot);
    bindComicImages();
    announceChapter(b, ch, prevBook === id ? prevCh : null);
    setBgInert(true);
    /* 刚进阅读器（不是换章）时把焦点交给正文，读屏才知道翻到了哪一卷 */
    if (!prevBook) {
      const rd = $('#reader');
      if (rd) { rd.setAttribute('tabindex', '-1'); rd.focus({ preventScroll: true }); }
    }
    applyReaderStyle();
    if (readerRoot.dataset.mode === 'para') { ui.paraGroup = 0; applyParaGroup(); }
    const body = $('#readerBody');
    requestAnimationFrame(() => paginateAndRender(b, ch, token));
    /* 渲染落定后再预取下一章，别和首屏分页抢主线程 / 带宽 */
    setTimeout(() => { if (token === readerToken) prefetchNext(b, ch); }, 0);
    if (flipMode) {
      bindFlipDrag(body);
    } else {
      let tick;
      /* 滚动位置除了节流落盘，还留一份「最新读数」在内存里：
         260ms 的节流窗口内关页 / 切后台，flushSave() 落下去的是上一次的位置，
         用户滚到 90% 直接关掉标签，下次打开仍在 60%。关页前用它补一次。 */
      ui.scrollProbe = null;
      body.addEventListener('scroll', () => {
        /* 复用同一个对象：滚动一秒钟能触发几十次，每帧新建小对象纯属给 GC 添活 */
        const sp = ui.scrollProbe;
        if (!sp || sp.body !== body) ui.scrollProbe = { id, ch, body, top: body.scrollTop };
        else sp.top = body.scrollTop;
        /* 正文一滚，注号就挪位了，浮窗还钉在原地会跟错段，直接收掉。
           fnScrollSkip 是给自己让路：上一条 / 下一条时程序滚的那一下不算用户滚。 */
        if (fnPop) {
          if (fnScrollSkip > 0) fnScrollSkip = 0;
          else closeFnPop();
        }
        clearTimeout(tick);
        tick = setTimeout(() => {
          commitScrollProbe();
          scheduleSave();
          updateReaderSeek();
        }, 260);
      }, { passive: true });
    }
    readerRoot.dataset.currentBook = id;
    readerRoot.dataset.currentCh = ch;
  }
  /* 阅读器是盖在整页之上的独立层，底下的书城/藏卷虽然看不见却还在 DOM 里：
     键盘 Tab 会一头钻进去、读屏也会把后面的书单念出来。进阅读器时把背景设成 inert。 */
  function setBgInert(on) {
    ['#view', '.topbar', '#bottomNav', '.sidebar'].forEach((sel) => {
      const el = $(sel); if (!el) return;
      if (on) {
        el.setAttribute('inert', '');
        el.setAttribute('aria-hidden', 'true');
      } else {
        el.removeAttribute('inert');
        el.removeAttribute('aria-hidden');
      }
    });
  }
  /* 表单类弹窗（改卷名 / 书源 / 封面 / 书架菜单 / 批量操作 / 朗读设置 / 快捷键说明）
     都是直接 append 到 body 的覆盖层：底下页面照样在无障碍树和 Tab 序列里，
     键盘 Tab 几下就跑到后面的书卡上了，读屏也会把整页再念一遍。
     这里按「有没有弹窗」统一给主干设 inert，弹窗一关就还回去。
     弹窗是 append / remove 的，用 body 的 childList 观察最省事，不必每处开关都改。 */
  const MODAL_SELS = ['#shortcutHelp', '#dayDetail', '#inkMonth', '#inkYear', '#backupReview', '#backupExport', '#backupCompare', '#importPreview', '#importReport', '#dangerReview', '#monthCal', '#yearReport', '#yearCompare', '#yearCard', '#finishCard', '#quoteCard', '#quoteSheet', '#annNote', '#metaModal', '#sourceModal', '#coverModal', '#shelfMenu', '#shelfActions', '#voiceModal'];
  let modalWasOpen = false;
  function findOpenModal() {
    for (let i = 0; i < MODAL_SELS.length; i++) {
      const el = $(MODAL_SELS[i]);
      if (el && !el.hidden && el.childElementCount) return el;
    }
    return null;
  }
  function syncModalInert() {
    const z = findOpenModal();
    const on = !!z;
    /* #view 等主干：阅读器或全屏听卷页占着屏时本来就被设过，关弹窗不能替它们撤掉 */
    ['#view', '.topbar', '#bottomNav', '.sidebar'].forEach((sel) => {
      const el = $(sel); if (!el) return;
      if (on) { el.setAttribute('inert', ''); el.setAttribute('aria-hidden', 'true'); }
      else if (!readerRoot.dataset.currentBook && !listenFullOpen()) { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); }
    });
    /* 阅读器本体：弹窗盖在它上面时也得让开 */
    const rd = $('#reader');
    if (rd) {
      if (on) { rd.setAttribute('inert', ''); rd.setAttribute('aria-hidden', 'true'); }
      else if (!listenFullOpen()) { rd.removeAttribute('inert'); rd.removeAttribute('aria-hidden'); }
    }
    if (on && !modalWasOpen) {
      const a = document.activeElement;
      ui.modalFrom = (a && a !== document.body && !z.contains(a)) ? a : null;
      /* 弹窗自己会 focus 输入框的（改卷名等），这里只在焦点还落在被 inert 的区域时才兜底 */
      if (!z.contains(document.activeElement)) {
        const first = z.querySelector('input:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]');
        if (first) first.focus({ preventScroll: true });
      }
    } else if (!on && modalWasOpen) {
      /* 打开时焦点可能本来就在 body 上（刚换过路由），退到阅读器或页面容器，别留在 body。
         但只在焦点真掉到 body 上时才兜底：存完批注这类先在关闭前把焦点放回了原处，
         这里再抢一次会把它送回 #view，键盘用户白按一路 Tab。 */
      const a = document.activeElement;
      if (!a || a === document.body) {
        const back = (ui.modalFrom && document.contains(ui.modalFrom)) ? ui.modalFrom : ($('#reader') || $('#view'));
        if (back) back.focus({ preventScroll: true });
      }
      ui.modalFrom = null;
    }
    modalWasOpen = on;
  }
  function watchModals() {
    if (typeof MutationObserver === 'undefined') return;
    new MutationObserver(() => syncModalInert()).observe(document.body, { childList: true });
  }
  const READER_BG_SEL = ['#readerTop', '#readerBody', '#readerBottom', '#searchNav'];
  function syncReaderInert(force) {
    let on;
    if (typeof force === 'boolean') on = force;
    else {
      on = false;
      ['#readerPanel', '#catalogDrawer', '#searchDrawer'].forEach((sel) => {
        const el = $(sel);
        if (el && !el.hidden) on = true;
      });
    }
    READER_BG_SEL.forEach((sel) => {
      const el = $(sel); if (!el) return;
      if (on) { el.setAttribute('inert', ''); el.setAttribute('aria-hidden', 'true'); }
      else { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); }
    });
  }
  function hideReader() {
    readerToken += 1;
    if (autoPageTimer) { clearInterval(autoPageTimer); autoPageTimer = null; ui.autoPage = false; }
    /* 退出阅读器时朗读不中断，收成迷你播放条继续播；只有用户显式点「停止」才停 */
    if (listen.active) { listen.expanded = false; renderListen(); }
    settleSession();
    readerRoot.innerHTML = '';
    delete readerRoot.dataset.currentBook;
    delete readerRoot.dataset.currentCh;
    delete readerRoot.dataset.mode;
    /* 标题跟着回到书肆，别让标签页一直停在「在读《某卷》第 N 章」 */
    if (document.title !== APP_TITLE) document.title = APP_TITLE;
    document.body.style.overflow = '';
    setBgInert(false);
  }
  function openPanel(kind) {
    cancelPanelClose();
    hideHlPop();
    hideHlEdit();
    const mask = $('#readerMask'), panel = $('#readerPanel'), drawer = $('#catalogDrawer');
    const b = getBook(readerRoot.dataset.currentBook); if (!b) return;
    /* 记下触发它的按钮：关闭后焦点要还回原处，而不是丢到 body */
    const from = document.activeElement;
    if (from && from !== document.body && !from.closest('#catalogDrawer') && !from.closest('#readerPanel')) ui.panelFrom = from;
    mask.hidden = false; drawer.hidden = true;
    if (kind === 'settings' && b.kind === 'comic') {
      /* 漫画卷不摆字号、行距、章名字体这些管不着正文的行——一屏里七八行废的，
         真要调的版式反而要往下翻 */
      panel.hidden = false;
      const paperList2 = [['xuan', '#f7f2e6'], ['bamboo', '#e9efe4'], ['sheep', '#f2e5cd'], ['night', '#161a1c']];
      panel.innerHTML = `<div class="reader-settings">
        <div class="rs-row"><label>版式</label><div class="rs-pills">${[['auto', '自动'], ['one', '单页'], ['two', '双页']].map(([k, l]) =>
          `<button class="rs-pill ${(state.settings.comicPages || 'auto') === k ? 'active' : ''}" data-action="set-comicpages" data-val="${k}">${l}</button>`).join('')}</div></div>
        <div class="rs-row"><label>方向</label><div class="rs-pills">
          <button class="rs-pill ${state.settings.comicRTL ? '' : 'active'}" data-action="set-comicorder" data-val="ltr">左起</button>
          <button class="rs-pill ${state.settings.comicRTL ? 'active' : ''}" data-action="set-comicorder" data-val="rtl">右起</button>
        </div></div>
        <div class="rs-hint">右起是日式漫画的翻法：双页时后一张排在左边。单页时不分左右。</div>
        <div class="rs-row"><label>大图</label><div class="rs-pills">
          <button class="rs-pill ${state.settings.comicSpread ? 'active' : ''}" data-action="set-comicspread" data-val="1">独占一屏</button>
          <button class="rs-pill ${state.settings.comicSpread ? '' : 'active'}" data-action="set-comicspread" data-val="0">照常配页</button>
        </div></div>
        <div class="rs-hint">横着摊开的扉页、彩页不再被挤进半屏，整屏看完再翻下一张。</div>
        <div class="rs-row"><label>图版</label><div class="rs-pills">${[['auto', '随纸张'], ['off', '原样'], ['dim', '压暗'], ['invert', '反色']].map(([k, l]) =>
          `<button class="rs-pill ${(state.settings.imagePaper || 'auto') === k ? 'active' : ''}" data-action="set-imgpaper" data-val="${k}">${l}</button>`).join('')}</div></div>
        <div class="rs-row"><label>范围</label><div class="rs-pills">
          <button class="rs-pill ${state.settings.imgScanOnly !== false ? 'active' : ''}" data-action="set-scanonly" data-val="1">只反扫描图</button>
          <button class="rs-pill ${state.settings.imgScanOnly === false ? 'active' : ''}" data-action="set-scanonly" data-val="0">全部反色</button>
        </div></div>
        <div class="rs-hint" id="imgPaperHint">${imagePaperMode() === 'invert'
          ? '反色：白底黑线的扫描页翻成黑底白字，夜里不刺眼。选「只反扫描图」时彩页保持原样——反了就是负片。'
          : '夜墨下白底的扫描图会亮一屏。「随纸张」在夜墨时压暗；黑白扫描漫用「反色」更彻底。'}</div>
        <div class="rs-row"><label>纸张</label><div class="rs-pills">${paperList2.map(([k, c]) =>
          `<button class="rs-pill ${state.settings.paper === k ? 'active' : ''}" data-action="set-paper" data-val="${k}"><span class="paper-dot" style="background:${c};vertical-align:middle;margin-right:6px"></span>${({ xuan: '宣纸', bamboo: '青竹', sheep: '羊皮', night: '夜墨' })[k]}</button>`).join('')}</div></div>
      </div>`;
    } else if (kind === 'settings') {
      const fsList = [16, 18, 19, 21, 24];
      const paperList = [['xuan', '#f7f2e6'], ['bamboo', '#e9efe4'], ['sheep', '#f2e5cd'], ['night', '#161a1c']];
      /* 按卷记时，面板里显示与改动的都是「这一卷」的值，不是墨斋里的默认 */
      const ty = readerType();
      const scopedHint = state.settings.fsPerBook
        ? '<div class="rs-hint">按卷记：这里调的字号与行距只记这一卷，墨斋里的默认不动。</div>' : '';
      panel.hidden = false;
      panel.innerHTML = `<div class="reader-settings">
        <div class="rs-row"><label>字体</label><div class="rs-pills">${Object.keys(FONT_NAMES).map((k) =>
          `<button class="rs-pill ${state.settings.font === k ? 'active' : ''}" data-action="set-fontfamily" data-val="${k}">${FONT_NAMES[k]}</button>`).join('')}</div></div>
        <div class="rs-row"><label id="rsFsLabel">字号 ${ty.fs}px</label><div class="rs-pills">${fsList.map((f) =>
          `<button class="rs-pill ${ty.fs === f ? 'active' : ''}" data-action="set-font" data-val="${f}">${f}</button>`).join('')}<button class="rs-pill" data-action="set-font" data-val="-">A−</button><button class="rs-pill" data-action="set-font" data-val="+">A＋</button></div></div>
        <div class="rs-row"><label>行距</label><div class="rs-pills">${[1.7, 2, 2.3].map((l, i) =>
          `<button class="rs-pill ${ty.lh === l ? 'active' : ''}" data-action="set-lh" data-val="${l}">${['紧凑', '适中', '疏朗'][i]}</button>`).join('')}</div></div>
        ${scopedHint}
        <div class="rs-row"><label>段距</label><div class="rs-pills">${[[0.55, '紧凑'], [1.1, '适中'], [1.7, '疏朗']].map(([g, l]) =>
          `<button class="rs-pill ${(Number(state.settings.paraGap) || 1.1) === g ? 'active' : ''}" data-action="set-paragap" data-val="${g}">${l}</button>`).join('')}</div></div>
        <div class="rs-row"><label>首行缩进</label><div class="rs-pills">
          <button class="rs-pill ${state.settings.indent !== false ? 'active' : ''}" data-action="set-indent" data-val="1">缩进两字</button>
          <button class="rs-pill ${state.settings.indent === false ? 'active' : ''}" data-action="set-indent" data-val="0">不缩进</button>
        </div></div>
        <div class="rs-row"><label>落点痕</label><div class="rs-pills">
          <button class="rs-pill ${state.settings.resumeMark !== false ? 'active' : ''}" data-action="set-resumemark" data-val="1">开卷标一道</button>
          <button class="rs-pill ${state.settings.resumeMark === false ? 'active' : ''}" data-action="set-resumemark" data-val="0">不标</button>
        </div></div>
        <div class="rs-row"><label>纸张</label><div class="rs-pills">${paperList.map(([k, c]) =>
          `<button class="rs-pill ${state.settings.paper === k ? 'active' : ''}" data-action="set-paper" data-val="${k}"><span class="paper-dot" style="background:${c};vertical-align:middle;margin-right:6px"></span>${({ xuan: '宣纸', bamboo: '青竹', sheep: '羊皮', night: '夜墨' })[k]}</button>`).join('')}</div></div>
        <div class="rs-row"><label>图版</label><div class="rs-pills">${[['auto', '随纸张'], ['off', '原样'], ['dim', '压暗'], ['invert', '反色']].map(([k, l]) =>
          `<button class="rs-pill ${(state.settings.imagePaper || 'auto') === k ? 'active' : ''}" data-action="set-imgpaper" data-val="${k}">${l}</button>`).join('')}</div></div>
        <div class="rs-row"><label>范围</label><div class="rs-pills">
          <button class="rs-pill ${state.settings.imgScanOnly !== false ? 'active' : ''}" data-action="set-scanonly" data-val="1">只反扫描图</button>
          <button class="rs-pill ${state.settings.imgScanOnly === false ? 'active' : ''}" data-action="set-scanonly" data-val="0">全部反色</button>
        </div></div>
        <div class="rs-hint" id="imgPaperHint">${imagePaperMode() === 'invert'
          ? '反色：白底黑线的扫描页翻成黑底白字，夜里不刺眼。选「只反扫描图」时彩页保持原样——反了就是负片。'
          : '夜墨下白底的扫描图会亮一屏。「随纸张」在夜墨时压暗、日光里保持原样；扫描版黑白漫画用「反色」更彻底。'}</div>
        <div class="rs-row"><label>读墨</label><div class="rs-pills">
          <button class="rs-pill ${state.settings.pageMode === 'flip' ? 'active' : ''}" data-action="set-pagemode" data-val="flip">左右翻页</button>
          <button class="rs-pill ${state.settings.pageMode === 'scroll' ? 'active' : ''}" data-action="set-pagemode" data-val="scroll">上下滚动</button>
          <button class="rs-pill ${state.settings.pageMode === 'para' ? 'active' : ''}" data-action="set-pagemode" data-val="para">按段落</button>
        </div></div>
        <div class="rs-row"><label>版式</label><div class="rs-pills">
          ${[['auto', '自动'], ['one', '单栏'], ['two', '双栏']].map(([k, l]) =>
            `<button class="rs-pill ${(state.settings.columns || 'auto') === k ? 'active' : ''}" data-action="set-columns" data-val="${k}">${l}</button>`).join('')}
        </div></div>
        <div class="rs-row"><label>翻页</label><div class="rs-pills">
          ${[['slide', '滑动'], ['realistic', '仿真'], ['fade', '淡入'], ['none', '无动画']].map(([k, l]) =>
            `<button class="rs-pill ${state.settings.flipAnim === k ? 'active' : ''}" data-action="set-flipanim" data-val="${k}">${l}</button>`).join('')}
        </div></div>
        <div class="rs-row"><label>章名字体</label><div class="rs-pills">
          <button class="rs-pill ${!state.settings.chapterFont ? 'active' : ''}" data-action="set-chapterfont" data-val="">随正文</button>
          ${[['song', '宋体'], ['kai', '楷体'], ['hei', '黑体']].map(([k, l]) =>
            `<button class="rs-pill ${state.settings.chapterFont === k ? 'active' : ''}" data-action="set-chapterfont" data-val="${k}">${l}</button>`).join('')}
        </div></div>
        <div class="rs-row"><label>划线粗细</label><div class="rs-pills">
          ${[1, 2, 3].map((w) => `<button class="rs-pill ${state.settings.underlineWidth === w ? 'active' : ''}" data-action="set-underline" data-val="${w}">${w}px</button>`).join('')}
        </div></div>
        <div class="rs-row"><label>净化</label><div class="rs-pills">
          <button class="rs-pill" data-action="clean-rules">正文替换规则 ${(state.settings.cleanRules || []).length ? '· ' + state.settings.cleanRules.length + ' 条' : ''}</button>
        </div></div>
        <div class="rs-row"><label>字形</label><div class="rs-pills">
          <button class="rs-pill ${!state.settings.s2t ? 'active' : ''}" data-action="set-s2t" data-val="0">简体</button>
          <button class="rs-pill ${state.settings.s2t ? 'active' : ''}" data-action="set-s2t" data-val="1">繁体</button>
        </div></div>
        <div class="rs-row"><label>自动翻页</label><div class="rs-pills">
          ${[[3000, '快'], [6000, '中'], [10000, '慢']].map(([ms, l]) =>
            `<button class="rs-pill ${ui.autoPageMs === ms ? 'active' : ''}" data-action="auto-speed" data-val="${ms}">${l}</button>`).join('')}
        </div></div>
        <div class="rs-row rate-inline"><label>朗读</label>${rateSliderHtml(state.settings.rate, '语速 · 按住圆点拖动')}</div>
        <div class="rs-row"><label>存档</label><div class="rs-pills">
          <button class="rs-pill" data-action="export-chapter">导出本章 TXT</button>
          <button class="rs-pill" data-action="export-epub-book">整卷 EPUB</button>
          ${b.local || b.kind === 'comic' ? '' : `<button class="rs-pill" data-action="cache-book">${(() => {
            const o = offlineInfo(b.id);
            return o ? '已存 ' + o.done + '/' + o.total + ' 章' : '离线全书';
          })()}</button>`}
        </div></div>
      </div>`;
    } else if (kind === 'notes') {
      /* 校勘记：竖排一列，字号比正文小一档，只在这里看，不占正文版面 */
      const ch = Math.max(1, Number(readerRoot.dataset.currentCh) || 1);
      const notes = chapterNotes(b, ch - 1);
      panel.hidden = false;
      panel.innerHTML = `<div class="reader-notes">
        <div class="rn-head"><span>注释 · 第 ${ch} 章 · ${notes.length} 条</span>
          <button class="icon-btn" data-action="panel-close" title="关闭">${icon('close', 'ic-sm')}</button></div>
        <ul class="rn-list">${notes.map((t) => `<li>${esc(t)}</li>`).join('') || '<li>本章没有注释</li>'}</ul>
      </div>`;
    } else if (kind === 'catalog' || kind === 'bookmark' || kind === 'annotation') {
      panel.hidden = true; drawer.hidden = false;
      ui.catalogTab = kind;
      const cur = Number(readerRoot.dataset.currentCh) || 1;
      const chs = chapterList(b);
      const marks = bookmarkList(b.id);
      const tabs = `<div class="cat-tabs">
        <button class="${kind === 'catalog' ? 'active' : ''}" data-action="open-panel" data-val="catalog">目录 ${chs.length}</button>
        <button class="${kind === 'bookmark' ? 'active' : ''}" data-action="open-panel" data-val="bookmark">卷签 ${marks.length}</button>
        <button class="${kind === 'annotation' ? 'active' : ''}" data-action="open-panel" data-val="annotation">笔记 ${annotationList(b.id).length}</button>
      </div>`;
      const resume = state.progress[b.id] || {};
      const resumeCh = resume.ch || 0;
      const resumeHtml = (resumeCh && resumeCh <= chs.length)
        ? `<button class="cat-resume" data-action="catalog-goto" data-ch="${resumeCh}">${icon('play', 'ic-sm')} 继续读 · 第 ${resumeCh} 章 ${Math.round((resume.pct || 0) * 100)}%</button>`
        : '';
      const noteMap = {};
      annotationList(b.id).forEach((a) => { noteMap[a.ch] = (noteMap[a.ch] || 0) + 1; });
      /* 筛选只做两件真事：还没读的、记过笔记的。角标数字带上卷数，
         不用点开就知道还有多少章要读。 */
      const filt = ui.catalogFilter || 'all';
      const unreadN = Math.max(0, chs.length - (cur - 1));
      const notedN = Object.keys(noteMap).length;
      const eta = readEta(b, chs.length, cur, resume);
      const content = kind === 'catalog'
        ? `${resumeHtml}${eta ? `<div class="cat-eta${eta.basis === 'pace' ? ' cat-eta-pace' : ''}" title="${eta.basis === 'pace'
          ? '按你读这卷的实际速度估算：平均每章约 ' + paceLabel(eta.avg) + '（' + eta.n + ' 次样本）'
          : '按每分钟 400 字估算；读上两章之后会改成按你的实际速度算'}">${icon('clock', 'ic-sm')}<span>${esc(eta.text)}</span>${eta.basis === 'pace' ? '<i class="eta-cal">实测</i>' : ''}</div>` : ''}${(() => {
          const off = b.local ? null : offlineInfo(b.id);
          return off ? `<div class="cat-eta cat-off">${icon('book', 'ic-sm')}已存本机 ${off.done}/${off.total} 章${off.failed ? ' · ' + off.failed + ' 章待补' : ' · 断网可读'}</div>` : '';
        })()}<div class="cat-search${ui.catRegex ? ' re-on' : ''}">${icon('search', 'ic-sm')}<input id="catalogSearch" placeholder="${ui.catRegex ? '正则匹配章名，如 第\\d+章|楔子' : '搜章节名，或直接输入第几章'}" autocomplete="off"><button class="cat-re-btn${ui.catRegex ? ' active' : ''}" data-action="toggle-cat-regex" title="按正则匹配章名" aria-pressed="${ui.catRegex ? 'true' : 'false'}">.*</button></div>
          <div class="cat-re-err" id="catReErr" hidden></div>
          <div class="cat-filters">
            ${[['all', '全部 ' + chs.length], ['unread', '未读 ' + unreadN], ['noted', '有笔记 ' + notedN]].map(([k, l]) =>
              `<button class="${filt === k ? 'active' : ''}" data-action="cat-filter" data-val="${k}" ${k === 'noted' && !notedN ? 'disabled' : ''}>${l}</button>`).join('')}
          </div>
          <ul class="catalog-list" id="catalogList">${chs.map((c, i) => {
            const no = i + 1;
            const n = noteMap[no] || 0;
            const read = no < cur;
            return `<li class="${no === cur ? 'active' : ''}${read ? ' read' : ''}" data-action="catalog-goto" data-ch="${no}">
              <span class="cl-title">${esc(c.title)}</span>
              <small>${read ? '<i class="ch-read">读过</i>' : ''}${n ? `<i class="ch-note" title="${n} 条笔记">✎${n}</i>` : ''}${no}</small></li>`;
          }).join('')}</ul>
          <div class="cat-empty" id="catNoMatch" hidden>没有匹配的章节<br><small>试试章名里的关键词，或直接输入第几章</small></div>
          <div class="cat-nav">
            <button class="btn btn-ghost btn-sm" data-action="reader-prev" ${cur <= 1 ? 'disabled' : ''}>${icon('left', 'ic-sm')} 上一章</button>
            <button class="btn btn-ghost btn-sm" data-action="copy-chapter" title="复制本章正文">${icon('brush', 'ic-sm')} 复制本章</button>
            ${cur >= chs.length
              ? `<button class="btn btn-primary btn-sm" data-action="finish-book" data-val="${b.id}">${(state.finished || {})[b.id] ? '已读竟 · 再看卡' : '合卷 · 记为读完'}</button>`
              : `<button class="btn btn-ghost btn-sm" data-action="reader-next">下一章 ${icon('right', 'ic-sm')}</button>`}
          </div>`
        : kind === 'annotation' ? annotationHtml(b)
        : `<div class="catalog-list bookmark-list">${marks.length ? marks.map((m, i) => (ui.bmNote === i ? `
            <li class="bm-editing" data-bm-editing="1">
              <div class="bm-edit-head">第 ${m.ch} 章${m.page ? ' · 第 ' + (m.page + 1) + ' 页' : ''} · 写在卷签上的话</div>
              <textarea id="bmNoteInput" rows="3" placeholder="为什么记下这一页？读到这里的想法…">${esc(m.note || '')}</textarea>
              <div class="bm-edit-acts">
                <button class="btn btn-ghost btn-sm" data-action="bm-note-cancel">取消</button>
                <button class="btn btn-primary btn-sm" data-action="bm-note-save" data-val="${i}">保存</button>
                ${m.note ? `<button class="btn btn-ghost btn-sm btn-danger" data-action="bm-note-clear" data-val="${i}">清除</button>` : ''}
              </div>
            </li>` : `
            <li data-action="bookmark-goto" data-val="${i}" class="${m.note ? 'has-note' : ''}">
              <span><b>${esc(m.title)}</b><small>${new Date(m.time).toLocaleDateString('zh-CN')} · 第 ${m.ch} 章${m.page ? ' · 第 ' + (m.page + 1) + ' 页' : ''}</small>
                ${m.note ? `<i class="bm-note">${esc(m.note)}</i>` : ''}</span>
              <button class="bm-del" data-action="bm-note-edit" data-val="${i}" title="${m.note ? '改备注' : '写备注'}">${icon('brush', 'ic-sm')}</button>
              <button class="bm-del" data-action="bookmark-del" data-val="${i}" title="删除卷签">${icon('trash', 'ic-sm')}</button>
            </li>`)).join('') : '<div class="cat-empty">还没有卷签<br><small>点顶部的星形按钮，把当前这一页收进卷签</small></div>'}</div>`;
      drawer.innerHTML = `<div class="catalog-head"><span>${esc(b.title)}</span>
          <button class="icon-btn" data-action="panel-close" title="关闭">${icon('close', 'ic-sm')}</button></div>
        ${tabs}${content}`;
    }
    a11ySweep(panel); a11ySweep(drawer);
    /* 正文与工具栏先 inert 掉，Tab 就不会从抽屉里跑到背后的翻页按钮上 */
    syncReaderInert();
    /* 筛选项是「粘」的：上次切到「未读」，这次打开目录仍按未读列，先把可见性过一遍，
       否则会先闪一下全量列表再收起 */
    if (kind === 'catalog' && (ui.catalogFilter || 'all') !== 'all') applyCatalogFilter();
    /* 读到第 180 章时点开目录，不能让人从第 1 章一路往下滚 */
    if (kind === 'catalog' && !drawer.hidden) {
      const list = drawer.querySelector('#catalogList');
      const act = list && list.querySelector('li.active');
      if (list && act) {
        const lr = list.getBoundingClientRect(), ar = act.getBoundingClientRect();
        list.scrollTop += (ar.top - lr.top) - (lr.height - ar.height) / 2;
      }
    }
    /* 抽屉/设置面板一打开就把焦点送进去，键盘 Tab 才不会又跑回底下的正文 */
    const into = (drawer.hidden ? panel : drawer);
    if (into && !into.hidden) {
      into.setAttribute('tabindex', '-1');
      into.setAttribute('role', 'dialog');
      into.setAttribute('aria-modal', 'true');
      into.setAttribute('aria-label', kind === 'settings' ? '读墨设置'
        : kind === 'notes' ? '校勘记' : '目录、卷签与笔记');
      into.focus({ preventScroll: true });
      /* 焦点直接落到第一个控件，键盘用户不用从容器开始一路 Tab */
      const firstCtl = into.querySelector('button:not([disabled]), input:not([disabled])');
      if (firstCtl) firstCtl.focus({ preventScroll: true });
    }
    /* 面板盖上来时把检索条收起，免得压在抽屉/设置上 */
    syncSearchNav();
  }
  function closePanel() {
    hideHlEdit();
    ui.bmNote = -1;
    cancelPanelClose();
    const mask = $('#readerMask'), panel = $('#readerPanel'), drawer = $('#catalogDrawer');
    const hadFocus = document.activeElement && (document.activeElement === panel || document.activeElement === drawer
      || (panel && panel.contains(document.activeElement)) || (drawer && drawer.contains(document.activeElement)));
    const finish = () => {
      if (mask) mask.hidden = true;
      if (panel) { panel.hidden = true; panel.innerHTML = ''; }
      if (drawer) { drawer.hidden = true; drawer.innerHTML = ''; }
      syncReaderInert(false);
      syncSearchNav();
    };
    /* 面板淡出、遮罩渐隐，动画走完再清内容；焦点先还回去，别等 */
    if (mask && !mask.hidden) mjExitDo(mask, 'mj-fade-out');
    if (panel && !panel.hidden) mjExitDo(panel, 'mj-out');
    if (drawer && !drawer.hidden) mjExitDo(drawer, 'mj-out-left');
    if (hadFocus) {
      /* 先解除正文的 inert，否则底栏按钮还带着 inert，focus() 会被静默忽略 */
      syncReaderInert(false);
      /* 优先回到当初点开它的那个按钮；换章后旧节点已不在 DOM 里，就退回阅读器本身 */
      const back = (ui.panelFrom && document.contains(ui.panelFrom)) ? ui.panelFrom : $('#reader');
      if (back) back.focus({ preventScroll: true });
      ui.panelFrom = null;
    }
    if ((mask && !mask.hidden) || (panel && !panel.hidden) || (drawer && !drawer.hidden)) {
      panelCloseTimer = setTimeout(() => {
        panelCloseTimer = 0;
        [mask, panel, drawer].forEach(mjExitCancel);
        finish();
      }, 180);
    } else finish();
  }
  function switchChapter(id, ch, pct) {
    hideHlEdit();
    /* 换章以后旧章那几条注就没意义了，浮窗先撤 */
    if (fnPop) closeFnPop();
    const b = getBook(id);
    ch = Math.max(1, Math.min(chapterList(b).length, ch));
    state.progress[id] = { ch, pct: pct || 0, updated: Date.now() };
    state.lastRead = id;
    /* 时间轴事件：翻章记一条，限 500 条，避免长年累积把 state 撑大 */
    state.readEvents = state.readEvents || [];
    state.readEvents.push({ t: Date.now(), id, ch });
    if (state.readEvents.length > 500) state.readEvents.splice(0, state.readEvents.length - 500);
    save();
    /* 新进度已写好，而 showReader 里还会结算一次滚动读数：那份读数属于换章前的
       旧章，同书换章时它的节点/书 id 校验全过得去，会把刚写的新章进度覆盖回旧章。
       这里先作废，让那次结算变成空操作；直接改路由进 showReader 的路径仍会正常结算。 */
    ui.scrollProbe = null;
    history.replaceState(null, '', '#/reader/' + id + '/' + ch);
    showReader(id, ch);
    closePanel();
    if (ui.searchNavOn) syncSearchNav();
  }

  /* ---------- 阅读器内文搜索：在本书已载入的章节里找词，点结果跳到命中段落 ---------- */
  let searchAllToken = 0;
  let readerSearchTimer = 0;
  const SEARCH_SHOW_LIMIT = 200;
  /* 输入时别每敲一个字就把全书重扫一遍（长卷上千章会明显卡手） */
  function scheduleBookSearch(b, q) {
    clearTimeout(readerSearchTimer);
    readerSearchTimer = setTimeout(() => { readerSearchTimer = 0; runBookSearch(b, q); }, 140);
  }
  function openReaderSearch() {
    const b = getBook(readerRoot.dataset.currentBook); if (!b) return;
    cancelPanelClose();
    mjExitCancel($('#searchDrawer'));
    const mask = $('#readerMask'), d = $('#searchDrawer');
    if (!mask || !d) return;
    const from = document.activeElement;
    if (from && from !== document.body) ui.searchFrom = from;
    mask.hidden = false; d.hidden = false;
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
    d.setAttribute('aria-label', '在《' + b.title + '》中检索');
    d.setAttribute('tabindex', '-1');
    const rec = contentCache[b.id];
    /* 只数「真拿到正文」的章：失败章在缓存里也留了一条 {paras:null,error} 记录，
       按 filter(Boolean) 数会把断网那一轮全算成已检索，进而 needNet 恒为 false，
       恢复网络后再也没有「联网检索全书 / 重试未取回」的入口。 */
    const cached = (rec && rec.chapters ? rec.chapters.filter((c) => c && c.paras && c.paras.length).length : 0);
    const total = chapterList(b).length;
    const needNet = b.online && cached < total;
    const curCh = Number(readerRoot.dataset.currentCh) || 0;
    const rng = ui.searchRange === 'this' && !curCh ? 'all' : ui.searchRange;
    const rangeBtns = [['all', '全书'], ['unread', '未读'], ['this', '本章']]
      .filter(([k]) => k !== 'this' || curCh)
      .map(([k, l]) => `<button class="so-chip${rng === k ? ' active' : ''}" data-action="search-range" data-val="${k}" aria-pressed="${rng === k}">${l}</button>`).join('');
    d.innerHTML = `<div class="search-head"><span>在《${esc(b.title)}》中检索</span>
        <button class="icon-btn" data-action="search-close" title="关闭">${icon('close', 'ic-sm')}</button></div>
      <div class="search-bar">${icon('search', 'ic-sm')}<input id="searchBox" placeholder="${ui.searchRegex ? '输入正则，如 第\\d+章' : '输入要找的词句'}" autocomplete="off" aria-label="本书内搜索"></div>
      <div class="search-opts">
        <div class="so-chips" role="group" aria-label="检索范围">${rangeBtns}</div>
        <button class="so-regex${ui.searchRegex ? ' active' : ''}" data-action="search-regex" aria-pressed="${ui.searchRegex}" title="按正则表达式检索">.*</button>
      </div>
      <div class="search-err" id="searchErr" role="alert" hidden></div>
      ${needNet ? `<div class="search-hint" id="searchHint">已检索已读过的 ${cached} / ${total} 章 · <button class="linklike" data-action="search-all">联网检索全书</button></div>` : ''}
      <div class="search-results" id="searchResults"><div class="search-empty">输入关键词，在本书内查找</div></div>`;
    const inp = d.querySelector('#searchBox');
    /* 输入框先备好再解除正文 inert，否则焦点会被 inert 里的旧节点抢走 */
    if (inp) { inp.focus(); inp.addEventListener('input', () => scheduleBookSearch(b, inp.value.trim())); }
    syncReaderInert();
  }
  function closeReaderSearch() {
    searchAllToken += 1; /* 抽屉关了就别让后台继续拉章节 */
    clearTimeout(readerSearchTimer); readerSearchTimer = 0;
    const d = $('#searchDrawer');
    const cat = $('#catalogDrawer'), pnl = $('#readerPanel');
    const othersOpen = (cat && !cat.hidden) || (pnl && !pnl.hidden);
    if (d && !d.hidden) mjExitDo(d, 'mj-out-right', () => { d.hidden = true; d.innerHTML = ''; syncReaderInert(); });
    /* 焦点回到「搜索」按钮，键盘不会卡在被清空的抽屉里；背后还有面板开着就交给它 */
    if (!othersOpen) {
      /* 必须先把正文的 inert 解除：目标按钮就在底栏里，inert 状态下 focus() 会被静默吞掉，
         焦点最终掉到 body，读屏会从页面开头重念 */
      syncReaderInert(false);
      const back = (ui.searchFrom && document.contains(ui.searchFrom)) ? ui.searchFrom : $('#reader');
      if (back) back.focus({ preventScroll: true });
    } else if (!d || d.hidden) syncReaderInert();
    ui.searchFrom = null;
    const mask = $('#readerMask');
    /* 没有其它面板开着时才撤掉遮罩，免得关了搜索却把背后的面板露出来 */
    if (mask && !othersOpen) {
      mjExitDo(mask, 'mj-fade-out', () => { mask.hidden = true; });
    }
  }
  /* 单段命中位置：普通词按字面找，正则走 RegExp。每段只取第一处——
     同一段列两条几乎一样的片段纯属噪音，跳转也只定位到段，看不出差别。 */
  function matchSpans(p, q, re) {
    const out = [];
    if (re) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(p))) {
        /* 零宽断言（^、\b）匹配空串，mark 出来是个空壳，推进游标继续找 */
        if (!m[0].length) { re.lastIndex += 1; continue; }
        return [[m.index, m[0].length]];
      }
      return out;
    }
    const i = p.indexOf(q);
    return i < 0 ? out : [[i, q.length]];
  }
  /* 命中片段：左右各带 24 字上下文，超长匹配（如 .*）只标前 60 字，
     否则一条结果能把整个抽屉撑成一屏。返回值已转义，渲染时不能再 esc。 */
  function snippetHtml(p, idx, len) {
    const s = Math.max(0, idx - 24);
    const take = Math.min(len, 60);
    const tailStart = idx + len;
    const tailEnd = Math.min(p.length, tailStart + 24);
    const tail = esc(p.slice(tailStart, tailEnd));
    return (s > 0 ? '…' : '') + esc(p.slice(s, idx))
      + '<mark>' + esc(p.slice(idx, idx + take)) + (len > take ? '…' : '') + '</mark>'
      + tail + (tailEnd < p.length ? '…' : '');
  }
  function runBookSearch(b, q) {
    const box = $('#searchResults'); if (!box) return;
    const errBox = $('#searchErr');
    const rec = contentCache[b.id];
    ui.searchHits = []; ui.searchIdx = -1;
    if (errBox) { errBox.hidden = true; errBox.textContent = ''; }
    if (!q) { box.innerHTML = '<div class="search-empty">输入关键词，在本书内查找</div>'; return; }
    let re = null;
    if (ui.searchRegex) {
      try { re = new RegExp(q, 'g'); }
      catch (err) {
        if (errBox) { errBox.hidden = false; errBox.textContent = '正则写法有误：' + ((err && err.message) || '无法解析'); }
        box.innerHTML = '<div class="search-empty">改好表达式后会自动重新检索</div>';
        return;
      }
    }
    /* 正文来源有两条：在线/本地卷走 contentCache，内置卷直接走同步源。
       只翻 contentCache 的话，内置卷（含单文件离线版）会永远被当成「还没载入正文」。 */
    const chs = loadedParas(b, rec);
    if (!chs.length) { box.innerHTML = '<div class="search-empty">这本书还没载入正文</div>'; return; }
    const cur = Number(readerRoot.dataset.currentCh) || 1;
    const range = ui.searchRange;
    const titles = chapterList(b);
    const hits = [];
    chs.forEach((paras, i) => {
      if (!paras) return;
      const no = i + 1;
      /* 「读过的章」= 章号小于当前章，和目录里的「读过」标记同一套口径 */
      if (range === 'unread' && no < cur) return;
      if (range === 'this' && no !== cur) return;
      paras.forEach((p, pi) => {
        if (!p) return;
        matchSpans(p, q, re).forEach(([idx, len]) => {
          if (hits.length < 20000) hits.push({ ch: no, pi, frag: snippetHtml(p, idx, len) });
        });
      });
    });
    if (!hits.length) {
      const where = range === 'this' ? '本章' : range === 'unread' ? '未读的章节' : '';
      box.innerHTML = '<div class="search-empty">' + (where ? where + '里' : '')
        + '没有找到「' + esc(q) + '」' + (where ? '<br><small>可以切到「全书」再找一遍</small>' : '') + '</div>';
      return;
    }
    ui.searchHits = hits; ui.searchQ = q;
    /* 全部命中仍留在 ui.searchHits 里，「上一处 / 下一处」能走完；
       但列表一次铺几百上千个 button 会拖垮抽屉，只列前 200 条并说明。 */
    const shown = hits.slice(0, SEARCH_SHOW_LIMIT);
    const tip = hits.length > SEARCH_SHOW_LIMIT
      ? `列表只列前 ${SEARCH_SHOW_LIMIT} 处；「上一处 / 下一处」仍可走完全部 ${hits.length} 处`
      : '点结果跳过去，之后可用「上一处 / 下一处」接着翻';
    const where = range === 'this' ? '本章' : range === 'unread' ? '未读章' : '全书';
    box.innerHTML = `<div class="search-count">在${where}找到 ${hits.length} 处匹配${re ? '（正则）' : ''}<span class="sc-tip">${tip}</span></div>`
      + shown.map((h, i) => {
        const t = titles[h.ch - 1] && titles[h.ch - 1].title;
        const tn = t ? (t.length > 14 ? t.slice(0, 14) + '…' : t) : '';
        return `<button class="search-item" data-action="search-go" data-val="${i}">
         <span class="si-ch">第 ${h.ch} 章${tn ? ' · ' + esc(tn) : ''}</span><span class="si-frag">${h.frag}</span>
       </button>`;
      }).join('');
  }
  /* 切换范围 / 正则开关后按当前输入重跑，不用用户再敲一遍 */
  function refreshBookSearch() {
    const b = getBook(readerRoot.dataset.currentBook); if (!b) return;
    const q = (($('#searchBox') || {}).value || '').trim();
    clearTimeout(readerSearchTimer); readerSearchTimer = 0;
    runBookSearch(b, q);
  }
  /* 跳到第 i 处命中：跨章要等正文渲染完再定位，否则段落还不存在 */
  function jumpSearchHit(i) {
    const hits = ui.searchHits || [];
    if (!hits.length) return;
    if (i < 0) { toast('已经是第一处'); return; }
    if (i >= hits.length) { toast('已经是最后一处'); return; }
    const b = getBook(readerRoot.dataset.currentBook); if (!b) return;
    ui.searchIdx = i; ui.searchNavOn = true; ui.searchBook = b.id;
    const h = hits[i];
    const cur = Number(readerRoot.dataset.currentCh) || 1;
    if (cur !== h.ch) { switchChapter(b.id, h.ch, 0); setTimeout(() => { focusSearchHit(h.pi); syncSearchNav(); }, 320); }
    else { focusSearchHit(h.pi); syncSearchNav(); }
  }
  function syncSearchNav() {
    const bar = $('#searchNav'); if (!bar) return;
    const n = (ui.searchHits || []).length;
    const drawerOpen = !(($('#catalogDrawer') || {}).hidden) || !(($('#readerPanel') || {}).hidden);
    const on = ui.searchNavOn && n > 0 && ui.searchIdx >= 0 && !drawerOpen
      && readerRoot && readerRoot.dataset.currentBook === ui.searchBook;
    bar.hidden = !on;
    if (!on) return;
    const c = $('#searchNavCount'); if (c) c.textContent = (ui.searchIdx + 1) + ' / ' + n;
    const prev = $('[data-action="search-nav-prev"]'), next = $('[data-action="search-nav-next"]');
    if (prev) prev.disabled = ui.searchIdx <= 0;
    if (next) next.disabled = ui.searchIdx >= n - 1;
  }
  function closeSearchNav() {
    ui.searchNavOn = false; ui.searchHits = []; ui.searchIdx = -1; ui.searchBook = '';
    const bar = $('#searchNav'); if (bar) bar.hidden = true;
  }
  function focusSearchHit(pi) {
    const flip = readerFlipMode();
    let tries = 0;
    const once = () => {
      let el;
      if (flip) {
        const targetIdx = pi + 2; /* no + h1 占两个 idx，段 j 的 flip idx 即 j+2 */
        const pg = flipState.pages.findIndex((pg) => pg.some((it) => it.idx === targetIdx));
        if (pg >= 0) { flipState.page = pg; renderFlipPage(''); }
        el = $('#flipPage [data-fi="' + targetIdx + '"]');
      } else {
        el = $('#readerPaper p[data-pi="' + pi + '"]');
      }
      if (el) {
        if (!flip) el.scrollIntoView({ block: 'center' });
        el.classList.remove('search-hit'); void el.offsetWidth; el.classList.add('search-hit');
        setTimeout(() => el.classList.remove('search-hit'), 2800);
        return;
      }
      if (tries++ < 12) { setTimeout(once, 90); return; }
      toast('这一页还没渲染出来');
    };
    once();
  }
  function cancelSearchAll() {
    searchAllToken += 1;
    const b = getBook(readerRoot.dataset.currentBook);
    const q = (($('#searchBox') || {}).value || '').trim();
    if (b) runBookSearch(b, q); /* 取消后立刻给出「已载入部分」的结果 */
    const hint = $('#searchHint');
    if (hint) hint.innerHTML = '已取消 · 只检索已载入的章节 <button class="linklike" data-action="search-all">继续检索全书</button>';
  }
  async function searchAll(b) {
    if (!b) return;
    const box = $('#searchResults'), hint = $('#searchHint');
    const total = chapterList(b).length;
    const token = ++searchAllToken;
    let done = 0;
    const paint = () => {
      if (token !== searchAllToken) return;
      if (box) box.innerHTML = '<div class="search-empty">正在联网载入全书… <b>' + done + ' / ' + total
        + '</b> 章<br><small>可继续输入关键词，或 <button class="linklike" data-action="search-all-cancel">取消检索</button></small></div>';
      if (hint) hint.innerHTML = '已载入 ' + done + ' / ' + total + ' 章';
    };
    paint();
    const queue = [];
    for (let i = 1; i <= total; i++) queue.push(i);
    const worker = async () => {
      while (queue.length && token === searchAllToken) {
        const i = queue.shift();
        try { await ensureChapter(b, i); } catch (e) { /* 单章失败不打断其它章 */ }
        done += 1;
        if (done % 4 === 0 || done === total) paint();
      }
    };
    /* 3 路并发：原来逐章串行，长卷最坏是 N × 单章超时；也别开太大把在线源打爆 */
    await Promise.all(Array.from({ length: Math.min(3, total) }, worker));
    if (token !== searchAllToken) return;
    const q = (($('#searchBox') || {}).value || '').trim();
    clearTimeout(readerSearchTimer); readerSearchTimer = 0;
    runBookSearch(b, q);
    /* 「done / total」只说明跑完了多少章，不等于取到了多少章：断网或书源限流时
       整本跑完可能一大半是空的，用户会以为「全网没有这个词」。
       这里把结果拆成「取到 / 冷却中 / 失败」三类，冷却的给一键重试。 */
    const rec = contentCache[b.id];
    let got = 0, cooling = 0, missing = 0;
    for (let i = 0; i < total; i++) {
      const c = rec && rec.chapters && rec.chapters[i];
      if ((c && c.paras && c.paras.length) || SRC.getChapterSync(b.id, i + 1)) { got += 1; continue; }
      if (c && c.error && Date.now() < (c.retryAt || 0)) cooling += 1; else missing += 1;
    }
    if (hint) {
      let s = '已检索 ' + got + ' / ' + total + ' 章';
      if (cooling) s += ' · ' + cooling + ' 章请求冷却中';
      if (missing) s += ' · ' + missing + ' 章取回失败';
      if (cooling || missing) s += ' · <button class="linklike" data-action="search-all">重试未取回的章</button>';
      hint.innerHTML = s;
    }
  }

  /* ---------- 路由 ---------- */
  function parseRoute() {
    const raw = (location.hash || '#/store').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    const name = parts[0] || 'store';
    return { name, id: parts[1], ch: Number(parts[2]) || 1, tab: name === 'store' ? (parts[1] || 'home') : '' };
  }
  /* 在线书的目录是懒取的：一键进详情页只有「开卷取回」占位，篇目会显示成 1。
   * 打开详情时补取一次目录，取到就重绘，取不到（离线）就保持占位。 */
  const tocTried = {};
  const tocFailAt = {};
  /* 断网时取目录是立刻 reject 的，一失败就把 tocTried 放回 false、再 render 又触发一次，
     会变成「永远停在正在取回 + 每秒上千次失败请求」。所以失败后要停手：
     钉住 tocTried、记下失败时刻，8 秒内不自动重试；离开详情页再进来才重新自动试一次。 */
  const TOC_COOLDOWN = 8000;
  async function hydrateOnlineToc(id, force) {
    const b = getBook(id);
    if (!b || !b.online || tocTried[id]) return;
    if (!force && (b.chapters || []).length > 1) return;
    const src = SRC.get(b.sourceId);
    if (!src || typeof src.getBookMeta !== 'function') return;
    const lastFail = tocFailAt[id] || 0;
    if (!force && lastFail && Date.now() - lastFail < TOC_COOLDOWN) { ui.tocFailed = true; ui.tocOffline = !online(); return; }
    /* 明确断网就别发了：省电，也不用让用户对着转圈等 */
    if (!online()) {
      tocTried[id] = true; ui.tocLoading = false; ui.tocFailed = true; ui.tocOffline = true;
      tocFailAt[id] = Date.now();
      const now = parseRoute();
      if (now.name === 'book' && now.id === id) render();
      return;
    }
    tocTried[id] = true;
    ui.tocLoading = true; ui.tocFailed = false;
    const cur = parseRoute();
    if (cur.name === 'book' && cur.id === id) { const box = $('#tocPanel'); if (box) box.innerHTML = tocLoadingHtml(); }
    try {
      const m = await src.getBookMeta(id, { force });
      if (m && m.chapters && m.chapters.length > 1) {
        b.chapters = m.chapters;
        delete tocFailAt[id];
      } else {
        ui.tocFailed = true; tocFailAt[id] = Date.now();
      }
    } catch (e) { ui.tocFailed = true; tocFailAt[id] = Date.now(); }
    ui.tocLoading = false;
    ui.tocOffline = !online();
    const now = parseRoute();
    if (now.name === 'book' && now.id === id) render();
  }

  function tocLoadingHtml() {
    return `<div class="toc-status">${icon('refresh', 'ic-sm')} 正在取回目录 …</div>`;
  }
  function renderNav(active) {
    $('#sideNav').innerHTML = NAV.map((n) => `<button class="nav-item ${n.key === active ? 'active' : ''}" data-go="${n.key}">
      ${icon(n.icon)}<span>${n.label}</span>${n.key === 'shelf' && state.shelf.length ? `<span class="badge">${state.shelf.length}</span>` : ''}</button>`).join('');
    $('#bottomNav').innerHTML = NAV.map((n) => `<button class="${n.key === active ? 'active' : ''}" data-go="${n.key}">
      ${icon(n.icon)}<span>${n.label}</span></button>`).join('');
  }
  function render() {
    const r = parseRoute();
    if (r.name === 'reader') { showReader(r.id, r.ch); return; }
    hideReader();
    /* 离开详情页就把「这次取过目录」的记账清掉：下次再进来（哪怕刚断过网）
       还会自动试一次，但停在页面上时不会反复空转。 */
    if (r.name !== 'book') {
      Object.keys(tocTried).forEach((k) => { delete tocTried[k]; });
      Object.keys(tocFailAt).forEach((k) => { delete tocFailAt[k]; });
    }
    if (r.name !== 'shelf') closeShelfMenu();
    /* 离开书架就把「那一月已竟」的过滤放下：它只是「这一眼只看这批」，
       不是给书架改的长期设置——回头再进书架该看到全部，不然哪天少了几卷会以为丢了。
       进阅读器不算离开（那里提前 return 了），读完折回书架还看得见刚才那批。 */
    if (r.name !== 'shelf') ui.shelfFin = null;
    ui.nav = NAV.some((n) => n.key === r.name) ? r.name
      : (['book', 'search', 'category', 'rank'].includes(r.name) ? 'store'
        : (['subscribe', 'lists'].includes(r.name) ? 'me' : ui.nav));
    renderNav(ui.nav);
    let html;
    switch (r.name) {
      case 'store': html = storeHtml(['category', 'rank'].includes(r.tab) ? r.tab : 'home'); break;
      case 'category': case 'rank': {
        /* 旧链接平滑迁到书肆子页，底部仍高亮「书肆」 */
        try { history.replaceState(null, '', '#/store/' + r.name); } catch (e) { /* file:// 忽略 */ }
        html = storeHtml(r.name); break;
      }
      case 'shelf': html = pageShelf(); break;
      case 'search': html = pageSearch(); break;
      case 'book': html = pageBook(r.id); break;
      case 'me': html = pageMe(); break;
      case 'subscribe': html = pageSubscribe(); break;
      case 'lists': html = pageLists(); break;
      default: html = storeHtml('home');
    }
    view.innerHTML = html;
    if (r.name === 'shelf') applyShelfSearch(ui.shelfSearch);
    if (r.name === 'me') applyNoteFilter();
    a11ySweep(view);
    markScrollableRows(view);
    window.scrollTo(0, pendingScroll);
    pendingScroll = 0;
    if (r.name === 'search') {
      renderSearchBody('');
      const input = $('#searchInput');
      if (input) setTimeout(() => input.focus(), 60);
    }
    startBanner(r.name === 'store' && (r.tab || 'home') === 'home');
    if (r.name === 'book') hydrateOnlineToc(r.id);
  }
  function startBanner(on) {
    clearInterval(bannerTimer); bannerTimer = null;
    if (!on) return;
    /* 系统设了「减少动态效果」就不自动轮播，只留手动切换 */
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    bannerTimer = setInterval(() => {
      if (document.hidden || parseRoute().name !== 'store') return;
      const box = $('#bannerBox'); if (!box) return;
      /* 鼠标停在横幅上、或键盘焦点在横幅里时不换卷：
         重绘会把用户正在操作的按钮冲掉，焦点跟着掉回 body */
      if (box.matches(':hover')) return;
      const ae = document.activeElement;
      if (ae && ae.closest && ae.closest('#bannerBox')) return;
      ui.banner = (ui.banner + 1) % D.BANNERS.length;
      box.innerHTML = bannerHtml();
      a11ySweep(box);
    }, 5200);
  }

  /* ---------- 主题 ---------- */
  function applyTheme() {
    document.body.dataset.theme = state.settings.theme === 'night' ? 'night' : 'day';
    const u = $('#themeIcon use'); if (u) u.setAttribute('href', state.settings.theme === 'night' ? '#i-sun' : '#i-moon');
    const meta = $('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', state.settings.theme === 'night' ? '#14181a' : '#f5f1e8');
  }

  /* ---------- 图版：夜读时把白底的图压暗 ---------- */
  const IMAGE_PAPER = ['auto', 'off', 'dim', 'invert'];
  /* auto 跟着纸张走：夜墨压暗、其余原样。分成四档而不是一个开关，
     是因为扫描版黑白漫画该反色、彩色插画只能压暗——反色会把彩图变成负片 */
  function imagePaperMode() {
    const v = IMAGE_PAPER.indexOf(state.settings.imagePaper) >= 0 ? state.settings.imagePaper : 'auto';
    if (v !== 'auto') return v;
    return state.settings.paper === 'night' ? 'dim' : 'off';
  }
  /* 档位挂在 #reader 的 data 上，不写进 img 的 style：翻页每翻一次都重画
     DOM，内联样式跟着旧节点一起没了，而选择器一直有效 */
  function applyImagePaper() {
    const r = $('#reader');
    if (!r) return;
    r.dataset.imgpaper = imagePaperMode();
    r.dataset.scanonly = state.settings.imgScanOnly === false ? '0' : '1';
  }

  /* 判一张图是不是「扫描类」：纸底米黄、线条灰黑的，色度很低；
     彩页随便一处都带饱和。用「有彩像素占比」而不是平均色度——整张发黄的白纸
     平均色度也不低，会让黑白页被误判成彩页。 */
  const SCAN_SAT = 26;        /* 通道差超过这个才算「有彩」 */
  const SCAN_RATIO = 0.06;    /* 有彩像素超过 6% 就是彩页 */
  const imgScanCache = new Map();
  function imgScanKey(src) {
    if (!src) return '';
    /* dataURL 动辄几 MB，直接当键会把整张图留在内存里 */
    return src.length + '|' + src.slice(0, 72) + '|' + src.slice(-72);
  }
  function noteImgScan(img) {
    if (!img || img.dataset.scan) return;
    const src = img.currentSrc || img.src || '';
    const key = imgScanKey(src);
    if (imgScanCache.has(key)) { img.dataset.scan = imgScanCache.get(key) ? '1' : '0'; return; }
    if (!img.naturalWidth || !img.naturalHeight) return;
    let scan = true;
    try {
      const N = 28;
      const cv = document.createElement('canvas');
      cv.width = N; cv.height = N;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, N, N);
      const d = g.getImageData(0, 0, N, N).data;
      let colored = 0, seen = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 40) continue;
        seen++;
        const mx = Math.max(d[i], d[i + 1], d[i + 2]);
        const mn = Math.min(d[i], d[i + 1], d[i + 2]);
        if (mx - mn >= SCAN_SAT) colored++;
      }
      scan = !seen || colored / seen < SCAN_RATIO;
    } catch (e) {
      /* 跨域图会污染画布读不出来：当彩页处理，宁可压暗也别反成负片 */
      scan = false;
    }
    imgScanCache.set(key, scan);
    if (imgScanCache.size > 300) imgScanCache.delete(imgScanCache.keys().next().value);
    img.dataset.scan = scan ? '1' : '0';
  }

  /* 正文图是每次翻页重建的：挂在节点上监听会随节点一起消失，
     所以监听器只装一次、装在一直存在的 #readerRoot 上。
     load 用捕获阶段——img 的 load 不冒泡，但捕获阶段能拦到 */
  let scanWatched = false;
  function watchScanImages() {
    if (scanWatched || !readerRoot) return;
    scanWatched = true;
    readerRoot.addEventListener('load', (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG') noteImgScan(t);
    }, true);
    const pick = (n) => {
      if (!n || n.nodeType !== 1) return;
      if (n.tagName === 'IMG') noteImgScan(n);
      else if (n.querySelectorAll) n.querySelectorAll('img').forEach(noteImgScan);
    };
    new MutationObserver((list) => {
      list.forEach((m) => { if (m.addedNodes) m.addedNodes.forEach(pick); });
    }).observe(readerRoot, { childList: true, subtree: true });
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('click', (e) => {
    if (ui.longPressed) { ui.longPressed = false; e.preventDefault(); return; }
    /* 排序把手：点它只该「准备拖」，不该顺手把卷打开 */
    if (e.target.closest('[data-shelf-grip]')) { e.preventDefault(); return; }
    /* 整理模式下行内任意位置都算勾选，别让点标题把面板关掉 */
    if (ui.noteMulti) {
      const row = e.target.closest('[data-note-item]');
      if (row) { e.preventDefault(); toggleNotePick(row); return; }
    }
    const goEl = e.target.closest('[data-go]');
    if (goEl) { go(goEl.dataset.go); return; }
    /* 点别处就收掉注浮窗；点注号本身（.fn-ref）和浮窗内部都不算 */
    if (fnPop && !e.target.closest('#fnPop') && !e.target.closest('.fn-ref')) closeFnPop();
    const el = e.target.closest('[data-action]');
    if (!el) {
      /* 刚划完字时点正文只收起工具条，别顺手翻页 */
      if ($('#hlPop') && !$('#hlPop').hidden) { hideHlPop(); return; }
      /* 点已有的划线是「编辑它」，别把当页翻过去、也别收工具条 */
      if (e.target.closest('mark.hl-mark')) return;
      if (e.target.closest('#readerBody') && !e.target.closest('button')) {
        if (ui.flipSwiped) { ui.flipSwiped = false; return; }
        if (readerFlipMode()) {
          const rect = $('#readerBody').getBoundingClientRect();
          const x = (e.clientX - rect.left) / rect.width;
          if (x < 0.32) { flipBy(-1); return; }
          if (x > 0.68) { flipBy(1); return; }
        }
        $('#readerTop').classList.toggle('ctrl-hidden');
        $('#readerBottom').classList.toggle('ctrl-hidden');
      }
      return;
    }
    const a = el.dataset.action, id = el.dataset.id, val = el.dataset.val, ch = Number(el.dataset.ch);
    switch (a) {
      case 'open-search': go('search'); break;
      case 'import-books': $('#fileInput').click(); break;
      case 'import-comic': $('#imageFileInput').click(); break;
      case 'comic-zoom': {
        const img = $('#comicImg'); if (!img) break;
        const cur = Number(img.dataset.zoom || 1);
        const z = val === 'fit' ? 1 : (val === '+' ? Math.min(3, cur + 0.25) : Math.max(0.5, cur - 0.25));
        /* 双图并排时两张一起缩：只放大左边那张，同屏两张大小不一，看着像排版出错 */
        $$('.comic-page img').forEach((x) => {
          x.dataset.zoom = String(z);
          x.style.transform = 'scale(' + z + ')';
        });
        break;
      }
      case 'comic-crop': {
        const pg = $('.comic-page'); if (!pg) break;
        pg.classList.toggle('cropped');
        toast(pg.classList.contains('cropped') ? '切边模式：铺满屏幕' : '适应宽度');
        break;
      }
      /* 漫画版式三件事：一屏放几张、谁在左、横图要不要独占。
         每一件都改「这一屏该怎么排」，所以都要重画正文；面板本身不重画，只改高亮 */
      case 'set-comicpages': {
        state.settings.comicPages = COMIC_PAGES.indexOf(val) >= 0 ? val : 'auto';
        save(); repaintReader(true);
        break;
      }
      case 'set-comicorder': {
        state.settings.comicRTL = val === 'rtl';
        save(); repaintReader(true);
        break;
      }
      case 'set-comicspread': {
        state.settings.comicSpread = val !== '0';
        save(); repaintReader(true);
        break;
      }
      case 'check-sources': checkSources(); break;
      case 'export-backup': exportBackup(); break;
      case 'compare-backups': showBackupCompare(); break;
      case 'compare-pick-a': pickBackupCompare('a'); break;
      case 'compare-pick-b': pickBackupCompare('b'); break;
      case 'backup-compare-close': closeBackupCompare(); break;
      case 'backup-merge-go':
      case 'backup-overwrite-go': answerBackupReview(true); break;
      case 'backup-merge-cancel':
      case 'backup-overwrite-cancel': answerBackupReview(false); break;
      case 'backup-receipt-done': finishBackupReceipt(); break;
      case 'backup-export-done': closeBackupExport(); break;
      case 'import-done': closeImportReport(); break;
      case 'boot-download': downloadBootRaw(); break;
      case 'boot-report': showBootReport(); break;
      case 'import-preview-go': answerImportPreview(true); break;
      case 'import-preview-cancel': answerImportPreview(false); break;
      case 'import-preview-toggle': {
        const p = ui.importPreview;
        if (!p) break;
        const i = Number(el.dataset.idx);
        if (p.picked.has(i)) p.picked.delete(i); else p.picked.add(i);
        const at = i;
        paintImportPreview();
        const again = $(`#importPreview [data-action="import-preview-toggle"][data-idx="${at}"]`);
        if (again) again.focus({ preventScroll: true });
        break;
      }
      case 'danger-go': answerDanger(true); break;
      case 'danger-cancel': answerDanger(false); break;
      case 'clean-covers': {
        /* 只掉图片，保留每本书选过的底纹 / 配色 / 印章，封面还会按原风格重新生成，
           不至于一键清成全白。 */
        const ids = Object.keys(state.covers || {}).filter((x) => state.covers[x] && state.covers[x].image);
        if (!ids.length) { toast('没有可清理的封面图'); break; }
        askDanger(dangerCoverSpec(ids)).then((yes) => {
          if (!yes) return;
          ids.forEach((x) => { delete state.covers[x].image; });
          markCoversDirty();
          const okSave = save();
          if (okSave) ui.storageFull = false;
          /* 这一行在墨斋页中部，直接 render() 会把页面滚回页首（按钮刚点完就被甩走）。
             rerender() 会带上当前 scrollY，清完还留在原地，能接着看占用降了多少。 */
          rerender();
          toast(okSave ? '已清理 ' + ids.length + ' 张封面图' : '封面图已清理，但空间仍然不够，建议导出备份后清理已导入的卷');
        });
        break;
      }
      case 'import-backup': {
        const inp = $('#backupFileInput');
        if (inp) { inp.dataset.mode = 'replace'; inp.click(); }
        break;
      }
      case 'merge-backup': {
        const inp = $('#backupFileInput');
        if (inp) { inp.dataset.mode = 'merge'; inp.click(); }
        break;
      }
      case 'export-volume': exportVolume(id); break;
      case 'export-epub': exportEpub(id); break;
      case 'delete-local': deleteLocalBook(id); break;
      case 'edit-local': openMetaEditor(id); break;
      case 'rechapter-open': openRechapter(id); break;
      case 'rechapter-close': closeRechapter(); break;
      case 'rechapter-mode': {
        const t = ui.rechapter; if (!t) break;
        rechapterReadInputs();
        t.mode = val === 'size' ? 'size' : 're';
        t.preview = null; t.err = '';
        renderRechapter();
        break;
      }
      case 'rechapter-preview': {
        const t = ui.rechapter; if (!t) break;
        rechapterReadInputs();
        try {
          t.preview = MJ.importer.rechapter((contentCache[t.id] || {}).chapters || [],
            t.mode === 'size' ? { size: t.size } : { re: t.re });
          t.err = '';
        } catch (e) { t.preview = null; t.err = e.message || '规则不可用'; }
        renderRechapter();
        break;
      }
      case 'rechapter-apply': {
        rechapterReadInputs();
        applyRechapter();
        break;
      }
      case 'meta-close': closeMetaEditor(); break;
      case 'meta-save': {
        const bid = ui.metaDraft; if (!bid) break;
        const ti = $('#metaTitle'), ai = $('#metaAuthor');
        /* 卷名/作者会被直接拼进封面与卡片 HTML，尖括号与 & 必须换成全角，否则等于允许注入标签 */
        const plain = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '〈', '>': '〉', '&': '＆' }[c]));
        const title = plain(((ti && ti.value) || '').trim());
        const author = plain(((ai && ai.value) || '').trim());
        if (!title) { toast('卷名不能为空'); break; }
        const b = state.localBooks.find((x) => x.id === bid); if (!b) break;
        b.title = title;
        b.author = author || '本地导入';
        b.seal = title.replace(/[《》\s]/g, '').charAt(0) || '卷';
        save(); closeMetaEditor(); rerender();
        toast('已更新卷册信息');
        break;
      }
      case 'go-me-fin': {
        /* 去墨斋的「已竟」：不止换页，还要落到那一格上——
           书肆里写完的账都在墨斋深处，落在页顶等于还得自己滚一遍 */
        go('me');
        setTimeout(() => {
          const t = Array.from(document.querySelectorAll('.section-title'))
            .find((x) => /^已竟/.test(x.textContent || ''));
          if (t) { try { t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { t.scrollIntoView(); } }
        }, 90);
        break;
      }
      case 'go-shelf': {
        /* 带着「年-月」过来就是「只看这一月读完的卷」，没带就照旧去书架
           （先清掉上次带的，不然从已竟随便点一次还挂着老月份） */
        const fm = /^(\d{4})-(\d{1,2})$/.exec(String(val || ''));
        ui.shelfFin = fm ? { year: Number(fm[1]), month: Number(fm[2]) } : null;
        go('shelf');
        break;
      }
      case 'clear-shelf-fin': ui.shelfFin = null; rerender(); break;
      case 'go-store': go('store'); break;
      case 'go-rank': go('store/rank'); break;
      case 'history-back': history.length > 1 ? history.back() : go('store'); break;
      case 'toggle-theme': {
        const night = toggleNight();
        rerender();
        toast(night ? '已切换夜墨模式' : '已回到宣纸日光'); break;
      }
      case 'open-book': go('book/' + id); break;
      case 'toggle-source': {
        const s = SRC.get(id); if (!s) break;
        /* 旧写法靠 setEnabled 改同一个对象后再读 s.enabled 来定 markSource 的 off，
           顺序一换就错。这里先把「想停用还是想启用」算清楚，再落盘。 */
        const wantOff = s.enabled !== false;
        SRC.setEnabled(id, !wantOff);
        if (!markSource(id, wantOff)) {
          /* 停用名单没存下：会话里的开关也拨回去，别留一个重启就变样的状态 */
          SRC.setEnabled(id, wantOff);
          if (bootKeyLocked(OFF_SRC_KEY)) bootLockWarn();
          else toast('本机空间不足，这次' + (wantOff ? '停用' : '启用') + '没能记住（重启会恢复）');
          break;
        }
        save();
        (async () => { await SRC.refresh(); rerender(); })();
        toast((wantOff ? '已停用 ' : '已启用 ') + s.name);
        break;
      }
      case 'webdav-config': openWebdavForm(); break;
      case 'wd-save': if (webdavCommit()) webdavUpload(); break;
      case 'wd-download': if (webdavCommit()) webdavDownload('replace'); break;
      case 'wd-merge': if (webdavCommit()) webdavDownload('merge'); break;
      case 'list-add': openListEditor('add'); break;
      case 'list-rename': openListEditor('rename', id); break;
      case 'list-pick': openListEditor('pick', id); break;
      case 'list-save': {
        const name = (($('#listNameInput') || {}).value || '').trim();
        if (!name) { toast('书单名称必填'); break; }
        if (val) {
          const l = (state.lists || []).find((x) => x.id === val);
          if (l) l.name = name;
        } else {
          state.lists = state.lists || [];
          state.lists.push({ id: 'list-' + Date.now().toString(36), name, bookIds: [] });
        }
        save(); closeSourceEditor(); rerender(); toast('书单已保存');
        break;
      }
      case 'list-add-book': {
        const l = (state.lists || []).find((x) => x.id === id);
        const bookId = val;
        if (!l || !bookId) break;
        l.bookIds = l.bookIds || [];
        if (!l.bookIds.includes(bookId)) l.bookIds.unshift(bookId);
        save(); closeSourceEditor(); toast('已加入《' + l.name + '》');
        break;
      }
      case 'list-del': {
        const l = (state.lists || []).find((x) => x.id === id);
        if (!l) break;
        askDanger(dangerListSpec(l)).then((yes) => {
          if (!yes) return;
          state.lists = state.lists.filter((x) => x.id !== id);
          save(); rerender(); toast('书单已删除');
        });
        break;
      }
      case 'switch-source': openSwitchSource(id); break;
      case 'switch-source-to': switchSourceTo(id); break;
      case 'sub-add': openSubForm(); break;
      case 'sub-edit': openSubForm(id); break;
      case 'sub-refresh': refreshSub(id); break;
      case 'sub-form-save': {
        const g = (sid) => ($('#' + sid) || {}).value || '';
        const cfg = { id: g('sbId').trim(), name: g('sbName').trim(), url: g('sbUrl').trim(),
          ruleArticles: g('sbArticles').trim(), ruleTitle: g('sbTitle').trim(), ruleLink: g('sbLink').trim() };
        if (!cfg.id || !cfg.name || !cfg.url) { toast('标识、名称、地址必填'); break; }
        if (!/^[a-zA-Z0-9_-]+$/.test(cfg.id)) { toast('标识只能用英文、数字、下划线和短横线'); break; }
        const subs = state.subscriptions || (state.subscriptions = []);
        const i = subs.findIndex((s) => s.id === cfg.id);
        if (i >= 0) subs[i] = Object.assign({}, subs[i], cfg, { enabled: true });
        else subs.push(Object.assign({ enabled: true }, cfg));
        closeSourceEditor();
        save(); refreshSub(cfg.id);
        toast('订阅源已保存：' + cfg.name);
        break;
      }
      case 'sub-open': {
        /* 按 key 直接找文章：从缓存的各订阅源列表里取，不靠 Object.keys 遍历
           （错误条目存在 subCache[id+':error']，是字符串，some 会抛 TypeError）。 */
        let a = null;
        for (const sid of (state.subscriptions || []).map((s) => s.id)) {
          const hit = (subCache[sid] || []).find((x) => x.key === val);
          if (hit) { a = hit; break; }
        }
        if (!a) break;
        state.subRead[val] = true; save();
        window.open(a.url, '_blank', 'noopener,noreferrer');
        rerender();
        break;
      }
      case 'sub-toggle-read': {
        if (state.subRead[val]) delete state.subRead[val]; else state.subRead[val] = true;
        save(); rerender();
        break;
      }
      case 'add-source': openSourceForm(); break;
      case 'add-source-js': openSourceEditor(); break;
      case 'proxy-save': {
        const inp = $('#proxyUrlInput');
        let v = (inp ? inp.value : '').trim().replace(/\/+$/, '');
        if (v && !/^https?:\/\//i.test(v)) { toast('代理地址要以 http:// 或 https:// 开头'); break; }
        state.proxyUrl = v;
        save();
        toast(v ? '本地代理已设置：' + v : '已关闭本地代理');
        break;
      }
      case 'import-source-json': $('#sourceFileInput').click(); break;
      case 'export-sources': exportSources(); break;
      case 'source-edit': openSourceForm(id); break;
      case 'source-switch-js': {
        const g = (sid) => ($('#' + sid) || {}).value || '';
        const cfg = { id: g('sfId').trim(), name: g('sfName').trim(), group: g('sfGroup').trim(),
          listUrl: g('sfListUrl').trim(), bookList: g('sfBookList').trim(), bookTitle: g('sfBookTitle').trim(),
          bookLink: g('sfBookLink').trim(), chapterList: g('sfChapterList').trim(), content: g('sfContent').trim(),
          defaultAuthor: g('sfAuthor').trim(), replaceRegex: g('sfReplace').trim() };
        closeSourceEditor();
        openSourceEditor();
        const ta = $('#sourceCode');
        if (ta && cfg.id) ta.value = '/* mj-visual:' + cfg.id + ' */MJ.sources.register(MJ.sourceKit.makeSource(' + JSON.stringify(cfg) + '));';
        break;
      }
      case 'source-form-save': {
        let built;
        try { built = sourceCodeFromForm(); }
        catch (e) { toast(e.message || '表单填写有误'); break; }
        const r = runSourceCodeSafe(built.code);
        if (r.err) { toast('书源接入失败：' + (r.err.message || '未知错误')); break; }
        /* 同 id 覆盖时引用也会变；完全没变说明没真正注册 */
        const changed = r.after.length !== r.before.length || r.after.some((s, i) => s !== r.before[i]);
        if (!changed) { toast('书源没有生效'); break; }
        const mark = '/* mj-visual:' + built.cfg.id + ' */';
        if (!saveCustomSources([...customSources().filter((c) => c.indexOf(mark) < 0), built.code])) {
          /* 配置没存下：把刚注册的源从会话里撤掉，表单留着好让用户重试 */
          rollbackSources(r.before);
          (async () => { await SRC.refresh(); rerender(); })();
          warnSourceSave('书源没能接入');
          break;
        }
        closeSourceEditor();
        (async () => { await SRC.refresh(); renderNav(ui.nav); rerender(); })();
        toast('书源已接入：' + built.cfg.name);
        break;
      }
      case 'source-dry-run': dryRunSource(); break;
      case 'source-close': closeSourceEditor(); break;
      case 'source-save': {
        const ta = $('#sourceCode');
        const code = ta ? ta.value.trim() : '';
        if (!code) { toast('先写点代码'); break; }
        /* register 覆盖同 id 时列表长度和 id 都不变，只比 id 序列会把「更新书源」
           误判成「没注册」，弹层不关、代码不落盘，当前会话却是新对象——重启就退回旧版。
           改成比对象引用：新增 id 换长度，覆盖同 id 换引用。 */
        const r = runSourceCodeSafe(code);
        if (r.err) {
          toast('书源代码有误：' + (r.err.message || '未知错误'));
          /* 回滚只还原了注册表，index 里可能还留着半注册源 absorb 进来的书 */
          (async () => { await SRC.refresh(); rerender(); })();
          break;
        }
        const changed = r.after.length !== r.before.length || r.after.some((s, i) => s !== r.before[i]);
        if (!changed) { toast('这段代码没有注册任何书源（需要调用 MJ.sources.register）'); break; }
        const list = customSources();
        list.push(code);
        if (!saveCustomSources(list)) {
          rollbackSources(r.before);
          (async () => { await SRC.refresh(); rerender(); })();
          warnSourceSave('书源没能接入');
          break;
        }
        closeSourceEditor();
        (async () => { await SRC.refresh(); renderNav(ui.nav); rerender(); })();
        toast('书源已接入');
        break;
      }
      case 'shelf-read': {
        const p = state.progress[id] || { ch: 1 };
        go('reader/' + id + '/' + (p.ch || 1)); break;
      }
      case 'close-shelf-menu': closeShelfMenu(); break;
      case 'shelf-menu-detail': closeShelfMenu(); go('book/' + id); break;
      case 'shelf-menu-pin': {
        const pinned = state.pinned.includes(id);
        state.pinned = pinned ? state.pinned.filter((x) => x !== id) : [id].concat(state.pinned);
        save(); closeShelfMenu(); toast(pinned ? '已取消置顶' : '已置顶'); rerender(); break;
      }
      case 'shelf-menu-remove': {
        state.shelf = state.shelf.filter((x) => x !== id);
        save(); renderNav(ui.nav); closeShelfMenu(); toast('已从藏卷移出'); rerender(); break;
      }
      case 'shelf-menu-manage': {
        closeShelfMenu();
        ui.editMode = true; ui.selected.clear(); ui.selected.add(id);
        rerender(); break;
      }
      case 'open-cover': openCoverEditor(id); break;
      case 'cover-close': closeCoverEditor(); break;
      case 'cover-motif': {
        if (!ui.coverDraft) break;
        ui.coverDraft.draft.motif = val; ui.coverDraft.draft.image = null;
        renderCoverEditor(); break;
      }
      case 'cover-color': {
        if (!ui.coverDraft) break;
        ui.coverDraft.draft.color = val;
        ui.coverDraft.draft.color2 = el.dataset.val2;
        ui.coverDraft.draft.image = null;
        renderCoverEditor(); break;
      }
      case 'cover-toggle-text': {
        if (!ui.coverDraft) break;
        ui.coverDraft.draft.hideText = !e.target.checked; break;
      }
      case 'cover-upload': $('#coverFileInput').click(); break;
      case 'cover-save': {
        if (!ui.coverDraft) break;
        const cd = ui.coverDraft, d = cd.draft;
        const c = { motif: d.motif, color: d.color, color2: d.color2, seal: d.seal, hideText: !!d.hideText };
        if (d.image) c.image = d.image;
        state.covers[cd.id] = c; markCoversDirty();
        const ok = save();
        closeCoverEditor();
        toast(ok ? '封面已更换' : '已应用，但本机空间不足无法长期保存');
        rerender(); break;
      }
      case 'cover-reset': {
        if (!ui.coverDraft) break;
        const b = getBook(ui.coverDraft.id);
        delete state.covers[ui.coverDraft.id]; markCoversDirty(); save();
        ui.coverDraft.draft = {
          motif: b.motif, color: b.color, color2: b.color2,
          seal: b.seal, image: null, hideText: false
        };
        renderCoverEditor();
        rerender();
        toast('已恢复默认封面'); break;
      }
      case 'start-read': case 'continue-read': {
        const p = state.progress[id] || { ch: 1 };
        go('reader/' + id + '/' + (p.ch || 1)); break;
      }
      case 'open-chapter': go('reader/' + id + '/' + ch); break;
      case 'open-catalog': go('reader/' + id + '/' + (state.progress[id] ? state.progress[id].ch : 1));
        setTimeout(() => openPanel('catalog'), 60); break;
      case 'retry-toc': tocTried[id] = false; ui.tocFailed = false; hydrateOnlineToc(id, true); break;
      case 'add-shelf':
        e.stopPropagation();
        if (state.shelf.includes(id)) { toast('这卷已经在藏卷上了'); break; }
        state.shelf.unshift(id); state.added[id] = Date.now(); save(); renderNav(ui.nav);
        toast('已收入藏卷'); rerender(); break;
      case 'remove-shelf':
        state.shelf = state.shelf.filter((x) => x !== id); save(); renderNav(ui.nav); toast('已从藏卷移出'); rerender(); break;
      case 'toggle-edit':
        ui.editMode = !ui.editMode; ui.selected.clear(); closeShelfActions(); rerender(); break;
      case 'pick-book': {
        if (ui.selected.has(id)) ui.selected.delete(id); else ui.selected.add(id);
        rerender(); break;
      }
      /* 书架上那枚「听」印：直接开听卷，接着上次听到的那一章 */
      case 'shelf-listen': case 'listen-resume': {
        /* 书肆首页「接着听」与藏卷封面上的「听」印同一个入口：
           章号由行自己递，openListen 再按 listenPos 的句号接下去 */
        if (id) openListen(id, Number(val) || 1);
        break;
      }
      case 'select-all': {
        const ids = ui.shelfVisibleIds.slice();
        const allSel = ids.length > 0 && ids.every((x) => ui.selected.has(x));
        ui.selected = allSel ? new Set() : new Set(ids);
        rerender(); break;
      }
      /* 点了别的分组就说明不想再看「那一月已竟」了：两个筛选别叠在一起，
         否则点「在读」却是空的，人会以为书丢了 */
      case 'set-shelf-filter': ui.shelfFilter = val; ui.shelfFin = null; rerender(); break;
      case 'set-book-tag': {
        if (!id) break;
        if (val) state.bookTags[id] = val; else delete state.bookTags[id];
        save(); rerender();
        toast(val ? '已标记为「' + TAG_LABEL[val] + '」' : '已清除标记');
        break;
      }
      case 'set-shelf-sort': {
        ui.shelfSort = val; rerender();
        /* 排序行窄屏可横滑：重绘会丢掉原来的 scrollLeft，把刚选中的那枚滚回可见，
           别让用户点了「读成数 / 听成数」却看不见高亮在哪。只动横向，不牵动页面竖向滚动。 */
        const row = $('.shelf-sorts'), chip = row && row.querySelector('.chip.active');
        if (row && chip) {
          const cr = chip.getBoundingClientRect(), rr = row.getBoundingClientRect();
          if (cr.left < rr.left || cr.right > rr.right) row.scrollLeft += cr.left - rr.left - 12;
        }
        break;
      }
      case 'open-shortcut-help': openShortcutHelp(); break;
      case 'close-shortcut-help': closeShortcutHelp(); break;
      case 'hm-day': openDayDetail(val); break;
      case 'close-day-detail': closeDayDetail(); break;
      /* 听墨排行：超过六卷时把整张榜摊开 / 收回。只是看法，账一个数不动 */
      case 'ink-rank-toggle': ui.inkRankAll = !ui.inkRankAll; rerender(); break;
      /* 听墨那六根柱子 → 当月明细 → 某一天，一条路走到底 */
      case 'ink-month': openListenMonth(val); break;
      case 'close-ink-month': closeListenMonth(); break;
      case 'ink-month-step': {
        const ks = listenMonthKeys();
        const i = ks.indexOf(String(ui.inkMonth || ''));
        const nx = ks[i + Number(val)];
        if (nx) { ui.inkMonth = nx; paintListenMonth(); }
        break;
      }
      case 'ink-day': {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(val || ''))) break;
        closeListenMonth(true);
        closeDayDetail(true);
        openDayDetail(val);
        break;
      }
      /* 听墨的日明细 / 月报点某卷接着听：与「听墨」总榜同一套章号与成数口径，
         先立刻收掉弹层，别让 inert 挡住听卷页 */
      case 'ink-book-listen': {
        const [bid, bch] = String(val || '').split('|');
        if (!bid || !getBook(bid)) break;
        closeListenMonth(true);
        closeDayDetail(true);
        closeYearReport(true);
        closeListenYear(true);
        openListen(bid, Number(bch) || 1);
        break;
      }
      /* 听墨「一年」：一张图 → 某一天，与月账走同一条回到当天明细的路 */
      case 'open-ink-year': openListenYear(val); break;
      case 'close-ink-year': closeListenYear(); break;
      case 'ink-year-step': {
        const ks = listenYearKeys();
        const i = ks.indexOf(String(ui.inkYear || ''));
        const nx = ks[i + Number(val)];
        if (nx) { ui.inkYear = nx; paintListenYear(); }
        break;
      }
      case 'ink-year-day': {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(val || ''))) break;
        closeListenYear();
        openDayDetail(val);
        break;
      }
      case 'open-year-report': openYearReport(val); break;
      case 'close-year-report': closeYearReport(); break;
      case 'year-compare': openYearCompare(); break;
      case 'close-year-compare': closeYearCompare(); break;
      case 'yc-year': closeYearCompare(); openYearReport(val); break;
      case 'year-card': openYearCard(); break;
      case 'year-card-close': closeYearCard(); break;
      case 'year-card-save': saveYearCard(); break;
      case 'year-card-theme':
        ui.yearCardTheme = ui.yearCardTheme === 'night' ? 'day' : 'night';
        paintYearCard($('#yearCanvas'), ui.yearReport);
        break;
      case 'finish-book': finishBook(getBook(val || state.lastRead)); break;
      case 'fin-month': {
        /* 点柱筛月：再点同一根就松开。筛选只改看法，不动账 */
        const p = String(val || '').split('-');
        const y = Number(p[0]), m = Number(p[1]);
        const cur = ui.finMonth;
        ui.finMonth = (y && m && !(cur && cur.year === y && cur.month === m)) ? { year: y, month: m } : null;
        rerender();
        break;
      }
      case 'fin-month-all': ui.finMonth = null; rerender(); break;
      case 'fin-fold': {
        /* 收起/展开一年。只是看法，账一个字不动；校验一下 key，
           免得别处递进来的野值在 foldedYear 里越攒越多 */
        const k = String(val || '');
        if (!/^(fin|run):\d{4}$/.test(k)) break;
        if (ui.foldedYear[k]) delete ui.foldedYear[k];
        else ui.foldedYear[k] = 1;
        rerender();
        break;
      }
      case 'run-listen': {
        /* 接着听那一程的末卷：听位还在就接上次那句，没听过就从第一章起 */
        const rb = getBook(val);
        if (!rb) { toast('这卷已不在架上'); break; }
        /* 章号得自己递：openListen 不传章时只看阅读进度，
           听过却没读过的那一卷会被当成第一章，听位也就接不上了 */
        const rp = (state.listenPos || {})[val] || {};
        openListen(val, Number(rp.ch) || 1);
        break;
      }
      case 'open-finish-card': {
        /* 只重看卡：不写标记、不改进度，墨斋里点一百次也不动账 */
        const fb = getBook(val);
        if (fb) openFinishCard(fb); else toast('这一卷已经不在架上了');
        break;
      }
      case 'finish-close': closeFinishCard(); break;
      case 'finish-save': saveFinishCard(); break;
      case 'finish-undo': unfinishBook(getBook(ui.finishBook || val || state.lastRead)); break;
      case 'finish-want': {
        /* 顺手记一笔「想读」：不关卡，按钮就地变成「已记着」，再点一下撤回 */
        const wb = getBook(val);
        if (!wb) { toast('这一卷已经不在书肆里了'); break; }
        if (!state.bookTags) state.bookTags = {};
        const on = state.bookTags[val] === 'want';
        if (on) delete state.bookTags[val]; else state.bookTags[val] = 'want';
        save();
        toast(on ? '已从「想读」里撤掉' : '已记进「想读」·《' + wb.title + '》');
        openFinishCard(getBook(ui.finishBook || val));
        break;
      }
      case 'finish-next': {
        /* 卷可能刚被挪出去：找不到就只说一句，别把读竟卡连着关掉 */
        const nx = getBook(val);
        if (!nx) { toast('这一卷已经不在书肆里了'); break; }
        closeFinishCard();
        go('book/' + nx.id);
        break;
      }
      case 'finish-theme':
        ui.finishTheme = ui.finishTheme === 'night' ? 'day' : 'night';
        paintFinishCard($('#finishCanvas'), getBook(ui.finishBook || state.lastRead));
        break;
      case 'year-step': {
        /* yearList() 新的在前：-1 取 i+1（更早一年），1 取 i-1（更近一年） */
        const ys = yearList();
        const i = ys.indexOf(String(ui.yearReport || ys[0] || ''));
        if (i < 0) break;
        const nx = ys[i - Number(val)];
        if (nx) openYearReport(nx);
        break;
      }
      case 'day-open': {
        const [bid, bch] = String(val).split('|');
        if (!bid) break;
        closeDayDetail();
        if ($('#monthCal')) closeMonthCal();
        go('reader/' + bid + '/' + (Number(bch) || 1));
        break;
      }
      case 'clear-shelf-search': {
        const inp = $('#shelfSearch');
        if (inp) { inp.value = ''; inp.focus(); }
        ui.shelfSearch = '';
        if (ui.shelfFt) runShelfFulltext('');
        applyShelfSearch('');
        break;
      }
      case 'toggle-shelf-ft': {
        ui.shelfFt = !ui.shelfFt;
        ftToken += 1; /* 切模式时把还在跑的检索作废 */
        const inp = $('#shelfSearch');
        const q = inp ? inp.value : '';
        ui.shelfSearch = q || '';
        const was = restorableFocus();
        rerender();
        const again = $('#shelfSearch');
        if (again) { again.focus({ preventScroll: true }); again.setSelectionRange(again.value.length, again.value.length); }
        else if (was) { const f = resolveFocus(was); if (f) f.focus({ preventScroll: true }); }
        if (ui.shelfFt) { if (q.trim().length >= 2) runShelfFulltext(q); }
        else applyShelfSearch(q);
        break;
      }
      case 'ft-jump': {
        jumpToFtHit(el.dataset.id, el.dataset.val);
        break;
      }
      case 'clear-note-search': {
        const inp = $('#noteSearch');
        if (inp) { inp.value = ''; inp.focus(); }
        ui.noteSearch = ''; applyNoteFilter();
        break;
      }
      case 'note-more': {
        /* 只多渲染一批，几十万条也不会一次堆出十万个节点 */
        ui.noteLimit += 200;
        const was = restorableFocus();
        rerender();
        const inp = $('#noteSearch');
        if (inp) { inp.focus({ preventScroll: true }); inp.setSelectionRange(inp.value.length, inp.value.length); }
        else if (was) { const again = resolveFocus(was); if (again) again.focus({ preventScroll: true }); }
        break;
      }
      case 'open-shelf-actions': openShelfActions(); break;
      case 'close-shelf-actions': closeShelfActions(); break;
      case 'bulk-pin': {
        const ids = Array.from(ui.selected);
        if (val === 'unpin') state.pinned = state.pinned.filter((x) => !ui.selected.has(x));
        else ids.forEach((x) => { if (!state.pinned.includes(x)) state.pinned.unshift(x); });
        save(); toast(val === 'unpin' ? '已取消置顶' : '已置顶 ' + ids.length + ' 卷');
        openShelfActions(); rerender(); break;
      }
      case 'bulk-tag': {
        ui.selected.forEach((x) => { if (val) state.bookTags[x] = val; else delete state.bookTags[x]; });
        save(); toast(val ? '已标记为「' + TAG_LABEL[val] + '」' : '已清除标记');
        rerender(); break;
      }
      case 'bulk-reset-progress': {
        ui.selected.forEach((x) => {
          state.progress[x] = { ch: 1, pct: 0, updated: Date.now() };
          /* 续听位置是另一套状态，留着的话进度归零了、听卷却还跳回旧章旧句 */
          delete state.listenPos[x];
        });
        save(); toast('已重置读墨进度'); rerender(); break;
      }
      case 'bulk-cover-motif': case 'bulk-cover-color': {
        ui.selected.forEach((x) => {
          const b = getBook(x); if (!b) return;
          const c = Object.assign({}, state.covers[x] || {});
          delete c.image;
          if (a === 'bulk-cover-motif') c.motif = val;
          else { c.color = val; c.color2 = el.dataset.val2; }
          if (!c.color) { c.color = b.color; c.color2 = b.color2; }
          if (!c.motif) c.motif = b.motif;
          state.covers[x] = c;
        });
        markCoversDirty();
        save(); toast('已批量更换封面'); rerender(); break;
      }
      case 'bulk-copy-list':
        copyText(shelfListText(Array.from(ui.selected))).then((ok) =>
          toast(ok ? '卷单已复制到剪贴板' : '复制失败，可改用「下载卷单」'));
        break;
      case 'bulk-export-list':
        toast(downloadText('墨卷-卷单.txt', shelfListText(Array.from(ui.selected))) ? '卷单已下载' : '下载失败');
        break;
      case 'bulk-export-books': exportLocalBooks(Array.from(ui.selected)); break;
      case 'batch-remove': {
        const ids = Array.from(ui.selected);
        if (!ids.length) break;
        state.shelf = state.shelf.filter((x) => !ui.selected.has(x));
        state.pinned = state.pinned.filter((x) => !ui.selected.has(x));
        if (ui.selected.has(state.lastRead)) state.lastRead = state.shelf[0] || '';
        save(); ui.editMode = false; ui.selected.clear(); closeShelfActions();
        renderNav(ui.nav); toast('已移出藏卷 ' + ids.length + ' 卷（卷还在书肆里）'); rerender(); break;
      }
      case 'batch-delete': {
        const ids = Array.from(ui.selected).filter((x) => (getBook(x) || {}).local);
        if (!ids.length) { toast('选中的都不是本地卷'); break; }
        askDanger(dangerBookSpec(ids, true)).then((yes) => {
          if (!yes) return;
          closeShelfActions();
          removeLocalBooks(ids).then(() => {
            ui.editMode = false; ui.selected.clear();
            renderNav(ui.nav); toast('已彻底删除 ' + ids.length + ' 卷本地卷'); rerender();
          });
        });
        break;
      }
      case 'go-local-list': {
        const t = $('#localList');
        if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else toast('还没有导入本地卷');
        break;
      }
      case 'edit-book-note': {
        const b = getBook(id);
        if (!b) break;
        let root = $('#sourceModal');
        if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
        root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
          <div class="cover-editor mini-modal"><div class="ce-head"><h3>备注《${esc(b.title)}》</h3>
            <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
          <div class="mm-body"><label>我的备注<textarea id="bookNoteInput" rows="8" placeholder="这本书的想法、摘记、读后感受…">${esc(state.bookNotes[b.id] || '')}</textarea></label></div>
          <div class="ce-foot"><div></div><button class="btn btn-ghost" data-action="source-close">取消</button>
            <button class="btn btn-primary" data-action="save-book-note" data-id="${esc(b.id)}">保存</button></div></div>`;
        a11ySweep(root);
        break;
      }
      case 'save-book-note': {
        const txt = (($('#bookNoteInput') || {}).value || '').trim();
        if (txt) state.bookNotes[id] = txt; else delete state.bookNotes[id];
        save(); closeSourceEditor(); rerender(); toast('备注已保存');
        break;
      }
      case 'export-book-notes': {
        const entries = Object.keys(state.bookNotes || {}).filter((k) => state.bookNotes[k]);
        if (!entries.length) { toast('还没有书籍备注'); break; }
        const txt = entries.map((k) => {
          const b = getBook(k) || {};
          return '《' + (b.title || k) + '》' + (b.author ? ' · ' + b.author : '') + '\n'
            + state.bookNotes[k] + '\n';
        }).join('\n' + '—'.repeat(20) + '\n');
        const okEx = downloadText('墨卷书籍备注-' + today() + '.txt', txt);
        toast(okEx ? '备注已导出 ' + entries.length + ' 条' : '导出失败，请检查下载权限');
        break;
      }
      case 'toggle-view': state.viewMode = val; save(); rerender(); break;
      case 'set-density': state.density = val; save(); rerender(); break;
      case 'set-cat': ui.cat = val; rerender(); break;
      case 'set-status': ui.status = val; rerender(); break;
      case 'set-sortby': ui.sortBy = val; rerender(); break;
      case 'set-ranktab': ui.rankTab = val; rerender(); break;
      case 'quick-cat': ui.cat = val; ui.status = '全部'; go('store/category'); break;
      case 'banner-dot': {
        ui.banner = Number(val);
        const bb = $('#bannerBox');
        if (bb) {
          bb.innerHTML = bannerHtml(); a11ySweep(bb);
          /* 换卷后把焦点还给同一序号的新圆点，键盘连按才接得上 */
          const nd = bb.querySelector('.banner-dot[data-val="' + val + '"]');
          if (nd) nd.focus({ preventScroll: true });
        }
        break;
      }
      case 'shuffle': {
        const pick = (arr, n) => arr.slice().sort(() => Math.random() - 0.5).slice(0, n);
        const box = $('#editorPick'); if (box) {
          box.innerHTML = pick(allBooks(), 8).map((b) => bookCard(b, { badge: charNum(b) >= 100000 ? '长卷' : '', quickAdd: true })).join('');
          a11ySweep(box);
        }
        const fy = $('#forYou'); if (fy) {
          fy.innerHTML = pick(allBooks().filter((b) => !state.shelf.includes(b.id)), 7).map((b) => bookCard(b, { quickAdd: true })).join('');
          a11ySweep(fy);
        }
        /* 换荐按钮本身没被替换，焦点不用特意找回来 */
        toast('换了一批荐读'); break;
      }
      case 'toggle-desc': ui.descOpen = !ui.descOpen; $('#bookDesc').classList.toggle('clamp');
        el.innerHTML = (ui.descOpen ? '收起' : '展开简介') + ' ' + icon('right', 'ic-sm'); break;
      case 'hot-word': {
        /* 输入框刚敲过字时还挂着 120ms 的防抖，不取消就会在 120ms 后用旧词
           把热词的结果区覆盖掉，输入框和结果长期对不上 */
        clearTimeout(searchTimer);
        const input = $('#searchInput');
        if (input) input.value = val;
        commitSearch(val); renderSearchBody(val); break;
      }
      case 'clear-query': { clearTimeout(searchTimer); const input = $('#searchInput'); if (input) { input.value = ''; input.focus(); } renderSearchBody(''); break; }
      case 'clear-history': clearTimeout(searchTimer); state.history = []; save(); renderSearchBody(''); toast('寻卷记录已清空'); break;
      case 'set-goal':
        state.dailyGoal = Number(val) || 30; save(); rerender();
        toast('今日读墨目标设为 ' + state.dailyGoal + ' 分钟'); break;
      case 'checkin': {
        const ck = state.checkin;
        const t = today();
        if (ck.last === t) break;
        /* 老版本没有 streak，就用 days（当时记的也是连续天数）接上；
           备份里混进的未来「已开卷」既不接连续天数，也不算进累计天数 */
        const fut = checkinFuture(ck);
        const prev = fut ? 0 : (ck.streak || ck.days || 0);
        ck.streak = (!fut && ck.last === yesterday()) ? prev + 1 : 1;
        ck.days = (ck.days || 0) + (fut ? 0 : 1);
        ck.last = t;
        ck.hist = (Array.isArray(ck.hist) ? ck.hist : []).concat(t).slice(-30);
        save(); rerender();
        toast(ck.streak > 1 ? `今日已开卷 · 连续 ${ck.streak} 天` : '今日已开卷');
        break;
      }
      case 'set-fontfamily': {
        state.settings.font = FONT_STACKS[val] ? val : 'song'; save();
        restyleReader();
        $$('[data-action=set-fontfamily]').forEach((p) => p.classList.toggle('active', p.dataset.val === state.settings.font));
        if (!$('#reader')) rerender();
        break;
      }
      case 'set-font': {
        /* 墨斋里调的是默认，基准也得是默认——拿本卷的值当起点，A+ 一下就成了 25 */
        const inReader = !!$('#reader');
        const t0 = inReader ? readerType() : { fs: state.settings.fs, lh: state.settings.lh };
        let fs = val === '+' ? t0.fs + 1 : val === '-' ? t0.fs - 1 : Math.round(Number(val));
        if (!Number.isFinite(fs)) break;
        fs = Math.max(FS_MIN, Math.min(FS_MAX, fs));
        /* 阅读器里调的是「这一卷」，墨斋里调的是所有卷的默认：两边都不该带着对方走 */
        const fbid = inReader ? curBookId() : '';
        if (fbid && state.settings.fsPerBook) rememberBookType(fbid, { fs });
        else state.settings.fs = fs;
        save(); restyleReader();
        if (!$('#reader')) { rerender(); break; }
        const now = readerType();
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-font') p.classList.toggle('active', Number(p.dataset.val) === now.fs); });
        const lab = $('#rsFsLabel');
        if (lab) lab.textContent = '字号 ' + now.fs + 'px';
        break;
      }
      case 'set-lh': {
        const lh = Number(val);
        if (LH_STEPS.indexOf(lh) < 0) break;
        const lbid = $('#reader') ? curBookId() : '';
        if (lbid && state.settings.fsPerBook) rememberBookType(lbid, { lh });
        else state.settings.lh = lh;
        save(); restyleReader();
        if (!$('#reader')) { rerender(); break; }
        /* 只改高亮，不重建面板——重建会把面板滚回顶部，调一次行距跳一次，很难用 */
        const now2 = readerType();
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-lh') p.classList.toggle('active', Number(p.dataset.val) === now2.lh); });
        break;
      }
      case 'set-paragap': {
        state.settings.paraGap = Number(val) || 1.1; save(); restyleReader();
        if (!$('#reader')) { rerender(); break; }
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-paragap') p.classList.toggle('active', Number(p.dataset.val) === Number(state.settings.paraGap)); });
        break;
      }
      case 'set-indent': {
        state.settings.indent = String(val) !== '0'; save(); restyleReader();
        if (!$('#reader')) { rerender(); break; }
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-indent') p.classList.toggle('active', (p.dataset.val === '0') === (state.settings.indent === false)); });
        break;
      }
      /* 落点痕开关：关掉后重排一次阅读器，把可能还挂着的痕一起撤掉 */
      case 'set-resumemark': {
        state.settings.resumeMark = String(val) !== '0'; save();
        if (state.settings.resumeMark === false) {
          $$('#readerPaper p.resume-hit, #flipPage p.resume-hit').forEach((el) => {
            el.classList.remove('resume-hit');
            el.removeAttribute('title');
          });
        }
        if (!$('#reader')) { rerender(); break; }
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-resumemark') p.classList.toggle('active', (p.dataset.val === '0') === (state.settings.resumeMark === false)); });
        break;
      }
      case 'set-paper': {
        /* 夜墨既是「纸」也是「全站主题」：以前只改 paper，theme 还停在 day，
           底栏夜间按钮第一次点等于没反应（toast 说切了、纸色没变），
           而且 lastDayPaper 没记下原来的浅色纸，第二次点亮时回到的是宣纸。
           这里让两者始终同步，和 toggleNight() 的行为对齐。 */
        const prevPaper = state.settings.paper;
        state.settings.paper = val;
        if (val === 'night') {
          if (prevPaper && prevPaper !== 'night') state.settings.lastDayPaper = prevPaper;
          state.settings.theme = 'night';
        } else {
          state.settings.theme = 'day';
        }
        save(); applyTheme(); applyReaderStyle();
        /* 「随纸张」跟着纸走：切到夜墨那一刻图版就得压暗，不用等下次开卷 */
        applyImagePaper();
        if (!$('#reader')) { rerender(); break; }
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-paper') p.classList.toggle('active', p.dataset.val === val); });
        break;
      }
      case 'set-imgpaper': {
        state.settings.imagePaper = IMAGE_PAPER.indexOf(val) >= 0 ? val : 'auto';
        save(); applyImagePaper();
        $$('#readerPanel .rs-pill').forEach((p) => {
          if (p.dataset.action === 'set-imgpaper') p.classList.toggle('active', p.dataset.val === state.settings.imagePaper);
        });
        const hint = $('#imgPaperHint');
        if (hint) {
          hint.textContent = imagePaperMode() === 'invert'
            ? '反色：白底黑线的扫描页翻成黑底白字，夜里不刺眼。选「只反扫描图」时彩页保持原样——反了就是负片。'
            : '夜墨下白底的扫描图会亮一屏。「随纸张」在夜墨时压暗、日光里保持原样；扫描版黑白漫画用「反色」更彻底。';
        }
        break;
      }
      case 'set-scanonly': {
        state.settings.imgScanOnly = val !== '0';
        save(); applyImagePaper();
        $$('#readerPanel .rs-pill').forEach((p) => {
          if (p.dataset.action === 'set-scanonly') p.classList.toggle('active', (p.dataset.val === '1') === state.settings.imgScanOnly);
        });
        toast(state.settings.imgScanOnly ? '反色只管扫描页，彩页保持原样' : '所有图一律反色，彩页会成负片');
        break;
      }
      case 'set-columns': {
        state.settings.columns = val === 'one' || val === 'two' ? val : 'auto';
        save();
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-columns') p.classList.toggle('active', p.dataset.val === state.settings.columns); });
        /* 栏数变了就得按新宽度重新分页，页码会变，锚点仍在当前页首字上 */
        if ($('#reader')) reflowFlip();
        break;
      }
      case 'set-pagemode':
        state.settings.pageMode = val; save();
        if ($('#reader')) {
          closePanel();
          showReader(readerRoot.dataset.currentBook, Number(readerRoot.dataset.currentCh));
        } else rerender();
        break;
      case 'para-prev': flipParaGroup(-1); break;
      case 'para-next': flipParaGroup(1); break;
      case 'set-flipanim':
        state.settings.flipAnim = val; save();
        if (val !== 'slide') { realClear(); clearAdj(); }
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-flipanim') p.classList.toggle('active', p.dataset.val === val); });
        break;
      case 'set-chapterfont':
        state.settings.chapterFont = val; save(); applyReaderStyle();
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-chapterfont') p.classList.toggle('active', p.dataset.val === val); });
        break;
      case 'set-underline':
        state.settings.underlineWidth = Number(val) || 1; save(); applyReaderStyle();
        $$('#readerPanel .rs-pill').forEach((p) => { if (p.dataset.action === 'set-underline') p.classList.toggle('active', Number(p.dataset.val) === state.settings.underlineWidth); });
        break;
      case 'clean-rules': {
        let root = $('#sourceModal');
        if (!root) { root = document.createElement('div'); root.id = 'sourceModal'; document.body.appendChild(root); }
        const rules = (state.settings.cleanRules || []);
        const lines = rules.map((r) => {
          const sep = r.isRegex === false ? ' :: ' : ' => ';
          let line = r.pattern + (r.replacement ? sep + r.replacement : '');
          const meta = [];
          if (r.group) meta.push('组:' + r.group);
          if (r.scope) meta.push('源:' + r.scope);
          if (r.scopeTitle) meta.push('标题');
          if (r.isEnabled === false) meta.push('停用');
          if (meta.length) line += '    # ' + meta.join(' ');
          return line;
        }).join('\n');
        root.innerHTML = `<div class="modal-backdrop" data-action="source-close"></div>
          <div class="cover-editor mini-modal"><div class="ce-head"><h3>正文替换规则</h3>
            <button class="icon-btn" data-action="source-close" title="关闭">${icon('close')}</button></div>
          <div class="mm-body">
            <p class="mm-hint">兼容阅读 App 的净化规则。每行一条：<code>正则 =&gt; 替换</code>（删除就省略右侧）；<code>文本 :: 替换</code> 是纯文本替换。<code>#</code> 后写 组/源/标题/停用 等标记。可导入阅读导出的 JSON。</p>
            <textarea id="cleanRulesInput" rows="11" spellcheck="false" placeholder="广告.*\n第\\d+章 请收藏 =>\n本书广告 ::    # 源:my-source">${esc(lines)}</textarea>
            <p class="mm-hint">规则按顺序执行。作用范围填书源标识或书源名，多个用逗号分隔；不填则对所有书生效。</p>
          </div>
          <div class="ce-foot"><div class="rule-actions">
            <button class="btn btn-ghost btn-sm" data-action="clean-rules-import">导入 JSON</button>
            <button class="btn btn-ghost btn-sm" data-action="clean-rules-export">导出</button>
          </div>
            <button class="btn btn-ghost" data-action="source-close">取消</button>
            <button class="btn btn-primary" data-action="clean-rules-save">保存</button></div></div>`;
        a11ySweep(root);
        break;
      }
      case 'clean-rules-import': $('#ruleFileInput').click(); break;
      case 'clean-rules-export': {
        const rules = state.settings.cleanRules || [];
        if (!rules.length) { toast('还没有规则可导出'); break; }
        const okExp = downloadText('墨卷净化规则-' + today() + '.json',
          JSON.stringify({ app: 'mojuan-rules', version: 1, rules }, null, 2));
        toast(okExp ? '净化规则已导出：' + rules.length + ' 条' : '导出失败，请检查下载权限');
        break;
      }
      case 'clean-rules-save': {
        const txt = ($('#cleanRulesInput') || {}).value || '';
        const rules = parseReplaceRules(txt) || [];
        state.settings.cleanRules = rules; save(); closeSourceEditor();
        if ($('#reader')) showReader(readerRoot.dataset.currentBook, Number(readerRoot.dataset.currentCh));
        toast('净化规则已保存：' + rules.length + ' 条');
        break;
      }
      case 'reset-data':
        askDanger(dangerResetSpec()).then((yes) => {
          if (!yes) return;
          const ids = state.localBooks.map((b) => b.id);
          const hadBroken = bootBroken.length > 0;
          /* 所有 mojuan.* 键一起清：自定义书源、停用的源、在线音色 key、目录缓存
             原来都会残留，用户以为「清空」了其实还留着配置和大块缓存。 */
          try {
            const del = [];
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && (k === KEY || k.indexOf('mojuan.') === 0)) del.push(k);
            }
            del.forEach((k) => localStorage.removeItem(k));
          } catch (e) { /* 存储不可用 */ }
          /* 坏原键与 .broken 留底都抹掉了，会话账、回执与写回锁要一起收掉；
             否则清单还说「本机副本 N 处、可下载」，没留底时还会一直拦着存档。 */
          brokenReportGen++;
          bootBroken.length = 0;
          bootRawSaved = false;
          if (ui.importReport && ui.importReport.kind === 'boot') {
            const root = $('#importReport');
            if (root) { mjExitCancel(root); root.remove(); }
            ui.importReport = null;
            syncModalInert();
          }
          state = structuredClone(DEFAULTS); state.v = 5;
          coversDirty = false; /* 刚清空，别又写一个空的封面键回来 */
          save();
          ids.forEach((x) => { deleteContent(x).catch(() => {}); delete contentCache[x]; });
          /* 听书音频缓存是另一个 IndexedDB，不清会白占几十 MB */
          try { indexedDB.deleteDatabase(AUDIO_DB); } catch (e) {}
          applyTheme(); go('shelf');
          toast('已恢复初始状态' + (hadBroken ? '；读坏的本机数据与留底也一并清掉' : ''));
        });
        break;
      /* 阅读器 */
      case 'reader-back':
        if (history.length > 1) history.back(); else go('book/' + readerRoot.dataset.currentBook);
        break;
      case 'reader-catalog': openPanel('catalog'); break;
      case 'copy-chapter': {
        const b = getBook(readerRoot.dataset.currentBook);
        if (!b) break;
        const ch = Number(readerRoot.dataset.currentCh) || 1;
        const t = (chapterList(b)[ch - 1] || {}).title || ('第 ' + ch + ' 章');
        const paras = paragraphs(b, ch - 1) || [];
        if (!paras.length) { toast('这一章还没有正文'); break; }
        const text = '《' + b.title + '》 ' + (b.author || '') + '\n' + t + '\n\n' + paras.join('\n\n');
        closePanel();
        copyText(text).then((ok) => toast(ok ? '已复制本章正文' : '复制失败，请检查浏览器权限'));
        break;
      }
      case 'export-chapter': {
        const b = getBook(readerRoot.dataset.currentBook);
        if (!b) break;
        const ch = Number(readerRoot.dataset.currentCh) || 1;
        const t = (chapterList(b)[ch - 1] || {}).title || ('第 ' + ch + ' 章');
        const paras = paragraphs(b, ch - 1) || [];
        if (!paras.length) { toast('这一章还没有正文'); break; }
        const meta = ['《' + b.title + '》' + (b.author ? ' · ' + b.author : ''), t, '', '导出于 ' + new Date().toLocaleString('zh-CN'), ''];
        const text = meta.concat(paras).join('\n') + '\n';
        const safe = (b.title + '-' + t).replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 60);
        toast(downloadText((safe || '墨卷-' + ch) + '.txt', text) ? '本章已导出为 TXT' : '导出失败，请检查浏览器下载权限');
        break;
      }
      case 'export-epub-book': {
        const b = getBook(readerRoot.dataset.currentBook);
        if (!b) break;
        closePanel();
        exportEpub(b.id);
        break;
      }
      case 'cache-book': {
        const b = getBook(readerRoot.dataset.currentBook);
        if (!b) break;
        if (cacheJob && cacheJob.id === b.id) { cacheWholeBook(b.id); break; }
        /* 收起设置面板：进度条浮在正文上，别让它压住刚点的那一行 */
        closePanel();
        cacheWholeBook(b.id);
        break;
      }
      case 'reader-settings': openPanel('settings'); break;
      case 'panel-close': closePanel(); break;
      case 'reader-search': openReaderSearch(); break;
      case 'search-close': closeReaderSearch(); break;
      case 'search-range': {
        ui.searchRange = val || 'all';
        const d = $('#searchDrawer');
        if (d) d.querySelectorAll('.so-chip').forEach((el) => {
          const on = el.dataset.val === ui.searchRange;
          el.classList.toggle('active', on);
          el.setAttribute('aria-pressed', on);
        });
        refreshBookSearch(); break;
      }
      case 'search-regex': {
        ui.searchRegex = !ui.searchRegex;
        const btn = $('[data-action="search-regex"]');
        if (btn) { btn.classList.toggle('active', ui.searchRegex); btn.setAttribute('aria-pressed', ui.searchRegex); }
        const inp = $('#searchBox');
        if (inp) inp.placeholder = ui.searchRegex ? '输入正则，如 第\\d+章' : '输入要找的词句';
        refreshBookSearch(); break;
      }
      case 'search-go': closeReaderSearch(); jumpSearchHit(Number(val)); break;
      case 'search-nav-prev': jumpSearchHit((ui.searchIdx || 0) - 1); break;
      case 'search-nav-next': jumpSearchHit((ui.searchIdx || 0) + 1); break;
      case 'search-nav-close': closeSearchNav(); break;
      /* 点「联网检索全书」＝用户主动要求再试：把冷却期提前作废，
         否则断网恢复后点重试仍在冷却里的章节会被直接跳过 */
      case 'search-all': {
        const tb = getBook(readerRoot.dataset.currentBook);
        const tr = tb && contentCache[tb.id];
        if (tr && tr.chapters) tr.chapters.forEach((c) => { if (c && c.error) c.retryAt = 0; });
        searchAll(tb);
        break;
      }
      case 'search-all-cancel': cancelSearchAll(); break;
      case 'reader-prev': comicGo(-1); break;
      case 'set-s2t': {
        state.settings.s2t = val === '1'; save();
        $$('#readerPanel .rs-pill').forEach((x) => { if (x.dataset.action === 'set-s2t') x.classList.toggle('active', (x.dataset.val === '1') === state.settings.s2t); });
        if ($('#reader')) showReader(readerRoot.dataset.currentBook, Number(readerRoot.dataset.currentCh));
        break;
      }
      case 'auto-page': autoPageToggle(); break;
      case 'auto-speed': {
        ui.autoPageMs = Math.max(1000, Number(val) || 6000);
        if (ui.autoPage) { clearInterval(autoPageTimer); autoPageTimer = setInterval(autoPageStep, ui.autoPageMs); }
        $$('#readerPanel .rs-pill').forEach((x) => { if (x.dataset.action === 'auto-speed') x.classList.toggle('active', Number(x.dataset.val) === ui.autoPageMs); });
        break;
      }
      case 'reader-next': comicGo(1); break;
      case 'reader-retry': {
        /* 断网时点「重新取回」：把这一章的失败结果从缓存里清掉再拉一次 */
        const rid = readerRoot.dataset.currentBook, rch = Number(readerRoot.dataset.currentCh) || 1;
        const rec = contentCache[rid];
        /* 把失败标记一起删掉，否则下次 ensureChapter 会以为这章有结果 */
        if (rec && rec.chapters) delete rec.chapters[rch - 1];
        toast('正在重新取回…');
        showReader(rid, rch); break;
      }
      case 'flip-prev': flipBy(-1); break;
      case 'flip-next': flipBy(1); break;
      case 'catalog-goto': {
        /* 「继续读」指向当前章时要把章内进度一起带上，否则 switchChapter 的
           pct || 0 会把人弹回章首；点别的章则从第 0 页开始。 */
        const cid = readerRoot.dataset.currentBook;
        const pr = state.progress[cid] || {};
        switchChapter(cid, ch, Number(ch) === (pr.ch || 0) ? (pr.pct || 0) : 0);
        break;
      }
      case 'cat-filter': setCatalogFilter(String(val) || 'all'); break;
      case 'toggle-cat-regex': {
        /* 就地切换，不重画抽屉：重画会丢掉已经输入的关键词，也把焦点甩出去 */
        ui.catRegex = !ui.catRegex;
        const btn = $('.cat-re-btn');
        if (btn) {
          btn.classList.toggle('active', ui.catRegex);
          btn.setAttribute('aria-pressed', ui.catRegex ? 'true' : 'false');
        }
        const box = $('.cat-search');
        if (box) box.classList.toggle('re-on', ui.catRegex);
        const inp = $('#catalogSearch');
        if (inp) {
          inp.placeholder = ui.catRegex ? '正则匹配章名，如 第\\d+章|楔子' : '搜章节名，或直接输入第几章';
          inp.focus({ preventScroll: true });
        }
        const n = applyCatalogFilter(inp);
        toast(ui.catRegex ? '目录按正则匹配章名' : '目录回到普通搜索');
        /* 开关状态只有颜色和一个小按钮，读屏用户看不出来，得说一声 */
        const live = $('#readerAnnounce');
        if (live) {
          live.textContent = '';
          const say = ui.catRegex
            ? '正则匹配已打开' + (n >= 0 ? '，命中 ' + n + ' 章' : '，表达式有误')
            : '正则匹配已关闭';
          setTimeout(() => { const l2 = $('#readerAnnounce'); if (l2) l2.textContent = say; }, 30);
        }
        break;
      }
      case 'toggle-bookmark': toggleBookmark(); break;
      case 'toggle-tts':
        openListen(readerRoot.dataset.currentBook, Number(readerRoot.dataset.currentCh) || 1);
        break;
      case 'listen-close': {
        listenStopAll();
        if (history.state && history.state.mojuanListen) history.back();
        break;
      }
      case 'listen-minimize':
        listen.expanded = false; renderListen();
        /* 听卷页铺开时念过了好几章，正文一直停在最初那章；收起的一刻把它对齐，
           否则「边听边读」一进来，眼睛和耳朵就不在同一页上。
           章对上了还得段对上——这一章可能已经念过好几段，所以两件事一起做：
           换章那条路自己会等正文画好再归位，没换章就在这里直接归位 */
        if (!listenSyncReaderCh()) listenAlignWhenReady();
        break;
      case 'listen-expand': listen.expanded = true; renderListen(); break;
      case 'listen-toggle': listenToggle(); break;
      case 'listen-prev':
        if (listen.ch > 1) listenGoChapter(listen.ch - 1, true);
        else toast('已经是第一章了');
        break;
      case 'listen-next': {
        const b = getBook(listen.bookId);
        if (b && listen.ch < chapterList(b).length) listenGoChapter(listen.ch + 1, true);
        else toast('已经是最后一章了');
        break;
      }
      case 'listen-panel': listenPanel(val); break;
      case 'listen-scope': {
        const next = SCOPES.indexOf(val) >= 0 ? val
          : (listen.scope === 'chapter' ? 'book' : 'chapter');
        listen.scope = next; state.listenScope = next; save();
        const p = $('#listenPanel');
        if (p && !p.hidden && p.dataset.kind === 'where') listenPanel('where');
        listenRenderDynamic();
        const say = { chapter: ['朗读范围：本章，读完即停', '只读本章 · 读完即停'],
          book: ['朗读范围：本卷，本章读完接着下一章', '从本章念到本卷完'],
          series: ['朗读范围：连卷，念完这卷按书架顺序接着下一卷', '连卷听 · 念完这卷接着下一卷'] };
        listenAnnounce((say[next] || say.book)[0]);
        toast((say[next] || say.book)[1]);
        break;
      }
      case 'listen-follow': {
        const on = val !== 'off';
        state.settings.listenFollow = on; save();
        if (!on) {
          lpClearSentence();
          if (lastLP) lastLP.classList.remove('lp-follow');
        }
        const p = $('#listenPanel');
        if (p && !p.hidden && p.dataset.kind === 'where') listenPanel('where');
        listenRenderDynamic();
        listenAnnounce(on ? '跟读已打开，念到哪句正文跟到哪句' : '跟读已关闭，只出声');
        toast(on ? '跟读 · 念到哪句，正文跟到哪句' : '只出声 · 正文不动');
        break;
      }
      case 'listen-panel-close': {
        const p = $('#listenPanel');
        if (p) { p.hidden = true; p.innerHTML = ''; }
        break;
      }
      case 'listen-voice': {
        if (listen.voice2URI && listen.slot === 'dia') {
          if (val === listen.voiceURI) { toast('旁白和对话用同一个音色，等于没分开'); break; }
          listen.voice2URI = val; state.settings.voice2URI = val; save();
        } else {
          listen.voiceURI = val; state.settings.voiceURI = val;
          /* 旁白改成了对话那个音色，分角色就没有意义了，顺手关掉 */
          if (listen.voice2URI === val) { listen.voice2URI = ''; state.settings.voice2URI = ''; listen.slot = 'nar'; }
          save();
        }
        listenPanel('voice');
        if (listen.playing) listenSpeak(true);
        break;
      }
      /* 分角色朗读：打开时自动挑一个跟旁白不同的音色，选完还能在列表里改 */
      case 'listen-slot': {
        if (val === 'off') {
          listen.voice2URI = ''; state.settings.voice2URI = ''; listen.slot = 'nar'; save();
        } else {
          listen.slot = val === 'dia' ? 'dia' : 'nar';
          if (!listen.voice2URI) {
            const vs = listenVoices();
            const other = vs.find((x) => x.voiceURI !== listen.voiceURI) || vs[1];
            if (!other) { toast('这台设备只有一个中文音色，分不开角色'); break; }
            if (!listen.voiceURI) listen.voiceURI = (vs.find((x) => x.voiceURI !== other.voiceURI) || vs[0]).voiceURI;
            listen.voice2URI = other.voiceURI;
            state.settings.voiceURI = listen.voiceURI;
            state.settings.voice2URI = listen.voice2URI;
            save();
          }
        }
        listenPanel('voice');
        if (listen.playing) listenSpeak(true);
        break;
      }
      /* 在线音色的分角色：音色存在 voice 配置里，所以「关闭」是清掉 voice2，
         「选对话音色」是打开配置面板并定位到那一行。 */
      case 'listen-slot-online': {
        const vv = VOICE();
        if (!vv) { toast('语音模块没加载'); break; }
        const cfg = vv.getConfig();
        if (val === 'off') {
          const rr = voiceSaveResult(vv.setConfig(cfg.provider === 'azure' ? { azure: { voice2: '' } } : { openai: { voice2: '' } }));
          if (!rr.saved) { voiceSaveWarn(rr.locked, false); break; }
          toast('已改回一个音色念全篇');
          listenPanel('voice');
          break;
        }
        openVoiceConfig();
        setTimeout(() => {
          const el = document.getElementById('vfVoice2');
          if (el) { el.focus(); el.classList.add('vf-flash'); setTimeout(() => el.classList.remove('vf-flash'), 1200); }
        }, 80);
        break;
      }

      /* 试听：只念一句短的，不选中、不动朗读进度 */
      case 'listen-voice-try': {
        if (!speechOK()) { toast('这台设备不支持语音朗读'); break; }
        if (listen.playing) { toast('听卷进行中，先暂停再试听'); break; }
        const all = speechSynthesis.getVoices() || [];
        const v = all.find((x) => x.voiceURI === val);
        if (!v) { toast('这个音色已不在设备上'); break; }
        try { speechSynthesis.cancel(); } catch (_) { /* 忽略 */ }
        const u = new SpeechSynthesisUtterance('此间有墨一卷，静听即是山林。');
        u.voice = v; u.lang = v.lang || 'zh-CN'; u.rate = listen.rate || 1;
        speechSynthesis.speak(u);
        break;
      }
      case 'voice-config': openVoiceConfig(); break;
      case 'close-voice-config': closeVoiceConfig(); break;
      case 'voice-provider': {
        const first = voiceSaveForm();
        const v = VOICE();
        const second = v ? voiceSaveResult(v.setConfig({ provider: val })) : { saved: true, locked: false };
        /* 失败就不重绘：重绘按落盘的旧值来，会把刚填的密钥冲掉 */
        if ((first && !first.saved) || !second.saved) { voiceSaveWarn((first && first.locked) || second.locked); break; }
        renderVoiceModal();
        voiceCacheInfo();
        break;
      }
      case 'voice-save': {
        const res = voiceSaveForm();
        const v = VOICE();
        /* 写不下就别关表单：留着能直接重试，也不说「已切到」 */
        if (res && !res.saved) { voiceSaveWarn(res.locked); break; }
        closeVoiceConfig();
        const on = v && v.active();
        toast(on ? '已切到 ' + v.activeLabel() : '已用系统语音');
        if (listen.active) {
          listen.remoteOff = false;
          remoteWarned = false;
          listenPanel('voice');
          if (listen.playing) listenSpeak(true);
        }
        break;
      }
      case 'voice-clear-audio': {
        audioIDB('readwrite', (st) => st.clear());
        audioCache.clear();
        toast('已清除听书音频缓存');
        voiceCacheInfo();
        break;
      }
      case 'voice-test': {
        voiceSaveForm();
        const v = VOICE();
        if (!v || !v.active()) { toast('先填好密钥再试听'); break; }
        toast('正在合成…');
        v.synth('子曰：学而时习之，不亦说乎？有朋自远方来，不亦乐乎。', { rate: 1 }).then((blob) => {
          const a = new Audio(URL.createObjectURL(blob));
          a.play().then(() => toast('这就是这个音色的声音')).catch(() => toast('合成好了，但浏览器拦住了播放'));
        }).catch((e) => toast(e.message || '合成失败'));
        break;
      }
      case 'listen-timer': {
        listen.timerMin = Number(val);
        clearTimeout(listenTimer);
        listen.fadeOut = false;
        clearTimeout(listenFadeTimer); listenFadeTimer = null;
        if (listen.timerMin) {
          listen.timerAt = Date.now() + listen.timerMin * 60000;
        } else { listen.timerAt = 0; }
        /* 到点由每秒巡检（listenTimerCheck）负责，这里只落一个时间戳 */
        listenPanel('where'); listenRenderDynamic();
        listenAnnounce(listen.timerMin ? '定时 ' + listen.timerMin + ' 分钟，到点等这一句念完再停' : '已取消定时');
        toast(listen.timerMin ? '将在 ' + listen.timerMin + ' 分钟后停止' : '已取消定时');
        break;
      }
      case 'listen-chapter': {
        const p = $('#listenPanel');
        if (p) { p.hidden = true; p.innerHTML = ''; }
        listenGoChapter(Number(val), true);
        break;
      }
      case 'listen-seek': {
        const track = e.target.closest('.progress-line');
        if (!track || !listen.text) break;
        const rect = track.getBoundingClientRect();
        listenSeekRatio((e.clientX - rect.left) / rect.width);
        break;
      }
      case 'open-panel': openPanel(val); break;
      case 'open-month-cal': openMonthCal(); break;
      case 'mc-step': stepMonthCal(Number(val) || 0); break;
      case 'close-month-cal': closeMonthCal(); break;
      case 'open-notes': openPanel('notes'); break;
      case 'fn-open': openFnPop(el); break;
      case 'fn-step': stepFnPop(Number(val) || 0); break;
      case 'fn-close': closeFnPop(); break;
      case 'fn-all': closeFnPop(); openPanel('notes'); break;
      case 'hl-save': saveHl(''); break;
      /* 选中一段点「听」：从这段的头一句念起。听卷的「接着上次」只解决
         「上回听到哪儿」，解决不了「我现在想看这段、顺便听它」——同一章里
         耳朵与眼睛本来就不在一处时，得让眼睛说了算 */
      case 'listen-here': {
        if (!hlDraft) break;
        const lb = getBook(hlDraft.bid);
        const lch = hlDraft.ch;
        const lpi = hlDraft.pi;
        /* 选到半句也算：先在这段原文里找到选中那几个字的位置，找不到就从段首起 */
        const lfull = lb ? String((paragraphs(lb, lch - 1) || [])[lpi] || '') : '';
        const loff = lfull && hlDraft.text ? lfull.indexOf(hlDraft.text) : -1;
        hideHlPop();
        if (!lb) break;
        openListen(lb.id, lch, listenCharOf(lb, lch, lpi, loff < 0 ? 0 : loff));
        break;
      }
      case 'hl-quote': {
        if (!hlDraft) break;
        const qb = getBook(hlDraft.bid);
        const qch = qb ? ((chapterList(qb)[hlDraft.ch - 1] || {}).title || '') : '';
        const body = hlDraft.parts && hlDraft.parts.length
          ? hlDraft.parts.map((p) => p.text).join('\n') : hlDraft.text;
        hideHlPop();
        openQuoteCard(body, qb ? qb.title : '', qch);
        break;
      }
      case 'ann-quote': {
        const qb = getBook(readerRoot.dataset.currentBook);
        if (!qb) break;
        const item = annotationList(qb.id)[Number(val)];
        if (!item) break;
        const qch = (chapterList(qb)[item.ch - 1] || {}).title || '';
        /* 只排原文：批注是自己的话，跟书里的字混在一张图上会读成引文 */
        openQuoteCard(item.text, qb.title, qch);
        break;
      }
      case 'quote-theme': {
        ui.quoteTheme = ui.quoteTheme === 'night' ? 'day' : 'night';
        paintQuoteCard($('#quoteCanvas'));
        break;
      }
      case 'quote-save': saveQuoteCard(); break;
      case 'note-quote-sheet': {
        if (!ui.notePicked.size) { toast('先勾选要收进书摘集的笔记'); break; }
        openQuoteSheet(sheetItemsFromKeys(Array.from(ui.notePicked)));
        break;
      }
      case 'qs-save': saveQuoteSheet(); break;
      case 'qs-split': saveQuoteSheetSplit(); break;
      case 'qs-theme':
        ui.sheetTheme = ui.sheetTheme === 'night' ? 'day' : 'night';
        paintSheet($('#sheetCanvas'), ui.sheetItems);
        break;
      case 'qs-layout':
        ui.sheetMode = ui.sheetMode === 'album' ? 'roll' : 'album';
        syncSheetChrome();
        paintSheet($('#sheetCanvas'), ui.sheetItems);
        break;
      case 'qs-group':
        ui.sheetGroup = ui.sheetGroup === 'color' ? 'book' : 'color';
        syncSheetChrome();
        paintSheet($('#sheetCanvas'), ui.sheetItems);
        break;
      case 'qs-close': closeQuoteSheet(); break;
      case 'quote-close': closeQuoteCard(); break;
      case 'hl-color': {
        ui.hlColor = val === 'jade' || val === 'gold' ? val : 'red';
        $$('#hlColors .hl-dot').forEach((b) => b.classList.toggle('active', b.dataset.val === ui.hlColor));
        break;
      }
      case 'hl-note-open': {
        const n = $('#hlNote'), i = $('#hlNoteInput');
        if (n) n.hidden = false;
        if (i) i.focus();
        break;
      }
      case 'hl-save-note': saveHl((($('#hlNoteInput') || {}).value || '').trim()); break;
      case 'hl-edit-color': {
        const col = val === 'jade' || val === 'gold' ? val : 'red';
        if (!hlEditMutate((a) => { a.color = col; })) break;
        $$('#hlEditColors .hl-dot').forEach((b) => b.classList.toggle('active', b.dataset.val === col));
        toast('已改为' + NOTE_COLORS[col]);
        break;
      }
      case 'hl-edit-note': {
        const n = $('#hlEditNote'), i = $('#hlEditNoteInput');
        if (n) n.hidden = false;
        if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
        break;
      }
      case 'hl-edit-note-save': {
        const v = (($('#hlEditNoteInput') || {}).value || '').trim();
        if (!hlEditMutate((a) => { a.note = v; })) break;
        hideHlEdit();
        toast(v ? '批注已保存' : '批注已清空');
        break;
      }
      case 'hl-edit-del': {
        if (!hlEditTarget) break;
        const t = hlEditTarget;
        const list = annotationList(t.bid), a = list[t.idx];
        if (!a) { hideHlEdit(); break; }
        list.splice(t.idx, 1); state.annotations[t.bid] = list; save();
        refreshHlParas(t.bid, a.ch, a.pi);
        hideHlEdit();
        toast('已删除这条笔记');
        break;
      }
      case 'toggle-note-multi': {
        ui.noteMulti = !ui.noteMulti;
        if (!ui.noteMulti) ui.notePicked.clear();
        rerender();
        break;
      }
      case 'note-pick-all': {
        const vis = $$('[data-note-item]').filter((el) => !el.hidden);
        const allOn = vis.length && vis.every((el) => ui.notePicked.has(el.dataset.noteKey));
        vis.forEach((el) => {
          const k = el.dataset.noteKey;
          if (allOn) ui.notePicked.delete(k); else ui.notePicked.add(k);
          paintNotePick(el);
        });
        syncNotePickBar();
        break;
      }
      case 'note-bulk-color': applyNoteBulkColor(val === 'jade' || val === 'gold' ? val : 'red'); break;
      case 'note-bulk-del': applyNoteBulkDelete(); break;
      case 'annotation-goto': {
        const b = getBook(readerRoot.dataset.currentBook);
        const a = b && annotationList(b.id)[Number(val)];
        if (!a) break;
        closePanel();
        const cur = Number(readerRoot.dataset.currentCh) || 1;
        if (cur !== a.ch) { switchChapter(b.id, a.ch, 0); setTimeout(() => focusSearchHit(a.pi), 320); }
        else focusSearchHit(a.pi);
        break;
      }
      case 'annotation-del': {
        const b = getBook(readerRoot.dataset.currentBook); if (!b) break;
        const list = annotationList(b.id), idx = Number(val), d = list[idx];
        if (!d) break;
        list.splice(idx, 1); state.annotations[b.id] = list; save();
        refreshHlParas(b.id, d.ch, d.pi);
        openPanel('annotation'); toast('已删除');
        break;
      }
      case 'set-rate': applyRate(val, rateScoped(el)); break;
      case 'toggle-rate-book': {
        state.settings.ratePerBook = !state.settings.ratePerBook;
        /* 刚打开开关时把当前语速落到这一卷：用户正听着这本书调到了这个数，
           不记下来的话下一次开卷又跳回全局，等于开关没生效 */
        if (state.settings.ratePerBook && listen.active) rememberBookRate(listen.bookId, listen.rate);
        save();
        listenPanel('rate');
        toast(state.settings.ratePerBook ? '这一卷的语速已记下' : '改回所有卷共用一个语速');
        break;
      }
      case 'toggle-type-book': {
        state.settings.fsPerBook = !state.settings.fsPerBook;
        /* 打开这一刻把正在读的这卷按当前字号行距记下来：否则下次开卷它落到默认值，
           用户会以为开关没生效 */
        if (state.settings.fsPerBook) {
          const bid = curBookId();
          if (bid) rememberBookType(bid, { fs: state.settings.fs, lh: state.settings.lh });
        }
        save(); rerender();
        toast(state.settings.fsPerBook ? '这一卷的字号行距已记下' : '改回所有卷共用一个字号');
        break;
      }
      case 'reader-step': {
        const bid = readerRoot.dataset.currentBook; if (!bid) break;
        const total = chapterList(getBook(bid)).length;
        const target = (Number(readerRoot.dataset.currentCh) || 1) + Number(val);
        if (target < 1) { toast('已经是第一章'); break; }
        if (target > total) { toast('已经是最后一章'); break; }
        switchChapter(bid, target);
        break;
      }
      case 'reader-shelf-toggle': {
        const bid = readerRoot.dataset.currentBook; if (!bid) break;
        const inShelf = state.shelf.includes(bid);
        if (inShelf) state.shelf = state.shelf.filter((x) => x !== bid);
        else { state.shelf.unshift(bid); state.added[bid] = Date.now(); }
        save(); renderNav(ui.nav); syncReaderMenu();
        toast(inShelf ? '已从藏卷移出' : '已收入藏卷');
        break;
      }
      case 'reader-theme-toggle': {
        const night = toggleNight();
        $$('#readerPanel .rs-pill').forEach((p) => {
          if (p.dataset.action === 'set-paper') p.classList.toggle('active', p.dataset.val === state.settings.paper);
        });
        toast(night ? '已切换夜墨模式' : '已回到宣纸日光');
        break;
      }
      case 'bookmark-goto': {
        const bid = readerRoot.dataset.currentBook;
        const m = bookmarkList(bid)[Number(val)];
        if (!m) break;
        ui.flipTargetPage = m.page || 0;
        switchChapter(bid, m.ch, m.pct || 0);
        break;
      }
      case 'bookmark-del': {
        const bid = readerRoot.dataset.currentBook;
        const list = bookmarkList(bid).slice();
        list.splice(Number(val), 1);
        state.bookmarks[bid] = list; save(); ui.bmNote = -1;
        openPanel('bookmark'); syncBookmarkBtn(); toast('已删除卷签');
        break;
      }
      case 'bookmark-del-global': {
        const list = bookmarkList(id).slice();
        list.splice(Number(val), 1);
        state.bookmarks[id] = list; save(); rerender(); toast('已删除卷签');
        break;
      }
      case 'bm-note-edit': ui.bmNote = Number(val); openPanel('bookmark'); {
        const t = $('#bmNoteInput'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
        break;
      }
      case 'bm-note-cancel': ui.bmNote = -1; openPanel('bookmark'); break;
      case 'bm-note-clear': {
        const bid = readerRoot.dataset.currentBook;
        const m = bookmarkList(bid)[Number(val)];
        if (!m) break;
        m.note = ''; ui.bmNote = -1; save(); openPanel('bookmark'); toast('已清除备注');
        break;
      }
      case 'bm-note-save': {
        const bid = readerRoot.dataset.currentBook;
        const m = bookmarkList(bid)[Number(val)];
        if (!m) break;
        const v = (($('#bmNoteInput') || {}).value || '').trim().slice(0, 300);
        m.note = v; ui.bmNote = -1; save(); openPanel('bookmark');
        toast(v ? '备注已保存' : '备注已清空');
        break;
      }
      case 'open-bookmark': {
        const m = bookmarkList(id)[Number(val)];
        if (!m) { toast('卷签已不存在'); break; }
        ui.flipTargetPage = m.page || 0;
        go('reader/' + id + '/' + m.ch);
        break;
      }
      case 'export-annotations': exportAnnotations(true); break;
      case 'reset-pace': {
        /* 换设备、读速变了（换字体/换屏）、或者样本被一次误开的页面带偏了，重来一遍 */
        state.pace = {};
        save();
        toast('读速样本已清空，之后先按 400 字/分估，读两章再校准');
        render();
        break;
      }
      case 'set-note-color': {
        ui.noteColor = val === 'jade' || val === 'gold' || val === 'red' ? val : '';
        $$('.note-color-row .chip').forEach((b) => b.classList.toggle('active', (b.dataset.val || '') === ui.noteColor));
        applyNoteFilter();
        break;
      }
      case 'open-annotation': {
        const a = annotationList(id)[Number(val)];
        if (!a) { toast('笔记已不存在'); break; }
        go('reader/' + id + '/' + a.ch);
        /* focusSearchHit 自带 12 次重试，能等异步分页/正文渲染完再定位到段落 */
        setTimeout(() => focusSearchHit(a.pi), 320);
        break;
      }
      case 'ann-note-open': openAnnNote(id, Number(val)); break;
      case 'ann-note-save': saveAnnNote(); break;
      case 'ann-note-clear': clearAnnNote(); break;
      case 'ann-note-cancel': closeAnnNote(); break;
      case 'annotation-del-global': {
        const list = annotationList(id).slice(), idx = Number(val), d = list[idx];
        if (!d) break;
        list.splice(idx, 1);
        state.annotations[id] = list; save();
        if (readerRoot.dataset.currentBook === id) refreshHlParas(id, d.ch, d.pi);
        rerender(); toast('已删除笔记');
        break;
      }
    }
    if (el.id === 'readerMask') closePanel();
  });
  document.addEventListener('click', (e) => { if (e.target.id === 'readerMask') { closePanel(); closeReaderSearch(); } });
  /* 划完一段正文才弹「划线 / 批注」；点工具条内部不重新检测，免得把刚选中的清掉 */
  document.addEventListener('pointerup', (e) => {
    if (e.target && e.target.closest && (e.target.closest('#hlPop') || e.target.closest('#hlEdit'))) return;
    const mark = e.target && e.target.closest ? e.target.closest('#readerPaper mark.hl-mark, #flipPage mark.hl-mark') : null;
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        hideHlPop();
        if (mark) openHlEdit(mark); else hideHlEdit();
        return;
      }
      const pop = $('#hlPop'), txt = String(sel).trim();
      /* 选区没变就别重弹：用户正在批注框里打字，重渲会把输入框收掉 */
      if (pop && !pop.hidden && hlDraft && hlDraft.text === txt) return;
      if ($('#reader')) onReaderSelection();
    }, 20);
  });
  /* 目录过滤：按章名匹配，或直接输入章号；「未读 / 有笔记」是叠在搜索之上的第二层条件。
     走 DOM hidden、不重建列表，输入焦点和滚动位置都稳；上千章也只跑一遍 forEach。
     打开「.*」后按正则匹配章名（`第\d+章`、`(楔子|序章)` 这种一次覆盖多种写法）；
     表达式写错时不清空列表、只原地报错，改对了自动重跑——清空会让人不知道从哪改起。 */
  function applyCatalogFilter(input) {
    const el = input || $('#catalogSearch');
    if (!el) return 0;
    const q = el.value.trim();
    const lq = q.toLowerCase();
    const num = parseInt(q, 10);
    const filt = ui.catalogFilter || 'all';
    let re = null, bad = '';
    if (ui.catRegex && q) {
      try { re = new RegExp(q, 'i'); } catch (e) { bad = (e && e.message) || '写法有误'; }
    }
    const errBox = $('#catReErr');
    if (errBox) {
      errBox.hidden = !bad;
      if (bad) errBox.textContent = '正则写错了：' + bad;
    }
    let shown = 0;
    $$('#catalogList li').forEach((li) => {
      const liNum = parseInt(li.dataset.ch, 10);
      /* 只比章名：li 里还挂着「读过 / ✎N / 序号」，混进来会让搜「读」命中一大片 */
      const t = li.querySelector('.cl-title');
      const name = t ? t.textContent : li.textContent;
      const pass = filt === 'all' ? true
        : filt === 'unread' ? !li.classList.contains('read')
        : !!li.querySelector('.ch-note');
      let match;
      if (bad) match = true;                 /* 表达式坏了就先原样展示，别让列表凭空消失 */
      else if (re) match = re.test(name);
      else if (!q) match = true;
      else match = name.toLowerCase().includes(lq) || (!isNaN(num) && liNum === num);
      const hit = pass && match;
      li.hidden = !hit;
      if (hit) shown += 1;
    });
    /* 一条不剩时把列表整体收起、让空态顶到搜索框下面，否则空列表还占着 flex 高度，
       空态提示会被顶到抽屉最底部 */
    const no = $('#catNoMatch');
    const list = $('#catalogList');
    const noTip = no && no.querySelector('small');
    if (noTip) noTip.textContent = ui.catRegex ? '换个表达式试试，或点「.*」关掉正则' : '试试章名里的关键词，或直接输入第几章';
    /* 筛选也算「有条件」：切到「有笔记」时一条没有，同样要给出空态而不是一片空白 */
    const cond = !!q || filt !== 'all';
    const empty = !bad && cond && shown === 0;
    if (no) no.hidden = !empty;
    if (list) {
      list.hidden = empty;
      /* 有关键词或换了筛选才回到顶部（结果从第一条看起）；清空时保留原滚动位置 */
      if (cond) list.scrollTop = 0;
    }
    return bad ? -1 : shown;
  }
  /* 切筛选：只改状态、换高亮，列表走 hidden 复用，不重建 DOM */
  function setCatalogFilter(kind) {
    ui.catalogFilter = kind;
    $$('.cat-filters button').forEach((b) => b.classList.toggle('active', b.dataset.val === kind));
    applyCatalogFilter();
  }
  document.addEventListener('input', (e) => {
    /* 组词中的拼音串不是搜索词：拿 "guanju" 去过滤会闪一下「没找到」，
       目录里还会把列表整个收起。等上屏（compositionend 后的那次 input）再搜。 */
    if (e.isComposing) return;
    if (e.target.matches && e.target.matches('[data-rate-slider]')) {
      const r = clampRate(e.target.value);
      fillRateTrack(e.target);
      const box = e.target.closest('[data-rate-box]');
      if (box) {
        const v = box.querySelector('.rate-val'); if (v) v.textContent = fmtRate(r) + '×';
        box.querySelectorAll('.rate-preset').forEach((b) => b.classList.toggle('active', Math.abs(Number(b.dataset.val) - r) < 0.001));
      }
      return;
    }
    if (e.target.id === 'searchInput') {
      /* 逐键过滤 71 卷并扫章节在手机上会卡，轻量防抖：停输 120ms 才重渲 */
      clearTimeout(searchTimer);
      const v = e.target.value;
      searchTimer = setTimeout(() => renderSearchBody(v), 120);
    }
    if (e.target.id === 'shelfSearch') {
      /* 防抖：停输 120ms 再过滤，避免逐键遍历 83 张卡片；
         全文检索要读盘扫全书，防抖放长，别一边打字一边扫 */
      clearTimeout(shelfSearchTimer);
      const v = e.target.value;
      ui.shelfSearch = v || '';
      shelfSearchTimer = setTimeout(() => {
        if (ui.shelfFt) runShelfFulltext(v);
        else applyShelfSearch(v);
      }, ui.shelfFt ? 420 : 120);
    }
    if (e.target.id === 'noteSearch') {
      clearTimeout(noteSearchTimer);
      const v = e.target.value;
      noteSearchTimer = setTimeout(() => { ui.noteSearch = v; applyNoteFilter(); }, 120);
    }
    if (e.target.id === 'catalogSearch') {
      /* 长篇在线书目录上千条，逐键遍历全部 <li> 会卡，轻量防抖：停输 120ms 才过滤 */
      clearTimeout(catalogSearchTimer);
      const el = e.target;
      catalogSearchTimer = setTimeout(() => applyCatalogFilter(el), 120);
    }
  });
  /* 输入法上屏后补一次过滤：Chrome 会在 compositionend 之后再补一个 input，
     但部分安卓 WebView / 第三方输入法只发 compositionend，不补 input，
     那样输完拼音就再也不会搜了。这里按「框 → 各自的过滤函数」兜一遍。 */
  document.addEventListener('compositionend', (e) => {
    const el = e.target, id = el && el.id;
    if (id === 'searchInput') { clearTimeout(searchTimer); renderSearchBody(el.value); }
    else if (id === 'shelfSearch') { clearTimeout(shelfSearchTimer); applyShelfSearch(el.value); }
    else if (id === 'noteSearch') { clearTimeout(noteSearchTimer); ui.noteSearch = el.value; applyNoteFilter(); }
    else if (id === 'catalogSearch') { clearTimeout(catalogSearchTimer); applyCatalogFilter(el); }
  });
  /* 拖动松手才真正应用，避免播放中每移动一像素就重启朗读 */
  document.addEventListener('change', (e) => {
    if (e.target.matches && e.target.matches('[data-rate-slider]')) applyRate(e.target.value, e.target.dataset.rateScope === 'book');
    if (e.target.id === 'noteBookFilter') { ui.noteBook = e.target.value; applyNoteFilter(); }
  });
  document.addEventListener('keydown', (e) => {
    /* Alt+←、Ctrl+P 等系统/浏览器组合键一律不抢 */
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    /* 中文输入法组词期间（拼音还没上屏）按键不算数：Enter 是「选字上屏」，
       空格是选词，方向键在候选框里走。这些键要是被当成「直达章节 / 翻页」，
       字打不进去还会被弹到别的章。keyCode 229 是组词中按键的老写法，一并挡掉。 */
    if (e.isComposing || e.keyCode === 229) return;
    /* 模态面板打开时把 Tab 关在里面，别让焦点跑回底下的正文。
       表单类弹窗（快捷键说明等）盖在最上层，优先圈在弹窗里。 */
    if (e.key === 'Tab') {
      const drawer = $('#catalogDrawer'), panel = $('#readerPanel'), sd = $('#searchDrawer');
      const dlg = findOpenModal()
        || (listenFullOpen() ? $('#listen') : null)
        || [drawer, panel, sd].find((el) => el && !el.hidden);
      if (dlg) {
        const f = Array.from(dlg.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
        )).filter((el) => !el.hidden && el.getClientRects().length);
        if (f.length) {
          const first = f[0], last = f[f.length - 1], cur = document.activeElement;
          if (e.shiftKey && (cur === first || !dlg.contains(cur))) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && (cur === last || !dlg.contains(cur))) { e.preventDefault(); first.focus(); }
        }
      }
    }
    if (e.key === 'Escape') {
      /* 就地看注是最轻的一层：先撤它，别把底下的阅读器一起收了 */
      if (closeFnPop(true)) return;
      if ($('#shortcutHelp')) { closeShortcutHelp(); return; }
      if ($('#dayDetail')) { closeDayDetail(); return; }
      if ($('#inkMonth')) { closeListenMonth(); return; }
      if ($('#inkYear')) { closeListenYear(); return; }
      /* 合并对账：预览阶段 Esc = 取消（零写入）；回执阶段 Esc = 完成并重载；
         正在写入的 busy 阶段不打断，避免账写了一半浮层却没了。 */
      if ($('#backupReview')) {
        const br = ui.backupReview;
        if (br && br.phase === 'receipt') finishBackupReceipt();
        else if (br && br.phase === 'review') answerBackupReview(false);
        return;
      }
      /* 导出回执只是交代一声：Esc / 遮罩 / 关闭都收起，不碰任何数据 */
      if ($('#backupExport')) { closeBackupExport(); return; }
      /* 备份比对是纯只读：Esc 收起，不碰任何数据 */
      if ($('#backupCompare')) { closeBackupCompare(); return; }
      /* 导入前卷单：Esc = 先不导入，零写入，解析缓存也一并丢掉 */
      if ($('#importPreview')) { answerImportPreview(false); return; }
      /* 导入回执同理：账早已落盘，这里只是交代哪几卷没进来 */
      if ($('#importReport')) { closeImportReport(); return; }
      /* 高危操作对账：Esc 与「先不删」同路，一律零副作用 */
      if ($('#dangerReview')) { answerDanger(false); return; }
      if ($('#monthCal')) { closeMonthCal(); return; }
      if ($('#yearCard')) { closeYearCard(); return; }
      if ($('#annNote')) { closeAnnNote(); return; }
      if ($('#finishCard')) { closeFinishCard(); return; }
      if ($('#yearCompare')) { closeYearCompare(); return; }
      if ($('#yearReport')) { closeYearReport(); return; }
      if ($('#quoteSheet')) { closeQuoteSheet(); return; }
      if ($('#quoteCard')) { closeQuoteCard(); return; }
      /* append 到 body 的模态弹层优先关：它们开着时主干是 inert，键盘用户出不去。
         放在搜索框清空之前，否则焦点恰好在藏卷搜索框时会只清词、面板还留着。 */
      if ($('#shelfActions')) { closeShelfActions(); return; }
      if ($('#sourceModal')) { closeSourceEditor(); return; }
      /* 听卷的音色配置也在 MODAL_SELS 里：不先关它，Esc 会落到下面的
         listen.active 分支，把朗读收成迷你条甚至停掉，弹层和 inert 却还在 */
      if ($('#voiceModal')) { closeVoiceConfig(); return; }
      /* 焦点在藏卷搜索框里时，Esc 只清空搜索，不去动听书或阅读器 */
      const si = $('#shelfSearch');
      if (si && si.value && document.activeElement === si) {
        e.preventDefault(); si.value = ''; applyShelfSearch(''); return;
      }
      const ni = $('#noteSearch');
      if (ni && ni.value && document.activeElement === ni) {
        e.preventDefault(); ni.value = ''; ui.noteSearch = ''; applyNoteFilter(); return;
      }
      /* 目录搜索框里的 Esc 保持「收抽屉」：抽屉是模态面板，用户按 Esc 就是要关掉它 */
      if ($('#hlPop') && !$('#hlPop').hidden) { hideHlPop(); return; }
      if ($('#hlEdit') && !$('#hlEdit').hidden) { hideHlEdit(); return; }
      if (ui.noteMulti) { ui.noteMulti = false; ui.notePicked.clear(); rerender(); return; }
      if (ui.coverDraft) { closeCoverEditor(); return; }
      if (ui.metaDraft) { closeMetaEditor(); return; }
      if ($('#shelfMenu')) { closeShelfMenu(); return; }
      /* 听卷页按 Esc 先收起成迷你条（还在播，能边听边读），
         迷你条上再按才真的停掉——一按 Esc 就断朗读太狠了 */
      if (listen.active) {
        if (listen.expanded) { listen.expanded = false; renderListen(); }
        else listenStopAll();
        return;
      }
      /* 书城 / 藏卷页压根没有 #searchDrawer，不判空会抛 TypeError，
         把整个 keydown 处理器打断，连 ?、Enter、翻页键都一起失效 */
      const sd = $('#searchDrawer');
      if (sd && !sd.hidden) { closeReaderSearch(); return; }
      if (ui.searchNavOn) { closeSearchNav(); return; }
      /* 目录 / 卷签 / 笔记抽屉也算「面板」，Esc 先收它，别一按就退出阅读器 */
      const panel = $('#readerPanel'), drawer = $('#catalogDrawer');
      if ((panel && !panel.hidden) || (drawer && !drawer.hidden)) { closePanel(); return; }
      if (readerRoot.dataset.currentBook) {
        if (history.length > 1) history.back(); else go('book/' + readerRoot.dataset.currentBook);
        return;
      }
    }
    /* 月历开着时左右键翻月：跟年报的年份箭头是同一套手感 */
    if ($('#monthCal') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      e.preventDefault();
      stepMonthCal(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (e.key === '?' || e.key === 'F1') {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      e.preventDefault(); openShortcutHelp(); return;
    }
    if ($('#shortcutHelp')) return; /* 说明浮层是模态，开着时吞掉其它键 */
    /* div 补成 button、li 保留 listitem 但补了 tabindex，两者回车/空格都得能按下去 */
    const act = document.activeElement;
    if (act && !NATIVE_CTL.test(act.tagName) && act.dataset && act.dataset.action
      && (act.getAttribute('role') === 'button' || act.hasAttribute('tabindex'))
      && (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')) {
      e.preventDefault();
      act.click();
      return;
    }
    /* 目录里搜完按回车直接进第一条命中；先同步跑一遍过滤，别被 120ms 防抖拖住。
       必须放在「阅读器里焦点在输入框就放行」那条之前，否则永远走不到。 */
    if (e.key === 'Enter' && document.activeElement.id === 'catalogSearch') {
      e.preventDefault();
      clearTimeout(catalogSearchTimer);
      applyCatalogFilter(document.activeElement);
      const first = $$('#catalogList li').find((li) => !li.hidden);
      if (first) first.click();
      return;
    }
    /* 听卷页铺满全屏时，键盘先归它：空格播放/暂停，左右切章。
       焦点落在按钮或进度条上时让它们自己处理，别抢。 */
    if (listenFullOpen()) {
      const a0 = document.activeElement;
      const onCtl = !a0 || /BUTTON|A|INPUT|TEXTAREA|SELECT/.test(a0.tagName) || a0.id === 'lpTrack';
      if (!onCtl) {
        if (e.key === ' ') {
          e.preventDefault();
          const p = $('#listenPlay'); if (p) p.click();
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const btn = document.querySelector(e.key === 'ArrowLeft' ? '[data-action="listen-prev"]' : '[data-action="listen-next"]');
          if (btn) btn.click();
          return;
        }
      }
    }
    const inReader = !!readerRoot.dataset.currentBook;
    if (inReader && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (inReader) {
      const panelOpen = ($('#readerPanel') && !$('#readerPanel').hidden)
        || ($('#catalogDrawer') && !$('#catalogDrawer').hidden);
      if (!panelOpen) {
        const k = (e.key || '').toLowerCase();
        const map = { t: '#ttsBtn', c: '[data-action="reader-catalog"]', s: '[data-action="reader-settings"]', n: '#themeBtn' };
        if (map[k]) {
          const btn = document.querySelector(map[k]);
          if (btn) { e.preventDefault(); btn.click(); }
          return;
        }
      }
      /* 焦点在原生按钮/链接上按空格，浏览器会自己激活它，别顺手再翻一页 */
      if (e.key === ' ' && /BUTTON|A|SELECT|INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      const paging = readerFlipMode();
      /* 上下滚动模式：空格 / PageUp / PageDown / 上下键先滚正文。
         以前这些键不分模式一律「换章」，按一下空格就跳到下一章，读到哪儿全丢了。 */
      const scrollBody = paging ? null : $('#readerBody');
      if (scrollBody) {
        /* 按段落模式：空格 / 翻页键 / 左右键改成切段组，不再滚屏 */
        if (readerRoot.dataset.mode === 'para') {
          const back = e.shiftKey || e.key === 'PageUp' || e.key === 'ArrowLeft' || e.key === 'ArrowUp';
          if (e.key === ' ' || e.key === 'PageDown' || e.key === 'PageUp'
            || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault(); flipParaGroup(back ? -1 : 1); return;
          }
        }
        const vh = scrollBody.clientHeight || 600;
        if (e.key === ' ') {
          e.preventDefault();
          scrollReaderBody(scrollBody, (e.shiftKey ? -1 : 1) * Math.round(vh * 0.86), true);
          return;
        }
        if (e.key === 'PageDown' || e.key === 'PageUp') {
          e.preventDefault();
          scrollReaderBody(scrollBody, (e.key === 'PageDown' ? 1 : -1) * Math.round(vh * 0.86), true);
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          scrollReaderBody(scrollBody, (e.key === 'ArrowDown' ? 1 : -1) * 120, false);
          return;
        }
      }
      /* 快捷键说明写了「Shift+空格 往回翻」：滚动模式上面已按 shift 处理，
         翻页模式原先完全不看 shiftKey，照说明按反而是往后翻，翻到章末还会换章 */
      if (paging && e.key === ' ' && e.shiftKey) {
        e.preventDefault(); flipBy(-1); return;
      }
      /* 注浮窗开着时方向键切注，别拿去翻章：看着注突然跳章，读的人会懵 */
      if (fnPop && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault(); stepFnPop(e.key === 'ArrowLeft' ? -1 : 1); return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        paging ? flipBy(-1) : switchChapter(readerRoot.dataset.currentBook, Number(readerRoot.dataset.currentCh) - 1);
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        paging ? flipBy(1) : switchChapter(readerRoot.dataset.currentBook, Number(readerRoot.dataset.currentCh) + 1);
      }
      return;
    }
    if (!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      const nav = { '1': 'store', '2': 'shelf', '3': 'me' }[e.key];
      if (nav) { e.preventDefault(); go(nav); return; }
    }
    if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); go('search'); }
    if (e.key === 'Enter' && document.activeElement.id === 'searchInput') {
      commitSearch(document.activeElement.value); renderSearchBody(document.activeElement.value);
    }
  });

  /* ---------- 文件选择 / 拖放导入 ---------- */
  $('#fileInput').addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length) handleImportFiles(e.target.files);
    e.target.value = '';
  });
  $('#imageFileInput').addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length) importComicFiles(e.target.files);
    e.target.value = '';
  });
  $('#backupFileInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    const mode = e.target.dataset.mode;
    if (f && (mode === 'compare-a' || mode === 'compare-b')) {
      readBackupCompare(mode === 'compare-a' ? 'a' : 'b', f);
    } else if (f) {
      const fr = new FileReader();
      fr.onload = () => restoreBackup(fr.result, mode === 'merge' ? 'merge' : 'replace');
      fr.onerror = () => toast('备份文件读取失败');
      fr.readAsText(f, 'utf-8');
    }
    e.target.value = '';
    delete e.target.dataset.mode;
  });
  $('#sourceFileInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importSourceJson(f);
    e.target.value = '';
  });
  $('#ruleFileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const parsed = parseReplaceRules(await f.text());
      if (!parsed) { toast('没识别到净化规则'); }
      else {
        // 导入追加到现有规则后面，不覆盖用户已配的
        state.settings.cleanRules = (state.settings.cleanRules || []).concat(parsed);
        save();
        toast('已导入净化规则 ' + parsed.length + ' 条，点保存生效');
        // 回填文本框让用户确认
        const ta = $('#cleanRulesInput');
        if (ta) {
          ta.value = state.settings.cleanRules.map((r) => {
            const sep = r.isRegex === false ? ' :: ' : ' => ';
            let line = r.pattern + (r.replacement ? sep + r.replacement : '');
            const meta = [];
            if (r.group) meta.push('组:' + r.group);
            if (r.scope) meta.push('源:' + r.scope);
            if (r.scopeTitle) meta.push('标题');
            if (r.isEnabled === false) meta.push('停用');
            return line + (meta.length ? '    # ' + meta.join(' ') : '');
          }).join('\n');
        }
      }
    } catch (err) { toast('导入失败：' + (err.message || '文件读取错误')); }
    e.target.value = '';
  });
  /* 封面图片选择器常驻，避免每次打开编辑器重复创建 */
  const coverInput = document.createElement('input');
  coverInput.id = 'coverFileInput'; coverInput.type = 'file'; coverInput.accept = 'image/*'; coverInput.hidden = true;
  document.body.appendChild(coverInput);
  coverInput.addEventListener('change', (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (f && ui.coverDraft) compressCover(f, (src) => {
      if (!ui.coverDraft) return;
      ui.coverDraft.draft.image = src;
      renderCoverEditor();
      toast('图片已裁好，点「保存封面」生效');
    });
    ev.target.value = '';
  });
  const dropHint = $('#dropHint');
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth += 1; dropHint.hidden = false;
  });
  document.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('dragleave', (e) => {
    e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropHint.hidden = true;
  });
  document.addEventListener('drop', (e) => {
    e.preventDefault(); dragDepth = 0; dropHint.hidden = true;
    if (e.dataTransfer && e.dataTransfer.files.length) handleImportFiles(e.dataTransfer.files);
  });

  /* 长按藏卷卡片 → 弹出选择菜单（展卷细看 / 更多操作 / 取消） */
  let pressTimer = null, pressId = null, pressStart = null, menuJustOpened = false;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const card = e.target.closest('.book-card, .book-row');
    if (!card || ui.editMode || parseRoute().name !== 'shelf' || !card.dataset.shelfCard) return;
    pressId = card.dataset.id;
    pressStart = { x: e.clientX, y: e.clientY };
    pressTimer = setTimeout(() => {
      pressTimer = null;
      if (!pressId) return;
      openShelfMenu(pressId);
      menuJustOpened = true;
      pressId = null;
    }, 500);
  });
  document.addEventListener('pointermove', (e) => {
    /* 手指轻微抖动不取消长按，滑动超过阈值才算滚动 */
    if (pressTimer && pressStart && Math.abs(e.clientX - pressStart.x) + Math.abs(e.clientY - pressStart.y) > 12) {
      clearTimeout(pressTimer); pressTimer = null;
    }
  });
  document.addEventListener('pointerup', () => {
    clearTimeout(pressTimer); pressTimer = null;
    /* 松手会带出一次 click，精确吞掉它，避免长按后又直接跳进阅读器 */
    if (menuJustOpened) {
      menuJustOpened = false;
      ui.longPressed = true;
      setTimeout(() => { ui.longPressed = false; }, 400);
    }
  });
  document.addEventListener('pointercancel', () => {
    clearTimeout(pressTimer); pressTimer = null; menuJustOpened = false;
  });

  let flipResizeTimer = null, comicResizeTimer = null;
  window.addEventListener('resize', () => {
    markScrollableRows($('#view'));
    /* 版面一换，注号位置全变，浮窗跟着重排反而容易错位，收掉最省事 */
    if (fnPop) closeFnPop();
    if (!$('#reader')) return;
    if (state.settings.pageMode === 'flip') {
      clearTimeout(flipResizeTimer);
      flipResizeTimer = setTimeout(reflowFlip, 200);
      return;
    }
    /* 漫画卷来回跨 1000px 时单图/双图要跟着换：这里按「屏」重渲染同一图号 */
    if ($('.comic-page')) {
      clearTimeout(comicResizeTimer);
      comicResizeTimer = setTimeout(() => {
        const pg = $('.comic-page');
        const id = readerRoot.dataset.currentBook;
        if (!pg || !id) return;
        const ch = Number(readerRoot.dataset.currentCh) || 1;
        const want = wantCols() === 2 && ch < chapterList(getBook(id)).length ? 2 : 1;
        if (Number(pg.dataset.per || 1) === want) return;
        showReader(id, ch);
      }, 220);
    }
  });

  /* 路由切换（App 内导航）不再停听书——退出阅读器后朗读收成迷你条继续。
     真正离开页面（关标签/刷新）时由 pagehide 统一收尾。 */
  if (speechOK()) {
    try {
      speechSynthesis.addEventListener('voiceschanged', () => {
        const p = $('#listenPanel');
        if (listen.active && p && !p.hidden && p.dataset.kind === 'voice') listenPanel('voice');
      });
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 启动 ---------- */
  applyTheme();
  if (!location.hash) location.replace('#/store');
  /* 路由切换后，原来持有焦点的按钮已被 innerHTML 换掉，
     焦点会掉回 body —— 键盘用户再按 Tab 就要从页首重来一遍。
     这里把焦点交给内容容器，读屏也会跟着播报新页面。 */
  window.addEventListener('hashchange', () => {
    const lost = document.activeElement === document.body || document.activeElement === null;
    /* 从详情页退回来时，焦点应该回到刚才点的那张书卡，
       而不是笼统地扔给页面容器（键盘用户得从第一个书卡重新数）。
       注意：必须先 render 再找节点，render 前拿到的 DOM 引用会被整块替换掉。 */
    const backKey = (lastFocus && lastFocus.hash === location.hash) ? lastFocus.key : null;
    render();
    const back = backKey ? resolveFocus(backKey) : null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
    else if (lost && !$('#reader')) { const v = $('#view'); if (v) v.focus({ preventScroll: true }); }
  });
  /* 记下「哪个路由上的哪个控件刚被聚焦过」：跨页返回时按这个还原 */
  document.addEventListener('focusin', () => {
    const k = restorableFocus();
    if (k) lastFocus = { hash: location.hash, key: k };
  });
  /* 书源：内置源在脚本载入时已同步进索引（首屏即有书）；这里再聚合在线源与自定义源 */
  sourcesReady = restoreCustomSources();
  bindVoiceHost();
  bindTocHost();
  /* 弹窗是 append/remove 的，盯着 body 的子节点变化来同步 inert 与焦点归还 */
  watchModals();
  render();
  /* v221：再主动读一次书源两键（异步恢复可能延后），把读坏的四处凑齐后摆一次回执。
     读坏已经由 load() / customSources() / disabledSources() 登记并留过副本，这里只补登记。 */
  readLSConfig(CUSTOM_SRC_KEY, [], '书源代码', true);
  readLSConfig(OFF_SRC_KEY, [], '停用名单', true);
  /* 只有目录缓存读坏时不拦一道：可重建、不丢书，墨斋常驻入口仍能看到清单 */
  if (bootBroken.length && !bootBroken.every((x) => x.scope === 'cache')) showBootReport();
  sourcesReady.then(() => {
    renderNav(ui.nav);
    if (!$('#reader')) render();
  }).catch(() => {});
  /* Service Worker 是 skipWaiting + clients.claim：新版本一装好就立刻接管，
     可页面里还跑着旧脚本，不刷新就一直是旧版（修好的 bug 也拿不到）。
     给一条不打扰的提示，让用户自己挑时候更新。 */
  let swReloading = false;
  function showUpdateBar() {
    if ($('#updateBar')) return;
    const busy = listen.active && listen.playing;
    /* 手机宽度放不下长句，窄屏换短文案，宁肯少说也别截成「更新会中断听…」 */
    const narrow = window.innerWidth < 460;
    const text = busy
      ? (narrow ? '听书中 · 更新会中断' : '新版本已备好 · 更新会中断听书')
      : (narrow ? '有新版本可更新' : '新版本已备好');
    const el = document.createElement('div');
    el.id = 'updateBar';
    el.className = 'update-bar';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span>${text}</span>
      <button class="btn btn-sm" data-update="now">立即更新</button>
      <button class="btn btn-ghost btn-sm" data-update="later">稍后</button>`;
    el.addEventListener('click', (e) => {
      const k = e.target.closest('[data-update]');
      if (!k) return;
      if (k.dataset.update === 'now') {
        swReloading = true;
        el.remove();
        location.reload();
      } else {
        el.remove();
      }
    });
    document.body.appendChild(el);
  }
  watchScanImages();
  if ('serviceWorker' in navigator) {
    /* 首次安装也会触发 controllerchange（页面从「没有 SW」变成「有」），
       那种情况不该提示「新版本」——只有原本就有 SW 才算换版。 */
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || swReloading) return;
      showUpdateBar();
    });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').then((reg) => {
      /* 首屏彻底空下来后再让 SW 补齐 19 本正文，避免和首屏抢带宽 */
      setTimeout(() => {
        if (reg.active) reg.active.postMessage({ type: 'prefetch-shards' });
      }, 5000);
    }).catch(() => {}));
  }
})();
