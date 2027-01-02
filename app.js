'use strict';
/* Ski plan: putovanje (putovanje.json), skijališta i ocene (akcija, data/kandidati.json), prognoza (akcija, data/vreme.json)
   i stanje staza i žičara tokom dana skijanja (Claude, data/stanje.json). Dnevnik, istorija i lozinka su u journal.js. */

const DOW = ['ned', 'pon', 'uto', 'sre', 'čet', 'pet', 'sub'];
const NEBO = {A: ['☀️', 'sunčano'], B: ['🌤️', 'malo oblaka'], C: ['☁️', 'oblačno'], D: ['🌨️', 'sneg ili magla'], E: ['🌧️', 'kiša']};
const WMO = (c) => (c == null ? '' : c === 0 ? '☀️' : c === 1 ? '🌤️' : c === 2 ? '⛅' : c === 3 ? '☁️' : c === 45 || c === 48 ? '☁️' : c >= 51 && c <= 57 ? '🌦️' : c >= 61 && c <= 67 ? '🌧️' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? '🌨️' : c >= 80 && c <= 82 ? '🌦️' : c >= 95 ? '⛈️' : '☁️');
/* Magla: Apple-ov emoji za maglu izgleda kao prazan sivi kvadrat, pa je ikonica nacrtana: oblak sa trakama magle. */
function wxIcon(c) {
  if (c !== 45 && c !== 48) return WMO(c);
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64'); svg.setAttribute('class', 'wxi'); svg.setAttribute('aria-hidden', 'true');
  const add = (tag, at) => { const e = document.createElementNS(ns, tag); for (const k in at) e.setAttribute(k, at[k]); svg.append(e); };
  add('path', {d: 'M18 38a11 11 0 0 1 1.6-21.9A15 15 0 0 1 48 20a9 9 0 0 1-1 18z', fill: '#e3e8ee', stroke: '#b8c2cc', 'stroke-width': '2'});
  [[8, 46, 52], [14, 54, 58], [6, 62, 44]].forEach(([x1, y, x2]) => add('line', {x1, y1: y - 2, x2, y2: y - 2, stroke: '#9aa7b4', 'stroke-width': '5', 'stroke-linecap': 'round'}));
  return svg;
}
const LIFT = {gondola: 'kabinska', chair_lift: 'sedežnica', drag_lift: 'vučnica', 't-bar': 'sidro', platter: 'tanjir', cable_car: 'žičara', funicular: 'uspinjača', mixed_lift: 'kombinovana', rope_tow: 'uže'};
const S = {trips: [], trip: null, base: '', P: null, k: null, w: null, st: null, kr: null, sel: null, map: null, layer: null, lock: null, dk: null, dkRaw: null, priv: null, ist: null, log: null, checked: 0, busy: false};

