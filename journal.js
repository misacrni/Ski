/* Dnevnik i istorija skijanja (lični podaci organizatora, šifrovani), prepoznavanje staza iz GPX-a
   preko OpenStreetMap-a (Overpass) i zaključavanje aplikacije lozinkom. Koristi pomoćne funkcije iz app.js. */

const AREA_REF = {
  arabba: [[46.497, 11.874], [46.482, 11.855], [46.468, 11.870], [46.427, 11.910], [46.437, 11.865], [46.506, 11.881], [46.517, 11.873], [46.488, 11.812]],
  valdifassa: [[46.478, 11.795], [46.476, 11.771], [46.475, 11.741], [46.497, 11.748], [46.455, 11.77], [46.43, 11.71], [46.42, 11.67], [46.36, 11.66], [46.38, 11.79]],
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
  const pts = [...doc.getElementsByTagName('trkpt')].map((n) => {
    const e = n.getElementsByTagName('ele')[0], t = n.getElementsByTagName('time')[0];
    return {lat: +n.getAttribute('lat'), lon: +n.getAttribute('lon'), ele: e ? +e.textContent : null, t: t ? Date.parse(t.textContent) : null};
  }).filter((p) => isFinite(p.lat) && isFinite(p.lon) && p.t && p.ele != null).sort((a, b) => a.t - b.t);
  if (pts.length < 50) throw new Error('U GPX-u nema dovoljno tačaka sa vremenom i visinom. Izvezi iz Slopesa „Active Time” ili „All Day” GPX.');
  const nm = doc.querySelector('trk > name') || doc.querySelector('metadata > name');
  return {name: nm ? nm.textContent.trim() : '', pts: pts};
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
function dayStats(desc) {
  let km = 0, vert = 0, vmax = 0, runs = 0;
  for (let i = 0; i < desc.length; i++) {
    const p = desc[i], q = desc[i - 1];
    if (!q || p.t - q.t > 60000) { runs++; } else { km += meters([q.lat, q.lon], [p.lat, p.lon]) / 1000; if (p.ele < q.ele) vert += q.ele - p.ele; }
    if (p.v > vmax) vmax = p.v;
  }
  return {km: Math.round(km * 10) / 10, vert: Math.round(vert), vmax: Math.round(vmax), runs: runs};
}
function areasOf(pts) {
  const c = {}; let n = 0;
  for (const p of pts) {
    let best = null, bd = 3000;
    for (const [id, refs] of Object.entries(AREA_REF)) for (const r of refs) { const d = meters(p, r); if (d < bd) { bd = d; best = id; } }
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
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* Staze (way) sa geometrijom i relacije (imenovane staze) bez geometrije: manji odgovor, manje grešaka. */
async function fetchPistes(bb) {
  const b = bb.join(',');
  const q = '[out:json][timeout:60];way["piste:type"="downhill"](' + b + ');out tags geom;rel["piste:type"="downhill"](' + b + ');out body;';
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
            return parsePistes(j);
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
function parsePistes(j) {
  const els = (j && j.elements) || [], ways = new Map(), out = new Map(), inRel = new Set();
  for (const el of els) if (el.type === 'way' && Array.isArray(el.geometry)) ways.set(el.id, el);
  for (const el of els) {
    if (el.type !== 'relation') continue;
    const t = el.tags || {}, lines = [];
    for (const m of el.members || []) { const w = m.type === 'way' && ways.get(m.ref); if (w) { lines.push(w.geometry.map((g) => [g.lat, g.lon])); inRel.add(w.id); } }
    if (lines.length) out.set('r' + el.id, {key: 'r' + el.id, name: t.name || t['piste:name'] || t.ref || '', diff: t['piste:difficulty'] || '', lines: lines});
  }
  for (const [id, el] of ways) {
    if (inRel.has(id)) continue;
    const t = el.tags || {};
    if (t.area === 'yes') continue;
    out.set('w' + id, {key: 'w' + id, name: t['piste:name'] || t.name || t.ref || '', diff: t['piste:difficulty'] || '', lines: [el.geometry.map((g) => [g.lat, g.lon])]});
  }
  return [...out.values()];
}
/* Staze iz repoa (osm/pistes-*.json, preuzima ih GitHub Action), da pregledač ne zavisi od Overpass servera. */
let OSM = null;
async function osmData() {
  if (OSM !== null) return OSM;
  const c = repoCfg(), name = 'osm/pistes-dolomiti.json';
  for (const u of [name, 'https://raw.githubusercontent.com/' + c.owner + '/' + c.repo + '/' + c.branch + '/' + name]) {
    try { const r = await fetch(u + '?v=' + Date.now(), {cache: 'no-store'}); if (r.ok) { const j = await r.json(); if (j && Array.isArray(j.pistes)) { OSM = j; return OSM; } } } catch (e) { /* sledeći izvor */ }
  }
  OSM = false; return OSM;
}
const within = (bb, r) => bb[0] >= r[0] && bb[1] >= r[1] && bb[2] <= r[2] && bb[3] <= r[3];
async function pistesFor(bb) {
  const o = await osmData();
  if (o && within(bb, o.bbox)) {
    return o.pistes.filter((p) => p.l.some((line) => line.some((q) => q[0] >= bb[0] && q[0] <= bb[2] && q[1] >= bb[1] && q[1] <= bb[3])))
      .map((p) => ({key: p.k, name: p.n, diff: p.d, lines: p.l}));
  }
  return fetchPistes(bb);
}

/* Dani u istoj oblasti dele jedan upit: okviri koji se preklapaju spajaju se. */
function clusterBoxes(dayPts, pad) {
  const boxes = dayPts.filter((p) => p.length).map((p) => bboxOf(p, pad));
  const hit = (a, c) => !(a[2] < c[0] || c[2] < a[0] || a[3] < c[1] || c[3] < a[1]);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < boxes.length && !merged; i++) for (let k = i + 1; k < boxes.length && !merged; k++) {
      if (hit(boxes[i], boxes[k])) { const a = boxes[i], c = boxes[k]; boxes[i] = [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[2], c[2]), Math.max(a[3], c[3])]; boxes.splice(k, 1); merged = true; }
    }
  }
  return boxes;
}
/* Veliku oblast deli na manje pločice (do 0,08° x 0,1°) i zadržava samo one kroz koje prolazi trag. */
function tiles(boxes, dayPts) {
  const all = dayPts.flat(), out = [];
  for (const b of boxes) {
    const nLat = Math.max(1, Math.ceil((b[2] - b[0]) / 0.08)), nLon = Math.max(1, Math.ceil((b[3] - b[1]) / 0.1));
    const dLat = (b[2] - b[0]) / nLat, dLon = (b[3] - b[1]) / nLon;
    for (let i = 0; i < nLat; i++) for (let k = 0; k < nLon; k++) {
      const t = [b[0] + i * dLat, b[1] + k * dLon, b[0] + (i + 1) * dLat, b[1] + (k + 1) * dLon].map((x) => Math.round(x * 1e4) / 1e4);
      if (all.some((p) => p[0] >= t[0] - 0.003 && p[0] <= t[2] + 0.003 && p[1] >= t[1] - 0.003 && p[1] <= t[3] + 0.003)) out.push(t);
    }
  }
  return out;
}
/* Staza je vožena ako je spust pokrio bar pola njenih tačaka ili bar 600 m. */
function matchPistes(pistes, descPts) {
  const g = gridIndex(descPts), res = [];
  for (const p of pistes) {
    let total = 0, hit = 0, hitLen = 0;
    for (const line of p.lines) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], L = meters(a, b), n = Math.max(1, Math.round(L / 20));
        for (let k = 0; k < n; k++) {
          const f = (k + 0.5) / n, s = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
          total++; if (nearAny(g, s, 30)) { hit++; hitLen += L / n; }
        }
      }
    }
    if (total >= 3 && (hit / total >= 0.5 || hitLen >= 600)) res.push({key: p.key, name: p.name, diff: p.diff});
  }
  return res;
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
async function ghPut(path, text, message) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await ghGet(path), c = repoCfg();
    const r = await fetch(cur.api, {method: 'PUT', headers: ghHeaders(), body: JSON.stringify({message: message, branch: c.branch, content: b64enc(text), sha: cur.sha})});
    if (r.ok) return;
    const msg = (await r.json().catch(() => ({}))).message || String(r.status);
    if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error('GitHub token nema pravo upisa u repo ' + c.repo + ' (' + msg + '). Na GitHub-u izmeni token: Repository access samo ' + c.repo + ', a Permissions, Contents: Read and write');
    if (r.status !== 409 || attempt) throw new Error(msg);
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
async function importHistory(file, status) {
  let imp;
  try { imp = JSON.parse(await file.text()); } catch (e) { throw new Error('fajl nije ispravan JSON (izaberi Ski-istorija-uvoz.json)'); }
  if (!imp || imp.kind !== 'ski-istorija-uvoz' || !Array.isArray(imp.dolomiti)) throw new Error('ovo nije fajl za uvoz istorije (izaberi Ski-istorija-uvoz.json)');
  const ridden = {}, days = [];
  let pistes = [], pisteErr = null;
  const dayPts = imp.dolomiti.map((d) => d.pts), all = dayPts.flat();
  status('Učitavam staze…');
  const local = await osmData();
  const boxes = local && all.length && within(bboxOf(all, 0.008), local.bbox) ? [bboxOf(all, 0.008)] : tiles(clusterBoxes(dayPts, 0.008), dayPts);
  try {
    for (let i = 0; i < boxes.length; i++) {
      if (!local) status('Preuzimam staze iz OpenStreetMap-a, oblast ' + (i + 1) + ' od ' + boxes.length + '…');
      const got = await pistesFor(boxes[i]);
      const seen = new Set(pistes.map((p) => p.key));
      got.forEach((p) => { if (!seen.has(p.key)) pistes.push(p); });
      if (!local && i < boxes.length - 1) await sleep(1200);
    }
  } catch (e) { pisteErr = e.message || String(e); pistes = []; }
  imp.dolomiti.forEach((d, i) => {
    status('Prepoznajem staze: dan ' + (i + 1) + ' od ' + imp.dolomiti.length + '…');
    const got = pistes.length ? matchPistes(pistes, d.pts) : [];
    got.forEach((p) => { const r = ridden[p.key] || (ridden[p.key] = {name: p.name, diff: p.diff, first: d.date, count: 0}); r.count++; if (d.date < r.first) r.first = d.date; });
    days.push({date: d.date, areas: d.areas, zones: (d.zones || []).map((z) => z.zone), pistes: got.map((p) => p.key)});
  });
  const old = new Map(((S.ist && S.ist.days) || []).filter((d) => d.groupManual).map((d) => [d.date, d.group]));
  (imp.days || []).forEach((d) => { if (old.has(d.date)) { d.group = old.get(d.date); d.groupManual = true; } });
  const ist = {v: 1, owner: imp.owner || 'Miloš', missing: imp.missing || '', updated: new Date().toISOString(), source: imp.source, note: imp.note, totals: imp.totals, seasons: imp.seasons, resorts: imp.resorts, days: imp.days, dolomiti: days, ridden: ridden, pistes_pending: !!pisteErr};
  status('Objavljujem šifrovanu istoriju…');
  S.pendingIst = ist;
  await sealPut(PATHS.ist, ist, 'Istorija skijanja (šifrovano)');
  S.ist = ist; S.pendingIst = null;
  return {n: Object.keys(ridden).length, pisteErr: pisteErr};
}

