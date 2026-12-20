"""Za svako trips/<id>/putovanje.json: skijališta do N min vožnje od smeštaja i bar M km staza, sa ocenom za putovanje.
Vožnja: OSRM (router.project-osrm.org, OpenStreetMap). Rute preko prevoja zatvorenih zimi se odbacuju.
Izlaz: trips/<id>/data/kandidati.json i trips/<id>/kandidati.xlsx."""
import json, sys, os, glob, time, datetime, re, hashlib, urllib.request, urllib.error
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

sys.path.insert(0, os.path.dirname(__file__))
from ocena import K, vrednosti, oceni, oznaka, haversine

UA = {'User-Agent': 'ski-plan (github.com/misacrni/Ski)'}
OSRM = 'https://router.project-osrm.org'
# Prevoji koji su zimi zatvoreni za automobile (početna lista, Alpe). lat, lon vrha.
PREVOJI = {
    'Stelvio': (46.5286, 10.4534), 'Umbrail': (46.5426, 10.4341), 'Gavia': (46.3428, 10.4874),
    'Forcola di Livigno': (46.4330, 10.0573), 'Mortirolo': (46.2480, 10.2970), 'Albula': (46.5800, 9.8378),
    'Timmelsjoch': (46.9058, 11.0967), 'Silvretta Bielerhöhe': (46.9183, 10.0928), 'Furka': (46.5728, 8.4150),
    'Grimsel': (46.5614, 8.3378), 'Susten': (46.7297, 8.4469), 'Nufenen': (46.4775, 8.3872),
    'Gotthard (prevoj)': (46.5592, 8.5614), 'San Bernardino (prevoj)': (46.4958, 9.1731), 'Splügen': (46.5058, 9.3303),
    'Oberalp': (46.6589, 8.6711), 'Klausen': (46.8686, 8.8553), 'Großglockner Hochtor': (47.0819, 12.8425),
    'Col de l\'Iseran': (45.4170, 7.0306), 'Galibier': (45.0640, 6.4078), 'Passo Manghen': (46.1747, 11.4397),
    'Passo Croce Domini': (45.9086, 10.4142), 'Passo San Marco': (46.0447, 9.6253)}

# Prelazi koji su zimi otvoreni (prevoji i tuneli). Kad najbrža ruta ide preko zatvorenog prevoja, probaju se rute kroz njih.
OTVORENI = {
    'tunel Munt la Schera': (46.6330, 10.1660), 'Ofenpass': (46.6394, 10.2917), 'Foscagno': (46.4897, 10.2180),
    'Bernina': (46.4106, 10.0225), 'Julier': (46.4719, 9.7289), 'Maloja': (46.4019, 9.6942), 'Flüela': (46.7500, 9.9469),
    'Reschen': (46.8329, 10.5103), 'Tonale': (46.2589, 10.5833), 'Aprica': (46.1525, 10.1508), 'Brenner': (47.0025, 11.5056),
    'Arlberg tunel': (47.1300, 10.2100), 'Gotthard tunel': (46.5600, 8.5900), 'San Bernardino tunel': (46.4920, 9.1820),
    'Simplon': (46.2503, 8.0322), 'Lukmanier': (46.5636, 8.8011), 'Jaufen': (46.8392, 11.3203)}

def get(url):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                d = json.load(r)
            time.sleep(1.1)
            if d.get('code') == 'Ok': return d
        except Exception as e:
            print('OSRM greška, pokušaj', i + 1, e)
        time.sleep(3 * (i + 1))
    return None

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
NOREDIR = urllib.request.build_opener(NoRedirect)