const $ = (s) => document.querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const safeUrl = (u) => (/^https?:\/\//.test(String(u || '')) ? String(u) : null);
const ext = (u, text, cls) => (safeUrl(u) ? h('a', {class: cls || null, href: safeUrl(u), target: '_blank', rel: 'noopener noreferrer'}, text) : null);
const num = (x) => Number(x) || 0;

/* ---------- datumi ---------- */
function belgradeNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date());
  const g = (k) => (parts.find((x) => x.type === k) || {}).value;
  return {date: g('year') + '-' + g('month') + '-' + g('day'), hm: g('hour') + ':' + g('minute')};
}
const today = () => belgradeNow().date;
function day(d) { const t = new Date(d + 'T12:00:00Z'); return DOW[t.getUTCDay()] + ' ' + t.getUTCDate() + '.' + (t.getUTCMonth() + 1) + '.'; }
function addDays(d, n) { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function rel(d) { const t = today(); return d === t ? 'Danas' : d === addDays(t, 1) ? 'Sutra' : d === addDays(t, -1) ? 'Juče' : null; }
const dayLabel = (d) => { const r = rel(d); return (r ? r + ', ' : '') + day(d); };
const hm = (dt) => dt.toLocaleTimeString('sr-Latn-RS', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Belgrade'});
const when = (iso) => { const dt = new Date(iso); return isNaN(dt) ? String(iso || '') : day(dt.toISOString().slice(0, 10)) + ' u ' + hm(dt); };
const range = (a, b) => { const out = []; for (let d = a; d && b && d <= b; d = addDays(d, 1)) out.push(d); return out; };
const refreshFrom = () => null; /* prognoza se osvežava od upisa puta do kraja puta */

/* ---------- skijališta ---------- */
const areas = () => ((S.k && S.k.izabrana) || []);
const areaById = (id) => areas().find((a) => a.id === id) || null;
const areaName = (id) => { const a = areaById(id); return a ? (a.prikaz || a.name) : (typeof OLD_AREA !== 'undefined' && OLD_AREA[id]) || id; };
const shortName = (n) => String(n).split(' (')[0].split(' / ')[0];
const scoreCls = (s) => (s == null ? 'na' : s >= 70 ? 'hi' : s >= 50 ? 'mid' : 'lo');
function meters2(a, b) { const la = (a.lat + b.lat) / 2 * Math.PI / 180; return Math.hypot((a.lat - b.lat) * 111195, (a.lon - b.lon) * 111195 * Math.cos(la)); }
/* Smeštaj: tačne koordinate su šifrovane (posle otključavanja); dok nisu upisane, računa se od centra mesta. */
const home = () => (S.trip && S.trip.base && S.trip.base.lat != null ? S.trip.base : (S.P && S.P.smestaj ? Object.assign({javno: true}, S.P.smestaj) : null));

/* Glavne žičare za ulaz: kabinske i sedežnice sa donjom stanicom u dolini (do 100 m iznad najniže), bez vučnica i žičara škole skijanja. */
const MAIN = new Set(['gondola', 'cable_car', 'chair_lift', 'mixed_lift', 'funicular']);
const SCHOOL = /scuola|school|schule|baby|mini|kinder|übungs|campo|école|ecole|bambini/i;
function mainLifts(a) {
  const z = (a.zicare || []).filter((q) => MAIN.has(q.t) && !SCHOOL.test(q.n || ''));
  const lo = Math.min(...z.map((q) => (q.z == null ? 9999 : q.z)));
  const valley = z.filter((q) => q.z == null || q.z <= lo + 100);
  return valley.length ? valley : (a.zicare || []);
}
/* Najbliža žičara smeštaju: za skijalište u mestu najbliža glavna žičara po vazdušnoj liniji, za ostala ona do koje vodi put (akcija, OSRM). */
function nearestLift(a) {
  const z = mainLifts(a), b = home();
  if (!z.length) return a.ulaz || (a.ulaz_lat ? {n: '', t: '', lat: a.ulaz_lat, lon: a.ulaz_lon} : null);
  if (!b || (num(a.voznja_min) > 15 && a.ulaz)) return a.ulaz || z[0];
  return z.reduce((best, q) => (meters2(b, q) < meters2(b, best) ? q : best));
}
/* Najbliža kabinska, kad najbliža glavna žičara nije kabinska (npr. sedežnica 300 m, kabinska 900 m). */
function nearestGondola(a, q) {
  const b = home(); if (!b || !q || q.t === 'gondola' || num(a.voznja_min) > 15) return null;
  const g = mainLifts(a).filter((x) => x.t === 'gondola' || x.t === 'cable_car');
  if (!g.length) return null;
  const n = g.reduce((best, x) => (meters2(b, x) < meters2(b, best) ? x : best));
  return meters2(b, n) < 2500 ? n : null;
}
const liftLabel = (q) => (!q ? 'žičara' : q.n ? q.n.replace(/\s*\(\d+[a-z]?\)\s*$/i, '') : (LIFT[q.t] || 'žičara'));
const mapsUrl = (q) => 'https://www.google.com/maps/search/?api=1&query=' + q.lat + ',' + q.lon;
function routeUrl(q) {
  const b = home(), walk = b && meters2(b, q) < 1500;
  return 'https://www.google.com/maps/dir/?api=1' + (b ? '&origin=' + b.lat + ',' + b.lon : '') + '&destination=' + q.lat + ',' + q.lon + '&travelmode=' + (walk ? 'walking' : 'driving');
}
function access(a) {
  const q = nearestLift(a), b = home();
  if (!q) return '';
  const m = b ? meters2(b, q) : null;
  if (m != null && m < 1500) {
    const g = nearestGondola(a, q);
    return '🚶 ' + liftLabel(q) + (LIFT[q.t] ? ' (' + LIFT[q.t] + ')' : '') + ', oko ' + (Math.round(m / 100) * 100) + ' m od ' + (b.javno ? 'centra mesta' : 'smeštaja') +
      (g ? '; kabinska ' + liftLabel(g) + ' oko ' + (Math.round(meters2(b, g) / 100) * 100) + ' m' : '');
  }
  if (b && b.javno && num(a.voznja_min) <= 15) return '🚶 ' + liftLabel(q) + ', najbliža centru mesta';
  return '🚗 ' + liftLabel(q) + ', oko ' + a.voznja_min + ' min' + (a.voznja_km ? ' (' + a.voznja_km + ' km)' : '') + (a.napomena ? ', ' + a.napomena : '');
}

/* ---------- ocena dana (kriterijumi.json: dan, ocena_dana) ---------- */
const wRow = (id, d) => ((S.w && S.w.dani) || []).find((x) => x.id === id && x.date === d) || null;
function stRow(id, d) {
  const st = S.st && S.st.skijalista && S.st.skijalista[id];
  if (!st || d < today()) return null; /* stanje važi od danas, ne prognozira se */
  return st;
}
const pctOpen = (st) => (st && num(st.km_ukupno) > 0 && st.km_otvoreno != null ? Math.round(100 * num(st.km_otvoreno) / num(st.km_ukupno)) : null);
function level(kr, v) {
  if (v == null) return null;
  if (kr.nivoi) return kr.nivoi[v] != null ? kr.nivoi[v] : null;
  if (kr.id === 'temperatura') return v >= -10 && v <= -3 ? 100 : (v >= -15 && v < -10) || (v > -3 && v <= 0) ? 75 : v < -15 || (v > 0 && v <= 3) ? 50 : v <= 6 ? 25 : 0;
  const p = kr.pragovi, up = kr.vise_je_bolje !== false, L = [100, 75, 50, 25];
  for (let i = 0; i < p.length; i++) if (up ? v >= p[i] : v <= p[i]) return L[i];
  return 0;
}
function dayScore(a, d) {
  const w = wRow(a.id, d);
  if (!w || !w.nebo || !S.kr) return null;
  const st = stRow(a.id, d);
  const vals = {nebo: w.nebo, vetar: w.vetar, temperatura: w.tmax != null && w.tmin != null ? (w.tmax + w.tmin) / 2 : null, otvoreno: pctOpen(st), sneg: st ? st.sneg_vrh_cm : null};
  let s = 0, sw = 0;
  for (const kr of S.kr.dan) { const b = level(kr, vals[kr.id]); if (b != null) { s += kr.w * b; sw += kr.w; } }
  if (!sw) return null;
  const uslovi = Math.round(s / sw), od = S.kr.ocena_dana;
  const closed = st && st.zicare_otvoreno === 0;
  return {score: closed ? 0 : Math.round(od.skijaliste * num(a.ocena_putovanja) + od.uslovi * uslovi), uslovi: uslovi, w: w, st: st, closed: !!closed};
}
function ranked(d) {
  return areas().map((a) => ({a: a, ds: dayScore(a, d)})).sort((x, y) => ((y.ds ? y.ds.score : -1) - (x.ds ? x.ds.score : -1)) || (num(y.a.ocena_putovanja) - num(x.a.ocena_putovanja)));
}
const shown = (v) => (v.ds ? v.ds.score : v.a.ocena_putovanja);

/* ---------- plan po danima (srž aplikacije) ---------- */
const OLD_AREA = {arabba: 'Arabba / Marmolada', valdifassa: 'Val di Fassa', altabadia: 'Alta Badia', valgardena: 'Val Gardena', cortina: "Cortina d'Ampezzo", civetta: 'Civetta', carezza: 'Carezza', obereggen: 'Obereggen (Latemar)', plose: 'Plose', kronplatz: 'Kronplatz', sanpellegrino: 'San Pellegrino / Falcade'};
const extraDay = (d) => S.P && (d < S.P.od || d > S.P.do);
const skiDays = () => (S.P ? [...new Set(range(S.P.od, S.P.do).concat(Object.keys((S.plan && S.plan.verzija === 2 && S.plan.dani) || {})))].sort() : []);
const planOf = (d) => (S.plan && S.plan.verzija === 2 && S.plan.dani && S.plan.dani[d]) || null;
function planAreas(p) {
  if (!p || !p.id) return [];
  const one = (x, label) => ({a: areaById(x.id), naziv: x.naziv || shortName(areaName(x.id)), label: label});
  if (p.popodne && p.popodne.id && p.popodne.id !== p.id) return [one(p, 'Pre podne'), one(p.popodne, 'Posle podne')];
  return [one(p, S.P.deljen_dan ? 'Ceo dan' : '')];
}
function sel() {
  const ds = skiDays(); if (!ds.length) return null;
  if (S.sel && ds.includes(S.sel)) return S.sel;
  const t = today();
  return ds.includes(t) ? t : ds[0];
}
function select(d) { S.sel = d; renderStrip(); renderPlanDay(); renderCards(); updateMap(); }
const dates = skiDays;

/* ---------- prikaz ---------- */
function renderHeader() {
  const P = S.P, t = today();
  $('#trip-kicker').textContent = (P.smestaj && P.smestaj.naziv ? P.smestaj.naziv + ' · ' : '') + (P.profil === 'porodica' ? 'porodica' : 'društvo');
  $('#trip-title').textContent = P.naziv;
  const parts = [day(P.od) + '–' + day(P.do)];
  if (S.w && S.w.izdato && t <= P.do) parts.push('prognoza ' + when(S.w.izdato));
  if (S.st && S.st.azurirano && t <= P.do) parts.push('stanje ' + when(S.st.azurirano));
  $('#updated').textContent = parts.join(' · ');
  let line = '';
  const pt = planOf(t), ps = planOf(addDays(t, 1));
  if (S.st && S.st.naslov && S.st.za >= addDays(t, -1) && t <= P.do) line = S.st.naslov;
  else if (!S.k) line = 'Skijališta se računaju, stižu za par minuta.';
  else if (pt) line = 'Danas: ' + planAreas(pt).map((x) => (x.label && x.label !== 'Ceo dan' ? x.label.toLowerCase() + ' ' : '') + x.naziv).join(', ') + '.';
  else if (ps) line = 'Sutra: ' + planAreas(ps).map((x) => (x.label && x.label !== 'Ceo dan' ? x.label.toLowerCase() + ' ' : '') + x.naziv).join(', ') + '.';
  else if (t < P.od) { const n = Math.round((Date.parse(P.od) - Date.parse(t)) / 864e5); line = 'Do skijanja ' + pl(n, 'dan', 'dana', 'dana') + '.'; }
  else if (t > P.do) line = 'Put je završen.';
  if (isAdmin() && S.dk && !(S.trip.base && S.trip.base.lat != null) && t <= P.do) line = (line ? line + ' ' : '') + 'Upiši koordinate smeštaja (Putovanja, Izmeni).';
  if (S.pending) line = 'Novi put se objavljuje i pojaviće se ovde za minut-dva; stranica se sama osvežava.';
  $('#headline').textContent = line;
  $('#stale').textContent = '';
  const ts = $('#trip-select');
  ts.hidden = S.trips.length < 2;
  ts.replaceChildren(...S.trips.slice().sort((x, y) => (x.from < y.from ? 1 : -1)).map((x) => { const o = new Option(x.name, x.id); o.selected = x.id === S.trip.id; return o; }));
  ts.onchange = () => { location.href = '?trip=' + encodeURIComponent(ts.value); };
  document.title = 'Ski plan – ' + P.naziv;
}

/* Niz dana: plan (ili predlog) sa vremenom, kao kućice prognoze. */
function renderStrip() {
  const cur = sel(), ds = skiDays(), admin = isAdmin();
  const add = (d, txt) => h('button', {type: 'button', class: 'pt add', onclick: () => openPlan(d), title: 'Dodaj dan skijanja ' + day(d)}, h('span', {class: 'pt-plus'}, '+'), h('span', {class: 'pt-a'}, txt), h('small', null, day(d)));
  $('#plan-strip').replaceChildren(...(admin && ds.length ? [add(addDays(ds[0], -1), 'dan pre')] : []), ...ds.map((d) => {
    const pa = planAreas(planOf(d)), best = S.k ? ranked(d)[0] : null;
    const a0 = pa.length ? pa[0].a : best && best.a, w = a0 ? wRow(a0.id, d) : null, pp = day(d).split(' ');
    const name = pa.length ? pa.map((x) => shortName(x.naziv)).join(' / ') : best ? shortName(best.a.prikaz) : '—';
    return h('button', {type: 'button', class: 'pt' + (d === cur ? ' on' : '') + (d < today() ? ' past' : '') + (pa.length ? ' set' : ' sug'), 'aria-pressed': d === cur ? 'true' : 'false', onclick: () => select(d)},
      h('span', {class: 'pt-d'}, h('b', null, rel(d) || pp[0]), h('small', null, pp[1])),
      h('span', {class: 'pt-w'}, w ? wxIcon(w.code) : '·', w ? h('small', null, w.tmax + '°') : null),
      h('span', {class: 'pt-a'}, name),
      h('span', {class: 'pt-s'}, extraDay(d) ? 'dodatni dan' : pa.length ? 'plan' : 'predlog'));
  }), ...(admin && ds.length ? [add(addDays(ds[ds.length - 1], 1), 'dan posle')] : []));
}

function wxLine(w, d) {
  if (!w) return h('div', {class: 'wx-line na'}, d && d > today() ? 'Prognoza za ovaj dan stiže ' + day(addDays(d, -15)) + ' (15 dana unapred).' : 'Prognoza za ovaj dan još ne postoji.');
  const daleko = d && d > addDays(today(), 7);
  return h('div', {class: 'wx-line'}, h('b', null, w.opis || (NEBO[w.nebo] ? NEBO[w.nebo][1] : '')),
    h('span', null, w.tmax + '° / ' + w.tmin + '°, vetar ' + w.vetar + ' km/h' + (num(w.sneg_cm) > 0 ? ', novi sneg ' + w.sneg_cm + ' cm' : '')),
    daleko ? h('small', null, 'okvirna prognoza, više od 7 dana unapred') : null);
}
/* Sneg dole i gore: izveštaj skijališta (Claude) ako postoji, inače procena modela (Open-Meteo). */
function snowLine(a, d) {
  const st = stRow(a.id, d), w = wRow(a.id, d), v = (x) => (x == null ? '–' : x);
  if (st && (st.sneg_vrh_cm != null || st.sneg_dole_cm != null)) {
    const zu = num(st.zicare_ukupno), zo = num(st.zicare_otvoreno);
    return h('div', {class: 'snow-line'}, h('span', null, '❄️ dole ' + v(st.sneg_dole_cm) + ' cm, gore ' + v(st.sneg_vrh_cm) + ' cm'),
      zu ? h('span', {class: 'lifts'}, 'žičare ' + zo + '/' + zu, h('span', {class: 'lbar'}, h('i', {style: 'width:' + Math.round(100 * zo / zu) + '%'}))) : null,
      h('small', null, 'izveštaj ' + (st.izvestaj ? day(st.izvestaj) : '')));
  }
  // Dubina snega iz modela je za više od 7 dana unapred nepouzdana, pa se tada prikazuje sneg danas.
  if (w && d <= addDays(today(), 7) && (w.sneg_dno_cm != null || w.sneg_vrh_cm != null)) return h('div', {class: 'snow-line'}, h('span', null, '❄️ dole ' + v(w.sneg_dno_cm) + ' cm, gore ' + v(w.sneg_vrh_cm) + ' cm'), h('small', null, 'procena modela'));
  // Pre puta, dok za taj dan nema prognoze: sneg danas.
  const t = d > today() ? wRow(a.id, today()) : null;  // pre puta: sneg danas
  if (t && (t.sneg_dno_cm != null || t.sneg_vrh_cm != null)) return h('div', {class: 'snow-line'}, h('span', null, '❄️ danas dole ' + v(t.sneg_dno_cm) + ' cm, gore ' + v(t.sneg_vrh_cm) + ' cm'), h('small', null, 'procena modela'));
  return null;
}
function actions(a, big) {
  const q = nearestLift(a), m = (a.mape || [])[0];
  return h('div', {class: 'acts'},
    m ? ext(m.url, m.tip === 'pdf' ? '📄 PDF mapa' : '🗺️ Mapa staza', 'btn ghost small') : null,
    q ? ext(mapsUrl(q), '📍 ' + (big ? liftLabel(q) : 'Žičara'), 'btn ghost small') : null,
    q ? ext(routeUrl(q), '🧭 Ruta', 'btn ghost small') : null);
}
const elevLine = (a) => h('div', {class: 'elev'}, nf(a.vmin) + '–' + nf(a.vmax) + ' m · ' + Math.round(a.km) + ' km staza · vertikala ' + nf(a.vmax - a.vmin) + ' m' + (a.spust ? ' · spust ' + a.spust + ' m' : '') + ' · za putovanje ' + a.ocena_putovanja);
function bigCard(a, d, label) {
  const v = {a: a, ds: dayScore(a, d)}, sc = shown(v), w = wRow(a.id, d);
  return h('article', {class: 'card big ' + scoreCls(sc)},
    w ? h('div', {class: 'wx-bg', 'aria-hidden': 'true'}, wxIcon(w.code)) : null,
    h('div', {class: 'big-top'}, label ? h('span', {class: 'big-lab'}, label) : h('span'), h('span', {class: 'score ' + scoreCls(sc), title: v.ds ? 'ocena dana' : 'ocena za putovanje'}, String(sc))),
    h('div', {class: 'big-name'}, a.prikaz),
    wxLine(w, d), snowLine(a, d),
    h('div', {class: 'transfer'}, access(a)),
    actions(a, true));
}
function renderPlanDay() {
  const el = $('#plan-day'), d = sel();
  if (!d) { el.replaceChildren(); return; }
  if (!S.k) { el.replaceChildren(h('p', {class: 'card na'}, 'Skijališta se računaju, stižu za par minuta. Stranica se sama osvežava.')); return; }
  const p = planOf(d), pa = planAreas(p), admin = isAdmin();
  const kids = [h('div', {class: 'pd-head'}, h('h2', null, dayLabel(d)),
    admin ? h('button', {type: 'button', class: 'btn small', onclick: () => openPlan(d)}, p ? 'Promeni plan' : 'Izaberi plan') : null)];
  if (S.P.skola && !extraDay(d)) kids.push(h('p', {class: 'pd-skola'}, '🎿 Ski škola: ' + S.P.skola));
  if (pa.length) {
    if (extraDay(d)) kids.push(h('p', {class: 'pd-skola'}, 'Dodatni dan, van dana ski pasa.'));
    pa.forEach((x) => kids.push(x.a ? bigCard(x.a, d, x.label) : h('div', {class: 'card big'}, x.label ? h('span', {class: 'big-lab'}, x.label) : null, h('div', {class: 'big-name'}, x.naziv), h('p', {class: 'small na'}, 'Podaci za ovo skijalište stižu za nekoliko minuta (akcija ga dodaje u putovanje).'))));
    if (p.napomena) kids.push(h('p', {class: 'pd-note'}, p.napomena));
  } else {
    const best = ranked(d)[0];
    kids.push(h('p', {class: 'pd-empty'}, 'Plan još nije izabran.' + (best ? ' Predlog po oceni dana:' : '')));
    if (best) kids.push(bigCard(best.a, d, 'Predlog'));
  }
  el.replaceChildren(...kids);
}

/* Prognoza (do 16 dana) u detaljima kocke, kućice se skroluju vodoravno. */
function fcStrip(a) {
  const t = today(), rows = ((S.w && S.w.dani) || []).filter((x) => x.id === a.id && x.date >= (t > S.P.do ? S.P.od : t)).sort((x, y) => (x.date < y.date ? -1 : 1)).slice(0, 16);
  if (!rows.length) return null;
  const cur = sel();
  return h('div', {class: 'fc-row'}, ...rows.map((r) => {
    const p = day(r.date).split(' '), sun = Math.min(1, num(r.sunce_h) / 8), sn = num(r.sneg_cm);
    return h('button', {type: 'button', class: 'fc-d' + (r.date === cur ? ' on' : '') + (r.date >= S.P.od && r.date <= S.P.do ? ' trip' : ''), onclick: () => { if (skiDays().includes(r.date)) select(r.date); }, 'aria-label': dayLabel(r.date)},
      h('span', {class: 'fc-day'}, rel(r.date) || p[0]), h('span', {class: 'fc-ic'}, wxIcon(r.code)),
      h('span', {class: 'fc-t'}, h('b', null, r.tmax + '°'), h('i', null, r.tmin + '°')),
      h('span', {class: 'fc-sun', style: '--a:' + (0.12 + 0.6 * sun).toFixed(2)}, (Math.round(num(r.sunce_h)) || 0) + 'h'),
      h('span', {class: 'fc-sn' + (sn >= 10 ? ' hi' : sn > 0 ? ' lo' : '')}, sn > 0 ? sn + ' cm' : '–'));
  }));
}
/* Kocke skijališta za izabrani dan: vreme kao providna slika sa opisom, sneg dole i gore, pristup. */
function renderCards() {
  const d = sel();
  $('#cards-day').textContent = d ? '· ' + dayLabel(d) : '';
  if (!S.k) { $('#cards').replaceChildren(h('p', {class: 'na'}, 'Skijališta se računaju.')); return; }
  const planned = new Set(planAreas(planOf(d)).map((x) => x.a && x.a.id));
  $('#cards').replaceChildren(...ranked(d).map((v) => {
    const a = v.a, sc = shown(v), w = wRow(a.id, d);
    const more = h('details', {class: 'k-more'}, h('summary', null, 'Prognoza i detalji'));
    more.addEventListener('toggle', () => { if (more.open && !more.dataset.done) { more.dataset.done = '1'; more.append(fcStrip(a) || h('p', {class: 'small na'}, 'Prognoza još ne postoji.'), elevLine(a), actions(a, false)); } });
    return h('article', {class: 'kocka ' + scoreCls(sc) + (planned.has(a.id) ? ' planned' : ''), id: 'skijaliste-' + a.id},
      w ? h('div', {class: 'wx-bg', 'aria-hidden': 'true'}, wxIcon(w.code)) : null,
      h('div', {class: 'k-top'}, h('div', {class: 'k-name'}, a.prikaz, planned.has(a.id) ? h('span', {class: 'tag plan'}, 'u planu') : null), h('span', {class: 'score ' + scoreCls(sc)}, String(sc))),
      wxLine(w, d), snowLine(a, d), h('div', {class: 'transfer'}, access(a)), more);
  }));
}

function renderFormula() {
  const K = S.kr; if (!K) return;
  const prof = S.P.profil === 'porodica' ? 'porodica' : 'drustvo';
  const crit = K.staticki.concat(K.putovanje.filter((k) => k.id !== 'nove')).map((k) => k.naziv.split(' (')[0] + ' ' + k[prof] + '%').join(', ');
  $('#formula').replaceChildren(
    h('p', {class: 'small'}, 'Ocena za putovanje (' + (prof === 'porodica' ? 'porodica' : 'društvo') + '): ' + crit + '.'),
    h('p', {class: 'small'}, 'Uslovi dana: ' + K.dan.map((k) => k.naziv.split(' (')[0].toLowerCase() + ' ' + k.w + '%').join(', ') + '. ' + K.ocena_dana.opis),
    h('p', {class: 'small na'}, 'Prikazuje se najviše ' + ((S.k && S.k.max) || 5) + ' najbolje ocenjenih skijališta do ' + S.P.voznja_max_min + ' min vožnje, sa bar ' + S.P.min_km + ' km staza i mapom staza. Sneg je iz izveštaja skijališta, a dok njega nema procena modela.'));
}

/* ---------- mapa ---------- */
function mapHome() {
  if (!S.map) return;
  const pts = areas().map((a) => { const q = nearestLift(a); return q ? [q.lat, q.lon] : [a.lat, a.lon]; }), b = home();
  if (b) pts.push([b.lat, b.lon]);
  if (pts.length) S.map.fitBounds(pts, {padding: [30, 30], maxZoom: 13});
}
function initMap() {
  const el = $('#map');
  if (!window.L) { el.replaceChildren(h('p', {class: 'err', style: 'padding:16px'}, 'Mapa se nije učitala (proveri internet).')); return; }
  const m = L.map(el, {scrollWheelZoom: false});
  const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {maxZoom: 17, subdomains: 'abc', attribution: 'Mapa: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM | stil © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'});
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'});
  const pistes = L.tileLayer('https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', {maxZoom: 18, attribution: 'Staze © <a href="https://www.opensnowmap.org">OpenSnowMap</a> (CC-BY-SA)'});
  topo.addTo(m); pistes.addTo(m);
  L.control.layers({'Reljef': topo, 'OpenStreetMap': osm}, {'Ski staze': pistes}).addTo(m);
  const b = S.trip.base;
  if (b && b.lat != null) L.marker([b.lat, b.lon], {icon: L.divIcon({className: 'pin-home', html: '🏠', iconSize: [28, 28], iconAnchor: [34, 30]}), zIndexOffset: 1000}).addTo(m).bindPopup('<b>' + esc(b.name || 'Smeštaj') + '</b>' + (b.address ? '<br>' + esc(b.address) : ''));
  S.map = m; S.layer = L.layerGroup().addTo(m);
  m.on('zoomend', () => el.classList.toggle('z-near', m.getZoom() >= 10));
  mapHome(); updateMap();
}
function updateMap() {
  if (!S.map) return;
  S.layer.clearLayers();
  const d = sel();
  ranked(d).forEach((v, i) => {
    const a = v.a, q = nearestLift(a); if (!q) return;
    const sc = shown(v);
    const html = '<div class="pin ' + scoreCls(sc) + '"><span class="dot">' + sc + '</span><span class="lbl' + (i < 3 ? '' : ' minor') + '">' + esc(shortName(a.prikaz)) + '</span></div>';
    const pop = '<b>' + esc(a.prikaz) + '</b>, ocena ' + sc + '<br>' + esc(access(a)) + '<br><a href="' + esc(routeUrl(q)) + '" target="_blank" rel="noopener noreferrer">🧭 Ruta</a> &nbsp; ' +
      ((a.mape || [])[0] ? '<a href="' + esc(a.mape[0].url) + '" target="_blank" rel="noopener noreferrer">📄 Mapa</a> &nbsp; ' : '') + '<a href="#skijaliste-' + esc(a.id) + '">Detalji</a>';
    L.marker([q.lat, q.lon], {icon: L.divIcon({className: 'pin-wrap', html: html, iconSize: [0, 0], iconAnchor: [0, 0]}), zIndexOffset: i < 3 ? 500 : 0}).bindPopup(pop).addTo(S.layer);
  });
}

/* ---------- katalog skijališta (OpenSkiMap), učitava se tek kad zatreba ---------- */
let CAT = null;
const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function loadCatalog() {
  if (!CAT) CAT = getJSON('katalog/skijalista-evropa.json').then((j) => j.areas.map((r) => { const o = Object.fromEntries(j.fields.map((f, i) => [f, r[i]])); o.q = norm(o.name + ' ' + (o.locality || '')); o.vert = o.vmin != null && o.vmax != null ? o.vmax - o.vmin : null; return o; })).catch(() => { CAT = null; return []; });
  return CAT;
}
const ZEMLJA = {IT: 'Italija', AT: 'Austrija', FR: 'Francuska', CH: 'Švajcarska', DE: 'Nemačka', SI: 'Slovenija', RS: 'Srbija', BA: 'Bosna i Hercegovina', ME: 'Crna Gora', MK: 'Severna Makedonija', BG: 'Bugarska', RO: 'Rumunija', GR: 'Grčka', AD: 'Andora', ES: 'Španija', SK: 'Slovačka', CZ: 'Češka', PL: 'Poljska', NO: 'Norveška', SE: 'Švedska', FI: 'Finska', HR: 'Hrvatska', LI: 'Lihtenštajn'};
const zemlja = (c) => ZEMLJA[c] || c || 'Ostalo';
const elevTxt = (a) => (a.vmin != null && a.vmax != null ? nf(a.vmin) + '–' + nf(a.vmax) + ' m' : '');
function searchCatalog(cat, q) {
  const n = norm(q); if (n.length < 2) return [];
  return cat.filter((a) => a.km >= 5 && a.q.includes(n)).sort((x, y) => (y.q.startsWith(n) - x.q.startsWith(n)) || (y.km - x.km)).slice(0, 8);
}
function wirePicker() {
  const inp = $('#t-mesto'), list = $('#t-mesto-list'), info = $('#t-mesto-info');
  const close = () => { list.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
  inp.addEventListener('input', async () => {
    $('#t-sk-id').value = '';
    const cat = await loadCatalog(), res = searchCatalog(cat, inp.value);
    list.replaceChildren(...res.map((a) => h('button', {type: 'button', class: 'pick-it', role: 'option', onclick: () => {
      inp.value = a.name; $('#t-sk-id').value = a.id; close();
      info.textContent = zemlja(a.country) + ' · ' + Math.round(a.km) + ' km staza · ' + elevTxt(a) + (a.ocena_d != null ? ' · ocena ' + a.ocena_d + ' (društvo), ' + a.ocena_p + ' (porodica)' : '');
    }}, h('b', null, a.name), h('small', null, ' ' + (a.country || '') + ' · ' + Math.round(a.km) + ' km · ' + elevTxt(a)))));
    list.hidden = !res.length; inp.setAttribute('aria-expanded', res.length ? 'true' : 'false');
  });
  inp.addEventListener('blur', () => setTimeout(close, 200));
}

/* ---------- katalog: sva skijališta za istraživanje i sledeći put ---------- */
const KCOL = [{k: 'name', t: 'Skijalište'}, {k: 'country', t: 'Zemlja'}, {k: 'ocena_d', t: 'Ocena društvo'}, {k: 'ocena_p', t: 'Ocena porodica'},
  {k: 'km', t: 'Staze km'}, {k: 'rb', t: 'Crvene i crne km'}, {k: 'vert', t: 'Vertikala m'}, {k: 'vmax', t: 'Vrh m'}, {k: 'lifts', t: 'Žičare'}, {k: 'dana', t: 'Moji dani'}];
const KAT_KM = 30; // podrazumevani filter: bar 30 km staza
const KS = {sort: 'ocena_d', dir: -1, min: {km: KAT_KM}, zem: '', q: '', mine: false, n: 20, open: null, cat: null, my: new Map(), started: false};
/* Moji dani po skijalištu: imena iz istorije vezuju se za katalog (journal.js: resortMatch). */
async function katMine() {
  if (!S.ist || !S.ist.days || typeof resortMatch !== 'function') return;
  const stat = new Map();
  S.ist.days.forEach((d) => { if (!d.resort) return; const x = stat.get(d.resort) || stat.set(d.resort, {days: 0, fam: 0, first: d.date, last: d.date}).get(d.resort); x.days++; if (d.group === 'porodica') x.fam++; if (d.date < x.first) x.first = d.date; if (d.date > x.last) x.last = d.date; });
  const M = await resortMatch([...stat.keys()]), my = new Map();
  for (const [name, st] of stat) {
    const a = M.get(name); if (!a) continue;
    const m = my.get(a.id) || my.set(a.id, {days: 0, fam: 0, first: st.first, last: st.last, names: []}).get(a.id);
    m.days += st.days; m.fam += st.fam; m.names.push(name); if (st.first < m.first) m.first = st.first; if (st.last > m.last) m.last = st.last;
  }
  KS.my = my; S.resortMap = M;
  if (KS.cat) renderKatalog();
}
function katRows() {
  const n = norm(KS.q);
  let r = KS.cat.filter((a) => a.km > 0 && (a.name || a.locality));
  r.forEach((a) => { const m = KS.my.get(a.id); a.dana = m ? m.days : 0; });
  if (n) r = r.filter((a) => a.q.includes(n));
  if (KS.zem) r = r.filter((a) => a.country === KS.zem || String(a.zemlje || '').split('/').includes(KS.zem));
  if (KS.mine) r = r.filter((a) => a.dana > 0);
  for (const [k, v] of Object.entries(KS.min)) if (v !== '' && v != null && !isNaN(v)) r = r.filter((a) => a[k] != null && a[k] >= Number(v));
  const k = KS.sort, d = KS.dir;
  return r.sort((x, y) => (k === 'name' || k === 'country' ? String(x[k] || '').localeCompare(String(y[k] || ''), 'sr') * -d : ((x[k] == null ? -1e9 : x[k]) - (y[k] == null ? -1e9 : y[k]))) * d || y.km - x.km);
}
function katDetail(a) {
  const m = KS.my.get(a.id), box = h('div', {class: 'kat-det'}, ...(typeof resortInfo === 'function' ? resortInfo(a, m) : []));
  box.append(h('div', {class: 'rs-links'}, ext('https://www.google.com/maps/search/?api=1&query=' + a.lat + ',' + a.lon, 'Na mapi')));
  if (m && typeof riddenBlock === 'function' && S.ist) {
    const nm = Object.values(S.ist.named || {}).filter((r) => m.names.includes(r.resort || 'Dolomiti Superski'));
    box.append(riddenBlock(m.names[0], nm.map((r) => ({name: r.name, diff: r.diff, passes: r.passes, days: r.days, resort: r.resort}))));
  }
  return box;
}
function renderKatalog() {
  const t = $('#kat-t');
  if (!KS.cat) { t.replaceChildren(h('tbody', null, h('tr', null, h('td', {class: 'na'}, 'Učitavam katalog…')))); return; }
  const rows = katRows();
  $('#kat-count').textContent = nf(rows.length) + ' skijališta';
  const zemlje = [...new Set(KS.cat.filter((a) => a.km > 0).map((a) => a.country).filter(Boolean))].sort((x, y) => zemlja(x).localeCompare(zemlja(y), 'sr'));
  const head = h('tr', null, ...KCOL.map((c) => h('th', {scope: 'col', class: c.k === KS.sort ? 'on' : null},
    h('button', {type: 'button', onclick: () => { if (KS.sort === c.k) KS.dir = -KS.dir; else { KS.sort = c.k; KS.dir = c.k === 'name' || c.k === 'country' ? 1 : -1; } renderKatalog(); }}, c.t + (c.k === KS.sort ? (KS.dir < 0 ? ' ▼' : ' ▲') : '')))));
  const filt = h('tr', {class: 'kat-f'}, ...KCOL.map((c) => {
    if (c.k === 'name') return h('td');
    if (c.k === 'country') { const sel = h('select', {'aria-label': 'Zemlja'}, h('option', {value: ''}, 'sve'), ...zemlje.map((z) => h('option', {value: z, selected: KS.zem === z ? '' : null}, zemlja(z)))); sel.onchange = () => { KS.zem = sel.value; KS.n = 20; renderKatalog(); }; return h('td', null, sel); }
    const inp = h('input', {type: 'number', inputmode: 'numeric', placeholder: '≥', 'aria-label': c.t + ' najmanje', value: KS.min[c.k] != null ? KS.min[c.k] : null});
    inp.onchange = () => { KS.min[c.k] = inp.value; KS.n = 20; renderKatalog(); };
    return h('td', null, inp);
  }));
  const body = [];
  rows.slice(0, KS.n).forEach((a) => {
    const on = KS.open === a.id, v = (x) => (x == null ? '–' : nf(Math.round(x)));
    body.push(h('tr', {class: 'kat-r' + (on ? ' open' : '') + (a.dana ? ' mine' : ''), onclick: () => { KS.open = on ? null : a.id; renderKatalog(); }},
      h('th', {scope: 'row'}, (a.name || a.locality).split(',')[0], a.name && a.locality && !norm(a.name).includes(norm(a.locality)) ? h('small', null, a.locality) : a.name ? null : h('small', null, 'bez naziva u OpenSkiMap-u')),
      h('td', {title: a.zemlje || ''}, a.country || '–'), h('td', null, v(a.ocena_d)), h('td', null, v(a.ocena_p)), h('td', null, v(a.km)), h('td', null, v(a.rb)),
      h('td', null, v(a.vert)), h('td', null, v(a.vmax)), h('td', null, v(a.lifts)), h('td', null, a.dana ? String(a.dana) : '')));
    if (on) body.push(h('tr', {class: 'kat-dr'}, h('td', {colspan: String(KCOL.length)}, katDetail(a))));
  });
  if (!rows.length) {
    const km = KS.min.km !== '' && KS.min.km != null;
    body.push(h('tr', null, h('td', {colspan: String(KCOL.length), class: 'kat-empty'}, km ? 'Nema skijališta sa bar ' + KS.min.km + ' km staza za ove filtere. ' : 'Nema skijališta za ove filtere. ',
      km ? h('button', {type: 'button', class: 'linkbtn', onclick: () => { KS.min.km = ''; KS.n = 20; renderKatalog(); }}, 'Prikaži i manja') : null)));
  }
  t.replaceChildren(h('thead', null, head, filt), h('tbody', null, ...body));
  $('#kat-more').hidden = rows.length <= KS.n;
}
async function startKatalog() {
  if (KS.started) return; KS.started = true;
  renderKatalog();
  KS.cat = await loadCatalog();
  if (S.ist) await katMine();
  renderKatalog();
}
function openInKatalog(id, name) {
  KS.q = name ? name.split(',')[0] : ''; KS.open = id; KS.zem = ''; KS.mine = false; KS.min = {}; // traženo skijalište se vidi i ako ima manje od 30 km
  $('#kat-q').value = KS.q; $('#kat-mine').checked = false;
  startKatalog().then(renderKatalog);
  document.getElementById('katalog').scrollIntoView({behavior: 'smooth', block: 'start'});
}
function wireKatalog() {
  let tm = null;
  $('#kat-q').addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { KS.q = $('#kat-q').value; KS.n = 20; startKatalog(); renderKatalog(); }, 200); });
  $('#kat-q').addEventListener('focus', startKatalog);
  $('#kat-mine').addEventListener('change', () => { KS.mine = $('#kat-mine').checked; KS.n = 20; startKatalog(); renderKatalog(); });
  $('#kat-more').addEventListener('click', () => { KS.n += 20; renderKatalog(); });
  const sec = document.getElementById('katalog');
  if ('IntersectionObserver' in window) { const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); startKatalog(); } }, {rootMargin: '300px'}); io.observe(sec); }
  else startKatalog();
  document.querySelectorAll('a[href="#katalog"]').forEach((a) => a.addEventListener('click', startKatalog));
  if (location.hash === '#katalog') startKatalog();
  renderKatalog();
}

