"""OpenSkiMap ski_areas.geojson -> katalog/skijalista-evropa.xlsx i katalog/skijalista-evropa.json.
Podaci: © OpenSkiMap.org, © OpenStreetMap contributors, licenca ODbL."""
import json, sys, datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

SRC = sys.argv[1]
data = json.load(open(SRC))
feats = data.get('features', [])
print('ukupno objekata:', len(feats))
if feats:
    json.dump(feats[0].get('properties', {}), open('katalog/primer-osobina.json', 'w'), ensure_ascii=False, indent=1)

def centroid(g):
    if not g: return None, None
    t, c = g.get('type'), g.get('coordinates')
    pts = []
    def walk(x):
        if isinstance(x, (list, tuple)) and x and isinstance(x[0], (int, float)):
            pts.append(x)
        elif isinstance(x, (list, tuple)):
            for y in x: walk(y)
    walk(c)
    if not pts: return None, None
    return round(sum(p[1] for p in pts) / len(pts), 5), round(sum(p[0] for p in pts) / len(pts), 5)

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

rows = []
for f in feats:
    p = f.get('properties') or {}
    acts = p.get('activities') or []
    if acts and 'downhill' not in acts: continue
    lat, lon = centroid(f.get('geometry'))
    if lat is None or not (34 <= lat <= 72 and -25 <= lon <= 45): continue
    st = p.get('statistics') or {}
    diff = g(st, 'runs', 'byActivity', 'downhill', 'byDifficulty') or {}
    km = {'easy': 0, 'red': 0, 'black': 0, 'other': 0}; snow = 0
    for d, v in diff.items():
        L = num(g(v, 'lengthInKm')) or 0
        snow += num(g(v, 'snowmakingLengthInKm')) or 0
        key = 'easy' if d in EASY else 'red' if d in RED else 'black' if d in BLACK else 'other'
        km[key] += L
    lifts = g(st, 'lifts', 'byType') or {}
    cnt = {'gondola': 0, 'chair': 0, 'drag': 0, 'carpet': 0, 'other': 0}; rise = 0; rise_n = 0
    for t, v in lifts.items():
        c = num(g(v, 'count')) or 0
        key = 'gondola' if t in GONDOLA else 'chair' if t in CHAIR else 'drag' if t in DRAG else 'carpet' if t in CARPET else 'other'
        cnt[key] += c
        ce = num(g(v, 'combinedElevationChange'))
        if ce is not None and key != 'carpet':
            rise += ce; rise_n += c
    vmin = num(st.get('minElevation')) or num(g(st, 'runs', 'minElevation'))
    vmax = num(st.get('maxElevation')) or num(g(st, 'runs', 'maxElevation'))
    pl = p.get('places') or ([p['location']] if p.get('location') else [])
    loc = pl[0] if pl else {}
    en = g(loc, 'localized', 'en') or {}
    skimap = next((s.get('id') for s in (p.get('sources') or []) if s.get('type') == 'skimap.org'), None)
    total = km['easy'] + km['red'] + km['black'] + km['other']
    nlifts = sum(cnt.values())
    alps = 43.6 <= lat <= 48.3 and 5.0 <= lon <= 16.5
    rows.append({
        'id': p.get('id') or f.get('id'), 'name': p.get('name') or '', 'country': loc.get('iso3166_1Alpha2') or '',
        'region': en.get('region') or '', 'locality': en.get('locality') or '', 'lat': lat, 'lon': lon,
        'status': p.get('status') or '', 'km': round(total, 1), 'easy': round(km['easy'], 1), 'red': round(km['red'], 1),
        'black': round(km['black'], 1), 'other': round(km['other'], 1), 'rb': round(km['red'] + km['black'], 1),
        'lifts': nlifts, 'gondola': cnt['gondola'], 'chair': cnt['chair'], 'drag': cnt['drag'], 'carpet': cnt['carpet'],
        'rise': round(rise) if rise_n else None, 'avg_rise': round(rise / rise_n) if rise_n else None,
        'vmin': round(vmin) if vmin is not None else None, 'vmax': round(vmax) if vmax is not None else None,
        'vert': round(vmax - vmin) if vmin is not None and vmax is not None else None,
        'snow_pct': round(100 * snow / total) if total else None,
        'web': ', '.join((p.get('websites') or [])[:1]), 'skimap': skimap, 'alps': 'da' if alps else 'ne'})
