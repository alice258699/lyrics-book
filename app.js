/* ============================================================
   Lyrics Book Studio — Frontend & Pixel-Accurate A4 Auto-Fit
   ============================================================ */

const DEFAULT_SINGERS = [
  { name: '絡綺', color: '#2e8b57' },
  { name: '合唱', color: '#d85c8a' },
  { name: '夥伴', color: '#c99700' },
];

const state = {
  info: null,
  isCloudMode: false,
  songs: [],
  activeIndex: -1,
  singers: loadSingers(),
  previewAll: false,
  zoom: 'fit',
};

function loadSingers() {
  try {
    const saved = JSON.parse(localStorage.getItem('lbs_singers') || 'null');
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch {}
  return structuredClone(DEFAULT_SINGERS);
}

function saveSingers() {
  localStorage.setItem('lbs_singers', JSON.stringify(state.singers));
}

// DOM Helpers
const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(msg, duration = 3500) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
}

function setLoading(show, text = '處理中...') {
  $('loadingText').textContent = text;
  $('loadingOverlay').classList.toggle('hidden', !show);
}

function openModal(id) {
  $(id).classList.remove('hidden');
}

function closeModal(id) {
  $(id).classList.add('hidden');
}

// ============================================================
// Cloud / GitHub Pages Standalone Adapter (Zero-Backend Mode)
// ============================================================
function getCloudConfig() {
  return {
    geminiApiKey: localStorage.getItem('lbs_api_key') || '',
    model: localStorage.getItem('lbs_model') || 'gemini-3.5-flash-lite',
  };
}

function getCloudProjects() {
  try {
    return JSON.parse(localStorage.getItem('lbs_projects') || '{}');
  } catch {
    return {};
  }
}

function saveCloudProjects(map) {
  localStorage.setItem('lbs_projects', JSON.stringify(map));
}

function cleanAuthorName(author) {
  return String(author || '')
    .replace(/\s*[-–—]\s*Topic$/i, '')
    .replace(/\s*(Official|VEVO|Channel|Music|公式|チャンネル|官方頻道)\s*$/i, '')
    .trim();
}

function cleanSongTitle(title) {
  return String(title || '')
    .replace(/【[^】]*(?:MV|PV|歌詞|Official|Full|歌ってみた|Cover|Audio|Visualizer|HD|4K|字幕)[^】]*】/gi, '')
    .replace(/\[[^\]]*(?:MV|PV|Official|Audio|Visualizer|Lyric|Lyrics|HD|4K|Full|Ver|Live)[^\]]*\]/gi, '')
    .replace(/\([^)]*(?:Official|Music Video|Lyric Video|Visualizer|Audio|HD|4K|Live|MV)[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectLanguage(text) {
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  return 'en';
}

async function cloudResolveUrlMetadata(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim());
    let target = rawUrl.trim();
    if (parsed.hostname.includes('youtube.com') && parsed.searchParams.has('v')) {
      target = `https://www.youtube.com/watch?v=${parsed.searchParams.get('v')}`;
    } else if (parsed.hostname.includes('youtu.be')) {
      target = `https://youtu.be${parsed.pathname}`;
    }
    const resp = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(target)}`);
    if (resp.ok) {
      const data = await resp.json();
      if (data && !data.error && data.title) {
        return {
          source: data.provider_name || 'URL',
          rawTitle: data.title,
          cleanTitle: cleanSongTitle(data.title),
          author: data.author_name || '',
          cleanAuthor: cleanAuthorName(data.author_name || ''),
          url: target,
        };
      }
    }
  } catch {}
  return { source: 'URL', rawTitle: '', cleanTitle: '', author: '', cleanAuthor: '', url: rawUrl.trim() };
}

async function cloudSearchLrclib(query) {
  try {
    const resp = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`);
    if (!resp.ok) return [];
    const list = await resp.json();
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && (item.plainLyrics || item.syncedLyrics))
      .slice(0, 10)
      .map((item) => ({
        id: item.id,
        title: item.trackName || item.name || '',
        artist: item.artistName || '',
        album: item.albumName || '',
      }));
  } catch {
    return [];
  }
}

async function cloudSearchLrclibMulti(queries) {
  const seen = new Set();
  const merged = [];
  for (const q of queries) {
    const t = String(q || '').trim();
    if (!t) continue;
    const list = await cloudSearchLrclib(t);
    for (const item of list) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
    if (merged.length >= 12) break;
  }
  return merged.slice(0, 12);
}

async function cloudGetLrclibById(id) {
  if (!id) return null;
  try {
    const resp = await fetch(`https://lrclib.net/api/get/${encodeURIComponent(id)}`);
    if (!resp.ok) return null;
    const data = await resp.json();
    if (data.plainLyrics) return data.plainLyrics;
    if (data.syncedLyrics) return data.syncedLyrics.replace(/^\[\d{2}:\d{2}\.\d{2,3}\]\s*/gm, '');
    return null;
  } catch {
    return null;
  }
}

async function cloudSearchItunes(query) {
  const results = [];
  const seen = new Set();
  for (const country of ['TW', 'JP']) {
    try {
      const resp = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&country=${country}&limit=5`);
      if (!resp.ok) continue;
      const data = await resp.json();
      for (const item of data.results || []) {
        const key = `${(item.trackName || '').toLowerCase()}::${(item.artistName || '').toLowerCase()}`;
        if (!seen.has(key) && item.trackName) {
          seen.add(key);
          results.push({
            title: item.trackName,
            artist: item.artistName || '',
            album: item.collectionName || '',
            year: item.releaseDate ? item.releaseDate.slice(0, 4) : '',
          });
        }
      }
    } catch {}
  }
  return results.slice(0, 8);
}

async function cloudFindLyricsOvh(title, artist) {
  if (!title || !artist) return null;
  try {
    const resp = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`);
    if (!resp.ok) return null;
    const data = await resp.json();
    return data?.lyrics ? String(data.lyrics).trim() : null;
  } catch {
    return null;
  }
}

async function cloudFindLrclibLyrics(title, artist) {
  try {
    const resp = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`.trim())}`);
    if (!resp.ok) return null;
    const list = await resp.json();
    if (!Array.isArray(list) || list.length === 0) return null;
    const best = list.find((x) => x.plainLyrics) || list[0];
    if (best.plainLyrics) return best.plainLyrics;
    if (best.syncedLyrics) return best.syncedLyrics.replace(/^\[\d{2}:\d{2}\.\d{2,3}\]\s*/gm, '');
    return null;
  } catch {
    return null;
  }
}

function extractJsonFromText(text) {
  let cleaned = String(text || '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) cleaned = fenced[1].trim();
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first !== -1 && last > first) cleaned = cleaned.slice(first, last + 1);
  return JSON.parse(cleaned);
}

async function cloudCallGemini({ apiKey, model, systemInstruction, prompt, useSearch = true, temperature = 0.2 }) {
  if (!apiKey) throw new Error('尚未設定 Gemini API Key，請先點擊右上角「設定」填入 API Key。');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-3.5-flash-lite')}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const sendReq = async (enableSearch) => {
    const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature } };
    if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
    if (enableSearch) body.tools = [{ google_search: {} }];
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await resp.json().catch(() => ({}));
    return { resp, data };
  };
  let { resp, data } = await sendReq(useSearch);
  if (!resp.ok && useSearch && (resp.status === 429 || resp.status === 400 || resp.status === 403)) {
    ({ resp, data } = await sendReq(false));
  }
  if (!resp.ok) throw new Error(data?.error?.message || `Gemini API 錯誤 (HTTP ${resp.status})`);
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n').trim();
  if (!text) throw new Error('Gemini 未回傳文字內容');
  return text;
}

