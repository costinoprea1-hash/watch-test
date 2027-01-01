// Reguli pure: fără ecran, fără bază de date. Sumele sunt întregi în bani/cenți, cursurile în 1/10000.
export const SCHEMA = 1;
export const CURRENCIES = ['RON', 'EUR', 'CHF', 'USD', 'GBP'];
export const PRIORITIES = ['obligatoriu', 'dorit', 'opțional'];
export const CONDITIONS = ['nou', 'purtat', 'oricare'];
export const TYPES = ['mecanic', 'quartz', 'digital', 'smartwatch'];

export const emptyState = () => ({ schema: SCHEMA, settings: { planRate: 53494 }, watches: [], budgets: {}, events: [] });
const clone = s => structuredClone(s);
const fail = m => { throw new Error(m); };

/* ---------- numere ---------- */
function decimal(text, places) {
  let t = String(text ?? '').replace(/[\s\u00a0]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t) && places === 2) t = t.replace(/\./g, '');
  const m = /^(\d{1,9})(?:\.(\d+))?$/.exec(t);
  if (!m || (m[2] || '').length > places) fail(`Valoare invalidă: ${text}`);
  return Number(m[1]) * 10 ** places + Number((m[2] || '').padEnd(places, '0') || 0);
}
export const parseMoney = t => decimal(t, 2);
export const parseRate = t => { const r = decimal(t, 4); if (r === 0) fail('Cursul trebuie să fie mai mare decât zero'); return r; };
export const toRON = (minor, cur, rate) => minor == null ? null : cur === 'RON' ? minor : rate ? Math.floor((minor * rate + 5000) / 10000) : null;
export const fromRON = (minor, rate) => Math.sign(minor) * Math.floor((Math.abs(minor) * 10000 + rate / 2) / rate);
export function money(minor, cur = 'RON') {
  if (minor == null) return 'Necompletat';
  const a = Math.abs(minor), whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `${minor < 0 ? '−' : ''}${whole},${String(a % 100).padStart(2, '0')} ${cur === 'RON' ? 'lei' : cur}`;
}
export const plain = (minor, places = 2) => minor == null ? '' :
  `${Math.floor(minor / 10 ** places)},${String(minor % 10 ** places).padStart(places, '0')}`;

/* ---------- citire ---------- */
const voided = s => new Set(s.events.filter(e => e.type === 'void').map(e => e.purchaseId));
export const purchaseOf = (s, id) => {
  const returned = new Set(s.events.filter(e => e.type === 'return' || e.type === 'void').map(e => e.purchaseId));
  return s.events.findLast(e => e.type === 'purchase' && e.watchId === id && !returned.has(e.id)) || null;
};
export const isClosed = (s, year) => s.events.some(e => e.type === 'rollover' && e.from === year);
export const capRON = (s, w) => w.cap ? toRON(w.cap.minor, w.cap.cur, s.settings.planRate) : null;
export const vintageIn = (s, year, except) => s.watches.filter(w => {
  if (!w.vintage || w.id === except) return false;
  if (w.status === 'planned') return w.year === year;
  const p = purchaseOf(s, w.id);
  return !!p && p.year === year;
});
export function yearSummary(s, year) {
  let available = s.budgets[year]?.base ?? 0, spent = 0, unknown = 0, saved = 0;
  const gone = voided(s);
  for (const e of s.events) {
    if (e.type === 'adjust' && e.year === year) available += e.minor;
    if (e.type === 'transfer' && e.to === year) available += e.minor;
    if (e.type === 'transfer' && e.from === year) available -= e.minor;
    if (e.type === 'rollover' && e.to === year) available += e.minor;
    if (e.type === 'rollover' && e.from === year) available -= e.minor;
    if (e.type === 'purchase' && e.year === year && !gone.has(e.id)) {
      if (e.totalRON == null) unknown++;
      else {
        spent += e.totalRON;
        const back = s.events.some(r => r.type === 'return' && r.purchaseId === e.id);
        if (e.capRON != null && !back) saved += e.capRON - e.totalRON;
      }
    }
    if (e.type === 'return' && e.year === year && e.refundRON != null) spent -= e.refundRON;
  }
  const planned = s.watches.filter(w => w.status === 'planned' && w.year === year);
  const caps = planned.map(w => capRON(s, w));
  const plan = caps.reduce((a, c) => a + (c ?? 0), 0);
  const remaining = available - spent;
  return { year, available, spent, remaining, plan, after: remaining - plan, saved, unknown,
    noCap: caps.filter(c => c == null).length, count: planned.length, closed: isClosed(s, year), vintage: vintageIn(s, year) };
}
export const years = s => [...new Set([...Object.keys(s.budgets).map(Number),
  ...s.watches.filter(w => w.status === 'planned' && w.year).map(w => w.year),
  ...s.events.flatMap(e => [e.year, e.from, e.to].filter(Boolean))])].sort((a, b) => a - b);