/* ---------- novi dan iz GPX-a ---------- */
async function analyzeDay(file, status) {
  const g = parseGpx(await file.text());
  const desc = descent(g.pts);
  if (desc.length < 30) throw new Error('u ovom GPX-u nema spustova');
  const dp = desc.map((p) => [p.lat, p.lon]);
  status('Učitavam staze…');
  const pistes = await pistesFor(bboxOf(dp, 0.005));
  status('Prepoznajem staze…');
  const got = matchPistes(pistes, dp), ridden = (S.ist && S.ist.ridden) || {};
  const date = new Date(g.pts[0].t).toLocaleDateString('en-CA', {timeZone: 'Europe/Rome'});
  const prior = (S.log && S.log.days || []).filter((d) => d.date !== date).flatMap((d) => d.pistes.map((p) => p.key));
  const seen = new Set([...Object.entries(ridden).filter(([, r]) => r.first < date).map(([k]) => k), ...prior]);
  const ps = got.map((p) => ({key: p.key, name: p.name, diff: p.diff, novo: !seen.has(p.key)}))
    .sort((a, b) => (b.novo - a.novo) || (a.name ? 0 : 1) - (b.name ? 0 : 1) || a.name.localeCompare(b.name));
  return Object.assign({date: date, slopes: g.name, areas: areasOf(dp), pistes: ps}, dayStats(desc));
}
async function saveDay(d, notify) {
  const log = S.log || {v: 1, trip: S.trip.id, days: []};
  log.days = log.days.filter((x) => x.date !== d.date).concat([d]).sort((a, b) => (a.date < b.date ? -1 : 1));
  log.updated = new Date().toISOString();
  await sealPut(PATHS.log(), log, 'Dnevnik ' + d.date + ' (šifrovano)');
  S.log = log;
  if (S.ist) {
    S.ist.ridden = S.ist.ridden || {};
    d.pistes.forEach((p) => { const r = S.ist.ridden[p.key]; if (!r) S.ist.ridden[p.key] = {name: p.name, diff: p.diff, first: d.date, count: 1}; else if (r.first !== d.date) { r.count = (r.count || 0) + 1; if (d.date < r.first) r.first = d.date; } });
    S.ist.updated = new Date().toISOString();
    await sealPut(PATHS.ist, S.ist, 'Istorija: staze sa ' + d.date + ' (šifrovano)');
  }
  if (notify) {
    const nw = d.pistes.filter((p) => p.novo && p.name);
    const msg = day(d.date) + ': ' + pl(d.pistes.length, 'staza', 'staze', 'staza') + ', ' + pl(d.pistes.filter((p) => p.novo).length, 'nova', 'nove', 'novih') + '.' + (nw.length ? '\nNove: ' + nw.slice(0, 12).map((p) => p.name + ' (' + diffName(p.diff) + ')').join(', ') : '') + '\n' + d.km + ' km spusta, ' + d.vert + ' m visinske razlike.';
    await ghPut(S.base + 'data/notify.json', JSON.stringify({id: new Date().toISOString(), title: 'Dnevnik ' + day(d.date), message: msg, tags: ['skier', 'memo'], priority: 3, click: 'https://misacrni.github.io/Ski/#dnevnik'}, null, 1) + '\n', 'Obaveštenje: dnevnik ' + d.date);
  }
}

