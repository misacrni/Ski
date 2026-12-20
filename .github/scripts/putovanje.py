"""Za svako trips/<id>/putovanje.json: skijališta do N min vožnje od smeštaja i bar M km staza, sa ocenom za putovanje.
Vožnja: OSRM (router.project-osrm.org, OpenStreetMap). Rute preko prevoja zatvorenih zimi se odbacuju.
Izlaz: trips/<id>/data/kandidati.json i trips/<id>/kandidati.xlsx."""
import json, sys, os, glob, time, datetime, urllib.request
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

cat = json.load(open('katalog/skijalista-evropa.json'))
F = cat['fields']; areas = [dict(zip(F, a)) for a in cat['areas']]
acc = json.load(open('katalog/pristupne-tacke.json'))

for pf in sorted(glob.glob('trips/*/putovanje.json')):
    T = json.load(open(pf)); tdir = os.path.dirname(pf)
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
    for a, pts in cand:
        coords = ';'.join(f'{p[1]},{p[0]}' for p in [[sl, so]] + pts)
        t = get(f'{OSRM}/table/v1/driving/{coords}?sources=0&annotations=duration,distance')
        if not t:
            odbacena.append({**a, 'razlog': 'OSRM nije odgovorio'}); continue
        dur = t['durations'][0][1:]; dist = t['distances'][0][1:]
        best = min((d, i) for i, d in enumerate(dur) if d is not None) if any(d is not None for d in dur) else None
        if not best:
            odbacena.append({**a, 'razlog': 'nema rute'}); continue
        p = pts[best[1]]
        r = get(f'{OSRM}/route/v1/driving/{so},{sl};{p[1]},{p[0]}?overview=full&geometries=geojson&alternatives=3')
        mins = round(best[0] / 60); kmv = round(dist[best[1]] / 1000) if dist[best[1]] else None
        prevoj = napomena = None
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
            odbacena.append({**row, 'razlog': f'najbrža ruta ide preko prevoja {prevoj}, zatvorenog zimi, a zaobilaznu OSRM nije našao'}); continue
        if mins > maxmin:
            odbacena.append({**row, 'razlog': f'vožnja {mins} min, više od {maxmin}'}); continue
        vals = vrednosti(a, prof, dana); vals['voznja'] = mins
        o_s, bod_s, _ = oceni(vrednosti(a, prof, 1), prof)
        o_t, bod_t, pop = oceni(vals, prof, ('staticki', 'putovanje'))
        izabrana.append({**row, 'vals': vals, 'bodovi': bod_t, 'ocena_staticka': o_s, 'ocena_putovanja': o_t,
                         'popunjeno': pop, 'opis': oznaka(o_t)})
    izabrana.sort(key=lambda x: -x['ocena_putovanja'])
    odbacena.sort(key=lambda x: -x['km'])
    print('izabrano:', [(x['name'], x['voznja_min'], x['ocena_putovanja']) for x in izabrana])
    os.makedirs(tdir + '/data', exist_ok=True)
    keep = ['id', 'name', 'country', 'lat', 'lon', 'ulaz_lat', 'ulaz_lon', 'km', 'rb', 'vmin', 'vmax', 'spust', 'suma',
            'voznja_min', 'voznja_km', 'napomena', 'ocena_staticka', 'ocena_putovanja', 'opis', 'bodovi', 'vals', 'popunjeno', 'web']
    json.dump({'putovanje': T.get('naziv'), 'profil': prof, 'dana': dana, 'kriterijumi': K['verzija'],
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
        ws.append([x['name'], x['ocena_putovanja'], x['opis'], x['ocena_staticka'], x['popunjeno'], x['voznja_min'], x['voznja_km'],
                   x.get('napomena') or '', x['km'], x['rb']] + [x['vals'].get(k['id']) for k in kr_all] + [x['bodovi'].get(k['id']) for k in kr_all])
    ws.append([])
    ws.append(['Nove staze računa aplikacija iz tvoje istorije, pa ovde nisu; ocena je prosek kriterijuma koji imaju podatak.'])
    ws.append(['Vožnja je OSRM procena po OpenStreetMap putevima do najbliže donje stanice žičare, bez zimskih uslova i gužve.'])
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
                 ['Kriterijumi', 'katalog/kriterijumi.json, verzija ' + K['verzija']]]:
        src.append(line)
    src.column_dimensions['A'].width = 14; src.column_dimensions['B'].width = 90
    wb.save(tdir + '/kandidati.xlsx')
