/* Kaze — Phase 2 Client Application
 * Zero-build, local-first Japanese MV lyrics player.
 * Includes Phase 1 (YouTube + LRCLIB sync) and Phase 2 (kuromoji.js, furigana, Tier 1 popover, Tier 2 Jisho panel).
 */

(() => {
  'use strict';

  const LRCLIB_BASE = 'https://lrclib.net/api';
  const KUROMOJI_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/build/kuromoji.js';
  const KUROMOJI_DICT_URL = 'https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict/';
  const JISHO_API_BASE = 'https://jisho.org/api/v1/search/words?keyword=';
  const JMDICT_URL = './data/jmdict-common.json';
  const DEMO_PLAYLIST_ID = 'PLRDGrnjIiriM';
  const OFFSET_STEP = 0.5;
  const OFFSET_STORAGE_PREFIX = 'kaze:offset:';
  const FURIGANA_STORAGE_KEY = 'kaze:furigana';
  const REPLAY_STORAGE_KEY = 'kaze:replayLine';
  const CREDITS_OPEN_STORAGE_KEY = 'kaze_credits_open';
  const RECENT_TRACKS_STORAGE_KEY = 'kaze_recent_tracks';
  const RECENT_TRACKS_LIMIT = 10;
  const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const KANJI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF々]/;
  const JAPANESE_RE = /[\u3040-\u30FF\u4E00-\u9FFF\u3400-\u4DBF々]/;
  const YT_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtube-nocookie.com',
    'www.youtube-nocookie.com',
    'youtu.be',
    'www.youtu.be',
  ]);

  const POS_MAP = {
    '名詞': 'Noun',
    '動詞': 'Verb',
    '形容詞': 'Adjective',
    '形容動詞': 'Na-adjective',
    '副詞': 'Adverb',
    '連体詞': 'Pre-noun adj.',
    '接続詞': 'Conjunction',
    '感動詞': 'Interjection',
    '助詞': 'Particle',
    '助動詞': 'Auxiliary verb',
    '接頭詞': 'Prefix',
    '記号': 'Symbol',
    'フィラー': 'Filler',
    'その他': 'Other',
  };

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)');
  let pendingRandomStart = false;
  let randomStartTimer = null;
  let randomPollId = null;
  let loadGeneration = 0;
  let expectedVideoId = null;
  let expectedVideoPollId = null;

  // ---------- Application State ----------
  const state = {
    player: null,
    playerReady: false,
    apiReady: false,
    pendingVideoId: null,
    pendingPlaylistId: null,
    pendingPlaylistIndex: null,
    pendingShuffleDemo: false,
    currentVideoId: null,
    currentPlaylistId: null,
    currentPlaylistIndex: null,
    currentTitle: '',
    currentAuthor: '',
    currentDuration: 0,
    playerState: -1, // YT.PlayerState
    lastKnownTime: 0,

    syncRafId: null,
    pausePollId: null,
    metaPollId: null,
    metaFetchedForVideoId: null,
    lrclibAbort: null,

    // Lyrics model
    mode: 'none', // 'none' | 'synced' | 'static'
    sourceLabel: '',
    lines: [],
    activeIndex: -1,
    syncOffset: 0,
    autoFollow: true,
    isProgrammaticScroll: false,
    programmaticScrollTimer: null,

    // LRCLIB candidates
    candidates: [],
    selectedCandidateId: null,
    lowConfidenceSuggestions: false,

    // Phase 2: Parser & Lookup
    tokenizer: null,
    tokenizerStatus: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
    tokenizerPromise: null,
    showFurigana: true,
    replayLineOnResume: false,

    wasPlayingBeforeLookup: false,
    activeToken: null,
    activeTokenEl: null,
    activeLineIndexForReplay: -1,
    hoverTimer: null,
    popoverCloseTimer: null,
    popoverOpen: false,
    jishoOpen: false,
    jishoCache: new Map(),
    jmdictIndex: null,
    jmdictPromise: null,
    popoverAbort: null,
    jishoAbort: null,
  };

  // ---------- DOM References ----------
  const dom = {
    workspace: document.getElementById('main-content'),
    urlForm: document.getElementById('url-form'),
    urlInput: document.getElementById('youtube-url-input'),
    demoPlaylistBtn: document.getElementById('demo-playlist-btn'),
    urlError: document.getElementById('url-error'),
    fileProtocolBanner: document.getElementById('file-protocol-banner'),

    playerEmpty: document.getElementById('player-empty'),
    trackTitle: document.getElementById('track-title'),
    trackAuthor: document.getElementById('track-author'),
    trackTime: document.getElementById('track-time'),
    playerStateBadge: document.getElementById('player-state-badge'),
    playerError: document.getElementById('player-error'),

    offsetMinusBtn: document.getElementById('offset-minus-btn'),
    offsetResetBtn: document.getElementById('offset-reset-btn'),
    offsetPlusBtn: document.getElementById('offset-plus-btn'),

    searchLrclibBtn: document.getElementById('search-lrclib-btn'),
    lrcFileInput: document.getElementById('lrc-file-input'),
    emptyUploadBtn: document.getElementById('empty-upload-btn'),
    emptyPasteBtn: document.getElementById('empty-paste-btn'),

    lyricsModeBadge: document.getElementById('lyrics-mode-badge'),
    parserStatusBadge: document.getElementById('parser-status-badge'),
    furiganaToggle: document.getElementById('furigana-toggle'),
    replayToggle: document.getElementById('replay-toggle'),
    candidateSelect: document.getElementById('candidate-select'),
    followBtn: document.getElementById('follow-btn'),
    lyricsStatus: document.getElementById('lyrics-status'),
    lyricsScroll: document.getElementById('lyrics-scroll'),
    lyricsEmpty: document.getElementById('lyrics-empty'),
    lyricsSuggestions: document.getElementById('lyrics-suggestions'),
    lyricsSuggestionsList: document.getElementById('lyrics-suggestions-list'),
    suggestionsSearchBtn: document.getElementById('suggestions-search-btn'),
    lyricsList: document.getElementById('lyrics-list'),
    lyricsFooterMeta: document.getElementById('lyrics-footer-meta'),
    lyricsSourceBtn: document.getElementById('lyrics-source-btn'),
    lyricsSourceMenu: document.getElementById('lyrics-source-menu'),
    footerUploadBtn: document.getElementById('footer-upload-btn'),
    footerPasteBtn: document.getElementById('footer-paste-btn'),
    creditsFooter: document.getElementById('credits-footer'),
    recentTracks: document.getElementById('recentTracks'),
    recentTracksList: document.getElementById('recent-tracks-list'),
    recentTracksClearBtn: document.getElementById('recent-tracks-clear-btn'),

    // Tier 1 Popover
    tokenPopover: document.getElementById('token-popover'),
    popoverSurface: document.getElementById('popover-surface'),
    popoverBase: document.getElementById('popover-base'),
    popoverCloseBtn: document.getElementById('popover-close-btn'),
    popoverReading: document.getElementById('popover-reading'),
    popoverPos: document.getElementById('popover-pos'),
    popoverDefinition: document.getElementById('popover-definition'),
    popoverJishoLink: document.getElementById('popover-jisho-link'),

    // Tier 2 Jisho Panel
    jishoPanel: document.getElementById('jisho-panel'),
    jishoBackdrop: document.getElementById('jisho-backdrop'),
    jishoKeywordBadge: document.getElementById('jisho-keyword-badge'),
    jishoCloseBtn: document.getElementById('jisho-close-btn'),
    jishoSearchForm: document.getElementById('jisho-search-form'),
    jishoSearchInput: document.getElementById('jisho-search-input'),
    jishoStatus: document.getElementById('jisho-status'),
    jishoResults: document.getElementById('jisho-results'),
    jishoExternalLink: document.getElementById('jisho-external-link'),

    // Dialogs
    pasteDialog: document.getElementById('paste-dialog'),
    pasteForm: document.getElementById('paste-form'),
    pasteTextarea: document.getElementById('paste-textarea'),
    pasteParseLrc: document.getElementById('paste-parse-lrc'),
    pasteError: document.getElementById('paste-error'),
    pasteCloseBtn: document.getElementById('paste-close-btn'),
    pasteCancelBtn: document.getElementById('paste-cancel-btn'),

    searchDialog: document.getElementById('search-dialog'),
    searchCloseBtn: document.getElementById('search-close-btn'),
    searchDoneBtn: document.getElementById('search-done-btn'),
    manualSearchForm: document.getElementById('manual-search-form'),
    manualQueryInput: document.getElementById('manual-query-input'),
    manualSearchStatus: document.getElementById('manual-search-status'),
    manualSearchResults: document.getElementById('manual-search-results'),
  };

  // ---------- Pure Helpers ----------

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const whole = Math.floor(seconds);
    const mins = Math.floor(whole / 60);
    const secs = whole % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  function formatOffset(offset) {
    const rounded = Math.round(offset * 10) / 10;
    const sign = rounded > 0 ? '+' : '';
    return `${sign}${rounded.toFixed(1)}s`;
  }

  function katakanaToHiragana(str) {
    if (!str) return '';
    return String(str).replace(/[\u30A1-\u30F6]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60)
    );
  }

  function translatePos(posJp) {
    if (!posJp || posJp === '*') return '';
    return POS_MAP[posJp] || posJp;
  }

  function parseYouTubeUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return { error: 'Please paste a YouTube music video URL.' };

    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let parsed;
    try {
      parsed = new URL(withScheme);
    } catch {
      return { error: 'That does not look like a valid URL. Try a youtube.com/watch?v=, youtu.be/, or youtube.com/embed/ link.' };
    }

    const host = parsed.hostname.toLowerCase();
    if (!YT_HOSTS.has(host)) {
      return { error: 'Please enter a YouTube URL (youtube.com/watch?v=..., youtu.be/..., or youtube.com/embed/...).' };
    }

    const rawListId = parsed.searchParams.get('list');
    const listId = rawListId ? rawListId.trim() || null : null;

    const rawIndex = parsed.searchParams.get('index');
    let index = null;
    if (rawIndex !== null && /^\d+$/.test(rawIndex.trim())) {
      const parsedIndex = Number.parseInt(rawIndex.trim(), 10);
      if (Number.isSafeInteger(parsedIndex) && parsedIndex >= 1) {
        index = parsedIndex - 1;
      }
    }

    let videoId = null;
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length >= 1) videoId = segments[0];
    } else if (parsed.pathname === '/watch' || parsed.pathname === '/watch/') {
      videoId = parsed.searchParams.get('v');
    } else if (parsed.pathname.startsWith('/embed/')) {
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length >= 2) videoId = segments[1];
    } else if (parsed.pathname === '/playlist' || parsed.pathname === '/playlist/') {
      if (listId && listId.startsWith('PL')) {
        return { videoId: null, listId, index };
      }
      return { error: 'Unsupported YouTube playlist URL. Use a list=PL... playlist link.' };
    } else {
      return { error: 'Unsupported YouTube link format. Use watch?v=, youtu.be/, embed/, or playlist?list=PL... URLs.' };
    }

    if (!videoId || !YOUTUBE_ID_RE.test(videoId)) {
      return { error: 'Could not find a valid 11-character YouTube video ID in that URL.' };
    }

    return { videoId, listId, index };
  }

  function parseLrc(rawText) {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
    const rawLines = cleaned.split(/\r?\n/);
    const timestampRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const offsetTagRe = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i;
    const metaTagRe = /^\s*\[(ar|ti|al|au|by|length|re|ve|id|la):.*\]\s*$/i;
    const wordTimingRe = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;

    const entries = [];
    let fileOffsetSec = 0;

    for (const rawLine of rawLines) {
      const offsetMatch = rawLine.match(offsetTagRe);
      if (offsetMatch) {
        const ms = Number.parseInt(offsetMatch[1], 10);
        if (Number.isFinite(ms)) fileOffsetSec = ms / 1000;
        continue;
      }
      if (metaTagRe.test(rawLine)) continue;

      const times = [];
      let match;
      timestampRe.lastIndex = 0;
      while ((match = timestampRe.exec(rawLine)) !== null) {
        const minutes = Number.parseInt(match[1], 10);
        const seconds = Number.parseInt(match[2], 10);
        const fracRaw = match[3] || '0';
        const frac = Number.parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
        times.push(minutes * 60 + seconds + frac);
      }

      if (times.length === 0) continue;

      const text = rawLine.replace(timestampRe, '').replace(wordTimingRe, '').trim();
      for (const time of times) {
        entries.push({
          time: Math.max(0, time),
          text: text || '♪',
          isInstrumental: text.length === 0,
        });
      }
    }

    entries.sort((a, b) => a.time - b.time);
    return { lines: entries, offsetSec: fileOffsetSec };
  }

  function parsePlainLyrics(rawText) {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
    const rawLines = cleaned.split(/\r?\n/);
    const result = [];

    for (const line of rawLines) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (result.length > 0 && !result[result.length - 1].isSpacer) {
          result.push({ text: '', isSpacer: true });
        }
        continue;
      }
      result.push({ text: trimmed, isSpacer: false });
    }

    while (result.length > 0 && result[result.length - 1].isSpacer) {
      result.pop();
    }
    return result;
  }

  function extractTitleHints(rawTitle, rawAuthor) {
    const original = String(rawTitle || '').trim();
    let cleaned = original
      .replace(/【[^】]*(?:mv|pv|official|music\s*video|lyric|audio|live|full|ver\.?|公式|主題歌|op|ed|动画|動畫|アニメ|ドラマ|映画)[^】]*】/gi, ' ')
      .replace(/\[[^\]]*(?:mv|pv|official|music\s*video|lyric|audio|live|full|ver\.?|4k|hd|hq|remaster|m\/v|topic)[^\]]*\]/gi, ' ')
      .replace(/\([^)]*(?:official|music\s*video|lyric|audio|m\/v|mv|pv|full\s*ver|short\s*ver|tv\s*size|4k|hd|hq|remaster|feat\.?|ft\.?)[^)]*\)/gi, ' ')
      .replace(/（[^）]*(?:official|music\s*video|lyric|audio|mv|pv|公式|主題歌|full|short)[^）]*）/gi, ' ')
      .replace(/\b(?:official\s+music\s+video|official\s+video|music\s+video|lyric\s+video|full\s+ver\.?|short\s+ver\.?|m\/v|mv)\b/gi, ' ')
      .replace(/\s*[|｜]\s*.*$/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    let artist = '';
    let track = '';

    const jpQuoteMatch = cleaned.match(/^(.+?)\s*[「『]([^」』]+)[」』]/);
    if (jpQuoteMatch) {
      artist = jpQuoteMatch[1].trim();
      track = jpQuoteMatch[2].trim();
    } else {
      const sepMatch = cleaned.match(/^(.+?)\s*(?:[-–—／/])\s*(.+)$/);
      if (sepMatch) {
        artist = sepMatch[1].trim();
        track = sepMatch[2].trim();
      }
    }

    const cleanAuthor = String(rawAuthor || '')
      .replace(/\s*-\s*Topic$/i, '')
      .replace(/\s*(?:Official(?:\s+YouTube)?\s+Channel|YouTube\s+Channel|Official|VEVO)$/i, '')
      .trim();

    if (!artist && cleanAuthor) {
      artist = cleanAuthor;
      track = cleaned.replace(/[「『」』]/g, '').trim();
    }

    const queries = [];
    const pushUnique = (q) => {
      const normalized = q.replace(/\s{2,}/g, ' ').trim();
      if (normalized && !queries.includes(normalized)) queries.push(normalized);
    };

    if (artist && track) {
      pushUnique(`${artist} ${track}`);
      pushUnique(track);
    }
    pushUnique(cleaned.replace(/[「『」』]/g, ' '));
    if (cleaned !== original) pushUnique(original.replace(/[「『」』]/g, ' '));

    return { original, cleaned, artist, track, cleanAuthor, queries };
  }

  const VERSION_QUALIFIER_RE = /\b(?:remix|mix|edit|cover|instrumental|karaoke|off\s*vocal|acoustic|piano|live|english|ver\.?|version)\b/i;

  function normalizeForMatch(text) {
    return String(text || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripParenSegments(text) {
    return String(text || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/（[^）]*）/g, ' ')
      .replace(/【[^】]*】/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function computeMultisetDice(itemsA, itemsB) {
    if (!itemsA.length || !itemsB.length) return 0;
    const counts = new Map();
    for (const item of itemsA) counts.set(item, (counts.get(item) || 0) + 1);
    let overlap = 0;
    for (const item of itemsB) {
      const c = counts.get(item) || 0;
      if (c > 0) {
        overlap += 1;
        counts.set(item, c - 1);
      }
    }
    return (2 * overlap) / (itemsA.length + itemsB.length);
  }

  function getCharBigrams(compact) {
    const bigrams = [];
    for (let i = 0; i < compact.length - 1; i += 1) {
      bigrams.push(compact.slice(i, i + 2));
    }
    return bigrams;
  }

  function computeTextSimilarity(a, b) {
    const na = normalizeForMatch(a);
    const nb = normalizeForMatch(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;

    const sa = na.replace(/\s+/g, '');
    const sb = nb.replace(/\s+/g, '');
    if (sa === sb) return 0.98;

    const tokensA = na.split(' ');
    const tokensB = nb.split(' ');
    const tokenDice = computeMultisetDice(tokensA, tokensB);
    if (tokenDice === 1) return 0.98;

    let bigramDice = 0;
    if (sa.length >= 2 && sb.length >= 2) {
      bigramDice = computeMultisetDice(getCharBigrams(sa), getCharBigrams(sb));
    }

    const hasCjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(sa + sb);
    if (hasCjk || (tokensA.length <= 1 && tokensB.length <= 1)) {
      return Math.max(tokenDice, bigramDice);
    }

    return tokenDice * 0.65 + bigramDice * 0.35;
  }

  function computeTrackSimilarity(hintTrack, candidateTrack) {
    const fullSim = computeTextSimilarity(hintTrack, candidateTrack);
    if (!hintTrack || !candidateTrack) return fullSim;

    const hintHasQualifier = VERSION_QUALIFIER_RE.test(hintTrack);
    const candHasQualifier = VERSION_QUALIFIER_RE.test(candidateTrack);
    if (!candHasQualifier || hintHasQualifier) {
      const coreHint = stripParenSegments(hintTrack);
      const coreCand = stripParenSegments(candidateTrack);
      if (coreHint && coreCand && (coreHint !== hintTrack || coreCand !== candidateTrack)) {
        const coreSim = computeTextSimilarity(coreHint, coreCand);
        return Math.max(fullSim, coreSim * 0.96);
      }
    }
    return fullSim;
  }

  function computeArtistSimilarity(hints, candidateArtist) {
    const normCand = normalizeForMatch(candidateArtist);
    if (!normCand) return 0;

    const sources = [];
    if (hints.artist) sources.push(hints.artist);
    if (hints.cleanAuthor) {
      sources.push(hints.cleanAuthor);
      for (const part of hints.cleanAuthor.split(/\s*[\/／|｜・&]\s*/)) {
        if (part.trim()) sources.push(part.trim());
      }
    }

    let best = 0;
    for (const src of sources) {
      const sim = computeTextSimilarity(src, candidateArtist);
      if (sim > best) best = sim;

      const normSrc = normalizeForMatch(src);
      const paddedSrc = ` ${normSrc} `;
      if (normCand.length >= 3 && paddedSrc.includes(` ${normCand} `)) {
        best = Math.max(best, 0.92);
      }
    }
    return best;
  }

  function evaluateCandidateMatch(candidate, hints, duration) {
    const hasSynced = Boolean(candidate.syncedLyrics && candidate.syncedLyrics.trim());
    const hasPlain = Boolean(candidate.plainLyrics && candidate.plainLyrics.trim());
    const hasArtistHint = Boolean(hints && (hints.artist || hints.cleanAuthor));
    const targetTrack = hints ? (hints.track || hints.cleaned || hints.original) : '';
    const candidateTrack = candidate.trackName || '';
    const candidateArtist = candidate.artistName || '';

    const trackSim = targetTrack ? computeTrackSimilarity(targetTrack, candidateTrack) : 0;
    const artistSim = hasArtistHint ? computeArtistSimilarity(hints, candidateArtist) : 0;

    const durationDiff =
      Number.isFinite(duration) && duration > 0 && Number.isFinite(candidate.duration)
        ? Math.abs(candidate.duration - duration)
        : null;

    let score = 0;
    if (hasSynced) score += 18;
    else if (hasPlain) score += 6;
    else score -= 200;

    score += trackSim * 100;
    score += hasArtistHint ? artistSim * 70 : 25;

    if (durationDiff !== null) {
      if (durationDiff <= 2) score += 30;
      else if (durationDiff <= 5) score += 22;
      else if (durationDiff <= 10) score += 12;
      else if (durationDiff <= 20) score += 4;
      else score -= Math.min(35, Math.floor((durationDiff - 20) / 2));
    }

    const titleMentionsInstrumental = hints
      ? /(?:instrumental|off\s*vocal|カラオケ)/i.test(hints.original || '')
      : false;
    const isUnwantedInstrumental = Boolean(candidate.instrumental && !titleMentionsInstrumental);
    if (isUnwantedInstrumental) score -= 60;

    if (hints) {
      if (hasArtistHint && artistSim < 0.35) score -= 45;
      if (targetTrack && trackSim < 0.45) score -= 60;
    }

    let isConfident = false;
    if ((hasSynced || hasPlain) && !isUnwantedInstrumental && hints) {
      if (hasArtistHint) {
        const strongBoth = trackSim >= 0.72 && artistSim >= 0.6 && (durationDiff === null || durationDiff <= 20);
        const exactTrackAndDuration = trackSim >= 0.9 && durationDiff !== null && durationDiff <= 4;
        isConfident = strongBoth || exactTrackAndDuration;
      } else {
        isConfident = trackSim >= 0.85 && (durationDiff === null || durationDiff <= 10);
      }
    }

    return { score, trackSim, artistSim, durationDiff, isConfident };
  }

  function scoreCandidate(candidate, duration, hints = null) {
    if (hints) return evaluateCandidateMatch(candidate, hints, duration).score;
    let score = 0;
    if (candidate.syncedLyrics && candidate.syncedLyrics.trim()) score += 100;
    else if (candidate.plainLyrics && candidate.plainLyrics.trim()) score += 25;
    else score -= 100;
    if (candidate.instrumental) score -= 60;
    if (Number.isFinite(duration) && duration > 0 && Number.isFinite(candidate.duration)) {
      const diff = Math.abs(candidate.duration - duration);
      if (diff <= 2) score += 50;
      else if (diff <= 5) score += 35;
      else if (diff <= 10) score += 20;
      else if (diff <= 20) score += 5;
      else score -= Math.min(40, Math.floor((diff - 20) / 3));
    }
    return score;
  }

  function binarySearchActiveLine(lines, time) {
    if (!lines.length || time < lines[0].time) return -1;
    let lo = 0;
    let hi = lines.length - 1;
    let result = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].time <= time) {
        result = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return result;
  }

  // ---------- Storage Helpers ----------

  function loadSavedOffset(videoId) {
    if (!videoId) return 0;
    try {
      const raw = localStorage.getItem(OFFSET_STORAGE_PREFIX + videoId);
      if (raw === null) return 0;
      const val = Number.parseFloat(raw);
      return Number.isFinite(val) ? Math.round(val * 10) / 10 : 0;
    } catch {
      return 0;
    }
  }

  function saveOffset(videoId, offset) {
    if (!videoId) return;
    try {
      const rounded = Math.round(offset * 10) / 10;
      if (rounded === 0) localStorage.removeItem(OFFSET_STORAGE_PREFIX + videoId);
      else localStorage.setItem(OFFSET_STORAGE_PREFIX + videoId, String(rounded));
    } catch {
      // Ignore storage errors
    }
  }

  function loadBooleanPref(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      if (val === null) return fallback;
      return val === 'true';
    } catch {
      return fallback;
    }
  }

  function saveBooleanPref(key, value) {
    try {
      localStorage.setItem(key, value ? 'true' : 'false');
    } catch {
      // Ignore
    }
  }

  function loadRecentTracks() {
    try {
      const raw = localStorage.getItem(RECENT_TRACKS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && typeof item.videoId === 'string' && item.videoId && typeof item.title === 'string' && item.title);
    } catch {
      return [];
    }
  }

  function saveRecentTracks(items) {
    try {
      localStorage.setItem(RECENT_TRACKS_STORAGE_KEY, JSON.stringify(items.slice(0, RECENT_TRACKS_LIMIT)));
    } catch {
      // Ignore storage errors
    }
  }

  function formatRelativeTime(timestamp) {
    const now = Date.now();
    const diffMs = Math.max(0, now - (Number(timestamp) || now));
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return 'Yesterday';
    return `${diffDays}d ago`;
  }

  function recordRecentTrack({ videoId, title, artist }) {
    if (!videoId || !title) return;
    const entry = {
      videoId,
      title,
      artist: artist || '',
      playedAt: Date.now(),
    };
    const next = [entry, ...loadRecentTracks().filter((item) => item.videoId !== videoId)].slice(
      0,
      RECENT_TRACKS_LIMIT
    );
    saveRecentTracks(next);
    renderRecentTracks();
  }

  function renderRecentTracks() {
    if (!dom.recentTracks || !dom.recentTracksList) return;
    const tracks = loadRecentTracks();
    dom.recentTracksList.textContent = '';

    if (tracks.length === 0) {
      dom.recentTracks.hidden = true;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of tracks) {
      const li = document.createElement('li');
      li.className = 'recent-track-item';

      const row = document.createElement('div');
      row.className = 'recent-track-row';
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.title = item.artist ? `${item.title} — ${item.artist}` : item.title;

      const thumb = document.createElement('img');
      thumb.className = 'recent-track-thumb';
      thumb.src = `https://i.ytimg.com/vi/${encodeURIComponent(item.videoId)}/default.jpg`;
      thumb.alt = '';
      thumb.loading = 'lazy';
      thumb.decoding = 'async';

      const meta = document.createElement('div');
      meta.className = 'recent-track-meta';

      const titleEl = document.createElement('span');
      titleEl.className = 'recent-track-title';
      titleEl.textContent = item.title;

      const artistEl = document.createElement('span');
      artistEl.className = 'recent-track-artist';
      artistEl.textContent = item.artist || 'YouTube';

      meta.append(titleEl, artistEl);

      const timeEl = document.createElement('span');
      timeEl.className = 'recent-track-time';
      timeEl.textContent = formatRelativeTime(item.playedAt);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'recent-track-remove';
      removeBtn.textContent = '×';
      removeBtn.title = `Remove ${item.title}`;
      removeBtn.setAttribute('aria-label', `Remove ${item.title} from recent tracks`);
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const remaining = loadRecentTracks().filter((entry) => entry.videoId !== item.videoId);
        saveRecentTracks(remaining);
        renderRecentTracks();
      });

      const activate = () => {
        setUrlError('');
        clearRandomStartTimers();
        loadGeneration += 1;
        expectedVideoId = null;
        if (pendingRandomStart) safeUnmutePlayer();
        pendingRandomStart = false;
        state.pendingShuffleDemo = false;
        setPlayerOverlayLoading(false);
        dom.urlInput.value = `https://www.youtube.com/watch?v=${item.videoId}`;
        createOrLoadPlayer(item.videoId, null, null);
      };

      row.addEventListener('click', activate);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          activate();
        }
      });

      row.append(thumb, meta, timeEl, removeBtn);
      li.appendChild(row);
      frag.appendChild(li);
    }

    dom.recentTracksList.appendChild(frag);
    dom.recentTracks.hidden = false;
  }

  // ---------- Phase 2: Morphological Parser (kuromoji.js) ----------

  function updateParserBadge(status, label) {
    state.tokenizerStatus = status;
    if (!dom.parserStatusBadge) return;
    if (status === 'idle' || status === 'ready') {
      dom.parserStatusBadge.hidden = true;
      return;
    }
    dom.parserStatusBadge.hidden = false;
    dom.parserStatusBadge.dataset.parser = status;
    dom.parserStatusBadge.textContent = label;
  }

  function loadKuromojiScript() {
    return new Promise((resolve, reject) => {
      if (window.kuromoji) {
        resolve();
        return;
      }
      const existing = document.querySelector(`script[src="${KUROMOJI_SCRIPT_URL}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('Failed to load kuromoji.js')), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = KUROMOJI_SCRIPT_URL;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Failed to load kuromoji.js'));
      document.head.appendChild(script);
    });
  }

  function ensureTokenizer() {
    if (state.tokenizer) return Promise.resolve(state.tokenizer);
    if (state.tokenizerPromise) return state.tokenizerPromise;

    updateParserBadge('loading', 'Loading parser…');

    state.tokenizerPromise = loadKuromojiScript()
      .then(() => new Promise((resolve, reject) => {
        if (!window.kuromoji) {
          reject(new Error('kuromoji unavailable'));
          return;
        }
        // kuromoji@0.1.2 runs path.join(dicPath, file), which collapses `https://` to `https:/`
        // and causes browsers to resolve dictionary URLs relative to the page origin.
        const origOpen = XMLHttpRequest.prototype.open;
        let restored = false;
        const restoreOpen = () => {
          if (restored) return;
          restored = true;
          XMLHttpRequest.prototype.open = origOpen;
        };
        XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
          const fixedUrl = typeof url === 'string'
            ? url.replace(/^(https?):\/(?!\/)/, '$1://')
            : url;
          return origOpen.call(this, method, fixedUrl, ...rest);
        };
        try {
          window.kuromoji.builder({ dicPath: KUROMOJI_DICT_URL }).build((err, tokenizer) => {
            restoreOpen();
            if (err) {
              reject(err);
              return;
            }
            resolve(tokenizer);
          });
        } catch (err) {
          restoreOpen();
          reject(err);
        }
      }))
      .then((tokenizer) => {
        state.tokenizer = tokenizer;
        updateParserBadge('ready', 'Parser ready');
        if (state.lines.length > 0 && state.mode !== 'none') {
          renderLyrics();
        }
        return tokenizer;
      })
      .catch(() => {
        state.tokenizerPromise = null;
        updateParserBadge('error', 'Parser offline');
        return null;
      });

    return state.tokenizerPromise;
  }

  function tokenizeText(text) {
    if (!state.tokenizer || !text) return null;
    try {
      const rawTokens = state.tokenizer.tokenize(text);
      return rawTokens.map((t) => {
        const surface = t.surface_form || '';
        const readingKata = t.reading && t.reading !== '*' ? t.reading : '';
        const readingHira = katakanaToHiragana(readingKata);
        const basicForm = t.basic_form && t.basic_form !== '*' ? t.basic_form : surface;
        const pos = translatePos(t.pos);
        const hasKanji = KANJI_RE.test(surface);
        const isInteractive = JAPANESE_RE.test(surface) && t.pos !== '記号';
        return {
          surface,
          reading: readingHira,
          base: basicForm,
          pos,
          posJp: t.pos || '',
          hasKanji,
          isInteractive,
        };
      });
    } catch {
      return null;
    }
  }

  function buildTokenizedContent(text, lineIndex) {
    const tokens = tokenizeText(text);
    const frag = document.createDocumentFragment();

    if (!tokens) {
      frag.appendChild(document.createTextNode(text));
      return frag;
    }

    for (const token of tokens) {
      if (!token.isInteractive) {
        frag.appendChild(document.createTextNode(token.surface));
        continue;
      }

      const span = document.createElement('span');
      span.className = 'lyric-token';
      span.tabIndex = 0;
      span.setAttribute('role', 'button');
      span.setAttribute('aria-label', `${token.surface}${token.reading ? ` (${token.reading})` : ''}`);

      if (token.hasKanji && token.reading && token.reading !== token.surface) {
        const ruby = document.createElement('ruby');
        ruby.appendChild(document.createTextNode(token.surface));
        const rt = document.createElement('rt');
        rt.textContent = token.reading;
        if (!state.showFurigana) rt.hidden = true;
        ruby.appendChild(rt);
        span.appendChild(ruby);
      } else {
        span.textContent = token.surface;
      }

      span.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelPopoverClose();
        clearTimeout(state.hoverTimer);
        openTokenPopover(token, span, lineIndex);
      });

      span.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          openTokenPopover(token, span, lineIndex);
        }
      });

      if (canHover.matches) {
        span.addEventListener('pointerenter', () => {
          cancelPopoverClose();
          clearTimeout(state.hoverTimer);
          state.hoverTimer = setTimeout(() => {
            if (!state.jishoOpen) {
              openTokenPopover(token, span, lineIndex);
            }
          }, 280);
        });
        span.addEventListener('pointerleave', () => {
          clearTimeout(state.hoverTimer);
          if (state.popoverOpen && state.activeTokenEl === span) {
            schedulePopoverClose();
          }
        });
      }

      frag.appendChild(span);
    }

    return frag;
  }

  function applyFuriganaVisibility() {
    if (dom.lyricsList) {
      dom.lyricsList.dataset.furigana = state.showFurigana ? 'on' : 'off';
      dom.lyricsList.querySelectorAll('rt').forEach((rt) => {
        rt.hidden = !state.showFurigana;
      });
    }
  }

  // ---------- Phase 2: Playback Pause/Resume Coupling ----------

  function pauseForLookup(lineIndex) {
    if (!state.popoverOpen && !state.jishoOpen) {
      state.wasPlayingBeforeLookup = state.playerState === 1;
      state.activeLineIndexForReplay =
        Number.isInteger(lineIndex) && lineIndex >= 0 ? lineIndex : state.activeIndex;
    }
    if (state.player && state.playerReady && state.playerState === 1) {
      try {
        state.player.pauseVideo();
      } catch {
        // Ignore
      }
    }
  }

  function resumeAfterLookup() {
    if (state.popoverOpen || state.jishoOpen) return;
    const shouldResume = state.wasPlayingBeforeLookup;
    const lineIndex = state.activeLineIndexForReplay;
    state.wasPlayingBeforeLookup = false;
    state.activeLineIndexForReplay = -1;

    if (!shouldResume || !state.player || !state.playerReady) return;

    try {
      if (state.replayLineOnResume && state.mode === 'synced' && lineIndex >= 0 && state.lines[lineIndex]) {
        const target = Math.max(0, state.lines[lineIndex].time - state.syncOffset);
        state.player.seekTo(target, true);
      }
      state.player.playVideo();
    } catch {
      // Ignore
    }
  }

  // ---------- Phase 2: Jisho API with CORS Proxy Fallback ----------
  function loadJmdict() {
    if (state.jmdictIndex) return Promise.resolve(state.jmdictIndex);
    if (state.jmdictPromise) return state.jmdictPromise;

    state.jmdictPromise = fetch(JMDICT_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${JMDICT_URL}`);
        return res.json();
      })
      .then((data) => {
        const index = new Map();
        const addKey = (key, entry) => {
          if (!key) return;
          let list = index.get(key);
          if (!list) {
            list = [];
            index.set(key, list);
          }
          if (!list.includes(entry)) list.push(entry);
        };

        const words = Array.isArray(data && data.words) ? data.words : [];
        for (const w of words) {
          const kanjiList = Array.isArray(w.kanji) ? w.kanji : [];
          const kanaList = Array.isArray(w.kana) ? w.kana : [];
          const primaryKanji = kanjiList.find((k) => k.common) || kanjiList[0];
          const primaryKana = kanaList.find((k) => k.common) || kanaList[0];

          const normalized = {
            slug: w.id || '',
            is_common:
              kanjiList.some((k) => k.common) || kanaList.some((k) => k.common),
            jlpt: [],
            japanese: [
              {
                word: primaryKanji ? primaryKanji.text : '',
                reading: primaryKana ? primaryKana.text : '',
              },
            ],
            senses: (Array.isArray(w.sense) ? w.sense : []).map((s) => ({
              parts_of_speech: Array.isArray(s.partOfSpeech) ? s.partOfSpeech : [],
              english_definitions: (Array.isArray(s.gloss) ? s.gloss : [])
                .filter((g) => !g.lang || g.lang === 'eng')
                .map((g) => g.text),
            })),
          };

          for (const k of kanjiList) addKey(k.text, normalized);
          for (const k of kanaList) addKey(k.text, normalized);
        }

        state.jmdictIndex = index;
        return index;
      })
      .catch((err) => {
        state.jmdictPromise = null;
        throw err;
      });

    return state.jmdictPromise;
  }

  async function queryJishoApi(keyword, signal) {
    const key = String(keyword || '').trim();
    if (!key) return [];
    if (state.jishoCache.has(key)) return state.jishoCache.get(key);

    // 1. Try local JMdict first (instant, offline, zero-cost)
    try {
      const index = await loadJmdict();
      const localHits = index.get(key) || [];
      if (localHits.length > 0) {
        state.jishoCache.set(key, localHits);
        return localHits;
      }
    } catch {
      // Dictionary file missing or failed to load — fall through to /api/jisho
    }

    // 2. If running locally via server.py, query live Jisho
    const res = await fetch(`/api/jisho?keyword=${encodeURIComponent(key)}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error('NO_LOCAL_PROXY');
    }
    const payload = await res.json();
    const items = Array.isArray(payload && payload.data) ? payload.data : [];
    state.jishoCache.set(key, items);
    return items;
  }


  // ---------- Phase 2: Tier 1 Inline Popover ----------

  function positionPopover(anchorEl) {
    const pop = dom.tokenPopover;
    if (!pop || !anchorEl) return;

    const anchorRect = anchorEl.getBoundingClientRect();
    const rowEl = anchorEl.closest('.lyric-line') || anchorEl.closest('ruby') || anchorEl;
    const rowRect = rowEl.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const pad = 12;
    const clearance = 18;

    let visualTop = Math.min(anchorRect.top, rowRect.top);
    let visualBottom = Math.max(anchorRect.bottom, rowRect.bottom);
    const rtEls = rowEl.querySelectorAll('rt');
    for (const rt of rtEls) {
      const rtRect = rt.getBoundingClientRect();
      if (rtRect.height > 0 || rtRect.width > 0) {
        visualTop = Math.min(visualTop, rtRect.top);
        visualBottom = Math.max(visualBottom, rtRect.bottom);
      }
    }

    const spaceAbove = visualTop - pad;
    const spaceBelow = window.innerHeight - visualBottom - pad;
    let top = visualTop - popRect.height - clearance;
    if (top < pad && spaceBelow >= spaceAbove) {
      top = visualBottom + clearance;
    }
    let left = anchorRect.left + anchorRect.width / 2 - popRect.width / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - popRect.width - pad));
    top = Math.max(pad, Math.min(top, window.innerHeight - popRect.height - pad));

    pop.style.top = `${Math.round(top)}px`;
    pop.style.left = `${Math.round(left)}px`;
  }

  function clearActiveTokenHighlight() {
    if (state.activeTokenEl) {
      state.activeTokenEl.classList.remove('is-selected');
      state.activeTokenEl = null;
    }
  }

  function cancelPopoverClose() {
    if (state.popoverCloseTimer !== null) {
      clearTimeout(state.popoverCloseTimer);
      state.popoverCloseTimer = null;
    }
  }

  function schedulePopoverClose() {
    cancelPopoverClose();
    state.popoverCloseTimer = setTimeout(() => {
      state.popoverCloseTimer = null;
      closeTokenPopover();
    }, 220);
  }

  async function openTokenPopover(token, anchorEl, lineIndex) {
    if (!dom.tokenPopover) return;
    cancelPopoverClose();
    clearActiveTokenHighlight();

    pauseForLookup(lineIndex);
    state.activeToken = token;
    state.activeTokenEl = anchorEl;
    state.popoverOpen = true;
    anchorEl.classList.add('is-selected');

    dom.popoverSurface.textContent = token.surface;
    if (token.base && token.base !== token.surface) {
      dom.popoverBase.textContent = `dict: ${token.base}`;
      dom.popoverBase.hidden = false;
    } else {
      dom.popoverBase.textContent = '';
      dom.popoverBase.hidden = true;
    }

    dom.popoverReading.textContent = token.reading || '';
    dom.popoverPos.textContent = token.pos || '';
    let altFormNote = dom.tokenPopover.querySelector('.popover-alt-form');
    if (!altFormNote) {
      altFormNote = document.createElement('p');
      altFormNote.className = 'popover-alt-form';
      altFormNote.hidden = true;
      const metaRow = dom.tokenPopover.querySelector('.popover-meta');
      if (metaRow) {
        metaRow.insertAdjacentElement('afterend', altFormNote);
      } else {
        dom.popoverDefinition.before(altFormNote);
      }
    }
    altFormNote.textContent = '';
    altFormNote.hidden = true;
    dom.popoverDefinition.textContent = 'Looking up meaning…';

    const lookupWord = token.base || token.surface;
    if (dom.popoverJishoLink) {
      dom.popoverJishoLink.href = `https://jisho.org/search/${encodeURIComponent(lookupWord)}`;
    }

    dom.tokenPopover.hidden = false;
    positionPopover(anchorEl);

    if (state.popoverAbort) state.popoverAbort.abort();
    const controller = new AbortController();
    state.popoverAbort = controller;

    try {
      const results = await queryJishoApi(lookupWord, controller.signal);
      if (controller.signal.aborted || !state.popoverOpen) return;

      const primaryKanji =
        results.length > 0 && Array.isArray(results[0].japanese) && results[0].japanese[0]
          ? results[0].japanese[0].word
          : '';
      if (
        primaryKanji &&
        KANJI_RE.test(lookupWord) &&
        KANJI_RE.test(primaryKanji) &&
        lookupWord !== primaryKanji
      ) {
        altFormNote.textContent = `Common form: ${primaryKanji} (in lyrics: ${lookupWord})`;
        altFormNote.hidden = false;
      }

      if (results.length > 0 && Array.isArray(results[0].senses) && results[0].senses.length > 0) {
        const defs = results[0].senses
          .slice(0, 2)
          .map((s) => (Array.isArray(s.english_definitions) ? s.english_definitions.slice(0, 4).join(', ') : ''))
          .filter(Boolean)
          .join('; ');
        dom.popoverDefinition.textContent = defs || 'No concise definition found — check jisho.org ↗ for details.';
      } else {
        dom.popoverDefinition.textContent = 'No quick match found — check jisho.org ↗.';
      }
      positionPopover(anchorEl);
    } catch (err) {
      if (err.name === 'AbortError' || expectedGen !== loadGeneration) return;
      dom.popoverDefinition.textContent = 'Offline or Jisho proxy unavailable. Reading & part of speech are shown above.';
      positionPopover(anchorEl);
    }
  }

  function closeTokenPopover(options = {}) {
    cancelPopoverClose();
    if (!state.popoverOpen) return;
    if (state.popoverAbort) {
      state.popoverAbort.abort();
      state.popoverAbort = null;
    }
    state.popoverOpen = false;
    dom.tokenPopover.hidden = true;
    clearActiveTokenHighlight();
    if (!options.keepPaused) {
      resumeAfterLookup();
    }
  }

  // ---------- Phase 2: Tier 2 Jisho Split-Screen Panel ----------

  function setJishoStatus(message, tone = 'info') {
    if (!message) {
      dom.jishoStatus.textContent = '';
      dom.jishoStatus.hidden = true;
      dom.jishoStatus.removeAttribute('data-tone');
      return;
    }
    dom.jishoStatus.textContent = message;
    dom.jishoStatus.dataset.tone = tone;
    dom.jishoStatus.hidden = false;
  }

  function renderJishoCards(items) {
    dom.jishoResults.textContent = '';
    if (!items.length) return;

    const frag = document.createDocumentFragment();
    for (const entry of items.slice(0, 12)) {
      const card = document.createElement('article');
      card.className = 'jisho-card';

      const primary = (entry.japanese && entry.japanese[0]) || {};
      const head = document.createElement('div');
      head.className = 'jisho-card-head';

      const word = document.createElement('span');
      word.className = 'jisho-word';
      word.lang = 'ja';
      word.textContent = primary.word || primary.reading || entry.slug || '';
      head.appendChild(word);

      if (primary.reading && primary.word && primary.reading !== primary.word) {
        const reading = document.createElement('span');
        reading.className = 'jisho-reading';
        reading.lang = 'ja';
        reading.textContent = primary.reading;
        head.appendChild(reading);
      }

      const badges = document.createElement('div');
      badges.className = 'jisho-badges';
      if (entry.is_common) {
        const b = document.createElement('span');
        b.className = 'jisho-badge jisho-badge-common';
        b.textContent = 'Common';
        badges.appendChild(b);
      }
      if (Array.isArray(entry.jlpt)) {
        for (const lvl of entry.jlpt) {
          const b = document.createElement('span');
          b.className = 'jisho-badge jisho-badge-jlpt';
          b.textContent = lvl.replace('jlpt-', 'JLPT ').toUpperCase();
          badges.appendChild(b);
        }
      }
      if (badges.children.length > 0) head.appendChild(badges);
      card.appendChild(head);

      const sensesList = document.createElement('ol');
      sensesList.className = 'jisho-senses';
      for (const sense of (entry.senses || []).slice(0, 4)) {
        const li = document.createElement('li');
        if (Array.isArray(sense.parts_of_speech) && sense.parts_of_speech.length > 0) {
          const pos = document.createElement('span');
          pos.className = 'jisho-sense-pos';
          pos.textContent = sense.parts_of_speech.join(', ');
          li.appendChild(pos);
        }
        const def = document.createElement('span');
        def.className = 'jisho-sense-def';
        def.textContent = (sense.english_definitions || []).join('; ');
        li.appendChild(def);
        sensesList.appendChild(li);
      }
      card.appendChild(sensesList);
      frag.appendChild(card);
    }

    dom.jishoResults.appendChild(frag);
  }

  async function runJishoSearch(keyword) {
    const query = String(keyword || '').trim();
    if (!query || !dom.jishoPanel) return;

    if (state.jishoAbort) state.jishoAbort.abort();
    const controller = new AbortController();
    state.jishoAbort = controller;

    try {
      await queryJishoApi(query, controller.signal);
    } catch (err) {
      if (err.name === 'AbortError' || expectedGen !== loadGeneration) return;
    }
  }



  function openJishoPanel(keyword) {
    if (!keyword || !dom.jishoPanel) return;
    closeTokenPopover({ keepPaused: true });
    pauseForLookup(state.activeLineIndexForReplay);
  }

  function closeJishoPanel() {
    if (!state.jishoOpen) return;
    if (state.jishoAbort) {
      state.jishoAbort.abort();
      state.jishoAbort = null;
    }
    state.jishoOpen = false;
    dom.workspace.classList.remove('is-jisho-open');
    dom.jishoPanel.setAttribute('inert', '');
    dom.jishoPanel.setAttribute('aria-hidden', 'true');
    dom.jishoBackdrop.hidden = true;
    resumeAfterLookup();
  }

  // ---------- UI Updates ----------

  function setUrlError(message) {
    if (message) {
      dom.urlError.textContent = message;
      dom.urlError.hidden = false;
      dom.urlInput.setAttribute('aria-invalid', 'true');
    } else {
      dom.urlError.textContent = '';
      dom.urlError.hidden = true;
      dom.urlInput.removeAttribute('aria-invalid');
    }
  }

  function setPlayerError(message, options = {}) {
    if (message) {
      const subtle = Boolean(options.subtle);
      dom.playerError.textContent = message;
      dom.playerError.setAttribute('role', subtle ? 'status' : 'alert');
      dom.playerError.style.color = subtle ? 'var(--text-muted, #6b7280)' : '';
      dom.playerError.style.background = subtle ? 'transparent' : '';
      dom.playerError.style.borderColor = subtle ? 'transparent' : '';
      dom.playerError.style.padding = subtle ? '0' : '';
      dom.playerError.hidden = false;
    } else {
      dom.playerError.textContent = '';
      dom.playerError.setAttribute('role', 'alert');
      dom.playerError.style.color = '';
      dom.playerError.style.background = '';
      dom.playerError.style.borderColor = '';
      dom.playerError.style.padding = '';
      dom.playerError.hidden = true;
    }
  }

  function setLyricsStatus(message, tone = 'info') {
    if (!message) {
      dom.lyricsStatus.textContent = '';
      dom.lyricsStatus.hidden = true;
      dom.lyricsStatus.removeAttribute('data-tone');
      return;
    }
    dom.lyricsStatus.textContent = message;
    dom.lyricsStatus.dataset.tone = tone;
    dom.lyricsStatus.hidden = false;
  }

  function updateOffsetDisplay() {
    const rounded = Math.round(state.syncOffset * 10) / 10;
    const label = formatOffset(rounded);
    dom.offsetResetBtn.textContent = label;
    dom.offsetResetBtn.setAttribute('aria-label', `Lyric timing ${label}, click to reset to 0.0s`);
    const wrap = dom.offsetResetBtn.closest('.offset-reset-wrap');
    if (wrap) {
      wrap.dataset.nonzero = rounded !== 0 ? 'true' : 'false';
    }
  }

  function updateTimeDisplay(currentTime) {
    if (!dom.trackTime) return;
    dom.trackTime.textContent = `${formatTime(currentTime)} / ${formatTime(state.currentDuration || 0)}`;
  }

  function updatePlayerStateBadge(stateCode) {
    if (!dom.playerStateBadge) return;
    const map = {
      [-1]: { text: 'Ready', state: 'idle' },
      0: { text: 'Ended', state: 'paused' },
      1: { text: 'Playing', state: 'playing' },
      2: { text: 'Paused', state: 'paused' },
      3: { text: 'Buffering', state: 'buffering' },
      5: { text: 'Cued', state: 'loading' },
    };
    const info = map[stateCode] || { text: 'Idle', state: 'idle' };
    dom.playerStateBadge.textContent = info.text;
    dom.playerStateBadge.dataset.state = info.state;
  }

  function updateCandidateSelect() {
    const list = state.candidates;
    if (!list || (list.length <= 1 && state.selectedCandidateId !== null)) {
      dom.candidateSelect.hidden = true;
      dom.candidateSelect.textContent = '';
      return;
    }

    dom.candidateSelect.textContent = '';
    if (state.selectedCandidateId === null) {
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Select a match…';
      placeholder.disabled = true;
      placeholder.selected = true;
      dom.candidateSelect.appendChild(placeholder);
    }

    for (const candidate of list) {
      const opt = document.createElement('option');
      opt.value = String(candidate.id);
      const kind = candidate.syncedLyrics ? 'Synced' : 'Plain';
      const dur = Number.isFinite(candidate.duration) ? formatTime(candidate.duration) : '?:??';
      const artist = candidate.artistName ? `${candidate.artistName} — ` : '';
      opt.textContent = `[${kind}] ${artist}${candidate.trackName || 'Untitled'} (${dur})`;
      if (String(candidate.id) === String(state.selectedCandidateId)) opt.selected = true;
      dom.candidateSelect.appendChild(opt);
    }
    dom.candidateSelect.hidden = false;
  }

  function renderCandidateButtons(targetEl, items, onSelect) {
    targetEl.textContent = '';
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result-btn';

      const title = document.createElement('span');
      title.className = 'search-result-title';
      title.textContent = `${item.artistName || 'Unknown artist'} — ${item.trackName || 'Untitled'}`;

      const meta = document.createElement('span');
      meta.className = 'search-result-meta';

      const kind = document.createElement('span');
      kind.className = item.syncedLyrics ? 'search-tag-synced' : 'search-tag-plain';
      kind.textContent = item.syncedLyrics ? 'Synced LRC' : 'Plain text';

      const dur = document.createElement('span');
      dur.className = 'tabular';
      dur.textContent = Number.isFinite(item.duration) ? formatTime(item.duration) : '?:??';

      meta.append(kind, dur);
      if (item.albumName) {
        const album = document.createElement('span');
        album.textContent = item.albumName;
        meta.appendChild(album);
      }

      btn.append(title, meta);
      btn.addEventListener('click', () => onSelect(item));
      li.appendChild(btn);
      fragment.appendChild(li);
    }
    targetEl.appendChild(fragment);
  }

  function renderInlineSuggestions(candidates) {
    if (!candidates || !candidates.length) {
      dom.lyricsSuggestions.hidden = true;
      dom.lyricsSuggestionsList.textContent = '';
      return;
    }

    dom.lyricsEmpty.hidden = true;
    dom.lyricsList.hidden = true;
    dom.lyricsSuggestions.hidden = false;
    dom.lyricsModeBadge.textContent = 'Review';
    dom.lyricsModeBadge.dataset.mode = 'static';
    dom.lyricsFooterMeta.textContent = 'Pick a match above or search LRCLIB manually';

    renderCandidateButtons(dom.lyricsSuggestionsList, candidates, (item) => {
      state.lowConfidenceSuggestions = false;
      applyLrclibCandidate(item, true);
    });
  }

  function updateFollowButton() {
    dom.followBtn.hidden = !(state.mode === 'synced' && !state.autoFollow);
  }

  function renderLyrics() {
    const list = dom.lyricsList;
    list.textContent = '';
    list.dataset.furigana = state.showFurigana ? 'on' : 'off';
    state.activeIndex = -1;

    if (state.mode === 'none' || state.lines.length === 0) {
      list.hidden = true;
      if (state.lowConfidenceSuggestions && state.candidates.length > 0) {
        renderInlineSuggestions(state.candidates);
      } else {
        dom.lyricsSuggestions.hidden = true;
        dom.lyricsSuggestionsList.textContent = '';
        dom.lyricsEmpty.hidden = false;
        dom.lyricsModeBadge.textContent = 'Waiting';
        dom.lyricsModeBadge.dataset.mode = 'none';
        dom.lyricsFooterMeta.textContent = 'Click a timestamp to seek · Hover or click any word for lookup';
      }
      updateFollowButton();
      return;
    }

    // Trigger lazy kuromoji.js load if lyrics contain Japanese
    if (!state.tokenizer && !state.tokenizerPromise && state.lines.some((l) => JAPANESE_RE.test(l.text))) {
      ensureTokenizer();
    }

    dom.lyricsEmpty.hidden = true;
    dom.lyricsSuggestions.hidden = true;
    dom.lyricsSuggestionsList.textContent = '';
    list.hidden = false;

    const fragment = document.createDocumentFragment();

    if (state.mode === 'synced') {
      dom.lyricsModeBadge.textContent = `Synced · ${state.sourceLabel}`;
      dom.lyricsModeBadge.dataset.mode = 'synced';
      dom.lyricsFooterMeta.textContent = `${state.lines.length} timed lines · Click timestamp to seek · Click/hover word for lookup`;

      state.lines.forEach((line, index) => {
        const li = document.createElement('li');
        li.className = 'lyric-item';
        if (line.isInstrumental) li.classList.add('is-instrumental');
        li.dataset.index = String(index);

        const row = document.createElement('div');
        row.className = 'lyric-btn';

        const timeBtn = document.createElement('button');
        timeBtn.type = 'button';
        timeBtn.className = 'lyric-time';
        timeBtn.textContent = formatTime(line.time);
        timeBtn.title = `Jump to ${formatTime(line.time)}`;
        timeBtn.addEventListener('click', () => handleLineSeek(index));

        const textSpan = document.createElement('span');
        textSpan.className = 'lyric-text';
        textSpan.appendChild(buildTokenizedContent(line.text, index));
        if (!state.tokenizer) {
          row.style.cursor = 'pointer';
          row.addEventListener('click', () => handleLineSeek(index));
        }

        row.append(timeBtn, textSpan);
        li.appendChild(row);
        fragment.appendChild(li);
      });
    } else {
      dom.lyricsModeBadge.textContent = `Static · ${state.sourceLabel}`;
      dom.lyricsModeBadge.dataset.mode = 'static';
      const lineCount = state.lines.filter((l) => !l.isSpacer).length;
      dom.lyricsFooterMeta.textContent = `${lineCount} lines · Unsynchronized reading mode · Click/hover word for lookup`;

      state.lines.forEach((line, index) => {
        const li = document.createElement('li');
        li.className = 'lyric-item';

        if (line.isSpacer) {
          li.classList.add('is-spacer');
          li.setAttribute('aria-hidden', 'true');
        } else {
          const row = document.createElement('div');
          row.className = 'lyric-static';
          const textSpan = document.createElement('span');
          textSpan.className = 'lyric-text';
          textSpan.appendChild(buildTokenizedContent(line.text, index));
          row.appendChild(textSpan);
          li.appendChild(row);
        }
        fragment.appendChild(li);
      });
    }

    list.appendChild(fragment);
    updateFollowButton();

    if (state.mode === 'synced') {
      syncLyricsToTime(getSafePlayerTime(), { forceScroll: true, instant: true });
    } else {
      dom.lyricsScroll.scrollTop = 0;
    }
  }

  function scrollActiveLineIntoView(itemEl, instant = false) {
    if (!itemEl || !dom.lyricsScroll) return;
    const container = dom.lyricsScroll;
    const containerRect = container.getBoundingClientRect();
    const itemRect = itemEl.getBoundingClientRect();
    const targetScrollTop =
      container.scrollTop +
      (itemRect.top - containerRect.top) -
      container.clientHeight * 0.36 +
      itemRect.height * 0.5;
    const clamped = Math.max(0, Math.min(targetScrollTop, container.scrollHeight - container.clientHeight));

    state.isProgrammaticScroll = true;
    clearTimeout(state.programmaticScrollTimer);
    state.programmaticScrollTimer = setTimeout(() => {
      state.isProgrammaticScroll = false;
    }, 600);

    container.scrollTo({
      top: clamped,
      behavior: instant || prefersReducedMotion.matches ? 'auto' : 'smooth',
    });
  }

  function syncLyricsToTime(playerTime, options = {}) {
    if (state.mode !== 'synced' || state.lines.length === 0) return;
    const effectiveTime = Math.max(0, playerTime + state.syncOffset);
    const nextIndex = binarySearchActiveLine(state.lines, effectiveTime);
    const indexChanged = nextIndex !== state.activeIndex;

    if (indexChanged) {
      const children = dom.lyricsList.children;
      if (state.activeIndex >= 0 && children[state.activeIndex]) {
        children[state.activeIndex].classList.remove('is-active');
        children[state.activeIndex].removeAttribute('aria-current');
      }
      for (let i = 0; i < children.length; i += 1) {
        children[i].classList.toggle('is-past', i < nextIndex);
      }
      if (nextIndex >= 0 && children[nextIndex]) {
        children[nextIndex].classList.add('is-active');
        children[nextIndex].setAttribute('aria-current', 'true');
      }
      state.activeIndex = nextIndex;
    }

    if ((indexChanged || options.forceScroll) && (state.autoFollow || options.forceScroll)) {
      const activeEl = nextIndex >= 0 ? dom.lyricsList.children[nextIndex] : null;
      if (activeEl) {
        scrollActiveLineIntoView(activeEl, Boolean(options.instant));
      } else if (options.forceScroll) {
        state.isProgrammaticScroll = true;
        dom.lyricsScroll.scrollTo({ top: 0, behavior: options.instant ? 'auto' : 'smooth' });
        clearTimeout(state.programmaticScrollTimer);
        state.programmaticScrollTimer = setTimeout(() => {
          state.isProgrammaticScroll = false;
        }, 400);
      }
    }
  }

  // ---------- Sync Loops ----------

  function getSafePlayerTime() {
    if (!state.player || !state.playerReady) return state.lastKnownTime || 0;
    try {
      const t = state.player.getCurrentTime();
      return Number.isFinite(t) ? t : 0;
    } catch {
      return state.lastKnownTime || 0;
    }
  }

  function stopSyncLoops() {
    if (state.syncRafId !== null) {
      cancelAnimationFrame(state.syncRafId);
      state.syncRafId = null;
    }
    if (state.pausePollId !== null) {
      clearInterval(state.pausePollId);
      state.pausePollId = null;
    }
  }

  function startPlayingLoop() {
    stopSyncLoops();
    const tick = () => {
      if (state.playerState !== 1) return;
      const now = getSafePlayerTime();
      const jumped = Math.abs(now - state.lastKnownTime) > 1.25;
      state.lastKnownTime = now;
      updateTimeDisplay(now);
      if (jumped && !state.autoFollow) {
        state.autoFollow = true;
        updateFollowButton();
      }
      syncLyricsToTime(now, { forceScroll: jumped });
      state.syncRafId = requestAnimationFrame(tick);
    };
    state.syncRafId = requestAnimationFrame(tick);
  }

  function startScrubWatcher() {
    stopSyncLoops();
    state.pausePollId = setInterval(() => {
      if (!state.player || !state.playerReady) return;
      const now = getSafePlayerTime();
      if (Math.abs(now - state.lastKnownTime) > 0.25) {
        state.lastKnownTime = now;
        updateTimeDisplay(now);
        state.autoFollow = true;
        updateFollowButton();
        syncLyricsToTime(now, { forceScroll: true, instant: true });
      }
    }, 250);
  }

  // ---------- Lyric Actions ----------

  function applyOffsetDelta(delta) {
    state.syncOffset = Math.round((state.syncOffset + delta) * 10) / 10;
    saveOffset(state.currentVideoId, state.syncOffset);
    updateOffsetDisplay();
    if (state.mode === 'synced') {
      state.autoFollow = true;
      updateFollowButton();
      syncLyricsToTime(getSafePlayerTime(), { forceScroll: true, instant: true });
    }
  }

  function resetOffset() {
    state.syncOffset = 0;
    saveOffset(state.currentVideoId, 0);
    updateOffsetDisplay();
    if (state.mode === 'synced') {
      state.autoFollow = true;
      updateFollowButton();
      syncLyricsToTime(getSafePlayerTime(), { forceScroll: true, instant: true });
    }
  }

  function handleLineSeek(index) {
    const line = state.lines[index];
    if (!line || state.mode !== 'synced') return;
    const targetVideoTime = Math.max(0, line.time - state.syncOffset);
    state.lastKnownTime = targetVideoTime;
    state.autoFollow = true;
    updateFollowButton();
    updateTimeDisplay(targetVideoTime);
    if (state.player && state.playerReady) {
      try {
        state.player.seekTo(targetVideoTime, true);
      } catch {
        // Ignore
      }
    }
    syncLyricsToTime(targetVideoTime, { forceScroll: true });
  }

  function applyLrclibCandidate(candidate, preserveOffset = true) {
    if (!candidate) return;
    state.selectedCandidateId = candidate.id;
    state.lowConfidenceSuggestions = false;
    state.autoFollow = true;

    if (candidate.syncedLyrics && candidate.syncedLyrics.trim()) {
      const parsed = parseLrc(candidate.syncedLyrics);
      if (parsed.lines.length > 0) {
        state.mode = 'synced';
        state.sourceLabel = 'LRCLIB';
        state.lines = parsed.lines;
        if (!preserveOffset && parsed.offsetSec !== 0) {
          state.syncOffset = Math.round(parsed.offsetSec * 10) / 10;
          updateOffsetDisplay();
        }
        setLyricsStatus('');
        renderLyrics();
        updateCandidateSelect();
        return;
      }
    }

    if (candidate.plainLyrics && candidate.plainLyrics.trim()) {
      state.mode = 'static';
      state.sourceLabel = 'LRCLIB (plain)';
      state.lines = parsePlainLyrics(candidate.plainLyrics);
      setLyricsStatus(
        'No timestamped LRC found — showing plain lyrics from LRCLIB in static mode. Upload a .lrc file to enable sync.',
        'warning'
      );
      renderLyrics();
      updateCandidateSelect();
      return;
    }

    setLyricsStatus('Selected LRCLIB entry had no lyrics text.', 'warning');
  }

  // ---------- LRCLIB API ----------

  async function fetchJson(url, signal) {
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`LRCLIB responded with HTTP ${res.status}`);
    return res.json();
  }

  async function fetchLrclibMatches({ title, author, duration, signal }) {
    const hints = extractTitleHints(title, author);
    const seenIds = new Set();
    const collected = [];

    const addCandidate = (item) => {
      if (!item || typeof item !== 'object' || seenIds.has(item.id)) return;
      if (!item.syncedLyrics && !item.plainLyrics) return;
      seenIds.add(item.id);
      collected.push(item);
    };

    if (hints.artist && hints.track && duration > 0) {
      const exactParams = new URLSearchParams({
        track_name: hints.track,
        artist_name: hints.artist,
        duration: String(Math.round(duration)),
      });
      try {
        const exact = await fetchJson(`${LRCLIB_BASE}/get?${exactParams}`, signal);
        if (exact) addCandidate(exact);
      } catch (err) {
        if (err.name === 'AbortError') throw err;
      }
    }

    for (const query of hints.queries) {
      const searchParams = new URLSearchParams({ q: query });
      const results = await fetchJson(`${LRCLIB_BASE}/search?${searchParams}`, signal);
      if (Array.isArray(results)) results.forEach(addCandidate);

      const hasStrongHit = collected.some((c) => {
        if (!c.syncedLyrics) return false;
        const match = evaluateCandidateMatch(c, hints, duration);
        return match.isConfident && match.durationDiff !== null && match.durationDiff <= 5;
      });
      if (hasStrongHit) break;
    }

    const scored = collected.map((candidate) => ({
      candidate,
      match: evaluateCandidateMatch(candidate, hints, duration),
    }));
    scored.sort((a, b) => b.match.score - a.match.score);

    return {
      candidates: scored.map((entry) => entry.candidate),
      bestMatch: scored.length ? scored[0].match : null,
      primaryQuery: hints.queries[0] || hints.original,
    };
  }

  async function autoFetchLyricsForCurrentVideo(expectedGen = loadGeneration) {
    if (!state.currentTitle || expectedGen !== loadGeneration) return;
    if (state.lrclibAbort) state.lrclibAbort.abort();
    const controller = new AbortController();
    state.lrclibAbort = controller;

    dom.lyricsModeBadge.textContent = 'Searching…';
    dom.lyricsModeBadge.dataset.mode = 'loading';
    setLyricsStatus(`Searching LRCLIB for “${state.currentTitle}”…`, 'info');
    state.candidates = [];
    state.selectedCandidateId = null;
    state.lowConfidenceSuggestions = false;
    updateCandidateSelect();

    try {
      const { candidates, bestMatch, primaryQuery } = await fetchLrclibMatches({
        title: state.currentTitle,
        author: state.currentAuthor,
        duration: state.currentDuration,
        signal: controller.signal,
      });
      if (controller.signal.aborted || expectedGen !== loadGeneration) return;

      state.candidates = candidates;
      if (candidates.length === 0) {
        state.mode = 'none';
        state.lines = [];
        state.lowConfidenceSuggestions = false;
        renderLyrics();
        updateCandidateSelect();
        setLyricsStatus(
          `No LRCLIB match found for “${primaryQuery}”. Try “Search LRCLIB”, upload a .lrc file, or paste plain text.`,
          'warning'
        );
        return;
      }

      if (bestMatch && bestMatch.isConfident) {
        applyLrclibCandidate(candidates[0], true);
        return;
      }

      state.mode = 'none';
      state.lines = [];
      state.selectedCandidateId = null;
      state.lowConfidenceSuggestions = true;
      dom.manualQueryInput.value = primaryQuery;
      renderManualSearchResults(candidates, `No high-confidence auto-match for “${primaryQuery}”. Pick a result below or adjust the query.`);
      updateCandidateSelect();
      renderLyrics();
      setLyricsStatus(
        `No high-confidence LRCLIB match found for “${primaryQuery}”. Review the ${candidates.length} possible match${candidates.length === 1 ? '' : 'es'} below or search manually.`,
        'warning'
      );
    } catch (err) {
      if (err.name === 'AbortError' || expectedGen !== loadGeneration) return;
      state.mode = 'none';
      state.lines = [];
      state.lowConfidenceSuggestions = false;
      renderLyrics();
      setLyricsStatus(`Could not reach LRCLIB (${err.message}). Upload a .lrc file or paste plain lyrics.`, 'error');
    }
  }

  // ---------- Metadata & YouTube Player ----------

  function resetLyricsStateForTrack(videoId) {
    closeTokenPopover({ keepPaused: true });
    closeJishoPanel();

    if (state.lrclibAbort) {
      state.lrclibAbort.abort();
      state.lrclibAbort = null;
    }

    state.currentVideoId = videoId;
    state.currentTitle = '';
    state.currentAuthor = '';
    state.currentDuration = 0;
    state.lastKnownTime = 0;
    state.metaFetchedForVideoId = null;
    state.syncOffset = loadSavedOffset(videoId);
    state.autoFollow = true;
    state.candidates = [];
    state.selectedCandidateId = null;
    state.lowConfidenceSuggestions = false;
    state.mode = 'none';
    state.lines = [];

    dom.manualQueryInput.value = '';
    dom.manualSearchResults.textContent = '';
    dom.manualSearchStatus.hidden = true;
    if (dom.trackTitle) dom.trackTitle.textContent = 'Loading video…';
    if (dom.trackAuthor) dom.trackAuthor.textContent = '';
    updateTimeDisplay(0);
    updateOffsetDisplay();
    updateCandidateSelect();
    setLyricsStatus('Waiting for YouTube video metadata to query LRCLIB…', 'info');
    renderLyrics();
  }

  function readAndSyncVideoMetadata(expectedGen = loadGeneration) {
    if (pendingRandomStart || expectedGen !== loadGeneration) return false;
    if (!state.player || !state.playerReady) return false;
    let data = null;
    let duration = 0;
    try {
      data = state.player.getVideoData ? state.player.getVideoData() : null;
      duration = state.player.getDuration ? state.player.getDuration() : 0;
    } catch {
      return false;
    }

    const videoId = data && typeof data.video_id === 'string' ? data.video_id.trim() : '';
    const title = data && typeof data.title === 'string' ? data.title.trim() : '';
    const author = data && typeof data.author === 'string' ? data.author.trim() : '';

    if (expectedVideoId !== null) {
      if (videoId !== expectedVideoId || !title) {
        return false;
      }
      clearExpectedVideoPoll();
      expectedVideoId = null;
      setPlayerOverlayLoading(false);
    }

    if (state.currentPlaylistId && videoId && videoId !== state.currentVideoId) {
      resetLyricsStateForTrack(videoId);
      startMetadataWatcher();
    }

    if (title) {
      state.currentTitle = title;
      state.currentAuthor = author;
      if (dom.trackTitle) dom.trackTitle.textContent = title;
      if (dom.trackAuthor) dom.trackAuthor.textContent = author;
      document.title = `${title} — Kaze 風`;
    }
    if (Number.isFinite(duration) && duration > 0) {
      state.currentDuration = duration;
      updateTimeDisplay(getSafePlayerTime());
    }

    const ready = Boolean(title && duration > 0);
    if (ready && state.metaFetchedForVideoId !== state.currentVideoId) {
      state.metaFetchedForVideoId = state.currentVideoId;
      recordRecentTrack({ videoId: state.currentVideoId, title, artist: author });
      autoFetchLyricsForCurrentVideo(expectedGen);
      return true;
    }
    return ready;
  }

  function startMetadataWatcher() {
    if (state.metaPollId !== null) clearInterval(state.metaPollId);
    const gen = loadGeneration;
    let attempts = 0;
    if (readAndSyncVideoMetadata(gen)) return;
    state.metaPollId = setInterval(() => {
      if (gen !== loadGeneration || pendingRandomStart) {
        clearInterval(state.metaPollId);
        state.metaPollId = null;
        return;
      }
      attempts += 1;
      const done = readAndSyncVideoMetadata(gen);
      if (done || attempts >= 40) {
        clearInterval(state.metaPollId);
        state.metaPollId = null;
        if (
          gen === loadGeneration &&
          !done &&
          state.currentTitle &&
          state.metaFetchedForVideoId !== state.currentVideoId
        ) {
          state.metaFetchedForVideoId = state.currentVideoId;
          autoFetchLyricsForCurrentVideo(gen);
        }
      }
    }, 500);
  }

  function loadYouTubeIframeApi() {
    if (window.YT && typeof window.YT.Player === 'function') {
      state.apiReady = true;
      return;
    }
    if (document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) return;
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  }

  function createOrLoadPlayer(videoId, playlistId = null, playlistIndex = null) {
    const activePlaylistId =
      typeof playlistId === 'string' && playlistId.startsWith('PL') ? playlistId : null;
    const activePlaylistIndex = activePlaylistId
      ? (Number.isInteger(playlistIndex) && playlistIndex >= 0 ? playlistIndex : 0)
      : null;

    const isMixPlaylist = typeof playlistId === 'string' && playlistId.startsWith('RD');
    if (isMixPlaylist) {
      setPlayerError(
        "YouTube Mix/Radio playlists don't expose full tracklists to embeds — loaded this single video.",
        { subtle: true }
      );
    } else {
      setPlayerError('');
    }
    if (!pendingRandomStart) {
      dom.playerEmpty.hidden = true;
    }
    stopSyncLoops();

    state.currentPlaylistId = activePlaylistId;
    state.currentPlaylistIndex = activePlaylistIndex;
    resetLyricsStateForTrack(videoId);
    updatePlayerStateBadge(5);

    if (!state.apiReady) {
      state.pendingVideoId = videoId;
      state.pendingPlaylistId = activePlaylistId;
      state.pendingPlaylistIndex = activePlaylistIndex;
      loadYouTubeIframeApi();
      return;
    }

    if (!state.player) {
      const playerVars = {
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        origin: window.location.origin,
      };
      const playerOptions = {
        width: '100%',
        height: '100%',
        playerVars,
        events: {
          onReady: handlePlayerReady,
          onStateChange: handlePlayerStateChange,
          onError: handlePlayerError,
        },
      };
      if (activePlaylistId) {
        playerVars.listType = 'playlist';
        playerVars.list = activePlaylistId;
        playerVars.index = activePlaylistIndex;
      } else {
        playerOptions.videoId = videoId;
      }
      state.player = new window.YT.Player('player-mount', playerOptions);
    } else if (state.playerReady) {
      if (activePlaylistId) {
        state.player.cuePlaylist({
          list: activePlaylistId,
          listType: 'playlist',
          index: activePlaylistIndex,
        });
      } else {
        state.player.loadVideoById(videoId);
      }
      startMetadataWatcher();
    } else {
      state.pendingVideoId = videoId;
      state.pendingPlaylistId = activePlaylistId;
      state.pendingPlaylistIndex = activePlaylistIndex;
    }
  }

  function setPlayerOverlayLoading(loading) {
    if (!dom.playerEmpty) return;
    if (loading) {
      dom.playerEmpty.dataset.loading = 'true';
      dom.playerEmpty.hidden = false;
    } else {
      delete dom.playerEmpty.dataset.loading;
      dom.playerEmpty.hidden = true;
    }
  }

  function clearExpectedVideoPoll() {
    if (expectedVideoPollId !== null) {
      clearInterval(expectedVideoPollId);
      expectedVideoPollId = null;
    }
  }

  function startExpectedVideoPoll(targetId, gen) {
    clearExpectedVideoPoll();
    let attempts = 0;
    if (readAndSyncVideoMetadata(gen) || expectedVideoId === null) return;
    expectedVideoPollId = setInterval(() => {
      if (gen !== loadGeneration || expectedVideoId !== targetId) {
        clearExpectedVideoPoll();
        return;
      }
      attempts += 1;
      if (readAndSyncVideoMetadata(gen) || expectedVideoId === null) {
        clearExpectedVideoPoll();
        return;
      }
      if (attempts >= 20) {
        clearExpectedVideoPoll();
        expectedVideoId = null;
        setPlayerOverlayLoading(false);
        startMetadataWatcher();
      }
    }, 150);
  }

  function clearRandomStartTimers() {
    clearExpectedVideoPoll();
    if (randomStartTimer !== null) {
      clearTimeout(randomStartTimer);
      randomStartTimer = null;
    }
    if (randomPollId !== null) {
      clearInterval(randomPollId);
      randomPollId = null;
    }
  }

  function safeUnmutePlayer() {
    if (state.player && state.playerReady && typeof state.player.unMute === 'function') {
      try {
        state.player.unMute();
      } catch {
        // Ignore
      }
    }
  }

  function failRandomStart(message) {
    clearRandomStartTimers();
    expectedVideoId = null;
    pendingRandomStart = false;
    state.pendingShuffleDemo = false;
    safeUnmutePlayer();
    setPlayerOverlayLoading(false);
    setPlayerError(
      message || 'Could not load a random song from the demo playlist. Please try again or paste a YouTube link.'
    );
  }

  function resolvePendingRandomStart(expectedGen = loadGeneration) {
    if (!pendingRandomStart || expectedGen !== loadGeneration || !state.player || !state.playerReady) return false;
    let playlist = null;
    try {
      playlist = state.player.getPlaylist ? state.player.getPlaylist() : null;
    } catch {
      return false;
    }
    if (!Array.isArray(playlist) || playlist.length === 0) return false;

    clearRandomStartTimers();
    const randomId = playlist[Math.floor(Math.random() * playlist.length)];
    expectedVideoId = randomId;
    pendingRandomStart = false;
    state.pendingShuffleDemo = false;
    state.currentPlaylistId = null;
    state.currentPlaylistIndex = null;
    resetLyricsStateForTrack(randomId);
    dom.urlInput.value = `https://www.youtube.com/watch?v=${randomId}`;

    try {
      if (state.player.stopVideo) state.player.stopVideo();
      if (state.player.unMute) state.player.unMute();
      state.player.cueVideoById(randomId);
    } catch {
      expectedVideoId = null;
      setPlayerOverlayLoading(false);
      setPlayerError('Could not cue the selected random song. Please try again.');
      return true;
    }
    startExpectedVideoPoll(randomId, expectedGen);
    return true;
  }

  function startRandomPlaylistPoll(gen) {
    clearRandomStartTimers();
    randomStartTimer = setTimeout(() => {
      if (pendingRandomStart && gen === loadGeneration) {
        failRandomStart('Timed out loading the demo playlist. Please try again or paste a YouTube link.');
      }
    }, 8000);

    if (resolvePendingRandomStart(gen)) return;
    randomPollId = setInterval(() => {
      if (!pendingRandomStart || gen !== loadGeneration) {
        clearRandomStartTimers();
        return;
      }
      resolvePendingRandomStart(gen);
    }, 200);
  }

  function loadDemoPlaylistRandom() {
    setUrlError('');
    setPlayerError('');
    clearRandomStartTimers();
    if (state.lrclibAbort) {
      state.lrclibAbort.abort();
      state.lrclibAbort = null;
    }

    loadGeneration += 1;
    const gen = loadGeneration;
    expectedVideoId = null;
    pendingRandomStart = true;
    state.pendingShuffleDemo = false;
    setPlayerOverlayLoading(true);
    if (dom.trackTitle) dom.trackTitle.textContent = 'Picking a random song…';
    if (dom.trackAuthor) dom.trackAuthor.textContent = '';

    if (state.player && state.playerReady) {
      state.currentPlaylistId = DEMO_PLAYLIST_ID;
      state.currentPlaylistIndex = 0;
      try {
        if (state.player.mute) state.player.mute();
        state.player.loadPlaylist({
          listType: 'playlist',
          list: DEMO_PLAYLIST_ID,
        });
      } catch {
        failRandomStart('Could not load the demo playlist. Please try again or paste a YouTube link.');
        return;
      }
      startRandomPlaylistPoll(gen);
      return;
    }

    startRandomPlaylistPoll(gen);
    createOrLoadPlayer(null, DEMO_PLAYLIST_ID, 0);
  }

  function handlePlayerReady(event) {
    state.playerReady = true;
    try {
      const iframe = event.target.getIframe();
      if (iframe) iframe.title = 'YouTube music video player';
    } catch {
      // Ignore
    }
    if (pendingRandomStart) {
      const gen = loadGeneration;
      state.pendingVideoId = null;
      state.pendingPlaylistId = null;
      state.pendingPlaylistIndex = null;
      state.currentPlaylistId = DEMO_PLAYLIST_ID;
      state.currentPlaylistIndex = 0;
      try {
        if (event.target.mute) event.target.mute();
        event.target.loadPlaylist({
          listType: 'playlist',
          list: DEMO_PLAYLIST_ID,
        });
      } catch {
        failRandomStart('Could not load the demo playlist. Please try again or paste a YouTube link.');
        return;
      }
      startRandomPlaylistPoll(gen);
      startScrubWatcher();
      return;
    }
    if (state.pendingPlaylistId) {
      const nextListId = state.pendingPlaylistId;
      const nextIndex = Number.isInteger(state.pendingPlaylistIndex) && state.pendingPlaylistIndex >= 0
        ? state.pendingPlaylistIndex
        : 0;
      const nextId = state.pendingVideoId;
      state.pendingVideoId = null;
      state.pendingPlaylistId = null;
      state.pendingPlaylistIndex = null;
      state.currentPlaylistId = nextListId;
      state.currentPlaylistIndex = nextIndex;
      state.currentVideoId = nextId;
      event.target.cuePlaylist({
        list: nextListId,
        listType: 'playlist',
        index: nextIndex,
      });
    } else if (state.pendingVideoId && state.pendingVideoId !== state.currentVideoId) {
      const nextId = state.pendingVideoId;
      state.pendingVideoId = null;
      event.target.loadVideoById(nextId);
      state.currentVideoId = nextId;
    } else {
      state.pendingVideoId = null;
    }
    startMetadataWatcher();
    startScrubWatcher();
  }

  function handlePlayerStateChange(event) {
    const code = event.data;
    state.playerState = code;
    updatePlayerStateBadge(code);

    if (pendingRandomStart) {
      if (code === 5 || code === -1 || code === 1 || code === 3) {
        resolvePendingRandomStart(loadGeneration);
      }
      return;
    }

    const now = getSafePlayerTime();
    state.lastKnownTime = now;
    updateTimeDisplay(now);

    if (code === -1 || code === 1 || code === 3 || code === 5) readAndSyncVideoMetadata();
    if (code === 1) {
      syncLyricsToTime(now);
      startPlayingLoop();
    } else if (code === 2 || code === 0) {
      syncLyricsToTime(now);
      startScrubWatcher();
    } else if (code === 3) {
      state.autoFollow = true;
      updateFollowButton();
      syncLyricsToTime(now, { forceScroll: true, instant: true });
      startScrubWatcher();
    }
  }

  function handlePlayerError(event) {
    const messages = {
      2: 'Invalid YouTube video ID parameter.',
      5: 'This video cannot be played in the HTML5 player.',
      100: 'This video was not found or has been set to private.',
      101: 'The video owner has disabled embedding on external websites.',
      150: 'The video owner has disabled embedding on external websites.',
      153: 'YouTube embed configuration error (Error 153). Serve Kaze over http://localhost:8000 using start.sh / start.bat.',
    };
    const msg = messages[event.data] || `YouTube player error (code ${event.data}).`;
    if (pendingRandomStart) {
      failRandomStart(msg);
    } else {
      setPlayerError(msg);
    }
    if (dom.playerStateBadge) {
      dom.playerStateBadge.textContent = 'Error';
      dom.playerStateBadge.dataset.state = 'error';
    }
    stopSyncLoops();
  }

  window.onYouTubeIframeAPIReady = () => {
    state.apiReady = true;
    if (state.pendingVideoId || state.pendingPlaylistId) {
      const nextId = state.pendingVideoId;
      const nextListId = state.pendingPlaylistId;
      const nextListIndex = state.pendingPlaylistIndex;
      state.pendingVideoId = null;
      state.pendingPlaylistId = null;
      state.pendingPlaylistIndex = null;
      createOrLoadPlayer(nextId, nextListId, nextListIndex);
    }
  };

  // ---------- Manual Search Dialog ----------

  function renderManualSearchResults(results, statusMessage = null) {
    dom.manualSearchResults.textContent = '';
    if (!results.length) {
      dom.manualSearchStatus.textContent = 'No matches found. Try a different spelling, artist name, or Japanese title.';
      dom.manualSearchStatus.dataset.tone = 'warning';
      dom.manualSearchStatus.hidden = false;
      return;
    }

    dom.manualSearchStatus.textContent =
      statusMessage || `Showing ${results.length} result${results.length === 1 ? '' : 's'} — click one to load.`;
    dom.manualSearchStatus.dataset.tone = statusMessage ? 'warning' : 'info';
    dom.manualSearchStatus.hidden = false;

    renderCandidateButtons(dom.manualSearchResults, results, (item) => {
      if (!state.candidates.some((c) => c.id === item.id)) state.candidates = [item, ...state.candidates];
      state.lowConfidenceSuggestions = false;
      applyLrclibCandidate(item, true);
      dom.searchDialog.close();
    });
  }

  async function runManualSearch(query) {
    const trimmed = query.trim();
    if (!trimmed) return;
    dom.manualSearchResults.textContent = '';
    dom.manualSearchStatus.textContent = `Searching LRCLIB for “${trimmed}”…`;
    dom.manualSearchStatus.dataset.tone = 'info';
    dom.manualSearchStatus.hidden = false;

    try {
      const data = await fetchJson(`${LRCLIB_BASE}/search?${new URLSearchParams({ q: trimmed })}`);
      const filtered = Array.isArray(data) ? data.filter((i) => i && (i.syncedLyrics || i.plainLyrics)) : [];
      const queryHints = extractTitleHints(trimmed, '');
      filtered.sort(
        (a, b) => scoreCandidate(b, state.currentDuration, queryHints) - scoreCandidate(a, state.currentDuration, queryHints)
      );
      renderManualSearchResults(filtered);
    } catch (err) {
      dom.manualSearchStatus.textContent = `Search failed: ${err.message}`;
      dom.manualSearchStatus.dataset.tone = 'error';
      dom.manualSearchStatus.hidden = false;
    }
  }

  // ---------- Event Binding ----------

  function bindDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  function bindEvents() {
    dom.urlForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const result = parseYouTubeUrl(dom.urlInput.value);
      if (result.error) {
        setUrlError(result.error);
        dom.urlInput.focus();
        return;
      }
      setUrlError('');
      clearRandomStartTimers();
      loadGeneration += 1;
      expectedVideoId = null;
      if (pendingRandomStart) safeUnmutePlayer();
      pendingRandomStart = false;
      state.pendingShuffleDemo = false;
      setPlayerOverlayLoading(false);
      createOrLoadPlayer(result.videoId, result.listId, result.index);
    });

    if (dom.demoPlaylistBtn) {
      dom.demoPlaylistBtn.addEventListener('click', loadDemoPlaylistRandom);
    }

    if (dom.creditsFooter) {
      dom.creditsFooter.addEventListener('toggle', () => {
        saveBooleanPref(CREDITS_OPEN_STORAGE_KEY, dom.creditsFooter.open);
      });
    }

    if (dom.recentTracksClearBtn) {
      dom.recentTracksClearBtn.addEventListener('click', () => {
        try {
          localStorage.removeItem(RECENT_TRACKS_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
        renderRecentTracks();
      });
    }

    dom.urlInput.addEventListener('input', () => {
      if (!dom.urlError.hidden) setUrlError('');
    });

    dom.offsetMinusBtn.addEventListener('click', () => applyOffsetDelta(-OFFSET_STEP));
    dom.offsetPlusBtn.addEventListener('click', () => applyOffsetDelta(OFFSET_STEP));
    dom.offsetResetBtn.addEventListener('click', resetOffset);

    // Phase 2 toggles
    if (dom.furiganaToggle) {
      dom.furiganaToggle.checked = state.showFurigana;
      dom.furiganaToggle.addEventListener('change', (e) => {
        state.showFurigana = Boolean(e.target.checked);
        saveBooleanPref(FURIGANA_STORAGE_KEY, state.showFurigana);
        applyFuriganaVisibility();
      });
    }

    if (dom.replayToggle) {
      dom.replayToggle.checked = state.replayLineOnResume;
      dom.replayToggle.addEventListener('change', (e) => {
        state.replayLineOnResume = Boolean(e.target.checked);
        saveBooleanPref(REPLAY_STORAGE_KEY, state.replayLineOnResume);
      });
    }

    // Tier 1 Popover events
    if (dom.popoverCloseBtn) {
      dom.popoverCloseBtn.addEventListener('click', () => closeTokenPopover());
    }

    if (dom.tokenPopover && canHover.matches) {
      dom.tokenPopover.addEventListener('pointerenter', () => {
        cancelPopoverClose();
      });
      dom.tokenPopover.addEventListener('pointerleave', () => {
        if (state.popoverOpen) {
          schedulePopoverClose();
        }
      });
    }

    // Dismiss Tier 1 on outside click & Esc for both tiers
    document.addEventListener('click', (e) => {
      if (!state.popoverOpen) return;
      if (dom.tokenPopover.contains(e.target)) return;
      if (state.activeTokenEl && state.activeTokenEl.contains(e.target)) return;
      closeTokenPopover();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.popoverOpen) closeTokenPopover();
        else if (state.jishoOpen) closeJishoPanel();
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        const target = e.target;
        const isInteractive =
          target instanceof Element &&
          Boolean(target.closest('input, textarea, select, button, [contenteditable]'));
        if (isInteractive) return;
        if (!state.player || !state.playerReady) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;

        e.preventDefault();
        try {
          if (state.playerState === 1) state.player.pauseVideo();
          else state.player.playVideo();
        } catch {
          // Ignore
        }
      }
    });

    dom.candidateSelect.addEventListener('change', (e) => {
      const selected = state.candidates.find((c) => String(c.id) === e.target.value);
      if (selected) applyLrclibCandidate(selected, true);
    });

    dom.followBtn.addEventListener('click', () => {
      state.autoFollow = true;
      updateFollowButton();
      syncLyricsToTime(getSafePlayerTime(), { forceScroll: true });
    });

    dom.lyricsScroll.addEventListener('scroll', () => {
      if (state.popoverOpen) closeTokenPopover();
      if (state.isProgrammaticScroll || state.mode !== 'synced') return;
      if (state.autoFollow) {
        state.autoFollow = false;
        updateFollowButton();
      }
    }, { passive: true });

    dom.emptyUploadBtn.addEventListener('click', () => dom.lrcFileInput.click());
    dom.lrcFileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        if (!text.trim()) {
          setLyricsStatus(`“${file.name}” is empty.`, 'error');
          return;
        }
        const parsed = parseLrc(text);
        state.candidates = [];
        state.selectedCandidateId = null;
        state.lowConfidenceSuggestions = false;
        updateCandidateSelect();
        if (parsed.lines.length > 0) {
          state.mode = 'synced';
          state.sourceLabel = file.name;
          state.lines = parsed.lines;
          state.autoFollow = true;
          if (parsed.offsetSec !== 0) {
            state.syncOffset = Math.round(parsed.offsetSec * 10) / 10;
            updateOffsetDisplay();
            setLyricsStatus(`Loaded ${parsed.lines.length} synced lines from “${file.name}” (applied [offset] ${formatOffset(state.syncOffset)}).`, 'info');
          } else {
            setLyricsStatus(`Loaded ${parsed.lines.length} synced lines from “${file.name}”.`, 'info');
          }
        } else {
          state.mode = 'static';
          state.sourceLabel = file.name;
          state.lines = parsePlainLyrics(text);
          setLyricsStatus(`No [mm:ss.xx] timestamps detected in “${file.name}” — showing in static reading mode.`, 'warning');
        }
        renderLyrics();
      } catch (err) {
        setLyricsStatus(`Could not read “${file.name}”: ${err.message}`, 'error');
      }
    });

    const openPasteModal = () => {
      dom.pasteError.hidden = true;
      dom.pasteError.textContent = '';
      dom.pasteDialog.showModal();
    };
    const setSourceMenuOpen = (open) => {
      dom.lyricsSourceMenu.hidden = !open;
      dom.lyricsSourceBtn.setAttribute('aria-expanded', String(open));
    };

    dom.lyricsSourceBtn.addEventListener('click', () => {
      setSourceMenuOpen(dom.lyricsSourceMenu.hidden);
    });

    dom.footerUploadBtn.addEventListener('click', () => {
      setSourceMenuOpen(false);
      dom.lrcFileInput.click();
    });

    dom.footerPasteBtn.addEventListener('click', () => {
      setSourceMenuOpen(false);
      openPasteModal();
    });

    document.addEventListener('click', (e) => {
      if (dom.lyricsSourceMenu.hidden) return;
      if (dom.lyricsSourceMenu.contains(e.target) || dom.lyricsSourceBtn.contains(e.target)) return;
      setSourceMenuOpen(false);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !dom.lyricsSourceMenu.hidden) {
        setSourceMenuOpen(false);
        dom.lyricsSourceBtn.focus();
      }
    });

    dom.emptyPasteBtn.addEventListener('click', openPasteModal);
    dom.pasteCloseBtn.addEventListener('click', () => dom.pasteDialog.close());
    dom.pasteCancelBtn.addEventListener('click', () => dom.pasteDialog.close());

    dom.pasteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = dom.pasteTextarea.value;
      if (!raw.trim()) {
        dom.pasteError.textContent = 'Please paste some lyrics text first.';
        dom.pasteError.hidden = false;
        dom.pasteTextarea.focus();
        return;
      }
      const wantLrc = dom.pasteParseLrc.checked;
      const parsedLrc = wantLrc ? parseLrc(raw) : { lines: [], offsetSec: 0 };
      state.candidates = [];
      state.selectedCandidateId = null;
      state.lowConfidenceSuggestions = false;
      updateCandidateSelect();
      if (wantLrc && parsedLrc.lines.length > 0) {
        state.mode = 'synced';
        state.sourceLabel = 'Pasted LRC';
        state.lines = parsedLrc.lines;
        state.autoFollow = true;
        if (parsedLrc.offsetSec !== 0) {
          state.syncOffset = Math.round(parsedLrc.offsetSec * 10) / 10;
          updateOffsetDisplay();
        }
        setLyricsStatus(`Loaded ${parsedLrc.lines.length} synced lines from pasted LRC.`, 'info');
      } else {
        state.mode = 'static';
        state.sourceLabel = 'Pasted';
        state.lines = parsePlainLyrics(raw);
        setLyricsStatus('Displaying pasted lyrics in static (unsynchronized) reading mode.', 'warning');
      }
      renderLyrics();
      dom.pasteDialog.close();
    });

    const openSearchModal = () => {
      if (state.currentTitle && !dom.manualQueryInput.value) {
        const hints = extractTitleHints(state.currentTitle, state.currentAuthor);
        dom.manualQueryInput.value = hints.queries[0] || state.currentTitle;
      }
      dom.searchDialog.showModal();
    };
    dom.searchLrclibBtn.addEventListener('click', openSearchModal);
    dom.suggestionsSearchBtn.addEventListener('click', openSearchModal);
    dom.searchCloseBtn.addEventListener('click', () => dom.searchDialog.close());
    dom.searchDoneBtn.addEventListener('click', () => dom.searchDialog.close());

    dom.manualSearchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runManualSearch(dom.manualQueryInput.value);
    });

    bindDialogLightDismissFallback();
  }

  // ---------- Init ----------

  function init() {
    if (window.location.protocol === 'file:') {
      dom.fileProtocolBanner.hidden = false;
    }
    state.showFurigana = loadBooleanPref(FURIGANA_STORAGE_KEY, true);
    state.replayLineOnResume = loadBooleanPref(REPLAY_STORAGE_KEY, false);
    if (dom.creditsFooter) {
      dom.creditsFooter.open = loadBooleanPref(CREDITS_OPEN_STORAGE_KEY, true);
    }
    renderRecentTracks();
    updateOffsetDisplay();
    updatePlayerStateBadge(-1);
    bindEvents();
    loadYouTubeIframeApi();
  }

  init();
})();