async function cloudHandleApi(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const cfg = getCloudConfig();

  if (url === '/api/config' && method === 'POST') {
    if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()) {
      localStorage.setItem('lbs_api_key', body.geminiApiKey.trim());
    }
    if (typeof body.model === 'string' && body.model.trim()) {
      localStorage.setItem('lbs_model', body.model.trim());
    }
    return { ok: true };
  }

  if (url === '/api/search' && method === 'POST') {
    const rawQuery = String(body.query || '').trim();
    if (!rawQuery) throw new Error('請輸入歌名或貼上歌曲網址');
    let resolvedFromUrl = null;
    const queries = [];
    if (/^https?:\/\//i.test(rawQuery)) {
      resolvedFromUrl = await cloudResolveUrlMetadata(rawQuery);
      const ct = resolvedFromUrl.cleanTitle || resolvedFromUrl.rawTitle;
      const ca = resolvedFromUrl.cleanAuthor || resolvedFromUrl.author;
      if (ct && ca) queries.push(`${ct} ${ca}`);
      if (ct) {
        queries.push(ct);
        ct.split(/\s*[-–—/|／｜]\s*/).map((p) => p.trim()).filter((p) => p.length >= 2).forEach((p) => queries.push(p));
      }
    } else {
      queries.push(rawQuery);
    }
    const primaryQ = queries[0] || rawQuery;
    const [lrclibResults, itunesResults] = await Promise.all([
      cloudSearchLrclibMulti(queries),
      cloudSearchItunes(primaryQ),
    ]);
    if (!cfg.geminiApiKey) {
      return {
        resolvedFromUrl,
        usedAi: false,
        candidates: lrclibResults.map((r) => ({
          title: r.title,
          artist: r.artist,
          language: detectLanguage(r.title + ' ' + r.artist),
          year: '',
          note: r.album ? `專輯：${r.album}` : '來自 LRCLIB',
          lrclibId: r.id,
        })),
      };
    }
    const prompt = `使用者正在搜尋一首歌以製作歌回歌詞本。\n輸入內容：${rawQuery}\n${resolvedFromUrl?.rawTitle ? `網址解析：標題="${resolvedFromUrl.rawTitle}"、作者="${resolvedFromUrl.author}"\n` : ''}${itunesResults.length > 0 ? `iTunes 官方曲庫參考：\n${itunesResults.slice(0, 6).map((r) => `- ${r.title} / ${r.artist} (${r.year}, ${r.album})`).join('\n')}\n` : ''}${lrclibResults.length > 0 ? `LRCLIB 參考候選：\n${lrclibResults.slice(0, 6).map((r) => `- [id:${r.id}] ${r.title} / ${r.artist}`).join('\n')}\n` : ''}請列出最多 6 首最可能的候選歌曲（若有同名曲或不同版本請一併列出），title 與 artist 必須完全保留官方原文，絕對不可翻譯（例如不可把 with、meets、feat. 翻成中文）。language 填 ja/zh/en/ko/mixed，note 用繁體中文簡短說明。若對應上面 LRCLIB 項目請填 lrclibId，否則 null。\n只回傳 JSON：{"candidates":[{"title":"","artist":"","language":"ja","year":"","note":"","lrclibId":null}]}`;
    const raw = await cloudCallGemini({ apiKey: cfg.geminiApiKey, model: cfg.model, prompt, useSearch: true, temperature: 0.1 });
    const parsed = extractJsonFromText(raw);
    return { resolvedFromUrl, usedAi: true, candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [] };
  }

  if (url === '/api/lyrics' && method === 'POST') {
    const { title, artist = '', language = 'ja', note = '', lrclibId = null } = body;
    let ref = lrclibId ? await cloudGetLrclibById(lrclibId) : null;
    if (!ref) ref = await cloudFindLrclibLyrics(title, artist);
    if (!ref && artist) ref = await cloudFindLyricsOvh(title, artist);
    if (!cfg.geminiApiKey) {
      if (!ref) throw new Error('未設定 Gemini API Key，且免費歌詞庫查無此曲歌詞。');
      const stanzas = ref.replace(/\r\n/g, '\n').split(/\n{2,}/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length > 0);
      return { title, artist, language, stanzas, specialReadings: [], needsApiKey: true };
    }
    const isJa = language === 'ja' || language === 'mixed';
    const systemInstruction = '你是專業的歌回歌詞本製作與日文歌詞校對專家。';
    const prompt = `請為歌曲《${title}》（歌手：${artist || '未指定'}，語言：${language}${note ? `，備註：${note}` : ''}）製作歌詞本。\n${ref ? `參考歌詞：\n${ref}\n` : ''}要求：\n1. 提供完整歌詞（不省略副歌、不加翻譯或[Verse]標籤）。\n2. title 與 artist 必須原封不動保留原文，絕對不可翻譯。\n3. 依唱句與旋律自然斷行（中日文每行約 18 字內、英文 36 字內）。\n4. ${isJa ? '日文每個漢字必須用 {漢字|よみ} 格式標註平假名（例如：{誰|だれ}と{会|あ}ってた，絕對不可寫成 誰{だれ}），仔細查證歌曲自創讀音（当て字），並將特殊讀音列在 specialReadings。' : '中文使用繁體中文，specialReadings 為 []。'}\n只回傳 JSON：{"title":"${title}","artist":"${artist}","language":"${language}","stanzas":[[""]],"specialReadings":[{"kanji":"","reading":"","standardReading":"","note":""}],"sourceInfo":""}`;
    const raw = await cloudCallGemini({ apiKey: cfg.geminiApiKey, model: cfg.model, systemInstruction, prompt, useSearch: true, temperature: 0.15 });
    const parsed = extractJsonFromText(raw);
    const stanzas = (parsed.stanzas || []).map((st) => (Array.isArray(st) ? st.map((l) => String(l).trim()).filter(Boolean) : [])).filter((st) => st.length > 0);
    if (stanzas.length === 0) throw new Error('未能取得有效歌詞內容');
    return {
      title: title || parsed.title,
      artist: artist || parsed.artist,
      language: parsed.language || language,
      stanzas,
      specialReadings: Array.isArray(parsed.specialReadings) ? parsed.specialReadings : [],
      sourceInfo: parsed.sourceInfo || 'Gemini 雲端模式',
    };
  }

  if (url === '/api/projects' && method === 'GET') {
    const map = getCloudProjects();
    const projects = Object.values(map).map((p) => ({
      name: p.name,
      songCount: Array.isArray(p.songs) ? p.songs.length : 0,
      updatedAt: p.savedAt || new Date().toISOString(),
    }));
    projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { projects };
  }

  if (url.startsWith('/api/projects/') && method === 'GET') {
    const name = decodeURIComponent(url.slice('/api/projects/'.length));
    const map = getCloudProjects();
    if (!map[name]) throw new Error('找不到專案');
    return map[name];
  }

  if (url === '/api/projects' && method === 'POST') {
    const map = getCloudProjects();
    const name = String(body.name || '未命名歌單').trim();
    map[name] = { name, songs: body.songs || [], savedAt: new Date().toISOString() };
    saveCloudProjects(map);
    return { ok: true, name };
  }

  if (url.startsWith('/api/projects/') && method === 'DELETE') {
    const name = decodeURIComponent(url.slice('/api/projects/'.length));
    const map = getCloudProjects();
    delete map[name];
    saveCloudProjects(map);
    return { ok: true };
  }

  throw new Error('雲端模式不支援此操作');
}

async function apiFetch(url, options = {}) {
  if (state.isCloudMode) {
    return await cloudHandleApi(url, options);
  }
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const ct = resp.headers.get('content-type') || '';
  if (ct.includes('application/pdf')) {
    if (!resp.ok) throw new Error('PDF 產生失敗');
    return resp.blob();
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `請求失敗 (HTTP ${resp.status})`);
  }
  return data;
}

