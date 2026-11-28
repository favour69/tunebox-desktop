/* Dark, light or follow the phone, plus one accent colour. Runs in <head> so the page never flashes the wrong colours. */
(function () {
  var ACCENTS = [
    { name: 'Ember', d: '#e8643a', l: '#bf4a1f' },
    { name: 'Moss', d: '#5fb36b', l: '#2f7a3d' },
    { name: 'Harbour', d: '#4a90e2', l: '#1f62b8' },
    { name: 'Rose', d: '#e0608f', l: '#b83a6a' },
    { name: 'Saffron', d: '#e0a82e', l: '#8f6200' },
    { name: 'Bone', d: '#f0e8dc', l: '#1f1a15' }
  ];
  var KEY = 'tunebox-theme', st = { mode: 'system', accent: 0 };
  try {
    var s = JSON.parse(localStorage.getItem(KEY));
    if (s && ['dark', 'light', 'system'].indexOf(s.mode) > -1) st = { mode: s.mode, accent: ACCENTS[s.accent] ? s.accent : 0 };
  } catch (e) {}
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : { matches: true };
  function isDark() { return st.mode === 'dark' || (st.mode === 'system' && mq.matches); }
  function lin(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function ink(hex) {
    var n = parseInt(hex.slice(1), 16), L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return (L + 0.05) / 0.055 > 1.05 / (L + 0.05) ? '#1a0f0a' : '#fff7f0';
  }
  function apply() {
    var root = document.documentElement, dark = isDark(), a = ACCENTS[st.accent], c = dark ? a.d : a.l;
    if (st.mode === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', st.mode);
    root.style.setProperty('--accent', c);
    root.style.setProperty('--on-accent', ink(c));
    var bg = dark ? '#161210' : '#faf9f6', m = document.querySelectorAll('meta[name=theme-color]');
    for (var i = 0; i < m.length; i++) m[i].setAttribute('content', bg);
  }
  function set(next) {
    for (var k in next) st[k] = next[k];
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {}
    apply();
  }
  if (mq.addEventListener) mq.addEventListener('change', function () { if (st.mode === 'system') apply(); });
  window.Theme = { ACCENTS: ACCENTS, get: function () { return { mode: st.mode, accent: st.accent }; }, set: set, isDark: isDark };
  apply();
})();
