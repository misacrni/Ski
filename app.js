'use strict';
/* Ski – dnevni izveštaj. Podatke (trips/<id>/data/*.json) svaki dan osvežava Claude. */

const DOW = ['ned', 'pon', 'uto', 'sre', 'čet', 'pet', 'sub'];
const ICON = {sun: '☀️', partly: '⛅', cloud: '☁️', snow: '🌨️'};
const MODE = {'pešice': '🚶', 'na skijama': '⛷️', 'autom': '🚗'};
const S = {trips: [], trip: null, base: '', d: {}, scores: new Map(), sel: null, open: new Set(), map: null, layer: null, team: null, editDate: null, lock: null, dk: null, dkRaw: null, priv: null, ist: null, log: null, draftDay: null, checked: 0, busy: false};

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
const areaName = (id) => ((S.d.areas || []).find((a) => a.id === id) || {}).area || id;
/* Plan ekipe je u data/plan.json (menja ga samo organizator preko GitHub-a); bez tog fajla važi plan iz trip.json. */
function planFor(d) {
  if (S.team && S.team.days) {
    const u = S.team.days[d];
    return u && Array.isArray(u.ids) && u.ids.length ? {ids: u.ids, sectors: u.sectors || [], note: u.note || '', txt: u.ids.map(areaName).join(' + '), source: 'ekipa'} : null;
  }
  const t = ((S.trip && S.trip.plan) || []).find((p) => p.date === d);
  return t ? {ids: t.ids, sectors: [], note: '', txt: t.txt, source: 'putovanje'} : null;
}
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
/* FIS staze sa liste želja (trip.json scoring.wishes) koje su po fis.json trenutno otvorene. */
function wishOpen(id) {
  const ws = ((S.trip && S.trip.scoring && S.trip.scoring.wishes) || []).filter((x) => x.id === id).map((x) => x.piste);
  return (S.d.fis || []).filter((f) => f.id === id && f.open === true && ws.includes(f.piste)).map((f) => f.piste);
}
const wishRows = (id) => (S.d.fis || []).filter((f) => f.id === id && ((S.trip.scoring.wishes || []).some((x) => x.id === id && x.piste === f.piste)));

/* Duge staze: otvoreni kilometri po otvorenoj žičari. Više kilometara po žičari znači duže spustove i manje vožnje žičarom. */
const kmPerLift = (s) => (num(s.lifts_open) > 0 ? num(s.km_open) / num(s.lifts_open) : 0);
function longPts(kpl) {
  const L = S.trip.scoring.long_runs;
  if (!L || !kpl) return 0;
  return Math.round(L.max * Math.max(0, Math.min(1, (kpl - L.from_km_per_lift) / (L.to_km_per_lift - L.from_km_per_lift))));
}
const kmL = (x) => String(Math.round(x * 10) / 10).replace('.', ',');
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
    const isFuture = w.date >= firstFuture && w !== s;
    const fis = isFuture ? wishOpen(a.id) : [];
    const wish = fis.length ? (W.wish_bonus || 0) : 0;
    const kpl = kmPerLift(s), long = longPts(kpl);
    const score = Math.max(0, Math.min(100, Math.round(W.terrain_weight * terrain + W.weather_weight * weather + nov + wish + long - windPen - drivePen)));
    out.set(w.id + '|' + w.date, {score, terrain: Math.round(terrain), weather, nov, wish, fis, long, kpl, windPen, drivePen});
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
  return 'https://www.google.com/maps/dir/?api=1' + (b ? '&origin=' + b.lat + ',' + b.lon : '') + '&destination=' + a.lift_lat + ',' + a.lift_lon + '&travelmode=' + mode;
}

/* ---------- render ---------- */
/* ---------- svežina podataka ---------- */
const hm = (dt) => dt.toLocaleTimeString('sr-Latn-RS', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Belgrade'});
const ago = (hrs) => (hrs < 1 ? Math.max(1, Math.round(hrs * 60)) + ' min' : Math.round(hrs) + ' h');
function belgradeNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date());
  const g = (k) => (parts.find((x) => x.type === k) || {}).value;
  return {date: g('year') + '-' + g('month') + '-' + g('day'), hm: g('hour') + ':' + g('minute')};
}
function nextUpdate() {
  const ups = (S.trip.updates || []).slice().sort(), until = S.trip.updates_until || S.trip.dates.to;
  if (!ups.length) return '';
  const now = belgradeNow(), pad = (x) => x.padStart(5, '0');
  if (now.date > until) return ', osvežavanja su završena';
  const n = ups.find((x) => pad(x) > now.hm);
  const fmt = (x) => x.replace(/^0/, '').replace(/:00$/, 'h');
  if (n) return ', sledeće oko ' + fmt(n);
  return now.date >= until ? ', ovo je poslednje osvežavanje' : ', sledeće sutra oko ' + fmt(ups[0]);
}