// ============================================================
// Song Data Helpers
// ============================================================
function createSongObj(partial = {}) {
  return {
    id: `song-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: partial.title || '未命名歌曲',
    artist: partial.artist || '',
    language: partial.language || 'ja',
    rawLyrics: partial.rawLyrics || '',
    specialReadings: partial.specialReadings || [],
    sourceInfo: partial.sourceInfo || '',
    titlePosition: partial.titlePosition || 'top-left',
    showLegend: Boolean(partial.showLegend),
    autoFit: partial.autoFit !== false,
    layout: {
      columns: 2,
      fontSize: 11.5,
      lineHeight: 1.95,
      stanzaGap: 0,
      margin: 17,
      colGap: 13,
      ...(partial.layout || {}),
    },
    fitSummary: '',
    fitWarn: false,
  };
}

function stanzasToRawText(stanzas) {
  if (!Array.isArray(stanzas)) return '';
  return stanzas.map((st) => (Array.isArray(st) ? st.join('\n') : '')).join('\n\n');
}

function getActiveSong() {
  if (state.activeIndex < 0 || state.activeIndex >= state.songs.length) return null;
  return state.songs[state.activeIndex];
}

// ============================================================
// Lyrics Parsing (Ruby + Chorus Color Tags)
// ============================================================
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderRubyHtml(text) {
  // Support both {漢字|よみ} and 漢字{よみ} -> <ruby>漢字<rt>よみ</rt></ruby>
  const regex = /\{([^|{}]+)\|([^{}]+)\}|([\u4e00-\u9fff\u3400-\u4dbf々ヶ]+)\{([^{}|]+)\}/g;
  let result = '';
  let lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(text.slice(lastIndex, match.index));
    }
    const base = escapeHtml(match[1] || match[3]);
    const rt = escapeHtml(match[2] || match[4]);
    result += `<ruby>${base}<rt>${rt}</rt></ruby>`;
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    result += escapeHtml(text.slice(lastIndex));
  }
  return result;
}

function parseLyricsStructure(rawText) {
  const singerMap = new Map(state.singers.map((s) => [s.name, s.color]));
  const usedSingers = new Set();
  const blocks = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) =>
      b
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    )
    .filter((b) => b.length > 0);

  const stanzas = blocks.map((lines) =>
    lines.map((line) => {
      let color = null;
      let singer = null;
      let content = line;
      const tagMatch = line.match(/^\[([^\]]+)\]\s*(.*)$/);
      if (tagMatch) {
        const tagName = tagMatch[1].trim();
        if (singerMap.has(tagName)) {
          singer = tagName;
          color = singerMap.get(tagName);
          usedSingers.add(tagName);
          content = tagMatch[2];
        } else if (/^#[0-9a-f]{3,6}$/i.test(tagName)) {
          color = tagName;
          content = tagMatch[2];
        }
      }
      return { content, color, singer };
    })
  );

  return { stanzas, usedSingers: Array.from(usedSingers) };
}

function buildPageHtml(song) {
  const { stanzas, usedSingers } = parseLyricsStructure(song.rawLyrics);
  const L = song.layout;
  const colGap = L.columns >= 4 ? 7 : L.columns === 3 ? 9 : 13;
  const styleVars = [
    `--page-margin:${L.margin}mm`,
    `--col-count:${L.columns}`,
    `--col-gap:${colGap}mm`,
    `--font-size:${L.fontSize}pt`,
    `--line-height:${L.lineHeight}`,
    `--stanza-gap:${L.stanzaGap}pt`,
  ].join(';');

  const titleLabel = song.artist ? `♪${song.title}/${song.artist}` : `♪${song.title}`;

  let topHtml = '';
  if (song.titlePosition === 'top-left') {
    const legendLines =
      song.showLegend && usedSingers.length > 0
        ? `<div class="legend-block">${usedSingers
            .map((name) => {
              const s = state.singers.find((x) => x.name === name);
              const c = s ? s.color : '#333';
              return `<div style="color:${c}">${escapeHtml(name)}</div>`;
            })
            .join('')}</div>`
        : '';
    topHtml = `
      <div class="top-header-block">
        <div class="top-title">♪${escapeHtml(song.title)}${song.artist ? '/' : ''}</div>
        ${song.artist ? `<div class="top-artist">${escapeHtml(song.artist)}</div>` : ''}
        ${legendLines}
      </div>`;
  }

  const bodyHtml = stanzas
    .map(
      (lines) =>
        `<div class="stanza">${lines
          .map((item) => {
            const colorAttr = item.color ? ` style="color:${item.color}"` : '';
            return `<p class="lyric-line"${colorAttr}>${renderRubyHtml(item.content)}</p>`;
          })
          .join('')}</div>`
    )
    .join('');

  let bottomHtml = '';
  if (song.titlePosition === 'bottom-right') {
    const legendInline =
      song.showLegend && usedSingers.length > 0
        ? `<div class="legend-block">${usedSingers
            .map((name) => {
              const s = state.singers.find((x) => x.name === name);
              const c = s ? s.color : '#333';
              return `<span style="color:${c};margin-left:8pt;">● ${escapeHtml(name)}</span>`;
            })
            .join('')}</div>`
        : '';
    bottomHtml = `<div class="bottom-title-block">${escapeHtml(titleLabel)}${legendInline}</div>`;
  }

  return `<div class="a4-page" translate="no" data-lang="${escapeHtml(song.language)}" style="${styleVars}"><div class="page-columns">${topHtml}${bodyHtml}${bottomHtml}</div></div>`;
}

// ============================================================
// Pixel-Accurate 1-Page Auto-Fit Engine
// Priority when shrinking: 段距 > 字體 > 行距 > 更多的直欄
// When sparse: scale UP fontSize, lineHeight, stanzaGap!
// ============================================================
function measureLayout(song, layoutCandidate) {
  const host = $('measureHost');
  const testSong = { ...song, layout: layoutCandidate };
  host.innerHTML = buildPageHtml(testSong);
  const page = host.firstElementChild;
  const cols = page.querySelector('.page-columns');

  // In CSS multi-column (column-fill: auto), spilling onto page 2 creates an extra column (scrollWidth > clientWidth).
  // Allow a small vertical tolerance for <ruby> <rt> overhang so it doesn't falsely warn.
  const overflows = cols.scrollWidth > cols.clientWidth + 4 || cols.scrollHeight > cols.clientHeight + 16;

  // Check if any lyric line wraps into 2+ visual lines
  const lines = cols.querySelectorAll('.lyric-line');
  let wrappedCount = 0;
  // Approximate single-line height in px (1pt = 1.333px)
  const expectedSinglePx = layoutCandidate.fontSize * 1.3333 * layoutCandidate.lineHeight;
  lines.forEach((p) => {
    const h = p.getBoundingClientRect().height;
    if (h > expectedSinglePx * 1.55) {
      wrappedCount++;
    }
  });

  // Estimate column fill ratio (for sparse expansion)
  const lastEl = cols.lastElementChild;
  let fillRatio = 1;
  if (!overflows && lastEl) {
    const colsRect = cols.getBoundingClientRect();
    const lastRect = lastEl.getBoundingClientRect();
    const colWidth = colsRect.width / layoutCandidate.columns;
    const colIndex = Math.min(
      layoutCandidate.columns - 1,
      Math.max(0, Math.floor((lastRect.left - colsRect.left + 4) / colWidth))
    );
    const yRatio = Math.min(1, (lastRect.bottom - colsRect.top) / colsRect.height);
    fillRatio = (colIndex + yRatio) / layoutCandidate.columns;
  }

  return { overflows, wrappedCount, fillRatio };
}

function autoFitSong(song) {
  if (!song || !song.rawLyrics.trim()) return;
  const isJa = song.language === 'ja' || song.language === 'mixed';

  const baseLineHeight = isJa ? 2.05 : 1.9;
  const minLineHeight = isJa ? 1.55 : 1.4;
  const baseStanzaGap = 0;
  const minStanzaGap = 0;
  const baseFont = 12;
  const minFont = 8.5;

  const tryFitForColumns = (columns) => {
    const margin = columns >= 4 ? 12 : columns === 3 ? 14 : 17;
    const startFont = columns >= 4 ? 9.5 : columns === 3 ? 10.5 : baseFont;
    let layout = {
      columns,
      fontSize: startFont,
      lineHeight: baseLineHeight,
      stanzaGap: baseStanzaGap,
      margin,
    };

    let m = measureLayout(song, layout);
    const stepsApplied = [];

    // Case 1: Fits comfortably -> check if sparse (only on 2 columns) and expand!
    if (!m.overflows && columns === 2) {
      // Gently avoid wrapped lines if reducing font slightly fixes wrapping
      if (m.wrappedCount > 0) {
        let best = { ...layout };
        for (let fs = layout.fontSize - 0.5; fs >= 10; fs -= 0.5) {
          const cand = { ...layout, fontSize: fs };
          const cm = measureLayout(song, cand);
          if (!cm.overflows && cm.wrappedCount < m.wrappedCount) {
            best = cand;
            m = cm;
            if (cm.wrappedCount === 0) break;
          }
        }
        layout = best;
      }

      // If sparse (fillRatio < 0.72), scale UP font & lineHeight (keep stanzaGap 0)
      if (m.fillRatio < 0.72) {
        const expandSteps = [
          { fontSize: 12.5, lineHeight: baseLineHeight + 0.1 },
          { fontSize: 13.0, lineHeight: baseLineHeight + 0.2 },
          { fontSize: 13.5, lineHeight: baseLineHeight + 0.25 },
          { fontSize: 14.0, lineHeight: baseLineHeight + 0.3 },
        ];
        for (const step of expandSteps) {
          const cand = { ...layout, ...step };
          const cm = measureLayout(song, cand);
          if (!cm.overflows && cm.wrappedCount <= m.wrappedCount && cm.fillRatio <= 0.94) {
            layout = cand;
            m = cm;
            stepsApplied.push('放大字體與間距');
          } else {
            break;
          }
        }
      }

      return { ok: true, layout, wrappedCount: m.wrappedCount, stepsApplied };
    }

    if (!m.overflows) {
      return { ok: true, layout, wrappedCount: m.wrappedCount, stepsApplied };
    }

    // Case 2: Overflows -> Strictly follow priority: 段距 > 字體 > 行距
    // Priority 1: Shrink stanzaGap (段距)
    for (let gap = baseStanzaGap - 1; gap >= minStanzaGap; gap -= 1) {
      layout = { ...layout, stanzaGap: gap };
      m = measureLayout(song, layout);
      if (!m.overflows) {
        stepsApplied.push('縮減段距');
        return { ok: true, layout, wrappedCount: m.wrappedCount, stepsApplied };
      }
    }
    stepsApplied.push('縮減段距');

    // Priority 2: Shrink fontSize (字體)
    for (let fs = startFont - 0.5; fs >= minFont; fs -= 0.5) {
      layout = { ...layout, fontSize: fs };
      m = measureLayout(song, layout);
      if (!m.overflows) {
        stepsApplied.push('縮減字體');
        return { ok: true, layout, wrappedCount: m.wrappedCount, stepsApplied };
      }
    }
    stepsApplied.push('縮減字體');

    // Priority 3: Shrink lineHeight (行距)
    for (let lh = Number((baseLineHeight - 0.05).toFixed(2)); lh >= minLineHeight; lh = Number((lh - 0.05).toFixed(2))) {
      layout = { ...layout, lineHeight: lh };
      m = measureLayout(song, layout);
      if (!m.overflows) {
        stepsApplied.push('縮減行距');
        return { ok: true, layout, wrappedCount: m.wrappedCount, stepsApplied };
      }
    }

    return { ok: false, layout, wrappedCount: m.wrappedCount, stepsApplied };
  };

  // Try 2 columns -> 3 columns -> 4 columns (Priority 4: 更多的直欄)
  let result = tryFitForColumns(2);
  if (!result.ok) {
    result = tryFitForColumns(3);
    if (result.ok) result.stepsApplied.unshift('增為 3 欄');
  }
  if (!result.ok) {
    result = tryFitForColumns(4);
    if (result.ok) result.stepsApplied.unshift('增為 4 欄');
  }

  song.layout = result.layout;
  const uniqueSteps = Array.from(new Set(result.stepsApplied));
  if (result.ok) {
    const tag = uniqueSteps.length > 0 ? `（${uniqueSteps.join('→')}）` : '';
    song.fitSummary = `✓ 1頁完成｜${result.layout.columns}欄 ${result.layout.fontSize}pt${tag}`;
    song.fitWarn = false;
  } else {
    song.fitSummary = '⚠️ 歌詞超長，建議手動精簡或調整邊距';
    song.fitWarn = true;
  }
}

// ============================================================
// UI Rendering
// ============================================================
function renderSongList() {
  const list = $('songList');
  $('songCountBadge').textContent = `${state.songs.length} 首`;

  if (state.songs.length === 0) {
    list.innerHTML = '<div class="empty-hint">尚未加入歌曲，請在上方搜尋歌名或貼上網址 ♪</div>';
    return;
  }

  list.innerHTML = state.songs
    .map(
      (s, idx) => `
    <div class="song-item ${idx === state.activeIndex ? 'active' : ''}" data-idx="${idx}">
      <div class="song-idx">${idx + 1}</div>
      <div class="song-meta">
        <div class="song-meta-title">${escapeHtml(s.title)}</div>
        <div class="song-meta-sub">${escapeHtml(s.artist || '未填歌手')} · ${s.layout.columns}欄 ${s.layout.fontSize}pt</div>
      </div>
      <div class="song-item-actions">
        <button type="button" class="icon-btn" data-act="up" data-idx="${idx}" title="上移">↑</button>
        <button type="button" class="icon-btn" data-act="down" data-idx="${idx}" title="下移">↓</button>
        <button type="button" class="icon-btn del" data-act="del" data-idx="${idx}" title="移除">✕</button>
      </div>
    </div>`
    )
    .join('');

  // Auto-suggest export filename
  const fnInput = $('exportFilename');
  if (!fnInput.dataset.userEdited) {
    if (state.songs.length === 1) {
      fnInput.value = state.songs[0].title;
    } else if (state.songs.length > 1) {
      const d = new Date();
      const ym = `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
      fnInput.value = `${ym}歌回歌詞本`;
    }
  }
}

