'use strict';
/* Ski – dnevni izveštaj. Podatke (trips/<id>/data/*.json) svaki dan osvežava Claude. */

const DOW = ['ned', 'pon', 'uto', 'sre', 'čet', 'pet', 'sub'];
const ICON = {sun: '☀️', partly: '⛅', cloud: '☁️', snow: '🌨️'};
const MODE = {'pešice': '🚶', 'na skijama': '⛷️', 'autom': '🚗'};
const S = {trips: [], trip: null, base: '', d: {}, scores: new Map(), sel: null, open: new Set(), map: null, layer: null};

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
const link = (u, text) => (safeUrl(u) ? h('a', {href: safeUrl(u), target: '_blank', rel: 'noopener'}, text) : h('span', null, text));
const num = (x) => Number(x) || 0;

function day(d) { const t = new Date(d + 'T12:00:00Z'); return DOW[t.getUTCDay()] + ' ' + t.getUTCDate() + '.' + (t.getUTCMonth() + 1) + '.'; }
function addDays(d, n) { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
const brief = () => (S.d.brief && S.d.brief[0]) || null;
function rel(d) { const b = brief(); if (!b) return null; if (d === b.today) return 'Danas'; if (d === b.tomorrow) return 'Sutra'; if (d === addDays(b.today, -1)) return 'Juče'; return null; }
const dayLabel = (d) => { const r = rel(d); return (r ? r + ', ' : '') + day(d); };
const isPast = (d) => { const b = brief(); return !!(b && d < b.today); };
const tripDay = (d) => !!(S.trip && d >= S.trip.dates.from && d <= S.trip.dates.to);
const planFor = (d) => ((S.trip && S.trip.plan) || []).find((p) => p.date === d) || null;
const scoreCls = (s) => (s == null ? 'na' : s >= 70 ? 'hi' : s >= 50 ? 'mid' : 'lo');
const scoreColor = (s) => (s >= 70 ? 'var(--ok)' : s >= 50 ? 'var(--warn)' : 'var(--bad)');
const shortName = (n) => String(n).split(' (')[0].split(' / ')[0];

function dates() {
  const b = brief();
  const fut = [...new Set(S.d.forecast.map((r) => r.date))].sort().filter((d) => !b || d >= b.today);
  const past = b ? [...new Set(S.d.history.map((r) => r.date))].sort().filter((d) => d < b.today && d >= addDays(b.today, -3)) : [];
  return past.concat(fut);
}
function sel() {
  const ds = dates(); if (!ds.length) return null;
  if (S.sel && ds.includes(S.sel)) return S.sel;
  const b = brief(); if (b && ds.includes(b.tomorrow)) return b.tomorrow;
  return ds[ds.length - 1];
}

/* Ocena 0–100 prilagođena ekipi; težine su u trip.json (scoring). */
function computeScores() {
  const W = S.trip.scoring;
  const byId = new Map(S.d.areas.map((a) => [a.id, a]));
  const firstFuture = S.d.forecast.map((f) => f.date).sort()[0] || '9999-12-31';
  const past = S.d.history.filter((x) => x.date < firstFuture);
  const items = S.d.forecast.map((f) => [f, byId.get(f.id)]).concat(past.map((x) => [x, x]));
  const out = new Map();
  for (const [w, s] of items) {
    const a = byId.get(w.id); if (!a || !s) continue;
    const terrain = 0.5 * num(s.pct_open) + 0.5 * Math.min(100, num(s.km_open));
    const weather = W.weather_points[w.icon] != null ? W.weather_points[w.icon] : 55;
    const wind = num(w.wind_kmh);
    const windPen = (W.wind_penalty.find((p) => wind >= p.min_kmh) || {points: 0}).points;
    const drivePen = a.on_skis ? 0 : Math.min(W.drive_penalty_max, Math.round(num(a.transfer_min) / W.drive_minutes_per_point));
    const nov = a.new_for_team ? W.new_area_bonus : 0;
    const score = Math.max(0, Math.min(100, Math.round(W.terrain_weight * terrain + W.weather_weight * weather + nov - windPen - drivePen)));
    out.set(w.id + '|' + w.date, {score, terrain: Math.round(terrain), weather, nov, windPen, drivePen});
  }
  return out;
}

function view(d) {
  const past = isPast(d);
  return S.d.areas.map((a) => {
    const hrow = S.d.history.find((r) => r.id === a.id && r.date === d) || null;
    return {
      a, past,
      st: past ? hrow : a,
      f: past ? hrow : (S.d.forecast.find((r) => r.id === a.id && r.date === d) || null),
      sc: S.scores.get(a.id + '|' + d) || null
    };
  }).sort((x, y) => (y.sc ? y.sc.score : -1) - (x.sc ? x.sc.score : -1));
}

function transferText(a) {
  const t = num(a.transfer_min);
  if (a.transfer_mode === 'pešice') return 'pešice ' + t + ' min';
  if (a.transfer_mode === 'na skijama') return 'na skijama ~' + t + ' min';
  return 'autom ~' + t + ' min' + (a.transfer_km ? ', ' + a.transfer_km + ' km' : '');
}
function routeUrl(a) {
  const b = S.trip.base;
  const mode = a.transfer_mode === 'pešice' ? 'walking' : 'driving';
  return 'https://www.google.com/maps/dir/?api=1&origin=' + b.lat + ',' + b.lon + '&destination=' + a.lift_lat + ',' + a.lift_lon + '&travelmode=' + mode;
}

/* ---------- render ---------- */
function renderHeader() {
  const t = S.trip, b = brief();
  $('#trip-kicker').textContent = t.region + ', smeštaj ' + t.base.name;
  $('#trip-title').textContent = t.name + ', ' + day(t.dates.from) + '–' + day(t.dates.to).split(' ')[1];
  if (b) {
    const u = new Date(b.updated_at);
    $('#updated').textContent = 'Ažurirano ' + (isNaN(u) ? b.updated_at : day(String(b.updated_at).slice(0, 10)) + ' u ' + u.toLocaleTimeString('sr-Latn-RS', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Belgrade'}));
    const hrs = (Date.now() - u.getTime()) / 36e5;
    const st = $('#stale');
    st.className = hrs > 30 ? 'warn' : '';
    st.textContent = hrs > 30 ? '· ⚠ podaci nisu osveženi ' + Math.round(hrs) + ' h' : '· sledeće oko 14h';
    $('#headline').textContent = b.headline || '';
  }
  const ts = $('#trip-select');
  if (S.trips.length > 1) {
    ts.hidden = false;
    ts.replaceChildren(...S.trips.map((x) => { const o = new Option(x.name, x.id); o.selected = x.id === t.id; return o; }));
    ts.onchange = () => { location.search = '?trip=' + encodeURIComponent(ts.value); };
  }
  document.title = 'Ski – ' + t.name;
}

function renderDays() {
  const cur = sel();
  $('#days').replaceChildren(...dates().map((d) => {
    const past = isPast(d);
    const r = (past ? S.d.history : S.d.forecast).find((x) => x.id === S.d.areas[0].id && x.date === d);
    const p = day(d).split(' ');
    return h('button', {type: 'button', class: 'chip' + (d === cur ? ' on' : '') + (past ? ' past' : '') + (tripDay(d) ? ' trip' : ''), 'aria-pressed': d === cur ? 'true' : 'false', onclick: () => select(d)},
      h('b', null, rel(d) || p[0]), h('i', null, r ? ICON[r.icon] || '' : ''), h('small', null, p[1]));
  }));
}

function renderHero() {
  const d = sel(), all = view(d), list = all.filter((x) => x.sc), el = $('#hero');
  if (!list.length) { el.replaceChildren(h('p', {class: 'na'}, 'Za ' + dayLabel(d) + ' još nema prognoze.')); return; }
  const top = list[0], a = top.a, sc = top.sc.score;
  const why = [];
  if (top.st) why.push(top.st.km_open + ' km otvoreno (' + top.st.pct_open + '%)');
  if (top.f) why.push((ICON[top.f.icon] || '') + ' ' + top.f.sky, top.f.tmax + '° / ' + top.f.tmin + '°', 'vetar ' + top.f.wind_kmh + ' km/h');
  const ticket = h('div', {class: 'ticket', role: 'group', 'aria-label': 'Najbolji izbor: ' + a.area + ', ocena ' + sc},
    h('div', {class: 'stub ' + scoreCls(sc)}, h('span', null, 'ocena'), h('b', null, String(sc)), h('small', null, 'od 100')),
    h('div', {class: 'ticket-body'},
      h('div', {class: 't-day'}, 'Najbolje za ekipu, ' + dayLabel(d)),
      h('div', {class: 't-name'}, a.area),
      h('div', {class: 't-why'}, why.join(', ')),
      h('div', {class: 't-transfer'}, (MODE[a.transfer_mode] || '') + ' ' + a.lift + ', ' + transferText(a) + (a.depart ? ', polazak oko ' + a.depart : ''))));
  const under = h('div', {class: 'under'});
  const p = planFor(d);
  if (p) {
    const line = h('div', null, h('span', {class: 'planmark', 'aria-hidden': 'true'}), 'Po planu: ', h('b', null, p.txt), ' ');
    p.ids.forEach((id, i) => { const v = all.find((x) => x.a.id === id); if (i) line.append(' i '); if (v && v.sc) line.append(h('span', {class: 'score ' + scoreCls(v.sc.score)}, String(v.sc.score))); });
    under.append(line);
  }
  if (list.length > 1) {
    const run = h('div', null, 'Zatim ');
    list.slice(1, 3).forEach((x, i) => { if (i) run.append(', '); run.append(x.a.area + ' ', h('span', {class: 'score ' + scoreCls(x.sc.score)}, String(x.sc.score))); });
    under.append(run);
  }
  el.replaceChildren(ticket, under);
}

function renderCards() {
  const d = sel(), b = brief(), p = planFor(d);
  $('#cards-day').textContent = dayLabel(d);
  $('#cards').replaceChildren(...view(d).map((v, i) => {
    const a = v.a, st = v.st, f = v.f, inPlan = !!(p && p.ids.includes(a.id));
    const tags = h('div', {class: 'tags'}, inPlan && h('span', {class: 'tag plan'}, '📌 po planu'), a.new_for_team && h('span', {class: 'tag new'}, 'novo za ekipu'), h('span', {class: 'tag'}, (MODE[a.transfer_mode] || '') + ' ' + a.transfer_mode));
    const head = h('div', {class: 'area-top'}, h('span', {class: 'rank'}, String(i + 1)), h('div', {class: 'area-name'}, a.area, tags),
      v.sc ? h('span', {class: 'score ' + scoreCls(v.sc.score)}, String(v.sc.score)) : h('span', {class: 'score'}, '—'));
    const tr = h('div', {class: 'transfer'}, (MODE[a.transfer_mode] || '') + ' Prva žičara: ' + a.lift + ' · ' + transferText(a) + (a.depart ? ' · polazak ~' + a.depart + ' za ' + a.first_lift : ''), h('small', null, a.transfer_note || ''));
    const parts = [head, tr];
    if (st) {
      const lab = v.past ? 'stanje tog dana u 14h' : (b && d === b.today ? 'stanje danas' : 'iz izveštaja ' + day(a.report_date) + ' (ne prognozira se)');
      parts.push(h('div', {class: 'bar', role: 'img', 'aria-label': st.pct_open + '% staza otvoreno'}, h('div', {style: 'width:' + Math.max(0, Math.min(100, num(st.pct_open))) + '%'})),
        h('div', {class: 'barl'}, st.pct_open + '% otvoreno · ' + st.km_open + ' od ' + st.km_total + ' km · ' + lab));
    } else parts.push(h('div', {class: 'na'}, 'Za ovaj dan nema zabeleženog stanja staza.'));
    parts.push(f ? h('div', {class: 'wx'}, h('i', null, ICON[f.icon] || ''), h('div', null, f.sky, h('small', null, f.tmax + '° / ' + f.tmin + '° · vetar ' + f.wind_kmh + ' km/h · na ' + a.fc_elev_m + ' m'))) : h('div', {class: 'wx'}, h('span', {class: 'na'}, 'Za ovaj dan još nema prognoze.')));
    const stat = (l, val) => h('div', null, h('small', null, l), h('strong', null, val));
    parts.push(h('div', {class: 'stats'}, stat('Žičare', st ? st.lifts_open + '/' + st.lifts_total : '—'), stat('Sneg gore', st ? st.snow_top_cm + ' cm' : '—'), stat('Sneg dole', st ? st.snow_base_cm + ' cm' : '—'), stat('Novi sneg', f ? f.snow_cm + ' cm' : '—')));
    const mine = S.d.sectors.filter((s) => s.id === a.id);
    const det = h('details', {class: 'sec-det'}, h('summary', null, 'Delovi skijališta (' + mine.length + ')'));
    det.open = S.open.has(a.id);
    det.addEventListener('toggle', () => { if (det.open) S.open.add(a.id); else S.open.delete(a.id); });
    mine.forEach((s) => {
      const pill = (s.open != null && s.total != null) ? h('span', {class: 'pill ' + (s.status === 'otvoreno' ? 'ok' : s.status === 'zatvoreno' ? 'bad' : 'warn')}, s.open + '/' + s.total + ' staza') : h('span', {class: 'pill'}, link(s.src, 'status ↗'));
      det.append(h('div', {class: 'srow'}, h('div', {class: 'shead'}, h('b', null, s.sector), pill), h('div', null, s.highlights), h('div', {class: 'sfit'}, '👉 ' + s.fit)));
    });
    const links = h('div', {class: 'links'}, link(routeUrl(a), '🧭 Ruta u Google Maps'), link(a.src_forecast, 'Prognoza ↗'), mine[0] && link(mine[0].src, 'Staze i žičare ↗'));
    if (mine.length) det.append(links);
    parts.push(mine.length ? det : links);
    return h('article', {class: 'card area ' + scoreCls(v.sc ? v.sc.score : null) + (inPlan ? ' plan' : ''), id: 'skijaliste-' + a.id}, ...parts);
  }));
}

function parsePath(s) { return String(s || '').split(';').map((q) => q.split(',').map(Number)).filter((q) => q.length === 2 && !isNaN(q[0]) && !isNaN(q[1])); }

function initMap() {
  const el = $('#map');
  if (!window.L) { el.replaceChildren(h('p', {class: 'err', style: 'padding:16px'}, 'Mapa se nije učitala (proveri internet).')); return; }
  const m = L.map(el, {scrollWheelZoom: false});
  const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {maxZoom: 17, subdomains: 'abc', attribution: 'Mapa: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM | stil © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'});
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'});
  const pistes = L.tileLayer('https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', {maxZoom: 18, attribution: 'Staze © <a href="https://www.opensnowmap.org">OpenSnowMap</a> (CC-BY-SA)'});
  topo.addTo(m); pistes.addTo(m);
  L.control.layers({'Reljef': topo, 'OpenStreetMap': osm}, {'Ski staze': pistes}).addTo(m);
  const ski = S.d.geo.find((g) => g.kind === 'ski');
  if (ski) { const pts = parsePath(ski.path); if (pts.length) L.polyline(pts.concat([pts[0]]), {color: '#14935a', weight: 4, opacity: 0.75, dashArray: '8 6'}).addTo(m).bindTooltip('Sellaronda (približno)'); }
  const b = S.trip.base;
  L.marker([b.lat, b.lon], {icon: L.divIcon({className: 'pin-home', html: '🏠', iconSize: [28, 28], iconAnchor: [34, 30]}), zIndexOffset: 1000}).addTo(m).bindPopup('<b>' + esc(b.name) + '</b><br>' + esc(b.address));
  S.map = m; S.layer = L.layerGroup().addTo(m);
  const zoomCls = () => el.classList.toggle('z-near', m.getZoom() >= 10);
  m.on('zoomend', zoomCls);
  m.fitBounds(S.d.areas.map((a) => [num(a.lift_lat), num(a.lift_lon)]).concat([[b.lat, b.lon]]), {padding: [30, 30]});
  zoomCls();
  updateMap();
}

function updateMap() {
  if (!S.map) return;
  S.layer.clearLayers();
  const d = sel(), ranked = view(d), V = new Map(ranked.map((v) => [v.a.id, v])), p = planFor(d);
  const major = new Set(ranked.filter((v) => v.sc).slice(0, 3).map((v) => v.a.id).concat(p ? p.ids : []));
  for (const a of S.d.areas) {
    const v = V.get(a.id), sc = v && v.sc ? v.sc.score : null, hot = !!(p && p.ids.includes(a.id));
    const html = '<div class="pin ' + scoreCls(sc) + (hot ? ' plan' : '') + (a.lab === 'l' ? ' l' : a.lab === 't' ? ' t' : '') + '"><span class="dot">' + (sc != null ? sc : '') + '</span><span class="lbl' + (major.has(a.id) ? '' : ' minor') + '">' + esc(shortName(a.area)) + '</span></div>';
    let pop = '<b>' + esc(a.area) + '</b>' + (sc != null ? ', ocena ' + sc : '') + '<br>' + esc((MODE[a.transfer_mode] || '') + ' ' + a.lift + ', ' + transferText(a));
    if (a.depart) pop += '<br>Polazak oko ' + esc(a.depart) + ' za prvu žičaru u ' + esc(a.first_lift);
    if (v && v.st) pop += '<br>' + esc(v.st.km_open) + ' od ' + esc(v.st.km_total) + ' km otvoreno';
    if (v && v.f) pop += '<br>' + (ICON[v.f.icon] || '') + ' ' + esc(v.f.sky) + ', ' + esc(v.f.tmax) + '°';
    pop += '<br><a href="' + esc(routeUrl(a)) + '" target="_blank" rel="noopener">🧭 Ruta u Google Maps</a> &nbsp; <a href="#skijaliste-' + esc(a.id) + '">Kartica</a>';
    L.marker([num(a.lift_lat), num(a.lift_lon)], {icon: L.divIcon({className: 'pin-wrap', html: html, iconSize: [0, 0], iconAnchor: [0, 0]}), zIndexOffset: major.has(a.id) ? 500 : 0}).bindPopup(pop).addTo(S.layer);
  }
}

function renderMatrix() {
  const ds = dates(), cur = sel(), el = $('#matrix');
  el.style.gridTemplateColumns = 'minmax(86px,112px) repeat(' + ds.length + ', minmax(52px,1fr))';
  const kids = [h('div', {class: 'mname'})];
  ds.forEach((d) => { const p = day(d).split(' '); kids.push(h('button', {type: 'button', class: 'mh' + (d === cur ? ' on' : '') + (isPast(d) ? ' past' : ''), onclick: () => select(d)}, h('b', null, rel(d) || p[0]), h('span', null, p[1]))); });
  S.d.areas.forEach((a) => {
    kids.push(h('div', {class: 'mname'}, a.area));
    ds.forEach((d) => {
      const past = isPast(d), r = (past ? S.d.history : S.d.forecast).find((x) => x.id === a.id && x.date === d);
      if (!r || r.icon == null) { kids.push(h('div', {class: 'mc' + (past ? ' past' : '') + (d === cur ? ' on' : '')}, h('span', {class: 'na'}, '–'))); return; }
      kids.push(h('div', {class: 'mc ' + r.icon + (past ? ' past' : '') + (d === cur ? ' on' : '')}, h('i', null, ICON[r.icon] || ''), h('b', null, r.tmax + '°'), num(r.snow_cm) > 0 && h('small', null, '+' + r.snow_cm + ' cm')));
    });
  });
  el.replaceChildren(...kids);
}

function renderTrend() {
  const b = brief(), el = $('#trend');
  if (!b) { el.replaceChildren(h('p', {class: 'na'}, 'Nema podataka.')); return; }
  const days = [addDays(b.today, -3), addDays(b.today, -2), addDays(b.today, -1), b.today];
  el.replaceChildren(...S.d.areas.map((a) => {
    const pts = S.d.history.filter((r) => r.id === a.id && days.includes(r.date)).sort((x, y) => (x.date < y.date ? -1 : 1));
    const w = 100, hgt = 28, X = (d) => 6 + days.indexOf(d) * (w - 12) / 3, Y = (p) => hgt - 4 - (Math.max(0, Math.min(100, num(p))) / 100) * (hgt - 8);
    const spark = h('div', {role: 'img', 'aria-label': a.area + ': otvorene staze po danima'});
    spark.innerHTML = '<svg width="' + w + '" height="' + hgt + '" viewBox="0 0 ' + w + ' ' + hgt + '"><line x1="6" x2="' + (w - 6) + '" y1="' + (hgt - 4) + '" y2="' + (hgt - 4) + '" style="stroke:var(--line)"/>' +
      (pts.length > 1 ? '<polyline fill="none" stroke-width="2" style="stroke:var(--accent)" points="' + pts.map((r) => X(r.date) + ',' + Y(r.pct_open)).join(' ') + '"/>' : '') +
      pts.map((r) => '<circle r="2.6" cx="' + X(r.date) + '" cy="' + Y(r.pct_open) + '" style="fill:var(--accent)"/>').join('') + '</svg>';
    let txt;
    if (pts.length) {
      const first = pts[0], last = pts[pts.length - 1], ch = num(last.pct_open) - num(first.pct_open), snow = pts.reduce((s, r) => s + num(r.snow_cm), 0);
      txt = h('div', null, h('strong', null, last.pct_open + '%'), pts.length > 1 ? ' (' + (ch > 0 ? '+' : '') + ch + ' od ' + day(first.date) + ')' : ' · beleži se od ' + day(first.date), ' · sneg ' + snow + ' cm');
    } else txt = h('div', {class: 'na'}, 'još nema zapisa');
    return h('div', {class: 'trow'}, h('div', null, a.area), spark, txt);
  }));
}

function renderInfo() {
  const b = brief() || {};
  const row = (label, val) => h('div', {class: 'srow2'}, h('span', null, label), h('span', {class: 'pill ' + (String(val || '').toLowerCase().indexOf('otvoren') === 0 ? 'ok' : 'bad')}, val || '—'));
  $('#sella').replaceChildren(row('Narandžasti (u smeru kazaljke)', b.sellaronda_cw), row('Zeleni (suprotno)', b.sellaronda_ccw), h('p', {class: 'note', style: 'margin-top:8px'}, b.sellaronda_note || ''));
  $('#outlook').textContent = b.outlook || '—';
  $('#snowtrend').textContent = b.snow_trend || '—';
  $('#aval').textContent = b.avalanche || '—';
}

function renderProfile() {
  const t = S.trip, W = t.scoring;
  $('#team').replaceChildren(...t.team.map((x) => h('li', null, x)), h('li', null, 'Dan: prva žičara ' + t.day.first_lift + ', pauza ' + t.day.break + ', zatvaranje oko ' + t.day.last_lift + '.'));
  const news = S.d.areas.filter((a) => a.new_for_team).map((a) => a.area).join(', ') || 'nijedno';
  $('#formula').textContent = 'Teren = pola procenta otvorenih staza + pola otvorenih kilometara (najviše 100). Vreme: sunce ' + W.weather_points.sun + ', malo oblaka ' + W.weather_points.partly + ', oblačno ' + W.weather_points.cloud + ', sneg ' + W.weather_points.snow +
    '. Ocena = ' + W.terrain_weight + ' × teren + ' + W.weather_weight + ' × vreme + ' + W.new_area_bonus + ' za novo skijalište − vetar (' + W.wind_penalty.map((p) => p.min_kmh + ' km/h: ' + p.points).join(', ') + ') − vožnja (1 poen na ' + W.drive_minutes_per_point + ' min, najviše ' + W.drive_penalty_max + '). Sveži sneg nema bonus jer volite tvrdu utabanu podlogu. Nova skijališta: ' + news + '.';
}

function renderTrips() {
  $('#trips').replaceChildren(...S.trips.map((x) => h('li', null, x.id === S.trip.id ? h('b', null, x.name) : h('a', {href: '?trip=' + encodeURIComponent(x.id)}, x.name), ' · ' + x.region + ' · ' + day(x.from) + '–' + day(x.to))),
    h('li', {class: 'na'}, 'Novo putovanje: javi Claudeu destinaciju, smeštaj, datume i plan.'));
}

function renderSources() {
  $('#sources').replaceChildren(...S.trip.sources.map((s) => h('li', null, h('b', null, s.what + ': '), link(s.url, s.label))));
}

function select(d) { S.sel = d; renderDays(); renderHero(); renderCards(); renderMatrix(); updateMap(); }

function tabs() {
  const links = [...document.querySelectorAll('.tabbar a')];
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((l) => l.classList.toggle('on', l.dataset.tab === e.target.id)); }), {rootMargin: '-45% 0px -50% 0px'});
  links.forEach((l) => { const s = document.getElementById(l.dataset.tab); if (s) io.observe(s); });
}

async function getJSON(u) { const r = await fetch(u + '?v=' + Date.now(), {cache: 'no-store'}); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }

async function load() {
  try {
    S.trips = await getJSON('trips/index.json');
    const want = new URLSearchParams(location.search).get('trip');
    const t = S.trips.find((x) => x.id === want) || S.trips.find((x) => x.active) || S.trips[0];
    S.base = 'trips/' + t.id + '/';
    S.trip = await getJSON(S.base + 'trip.json');
    const names = ['areas', 'forecast', 'brief', 'history', 'sectors', 'geo'];
    const res = await Promise.all(names.map((n) => getJSON(S.base + 'data/' + n + '.json').catch(() => [])));
    names.forEach((n, i) => { S.d[n] = Array.isArray(res[i]) ? res[i] : []; });
    S.scores = computeScores();
  } catch (e) {
    $('#trip-title').textContent = 'Podaci nisu učitani';
    $('#headline').textContent = String(e.message || e);
    return;
  }
  renderHeader(); renderDays(); renderHero(); renderCards(); renderMatrix(); renderTrend(); renderInfo(); renderProfile(); renderTrips(); renderSources();
  initMap(); tabs();
}

if (typeof window !== 'undefined' && !window.__SKI_TEST__) load();
