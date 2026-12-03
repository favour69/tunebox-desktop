/* Tunebox. One page, no framework, no build step. */
const SEARCH = 'https://archive.org/advancedsearch.php';
const META = 'https://archive.org/metadata/';
const $ = id => document.getElementById(id);
const A1 = $('audio'), A2 = $('audioFx');
let audio = A1;
const ico = n => '<svg><use href="#i-' + n + '"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4.5v15L19 12z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 4.5h4v15H6zM14 4.5h4v15h-4z"/></svg>';
const PH = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#2a231e"/><circle cx="24" cy="24" r="13" fill="none" stroke="#6b5d50" stroke-width="2"/><circle cx="24" cy="24" r="4" fill="#bf4a1f"/></svg>');

let results = [], resultsHeading = '', lastQuery = null, itemView = null;
let source = 'all', audTracks = [], audHeading = '', allHeading = '', allNote = '';
const AUD = 'https://api.audius.co/v1';
let localTracks = [], savedTracks = [], savedIds = new Set(), playlists = [];
let queue = [], qi = -1, repeat = 'off', playToken = 0;
let view = 'browse', libSub = 'files', libSort = 'recent', openPl = null, sel = null, shown = [], shownCtx = '';
let curUrl = null, cur = null, backFn = null, toolFns = [];
let eq = { preset: 'Flat', gains: [0, 0, 0, 0, 0] };
const artBlobs = new Map(), artUrls = new Map();
/* Inside the Android app, a small native plugin lists the phone's music library. In a browser this stays off. */
const NATIVE = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
/* In the Windows app a small preload script offers folder scanning and nothing else. */
const DESK = !NATIVE && !!window.tuneboxDesktop;
const desk = x => x.replace(/Follow phone/g, 'Follow system').replace(/\bphones\b/g, 'PCs').replace(/\b[Pp]hone\b/g, 'PC');
/* Talks to the native plugin through the bridge Android injects, so no bundler or extra script is needed. */
const ML = NATIVE ? Object.fromEntries(['status', 'ask', 'scan', 'thumb', 'play', 'queue', 'toggle', 'pause', 'seek', 'skip', 'stop', 'state', 'eq', 'notif', 'download', 'fx', 'fxState', 'fxMic', 'fxOverlay'].map(m => [m, o => Capacitor.nativePromise('MusicLibrary', m, o || {})])) : null;
let devTracks = [], devState = 'idle';
const mine = () => (NATIVE || DESK) ? devTracks : localTracks;
/* In the Android app a native service plays the queue (so it keeps going with the screen off and shows the
   notification). nst mirrors what it last told us; the page only asks it to do things and polls for progress. */
let nst = { loaded: false, playing: false, index: -1, pos: 0, dur: 0 }, notifAsked = false, settleUntil = 0, lastNativeErr = '', polling = false, seeking = false;
const isPlaying = () => NATIVE ? !!nst.playing : !audio.paused;

/* ---------- storage: everything lives in this browser's IndexedDB ---------- */
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('tunebox', 2);
  r.onupgradeneeded = () => {
    const d = r.result;
    [['songs', 'id'], ['local', 'id'], ['lblobs', 'id'], ['lart', 'id'], ['playlists', 'id'], ['prefs', 'key']]
      .forEach(([n, k]) => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: k }); });
  };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = (store, mode, fn) => dbp.then(db => new Promise((res, rej) => {
  const t = db.transaction(store, mode), r = fn(t.objectStore(store));
  t.oncomplete = () => res(r && r.result); t.onerror = t.onabort = () => rej(t.error);
}));
const dbAll = s => tx(s, 'readonly', o => o.getAll());
const dbGet = (s, k) => tx(s, 'readonly', o => o.get(k));
const dbPut = (s, v) => tx(s, 'readwrite', o => o.put(v));
const dbDel = (s, k) => tx(s, 'readwrite', o => o.delete(k));
const getPref = async k => { const r = await dbGet('prefs', k); return r ? r.val : undefined; };
const setPref = (k, val) => dbPut('prefs', { key: k, val });

/* ---------- small helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => isFinite(s) && s > 0 ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '0:00';
const pad = n => String(n).padStart(2, '0');
const first = v => Array.isArray(v) ? v[0] : v;
const shuffled = a => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const imgOf = id => 'https://archive.org/services/img/' + encodeURIComponent(id);
const pageOf = id => 'https://archive.org/details/' + encodeURIComponent(id);
const fileUrl = (id, name) => 'https://archive.org/download/' + encodeURIComponent(id) + '/' + name.split('/').map(encodeURIComponent).join('/');
const licLabel = u => { if (!u) return ''; const m = /licenses\/([a-z-]+)\//i.exec(u); if (m) return 'CC ' + m[1].toUpperCase(); return /publicdomain/i.test(u) ? 'Public domain' : ''; };
const parseLen = v => { if (v == null) return 0; const s = String(v); return s.includes(':') ? s.split(':').reduce((a, p) => a * 60 + (+p || 0), 0) : Math.round(parseFloat(s) || 0); };
function toast(m, ms) { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', ms || 3200); }
const artUrl = id => { if (artUrls.has(id)) return artUrls.get(id); const b = artBlobs.get(id); if (!b) return ''; const u = URL.createObjectURL(b); artUrls.set(id, u); return u; };

/* A track is either a file on this phone ('local') or an Internet Archive file ('ia'). */
const keyOf = t => ({ local: 'L:', dev: 'D:', ia: 'A:', aud: 'U:' }[t.kind]) + t.id;
const snap = t => t.kind === 'local'
  ? { kind: 'local', id: t.id, title: t.title, artist: t.artist, album: t.album, dur: t.dur }
  : t.kind === 'dev'
    ? { kind: 'dev', id: t.id, uri: t.uri, mime: t.mime, albumId: t.albumId, title: t.title, artist: t.artist, album: t.album, dur: t.dur }
    : t.kind === 'aud'
      ? { kind: 'aud', id: t.id, title: t.title, artist: t.artist, album: t.album, img: t.img, stream: t.stream, dur: t.dur, page: t.page, dl: t.dl }
      : { kind: 'ia', id: t.id, item: t.item, title: t.title, artist: t.artist, album: t.album, img: t.img, stream: t.stream, dur: t.dur, lic: t.lic };
const artKey = t => t.kind === 'local' ? t.id : t.kind === 'dev' && t.albumId ? 'alb' + t.albumId : null;
const imgFor = t => (t.kind === 'ia' || t.kind === 'aud') ? (t.img || PH) : (artUrl(artKey(t)) || PH);

/* Cover art for songs on the phone arrives lazily, one album at a time, so the list shows up instantly. */
const thumbTried = new Set(), thumbQ = []; let thumbBusy = false;
function wantThumb(t) { if (ML && t.kind === 'dev' && t.albumId && !thumbTried.has(t.albumId) && !artBlobs.has('alb' + t.albumId)) { thumbTried.add(t.albumId); thumbQ.push(t.albumId); } }
async function pumpThumbs() {
  if (thumbBusy) return; thumbBusy = true;
  while (thumbQ.length) {
    const id = thumbQ.shift();
    try {
      const r = await ML.thumb({ albumId: id });
      if (r && r.data) {
        const blob = await (await fetch('data:image/jpeg;base64,' + r.data)).blob(), k = 'alb' + id;
        artBlobs.set(k, blob); dbPut('lart', { id: k, blob }).catch(() => {});
        const u = artUrl(k);
        document.querySelectorAll('img[data-alb="' + id + '"]').forEach(i => { i.src = u; });
        if (queue[qi] && String(queue[qi].albumId) === id) { $('cover').src = u; $('fcover').src = u; }
      }
    } catch {}
  }
  thumbBusy = false;
}
document.addEventListener('error', e => { const i = e.target; if (i && i.tagName === 'IMG' && i.src !== PH && i.id !== 'cover') i.src = PH; }, true);

/* ---------- bottom sheet (menus, prompts, sound) ---------- */
const sheet = $('sheet');
function openSheet(title, node) { $('stitle').textContent = title; $('sbody').replaceChildren(node); if (!sheet.open) sheet.showModal(); }
const closeSheet = () => { if (sheet.open) sheet.close(); };
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });
function menuSheet(title, items) {
  const box = document.createElement('div');
  items.filter(Boolean).forEach(([label, fn, cls]) => {
    const b = document.createElement('button');
    b.className = 'sh-item' + (cls ? ' ' + cls : ''); b.textContent = label;
    b.onclick = () => { closeSheet(); fn(); };
    box.appendChild(b);
  });
  openSheet(title, box);
}
function promptSheet(title, value, okLabel, cb) {
  const f = document.createElement('form'); f.className = 'sh-form';
  const i = document.createElement('input'); i.value = value || ''; i.maxLength = 60; i.autocomplete = 'off'; i.setAttribute('aria-label', title);
  const b = document.createElement('button'); b.className = 'go'; b.type = 'submit'; b.textContent = okLabel;
  f.append(i, b);
  f.onsubmit = e => { e.preventDefault(); const v = i.value.trim(); if (!v) return; closeSheet(); cb(v); };
  openSheet(title, f); setTimeout(() => { i.focus(); i.select(); }, 60);
}