/* ---------- putovanja ---------- */
function renderTrips() {
  const t = today(), admin = isAdmin();
  $('#trip-new').hidden = !admin;
  const list = S.trips.slice().sort((a, b) => (a.from < b.from ? 1 : -1));
  $('#trips').replaceChildren(...list.map((x) => {
    const st = x.to < t ? 'prošlo' : x.from <= t ? 'u toku' : 'predstoji';
    const href = '?trip=' + encodeURIComponent(x.id);
    const cur = S.trip && x.id === S.trip.id;
    return h('li', {class: cur ? 'on' : null},
      h('div', null, cur ? h('b', null, x.name) : h('a', {href: href}, x.name), h('small', null, ' ' + (x.region || '') + ', ' + day(x.from) + '–' + day(x.to))),
      h('span', {class: 'pill' + (st === 'u toku' ? ' ok' : st === 'predstoji' ? ' warn' : '')}, st),
      admin && cur ? h('button', {type: 'button', class: 'btn ghost small', onclick: () => openTrip(true)}, 'Izmeni') : null);
  }));
}
const slug = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'dj').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnopqrstuvwxyz23456789'[b % 33]).join('');
let tripEdit = false;

/* Kalendar za dane skijanja: tap na prvi, pa na poslednji dan. Dolazak i odlazak se sami popune (dan pre i dan posle), a mogu da se promene. */
const MESEC = ['januar', 'februar', 'mart', 'april', 'maj', 'jun', 'jul', 'avgust', 'septembar', 'oktobar', 'novembar', 'decembar'];
const RC = {m: '', a: '', b: '', manual: false};
function rcMonth(m, n) { const [y, mo] = m.split('-').map(Number), t = new Date(Date.UTC(y, mo - 1 + n, 1)); return t.toISOString().slice(0, 7); }
function renderRC() {
  const m = RC.m, [y, mo] = m.split('-').map(Number), first = m + '-01', t0 = today();
  const lead = (new Date(first + 'T12:00:00Z').getUTCDay() + 6) % 7, nd = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h('span', {class: 'rc-x', 'aria-hidden': 'true'}));
  for (let i = 1; i <= nd; i++) {
    const d = m + '-' + String(i).padStart(2, '0'), b = RC.b || RC.a;
    const cls = ['rc-d', d === t0 ? 'now' : '', d < t0 ? 'past' : '', RC.a && d >= RC.a && d <= b ? 'in' : '', d === RC.a ? 'a' : '', d === b && RC.a ? 'b' : ''].filter(Boolean).join(' ');
    cells.push(h('button', {type: 'button', class: cls, 'aria-pressed': RC.a && d >= RC.a && d <= b ? 'true' : 'false', 'aria-label': day(d), onclick: () => rcPick(d)}, String(i)));
  }
  $('#t-rc').replaceChildren(
    h('div', {class: 'rc-h'}, h('button', {type: 'button', class: 'rc-nav', 'aria-label': 'Prethodni mesec', onclick: () => { RC.m = rcMonth(RC.m, -1); renderRC(); }}, '‹'),
      h('b', null, MESEC[mo - 1] + ' ' + y), h('button', {type: 'button', class: 'rc-nav', 'aria-label': 'Sledeći mesec', onclick: () => { RC.m = rcMonth(RC.m, 1); renderRC(); }}, '›')),
    h('div', {class: 'rc-g'}, ...['P', 'U', 'S', 'Č', 'P', 'S', 'N'].map((x) => h('span', {class: 'rc-w', 'aria-hidden': 'true'}, x)), ...cells));
  const n = RC.a && RC.b ? Math.round((Date.parse(RC.b) - Date.parse(RC.a)) / 864e5) + 1 : 0;
  $('#t-rc-info').textContent = !RC.a ? 'Tapni prvi, pa poslednji dan skijanja.' : !RC.b ? day(RC.a) + ' – tapni poslednji dan skijanja.' : day(RC.a) + ' – ' + day(RC.b) + ', ' + pl(n, 'dan', 'dana', 'dana') + ' skijanja';
}
function rcPick(d) {
  if (!RC.a || RC.b || d < RC.a) { RC.a = d; RC.b = ''; } else RC.b = d;
  $('#t-od').value = RC.a; $('#t-do').value = RC.b || '';
  if (RC.b && !RC.manual) { $('#t-dolazak').value = addDays(RC.a, -1); $('#t-odlazak').value = addDays(RC.b, 1); }
  renderRC();
}
function openTrip(edit) {
  if (!isAdmin()) { toast('Prvo se prijavi kao organizator.'); return; }
  tripEdit = !!edit;
  const P = edit ? S.P : null, b = edit ? (S.trip.base || {}) : {};
  $('#trip-title-d').textContent = edit ? 'Izmeni put' : 'Novi put';
  const set = (id, v) => { $(id).value = v == null ? '' : v; };
  set('#t-naziv', P && P.naziv); set('#t-mesto', P && ((P.skijaliste && P.skijaliste.naziv) || (P.smestaj && P.smestaj.naziv))); set('#t-sk-id', P && P.skijaliste && P.skijaliste.id);
  loadCatalog();
  set('#t-sm-naziv', b.name); set('#t-sm-adresa', b.address); set('#t-sm-ll', b.lat != null ? b.lat + ', ' + b.lon : '');
  set('#t-dolazak', P && P.dolazak); set('#t-odlazak', P && P.odlazak); set('#t-od', P && P.od); set('#t-do', P && P.do);
  RC.a = (P && P.od) || ''; RC.b = (P && P.do) || ''; RC.manual = !!edit; RC.m = (RC.a || rcMonth(today().slice(0, 7), 1)).slice(0, 7); renderRC();
  set('#t-skola', P && P.skola); set('#t-voznja', (P && P.voznja_max_min) || 90); set('#t-km', (P && P.min_km) || 30); set('#t-broj', (P && P.max_skijalista) || 5);
  (P && P.profil === 'drustvo' ? $('#t-p-dru') : $('#t-p-por')).checked = true;
  $('#t-deljen').checked = !!(P && P.deljen_dan);
  const del = $('#trip-del'); del.hidden = !(edit && P && P.od > today()); del.textContent = 'Obriši put'; delete del.dataset.arm;
  openDlg('#trip-dialog');
}
/* Brisanje budućeg puta: jedan commit briše ceo folder trips/<id>/ i uklanja put iz trips/index.json. */
async function deleteTrip() {
  const id = S.trip.id, c = repoCfg(), api = 'https://api.github.com/repos/' + c.owner + '/' + c.repo + '/git/';
  if (!(S.P && S.P.od > today())) throw new Error('briše se samo put koji još nije počeo');
  const gh = async (path, opt) => { const r = await fetch(api + path, Object.assign({headers: ghHeaders(), cache: 'no-store'}, opt || {})); const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.message || String(r.status)); e.status = r.status; throw e; } return j; };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ref = await gh('ref/heads/' + c.branch), head = ref.object.sha, cm = await gh('commits/' + head);
      const tree = await gh('trees/' + cm.tree.sha + '?recursive=1');
      const files = tree.tree.filter((x) => x.type === 'blob' && x.path.startsWith('trips/' + id + '/')).map((x) => ({path: x.path, mode: '100644', type: 'blob', sha: null}));
      const idx = (await getJSON('trips/index.json').catch(() => S.trips)).filter((x) => x.id !== id);
      files.push({path: 'trips/index.json', mode: '100644', type: 'blob', content: JSON.stringify(idx, null, 1) + '\n'});
      const nt = await gh('trees', {method: 'POST', body: JSON.stringify({base_tree: cm.tree.sha, tree: files})});
      const nc = await gh('commits', {method: 'POST', body: JSON.stringify({message: 'Putovanja: obrisan ' + S.P.naziv, tree: nt.sha, parents: [head]})});
      await gh('refs/heads/' + c.branch, {method: 'PATCH', body: JSON.stringify({sha: nc.sha})});
      try { sessionStorage.setItem('ski-obrisan', id); } catch (e) { /* nije bitno */ }
      return;
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.status === 404) throw new Error('GitHub token nema pravo upisa u repo (' + e.message + ')');
      if (attempt === 2) throw e;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
}
async function saveTrip() {
  if (!S.dk) throw new Error('aplikacija mora biti zaključana lozinkom i otključana na ovom uređaju');
  const v = (id) => $(id).value.trim(), ll = parseLatLon(v('#t-sm-ll'));
  const f = {naziv: v('#t-naziv'), mesto: v('#t-mesto'), od: v('#t-od'), do: v('#t-do'), dolazak: v('#t-dolazak') || v('#t-od'), odlazak: v('#t-odlazak') || v('#t-do')};
  if (!f.naziv || !f.mesto) throw new Error('upiši naziv i mesto');
  if (!ll) throw new Error('koordinate smeštaja nisu prepoznate, upiši ih kao 46.5321, 10.1287');
  if (!f.od || !f.do || f.do < f.od) throw new Error('u kalendaru izaberi prvi i poslednji dan skijanja');
  if (f.dolazak > f.od || f.odlazak < f.do) throw new Error('dolazak mora biti pre prvog, a odlazak posle poslednjeg dana skijanja');
  const id = tripEdit ? S.trip.id : f.od.slice(0, 7) + '-' + slug(f.mesto), base = 'trips/' + id + '/', prev = tripEdit ? S.P : null;
  const voznja = Math.max(15, Math.min(180, num(v('#t-voznja')) || 90));
  const P = {verzija: 2, naziv: f.naziv, smestaj: {naziv: f.mesto, lat: Math.round(ll.lat * 100) / 100, lon: Math.round(ll.lon * 100) / 100},
    dolazak: f.dolazak, odlazak: f.odlazak, od: f.od, do: f.do, profil: $('#t-p-dru').checked ? 'drustvo' : 'porodica', skola: v('#t-skola') || undefined,
    voznja_max_min: voznja, min_km: Math.max(5, num(v('#t-km')) || 30), krug_km: Math.max(100, Math.round(voznja * 1.45)), max_skijalista: Math.max(1, Math.min(8, num(v('#t-broj')) || 5)),
    ntfy: (prev && prev.ntfy) || 'ski-' + slug(f.mesto).slice(0, 20) + '-' + rnd(6)};
  if (v('#t-sk-id')) P.skijaliste = {id: v('#t-sk-id'), naziv: f.mesto};
  if ($('#t-deljen').checked) P.deljen_dan = true;
  if (prev && prev.obavezna) P.obavezna = prev.obavezna;
  const bp = {name: v('#t-sm-naziv') || 'Smeštaj', lat: ll.lat, lon: ll.lon}; if (v('#t-sm-adresa')) bp.address = v('#t-sm-adresa');
  await ghPut(base + 'data/private.enc.json', JSON.stringify(await SkiCrypto.seal({base: bp}, S.dk)) + '\n', 'Smeštaj za ' + f.naziv + ' (šifrovano)');
  const cur = await ghGet('trips/index.json'), idx = (cur.text ? JSON.parse(cur.text) : []).filter((x) => x.id !== id);
  idx.push({id: id, name: f.naziv, region: f.mesto, from: f.od, to: f.do, v: 2});
  const t = today(), act = idx.filter((x) => x.to >= t).sort((a, b) => (a.from < b.from ? -1 : 1))[0] || idx.slice().sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  idx.forEach((x) => { x.active = !!(act && x.id === act.id); });
  idx.sort((a, b) => (a.from < b.from ? -1 : 1));
  await ghPut('trips/index.json', JSON.stringify(idx, null, 1) + '\n', 'Putovanja: ' + f.naziv);
  await ghPut(base + 'putovanje.json', JSON.stringify(P, null, 1) + '\n', 'Putovanje: ' + f.naziv);
  return id;
}
function wireTrip() {
  wirePicker();
  ['#t-dolazak', '#t-odlazak'].forEach((id) => $(id).addEventListener('input', () => { RC.manual = true; }));
  $('#trip-new').addEventListener('click', () => openTrip(false));
  $('#trip-cancel').addEventListener('click', () => closeDlg('#trip-dialog'));
  $('#trip-del').addEventListener('click', async () => {
    const b = $('#trip-del');
    if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'Tapni ponovo za brisanje'; setTimeout(() => { if (b.dataset.arm) { delete b.dataset.arm; b.textContent = 'Obriši put'; } }, 5000); return; }
    b.disabled = true; b.textContent = 'Brišem…';
    try { await deleteTrip(); closeDlg('#trip-dialog'); toast('Put je obrisan.'); setTimeout(() => { location.href = location.pathname; }, 1500); }
    catch (x) { toast('Nije obrisano: ' + (x.message || x)); b.textContent = 'Obriši put'; delete b.dataset.arm; }
    finally { b.disabled = false; }
  });
  $('#trip-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#trip-save'); btn.disabled = true; btn.textContent = 'Čuvam…';
    try { const id = await saveTrip(); closeDlg('#trip-dialog'); toast('Put je sačuvan. Skijališta stižu za par minuta.'); setTimeout(() => { location.href = '?trip=' + encodeURIComponent(id); }, 1800); }
    catch (x) { toast('Nije sačuvano: ' + (x.message || x)); }
    finally { btn.disabled = false; btn.textContent = 'Sačuvaj put'; }
  });
}