function renderHeader() {
  const t = S.trip, b = brief();
  $('#trip-kicker').textContent = t.region + (t.base && t.base.name ? ', smeštaj ' + t.base.name : '');
  $('#trip-title').textContent = t.name + ', ' + day(t.dates.from) + '–' + day(t.dates.to).split(' ')[1];
  if (b) {
    const u = new Date(b.updated_at);
    $('#updated').textContent = 'Podaci od ' + (isNaN(u) ? b.updated_at : day(String(b.updated_at).slice(0, 10)) + ' u ' + hm(u));
    const hrs = (Date.now() - u.getTime()) / 36e5;
    const st = $('#stale');
    st.className = 'age ' + (hrs < 9 ? 'fresh' : hrs < 14 ? 'aging' : 'old');
    st.textContent = (isNaN(hrs) ? '' : 'pre ' + ago(hrs)) + nextUpdate();
    $('#headline').textContent = b.headline || '';
  }
  const ts = $('#trip-select');
  if (S.trips.length > 1) {
    ts.hidden = false;
    ts.replaceChildren(...S.trips.map((x) => { const o = new Option(x.name, x.id); o.selected = x.id === t.id; return o; }));
    ts.onchange = () => { location.search = '?trip=' + encodeURIComponent(ts.value); };
  }
  document.title = 'Ski plan – ' + t.name;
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
  if (list.length > 1) {
    const run = h('div', null, 'Zatim ');
    list.slice(1, 3).forEach((x, i) => { if (i) run.append(', '); run.append(x.a.area + ' ', h('span', {class: 'score ' + scoreCls(x.sc.score)}, String(x.sc.score))); });
    under.append(run);
  }
  el.replaceChildren(ticket, under, renderPlanBox(d, all));
}

/* ---------- plan dana ---------- */
const secStatus = (s) => (s.open != null && s.total != null ? s.open + '/' + s.total + ' staza' : 'status nepoznat');
const secCls = (s) => (s.open == null ? '' : s.status === 'otvoreno' ? 'ok' : s.status === 'zatvoreno' ? 'bad' : 'warn');

function verdict(all, p) {
  const ranked = all.filter((v) => v.sc);
  const mine = ranked.filter((v) => p.ids.includes(v.a.id));
  if (!ranked.length || !mine.length) return 'Za ovaj dan još nema ocene za skijališta iz plana.';
  const best = ranked[0];
  const top = mine.reduce((x, y) => (x.sc.score >= y.sc.score ? x : y));
  const warn = [];
  S.d.sectors.filter((s) => p.ids.includes(s.id) && p.sectors.includes(s.sector)).forEach((s) => {
    if (s.status === 'zatvoreno') warn.push(s.sector + ' je zatvoren');
    else if (s.open == null) warn.push(s.sector + ': proveri status');
  });
  const w = warn.length ? ' Pažnja: ' + warn.join(', ') + '.' : '';
  if (top.a.id === best.a.id) return 'Plan je i najbolji izbor po oceni za ovaj dan.' + w;
  const diff = best.sc.score - top.sc.score;
  const why = [];
  if (best.sc.terrain - top.sc.terrain >= 8) why.push('više otvorenog terena (' + best.st.km_open + ' prema ' + top.st.km_open + ' km)');
  if (best.sc.weather - top.sc.weather >= 15) why.push('bolje vreme (' + best.f.sky.toLowerCase() + ')');
  if (top.sc.drivePen - best.sc.drivePen >= 5) why.push('kraći transfer');
  if (best.sc.nov > top.sc.nov) why.push('novo skijalište');
  if ((best.sc.wish || 0) > (top.sc.wish || 0)) why.push('otvorena ' + best.sc.fis.join(' i '));
  if ((best.sc.long || 0) - (top.sc.long || 0) >= 2) why.push('duže staze (' + kmL(best.sc.kpl) + ' prema ' + kmL(top.sc.kpl) + ' km po žičari)');
  if (diff < 8) return 'Plan je blizu najboljeg (' + best.a.area + ' je jači za ' + diff + ').' + w;
  return 'Predlog je ' + best.a.area + ', jači za ' + diff + ' poena' + (why.length ? ': ' + why.join(', ') : '') + '.' + w;
}