/* ---------- Internet Archive ---------- */
async function getJson(url, what, who) {
  who = who || 'the Internet Archive';
  let r;
  try { r = await fetch(url); } catch { throw new Error('Couldn\u2019t reach ' + who + '. Check your connection and try again.'); }
  if (!r.ok) throw new Error(who.charAt(0).toUpperCase() + who.slice(1) + ' answered with an error (' + r.status + ') while ' + what + '.');
  try { return await r.json(); } catch { throw new Error(who.charAt(0).toUpperCase() + who.slice(1) + ' sent something unreadable while ' + what + '.'); }
}
async function searchAudius(query) {
  const q = query.trim(), base = { limit: '40', app_name: 'Tunebox' };
  const url = q ? AUD + '/tracks/search?' + new URLSearchParams({ query: q, ...base }) : AUD + '/tracks/trending?' + new URLSearchParams(base);
  const data = await getJson(url, 'searching', 'Audius');
  return (data.data || []).filter(d => d && d.id && d.is_streamable !== false && !(d.access && d.access.stream === false)).map(d => ({
    kind: 'aud', id: String(d.id), title: d.title || 'Untitled', artist: (d.user && d.user.name) || 'Unknown artist', album: 'Audius',
    img: (d.artwork && (d.artwork['480x480'] || d.artwork['150x150'])) || '',
    stream: AUD + '/tracks/' + encodeURIComponent(d.id) + '/stream?app_name=Tunebox', dur: +d.duration || 0, dl: d.is_downloadable === true,
    page: 'https://audius.co' + (d.permalink || '') }));
}
async function searchItems(query) {
  const clean = query.replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
  if (query && !clean) return [];
  const p = new URLSearchParams({
    q: clean ? '(' + clean.split(' ').join(' AND ') + ') AND mediatype:audio' : 'collection:netlabels AND mediatype:audio',
    fl: 'identifier,title,creator,licenseurl', sort: clean ? 'downloads desc' : 'week desc', rows: '40', page: '1', output: 'json'
  });
  const data = await getJson(SEARCH + '?' + p, 'searching');
  return ((data.response && data.response.docs) || []).map(d => ({ id: d.identifier, title: first(d.title) || d.identifier, creator: first(d.creator) || 'Unknown artist', lic: licLabel(first(d.licenseurl)) }));
}
async function itemTracks(id) {
  const meta = await getJson(META + encodeURIComponent(id), 'loading this item');
  const md = meta.metadata || {};
  let mp3 = (meta.files || []).filter(f => /\.mp3$/i.test(f.name));
  const full = mp3.filter(f => f.format !== '64Kbps MP3');
  if (full.length) mp3 = full;
  if (!mp3.length) throw new Error('This item has no MP3 files to play.');
  mp3.sort((a, b) => (parseInt(a.track) || 0) - (parseInt(b.track) || 0) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const lic = licLabel(first(md.licenseurl));
  return { title: first(md.title) || id, tracks: mp3.map(f => ({
    kind: 'ia', id: id + '/' + f.name, item: id,
    title: first(f.title) || f.name.split('/').pop().replace(/\.mp3$/i, ''),
    artist: first(f.creator) || first(f.artist) || first(md.creator) || 'Unknown artist',
    album: first(md.title) || id, img: imgOf(id), stream: fileUrl(id, f.name), dur: parseLen(f.length), lic })) };
}

/* ---------- list rendering ---------- */
const T = (label, fn, o) => ({ label, fn, ...o });
const BR = { br: true };
function setTools(items) {
  toolFns = items;
  $('tools').innerHTML = items.map((t, i) => t.br ? '<span class="br"></span>'
    : '<button data-ti="' + i + '"' + (t.primary ? ' data-p="1"' : '') + (t.on ? ' class="on"' : '') + '>' + esc(t.label) + '</button>').join('');
  $('tools').hidden = !items.length;
}
$('tools').addEventListener('click', e => { const b = e.target.closest('button'); if (b) toolFns[+b.dataset.ti].fn(); });
function setHeading(text, back) {
  backFn = back ? back.fn : null;
  $('heading').innerHTML = (back ? '<button id="back">\u2190 ' + esc(back.label) + '</button>' : '') + '<span>' + esc(text) + '</span>';
}
$('heading').addEventListener('click', e => { if (e.target.closest('#back') && backFn) backFn(); });

function rowHtml(t, i) {
  const isNow = shownCtx === 'queue' ? i === qi : !!(queue[qi] && keyOf(queue[qi]) === keyOf(t));
  const n = sel ? '<span class="n"><i class="box' + (sel.has(i) ? ' on' : '') + '"></i></span>' : '<span class="n">' + pad(i + 1) + '</span>';
  const kept = t.kind === 'ia' && savedIds.has(t.id);
  return '<div class="track' + (isNow ? ' now' : '') + '" data-i="' + i + '">' + n +
    '<img loading="lazy" src="' + esc(imgFor(t)) + '"' + (t.kind === 'dev' ? ' data-alb="' + esc(t.albumId) + '"' : '') + ' alt="">' +
    '<div class="meta"><b>' + esc(t.title) + '</b><span>' + esc(t.artist) + '</span></div>' +
    '<div class="acts"><span class="len">' + fmt(t.dur) + '</span>' +
    (t.kind === 'aud' && t.dl ? '<button data-a="dl" aria-label="Download ' + esc(t.title) + '">' + ico('keep') + '</button>' : '') +
    (t.kind === 'ia' ? '<button data-a="keep" aria-label="' + (kept ? 'Remove from this phone' : 'Save on this phone') + '" class="' + (kept ? 'saved' : '') + '">' + ico(kept ? 'kept' : 'keep') + '</button>' : '') +
    '<button data-a="more" aria-label="More for ' + esc(t.title) + '">' + ico('dots') + '</button></div></div>';
}
function renderTracks(list, ctx, emptyHtml) {
  shown = list; shownCtx = ctx;
  $('list').innerHTML = list.length ? list.map(rowHtml).join('') : '<div class="msg">' + emptyHtml + '</div>';
  if (ML) { list.forEach(wantThumb); pumpThumbs(); }
}
const itemRowHtml = (r, i) =>
  '<div class="track item" data-i="' + i + '"><span class="n">' + pad(i + 1) + '</span>' +
  '<img loading="lazy" src="' + esc(imgOf(r.id)) + '" alt="">' +
  '<div class="meta"><b>' + esc(r.title) + '</b><span>' + esc(r.creator) + (r.lic ? ' \u00b7 ' + esc(r.lic) : '') + '</span></div>' +
  '<div class="acts"><span class="go">' + ico('more') + '</span></div></div>';
/* One search, both catalogues: Audius songs first (they play straight away), then Internet Archive albums. */
function renderAll() {
  shown = audTracks; shownCtx = 'aud';
  let h = allNote ? '<div class="note">' + esc(allNote) + '</div>' : '';
  if (audTracks.length) h += '<div class="note">Songs from Audius</div>' + audTracks.map(rowHtml).join('');
  if (results.length) h += '<div class="note">Albums from the Internet Archive</div>' + results.map(itemRowHtml).join('');
  $('list').innerHTML = h && (audTracks.length || results.length) ? h : h + '<div class="msg">Nothing matched that search. Try another artist, song or genre.</div>';
  if (ML) { audTracks.forEach(wantThumb); pumpThumbs(); }
}
function renderResults() {
  shown = []; shownCtx = 'results';
  $('list').innerHTML = results.length ? results.map((r, i) =>
    '<div class="track item" data-i="' + i + '"><span class="n">' + pad(i + 1) + '</span>' +
    '<img loading="lazy" src="' + esc(imgOf(r.id)) + '" alt="">' +
    '<div class="meta"><b>' + esc(r.title) + '</b><span>' + esc(r.creator) + (r.lic ? ' \u00b7 ' + esc(r.lic) : '') + '</span></div>' +
    '<div class="acts"><span class="go">' + ico('more') + '</span></div></div>').join('')
    : '<div class="msg">Nothing matched that search. Try another artist, album or genre.</div>';
}

$('list').addEventListener('click', e => {
  const row = e.target.closest('.track'); if (!row || e.target.closest('a')) return;
  if (row.dataset.pl) { openPl = row.dataset.pl; sel = null; window.scrollTo(0, 0); return show(); }
  if (row.classList.contains('item')) return openItem(results[+row.dataset.i]);
  const i = +row.dataset.i, t = shown[i], btn = e.target.closest('button');
  if (btn) { const a = btn.dataset.a; if (a === 'keep') return toggleSaved(t); if (a === 'dl') return downloadFile(t); if (a === 'more') return openRowMenu(t, i); return; }
  if (sel) { sel.has(i) ? sel.delete(i) : sel.add(i); return show(); }
  if (shownCtx === 'queue') { qi = i; return playCurrent(); }
  playList(shown, i);
});

/* ---------- playback ---------- */
const BANDS = [60, 230, 910, 3600, 14000];
const PRESETS = { 'Flat': [0, 0, 0, 0, 0], 'Bass boost': [6, 3, 0, 0, 0], 'Vocals': [-2, 0, 3, 3, 0], 'Treble boost': [0, 0, 0, 3, 6], 'Loudness': [5, 2, 0, 2, 4] };
const eqActive = () => eq.gains.some(g => g !== 0);
/* The second player (with the equalizer chain) is used for songs held in memory when the equalizer is on, and on the PC
   whenever the colour effects are on, because the effects listen to that chain. */
const wantFxEl = s => (s.blob && eqActive()) || (DESK && fx.style !== 'off');
if (DESK) A2.crossOrigin = 'anonymous';
let ctx = null, filters = [], pre = null, an = null;
function ensureGraph() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
  const src = ctx.createMediaElementSource(A2);
  pre = ctx.createGain();
  filters = BANDS.map((f, i) => { const b = ctx.createBiquadFilter(); b.type = i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking'; b.frequency.value = f; b.Q.value = 1; return b; });
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.003; lim.release.value = 0.2;
  src.connect(pre); let n = pre; filters.forEach(f => { n.connect(f); n = f; }); n.connect(lim); lim.connect(ctx.destination);
  an = ctx.createAnalyser(); an.fftSize = 1024; an.minDecibels = -88; an.maxDecibels = -22; an.smoothingTimeConstant = 0.5; lim.connect(an);
  applyGains();
}
function applyGains() {
  if (!ctx) return;
  filters.forEach((f, i) => { f.gain.value = eq.gains[i]; });
  pre.gain.value = Math.pow(10, -Math.max(0, ...eq.gains) / 20);
}
function eqChanged() {
  applyGains(); setPref('eq', eq).catch(() => {});
  if (NATIVE) { ML.eq({ gains: eq.gains }).catch(() => {}); return; }
  const wantFx = !!(cur && wantFxEl(cur));
  if (cur && (audio === A2) !== wantFx) loadSrc(cur, audio.currentTime, !audio.paused);
}

async function resolveSrc(t) {
  if (t.kind === 'dev') {
    /* Read the file through the app's own origin into memory so seeking and the equalizer behave like any other local file. */
    try {
      const r = await fetch(NATIVE ? Capacitor.convertFileSrc(t.uri) : t.uri); if (!r.ok) return null;
      return { url: URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: t.mime || 'audio/mpeg' })), blob: true };
    } catch { return null; }
  }
  if (t.kind === 'local') { const r = await dbGet('lblobs', t.id); return r ? { url: URL.createObjectURL(r.blob), blob: true } : null; }
  if (t.kind === 'ia' && savedIds.has(t.id)) { const s = await dbGet('songs', t.id); if (s && s.blob) return { url: URL.createObjectURL(s.blob), blob: true }; }
  return { url: t.stream, blob: false };
}
function loadSrc(s, startAt, autoplay) {
  const el = wantFxEl(s) ? A2 : A1;
  if (el !== audio) { const old = audio; audio = el; old.pause(); old.removeAttribute('src'); old.load(); }
  const prev = curUrl; curUrl = s.blob ? s.url : null; cur = s;
  if (el === A2) { ensureGraph(); if (ctx.state === 'suspended') ctx.resume(); }
  audio.src = s.url;
  if (startAt > 0) audio.addEventListener('loadedmetadata', () => { audio.currentTime = startAt; }, { once: true });
  if (autoplay) { const p = audio.play(); if (p) p.catch(() => {}); }
  if (prev && prev !== s.url) URL.revokeObjectURL(prev);
}
function showNow(t) {
  $('cover').src = imgFor(t);
  const where = t.kind === 'aud' ? '<a href="' + esc(t.page || 'https://audius.co') + '" target="_blank" rel="noopener">Audius</a>' : t.kind !== 'ia' ? 'On this phone' : '<a href="' + esc(pageOf(t.item)) + '" target="_blank" rel="noopener">' + esc(t.lic || 'archive.org') + '</a>';
  $('np').innerHTML = '<b>' + esc(t.title) + '</b><span>' + esc(t.artist) + ' \u00b7 ' + where + '</span>';
  if ('mediaSession' in navigator) {
    try {
      const k = artKey(t), art = (t.kind !== 'ia' && t.kind !== 'aud') ? (k && artUrl(k) ? [{ src: artUrl(k), sizes: '192x192', type: 'image/jpeg' }] : []) : (t.img ? [{ src: t.img, sizes: '200x200' }] : []);
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album || '', artwork: art });
    } catch {}
  }
  syncFull();
}
function resetNow() { syncFull(); $('cover').removeAttribute('src'); $('np').innerHTML = '<b>Nothing playing</b><span>Tap a song to start</span>'; }
async function playCurrent(startAt, autoplay) {
  const t = queue[qi]; if (!t) return;
  const token = ++playToken;
  showNow(t);
  if (NATIVE) return nativePlay(startAt || 0, autoplay !== false);
  const s = await resolveSrc(t);
  if (token !== playToken) { if (s && s.blob) URL.revokeObjectURL(s.url); return; }
  if (!s) { toast('Tunebox no longer has that file. Skipping it.'); if (qi < queue.length - 1) { qi++; return playCurrent(); } return; }
  loadSrc(s, startAt || 0, autoplay !== false);
  persistQueue(); show();
}
const nItem = t => ({ uri: (t.kind === 'dev' ? t.uri : t.stream) || '', title: t.title || '', artist: t.artist || '', album: t.album || '', albumId: t.albumId || '' });
async function nativePlay(startAt, autoplay) {
  if (!notifAsked) { notifAsked = true; ML.notif().catch(() => {}); }
  settleUntil = Date.now() + 2500; lastNativeErr = '';
  try {
    await ML.play({ items: queue.map(nItem), index: qi, repeat, startMs: Math.round(startAt * 1000), autoplay });
    nst = { loaded: true, playing: autoplay, index: qi, pos: startAt * 1000, dur: 0 };
  } catch (e) { toast('Couldn\u2019t start that song.'); }
  setPlayIcon(!!nst.playing); persistQueue(); show();
}
function applyNst(s) {
  if (!s) return;
  nst = s; setPlayIcon(!!s.playing);
  const pos = s.pos / 1000, dur = s.dur / 1000;
  $('cur').textContent = fmt(pos); $('dur').textContent = fmt(dur);
  if (!full.hidden) { $('fcur').textContent = fmt(pos); $('fdur').textContent = fmt(dur); }
  if (dur > 0 && !seeking) {
    const v = (pos / dur) * 100;
    $('seek').value = v; $('seek').style.setProperty('--p', v + '%');
    if (!full.hidden) { $('fseek').value = v; $('fseek').style.setProperty('--p', v + '%'); }
  }
}
async function pollNative() {
  if (!NATIVE || polling) return;
  polling = true;
  try {
    const s = await ML.state();
    if (s.loaded && s.index >= 0 && s.index !== qi && s.index < queue.length && Date.now() > settleUntil) {
      qi = s.index; showNow(queue[qi]); persistQueue(); show();
    }
    if (s.error && s.error !== lastNativeErr) { lastNativeErr = s.error; toast(s.error + '. Skipped.'); }
    applyNst(s);
  } catch {}
  polling = false;
}
function haltAll() {
  if (NATIVE) { ML.stop().catch(() => {}); nst = { loaded: false, playing: false, index: -1, pos: 0, dur: 0 }; setPlayIcon(false); }
  else audio.pause();
}
if (NATIVE) setInterval(pollNative, 500);
function playList(list, i) { if (!list.length) return; queue = list.map(snap); qi = i; playCurrent(); }
function step(d, auto) {
  if (!queue.length) return;
  if (NATIVE) {
    if (!nst.loaded) { const n = qi + d; if (queue[n]) { qi = n; playCurrent(); } return; }
    settleUntil = 0;
    ML.skip({ dir: d }).then(s => { if (!s.moved) toast('That was the last song in the queue.'); pollNative(); }).catch(() => {});
    return;
  }
  if (auto && repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
  let n = qi + d;
  if (n >= queue.length) { if (repeat === 'all') n = 0; else { if (auto) { audio.pause(); return; } return toast('That was the last song in the queue.'); } }
  if (n < 0) n = repeat === 'all' ? queue.length - 1 : 0;
  qi = n; playCurrent();
}
$('next').onclick = () => step(1);
$('prev').onclick = () => {
  if ((NATIVE ? nst.pos / 1000 : audio.currentTime) > 3) { if (NATIVE) ML.seek({ ms: 0 }).then(applyNst).catch(() => {}); else audio.currentTime = 0; } else step(-1);
};
$('play').onclick = () => {
  if (NATIVE) {
    if (!nst.loaded) { if (queue[qi]) playCurrent(0, true); else toast('Pick a song first.'); return; }
    ML.toggle().then(applyNst).catch(() => {}); return;
  }
  if (!audio.getAttribute('src')) { if (queue[qi]) playCurrent(); else toast('Pick a song first.'); return; }
  audio.paused ? audio.play() : audio.pause();
};
[A1, A2].forEach(el => {
  el.addEventListener('play', () => { if (el === audio) setPlayIcon(true); });
  el.addEventListener('pause', () => { if (el === audio) setPlayIcon(false); });
  el.addEventListener('ended', () => { if (el === audio) step(1, true); });
  el.addEventListener('error', () => { if (el === audio && el.getAttribute('src')) toast('That song wouldn\u2019t load. Check your connection or try another.'); });
  el.addEventListener('timeupdate', () => {
    if (el !== audio) return;
    $('cur').textContent = fmt(el.currentTime); $('dur').textContent = fmt(el.duration);
    if (el.duration) { const v = (el.currentTime / el.duration) * 100; $('seek').value = v; $('seek').style.setProperty('--p', v + '%'); if (!full.hidden) { $('fseek').value = v; $('fseek').style.setProperty('--p', v + '%'); } }
    if (!full.hidden) { $('fcur').textContent = fmt(el.currentTime); $('fdur').textContent = fmt(el.duration); }
  });
});
[$('seek'), $('fseek')].forEach(sk => ['pointerdown', 'touchstart'].forEach(ev => sk.addEventListener(ev, () => { seeking = true; }, { passive: true })));
[$('seek'), $('fseek')].forEach(sk => ['pointerup', 'pointercancel', 'touchend', 'change'].forEach(ev => sk.addEventListener(ev, () => setTimeout(() => { seeking = false; }, 400))));
[$('seek'), $('fseek')].forEach(sk => sk.addEventListener('input', e => { sk.style.setProperty('--p', e.target.value + '%'); if (NATIVE) { if (nst.dur > 0) ML.seek({ ms: Math.round((e.target.value / 100) * nst.dur) }).catch(() => {}); return; } if (audio.duration) audio.currentTime = (e.target.value / 100) * audio.duration; }));

/* ---------- full-screen player ---------- */
const full = $('full');
function setPlayIcon(playing) {
  [$('play'), $('fplay')].forEach(b => { b.innerHTML = playing ? PAUSE : PLAY; b.setAttribute('aria-label', playing ? 'Pause' : 'Play'); });
}
function syncFull() {
  if (full.hidden) return;
  const t = queue[qi];
  $('ftitle').textContent = t ? t.title : 'Nothing playing';
  $('fartist').textContent = t ? t.artist + (t.album ? ' \u00b7 ' + t.album : '') : '';
  if (t) $('fcover').src = imgFor(t); else $('fcover').removeAttribute('src');
  $('frepeat').textContent = 'Repeat: ' + repeat;
  $('fcur').textContent = fmt(NATIVE ? nst.pos / 1000 : audio.currentTime); $('fdur').textContent = fmt(NATIVE ? nst.dur / 1000 : audio.duration);
}
function openFull() {
  if (!queue[qi]) return toast('Pick a song first.');
  full.hidden = false; document.body.style.overflow = 'hidden';
  try { history.pushState({ full: 1 }, ''); } catch {}
  syncFull(); fxPush();
  if (NATIVE && !fx.micOk && fx.style !== 'off') getPref('fxAsked').then(v => { if (!v) { setPref('fxAsked', 1).catch(() => {}); fxNeedMic(); } }).catch(() => {});
}
function closeFull(fromPop) {
  if (full.hidden) return;
  full.hidden = true; document.body.style.overflow = ''; fxPush();
  if (!fromPop && history.state && history.state.full) history.back();
}
window.addEventListener('popstate', () => closeFull(true));
$('cover').onclick = $('np').onclick = e => { if (!e.target.closest('a')) openFull(); };
$('fclose').onclick = () => closeFull();
$('fplay').onclick = () => $('play').onclick();
$('fprev').onclick = () => $('prev').onclick();
$('fnext').onclick = () => $('next').onclick();
$('frepeat').onclick = () => cycleRepeat();
$('fshuffle').onclick = () => shuffleUpcoming();
$('fqueue').onclick = () => { closeFull(); goTab('queue'); };
$('fsound').onclick = () => openSound();
$('ffx').onclick = () => openEffects();
$('fadd').onclick = () => { if (queue[qi]) choosePlaylist([queue[qi]]); };
if ('mediaSession' in navigator) {
  const ms = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
  ms('play', () => $('play').onclick()); ms('pause', () => audio.pause());
  ms('nexttrack', () => step(1)); ms('previoustrack', () => step(-1));
}

/* ---------- queue ---------- */
let pqT;
function persistQueue() {
  clearTimeout(pqT);
  pqT = setTimeout(() => {
    setPref('queue', { items: queue.map(snap), qi, repeat }).catch(() => {});
    if (NATIVE && nst.loaded) ML.queue({ items: queue.map(nItem), index: qi, repeat }).catch(() => {});
  }, 400);
}
function moveItem(arr, i, d) { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; }
function addNext(ts) {
  const at = qi < 0 ? 0 : qi + 1;
  queue.splice(at, 0, ...ts.map(snap));
  if (qi < 0) { qi = 0; showNow(queue[0]); }
  persistQueue(); toast(ts.length === 1 ? 'Playing next.' : ts.length + ' songs will play next.'); show();
}
function addEnd(ts) {
  queue.push(...ts.map(snap));
  if (qi < 0) { qi = 0; showNow(queue[0]); }
  persistQueue(); toast('Added ' + ts.length + (ts.length === 1 ? ' song' : ' songs') + ' to the queue.'); show();
}
function moveInQueue(i, d) { if (!moveItem(queue, i, d)) return; if (i === qi) qi += d; else if (i + d === qi) qi -= d; persistQueue(); show(); }
function removeFromQueue(i) {
  const wasCur = i === qi;
  queue.splice(i, 1); if (i < qi) qi--;
  if (wasCur) { if (queue[qi]) playCurrent(0, isPlaying()); else { haltAll(); qi = queue.length - 1; if (qi >= 0) showNow(queue[qi]); else resetNow(); } }
  persistQueue(); show();
}
function purgeKey(key) {
  const before = queue.slice(0, Math.max(qi, 0)).filter(t => keyOf(t) === key).length;
  const hadCur = queue[qi] && keyOf(queue[qi]) === key;
  queue = queue.filter(t => keyOf(t) !== key); qi -= before;
  if (hadCur) { haltAll(); if (qi >= queue.length) qi = queue.length - 1; if (qi >= 0) showNow(queue[qi]); else resetNow(); }
  persistQueue();
}
const cycleRepeat = () => { repeat = { off: 'all', all: 'one', one: 'off' }[repeat]; persistQueue(); show(); };
const shuffleUpcoming = () => { if (queue.length - qi < 3) return toast('Not enough songs after the current one.'); queue = queue.slice(0, qi + 1).concat(shuffled(queue.slice(qi + 1))); persistQueue(); show(); };
const clearUpcoming = () => { queue = qi >= 0 ? queue.slice(0, qi + 1) : []; persistQueue(); show(); toast('Cleared everything after this song.'); };

/* ---------- playlists ---------- */
const curPlaylist = () => playlists.find(p => p.id === openPl);
async function savePl(p) { p.updated = Date.now(); await dbPut('playlists', p); }
function newPlaylist(name) { const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, items: [], created: Date.now(), updated: Date.now() }; playlists.push(p); return p; }
async function addToPlaylist(p, ts) {
  const have = new Set(p.items.map(keyOf)); let n = 0;
  ts.forEach(t => { if (!have.has(keyOf(t))) { p.items.push(snap(t)); have.add(keyOf(t)); n++; } });
  await savePl(p);
  const dup = ts.length - n;
  toast(n ? 'Added ' + n + (n === 1 ? ' song' : ' songs') + ' to \u201c' + p.name + '\u201d.' + (dup ? ' ' + dup + ' already there.' : '') : 'Already in \u201c' + p.name + '\u201d.');
  show();
}
function choosePlaylist(ts) {
  const items = [['+ New playlist\u2026', () => promptSheet('Name the playlist', '', 'Make it', async n => { const p = newPlaylist(n); await addToPlaylist(p, ts); })]];
  playlists.slice().sort((a, b) => b.updated - a.updated).forEach(p => items.push([p.name + '  \u00b7  ' + p.items.length, () => addToPlaylist(p, ts)]));
  menuSheet(ts.length === 1 ? 'Add \u201c' + ts[0].title + '\u201d to\u2026' : 'Add ' + ts.length + ' songs to\u2026', items);
}
const newPlaylistPrompt = () => promptSheet('Name the playlist', '', 'Make it', async n => { const p = newPlaylist(n); await savePl(p); openPl = p.id; show(); });
async function removeFromPlaylist(p, i) { p.items.splice(i, 1); await savePl(p); show(); }
async function movePl(p, i, d) { if (moveItem(p.items, i, d)) { await savePl(p); show(); } }

