/* 听卷音色：把「在线音色」做成可配置的一层。
 *
 * 默认什么都不配，听卷走系统语音（零体积、离线可用）。
 * 填了 Azure 或任意 OpenAI 兼容服务的 key，就改走云端神经音色：
 *   - 体积为零，质量最好，古文断句也自然
 *   - 代价是联网 + 按字符计费（Azure 每月 50 万字符免费）
 *
 * 这里只管「把一句话变成一段音频」，播放、排队、缓存由 app.js 负责。
 * 不存任何默认 key；配置只写在本机 localStorage，不上传。
 */
(function () {
  const VKEY = 'mojuan.voice.v1';

  const DEF = {
    provider: 'local',            // local | azure | openai
    /* voice 是旁白音色，voice2 是「分角色朗读」里对白用的音色；留空＝不分角色 */
    azure: { region: 'eastasia', key: '', voice: 'zh-CN-XiaoxiaoNeural', voice2: '' },
    openai: { base: 'https://api.openai.com/v1', key: '', model: 'tts-1', voice: 'alloy', voice2: '' }
  };

  /* Azure 常用中文音色：晓晓/云希适合白话，云健偏低沉、念史书更稳 */
  const AZURE_VOICES = [
    ['zh-CN-XiaoxiaoNeural', '晓晓 · 女声 · 温润'],
    ['zh-CN-YunxiNeural', '云希 · 男声 · 清朗'],
    ['zh-CN-YunjianNeural', '云健 · 男声 · 低沉'],
    ['zh-CN-YunyeNeural', '云野 · 男声 · 沉稳'],
    ['zh-CN-XiaoyiNeural', '晓伊 · 女声 · 明快'],
    ['zh-CN-YunyangNeural', '云扬 · 男声 · 播报'],
    ['zh-CN-XiaoxuanNeural', '晓萱 · 女声 · 柔和'],
    ['zh-TW-HsiaoChenNeural', '曉臻 · 台湾 · 女声']
  ];
  const OPENAI_VOICES = [
    ['alloy', 'alloy · 中性'], ['echo', 'echo · 男声'], ['fable', 'fable · 叙事'],
    ['onyx', 'onyx · 低沉'], ['nova', 'nova · 女声'], ['shimmer', 'shimmer · 柔和']
  ];

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  /* v223：这一键里可能放着 API key。旧写法读坏就悄悄回默认（null / 数组还会直接抛错），
     写不下也当成功，宿主照说「已切到 Azure · 晓晓」，重启却回到旧配置。
     宿主 app.js 注入 v221/v222 那套「留底 / 锁 / 提示」；这里只负责报与拒写。 */
  const VOICE_LABEL = '音色配置';
  let host = null, pendingBroken = null;
  function setHost(h) {
    host = h || null;
    if (host && pendingBroken != null) {
      const raw = pendingBroken; pendingBroken = null;
      try { host.onBroken(VKEY, VOICE_LABEL, raw, 'voice'); } catch (e) { /* 宿主异常不挡读配置 */ }
    }
  }
  function reportBroken(raw) {
    if (!host) { if (pendingBroken == null) pendingBroken = raw; return; }
    try { host.onBroken(VKEY, VOICE_LABEL, raw, 'voice'); } catch (e) { /* 同上 */ }
  }
  function read() {
    const cfg = clone(DEF);
    let raw;
    try { raw = localStorage.getItem(VKEY); }
    catch (e) { return cfg; } /* 存储整体不可用：走旧路径，不谎报成「内容坏了」 */
    if (raw == null || raw === '') return cfg;
    let val;
    try {
      val = JSON.parse(raw);
      if (!val || typeof val !== 'object' || Array.isArray(val)) throw new Error('shape');
    } catch (e) { reportBroken(raw); return cfg; }
    if (val.provider) cfg.provider = val.provider;
    if (val.azure && typeof val.azure === 'object') Object.assign(cfg.azure, val.azure);
    if (val.openai && typeof val.openai === 'object') Object.assign(cfg.openai, val.openai);
    return cfg;
  }
  function hostLocked() { return !!(host && host.locked && host.locked(VKEY)); }
  function hostLockWarn() { if (host && host.lockWarn) { try { host.lockWarn(); } catch (e) {} } }
  function write(cfg) {
    /* 副本没留成、原文也没下载收好时，写回原键会盖掉唯一一份 */
    if (hostLocked()) { hostLockWarn(); return false; }
    try { localStorage.setItem(VKEY, JSON.stringify(cfg)); return true; } catch (e) { return false; }
  }
  function getConfig() { return read(); }
  /* 返回 { cfg, saved, locked }：调用方必须接住，不能把「没存下」说成「已切到」 */
  function setConfig(patch) {
    const cfg = read();
    if (patch.provider) cfg.provider = patch.provider;
    if (patch.azure) Object.assign(cfg.azure, patch.azure);
    if (patch.openai) Object.assign(cfg.openai, patch.openai);
    const saved = write(cfg);
    return { cfg, saved, locked: hostLocked() };
  }

  /* 真正可用的在线后端：配了 key 且选中的才算 */
  function active() {
    const c = read();
    if (c.provider === 'azure' && c.azure.key && c.azure.region) return c;
    if (c.provider === 'openai' && c.openai.key && c.openai.base) return c;
    return null;
  }
  function activeLabel() {
    const c = active();
    if (!c) return '';
    if (c.provider === 'azure') {
      const hit = AZURE_VOICES.find((v) => v[0] === c.azure.voice);
      return 'Azure · ' + (hit ? hit[1].split(' · ')[0] : c.azure.voice);
    }
    return '在线 · ' + (c.openai.voice || 'alloy');
  }

  function xmlEsc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  }
  /* 语速 0.5~3 映射到 SSML 的百分比 */
  function ratePct(r) {
    const p = Math.round((Number(r) || 1) * 100 - 100);
    return (p >= 0 ? '+' : '') + p + '%';
  }

  async function azureSpeak(text, cfg, rate, signal) {
    const ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>"
      + "<voice name='" + cfg.voice + "'>"
      + "<prosody rate='" + ratePct(rate) + "'>" + xmlEsc(text) + '</prosody>'
      + '</voice></speak>';
    const r = await fetch('https://' + cfg.region + '.tts.speech.microsoft.com/cognitiveservices/v1', {
      method: 'POST',
      signal,
      headers: {
        'Ocp-Apim-Subscription-Key': cfg.key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3'
      },
      body: ssml
    });
    if (!r.ok) {
      const hint = r.status === 401 ? '密钥无效' : r.status === 403 ? '密钥无权限' : r.status === 429 ? '额度或频率超限' : 'HTTP ' + r.status;
      throw new Error('Azure 语音失败：' + hint);
    }
    return r.blob();
  }

  async function openaiSpeak(text, cfg, rate, signal) {
    const base = String(cfg.base || '').replace(/\/+$/, '');
    const r = await fetch(base + '/audio/speech', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.key },
      body: JSON.stringify({
        model: cfg.model || 'tts-1',
        input: text,
        voice: cfg.voice || 'alloy',
        speed: Math.max(0.25, Math.min(4, Number(rate) || 1)),
        response_format: 'mp3'
      })
    });
    if (!r.ok) {
      const hint = r.status === 401 ? '密钥无效' : r.status === 404 ? '接口地址不对（要填到 /v1）' : 'HTTP ' + r.status;
      throw new Error('在线语音失败：' + hint);
    }
    return r.blob();
  }

  /* 一句话 -> 一段音频。没配置就抛错，让上层回退到系统语音。
     opts.voice 可覆盖配置里的音色：分角色朗读靠它给对白换嗓。 */
  async function synth(text, opts) {
    const c = active();
    if (!c) throw new Error('没有配置在线音色');
    const rate = (opts && opts.rate) || 1;
    const signal = opts && opts.signal;
    const want = (opts && opts.voice) || '';
    if (c.provider === 'azure') {
      const cfg = want && want !== c.azure.voice ? Object.assign({}, c.azure, { voice: want }) : c.azure;
      return azureSpeak(text, cfg, rate, signal);
    }
    const cfg = want && want !== c.openai.voice ? Object.assign({}, c.openai, { voice: want }) : c.openai;
    return openaiSpeak(text, cfg, rate, signal);
  }
  /* 给 UI 用：把音色 id 翻成人话，取不到就把 id 原样给回去 */
  function labelOf(provider, id) {
    const list = provider === 'azure' ? AZURE_VOICES : OPENAI_VOICES;
    const hit = list.find((v) => v[0] === id);
    return hit ? hit[1] : (id || '');
  }
  /* 当前服务商的音色对：主音色 + 分角色音色（没配就是空） */
  function voicePair() {
    const c = active();
    if (!c) return null;
    const cfg = c.provider === 'azure' ? c.azure : c.openai;
    return { provider: c.provider, main: cfg.voice || '', dia: cfg.voice2 || '' };
  }

  window.MJ = window.MJ || {};
  window.MJ.voice = { getConfig, setConfig, setHost, active, activeLabel, synth, labelOf, voicePair, AZURE_VOICES, OPENAI_VOICES };
})();
