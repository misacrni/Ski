'use strict';
/* Ski plan: putovanje (putovanje.json), skijališta i ocene (akcija, data/kandidati.json), prognoza (akcija, data/vreme.json)
   i stanje staza i žičara tokom dana skijanja (Claude, data/stanje.json). Dnevnik, istorija i lozinka su u journal.js. */

const DOW = ['ned', 'pon', 'uto', 'sre', 'čet', 'pet', 'sub'];
const NEBO = {A: ['☀️', 'sunčano'], B: ['🌤️', 'malo oblaka'], C: ['☁️', 'oblačno'], D: ['🌨️', 'sneg ili magla'], E: ['🌧️', 'kiša']};
const WMO = (c) => (c == null ? '' : c === 0 ? '☀️' : c === 1 ? '🌤️' : c === 2 ? '⛅' : c === 3 ? '☁️' : c === 45 || c === 48 ? '🌫️' : c >= 51 && c <= 57 ? '🌦️' : c >= 61 && c <= 67 ? '🌧️' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? '🌨️' : c >= 80 && c <= 82 ? '🌦️' : c >= 95 ? '⛈️' : '☁️');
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
const ext = (u, text, cls) => (safeUrl(u) ? h('a', {class: cls || null, href: safeUrl(u), target: '_blank', rel: 'noopener'}, text) : null);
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
const areaName = (id) => { const a = areaById(id); return a ? (a.prikaz || a.name) : id; };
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

/* ---------- dani ---------- */
function dates() {
  if (!S.P) return [];
  const t = today(), trip = range(S.P.od, S.P.do);
  const fc = [...new Set(((S.w && S.w.dani) || []).map((x) => x.date))].filter((d) => d >= addDays(t, -1) && d <= S.P.do);
  return [...new Set(fc.concat(trip))].sort();
}
function sel() {
  const ds = dates(); if (!ds.length) return null;
  if (S.sel && ds.includes(S.sel)) return S.sel;
  const t = today(), wd = ds.filter((d) => wRow(areas()[0] && areas()[0].id, d));
  if (ds.includes(t) && t >= S.P.od) return t;
  const firstTrip = ds.find((d) => d >= t && d >= S.P.od);
  if (firstTrip && wd.includes(firstTrip)) return firstTrip;
  return wd.find((d) => d >= t) || firstTrip || ds[0];
}
function select(d) { S.sel = d; renderDays(); renderHero(); renderCards(); renderMatrix(); updateMap(); }

/* ---------- prikaz ---------- */
function renderHeader() {
  const P = S.P;
  $('#trip-kicker').textContent = (P.smestaj && P.smestaj.naziv ? P.smestaj.naziv + ' · ' : '') + (P.profil === 'porodica' ? 'porodica' : 'društvo') + (P.skola ? ' · ski škola' : '');
  $('#trip-title').textContent = P.naziv + ', ' + day(P.od) + '–' + day(P.do).split(' ')[1];
  const parts = [];
  if (S.w && S.w.izdato) parts.push('Prognoza od ' + when(S.w.izdato));
  if (S.st && S.st.azurirano) parts.push('stanje od ' + when(S.st.azurirano));
  if (!parts.length && S.k && S.k.napravljeno) parts.push('Skijališta izračunata ' + when(S.k.napravljeno));
  $('#updated').textContent = parts.join(', ') || '—';
  const rf = refreshFrom(), t = today();
  let line = '';
  if (S.st && S.st.naslov && S.st.za >= addDays(t, -1)) line = S.st.naslov;
  else if (!S.k) line = 'Skijališta se računaju. Proveri ponovo za nekoliko minuta.';
  else if (rf && t < rf) line = 'Prognoza stiže od ' + day(rf) + ', a stanje žičara tokom dana skijanja. Do tada su skijališta poređana po oceni za putovanje.';
  else if (t < S.P.od) { const n = Math.round((Date.parse(S.P.od) - Date.parse(t)) / 864e5); line = 'Do skijanja ' + pl(n, 'dan', 'dana', 'dana') + '. Prognoza je za narednih 7 dana, a stanje snega i žičara stiže tokom skijanja.'; }
  else if (t > S.P.do) line = 'Put je završen.';
  if (isAdmin() && S.dk && !(S.trip.base && S.trip.base.lat != null)) line = (line ? line + ' ' : '') + 'Upiši koordinate smeštaja (Putovanja, Izmeni), da se računa najbliža žičara smeštaju.';
  $('#headline').textContent = line;
  $('#stale').textContent = '';
  const ts = $('#trip-select');
  if (S.trips.length > 1) {
    ts.hidden = false;
    ts.replaceChildren(...S.trips.slice().sort((a, b) => (a.from < b.from ? 1 : -1)).map((x) => { const o = new Option(x.name, x.id); o.selected = x.id === S.trip.id; return o; }));
    ts.onchange = () => { const x = S.trips.find((y) => y.id === ts.value); location.href = x && x.v === 2 ? '?trip=' + encodeURIComponent(x.id) : 'arhiva/' + encodeURIComponent(ts.value) + '/'; };
  }
  document.title = 'Ski plan – ' + P.naziv;
}