/* ---------- saving Archive songs and downloading ---------- */
async function toggleSaved(t) {
  if (NATIVE) return downloadFile(t);
  if (savedIds.has(t.id)) {
    await dbDel('songs', t.id); savedIds.delete(t.id); savedTracks = savedTracks.filter(x => x.id !== t.id);
    toast('Removed from this phone.'); return show();
  }
  toast('Saving\u2026', 60000);
  try {
    const r = await fetch(t.stream);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    await dbPut('songs', { id: t.id, meta: snap(t), blob: await r.blob() });
    savedIds.add(t.id); savedTracks.push(snap(t)); toast('Saved. It will play without internet.'); show();
  } catch { toast('Couldn\u2019t save that one here. The download option may still work.'); }
}
const dlUrl = t => t.kind === 'aud' ? AUD + '/tracks/' + encodeURIComponent(t.id) + '/download?app_name=Tunebox' : t.stream;
async function downloadFile(t) {
  if (NATIVE) {
    /* The Android web view can't save files itself, so the native side writes it into Music/Tunebox. */
    toast('Downloading\u2026', 60000);
    try {
      await ML.download({ url: dlUrl(t), title: t.title, artist: t.artist, album: t.album || '' });
      toast('Saved to the Music/Tunebox folder on your phone.', 5000); scanDevice(true);
    } catch (e) { toast('Couldn\u2019t download that one: ' + ((e && e.message) || 'unknown error'), 6000); }
    return;
  }
  toast('Downloading\u2026', 60000);
  try {
    const s = savedIds.has(t.id) ? await dbGet('songs', t.id) : null;
    let blob = s && s.blob;
    if (!blob) { const r = await fetch(dlUrl(t)); if (!r.ok) throw new Error('HTTP ' + r.status); blob = await r.blob(); }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (t.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'song') + '.mp3';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Downloaded.');
    if (DESK) { toast('Saved to Music\\Tunebox.', 4000); setTimeout(() => scanDevice(true), 2500); }
  } catch { toast('The browser blocked the direct download. Opening the file instead.'); window.open(dlUrl(t), '_blank', 'noopener'); }
}

