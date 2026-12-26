/* Dnevnik i istorija skijanja (lični podaci organizatora, šifrovani), prepoznavanje staza iz GPX-a
   preko OpenStreetMap-a (Overpass) i zaključavanje aplikacije lozinkom. Koristi pomoćne funkcije iz app.js. */

const AREA_REF = {
  arabba: [[46.497, 11.874], [46.482, 11.855], [46.468, 11.870], [46.427, 11.910], [46.437, 11.865], [46.506, 11.881], [46.517, 11.873], [46.488, 11.812]],
  valdifassa: [[46.478, 11.795], [46.476, 11.771], [46.475, 11.741], [46.497, 11.748], [46.455, 11.77], [46.43, 11.71], [46.42, 11.67], [46.36, 11.66]],
  sanpellegrino: [[46.38, 11.79], [46.367, 11.80], [46.356, 11.87]],
  carezza: [[46.405, 11.60], [46.41, 11.575]],
  obereggen: [[46.38, 11.53], [46.35, 11.55], [46.32, 11.60]],
  valgardena: [[46.600, 11.725], [46.590, 11.74], [46.575, 11.672], [46.535, 11.745], [46.556, 11.760], [46.545, 11.63], [46.555, 11.79], [46.537, 11.776], [46.51, 11.76]],
  altabadia: [[46.55, 11.875], [46.53, 11.85], [46.555, 11.855], [46.54, 11.92], [46.58, 11.89], [46.586, 11.90], [46.57, 11.935], [46.56, 11.98]],
  cortina: [[46.528, 12.008], [46.51, 12.05], [46.53, 12.12], [46.53, 12.08], [46.53, 12.17], [46.565, 12.19]],
  civetta: [[46.41, 12.02], [46.42, 12.005], [46.43, 12.06], [46.45, 12.035], [46.40, 12.09], [46.39, 12.12]],
  plose: [[46.70, 11.71], [46.69, 11.73]],
  kronplatz: [[46.738, 11.95], [46.777, 11.95], [46.76, 12.02], [46.70, 11.93], [46.72, 11.99]]
};
const DIFF = {novice: ['plava', 'blue'], easy: ['plava', 'blue'], intermediate: ['crvena', 'red'], advanced: ['crna', 'black'], expert: ['crna', 'black'], freeride: ['freeride', 'free']};
const diffName = (d) => (DIFF[d] || ['bez oznake', 'none'])[0];
const diffCls = (d) => (DIFF[d] || ['', 'none'])[1];

/* ---------- geometrija ---------- */
function meters(a, b) {
  const la = (a[0] + b[0]) / 2 * Math.PI / 180;
  return Math.hypot((a[0] - b[0]) * 111195, (a[1] - b[1]) * 111195 * Math.cos(la));
}
const CELL = 0.0004;
function gridIndex(pts) {
  const g = new Map();
  for (const p of pts) { const k = Math.floor(p[0] / CELL) + '|' + Math.floor(p[1] / CELL); (g.get(k) || g.set(k, []).get(k)).push(p); }
  return g;
}
function nearAny(g, p, r) {
  const i = Math.floor(p[0] / CELL), j = Math.floor(p[1] / CELL);
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
    const c = g.get((i + di) + '|' + (j + dj)); if (!c) continue;
    for (const q of c) if (meters(p, q) <= r) return true;
  }
  return false;
}

/* ---------- GPX ---------- */
function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Fajl nije ispravan GPX.');
  const segs = [], tp = (n, seg) => {
    const e = n.getElementsByTagName('ele')[0], t = n.getElementsByTagName('time')[0], sp = n.getElementsByTagNameNS('*', 'speed')[0];
    return {lat: +n.getAttribute('lat'), lon: +n.getAttribute('lon'), ele: e ? +e.textContent : null, t: t ? Date.parse(t.textContent) : null, v: sp ? +sp.textContent * 3.6 : null, seg: seg};
  };
  const ok = (p) => isFinite(p.lat) && isFinite(p.lon) && p.t && p.ele != null;
  [...doc.getElementsByTagName('trkseg')].forEach((sg, i) => segs.push([...sg.getElementsByTagName('trkpt')].map((n) => tp(n, i)).filter(ok)));
  const pts = segs.flat().sort((a, b) => a.t - b.t);
  if (pts.length < 50) throw new Error('U GPX-u nema dovoljno tačaka sa vremenom i visinom. Izvezi iz Slopesa „Active Time” ili „All Day” GPX.');
  const nm = doc.querySelector('trk > name') || doc.querySelector('metadata > name');
  return {name: nm ? nm.textContent.trim() : '', pts: pts, segs: segs.filter((x) => x.length > 1)};
}
/* Slopes u GPX-u svaki spust i svaku vožnju žičarom piše kao poseban trkseg. Ako je tako, statistika dana je ista kao u Slopesu:
   spust je deo koji se završava niže nego što je počeo, kilometri su dužina spustova, visina je razlika najviše i najniže tačke
   svakog spusta, a najveća brzina je brzina sa uređaja (bez skokova preko 110 km/h). */
function slopesRuns(g) {
  const runs = (g.segs || []).filter((sg) => sg[sg.length - 1].ele < sg[0].ele - 5);
  if (runs.length < 2 || runs.length === (g.segs || []).length) return null;
  let km = 0, vert = 0, vmax = 0, longest = 0, tallest = 0;
  const spans = runs.map((sg, i) => {
    let d = 0, lo = Infinity, hi = -Infinity;
    sg.forEach((p, k) => { if (k) d += meters([sg[k - 1].lat, sg[k - 1].lon], [p.lat, p.lon]); lo = Math.min(lo, p.ele); hi = Math.max(hi, p.ele); if (p.v != null && p.v <= 110 && p.v > vmax) vmax = p.v; });
    km += d; vert += hi - lo; longest = Math.max(longest, d); tallest = Math.max(tallest, hi - lo);
    return [sg[0].t, sg[sg.length - 1].t, i];
  });
  return {spans: spans, stats: {runs: runs.length, km: Math.round(km / 100) / 10, vert: Math.round(vert), vmax: Math.round(vmax * 10) / 10, longest: Math.round(longest), tallest: Math.round(tallest), src: 'slopes'}};
}
/* Ime skijališta iz naziva Slopes GPX-a: „17 December 2026 - Val di Fiemme - Obereggen“ ili „A day skiing at X“. */
function slopesResort(name) {
  const m = /(?:skiing|riding|day) at (.+)$/i.exec(name || '');
  if (m) return m[1].trim();
  const parts = String(name || '').split(' - ').map((x) => x.trim()).filter(Boolean);
  return parts.length >= 2 && /\d{4}/.test(parts[0]) ? parts[parts.length - 1] : '';
}
/* Spust: u prozoru od ~10 s visina pada, brzina realna. Žičare (uspon) i auto (bez pada visine) ispadaju. */
function descent(pts) {
  const out = []; let j = 0;
  for (let i = 0; i < pts.length; i++) {
    while (j < pts.length && pts[j].t - pts[i].t < 10000) j++;
    if (j >= pts.length) break;
    const dt = (pts[j].t - pts[i].t) / 1000; if (dt < 6 || dt > 20) continue;
    const v = meters([pts[i].lat, pts[i].lon], [pts[j].lat, pts[j].lon]) / dt * 3.6, dz = pts[j].ele - pts[i].ele;
    if (dz < -4 && v >= 8 && v <= 130 && Math.abs(dz) < dt * 40) out.push({lat: pts[i].lat, lon: pts[i].lon, ele: pts[i].ele, t: pts[i].t, v: v});
  }
  return out;
}
/* Spust traje od žičare do žičare, kao u Slopesu: pauza ili ravan deo duži od minuta deli spust samo ako je između
   bilo uspona od bar RUN_CLIMB_M metara (žičara). Tako ni kratki „spustovi” na žičari ne postaju posebni spustovi. */
const RUN_CLIMB_M = 25;
function runIds(desc, pts) {
  const ids = []; let run = -1, k = 0;
  for (let i = 0; i < desc.length; i++) {
    const p = desc[i], q = desc[i - 1];
    if (!q) run++;
    else if (p.t - q.t > 60000) {
      let lo = Infinity, climb = 0;
      while (k < pts.length && pts[k].t < q.t) k++;
      for (let m = k; m < pts.length && pts[m].t <= p.t; m++) { lo = Math.min(lo, pts[m].ele); climb = Math.max(climb, pts[m].ele - lo); }
      if (climb >= RUN_CLIMB_M) run++;
    }
    ids.push(run);
  }
  return ids;
}
function dayStats(desc, ids) {
  let km = 0, vert = 0, vmax = 0;
  for (let i = 0; i < desc.length; i++) {
    const p = desc[i], q = desc[i - 1];
    if (q && p.t - q.t <= 60000) { km += meters([q.lat, q.lon], [p.lat, p.lon]) / 1000; if (p.ele < q.ele) vert += q.ele - p.ele; }
    if (p.v > vmax) vmax = p.v;
  }
  return {km: Math.round(km * 10) / 10, vert: Math.round(vert), vmax: Math.round(vmax), runs: ids.length ? ids[ids.length - 1] + 1 : 0};
}
/* Referentne tačke skijališta: Dolomiti iz AREA_REF, a za putovanja v2 donje stanice žičara izabranih skijališta. */
function areaRefs() {
  if (S.trip && S.trip.v === 2 && S.k && S.k.izabrana) return Object.fromEntries(S.k.izabrana.map((a) => [a.id, (a.zicare || []).map((z) => [z.lat, z.lon]).concat([[a.lat, a.lon]])]));
  return AREA_REF;
}
function areasOf(pts) {
  const c = {}; let n = 0;
  for (const p of pts) {
    let best = null, bd = 3000;
    for (const [id, refs] of Object.entries(areaRefs())) for (const r of refs) { const d = meters(p, r); if (d < bd) { bd = d; best = id; } }
    if (best) { c[best] = (c[best] || 0) + 1; n++; }
  }
  return Object.entries(c).filter(([, k]) => k >= Math.max(30, n * 0.08)).sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
const bboxOf = (pts, pad) => {
  let s = 90, w = 180, n = -90, e = -180;
  for (const p of pts) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }
  return [s - pad, w - pad, n + pad, e + pad].map((x) => Math.round(x * 1e4) / 1e4);
};