def http_text(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
            return r.read().decode('utf-8', 'replace')
    except Exception as e:
        print('greška', url, e); return None

def location(url):
    try:
        NOREDIR.open(urllib.request.Request(url, headers=UA), timeout=40)
    except urllib.error.HTTPError as e:
        if e.code in (301, 302, 303, 307, 308): return e.headers.get('Location')
    except Exception as e:
        print('greška', url, e)
    return None

def proveri(url):
    """Da li se fajl mape stvarno otvara: status, vrsta i veličina (HEAD, pa GET prvih bajtova ako HEAD nije dozvoljen)."""
    for metod in ('HEAD', 'GET'):
        try:
            req = urllib.request.Request(url, headers=dict(UA, Range='bytes=0-1023') if metod == 'GET' else UA, method=metod)
            with urllib.request.urlopen(req, timeout=40) as r:
                vel = r.headers.get('Content-Range', '').split('/')[-1] if metod == 'GET' else r.headers.get('Content-Length')
                return {'ok': True, 'tip': r.headers.get('Content-Type', ''), 'mb': round(int(vel) / 1e6, 1) if vel and vel.isdigit() else None, 'url': r.geturl()}
        except urllib.error.HTTPError as e:
            if metod == 'GET' or e.code not in (403, 405): return {'ok': False, 'kod': e.code}
        except Exception as e:
            if metod == 'GET': return {'ok': False, 'kod': str(e)[:60]}
    return {'ok': False}

LETO = re.compile(r'bik|summer|sommer|été|estate|mtb|trek', re.I)  # zimske mape imaju i "hiking / snowshoeing" (zimsko pešačenje), to nije leto
PESKE = re.compile(r'hik|snowshoe|wander', re.I)
import html as _html
def skimap_ime(page):
    """Naziv i mesto sa skimap.org stranice: <title> je "X ski maps", a <h1> je "X" uz mesto (npr. "Corviglia St. Moritz, Engadin")."""
    t = re.search(r'<title>(.*?)</title>', page, re.S | re.I)
    h = re.search(r'<h1[^>]*>(.*?)</h1>', page, re.S | re.I)
    txt = lambda x: re.sub(r'\s+', ' ', _html.unescape(re.sub(r'<[^>]+>', ' ', x))).strip()
    title = re.sub(r'\s*ski maps?\s*$', '', txt(t.group(1)), flags=re.I) if t else ''
    h1 = txt(h.group(1)) if h else ''
    rest = h1[len(title):].strip(' ,-') if title and h1.lower().startswith(title.lower()) else ''
    return title, rest.split(',')[0].strip()

SKINFO = {}
NIJE_SKI = re.compile(r'master ?plan|village|base area|real estate|lodging|nordic only', re.I)
def mape(sid, ime=''):
    """Najnovije mape za skijanje (tip "downhill") sa skimap.org: prvo PDF, inače slika.
    Na stranici skijališta posle linka /skimaps/view/ID idu autor, tip mape (npr. "summer", "downhill") i link /skimaps/edit/ID."""
    if not sid: return []
    html = http_text(f'https://skimap.org/skiareas/view/{sid}')
    if not html: return []
    SKINFO[sid] = skimap_ime(html)
    parts = re.split(r'(?=/skimaps/view/\d+)', html)
    ski, ostale = [], []
    for seg in parts[1:]:
        m = re.match(r'/skimaps/view/(\d+)', seg)
        if not m: continue
        mid = m.group(1)
        if mid in [m for m, _ in ski + ostale]: continue
        e = seg.find('/skimaps/edit/' + mid)
        txt = re.sub(r'<[^>]+>', ' ', seg[:e] if e > 0 else seg[:2500])
        if LETO.search(txt) or NIJE_SKI.search(txt): continue  # letnja mapa, i kad opis pominje "downhill" (npr. MTB)
        if re.search(r'downhill|alpine|piste', txt, re.I): ski.append((mid, txt))
        elif not PESKE.search(txt): ostale.append((mid, txt))
    # Kad skimap.org vodi više delova zajedno pod drugim imenom (npr. Davos Klosters: Parsenn, Jakobshorn...), prvo mape koje pominju ime skijališta.
    reci = [w for w in re.findall(r'[\w-]{5,}', ime) if w.lower() not in ('arena', 'resort', 'skigebiet', 'comprensorio', 'domaine', 'skiarena', 'dolomiti')]
    if any(w.lower() in SKINFO[sid][0].lower() for w in reci): reci = []  # stranica je baš za ovo skijalište: najnovija mapa
    imaju = lambda L: [m for m, t in L if any(w.lower() in t.lower() for w in reci)]
    ids = imaju(ski) or [m for m, _ in ski] or imaju(ostale) or [m for m, _ in ostale]
    out, slika = [], None
    for mid in ids[:6]:
        loc = location(f'https://skimap.org/skimaps/view/{mid}'); time.sleep(0.5)
        if not loc: continue
        if loc.startswith('/'): loc = 'https://skimap.org' + loc
        pr = proveri(loc); print('mapa', mid, loc, pr)
        if 'image' in pr.get('tip', ''):  # neki serveri ne daju slike kad link dolazi sa drugog sajta (Referer)
            try:
                with urllib.request.urlopen(urllib.request.Request(loc, headers=dict(UA, Referer='https://misacrni.github.io/', Range='bytes=0-1023')), timeout=30) as r: print('  sa Referer:', r.status)
            except Exception as e: print('  sa Referer:', e)
        if not pr.get('ok') or 'html' in pr.get('tip', ''): continue  # fajl se ne otvara: sledeća mapa
        if loc.lower().split('?')[0].endswith('.pdf') or 'pdf' in pr.get('tip', ''):
            out.append({'url': loc, 'tip': 'pdf', 'skimap': mid, 'mb': pr.get('mb')}); break
        if not slika and (pr.get('mb') is None or pr['mb'] <= 25): slika = {'url': loc, 'tip': 'slika', 'skimap': mid, 'mb': pr.get('mb')}
    if not out and slika: out.append(slika)
    print('mape', sid, ids[:4], out)
    return out

cat = json.load(open('katalog/skijalista-evropa.json'))
F = cat['fields']; areas = [dict(zip(F, a)) for a in cat['areas']]
acc = json.load(open('katalog/pristupne-tacke.json'))
TODAY = datetime.date.today().isoformat()

LIFTS = None
def lifts_for(ids):
    """Donje stanice žičara (ime, tip, lat, lon) za izabrana skijališta, iz OpenSkiMap lifts.geojson."""
    global LIFTS
    if LIFTS is None:
        path = sys.argv[1] if len(sys.argv) > 1 and os.path.exists(sys.argv[1]) else '/tmp/lifts.geojson'
        if not os.path.exists(path):
            print('preuzimam lifts.geojson')
            with urllib.request.urlopen(urllib.request.Request('https://tiles.openskimap.org/geojson/lifts.geojson', headers=UA), timeout=300) as r, open(path, 'wb') as f:
                while True:
                    b = r.read(1 << 20)
                    if not b: break
                    f.write(b)
        LIFTS = json.load(open(path)).get('features', [])
    out = {i: [] for i in ids}
    for lf in LIFTS:
        lp = lf.get('properties') or {}
        if lp.get('liftType') in ('magic_carpet', 'zip_line') or lp.get('status') not in (None, 'operating'): continue
        sids = [(sa.get('properties', {}).get('id') if isinstance(sa, dict) else sa) for sa in lp.get('skiAreas') or []]
        hit = [i for i in sids if i in out]
        if not hit: continue
        geo = lf.get('geometry') or {}; c = geo.get('coordinates') or []
        if geo.get('type') == 'MultiLineString': c = c[0] if c else []
        if len(c) < 2: continue
        a0, a1 = c[0], c[-1]
        if len(a0) > 2 and len(a1) > 2 and a1[2] < a0[2]: a0, a1 = a1, a0
        for i in hit:
            out[i].append({'n': lp.get('name') or '', 't': lp.get('liftType') or '', 'lat': round(a0[1], 5), 'lon': round(a0[0], 5),
                           'z': round(a0[2]) if len(a0) > 2 else None,
                           'top': [round(a1[1], 5), round(a1[0], 5), round(a1[2]) if len(a1) > 2 else None]})
    return out

def ruta(a, pts, sl, so, maxmin):
    """Najkraća vožnja do najbliže donje stanice (OSRM), sa zaobilaženjem prevoja zatvorenih zimi. Vraća (red, razlog odbacivanja)."""
    coords = ';'.join(f'{p[1]},{p[0]}' for p in [[sl, so]] + pts)
    t = get(f'{OSRM}/table/v1/driving/{coords}?sources=0&annotations=duration,distance')
    if not t: return dict(a), 'OSRM nije odgovorio'
    dur = t['durations'][0][1:]; dist = t['distances'][0][1:]
    if not any(d is not None for d in dur): return dict(a), 'nema rute'
    best = min((d, i) for i, d in enumerate(dur) if d is not None)
    p = pts[best[1]]
    mins = round(best[0] / 60); kmv = round(dist[best[1]] / 1000) if dist[best[1]] else None
    prevoj = napomena = None
    if mins <= maxmin + 30:
        r = get(f'{OSRM}/route/v1/driving/{so},{sl};{p[1]},{p[0]}?overview=full&geometries=geojson&alternatives=3')
        if r:
            def preko(rt):
                line = rt['geometry']['coordinates']
                return next((n for n, (la, lo) in PREVOJI.items() if any(haversine(la, lo, q[1], q[0]) < 1.0 for q in line)), None)
            rts = r['routes']; p0 = preko(rts[0])
            if p0:
                ok = [rt for rt in rts[1:] if not preko(rt)]
                d0 = haversine(sl, so, p[0], p[1])
                for wn, (wa, wo) in OTVORENI.items():
                    if haversine(sl, so, wa, wo) + haversine(wa, wo, p[0], p[1]) > 1.5 * d0 + 20: continue
                    rw = get(f'{OSRM}/route/v1/driving/{so},{sl};{wo},{wa};{p[1]},{p[0]}?overview=full&geometries=geojson')
                    if rw and not preko(rw['routes'][0]):
                        ok.append(rw['routes'][0])
                if ok:
                    rt = min(ok, key=lambda x: x['duration'])
                    mins = round(rt['duration'] / 60); kmv = round(rt['distance'] / 1000)
                    napomena = f'zaobilazno, jer je {p0} zimi zatvoren'
                else:
                    prevoj = p0
    row = {**a, 'voznja_min': mins, 'voznja_km': kmv, 'ulaz_lat': p[0], 'ulaz_lon': p[1], 'napomena': napomena}
    if prevoj:
        return row, f'najbrža ruta ide preko prevoja {prevoj}, zatvorenog zimi, a zaobilaznu OSRM nije našao'
    return row, None

for pf in sorted(glob.glob('trips/*/putovanje.json')):
    T = json.load(open(pf)); tdir = os.path.dirname(pf)
    if (T.get('do') or '9999') < TODAY and os.path.exists(tdir + '/data/kandidati.json'):
        print(pf, ': put je prošao, preskačem'); continue
    cpath = tdir + '/data/rute-kes.json'
    try: CACHE = json.load(open(cpath))
    except Exception: CACHE = {}
    s = T.get('smestaj') or {}
    prof = 'porodica' if T.get('profil') == 'porodica' else 'drustvo'
    od, do = T.get('od'), T.get('do')
    dana = (datetime.date.fromisoformat(do) - datetime.date.fromisoformat(od)).days + 1 if od and do else 1
    maxmin, minkm, pre = T.get('voznja_max_min', 60), T.get('min_km', 30), T.get('krug_km', 100)
    if s.get('lat') is None:
        print(pf, ': nema smeštaja, preskačem'); continue
    sl, so = s['lat'], s['lon']
    cand = []
    for a in areas:
        if a['km'] < minkm or a['ocena_d'] is None: continue
        pts = acc.get(a['id']) or [[a['lat'], a['lon']]]
        if min(haversine(sl, so, p[0], p[1]) for p in pts) <= pre:
            cand.append((a, pts))
    print(pf, ': kandidata u krugu', pre, 'km sa bar', minkm, 'km staza:', len(cand))
    izabrana, odbacena = [], []
    novi = {}
    for a, pts in cand:
        ck = hashlib.sha1(json.dumps([round(sl, 4), round(so, 4), pts]).encode()).hexdigest()[:16]
        if ck in CACHE:
            row = {**a, **CACHE[ck]['row']}; novi[ck] = CACHE[ck]
            if CACHE[ck].get('razlog'):
                odbacena.append({**row, 'razlog': CACHE[ck]['razlog']}); continue
        else:
            row, razlog = ruta(a, pts, sl, so, maxmin)
            novi[ck] = {'row': {k: row.get(k) for k in ('voznja_min', 'voznja_km', 'ulaz_lat', 'ulaz_lon', 'napomena')}, 'razlog': razlog}
            if razlog:
                odbacena.append({**row, 'razlog': razlog}); continue
        if row['voznja_min'] > maxmin:
            odbacena.append({**row, 'razlog': f"vožnja {row['voznja_min']} min, više od {maxmin}"}); continue
        mins = row['voznja_min']
        vals = vrednosti(a, prof, dana); vals['voznja'] = mins
        o_s, bod_s, _ = oceni(vrednosti(a, prof, 1), prof)
        o_t, bod_t, pop = oceni(vals, prof, ('staticki', 'putovanje'))
        izabrana.append({**row, 'vals': vals, 'bodovi': bod_t, 'ocena_staticka': o_s, 'ocena_putovanja': o_t,
                         'popunjeno': pop, 'opis': oznaka(o_t)})
    # Skijalište koje je organizator izabrao u obrascu uvek je među prikazanima, i kad ne ispunjava uslove.
    obav = ([(T.get('skijaliste') or {}).get('id')] if (T.get('skijaliste') or {}).get('id') else []) + list(T.get('obavezna') or [])
    try:  # skijališta iz plana dana (i dodatnih dana) su uvek u putovanju
        PL = json.load(open(tdir + '/data/plan.json'))
        for e in (PL.get('dani') or {}).values():
            for i in (e.get('id'), (e.get('popodne') or {}).get('id')):
                if i and i not in obav: obav.append(i)
    except Exception: pass
    obav = list(dict.fromkeys(obav))
    for home_id in obav:
        izabrana = [x for x in izabrana if x['id'] != home_id]
        odbacena = [x for x in odbacena if x['id'] != home_id]
        a = next((x for x in areas if x['id'] == home_id), None)
        if a:
            pts = acc.get(a['id']) or [[a['lat'], a['lon']]]
            ck = hashlib.sha1(json.dumps([round(sl, 4), round(so, 4), pts]).encode()).hexdigest()[:16]
            if ck in CACHE: row = {**a, **CACHE[ck]['row']}; novi[ck] = CACHE[ck]
            else:
                row, razlog = ruta(a, pts, sl, so, 999)
                novi[ck] = {'row': {k: row.get(k) for k in ('voznja_min', 'voznja_km', 'ulaz_lat', 'ulaz_lon', 'napomena')}, 'razlog': razlog}
            vals = vrednosti(a, prof, dana); vals['voznja'] = row.get('voznja_min')
            o_s, _, _ = oceni(vrednosti(a, prof, 1), prof)
            o_t, bod_t, pop = oceni(vals, prof, ('staticki', 'putovanje'))
            izabrana.append({**row, 'vals': vals, 'bodovi': bod_t, 'ocena_staticka': o_s, 'ocena_putovanja': o_t, 'popunjeno': pop, 'opis': oznaka(o_t), 'glavno': True})
    os.makedirs(tdir + '/data', exist_ok=True)
    json.dump(novi, open(cpath, 'w'), separators=(',', ':'))
    inb = lambda x, b: b and b[0] <= x['lat'] <= b[2] and b[1] <= x['lon'] <= b[3]
    krov = [x for x in izabrana if not x.get('glavno') and sum(1 for y in izabrana if y is not x and inb(y, x.get('bbox'))) >= 3]
    for x in krov: odbacena.append({**x, 'razlog': 'krovno skijalište, prikazani su njegovi delovi'})
    izabrana = [x for x in izabrana if x not in krov]
    izabrana.sort(key=lambda x: -x['km'])
    deca = []
    for i, x in enumerate(izabrana):
        if x.get('glavno'): continue
        veci = next((y for y in izabrana[:i] if y not in deca and inb(x, y.get('bbox'))), None)
        if veci: deca.append(x); odbacena.append({**x, 'razlog': 'deo skijališta ' + veci['name']})
    izabrana = [x for x in izabrana if x not in deca]
    izabrana.sort(key=lambda x: (not x.get('glavno'), -x['ocena_putovanja']))
    maxn = int(T.get('max_skijalista', 5))
    sm = [a for a in areas if a.get('skimap')]
    top, ostala, sid_of = [], [], {}
    for x in izabrana:
        if len(top) >= maxn and not x.get('glavno'):
            ostala.append({**x, 'razlog': f'nije među {maxn} najbolje ocenjenih'}); continue
        sid = x.get('skimap')
        if not sid:
            pts = acc.get(x['id']) or [[x['lat'], x['lon']]]
            near = min(sm, key=lambda b: min(haversine(b['lat'], b['lon'], q[0], q[1]) for q in pts), default=None)
            if near and min(haversine(near['lat'], near['lon'], q[0], q[1]) for q in pts) < 8:
                sid = near['skimap']; x['skimap_iz'] = near['name']
        sid_of[x['id']] = sid
        x['mape'] = mape(sid, x.get('name', ''))
        if not x['mape'] and not x.get('glavno'):
            ostala.append({**x, 'razlog': 'nema mape staza na skimap.org'}); continue
        top.append(x)
    odbacena = ostala + odbacena
    lf = lifts_for([x['id'] for x in top])
    for x in top:
        x['zicare'] = sorted(lf.get(x['id'], []), key=lambda q: (q['z'] if q['z'] is not None else 9999))
        title, mesto = SKINFO.get(x.get('skimap') or sid_of.get(x['id']), ('', ''))
        ime = x['name'].split(',')[0].strip()
        # mesto uz ime samo kad je ime jedna reč (npr. Corviglia -> St. Moritz), i kad ne ponavlja reč iz imena
        dodatak = title if x.get('skimap_iz') else (mesto if len(ime.split()) == 1 else '')
        reci = set(re.findall(r'\w+', ime.lower()))
        if dodatak and reci & set(re.findall(r'\w+', dodatak.lower())): dodatak = ''
        x['prikaz'] = ime + (f' ({dodatak})' if dodatak else '')
        if x['zicare']:
            u = min(x['zicare'], key=lambda q: haversine(q['lat'], q['lon'], x['ulaz_lat'], x['ulaz_lon']))
            x['ulaz'] = u
            zz = [q for q in x['zicare'] if q['z'] is not None]
            if zz:
                lo = min(zz, key=lambda q: q['z']); x['dno'] = {'lat': lo['lat'], 'lon': lo['lon'], 'z': lo['z']}
                tops = [q['top'] for q in zz if q['top'][2] is not None]
                if tops: hi = max(tops, key=lambda t: t[2]); x['vrh'] = {'lat': hi[0], 'lon': hi[1], 'z': hi[2]}
            for q in x['zicare']: q.pop('top', None)
    izabrana = sorted(top, key=lambda x: -x['ocena_putovanja'])
    odbacena.sort(key=lambda x: -x['km'])
    print('izabrano:', [(x['name'], x['voznja_min'], x['ocena_putovanja'], len(x.get('zicare', [])), x['mape']) for x in izabrana])
    keep = ['id', 'name', 'prikaz', 'country', 'lat', 'lon', 'bbox', 'ulaz_lat', 'ulaz_lon', 'ulaz', 'km', 'rb', 'vmin', 'vmax', 'spust', 'suma',
            'voznja_min', 'voznja_km', 'napomena', 'ocena_staticka', 'ocena_putovanja', 'opis', 'bodovi', 'vals', 'popunjeno', 'web',
            'mape', 'skimap_iz', 'zicare', 'glavno', 'dno', 'vrh']
    json.dump({'putovanje': T.get('naziv'), 'profil': prof, 'dana': dana, 'max': maxn, 'kriterijumi': K['verzija'],
               'katalog': cat['date'], 'napravljeno': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
               'izabrana': [{k: x.get(k) for k in keep} for x in izabrana],
               'odbacena': [{k: x.get(k) for k in ('id', 'name', 'country', 'km', 'voznja_min', 'razlog')} for x in odbacena]},
              open(tdir + '/data/kandidati.json', 'w'), ensure_ascii=False, indent=1)

    wb = Workbook(); ws = wb.active; ws.title = 'Izabrana skijališta'
    kr_all = K['staticki'] + K['putovanje']
    ws.append([f"{T.get('naziv', '')}: {od} – {do} ({dana} dana), profil {prof}, smeštaj {s.get('naziv', '')}, vožnja do {maxmin} min, bar {minkm} km staza"])
    ws.append([])
    hdr = ['Skijalište', 'Ocena za putovanje', 'Opis', 'Statička ocena', 'Popunjeno', 'Vožnja (min)', 'Vožnja (km)', 'Napomena o ruti', 'Staze (km)',
           'Crvene i crne (km)'] + [k['naziv'] for k in kr_all] + ['Bodovi: ' + k['naziv'] for k in kr_all]
    ws.append(hdr)
    for x in izabrana:
        ws.append([x['prikaz'], x['ocena_putovanja'], x['opis'], x['ocena_staticka'], x['popunjeno'], x['voznja_min'], x['voznja_km'],
                   x.get('napomena') or '', x['km'], x['rb']] + [x['vals'].get(k['id']) for k in kr_all] + [x['bodovi'].get(k['id']) for k in kr_all])
    ws.append([])
    ws.append(['Nove staze računa aplikacija iz tvoje istorije, pa ovde nisu; ocena je prosek kriterijuma koji imaju podatak.'])
    ws.append(['Vožnja je OSRM procena po OpenStreetMap putevima do najbliže donje stanice žičare, bez zimskih uslova i gužve.'])
    for x in izabrana:
        ws.append([x['prikaz'] + ': mapa staza', x['mape'][0]['url'] if x.get('mape') else ''])
    fill = PatternFill('solid', fgColor='F3F3F3')
    for i in range(1, len(hdr) + 1):
        ws.column_dimensions[get_column_letter(i)].width = 30 if i == 1 else 11
        c = ws.cell(3, i); c.font = Font(bold=True); c.fill = fill
    ws.cell(1, 1).font = Font(bold=True)
    ws2 = wb.create_sheet('Odbačena')
    ws2.append(['Skijalište', 'Država', 'Staze (km)', 'Vožnja (min)', 'Razlog'])
    for x in odbacena:
        ws2.append([x['name'], x['country'], x['km'], x.get('voznja_min'), x['razlog']])
    for i, w in enumerate([34, 8, 10, 11, 60], 1):
        ws2.column_dimensions[get_column_letter(i)].width = w
        c = ws2.cell(1, i); c.font = Font(bold=True); c.fill = fill
    src = wb.create_sheet('Izvor')
    for line in [['Skijališta', 'OpenSkiMap.org, © OpenStreetMap contributors, ODbL (katalog od ' + cat['date'] + ')'],
                 ['Vožnja', 'OSRM (Project OSRM), podaci © OpenStreetMap contributors, ODbL'],
                 ['Mape staza', 'skimap.org'],
                 ['Kriterijumi', 'katalog/kriterijumi.json, verzija ' + K['verzija']]]:
        src.append(line)
    src.column_dimensions['A'].width = 14; src.column_dimensions['B'].width = 90
    wb.save(tdir + '/kandidati.xlsx')