/* ---------- izbor plana (organizator) ---------- */
let planDay = null;
function openPlan(d) {
  if (!isAdmin()) { toast('Plan bira organizator.'); return; }
  planDay = d;
  const p = planOf(d) || {}, list = ranked(d), split = !!S.P.deljen_dan;
  $('#plan-title-d').textContent = 'Plan · ' + dayLabel(d);
  const opts = (name, chosen, same) => {
    const L = list.map((v) => { const w = wRow(v.a.id, d); return h('label', {class: 'opt popt'}, h('input', {type: 'radio', name: name, value: v.a.id, checked: chosen === v.a.id ? '' : null}),
      h('span', null, h('b', null, shortName(v.a.prikaz)), h('small', null, ' · ocena ' + shown(v) + (w ? ' · ' + WMO(w.code) + ' ' + (w.opis || '') : '')))); });
    if (same) L.unshift(h('label', {class: 'opt popt'}, h('input', {type: 'radio', name: name, value: '', checked: chosen ? null : ''}), h('span', null, h('b', null, 'Isto kao pre podne'))));
    return L;
  };
  const other = p.id && !areaById(p.id) ? h('label', {class: 'opt popt'}, h('input', {type: 'radio', name: 'plan-am', value: p.id, checked: '', 'data-naziv': p.naziv}), h('span', null, h('b', null, p.naziv), h('small', null, ' drugo skijalište'))) : null;
  $('#plan-am').replaceChildren(...(other ? [other] : []), ...opts('plan-am', p.id || (list[0] && list[0].a.id), false));
  $('#plan-other').value = ''; $('#plan-other-list').hidden = true;
  $('#plan-l1').textContent = split ? 'Pre podne (ili ceo dan)' : 'Gde se skija';
  $('#plan-pm-box').hidden = !split;
  if (split) $('#plan-pm').replaceChildren(...opts('plan-pm', p.popodne && p.popodne.id, true));
  $('#plan-note').value = p.napomena || '';
  $('#plan-del').hidden = !planOf(d);
  $('#plan-notify').checked = true;
  openDlg('#plan-dialog');
}
async function savePlan(entry, notify) {
  const path = S.base + 'data/plan.json', cur = await ghGet(path);
  let P = cur.text ? JSON.parse(cur.text) : null;
  if (!P || P.verzija !== 2) P = {verzija: 2, dani: {}};
  if (entry) P.dani[planDay] = entry; else delete P.dani[planDay];
  P.azurirano = new Date().toISOString();
  await ghPut(path, JSON.stringify(P, null, 1) + '\n', (entry ? 'Plan: ' : 'Plan obrisan: ') + planDay);
  S.plan = P;
  const nova = entry ? [entry.id, entry.popodne && entry.popodne.id].filter((id) => id && !areaById(id) && !(S.P.obavezna || []).includes(id)) : [];
  if (nova.length) {
    const pc = await ghGet(S.base + 'putovanje.json'), PJ = JSON.parse(pc.text);
    PJ.obavezna = [...new Set((PJ.obavezna || []).concat(nova))]; S.P.obavezna = PJ.obavezna;
    await ghPut(S.base + 'putovanje.json', JSON.stringify(PJ, null, 1) + '\n', 'Putovanje: dodato skijalište iz plana');
  }
  if (notify && entry) {
    const pa = planAreas(entry), w = pa[0] && pa[0].a ? wRow(pa[0].a.id, planDay) : null, c = repoCfg();
    const msg = pa.map((x) => (x.label && x.label !== 'Ceo dan' ? x.label + ': ' : '') + x.naziv).join(', ') + '.' +
      (w ? ' ' + (w.opis || '') + ', ' + w.tmax + '° / ' + w.tmin + '°.' : '') + (entry.napomena ? ' ' + entry.napomena : '');
    await ghPut(S.base + 'data/notify.json', JSON.stringify({id: new Date().toISOString(), title: 'Plan za ' + day(planDay), message: msg, tags: ['skier', 'calendar'], priority: 3,
      click: 'https://' + c.owner + '.github.io/' + c.repo + '/?trip=' + encodeURIComponent(S.trip.id)}, null, 1) + '\n', 'Obaveštenje: plan za ' + planDay);
  }
}
function wirePlan() {
  const inp = $('#plan-other'), list = $('#plan-other-list');
  inp.addEventListener('input', async () => {
    const res = searchCatalog(await loadCatalog(), inp.value).filter((a) => !areaById(a.id));
    list.replaceChildren(...res.map((a) => h('button', {type: 'button', class: 'pick-it', onclick: () => {
      const lab = h('label', {class: 'opt popt'}, h('input', {type: 'radio', name: 'plan-am', value: a.id, checked: '', 'data-naziv': a.name}), h('span', null, h('b', null, a.name), h('small', null, ' ' + zemlja(a.country) + ' · ' + Math.round(a.km) + ' km')));
      $('#plan-am').prepend(lab); lab.querySelector('input').checked = true; inp.value = ''; list.hidden = true;
    }}, h('b', null, a.name), h('small', null, ' ' + (a.country || '') + ' · ' + Math.round(a.km) + ' km · ' + elevTxt(a)))));
    list.hidden = !res.length;
  });
  $('#plan-cancel').addEventListener('click', () => closeDlg('#plan-dialog'));
  const done = (msg) => { closeDlg('#plan-dialog'); renderHeader(); renderStrip(); renderPlanDay(); renderCards(); updateMap(); toast(msg); };
  $('#plan-del').addEventListener('click', async () => {
    try { await savePlan(null, false); done('Plan je obrisan.'); } catch (x) { toast('Nije obrisano: ' + (x.message || x)); }
  });
  $('#plan-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const am = (document.querySelector('input[name=plan-am]:checked') || {}).value, pm = (document.querySelector('input[name=plan-pm]:checked') || {}).value;
    if (!am) { toast('Izaberi skijalište.'); return; }
    const nm = (id, name) => { const i = document.querySelector('input[name=' + name + '][value="' + id + '"]'); return (i && i.dataset.naziv) || shortName(areaName(id)); };
    const entry = {id: am, naziv: nm(am, 'plan-am')};
    if (S.P.deljen_dan && pm && pm !== am) entry.popodne = {id: pm, naziv: nm(pm, 'plan-pm')};
    const note = $('#plan-note').value.trim(); if (note) entry.napomena = note;
    const btn = $('#plan-save'); btn.disabled = true; btn.textContent = 'Objavljujem…';
    try { const n = $('#plan-notify').checked; await savePlan(entry, n); done(n ? 'Plan je objavljen i obaveštenje je poslato.' : 'Plan je sačuvan.'); }
    catch (x) { toast('Nije sačuvano: ' + (x.message || x)); }
    finally { btn.disabled = false; btn.textContent = 'Objavi plan'; }
  });
}