/* ---------- staze iz OpenStreetMap-a ---------- */
/* Ćirilična imena (Kopaonik) prikazuju se latinicom. */
const CYR = {'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'ђ': 'đ', 'е': 'e', 'ж': 'ž', 'з': 'z', 'и': 'i', 'ј': 'j', 'к': 'k', 'л': 'l', 'љ': 'lj', 'м': 'm', 'н': 'n', 'њ': 'nj', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'ћ': 'ć', 'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'c', 'ч': 'č', 'џ': 'dž', 'ш': 'š'};
const latin = (x) => String(x || '').replace(/[\u0400-\u04FF]/g, (ch) => { const lo = ch.toLowerCase(), t = CYR[lo]; if (t === undefined) return ch; return ch === lo ? t : t.charAt(0).toUpperCase() + t.slice(1); });
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* Upit na Overpass, sa rezervnim serverima i jednim ponavljanjem. */
async function overpassJson(q) {
  let last = '';
  for (let round = 0; round < 2; round++) {
    for (const url of OVERPASS) {
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 100000);
      try {
        const r = await fetch(url, {method: 'POST', body: new URLSearchParams({data: q}), signal: ctl.signal});
        if (r.ok) {
          const txt = await r.text(); clearTimeout(tm);
          let j = null; try { j = JSON.parse(txt); } catch (e) { j = null; }
          if (j && Array.isArray(j.elements)) {
            if (j.remark && /error/i.test(j.remark) && !j.elements.length) { last = 'server: ' + j.remark.slice(0, 80); continue; }
            return j;
          }
          last = 'server nije vratio podatke (' + txt.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) + ')';
          continue;
        }
        last = 'server je vratio ' + r.status + (r.status === 429 ? ' (previše zahteva)' : r.status === 504 ? ' (preopterećen)' : '');
      } catch (e) { last = e.name === 'AbortError' ? 'isteklo vreme čekanja' : (e.message || 'nema veze'); }
      clearTimeout(tm);
      await sleep(1500);
    }
    await sleep(5000);
  }
  throw new Error('OpenStreetMap trenutno ne odgovara (' + last + ')');
}
/* Staze (way) sa geometrijom i relacije (imenovane staze) bez geometrije: manji odgovor, manje grešaka. */
async function fetchPistes(bb) {
  const b = bb.join(',');
  return parsePistes(await overpassJson('[out:json][timeout:60];way["piste:type"="downhill"](' + b + ');out tags geom;rel["piste:type"="downhill"](' + b + ');out body;'));
}
/* Ime mesta iz OpenStreetMap-a za dan van skijališta iz osm/: skijalište (landuse=winter_sports), inače opština. */
async function osmPlaceName(pts) {
  const c = corePts(pts), p = c[Math.floor(c.length / 2)];
  const j = await overpassJson('[out:json][timeout:25];is_in(' + p[0].toFixed(5) + ',' + p[1].toFixed(5) + ')->.a;(area.a["landuse"="winter_sports"]["name"];area.a["site"="piste"]["name"];area.a["boundary"="administrative"]["admin_level"="8"]["name"];);out tags;');
  const el = (j.elements || []).filter((e) => e.tags && e.tags.name), pick = (f) => el.find(f);
  const e = pick((x) => x.tags.landuse === 'winter_sports') || pick((x) => x.tags.site === 'piste') || pick((x) => x.tags.boundary === 'administrative');
  return e ? latin(e.tags.name) : '';
}
/* Trasa po OSM ključevima, za skijališta koja nisu u osm/ (npr. novo putovanje). */
async function linesByKeys(keys) {
  const w = keys.filter((k) => k[0] === 'w').map((k) => k.slice(1)), r = keys.filter((k) => k[0] === 'r').map((k) => k.slice(1));
  if (!w.length && !r.length) return null;
  const j = await overpassJson('[out:json][timeout:30];(' + (w.length ? 'way(id:' + w.join(',') + ');' : '') + (r.length ? 'rel(id:' + r.join(',') + ');way(r);' : '') + ');out geom;');
  const lines = j.elements.filter((e) => e.type === 'way' && Array.isArray(e.geometry)).map((e) => e.geometry.map((g) => [g.lat, g.lon]));
  return lines.length ? lines : null;
}
function parsePistes(j) {
  const els = (j && j.elements) || [], ways = new Map(), out = new Map(), inRel = new Set();
  const wname = (t) => latin(t['piste:name'] || t.name || t.ref || ''), low = (x) => String(x || '').trim().toLowerCase();
  for (const el of els) if (el.type === 'way' && Array.isArray(el.geometry)) ways.set(el.id, el);
  for (const el of els) {
    if (el.type !== 'relation') continue;
    const t = el.tags || {}, rname = latin(t.name || t['piste:name'] || t.ref || '');
    const mem = (el.members || []).filter((m) => m.type === 'way' && ways.has(m.ref)).map((m) => ways.get(m.ref));
    if (!mem.length) continue;
    /* Ture (Sellaronda, Grande Guerra…) idu preko mnogo staza sa svojim imenima: preskaču se, a delovi ostaju svoje staze. */
    const lines = mem.map((w) => w.geometry.map((g) => [g.lat, g.lon]));
    const len = lines.reduce((x, l) => x + l.reduce((y, q, i) => y + (i ? meters(l[i - 1], q) : 0), 0), 0);
    const other = new Set(mem.map((w) => low(wname(w.tags || {}))).filter((n) => n && n !== low(rname)));
    if (len > 12000 || other.size >= 3) continue;
    out.set('r' + el.id, {key: 'r' + el.id, name: rname, diff: t['piste:difficulty'] || '', lines: lines});
    mem.forEach((w) => { const n = low(wname(w.tags || {})); if (!n || n === low(rname)) inRel.add(w.id); });
  }
  for (const [id, el] of ways) {
    if (inRel.has(id)) continue;
    const t = el.tags || {};
    if (t.area === 'yes' || t['piste:type'] !== 'downhill') continue;
    out.set('w' + id, {key: 'w' + id, name: wname(t), diff: t['piste:difficulty'] || '', lines: [el.geometry.map((g) => [g.lat, g.lon])]});
  }
  return [...out.values()];
}
/* Staze iz repoa: osm/index.json navodi skijališta (okvir i fajl), a fajlove pravi GitHub Action iz Geofabrik izvoda,
   da pregledač ne zavisi od Overpass servera. Van tih skijališta ostaje Overpass. */
let OSMI = null; const OSMF = new Map();
async function repoJson(name) {
  const c = repoCfg();
  for (const u of [name, 'https://raw.githubusercontent.com/' + c.owner + '/' + c.repo + '/' + c.branch + '/' + name]) {
    try { const r = await fetch(u + '?v=' + Date.now(), {cache: 'no-store'}); if (r.ok) return await r.json(); } catch (e) { /* sledeći izvor */ }
  }
  return null;
}
async function osmIndex() {
  if (OSMI) return OSMI;
  const j = await repoJson('osm/index.json');
  OSMI = j && Array.isArray(j.regions) ? j.regions : [{id: 'dolomiti', name: 'Dolomiti Superski', bbox: [46.25, 11.40, 46.85, 12.45], file: 'osm/pistes-dolomiti.json'}];
  return OSMI;
}
async function osmRegion(reg) {
  if (!OSMF.has(reg.id)) { const j = await repoJson(reg.file); OSMF.set(reg.id, j && Array.isArray(j.pistes) ? j : false); }
  return OSMF.get(reg.id);
}
const inBox = (p, b) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
/* Skijalište u čijem okviru je većina tačaka dana (vožnja do skijališta se ne računa). */
async function regionOf(pts) {
  let best = null, bn = 0;
  for (const r of await osmIndex()) { let n = 0; for (const p of pts) if (inBox(p, r.bbox)) n++; if (n > bn) { bn = n; best = r; } }
  return best && bn >= pts.length * 0.5 ? best : null;
}
/* Tačke u krugu od 15 km oko medijane, da put autom ne raširi okvir za upit. */
function corePts(pts) {
  const med = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const c = [med(pts.map((p) => p[0])), med(pts.map((p) => p[1]))], k = pts.filter((p) => meters(p, c) <= 15000);
  return k.length ? k : pts;
}
async function pistesNear(pts) {
  const reg = await regionOf(pts), o = reg && await osmRegion(reg);
  if (o) {
    const bb = bboxOf(pts.filter((p) => inBox(p, reg.bbox)), 0.005);
    return o.pistes.filter((p) => p.l.some((line) => line.some((q) => inBox(q, bb)))).map((p) => ({key: p.k, name: latin(p.n), diff: p.d, lines: p.l}));
  }
  return fetchPistes(bboxOf(corePts(pts), 0.005));
}

/* Staza je vožena ako je spust prešao bar 60 % staze duže od 200 m (i bar 150 m po njoj) ili bar 600 m bilo koje staze;
   kratki spojevi i staze pored kojih se samo prošlo se ne broje. Prolaz = jedan spust (između dve žičare)
   koji je prešao bar 150 m staze ili trećinu kraće staze. Tačke su [lat, lon] ili [lat, lon, vreme]. */
function matchPistes(pistes, pts) {
  const tagged = []; let run = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[i - 1];
    if (p[3] != null) run = p[3];
    else if (q && (meters(p, q) > 250 || (p[2] && q[2] && p[2] - q[2] > 60000))) run++;
    tagged.push([p[0], p[1], run]);
  }
  const g = gridIndex(tagged), res = [];
  const near = (s) => {
    const i = Math.floor(s[0] / CELL), j = Math.floor(s[1] / CELL), out = new Set();
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { const c = g.get((i + di) + '|' + (j + dj)); if (c) for (const q of c) if (!out.has(q[2]) && meters(s, q) <= 30) out.add(q[2]); }
    return out;
  };
  for (const p of pistes) {
    let total = 0, hit = 0, hitLen = 0, len = 0; const per = new Map();
    for (const line of p.lines) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], L = meters(a, b), n = Math.max(1, Math.round(L / 20));
        len += L;
        for (let k = 0; k < n; k++) {
          const f = (k + 0.5) / n, rs = near([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
          total++; if (rs.size) { hit++; hitLen += L / n; rs.forEach((r) => per.set(r, (per.get(r) || 0) + L / n)); }
        }
      }
    }
    if ((len >= 200 && hit / total >= 0.6 && hitLen >= 150) || hitLen >= 600) {
      const runs = [...per.entries()].filter(([, l]) => l >= Math.min(150, len / 3)).map(([r]) => r);
      res.push({key: p.key, name: p.name, diff: p.diff, runs: runs.length ? runs : [[...per.entries()].sort((x, y) => y[1] - x[1])[0][0]]});
    }
  }
  return res;
}
/* Ista staza je u OpenStreetMap-u često podeljena na više delova sa istim imenom: grupiše ih po imenu i boji
   (novice i easy su obe plave). */
const gkey = (p) => (p.name ? p.name.trim().toLowerCase() : '#' + p.key) + '|' + diffCls(p.diff);
function groupPistes(ps) {
  const m = new Map();
  for (const p of ps) {
    const k = gkey(p), x = m.get(k) || m.set(k, {key: k, name: p.name, diff: p.diff, runs: new Set(), keys: new Set(), novo: true, n: 0}).get(k);
    (p.runs || []).forEach((r) => x.runs.add(r)); if (p.passes) x.n = Math.max(x.n, p.passes); if (p.key) x.keys.add(p.key);
    if (!p.novo) x.novo = false;
  }
  return [...m.values()].map((x) => ({name: x.name, diff: x.diff, passes: x.runs.size || x.n || 1, novo: x.novo, key: x.key, keys: [...x.keys]}));
}
/* Zbir po stazi (skijalište, ime i boja) za istoriju: prolazi, dani i prvi dan. */
function addNamed(acc, date, ps, resort) {
  acc.named = acc.named || {};
  const res = resort || 'Nepoznato skijalište';
  for (const gp of groupPistes(ps)) {
    if (!gp.name) continue;
    const k = res + '|' + gp.key;
    const r = acc.named[k] || (acc.named[k] = {name: gp.name, diff: gp.diff, resort: res, passes: 0, days: 0, first: date});
    r.passes += gp.passes; r.days += 1; if (date < r.first) r.first = date;
  }
}
/* Staze dana u istoriji čuvaju se sažeto: k = OSM ključ, n = ime, d = težina, r = spustovi u kojima je prođena. */
const packPs = (ps) => (ps || []).map((p) => ({k: p.key, n: p.name, d: p.diff, r: p.runs || []}));
const unpackPs = (ps) => (ps || []).map((p) => ({key: p.k, name: p.n, diff: p.d, runs: p.r}));
/* Zbirovi (vožene staze i staze po imenu) računaju se iznova iz dana, pa ponovni uvoz ili dodat dan ne dupliraju ništa. */
function rebuildAgg(ist) {
  const ridden = {}, acc = {};
  for (const d of ist.days || []) {
    if (!d.ps) continue;
    const ps = unpackPs(d.ps);
    ps.forEach((p) => { const r = ridden[p.key] || (ridden[p.key] = {name: p.name, diff: p.diff, first: d.date, count: 0}); r.count++; if (d.date < r.first) r.first = d.date; });
    addNamed(acc, d.date, ps, d.resort);
  }
  ist.ridden = ridden; ist.named = acc.named || {};
  const vm = (ist.days || []).filter((d) => d.vmax && d.vmax <= 110).sort((a, b) => b.vmax - a.vmax)[0];
  ist.totals = Object.assign({}, ist.totals, {vmax: vm ? {kmh: vm.vmax, date: vm.date, resort: vm.resort} : null});
  if ((ist.days || []).filter((d) => d.season === '2019/20').length >= 4) ist.missing = '';
}

