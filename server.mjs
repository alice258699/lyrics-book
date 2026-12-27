import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = path.join(__dirname, 'public');
const PROJECTS_DIR = path.join(__dirname, 'projects');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const CANDIDATE_OUTPUT_DIR = path.resolve(__dirname, '..', '..', '..', '00絡綺', '2歌回用');
const DEFAULT_OUTPUT_DIR = fsSync.existsSync(CANDIDATE_OUTPUT_DIR)
  ? CANDIDATE_OUTPUT_DIR
  : path.resolve(__dirname, '..');
const FONTS_ROOT = path.resolve(__dirname, '..', '..', '..', '01字體', '開源字體');
const CUSTOM_FONTS = {
  '/fonts/swei-tc.ttf': path.join(FONTS_ROOT, 'swei-gothic-master', 'CJK TC', 'SweiGothicCJKtc-Regular.ttf'),
  '/fonts/swei-jp.ttf': path.join(FONTS_ROOT, 'swei-gothic-master', 'CJK JP', 'SweiGothicCJKjp-Regular.ttf'),
  '/fonts/title-font.ttf': path.join(FONTS_ROOT, 'ThenKhung-main', 'fonts', 'UoqMunThenKhung-1.001.ttf'),
};
const PORT = Number(process.env.PORT || 3456);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
};

const DEFAULT_CONFIG = {
  geminiApiKey: '',
  model: 'gemini-3.5-flash-lite',
  outputBaseDir: '',
};

async function ensureDirs() {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
}