function renderPlanBox(d, all) {
  const p = planFor(d), admin = isAdmin();
  const box = h('div', {class: 'planbox'});
  box.append(h('div', {class: 'plan-head'},
    h('div', null, h('span', {class: 'planmark', 'aria-hidden': 'true'}), h('b', null, p ? 'Plan ekipe' : 'Za ovaj dan još nema plana'), p ? ': ' + p.txt : ''),
    admin ? h('button', {type: 'button', class: 'btn small', onclick: () => openPlan(d)}, p ? 'Izmeni plan' : 'Napravi plan') : null));
  if (!p) return box;
  const ranked = all.filter((v) => v.sc);
  p.ids.forEach((id) => {
    const v = all.find((x) => x.a.id === id); if (!v) return;
    const rank = ranked.findIndex((x) => x.a.id === id) + 1;
    const facts = [rank ? rank + '. od ' + ranked.length : null, v.st ? v.st.km_open + ' km otvoreno' : null, v.f ? (ICON[v.f.icon] || '') + ' ' + v.f.sky : null].filter(Boolean).join(', ');
    box.append(h('div', {class: 'plan-area'}, h('span', {class: 'score ' + scoreCls(v.sc ? v.sc.score : null)}, v.sc ? String(v.sc.score) : '—'), h('b', null, v.a.area), h('span', {class: 'na'}, facts)));
    const secs = S.d.sectors.filter((s) => s.id === id && p.sectors.includes(s.sector));
    if (secs.length) box.append(h('div', {class: 'plan-secs'}, ...secs.map((s) => h('span', {class: 'pill ' + secCls(s)}, s.sector + ': ' + secStatus(s)))));
  });
  if (p.note) box.append(h('div', {class: 'plan-note'}, '📝 ' + p.note));
  box.append(h('div', {class: 'verdict'}, verdict(all, p)));
  return box;
}

const selectedAreas = () => [...document.querySelectorAll('#plan-areas input:checked')].map((i) => i.value);
const selectedSectors = () => [...document.querySelectorAll('#plan-sectors input:checked')].map((i) => i.value);

function renderSectorOpts(chosen) {
  const ids = selectedAreas(), secs = S.d.sectors.filter((s) => ids.includes(s.id));
  $('#plan-sectors-fs').hidden = !secs.length;
  $('#plan-sectors').replaceChildren(...secs.map((s, i) => h('label', {class: 'opt', for: 'ps-' + i},
    h('input', {type: 'checkbox', id: 'ps-' + i, value: s.sector, checked: chosen.has(s.sector) || null}),
    h('span', null, s.sector + (ids.length > 1 ? ' (' + shortName(areaName(s.id)) + ')' : '')), s.novo ? h('span', {class: 'tag new'}, 'Novo') : null, h('span', {class: 'pill ' + secCls(s)}, secStatus(s)))));
}

function openPlan(d) {
  if (!isAdmin()) return;
  S.editDate = d;
  const p = planFor(d), chosen = new Set(p ? p.ids : []);
  $('#plan-day').textContent = dayLabel(d) + ' Plan vide svi iz ekipe, oko minut posle objave.';
  $('#plan-areas').replaceChildren(...view(d).map((v) => h('label', {class: 'opt', for: 'pa-' + v.a.id},
    h('input', {type: 'checkbox', id: 'pa-' + v.a.id, value: v.a.id, checked: chosen.has(v.a.id) || null, onchange: (e) => {
      if (selectedAreas().length > 2) { e.target.checked = false; toast('Najviše dva skijališta po danu.'); }
      renderSectorOpts(new Set(selectedSectors()));
    }}),
    h('span', null, v.a.area), v.sc ? h('span', {class: 'score ' + scoreCls(v.sc.score)}, String(v.sc.score)) : null)));
  renderSectorOpts(new Set(p ? p.sectors : []));
  $('#plan-note').value = p ? p.note : '';
  $('#plan-clear').hidden = !p;
  openDlg('#plan-dialog');
}
function openDlg(sel) { const dlg = $(sel); if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); }
function closeDlg(sel) { const dlg = $(sel); if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
function rerenderPlan() { renderHero(); renderCards(); updateMap(); }

async function savePlanDay(entry, okMsg) {
  const btn = $('#plan-save'), clr = $('#plan-clear');
  btn.disabled = clr.disabled = true; btn.textContent = 'Objavljujem…';
  try {
    S.team = await publishPlan(S.editDate, entry);
    closeDlg('#plan-dialog'); rerenderPlan(); toast(okMsg);
  } catch (e) { toast('Plan nije objavljen: ' + (e.message || e)); }
  finally { btn.disabled = clr.disabled = false; btn.textContent = 'Objavi plan'; }
}

function wirePlanDialog() {
  $('#plan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ids = selectedAreas();
    if (!ids.length) { toast('Izaberi bar jedno skijalište.'); return; }
    savePlanDay({ids: ids, sectors: selectedSectors(), note: $('#plan-note').value.trim().slice(0, 200)}, 'Plan je objavljen. Ekipa ga vidi za minut.');
  });
  $('#plan-clear').addEventListener('click', () => savePlanDay(null, 'Plan za ovaj dan je obrisan.'));
  $('#plan-cancel').addEventListener('click', () => closeDlg('#plan-dialog'));
}

