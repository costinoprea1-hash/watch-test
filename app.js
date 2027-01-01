'use strict';
const $ = id => document.getElementById(id);
const say = t => { $('msg').textContent = t; };
const enc = new TextEncoder(), dec = new TextDecoder();
let swReady = false, persisted = false, archive = null, urls = [];

/* ---------- baza locală ---------- */
const openDB = () => new Promise((ok, no) => {
  const r = indexedDB.open('watch-test', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function tx(mode, work) {
  const db = await openDB();
  try {
    return await new Promise((ok, no) => {
      const t = db.transaction('photos', mode);
      const req = work(t.objectStore('photos'));
      t.oncomplete = () => ok(req && req.result);
      t.onerror = t.onabort = () => no(t.error || new Error('Scriere întreruptă'));
    });
  } finally { db.close(); }
}
const all = () => tx('readonly', s => s.getAll());

/* ---------- checksum și ZIP fără compresie ---------- */
const sha = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))]
  .map(b => b.toString(16).padStart(2, '0')).join('');
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc(u8) {
  let c = 0xFFFFFFFF;
  for (const b of u8) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function header(size, fields) {
  const v = new DataView(new ArrayBuffer(size));
  for (const [at, bytes, value] of fields) bytes === 4 ? v.setUint32(at, value, true) : v.setUint16(at, value, true);
  return new Uint8Array(v.buffer);
}
function zip(files) {
  const body = [], central = [];
  let pos = 0, centralSize = 0;
  for (const { name, data } of files) {
    const n = enc.encode(name), c = crc(data), len = data.length;
    const common = at => [[at, 2, 20], [at + 2, 2, 0x800], [at + 4, 2, 0], [at + 6, 2, 0], [at + 8, 2, 33],
      [at + 10, 4, c], [at + 14, 4, len], [at + 18, 4, len], [at + 22, 2, n.length]];
    body.push(header(30, [[0, 4, 0x04034b50], ...common(4)]), n, data);
    central.push(header(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common(6), [42, 4, pos]]), n);
    pos += 30 + n.length + len;
    centralSize += 46 + n.length;
  }
  const end = header(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, centralSize], [16, 4, pos]]);
  return new Blob([...body, ...central, end], { type: 'application/zip' });
}
function unzip(buf) {
  const v = new DataView(buf), out = new Map();
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('arhiva este incompletă');
  const count = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('arhiva este deteriorată');
    if (v.getUint16(p + 10, true) !== 0) throw new Error('arhiva a fost recomprimată de alt program');
    const c = v.getUint32(p + 16, true), len = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nl)), at = v.getUint32(p + 42, true);
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    const data = new Uint8Array(buf.slice(start, start + len));
    if (data.length !== len || crc(data) !== c) throw new Error('un fișier din arhivă este deteriorat');
    out.set(name, data);
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

/* ---------- ecran ---------- */
async function draw() {
  const list = await all();
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let last = null;
  try { last = localStorage.getItem('last-backup'); } catch { /* opțional */ }
  const rows = [
    ['Pornită de pe ecranul principal', standalone ? 'Da' : 'Nu'],
    ['Pregătită pentru modul avion', swReady ? 'Da' : 'Nu încă'],
    ['Conexiune', navigator.onLine ? 'Online' : 'Offline'],
    ['Stocare persistentă', persisted ? 'Acordată' : 'Neacordată'],
    ['Ultima arhivă trimisă', last || 'Niciuna']
  ];
  $('checks').replaceChildren(...rows.map(([a, b]) => {
    const li = document.createElement('li'), s = document.createElement('span'), x = document.createElement('b');
    s.textContent = a; x.textContent = b; li.append(s, x); return li;
  }));
  $('count').textContent = `Poze salvate în telefon: ${list.length}`;
  urls.forEach(URL.revokeObjectURL);
  urls = [];
  $('photos').replaceChildren(...list.map(p => {
    const img = new Image(), u = URL.createObjectURL(new Blob([p.data], { type: p.type }));
    urls.push(u); img.src = u; img.alt = `Poză de test ${p.name}`; return img;
  }));
  $('prep').disabled = $('wipe').disabled = !list.length;
}
const dropArchive = () => { archive = null; $('save').hidden = true; };
const run = fn => async ev => {
  try { await fn(ev); } catch (e) { say(`Eroare: ${e.message || e}`); }
  await draw().catch(e => say(`Eroare: ${e.message || e}`));
};

