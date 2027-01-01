import * as C from './core.js';
import { dial } from './dial.js';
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
const btn = (t, on, cls = '') => h('button', { type: 'button', cls: `g ${cls}`, onclick: act(on) }, t);
const facts = list => h('dl', null, list.filter(Boolean).map(([a, b, cls]) => h('div', null, h('dt', null, a), h('dd', { cls: `num ${cls || ''}` }, b))));
const field = (label, el) => h('label', { cls: 'f' }, h('span', null, label), el);
const input = (name, value, p) => h('input', { name, value: String(value ?? ''), autocomplete: 'off', ...p });
const select = (name, list, value) => h('select', { name }, list.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return h('option', { value: String(v ?? ''), selected: String(v ?? '') === String(value ?? '') }, t); }));
const pickFile = (label, accept, on, cls = '') => h('label', { cls: `btn ${cls}` }, label, h('input', { type: 'file', accept, onchange: act(async e => { const f = e.target.files[0]; if (!f) return; try { await on(f); } finally { e.target.value = ''; } }) }));

/* ---------- poze ---------- */
const urls = new Map();
const url = (id, buf, type) => { if (!urls.has(id)) urls.set(id, URL.createObjectURL(new Blob([buf], { type }))); return urls.get(id); };
const of = id => photos.filter(p => p.watchId === id).sort((a, b) => (b.kind === 'own') - (a.kind === 'own') || a.added.localeCompare(b.added));
function pic(w) {
  const p = of(w.id)[0];
  return h('span', { cls: 'pic' }, h('img', { src: p ? url(`t${p.id}`, p.thumb, 'image/jpeg') : dial(w), alt: '', decoding: 'async', style: frame(p?.focus) }));
}
const frame = f => f && [f.x, f.y, f.z].every(Number.isFinite) ? `transform-origin:${f.x}% ${f.y}%;transform:translate(${50 - f.x}%,${39 - f.y}%) scale(${f.z})` : null;
async function thumb(file) {
  const img = new Image(), u = URL.createObjectURL(file);
  try {
    img.src = u; await img.decode();
    const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight)), c = h('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .85)); if (!b) throw 0; return await b.arrayBuffer();
  } catch { throw new Error('Fișierul nu poate fi citit ca imagine'); } finally { URL.revokeObjectURL(u); }
}

/* ---------- ecrane ---------- */
let planYear = null, tab = 'home', seg = 'owned', query = '', eur = false, year = null;
const show = m => m == null ? 'Necompletat' : eur ? C.money(C.fromRON(m, S.settings.planRate), 'EUR') : C.money(m);
const STATUS = { owned: 'Deținut', planned: 'Wishlist', archived: 'Arhivat' };
const capText = w => w.cap ? C.money(w.cap.minor, w.cap.cur) : 'Fără plafon';
const rank = w => w.priority ? C.PRIORITIES.indexOf(w.priority) : 9;
const row = w => h('button', { cls: 'row', type: 'button', onclick: () => detail(w.id) }, pic(w), h('span', { cls: 'mid' }, h('b', null, `${w.brand} ${w.model}`), h('span', { cls: 'mute' }, [w.priority, w.vintage && 'vintage'].filter(Boolean).join(' · '))), h('span', { cls: 'end num' }, w.cap ? capText(w).replace(',00', '') : '—'));
const pcard = (w, sub, cls, tag, items) => h('div', { cls: 'glass pcard' }, h('button', { cls: 'who', type: 'button', onclick: () => detail(w.id) }, pic(w), h('span', { cls: 'mid' }, h('b', null, `${w.brand} ${w.model}`), tag, h('span', { cls: `num ${cls || 'mute'}` }, sub))), round('dots', `Opțiuni: ${w.brand} ${w.model}`, e => menu(e.currentTarget, items)));
const planRow = w => pcard(w, capText(w).replace(',00', ''), '', w.vintage && h('span', { cls: 'tag' }, 'Vintage'), [['swap', 'Mută în alt an', () => moveForm(w, close)], ['pen', 'Editează', () => edit(w, close)], ['check', 'Marchează cumpărat', () => buyForm(w, close)]]);
const doneRow = (w, p) => { const d = p.capRON != null && p.totalRON != null ? p.capRON - p.totalRON : null; return pcard(w, `${p.total == null ? 'Sumă necompletată' : C.money(p.total, p.cur)}${d ? d > 0 ? ` · economie ${C.money(d)}` : ` · peste plafon ${C.money(-d)}` : ''}`, d < 0 && 'bad', h('span', { cls: 'tag ok' }, 'Cumpărat'), [['pen', 'Corectează suma', () => buyForm(w, close)], ['undo', 'Anulează bifa', () => undo(w)]]); };
async function undo(w) { if (!confirm(`${w.brand} ${w.model} nu a fost cumpărat? Suma revine în buget.`)) return false; await commit(C.undoPurchase(S, { id: uid(), ts: now(), watchId: w.id })); draw(); say('Bifa a fost anulată.'); return true; }
const tile = (w, small) => h('button', { cls: 'tile', type: 'button', onclick: () => detail(w.id) }, pic(w), h('span', { cls: 'cap glass' }, h('b', null, w.brand), h('span', null, w.model), w.status === 'planned' && h('span', { cls: 'sub num' }, small ? capText(w).replace(',00', '') : `${w.year} · ${capText(w).replace(',00', '')}`)));
const reel = (list, small) => h('div', { cls: `reel ${small ? 'small' : ''}` }, list.map(w => tile(w, small)));
function ring(y) {
  const t = Math.max(y.available, y.spent + y.plan, 1), L = 2 * Math.PI * 43, arc = (v, from, c, o) => v > 0 ? `<circle cx="52" cy="52" r="43" stroke="${c}" stroke-opacity="${o}" stroke-dasharray="${v / t * L} ${L}" transform="rotate(${from / t * 360 - 90} 52 52)"/>` : '';
  return h('div', { cls: 'ring' }, svg(`<g fill="none" stroke-width="12"><circle cx="52" cy="52" r="43" stroke="#fff" stroke-opacity=".14"/>${arc(y.plan, y.spent, '#EBCB8D', .55)}${arc(y.spent, 0, '#fff', 1)}</g><text x="52" y="59" text-anchor="middle" fill="#fff" font-size="20" font-weight="600">${Math.round(y.spent / t * 100)}%</text>`, '0 0 104 104'),
    h('div', null, h('p', { cls: 'mute' }, `Rămas în ${y.year}`), h('div', { cls: 'big num' }, show(y.remaining)), h('p', { cls: 'mute' }, `${show(y.spent)} cheltuiți`)));
}
const money = () => btn(eur ? 'Arată în lei' : 'Arată în EUR', () => { eur = !eur; draw(); }, 'text');
function budgetFacts(y) {
  return facts([['Disponibil', show(y.available)], ['Cheltuit', show(y.spent)], ['Rămas', show(y.remaining), y.remaining < 0 && 'bad'], ['Planificat', show(y.plan)],
    ['După plan', show(y.after), y.after < 0 && 'bad'], y.saved ? [y.saved > 0 ? 'Economii față de plafon' : 'Depășire față de plafon', show(Math.abs(y.saved)), y.saved < 0 && 'bad'] : null,
    y.unknown ? ['Achiziții cu total incomplet', String(y.unknown), 'bad'] : null, y.noCap ? ['Modele fără plafon', String(y.noCap), 'bad'] : null]);
}
const welcome = () => [h('h1', null, 'Bine ai venit'), h('div', { cls: 'card' }, h('h3', null, 'Arhiva este goală'), h('p', { cls: 'mute', style: 'margin-top:6px' }, 'Importă colectia-mea.json din Fișiere sau adaugă primul ceas.'),
  pickFile('Importă colecția', '.json,.csv,application/json,text/csv', importFile, 'main'), btn('Adaugă un ceas', () => edit()), pickFile('Restaurează din backup', '.zip,application/zip', restore))];