function renderDays() {
  const cur = sel(), first = areas()[0];
  let prev = null;
  $('#days').replaceChildren(...dates().flatMap((d) => {
    const gap = prev && d !== addDays(prev, 1); prev = d;
    return (gap ? [h('span', {class: 'chip-gap', 'aria-hidden': 'true'}, '…')] : []).concat([dayChip(d, cur, first)]);
  }));
}
function dayChip(d, cur, first) {
  {
    const w = first ? wRow(first.id, d) : null, p = day(d).split(' '), trip = d >= S.P.od && d <= S.P.do;
    return h('button', {type: 'button', class: 'chip' + (d === cur ? ' on' : '') + (d < today() ? ' past' : '') + (trip ? ' trip' : ''), 'aria-pressed': d === cur ? 'true' : 'false', onclick: () => select(d)},
      h('b', null, rel(d) || p[0]), h('i', null, w ? WMO(w.code) : ''), h('small', null, p[1]));
  }
}

function wxText(w) { return w ? (NEBO[w.nebo] ? NEBO[w.nebo][1] : '') + ', ' + w.tmax + '° / ' + w.tmin + '°, vetar ' + w.vetar + ' km/h' + (num(w.sneg_cm) > 0 ? ', novi sneg ' + w.sneg_cm + ' cm' : '') : ''; }
function actions(a, big) {
  const q = nearestLift(a), m = (a.mape || [])[0];
  return h('div', {class: 'acts'},
    m ? ext(m.url, m.tip === 'pdf' ? '📄 PDF mapa' : '🗺️ Mapa staza', 'btn ghost small') : null,
    q ? ext(mapsUrl(q), '📍 ' + (big ? liftLabel(q) : 'Žičara'), 'btn ghost small') : null,
    q ? ext(routeUrl(q), '🧭 Ruta', 'btn ghost small') : null,
    a.web ? ext(a.web, 'Sajt', 'btn ghost small') : null);
}

function renderHero() {
  const el = $('#hero');
  if (!S.k) { el.replaceChildren(h('p', {class: 'na'}, 'Skijališta se još računaju (akcija traje oko 10 minuta posle upisa puta).')); return; }
  if (!areas().length) { el.replaceChildren(h('p', {class: 'na'}, 'Nijedno skijalište ne ispunjava uslove puta. Povećaj najdužu vožnju ili smanji najmanje km staza.')); return; }
  const d = sel(), list = ranked(d), top = list[0], a = top.a, sc = shown(top);
  const why = [];
  if (top.ds) {
    why.push(wxText(top.ds.w));
    const p = pctOpen(top.ds.st); if (p != null) why.push(p + '% staza otvoreno');
    if (top.ds.closed) why.push('skijalište je zatvoreno');
  } else why.push('ocena za putovanje: ' + a.opis.toLowerCase() + (d ? ', prognoza još ne postoji' : ''));
  const ticket = h('div', {class: 'ticket', role: 'group', 'aria-label': 'Najbolji izbor: ' + a.prikaz + ', ocena ' + sc},
    h('div', {class: 'stub ' + scoreCls(sc)}, h('span', null, top.ds ? 'ocena dana' : 'ocena'), h('b', null, String(sc)), h('small', null, 'od 100')),
    h('div', {class: 'ticket-body'},
      h('div', {class: 't-day'}, (d ? dayLabel(d) : '') + (S.P.skola && d >= S.P.od && d <= S.P.do ? ' · ski škola ' + S.P.skola.replace(/^deca\s*/i, '') : '')),
      h('div', {class: 't-name'}, a.prikaz),
      h('div', {class: 't-why'}, why.filter(Boolean).join(', ')),
      h('div', {class: 't-transfer'}, access(a)),
      actions(a, true)));
  const under = list.length > 1 ? h('div', {class: 'under'}, h('div', null, 'Zatim ', ...list.slice(1, 3).flatMap((x, i) => [i ? ', ' : '', shortName(x.a.prikaz) + ' ', h('span', {class: 'score ' + scoreCls(shown(x))}, String(shown(x)))]))) : null;
  el.replaceChildren(ticket, under || '');
}