$('pick').onchange = run(async ev => {
  const f = ev.target.files[0];
  if (!f) return;
  const data = await f.arrayBuffer();
  ev.target.value = '';
  const item = { id: crypto.randomUUID(), name: f.name, type: f.type || 'application/octet-stream', data, sha256: await sha(data) };
  await tx('readwrite', s => s.put(item));
  dropArchive();
  say('Poza este salvată. Închide complet aplicația, activează modul avion și redeschide-o.');
});

$('prep').onclick = run(async () => {
  const list = await all(), files = [];
  const manifest = { app: 'watch-archive-test', version: 1, created: new Date().toISOString(), photos: [] };
  for (const p of list) {
    const file = `photos/${p.id}`;
    manifest.photos.push({ id: p.id, name: p.name, type: p.type, sha256: p.sha256, file });
    files.push({ name: file, data: new Uint8Array(p.data) });
  }
  files.unshift({ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 2)) });
  const stamp = manifest.created.slice(0, 19).replace(/[:T]/g, '-');
  archive = new File([zip(files)], `watch-test-${stamp}.zip`, { type: 'application/zip' });
  $('save').hidden = false;
  say(`Arhiva este pregătită: ${list.length} ${list.length === 1 ? 'poză' : 'poze'}. Apasă „Salvează în Fișiere”.`);
});

$('save').onclick = run(async () => {
  if (!archive) return;
  if (navigator.canShare && navigator.canShare({ files: [archive] })) {
    try { await navigator.share({ files: [archive] }); }
    catch (e) { if (e.name === 'AbortError') { say('Salvarea a fost anulată.'); return; } throw e; }
  } else {
    const a = document.createElement('a'), u = URL.createObjectURL(archive);
    a.href = u; a.download = archive.name; a.click();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  try { localStorage.setItem('last-backup', new Date().toLocaleString('ro-RO')); } catch { /* opțional */ }
  say('Arhiva a fost trimisă. Deschide Fișiere și confirmă că o vezi în iCloud Drive.');
});

$('wipe').onclick = run(async () => {
  if (!confirm('Ștergi pozele de test din aplicație? Continuă numai dacă arhiva este în iCloud Drive.')) return;
  await tx('readwrite', s => s.clear());
  dropArchive();
  say('Datele de test sunt șterse. Apasă „Restaurează din arhivă”.');
});

$('restore').onchange = run(async ev => {
  const f = ev.target.files[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  ev.target.value = '';
  let items;
  try {
    const files = unzip(buf), raw = files.get('manifest.json');
    if (!raw) throw new Error('lipsește manifestul');
    const m = JSON.parse(dec.decode(raw));
    if (m.app !== 'watch-archive-test' || m.version !== 1) throw new Error('nu este o arhivă a acestei aplicații');
    items = [];
    for (const p of m.photos) {
      const d = files.get(p.file);
      if (!d || await sha(d) !== p.sha256) throw new Error(`checksum diferit pentru ${p.name}`);
      items.push({ id: p.id, name: p.name, type: p.type, sha256: p.sha256, data: d.buffer });
    }
  } catch (e) {
    say(`Restaurare refuzată: ${e.message}. Datele curente nu au fost modificate.`);
    return;
  }
  await tx('readwrite', s => { for (const i of items) s.put(i); });
  dropArchive();
  say(`Restaurare reușită: ${items.length} din ${items.length}, checksum identic.`);
});

addEventListener('online', () => draw());
addEventListener('offline', () => draw());

(async () => {
  try {
    if (navigator.storage && navigator.storage.persist)
      persisted = await navigator.storage.persisted() || await navigator.storage.persist();
  } catch { /* rămâne „Neacordată” */ }
  await run(async () => {
    const n = (await all()).length;
    say(n ? `Aplicația a pornit și a găsit ${n} ${n === 1 ? 'poză salvată' : 'poze salvate'}.` : 'Aplicația a pornit. Adaugă o poză de test.');
  })();
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      swReady = true;
      await draw();
    } catch (e) { say(`Modul offline nu este disponibil: ${e.message}`); }
  }
})();