/* ---------- ostalo ---------- */
function renderSources() {
  const L = [['Skijališta, staze i žičare', 'OpenSkiMap.org, © OpenStreetMap contributors (ODbL)', 'https://openskimap.org/'],
    ['Vožnja', 'OSRM, putevi iz OpenStreetMap-a', 'https://project-osrm.org/'],
    ['Prognoza', 'Open-Meteo (CC BY 4.0)', 'https://open-meteo.com/'],
    ['Mape staza', 'skimap.org', 'https://skimap.org/'],
    ['Stanje staza i žičara', 'izveštaji skijališta (Claude, jednom dnevno pre puta i tokom skijanja)', (S.st && S.st.izvor) || 'https://www.skiresort.info/'],
    ['Mapa', 'OpenTopoMap i OpenSnowMap', 'https://opentopomap.org/']];
  $('#sources').replaceChildren(...L.map(([w, l, u]) => h('li', null, h('b', null, w + ': '), ext(u, l) || l)));
}
function renderNotify() {
  const t = S.P && S.P.ntfy;
  $('#obavestenja').hidden = !t; if (!t) return;
  $('#ntfy-topic').textContent = t;
  $('#ntfy-copy').onclick = async () => { try { await navigator.clipboard.writeText(t); toast('Tema je kopirana.'); } catch (e) { toast('Kopiraj temu ručno.'); } };
}
function renderProfile() { /* istorija se promenila: dani u katalogu */ if (KS.cat) katMine(); }
function renderAll() { renderHeader(); renderStrip(); renderPlanDay(); renderCards(); renderFormula(); renderTrips(); renderSources(); renderNotify(); renderJournal(); }