const views = {
  home() {
    if (!S.watches.length) return welcome();
    const y = C.yearSummary(S, thisYear()), own = S.watches.filter(w => w.status === 'owned').length, plan = S.watches.filter(w => w.status === 'planned');
    const next = plan.filter(w => w.year === y.year).sort((a, b) => rank(a) - rank(b)), brands = {};
    S.watches.filter(w => w.status === 'owned').forEach(w => { brands[w.brand] = (brands[w.brand] || 0) + 1; });
    const many = Object.entries(brands).filter(x => x[1] > 1).sort((a, b) => b[1] - a[1]);
    const ownList = S.watches.filter(w => w.status === 'owned').sort((a, b) => of(b.id).length - of(a.id).length), bare = S.watches.filter(w => w.status !== 'archived' && !of(w.id).length).length;
    return [h('h1', null, 'Colecția mea'), ownList.length > 0 && reel(ownList),
      meta.dirty && h('div', { cls: 'glass note' }, h('p', null, meta.lastBackup ? 'Ai modificări fără backup.' : 'Nu ai încă un backup.'), btn('Fă backup', () => go('profile'), 'text')),
      h('div', { cls: 'card' }, ring(y), facts([['Planificat', show(y.plan)], ['După plan', show(y.after), y.after < 0 && 'bad'], ['Colecție', `${own} deținute, ${plan.length} în plan`]]), btn('Vezi bugetul', () => go('budget'))),
      bare > 0 && h('div', { cls: 'glass note' }, h('p', null, `${bare} ceasuri nu au încă poză.`), pickMany('Adaugă', 'g text')),
      next.length > 0 && [h('h2', null, `Urmează în ${y.year}`), reel(next, true)]];
  },
  items() {
    const box = h('div'), fill = () => {
      const q = query.trim().toLocaleLowerCase('ro');
      const list = S.watches.filter(w => w.status === seg && `${w.brand} ${w.model} ${w.ref} ${w.kind || ''} ${w.year || ''}`.toLocaleLowerCase('ro').includes(q));
      box.replaceChildren(list.length ? h('div', { cls: 'grid' }, list.map(w => tile(w))) : h('p', { cls: 'empty mute' }, q ? 'Niciun rezultat.' : 'Nimic aici deocamdată.'));
    };
    fill();
    return [h('div', { cls: 'head' }, h('h1', null, 'Colecție'), btn('Adaugă', () => edit(), 'text')),
      h('div', { cls: 'seg' }, [['owned', 'Deținute'], ['planned', 'Wishlist'], ['archived', 'Arhivă']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(seg === k), onclick: () => { seg = k; draw(); } }, t))),
      h('div', { style: 'margin-bottom:14px' }, input('q', query, { type: 'search', 'aria-label': 'Caută în colecție', placeholder: 'Caută marcă, model, referință', oninput: e => { query = e.target.value; fill(); } })), pickMany('Adaugă poze la mai multe ceasuri'), h('div', { style: 'height:16px' }), box];
  },
  plan() {
    const act = S.watches.map(w => [w, C.purchaseOf(S, w.id)]), ys = [...new Set([...S.watches.filter(w => w.status === 'planned').map(w => w.year), ...act.filter(x => x[1]).map(x => x[1].year)])].sort();
    if (!ys.length) return [h('h1', null, 'Plan de achiziții'), h('p', { cls: 'empty mute' }, 'Nu ai achiziții planificate.'), btn('Adaugă un ceas', () => edit(), 'main')];
    if (!ys.includes(planYear)) planYear = ys.find(y => y >= thisYear()) ?? ys.at(-1);
    const n = planYear, y = C.yearSummary(S, n), done = act.filter(x => x[1]?.year === n);
    return [h('h1', null, 'Plan de achiziții'), h('div', { cls: 'seg' }, ys.map(k => h('button', { type: 'button', 'aria-pressed': String(k === n), onclick: () => { planYear = k; draw(); } }, String(k)))),
      h('div', { cls: 'sumline num' }, h('div', null, `${y.count} de cumpărat`, h('b', null, show(y.plan))), h('div', null, 'Rămâne după plan', h('b', { cls: y.after < 0 && 'bad' }, show(y.after)))),
      y.vintage.length > 1 && h('div', { cls: 'info warn' }, ico('info'), `${y.vintage.length} ceasuri vintage în ${n}. Limita ta este 1 pe an.`),
      S.watches.filter(w => w.status === 'planned' && w.year === n).sort((a, b) => rank(a) - rank(b)).map(planRow), done.map(([w, p]) => doneRow(w, p)), btn('Adaugă un ceas', () => edit())];
  },
  budget() {
    const ys = C.years(S); if (!ys.length) ys.push(thisYear()); if (!ys.includes(year)) year = ys.includes(thisYear()) ? thisYear() : ys[0];
    const y = C.yearSummary(S, year), log = S.events.filter(e => e.year === year || e.from === year || e.to === year).toReversed();
    const name = id => { const w = S.watches.find(x => x.id === id); return w ? `${w.brand} ${w.model}` : 'Ceas'; };
    const cancelled = new Set(S.events.filter(e => e.type === 'void').map(e => e.purchaseId));
    const line = e => e.type === 'transfer' ? [`${e.name}: mutat ${e.to === year ? `din ${e.from}` : `în ${e.to}`}`, show(e.to === year ? e.minor : -e.minor)] : e.type === 'purchase' && cancelled.has(e.id) ? [`${name(e.watchId)} (anulat)`, show(0)] : e.type === 'purchase' ? [name(e.watchId), e.totalRON == null ? 'Total incomplet' : show(-e.totalRON)] : e.type === 'return' ? [`Retur: ${name(e.watchId)}`, e.refundRON == null ? 'Necompletat' : show(e.refundRON)]
      : e.type === 'adjust' ? [e.note || 'Ajustare buget', show(e.minor)] : e.to === year ? [`Transfer din ${e.from}`, show(e.minor)] : [`Transfer în ${e.to}`, show(-e.minor)];
    return [h('div', { cls: 'head' }, h('h1', null, 'Buget'), money()),
      h('div', { cls: 'seg' }, ys.map(n => h('button', { type: 'button', 'aria-pressed': String(n === year), onclick: () => { year = n; draw(); } }, String(n)))),
      h('div', { cls: 'card' }, ring(y), budgetFacts(y)), y.closed ? h('p', { cls: 'mute' }, 'Anul este închis.') : [btn('Modifică bugetul', () => budgetForm(year)), btn(`Închide anul ${year}`, () => closeForm(year))],
      log.length && [h('h2', null, 'Istoric'), h('div', { cls: 'card' }, facts(log.map(line)))],
      h('h2', null, 'Curs de plan'), h('div', { cls: 'card' }, h('p', { cls: 'num' }, `1 EUR = ${C.plain(S.settings.planRate, 4)} lei`), h('p', { cls: 'mute' }, 'Folosit doar pentru plafoane și afișare. Nu este un curs actual și nu schimbă achizițiile înregistrate.'), btn('Schimbă cursul', rateForm))];
  },
  profile() {
    return [h('h1', null, 'Profil'), btn('Buget și curs', () => go('budget')), h('div', { style: 'height:14px' }), h('div', { cls: 'card' }, h('h3', null, 'Backup complet'), h('p', { cls: 'mute', style: 'margin:6px 0 0' }, `${meta.lastBackup ? `Ultimul: ${stamp(meta.lastBackup)}.` : 'Niciun backup încă.'} ${meta.dirty ? 'Ai modificări nesalvate în backup.' : ''} Conține fișele, bugetele și pozele originale.`), backupButtons()),
      h('div', { cls: 'card' }, h('h3', null, 'Restaurare'), h('p', { cls: 'mute', style: 'margin:6px 0 0' }, 'Înlocuiește toate datele din aplicație, după verificarea arhivei.'), pickFile('Alege arhiva', '.zip,application/zip', restore)),
      h('div', { cls: 'card' }, h('h3', null, 'Import și CSV'), h('p', { cls: 'mute', style: 'margin:6px 0 0' }, 'Importul adaugă fișe noi și nu suprascrie fișele existente. CSV-ul nu conține poze sau istoric.'), pickFile('Importă JSON sau CSV', '.json,.csv,application/json,text/csv', importFile), btn('Exportă CSV', () => send(new File([C.toCSV(S)], `watch-archive-${today()}.csv`, { type: 'text/csv' })))),
      h('p', { cls: 'mute' }, 'Datele stau doar pe acest telefon. Ștergerea aplicației de pe ecranul principal le șterge și pe ele.')];
  }
};
const ICONS = { home: ['Acasă', '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>'], plan: ['Plan', '<path d="M4 6h16v14H4zM4 10.500h16M8 3.500V7M16 3.500V7"/>'], items: ['Colecție', '<circle cx="12" cy="12" r="5.500"/><path d="M12 9.500V12l1.500 1M9 7l.5-5h5l.5 5M9 17l.5 5h5l.5-5"/>'], profile: ['Profil', '<circle cx="12" cy="8" r="4"/><path d="M5 21v-1.500A4.500 4.500 0 0 1 9.500 15h5a4.500 4.500 0 0 1 4.500 4.500V21"/>'] };
const I = { search: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l1.500 1.500h-15zM10 21h4"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', dots: '<path d="M5.500 12h.01M12 12h.01M18.500 12h.01" stroke-width="3"/>', swap: '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>', pen: '<path d="M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19z"/>', check: '<circle cx="12" cy="12" r="8.500"/><path d="M8.500 12.200l2.500 2.500 4.700-5"/>', undo: '<path d="M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10H9"/>', info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5M12 8h.01"/>', cal: '<path d="M4 6h16v14H4zM4 10.500h16M8 3.500V7M16 3.500V7"/>', arrow: '<path d="M3 12h18M15 6l6 6-6 6"/>', sync: '<path d="M4.500 10a8 8 0 0 1 14-3l1.500 2M19.500 14a8 8 0 0 1-14 3L4 15M20 4.500V9h-4.500M4 19.500V15h4.500"/>' };
const ico = n => { const s = svg(I[n]); s.setAttribute('class', 'ico'); return s; };
const round = (i, label, on, cls = '') => { const b = h('button', { type: 'button', cls: `round ${cls}`, 'aria-label': label, onclick: e => on(e) }, svg(I[i])); return b; };
function notices() {
  const out = []; if (!S.watches.length) return out;
  if (meta.dirty) out.push([meta.lastBackup ? `Ai modificări fără backup. Ultimul: ${stamp(meta.lastBackup)}.` : 'Nu ai încă un backup.', () => go('profile')]);
  for (const n of C.years(S)) { const y = C.yearSummary(S, n); if (y.closed) continue;
    if (y.remaining < 0) out.push([`Bugetul ${n} este depășit cu ${C.money(-y.remaining)}.`, () => { year = n; go('budget'); }, 1]);
    else if (y.after < 0) out.push([`Planul ${n} depășește bugetul cu ${C.money(-y.after)}.`, () => { planYear = n; go('plan'); }, 1]);
    if (y.vintage.length > 1) out.push([`${n} are ${y.vintage.length} ceasuri vintage. Limita ta este 1.`, () => { planYear = n; go('plan'); }, 1]);
    if (y.unknown) out.push([`${y.unknown} achiziții din ${n} nu au suma completă.`, () => { planYear = n; go('plan'); }]); }
  return out;
}
function top() {
  const list = notices();
  return h('header', { cls: 'top' }, round('search', 'Caută', () => { go('items'); document.querySelector('input[type=search]')?.focus(); }), h('div', { cls: 'brand' }, svg('<circle cx="18" cy="17" r="12.500"/><path d="M18 17l4.500-6.500M27 26l4 4M18 7v1.500"/>', '0 0 36 34'), 'THE WATCH ARCHIVE'),
    round('bell', list.length ? `Notificări: ${list.length}` : 'Notificări', () => sheet('Notificări', list.length ? list.map(([t, on, w]) => h('button', { type: 'button', cls: `info ${w ? 'warn' : ''}`, style: 'width:100%;text-align:left;font-weight:500', onclick: on }, ico('info'), t)) : h('p', { cls: 'mute' }, 'Totul este în regulă.')), list.length ? 'dot' : ''));
}
function menu(anchor, items) {
  const m = $('menu'), r = anchor.getBoundingClientRect(), H = items.length * 50 + 12;
  m.replaceChildren(...items.map(([i, t, on]) => h('button', { type: 'button', onclick: act(async () => { m.hidePopover(); await on(); }) }, ico(i), t)));
  m.style.left = `${Math.max(12, r.right - 256)}px`; m.style.top = `${r.bottom + 8 + H > innerHeight - 100 ? Math.max(12, r.top - H - 8) : r.bottom + 8}px`; m.showPopover(); menuY = scrollY;
}
let menuY = 0;
addEventListener('scroll', () => { if (Math.abs(scrollY - menuY) > 24 && $('menu').matches(':popover-open')) $('menu').hidePopover(); }, { passive: true });
function draw() {
  $('app').replaceChildren(top(), ...[views[tab]()].flat(4).filter(Boolean));
  const n = $('tabs'), keys = Object.keys(ICONS);
  if (!n.firstChild) n.append(h('i'), ...keys.map(k => h('button', { type: 'button', onclick: () => go(k) }, svg(ICONS[k][1]), ICONS[k][0])));
  n.firstChild.style.transform = `translateX(${keys.indexOf(tab === 'budget' ? 'profile' : tab) * 100}%)`;
  keys.forEach((k, x) => { const b = n.children[x + 1]; k === (tab === 'budget' ? 'profile' : tab) ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
}
const go = k => { close(); tab = k; draw(); scrollTo(0, 0); $('app').focus({ preventScroll: true }); };
const stamp = t => new Date(t).toLocaleString('ro-RO', { dateStyle: 'medium', timeStyle: 'short' });

/* ---------- ferestre ---------- */
function close() { if ($('sheet').open) $('sheet').close(); }
let fullUrl;
function sheet(title, kids, back) {
  $('sheet').className = 'low'; $('sheet').replaceChildren(h('div', { cls: 'sheet' }, h('div', { cls: 'head' }, h('h2', null, title), round('x', back ? 'Înapoi' : 'Închide', back || close)), kids));
  if (!$('sheet').open) $('sheet').showModal(); $('sheet').scrollTop = 0;
}
const form = (kids, label, on) => h('form', { onsubmit: act(e => on(Object.fromEntries(new FormData(e.target)))) }, kids, h('button', { cls: 'g main', type: 'submit' }, label));
const sum = (v, cur) => { const m = C.parseMoney(v); return m == null ? null : { minor: m, cur }; };

function open2(kids) { $('sheet').className = ''; $('sheet').replaceChildren(h('div', { cls: 'sheet' }, kids)); if (!$('sheet').open) $('sheet').showModal(); $('sheet').scrollTop = 0; }
async function detail(id, photoId) {
  const w = S.watches.find(x => x.id === id), list = of(id), p = list.find(x => x.id === photoId) || list[0], b = C.purchaseOf(S, id);
  let src = dial(w);
  if (p) { const o = await tx('readonly', s => s('originals').get(p.id)); if (fullUrl) URL.revokeObjectURL(fullUrl); src = fullUrl = URL.createObjectURL(new Blob([o.data], { type: p.type })); }
  const kind = w.status === 'planned' ? 'representative' : 'own';
  open2([h('div', { cls: 'over' }, btn('Închide', close, 'text'), btn('Editează', () => edit(w), 'text')),
    h('div', { cls: 'show' }, h('span', { cls: 'pic' }, h('img', { src, alt: `${w.brand} ${w.model}` }))),
    h('div', { cls: 'title' }, h('span', { cls: 'mute' }, w.brand), h('h2', null, w.model), h('span', { cls: 'mute' }, !p ? 'Ilustrație. Adaugă o poză.' : p.kind === 'own' ? 'Poza exemplarului meu' : 'Poză reprezentativă')),
    list.length > 1 && h('div', { cls: 'strip' }, list.map((x, i) => h('button', { type: 'button', 'aria-label': `Poza ${i + 1}`, onclick: () => detail(id, x.id) }, h('span', { cls: 'pic' }, h('img', { src: url(`t${x.id}`, x.thumb, 'image/jpeg'), alt: '' }))))),
    h('div', { cls: 'acts' }, pickFile('Adaugă poză', 'image/*', f => addPhoto(w, f, kind)), btn('Lipește poza', () => paste(w, kind))),
    h('div', { cls: 'card' }, facts([['Stare', STATUS[w.status]], w.ref && ['Referință', w.ref], w.kind && ['Tip', w.kind], w.status === 'planned' && ['An', String(w.year)], w.cap && ['Plafon', capText(w)], w.alert && ['Țintă de preț', C.money(w.alert.minor, w.alert.cur)], w.vintage && ['Vintage', 'Da'], w.priority && ['Prioritate', w.priority], w.condition && ['Condiție acceptată', w.condition],
      w.status === 'owned' && ['Preț de achiziție', b ? C.money(b.total, b.cur) : 'Necompletat'], b && ['Data plății', b.date.split('-').reverse().join('.')], b && b.cur !== 'RON' && ['Total în lei', C.money(b.totalRON)], b?.merchant && ['Comerciant', b.merchant]])),
    w.notes && h('div', { cls: 'card', style: 'white-space:pre-wrap' }, w.notes), w.status === 'planned' && [btn('L-am cumpărat', () => buyForm(w), 'main'), btn('Mută în alt an', () => moveForm(w))], b && btn('Corectează suma plătită', () => buyForm(w)),
    w.status === 'owned' && !b && btn('Completează achiziția', () => buyForm(w)),
    h('details', null, h('summary', null, 'Mai multe opțiuni'), b && btn('Înregistrează returul', () => returnForm(w)), b && btn('Anulează bifa de cumpărat', async () => { if (await undo(w)) await detail(id); }),
      p && btn(p.kind === 'own' ? 'Marchează poza ca reprezentativă' : 'Este poza exemplarului meu', async () => { const { ...n } = p; n.kind = p.kind === 'own' ? 'representative' : 'own'; await commit(S, s => s('photos').put(n)); draw(); await detail(id, p.id); }),
      p && btn('Șterge poza afișată', async () => { if (!confirm('Ștergi definitiv această poză din aplicație?')) return; await commit(S, s => { s('photos').delete(p.id); s('originals').delete(p.id); }); draw(); await detail(id); }, 'danger'),
      w.status === 'archived' ? !b && btn('Readu în wishlist', () => edit({ ...w, status: 'planned', year: w.year || thisYear() })) : btn('Arhivează', async () => { if (!confirm(`Arhivezi ${w.brand} ${w.model}?`)) return; await commit(C.saveWatch(S, { ...w, status: 'archived' })); close(); draw(); say('Ceasul este în Arhivă.'); }),
      !S.events.some(e => e.watchId === id) && btn('Șterge fișa', async () => { if (!confirm(`Ștergi definitiv ${w.brand} ${w.model} și pozele lui?`)) return; await commit(C.removeWatch(S, id), s => of(id).forEach(x => { s('photos').delete(x.id); s('originals').delete(x.id); })); close(); draw(); say('Fișa a fost ștearsă.'); }, 'danger'))]);
}
async function makePhoto(watchId, f, kind) {
  const t = await thumb(f), data = await f.arrayBuffer(), id = uid();
  return [{ id, watchId, kind, name: f.name || 'poza-lipita', type: f.type || 'application/octet-stream', size: data.byteLength, sha256: await C.sha256(data), thumb: t, added: now() }, { id, data }];
}
const put = all => s => all.forEach(([p, o]) => { s('photos').put(p); s('originals').put(o); });
async function addPhoto(w, f, kind) { say('Se salvează poza…'); const x = await makePhoto(w.id, f, kind); await commit(S, put([x])); draw(); await detail(w.id, x[0].id); say('Poza este salvată.'); }
async function paste(w, kind) {
  let items; try { items = await navigator.clipboard.read(); } catch { throw new Error('Copiază întâi o poză: ține apăsat pe ea și alege Copy. Apoi permite lipirea.'); }
  for (const i of items) { const t = i.types.find(x => x.startsWith('image/')); if (t) return addPhoto(w, new File([await i.getType(t)], 'poza-lipita', { type: t }), kind); }
  throw new Error('Nu ai copiat o poză. Ține apăsat pe poză și alege Copy, nu Copy Link.');
}
const pickMany = (label, cls = '') => h('label', { cls: `btn ${cls}`, style: cls ? 'width:auto;margin:0;min-height:44px;padding:8px 16px;font-size:15px' : null }, label, h('input', { type: 'file', accept: 'image/*', multiple: true, onchange: act(async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) await bulk(f); }) }));
const words = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length > 2);
function guess(name) {
  const f = new Set(words(name)), r = S.watches.map(w => [words(`${w.brand} ${w.model} ${w.ref}`).filter(x => f.has(x)).length, w.id]).sort((a, b) => b[0] - a[0]);
  return r[0]?.[0] && r[0][0] > (r[1]?.[0] || 0) ? r[0][1] : '';
}
async function bulk(files) {
  say(`Se pregătesc ${files.length} poze…`); const ready = [];
  for (const f of files) ready.push([f, await thumb(f)]);
  const opts = [['', 'Nu importa'], ...[...S.watches].filter(w => w.status !== 'archived').sort((a, b) => a.status.localeCompare(b.status)).map(w => [w.id, `${w.brand} ${w.model}`])];
  sheet('Potrivește pozele', form(ready.map(([f, t], i) => h('div', { cls: 'card match' }, h('span', { cls: 'pic' }, h('img', { src: url(uid(), t, 'image/jpeg'), alt: `Poza ${i + 1}` })), field('Ceas', select(`w${i}`, opts, guess(f.name))))), 'Salvează pozele', async v => {
    const all = []; for (const [i, [f]] of ready.entries()) { const w = S.watches.find(x => x.id === v[`w${i}`]); if (w) all.push(await makePhoto(w.id, f, w.status === 'planned' ? 'representative' : 'own')); }
    if (!all.length) throw new Error('Alege cel puțin un ceas'); await commit(S, put(all)); close(); draw(); say(`${all.length} ${all.length === 1 ? 'poză salvată' : 'poze salvate'}.`);
  }));
}
function edit(w, from) {
  const isNew = !w; w ??= { id: uid(), brand: '', model: '', ref: '', status: seg === 'owned' && tab === 'items' ? 'owned' : 'planned', year: thisYear(), cap: null, alert: null, vintage: false, priority: null, condition: null, kind: null, notes: '' };
  const none = l => [['', 'Necompletat'], ...l], back = from || S.watches.some(x => x.id === w.id) ? () => detail(w.id) : null;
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
    await commit(next); draw(); from ? close() : await detail(n.id); say('Fișa este salvată.');
  }), back);
}
function buyForm(w, back = () => detail(w.id)) {
  const old = C.purchaseOf(S, w.id), v = m => m == null ? '' : C.plain(m), num = (n, l, x) => field(l, input(n, v(x), { inputmode: 'decimal' }));
  const out = h('div', { 'aria-live': 'polite' }), rateIn = input('rate', old?.rate ? C.plain(old.rate, 4) : '', { inputmode: 'decimal' }), rateBox = field('Curs: câți lei pentru 1 unitate', rateIn), hint = h('p', { cls: 'mute' });
  const read = f => { const m = k => C.parseMoney(f[k]); return { id: uid(), ts: now(), watchId: w.id, date: f.date, price: m('price'), transport: m('transport'), tax: m('tax'), other: m('other'), cur: f.cur, rate: f.cur === 'RON' ? null : C.parseRate(f.rate), merchant: f.merchant.trim() }; };
  let cur = old?.cur || w.cap?.cur || 'RON';
  const calc = () => {
    const f = Object.fromEntries(new FormData(el));
    if (f.cur !== cur) { cur = f.cur; rateIn.value = cur === 'EUR' ? C.plain(S.settings.planRate, 4) : ''; f.rate = rateIn.value; }
    rateBox.hidden = hint.hidden = f.cur === 'RON';
    hint.textContent = f.cur === 'EUR' ? 'Am pus cursul de plan. Înlocuiește-l cu cel din extrasul bancar pentru suma exactă.' : 'Ia cursul din extrasul bancar.';
    try {
      const n = C.buy(S, read(f)), e = n.events.at(-1), y = C.yearSummary(n, e.year), d = e.capRON != null && e.totalRON != null ? e.capRON - e.totalRON : null;
      out.replaceChildren(h('div', { cls: 'card' }, facts([['Total plătit', C.money(e.total, e.cur)], e.cur !== 'RON' && ['Total în lei', e.totalRON == null ? 'Lipsește suma sau cursul' : C.money(e.totalRON)], e.capRON != null && ['Plafon', C.money(e.capRON)], d != null && [d < 0 ? 'Peste plafon' : 'Economie', C.money(Math.abs(d)), d < 0 && 'bad'], [`Rămas în ${e.year}`, C.money(y.remaining), y.remaining < 0 && 'bad'], [`${e.year}, după plan`, C.money(y.after), y.after < 0 && 'bad']])),
        ...(e.planYear && e.planYear !== e.year ? [h('p', { cls: 'mute' }, `Era planificat în ${e.planYear}; plata intră în bugetul ${e.year}.`)] : []), ...(w.vintage && y.vintage.length > 1 ? [h('p', { cls: 'bad' }, `Ai deja un vintage în ${e.year}.`)] : []));
    } catch (e) { out.replaceChildren(h('p', { cls: 'bad' }, e.message)); }
  };
  if (!old && cur === 'EUR') rateIn.value = C.plain(S.settings.planRate, 4);
  const el = form([h('div', { cls: 'two' }, num('price', 'Cât ai plătit', old?.price), field('Monedă', select('cur', C.CURRENCIES.map(c => [c, c === 'RON' ? 'lei' : c]), cur))), rateBox, hint, field('Data plății', input('date', old?.date || today(), { type: 'date', required: true })),
    h('details', { open: !!(old && (old.transport || old.tax || old.other || old.merchant)) }, h('summary', null, 'Transport, taxe, comerciant'), num('transport', 'Transport', old?.transport), num('tax', 'Taxe', old?.tax), num('other', 'Alte costuri', old?.other), field('Comerciant', input('merchant', old?.merchant || ''))), out], old ? 'Salvează corectura' : 'Bifează ca cumpărat', async f => {
    const p = read(f); if (p.price == null && !confirm('Nu ai scris suma. Îl bifezi cumpărat și completezi suma mai târziu?')) return;
    const n = C.buy(S, p), e = n.events.at(-1); await commit(n); back === close ? close() : await detail(w.id); draw();
    say(e.capRON != null && e.totalRON != null ? e.totalRON <= e.capRON ? `Cumpărat. Economie față de plafon: ${C.money(e.capRON - e.totalRON)}.` : `Cumpărat. Peste plafon cu ${C.money(e.totalRON - e.capRON)}.` : 'Ceasul este în Deținute.');
  });
  el.oninput = el.onchange = calc;
  sheet(old ? 'Corectează achiziția' : 'L-am cumpărat', [h('p', { cls: 'mute' }, `${w.brand} ${w.model}`), el], back); calc();
}
function moveForm(w, back = () => detail(w.id), to = null, withMoney = true) {
  const base = Math.max(w.year, thisYear()), list = [...new Set([...C.years(S), base + 1, base + 2, base + 3])].filter(y => y !== w.year && y >= thisYear() && !C.isClosed(S, y)).sort((a, b) => a - b).slice(0, 6);
  to ??= list.find(y => y > w.year) ?? list[0];
  const info = h('div', { 'aria-live': 'polite' }), check = h('input', { type: 'checkbox', checked: withMoney, onchange: () => { withMoney = check.checked; } });
  const paint = () => { const v = w.vintage ? C.vintageIn(S, to, w.id) : []; info.replaceChildren(h('div', { cls: `info ${v.length ? 'warn' : ''}` }, ico('info'), h('span', null, !w.vintage ? 'Limita vintage nu este afectată.' : v.length ? `${to} are deja un vintage: ${v[0].brand} ${v[0].model}. Limita ta este 1 pe an.` : `Limita vintage este respectată în ${to}.`))); };
  paint();
  sheet('Mută ceasul', [h('div', { cls: 'mini' }, pic(w), h('div', null, h('b', null, `${w.brand} ${w.model}`), h('p', null, 'An curent: ', h('strong', null, String(w.year))))), h('p', { id: 'ql' }, 'Alege anul în care vrei să muți ceasul:'),
    h('div', { cls: 'opts', role: 'radiogroup', 'aria-labelledby': 'ql' }, list.map(y => h('label', null, h('input', { type: 'radio', name: 'to', value: String(y), checked: y === to, onchange: () => { to = y; paint(); } }), String(y)))), info,
    h('label', { cls: 'check' }, check, 'Mută și banii din plafon'), btn('Continuă', () => confirmMove(w, to, withMoney, back), 'main')], back);
}
function confirmMove(w, to, withMoney, back) {
  const p = C.previewMove(S, w.id, to, withMoney), price = w.cap ? C.money(p.cap) : 'fără plafon';
  const box = (y, sign, after, cls) => h('div', { cls: `yr num ${cls}` }, ico('cal'), h('div', null, h('b', null, String(y)), h('span', null, w.cap ? `${sign} ${price}` : price), h('span', { cls: after < 0 ? 'mute bad' : 'mute' }, `Rămâne după plan: ${C.money(after)}`)));
  sheet('Confirmă mutarea', [h('div', { cls: 'jump' }, String(p.from), ico('arrow'), String(to)), h('div', { cls: 'recalc' }, ico('sync'), p.amount ? `Se mută și ${C.money(p.amount)} din buget` : 'Bugetul rămâne în anul lui'), box(p.from, '−', p.afterFrom, ''), box(to, '+', p.afterTo, 'to'),
    p.vintage.length > 0 && h('div', { cls: 'info warn' }, ico('info'), `Vei avea ${p.vintage.length + 1} ceasuri vintage în ${to}.`),
    btn('Confirmă', async () => { await commit(C.moveWatch(S, { id: uid(), ts: now(), watchId: w.id, to, withMoney })); if (back === close) { planYear = to; close(); } else await detail(w.id); draw(); say(`${w.brand} ${w.model} este acum în ${to}.`); }, 'main'), btn('Anulează', back === close ? close : back)], () => moveForm(w, back, to, withMoney));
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
  const ids = new Set(state.watches.map(w => w.id)), have = new Set(photos.map(p => p.watchId + p.sha256)), fresh = (d.photos || []).filter(p => ids.has(p.watchId) && !have.has(p.watchId + p.sha256));
  if ((r.added || fresh.length) && !confirm(`Adaugi ${r.added} fișe și ${fresh.length} poze?`)) return;
  if (fresh.length) say('Se importă pozele…', 60000);
  const pack = [];
  for (const p of fresh) {
    const f = new File([Uint8Array.from(atob(p.data), c => c.charCodeAt(0))], p.name, { type: p.type }), x = await makePhoto(p.watchId, f, p.kind === 'own' ? 'own' : 'representative');
    if (x[0].sha256 !== p.sha256) throw new Error(`Poza ${p.name} este deteriorată. Nu am importat nimic.`);
    if (p.focus) x[0].focus = p.focus; pack.push(x);
  }
  if (r.added || fresh.length || JSON.stringify(state) !== JSON.stringify(S)) await commit(state, put(pack));
  draw(); say(`${fresh.length ? `${fresh.length} poze adăugate. ` : ''}${r.added} fișe adăugate, ${r.same} identice.${r.conflicts.length ? ` Diferite, păstrate neschimbate: ${r.conflicts.slice(0, 4).join(', ')}${r.conflicts.length > 4 ? ` și încă ${r.conflicts.length - 4}` : ''}.` : ''}`, 9000);
}

$('sheet').onclick = e => { if (e.target === $('sheet') && $('sheet').className === 'low' && !$('sheet').querySelector('form')) close(); };
$('sheet').onclose = () => { $('sheet').replaceChildren(); };
(async () => {
  try { db = await open(); db.onversionchange = () => db.close(); await load(); draw(); }
  catch (e) { $('app').replaceChildren(h('p', { cls: 'empty' }, `Arhiva nu poate fi deschisă: ${e.message}. Nu șterge aplicația; datele pot fi încă în telefon.`)); return; }
  try { await navigator.storage?.persist?.(); } catch { /* backupul rămâne obligatoriu */ }
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { if (!$('sheet').open && !busy) location.reload(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => say('Modul offline nu este disponibil acum.'));
})();