/* ---------- songs from the phone ---------- */
let importing = Promise.resolve();
const importFiles = files => (importing = importing.then(() => doImport(files)));
async function doImport(files) {
  let added = 0, dup = 0, bad = 0, full = false;
  const have = new Set(localTracks.map(t => t.id));
  for (let n = 0; n < files.length; n++) {
    const f = files[n];
    toast('Adding ' + (n + 1) + ' of ' + files.length + '\u2026', 60000);
    const id = f.name + '|' + f.size + '|' + f.lastModified;
    if (have.has(id)) { dup++; continue; }
    try {
      const tags = await readTags(f), dur = await probeDuration(f);
      if (dur < 0) { bad++; continue; }
      const ext = extOf(f.name);
      const meta = { id, kind: 'local', title: tags.title || nameToTitle(f.name), artist: tags.artist || 'Unknown artist', album: tags.album || '', dur, size: f.size, ext, added: Date.now() + n };
      await dbPut('lblobs', { id, blob: f.type ? f : new Blob([f], { type: MIMES[ext] || 'audio/mpeg' }) });
      await dbPut('local', meta);
      if (tags.art) { const th = await makeThumb(tags.art); if (th) { await dbPut('lart', { id, blob: th }); artBlobs.set(id, th); } }
      localTracks.push(meta); have.add(id); added++;
    } catch (err) { if (err && err.name === 'QuotaExceededError') { full = true; break; } bad++; }
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const bits = [];
  if (added) bits.push('Added ' + added + (added === 1 ? ' song' : ' songs'));
  if (dup) bits.push(dup + ' already in the library');
  if (bad) bits.push(bad + ' couldn\u2019t be read (this browser can\u2019t play that format)');
  if (full) bits.push('storage is full, so I stopped');
  toast((bits.join('. ') || 'Nothing added') + '.', 6000);
  libSub = 'files'; show();
}
$('pick').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) importFiles(files); });
async function removeLocal(t) {
  await Promise.all([dbDel('local', t.id), dbDel('lblobs', t.id), dbDel('lart', t.id)]);
  localTracks = localTracks.filter(x => x.id !== t.id); artBlobs.delete(t.id);
  purgeKey('L:' + t.id);
  for (const p of playlists) { const n = p.items.length; p.items = p.items.filter(x => keyOf(x) !== 'L:' + t.id); if (p.items.length !== n) await savePl(p); }
  toast('Removed. The file on your phone is untouched.'); show();
}
async function fillStorage() {
  const el = $('stor'); if (!el || !navigator.storage || !navigator.storage.estimate) return;
  try { const e = await navigator.storage.estimate(); el.textContent = 'Tunebox is using ' + Math.round(e.usage / 1048576) + ' MB of this browser\u2019s storage. It keeps its own copy of every song you add.'; } catch {}
}