/* ---------- organizator ---------- */
const ADMIN_KEY = 'ski-admin';
function repoCfg() {
  const host = location.hostname.match(/^([\w-]+)\.github\.io$/), seg = location.pathname.split('/').filter(Boolean)[0];
  return {owner: host ? host[1] : 'misacrni', repo: host && seg ? seg : 'Ski', branch: 'main'};
}
function adminToken() { try { const v = JSON.parse(localStorage.getItem(ADMIN_KEY) || 'null'); return v && v.token ? v.token : null; } catch (e) { return null; } }
const isAdmin = () => !!adminToken();
const b64enc = (str) => btoa(unescape(encodeURIComponent(str)));
const b64dec = (b) => decodeURIComponent(escape(atob(String(b).replace(/\s/g, ''))));
function ghHeaders() { return {Authorization: 'Bearer ' + adminToken(), Accept: 'application/vnd.github+json'}; }
function renderAdmin() {
  const on = isAdmin();
  $('#admin-state').textContent = on ? 'Ovaj uređaj je organizator: upisuješ puteve, dnevnik, istoriju i lozinku. „Osveži“ pokreće i preuzimanje nove prognoze (token treba dozvolu Actions: Read and write).' : 'Puteve, dnevnik i lozinku menja samo organizator.';
  $('#admin-open').hidden = on; $('#admin-out').hidden = !on;
  if (S.trip) { renderJournal(); renderTrips(); renderPlanDay(); }
}
function wireAdmin() {
  $('#admin-open').addEventListener('click', () => { $('#admin-token').value = ''; openDlg('#admin-dialog'); });
  $('#admin-cancel').addEventListener('click', () => closeDlg('#admin-dialog'));
  $('#admin-out').addEventListener('click', () => { try { localStorage.removeItem(ADMIN_KEY); } catch (e) {} renderAdmin(); toast('Token je obrisan sa ovog uređaja.'); });
  $('#admin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = $('#admin-token').value.trim(), c = repoCfg(), btn = $('#admin-save');
    if (!token) { toast('Upiši token.'); return; }
    btn.disabled = true; btn.textContent = 'Proveravam…';
    try {
      const r = await fetch('https://api.github.com/repos/' + c.owner + '/' + c.repo, {headers: {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json'}});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || r.status);
      if (!(j.permissions && j.permissions.push)) throw new Error('token nema pravo upisa u repo ' + c.repo);
      localStorage.setItem(ADMIN_KEY, JSON.stringify({token: token}));
      closeDlg('#admin-dialog'); renderAdmin(); toast('Prijavljen si kao organizator.');
    } catch (err) { toast('Token ne radi: ' + (err.message || err)); }
    finally { btn.disabled = false; btn.textContent = 'Sačuvaj token'; }
  });
}
function openDlg(s) { const dlg = $(s); if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); }
function closeDlg(s) { const dlg = $(s); if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
let toastTimer = null;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3600); }
function tabs() {
  const links = [...document.querySelectorAll('.tabbar a')];
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((l) => l.classList.toggle('on', l.dataset.tab === e.target.id)); }), {rootMargin: '-45% 0px -50% 0px'});
  links.forEach((l) => { const s = document.getElementById(l.dataset.tab); if (s) io.observe(s); });
}