rows.sort(key=lambda r: -r['km'])
print('Evropa, spust:', len(rows), '| sa stazama:', sum(1 for r in rows if r['km'] > 0), '| Alpe:', sum(1 for r in rows if r['alps'] == 'da'))

cols = [('Naziv', 'name', 34), ('Država', 'country', 8), ('Region', 'region', 20), ('Mesto', 'locality', 18),
        ('Staze ukupno (km)', 'km', 11), ('Lake (km)', 'easy', 9), ('Crvene (km)', 'red', 9), ('Crne (km)', 'black', 9),
        ('Ostale (km)', 'other', 9), ('Crvene i crne (km)', 'rb', 11), ('Žičare', 'lifts', 8), ('Kabinske', 'gondola', 9),
        ('Sedežnice', 'chair', 9), ('Vučnice', 'drag', 9), ('Trake', 'carpet', 7), ('Uspon žičara ukupno (m)', 'rise', 12),
        ('Prosečan uspon žičare (m)', 'avg_rise', 12), ('Najniža tačka (m)', 'vmin', 10), ('Najviša tačka (m)', 'vmax', 10),
        ('Vertikala (m)', 'vert', 10), ('Veštački sneg (% staza)', 'snow_pct', 11), ('Alpe (približno)', 'alps', 9), ('Status', 'status', 11), ('Širina', 'lat', 9),
        ('Dužina', 'lon', 9), ('Sajt', 'web', 30), ('OpenSkiMap ID', 'id', 44), ('skimap.org ID', 'skimap', 11)]
wb = Workbook(); ws = wb.active; ws.title = 'Skijališta Evropa'
ws.append([c[0] for c in cols])
for r in rows: ws.append([r[c[1]] for c in cols])
hdr = PatternFill('solid', fgColor='F3F3F3')
for i, (_, _, w) in enumerate(cols, 1):
    ws.column_dimensions[get_column_letter(i)].width = w
    ws.cell(1, i).font = Font(bold=True); ws.cell(1, i).fill = hdr
ws.freeze_panes = 'B2'; ws.auto_filter.ref = ws.dimensions
src = wb.create_sheet('Izvor')
today = datetime.date.today().isoformat()
for line in [
    ['Podaci', 'OpenSkiMap.org (ski_areas.geojson), preuzeto ' + today],
    ['Licenca', '© OpenSkiMap.org i OpenStreetMap contributors, Open Database License (ODbL)'],
    ['Napomena', 'Kilometri i žičare su iz ucrtanih staza i žičara u OpenStreetMap-u, pa se mogu razlikovati od zvaničnih brojki skijališta.'],
    ['Napomena', 'Visine i uspon žičara OpenSkiMap računa iz podataka o terenu. Prazno polje znači da podatak ne postoji.'],
    ['Napomena', 'Veštački sneg je udeo ucrtanih staza označenih da imaju veštački sneg. Često nije ucrtan, pa 0 ne znači uvek da ga nema.'],
    ['Napomena', 'Kolona Alpe je gruba podela po koordinatama (43,6–48,3° severno, 5–16,5° istočno).'],
    ['Broj skijališta', len(rows)]]:
    src.append(line)
src.column_dimensions['A'].width = 16; src.column_dimensions['B'].width = 110
wb.save('katalog/skijalista-evropa.xlsx')
keys = ['id', 'name', 'country', 'lat', 'lon', 'km', 'easy', 'red', 'black', 'lifts', 'avg_rise', 'vmin', 'vmax', 'snow_pct', 'web']
json.dump({'source': 'OpenSkiMap.org, © OpenStreetMap contributors, ODbL', 'date': today, 'fields': keys,
           'areas': [[r[k] for k in keys] for r in rows]}, open('katalog/skijalista-evropa.json', 'w'), ensure_ascii=False, separators=(',', ':'))