/* ---------- GitHub: čitanje i upis fajla (organizator) ---------- */
async function ghGet(path) {
  const c = repoCfg(), api = 'https://api.github.com/repos/' + c.owner + '/' + c.repo + '/contents/' + path;
  const r = await fetch(api + '?ref=' + c.branch + '&t=' + Date.now(), {headers: ghHeaders(), cache: 'no-store'});
  if (r.status === 404) return {api: api, sha: undefined, text: null};
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || r.status);
  const j = await r.json();
  return {api: api, sha: j.sha, text: b64dec(j.content)};
}
/* Više upisa zaredom (dnevnik, istorija, obaveštenje) GitHub ponekad odbije sa 409 dok se prethodni commit ne „slegne”,
   pa se pokušava do 4 puta, sa kratkom pauzom. */
async function ghPut(path, text, message) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((ok) => setTimeout(ok, 1000 * attempt));
    const cur = await ghGet(path), c = repoCfg();
    const r = await fetch(cur.api, {method: 'PUT', headers: ghHeaders(), body: JSON.stringify({message: message, branch: c.branch, content: b64enc(text), sha: cur.sha})});
    if (r.ok) return;
    const msg = (await r.json().catch(() => ({}))).message || String(r.status);
    if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error('GitHub token nema pravo upisa u repo ' + c.repo + ' (' + msg + '). Na GitHub-u izmeni token: Repository access samo ' + c.repo + ', a Permissions, Contents: Read and write');
    if (r.status !== 409 || attempt === 3) throw new Error(msg);
  }
}
const sealPut = async (path, obj, msg) => ghPut(path, JSON.stringify(await SkiCrypto.seal(obj, S.dk), null, 0) + '\n', msg);

/* ---------- zaključavanje ---------- */
const KEY_STORE = 'ski-key';
const PATHS = {lock: 'lock.json', ist: 'me/istorija.enc.json', log: () => S.base + 'data/dnevnik.enc.json', priv: () => S.base + 'data/private.enc.json'};
function savedKey() { try { return localStorage.getItem(KEY_STORE); } catch (e) { return null; } }
function rememberKey(raw) { try { localStorage.setItem(KEY_STORE, raw); } catch (e) { /* bez pamćenja */ } }
function forgetKey() { try { localStorage.removeItem(KEY_STORE); } catch (e) { /* ništa */ } }

/* Vraća true kad je aplikacija otključana (ili nije zaključana). */
async function ensureUnlocked() {
  S.lock = await getJSON(PATHS.lock).catch(() => null);
  if (!S.lock) return true;
  const saved = savedKey();
  if (saved) {
    try { const k = await SkiCrypto.fromSaved(S.lock, saved); S.dk = k.key; S.dkRaw = k.raw; return true; } catch (e) { forgetKey(); }
  }
  return new Promise((resolve) => {
    $('#login').hidden = false; document.body.classList.add('locked');
    setTimeout(() => $('#login-pw').focus(), 50);
    $('#login-form').onsubmit = async (e) => {
      e.preventDefault();
      const pw = $('#login-pw').value, err = $('#login-err'), btn = $('#login-go');
      if (!pw) return;
      btn.disabled = true; err.textContent = 'Proveravam…';
      try {
        const k = await SkiCrypto.unlock(S.lock, pw);
        S.dk = k.key; S.dkRaw = k.raw;
        if ($('#login-remember').checked) rememberKey(k.raw);
        $('#login').hidden = true; document.body.classList.remove('locked'); err.textContent = '';
        resolve(true);
      } catch (x) { err.textContent = 'Pogrešna lozinka.'; btn.disabled = false; $('#login-pw').select(); }
    };
  });
}
async function loadPrivate() {
  S.priv = null; S.ist = null; S.log = null;
  if (!S.dk) return;
  const get = async (p) => { const box = await getJSON(p).catch(() => null); return box ? SkiCrypto.open(box, S.dk).catch(() => null) : null; };
  [S.priv, S.ist, S.log] = await Promise.all([get(PATHS.priv()), get(PATHS.ist), get(PATHS.log())]);
  if (S.priv && S.priv.base) S.trip.base = S.priv.base;
}

/* Postavljanje lozinke: smeštaj prelazi u šifrovan fajl i briše se iz javnih fajlova. */
async function setPassword(pw) {
  if (!isAdmin()) throw new Error('prvo se prijavi kao organizator');
  if (S.lock) {
    await ghPut(PATHS.lock, JSON.stringify(await SkiCrypto.rewrap(S.dkRaw, pw), null, 1) + '\n', 'Nova lozinka za aplikaciju');
    S.lock = await getJSON(PATHS.lock).catch(() => S.lock);
    rememberKey(S.dkRaw);
    return 'Lozinka je promenjena. Javi novu lozinku ekipi.';
  }
  const k = await SkiCrypto.create(pw);
  S.dk = k.key; S.dkRaw = k.raw;
  const base = S.trip.base || null;
  await sealPut(PATHS.priv(), {base: base}, 'Smeštaj u šifrovan fajl');
  await ghPut(PATHS.lock, JSON.stringify(k.lock, null, 1) + '\n', 'Lozinka za aplikaciju');
  const tp = S.base + 'trip.json', t = await ghGet(tp);
  if (t.text) { const tj = JSON.parse(t.text); delete tj.base; tj.sources = (tj.sources || []).filter((s) => !/evald/i.test(s.url || '') && !/evald/i.test(s.what || '')); await ghPut(tp, JSON.stringify(tj, null, 1) + '\n', 'Smeštaj uklonjen iz javnog trip.json'); }
  const gp = S.base + 'data/geo.json', g = await ghGet(gp);
  if (g.text) { const gj = JSON.parse(g.text).filter((x) => x.kind !== 'home'); await ghPut(gp, JSON.stringify(gj, null, 1) + '\n', 'Smeštaj uklonjen iz javnog geo.json'); }
  S.lock = k.lock; S.priv = {base: base};
  rememberKey(k.raw);
  return 'Aplikacija je zaključana. Javi lozinku ekipi.';
}

/* ---------- uvoz istorije (fajl koji je pripremio Claude) ---------- */
/* Fajl ima dane sa već prepoznatim stazama (isti postupak kao u aplikaciji), bez GPS tačaka. Ručne oznake društvo/porodica
   i dani dodati kasnije (GPX, dnevnik) ostaju. */
async function importHistory(file, status) {
  let imp;
  try { imp = JSON.parse(await file.text()); } catch (e) { throw new Error('fajl nije ispravan JSON (izaberi Ski-istorija-uvoz.json)'); }
  if (!imp || imp.kind !== 'ski-istorija-uvoz' || !Array.isArray(imp.days)) throw new Error('ovo nije fajl za uvoz istorije (izaberi Ski-istorija-uvoz.json)');
  if (!imp.days.some((d) => Array.isArray(d.ps))) throw new Error('ovo je stariji fajl za uvoz, bez staza za sva skijališta. Izaberi najnoviji Ski-istorija-uvoz.json');
  status('Spajam dane…');
  const prev = (S.ist && S.ist.days) || [], manual = new Map(prev.filter((d) => d.groupManual).map((d) => [d.date, d.group]));
  const dates = new Set(imp.days.map((d) => d.date));
  const days = imp.days.map((d) => Object.assign({}, d, manual.has(d.date) ? {group: manual.get(d.date), groupManual: true} : {}))
    .concat(prev.filter((d) => !dates.has(d.date) && d.src && d.ps)) /* dan dodat starijom verzijom (bez staza) se dodaje ponovo */
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const ist = {v: 2, owner: imp.owner || 'Miloš', missing: imp.missing || '', updated: new Date().toISOString(), source: imp.source, note: imp.note, totals: imp.totals, seasons: imp.seasons, resorts: imp.resorts, days: days};
  rebuildAgg(ist);
  status('Objavljujem šifrovanu istoriju…');
  S.pendingIst = ist;
  await sealPut(PATHS.ist, ist, 'Istorija skijanja (šifrovano)');
  S.ist = ist; S.pendingIst = null;
  return {n: Object.keys(ist.named).length, days: days.length, kept: days.length - imp.days.length};
}

