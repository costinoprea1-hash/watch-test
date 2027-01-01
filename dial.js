// Ilustrații originale, generice. Nu reproduc modele reale; sunt înlocuite de prima poză adăugată.
const TONES = [['#2b2c33', '#08080b', '#e9dcc0'], ['#2f5d8c', '#071425', '#eef3f8'], ['#2c6a55', '#06170f', '#f1ead6'], ['#f3ead6', '#b9a884', '#2a231a'], ['#7c2f35', '#1c0709', '#f4e6d0'], ['#8d959e', '#2c3238', '#ffffff'], ['#a9793f', '#2d1a0b', '#fff3dd'], ['#3d3a63', '#0c0b1c', '#ece8ff']];
const STRAPS = [['#3a2a20', '#150e0a'], ['#26272c', '#0b0b0e'], ['#5b3b22', '#21140b'], ['#2b3442', '#0c1017'], ['#4b4d52', '#1b1c20']];
const METALS = [['#fbfbfb', '#7d8087', '#d8dade', '#4f5157'], ['#fff0c9', '#9b7637', '#ecd092', '#6a4c1d']];
const hash = s => { let n = 2166136261; for (const c of s) n = Math.imul(n ^ c.codePointAt(0), 16777619); return n >>> 0; };
const cache = new Map();
export function dial(w) {
  const text = `${w.brand} ${w.model}`, key = `${text}${w.kind}`;
  if (cache.has(key)) return cache.get(key);
  const n = hash(text), [hi, lo, ink] = TONES[n % 8], st = STRAPS[(n >>> 4) % 5], m = METALS[(n >>> 9) % 4 === 0 ? 1 : 0], lower = text.toLowerCase();
  const digital = w.kind === 'digital' || w.kind === 'smartwatch' || / led\b|watch ultra|fenix|core/.test(lower), gmt = / gmt/.test(lower), moon = /moon/.test(lower), layout = (n >>> 12) % 3;
  const ring = (k, f) => Array.from({ length: k }, (_, i) => f(i, i * 360 / k)).join('');
  const at = (a, r) => [200 + r * Math.sin(a * Math.PI / 180), 250 - r * Math.cos(a * Math.PI / 180)].map(v => v.toFixed(1));
  const minutes = ring(60, (i, a) => i % 5 ? `<path d="M200 142v6" transform="rotate(${a} 200 250)"/>` : '');
  const index = ring(12, (i, a) => layout === 1 ? (() => { const [x, y] = at(a, 93); return `<circle cx="${x}" cy="${y}" r="${i % 3 ? 5 : 7}" fill="${ink}"/>`; })() : `<path d="M200 ${layout ? 148 : 146}v${i % 3 ? 15 : 24}" transform="rotate(${a} 200 250)" stroke="${ink}" stroke-width="${i % 3 ? 4 : 7}" stroke-linecap="round"/>`);
  const sub = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${lo}" fill-opacity=".55" stroke="${ink}" stroke-opacity=".45"/><path d="M${x} ${y}l${r * .5} ${-r * .45}" stroke="${ink}" stroke-width="2.5" stroke-linecap="round"/>`;
  const extra = moon ? `<clipPath id="k"><path d="M166 312a34 34 0 0 1 68 0z"/></clipPath><path d="M166 312a34 34 0 0 1 68 0z" fill="#0b1733" stroke="${ink}" stroke-opacity=".6"/><g clip-path="url(#k)"><circle cx="207" cy="299" r="13" fill="#f2dfae"/><circle cx="182" cy="298" r="1.800" fill="#fff"/><circle cx="188" cy="286" r="1.300" fill="#fff"/></g>` : gmt ? `<path d="M200 250L268 196" stroke="#d9a441" stroke-width="4" stroke-linecap="round"/><path d="M276 190l-15 2 9 11z" fill="#d9a441"/>` : layout === 2 ? sub(200, 301, 25) : '';
  const hands = `<g stroke-linecap="round"><path d="M200 250L157 222" stroke="#000" stroke-opacity=".35" stroke-width="11" transform="translate(3 5)"/><path d="M200 250L157 222" stroke="${ink}" stroke-width="10"/><path d="M200 250L249 181" stroke="#000" stroke-opacity=".35" stroke-width="8" transform="translate(3 5)"/><path d="M200 250L249 181" stroke="${ink}" stroke-width="7"/><path d="M200 274V160" stroke="#C9A96E" stroke-width="2.200"/></g><circle cx="200" cy="250" r="7" fill="url(#m)"/>`;
  const face = digital ? `<rect x="128" y="196" width="144" height="108" rx="20" fill="#050608" stroke="${hi}" stroke-opacity=".7"/><text x="200" y="262" text-anchor="middle" font-family="ui-rounded,system-ui,sans-serif" font-weight="600" font-size="44" fill="#F5E9CE">10:09</text><path d="M148 284h70" stroke="#C9A96E" stroke-width="5" stroke-linecap="round"/><path d="M226 284h26" stroke="#fff" stroke-opacity=".25" stroke-width="5" stroke-linecap="round"/>` : `<g stroke="${ink}" stroke-opacity=".55" stroke-width="1.500">${minutes}</g>${index}${extra}${hands}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-30 35 460 575"><defs>
<radialGradient id="b" cx=".5" cy=".42" r=".75"><stop stop-color="${hi}" stop-opacity=".62"/><stop offset=".55" stop-color="${lo}" stop-opacity=".75"/><stop offset="1" stop-color="#0b0b0f"/></radialGradient>
<linearGradient id="s"><stop stop-color="${st[1]}"/><stop offset=".3" stop-color="${st[0]}"/><stop offset=".7" stop-color="${st[0]}"/><stop offset="1" stop-color="${st[1]}"/></linearGradient>
<linearGradient id="m" x2="1" y2="1"><stop stop-color="${m[0]}"/><stop offset=".35" stop-color="${m[1]}"/><stop offset=".6" stop-color="${m[2]}"/><stop offset="1" stop-color="${m[3]}"/></linearGradient>
<linearGradient id="r" x1="1" y1="1" x2="0" y2="0"><stop stop-color="${m[0]}"/><stop offset=".4" stop-color="${m[1]}"/><stop offset=".65" stop-color="${m[2]}"/><stop offset="1" stop-color="${m[3]}"/></linearGradient>
<radialGradient id="d" cx=".38" cy=".3" r=".85"><stop stop-color="${hi}"/><stop offset="1" stop-color="${lo}"/></radialGradient>
<linearGradient id="g" x2=".7" y2="1"><stop stop-color="#fff" stop-opacity=".34"/><stop offset=".48" stop-color="#fff" stop-opacity=".03"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
<filter id="f" x="-.3" y="-.3" width="1.600" height="1.600"><feGaussianBlur stdDeviation="16"/></filter></defs>
<rect x="-40" width="480" height="640" fill="#0b0b0f"/><rect x="-40" width="480" height="640" fill="url(#b)"/>
<ellipse cx="208" cy="276" rx="142" ry="142" fill="#000" opacity=".6" filter="url(#f)"/>
<path d="M146-10h108l10 150H136zM136 360h128l-16 280H152z" fill="url(#s)"/><path d="M154-10l-8 150M246-10l8 150M146 360l14 280M254 360l-14 280" stroke="#fff" stroke-opacity=".16" stroke-width="2" stroke-dasharray="7 5" fill="none"/>
<path d="M128 150l12-34h24l-4 34zM272 150l-12-34h-24l4 34zM128 350l12 34h24l-4-34zM272 350l-12 34h-24l4-34z" fill="url(#m)"/><rect x="328" y="236" width="20" height="28" rx="5" fill="url(#m)"/>
<circle cx="200" cy="250" r="134" fill="url(#m)"/><circle cx="200" cy="250" r="125" fill="url(#r)"/><circle cx="200" cy="250" r="115" fill="#050507"/><circle cx="200" cy="250" r="112" fill="url(#d)"/>${face}
<circle cx="200" cy="250" r="112" fill="url(#g)"/><circle cx="200" cy="250" r="133" fill="none" stroke="#fff" stroke-opacity=".5"/></svg>`;
  const u = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  cache.set(key, u); return u;
}
