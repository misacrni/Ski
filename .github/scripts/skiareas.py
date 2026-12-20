"""OpenSkiMap ski_areas.geojson -> katalog/skijalista-evropa.xlsx, katalog/skijalista-evropa.json, katalog/pristupne-tacke.json.
Statička ocena po katalog/kriterijumi.json (bez smeštaja, datuma i lične istorije).
Podaci: © OpenSkiMap.org, © OpenStreetMap contributors, licenca ODbL."""
import json, sys, os, re, datetime
from collections import Counter
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

sys.path.insert(0, os.path.dirname(__file__))
from ocena import K, vrednosti, oceni, oznaka

data = json.load(open(sys.argv[1]))
feats = data.get('features', [])
print('ukupno objekata:', len(feats))

# Donje stanice žičara po skijalištu (pristupne tačke za vožnju), iz lifts.geojson ako postoji.
bottoms = {}
if len(sys.argv) > 2 and os.path.exists(sys.argv[2]):
    lifts_all = json.load(open(sys.argv[2])).get('features', [])
    print('žičara:', len(lifts_all))
    if lifts_all: print('primer osobina žičare:', sorted((lifts_all[0].get('properties') or {}).keys()))
    for lf in lifts_all:
        lp = lf.get('properties') or {}
        if lp.get('liftType') in ('magic_carpet', 'zip_line'): continue
        geo = lf.get('geometry') or {}
        c = geo.get('coordinates') or []
        if geo.get('type') == 'MultiLineString': c = c[0] if c else []
        if geo.get('type') not in ('LineString', 'MultiLineString') or len(c) < 2: continue
        a0, a1 = c[0], c[-1]
        if len(a0) > 2 and len(a1) > 2 and a1[2] < a0[2]: a0 = a1
        z = a0[2] if len(a0) > 2 else None
        for sa in lp.get('skiAreas') or []:
            sid = sa.get('properties', {}).get('id') if isinstance(sa, dict) else sa
            if sid: bottoms.setdefault(sid, []).append((z if z is not None else 9999, round(a0[1], 4), round(a0[0], 4)))
    print('skijališta sa donjim stanicama:', len(bottoms))

def coords_of(g):
    pts = []
    def walk(x):
        if isinstance(x, (list, tuple)) and x and isinstance(x[0], (int, float)):
            pts.append(x)
        elif isinstance(x, (list, tuple)):
            for y in x: walk(y)
    if g: walk(g.get('coordinates'))
    return pts

def num(x):
    return x if isinstance(x, (int, float)) else None

def g(d, *ks):
    for k in ks:
        if not isinstance(d, dict): return None
        d = d.get(k)
    return d

EASY = {'novice', 'easy'}; RED = {'intermediate'}; BLACK = {'advanced', 'expert'}
GONDOLA = {'gondola', 'cable_car', 'mixed_lift', 'funicular'}; CHAIR = {'chair_lift'}
DRAG = {'drag_lift', 't-bar', 'j-bar', 'platter', 'rope_tow'}; CARPET = {'magic_carpet'}