/* ---------- organizator: GitHub token samo na njegovom uređaju ---------- */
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
const planPath = () => S.base + 'data/plan.json';
async function ghGetPlan() {
  const c = repoCfg(), api = 'https://api.github.com/repos/' + c.owner + '/' + c.repo + '/contents/' + planPath();
  const r = await fetch(api + '?ref=' + c.branch + '&t=' + Date.now(), {headers: ghHeaders(), cache: 'no-store'});
  if (r.status === 404) return {api: api, sha: undefined, data: {days: {}}};
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || r.status);
  const j = await r.json();
  return {api: api, sha: j.sha, data: JSON.parse(b64dec(j.content))};
}
/* Upisuje samo izabrani dan: ostale dane uzima iz trenutne verzije na GitHub-u, da se ništa ne pregazi. */
async function publishPlan(d, entry) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await ghGetPlan(), data = cur.data && typeof cur.data === 'object' ? cur.data : {};
    data.days = data.days || {};
    if (entry) data.days[d] = entry; else delete data.days[d];
    data.days = Object.fromEntries(Object.entries(data.days).sort(([x], [y]) => (x < y ? -1 : 1)));
    data.updated_at = new Date().toISOString();
    const c = repoCfg();
    const r = await fetch(cur.api, {method: 'PUT', headers: ghHeaders(), body: JSON.stringify({message: 'Plan za ' + d + (entry ? ': ' + entry.ids.map(areaName).join(' + ') : ' obrisan'), branch: c.branch, content: b64enc(JSON.stringify(data, null, 1) + '\n'), sha: cur.sha})});
    if (r.ok) return data;
    if (r.status !== 409 || attempt) throw new Error((await r.json().catch(() => ({}))).message || r.status);
  }
}

function renderAdmin() {
  const on = isAdmin();
  $('#admin-state').textContent = on ? '✅ Ovaj uređaj je organizator: menjaš plan dana, dnevnik, istoriju i lozinku.' : 'Plan dana, dnevnik i lozinku menja samo organizator. Ostali sve to vide.';
  $('#admin-open').hidden = on; $('#admin-out').hidden = !on;
  if (S.trip) renderJournal();
}
function wireAdmin() {
  $('#admin-open').addEventListener('click', () => { $('#admin-token').value = ''; openDlg('#admin-dialog'); });
  $('#admin-cancel').addEventListener('click', () => closeDlg('#admin-dialog'));
  $('#admin-out').addEventListener('click', () => { try { localStorage.removeItem(ADMIN_KEY); } catch (e) {} renderAdmin(); rerenderPlan(); toast('Token je obrisan sa ovog uređaja.'); });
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
      closeDlg('#admin-dialog'); renderAdmin(); rerenderPlan(); toast('Prijavljen si kao organizator.');
      try { S.team = (await ghGetPlan()).data; rerenderPlan(); } catch (err) { /* ostaje verzija sa sajta */ }
    } catch (err) { toast('Token ne radi: ' + (err.message || err)); }
    finally { btn.disabled = false; btn.textContent = 'Sačuvaj token'; }
  });
}

let toastTimer = null;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200); }