/* ---------- menus ---------- */
function openRowMenu(t, i) {
  const ctx = shownCtx, items = [];
  if (ctx === 'queue') {
    items.push(['Move up', () => moveInQueue(i, -1)], ['Move down', () => moveInQueue(i, 1)],
      ['Play next', () => { const [x] = queue.splice(i, 1); if (i < qi) qi--; queue.splice(qi + 1, 0, x); persistQueue(); show(); }]);
  } else items.push(['Play next', () => addNext([t])], ['Add to queue', () => addEnd([t])]);
  items.push(['Add to a playlist\u2026', () => choosePlaylist([t])]);
  if (ctx === 'playlist') { const p = curPlaylist(); items.push(['Move up in this playlist', () => movePl(p, i, -1)], ['Move down in this playlist', () => movePl(p, i, 1)]); }
  if (t.kind === 'ia') items.push([savedIds.has(t.id) ? 'Remove from this phone' : 'Save on this phone', () => toggleSaved(t)], ['Download the MP3', () => downloadFile(t)]);
  if (t.kind === 'aud' && t.dl) items.push(['Download the file', () => downloadFile(t)]);
  if (ctx === 'queue') items.push(['Remove from queue', () => removeFromQueue(i), 'danger']);
  if (ctx === 'playlist') items.push(['Remove from this playlist', () => removeFromPlaylist(curPlaylist(), i), 'danger']);
  if (t.kind === 'local' && ctx === 'library') items.push(['Remove from Tunebox', () => removeLocal(t), 'danger']);
  menuSheet(t.title, items);
}
function toggleSelect() { sel = sel ? null : new Set(); show(); }
function renderSel() {
  const bar = $('selbar');
  if (!sel) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = '<span>' + sel.size + ' picked</span><button data-s="all">All</button><button data-s="pl">To playlist</button><button data-s="q">To queue</button><button data-s="x">Done</button>';
}
$('selbar').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const s = b.dataset.s;
  if (s === 'x') { sel = null; return show(); }
  if (s === 'all') { sel = new Set(shown.map((_, i) => i)); return show(); }
  const ts = [...sel].sort((a, c) => a - c).map(i => shown[i]);
  if (!ts.length) return toast('Tick some songs first.');
  sel = null; show();
  if (s === 'q') addEnd(ts); else choosePlaylist(ts);
});

/* ---------- the phone's own music (Android app only) ---------- */
async function scanDesktop(quiet) {
  try {
    if (!quiet) toast('Looking through your music folders\u2026', 60000);
    const r = await window.tuneboxDesktop.scan();
    devTracks = (r.tracks || []).map(x => ({ kind: 'dev', id: x.id, uri: x.uri, mime: x.mime, albumId: x.albumId, title: x.title, artist: x.artist, album: x.album, dur: x.dur || 0, added: x.added || 0 }));
    for (const [id, data] of Object.entries(r.art || {})) { if (!artBlobs.has('alb' + id)) artBlobs.set('alb' + id, await (await fetch(data)).blob()); }
    devState = 'ready';
    if (!quiet) toast(devTracks.length + (devTracks.length === 1 ? ' song' : ' songs') + ' found.');
    if (view === 'library') show();
  } catch (e) { devState = 'error'; if (!quiet) toast('Couldn\u2019t read your music: ' + ((e && e.message) || 'unknown error')); if (view === 'library') show(); }
}
async function openFolders() {
  const list = await window.tuneboxDesktop.folders();
  menuSheet('Folders Tunebox looks in', [
    ...list.map(f => ['Stop looking in ' + f, async () => { await window.tuneboxDesktop.removeFolder(f); scanDevice(false); }, 'danger']),
    ['Add a folder\u2026', async () => { const b = list.length; const n = await window.tuneboxDesktop.addFolder(); if (n.length !== b) scanDevice(false); }]
  ]);
}
async function scanDevice(quiet) {
  if (DESK) return scanDesktop(quiet);
  if (!ML) return;
  try {
    let p = await ML.status();
    if (p.audio !== 'granted') { if (quiet) return; p = await ML.ask(); }
    if (p.audio !== 'granted') { devState = 'denied'; if (view === 'library') show(); return; }
    if (!quiet) toast('Looking through your music\u2026', 60000);
    const r = await ML.scan();
    devTracks = (r.tracks || []).map(x => ({ kind: 'dev', id: String(x.id), uri: x.uri, mime: x.mime, albumId: String(x.albumId || ''), title: x.title, artist: x.artist, album: x.album, dur: (x.duration || 0) / 1000, added: (x.added || 0) * 1000 }));
    devState = 'ready';
    if (!quiet) toast(devTracks.length + (devTracks.length === 1 ? ' song' : ' songs') + ' found.');
    if (view === 'library') show();
  } catch (e) { devState = 'error'; if (!quiet) toast('Couldn\u2019t read your music: ' + ((e && e.message) || 'unknown error')); if (view === 'library') show(); }
}

/* ---------- theme ---------- */
function openTheme() {
  const box = document.createElement('div'), seg = document.createElement('div'), sw = document.createElement('div'), note = document.createElement('p');
  seg.className = 'seg'; sw.className = 'swatches'; note.className = 'sh-note';
  const draw = () => {
    const st = Theme.get();
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === st.mode));
    sw.querySelectorAll('button').forEach((b, i) => { b.classList.toggle('on', i === st.accent); b.setAttribute('aria-pressed', i === st.accent); b.style.background = Theme.isDark() ? Theme.ACCENTS[i].d : Theme.ACCENTS[i].l; });
    note.textContent = 'Accent: ' + Theme.ACCENTS[st.accent].name + '. Your pick is remembered on this phone.';
  };
  [['dark', 'Dark'], ['light', 'Light'], ['system', 'Follow phone']].forEach(([m, label]) => {
    const b = document.createElement('button'); b.textContent = label; b.dataset.m = m;
    b.onclick = () => { Theme.set({ mode: m }); draw(); }; seg.appendChild(b);
  });
  Theme.ACCENTS.forEach((a, i) => {
    const b = document.createElement('button'); b.className = 'sw'; b.setAttribute('aria-label', a.name);
    b.onclick = () => { Theme.set({ accent: i }); draw(); }; sw.appendChild(b);
  });
  box.append(seg, sw, note); openSheet('Theme', box); draw();
}

/* ---------- effects (Android app only: the web page never gets to hear the audio) ---------- */
let fx = { style: 'edge', palette: 0, sens: 1, overlay: false, inMode: 'player', micOk: false, overlayOk: false, err: '' };
let fxShown = null, fxRedraw = null;
if (DESK) { fx.micOk = true; fx.overlayOk = true; }
async function fxLoad() {
  if (DESK) { try { const s = await getPref('fxweb'); if (s) Object.assign(fx, s); } catch {} return; }
  if (!NATIVE) return; try { Object.assign(fx, await ML.fxState()); } catch {} }
async function fxSet(o) {
  if (DESK) {
    Object.assign(fx, o);
    setPref('fxweb', { style: fx.style, palette: fx.palette, sens: fx.sens, inMode: fx.inMode }).catch(() => {});
    if (cur) { const w = wantFxEl(cur); if ((audio === A2) !== w) loadSrc(cur, audio.currentTime, !audio.paused); }
    return fxKick();
  }
  if (!NATIVE) return;
  try { Object.assign(fx, await ML.fx(o)); } catch (e) { toast('Couldn’t change that: ' + ((e && e.message) || 'unknown error')); }
}
// Tells the phone whether the in-app layer should be showing right now (it is only wanted on the player screen by default).
function fxPush() {
  if (DESK) return fxKick();
  if (!NATIVE) return;
  const want = fx.inMode === 'all' || (fx.inMode === 'player' && !full.hidden);
  if (want === fxShown) return;
  fxShown = want; ML.fx({ inShow: want }).catch(() => {});
}
async function fxNeedMic() {
  if (!NATIVE || fx.micOk || fx.style === 'off') return;
  try { Object.assign(fx, await ML.fxMic()); } catch {}
  if (!fx.micOk) toast('Without the microphone permission the effects stay still. You can allow it in Android Settings, under Apps, Tunebox.', 6000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && NATIVE) fxLoad().then(() => { if (fxRedraw && sheet.open) fxRedraw(); }); });


/* ---------- the same effects on the PC, painted on a canvas from the analyser ---------- */
const FXPAL = [['#e53935', '#43a047', '#1e88e5', '#fdd835', '#ec407a', '#26c6da'], ['#00b0ff', '#29b6f6', '#26c6da', '#4fc3f7', '#80d8ff', '#b3e5fc'],
  ['#ff4081', '#f06292', '#ff80ab', '#e91e63', '#ff8a80', '#f8bbd0'], ['#ff6d00', '#ffab00', '#ff3d00', '#ffd740', '#dd2c00', '#ff9e80']];