/* Prognoza u kartici skijališta: dani u nizu, ikonica, najviša i najniža, sati sunca i novi sneg. Dodir bira dan. */
function fcStrip(a) {
  const t = today(), rows = ((S.w && S.w.dani) || []).filter((x) => x.id === a.id && x.date >= t).sort((x, y) => (x.date < y.date ? -1 : 1));
  if (!rows.length) return null;
  const cur = sel();
  const cells = rows.map((r) => {
    const p = day(r.date).split(' '), sun = Math.min(1, num(r.sunce_h) / 8), sn = num(r.sneg_cm);
    return h('button', {type: 'button', class: 'fc-d' + (r.date === cur ? ' on' : '') + (r.date >= S.P.od && r.date <= S.P.do ? ' trip' : ''), onclick: () => select(r.date), 'aria-label': dayLabel(r.date)},
      h('span', {class: 'fc-day'}, rel(r.date) || p[0]),
      h('span', {class: 'fc-ic'}, WMO(r.code)),
      h('span', {class: 'fc-t'}, h('b', null, r.tmax + '°'), h('i', null, r.tmin + '°')),
      h('span', {class: 'fc-sun', style: '--a:' + (0.12 + 0.6 * sun).toFixed(2)}, (Math.round(num(r.sunce_h)) || 0) + 'h'),
      h('span', {class: 'fc-sn' + (sn >= 10 ? ' hi' : sn > 0 ? ' lo' : '')}, sn > 0 ? sn + ' cm' : '–'),
      num(r.vetar) >= 35 ? h('span', {class: 'fc-w'}, '💨 ' + r.vetar) : null);
  });
  return h('div', {class: 'fc'}, h('div', {class: 'fc-h'}, 'Prognoza', h('small', null, ' na ' + ((S.w.visine || {})[a.id] || '') + ' m')), h('div', {class: 'fc-row'}, ...cells));
}
/* Sneg i žičare iz izveštaja (Claude, tokom dana skijanja). */
function snowBlock(a) {
  const st = stRow(a.id, today());
  if (!st) return h('div', {class: 'snowrep na'}, 'Sneg i žičare: izveštaj stiže tokom dana skijanja.');
  const zo = num(st.zicare_otvoreno), zu = num(st.zicare_ukupno), pct = zu ? Math.round(100 * zo / zu) : null;
  return h('div', {class: 'snowrep'},
    h('div', null, h('b', null, (st.sneg_dole_cm != null ? st.sneg_dole_cm + '–' : '') + (st.sneg_vrh_cm != null ? st.sneg_vrh_cm + ' cm' : '—')), h('small', null, st.izvestaj ? 'izveštaj ' + day(st.izvestaj) : '')),
    zu ? h('div', {class: 'lifts'}, h('b', null, zo + '/' + zu), ' žičara', h('span', {class: 'lbar', role: 'img', 'aria-label': pct + '% žičara radi'}, h('i', {style: 'width:' + pct + '%'}))) : null,
    pctOpen(st) != null ? h('div', {class: 'small na'}, st.km_otvoreno + ' od ' + st.km_ukupno + ' km staza') : null);
}
function renderCards() {
  const d = sel(), list = ranked(d);
  $('#cards-day').textContent = d ? dayLabel(d) : '—';
  if (!S.k) { $('#cards').replaceChildren(h('p', {class: 'na'}, 'Skijališta se računaju.')); return; }
  const skied = new Set(((S.ist && S.ist.days) || []).map((x) => String(x.resort || '').toLowerCase()));
  $('#cards').replaceChildren(...list.map((v, i) => {
    const a = v.a, sc = shown(v), ds = v.ds, st = ds ? ds.st : stRow(a.id, today());
    const novo = S.ist && ![...skied].some((r) => r && (r.includes(shortName(a.name).toLowerCase()) || shortName(a.name).toLowerCase().includes(r)));
    const head = h('div', {class: 'area-top'}, h('span', {class: 'rank'}, String(i + 1)),
      h('div', {class: 'area-name'}, a.prikaz, h('div', {class: 'tags'}, h('span', {class: 'tag'}, 'za putovanje ' + a.ocena_putovanja + ', ' + a.opis.toLowerCase()), novo ? h('span', {class: 'tag new'}, 'Novo') : null, a.glavno ? h('span', {class: 'tag plan'}, 'tvoje skijalište') : null)),
      h('span', {class: 'score ' + scoreCls(sc)}, String(sc)));
    const parts = [head, h('div', {class: 'transfer'}, access(a))];
    parts.push(h('div', {class: 'elev'}, nf(a.vmin) + '–' + nf(a.vmax) + ' m · ' + Math.round(a.km) + ' km staza · vertikala ' + nf(a.vmax - a.vmin) + ' m' + (a.spust ? ' · spust ' + a.spust + ' m' : '')));
    parts.push(fcStrip(a) || (refreshFrom() && today() < refreshFrom() ? h('div', {class: 'na small'}, 'Prognoza stiže od ' + day(refreshFrom()) + '.') : null));
    parts.push(snowBlock(a));
    parts.push(actions(a, false));
    return h('article', {class: 'card area ' + scoreCls(sc), id: 'skijaliste-' + a.id}, ...parts);
  }));
}