/* ---------- put i povratak, deljenje ---------- */
/* Stalni deo je u trip.json (routes), a dnevnu napomenu za svako skijalište upisuje osvežavanje u brief.json (transit). */
const routeOf = (a) => (S.trip.routes || {})[a.id] || null;
const transitNote = (a) => { const b = brief(); return (b && b.transit && b.transit[a.id]) || ''; };
const CIRC = {green: 'Zeleni krug', orange: 'Narandžasti krug'};
const circBadge = (c) => (CIRC[c] ? h('span', {class: 'circ ' + c}, CIRC[c]) : null);
const circTxt = (c) => (CIRC[c] ? CIRC[c] + ': ' : '');
const leaveText = (r) => (r && r.leave_by ? 'Krenuti nazad najkasnije u ' + r.leave_by + (r.leave_from ? ' iz ' + r.leave_from : '') + '.' : '');
function shareText(a, d) {
  const r = routeOf(a), v = view(d).find((x) => x.a.id === a.id) || {}, st = v.st, f = v.f, sc = v.sc, L = [a.area + ', ' + day(d)];
  if (sc) L.push('Ocena ' + sc.score + (st ? ': ' + st.pct_open + '% otvoreno, ' + st.km_open + ' od ' + st.km_total + ' km' : ''));
  if (f) L.push('Vreme: ' + f.sky + ', ' + f.tmax + '° / ' + f.tmin + '°, vetar ' + f.wind_kmh + ' km/h');
  L.push('Prva žičara: ' + a.lift + ' u ' + a.first_lift + (a.depart ? ', polazak iz smeštaja oko ' + a.depart : ''));
  if (r) { L.push('Tamo: ' + circTxt(r.there_circ) + r.there); L.push('Nazad: ' + circTxt(r.back_circ) + r.back); if (r.back_alt) L.push('Ili: ' + circTxt(r.back_alt_circ) + r.back_alt); if (r.leave_by) L.push(leaveText(r)); }
  const n = transitNote(a); if (n) L.push('Aktuelno: ' + n);
  const fis = wishRows(a.id).filter((x) => x.open === true).map((x) => x.piste); if (fis.length) L.push('FIS: ' + fis.join(', ') + ' otvorena');
  if (r && r.maps && r.maps[0]) L.push('Mapa (PDF): ' + r.maps[0].url);
  L.push('https://misacrni.github.io/Ski/');
  return L.join('\n');
}
async function shareArea(a) {
  const text = shareText(a, sel());
  if (navigator.share) { try { await navigator.share({title: a.area, text: text}); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast('Tekst je kopiran, nalepi ga u WhatsApp.'); } catch (e) { toast('Deljenje nije uspelo na ovom uređaju.'); }
}
/* Notifikacija ekipi preko ntfy (samo organizator): prvi dodir pita, drugi šalje. */
function notifyBtn(a) {
  const label = '🔔 Notifikacija', b = h('button', {type: 'button', class: 'btn ghost small'}, label);
  let armed = null;
  b.addEventListener('click', async () => {
    if (!armed) { b.textContent = 'Pošalji ekipi?'; armed = setTimeout(() => { armed = null; b.textContent = label; }, 4000); return; }
    clearTimeout(armed); armed = null; b.disabled = true; b.textContent = 'Šaljem…';
    try {
      const d = sel();
      await ghPut(S.base + 'data/notify.json', JSON.stringify({id: new Date().toISOString(), title: (a.area + ', ' + day(d)).slice(0, 60), message: shareText(a, d).slice(0, 900), tags: ['skier'], priority: 3, click: 'https://misacrni.github.io/Ski/#skijaliste-' + a.id}, null, 1) + '\n', 'Objava: ' + a.area);
      toast('Notifikacija je poslata ekipi.');
    } catch (e) { toast('Nije poslato: ' + (e.message || e)); }
    finally { b.disabled = false; b.textContent = label; }
  });
  return b;
}
function routeBlock(a) {
  const r = routeOf(a), n = transitNote(a);
  if (!r) return null;
  const share = h('button', {type: 'button', class: 'btn ghost small'}, 'Podeli');
  share.addEventListener('click', () => shareArea(a));
  const pdf = (r.maps || []).map((m, i) => h('a', {class: 'btn ghost small', href: safeUrl(m.url), target: '_blank', rel: 'noopener', title: 'Mapa staza: ' + m.label}, i ? 'PDF ' + m.label : 'PDF'));
  return h('div', {class: 'route'},
    h('div', null, h('b', null, 'Tamo: '), circBadge(r.there_circ), ' ', r.there),
    h('div', null, h('b', null, 'Nazad: '), circBadge(r.back_circ), ' ', r.back),
    r.back_alt ? h('div', null, h('b', null, 'Ili: '), circBadge(r.back_alt_circ), ' ', r.back_alt) : null,
    r.leave_by ? h('div', {class: 'leave'}, leaveText(r)) : null,
    n ? h('div', {class: 'tnote'}, h('b', null, 'Aktuelno: '), n) : null,
    h('div', {class: 'route-acts'}, share, isAdmin() ? notifyBtn(a) : null, ...pdf));
}

function renderCards() {
  const d = sel(), b = brief(), p = planFor(d);
  $('#cards-day').textContent = dayLabel(d);
  $('#cards').replaceChildren(...view(d).map((v, i) => {
    const a = v.a, st = v.st, f = v.f, inPlan = !!(p && p.ids.includes(a.id));
    const tags = h('div', {class: 'tags'}, inPlan && h('span', {class: 'tag plan'}, '📌 plan ekipe'), a.new_for_team && h('span', {class: 'tag new'}, 'Novo'), ...wishRows(a.id).map((f) => h('span', {class: 'tag fis' + (f.open === true ? ' on' : f.open === false ? ' off' : ''), title: f.note || ''}, '🏁 ' + f.piste + (f.open === true ? ' otvorena' : f.open === false ? ' zatvorena' : ': status?'))), h('span', {class: 'tag'}, (MODE[a.transfer_mode] || '') + ' ' + a.transfer_mode));
    const head = h('div', {class: 'area-top'}, h('span', {class: 'rank'}, String(i + 1)), h('div', {class: 'area-name'}, a.area, tags),
      v.sc ? h('span', {class: 'score ' + scoreCls(v.sc.score)}, String(v.sc.score)) : h('span', {class: 'score'}, '—'));
    const tr = h('div', {class: 'transfer'}, (MODE[a.transfer_mode] || '') + ' Prva žičara: ' + a.lift + ' · ' + transferText(a) + (a.depart ? ' · polazak ~' + a.depart + ' za ' + a.first_lift : ''), routeOf(a) ? null : h('small', null, a.transfer_note || ''));
    const fi = (S.trip.fis_info || {})[a.id] || [];
    const parts = [head, tr, routeBlock(a)];
    if (fi.length) parts.push(h('div', {class: 'fisline'}, h('span', {class: 'fis-badge'}, 'FIS'), h('div', null, ...fi.map((x, i) => h('span', null, i ? '; ' : '', h('b', null, x.piste), ' – ' + x.info)))));
    if (st) {
      const lab = v.past ? 'stanje tog dana u podne' : (b && d === b.today ? 'stanje danas' : 'iz izveštaja ' + day(a.report_date) + ' (ne prognozira se)');
      parts.push(h('div', {class: 'bar', role: 'img', 'aria-label': st.pct_open + '% staza otvoreno'}, h('div', {style: 'width:' + Math.max(0, Math.min(100, num(st.pct_open))) + '%'})),
        h('div', {class: 'barl'}, st.pct_open + '% otvoreno · ' + st.km_open + ' od ' + st.km_total + ' km' + (kmPerLift(st) ? ' · ' + kmL(kmPerLift(st)) + ' km po žičari' : '') + ' · ' + lab));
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
      det.append(h('div', {class: 'srow'}, h('div', {class: 'shead'}, h('b', null, s.sector), s.novo ? h('span', {class: 'tag new'}, 'Novo') : null, pill), h('div', null, s.highlights), h('div', {class: 'sfit'}, '👉 ' + s.fit)));
    });
    const links = h('div', {class: 'links'}, link(routeUrl(a), '🧭 Ruta u Google Maps'), link(a.src_forecast, 'Prognoza ↗'), mine[0] && link(mine[0].src, 'Staze i žičare ↗'));
    if (mine.length) det.append(links);
    parts.push(mine.length ? det : links);
    return h('article', {class: 'card area ' + scoreCls(v.sc ? v.sc.score : null) + (inPlan ? ' plan' : ''), id: 'skijaliste-' + a.id}, ...parts);
  }));
}