/* ---------- modificări: întorc mereu o stare nouă ---------- */
const validYear = y => Number.isInteger(y) && y >= 2000 && y <= 2100;
export function checkWatch(w) {
  if (!w || typeof w.id !== 'string' || !w.id) fail('Fișă fără ID');
  if (!w.brand?.trim() || !w.model?.trim()) fail('Marca și modelul sunt obligatorii');
  if (!['owned', 'planned', 'archived'].includes(w.status)) fail('Stare necunoscută');
  if (w.status === 'planned' && !validYear(w.year)) fail('Alege un an între 2000 și 2100');
  for (const k of ['cap', 'alert']) if (w[k] && !(Number.isSafeInteger(w[k].minor) && w[k].minor >= 0 && ['RON', 'EUR'].includes(w[k].cur))) fail('Sumă invalidă');
  return w;
}
export function saveWatch(s, w) {
  checkWatch(w);
  const n = clone(s), i = n.watches.findIndex(x => x.id === w.id);
  const old = n.watches[i];
  if (w.status === 'planned' && isClosed(s, w.year) && old?.year !== w.year) fail(`Anul ${w.year} este închis`);
  if (i < 0) n.watches.push(clone(w)); else n.watches[i] = clone(w);
  return n;
}
export function removeWatch(s, id) {
  if (s.events.some(e => e.watchId === id)) fail('Ceasul are istoric. Arhivează-l în loc să îl ștergi');
  const n = clone(s); n.watches = n.watches.filter(w => w.id !== id); return n;
}
const checkDate = d => {
  const t = new Date(`${d}T12:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || isNaN(t) || t.toISOString().slice(0, 10) !== d) fail('Data nu este validă');
  return Number(d.slice(0, 4));
};
export function purchase(s, { id, watchId, date, price, transport, tax, other, cur, rate, merchant, ts }) {
  const n = clone(s), w = n.watches.find(x => x.id === watchId) || fail('Ceasul nu există');
  if (purchaseOf(s, watchId)) fail('Achiziția este deja înregistrată');
  const year = checkDate(date);
  if (isClosed(s, year)) fail(`Anul ${year} este închis`);
  if (!CURRENCIES.includes(cur)) fail('Monedă necunoscută');
  const total = price == null ? null : price + (transport ?? 0) + (tax ?? 0) + (other ?? 0);
  n.events.push({ id, type: 'purchase', ts, watchId, date, year, price, transport, tax, other, cur,
    rate: cur === 'RON' ? null : rate ?? null, total, totalRON: toRON(total, cur, rate),
    capRON: w.status === 'planned' ? capRON(s, w) : null, cap: w.cap ?? null, planYear: w.year ?? null, merchant: merchant || '' });
  w.status = 'owned';
  return n;
}
export function giveBack(s, { id, watchId, date, ts }) {
  const p = purchaseOf(s, watchId) || fail('Nu există o achiziție activă');
  const year = checkDate(date);
  if (date < p.date) fail('Returul nu poate fi înainte de achiziție');
  if (isClosed(s, year)) fail(`Anul ${year} este închis`);
  const n = clone(s);
  n.events.push({ id, type: 'return', ts, watchId, purchaseId: p.id, date, year, refundRON: p.totalRON });
  n.watches.find(w => w.id === watchId).status = 'archived';
  return n;
}
// Anulează o bifă greșită. Evenimentul inițial rămâne în istoric, dar nu mai contează în calcule.
export function undoPurchase(s, { id, watchId, ts }) {
  const p = purchaseOf(s, watchId) || fail('Nu există o achiziție activă');
  if (isClosed(s, p.year)) fail(`Anul ${p.year} este închis`);
  const n = clone(s), w = n.watches.find(x => x.id === watchId);
  n.events.push({ id, type: 'void', ts, watchId, purchaseId: p.id });
  if (p.planYear && !isClosed(s, p.planYear)) { w.status = 'planned'; w.year = p.planYear; }
  else if (p.planYear) { w.status = 'planned'; w.year = p.year; }
  return n;
}
export const buy = (s, p) => purchase(purchaseOf(s, p.watchId) ? undoPurchase(s, { id: `${p.id}-void`, watchId: p.watchId, ts: p.ts }) : s, p);
export function previewMove(s, watchId, to, withMoney = true) {
  const w = s.watches.find(x => x.id === watchId);
  if (!w || w.status !== 'planned') fail('Doar ceasurile planificate pot fi mutate');
  if (!validYear(to) || to === w.year) fail('Alege alt an');
  for (const y of [w.year, to]) if (isClosed(s, y)) fail(`Anul ${y} este închis`);
  const cap = capRON(s, w) ?? 0, a = yearSummary(s, w.year), b = yearSummary(s, to);
  const amount = withMoney ? Math.min(cap, Math.max(0, a.remaining)) : 0;
  return { from: w.year, to, cap, amount, afterFrom: a.after + cap - amount, afterTo: b.after - cap + amount, vintage: w.vintage ? vintageIn(s, to, w.id) : [] };
}
export function moveWatch(s, { id, watchId, to, withMoney, ts }) {
  const p = previewMove(s, watchId, to, withMoney), n = clone(s), w = n.watches.find(x => x.id === watchId);
  w.year = to; n.budgets[to] ??= { base: 0 };
  if (p.amount) n.events.push({ id, type: 'transfer', ts, from: p.from, to, minor: p.amount, name: `${w.brand} ${w.model}` });
  return n;
}
export function adjust(s, { id, year, minor, note, ts }) {
  if (!validYear(year)) fail('An invalid');
  if (isClosed(s, year)) fail(`Anul ${year} este închis`);
  if (!Number.isSafeInteger(minor) || !minor) fail('Introdu o sumă');
  const n = clone(s); n.budgets[year] ??= { base: 0 };
  n.events.push({ id, type: 'adjust', ts, year, minor, note: note || '' });
  return n;
}
export function previewClose(s, year, withMoney = true) {
  const a = yearSummary(s, year), b = yearSummary(s, year + 1);
  const moved = s.watches.filter(w => w.status === 'planned' && w.year === year);
  const amount = withMoney ? Math.max(0, a.remaining) : 0;
  const vintage = [...b.vintage, ...moved.filter(w => w.vintage)];
  return { year, moved, amount, deficit: Math.max(0, -a.remaining), nextAfter: b.after + amount - a.plan,
    vintageConflict: vintage.length > 1 ? vintage : [], unknown: a.unknown };
}
export function closeYear(s, { id, year, withMoney, ts }) {
  if (isClosed(s, year)) fail(`Anul ${year} este deja închis`);
  if (isClosed(s, year + 1)) fail(`Anul ${year + 1} este deja închis`);
  const p = previewClose(s, year, withMoney), n = clone(s);
  for (const w of n.watches) if (w.status === 'planned' && w.year === year) w.year = year + 1;
  n.budgets[year + 1] ??= { base: 0 };
  n.events.push({ id, type: 'rollover', ts, from: year, to: year + 1, minor: p.amount, watchIds: p.moved.map(w => w.id) });
  return n;
}

/* ---------- import ---------- */
export function checkState(s) {
  if (!s || s.schema !== SCHEMA) fail('Versiune de date necunoscută');
  if (!Array.isArray(s.watches) || !Array.isArray(s.events) || typeof s.budgets !== 'object' || !s.budgets) fail('Date incomplete');
  if (!Number.isSafeInteger(s.settings?.planRate) || s.settings.planRate <= 0) fail('Curs de plan invalid');
  s.watches.forEach(checkWatch);
  const ids = new Set(s.watches.map(w => w.id)), ev = new Set(s.events.map(e => e.id));
  if (ids.size !== s.watches.length || ev.size !== s.events.length) fail('ID-uri duplicate');
  if (s.events.some(e => !['purchase', 'return', 'adjust', 'rollover', 'transfer', 'void'].includes(e.type) || (e.watchId && !ids.has(e.watchId)))) fail('Istoric invalid');
  for (const [y, b] of Object.entries(s.budgets)) if (!validYear(Number(y)) || !Number.isSafeInteger(b?.base)) fail('Buget invalid');
  return s;
}
const stable = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
export function merge(s, incoming) {
  const n = clone(s), r = { added: 0, same: 0, conflicts: [] }, seen = new Set();
  const fresh = !s.watches.length && !s.events.length && !Object.keys(s.budgets).length;
  for (const w of incoming.watches) {
    checkWatch(w);
    if (seen.has(w.id)) fail(`ID duplicat în fișier: ${w.id}`);
    seen.add(w.id);
    const old = s.watches.find(x => x.id === w.id);
    if (!old) { n.watches.push(clone(w)); r.added++; }
    else if (stable(old) === stable(w)) r.same++;
    else r.conflicts.push(`${old.brand} ${old.model}`);
  }
  for (const [y, b] of Object.entries(incoming.budgets || {})) {
    if (!validYear(Number(y)) || !Number.isSafeInteger(b?.base)) fail('Buget invalid');
    n.budgets[y] ??= clone(b);
  }
  if (fresh && incoming.settings) n.settings = { ...n.settings, ...clone(incoming.settings) };
  return { state: checkState(n), report: r };
}
const COLS = ['id', 'marca', 'model', 'referinta', 'stare', 'an', 'plafon', 'moneda', 'vintage', 'prioritate', 'conditie', 'tip', 'note'];
const ST = { detinut: 'owned', planificat: 'planned', arhivat: 'archived' };
export function toCSV(s) {
  const q = v => { let t = String(v ?? ''); if (/^[=+\-@\t]/.test(t)) t = `'${t}`; return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const name = Object.fromEntries(Object.entries(ST).map(([a, b]) => [b, a]));
  return '\ufeff' + [COLS, ...s.watches.map(w => [w.id, w.brand, w.model, w.ref, name[w.status], w.year, w.cap ? plain(w.cap.minor) : '',
    w.cap?.cur, w.vintage ? 'da' : 'nu', w.priority, w.condition, w.kind, w.notes])].map(r => r.map(q).join(';')).join('\r\n');
}
export function fromCSV(text) {
  text = text.replace(/^\ufeff/, '');
  const head = text.split(/\r?\n/, 1)[0], sep = head.includes(';') ? ';' : ',';
  const rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  if (quoted) fail('CSV cu ghilimele neînchise');
  rows.at(-1).push(cell.replace(/\r$/, ''));
  const names = rows.shift().map(x => x.trim().toLowerCase());
  const miss = ['id', 'marca', 'model', 'stare'].filter(c => !names.includes(c)), extra = names.filter(c => !COLS.includes(c));
  if (miss.length || extra.length) fail(`Coloane CSV invalide. ${miss.length ? `Lipsesc: ${miss.join(', ')}. ` : ''}${extra.length ? `Necunoscute: ${extra.join(', ')}.` : ''}`);
  const errors = [], watches = [];
  rows.forEach((r, i) => {
    if (r.every(x => !x.trim())) return;
    try {
      if (r.length !== names.length) fail('număr greșit de coloane');
      const o = Object.fromEntries(names.map((k, j) => [k, r[j].trim().replace(/^'(?=[=+\-@])/, '')]));
      const pick = (v, list) => !v ? null : list.includes(v) ? v : fail(`valoare necunoscută „${v}”`);
      const cap = parseMoney(o.plafon);
      watches.push(checkWatch({ id: o.id, brand: o.marca, model: o.model, ref: o.referinta || '', status: ST[o.stare] || fail(`stare necunoscută „${o.stare}”`),
        year: o.an ? Number(o.an) : null, cap: cap == null ? null : { minor: cap, cur: pick(o.moneda, ['RON', 'EUR']) || fail('lipsește moneda') },
        alert: null, vintage: o.vintage === 'da', priority: pick(o.prioritate, PRIORITIES), condition: pick(o.conditie, CONDITIONS), kind: pick(o.tip, TYPES), notes: o.note || '' }));
    } catch (e) { errors.push(`rândul ${i + 2}: ${e.message}`); }
  });
  if (errors.length) fail(`Import refuzat. ${errors.slice(0, 5).join('; ')}`);
  return { watches };
}

/* ---------- ZIP fără compresie, cu CRC ---------- */
const enc = new TextEncoder(), dec = new TextDecoder();
export const sha256 = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = u => { let c = 0xFFFFFFFF; for (const b of u) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function header(size, f) { const v = new DataView(new ArrayBuffer(size)); for (const [at, n, x] of f) n === 4 ? v.setUint32(at, x, true) : v.setUint16(at, x, true); return new Uint8Array(v.buffer); }
function zip(files) {
  const body = [], central = []; let pos = 0, cs = 0;
  for (const { name, data } of files) {
    const n = enc.encode(name), c = crc(data), l = data.length;
    const common = a => [[a, 2, 20], [a + 2, 2, 0x800], [a + 8, 2, 33], [a + 10, 4, c], [a + 14, 4, l], [a + 18, 4, l], [a + 22, 2, n.length]];
    body.push(header(30, [[0, 4, 0x04034b50], ...common(4)]), n, data);
    central.push(header(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common(6), [42, 4, pos]]), n);
    pos += 30 + n.length + l; cs += 46 + n.length;
  }
  return new Blob([...body, ...central, header(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, cs], [16, 4, pos]])], { type: 'application/zip' });
}
function unzip(buf) {
  const v = new DataView(buf), out = new Map(); let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) fail('arhiva este incompletă');
  let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50 || v.getUint16(p + 10, true)) fail('arhiva este deteriorată sau recomprimată');
    const l = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), data = new Uint8Array(buf.slice(start, start + l));
    if (data.length !== l || crc(data) !== v.getUint32(p + 16, true)) fail('un fișier din arhivă este deteriorat');
    out.set(dec.decode(new Uint8Array(buf, p + 46, nl)), data);
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
export async function packBackup(state, photos, created) {
  const files = [], list = [], stateBytes = enc.encode(JSON.stringify(state, null, 1));
  for (const { data, thumb, ...p } of photos) {
    if (await sha256(data) !== p.sha256) fail(`Poza ${p.name} nu mai corespunde originalului`);
    files.push({ name: `originals/${p.id}`, data: new Uint8Array(data) });
    if (thumb) files.push({ name: `thumbs/${p.id}`, data: new Uint8Array(thumb) });
    list.push({ ...p, hasThumb: !!thumb });
  }
  const manifest = { app: 'watch-archive', version: 1, created, stateSha256: await sha256(stateBytes), photos: list };
  return zip([{ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 1)) }, { name: 'state.json', data: stateBytes }, ...files]);
}
export async function readBackup(buf) {
  let files;
  try { files = unzip(buf); } catch (e) { fail(e instanceof RangeError ? 'arhiva este deteriorată' : e.message); }
  const m = files.get('manifest.json'), raw = files.get('state.json');
  if (!m || !raw) fail('nu este o arhivă Watch Archive');
  const manifest = JSON.parse(dec.decode(m));
  if (manifest.app !== 'watch-archive' || manifest.version !== 1) fail('nu este o arhivă Watch Archive');
  if (await sha256(raw) !== manifest.stateSha256) fail('datele nu corespund checksumului');
  const state = checkState(JSON.parse(dec.decode(raw))), ids = new Set(state.watches.map(w => w.id)), photos = [];
  for (const { hasThumb, ...p } of manifest.photos) {
    const d = files.get(`originals/${p.id}`), t = files.get(`thumbs/${p.id}`);
    if (!d || await sha256(d) !== p.sha256) fail(`poza ${p.name} nu corespunde checksumului`);
    if (!ids.has(p.watchId) || (hasThumb && !t)) fail('arhiva are poze fără fișă');
    photos.push({ ...p, data: d.buffer, thumb: t ? t.buffer : null });
  }
  return { state, photos, created: manifest.created };
}