function renderSingerChips() {
  const container = $('singerChips');
  const chips = [
    `<button type="button" class="singer-chip" data-singer=""><span class="singer-dot" style="background:#222"></span>一般(清除)</button>`,
    ...state.singers.map(
      (s) =>
        `<button type="button" class="singer-chip" data-singer="${escapeHtml(s.name)}"><span class="singer-dot" style="background:${s.color}"></span>${escapeHtml(s.name)}</button>`
    ),
  ];
  container.innerHTML = chips.join('');
}

function renderEditor() {
  const song = getActiveSong();
  const panel = $('editorPanel');
  if (!song) {
    panel.style.opacity = '0.55';
    panel.style.pointerEvents = 'none';
    $('fitStatusBadge').textContent = '等待歌曲';
    return;
  }
  panel.style.opacity = '1';
  panel.style.pointerEvents = 'auto';

  $('songTitleInput').value = song.title;
  $('songArtistInput').value = song.artist;
  $('songLangSelect').value = song.language;
  $('titlePosSelect').value = song.titlePosition;
  $('showLegendToggle').checked = song.showLegend;
  $('lyricsTextarea').value = song.rawLyrics;
  $('autoFitToggle').checked = song.autoFit;

  syncLayoutControls(song);
  renderSpecialReadings(song);
}