const FXB = 32, fxSm = new Float32Array(FXB), fxBub = Array.from({ length: 90 }, () => ({ l: 0 }));
let fxRaf = 0, fxLast = 0, fxPhase = 0, fxEn = 0, fxPrev = 0, fxAcc = 0;
const fxWebVisible = () => DESK && fx.style !== 'off' && audio === A2 && !audio.paused && !!an && (fx.inMode === 'all' || (fx.inMode === 'player' && !full.hidden));
function fxKick() { if (DESK && !fxRaf) fxRaf = requestAnimationFrame(fxFrame); }
[A1, A2].forEach(a => a.addEventListener('play', fxKick));
function fxFrame(now) {
  fxRaf = 0;
  const cv = $('fxc');
  if (!fxWebVisible()) { cv.hidden = true; fxLast = 0; return; }
  cv.hidden = false;
  const W = innerWidth, H = innerHeight, r = devicePixelRatio || 1;
  if (cv.width !== Math.round(W * r) || cv.height !== Math.round(H * r)) { cv.width = Math.round(W * r); cv.height = Math.round(H * r); }
  const c = cv.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, W, H);
  const dt = fxLast ? Math.min(0.05, (now - fxLast) / 1000) : 0.016; fxLast = now; fxPhase += dt;
  const bins = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(bins);
  const top = bins.length * 0.55, gain = [0.7, 1, 1.45][fx.sens] || 1;
  let e = 0;
  for (let b = 0; b < FXB; b++) {
    let lo = 1 + Math.floor(top * (b / FXB) ** 2), hi = 1 + Math.floor(top * ((b + 1) / FXB) ** 2);
    if (hi <= lo) hi = lo + 1;
    let pk = 0; for (let k = lo; k < hi && k < bins.length; k++) if (bins[k] > pk) pk = bins[k];
    const v = Math.min(1, (pk / 255) * gain * (1 + 0.5 * b / FXB));
    const s = fxSm[b]; fxSm[b] = v > s ? s + (v - s) * 0.65 : Math.max(v, s - dt * 2.4);
    if (b < 6) e += fxSm[b];
  }
  fxPrev = fxEn; fxEn = e / 6;
  const pal = FXPAL[fx.palette] || FXPAL[0];
  ({ bubbles: fxBubbles, columns: fxColumns, wave: fxWave }[fx.style] || fxEdge)(c, W, H, pal, dt);
  fxRaf = requestAnimationFrame(fxFrame);
}
function fxEdge(c, w, h, pal) {
  const maxLen = Math.min(w, h) * 0.15, nv = 34, nh = Math.max(14, Math.round(nv * w / h));
  for (let side = 0; side < 4; side++) {
    const vert = side < 2, n = vert ? nv : nh, step = (vert ? h : w) / n;
    for (let i = 0; i < n; i++) {
      const u = Math.abs((n === 1 ? 0 : i / (n - 1)) * 2 - 1), band = Math.floor((vert ? 1 - u : u) * (FXB - 1));
      const len = 2 + Math.pow(fxSm[band], 1.3) * maxLen, pos = (i + 0.5) * step, bs = step * 0.9;
      c.fillStyle = pal[(i + side * 2) % pal.length]; c.beginPath();
      if (side === 0) { c.moveTo(0, pos - bs / 2); c.lineTo(len, pos); c.lineTo(0, pos + bs / 2); }
      else if (side === 1) { c.moveTo(w, pos - bs / 2); c.lineTo(w - len, pos); c.lineTo(w, pos + bs / 2); }
      else if (side === 2) { c.moveTo(pos - bs / 2, 0); c.lineTo(pos, len); c.lineTo(pos + bs / 2, 0); }
      else { c.moveTo(pos - bs / 2, h); c.lineTo(pos, h - len); c.lineTo(pos + bs / 2, h); }
      c.fill();
    }
  }
}
function fxBubbles(c, w, h, pal, dt) {
  fxAcc += fxEn * 70 * dt; if (fxEn - fxPrev > 0.10) fxAcc += 6;
  for (const p of fxBub) {
    if (fxAcc < 1) break;
    if (p.l > 0) continue;
    const side = Math.floor(Math.random() * 4), sp = 25 + Math.random() * 55, dr = (Math.random() - 0.5) * 40;
    p.r = (3 + Math.random() * 7) * (0.7 + fxEn * 0.8); p.l = 1; p.c = pal[Math.floor(Math.random() * pal.length)];
    if (side === 0) { p.x = 0; p.y = Math.random() * h; p.vx = sp; p.vy = dr; }
    else if (side === 1) { p.x = w; p.y = Math.random() * h; p.vx = -sp; p.vy = dr; }
    else if (side === 2) { p.x = Math.random() * w; p.y = 0; p.vx = dr; p.vy = sp; }
    else { p.x = Math.random() * w; p.y = h; p.vx = dr; p.vy = -sp; }
    fxAcc -= 1;
  }
  if (fxAcc > 8) fxAcc = 8;
  for (const p of fxBub) {
    if (p.l <= 0) continue;
    p.l -= dt * 0.55; p.x += p.vx * dt; p.y += p.vy * dt; if (p.l <= 0) continue;
    c.globalAlpha = Math.min(1, p.l * 1.4) * 0.85; c.fillStyle = p.c; c.beginPath(); c.arc(p.x, p.y, p.r, 0, 6.2832); c.fill();
    c.globalAlpha = Math.min(1, p.l) * 0.35; c.fillStyle = '#fff'; c.beginPath(); c.arc(p.x - p.r * 0.3, p.y - p.r * 0.3, p.r * 0.28, 0, 6.2832); c.fill();
  }
  c.globalAlpha = 0.6; const cw = w / FXB;
  for (let i = 0; i < FXB; i++) { c.fillStyle = pal[i % pal.length]; const hh = 1.5 + fxSm[i] * 14; c.fillRect(i * cw + cw * 0.2, h - hh, cw * 0.6, hh); }
  c.globalAlpha = 1;
}
function fxColumns(c, w, h, pal) {
  const cw = w / FXB, seg = 6, gap = 2.5, maxH = h * 0.24;
  for (let i = 0; i < FXB; i++) {
    c.fillStyle = pal[Math.min(pal.length - 1, Math.floor(i * pal.length / FXB))];
    const rows = Math.floor(fxSm[i] * maxH / (seg + gap));
    for (let r = 0; r <= rows; r++) { c.globalAlpha = r === rows ? 1 : 0.85; c.fillRect(i * cw + cw * 0.14, h - r * (seg + gap) - seg, cw * 0.72, seg); }
  }
  c.globalAlpha = 1;
}
function fxWave(c, w, h, pal) {
  const M = 150, per = 2 * (w + h), amp = Math.min(w, h) * 0.10;
  c.lineJoin = 'round';
  for (let layer = 0; layer < 3; layer++) {
    c.beginPath();
    for (let i = 0; i < M; i++) {
      const s = i / M * per; let x, y, nx, ny;
      if (s < w) { x = s; y = 0; nx = 0; ny = 1; } else if (s < w + h) { x = w; y = s - w; nx = -1; ny = 0; }
      else if (s < 2 * w + h) { x = w - (s - w - h); y = h; nx = 0; ny = -1; } else { x = 0; y = h - (s - 2 * w - h); nx = 1; ny = 0; }
      const t = i / M, band = Math.floor(Math.abs(Math.sin(t * Math.PI * 4 + layer * 1.3)) * (FXB - 1));
      const wob = 0.75 + 0.25 * Math.sin(fxPhase * (1.2 + layer * 0.5) + t * 25 + layer * 2);
      const off = 2 + fxSm[band] * amp * wob * (0.55 + 0.22 * layer);
      i ? c.lineTo(x + nx * off, y + ny * off) : c.moveTo(x + nx * off, y + ny * off);
    }
    c.closePath(); c.lineWidth = 3.2 - layer * 0.7; c.strokeStyle = pal[(layer * 2) % pal.length]; c.globalAlpha = layer ? 0.75 : 1; c.stroke();
  }
  c.globalAlpha = 1;
}

function openEffects() {
  if (!NATIVE && !DESK) {
    const p = document.createElement('p'); p.className = 'sh-note';
    p.textContent = 'The colour effects only work in the Android app. A web page can’t listen to music coming from another site, and it can’t draw over other apps either. Install the app from the Releases page to get them.';
    return openSheet('Effects', p);
  }
  const box = document.createElement('div'), note = document.createElement('p');
  note.className = 'sh-note';
  const groups = [
    ['Effect', 'style', [['off', 'Off'], ['edge', 'Edge spikes'], ['bubbles', 'Bubbles'], ['columns', 'Columns'], ['wave', 'Wave']]],
    ['Colours', 'palette', [[0, 'Rainbow'], [1, 'Ocean'], [2, 'Rose'], [3, 'Ember']]],
    ['How strong', 'sens', [[0, 'Gentle'], [1, 'Normal'], [2, 'Strong']]],
    ['Inside Tunebox', 'inMode', [['off', 'Off'], ['player', 'Player screen'], ['all', 'Everywhere']]],
    ['Over other apps', 'overlay', [[false, 'Off'], [true, 'On']]]
  ].filter(g => NATIVE || g[1] !== 'overlay');
  const rows = [];
  groups.forEach(([title, key, opts]) => {
    const h = document.createElement('h4'); h.className = 'sh-h'; h.textContent = title;
    const row = document.createElement('div'); row.className = 'presets';
    opts.forEach(([val, label]) => {
      const b = document.createElement('button'); b.textContent = label;
      b.onclick = async () => {
        if (key === 'style') { await fxSet({ style: val }); await fxNeedMic(); }
        else if (key === 'overlay') {
          await fxSet({ overlay: val });
          if (val) { await fxNeedMic(); if (!fx.overlayOk) { toast('Turn on “Display over other apps” for Tunebox, then come back.', 5000); ML.fxOverlay().catch(() => {}); } }
        }
        else if (key === 'inMode') { await fxSet({ inMode: val }); fxShown = null; fxPush(); }
        else await fxSet({ [key]: val });
        draw();
      };
      row.appendChild(b); rows.push({ key, val, b });
    });
    box.append(h, row);
  });
  const draw = () => {
    rows.forEach(r => r.b.classList.toggle('on', fx[r.key] === r.val));
    const bits = [];
    if (NATIVE && fx.style !== 'off' && !fx.micOk) bits.push('The effects are waiting for the microphone permission. Android only lets an app read the sound of its own player if it holds that permission. Tunebox never records anything.');
    if (NATIVE && fx.overlay && !fx.overlayOk) bits.push('“Over other apps” is waiting for you to allow “Display over other apps” for Tunebox in Android Settings.');
    if (fx.err) bits.push(fx.err);
    bits.push(NATIVE ? 'The effects react to what Tunebox is playing, not to other apps\u2019 sound. Over other apps, they show only while Tunebox is playing in the background.' : 'The effects react to what Tunebox is playing. They can\u2019t float over other windows on the PC.');
    note.textContent = bits.join(' ');
  };
  fxRedraw = () => fxLoad().then(draw);
  box.appendChild(note); openSheet('Effects', box); draw();
}