async function readConfig() {
  try {
    const raw = await fs.readFile(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_CONFIG, ...parsed };
    if (merged.model === 'gemini-2.5-flash') merged.model = 'gemini-3.5-flash-lite';
    if (merged.model === 'gemini-2.5-pro') merged.model = 'gemini-3.5-flash';
    return merged;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

async function writeConfig(cfg) {
  const merged = { ...DEFAULT_CONFIG, ...cfg };
  await fs.writeFile(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function getEffectiveOutputDir(cfg) {
  if (cfg.outputBaseDir && fsSync.existsSync(cfg.outputBaseDir)) {
    return cfg.outputBaseDir;
  }
  return DEFAULT_OUTPUT_DIR;
}

function getLanUrls(port) {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    const lower = name.toLowerCase();
    if (
      lower.includes('vethernet') ||
      lower.includes('wsl') ||
      lower.includes('vmware') ||
      lower.includes('virtualbox') ||
      lower.includes('docker') ||
      lower.includes('loopback')
    ) {
      continue;
    }
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

function findBrowserExecutable() {
  const candidates = [];
  if (process.platform === 'win32') {
    const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const local = process.env['LOCALAPPDATA'] || '';
    candidates.push(
      { name: 'Microsoft Edge', path: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Microsoft Edge', path: path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Google Chrome', path: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Google Chrome', path: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Google Chrome', path: path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') }
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      { name: 'Google Chrome', path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
      { name: 'Microsoft Edge', path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
      { name: 'Brave Browser', path: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' },
      { name: 'Chromium', path: '/Applications/Chromium.app/Contents/MacOS/Chromium' }
    );
  } else {
    candidates.push(
      { name: 'Google Chrome', path: '/usr/bin/google-chrome' },
      { name: 'Chromium', path: '/usr/bin/chromium' },
      { name: 'Chromium', path: '/usr/bin/chromium-browser' }
    );
  }
  for (const c of candidates) {
    if (c.path && fsSync.existsSync(c.path)) return c;
  }
  return null;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('請求內容過大');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  return JSON.parse(text);
}

function sanitizeFilename(name) {
  return String(name || '歌詞本')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || '歌詞本';
}

function isUrl(str) {
  return /^https?:\/\//i.test(String(str || '').trim());
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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

async function resolveUrlMetadata(rawUrl) {
  const urlStr = rawUrl.trim();
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();

    // YouTube / YouTube Music oEmbed (strip playlist params like &list=...)
    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      let cleanUrl = urlStr;
      if (host.includes('youtube.com') && parsed.searchParams.has('v')) {
        cleanUrl = `https://www.youtube.com/watch?v=${parsed.searchParams.get('v')}`;
      } else if (host.includes('youtu.be')) {
        cleanUrl = `https://youtu.be${parsed.pathname}`;
      }
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`;
      const resp = await fetchWithTimeout(oembedUrl, {}, 10000);
      if (resp.ok) {
        const data = await resp.json();
        return {
          source: 'YouTube',
          rawTitle: data.title || '',
          cleanTitle: cleanSongTitle(data.title || ''),
          author: data.author_name || '',
          cleanAuthor: cleanAuthorName(data.author_name || ''),
          url: cleanUrl,
        };
      }
    }

    // Spotify oEmbed
    if (host.includes('spotify.com')) {
      const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(urlStr)}`;
      const resp = await fetchWithTimeout(oembedUrl, {}, 10000);
      if (resp.ok) {
        const data = await resp.json();
        return {
          source: 'Spotify',
          rawTitle: data.title || '',
          cleanTitle: cleanSongTitle(data.title || ''),
          author: data.author_name || '',
          cleanAuthor: cleanAuthorName(data.author_name || ''),
          url: urlStr,
        };
      }
    }

    // Generic HTML <title> fallback
    const resp = await fetchWithTimeout(
      urlStr,
      { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LyricsBookStudio/1.0)' } },
      10000
    );
    if (resp.ok) {
      const html = await resp.text();
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const rawTitle = titleMatch
        ? titleMatch[1].replace(/\s+/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim()
        : '';
      return {
        source: host,
        rawTitle,
        cleanTitle: cleanSongTitle(rawTitle),
        author: '',
        cleanAuthor: '',
        url: urlStr,
      };
    }
  } catch (err) {
    console.warn('[URL Metadata] Failed:', err.message);
  }
  return { source: 'URL', rawTitle: '', cleanTitle: '', author: '', cleanAuthor: '', url: urlStr };
}

async function searchLrclibMulti(queries) {
  const seen = new Set();
  const merged = [];
  for (const q of queries) {
    const trimmed = String(q || '').trim();
    if (!trimmed) continue;
    const list = await searchLrclib(trimmed);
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

async function searchLrclib(query) {
  try {
    const url = `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`;
    const resp = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': 'LyricsBookStudio/1.0' } },
      10000
    );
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
        duration: item.duration || 0,
        hasPlainLyrics: Boolean(item.plainLyrics),
      }));
  } catch (err) {
    console.warn('[LRCLIB Search] Failed:', err.message);
    return [];
  }
}

async function getLrclibById(id) {
  if (!id) return null;
  try {
    const resp = await fetchWithTimeout(
      `https://lrclib.net/api/get/${encodeURIComponent(id)}`,
      { headers: { 'User-Agent': 'LyricsBookStudio/1.0' } },
      10000
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    if (data.plainLyrics) return data.plainLyrics;
    if (data.syncedLyrics) {
      return data.syncedLyrics.replace(/^\[\d{2}:\d{2}\.\d{2,3}\]\s*/gm, '');
    }
    return null;
  } catch {
    return null;
  }
}

async function searchItunes(query) {
  const results = [];
  const seen = new Set();
  for (const country of ['TW', 'JP']) {
    try {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&country=${country}&limit=5`;
      const resp = await fetchWithTimeout(url, {}, 8000);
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
            country,
          });
        }
      }
    } catch {}
  }
  return results.slice(0, 8);
}

async function searchNetEase(query) {
  try {
    const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&limit=6`;
    const resp = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com/' } },
      8000
    );
    if (!resp.ok) return [];
    const data = await resp.json();
    return (data?.result?.songs || []).map((s) => ({
      neteaseId: s.id,
      title: s.name || '',
      artist: (s.artists || []).map((a) => a.name).join(' / '),
      album: s.album?.name || '',
    }));
  } catch {
    return [];
  }
}

async function getNetEaseLyrics(id) {
  if (!id) return null;
  try {
    const url = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=1`;
    const resp = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com/' } },
      8000
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const raw = data?.lrc?.lyric || '';
    if (!raw) return null;
    const cleaned = raw
      .replace(/^\[\d{2}:\d{2}(?:\.\d{2,3})?\]\s*/gm, '')
      .replace(/^(?:作[詞词]|作曲|編曲|制作人|混音|監製|出品)\s*[:：].*$/gm, '')
      .trim();
    return cleaned || null;
  } catch {
    return null;
  }
}

async function findLyricsOvh(title, artist) {
  if (!title || !artist) return null;
  try {
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
    const resp = await fetchWithTimeout(url, {}, 8000);
    if (!resp.ok) return null;
    const data = await resp.json();
    return data?.lyrics ? String(data.lyrics).trim() : null;
  } catch {
    return null;
  }
}

async function findLrclibLyrics(title, artist) {
  try {
    const q = `${title} ${artist}`.trim();
    const url = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
    const resp = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': 'LyricsBookStudio/1.0' } },
      10000
    );
    if (!resp.ok) return null;
    const list = await resp.json();
    if (!Array.isArray(list) || list.length === 0) return null;
    const best = list.find((x) => x.plainLyrics) || list[0];
    if (best.plainLyrics) return best.plainLyrics;
    if (best.syncedLyrics) {
      return best.syncedLyrics.replace(/^\[\d{2}:\d{2}\.\d{2,3}\]\s*/gm, '');
    }
    return null;
  } catch {
    return null;
  }
}

function extractJsonFromText(text) {
  if (!text) throw new Error('AI 回傳內容為空');
  let cleaned = text.trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    cleaned = fenced[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(cleaned);
}

async function callGemini({ apiKey, model, systemInstruction, prompt, useSearch = true, temperature = 0.2 }) {
  if (!apiKey) {
    throw new Error('尚未設定 Gemini API Key，請先點擊右上角「設定」填入 API Key。');
  }
  const targetModel = model || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const sendRequest = async (enableSearch) => {
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature },
    };
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }
    if (enableSearch) {
      body.tools = [{ google_search: {} }];
    }
    const resp = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      90000
    );
    const data = await resp.json().catch(() => ({}));
    return { resp, data };
  };

  let { resp, data } = await sendRequest(useSearch);
  if (!resp.ok && useSearch && (resp.status === 429 || resp.status === 400 || resp.status === 403)) {
    // Free-tier keys may have 0 quota for google_search grounding; seamlessly fall back to standard generation
    ({ resp, data } = await sendRequest(false));
  }

  if (!resp.ok) {
    const msg = data?.error?.message || `Gemini API 錯誤 (HTTP ${resp.status})`;
    throw new Error(msg);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('\n').trim();
  if (!text) {
    const reason = data?.candidates?.[0]?.finishReason || 'UNKNOWN';
    throw new Error(`Gemini 未回傳文字內容 (原因: ${reason})`);
  }
  return text;
}

async function handleSearch(body, cfg) {
  const rawQuery = String(body.query || '').trim();
  if (!rawQuery) {
    throw new Error('請輸入歌名或貼上歌曲網址');
  }

  let resolvedFromUrl = null;
  const searchQueries = [];
  if (isUrl(rawQuery)) {
    resolvedFromUrl = await resolveUrlMetadata(rawQuery);
    const ct = resolvedFromUrl.cleanTitle || resolvedFromUrl.rawTitle;
    const ca = resolvedFromUrl.cleanAuthor || resolvedFromUrl.author;
    if (ct && ca) searchQueries.push(`${ct} ${ca}`);
    if (ct) {
      searchQueries.push(ct);
      // Split titles like "Artist - Song" or "Song / Artist"
      const parts = ct.split(/\s*[-–—/|／｜]\s*/).map((p) => p.trim()).filter((p) => p.length >= 2);
      for (const p of parts) searchQueries.push(p);
    }
  } else {
    searchQueries.push(rawQuery);
  }

  const primaryQ = searchQueries[0] || rawQuery;
  const [lrclibResults, itunesResults, neteaseResults] = await Promise.all([
    searchLrclibMulti(searchQueries),
    searchItunes(primaryQ),
    searchNetEase(primaryQ),
  ]);

  // If no Gemini API key, merge LRCLIB + NetEase results
  if (!cfg.geminiApiKey) {
    const merged = [];
    const seen = new Set();
    for (const r of lrclibResults) {
      const k = `${r.title.toLowerCase()}::${r.artist.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push({
          title: r.title,
          artist: r.artist,
          language: detectLanguage(r.title + ' ' + r.artist),
          year: '',
          note: r.album ? `專輯：${r.album}（LRCLIB）` : '來自 LRCLIB',
          lrclibId: r.id,
        });
      }
    }
    for (const n of neteaseResults) {
      const k = `${n.title.toLowerCase()}::${n.artist.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push({
          title: n.title,
          artist: n.artist,
          language: detectLanguage(n.title + ' ' + n.artist),
          year: '',
          note: n.album ? `專輯：${n.album}（網易雲）` : '來自網易雲音樂',
          neteaseId: n.neteaseId,
        });
      }
    }
    return {
      resolvedFromUrl,
      usedAi: false,
      candidates: merged.slice(0, 12),
    };
  }

  const prompt = `使用者正在搜尋一首歌以製作歌回歌詞本。
輸入內容：${rawQuery}
${resolvedFromUrl ? `從網址解析到的資訊：來源=${resolvedFromUrl.source}、標題="${resolvedFromUrl.rawTitle}"、頻道/作者="${resolvedFromUrl.author}"` : ''}
${itunesResults.length > 0 ? `iTunes 官方曲庫參考：\n${itunesResults.slice(0, 6).map((r) => `- ${r.title} / ${r.artist} (${r.year}, ${r.album})`).join('\n')}` : ''}
${lrclibResults.length > 0 ? `LRCLIB 歌詞庫參考：\n${lrclibResults.slice(0, 6).map((r) => `- [lrclibId:${r.id}] ${r.title} / ${r.artist} (${r.album})`).join('\n')}` : ''}
${neteaseResults.length > 0 ? `網易雲音樂參考：\n${neteaseResults.slice(0, 5).map((r) => `- [neteaseId:${r.neteaseId}] ${r.title} / ${r.artist}`).join('\n')}` : ''}

請確認這首歌的資訊：
1. 如果使用者只輸入歌名，而且有多首知名同名或近似歌名的歌曲（例如不同歌手的同名歌、翻唱/不同版本如 Yui final ver.、中/日文同名曲），請列出最多 6 首最可能的候選歌曲，讓使用者挑選！
2. 如果使用者貼的是明確指向單一歌曲的網址，請將該首最準確的歌曲排在第一個（若仍有原唱版本差異也可附帶列出）。
3. title 與 artist 必須完全保留官方原文，絕對不可翻譯（例如不可把 with、meets、feat. 翻成中文）。
4. language 請填 "ja"（日文）、"zh"（中文）、"en"（英文）、"ko"（韓文）或 "mixed"（混合，若含日文歌詞請優先填 "ja"）。
5. note 請用繁體中文簡短說明辨識資訊（例如：動畫《葬送的芙莉蓮》OP、電影主題曲、Vocaloid 初音未來、專輯名等）。
6. 若對應到上面 LRCLIB 或網易雲項目，請填入其數字 id 到 lrclibId / neteaseId，否則填 null。

請「只回傳」合法 JSON，格式如下：
{
  "candidates": [
    {
      "title": "正式歌名",
      "artist": "歌手名稱",
      "language": "ja",
      "year": "2024",
      "note": "簡短辨識說明",
      "lrclibId": null,
      "neteaseId": null
    }
  ]
}`;

  const rawText = await callGemini({
    apiKey: cfg.geminiApiKey,
    model: cfg.model,
    prompt,
    useSearch: true,
    temperature: 0.1,
  });

  const parsed = extractJsonFromText(rawText);
  const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];

  return {
    resolvedFromUrl,
    usedAi: true,
    candidates,
  };
}

function detectLanguage(text) {
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  return 'en';
}

async function handleLyrics(body, cfg) {
  const title = String(body.title || '').trim();
  const artist = String(body.artist || '').trim();
  const language = String(body.language || detectLanguage(title)).trim();
  const note = String(body.note || '').trim();
  const lrclibId = body.lrclibId || null;
  const neteaseId = body.neteaseId || null;

  if (!title) throw new Error('缺少歌名');

  let referenceLyrics = null;
  if (lrclibId) {
    referenceLyrics = await getLrclibById(lrclibId);
  }
  if (!referenceLyrics && neteaseId) {
    referenceLyrics = await getNetEaseLyrics(neteaseId);
  }
  if (!referenceLyrics) {
    referenceLyrics = await findLrclibLyrics(title, artist);
  }
  if (!referenceLyrics && artist) {
    const ne = await searchNetEase(`${title} ${artist}`);
    if (ne[0]?.neteaseId) {
      referenceLyrics = await getNetEaseLyrics(ne[0].neteaseId);
    }
  }
  if (!referenceLyrics && artist) {
    referenceLyrics = await findLyricsOvh(title, artist);
  }

  // Fallback if no Gemini API Key
  if (!cfg.geminiApiKey) {
    if (!referenceLyrics) {
      throw new Error('未設定 Gemini API Key，且免費歌詞庫查無此曲歌詞。請設定 Gemini API Key 或手動貼上歌詞。');
    }
    const stanzas = referenceLyrics
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((block) => block.split('\n').map((l) => l.trim()).filter(Boolean))
      .filter((arr) => arr.length > 0);
    return {
      title,
      artist,
      language,
      stanzas,
      specialReadings: [],
      needsApiKey: true,
      sourceInfo: 'LRCLIB（未設定 Gemini API Key，未啟用 AI 斷行與日文假名標註）',
    };
  }

  const isJapanese = language === 'ja' || language === 'mixed';

  const systemInstruction = `你是專業的歌回歌詞本製作與日文歌詞校對專家。你的任務是提供 100% 準確的完整歌詞、依「唱句與旋律換氣點」做適合單行閱讀的斷行，以及為日文歌詞標註經過查證的正確假名（包含該歌曲自創的当て字讀音）。`;

  const prompt = `請為以下歌曲製作歌回用歌詞本內容：
- 歌名：${title}
- 歌手：${artist || '（未指定）'}
- 語言：${language}
${note ? `- 備註：${note}` : ''}

${referenceLyrics ? `【參考歌詞（來自 LRCLIB，請核對完整性與正確性，修正錯字並依唱句重新斷行）】\n${referenceLyrics}\n` : '請使用 Google 搜尋查詢這首歌的官方完整歌詞。'}

【嚴格規格要求】
1. **完整歌詞**：必須包含整首歌的完整歌詞（包含重複的副歌，不可省略寫成「(重複副歌)」），不可加入 [Verse]、[Chorus]、作詞作曲資訊、中文翻譯或羅馬拼音。
2. **依唱句/旋律斷行**：
   - 每一行盡量不要太長，讓它在 A4 兩直欄中「不會自動折成兩行」。
   - 中文/日文每行建議控制在 18 個字元以內（最長不超過 22 字）；英文每行建議 36 字元以內。
   - 斷行必須落在自然的唱句停頓或換氣點，絕不可把一個詞從中間切斷。
   - 依照歌曲結構將歌詞分成合理的段落（stanzas），每個 stanza 是一個字串陣列。
3. ${
    isJapanese
      ? `**日文漢字假名標註（極度重要！）**：
   - 歌詞中「每一個漢字或漢字詞彙」都必須用 \`{漢字|よみ}\` 語法標註平假名（絕對不可寫成 \`漢字{よみ}\`！若歌曲刻意唸成片假名外來語如 \`{本気|マジ}\` 則用片假名）。
   - 平假名、片假名、英數與標點符號「不要」放進大括號裡，大括號裡只放漢字。例如：\`{永遠|とわ}の{隙間|すきま}でのたうち{回|まわ}ってる\`、\`{貴方|あなた}は{風|かぜ}のように\`、\`{目|め}を{閉|と}じては{夕暮|ゆうぐ}れ\`。
   - **自創讀音（当て字 / 特殊唱法）仔細查證**：請務必透過 Google 搜尋確認這首歌實際演唱時的讀音！例如常見的特殊讀音：\`永遠→とわ\`、\`星/地球→ほし\`、\`宇宙/天空→そら\`、\`運命→さだめ\`、\`未来→あす\`、\`時間→とき\`、\`瞬間→いま\`、\`私→あたし/わたし\`、\`今日→きょう/いま\` 等。
   - 請把這首歌中「非一般字典預設讀音、容易唸錯、或歌曲自創的当て字讀音」全部列在 \`specialReadings\` 陣列中，方便歌手確認！`
      : `**中文歌詞規格**：
   - 請使用標準「繁體中文」，不需要標註注音或假名。
   - \`specialReadings\` 回傳空陣列 \`[]\`。`
  }

請「只回傳」合法 JSON，格式如下：
{
  "title": "${title}",
  "artist": "${artist}",
  "language": "${language}",
  "stanzas": [
    ["第一段第一句", "第一段第二句"],
    ["第二段第一句", "第二段第二句"]
  ],
  "specialReadings": [
    {
      "kanji": "永遠",
      "reading": "とわ",
      "standardReading": "えいえん",
      "note": "本曲副歌實際唱作 とわ"
    }
  ],
  "sourceInfo": "簡述查證來源（例如：官方歌詞 / Uta-Net 查證）"
}`;

  const rawText = await callGemini({
    apiKey: cfg.geminiApiKey,
    model: cfg.model,
    systemInstruction,
    prompt,
    useSearch: true,
    temperature: 0.15,
  });

  const parsed = extractJsonFromText(rawText);
  const stanzas = Array.isArray(parsed.stanzas)
    ? parsed.stanzas
        .map((st) => (Array.isArray(st) ? st.map((l) => String(l).trim()).filter(Boolean) : []))
        .filter((st) => st.length > 0)
    : [];

  if (stanzas.length === 0) {
    throw new Error('未能取得有效歌詞內容，請重試或確認歌名/歌手是否正確。');
  }

  return {
    title: title || parsed.title,
    artist: artist || parsed.artist,
    language: parsed.language || language,
    stanzas,
    specialReadings: Array.isArray(parsed.specialReadings) ? parsed.specialReadings : [],
    sourceInfo: parsed.sourceInfo || 'Gemini + Google 搜尋查證',
  };
}

async function renderHtmlToPdfBuffer(htmlContent) {
  const browser = findBrowserExecutable();
  if (!browser) {
    throw new Error('找不到可用的 Microsoft Edge 或 Google Chrome，請改用瀏覽器的「列印 / 另存 PDF」功能。');
  }

  const tmpId = `lyrics-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpHtml = path.join(os.tmpdir(), `${tmpId}.html`);
  const tmpPdf = path.join(os.tmpdir(), `${tmpId}.pdf`);

  // Rewrite relative /fonts/ paths to localhost so headless Edge/Chrome loads exact custom TTFs
  const preparedHtml = htmlContent.replace(/url\((['"]?)\/fonts\//g, `url($1http://127.0.0.1:${PORT}/fonts/`);

  try {
    await fs.writeFile(tmpHtml, preparedHtml, 'utf8');
    const fileUrl = pathToFileURL(tmpHtml).href;

    const baseArgs = [
      '--disable-gpu',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--no-pdf-header-footer',
      `--print-to-pdf=${tmpPdf}`,
      fileUrl,
    ];

    try {
      await execFileAsync(browser.path, ['--headless=new', ...baseArgs], { timeout: 45000 });
    } catch {
      await execFileAsync(browser.path, ['--headless', ...baseArgs], { timeout: 45000 });
    }

    const pdfBuffer = await fs.readFile(tmpPdf);
    return { pdfBuffer, engine: browser.name };
  } finally {
    await fs.unlink(tmpHtml).catch(() => {});
    await fs.unlink(tmpPdf).catch(() => {});
  }
}

async function listSubfolders(baseDir) {
  try {
    const entries = await fs.readdir(baseDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== path.basename(__dirname))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  } catch {
    return [];
  }
}

async function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const safePath = path.normalize(cleanPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  try {
    const data = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  try {
    // API: System & environment info
    if (req.method === 'GET' && pathname === '/api/info') {
      const cfg = await readConfig();
      const outputBaseDir = getEffectiveOutputDir(cfg);
      const subfolders = await listSubfolders(outputBaseDir);
      const browser = findBrowserExecutable();
      return sendJson(res, 200, {
        port: PORT,
        lanUrls: getLanUrls(PORT),
        outputBaseDir,
        subfolders,
        hasApiKey: Boolean(cfg.geminiApiKey),
        apiKeyMasked: cfg.geminiApiKey
          ? `${cfg.geminiApiKey.slice(0, 6)}...${cfg.geminiApiKey.slice(-4)}`
          : '',
        model: cfg.model || 'gemini-2.5-flash',
        pdfEngine: browser ? browser.name : null,
        platform: process.platform,
      });
    }

    // API: Save config
    if (req.method === 'POST' && pathname === '/api/config') {
      const body = await readJsonBody(req);
      const current = await readConfig();
      const next = { ...current };
      if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim() !== '') {
        next.geminiApiKey = body.geminiApiKey.trim();
      } else if (body.clearApiKey) {
        next.geminiApiKey = '';
      }
      if (typeof body.model === 'string' && body.model.trim()) {
        next.model = body.model.trim();
      }
      if (typeof body.outputBaseDir === 'string') {
        const trimmed = body.outputBaseDir.trim();
        if (trimmed && !fsSync.existsSync(trimmed)) {
          return sendJson(res, 400, { error: `找不到指定資料夾：${trimmed}` });
        }
        next.outputBaseDir = trimmed;
      }
      await writeConfig(next);
      return sendJson(res, 200, { ok: true, hasApiKey: Boolean(next.geminiApiKey) });
    }

    // API: Create subfolder inside 2歌回用
    if (req.method === 'POST' && pathname === '/api/folders') {
      const body = await readJsonBody(req);
      const cfg = await readConfig();
      const baseDir = getEffectiveOutputDir(cfg);
      const folderName = sanitizeFilename(body.name);
      if (!folderName) return sendJson(res, 400, { error: '請輸入資料夾名稱' });
      const target = path.join(baseDir, folderName);
      await fs.mkdir(target, { recursive: true });
      const subfolders = await listSubfolders(baseDir);
      return sendJson(res, 200, { ok: true, folderName, subfolders });
    }

    // API: Search song / resolve URL / disambiguate
    if (req.method === 'POST' && pathname === '/api/search') {
      const body = await readJsonBody(req);
      const cfg = await readConfig();
      const result = await handleSearch(body, cfg);
      return sendJson(res, 200, result);
    }

    // API: Fetch verified lyrics + furigana + vocal-phrase line breaks
    if (req.method === 'POST' && pathname === '/api/lyrics') {
      const body = await readJsonBody(req);
      const cfg = await readConfig();
      const result = await handleLyrics(body, cfg);
      return sendJson(res, 200, result);
    }

    // API: Export PDF (save to iCloud folder and/or download)
    if (req.method === 'POST' && pathname === '/api/export-pdf') {
      const body = await readJsonBody(req);
      const cfg = await readConfig();
      const html = String(body.html || '');
      if (!html) return sendJson(res, 400, { error: '缺少排版 HTML 內容' });

      const filename = sanitizeFilename(body.filename || '歌詞本');
      const subfolder = body.subfolder ? sanitizeFilename(body.subfolder) : '';
      const action = body.action || 'save';

      const { pdfBuffer, engine } = await renderHtmlToPdfBuffer(html);

      if (action === 'download') {
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename + '.pdf')}`,
          'Content-Length': pdfBuffer.length,
        });
        res.end(pdfBuffer);
        return;
      }

      const baseDir = getEffectiveOutputDir(cfg);
      const destDir = subfolder ? path.join(baseDir, subfolder) : baseDir;
      await fs.mkdir(destDir, { recursive: true });
      const destPath = path.join(destDir, `${filename}.pdf`);
      await fs.writeFile(destPath, pdfBuffer);

      return sendJson(res, 200, {
        ok: true,
        savedPath: destPath,
        relativePath: subfolder ? `${subfolder}/${filename}.pdf` : `${filename}.pdf`,
        engine,
        sizeBytes: pdfBuffer.length,
      });
    }

    // API: Songbook projects (list / save / load / delete)
    if (req.method === 'GET' && pathname === '/api/projects') {
      await ensureDirs();
      const files = await fs.readdir(PROJECTS_DIR);
      const projects = [];
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        const full = path.join(PROJECTS_DIR, f);
        try {
          const stat = await fs.stat(full);
          const raw = JSON.parse(await fs.readFile(full, 'utf8'));
          projects.push({
            name: f.replace(/\.json$/, ''),
            songCount: Array.isArray(raw.songs) ? raw.songs.length : 0,
            updatedAt: stat.mtime.toISOString(),
          });
        } catch {}
      }
      projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return sendJson(res, 200, { projects });
    }

    if (req.method === 'GET' && pathname.startsWith('/api/projects/')) {
      const name = sanitizeFilename(decodeURIComponent(pathname.slice('/api/projects/'.length)));
      const full = path.join(PROJECTS_DIR, `${name}.json`);
      const raw = await fs.readFile(full, 'utf8');
      return sendJson(res, 200, JSON.parse(raw));
    }

    if (req.method === 'POST' && pathname === '/api/projects') {
      await ensureDirs();
      const body = await readJsonBody(req);
      const name = sanitizeFilename(body.name || '未命名歌單');
      const full = path.join(PROJECTS_DIR, `${name}.json`);
      await fs.writeFile(
        full,
        JSON.stringify({ name, songs: body.songs || [], savedAt: new Date().toISOString() }, null, 2),
        'utf8'
      );
      return sendJson(res, 200, { ok: true, name });
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/projects/')) {
      const name = sanitizeFilename(decodeURIComponent(pathname.slice('/api/projects/'.length)));
      const full = path.join(PROJECTS_DIR, `${name}.json`);
      await fs.unlink(full);
      return sendJson(res, 200, { ok: true });
    }

    // Custom font serving (directly from iCloudDrive/01字體 without duplication)
    if (req.method === 'GET' && CUSTOM_FONTS[pathname]) {
      const fontPath = CUSTOM_FONTS[pathname];
      if (!fsSync.existsSync(fontPath)) {
        res.writeHead(404);
        res.end('Font not found');
        return;
      }
      const stat = await fs.stat(fontPath);
      res.writeHead(200, {
        'Content-Type': 'font/ttf',
        'Content-Length': stat.size,
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      });
      fsSync.createReadStream(fontPath).pipe(res);
      return;
    }

    // Static assets
    if (req.method === 'GET') {
      return await serveStatic(pathname, res);
    }

    res.writeHead(405);
    res.end('Method Not Allowed');
  } catch (err) {
    console.error('[Server Error]', pathname, err);
    sendJson(res, 500, { error: err?.message || '伺服器發生錯誤' });
  }
});

ensureDirs().then(() => {
  server.listen(PORT, '0.0.0.0', () => {
    const lanUrls = getLanUrls(PORT);
    const browser = findBrowserExecutable();
    console.log('====================================================');
    console.log('  ♪ 歌詞本製作工具 (Lyrics Book Studio) 已啟動！');
    console.log('====================================================');
    console.log(`  本機網址：http://localhost:${PORT}`);
    if (lanUrls.length > 0) {
      console.log(`  iPad / 同 Wi-Fi 連線網址：${lanUrls[0]}`);
    }
    console.log(`  預設輸出資料夾：${DEFAULT_OUTPUT_DIR}`);
    console.log(`  PDF 引擎：${browser ? browser.name : '瀏覽器列印模式'}`);
    console.log('====================================================');
    console.log('  關閉此視窗即可停止工具。');
  });
});