/* ---------- učitavanje ---------- */
async function getJSON(u) { const r = await fetch(u + '?v=' + Date.now(), {cache: 'no-store'}); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }
async function loadData() {
  const g = (n) => getJSON(S.base + 'data/' + n + '.json').catch(() => null);
  [S.k, S.w, S.st, S.plan] = await Promise.all([g('kandidati'), g('vreme'), g('stanje'), g('plan')]);
  S.checked = Date.now();
}
/* Nova verzija aplikacije: telefon (naročito ikonica na početnom ekranu) drži stari index.html do 10 minuta.
   Proveri na serveru koja je verzija app.js i, ako je novija, učitaj je odmah. */
const APP_V = ((document.querySelector('script[src*="app.js"]') || {}).src || '').split('v=')[1] || '';
async function checkVersion() {
  try {
    const html = await (await fetch('index.html', {cache: 'reload'})).text(), m = html.match(/app\.js\?v=([\w-]+)/);
    if (m && APP_V && m[1] !== APP_V) { toast('Učitavam novu verziju…'); setTimeout(() => location.reload(), 600); return true; }
  } catch (e) { /* bez veze: ostaje trenutna verzija */ }
  return false;
}
/* Podeli aplikaciju: link na izabrano putovanje, linkovi za instalaciju ntfy i tema u svom redu (lako se kopira).
   Lozinka se ne šalje: daje se posebno. Link je u tekstu (ne u polju url), da bude odmah ispod naslova. */