/* ---------- sound ---------- */
function openSound() {
  const box = document.createElement('div'), presets = document.createElement('div'), sliders = document.createElement('div');
  presets.className = 'presets';
  const refresh = () => {
    presets.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === eq.preset));
    sliders.querySelectorAll('input').forEach((inp, i) => { inp.value = eq.gains[i]; inp.nextElementSibling.textContent = (eq.gains[i] > 0 ? '+' : '') + eq.gains[i] + ' dB'; });
  };
  Object.keys(PRESETS).forEach(name => {
    const b = document.createElement('button'); b.textContent = name;
    b.onclick = () => { eq.preset = name; eq.gains = PRESETS[name].slice(); refresh(); eqChanged(); };
    presets.appendChild(b);
  });
  BANDS.forEach((f, i) => {
    const row = document.createElement('label'); row.className = 'band';
    const nm = document.createElement('span'); nm.textContent = f >= 1000 ? (f / 1000) + ' kHz' : f + ' Hz';
    const inp = document.createElement('input'); inp.type = 'range'; inp.min = -9; inp.max = 9; inp.step = 1;
    const val = document.createElement('em');
    row.append(nm, inp, val); sliders.appendChild(row);
    inp.oninput = () => { eq.gains[i] = +inp.value; eq.preset = Object.keys(PRESETS).find(k => PRESETS[k].every((g, j) => g === eq.gains[j])) || 'Custom'; refresh(); eqChanged(); };
  });
  const note = document.createElement('p'); note.className = 'sh-note';
  note.textContent = 'Your own files play exactly as they are until you move a slider. The equalizer works on songs from your phone and ones saved here. Archive songs that are still streaming skip it, because the browser won\u2019t let a page reshape audio from another site.';
  box.append(presets, sliders, note); openSheet('Sound', box); refresh();
}

/* ---------- views ---------- */
const ABOUT = `<div class="about">
<h2>I made this for myself.</h2>
<p>I wanted music on my phone without paying for a streaming plan. So Tunebox plays three things: free music from the Internet Archive, independent artists on Audius, and the songs already sitting on your phone. That's the whole idea. One user so far, and it's me.</p>
<p>There's no account and no server of mine. Songs you add are copied into this browser's storage on your phone, and the playlists and queue live there too. The only thing that leaves the phone is a search, which goes straight to archive.org.</p>
<div class="sticky"><h3>Not for you if</h3><ul>
<li>You want this month's hits. Archive and Audius music is mostly independent, older, or live recordings, and I can't stream the rest. SoundCloud wants a paid plan before it hands out API keys, so it isn't here.</li>
<li>You want playlists on two phones. They live in one browser. Clear the site's data and they're gone.</li>
<li>You want it to find your music by itself. Browsers can't scan folders, so you pick the files.</li>
<li>You want the equalizer on everything. It only touches songs from your phone and ones you saved.</li>
<li>You want the colour effects to dance to other apps. They only follow Tunebox's own playback, and they only exist in the Android app.</li></ul></div>
<h3>Sound, honestly</h3>
<p>Files from your phone play exactly as they are. No re-encoding, no loudness tricks. The equalizer stays off until you move a slider. Songs from the Archive are whatever the uploader gave them, so some sound great and some are rough.</p>
<h3>What changed</h3>
<ol class="log">
<li><time>3 Dec 2026</time><span>Windows app. It reads your Music folder by itself (you can add more folders), shows tags and cover art, and has the same colour effects. The page was stretched edge to edge on a wide screen and looked wrong, so it now sits in one centred column. The effects on PC only run inside the Tunebox window; I haven't found a safe way to float them over other windows.</span></li>
<li><time>28 Nov 2026</time><span>Colour effects that move with the song: edge spikes, bubbles, columns and a wave. They show on the player screen, and you can turn on a version that floats over other apps while Tunebox plays in the background. Android app only. I couldn't test it on a real phone before sending it, so the strength setting is there in case my guess at the loudness is off.</span></li>
<li><time>23 Nov 2026</time><span>Audius as a second place to search, with its trending tracks. One search now looks in both places at once; the buttons above the results narrow it down.</span></li>
<li><time>22 Nov 2026</time><span>Theme picker: dark, light or follow the phone, plus six accent colours. The Android app lists the music on the phone by itself and keeps playing with the screen off, with a notification you can control.</span></li>
<li><time>21 Nov 2026</time><span>Plays songs from your phone, with tags and cover art. A queue you can rearrange. Playlists. An equalizer. This page.</span></li>
<li><time>4 Nov 2026</time><span>Dropped Jamendo for the Internet Archive. Jamendo wanted a client ID before it showed any music. The Archive doesn't.</span></li>
<li><time>4 Nov 2026</time><span>v1 went up just after midnight. It was purple, with emoji for buttons. I redid it the same day.</span></li>
</ol>
<h3>Not built yet</h3>
<p>A sleep timer. Dragging to reorder (use the \u22ef menu for now). A way to export playlists. Lyrics.</p>
<h3>Say hi</h3>
<p>I'm Isaac. Find me on <a href="https://github.com/favour69" target="_blank" rel="noopener">GitHub as favour69</a>.</p>
</div>`;