function syncLayoutControls(song) {
  $('colCountSelect').value = String(song.layout.columns);
  $('fontSizeRange').value = String(song.layout.fontSize);
  $('fontSizeVal').textContent = `${song.layout.fontSize}pt`;
  $('lineHeightRange').value = String(song.layout.lineHeight);
  $('lineHeightVal').textContent = String(song.layout.lineHeight);
  $('stanzaGapRange').value = String(song.layout.stanzaGap);
  $('stanzaGapVal').textContent = `${song.layout.stanzaGap}pt`;
  $('marginRange').value = String(song.layout.margin);
  $('marginVal').textContent = `${song.layout.margin}mm`;

  const badge = $('fitStatusBadge');
  badge.textContent = song.fitSummary || `${song.layout.columns}欄 ${song.layout.fontSize}pt`;
  badge.classList.toggle('warn', Boolean(song.fitWarn));
}

function renderSpecialReadings(song) {
  const box = $('specialReadingsBox');
  const list = $('specialReadingsList');
  if (!song.specialReadings || song.specialReadings.length === 0) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  list.innerHTML = song.specialReadings
    .map(
      (sr) => `
    <button type="button" class="sr-pill" data-kanji="${escapeHtml(sr.kanji)}" title="${escapeHtml(sr.note || '')}">
      <strong>${escapeHtml(sr.kanji)}</strong> → ${escapeHtml(sr.reading)}
      ${sr.standardReading ? `<span style="opacity:0.7">(${escapeHtml(sr.standardReading)})</span>` : ''}
    </button>`
    )
    .join('');
}

function renderPreview() {
  const empty = $('previewEmpty');
  const pagesEl = $('previewPages');
  const infoEl = $('previewInfo');

  if (state.songs.length === 0) {
    empty.classList.remove('hidden');
    pagesEl.innerHTML = '';
    infoEl.textContent = 'A4 預覽（210 × 297 mm）';
    return;
  }

  empty.classList.add('hidden');
  const targets = state.previewAll ? state.songs : [getActiveSong()].filter(Boolean);
  pagesEl.innerHTML = targets.map((s) => buildPageHtml(s)).join('');

  if (state.previewAll) {
    infoEl.textContent = `全部預覽：共 ${state.songs.length} 頁（每首歌 1 頁 A4）`;
  } else {
    const s = getActiveSong();
    infoEl.textContent = `第 ${state.activeIndex + 1} / ${state.songs.length} 頁：${s.title}（${s.layout.columns} 欄 · ${s.layout.fontSize}pt）`;
  }

  applyPreviewZoom();
}

function applyPreviewZoom() {
  const pagesEl = $('previewPages');
  const stage = $('previewStage');
  if (!pagesEl.firstElementChild) return;

  if (state.zoom === 'fit') {
    // 210mm ~ 794px at 96dpi
    const availW = stage.clientWidth - 44;
    const availH = stage.clientHeight - 44;
    const scaleW = availW / 794;
    const scaleH = state.previewAll ? 1 : availH / 1123;
    const scale = Math.max(0.38, Math.min(1, scaleW, scaleH));
    pagesEl.style.transform = `scale(${scale.toFixed(3)})`;
  } else {
    pagesEl.style.transform = `scale(${state.zoom})`;
  }
}

function refreshActiveSong({ runAutoFit = false } = {}) {
  const song = getActiveSong();
  if (song && runAutoFit && song.autoFit) {
    autoFitSong(song);
    syncLayoutControls(song);
  }
  renderSongList();
  renderPreview();
}