/* ---------- dani iz GPX-a (jedan ili više fajlova odjednom) ---------- */
/* Oznaka društvo/porodica pripada putovanju: novi dan dobija oznaku najbližeg dana sa istog puta (razmak do 2 dana), inače društvo. */
function groupNear(days, date) {
  const t = Date.parse(date); let best = null, bd = 3;
  for (const d of days || []) { if (d.date === date) continue; const dd = Math.abs(Date.parse(d.date) - t) / 864e5; if (dd <= 2 && dd < bd) { bd = dd; best = d; } }
  return best && best.group ? best.group : 'drustvo';
}
const seasonOf = (d) => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return m >= 9 ? y + '/' + String(y + 1).slice(2) : (y - 1) + '/' + String(y).slice(2); };
async function readGpx(file) {
  const g = parseGpx(await file.text());
  const desc = descent(g.pts);
  if (desc.length < 30) throw new Error('u ovom GPX-u nema spustova');
  let kmAll = 0;
  for (let i = 1; i < g.pts.length; i++) { const a = g.pts[i - 1], c = g.pts[i]; if (c.t - a.t < 120000) kmAll += meters([a.lat, a.lon], [c.lat, c.lon]) / 1000; }
  const sr = slopesRuns(g);
  const rid = sr ? desc.map((p) => { const r = sr.spans.find((x) => p.t >= x[0] && p.t <= x[1]); return r ? r[2] : -1; }) : runIds(desc, g.pts);
  if (sr) for (let i = 0; i < rid.length; i++) if (rid[i] < 0) rid[i] = i ? rid[i - 1] : 0;
  return {file: file.name, g: g, sr: sr, desc: desc, rid: rid, dp: desc.map((p, i) => [p.lat, p.lon, p.t, rid[i]]), kmAll: kmAll, hours: (g.pts[g.pts.length - 1].t - g.pts[0].t) / 3.6e6,
    date: new Date(g.pts[0].t).toLocaleDateString('en-CA', {timeZone: 'Europe/Rome'})};
}
/* Čita sve fajlove, sortira po datumu, izbacuje duple datume i prepoznaje staze; dan u nizu vidi staze prethodnih dana. */
async function analyzeDays(files, status, keep) {
  const items = [], skipped = [];
  for (const f of files) {
    status('Čitam ' + f.name + '…');
    try { items.push(await readGpx(f)); } catch (e) { skipped.push(f.name + ': ' + (e.message || e)); }
  }
  items.sort((a, b) => (a.date < b.date ? -1 : 1));
  const uniq = [];
  for (const it of items) {
    if (uniq.some((u) => u.date === it.date)) skipped.push(day(it.date) + ' je izabran više puta, uzet je jedan fajl');
    else if (keep && !keep(it.date)) skipped.push(day(it.date) + ' nije sa ovog putovanja, dodaj ga u Istoriji skijanja (Dodaj dane)');
    else uniq.push(it);
  }
  const ridden = (S.ist && S.ist.ridden) || {}, batch = [], out = [];
  for (const it of uniq) {
    status('Prepoznajem staze: ' + day(it.date) + '…');
    let got = [], pisteErr = null;
    try { got = matchPistes(await pistesNear(it.dp), it.dp); } catch (e) { pisteErr = e.message || String(e); }
    const prior = ((S.log && S.log.days) || []).filter((d) => d.date < it.date).flatMap((d) => d.pistes);
    const isNew = await noveltyFor(it.dp, it.date, ridden, prior, batch);
    const ps = got.map((p) => ({key: p.key, name: p.name, diff: p.diff, runs: p.runs, passes: p.runs.length, novo: isNew(p)}))
      .sort((a, b) => (b.novo - a.novo) || (a.name ? 0 : 1) - (b.name ? 0 : 1) || a.name.localeCompare(b.name));
    got.forEach((p) => batch.push({key: p.key, name: p.name, diff: p.diff}));
    const reg = await regionOf(it.dp).catch(() => null);
    const resort = reg ? reg.name : slopesResort(it.g.name) || await osmPlaceName(it.dp).catch(() => '');
    out.push(Object.assign({date: it.date, slopes: it.g.name, resort: resort, areas: areasOf(it.dp), pistes: ps, pisteErr: pisteErr, kmAll: Math.round(it.kmAll * 10) / 10, hours: Math.round(it.hours * 10) / 10}, dayStats(it.desc, it.rid), it.sr ? it.sr.stats : {}, it.sr ? {kmAll: it.sr.stats.km} : {}));
  }
  return {days: out, skipped: skipped};
}
const speedTxt = (d) => (d.src === 'slopes' ? 'najveća brzina ' + String(d.vmax).replace('.', ',') + ' km/h' : 'najveća brzina oko ' + d.vmax + ' km/h');
const stripDay = (d) => { const x = Object.assign({}, d); delete x.kmAll; delete x.hours; delete x.pisteErr; delete x.resort; return x; };
async function saveDays(list, notify) {
  const log = S.log || {v: 1, trip: S.trip.id, days: []}, dates = new Set(list.map((d) => d.date));
  log.days = log.days.filter((x) => !dates.has(x.date)).concat(list.map(stripDay)).sort((a, b) => (a.date < b.date ? -1 : 1));
  log.updated = new Date().toISOString();
  const label = list.length === 1 ? list[0].date : list[0].date + '…' + list[list.length - 1].date;
  await sealPut(PATHS.log(), log, 'Dnevnik ' + label + ' (šifrovano)');
  S.log = log;
  if (S.ist) {
    const v2 = S.trip.v === 2, grp = v2 && S.trip.profil === 'porodica' ? 'porodica' : 'drustvo';
    for (const d of list) {
      const res = v2 ? ((d.areas && d.areas.length ? shortName(areaName(d.areas[0])) : '') || d.resort || S.trip.region) : (S.trip.region || 'Dolomiti Superski');
      const x = {date: d.date, season: seasonOf(d.date), resort: res, km: d.kmAll, vmax: d.vmax <= 110 ? Math.round(d.vmax) : null, vert: d.vert, hours: d.hours, group: grp, src: 'dnevnik', ps: packPs(d.pistes)};
      const i = S.ist.days.findIndex((y) => y.date === d.date);
      if (i < 0) S.ist.days.push(x); else if (S.ist.days[i].src) S.ist.days[i] = Object.assign(x, {group: S.ist.days[i].group, groupManual: S.ist.days[i].groupManual}); else S.ist.days[i].ps = x.ps;
    }
    S.ist.days.sort((a, b) => (a.date < b.date ? -1 : 1)); rebuildAgg(S.ist); S.ist.updated = new Date().toISOString();
    await sealPut(PATHS.ist, S.ist, 'Istorija: dan iz dnevnika ' + label + ' (šifrovano)');
  }
  /* Dan je već upisan; ako obaveštenje ne uspe, javlja se posebno (vraća razlog), a dnevnik ostaje sačuvan. */
  if (notify) {
    try {
      const lines = list.map((d) => { const gp = groupPistes(d.pistes), nw = gp.filter((p) => p.novo && p.name); return day(d.date) + ': ' + pl(gp.length, 'staza', 'staze', 'staza') + ', ' + pl(gp.filter((p) => p.novo).length, 'nova', 'nove', 'novih') + (nw.length ? ' (' + nw.slice(0, 8).map((p) => p.name).join(', ') + ')' : '') + '.'; });
      await ghPut(S.base + 'data/notify.json', JSON.stringify({id: new Date().toISOString(), title: 'Dnevnik ' + (list.length === 1 ? day(list[0].date) : pl(list.length, 'dan', 'dana', 'dana')), message: lines.join('\n').slice(0, 900), tags: ['skier', 'memo'], priority: 3, click: 'https://misacrni.github.io/Ski/#dnevnik'}, null, 1) + '\n', 'Obaveštenje: dnevnik ' + label);
    } catch (e) { return {notifyError: e.message || String(e)}; }
  }
  return {};
}
/* Prošli dani u istoriju (npr. dani koji fale na Stravi). Dan koji već postoji se preskače. */
async function addHistoryDays(files, status) {
  if (!S.ist) throw new Error('prvo uvezi istoriju');
  const r = await analyzeDays(files, status), added = [], replaced = [];
  for (const d of r.days) {
    const i = S.ist.days.findIndex((x) => x.date === d.date), old = i >= 0 ? S.ist.days[i] : null;
    if (old && !old.src) { r.skipped.push(day(d.date) + ' već postoji u istoriji (iz Strave)'); continue; }
    const x = {date: d.date, season: seasonOf(d.date), resort: d.resort || 'Nepoznato skijalište', km: d.kmAll, vmax: d.vmax <= 110 ? Math.round(d.vmax) : null, vert: d.vert, hours: d.hours,
      group: old ? old.group : groupNear(S.ist.days, d.date), src: old ? old.src : 'gpx', ps: packPs(d.pistes)};
    if (old && old.groupManual) x.groupManual = true;
    if (old) { S.ist.days[i] = x; replaced.push(d); } else { S.ist.days.push(x); added.push(d); }
  }
  if (added.length || replaced.length) {
    S.ist.days.sort((a, b) => (a.date < b.date ? -1 : 1)); rebuildAgg(S.ist);
    S.ist.updated = new Date().toISOString();
    status('Objavljujem šifrovanu istoriju…');
    await sealPut(PATHS.ist, S.ist, 'Istorija: ' + pl(added.length + replaced.length, 'dan', 'dana', 'dana') + ' iz GPX-a (šifrovano)');
  }
  return {added: added, replaced: replaced, skipped: r.skipped};
}

/* Dan bez prepoznatog skijališta (GPX bez imena skijališta): skijalište se nađe po stazama, u fajlovima iz osm/. */
const unknownResort = (d) => !d.resort || d.resort === 'Nepoznato skijalište';
async function regionByKeys(keys) {
  const want = new Set(keys); let best = null, bn = 0;
  for (const r of await osmIndex()) {
    const o = await osmRegion(r); if (!o) continue;
    const n = o.pistes.reduce((x, p) => x + (want.has(p.k) ? 1 : 0), 0);
    if (n > bn) { bn = n; best = r; }
  }
  return best;
}
async function repairResorts() {
  let n = 0;
  for (const d of S.ist.days) {
    if (!unknownResort(d) || !d.ps || !d.ps.length) continue;
    const keys = d.ps.map((p) => p.k), r = await regionByKeys(keys);
    let name = r ? r.name : '';
    if (!name) { const ls = await linesByKeys(keys).catch(() => null); if (ls) name = await osmPlaceName(ls.flat()).catch(() => ''); }
    if (!name) continue;
    d.resort = name; n++;
  }
  if (n) { rebuildAgg(S.ist); S.ist.updated = new Date().toISOString(); await sealPut(PATHS.ist, S.ist, 'Istorija: prepoznato skijalište za ' + pl(n, 'dan', 'dana', 'dana') + ' (šifrovano)'); }
  return n;
}
/* Kad organizator otvori aplikaciju, dani bez skijališta se dopune sami. */
async function autoRepair() {
  if (!S.ist || !S.dk || !isAdmin() || !(S.ist.days || []).some((d) => unknownResort(d) && d.ps && d.ps.length)) return;
  try { const n = await repairResorts(); if (n) { renderHistory(true, true); renderProfile(); toast('Skijalište je prepoznato za ' + pl(n, 'dan', 'dana', 'dana') + '.'); } } catch (e) { /* pokušaće ponovo sledeći put */ }
}

/* Dnevnik je za dane putovanja; dani van tog perioda idu u istoriju. */
const inTrip = (date) => !S.trip || !S.trip.dates || (date >= (S.trip.dates.travel || S.trip.dates.from) && date <= S.trip.dates.to);
const outsideTrip = (days) => (days || []).filter((d) => !inTrip(d.date));
async function removeDay(date) {
  if (!S.log) return;
  S.log.days = S.log.days.filter((d) => d.date !== date); S.log.updated = new Date().toISOString();
  const inIst = S.ist && S.ist.days.some((d) => d.date === date && d.src === 'dnevnik');
  if (inIst) { S.ist.days = S.ist.days.filter((d) => !(d.date === date && d.src === 'dnevnik')); rebuildAgg(S.ist); S.ist.updated = new Date().toISOString(); }
  try {
    await sealPut(PATHS.log(), S.log, 'Dnevnik: obrisan ' + date + ' (šifrovano)');
    if (inIst) await sealPut(PATHS.ist, S.ist, 'Istorija: obrisan ' + date + ' (šifrovano)');
    renderJournal(); toast('Dan je obrisan iz dnevnika.');
  }
  catch (x) { toast('Nije obrisano: ' + (x.message || x)); }
}
async function moveToHistory() {
  if (!S.ist) { toast('Prvo uvezi istoriju.'); return; }
  const out = outsideTrip(S.log && S.log.days), have = new Set((S.ist.days || []).map((d) => d.date));
  for (const d of out) {
    if (!have.has(d.date)) {
      const resort = slopesResort(d.slopes) || (d.areas && d.areas.length ? 'Dolomiti Superski' : 'Nepoznato skijalište');
      S.ist.days.push({date: d.date, season: seasonOf(d.date), resort: resort, km: d.km, vmax: d.vmax <= 110 ? Math.round(d.vmax) : null, vert: d.vert, hours: null, group: groupNear(S.ist.days, d.date), src: 'gpx', ps: packPs(d.pistes)});
    }
  }
  S.ist.days.sort((a, b) => (a.date < b.date ? -1 : 1)); rebuildAgg(S.ist);
  S.ist.updated = new Date().toISOString();
  S.log.days = S.log.days.filter((d) => inTrip(d.date)); S.log.updated = new Date().toISOString();
  try {
    await sealPut(PATHS.ist, S.ist, 'Istorija: dani prebačeni iz dnevnika (šifrovano)');
    await sealPut(PATHS.log(), S.log, 'Dnevnik: uklonjeni dani van putovanja (šifrovano)');
    renderJournal(); renderProfile(); toast('Dani su prebačeni u istoriju.');
  } catch (x) { toast('Nije uspelo: ' + (x.message || x)); }
}