function browseView() {
  if (itemView) {
    setHeading(itemView.title, { label: 'Results', fn: () => { itemView = null; sel = null; show(); window.scrollTo(0, 0); } });
    setTools([T('Play all', () => playList(itemView.tracks, 0), { primary: true }), T('Shuffle', () => playList(shuffled(itemView.tracks), 0)), T('Download all', async () => { for (const x of itemView.tracks) await downloadFile(x); }), T(sel ? 'Stop selecting' : 'Select songs', toggleSelect)]);
    return renderTracks(itemView.tracks, 'ia', 'This item has no songs.');
  }
  if (source === 'all') {
    setHeading(allHeading);
    setTools([...sourceTools(), T('Play the songs', () => playList(audTracks, 0), { primary: true }), T('Shuffle', () => playList(shuffled(audTracks), 0)), T(sel ? 'Stop selecting' : 'Select songs', toggleSelect)]);
    return renderAll();
  }
  if (source === 'aud') {
    setHeading(audHeading);
    setTools([...sourceTools(), T('Play all', () => playList(audTracks, 0), { primary: true }), T('Shuffle', () => playList(shuffled(audTracks), 0)), T(sel ? 'Stop selecting' : 'Select songs', toggleSelect)]);
    return renderTracks(audTracks, 'aud', 'Nothing matched that search on Audius. Try another artist or song name.');
  }
  setHeading(resultsHeading); setTools(sourceTools()); renderResults();
}
const sourceTools = () => [T('All', () => setSource('all'), { on: source === 'all' }), T('Internet Archive', () => setSource('ia'), { on: source === 'ia' }), T('Audius', () => setSource('aud'), { on: source === 'aud' }), BR];
function setSource(x) { if (x === source) return; source = x; sel = null; itemView = null; setPref('source', x).catch(() => {}); loadResults(); }
function libraryView() {
  setHeading('Your music');
  const sub = [T('On this phone \u00b7 ' + mine().length, () => { libSub = 'files'; sel = null; show(); }, { on: libSub === 'files' }),
    T('Saved from Archive \u00b7 ' + savedTracks.length, () => { libSub = 'saved'; sel = null; show(); }, { on: libSub === 'saved' }), BR];
  if (libSub === 'saved') {
    setTools([...sub, T('Shuffle', () => playList(shuffled(savedTracks), 0)), T(sel ? 'Stop selecting' : 'Select songs', toggleSelect)]);
    return renderTracks(savedTracks, 'saved', '<b>Nothing saved yet.</b> Open an album in Browse and tap the bookmark on a song. It will play here without internet.');
  }
  const q = $('q').value.trim().toLowerCase();
  let list = mine().slice();
  if (q) list = list.filter(t => (t.title + ' ' + t.artist + ' ' + t.album).toLowerCase().includes(q));
  list.sort({ recent: (a, b) => b.added - a.added, title: (a, b) => a.title.localeCompare(b.title), artist: (a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title) }[libSort]);
  const sortLabel = { recent: 'Newest first', title: 'Title A\u2013Z', artist: 'Artist A\u2013Z' }[libSort];
  const addBtn = DESK ? T('Music folders', openFolders, { primary: true }) : NATIVE ? T(devState === 'ready' ? 'Rescan my music' : 'Find my music', () => scanDevice(false), { primary: true }) : T('Add songs from this phone', () => $('pick').click(), { primary: true });
  setTools([...sub, addBtn, ...(DESK ? [T('Rescan', () => scanDevice(false))] : []), T(sortLabel, () => { libSort = { recent: 'title', title: 'artist', artist: 'recent' }[libSort]; show(); }),
    T('Shuffle', () => playList(shuffled(list), 0)), T(sel ? 'Stop selecting' : 'Select songs', toggleSelect)]);
  const emptyMsg = DESK ? '<b>No songs found yet.</b> Tunebox looks through your Music folder by itself. If your songs live somewhere else, tap \u201cMusic folders\u201d and add that folder (D:\\Songs, say). Then tap \u201cRescan\u201d.'
    : !NATIVE ? '<b>No songs from your phone yet.</b> Tap \u201cAdd songs from this phone\u201d, open your music folder, and long-press to pick several at once. Tunebox keeps its own copy, so the originals stay where they are.'
    : devState === 'denied' ? '<b>Android said no.</b> Tunebox can\u2019t see your music until you allow \u201cMusic and audio\u201d for it: Settings, Apps, Tunebox, Permissions. Then tap \u201cFind my music\u201d.'
    : devState === 'error' ? '<b>Something went wrong reading your music.</b> Tap \u201cFind my music\u201d to try again.'
    : devState === 'ready' ? '<b>No songs found.</b> Tunebox lists music Android has already indexed. Songs you just copied over can take a minute to appear. Tap \u201cRescan my music\u201d.'
    : '<b>Tunebox hasn\u2019t looked yet.</b> Tap \u201cFind my music\u201d and allow access. It lists everything on the phone without copying a byte.';
  renderTracks(list, 'library', mine().length ? 'Nothing matches that filter.' : emptyMsg);
  if (!NATIVE && localTracks.length) { $('list').insertAdjacentHTML('afterbegin', '<div class="note" id="stor"></div>'); fillStorage(); }
}
function playlistsView() {
  const p = curPlaylist();
  if (openPl && !p) openPl = null;
  if (p) {
    setHeading(p.name, { label: 'Playlists', fn: () => { openPl = null; sel = null; show(); window.scrollTo(0, 0); } });
    setTools([T('Play', () => playList(p.items, 0), { primary: true }), T('Shuffle', () => playList(shuffled(p.items), 0)), T(sel ? 'Stop selecting' : 'Select songs', toggleSelect),
      T('Rename', () => promptSheet('Rename playlist', p.name, 'Save', async n => { p.name = n; await savePl(p); show(); })),
      T('Delete playlist', () => menuSheet('Delete \u201c' + p.name + '\u201d?', [['Delete it. The songs stay in your library.', async () => { playlists = playlists.filter(x => x !== p); await dbDel('playlists', p.id); openPl = null; show(); toast('Playlist deleted.'); }, 'danger']]))]);
    return renderTracks(p.items, 'playlist', '<b>Empty playlist.</b> Tap \u22ef on any song and pick \u201cAdd to a playlist\u201d. In your library, \u201cSelect songs\u201d lets you tick a batch at once.');
  }
  setHeading('Playlists'); setTools([T('Make a playlist', newPlaylistPrompt, { primary: true })]);
  shown = []; shownCtx = 'plists';
  const rows = playlists.slice().sort((a, b) => b.updated - a.updated);
  $('list').innerHTML = rows.length ? rows.map((pl, i) => {
    const f = pl.items[0], total = pl.items.reduce((s, t) => s + (t.dur || 0), 0);
    return '<div class="track item" data-pl="' + esc(pl.id) + '"><span class="n">' + pad(i + 1) + '</span><img loading="lazy" src="' + esc(f ? imgFor(f) : PH) + '" alt="">' +
      '<div class="meta"><b>' + esc(pl.name) + '</b><span>' + pl.items.length + (pl.items.length === 1 ? ' song' : ' songs') + (total ? ' \u00b7 ' + (total < 60 ? 'under a minute' : Math.round(total / 60) + ' min') : '') + '</span></div>' +
      '<div class="acts"><span class="go">' + ico('more') + '</span></div></div>';
  }).join('') : '<div class="msg"><b>No playlists yet.</b> Make one, then add songs from your library or from any album.</div>';
}
function queueView() {
  setHeading(queue.length ? 'Playing next' : 'Queue');
  setTools([T('Repeat: ' + repeat, cycleRepeat), T('Shuffle what\u2019s next', shuffleUpcoming), T('Clear what\u2019s next', clearUpcoming)]);
  renderTracks(queue, 'queue', '<b>Nothing queued.</b> Tap \u22ef on any song and pick \u201cPlay next\u201d or \u201cAdd to queue\u201d, or just start a song.');
}
function aboutView() { setHeading('About'); setTools([]); shown = []; shownCtx = 'about'; $('list').innerHTML = ABOUT; }
const VIEWS = { browse: browseView, library: libraryView, playlists: playlistsView, queue: queueView, about: aboutView };
function show() {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
  $('qCount').textContent = queue.length ? '(' + queue.length + ')' : '';
  $('searchForm').hidden = !(view === 'browse' || view === 'library');
  $('q').placeholder = view === 'library' ? 'Filter your songs' : source === 'all' ? 'Search everything: artist, song, album' : source === 'aud' ? 'Search Audius: artist or song' : 'Search the Archive: artist, album, genre';
  VIEWS[view](); renderSel(); syncFull();
}

async function loadResults() {
  const query = $('q').value.trim();
  lastQuery = query; itemView = null;
  if (source === 'all') {
    allHeading = query ? 'Results for \u201c' + query + '\u201d' : 'Trending now, from both libraries';
    setHeading(allHeading); setTools(sourceTools());
    $('list').innerHTML = '<div class="msg">Loading\u2026</div>';
    const [a, i] = await Promise.allSettled([searchAudius(query), searchItems(query)]);
    audTracks = a.status === 'fulfilled' ? a.value : []; results = i.status === 'fulfilled' ? i.value : [];
    allNote = a.status === 'rejected' && i.status === 'rejected' ? (a.reason && a.reason.message) || 'Couldn\u2019t reach either library.'
      : a.status === 'rejected' ? 'Audius didn\u2019t answer, so this is the Internet Archive only.'
      : i.status === 'rejected' ? 'The Internet Archive didn\u2019t answer, so this is Audius only.' : '';
    if (a.status === 'rejected' && i.status === 'rejected') lastQuery = null;
    if (view === 'browse') show();
    return;
  }
  if (source === 'aud') {
    audHeading = query ? 'Audius results for \u201c' + query + '\u201d' : 'Trending on Audius right now';
    setHeading(audHeading); setTools(sourceTools());
    $('list').innerHTML = '<div class="msg">Loading\u2026</div>';
    try { audTracks = await searchAudius(query); if (view === 'browse') show(); }
    catch (e) { audTracks = []; lastQuery = null; if (view === 'browse') $('list').innerHTML = '<div class="msg">' + esc(e.message) + '</div>'; }
    return;
  }
  resultsHeading = query ? 'Results for \u201c' + query + '\u201d' : 'Popular netlabel releases this week';
  setHeading(resultsHeading); setTools(sourceTools());
  $('list').innerHTML = '<div class="msg">Loading\u2026</div>';
  try { results = await searchItems(query); if (view === 'browse') show(); }
  catch (e) { results = []; lastQuery = null; if (view === 'browse') $('list').innerHTML = '<div class="msg">' + esc(e.message) + '</div>'; }
}
async function openItem(r) {
  setHeading(r.title, { label: 'Results', fn: () => { itemView = null; show(); } }); setTools([]);
  $('list').innerHTML = '<div class="msg">Loading songs\u2026</div>'; window.scrollTo(0, 0);
  try { itemView = await itemTracks(r.id); show(); }
  catch (e) { itemView = null; $('list').innerHTML = '<div class="msg">' + esc(e.message) + '</div>'; }
}
function goTab(v) {
  sel = null;
  if (v === view) { if (v === 'browse') itemView = null; if (v === 'playlists') openPl = null; }
  else { if (v === 'library') $('q').value = ''; if (v === 'browse') $('q').value = lastQuery || ''; view = v; }
  window.scrollTo(0, 0);
  if (view === 'browse' && lastQuery === null) return loadResults();
  show();
}
document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => goTab(b.dataset.v); });
$('btnAbout').onclick = () => goTab('about');
$('btnSound').onclick = openSound;
$('btnFx').onclick = openEffects;
$('btnTheme').onclick = openTheme;
$('searchForm').addEventListener('submit', e => { e.preventDefault(); $('q').blur(); if (view === 'library') return; view = 'browse'; loadResults(); });
$('q').addEventListener('input', () => { if (view === 'library') show(); });
if ('ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--ph', $('player').offsetHeight + 'px')).observe($('player'));

/* ---------- start ---------- */
(async () => {
  try {
    const [loc, art, saved, pls, q, e] = await Promise.all([dbAll('local'), dbAll('lart'), dbAll('songs'), dbAll('playlists'), getPref('queue'), getPref('eq')]);
    localTracks = loc; art.forEach(a => artBlobs.set(a.id, a.blob));
    savedTracks = saved.map(x => ({ ...x.meta, kind: 'ia' })); savedTracks.forEach(t => savedIds.add(t.id));
    playlists = pls;
    if (q && Array.isArray(q.items)) { queue = q.items; qi = Math.min(q.qi ?? -1, queue.length - 1); repeat = q.repeat || 'off'; }
    if (e && Array.isArray(e.gains)) eq = e;
    const sp = await getPref('source'); if (sp === 'aud' || sp === 'ia' || sp === 'all') source = sp;
  } catch {}
  if (queue[qi]) showNow(queue[qi]);
  goTab('browse');
  scanDevice(true);
  if (NATIVE) { ML.eq({ gains: eq.gains }).catch(() => {}); pollNative(); fxLoad().then(fxPush); }
})();
if ('serviceWorker' in navigator && !NATIVE) navigator.serviceWorker.register('sw.js').catch(() => {});

/* On the PC the page says PC where it was written for a phone. */
if (DESK) {
  const fix = n => { const v = n.nodeValue; if (v && /phone/i.test(v)) { const w = desk(v); if (w !== v) n.nodeValue = w; } };
  const walk = root => { const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = tw.nextNode())) fix(n); };
  new MutationObserver(ms => ms.forEach(m => {
    if (m.type === 'characterData') fix(m.target);
    else m.addedNodes.forEach(a => { if (a.nodeType === 3) fix(a); else if (a.nodeType === 1) walk(a); });
  })).observe(document.body, { childList: true, subtree: true, characterData: true });
  walk(document.body);
}
