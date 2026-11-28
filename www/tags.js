/* Reads song tags and cover art straight from the file, so nothing needs a library or a server.
   MP3 (ID3v2 and v1), FLAC, and M4A/MP4. Anything else falls back to the file name. */
const td = (label, b) => { try { return new TextDecoder(label).decode(b); } catch { return ''; } };
const ascii = (b, o, n) => { let s = ''; for (let i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; };
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const slice = async (file, a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
const imgType = d => (d[0] === 0xff && d[1] === 0xd8) ? 'image/jpeg' : (d[0] === 0x89 && d[1] === 0x50) ? 'image/png' : 'image/jpeg';

function id3Text(body) {
  if (!body.length) return '';
  const enc = body[0], d = body.subarray(1);
  let s;
  if (enc === 1) {
    const le = d[0] === 0xff && d[1] === 0xfe, be = d[0] === 0xfe && d[1] === 0xff;
    s = td(be ? 'utf-16be' : 'utf-16le', (le || be) ? d.subarray(2) : d);
  } else if (enc === 2) s = td('utf-16be', d);
  else if (enc === 3) s = td('utf-8', d);
  else s = td('windows-1252', d);
  return s.split('\0')[0].trim();
}

function parseAPIC(b, ver) {
  const enc = b[0]; let p = 1;
  if (ver === 2) p += 3; else { while (p < b.length && b[p] !== 0) p++; p++; }
  p++; /* picture type */
  if (enc === 1 || enc === 2) { while (p + 1 < b.length && !(b[p] === 0 && b[p + 1] === 0)) p += 2; p += 2; }
  else { while (p < b.length && b[p] !== 0) p++; p++; }
  const data = b.subarray(p);
  return data.length > 100 ? new Blob([data], { type: imgType(data) }) : null;
}

async function readID3(file, h) {
  const ver = h[3], flags = h[5], out = {};
  const size = Math.min(syncsafe(h, 6), 12 * 1048576);
  const b = await slice(file, 10, 10 + size);
  let p = 0;
  if (flags & 0x40) p = ver === 4 ? syncsafe(b, 0) : be32(b, 0) + 4;
  const idLen = ver === 2 ? 3 : 4, hdr = ver === 2 ? 6 : 10;
  while (p + hdr <= b.length) {
    const id = ascii(b, p, idLen);
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    const sz = ver === 2 ? ((b[p + 3] << 16) | (b[p + 4] << 8) | b[p + 5]) : ver === 4 ? syncsafe(b, p + 4) : be32(b, p + 4);
    const start = p + hdr;
    if (sz <= 0 || start + sz > b.length) break;
    const body = b.subarray(start, start + sz);
    if (id === 'TIT2' || id === 'TT2') out.title = id3Text(body);
    else if (id === 'TPE1' || id === 'TP1') out.artist = id3Text(body);
    else if (id === 'TALB' || id === 'TAL') out.album = id3Text(body);
    else if ((id === 'APIC' || id === 'PIC') && !out.art) out.art = parseAPIC(body, ver);
    p = start + sz;
  }
  return out;
}

async function readID3v1(file) {
  if (file.size < 128) return {};
  const b = await slice(file, file.size - 128, file.size);
  if (ascii(b, 0, 3) !== 'TAG') return {};
  const f = (o, n) => td('windows-1252', b.subarray(o, o + n)).replace(/\0[\s\S]*$/, '').trim();
  return { title: f(3, 30), artist: f(33, 30), album: f(63, 30) };
}

async function readFLAC(file) {
  const out = {}; let off = 4;
  for (let n = 0; n < 64; n++) {
    const h = await slice(file, off, off + 4);
    if (h.length < 4) break;
    const last = h[0] & 0x80, type = h[0] & 0x7f, len = (h[1] << 16) | (h[2] << 8) | h[3];
    if ((type === 4 || type === 6) && len < 16 * 1048576) {
      const b = await slice(file, off + 4, off + 4 + len);
      if (type === 4) {
        let p = 4 + le32(b, 0); const count = le32(b, p); p += 4;
        for (let i = 0; i < count && p + 4 <= b.length; i++) {
          const l = le32(b, p); p += 4;
          const kv = td('utf-8', b.subarray(p, p + l)); p += l;
          const eq = kv.indexOf('=');
          if (eq < 0) continue;
          const k = kv.slice(0, eq).toUpperCase(), v = kv.slice(eq + 1);
          if (k === 'TITLE') out.title = v; else if (k === 'ARTIST') out.artist = v; else if (k === 'ALBUM') out.album = v;
        }
      } else if (!out.art) {
        let p = 4; p += 4 + be32(b, p); p += 4 + be32(b, p) + 16;
        const dl = be32(b, p); p += 4;
        const d = b.subarray(p, p + dl);
        if (d.length > 100) out.art = new Blob([d], { type: imgType(d) });
      }
    }
    off += 4 + len;
    if (last) break;
  }
  return out;
}

function walkAtoms(b, start, end, fn) {
  let p = start;
  while (p + 8 <= end) {
    let len = be32(b, p), hdr = 8;
    const type = ascii(b, p + 4, 4);
    if (len === 1) { len = be32(b, p + 12); hdr = 16; } else if (len === 0) len = end - p;
    if (len < hdr || p + len > end) break;
    fn(type, p + hdr, p + len);
    p += len;
  }
}

async function readMP4(file) {
  const out = {}; let off = 0;
  while (off + 8 <= file.size) {
    const h = await slice(file, off, off + 16);
    let len = be32(h, 0), hdr = 8;
    const type = ascii(h, 4, 4);
    if (len === 1) { len = be32(h, 12); hdr = 16; } else if (len === 0) len = file.size - off;
    if (len < hdr) break;
    if (type === 'moov') {
      if (len > 24 * 1048576) break;
      const b = await slice(file, off + hdr, off + len);
      walkAtoms(b, 0, b.length, (t1, s1, e1) => { if (t1 !== 'udta') return;
        walkAtoms(b, s1, e1, (t2, s2, e2) => { if (t2 !== 'meta') return;
          walkAtoms(b, s2 + 4, e2, (t3, s3, e3) => { if (t3 !== 'ilst') return;
            walkAtoms(b, s3, e3, (key, s4, e4) => {
              walkAtoms(b, s4, e4, (t5, s5, e5) => { if (t5 !== 'data') return;
                const d = b.subarray(s5 + 8, e5);
                if (key === '\xa9nam') out.title = td('utf-8', d);
                else if (key === '\xa9ART') out.artist = td('utf-8', d);
                else if (key === '\xa9alb') out.album = td('utf-8', d);
                else if (key === 'covr' && d.length > 100) out.art = new Blob([d], { type: imgType(d) });
              });
            });
          });
        });
      });
      break;
    }
    off += len;
  }
  return out;
}

async function readTags(file) {
  try {
    const h = await slice(file, 0, 12);
    let t = {};
    if (ascii(h, 0, 3) === 'ID3') t = await readID3(file, h);
    else if (ascii(h, 0, 4) === 'fLaC') t = await readFLAC(file);
    else if (ascii(h, 4, 4) === 'ftyp') t = await readMP4(file);
    if (!t.title && !t.artist && /\.mp3$/i.test(file.name)) t = { ...(await readID3v1(file)), ...t };
    return t;
  } catch { return {}; }
}

async function makeThumb(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const S = 192, c = document.createElement('canvas');
    c.width = c.height = S;
    const m = Math.min(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, (bmp.width - m) / 2, (bmp.height - m) / 2, m, m, 0, 0, S, S);
    if (bmp.close) bmp.close();
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  } catch { return null; }
}

/* Seconds, 0 if the browser never answered, -1 if it can't play the file at all. */
function probeDuration(file) {
  return new Promise(res => {
    const a = new Audio(), u = URL.createObjectURL(file);
    const done = d => { clearTimeout(timer); a.onloadedmetadata = a.onerror = null; a.removeAttribute('src'); a.load(); URL.revokeObjectURL(u); res(d); };
    const timer = setTimeout(() => done(0), 5000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(-1);
    a.src = u;
  });
}

const nameToTitle = n => n.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\s*\d{1,3}\s*[-.)_ ]+\s*/, '').trim() || n;
const extOf = n => (/\.([a-z0-9]+)$/i.exec(n) || [, 'mp3'])[1].toLowerCase();
const MIMES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', weba: 'audio/webm' };