/* ---------- prikaz ---------- */
const nf = (x) => Number(x).toLocaleString('sr-Latn-RS');
/* Srpski oblici: 1 staza, 2 staze, 5 staza. */
function pl(n, one, few, many) { const a = Math.abs(n) % 10, b = Math.abs(n) % 100; return n + ' ' + (a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many); }
const kids = (arr) => arr.filter((x) => x != null && x !== false);
/* Dugme koje odmah otvara prijavu organizatora, da se ne traži na dnu stranice. */
const orgBtn = () => h('button', {type: 'button', class: 'btn small', onclick: () => { $('#admin-token').value = ''; openDlg('#admin-dialog'); }}, 'Prijavi se kao organizator');
const areaLabel = (id) => (AREA_REF[id] || (S.trip && S.trip.v === 2) ? shortName(areaName(id)) : id);
const pisteName = (n) => (!n ? 'bez naziva' : /^\d+[a-z]?$/i.test(n.trim()) ? 'Staza ' + n.trim() : n);
function pisteChip(p, ctx) {
  const n = p.passes || 1, tip = diffName(p.diff) + ', ' + pl(n, 'prolaz', 'prolaza', 'prolaza') + (p.days > 1 ? ' u ' + pl(p.days, 'dan', 'dana', 'dana') : '');
  const inner = [h('i', {'aria-hidden': 'true'}), h('span', {class: 'x'}, n + '×'), pisteName(p.name), p.novo ? h('b', null, ' novo') : null];
  if (!ctx) return h('span', {class: 'piste ' + diffCls(p.diff), title: tip}, ...inner);
  const b = h('button', {type: 'button', class: 'piste ' + diffCls(p.diff), title: tip + '. Prikaži na mapi'}, ...inner);
  b.addEventListener('click', () => showPiste(p, ctx, b));
  return b;
}
/* Staze grupisane po imenu i boji, rangirane po broju prolaza; bez imena se samo broje. */
/* ctx = {resort}: staze se mogu prikazati na mapi (dnevnik i istorija). */
function pisteList(ps, grouped, ctx) {
  const gs = grouped ? ps : groupPistes(ps), named = gs.filter((p) => p.name).sort((a, b) => (b.passes - a.passes) || a.name.localeCompare(b.name, 'sr')), unnamed = gs.length - named.length;
  return h('div', {class: 'pistes'}, ...named.map((p) => pisteChip(p, ctx)), unnamed ? h('span', {class: 'na small'}, '+ ' + unnamed + ' bez naziva u OpenStreetMap-u') : null);
}

/* Zbir po grupi (društvo ili porodica): medijana i raspon 25–75 % visinske razlike i najveće brzine. */
function groupStats(days, g) {
  const ds = (days || []).filter((d) => d.group === g), q = (a, p) => a.length ? a[Math.floor(p * (a.length - 1))] : null;
  const v = ds.filter((d) => d.vert && d.hours >= 3).map((d) => d.vert).sort((a, b) => a - b);
  const h = ds.filter((d) => d.hours >= 3).map((d) => d.hours).sort((a, b) => a - b);
  const m = ds.filter((d) => d.vmax).map((d) => d.vmax).sort((a, b) => a - b);
  return {days: ds.length, v25: q(v, 0.25), v50: q(v, 0.5), v75: q(v, 0.75), h50: q(h, 0.5), m25: q(m, 0.25), m75: q(m, 0.75), mmax: m.length ? m[m.length - 1] : null};
}
const round100 = (x) => Math.round(x / 100) * 100;

/* ---------- nove staze ---------- */
/* Centar svakog dela staze u skijalištu dana (fajl iz osm/), za proveru po imenu. */
const CENT = new Map();
async function keyCenters(pts) {
  const reg = await regionOf(pts).catch(() => null), o = reg && await osmRegion(reg);
  if (!o) return new Map();
  if (!CENT.has(reg.id)) {
    const m = new Map();
    for (const p of o.pistes) { const q = p.l.flat(); let la = 0, lo = 0; q.forEach((x) => { la += x[0]; lo += x[1]; }); m.set(p.k, [la / q.length, lo / q.length]); }
    CENT.set(reg.id, m);
  }
  return CENT.get(reg.id);
}
/* Staza je nova ako nijedan njen deo nije ranije vožen. Ista imena se poklapaju samo na istom mestu (do 3 km), jer npr. „Panoramica“
   postoji i u Campigliu i u Obereggenu, a staze sa brojem postoje u mnogo skijališta. */
async function noveltyFor(pts, date, ridden, prior, batch) {
  const cent = await keyCenters(pts);
  const seen = new Set([...Object.entries(ridden).filter(([, r]) => r.first < date).map(([k]) => k), ...prior.map((p) => p.key), ...batch.map((p) => p.key)]);
  const byName = new Map();
  const addName = (k, p) => { if (!p.name || !cent.has(k)) return; const g = gkey(p); (byName.get(g) || byName.set(g, []).get(g)).push(cent.get(k)); };
  Object.entries(ridden).forEach(([k, r]) => { if (r.first < date) addName(k, r); });
  prior.forEach((p) => addName(p.key, p)); batch.forEach((p) => addName(p.key, p));
  return (p) => {
    if (seen.has(p.key)) return false;
    const c = cent.get(p.key), same = p.name && byName.get(gkey(p));
    return !(c && same && same.some((x) => meters(x, c) <= 3000));
  };
}
/* Dani u dnevniku sačuvani ranijim pravilom: nove staze se preračunaju kad organizator otvori aplikaciju. */
async function autoRenovo() {
  if (!S.log || !S.dk || !isAdmin() || !(S.log.days || []).length || S.log.novo_v === 2) return;
  try {
    const ridden = (S.ist && S.ist.ridden) || {}, days = S.log.days.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    let changed = 0;
    for (const d of days) {
      const keys = d.pistes.map((p) => p.key), reg = await regionByKeys(keys).catch(() => null), o = reg && await osmRegion(reg);
      const pts = o ? o.pistes.filter((p) => keys.includes(p.k)).map((p) => p.l[0][0]) : [];
      if (!pts.length) continue;
      const isNew = await noveltyFor(pts, d.date, ridden, days.filter((x) => x.date < d.date).flatMap((x) => x.pistes), []);
      d.pistes.forEach((p) => { const n = isNew(p); if (n !== p.novo) { p.novo = n; changed++; } });
    }
    S.log.novo_v = 2;
    if (!changed) return;
    S.log.updated = new Date().toISOString();
    await sealPut(PATHS.log(), S.log, 'Dnevnik: nove staze preračunate (šifrovano)');
    renderJournal(); toast('Nove staze u dnevniku su preračunate.');
  } catch (e) { /* pokušaće ponovo sledeći put */ }
}

/* ---------- staza na mapi ---------- */
/* OSM ključevi staze iz istorije: delovi koje si zaista vozio na tom skijalištu (iz staza po danu). */
function keysFromHistory(resort, gk) {
  const out = new Set();
  for (const d of (S.ist && S.ist.days) || []) {
    if ((d.resort || '') !== resort || !d.ps) continue;
    for (const p of unpackPs(d.ps)) if (gkey(p) === gk) out.add(p.key);
  }
  return [...out];
}
/* Trasa iz fajlova u osm/: prvo skijalište po imenu, pa ostala. Ako se ključevi promene posle novog preuzimanja, traži po imenu i boji. */
async function pisteLines(keys, gk, resort) {
  const regs = (await osmIndex()).slice().sort((a, b) => (b.name === resort) - (a.name === resort));
  const want = new Set(keys);
  for (const r of regs) {
    const o = await osmRegion(r); if (!o) continue;
    const hit = o.pistes.filter((p) => want.has(p.k));
    if (hit.length) return {region: r, lines: hit.flatMap((p) => p.l)};
  }
  const r = regs.find((x) => x.name === resort), o = r && await osmRegion(r);
  const byName = o ? o.pistes.filter((p) => gkey({name: latin(p.n), diff: p.d, key: p.k}) === gk) : [];
  return byName.length ? {region: r, lines: byName.flatMap((p) => p.l)} : null;
}
const PISTE_COLOR = {blue: '#2f6fb3', red: '#d7263d', black: '#1b1b1f'};
async function showPiste(p, ctx, btn) {
  if (!S.map || !window.L) { toast('Mapa nije učitana.'); return; }
  const gk = p.key && p.key.includes('|') ? p.key : gkey(p);
  const keys = p.keys && p.keys.length ? p.keys : keysFromHistory(ctx.resort, gk);
  btn.disabled = true;
  let f = null;
  try {
    f = await pisteLines(keys, gk, ctx.resort);
    if (!f && keys.length) { toast('Učitavam trasu iz OpenStreetMap-a…'); const ls = await linesByKeys(keys); f = ls ? {region: {name: ctx.resort}, lines: ls} : null; }
  } catch (e) { f = null; } finally { btn.disabled = false; }
  if (!f) { toast('Trasa ove staze nije u podacima aplikacije.'); return; }
  if (S.pisteLayer) S.map.removeLayer(S.pisteLayer);
  const col = PISTE_COLOR[diffCls(p.diff)] || '#5d6b80';
  S.pisteLayer = L.layerGroup([L.polyline(f.lines, {color: '#fff', weight: 10, opacity: 0.9}), L.polyline(f.lines, {color: col, weight: 5, opacity: 1})]).addTo(S.map);
  const box = $('#map-piste');
  const back = h('button', {type: 'button', class: 'btn ghost small'}, 'Nazad na listu');
  back.addEventListener('click', () => { btn.scrollIntoView({block: 'center'}); btn.focus({preventScroll: true}); });
  const home = h('button', {type: 'button', class: 'btn ghost small'}, 'Nazad na skijališta');
  home.addEventListener('click', () => { if (S.pisteLayer) S.map.removeLayer(S.pisteLayer); S.pisteLayer = null; box.hidden = true; mapHome(); });
  box.replaceChildren(h('span', {class: 'piste ' + diffCls(p.diff)}, h('i', {'aria-hidden': 'true'}), pisteName(p.name)),
    h('span', {class: 'na'}, diffName(p.diff) + ', ' + (ctx.resort || f.region.name) + ', ' + pl(p.passes || 1, 'prolaz', 'prolaza', 'prolaza')), back, home);
  box.hidden = false;
  $('#mapa').scrollIntoView({block: 'start'});
  S.map.invalidateSize();
  S.map.fitBounds(L.latLngBounds(f.lines.flat()), {padding: [36, 36], maxZoom: 15});
}

function renderJournal() {
  const locked = !!S.lock, admin = isAdmin(), open = !!S.dk;
  const show = open || admin;
  const nlog = ((S.log && S.log.days) || []).length, early = S.trip && S.trip.dates && today() < (S.trip.dates.travel || S.trip.dates.from);
  $('#dnevnik').hidden = !show || (!nlog && (!admin || early)); $('#moja-istorija').hidden = !show;
  if (!show) return;
  renderLog(open, admin); renderHistory(open, admin);
  renderLockBox(locked, admin);
}

