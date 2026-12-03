const { app, BrowserWindow, session, shell, Menu, dialog, ipcMain, protocol, net, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const mm = require('music-metadata');

// Songs are served to the page through our own address (tbfile://), and only from folders the user has chosen.
protocol.registerSchemesAsPrivileged([
  { scheme: 'tbfile', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

// Let songs keep rolling from one to the next without a click in between.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) app.quit();

let win;

// ---------- the music folders ----------
const EXT = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.wma': 'audio/x-ms-wma' };
const foldersFile = () => path.join(app.getPath('userData'), 'folders.json');
let folders = [];
function loadFolders() {
  try { const f = JSON.parse(fs.readFileSync(foldersFile(), 'utf8')); if (Array.isArray(f)) return f; } catch {}
  return [app.getPath('music')]; // first run: just the Music folder
}
function saveFolders() { try { fs.writeFileSync(foldersFile(), JSON.stringify(folders)); } catch {} }
const norm = p => path.resolve(p).toLowerCase();
const inFolders = abs => folders.some(f => { const r = norm(f); const a = norm(abs); return a === r || a.startsWith(r + path.sep); });
const sha = (s, n) => crypto.createHash('sha1').update(s).digest('hex').slice(0, n);

async function collect(dir, out, depth) {
  if (depth > 8 || out.length > 30000) return;
  let ents; try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await collect(full, out, depth + 1);
    else if (EXT[path.extname(e.name).toLowerCase()]) out.push(full);
  }
}

async function scan() {
  const files = []; const seen = new Set();
  for (const d of folders) await collect(d, files, 0);
  const uniq = files.filter(f => { const k = norm(f); if (seen.has(k)) return false; seen.add(k); return true; });
  const tracks = [], art = {};
  for (let i = 0; i < uniq.length; i += 8) {
    await Promise.all(uniq.slice(i, i + 8).map(async f => {
      let c = {}, dur = 0, added = 0;
      try { const st = await fs.promises.stat(f); added = st.mtimeMs; } catch {}
      try { const m = await mm.parseFile(f, { duration: false, skipPostHeaders: true }); c = m.common || {}; dur = (m.format && m.format.duration) || 0; } catch {}
      const ext = path.extname(f).toLowerCase();
      const album = c.album || path.basename(path.dirname(f));
      const albumId = sha(album + '|' + (c.albumartist || c.artist || ''), 10);
      if (!art[albumId] && c.picture && c.picture[0]) {
        try {
          const img = nativeImage.createFromBuffer(Buffer.from(c.picture[0].data)).resize({ width: 160, quality: 'good' });
          if (!img.isEmpty()) art[albumId] = 'data:image/jpeg;base64,' + img.toJPEG(75).toString('base64');
        } catch {}
      }
      tracks.push({ id: sha(f, 12), uri: 'tbfile://f/' + encodeURIComponent(f), mime: EXT[ext], albumId,
        title: c.title || path.basename(f, ext), artist: c.artist || 'Unknown artist', album, dur, added });
    }));
  }
  return { tracks, art };
}

ipcMain.handle('folders', () => folders);
ipcMain.handle('scan', () => scan());
ipcMain.handle('addFolder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Choose a folder with music' });
  if (!r.canceled && r.filePaths[0] && !folders.some(f => norm(f) === norm(r.filePaths[0]))) { folders.push(r.filePaths[0]); saveFolders(); }
  return folders;
});
ipcMain.handle('removeFolder', (e, p) => { folders = folders.filter(f => f !== p); saveFolders(); return folders; });
function makeWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1000, height: 780, minWidth: 380, minHeight: 560,
    backgroundColor: '#14110f', title: 'Tunebox',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false, preload: path.join(__dirname, 'preload.js') }
  });
  win.loadFile(path.join(__dirname, 'www', 'index.html'));
  // Links to other sites open in the normal browser, never inside Tunebox.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); shell.openExternal(url); }
  });
}

app.whenReady().then(() => {
  folders = loadFolders();
  protocol.handle('tbfile', async req => {
    try {
      const abs = decodeURIComponent(new URL(req.url).pathname.slice(1));
      if (!inFolders(abs)) return new Response('Not one of your music folders', { status: 403 });
      const res = await net.fetch(pathToFileURL(abs).toString());
      const h = new Headers(res.headers); h.set('Access-Control-Allow-Origin', '*');
      return new Response(res.body, { status: res.status, headers: h });
    } catch { return new Response('Not found', { status: 404 }); }
  });
  // The page is opened from a file, so the browser treats it as having no origin and asks every site
  // for permission to be read. Archive and Audius are public, so allow it for this window only.
  session.defaultSession.webRequest.onHeadersReceived((d, cb) => {
    const h = d.responseHeaders || {};
    if (d.url.startsWith('http')) {
      for (const k of Object.keys(h)) if (k.toLowerCase() === 'access-control-allow-origin') delete h[k];
      h['Access-Control-Allow-Origin'] = ['*'];
    }
    cb({ responseHeaders: h });
  });

  // Downloads go straight into Music\Tunebox instead of asking where to save each song.
  session.defaultSession.on('will-download', (e, item) => {
    const dir = path.join(app.getPath('music'), 'Tunebox');
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const raw = (item.getFilename() || 'song.mp3').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'song.mp3';
    const ext = path.extname(raw), base = path.basename(raw, ext);
    let out = path.join(dir, raw), n = 1;
    while (fs.existsSync(out)) out = path.join(dir, base + ' (' + (++n) + ')' + ext);
    item.setSavePath(out);
  });

  makeWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) makeWindow(); });
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