function parsePath(s) { return String(s || '').split(';').map((q) => q.split(',').map(Number)).filter((q) => q.length === 2 && !isNaN(q[0]) && !isNaN(q[1])); }

/* Početni prikaz mape: sva skijališta putovanja i smeštaj. */
function mapHome() {
  if (!S.map) return;
  const b = S.trip.base;
  S.map.fitBounds(S.d.areas.map((a) => [num(a.lift_lat), num(a.lift_lon)]).concat(b ? [[b.lat, b.lon]] : []), {padding: [30, 30]});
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
  const ski = S.d.geo.find((g) => g.kind === 'ski');
  if (ski) { const pts = parsePath(ski.path); if (pts.length) L.polyline(pts.concat([pts[0]]), {color: '#14935a', weight: 4, opacity: 0.75, dashArray: '8 6'}).addTo(m).bindTooltip('Sellaronda (približno)'); }
  const b = S.trip.base;
  if (b) L.marker([b.lat, b.lon], {icon: L.divIcon({className: 'pin-home', html: '🏠', iconSize: [28, 28], iconAnchor: [34, 30]}), zIndexOffset: 1000}).addTo(m).bindPopup('<b>' + esc(b.name || 'Smeštaj') + '</b>' + (b.address ? '<br>' + esc(b.address) : ''));
  S.map = m; S.layer = L.layerGroup().addTo(m);
  const zoomCls = () => el.classList.toggle('z-near', m.getZoom() >= 10);
  m.on('zoomend', zoomCls);
  mapHome();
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
  const L = W.long_runs;
  $('#team').replaceChildren(...t.team.map((x) => h('li', null, x)),
    L ? h('li', null, 'Dodatni poeni za duge staze: što više otvorenih kilometara po žičari, to su spustovi duži, a vožnje žičarom manje.') : null,
    h('li', null, 'Dan: prva žičara ' + t.day.first_lift + ', pauza ' + t.day.break + ', zatvaranje oko ' + t.day.last_lift + '.'));
  const news = S.d.areas.filter((a) => a.new_for_team).map((a) => a.area).join(', ') || 'nijedno';
  $('#formula').textContent = 'Teren = pola procenta otvorenih staza + pola otvorenih kilometara (najviše 100). Vreme: sunce ' + W.weather_points.sun + ', malo oblaka ' + W.weather_points.partly + ', oblačno ' + W.weather_points.cloud + ', sneg ' + W.weather_points.snow +
    '. Ocena = ' + W.terrain_weight + ' × teren + ' + W.weather_weight + ' × vreme + ' + W.new_area_bonus + ' za novo skijalište + ' + (W.wish_bonus || 0) + ' kad je otvorena FIS staza sa liste želja (' + (W.wishes || []).map((x) => x.piste).join(', ') + ')' + (L ? ' + do ' + L.max + ' za duge staze (otvoreni km po otvorenoj žičari: ' + kmL(L.from_km_per_lift) + ' km i manje 0, ' + kmL(L.to_km_per_lift) + ' km i više ' + L.max + ')' : '') + ' − vetar (' + W.wind_penalty.map((p) => p.min_kmh + ' km/h: ' + p.points).join(', ') + ') − vožnja (1 poen na ' + W.drive_minutes_per_point + ' min, najviše ' + W.drive_penalty_max + '). Sveži sneg nema bonus jer ekipa voli tvrdu utabanu podlogu. Novo znači da organizator tu nije skijao po Strava zapisima od sezone 2019/20: ' + news + '.';
}