function renderLog(open, admin) {
  const el = $('#log-body'), days = (S.log && S.log.days) || [];
  $('#log-add').hidden = !(admin && open);
  if (!open) { el.replaceChildren(h('p', {class: 'note'}, 'Dnevnik i istorija su lični podaci i čuvaju se samo šifrovani. Prvo postavi lozinku za aplikaciju, u delu Organizator na dnu.')); return; }
  if (!days.length) { el.replaceChildren(...kids([h('p', {class: 'note'}, admin ? 'Posle dana skijanja izvezi dan iz Slopesa kao GPX (Active Time) i tapni Dodaj dane. Može i više fajlova odjednom. Aplikacija prepozna staze, izbroji prolaze i označi nove.' : 'Još nema upisanih dana. Dane dodaje organizator, na uređaju na kom je prijavljen GitHub tokenom.'), admin ? null : orgBtn()])); return; }
  const out = outsideTrip(days);
  const warn = admin && out.length ? h('div', {class: 'banner'}, h('span', null, 'Ovi dani nisu sa ovog putovanja (' + out.map((d) => day(d.date)).join(', ') + '), mesto im je u Istoriji skijanja.'), h('button', {type: 'button', class: 'btn small', onclick: moveToHistory}, 'Prebaci u istoriju')) : null;
  el.replaceChildren(...kids([warn]), ...days.slice().reverse().map((d) => {
    const gp = groupPistes(d.pistes), nw = gp.filter((p) => p.novo && p.name), gn = gp.filter((p) => p.name);
    const stat = (l, v) => h('div', null, h('small', null, l), h('strong', null, v));
    return h('article', {class: 'card logday'},
      h('div', {class: 'log-head'}, h('h3', null, dayLabel(d.date)), h('span', {class: 'na'}, d.areas.map(areaLabel).join(', '))),
      h('div', {class: 'stats'}, stat('Staze', String(gn.length)), stat('Nove', String(nw.length)), stat('Spust', nf(d.km) + ' km'), stat('Visinska razlika', nf(d.vert) + ' m')),
      h('p', {class: 'small na'}, pl(d.runs, 'spust', 'spusta', 'spustova') + ', ' + speedTxt(d) + (d.longest ? ', najduži spust ' + nf(Math.round(d.longest / 100) / 10) + ' km' : '')),
      nw.length ? h('div', null, h('h4', null, 'Nove staze'), pisteList(nw, true, {resort: S.trip.region})) : h('p', {class: 'note'}, 'Tog dana nijedna nova staza.'),
      h('details', {class: 'sec-det'}, h('summary', null, 'Sve staze tog dana (' + gp.length + ')'), pisteList(gp, true, {resort: S.trip.region})),
      admin ? h('div', {class: 'j-tools'}, h('button', {type: 'button', class: 'btn ghost small', onclick: () => removeDay(d.date)}, 'Obriši iz dnevnika')) : null);
  }));
}

function renderHistory(open, admin) {
  const el = $('#hist-body'), I = S.ist;
  $('#hist-import').hidden = !(admin && open); $('#hist-add').hidden = !(admin && open && S.ist);
  if (!open) { el.replaceChildren(); return; }
  if (!I) { el.replaceChildren(...kids([h('p', {class: 'note'}, admin ? 'Tapni Uvezi istoriju i izaberi fajl Ski-istorija-uvoz.json koji je pripremio Claude. U njemu su dani i već prepoznate staze sa svih skijališta, bez GPS tačaka, a u repo ide samo šifrovano.' : 'Istorija još nije uvezena. Uvoz radi organizator: prijavi se GitHub tokenom, pa se ovde pojavi dugme Uvezi istoriju.'), admin ? null : orgBtn()])); return; }
  const T = I.totals || {}, rid = Object.values(I.ridden || {}), ds = I.days || [];
  const nDays = ds.length || T.days || 0, nSeasons = ds.length ? new Set(ds.map((d) => d.season)).size : (T.seasons || 0), nKm = ds.length ? Math.round(ds.reduce((x, d) => x + (d.km || 0), 0)) : (T.km || 0);
  const nm = I.named ? Object.values(I.named).map((r) => ({name: r.name, diff: r.diff, passes: r.passes, days: r.days, resort: r.resort || 'Dolomiti Superski'})) : [];
  const nmDiff = (k) => nm.filter((r) => diffCls(r.diff) === k).length;
  $('#hist-sub').textContent = (I.owner || '') + (I.seasons && I.seasons.length ? ', od sezone ' + I.seasons[I.seasons.length - 1].season : '');
  const big = (n, l) => h('div', {class: 'big'}, h('strong', null, n), h('small', null, l));
  const parts = [
    h('div', {class: 'bigs'}, big(nf(nDays), 'dana na snegu'), big(String(nSeasons), 'sezona'), big(nf(nKm), 'km'), big(T.vmax ? T.vmax.kmh + ' km/h' : '—', 'najbrže')),
    h('details', {class: 'sec-det grp-det'}, h('summary', null, 'Društvo i porodica'), groupBlock(I.days)),
    seasonTrips(I, admin),
    I.missing ? h('p', {class: 'small na'}, I.missing) : null,
    nm.length ? null : h('p', {class: 'small na'}, 'Vožene staze još nisu prepoznate. Uvezi najnoviji Ski-istorija-uvoz.json.'),
    T.vmax ? h('p', {class: 'small na'}, 'Najveća brzina: ' + T.vmax.resort + ', ' + day(T.vmax.date) + ' Vrednosti preko 110 km/h su izbačene kao GPS greške.') : null,
  ];
  el.replaceChildren(...kids(parts));
  fillResortLines();
}
/* U putovanju: red sa podacima o skijalištu iz kataloga i vezom na njega. */
function fillResortLines() {
  const names = [...new Set([...document.querySelectorAll('.rs-line[data-resort]')].map((e) => e.dataset.resort))];
  if (names.length) resortMatch(names).then((M) => {
    document.querySelectorAll('.rs-line[data-resort]').forEach((el) => {
      const a = M.get(el.dataset.resort); if (!a) return;
      el.replaceChildren(h('span', null, h('b', null, el.dataset.resort), ' · ' + zemlja(a.country) + ' · ' + nf(a.vmin) + '–' + nf(a.vmax) + ' m · ' + Math.round(a.km) + ' km staza '),
        h('button', {type: 'button', class: 'linkbtn', onclick: () => openInKatalog(a.id, a.name)}, 'U katalogu'));
    });
  }).catch(() => {});
  if (typeof katMine === 'function') katMine();
}

/* Staze po skijalištu; skijališta poređana po broju prolaza. */
function resortGroups(nm) {
  const by = new Map();
  nm.forEach((r) => (by.get(r.resort) || by.set(r.resort, []).get(r.resort)).push(r));
  return [...by.entries()].sort((a, b) => b[1].reduce((x, r) => x + r.passes, 0) - a[1].reduce((x, r) => x + r.passes, 0));
}
/* Sezone i skijališta računaju se iz dana, pa prate ručne oznake društvo/porodica. */
function seasonChips(I) {
  const days = I.days || [];
  if (!days.length) return (I.seasons || []).map((s) => ({season: s.season, days: s.days, km: s.km, vmax: s.vmax, chips: s.resorts}));
  const by = new Map();
  days.forEach((d) => {
    const s = by.get(d.season) || by.set(d.season, {season: d.season, days: 0, km: 0, vmax: 0, c: new Map()}).get(d.season);
    s.days++; s.km += d.km || 0; if (d.vmax > s.vmax) s.vmax = d.vmax;
    const k = d.resort + '|' + (d.group || 'drustvo'); s.c.set(k, (s.c.get(k) || 0) + 1);
  });
  return [...by.values()].sort((a, b) => (a.season < b.season ? 1 : -1)).map((s) => ({season: s.season, days: s.days, km: Math.round(s.km), vmax: s.vmax || null,
    chips: [...s.c.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({name: k.split('|')[0], group: k.split('|')[1], days: n}))}));
}
/* Putovanja: uzastopni dani (razmak do 2 dana) čine jedno putovanje; oznaka društvo/porodica se menja za ceo put. */
function tripsOf(days) {
  const ds = (days || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1)), out = [];
  for (const d of ds) {
    const last = out[out.length - 1], prev = last && last.days[last.days.length - 1];
    if (last && (Date.parse(d.date) - Date.parse(prev.date)) / 864e5 <= 2) last.days.push(d); else out.push({days: [d]});
  }
  return out.reverse().map((t) => {
    const g = new Set(t.days.map((d) => d.group || 'drustvo'));
    const res = [...new Set(t.days.map((d) => d.resort))];
    return {days: t.days, from: t.days[0].date, to: t.days[t.days.length - 1].date, resorts: res, group: g.size > 1 ? 'mix' : [...g][0], vert: t.days.reduce((x, d) => x + (d.vert || 0), 0)};
  });
}
/* Skijališta iz istorije sa podacima iz kataloga (OpenSkiMap): po zemljama, u zemlji po visini vrha.
   Ime iz istorije se vezuje za katalog preko okvira skijališta iz osm/index.json, a inače po imenu. */