/* ---------- prikaz ---------- */
const nf = (x) => Number(x).toLocaleString('sr-Latn-RS');
/* Srpski oblici: 1 staza, 2 staze, 5 staza. */
function pl(n, one, few, many) { const a = Math.abs(n) % 10, b = Math.abs(n) % 100; return n + ' ' + (a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many); }
const kids = (arr) => arr.filter((x) => x != null && x !== false);
/* Dugme koje odmah otvara prijavu organizatora, da se ne traži na dnu stranice. */
const orgBtn = () => h('button', {type: 'button', class: 'btn small', onclick: () => { $('#admin-token').value = ''; openDlg('#admin-dialog'); }}, 'Prijavi se kao organizator');
const areaLabel = (id) => (AREA_REF[id] ? shortName(areaName(id)) : id);
function pisteChip(p) { return h('span', {class: 'piste ' + diffCls(p.diff)}, h('i', {'aria-hidden': 'true'}), p.name || 'bez naziva', p.novo ? h('b', null, ' novo') : null); }
function pisteList(ps) {
  const named = ps.filter((p) => p.name), unnamed = ps.length - named.length;
  return h('div', {class: 'pistes'}, ...named.map(pisteChip), unnamed ? h('span', {class: 'na small'}, '+ ' + unnamed + ' bez naziva u OpenStreetMap-u') : null);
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
/* Rečenica za deo „Kako biramo za ekipu”, iz šifrovane istorije (samo kad je aplikacija otključana). */
function crewLine() {
  if (!S.ist || !S.ist.days || !S.ist.days.some((d) => d.group)) return null;
  const g = groupStats(S.ist.days, 'drustvo');
  if (!g.days || !g.v25) return null;
  return 'Po Strava zapisima organizatora sa skijanja sa društvom (' + pl(g.days, 'dan', 'dana', 'dana') + '): obično ' + nf(round100(g.v25)) + '–' + nf(round100(g.v75)) + ' m visinske razlike dnevno, oko ' + String(Math.round(g.h50 * 2) / 2).replace('.', ',') + ' h na stazi i najveće brzine ' + g.m25 + '–' + g.m75 + ' km/h.';
}

function renderJournal() {
  const locked = !!S.lock, admin = isAdmin(), open = !!S.dk;
  const show = open || admin;
  $('#dnevnik').hidden = !show; $('#moja-istorija').hidden = !show;
  if (!show) return;
  renderLog(open, admin); renderHistory(open, admin);
  renderLockBox(locked, admin);
}

function renderLog(open, admin) {
  const el = $('#log-body'), days = (S.log && S.log.days) || [];
  $('#log-add').hidden = !(admin && open);
  if (!open) { el.replaceChildren(h('p', {class: 'note'}, 'Dnevnik i istorija su lični podaci i čuvaju se samo šifrovani. Prvo postavi lozinku za aplikaciju, u delu Organizator na dnu.')); return; }
  if (!days.length) { el.replaceChildren(...kids([h('p', {class: 'note'}, admin ? 'Posle dana skijanja izvezi dan iz Slopesa kao GPX i tapni Dodaj dan. Aplikacija prepozna staze i označi nove.' : 'Još nema upisanih dana. Dane dodaje organizator, na uređaju na kom je prijavljen GitHub tokenom.'), admin ? null : orgBtn()])); return; }
  el.replaceChildren(...days.slice().reverse().map((d) => {
    const nw = d.pistes.filter((p) => p.novo);
    const stat = (l, v) => h('div', null, h('small', null, l), h('strong', null, v));
    return h('article', {class: 'card logday'},
      h('div', {class: 'log-head'}, h('h3', null, dayLabel(d.date)), h('span', {class: 'na'}, d.areas.map(areaLabel).join(', '))),
      h('div', {class: 'stats'}, stat('Staze', String(d.pistes.length)), stat('Nove', String(nw.length)), stat('Spust', nf(d.km) + ' km'), stat('Visinska razlika', nf(d.vert) + ' m')),
      h('p', {class: 'small na'}, pl(d.runs, 'spust', 'spusta', 'spustova') + ', najveća brzina oko ' + d.vmax + ' km/h'),
      nw.length ? h('div', null, h('h4', null, 'Nove staze'), pisteList(nw)) : h('p', {class: 'note'}, 'Danas nijedna nova staza.'),
      h('details', {class: 'sec-det'}, h('summary', null, 'Sve staze tog dana (' + d.pistes.length + ')'), pisteList(d.pistes)));
  }));
}

function renderHistory(open, admin) {
  const el = $('#hist-body'), I = S.ist;
  $('#hist-import').hidden = !(admin && open);
  if (!open) { el.replaceChildren(); return; }
  if (!I) { el.replaceChildren(...kids([h('p', {class: 'note'}, admin ? 'Tapni Uvezi istoriju i izaberi fajl Ski-istorija-uvoz.json koji je pripremio Claude. Iz njega se prepoznaju staze koje si već vozio, a objavljuju se samo šifrovani zbirovi, bez GPS-a.' : 'Istorija još nije uvezena. Uvoz radi organizator: prijavi se GitHub tokenom, pa se ovde pojavi dugme Uvezi istoriju.'), admin ? null : orgBtn()])); return; }
  const T = I.totals || {}, rid = Object.values(I.ridden || {});
  const byDiff = (k) => rid.filter((r) => diffCls(r.diff) === k).length;
  $('#hist-sub').textContent = (I.owner || '') + (I.seasons && I.seasons.length ? ', od sezone ' + I.seasons[I.seasons.length - 1].season : '');
  const big = (n, l) => h('div', {class: 'big'}, h('strong', null, n), h('small', null, l));
  const parts = [
    h('div', {class: 'bigs'}, big(nf(T.days || 0), 'dana na snegu'), big(String(T.seasons || (I.seasons || []).length), 'sezona'), big(nf(T.km || 0), 'km'), big(T.vmax ? T.vmax.kmh + ' km/h' : '—', 'najbrže')),
    groupBlock(I.days),
    T.vmax ? h('p', {class: 'small na'}, 'Najveća brzina: ' + T.vmax.resort + ', ' + day(T.vmax.date) + ' Vrednosti preko 110 km/h su izbačene kao GPS greške.') : null,
    h('h4', null, 'Sezone'),
    h('div', {class: 'seasons'}, ...seasonChips(I).map((s) => h('div', {class: 'season'},
      h('div', {class: 'season-head'}, h('b', null, s.season), h('span', {class: 'na'}, pl(s.days, 'dan', 'dana', 'dana') + ', ' + nf(s.km) + ' km' + (s.vmax ? ', do ' + s.vmax + ' km/h' : ''))),
      h('div', {class: 'chips'}, ...s.chips.map((r) => h('span', {class: 'chip-s' + (r.group === 'porodica' ? ' fam' : ''), title: r.group === 'porodica' ? 'sa porodicom' : 'sa društvom'}, r.name + ' ', h('b', null, String(r.days)))))))),
    (I.days || []).some((d) => d.group) ? h('p', {class: 'small na'}, 'Isprekidan okvir: skijanje sa porodicom.') : null,
    I.missing ? h('p', {class: 'small na'}, I.missing) : null,
    dayList(I, admin),
    h('h4', null, 'Dolomiti po GPS-u'),
    I.pistes_pending ? h('p', {class: 'note'}, 'Staze još nisu prepoznate, jer OpenStreetMap nije odgovorio pri uvozu. Ponovi uvoz istim fajlom.') : null,
    h('p', {class: 'small'}, 'Vožene staze: ' + rid.length + ' (plavih ' + byDiff('blue') + ', crvenih ' + byDiff('red') + ', crnih ' + byDiff('black') + '), za ' + pl((I.dolomiti || []).length, 'dan', 'dana', 'dana') + '.'),
    h('details', {class: 'sec-det'}, h('summary', null, 'Sve vožene staze sa imenom'), pisteList(rid.filter((r) => r.name).sort((a, b) => a.name.localeCompare(b.name)))),
    h('p', {class: 'small na'}, 'Izvor: ' + (I.source || 'Strava') + '. Staze prepoznaje aplikacija iz OpenStreetMap-a, pa nazivi i boje zavise od tih podataka.')
  ];
  el.replaceChildren(...kids(parts));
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
  const col = (title, g) => h('div', {class: 'grp'}, h('b', null, title), h('span', null, pl(g.days, 'dan', 'dana', 'dana')),
    h('span', null, g.v50 ? 'visinska razlika oko ' + nf(round100(g.v50)) + ' m na dan' : ''), h('span', null, g.m25 ? 'najveća brzina ' + g.m25 + '–' + g.m75 + ' km/h' : ''));
  return h('div', {class: 'grps'}, col('Sa društvom', groupStats(days, 'drustvo')), col('Sa porodicom', groupStats(days, 'porodica')));
}

function renderLockBox(locked, admin) {
  $('#lock-box').hidden = !admin;
  $('#lock-out').hidden = !S.dk || !locked;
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
  $('#hist-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const st = stat('#hist-status'); $('#hist-import').disabled = true;
    try { const r = await importHistory(f, st); st(r.pisteErr ? 'Istorija je uvezena, ali staze nisu prepoznate: ' + r.pisteErr + '. Kasnije ponovo tapni Uvezi istoriju i izaberi isti fajl.' : ''); renderHistory(true, true); renderProfile(); toast(r.pisteErr ? 'Istorija je uvezena bez prepoznatih staza.' : 'Istorija je uvezena. Prepoznate vožene staze: ' + r.n + '.'); }
    catch (x) { st((S.pendingIst ? 'Staze su prepoznate, ali objava nije uspela: ' : 'Uvoz nije uspeo: ') + (x.message || x) + '.'); }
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
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const st = stat('#log-status'); $('#log-add').disabled = true;
    try { S.draftDay = await analyzeDay(f, st); st(''); openDayPreview(S.draftDay); }
    catch (x) { st('Nije uspelo: ' + (x.message || x)); }
    finally { $('#log-add').disabled = false; }
  });
  $('#day-cancel').addEventListener('click', () => closeDlg('#day-dialog'));
  $('#day-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#day-save'); btn.disabled = true; btn.textContent = 'Objavljujem…';
    try { await saveDay(S.draftDay, $('#day-notify').checked); closeDlg('#day-dialog'); renderJournal(); toast('Dan je upisan u dnevnik.'); }
    catch (x) { toast('Nije upisano: ' + (x.message || x)); }
    finally { btn.disabled = false; btn.textContent = 'Sačuvaj u dnevnik'; }
  });
}

function openDayPreview(d) {
  const nw = d.pistes.filter((p) => p.novo);
  $('#day-title').textContent = dayLabel(d.date);
  $('#day-body').replaceChildren(...kids([
    h('p', null, (d.areas.map(areaLabel).join(', ') || 'Skijalište nije prepoznato') + '. ' + pl(d.pistes.length, 'staza', 'staze', 'staza') + ', od toga ' + pl(nw.length, 'nova', 'nove', 'novih') + '. ' + nf(d.km) + ' km spusta, ' + nf(d.vert) + ' m visinske razlike, ' + pl(d.runs, 'spust', 'spusta', 'spustova') + ', najveća brzina oko ' + d.vmax + ' km/h.'),
    !S.ist ? h('p', {class: 'note'}, 'Istorija još nije uvezena, pa se nove staze porede samo sa prethodnim danima iz dnevnika.') : null,
    nw.length ? h('div', null, h('h4', null, 'Nove staze'), pisteList(nw)) : null,
    h('details', {class: 'sec-det'}, h('summary', null, 'Sve staze (' + d.pistes.length + ')'), pisteList(d.pistes))]));
  $('#day-notify').checked = false;
  openDlg('#day-dialog');
}