function renderTrips() {
  $('#trips').replaceChildren(...S.trips.map((x) => h('li', null, x.id === S.trip.id ? h('b', null, x.name) : h('a', {href: '?trip=' + encodeURIComponent(x.id)}, x.name), ' · ' + x.region + ' · ' + day(x.from) + '–' + day(x.to))),
    h('li', {class: 'na'}, 'Novo putovanje dodaje organizator: destinacija, smeštaj, datumi i plan.'));
}

function renderSources() {
  $('#sources').replaceChildren(...S.trip.sources.map((s) => h('li', null, h('b', null, s.what + ': '), link(s.url, s.label))));
  const b = brief(), fmt = (x) => { const dt = new Date(x); return isNaN(dt) ? String(x) : day(String(x).slice(0, 10)) + ' ' + hm(dt); };
  const span = (arr) => { const v = [...new Set(arr.filter(Boolean))].sort(); return !v.length ? 'nepoznato' : v.length === 1 ? fmt(v[0]) : fmt(v[0]) + ' do ' + fmt(v[v.length - 1]); };
  const rd = [...new Set(S.d.areas.map((a) => a.report_date).filter(Boolean))].sort();
  const secU = [...new Set(S.d.sectors.map((s) => s.updated).filter(Boolean))].sort();
  $('#ages').replaceChildren(
    h('li', null, h('b', null, 'Poslednje osvežavanje: '), b ? fmt(b.updated_at) : 'nepoznato'),
    h('li', null, h('b', null, 'Prognoza izdata: '), span(S.d.forecast.map((f) => f.issued))),
    h('li', null, h('b', null, 'Izveštaj o stazama: '), rd.length ? rd.map(day).join(', ') : 'nepoznato'),
    secU.length ? h('li', null, h('b', null, 'Delovi skijališta: '), secU.map((x) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? day(x) : x)).join(', ')) : null);
}