function renderFormula() {
  const K = S.kr; if (!K) return;
  const prof = S.P.profil === 'porodica' ? 'porodica' : 'drustvo';
  const crit = K.staticki.concat(K.putovanje.filter((k) => k.id !== 'nove')).map((k) => k.naziv.split(' (')[0] + ' ' + k[prof] + '%').join(', ');
  $('#formula').replaceChildren(
    h('p', {class: 'small'}, 'Ocena za putovanje (' + (prof === 'porodica' ? 'porodica' : 'društvo') + '): ' + crit + '. Kriterijum bez podatka se ne računa.'),
    h('p', {class: 'small'}, 'Uslovi dana: ' + K.dan.map((k) => k.naziv.split(' (')[0].toLowerCase() + ' ' + k.w + '%').join(', ') + '. ' + K.ocena_dana.opis),
    h('p', {class: 'small na'}, 'Prikazuje se najviše ' + ((S.k && S.k.max) || 5) + ' najbolje ocenjenih skijališta do ' + S.P.voznja_max_min + ' min vožnje i sa bar ' + S.P.min_km + ' km staza. Sva imaju mapu staza.'));
}

function renderMatrix() {
  const el = $('#matrix'), ds = [...new Set(((S.w && S.w.dani) || []).map((x) => x.date))].filter((d) => d >= addDays(today(), -1)).sort(), cur = sel();
  if (!ds.length) { el.style.gridTemplateColumns = '1fr'; el.replaceChildren(h('p', {class: 'na', style: 'padding:8px'}, 'Prognoza stiže od ' + (refreshFrom() ? day(refreshFrom()) : '7 dana pre puta') + '.')); return; }
  el.style.gridTemplateColumns = 'minmax(96px,128px) repeat(' + ds.length + ', minmax(52px,1fr))';
  const kids = [h('div', {class: 'mname'})];
  ds.forEach((d) => { const p = day(d).split(' '); kids.push(h('button', {type: 'button', class: 'mh' + (d === cur ? ' on' : '') + (d < today() ? ' past' : ''), onclick: () => select(d)}, h('b', null, rel(d) || p[0]), h('span', null, p[1]))); });
  areas().forEach((a) => {
    kids.push(h('div', {class: 'mname'}, shortName(a.prikaz)));
    ds.forEach((d) => {
      const r = wRow(a.id, d), cls = (d < today() ? ' past' : '') + (d === cur ? ' on' : '');
      if (!r) { kids.push(h('div', {class: 'mc' + cls}, h('span', {class: 'na'}, '–'))); return; }
      kids.push(h('div', {class: 'mc ' + ({A: 'sun', B: 'partly', C: 'cloud', D: 'snow', E: 'cloud'}[r.nebo] || '') + cls}, h('i', null, NEBO[r.nebo] ? NEBO[r.nebo][0] : ''), h('b', null, r.tmax + '°'), num(r.sneg_cm) > 0 && h('small', null, '+' + r.sneg_cm + ' cm')));
    });
  });
  el.replaceChildren(...kids);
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
    const pop = '<b>' + esc(a.prikaz) + '</b>, ocena ' + sc + '<br>' + esc(access(a)) + '<br><a href="' + esc(routeUrl(q)) + '" target="_blank" rel="noopener">🧭 Ruta</a> &nbsp; ' +
      ((a.mape || [])[0] ? '<a href="' + esc(a.mape[0].url) + '" target="_blank" rel="noopener">📄 Mapa</a> &nbsp; ' : '') + '<a href="#skijaliste-' + esc(a.id) + '">Kartica</a>';
    L.marker([q.lat, q.lon], {icon: L.divIcon({className: 'pin-wrap', html: html, iconSize: [0, 0], iconAnchor: [0, 0]}), zIndexOffset: i < 3 ? 500 : 0}).bindPopup(pop).addTo(S.layer);
  });
}