// ============================================================
// Build Self-Contained Print HTML for Headless Edge/Chrome PDF
// ============================================================
function buildExportDocumentHtml(songsToExport) {
  const pagesHtml = songsToExport.map((s) => buildPageHtml(s)).join('\n');
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8" />
<style>
  @font-face { font-family: "SweiGothicTC"; src: url("/fonts/swei-tc.ttf") format("truetype"); font-weight: 100 900; }
  @font-face { font-family: "SweiGothicJP"; src: url("/fonts/swei-jp.ttf") format("truetype"); font-weight: 100 900; }
  @font-face { font-family: "TitleThenKhung"; src: url("/fonts/title-font.ttf") format("truetype"); font-weight: 100 900; }
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #222222;
    font-family: "SweiGothicTC", "SweiGothicJP", "PingFang TC", "Microsoft JhengHei", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .a4-page {
    width: 210mm;
    height: 297mm;
    padding: var(--page-margin, 17mm);
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    font-weight: 400;
  }
  .a4-page[data-lang="ja"],
  .a4-page[data-lang="mixed"] {
    font-family: "SweiGothicJP", "SweiGothicTC", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif;
  }
  .a4-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .page-columns {
    width: 100%;
    height: 100%;
    column-count: var(--col-count, 2);
    column-gap: var(--col-gap, 13mm);
    column-fill: auto;
    font-size: var(--font-size, 11.5pt);
    line-height: var(--line-height, 1.95);
    letter-spacing: 0.02em;
  }
  .top-header-block { margin-bottom: max(16pt, var(--stanza-gap, 16pt)); break-inside: avoid; }
  .top-title { font-family: "TitleThenKhung", "SweiGothicTC", "SweiGothicJP", serif; font-size: calc(var(--font-size, 11.5pt) * 1.25); font-weight: 400; line-height: 1.4; color: #1f1f1f; }
  .top-artist { font-family: "TitleThenKhung", "SweiGothicTC", "SweiGothicJP", serif; font-size: calc(var(--font-size, 11.5pt) * 1.0); text-align: right; color: #333; line-height: 1.4; }
  .legend-block { margin-top: 4pt; text-align: right; font-size: calc(var(--font-size, 11.5pt) * 0.85); line-height: 1.45; }
  .stanza { margin-bottom: var(--stanza-gap, 14pt); }
  .stanza:last-of-type { margin-bottom: 0; }
  .lyric-line { margin: 0; padding: 0; word-break: keep-all; overflow-wrap: break-word; break-inside: avoid; }
  .lyric-line ruby { ruby-position: over; ruby-align: center; }
  .lyric-line rt { font-size: 0.52em; font-weight: 400; line-height: 1; letter-spacing: 0; }
  .bottom-title-block { font-family: "TitleThenKhung", "SweiGothicTC", "SweiGothicJP", serif; margin-top: max(16pt, calc(var(--stanza-gap, 14pt) * 1.1)); text-align: right; font-size: calc(var(--font-size, 11.5pt) * 1.08); font-weight: 400; color: #222; break-inside: avoid; }
</style>
</head>
<body>
${pagesHtml}
</body>
</html>`;
}

// ============================================================
// Search & Fetch Lyrics Flow
// ============================================================
async function performSearch(query) {
  setLoading(true, '正在搜尋歌曲與比對同名曲目...');
  try {
    const res = await apiFetch('/api/search', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });

    const candidates = res.candidates || [];
    if (candidates.length === 0) {
      showToast('找不到相符的歌曲，可以加上歌手名稱再試一次，或點「＋手動新增」');
      return;
    }

    // If URL resolved to 1 unambiguous song, load directly
    if (res.resolvedFromUrl && candidates.length === 1) {
      await loadCandidateLyrics(candidates[0]);
      return;
    }

    // Always ask user when multiple candidates or text search (handles 重複歌名詢問哪首!)
    $('pickerDesc').textContent = res.resolvedFromUrl
      ? `從網址解析到「${res.resolvedFromUrl.rawTitle || query}」，請確認要製作的版本：`
      : `搜尋「${query}」找到以下歌曲（若有同名曲請選擇正確歌手與版本）：`;

    const langNames = { ja: '日文', zh: '中文', en: '英文', ko: '韓文', mixed: '日/多語' };
    $('candidateList').innerHTML = candidates
      .map(
        (c, i) => `
      <div class="candidate-card" data-cidx="${i}">
        <div>
          <div class="cand-title">${escapeHtml(c.title)}</div>
          <div class="cand-sub">${escapeHtml(c.artist || '未知歌手')}${c.year ? ` · ${escapeHtml(c.year)}` : ''}${c.note ? ` · ${escapeHtml(c.note)}` : ''}</div>
        </div>
        <span class="cand-lang">${langNames[c.language] || c.language || '歌曲'}</span>
      </div>`
      )
      .join('');

    $('candidateList').onclick = async (e) => {
      const card = e.target.closest('.candidate-card');
      if (!card) return;
      const cand = candidates[Number(card.dataset.cidx)];
      closeModal('pickerModal');
      await loadCandidateLyrics(cand);
    };

    openModal('pickerModal');
  } catch (err) {
    showToast(`搜尋失敗：${err.message}`, 5000);
  } finally {
    setLoading(false);
  }
}

async function loadCandidateLyrics(cand, replaceIndex = -1) {
  const isJa = cand.language === 'ja' || cand.language === 'mixed';
  setLoading(
    true,
    isJa
      ? `正在搜尋《${cand.title}》歌詞，並查證日文假名與自創讀音...`
      : `正在搜尋《${cand.title}》歌詞並依唱句斷行...`
  );
  try {
    const res = await apiFetch('/api/lyrics', {
      method: 'POST',
      body: JSON.stringify({
        title: cand.title,
        artist: cand.artist,
        language: cand.language,
        note: cand.note,
        lrclibId: cand.lrclibId || null,
        neteaseId: cand.neteaseId || null,
      }),
    });

    const song = createSongObj({
      title: res.title || cand.title,
      artist: res.artist || cand.artist,
      language: res.language || cand.language,
      rawLyrics: stanzasToRawText(res.stanzas),
      specialReadings: res.specialReadings || [],
      sourceInfo: res.sourceInfo || '',
    });

    autoFitSong(song);

    if (replaceIndex >= 0 && replaceIndex < state.songs.length) {
      state.songs[replaceIndex] = song;
      state.activeIndex = replaceIndex;
    } else {
      state.songs.push(song);
      state.activeIndex = state.songs.length - 1;
    }

    renderSongList();
    renderEditor();
    renderPreview();
    if (res.needsApiKey) {
      showToast(`已載入《${song.title}》，但尚未設定 Gemini API Key，所以不會自動標註日文假名！請先點「設定」填入 Key`, 6500);
    } else {
      showToast(`已載入《${song.title}》！${song.specialReadings.length > 0 ? `偵測到 ${song.specialReadings.length} 個日文特殊讀音，已標示提醒` : ''}`);
    }
  } catch (err) {
    showToast(`取得歌詞失敗：${err.message}`, 5500);
  } finally {
    setLoading(false);
  }
}

// ============================================================
// Export PDF (Save to iCloud 2歌回用 / Download)
// ============================================================
async function exportPdf(action) {
  if (state.songs.length === 0) {
    showToast('請先加入至少一首歌！');
    return;
  }

  // Ensure every song has valid layout
  for (const s of state.songs) {
    if (s.autoFit) autoFitSong(s);
  }

  const filename = $('exportFilename').value.trim() || state.songs[0].title || '歌詞本';
  const subfolder = $('exportSubfolder').value;
  const html = buildExportDocumentHtml(state.songs);

  setLoading(true, action === 'save' ? '正在產生高畫質 PDF 並儲存到歌回資料夾...' : '正在產生 PDF 供下載...');
  try {
    if (action === 'download') {
      const blob = await apiFetch('/api/export-pdf', {
        method: 'POST',
        body: JSON.stringify({ html, filename, subfolder, action: 'download' }),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filename}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast(`已下載 ${filename}.pdf！`);
    } else {
      const res = await apiFetch('/api/export-pdf', {
        method: 'POST',
        body: JSON.stringify({ html, filename, subfolder, action: 'save' }),
      });
      showToast(`✓ 已儲存至「2歌回用/${res.relativePath}」（iCloud 將自動同步至 iPad）`, 5000);
    }
  } catch (err) {
    showToast(`匯出失敗：${err.message}`, 5500);
  } finally {
    setLoading(false);
  }
}

// ============================================================
// Textarea Helpers (Chorus Tagging & Furigana Insertion)
// ============================================================
function applySingerToSelection(singerName) {
  const ta = $('lyricsTextarea');
  const song = getActiveSong();
  if (!song) return;

  const val = ta.value;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;

  // Expand selection to full lines
  const lineStart = val.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = val.indexOf('\n', end);
  if (lineEnd === -1) lineEnd = val.length;

  const selectedBlock = val.slice(lineStart, lineEnd);
  const updatedBlock = selectedBlock
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      const stripped = line.replace(/^\[[^\]]+\]\s*/, '');
      return singerName ? `[${singerName}] ${stripped}` : stripped;
    })
    .join('\n');

  ta.value = val.slice(0, lineStart) + updatedBlock + val.slice(lineEnd);
  song.rawLyrics = ta.value;
  if (singerName) {
    song.showLegend = true;
    $('showLegendToggle').checked = true;
  }
  refreshActiveSong({ runAutoFit: true });
}

function insertRubyHelper() {
  const ta = $('lyricsTextarea');
  const song = getActiveSong();
  if (!song) return;

  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const selected = ta.value.slice(start, end) || '漢字';
  const reading = prompt(`請輸入「${selected}」的假名讀音：`, '');
  if (reading === null) return;

  const snippet = `{${selected}|${reading.trim()}}`;
  ta.value = ta.value.slice(0, start) + snippet + ta.value.slice(end);
  song.rawLyrics = ta.value;
  refreshActiveSong({ runAutoFit: true });
}

// ============================================================
// Projects & Settings & LAN Modal
// ============================================================
async function loadSystemInfo() {
  try {
    const resp = await fetch('/api/info');
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) {
      throw new Error('No local backend');
    }
    const info = await resp.json();
    state.isCloudMode = false;
    state.info = info;

    const status = $('statusPill');
    status.textContent = info.hasApiKey
      ? `AI 查證已就緒 (${info.model})`
      : '尚未設定 Gemini API Key（點右上角設定）';
    $('apiWarningBar').classList.toggle('hidden', Boolean(info.hasApiKey));

    // Populate subfolders
    const sel = $('exportSubfolder');
    const prev = sel.value;
    sel.innerHTML =
      '<option value="">（直接存於 2歌回用）</option>' +
      (info.subfolders || [])
        .map((f) => `<option value="${escapeHtml(f)}">2歌回用 / ${escapeHtml(f)}</option>`)
        .join('');
    if (prev) sel.value = prev;

    // Settings modal info
    $('modelSelect').value = info.model || 'gemini-3.5-flash-lite';
    $('apiKeyStatusText').textContent = info.hasApiKey
      ? `目前已設定 API Key：${info.apiKeyMasked}（如需更換請直接輸入新 Key）`
      : '尚未設定。可於 Google AI Studio (aistudio.google.com) 免費取得 Gemini API Key。';
    $('currentOutputDirText').textContent = `目前實際輸出路徑：${info.outputBaseDir}`;
  } catch {
    // Switch seamlessly to GitHub Pages / Static Cloud Mode
    state.isCloudMode = true;
    const cfg = getCloudConfig();
    const hasKey = Boolean(cfg.geminiApiKey);
    $('statusPill').textContent = hasKey
      ? `雲端網頁版就緒 (${cfg.model})`
      : '雲端網頁版（請先設定 API Key）';
    $('apiWarningBar').classList.toggle('hidden', hasKey);

    $('lanBtn')?.classList.add('hidden');
    $('subfolderRow')?.classList.add('hidden');
    $('savePdfBtn')?.classList.add('hidden');
    $('downloadPdfBtn')?.classList.add('hidden');
    $('outputDirGroup')?.classList.add('hidden');

    const printBtn = $('printPdfBtn');
    if (printBtn) {
      printBtn.classList.remove('btn-ghost');
      printBtn.classList.add('btn-accent');
      printBtn.style.flex = '1 1 100%';
      printBtn.textContent = '📄 另存 PDF（在列印視窗選「另存為 PDF」）';
    }

    $('modelSelect').value = cfg.model;
    $('apiKeyStatusText').textContent = hasKey
      ? `目前已設定 API Key（存於此瀏覽器）：${cfg.geminiApiKey.slice(0, 6)}...${cfg.geminiApiKey.slice(-4)}`
      : '尚未設定。金鑰只會儲存在您自己的瀏覽器中，不會上傳到任何伺服器。';
  }
}

async function openProjectsModal() {
  openModal('projectsModal');
  const list = $('projectList');
  list.innerHTML = '<div class="empty-hint">載入中...</div>';
  try {
    const { projects } = await apiFetch('/api/projects');
    if (!projects || projects.length === 0) {
      list.innerHTML = '<div class="empty-hint">尚無已儲存的歌單專案</div>';
      return;
    }
    list.innerHTML = projects
      .map(
        (p) => `
      <div class="project-item">
        <div>
          <strong>${escapeHtml(p.name)}</strong>
          <div class="cand-sub">${p.songCount} 首歌 · ${new Date(p.updatedAt).toLocaleString('zh-TW')}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn-mini" data-load-proj="${escapeHtml(p.name)}">讀取</button>
          <button type="button" class="btn-mini btn-danger-text" data-del-proj="${escapeHtml(p.name)}">刪除</button>
        </div>
      </div>`
      )
      .join('');
  } catch (err) {
    list.innerHTML = `<div class="empty-hint">讀取失敗：${escapeHtml(err.message)}</div>`;
  }
}

function openLanModal() {
  const urls = state.info?.lanUrls || [];
  const mainUrl = urls[0] || `http://localhost:${state.info?.port || 3456}`;
  $('lanUrlBox').textContent = mainUrl;
  $('qrBox').innerHTML = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=190x190&data=${encodeURIComponent(
    mainUrl
  )}" alt="iPad QR Code" width="190" height="190" onerror="this.parentElement.innerHTML='<span style=font-size:12px;color:#666;padding:12px>請直接於 iPad Safari 輸入下方網址</span>'" />`;
  openModal('lanModal');
}

function renderSingersEditor() {
  const box = $('singersEditorList');
  box.innerHTML = state.singers
    .map(
      (s, i) => `
    <div class="singer-edit-row">
      <input type="color" value="${s.color}" data-sidx="${i}" data-field="color" />
      <input type="text" value="${escapeHtml(s.name)}" data-sidx="${i}" data-field="name" />
      <button type="button" class="icon-btn del" data-sdel="${i}">✕</button>
    </div>`
    )
    .join('');
}

// ============================================================
// Event Bindings
// ============================================================
function bindEvents() {
  // Search
  $('searchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('searchInput').value.trim();
    if (!q) return;
    performSearch(q);
  });

  // Manual add blank song
  $('manualAddBtn').addEventListener('click', () => {
    const song = createSongObj({
      title: '新歌曲',
      artist: '',
      language: 'ja',
      rawLyrics: '',
    });
    state.songs.push(song);
    state.activeIndex = state.songs.length - 1;
    renderSongList();
    renderEditor();
    renderPreview();
    $('songTitleInput').focus();
  });

  // Song list interactions
  $('songList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (btn) {
      e.stopPropagation();
      const idx = Number(btn.dataset.idx);
      const act = btn.dataset.act;
      if (act === 'up' && idx > 0) {
        [state.songs[idx - 1], state.songs[idx]] = [state.songs[idx], state.songs[idx - 1]];
        if (state.activeIndex === idx) state.activeIndex = idx - 1;
      } else if (act === 'down' && idx < state.songs.length - 1) {
        [state.songs[idx + 1], state.songs[idx]] = [state.songs[idx], state.songs[idx + 1]];
        if (state.activeIndex === idx) state.activeIndex = idx + 1;
      } else if (act === 'del') {
        state.songs.splice(idx, 1);
        if (state.activeIndex >= state.songs.length) state.activeIndex = state.songs.length - 1;
      }
      renderSongList();
      renderEditor();
      renderPreview();
      return;
    }
    const item = e.target.closest('.song-item');
    if (item) {
      state.activeIndex = Number(item.dataset.idx);
      renderSongList();
      renderEditor();
      renderPreview();
    }
  });

  $('clearQueueBtn').addEventListener('click', () => {
    if (state.songs.length === 0) return;
    if (!confirm('確定要清空目前歌單清單嗎？')) return;
    state.songs = [];
    state.activeIndex = -1;
    delete $('exportFilename').dataset.userEdited;
    $('exportFilename').value = '';
    renderSongList();
    renderEditor();
    renderPreview();
  });

  $('exportFilename').addEventListener('input', () => {
    $('exportFilename').dataset.userEdited = '1';
  });

  // New subfolder
  $('newFolderBtn').addEventListener('click', async () => {
    const name = prompt('請輸入要在「2歌回用」建立的新資料夾名稱（例如：2612聖誕歌回）：');
    if (!name || !name.trim()) return;
    try {
      const res = await apiFetch('/api/folders', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() }),
      });
      await loadSystemInfo();
      $('exportSubfolder').value = res.folderName;
      showToast(`已建立資料夾：2歌回用/${res.folderName}`);
    } catch (err) {
      showToast(`建立失敗：${err.message}`);
    }
  });

  // Export buttons
  $('savePdfBtn').addEventListener('click', () => exportPdf('save'));
  $('downloadPdfBtn').addEventListener('click', () => exportPdf('download'));
  $('printPdfBtn').addEventListener('click', () => {
    if (state.songs.length === 0) return showToast('請先加入歌曲');
    const prevAll = state.previewAll;
    const prevDocTitle = document.title;
    const exportName = $('exportFilename').value.trim() || state.songs[0].title || '歌詞本';
    document.title = exportName;
    state.previewAll = true;
    renderPreview();
    setTimeout(() => {
      window.print();
      document.title = prevDocTitle;
      state.previewAll = prevAll;
      renderPreview();
    }, 180);
  });

  // Editor inputs
  let editTimer = null;
  const scheduleRefresh = (runAutoFit = true) => {
    clearTimeout(editTimer);
    editTimer = setTimeout(() => refreshActiveSong({ runAutoFit }), 160);
  };

  $('songTitleInput').addEventListener('input', (e) => {
    const s = getActiveSong();
    if (!s) return;
    s.title = e.target.value;
    scheduleRefresh(true);
  });

  $('songArtistInput').addEventListener('input', (e) => {
    const s = getActiveSong();
    if (!s) return;
    s.artist = e.target.value;
    scheduleRefresh(true);
  });

  $('songLangSelect').addEventListener('change', (e) => {
    const s = getActiveSong();
    if (!s) return;
    s.language = e.target.value;
    refreshActiveSong({ runAutoFit: true });
  });

  $('titlePosSelect').addEventListener('change', (e) => {
    const s = getActiveSong();
    if (!s) return;
    s.titlePosition = e.target.value;
    refreshActiveSong({ runAutoFit: true });
  });

  $('showLegendToggle').addEventListener('change', (e) => {
    const s = getActiveSong();
    if (!s) return;
    s.showLegend = e.target.checked;
    refreshActiveSong({ runAutoFit: true });
  });

  $('lyricsTextarea').addEventListener('input', (e) => {
    const s = getActiveSong();
    if (!s) return;
    s.rawLyrics = e.target.value;
    scheduleRefresh(true);
  });

  // Special readings click -> locate in textarea
  $('specialReadingsList').addEventListener('click', (e) => {
    const pill = e.target.closest('.sr-pill');
    if (!pill) return;
    const kanji = pill.dataset.kanji;
    const ta = $('lyricsTextarea');
    const idx = ta.value.indexOf(`{${kanji}|`);
    const pos = idx !== -1 ? idx : ta.value.indexOf(kanji);
    if (pos !== -1) {
      ta.focus();
      ta.setSelectionRange(pos, pos + kanji.length + 2);
      showToast(`已定位到「${kanji}」，可直接修改大括號內的假名`);
    }
  });

  // Chorus singer chips
  $('singerChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.singer-chip');
    if (!chip) return;
    applySingerToSelection(chip.dataset.singer);
  });

  $('insertRubyBtn').addEventListener('click', insertRubyHelper);

  $('refetchAiBtn').addEventListener('click', async () => {
    const s = getActiveSong();
    if (!s) return;
    await loadCandidateLyrics(
      { title: s.title, artist: s.artist, language: s.language },
      state.activeIndex
    );
  });

  // Layout controls
  $('autoFitToggle').addEventListener('change', (e) => {
    const s = getActiveSong();
    if (!s) return;
    s.autoFit = e.target.checked;
    if (s.autoFit) refreshActiveSong({ runAutoFit: true });
  });

  $('autoFitBtn').addEventListener('click', (e) => {
    e.preventDefault();
    const s = getActiveSong();
    if (!s) return;
    s.autoFit = true;
    $('autoFitToggle').checked = true;
    autoFitSong(s);
    syncLayoutControls(s);
    renderSongList();
    renderPreview();
    showToast('已依「段距 > 字體 > 行距 > 直欄數」完成最佳化！');
  });

  const bindManualSlider = (id, key, parseFn) => {
    $(id).addEventListener('input', (e) => {
      const s = getActiveSong();
      if (!s) return;
      s.autoFit = false;
      $('autoFitToggle').checked = false;
      s.layout[key] = parseFn(e.target.value);
      const m = measureLayout(s, s.layout);
      s.fitWarn = m.overflows;
      s.fitSummary = m.overflows
        ? '⚠️ 目前超出 1 頁，請縮小間距/字體或按自動最佳化'
        : `手動排版｜${s.layout.columns}欄 ${s.layout.fontSize}pt`;
      syncLayoutControls(s);
      renderSongList();
      renderPreview();
    });
  };

  bindManualSlider('colCountSelect', 'columns', Number);
  bindManualSlider('fontSizeRange', 'fontSize', Number);
  bindManualSlider('lineHeightRange', 'lineHeight', Number);
  bindManualSlider('stanzaGapRange', 'stanzaGap', Number);
  bindManualSlider('marginRange', 'margin', Number);

  // Preview controls
  $('previewAllToggle').addEventListener('change', (e) => {
    state.previewAll = e.target.checked;
    renderPreview();
  });

  $('zoomSelect').addEventListener('change', (e) => {
    state.zoom = e.target.value;
    applyPreviewZoom();
  });

  window.addEventListener('resize', applyPreviewZoom);

  // Topbar Modals
  $('settingsBtn').addEventListener('click', () => {
    loadSystemInfo();
    openModal('settingsModal');
  });
  $('openSettingsFromBarBtn').addEventListener('click', () => {
    loadSystemInfo();
    openModal('settingsModal');
  });
  $('lanBtn').addEventListener('click', openLanModal);
  $('projectsBtn').addEventListener('click', openProjectsModal);
  $('saveProjectQuickBtn').addEventListener('click', () => {
    $('projectNameInput').value = $('exportFilename').value.trim();
    openProjectsModal();
  });

  $('saveSettingsBtn').addEventListener('click', async () => {
    try {
      await apiFetch('/api/config', {
        method: 'POST',
        body: JSON.stringify({
          geminiApiKey: $('apiKeyInput').value.trim(),
          model: $('modelSelect').value,
          outputBaseDir: $('outputDirInput').value.trim(),
        }),
      });
      $('apiKeyInput').value = '';
      await loadSystemInfo();
      closeModal('settingsModal');
      showToast('✓ 設定已儲存！');
    } catch (err) {
      showToast(`儲存失敗：${err.message}`, 4500);
    }
  });

  // Projects actions
  $('saveProjectBtn').addEventListener('click', async () => {
    const name = $('projectNameInput').value.trim() || $('exportFilename').value.trim() || '未命名歌單';
    try {
      await apiFetch('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name, songs: state.songs }),
      });
      showToast(`✓ 已儲存歌單專案「${name}」`);
      openProjectsModal();
    } catch (err) {
      showToast(`儲存失敗：${err.message}`);
    }
  });

  $('projectList').addEventListener('click', async (e) => {
    const loadBtn = e.target.closest('button[data-load-proj]');
    const delBtn = e.target.closest('button[data-del-proj]');
    if (loadBtn) {
      const name = loadBtn.dataset.loadProj;
      try {
        const data = await apiFetch(`/api/projects/${encodeURIComponent(name)}`);
        state.songs = Array.isArray(data.songs) ? data.songs.map((s) => createSongObj(s)) : [];
        state.activeIndex = state.songs.length > 0 ? 0 : -1;
        $('exportFilename').value = name;
        $('exportFilename').dataset.userEdited = '1';
        renderSongList();
        renderEditor();
        renderPreview();
        closeModal('projectsModal');
        showToast(`已載入歌單「${name}」（${state.songs.length} 首歌）`);
      } catch (err) {
        showToast(`載入失敗：${err.message}`);
      }
    } else if (delBtn) {
      const name = delBtn.dataset.delProj;
      if (!confirm(`確定刪除專案「${name}」？`)) return;
      await apiFetch(`/api/projects/${encodeURIComponent(name)}`, { method: 'DELETE' });
      openProjectsModal();
    }
  });

  // Singers modal
  $('manageSingersBtn').addEventListener('click', () => {
    renderSingersEditor();
    openModal('singersModal');
  });

  $('singersEditorList').addEventListener('input', (e) => {
    const idx = Number(e.target.dataset.sidx);
    const field = e.target.dataset.field;
    if (Number.isNaN(idx) || !field) return;
    state.singers[idx][field] = e.target.value;
    saveSingers();
    renderSingerChips();
    renderPreview();
  });

  $('singersEditorList').addEventListener('click', (e) => {
    const del = e.target.closest('button[data-sdel]');
    if (!del) return;
    state.singers.splice(Number(del.dataset.sdel), 1);
    saveSingers();
    renderSingersEditor();
    renderSingerChips();
    renderPreview();
  });

  $('addSingerBtn').addEventListener('click', () => {
    const name = $('newSingerName').value.trim();
    const color = $('newSingerColor').value;
    if (!name) return;
    state.singers.push({ name, color });
    $('newSingerName').value = '';
    saveSingers();
    renderSingersEditor();
    renderSingerChips();
  });

  // Generic modal close
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close]');
    if (closeBtn) {
      closeModal(closeBtn.dataset.close);
    }
    if (e.target.classList.contains('modal-backdrop')) {
      e.target.classList.add('hidden');
    }
  });
}

// ============================================================
// Init
// ============================================================
async function init() {
  renderSingerChips();
  renderSongList();
  renderEditor();
  renderPreview();
  bindEvents();
  await loadSystemInfo();
}

init();
