// db.js — lapisan data Kelasku.
// Supabase (bila config.supabase terisi) atau Firebase (Firestore REST) + login guru;
// bila keduanya kosong: MODE DEMO (localStorage).
(function () {
  const CFG = window.KELASKU_CONFIG || {}, FB = CFG.firebase || {}, SB = CFG.supabase || {};
  const ROBOT = CFG.mode === 'robot';   // Kelasku Langganan: guru masuk dengan Google, data lewat robot ke Google Sheet guru
  const SHEET = CFG.mode === 'sheet' || ROBOT;   // Kelasku Langganan (Apps Script lama, atau robot)
  const URL_ROBOT = String(CFG.robot || '').replace(/\/+$/, '');
  const SUPA = !SHEET && !!(SB.url && SB.anonKey);
  const DEMO = !SHEET && !SUPA && !(FB.apiKey && FB.projectId);
  const ROOT = `projects/${FB.projectId}/databases/(default)/documents`;
  const DB = `https://firestore.googleapis.com/v1/${ROOT}`;
  const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:';
  const SBU = String(SB.url || '').replace(/\/+$/, '');
  const K_SESI = ROBOT ? 'kelasku-sesi-robot' : SHEET ? 'kelasku-sesi-gs' : SUPA ? 'kelasku-sesi-sb' : 'kelasku-sesi', K_DEMO = 'kelasku-demo';
  // Alamat Apps Script guru: ?s=ID (link murid) atau #s=ID&t=TOKEN (dari menu Kelasku → Buka Ruang Guru di Google Sheet)
  let skrip = '';
  if (ROBOT) {   // ?s=ID les (link murid) · #l=KL1… (kode lisensi di pesan admin, dipakai saat guru pertama kali masuk)
    const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    const s = q.get('s'), l = h.get('l');
    if (s && /^[a-f0-9]{6,32}$/.test(s)) localStorage.setItem('kelasku-les', s);
    if (l && /^KL1\.[A-Za-z0-9_.-]{20,2000}$/.test(l)) localStorage.setItem('kelasku-lisensi', l);
    if (l) history.replaceState(null, '', location.pathname + location.search);
    skrip = localStorage.getItem('kelasku-les') || '';
  } else if (SHEET) {
    const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    const s = q.get('s') || h.get('s'), t = h.get('t');
    if (s && /^[A-Za-z0-9_-]{20,200}$/.test(s)) {
      localStorage.setItem('kelasku-skrip', s);
      if (t && /^[a-f0-9]{64}$/.test(t)) localStorage.setItem(K_SESI, JSON.stringify({ s, t, email: 'Google Sheet' }));
    }
    if (h.get('t') || h.get('s')) history.replaceState(null, '', location.pathname + location.search);   // token tidak tersisa di alamat
    skrip = localStorage.getItem('kelasku-skrip') || '';
    addEventListener('hashchange', () => { if (/[#&](s|t)=/.test(location.hash)) location.reload(); });   // link guru ditempel di tab yang sama
  }

  // ---------- konversi nilai Firestore ----------
  const normWaktu = s => String(s).replace(/(\.\d{3})\d+/, '$1');
  function enc(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (v instanceof Date) return { timestampValue: v.toISOString() };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
    return { mapValue: { fields: encMap(v) } };
  }
  function encMap(o) { const f = {}; for (const k in o) if (o[k] !== undefined && k !== '_id') f[k] = enc(o[k]); return f; }
  function dec(v) {
    if ('nullValue' in v) return null;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('stringValue' in v) return v.stringValue;
    if ('timestampValue' in v) return normWaktu(v.timestampValue);
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
    if ('mapValue' in v) return decMap(v.mapValue.fields || {});
    return null;
  }
  function decMap(f) { const o = {}; for (const k in f) o[k] = dec(f[k]); return o; }
  function decDoc(d) { const o = decMap(d.fields || {}); o._id = d.name.split('/').pop(); return o; }

  // ---------- sesi guru ----------
  let sesi = null; try { sesi = JSON.parse(localStorage.getItem(K_SESI) || 'null'); } catch (e) {}
  if (sesi && !!sesi.demo !== DEMO) sesi = null;   // sesi demo tidak berlaku di Firebase (dan sebaliknya)
  if (SHEET && !ROBOT && sesi && sesi.s !== skrip) sesi = null;   // sesi guru hanya untuk Sheet yang sama
  if (ROBOT && sesi && !/^[a-f0-9]{6,32}$/.test(String(sesi.g))) sesi = null;
  if (ROBOT && sesi && !new URLSearchParams(location.search).get('s')) skrip = sesi.g;   // halaman guru: les milik guru yang masuk
  let idToken = null, kadaluarsa = 0;
  function simpanSesi() { sesi ? localStorage.setItem(K_SESI, JSON.stringify(sesi)) : localStorage.removeItem(K_SESI); }
  async function postJson(url, body, form) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
      body: form ? new URLSearchParams(body) : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || ('HTTP ' + r.status));
    return j;
  }
  async function sbAuth(grant, body) {
    let r;
    try { r = await fetch(`${SBU}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: SB.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch (e) { const er = new Error('OFFLINE'); er.offline = true; throw er; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_code || j.error || j.msg || ('HTTP ' + r.status));
    idToken = j.access_token; kadaluarsa = Date.now() + (+j.expires_in || 3600) * 1000 - 120000;
    sesi = { email: (j.user && j.user.email) || (sesi && sesi.email), refresh: j.refresh_token }; simpanSesi();
    return idToken;
  }
  async function token() {
    if (DEMO || !sesi || !sesi.refresh) return null;
    if (idToken && Date.now() < kadaluarsa) return idToken;
    if (SUPA) {
      try { return await sbAuth('refresh_token', { refresh_token: sesi.refresh }); }
      catch (e) { if (!e.offline && /refresh_token|invalid_grant|session|user_not_found|HTTP 4/.test(e.message)) { sesi = null; simpanSesi(); } throw e; }
    }
    try {
      const j = await postJson(`https://securetoken.googleapis.com/v1/token?key=${FB.apiKey}`, { grant_type: 'refresh_token', refresh_token: sesi.refresh }, true);
      idToken = j.id_token; kadaluarsa = Date.now() + (+j.expires_in || 3600) * 1000 - 120000; sesi.refresh = j.refresh_token; simpanSesi();
      return idToken;
    } catch (e) { if (/TOKEN_EXPIRED|INVALID_REFRESH|USER_NOT_FOUND|USER_DISABLED/.test(e.message)) { sesi = null; simpanSesi(); } throw e; }
  }
  async function masuk(email, password) {
    if (DEMO) { sesi = { email: email || 'guru@demo', demo: true }; simpanSesi(); return; }
    if (SHEET) throw new Error('SESI_HABIS');   // guru masuk lewat menu di Google Sheet, bukan email + kata sandi
    if (SUPA) { await sbAuth('password', { email, password }); return; }
    const j = await postJson(`${AUTH}signInWithPassword?key=${FB.apiKey}`, { email, password, returnSecureToken: true });
    idToken = j.idToken; kadaluarsa = Date.now() + (+j.expiresIn || 3600) * 1000 - 120000;
    sesi = { email: j.email, refresh: j.refreshToken }; simpanSesi();
  }
  function keluar() { sesi = null; idToken = null; simpanSesi(); }
  // Ganti kata sandi guru: kata sandi lama diperiksa dulu (login ulang), baru kata sandi baru disimpan.
  async function gantiSandi(lama, baru) {
    if (DEMO) throw new Error('DEMO');
    const email = sesi && sesi.email; if (!email) throw new Error('SESI_HABIS');
    if (SUPA) {
      try { await sbAuth('password', { email, password: lama }); }
      catch (e) { if (/invalid_credentials|invalid_grant/.test(e.message)) throw new Error('SANDI_LAMA_SALAH'); throw e; }
      let r;
      try { r = await fetch(`${SBU}/auth/v1/user`, { method: 'PUT', headers: { apikey: SB.anonKey, Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: baru }) }); }
      catch (e) { const er = new Error('OFFLINE'); er.offline = true; throw er; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error_code || j.msg || j.error || ('HTTP ' + r.status));
      return;
    }
    let j;
    try { j = await postJson(`${AUTH}signInWithPassword?key=${FB.apiKey}`, { email, password: lama, returnSecureToken: true }); }
    catch (e) { if (/INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/.test(e.message)) throw new Error('SANDI_LAMA_SALAH'); throw e; }
    const k = await postJson(`${AUTH}update?key=${FB.apiKey}`, { idToken: j.idToken, password: baru, returnSecureToken: true });
    idToken = k.idToken; kadaluarsa = Date.now() + (+k.expiresIn || 3600) * 1000 - 120000;
    sesi = { email, refresh: k.refreshToken }; simpanSesi();
  }

  // ---------- Firestore REST ----------
  async function req(method, url, body) {
    const h = { 'Content-Type': 'application/json' }, t = await token();
    if (t) h.Authorization = 'Bearer ' + t;
    let r;
    try { r = await fetch(url, { method, headers: h, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { const er = new Error('OFFLINE'); er.offline = true; throw er; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error((j.error && j.error.status) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
    return j;
  }
  function tulis(path, data, o = {}) {
    const w = { update: { name: `${ROOT}/${path}`, fields: encMap(data) } };
    if (o.mask) w.updateMask = { fieldPaths: Object.keys(data).filter(k => data[k] !== undefined) };
    if (o.exists !== undefined) w.currentDocument = { exists: o.exists };
    if (o.waktu && o.waktu.length) w.updateTransforms = o.waktu.map(f => ({ fieldPath: f, setToServerValue: 'REQUEST_TIME' }));
    return w;
  }
  async function commit(writes) { const j = await req('POST', `${DB}:commit`, { writes }); return Date.parse(normWaktu(j.commitTime)); }
  function filterQ(filters) {
    const f = filters.map(([field, op, value]) => ({ fieldFilter: { field: { fieldPath: field }, op: { '==': 'EQUAL' }[op] || op, value: enc(value) } }));
    return f.length === 1 ? f[0] : { compositeFilter: { op: 'AND', filters: f } };
  }

  const fire = {
    async get(path) { try { return decDoc(await req('GET', `${DB}/${path}`)); } catch (e) { if (e.status === 404) return null; throw e; } },
    async list(col, fields) {   // fields: hanya ambil kolom tertentu (hemat kuota, mis. tanpa gambar soal)
      const out = []; let pt = '', m = (fields || []).map(f => '&mask.fieldPaths=' + encodeURIComponent(f)).join('');
      do { const j = await req('GET', `${DB}/${col}?pageSize=300${m}${pt ? '&pageToken=' + encodeURIComponent(pt) : ''}`);
        (j.documents || []).forEach(d => out.push(decDoc(d))); pt = j.nextPageToken || ''; } while (pt);
      return out;
    },
    async query(col, filters) {
      const seg = col.split('/'), cid = seg.pop(), parent = seg.join('/');
      const j = await req('POST', `${DB}${parent ? '/' + parent : ''}:runQuery`, { structuredQuery: { from: [{ collectionId: cid }], where: filterQ(filters) } });
      return (j || []).filter(x => x.document).map(x => decDoc(x.document));
    },
    set: (path, data, waktu) => commit([tulis(path, data, { waktu })]),
    update: (path, data, waktu) => commit([tulis(path, data, { mask: true, exists: true, waktu })]),
    create: (path, data, waktu) => commit([tulis(path, data, { exists: false, waktu })]),
    async del(path) { await req('DELETE', `${DB}/${path}`); },
    async batch(ops) {   // ops: [{set|update|del: path, data}]
      for (let i = 0; i < ops.length; i += 400) await commit(ops.slice(i, i + 400).map(o =>
        o.del ? { delete: `${ROOT}/${o.del}` } : o.update ? tulis(o.update, o.data, { mask: true, exists: true }) : tulis(o.set, o.data)));
    }
  };

  // ---------- Supabase (fungsi k_* di supabase.sql) ----------
  const STATUS = { PERMISSION_DENIED: 403, NOT_FOUND: 404, ALREADY_EXISTS: 409 };
  async function rpc(fn, args) {
    const h = { apikey: SB.anonKey, 'Content-Type': 'application/json' }, t = await token();
    if (t) h.Authorization = 'Bearer ' + t;
    let r;
    try { r = await fetch(`${SBU}/rest/v1/rpc/${fn}`, { method: 'POST', headers: h, body: JSON.stringify(args) }); }
    catch (e) { const er = new Error('OFFLINE'); er.offline = true; throw er; }
    const j = await r.json().catch(() => null);
    if (!r.ok) { const m = (j && (j.message || j.msg || j.error)) || ('HTTP ' + r.status); const e = new Error(m); e.status = STATUS[m] || r.status; throw e; }
    return j;
  }
  const keDoc = x => ({ ...x.d, _id: x._id });
  const opSb = (op, path, data, waktu) => ({ op, path, data: data ? JSON.parse(JSON.stringify(data)) : undefined, waktu: waktu || [] });
  // Supabase dan Google Sheet memakai fungsi k_* yang sama (aturan keamanan sama).
  const lewatRpc = (rpc, per) => ({
    async get(path) { const d = await rpc('k_get', { p: path }); return d ? { ...d, _id: path.split('/').pop() } : null; },
    async list(col, fields) { return (await rpc('k_list', { c: col, f: fields || null })).map(keDoc); },
    async query(col, filters) { return (await rpc('k_list', { c: col, filters })).map(keDoc); },
    set: (path, data, waktu) => rpc('k_tulis', { ops: [opSb('set', path, data, waktu)] }),
    update: (path, data, waktu) => rpc('k_tulis', { ops: [opSb('update', path, data, waktu)] }),
    create: (path, data, waktu) => rpc('k_tulis', { ops: [opSb('create', path, data, waktu)] }),
    async del(path) { await rpc('k_tulis', { ops: [opSb('del', path)] }); },
    async batch(ops) {
      for (let i = 0; i < ops.length; i += per) await rpc('k_tulis', { ops: ops.slice(i, i + per).map(o =>
        o.del ? opSb('del', o.del) : o.update ? opSb('update', o.update, o.data) : opSb('set', o.set, o.data)) });
    }
  });
  const supa = lewatRpc(rpc, 200);

  // ---------- Google Sheet guru (Apps Script, Kelasku Langganan) ----------
  const GS = CFG.gsBase || 'https://script.google.com/macros/s/';
  async function rpcGs(fn, args) {
    if (!skrip) throw new Error('SKRIP_TIDAK_ADA');
    const body = { fn, args };
    if (sesi && sesi.t && sesi.s === skrip) body.t = sesi.t;   // token guru hanya dikirim ke Sheet miliknya
    let r;
    try { r = await fetch(GS + skrip + '/exec', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' }); }
    catch (e) { const er = new Error('OFFLINE'); er.offline = true; throw er; }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    if (j.e) {
      if (j.e === 'SESI_HABIS') { sesi = null; simpanSesi(); }
      const e = new Error(j.e); e.status = STATUS[j.e] || 400; throw e;
    }
    return fn === 'info' ? { ...j.r, now: j.now } : j.r;
  }
  // ---------- robot Kelasku (Cloudflare) ----------
  async function rpcRobot(fn, args) {
    if (!skrip) throw new Error('SKRIP_TIDAK_ADA');
    const body = { g: skrip, fn, args };
    if (sesi && sesi.t && sesi.g === skrip) body.s = sesi.t;   // sesi guru hanya dikirim untuk les miliknya
    let r;
    try { r = await fetch(URL_ROBOT + '/rpc', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }); }
    catch (e) { const er = new Error('OFFLINE'); er.offline = true; throw er; }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    if (j.e) {
      if (j.e === 'SESI_HABIS') { sesi = null; simpanSesi(); }
      const e = new Error(j.e); e.status = STATUS[j.e] || 400; throw e;
    }
    return fn === 'info' ? { ...j.r, now: j.now } : j.r;
  }
  // Tombol "Masuk dengan Google": izin email + Google Drive (hanya file yang dibuat Kelasku).
  let gisSiap = null, klienGoogle = null, tungguGoogle = null;
  function siapGoogle() {
    if (!ROBOT) return Promise.resolve();
    if (!gisSiap) gisSiap = new Promise((ok, no) => {
      const pasang = () => {
        klienGoogle = google.accounts.oauth2.initTokenClient({
          client_id: CFG.googleClientId, scope: 'openid email https://www.googleapis.com/auth/drive.file',
          callback: (r) => { const t = tungguGoogle; tungguGoogle = null; if (!t) return; r && r.access_token ? t.ok(r) : t.no(new Error('GOOGLE_' + ((r && r.error) || 'BATAL'))); },
          error_callback: (e) => { const t = tungguGoogle; tungguGoogle = null; if (t) t.no(new Error('GOOGLE_' + ((e && e.type) || 'BATAL'))); }
        });
        ok();
      };
      if (window.google && google.accounts && google.accounts.oauth2) return pasang();
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = pasang; s.onerror = () => { gisSiap = null; const e = new Error('OFFLINE'); e.offline = true; no(e); };
      document.head.appendChild(s);
    });
    return gisSiap;
  }
  async function masukGoogle(opsi) {
    if (!klienGoogle) await siapGoogle();   // biasanya sudah dimuat saat halaman dibuka (agar jendela Google tidak diblokir)
    const t = await new Promise((ok, no) => { tungguGoogle = { ok, no }; klienGoogle.requestAccessToken(); });
    // Izin Drive yang tidak dicentang diperiksa robot: hanya perlu saat Sheet belum dibuat (IZIN_DRIVE).
    let r;
    try { r = await fetch(URL_ROBOT + '/masuk', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ akses: t.access_token, kode: localStorage.getItem('kelasku-lisensi') || undefined, coba: (opsi && opsi.coba) ? true : undefined }) }); }
    catch (e) { const er = new Error('OFFLINE'); er.offline = true; throw er; }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error('HTTP ' + r.status);
    if (j.e) throw new Error(j.e);
    sesi = { g: j.r.g, t: j.r.s, email: '' }; simpanSesi();
    skrip = j.r.g; localStorage.setItem('kelasku-les', skrip); localStorage.removeItem('kelasku-lisensi');
    return { baru: !!j.r.baru };
  }
  const gs = lewatRpc(ROBOT ? rpcRobot : rpcGs, 100);
  async function keluarSemua() { await rpcRobot('k_keluar_semua', {}); sesi = null; simpanSesi(); }
  const b64u = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
  // Info les + status langganan. Tanda tangan lisensi juga diperiksa di sini (kunci publik penjual di config.js).
  async function info() {
    const i = await (ROBOT ? rpcRobot : rpcGs)('info', {});
    if (['aktif', 'tenggang', 'habis'].includes(i.status)) {
      const v = await cekLisensi(i);
      if (v !== 'ok') i.status = v;
    }
    return i;
  }
  async function cekLisensi(i) {
    try {
      const [v, m, s] = String(i.kode || '').split('.'), kp = CFG.kunciPublik || {};
      const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: kp.x, y: kp.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      // KLC = uji coba yang dibuat robot sendiri (tombol "Coba gratis"): tanpa tanda tangan admin, hanya untuk uji coba
      if (v !== 'KLC' && !await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64u(s), new TextEncoder().encode(v + '.' + m))) return 'tidak-sah';
      const muatan = JSON.parse(new TextDecoder().decode(b64u(m)));
      if (v === 'KLC' && (muatan.coba !== true || i.tenggangHari !== 0)) return 'tidak-sah';
      if (muatan.exp !== i.exp || (muatan.les || 'Kelasku') !== (i.lesLisensi || i.namaLes)) return 'tidak-sah';
      // hitung ulang status dari tanggal yang ditandatangani (tidak hanya percaya jawaban server)
      const hari = new Date((i.now || Date.now()) + 7 * 3600e3).toISOString().slice(0, 10);   // tanggal WIB
      const sisa = Math.round((Date.parse(muatan.exp) - Date.parse(hari)) / 864e5);
      const st = sisa >= 0 ? 'aktif' : sisa >= -(i.tenggangHari ?? 3) ? 'tenggang' : 'habis', urut = ['aktif', 'tenggang', 'habis'];
      if (urut.indexOf(st) > urut.indexOf(i.status)) { i.status = st; i.sisaHari = sisa; }
      try {
        const c = await fetch(new URL('lisensi/cabut.json', location.href).href + '?t=' + Date.now(), { cache: 'no-store' });
        if (c.ok && ((await c.json()).dicabut || []).map(String).includes(String(muatan.id))) return 'dicabut';
      } catch (e) { }
      return 'ok';
    } catch (e) { return 'tidak-sah'; }
  }

  // ---------- mode demo (localStorage) ----------
  const muat = () => { try { return JSON.parse(localStorage.getItem(K_DEMO) || '{}'); } catch (e) { return {}; } };
  const simpan = s => localStorage.setItem(K_DEMO, JSON.stringify(s));
  const salin = (p, d) => d ? { ...JSON.parse(JSON.stringify(d)), _id: p.split('/').pop() } : null;
  const isiWaktu = (d, waktu) => { const t = new Date().toISOString(); (waktu || []).forEach(f => d[f] = t); return d; };
  const bersih = d => { const o = JSON.parse(JSON.stringify(d)); delete o._id; return o; };
  const demo = {
    async get(p) { return salin(p, muat()[p]); },
    async list(col) { const s = muat(); return Object.keys(s).filter(k => k.startsWith(col + '/') && !k.slice(col.length + 1).includes('/')).map(k => salin(k, s[k])); },
    async query(col, filters) { return (await demo.list(col)).filter(d => filters.every(([f, , v]) => d[f] === v)); },
    async set(p, data, waktu) { const s = muat(); s[p] = isiWaktu(bersih(data), waktu); simpan(s); return Date.now(); },
    async update(p, data, waktu) { const s = muat(); if (!s[p]) { const e = new Error('NOT_FOUND'); e.status = 404; throw e; }
      s[p] = isiWaktu({ ...s[p], ...bersih(data) }, waktu); simpan(s); return Date.now(); },
    async create(p, data, waktu) { const s = muat(); if (s[p]) { const e = new Error('ALREADY_EXISTS'); e.status = 409; throw e; }
      s[p] = isiWaktu(bersih(data), waktu); simpan(s); return Date.now(); },
    async del(p) { const s = muat(); delete s[p]; simpan(s); },
    async batch(ops) { const s = muat(); ops.forEach(o => { if (o.del) delete s[o.del]; else if (o.update) { if (s[o.update]) s[o.update] = { ...s[o.update], ...bersih(o.data) }; } else s[o.set] = bersih(o.data); }); simpan(s); }
  };

  function pesanError(e) {
    const m = String((e && e.message) || e);
    if (e && e.offline) return 'Tidak ada koneksi internet. Coba lagi.';
    if (/SANDI_LAMA_SALAH/.test(m)) return 'Kata sandi lama salah.';
    if (/same_password/.test(m)) return 'Kata sandi baru harus berbeda dari yang lama.';
    if (/weak_password|WEAK_PASSWORD/.test(m)) return 'Kata sandi baru terlalu lemah. Pakai minimal 8 karakter, campur huruf dan angka.';
    if (/SESI_HABIS/.test(m) && ROBOT) return 'Sesi guru habis. Klik "Masuk dengan Google" lagi.';
    if (/BATAS_COBA/.test(m)) return 'Kapasitas akun uji coba sudah penuh. Hapus data yang tidak dipakai, atau hubungi admin untuk berlangganan.';
    if (/COBA_PENUH/.test(m)) return 'Kuota uji coba gratis hari ini sudah penuh. Coba lagi besok, atau hubungi admin.';
    if (/COBA_SUDAH_DIPAKAI/.test(m)) return 'Akun Google ini sudah pernah memakai uji coba gratis. Hubungi admin untuk berlangganan.';
    if (/EMAIL_BELUM_TERDAFTAR/.test(m)) return 'Akun Google ini belum terdaftar sebagai pelanggan Kelasku. Pilih akun Google (Gmail) yang Anda daftarkan ke admin, atau coba gratis dulu lewat tombol "Coba gratis 1 hari" di rnaltdigital.my.id.';
    if (/IZIN_DRIVE/.test(m)) return 'Saat masuk pertama kali, centang izin Google Drive agar Kelasku bisa membuat Google Sheet tempat data Anda. Klik "Masuk dengan Google" lagi.';
    if (/LISENSI_DICABUT/.test(m)) return 'Langganan Kelasku untuk akun ini dinonaktifkan admin. Hubungi admin.';
    if (/GOOGLE_(BATAL|popup_closed|access_denied|popup_failed_to_open)/.test(m)) return /popup_failed/.test(m) ? 'Jendela Google diblokir browser. Izinkan pop-up untuk situs ini, lalu klik lagi.' : 'Masuk dibatalkan. Klik "Masuk dengan Google" lagi.';
    if (/ROBOT_BELUM_DISETEL|ROBOT_GOOGLE_DITOLAK/.test(m)) return 'Layanan Kelasku sedang disiapkan admin. Coba lagi nanti atau hubungi admin.';
    if (/GOOGLE_TIDAK_TERJANGKAU|GOOGLE_SIBUK/.test(m)) return 'Google sedang tidak bisa dihubungi. Coba lagi sebentar lagi.';
    if (/SHEET_TIDAK_BISA_DIAKSES/.test(m)) return 'Google Sheet data Kelasku tidak bisa dibuka robot. Keluar lalu masuk lagi dengan Google untuk memperbaikinya.';
    if (/GAGAL_BUAT_SHEET/.test(m)) return 'Gagal membuat Google Sheet di Drive Anda. Coba lagi.';
    if (/SESI_HABIS/.test(m) && SHEET) return 'Sesi guru habis. Buka lagi lewat Google Sheet Anda: menu Kelasku → Buka Ruang Guru.';
    if (/SESI_HABIS|reauthentication/.test(m)) return 'Sesi habis. Keluar lalu masuk lagi, kemudian coba ganti kata sandi.';
    if (/LISENSI_HABIS/.test(m)) return 'Langganan Kelasku les ini sudah habis. Data masih bisa dilihat, tetapi belum bisa menambah atau memulai ujian baru. Hubungi admin untuk memperpanjang.';
    if (/BATAS_UJIAN/.test(m)) return 'Akun uji coba hanya bisa membuat 3 ujian. Hubungi admin untuk berlangganan agar ujian tidak dibatasi.';
    if (/BATAS_MATERI/.test(m)) return 'Akun uji coba hanya bisa membuat 3 materi. Hubungi admin untuk berlangganan agar materi tidak dibatasi.';
    if (/BATAS_SISWA/.test(m)) return 'Jumlah siswa sudah mencapai batas paket Anda. Hapus murid yang sudah tidak aktif, atau hubungi admin untuk menambah kuota (per 50 siswa).';
    if (/LISENSI_TIDAK_AKTIF/.test(m)) return 'Layanan Kelasku untuk les ini belum aktif. Hubungi guru/admin.';
    if (/SKRIP_TIDAK_ADA/.test(m)) return 'Buka lewat link kelas lengkap dari guru (link berisi kode sekolah/les).';
    if (/SERVER_SIBUK/.test(m)) return 'Server sedang ramai. Jawaban aman — mencoba lagi otomatis.';
    if (/TERLALU_BESAR/.test(m)) return 'Data terlalu besar. Kurangi gambar atau pecah menjadi dua.';
    if (/EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|INVALID_EMAIL|invalid_credentials|invalid_grant|email_address_invalid/.test(m)) return 'Email atau kata sandi salah.';
    if (/TOO_MANY_ATTEMPTS|over_request_rate_limit|rate_limit/.test(m)) return 'Terlalu banyak percobaan. Tunggu sebentar.';
    if (/RESOURCE_EXHAUSTED|HTTP 429/.test(m)) return 'Server sedang penuh (kuota database habis). Coba lagi nanti.';
    if (/PERMISSION_DENIED|HTTP 403/.test(m)) return 'Akses ditolak (izin database).';
    if (/ALREADY_EXISTS/.test(m)) return 'Data sudah ada.';
    return m;
  }
  const ACAK = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const idAcak = (n = 12) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ACAK[b % ACAK.length]).join('');

  window.KDB = { demo: DEMO, supabase: SUPA, sheet: SHEET, robot: ROBOT, masukGoogle, siapGoogle, keluarSemua, ...(DEMO ? demo : SHEET ? gs : SUPA ? supa : fire), masuk, keluar, gantiSandi, sesi: () => sesi, pesanError, idAcak,
    info, skrip: () => skrip };
})();