async function resortMatch(names) {
  const [cat, regs] = await Promise.all([loadCatalog(), osmIndex()]);
  const out = new Map();
  for (const name of names) {
    const n = norm(name), reg = regs.find((r) => norm(r.name) === n);
    let c = reg ? cat.filter((a) => a.km > 0 && inBox([a.lat, a.lon], reg.bbox)) : [];
    if (!c.length && n.length >= 4) c = cat.filter((a) => a.km > 0 && (a.q.includes(n) || (norm(a.name).length >= 5 && n.includes(norm(a.name)))));
    if (c.length) out.set(name, c.reduce((x, y) => (y.km > x.km ? y : x)));
  }
  return out;
}
function resortInfo(a, st) {
  const L = [];
  L.push(h('div', null, 'Vrh ' + nf(a.vmax) + ' m, baza ' + nf(a.vmin) + ' m, vertikala ' + nf(a.vmax - a.vmin) + ' m'));
  L.push(h('div', null, 'Staze ' + Math.round(a.km) + ' km (plave ' + Math.round(a.easy) + ', crvene ' + Math.round(a.red) + ', crne ' + Math.round(a.black) + '), žičara ' + a.lifts + (a.spust ? ', prosečan spust ' + a.spust + ' m' : '')));
  if (a.ocena_d != null) L.push(h('div', null, 'Ocena za jedan dan: društvo ' + a.ocena_d + ', porodica ' + a.ocena_p));
  if (st) L.push(h('div', null, 'Kod tebe: ' + pl(st.days, 'dan', 'dana', 'dana') + ', ' + (st.first.slice(0, 4) === st.last.slice(0, 4) ? st.first.slice(0, 4) : st.first.slice(0, 4) + '–' + st.last.slice(0, 4)) + (st.fam ? ', od toga sa porodicom ' + st.fam : '')));
  const links = h('div', {class: 'rs-links'});
  if (a.skimap) links.append(h('a', {href: 'https://skimap.org/skiareas/view/' + a.skimap, target: '_blank', rel: 'noopener noreferrer'}, 'Mape staza'));
  if (/^https?:\/\//.test(a.web || '')) links.append(h('a', {href: a.web, target: '_blank', rel: 'noopener noreferrer'}, 'Sajt'));
  if (links.childNodes.length) L.push(links);
  return L;
}
/* Vožene staze jednog skijališta: lista se pravi tek kad se otvori. */
function riddenBlock(res, list) {
  if (!list || !list.length) return h('div', {class: 'small na'}, 'Vožene staze za ovo skijalište nisu prepoznate.');
  const n = (k) => list.filter((r) => diffCls(r.diff) === k).length;
  const det = h('details', {class: 'sec-det ridden'}, h('summary', null, 'Vožene staze: ' + pl(list.length, 'staza', 'staze', 'staza') + ', ' + pl(list.reduce((x, r) => x + r.passes, 0), 'prolaz', 'prolaza', 'prolaza')));
  det.addEventListener('toggle', () => {
    if (!det.open || det.dataset.done) return;
    det.dataset.done = '1';
    det.append(h('p', {class: 'small na'}, 'Plavih ' + n('blue') + ', crvenih ' + n('red') + ', crnih ' + n('black') + '. Broj ispred imena je koliko puta si se spustio stazom. Tapni stazu da je vidiš na mapi.'), pisteList(list, true, {resort: res}));
  });
  return det;
}
function resortBlock(I, ridden) {
  ridden = ridden || new Map();
  const box = h('div', {class: 'resorts', id: 'hist-resorts'}, h('h4', null, 'Skijališta'), h('p', {class: 'small na'}, 'Učitavam podatke o skijalištima…'));
  const stat = new Map();
  (I.days || []).forEach((d) => { if (!d.resort) return; const x = stat.get(d.resort) || stat.set(d.resort, {days: 0, fam: 0, first: d.date, last: d.date}).get(d.resort); x.days++; if (d.group === 'porodica') x.fam++; if (d.date < x.first) x.first = d.date; if (d.date > x.last) x.last = d.date; });
  resortMatch([...stat.keys()]).then((M) => {
    S.resortMap = M;
    const by = new Map();
    for (const [name, st] of stat) { const a = M.get(name), z = a ? zemlja(a.country) : 'Ostalo'; (by.get(z) || by.set(z, []).get(z)).push({name: name, a: a, st: st}); }
    const groups = [...by.entries()].sort((x, y) => (x[0] === 'Ostalo') - (y[0] === 'Ostalo') || y[1].reduce((s, r) => s + r.st.days, 0) - x[1].reduce((s, r) => s + r.st.days, 0));
    box.replaceChildren(h('h4', null, 'Skijališta'), h('p', {class: 'small na'}, 'Po zemljama, u svakoj od najvišeg. Tapni skijalište za podatke.'),
      ...groups.map(([z, list]) => h('div', {class: 'rs-country'}, h('div', {class: 'rs-ch'}, z, h('small', null, ' ' + pl(list.reduce((s, r) => s + r.st.days, 0), 'dan', 'dana', 'dana'))),
        ...list.sort((x, y) => ((y.a && y.a.vmax) || 0) - ((x.a && x.a.vmax) || 0)).map((r) => h('details', {class: 'rs', 'data-resort': r.name},
          h('summary', null, h('span', {class: 'rs-n'}, r.name), h('span', {class: 'rs-e'}, r.a ? nf(r.a.vmin) + '–' + nf(r.a.vmax) + ' m' : ''), h('span', {class: 'rs-d'}, pl(r.st.days, 'dan', 'dana', 'dana'))),
          h('div', {class: 'rs-body'}, ...(r.a ? resortInfo(r.a, r.st) : [h('div', {class: 'na'}, 'Nije nađeno u katalogu skijališta.')]), riddenBlock(r.name, ridden.get(r.name))))))));
    document.querySelectorAll('.rs-line[data-resort]').forEach((el) => {
      const a = M.get(el.dataset.resort); if (!a) return;
      el.replaceChildren(h('span', null, h('b', null, el.dataset.resort), ' · ' + zemlja(a.country) + ' · ' + nf(a.vmin) + '–' + nf(a.vmax) + ' m · ' + Math.round(a.km) + ' km staza '),
        h('button', {type: 'button', class: 'linkbtn', onclick: () => { const d = [...document.querySelectorAll('details.rs')].find((x) => x.dataset.resort === el.dataset.resort); if (d) { d.open = true; d.scrollIntoView({block: 'center'}); } }}, 'Više'));
    });
  }).catch(() => box.replaceChildren(h('h4', null, 'Skijališta'), h('p', {class: 'small na'}, 'Katalog skijališta nije učitan.')));
  return box;
}
/* Dan u istoriji: jedan red sa km, visinom i brzinom. */
function dayRow(d, one, val) {
  return h('div', {class: 'tb-day' + (one ? ' one' : '')}, h('span', null, day(d.date)), one ? null : h('span', {class: 'dr-res'}, d.resort || ''), val);
}
/* Vožene staze putovanja, po skijalištu: zbir prolaza i dana za svaku stazu (po imenu i boji). */
function tripPistes(t) {
  const by = new Map();
  t.days.forEach((d) => {
    if (!d.ps || !d.ps.length) return;
    const res = d.resort || 'Nepoznato skijalište', m = by.get(res) || by.set(res, new Map()).get(res);
    groupPistes(unpackPs(d.ps)).forEach((p) => {
      const x = m.get(gkey(p)) || m.set(gkey(p), {name: p.name, diff: p.diff, passes: 0, days: 0, novo: false, keys: new Set()}).get(gkey(p));
      x.passes += p.passes; x.days++; if (p.novo) x.novo = true; (p.keys || []).forEach((k) => x.keys.add(k));
    });
  });
  return [...by.entries()].map(([res, m]) => [res, [...m.values()].map((x) => Object.assign(x, {keys: [...x.keys], key: x.keys.values().next().value}))]);
}
function tripPistesBlock(t) {
  const groups = tripPistes(t).filter(([, l]) => l.some((p) => p.name));
  if (!groups.length) return null;
  const all = groups.flatMap(([, l]) => l.filter((p) => p.name)), runs = all.reduce((x, p) => x + p.passes, 0);
  const det = h('details', {class: 'tb-ps'}, h('summary', null, 'Vožene staze: ' + pl(all.length, 'staza', 'staze', 'staza') + ', ' + pl(runs, 'prolaz', 'prolaza', 'prolaza')));
  det.addEventListener('toggle', () => {
    if (!det.open || det.dataset.done) return;
    det.dataset.done = '1';
    det.append(h('p', {class: 'small na'}, 'Broj ispred imena je koliko puta si se spustio stazom na ovom putovanju. Tapni stazu da je vidiš na mapi.'),
      ...groups.map(([res, l]) => h('div', null, groups.length > 1 ? h('div', {class: 'tb-ps-res'}, res) : null, pisteList(l, true, {resort: res}))));
  });
  return det;
}
/* Istorija po sezonama (najnovija prva); u sezoni putovanja idu po datumu, svako se otvara na dane. */
const MES = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'avg', 'sep', 'okt', 'nov', 'dec'];
const dm = (d) => +d.slice(8, 10) + '.' + +d.slice(5, 7) + '.';
function seasonTrips(I, admin) {
  const trips = tripsOf(I.days).slice().reverse();
  if (!trips.length) return null;
  const by = new Map();
  trips.forEach((t) => { const s = seasonOf(t.from); (by.get(s) || by.set(s, []).get(s)).push(t); });
  const seasons = [...by.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const togg = (t) => {
    const lab = t.group === 'porodica' ? 'Porodica' : t.group === 'mix' ? 'Mešovito' : 'Društvo';
    const cls = 'grp-tog' + (t.group === 'porodica' ? ' fam' : t.group === 'mix' ? ' mix' : '');
    return admin ? h('button', {type: 'button', class: cls, title: 'Promeni oznaku za ceo put', onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      const next = t.group === 'drustvo' ? 'porodica' : 'drustvo';
      t.days.forEach((d) => { d.group = next; d.groupManual = true; }); S.istDirty = true; renderHistory(true, true); renderProfile(); }}, lab) : h('span', {class: cls}, lab);
  };
  const out = [h('h4', null, 'Putovanja')];
  seasons.forEach(([season, list], si) => {
    const km = Math.round(list.reduce((x, t) => x + t.days.reduce((y, d) => y + (d.km || 0), 0), 0));
    const nd = list.reduce((x, t) => x + t.days.length, 0);
    const box = h('details', {class: 'season-box'}, h('summary', null, h('b', null, season), h('span', {class: 'na'}, ' ' + pl(list.length, 'putovanje', 'putovanja', 'putovanja') + ', ' + pl(nd, 'dan', 'dana', 'dana') + ', ' + nf(km) + ' km')));
    if (si === 0 || S.istDirty) box.open = true;
    list.forEach((t) => {
      const tkm = Math.round(t.days.reduce((x, d) => x + (d.km || 0), 0));
      const when = t.from === t.to ? dm(t.from) : (t.from.slice(5, 7) === t.to.slice(5, 7) ? +t.from.slice(8, 10) : dm(t.from)) + '–' + dm(t.to);
      const name = t.resorts.join(', ');
      const det = h('details', {class: 'trip-box'},
        h('summary', null,
          h('span', {class: 'tb-when'}, when, h('small', null, MES[+t.from.slice(5, 7) - 1] + ' ' + t.from.slice(0, 4))),
          h('span', {class: 'tb-name'}, name, h('small', null, pl(t.days.length, 'dan', 'dana', 'dana') + ', ' + nf(tkm) + ' km, ' + nf(round100(t.vert)) + ' m')),
          togg(t)),
        h('div', {class: 'tb-info'}, ...t.resorts.map((r) => h('div', {class: 'rs-line', 'data-resort': r}))),
        h('div', {class: 'tb-days'}, ...t.days.map((d) => dayRow(d, t.resorts.length === 1, h('span', {class: 'dr-v'}, nf(Math.round(d.km || 0)) + ' km' + (d.vert ? ', ' + nf(round100(d.vert)) + ' m' : '') + (d.vmax ? ', ' + d.vmax + ' km/h' : '')))), tripPistesBlock(t)));
      box.append(det);
    });
    out.push(box);
  });
  if (admin && S.istDirty) out.push(h('div', {class: 'j-tools'}, h('button', {type: 'button', class: 'btn small', onclick: async (e) => {
    const btn = e.target; btn.disabled = true; btn.textContent = 'Objavljujem…';
    try { S.ist.updated = new Date().toISOString(); await sealPut(PATHS.ist, S.ist, 'Istorija: oznake društvo i porodica (šifrovano)'); S.istDirty = false; renderHistory(true, true); toast('Oznake su sačuvane.'); }
    catch (x) { toast('Nije sačuvano: ' + (x.message || x)); btn.disabled = false; btn.textContent = 'Sačuvaj oznake'; }
  }}, 'Sačuvaj oznake'), h('span', {class: 'small na'}, 'Izmene još nisu sačuvane.')));
  else if (admin) out.push(h('p', {class: 'small na'}, 'Tapni oznaku Društvo ili Porodica da je promeniš za ceo put.'));
  return h('div', {class: 'seasons2'}, ...out);
}
function dayList(I, admin) {
  const trips = tripsOf(I.days);
  if (!trips.length) return null;
  const range = (t) => t.from === t.to ? day(t.from) : day(t.from).replace(/^\S+\s/, '') + '–' + day(t.to).replace(/^\S+\s/, '') + String(t.to).slice(2, 4);
  const rows = trips.map((t) => {
    const lab = t.group === 'porodica' ? 'Porodica' : t.group === 'mix' ? 'Mešovito' : 'Društvo';
    const cls = 'grp-tog' + (t.group === 'porodica' ? ' fam' : t.group === 'mix' ? ' mix' : '');
    const tog = admin ? h('button', {type: 'button', class: cls, title: 'Promeni oznaku za ceo put', onclick: () => {
      const next = t.group === 'drustvo' ? 'porodica' : 'drustvo';
      t.days.forEach((d) => { d.group = next; d.groupManual = true; }); S.istDirty = true; renderHistory(true, true); renderProfile(); }}, lab) : h('span', {class: cls}, lab);
    return h('div', {class: 'triprow'}, h('span', {class: 'dr-date'}, range(t)), h('span', {class: 'dr-res'}, t.resorts.join(', '), h('small', null, ' ' + pl(t.days.length, 'dan', 'dana', 'dana'))), tog);
  });
  const det = h('details', {class: 'sec-det'}, h('summary', null, 'Putovanja (' + trips.length + ')' + (admin ? ', oznaka društvo ili porodica' : '')), ...(admin ? [h('p', {class: 'small na'}, 'Tapni oznaku da je promeniš za ceo put, pa sačuvaj.')] : []), h('div', {class: 'daylist'}, ...rows));
  if (S.istDirty) det.open = true;
  const save = admin && S.istDirty ? h('div', {class: 'j-tools'}, h('button', {type: 'button', class: 'btn small', onclick: async (e) => {
    const btn = e.target; btn.disabled = true; btn.textContent = 'Objavljujem…';
    try { S.ist.updated = new Date().toISOString(); await sealPut(PATHS.ist, S.ist, 'Istorija: oznake društvo i porodica (šifrovano)'); S.istDirty = false; renderHistory(true, true); toast('Oznake su sačuvane.'); }
    catch (x) { toast('Nije sačuvano: ' + (x.message || x)); btn.disabled = false; btn.textContent = 'Sačuvaj oznake'; }
  }}, 'Sačuvaj oznake'), h('span', {class: 'small na'}, 'Izmene još nisu sačuvane.')) : null;
  return h('div', null, ...kids([det, save]));
}