rows, access = [], {}
for f in feats:
    p = f.get('properties') or {}
    acts = p.get('activities') or []
    if acts and 'downhill' not in acts: continue
    pts = coords_of(f.get('geometry'))
    if not pts: continue
    lat = round(sum(q[1] for q in pts) / len(pts), 5); lon = round(sum(q[0] for q in pts) / len(pts), 5)
    if not (34 <= lat <= 72 and -25 <= lon <= 45): continue
    st = p.get('statistics') or {}
    diff = g(st, 'runs', 'byActivity', 'downhill', 'byDifficulty') or {}
    km = {'easy': 0, 'red': 0, 'black': 0, 'other': 0}
    for d, v in diff.items():
        L = num(g(v, 'lengthInKm')) or 0
        km['easy' if d in EASY else 'red' if d in RED else 'black' if d in BLACK else 'other'] += L
    lifts = g(st, 'lifts', 'byType') or {}
    cnt = {'gondola': 0, 'chair': 0, 'drag': 0, 'carpet': 0, 'other': 0}
    rise = rise_n = big = big_n = 0
    for t, v in lifts.items():
        c = num(g(v, 'count')) or 0
        key = 'gondola' if t in GONDOLA else 'chair' if t in CHAIR else 'drag' if t in DRAG else 'carpet' if t in CARPET else 'other'
        cnt[key] += c
        ce = num(g(v, 'combinedElevationChange'))
        if ce is not None and key != 'carpet':
            rise += ce; rise_n += c
            if key in ('gondola', 'chair'):
                big += ce; big_n += c
    vmin = num(st.get('minElevation')) or num(g(st, 'runs', 'minElevation'))
    vmax = num(st.get('maxElevation')) or num(g(st, 'runs', 'maxElevation'))
    pl = p.get('places') or ([p['location']] if p.get('location') else [])
    # Država: kod skijališta na granici prvo odlučuje domen sajta (npr. Nassfeld: .at), zatim najčešća među mestima, pa prvo mesto.
    ccs = [q.get('iso3166_1Alpha2') for q in pl if q.get('iso3166_1Alpha2')]
    w0 = ((p.get('websites') or [''])[0] or '').lower()
    tld = (re.search(r'https?://[^/]*\.([a-z]{2})(?:[/:]|$)', w0) or [None, ''])[1]
    rank = sorted(Counter(ccs).items(), key=lambda kv: (0 if kv[0].lower() == tld else 1, -kv[1], ccs.index(kv[0])))
    cc = rank[0][0] if rank else ''
    loc = next((q for q in pl if q.get('iso3166_1Alpha2') == cc), pl[0] if pl else {})
    en = g(loc, 'localized', 'en') or {}
    skimap = next((s.get('id') for s in (p.get('sources') or []) if s.get('type') == 'skimap.org'), None)
    total = km['easy'] + km['red'] + km['black']
    lons = [q[0] for q in pts]; lats = [q[1] for q in pts]
    r = {
        'id': p.get('id') or f.get('id'), 'name': p.get('name') or '', 'country': cc, 'zemlje': '/'.join(dict.fromkeys(ccs)),
        'region': en.get('region') or '', 'locality': en.get('locality') or '', 'lat': lat, 'lon': lon,
        'bbox': [round(min(lats), 4), round(min(lons), 4), round(max(lats), 4), round(max(lons), 4)],
        'status': p.get('status') or '', 'km': round(total, 1), 'easy': round(km['easy'], 1), 'red': round(km['red'], 1),
        'black': round(km['black'], 1), 'other': round(km['other'], 1), 'rb': round(km['red'] + km['black'], 1),
        'lifts': sum(cnt.values()), 'gondola': cnt['gondola'], 'chair': cnt['chair'], 'drag': cnt['drag'], 'carpet': cnt['carpet'],
        'avg_rise': round(rise / rise_n) if rise_n else None, 'spust': round(big / big_n) if big_n else None,
        'vmin': round(vmin) if vmin is not None else None, 'vmax': round(vmax) if vmax is not None else None,
        'web': ', '.join((p.get('websites') or [])[:1]), 'skimap': skimap,
        'alps': 'da' if 43.6 <= lat <= 48.3 and 5.0 <= lon <= 16.5 else 'ne'}
    r['vert'] = r['vmax'] - r['vmin'] if r['vmin'] is not None and r['vmax'] is not None else None
    ok = r['km'] > 0 and r['status'] in ('', 'operating')
    for prof, sfx in (('drustvo', 'd'), ('porodica', 'p')):
        vals = vrednosti(r, prof)
        o, bod, pop = oceni(vals, prof) if ok else (None, {}, 0)
        r['ocena_' + sfx] = o; r['bod_' + sfx] = bod; r['pop_' + sfx] = pop
        r['suma'] = vals['suma']
    r['opis'] = oznaka(r['ocena_d'])
    rows.append(r)
    if r['km'] >= 10:
        b = sorted(set(bottoms.get(r['id'], [])))
        if b:
            access[r['id']] = [[q[1], q[2]] for q in b[:12]]
        else:
            step = max(1, len(pts) // 12)
            access[r['id']] = [[lat, lon]] + [[round(q[1], 4), round(q[0], 4)] for q in pts[::step][:12]]

rows.sort(key=lambda r: (-(r['ocena_d'] if r['ocena_d'] is not None else -1), -r['km']))
print('Evropa, spust:', len(rows), '| sa stazama:', sum(1 for r in rows if r['km'] > 0), '| ocenjeno:', sum(1 for r in rows if r['ocena_d'] is not None))

cols = [('Naziv', 'name', 34), ('Ocena (društvo)', 'ocena_d', 9), ('Ocena (porodica)', 'ocena_p', 9), ('Opis (društvo)', 'opis', 11),
        ('Država', 'country', 7), ('Region', 'region', 18), ('Mesto', 'locality', 16),
        ('Staze (km)', 'km', 9), ('Lake (km)', 'easy', 8), ('Crvene (km)', 'red', 8), ('Crne (km)', 'black', 8),
        ('Crvene i crne (km)', 'rb', 9), ('Freeride i bez oznake (km)', 'other', 10), ('Žičare', 'lifts', 7), ('Kabinske', 'gondola', 8),
        ('Sedežnice', 'chair', 8), ('Vučnice', 'drag', 8), ('Trake', 'carpet', 6), ('Prosečan uspon žičare (m)', 'avg_rise', 10),
        ('Dužina spusta: uspon sedežnica i kabina (m)', 'spust', 12), ('Najniža tačka (m)', 'vmin', 9), ('Najviša tačka (m)', 'vmax', 9),
        ('Vertikala (m)', 'vert', 9), ('Šuma (% vertikale ispod 2000 m)', 'suma', 10)]
bcols = [('Bodovi vertikala', 'vertikala'), ('Bodovi dovoljno za 1 dan (društvo)', 'dovoljno'), ('Bodovi vrh', 'vrh'),
         ('Bodovi dužina spusta', 'spust'), ('Bodovi šuma', 'suma')]
tail = [('Alpe (približno)', 'alps', 8), ('Status', 'status', 10), ('Širina', 'lat', 9), ('Dužina', 'lon', 9),
        ('Sajt', 'web', 28), ('OpenSkiMap ID', 'id', 42), ('skimap.org ID', 'skimap', 10)]
wb = Workbook(); ws = wb.active; ws.title = 'Skijališta Evropa'
hdr = [c[0] for c in cols] + [b[0] for b in bcols] + ['Bodovi dovoljno za 1 dan (porodica)'] + [c[0] for c in tail]
ws.append(hdr)
for r in rows:
    ws.append([r[c[1]] for c in cols] + [r['bod_d'].get(b[1]) for b in bcols] + [r['bod_p'].get('dovoljno')] + [r[c[1]] for c in tail])
widths = [c[2] for c in cols] + [9] * (len(bcols) + 1) + [c[2] for c in tail]
fill = PatternFill('solid', fgColor='F3F3F3')
for i, w in enumerate(widths, 1):
    ws.column_dimensions[get_column_letter(i)].width = w
    c = ws.cell(1, i); c.font = Font(bold=True); c.fill = fill
ws.freeze_panes = 'B2'; ws.auto_filter.ref = ws.dimensions

kr = wb.create_sheet('Kriterijumi')
kr.append(['Kriterijum', 'Društvo %', 'Porodica %', 'A = 100', 'B = 75', 'C = 50', 'D = 25', 'E = 0', 'Šta se meri'])
for k in K['staticki']:
    p = k['pragovi']; s = '≥' if k.get('vise_je_bolje', True) else '≤'
    kr.append([k['naziv'], k['drustvo'], k['porodica'], f'{s} {p[0]}', f'{s} {p[1]}', f'{s} {p[2]}', f'{s} {p[3]}', 'ostalo', k['opis']])
kr.append([])
kr.append(['Ocena je ponderisani prosek bodova kriterijuma koji imaju podatak; kriterijum bez podatka se ne računa.'])
kr.append(['Oznake: ' + ', '.join(f'{n} od {t}' for t, n in K['oznake'] if t)+ ', ispod toga Slabo.'])
kr.append(['Kad se doda putovanje: dovoljno za dana se računa za stvarni broj dana, a dodaju se i ' + ', '.join(k['naziv'].lower() for k in K['putovanje']) + '.'])
kr.append(['Izbačeno: ' + K['izbacieno']])
for i, w in enumerate([34, 9, 9, 9, 9, 9, 9, 8, 100], 1):
    kr.column_dimensions[get_column_letter(i)].width = w
    kr.cell(1, i).font = Font(bold=True); kr.cell(1, i).fill = fill

src = wb.create_sheet('Izvor')
today = datetime.date.today().isoformat()
for line in [
    ['Podaci', 'OpenSkiMap.org (ski_areas.geojson), preuzeto ' + today],
    ['Licenca', '© OpenSkiMap.org i OpenStreetMap contributors, Open Database License (ODbL)'],
    ['Napomena', 'Staze (km) su lake, crvene i crne. Freeride i staze bez oznake težine su u posebnoj koloni i ne ulaze u zbir.'],
    ['Napomena', 'Kilometri su iz ucrtanih staza u OpenStreetMap-u, pa su obično manji od zvaničnih brojki skijališta (oko 0,64 za skijališta oko Livigna).'],
    ['Napomena', 'Visine i uspon žičara OpenSkiMap računa iz podataka o terenu. Prazno polje znači da podatak ne postoji.'],
    ['Napomena', 'Veštački sneg nije u tabeli: u OpenStreetMap-u je ucrtan za oko 1% skijališta, pa nije pouzdan.'],
    ['Napomena', 'Kolona Alpe je gruba podela po koordinatama (43,6–48,3° severno, 5–16,5° istočno).'],
    ['Broj skijališta', len(rows)]]:
    src.append(line)
src.column_dimensions['A'].width = 16; src.column_dimensions['B'].width = 110
wb.save('katalog/skijalista-evropa.xlsx')

keys = ['id', 'name', 'country', 'lat', 'lon', 'bbox', 'km', 'easy', 'red', 'black', 'rb', 'lifts', 'avg_rise', 'spust',
        'vmin', 'vmax', 'suma', 'ocena_d', 'ocena_p', 'web', 'skimap', 'locality', 'zemlje']
json.dump({'source': 'OpenSkiMap.org, © OpenStreetMap contributors, ODbL', 'date': today, 'kriterijumi': K['verzija'], 'fields': keys,
           'areas': [[r[k] for k in keys] for r in rows]}, open('katalog/skijalista-evropa.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(access, open('katalog/pristupne-tacke.json', 'w'), separators=(',', ':'))