function renderNotify() {
  const t = S.trip.ntfy;
  $('#obavestenja').hidden = !t; $('#bell').hidden = !t;
  if (!t) return;
  $('#ntfy-topic').textContent = t;
  $('#ntfy-web').href = 'https://ntfy.sh/' + encodeURIComponent(t);
  $('#ntfy-web').textContent = 'ntfy.sh/' + t;
  $('#ntfy-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(t); toast('Tema je kopirana. Nalepi je u ntfy.'); }
    catch (e) { const r = document.createRange(); r.selectNodeContents($('#ntfy-topic')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Tema je označena. Kopiraj je.'); }
  };
}

function select(d) { S.sel = d; renderDays(); renderHero(); renderCards(); renderMatrix(); updateMap(); }

function tabs() {
  const links = [...document.querySelectorAll('.tabbar a')];
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((l) => l.classList.toggle('on', l.dataset.tab === e.target.id)); }), {rootMargin: '-45% 0px -50% 0px'});
  links.forEach((l) => { const s = document.getElementById(l.dataset.tab); if (s) io.observe(s); });
}

async function getJSON(u) { const r = await fetch(u + '?v=' + Date.now(), {cache: 'no-store'}); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }

const DATA = ['areas', 'forecast', 'brief', 'history', 'sectors', 'geo', 'fis'];
async function loadData() {
  const res = await Promise.all(DATA.map((n) => getJSON(S.base + 'data/' + n + '.json').catch(() => null)));
  DATA.forEach((n, i) => { if (Array.isArray(res[i])) S.d[n] = res[i]; else if (!S.d[n]) S.d[n] = []; });
  const team = isAdmin() ? await ghGetPlan().then((x) => x.data).catch(() => null) : null;
  S.team = team || await getJSON(S.base + 'data/plan.json').catch(() => S.team);
  S.scores = computeScores();
  S.checked = Date.now();
}
function renderAll() { renderHeader(); renderDays(); renderHero(); renderCards(); renderMatrix(); renderTrend(); renderInfo(); renderProfile(); renderTrips(); renderSources(); renderNotify(); renderJournal(); }

/* Ručno osvežavanje: proveri brief.json; ako je stigao noviji izveštaj, učitaj sve ponovo. */
async function refresh(manual) {
  const btn = $('#refresh');
  if (S.busy) return; S.busy = true; btn.classList.add('spin'); btn.disabled = true;
  try {
    const nb = await getJSON(S.base + 'data/brief.json');
    const np = await getJSON(S.base + 'data/plan.json').catch(() => null);
    const planChanged = !!(np && (!S.team || np.updated_at !== S.team.updated_at) && !isAdmin());
    const cur = brief(), fresh = (Array.isArray(nb) && nb[0] && (!cur || nb[0].updated_at !== cur.updated_at)) || planChanged;
    S.checked = Date.now();
    if (fresh) {
      const keep = S.sel; await loadData();
      if (!dates().includes(keep)) S.sel = null;
      renderAll(); updateMap(); toast(planChanged ? 'Stigao je novi plan i podaci.' : 'Stigli su novi podaci od ' + hm(new Date(brief().updated_at)) + '.');
    } else {
      renderHeader(); if (manual) toast('Već imaš najnovije podatke.');
    }
  } catch (e) { if (manual) toast('Nema veze sa serverom. Pokušaj ponovo.'); }
  finally { S.busy = false; btn.classList.remove('spin'); btn.disabled = false; }
}

async function load() {
  try {
    S.trips = await getJSON('trips/index.json');
    const want = new URLSearchParams(location.search).get('trip');
    const t = S.trips.find((x) => x.id === want) || S.trips.find((x) => x.active) || S.trips[0];
    S.base = 'trips/' + t.id + '/';
    S.trip = await getJSON(S.base + 'trip.json');
    await ensureUnlocked();
    await loadData();
    await loadPrivate();
  } catch (e) {
    $('#trip-title').textContent = 'Podaci nisu učitani';
    $('#headline').textContent = String(e.message || e);
    return;
  }
  wireJournal(); renderAll(); initMap(); tabs(); wirePlanDialog(); wireAdmin(); renderAdmin();
  if (typeof autoRepair === 'function') autoRepair().then(() => (typeof autoRenovo === 'function' ? autoRenovo() : null));
  $('#refresh').hidden = false;
  $('#refresh').addEventListener('click', () => refresh(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - (S.checked || 0) > 6e5) refresh(false); });
  setInterval(() => { if (document.visibilityState === 'visible') renderHeader(); }, 6e4);
}

if (typeof window !== 'undefined' && !window.__SKI_TEST__) load();