/* ---------- katalog skijališta (OpenSkiMap), učitava se tek kad zatreba ---------- */
let CAT = null;
const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function loadCatalog() {
  if (!CAT) CAT = getJSON('katalog/skijalista-evropa.json').then((j) => j.areas.map((r) => { const o = Object.fromEntries(j.fields.map((f, i) => [f, r[i]])); o.q = norm(o.name + ' ' + (o.locality || '')); return o; })).catch(() => { CAT = null; return []; });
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

/* ---------- putovanja ---------- */
function renderTrips() {
  const t = today(), admin = isAdmin();
  $('#trip-new').hidden = !admin;
  const list = S.trips.slice().sort((a, b) => (a.from < b.from ? 1 : -1));
  $('#trips').replaceChildren(...list.map((x) => {
    const st = x.to < t ? 'prošlo' : x.from <= t ? 'u toku' : 'predstoji';
    const href = x.v === 2 ? '?trip=' + encodeURIComponent(x.id) : 'arhiva/' + encodeURIComponent(x.id) + '/';
    const cur = S.trip && x.id === S.trip.id;
    return h('li', {class: cur ? 'on' : null},
      h('div', null, cur ? h('b', null, x.name) : h('a', {href: href}, x.name), h('small', null, ' ' + (x.region || '') + ', ' + day(x.from) + '–' + day(x.to))),
      h('span', {class: 'pill' + (st === 'u toku' ? ' ok' : st === 'predstoji' ? ' warn' : '')}, x.v === 2 ? st : 'arhiva'),
      admin && cur && x.v === 2 ? h('button', {type: 'button', class: 'btn ghost small', onclick: () => openTrip(true)}, 'Izmeni') : null);
  }));
}
const slug = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'dj').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnopqrstuvwxyz23456789'[b % 33]).join('');
let tripEdit = false;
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
  set('#t-skola', P && P.skola); set('#t-voznja', (P && P.voznja_max_min) || 90); set('#t-km', (P && P.min_km) || 30); set('#t-broj', (P && P.max_skijalista) || 5);
  (P && P.profil === 'drustvo' ? $('#t-p-dru') : $('#t-p-por')).checked = true;
  openDlg('#trip-dialog');
}
async function saveTrip() {
  if (!S.dk) throw new Error('aplikacija mora biti zaključana lozinkom i otključana na ovom uređaju');
  const v = (id) => $(id).value.trim(), ll = parseLatLon(v('#t-sm-ll'));
  const f = {naziv: v('#t-naziv'), mesto: v('#t-mesto'), od: v('#t-od'), do: v('#t-do'), dolazak: v('#t-dolazak') || v('#t-od'), odlazak: v('#t-odlazak') || v('#t-do')};
  if (!f.naziv || !f.mesto) throw new Error('upiši naziv i mesto');
  if (!ll) throw new Error('koordinate smeštaja nisu prepoznate, upiši ih kao 46.5321, 10.1287');
  if (!f.od || !f.do || f.do < f.od) throw new Error('proveri dane skijanja');
  if (f.dolazak > f.od || f.odlazak < f.do) throw new Error('dolazak mora biti pre prvog, a odlazak posle poslednjeg dana skijanja');
  const id = tripEdit ? S.trip.id : f.od.slice(0, 7) + '-' + slug(f.mesto), base = 'trips/' + id + '/', prev = tripEdit ? S.P : null;
  const voznja = Math.max(15, Math.min(180, num(v('#t-voznja')) || 90));
  const P = {verzija: 2, naziv: f.naziv, smestaj: {naziv: f.mesto, lat: Math.round(ll.lat * 100) / 100, lon: Math.round(ll.lon * 100) / 100},
    dolazak: f.dolazak, odlazak: f.odlazak, od: f.od, do: f.do, profil: $('#t-p-dru').checked ? 'drustvo' : 'porodica', skola: v('#t-skola') || undefined,
    voznja_max_min: voznja, min_km: Math.max(5, num(v('#t-km')) || 30), krug_km: Math.max(100, Math.round(voznja * 1.45)), max_skijalista: Math.max(1, Math.min(8, num(v('#t-broj')) || 5)),
    ntfy: (prev && prev.ntfy) || 'ski-' + slug(f.mesto).slice(0, 20) + '-' + rnd(6)};
  if (v('#t-sk-id')) P.skijaliste = {id: v('#t-sk-id'), naziv: f.mesto};
  const bp = {name: v('#t-sm-naziv') || 'Smeštaj', lat: ll.lat, lon: ll.lon}; if (v('#t-sm-adresa')) bp.address = v('#t-sm-adresa');
  await ghPut(base + 'data/private.enc.json', JSON.stringify(await SkiCrypto.seal({base: bp}, S.dk)) + '\n', 'Smeštaj za ' + f.naziv + ' (šifrovano)');
  const cur = await ghGet('trips/index.json'), idx = (cur.text ? JSON.parse(cur.text) : []).filter((x) => x.id !== id);
  idx.push({id: id, name: f.naziv, region: f.mesto, from: f.od, to: f.do, v: 2});
  const t = today(), act = idx.filter((x) => x.v === 2 && x.to >= t).sort((a, b) => (a.from < b.from ? -1 : 1))[0] || idx.filter((x) => x.v === 2).sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  idx.forEach((x) => { x.active = !!(act && x.id === act.id); });
  idx.sort((a, b) => (a.from < b.from ? -1 : 1));
  await ghPut('trips/index.json', JSON.stringify(idx, null, 1) + '\n', 'Putovanja: ' + f.naziv);
  await ghPut(base + 'putovanje.json', JSON.stringify(P, null, 1) + '\n', 'Putovanje: ' + f.naziv);
  return id;
}
function wireTrip() {
  wirePicker();
  $('#trip-new').addEventListener('click', () => openTrip(false));
  $('#trip-cancel').addEventListener('click', () => closeDlg('#trip-dialog'));
  $('#trip-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#trip-save'); btn.disabled = true; btn.textContent = 'Čuvam…';
    try { const id = await saveTrip(); closeDlg('#trip-dialog'); toast('Put je sačuvan. Skijališta stižu za oko 10 minuta.'); setTimeout(() => { location.href = '?trip=' + encodeURIComponent(id); }, 1800); }
    catch (x) { toast('Nije sačuvano: ' + (x.message || x)); }
    finally { btn.disabled = false; btn.textContent = 'Sačuvaj put'; }
  });
}