function groupBlock(days) {
  if (!(days || []).some((d) => d.group)) return null;
  const col = (title, g, cls) => h('div', {class: 'grp ' + cls}, h('b', null, title), h('span', null, pl(g.days, 'dan', 'dana', 'dana')),
    h('span', null, g.v50 ? 'visinska razlika oko ' + nf(round100(g.v50)) + ' m na dan' : ''), h('span', null, g.m25 ? 'najveća brzina ' + g.m25 + '–' + g.m75 + ' km/h' : ''));
  return h('div', {class: 'grps'}, col('Sa društvom', groupStats(days, 'drustvo'), 'fr'), col('Sa porodicom', groupStats(days, 'porodica'), 'fam'));
}

/* Promena smeštaja posle zaključavanja: upisuje se samo u šifrovan fajl, nikad u javne. */
function parseLatLon(s) {
  const m = String(s || '').match(/(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? {lat: lat, lon: lon} : null;
}
async function saveBase(name, address, ll) {
  if (!isAdmin()) throw new Error('prvo se prijavi kao organizator');
  if (!S.lock || !S.dk) throw new Error('aplikacija mora biti zaključana i otključana na ovom uređaju');
  const base = {name: name, lat: ll.lat, lon: ll.lon};
  if (address) base.address = address;
  const priv = Object.assign({}, S.priv || {}, {base: base});
  await sealPut(PATHS.priv(), priv, 'Smeštaj promenjen (šifrovano)');
  S.priv = priv; S.trip.base = base;
}
function renderBaseBox(locked, admin) {
  if (!document.getElementById('base-box')) return;
  const show = admin && locked && !!S.dk;
  $('#base-box').hidden = !show;
  if (!show) return;
  const b = S.trip.base || {};
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#base-box')) return;
  $('#base-name').value = b.name || '';
  $('#base-addr').value = b.address || '';
  $('#base-ll').value = b.lat != null && b.lon != null ? b.lat + ', ' + b.lon : '';
}

function renderLockBox(locked, admin) {
  $('#lock-box').hidden = !admin;
  $('#lock-out').hidden = !S.dk || !locked;
  renderBaseBox(locked, admin);
  if (!admin) return;
  $('#lock-state').textContent = locked ? 'Aplikacija je zaključana lozinkom. Ovde možeš da je promeniš: stara lozinka posle toga više ne radi.' : 'Aplikacija još nije zaključana i svako sa linkom vidi sve. Kad postaviš lozinku, smeštaj se šifruje, a dnevnik i istorija se čuvaju samo šifrovani.';
  $('#lock-set').textContent = locked ? 'Promeni lozinku' : 'Postavi lozinku';
}

function wireJournal() {
  const stat = (id) => (msg) => { $(id).textContent = msg; };
  $('#lock-set').addEventListener('click', async () => {
    const pw = $('#lock-pw').value.trim(), btn = $('#lock-set');
    if (pw.length < 8) { toast('Lozinka treba da ima bar 8 znakova.'); return; }
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Objavljujem…';
    try { const m = await setPassword(pw); $('#lock-pw').value = ''; renderAll(); updateMap(); toast(m); }
    catch (e) { toast('Nije uspelo: ' + (e.message || e)); }
    finally { btn.disabled = false; btn.textContent = old; renderLockBox(!!S.lock, isAdmin()); }
  });
  $('#lock-out').addEventListener('click', () => { forgetKey(); location.reload(); });
  if (document.getElementById('base-set')) $('#base-set').addEventListener('click', async () => {
    const name = $('#base-name').value.trim(), address = $('#base-addr').value.trim(), ll = parseLatLon($('#base-ll').value), btn = $('#base-set');
    if (!name) { toast('Upiši naziv smeštaja.'); return; }
    if (!ll) { toast('Koordinate nisu prepoznate. Upiši ih kao 46.3760, 11.6600.'); return; }
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Čuvam…';
    try { await saveBase(name, address, ll); renderAll(); toast('Smeštaj je sačuvan (šifrovano). Mapa se osvežava…'); setTimeout(() => location.reload(), 1500); }
    catch (e) { toast('Nije uspelo: ' + (e.message || e)); }
    finally { btn.disabled = false; btn.textContent = old; }
  });
  $('#hist-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const st = stat('#hist-status'); $('#hist-import').disabled = true;
    try { const r = await importHistory(f, st); st(r.kept ? 'Dani dodati ranije (GPX ili dnevnik) su zadržani: ' + r.kept + '.' : ''); renderHistory(true, true); renderProfile(); toast('Istorija je uvezena: ' + pl(r.days, 'dan', 'dana', 'dana') + ', ' + pl(r.n, 'staza', 'staze', 'staza') + ' sa imenom.'); }
    catch (x) { st((S.pendingIst ? 'Istorija je spremna, ali objava nije uspela: ' : 'Uvoz nije uspeo: ') + (x.message || x) + '.'); }
    finally { $('#hist-import').disabled = false; $('#hist-retry').hidden = !S.pendingIst; }
  });
  $('#hist-retry').addEventListener('click', async () => {
    const st = stat('#hist-status'), btn = $('#hist-retry');
    if (!S.pendingIst) return;
    btn.disabled = true; st('Objavljujem šifrovanu istoriju…');
    try { await sealPut(PATHS.ist, S.pendingIst, 'Istorija skijanja (šifrovano)'); S.ist = S.pendingIst; S.pendingIst = null; st(''); btn.hidden = true; renderHistory(true, true); renderProfile(); toast('Istorija je objavljena.'); }
    catch (x) { st('Objava nije uspela: ' + (x.message || x) + '.'); }
    finally { btn.disabled = false; }
  });
  $('#hist-import').addEventListener('click', () => $('#hist-file').click());
  $('#log-add').addEventListener('click', () => $('#log-file').click());
  $('#log-file').addEventListener('change', async (e) => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    const st = stat('#log-status'); $('#log-add').disabled = true;
    try {
      const r = await analyzeDays(files, st, inTrip);
      st(r.skipped.length ? 'Preskočeno: ' + r.skipped.join('; ') + '.' : '');
      if (r.days.length) { S.draftDays = r.days; openDayPreview(r.days); }
    } catch (x) { st('Nije uspelo: ' + (x.message || x)); }
    finally { $('#log-add').disabled = false; }
  });
  $('#day-cancel').addEventListener('click', () => closeDlg('#day-dialog'));
  $('#day-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#day-save'); btn.disabled = true; btn.textContent = 'Objavljujem…';
    try {
      const notify = $('#day-notify').checked, res = await saveDays(S.draftDays, notify);
      closeDlg('#day-dialog'); renderJournal();
      const saved = S.draftDays.length === 1 ? 'Dan je upisan u dnevnik' : 'Upisano u dnevnik: ' + pl(S.draftDays.length, 'dan', 'dana', 'dana');
      toast(res.notifyError ? saved + ', ali obaveštenje ekipi nije poslato.' : saved + (notify ? ' i obaveštenje je poslato ekipi.' : '.'));
      stat('#log-status')(res.notifyError ? 'Obaveštenje ekipi nije poslato (' + res.notifyError + '). Dan je sačuvan; učitaj isti GPX ponovo i označi obaveštenje.' : '');
    }
    catch (x) { toast('Nije upisano: ' + (x.message || x)); }
    finally { btn.disabled = false; btn.textContent = 'Sačuvaj u dnevnik'; }
  });
  $('#hist-add').addEventListener('click', () => $('#hist-gpx').click());
  $('#hist-gpx').addEventListener('change', async (e) => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    const st = stat('#hist-status'); $('#hist-add').disabled = true;
    try {
      const r = await addHistoryDays(files, st);
      st(r.skipped.length ? 'Preskočeno: ' + r.skipped.join('; ') + '.' : '');
      renderHistory(true, true); renderProfile();
      const msg = [r.added.length ? 'dodato: ' + pl(r.added.length, 'dan', 'dana', 'dana') : '', r.replaced.length ? 'ponovo uneto: ' + pl(r.replaced.length, 'dan', 'dana', 'dana') : ''].filter(Boolean).join(', ');
      toast(msg ? 'Istorija: ' + msg + '.' : 'Nijedan dan nije dodat.');
    } catch (x) { st('Nije uspelo: ' + (x.message || x) + '.'); }
    finally { $('#hist-add').disabled = false; }
  });
}

function openDayPreview(list) {
  const one = list.length === 1;
  $('#day-title').textContent = one ? dayLabel(list[0].date) : pl(list.length, 'dan', 'dana', 'dana') + ' za dnevnik';
  const replaced = new Set(((S.log && S.log.days) || []).map((d) => d.date));
  const block = (d) => {
    const gp = groupPistes(d.pistes), nw = gp.filter((p) => p.novo && p.name), gn = gp.filter((p) => p.name);
    return h('div', {class: one ? '' : 'prev-day'}, ...kids([
      one ? null : h('h4', null, dayLabel(d.date)),
      h('p', null, (d.areas.map(areaLabel).join(', ') || d.resort || 'Skijalište nije prepoznato') + '. ' + pl(gn.length, 'staza', 'staze', 'staza') + ' sa imenom, od toga ' + pl(nw.length, 'nova', 'nove', 'novih') + '. ' + nf(d.km) + ' km spusta, ' + nf(d.vert) + ' m visinske razlike, ' + pl(d.runs, 'spust', 'spusta', 'spustova') + ', ' + speedTxt(d) + '.'),
      replaced.has(d.date) ? h('p', {class: 'small na'}, 'Ovaj dan već postoji u dnevniku i biće zamenjen.') : null,
      d.pisteErr ? h('p', {class: 'small na'}, 'Staze nisu prepoznate: ' + d.pisteErr + '.') : null,
      nw.length ? pisteList(nw, true) : null,
      h('details', {class: 'sec-det'}, h('summary', null, 'Sve staze (' + gp.length + ')'), pisteList(gp, true))]));
  };
  $('#day-body').replaceChildren(...kids([!S.ist ? h('p', {class: 'note'}, 'Istorija još nije uvezena, pa se nove staze porede samo sa prethodnim danima iz dnevnika.') : null, ...list.map(block)]));
  $('#day-notify').checked = false;
  openDlg('#day-dialog');
}
