const { app, BrowserWindow, session, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

// Let songs keep rolling from one to the next without a click in between.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) app.quit();

let win;
function makeWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1000, height: 780, minWidth: 380, minHeight: 560,
    backgroundColor: '#14110f', title: 'Tunebox',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false }
  });
  win.loadFile(path.join(__dirname, 'www', 'index.html'));
  // Links to other sites open in the normal browser, never inside Tunebox.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); shell.openExternal(url); }
  });
}

app.whenReady().then(() => {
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