const NTFY_IOS = 'https://apps.apple.com/us/app/ntfy/id1625396347';
const NTFY_ANDROID = 'https://play.google.com/store/apps/details?id=io.heckel.ntfy';
async function shareApp() {
  const url = location.origin + location.pathname + '?trip=' + encodeURIComponent(S.trip.id), P = S.P || {};
  const topic = P.ntfy || (S.trip && S.trip.ntfy);
  const text = (P.naziv || S.trip.naziv || 'Ski plan') + (P.od ? ' (' + dm(P.od) + '–' + dm(P.do) + ')' : '') + ': plan po danima, prognoza, sneg i mape staza.\n' +
    url + '\nLozinku dobijaš posebno. Na telefonu: Podeli → Dodaj na početni ekran.' +
    (topic ? '\n\nObaveštenja: instaliraj ntfy, tapni + i upiši temu:\n' + topic + '\n\nntfy za iPhone: ' + NTFY_IOS + '\nntfy za Android: ' + NTFY_ANDROID : '');
  if (navigator.share) { try { await navigator.share({title: 'Ski plan', text: text}); } catch (e) { /* odustao */ } return; }
  try { await navigator.clipboard.writeText(text); toast('Poruka sa linkom je kopirana, nalepi je u WhatsApp ili Viber.'); }
  catch (e) { toast('Link: ' + url); }
}
async function refresh(manual) {
  const btn = $('#refresh');
  if (S.busy) return; S.busy = true; btn.disabled = true; btn.classList.add('spin');
  let fetching = false, said = false;
  try {
    if (await checkVersion()) return;
    const sig = () => JSON.stringify([S.k && S.k.napravljeno, S.w && S.w.izdato, S.st && S.st.azurirano, S.plan && S.plan.azurirano]);
    const before = sig(); await loadData();
    const changed = sig() !== before;
    if (changed) { renderAll(); mapHome(); updateMap(); }
    if (manual && isAdmin() && S.P && today() <= S.P.do) { const f = await fetchForecast(); fetching = f === 'ceka'; said = !!f; }
    if (!said) { if (changed) toast('Stigli su novi podaci.'); else if (manual) toast('Već imaš najnovije podatke.'); }
  } catch (e) { if (manual) toast('Nema veze sa serverom.'); }
  finally { if (!fetching) { S.busy = false; btn.disabled = false; btn.classList.remove('spin'); } }
}
/* Organizator: "Osveži" pokreće i akciju za prognozu (GitHub), pa čeka da nova prognoza stigne na sajt.
   Ako je prognoza mlađa od 30 minuta, ne pokreće se ponovo. Token treba dozvolu Actions: Read and write. */
async function fetchForecast() {
  const izd = S.w && S.w.izdato ? Date.parse(S.w.izdato.replace('Z', ':00Z')) : 0;
  if (izd && Date.now() - izd < 30 * 6e4) { toast('Prognoza je osvežena pre ' + Math.max(1, Math.round((Date.now() - izd) / 6e4)) + ' min.'); return 'javljeno'; }
  // Token bez dozvole za akcije: zapamti (po kraju tokena) i pokušaj ponovo tek za dan, bez nove poruke; kad se dozvola doda, radi sam.
  const tail = (adminToken() || '').slice(-6), NOACT = 'ski-noact';
  let na = null; try { na = JSON.parse(localStorage.getItem(NOACT) || 'null'); } catch (e) { na = null; }
  if (na && na.t === tail && Date.now() - na.at < 864e5) return false;
  const c = repoCfg();
  const r = await fetch('https://api.github.com/repos/' + c.owner + '/' + c.repo + '/actions/workflows/osvezavanje.yml/dispatches',
    {method: 'POST', headers: ghHeaders(), body: JSON.stringify({ref: c.branch})}).catch(() => null);
  if (!r || !r.ok) {
    if (r && (r.status === 403 || r.status === 404)) {
      try { localStorage.setItem(NOACT, JSON.stringify({t: tail, at: Date.now()})); } catch (e) { /* nije bitno */ }
      if (na && na.t === tail) return false; // već javljeno ranije
    }
    toast(r && (r.status === 403 || r.status === 404) ? 'Učitani su podaci sa sajta. Nova prognoza stiže jednom dnevno; za ručno preuzimanje tokenu treba dozvola Actions (poruka se više neće javljati).' : 'Akcija za prognozu nije pokrenuta, učitani su podaci sa sajta.');
    return 'javljeno';
  }
  toast('Preuzimam novu prognozu, stiže za 2–3 minuta.');
  const btn = $('#refresh'), old = S.w && S.w.izdato, t0 = Date.now();
  const done = (msg) => { clearInterval(iv); S.busy = false; btn.disabled = false; btn.classList.remove('spin'); if (msg) toast(msg); };
  const iv = setInterval(async () => {
    const w = await getJSON(S.base + 'data/vreme.json').catch(() => null);
    if (w && w.izdato !== old) { S.w = w; renderAll(); done('Stigla je nova prognoza.'); }
    else if (Date.now() - t0 > 6 * 6e4) done('Prognoza još nije stigla; proveri za par minuta.');
  }, 20000);
  return 'ceka';
}
async function load() {
  try {
    S.trips = await getJSON('trips/index.json');
    try { const gone = sessionStorage.getItem('ski-obrisan'); if (gone) S.trips = S.trips.filter((x) => x.id !== gone); } catch (e) { /* nije bitno */ }
    const want = new URLSearchParams(location.search).get('trip'), t0 = today();
    const all = S.trips.slice();
    S.pending = want && !all.some((x) => x.id === want) ? want : null; // tek sačuvan put, objava na sajtu kasni minut-dva
    const t = all.find((x) => x.id === want) || all.filter((x) => x.to >= t0).sort((a, b) => (a.from < b.from ? -1 : 1))[0] || all.sort((a, b) => (a.from < b.from ? 1 : -1))[0];
    if (!t) throw new Error('Nema upisanih putovanja.');
    S.base = 'trips/' + t.id + '/';
    S.P = await getJSON(S.base + 'putovanje.json');
    S.kr = await getJSON('katalog/kriterijumi.json').catch(() => null);
    S.trip = {id: t.id, v: 2, name: S.P.naziv, region: (S.P.smestaj && S.P.smestaj.naziv) || t.region, profil: S.P.profil, dates: {travel: S.P.dolazak, from: S.P.od, to: S.P.do}, base: null};
    await ensureUnlocked();
    await loadData();
    await loadPrivate();
  } catch (e) {
    $('#trip-title').textContent = 'Podaci nisu učitani';
    $('#headline').textContent = String(e.message || e);
    return;
  }
  wireJournal(); wireTrip(); wirePlan(); wireKatalog(); wireAdmin(); renderAll(); renderAdmin(); initMap(); tabs();
  if (typeof autoRepair === 'function') autoRepair().then(() => (typeof autoRenovo === 'function' ? autoRenovo() : null));
  $('#refresh').hidden = false; $('#share-app').hidden = false;
  // Novi put: čekaj da se pojavi na sajtu, pa da akcija izračuna skijališta.
  if (S.pending) { const iv = setInterval(async () => { const l = await getJSON('trips/index.json').catch(() => null); if (l && l.some((x) => x.id === S.pending)) { clearInterval(iv); location.reload(); } }, 20000); }
  else if (!S.k && today() <= S.P.do) { const iv = setInterval(async () => { await refresh(false); if (S.k) clearInterval(iv); }, 30000); }
  $('#refresh').addEventListener('click', () => refresh(true));
  $('#share-app').addEventListener('click', shareApp);
  setTimeout(checkVersion, 1500);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - (S.checked || 0) > 6e5) refresh(false); });
}

if (typeof window !== 'undefined' && !window.__SKI_TEST__) load();
