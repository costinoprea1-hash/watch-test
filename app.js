import * as C from './core.js';
const $ = id => document.getElementById(id), now = () => new Date().toISOString(), uid = () => crypto.randomUUID();
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const thisYear = () => Number(today().slice(0, 4));

/* ---------- baza locală ---------- */
let db, S = C.emptyState(), photos = [], meta = { lastBackup: null, dirty: false };
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('watch-archive', 1);
  r.onupgradeneeded = () => { for (const n of ['doc', 'photos', 'originals']) r.result.createObjectStore(n, n === 'doc' ? undefined : { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  r.onblocked = () => no(new Error('Închide celelalte ferestre ale aplicației'));
});
const tx = (mode, work) => new Promise((ok, no) => {
  const t = db.transaction(['doc', 'photos', 'originals'], mode), q = work(n => t.objectStore(n));
  t.oncomplete = () => ok(q?.result); t.onabort = () => no(t.error || new Error('Salvarea a fost întreruptă'));
});
async function load() {
  S = await tx('readonly', s => s('doc').get('state')) || C.emptyState();
  meta = await tx('readonly', s => s('doc').get('meta')) || meta;
  photos = await tx('readonly', s => s('photos').getAll());
}
async function commit(next, extra = () => {}) {
  const m = { ...meta, dirty: true };
  await tx('readwrite', s => { s('doc').put(next, 'state'); s('doc').put(m, 'meta'); extra(s); });
  S = next; meta = m; photos = await tx('readonly', s => s('photos').getAll());
}

/* ---------- elemente de ecran ---------- */
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e[k] = v; else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v; else e.setAttribute(k === 'cls' ? 'class' : k, v);
  }
  e.append(...kids.flat(3).filter(k => k != null && k !== false)); return e;
}
function svg(body, box = '0 0 24 24') { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`; return t.content.firstChild; }
let toastTimer;
function say(text, ms = 4500) {
  const t = $('toast'); clearTimeout(toastTimer); if (t.matches(':popover-open')) t.hidePopover();
  t.textContent = text; t.showPopover(); toastTimer = setTimeout(() => t.hidePopover(), ms);
}
let busy = false;
const act = fn => async ev => {
  ev?.preventDefault?.(); if (busy) return; busy = true;
  try { await fn(ev); } catch (e) { say(e.name === 'QuotaExceededError' ? 'Nu mai este spațiu. Nimic nu a fost modificat.' : e.message || String(e), 8000); }
  finally { busy = false; }
};
const btn = (t, on, cls = '') => h('button', { type: 'button', cls, onclick: act(on) }, t);
const facts = list => h('dl', null, list.filter(Boolean).map(([a, b, cls]) => h('div', null, h('dt', null, a), h('dd', { cls: `num ${cls || ''}` }, b))));
const field = (label, el) => h('label', { cls: 'f' }, h('span', null, label), el);
const input = (name, value, p) => h('input', { name, value: String(value ?? ''), autocomplete: 'off', ...p });
const select = (name, list, value) => h('select', { name }, list.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return h('option', { value: String(v ?? ''), selected: String(v ?? '') === String(value ?? '') }, t); }));
const pickFile = (label, accept, on, cls = '') => h('label', { cls: `btn ${cls}` }, label, h('input', { type: 'file', accept, onchange: act(async e => { const f = e.target.files[0]; if (!f) return; try { await on(f); } finally { e.target.value = ''; } }) }));

/* ---------- poze ---------- */
const urls = new Map();
const url = (id, buf, type) => { if (!urls.has(id)) urls.set(id, URL.createObjectURL(new Blob([buf], { type }))); return urls.get(id); };
const of = id => photos.filter(p => p.watchId === id).sort((a, b) => (b.kind === 'own') - (a.kind === 'own') || a.added.localeCompare(b.added));
const DIAL = Array.from({ length: 12 }, (_, i) => `<path d="M100 42v${i % 3 ? 7 : 13}" transform="rotate(${i * 30} 100 100)"/>`).join('');
function pic(w, cls = '') {
  const p = of(w.id)[0];
  if (p?.thumb) return h('span', { cls: `pic ${cls}` }, h('img', { src: url(`t${p.id}`, p.thumb, 'image/jpeg'), alt: '' }), p.kind !== 'own' && !cls && h('span', { cls: 'tag' }, 'Reprezentativă'));
  return h('span', { cls: `pic ${cls}` }, svg(`<g fill="none" stroke="#C9A96E" stroke-width="3" stroke-linecap="round"><circle cx="100" cy="100" r="68"/>${DIAL}<path d="M100 100V66M100 100l24 14" stroke="#F5E9CE"/></g>`, '0 0 200 200'));
}
async function thumb(file) {
  const img = new Image(), u = URL.createObjectURL(file);
  try {
    img.src = u; await img.decode();
    const k = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight)), c = h('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .85)); if (!b) throw 0; return await b.arrayBuffer();
  } catch { throw new Error('Fișierul nu poate fi citit ca imagine'); } finally { URL.revokeObjectURL(u); }
}

/* ---------- ecrane ---------- */
let tab = 'home', seg = 'owned', query = '', eur = false, year = null;
const show = m => m == null ? 'Necompletat' : eur ? C.money(C.fromRON(m, S.settings.planRate), 'EUR') : C.money(m);
const STATUS = { owned: 'Deținut', planned: 'Wishlist', archived: 'Arhivat' };
const capText = w => w.cap ? C.money(w.cap.minor, w.cap.cur) : 'Fără plafon';
const rank = w => w.priority ? C.PRIORITIES.indexOf(w.priority) : 9;
const row = w => h('button', { cls: 'row', type: 'button', onclick: () => detail(w.id) }, pic(w, 'mini'), h('span', { cls: 'mid' }, h('b', null, `${w.brand} ${w.model}`), h('span', { cls: 'mute' }, [w.priority, w.vintage && 'vintage', w.ref].filter(Boolean).join(' · '))), h('span', { cls: 'end num' }, w.cap ? capText(w) : '—'));
const money = () => btn(eur ? 'Arată în lei' : 'Arată în EUR', () => { eur = !eur; draw(); }, 'text');
function budgetFacts(y) {
  return facts([['Disponibil', show(y.available)], ['Cheltuit', show(y.spent)], ['Rămas', show(y.remaining), y.remaining < 0 && 'bad'], ['Planificat', show(y.plan)],
    ['După plan', show(y.after), y.after < 0 && 'bad'], y.saved ? [y.saved > 0 ? 'Economii față de plafon' : 'Depășire față de plafon', show(Math.abs(y.saved)), y.saved < 0 && 'bad'] : null,
    y.unknown ? ['Achiziții cu total incomplet', String(y.unknown), 'bad'] : null, y.noCap ? ['Modele fără plafon', String(y.noCap), 'bad'] : null]);
}
function bar(y) {
  const t = Math.max(y.available, y.spent + y.plan, 1), pc = v => `width:${Math.max(0, v) / t * 100}%`;
  return h('div', { cls: 'bar', role: 'img', 'aria-label': `Cheltuit ${show(y.spent)}, planificat ${show(y.plan)}` }, h('i', { style: pc(y.spent) }), h('i', { style: pc(y.plan) }));
}
const welcome = () => [h('h1', null, 'The Watch Archive'), h('div', { cls: 'card' }, h('h3', null, 'Arhiva este goală'), h('p', { cls: 'mute', style: 'margin-top:6px' }, 'Importă colectia-mea.json din Fișiere sau adaugă primul ceas.'),
  pickFile('Importă colecția', '.json,.csv,application/json,text/csv', importFile, 'main'), btn('Adaugă un ceas', () => edit()), pickFile('Restaurează din backup', '.zip,application/zip', restore))];
const views = {
  home() {
    if (!S.watches.length) return welcome();
    const y = C.yearSummary(S, thisYear()), own = S.watches.filter(w => w.status === 'owned').length, plan = S.watches.filter(w => w.status === 'planned');
    const next = plan.filter(w => w.year === y.year).sort((a, b) => rank(a) - rank(b)), brands = {};
    S.watches.filter(w => w.status === 'owned').forEach(w => { brands[w.brand] = (brands[w.brand] || 0) + 1; });
    const many = Object.entries(brands).filter(x => x[1] > 1).sort((a, b) => b[1] - a[1]);
    return [h('h1', null, 'The Watch Archive'),
      meta.dirty && h('div', { cls: 'card' }, h('h3', null, 'Ai modificări fără backup'), h('p', { cls: 'mute', style: 'margin:4px 0 0' }, meta.lastBackup ? `Ultimul backup: ${stamp(meta.lastBackup)}` : 'Nu există încă niciun backup.'), btn('Fă backup', () => go('data'))),
      h('div', { cls: 'card hero' }, h('div', { cls: 'head' }, h('span', { cls: 'mute' }, `Rămas în ${y.year}`), money()), h('div', { cls: 'big num' }, show(y.remaining)), bar(y), facts([['Planificat', show(y.plan)], ['Cheltuit', show(y.spent)], ['După plan', show(y.after), y.after < 0 && 'bad']])),
      h('div', { cls: 'card' }, facts([['Ceasuri deținute', String(own)], ['Planificate', String(plan.length)], ...many.map(([b, n]) => [b, `${n} deținute`])])),
      next.length && [h('h2', null, `Urmează în ${y.year}`), h('div', { cls: 'card' }, next.slice(0, 5).map(row)), next.length > 5 && btn(`Vezi toate cele ${next.length}`, () => go('plan'))]];
  },
  items() {
    const box = h('div'), fill = () => {
      const q = query.trim().toLocaleLowerCase('ro');
      const list = S.watches.filter(w => w.status === seg && `${w.brand} ${w.model} ${w.ref} ${w.kind || ''} ${w.year || ''}`.toLocaleLowerCase('ro').includes(q));
      box.replaceChildren(list.length ? h('div', { cls: 'grid' }, list.map(w => h('button', { cls: 'tile', type: 'button', onclick: () => detail(w.id) }, pic(w), h('span', { cls: 'in' }, h('b', null, w.brand), w.model, h('span', { cls: 'mute' }, w.status === 'planned' ? `${w.year} · ${capText(w)}` : w.ref || ''))))) : h('p', { cls: 'empty mute' }, q ? 'Niciun rezultat.' : 'Nimic aici deocamdată.'));
    };
    fill();
    return [h('div', { cls: 'head', style: 'margin-bottom:14px' }, h('h1', null, 'Colecție'), btn('Adaugă', () => edit(), 'text')),
      h('div', { cls: 'seg' }, [['owned', 'Deținute'], ['planned', 'Wishlist'], ['archived', 'Arhivă']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(seg === k), onclick: () => { seg = k; draw(); } }, t))),
      field('Caută', input('q', query, { type: 'search', placeholder: 'Marcă, model, referință', oninput: e => { query = e.target.value; fill(); } })), box];
  },
  plan() {
    const ys = [...new Set(S.watches.filter(w => w.status === 'planned').map(w => w.year))].sort();
    return [h('div', { cls: 'head', style: 'margin-bottom:8px' }, h('h1', null, 'Plan'), money()), !ys.length && h('p', { cls: 'empty mute' }, 'Nu ai achiziții planificate.'),
      ys.map(n => { const y = C.yearSummary(S, n), v = y.vintage.length; return [h('h2', null, String(n)), h('div', { cls: 'card' },
        h('p', { cls: 'num' }, `${y.count} ${y.count === 1 ? 'ceas' : 'ceasuri'} · ${show(y.plan)}`), h('p', { cls: v > 1 ? 'bad' : 'mute' }, v > 1 ? `${v} vintage în același an. Regula ta este maximum unul.` : v ? 'Vintage: 1 din 1' : 'Vintage: 0 din 1'),
        S.watches.filter(w => w.status === 'planned' && w.year === n).sort((a, b) => rank(a) - rank(b)).map(row)) ]; })];
  },
  budget() {
    const ys = C.years(S); if (!ys.length) ys.push(thisYear()); if (!ys.includes(year)) year = ys.includes(thisYear()) ? thisYear() : ys[0];
    const y = C.yearSummary(S, year), log = S.events.filter(e => e.year === year || e.from === year || e.to === year).toReversed();
    const name = id => { const w = S.watches.find(x => x.id === id); return w ? `${w.brand} ${w.model}` : 'Ceas'; };
    const line = e => e.type === 'purchase' ? [name(e.watchId), e.totalRON == null ? 'Total incomplet' : show(-e.totalRON)] : e.type === 'return' ? [`Retur: ${name(e.watchId)}`, e.refundRON == null ? 'Necompletat' : show(e.refundRON)]
      : e.type === 'adjust' ? [e.note || 'Ajustare buget', show(e.minor)] : e.to === year ? [`Transfer din ${e.from}`, show(e.minor)] : [`Transfer în ${e.to}`, show(-e.minor)];
    return [h('div', { cls: 'head', style: 'margin-bottom:14px' }, h('h1', null, 'Buget'), money()),
      h('div', { cls: 'seg' }, ys.map(n => h('button', { type: 'button', 'aria-pressed': String(n === year), onclick: () => { year = n; draw(); } }, String(n)))),
      h('div', { cls: 'card' }, bar(y), budgetFacts(y)), y.closed ? h('p', { cls: 'mute' }, 'Anul este închis.') : [btn('Modifică bugetul', () => budgetForm(year)), btn(`Închide anul ${year}`, () => closeForm(year))],
      log.length && [h('h2', null, 'Istoric'), h('div', { cls: 'card' }, facts(log.map(line)))],
      h('h2', null, 'Curs de plan'), h('div', { cls: 'card' }, h('p', { cls: 'num' }, `1 EUR = ${C.plain(S.settings.planRate, 4)} lei`), h('p', { cls: 'mute' }, 'Folosit doar pentru plafoane și afișare. Nu este un curs actual și nu schimbă achizițiile înregistrate.'), btn('Schimbă cursul', rateForm))];
  },
  data() {
    return [h('h1', null, 'Date'), h('div', { cls: 'card' }, h('h3', null, 'Backup complet'), h('p', { cls: 'mute', style: 'margin:6px 0 0' }, `${meta.lastBackup ? `Ultimul: ${stamp(meta.lastBackup)}.` : 'Niciun backup încă.'} ${meta.dirty ? 'Ai modificări nesalvate în backup.' : ''} Conține fișele, bugetele și pozele originale.`), backupButtons()),
      h('div', { cls: 'card' }, h('h3', null, 'Restaurare'), h('p', { cls: 'mute', style: 'margin:6px 0 0' }, 'Înlocuiește toate datele din aplicație, după verificarea arhivei.'), pickFile('Alege arhiva', '.zip,application/zip', restore)),
      h('div', { cls: 'card' }, h('h3', null, 'Import și CSV'), h('p', { cls: 'mute', style: 'margin:6px 0 0' }, 'Importul adaugă fișe noi și nu suprascrie fișele existente. CSV-ul nu conține poze sau istoric.'), pickFile('Importă JSON sau CSV', '.json,.csv,application/json,text/csv', importFile), btn('Exportă CSV', () => send(new File([C.toCSV(S)], `watch-archive-${today()}.csv`, { type: 'text/csv' })))),
      h('p', { cls: 'mute' }, 'Datele stau doar pe acest telefon. Ștergerea aplicației de pe ecranul principal le șterge și pe ele.')];
  }
};
const ICONS = { home: ['Acasă', '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>'], items: ['Colecție', '<circle cx="12" cy="12" r="6"/><path d="M12 9v3l2 1M9 6.500 9.500 2h5l.5 4.500M9 17.500l.5 4.500h5l.5-4.500"/>'], plan: ['Plan', '<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>'], budget: ['Buget', '<path d="M4 7h16v12H4zM4 7l11-3v3M15 13h5"/>'], data: ['Date', '<path d="M12 3v11M8 10l4 4 4-4M4 16v4h16v-4"/>'] };
function draw() {
  $('app').replaceChildren(...[views[tab]()].flat(4).filter(Boolean));
  $('tabs').replaceChildren(...Object.entries(ICONS).map(([k, [t, i]]) => h('button', { type: 'button', 'aria-current': tab === k ? 'page' : null, onclick: () => go(k) }, svg(i), t)));
}
const go = k => { close(); tab = k; draw(); scrollTo(0, 0); $('app').focus({ preventScroll: true }); };
const stamp = t => new Date(t).toLocaleString('ro-RO', { dateStyle: 'medium', timeStyle: 'short' });

/* ---------- ferestre ---------- */
function close() { if ($('sheet').open) $('sheet').close(); }
let fullUrl;
function sheet(title, kids, back) {
  $('sheet').replaceChildren(h('div', { cls: 'sheet' }, h('div', { cls: 'head' }, h('h2', null, title), btn(back ? 'Înapoi' : 'Închide', back || close, 'text')), kids));
  if (!$('sheet').open) $('sheet').showModal(); $('sheet').scrollTop = 0;
}
const form = (kids, label, on) => h('form', { onsubmit: act(e => on(Object.fromEntries(new FormData(e.target)))) }, kids, h('button', { cls: 'main', type: 'submit' }, label));
const sum = (v, cur) => { const m = C.parseMoney(v); return m == null ? null : { minor: m, cur }; };

async function detail(id, photoId) {
  const w = S.watches.find(x => x.id === id), list = of(id), p = list.find(x => x.id === photoId) || list[0], b = C.purchaseOf(S, id);
  let view = pic(w, 'show');
  if (p) { const o = await tx('readonly', s => s('originals').get(p.id)); if (fullUrl) URL.revokeObjectURL(fullUrl); fullUrl = URL.createObjectURL(new Blob([o.data], { type: p.type })); view = h('span', { cls: 'pic show' }, h('img', { src: fullUrl, alt: `${w.brand} ${w.model}` }), h('span', { cls: 'tag' }, p.kind === 'own' ? 'Exemplarul meu' : 'Reprezentativă')); }
  sheet(`${w.brand} ${w.model}`, [view, list.length > 1 && h('div', { cls: 'strip' }, list.map((x, i) => h('button', { type: 'button', 'aria-label': `Poza ${i + 1}`, onclick: () => detail(id, x.id) }, h('span', { cls: 'pic' }, h('img', { src: url(`t${x.id}`, x.thumb, 'image/jpeg'), alt: '' }))))),
    h('div', { cls: 'card' }, facts([['Stare', STATUS[w.status]], ['Referință', w.ref || 'Necompletat'], w.kind && ['Tip', w.kind], w.status === 'planned' && ['An', String(w.year)], w.cap && ['Plafon', capText(w)], w.alert && ['Țintă de preț', C.money(w.alert.minor, w.alert.cur)], w.vintage && ['Vintage', 'Da'], w.priority && ['Prioritate', w.priority], w.status === 'planned' && ['Condiție acceptată', w.condition || 'Necompletat'],
      w.status === 'owned' && ['Preț de achiziție', b ? C.money(b.total, b.cur) : 'Necompletat'], b && ['Data plății', b.date.split('-').reverse().join('.')], b && b.cur !== 'RON' && ['Total în lei', C.money(b.totalRON)], b?.merchant && ['Comerciant', b.merchant]])),
    w.notes && h('p', { style: 'white-space:pre-wrap' }, w.notes), w.status === 'planned' && btn('Înregistrează achiziția', () => buyForm(w), 'main'), btn('Modifică fișa', () => edit(w)),
    pickFile('Adaugă poza exemplarului meu', 'image/*', f => addPhoto(w, f, 'own')), pickFile('Adaugă poză reprezentativă', 'image/*', f => addPhoto(w, f, 'representative')),
    w.status === 'owned' && !b && btn('Completează achiziția', () => buyForm(w)), b && btn('Înregistrează returul', () => returnForm(w)),
    p && btn('Șterge poza afișată', async () => { if (!confirm('Ștergi definitiv această poză din aplicație?')) return; await commit(S, s => { s('photos').delete(p.id); s('originals').delete(p.id); }); draw(); await detail(id); }, 'danger'),
    w.status === 'archived' ? !b && btn('Readu în wishlist', () => edit({ ...w, status: 'planned', year: w.year || thisYear() })) : btn('Arhivează', async () => { if (!confirm(`Arhivezi ${w.brand} ${w.model}?`)) return; await commit(C.saveWatch(S, { ...w, status: 'archived' })); close(); draw(); say('Ceasul este în Arhivă.'); }),
    !S.events.some(e => e.watchId === id) && btn('Șterge fișa', async () => { if (!confirm(`Ștergi definitiv ${w.brand} ${w.model} și pozele lui?`)) return; await commit(C.removeWatch(S, id), s => of(id).forEach(x => { s('photos').delete(x.id); s('originals').delete(x.id); })); close(); draw(); say('Fișa a fost ștearsă.'); }, 'danger')]);
}
async function addPhoto(w, f, kind) {
  say('Se salvează poza…'); const t = await thumb(f), data = await f.arrayBuffer(), id = uid();
  const p = { id, watchId: w.id, kind, name: f.name, type: f.type || 'application/octet-stream', size: data.byteLength, sha256: await C.sha256(data), thumb: t, added: now() };
  await commit(S, s => { s('photos').put(p); s('originals').put({ id, data }); }); draw(); await detail(w.id, id); say('Poza este salvată.');
}
function edit(w) {
  const isNew = !w; w ??= { id: uid(), brand: '', model: '', ref: '', status: seg === 'owned' && tab === 'items' ? 'owned' : 'planned', year: thisYear(), cap: null, alert: null, vintage: false, priority: null, condition: null, kind: null, notes: '' };
  const none = l => [['', 'Necompletat'], ...l], back = S.watches.some(x => x.id === w.id) ? () => detail(w.id) : null;
  const locked = !!C.purchaseOf(S, w.id);
  sheet(isNew ? 'Ceas nou' : 'Modifică fișa', form([field('Marcă', input('brand', w.brand, { required: true })), field('Model', input('model', w.model, { required: true })), field('Referință', input('ref', w.ref)),
    !locked && field('Stare', select('status', Object.entries(STATUS), w.status)), field('An planificat', input('year', w.year, { inputmode: 'numeric' })),
    h('div', { cls: 'two' }, field('Plafon', input('cap', w.cap ? C.plain(w.cap.minor) : '', { inputmode: 'decimal' })), field('Monedă', select('capCur', [['RON', 'lei'], 'EUR'], w.cap?.cur || 'EUR'))),
    h('div', { cls: 'two' }, field('Țintă de preț', input('alert', w.alert ? C.plain(w.alert.minor) : '', { inputmode: 'decimal' })), field('Monedă', select('alertCur', [['RON', 'lei'], 'EUR'], w.alert?.cur || 'EUR'))),
    field('Prioritate', select('priority', none(C.PRIORITIES), w.priority)), field('Condiție acceptată', select('condition', none(C.CONDITIONS), w.condition)), field('Tip', select('kind', none(C.TYPES), w.kind)),
    h('label', { cls: 'check' }, h('input', { type: 'checkbox', name: 'vintage', checked: !!w.vintage }), 'Este vintage'), field('Notițe', h('textarea', { name: 'notes' }, w.notes || ''))], 'Salvează', async f => {
    const n = { ...w, brand: f.brand.trim(), model: f.model.trim(), ref: f.ref.trim(), status: f.status || w.status, year: f.year ? Number(f.year) : null, cap: sum(f.cap, f.capCur), alert: sum(f.alert, f.alertCur), priority: f.priority || null, condition: f.condition || null, kind: f.kind || null, vintage: !!f.vintage, notes: f.notes.trim() };
    const next = C.saveWatch(S, n);
    if (n.status === 'planned' && n.vintage) { const o = C.vintageIn(next, n.year, n.id); if (o.length && !confirm(`${n.year} are deja un vintage: ${o[0].brand} ${o[0].model}. Regula ta este maximum unul pe an. Salvezi totuși?`)) return; }
    if (n.status === 'planned') { const a = C.yearSummary(next, n.year), b = C.yearSummary(S, n.year); if (a.after < 0 && a.after < b.after && !confirm(`Planul pentru ${n.year} depășește bugetul cu ${C.money(-a.after)}. Bugetul nu se schimbă automat. Salvezi?`)) return; }
    await commit(next); draw(); await detail(n.id); say('Fișa este salvată.');
  }), back);
}
function buyForm(w) {
  const num = (n, l) => field(l, input(n, '', { inputmode: 'decimal' }));
  sheet('Achiziție', [h('p', { cls: 'mute' }, `${w.brand} ${w.model}. Lasă gol ce nu cunoști; câmpurile goale nu devin zero.`), form([field('Data plății', input('date', today(), { type: 'date', required: true })), h('div', { cls: 'two' }, num('price', 'Preț plătit'), field('Monedă', select('cur', C.CURRENCIES.map(c => [c, c === 'RON' ? 'lei' : c]), w.cap?.cur || 'RON'))),
    field('Curs în lei, dacă nu ai plătit în lei', input('rate', '', { inputmode: 'decimal', placeholder: 'de pe extrasul bancar' })), num('transport', 'Transport'), num('tax', 'Taxe'), num('other', 'Alte costuri'), field('Comerciant', input('merchant', ''))], 'Salvează achiziția', async f => {
    const m = k => C.parseMoney(f[k]), next = C.purchase(S, { id: uid(), ts: now(), watchId: w.id, date: f.date, price: m('price'), transport: m('transport'), tax: m('tax'), other: m('other'), cur: f.cur, rate: C.parseRate(f.rate), merchant: f.merchant.trim() });
    const e = next.events.at(-1), y = C.yearSummary(next, e.year), warn = [];
    if (e.totalRON == null) warn.push('Totalul în lei rămâne incomplet.');
    if (e.capRON != null && e.totalRON > e.capRON) warn.push(`Depășești plafonul cu ${C.money(e.totalRON - e.capRON)}.`);
    if (y.remaining < 0) warn.push(`Depășești bugetul ${e.year} cu ${C.money(-y.remaining)}.`);
    if (w.vintage && y.vintage.length > 1) warn.push(`Ai deja un vintage în ${e.year}.`);
    if (!confirm(`${w.brand} ${w.model}\nTotal: ${C.money(e.total, e.cur)}\n${warn.join('\n')}\n\nSalvezi achiziția?`)) return;
    await commit(next); draw(); await detail(w.id); say('Achiziția este înregistrată.');
  })], () => detail(w.id));
}
const returnForm = w => sheet('Retur', [h('p', { cls: 'mute' }, 'Achiziția rămâne în istoric. Suma integrală revine în bugetul anului în care primești banii.'), form(field('Data rambursării', input('date', today(), { type: 'date', required: true })), 'Înregistrează returul', async f => { const n = C.giveBack(S, { id: uid(), ts: now(), watchId: w.id, date: f.date }); if (!confirm(`Confirmi returul pentru ${w.brand} ${w.model}?`)) return; await commit(n); close(); draw(); say('Returul este înregistrat.'); })], () => detail(w.id));
const budgetForm = y => sheet(`Buget ${y}`, [h('p', null, `Disponibil acum: ${C.money(C.yearSummary(S, y).available)}`), form([field('Operațiune', select('sign', [['1', 'Adaugă'], ['-1', 'Scade']], '1')), field('Sumă în lei', input('v', '', { inputmode: 'decimal', required: true })), field('Motiv', input('note', ''))], 'Salvează', async f => { const v = C.parseMoney(f.v) * Number(f.sign), n = C.adjust(S, { id: uid(), ts: now(), year: y, minor: v, note: f.note.trim() }); if (!confirm(`Bugetul ${y} devine ${C.money(C.yearSummary(n, y).available)}. Confirmi?`)) return; await commit(n); close(); draw(); say('Bugetul este actualizat.'); })]);
const rateForm = () => sheet('Curs de plan', form(field('Lei pentru 1 EUR', input('r', C.plain(S.settings.planRate, 4), { inputmode: 'decimal', required: true })), 'Salvează', async f => { const n = structuredClone(S); n.settings.planRate = C.parseRate(f.r); if (!n.settings.planRate) throw new Error('Introdu cursul'); await commit(n); close(); draw(); say('Cursul de plan este actualizat.'); }));
function closeForm(y) {
  const box = h('div'), check = h('input', { type: 'checkbox', checked: true, onchange: () => paint() });
  const paint = () => { const p = C.previewClose(S, y, check.checked); box.replaceChildren(h('div', { cls: 'card' }, facts([['Ceasuri mutate', String(p.moved.length)], ['Bani transferați', C.money(p.amount)], [`${y + 1}, după plan`, C.money(p.nextAfter), p.nextAfter < 0 && 'bad']])), ...[
    y >= thisYear() && `Anul ${y} nu s-a încheiat încă.`, p.deficit && `Deficitul de ${C.money(p.deficit)} nu se transferă.`, p.unknown && `${p.unknown} achiziții au totalul incomplet, deci suma transferată poate fi prea mare.`, p.vintageConflict.length && `${y + 1} ar avea mai multe vintage: ${p.vintageConflict.map(w => `${w.brand} ${w.model}`).join(', ')}. Mută unul în alt an după închidere.`].filter(Boolean).map(t => h('p', { cls: 'bad' }, t))); };
  paint();
  sheet(`Închide ${y}`, [h('p', { cls: 'mute' }, `Ceasurile necumpărate trec în ${y + 1}. Operațiunea nu se poate anula din aplicație; fă backup înainte.`), h('label', { cls: 'check' }, check, 'Transferă și banii rămași'), box, btn('Închide anul', async () => { if (!confirm(`Închizi definitiv anul ${y}?`)) return; await commit(C.closeYear(S, { id: uid(), ts: now(), year: y, withMoney: check.checked })); year = y + 1; close(); draw(); say(`Anul ${y} este închis.`); }, 'main')]);
}

/* ---------- backup și import ---------- */
async function send(file) {
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') { say('Salvarea a fost anulată.'); return false; } throw e; } }
  const u = URL.createObjectURL(file), a = h('a', { href: u, download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); return true;
}
function backupButtons() {
  const box = h('div'), prep = btn('Pregătește backupul', async () => {
    say('Se pregătește arhiva…'); const snap = S, orig = new Map((await tx('readonly', s => s('originals').getAll())).map(o => [o.id, o.data])), t = now();
    const file = new File([await C.packBackup(snap, photos.map(p => ({ ...p, data: orig.get(p.id) })), t)], `watch-archive-${t.slice(0, 19).replace(/[:T]/g, '-')}.zip`, { type: 'application/zip' });
    box.replaceChildren(btn('Salvează în Files', async () => { if (!await send(file)) return; const m = { lastBackup: t, dirty: S !== snap }; await tx('readwrite', s => s('doc').put(m, 'meta')); meta = m; draw(); say('Verifică în Files că arhiva apare în iCloud Drive.', 7000); }, 'main'));
    say('Backupul este pregătit. Apasă „Salvează în Files”.');
  }); box.append(prep); return box;
}
async function restore(f) {
  let b; try { b = await C.readBackup(await f.arrayBuffer()); } catch (e) { throw new Error(`Restaurare refuzată: ${e.message}. Datele actuale sunt neschimbate.`); }
  if (!confirm(`Arhiva din ${stamp(b.created)} are ${b.state.watches.length} fișe și ${b.photos.length} poze.\n\nÎnlocuiește cele ${S.watches.length} fișe și ${photos.length} poze din aplicație?`)) return;
  const m = { lastBackup: b.created, dirty: false };
  await tx('readwrite', s => { s('photos').clear(); s('originals').clear(); s('doc').put(b.state, 'state'); s('doc').put(m, 'meta'); for (const { data, ...p } of b.photos) { s('photos').put(p); s('originals').put({ id: p.id, data }); } });
  await load(); tab = 'home'; draw(); say(`Restaurare reușită: ${b.state.watches.length} fișe și ${b.photos.length} poze, checksum identic.`, 8000);
}
async function importFile(f) {
  const t = await f.text(); let d;
  if (/\.csv$/i.test(f.name)) d = C.fromCSV(t); else { try { d = JSON.parse(t); } catch { throw new Error('Fișierul JSON este deteriorat'); } if (!Array.isArray(d?.watches)) throw new Error('Fișierul nu conține o listă de ceasuri'); }
  const { state, report: r } = C.merge(S, d);
  if (r.added && !confirm(`Adaugi ${r.added} fișe noi?`)) return;
  if (r.added || JSON.stringify(state) !== JSON.stringify(S)) await commit(state);
  draw(); say(`${r.added} adăugate, ${r.same} identice.${r.conflicts.length ? ` Diferite, păstrate neschimbate: ${r.conflicts.slice(0, 4).join(', ')}${r.conflicts.length > 4 ? ` și încă ${r.conflicts.length - 4}` : ''}.` : ''}`, 9000);
}

$('sheet').onclose = () => { $('sheet').replaceChildren(); };
(async () => {
  try { db = await open(); db.onversionchange = () => db.close(); await load(); draw(); }
  catch (e) { $('app').replaceChildren(h('p', { cls: 'empty' }, `Arhiva nu poate fi deschisă: ${e.message}. Nu șterge aplicația; datele pot fi încă în telefon.`)); return; }
  try { await navigator.storage?.persist?.(); } catch { /* backupul rămâne obligatoriu */ }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => say('Modul offline nu este disponibil acum.'));
})();