/* ---------- ostalo ---------- */
function renderSources() {
  const L = [['Skijališta, staze i žičare', 'OpenSkiMap.org, © OpenStreetMap contributors (ODbL)', 'https://openskimap.org/'],
    ['Vožnja', 'OSRM, putevi iz OpenStreetMap-a', 'https://project-osrm.org/'],
    ['Prognoza', 'Open-Meteo (CC BY 4.0)', 'https://open-meteo.com/'],
    ['Mape staza', 'skimap.org', 'https://skimap.org/'],
    ['Stanje staza i žičara', 'izveštaji skijališta (Claude, tokom dana skijanja)', (S.st && S.st.izvor) || 'https://www.skiresort.info/'],
    ['Mapa', 'OpenTopoMap i OpenSnowMap', 'https://opentopomap.org/']];
  $('#sources').replaceChildren(...L.map(([w, l, u]) => h('li', null, h('b', null, w + ': '), ext(u, l) || l)));
}
function renderNotify() {
  const t = S.P && S.P.ntfy;
  $('#obavestenja').hidden = !t; if (!t) return;
  $('#ntfy-topic').textContent = t;
  $('#ntfy-copy').onclick = async () => { try { await navigator.clipboard.writeText(t); toast('Tema je kopirana.'); } catch (e) { toast('Kopiraj temu ručno.'); } };
}
function renderProfile() { /* istorija se promenila: oznaka Novo na karticama */ if (S.k) renderCards(); }
function renderAll() { renderHeader(); renderDays(); renderHero(); renderCards(); renderFormula(); renderMatrix(); renderTrips(); renderSources(); renderNotify(); renderJournal(); }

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
  $('#admin-state').textContent = on ? 'Ovaj uređaj je organizator: upisuješ puteve, dnevnik, istoriju i lozinku.' : 'Puteve, dnevnik i lozinku menja samo organizator.';
  $('#admin-open').hidden = on; $('#admin-out').hidden = !on;
  if (S.trip) { renderJournal(); renderTrips(); }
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
  [S.k, S.w, S.st] = await Promise.all([g('kandidati'), g('vreme'), g('stanje')]);
  S.checked = Date.now();
}
async function refresh(manual) {
  const btn = $('#refresh');
  if (S.busy) return; S.busy = true; btn.disabled = true; btn.classList.add('spin');
  try {
    const sig = () => JSON.stringify([S.k && S.k.napravljeno, S.w && S.w.izdato, S.st && S.st.azurirano]);
    const before = sig(); await loadData();
    if (sig() !== before) { renderAll(); mapHome(); updateMap(); toast('Stigli su novi podaci.'); } else if (manual) toast('Već imaš najnovije podatke.');
  } catch (e) { if (manual) toast('Nema veze sa serverom.'); }
  finally { S.busy = false; btn.disabled = false; btn.classList.remove('spin'); }
}
async function load() {
  try {
    S.trips = await getJSON('trips/index.json');
    const want = new URLSearchParams(location.search).get('trip'), t0 = today();
    const v2 = S.trips.filter((x) => x.v === 2);
    const t = v2.find((x) => x.id === want) || v2.filter((x) => x.to >= t0).sort((a, b) => (a.from < b.from ? -1 : 1))[0] || v2.sort((a, b) => (a.from < b.from ? 1 : -1))[0];
    if (!t) { location.href = 'arhiva/' + S.trips[S.trips.length - 1].id + '/'; return; }
    if (want && !v2.find((x) => x.id === want) && S.trips.find((x) => x.id === want)) { location.href = 'arhiva/' + encodeURIComponent(want) + '/'; return; }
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
  wireJournal(); wireTrip(); wireAdmin(); renderAll(); renderAdmin(); initMap(); tabs();
  if (typeof autoRepair === 'function') autoRepair().then(() => (typeof autoRenovo === 'function' ? autoRenovo() : null));
  $('#refresh').hidden = false;
  $('#refresh').addEventListener('click', () => refresh(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - (S.checked || 0) > 6e5) refresh(false); });
}

if (typeof window !== 'undefined' && !window.__SKI_TEST__) load();
