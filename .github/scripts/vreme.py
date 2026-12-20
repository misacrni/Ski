"""Dnevna prognoza za izabrana skijališta aktuelnih putovanja (od 7 dana pre skijanja do kraja puta).
Izvor: Open-Meteo (open-meteo.com, CC BY 4.0). Izlaz: trips/<id>/data/vreme.json."""
import json, glob, os, datetime, urllib.request, urllib.parse

UA = {'User-Agent': 'ski-plan (github.com/misacrni/Ski)'}
TODAY = datetime.date.today()

def nebo(code):
    """WMO kod vremena -> nivo neba iz kriterijuma: A sunčano, B malo oblaka, C oblačno, D sneg ili magla, E kiša."""
    if code is None: return None
    if code <= 1: return 'A'
    if code == 2: return 'B'
    if code == 3: return 'C'
    if code in (45, 48) or 71 <= code <= 77 or code in (85, 86): return 'D'
    return 'E'

for pf in sorted(glob.glob('trips/*/putovanje.json')):
    T = json.load(open(pf)); tdir = os.path.dirname(pf)
    if not T.get('od') or not T.get('do'): continue
    od, do = datetime.date.fromisoformat(T['od']), datetime.date.fromisoformat(T['do'])
    start = datetime.date.fromisoformat(T['osvezavanje_od']) if T.get('osvezavanje_od') else od - datetime.timedelta(days=7)
    if not (start <= TODAY <= do):
        print(pf, ': osvežavanje nije aktivno (', start, '–', do, ')'); continue
    try: K = json.load(open(tdir + '/data/kandidati.json'))
    except Exception: print(pf, ': nema kandidati.json'); continue
    A = K.get('izabrana') or []
    if not A: continue
    elev = [round(((a.get('vmin') or 1500) + (a.get('vmax') or 2500)) / 2) for a in A]
    q = {'latitude': ','.join(str(a['lat']) for a in A), 'longitude': ','.join(str(a['lon']) for a in A),
         'elevation': ','.join(str(e) for e in elev), 'timezone': 'Europe/Belgrade', 'forecast_days': 7,
         'daily': 'weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,wind_gusts_10m_max,snowfall_sum,sunshine_duration'}
    url = 'https://api.open-meteo.com/v1/forecast?' + urllib.parse.urlencode(q)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        res = json.load(r)
    if isinstance(res, dict): res = [res]
    rows = []
    for a, e, R in zip(A, elev, res):
        D = R.get('daily') or {}
        for i, d in enumerate(D.get('time') or []):
            g = lambda k: (D.get(k) or [None] * 99)[i]
            code = g('weather_code')
            rows.append({'id': a['id'], 'date': d, 'code': code, 'nebo': nebo(code),
                         'tmax': round(g('temperature_2m_max')) if g('temperature_2m_max') is not None else None,
                         'tmin': round(g('temperature_2m_min')) if g('temperature_2m_min') is not None else None,
                         'vetar': round(g('wind_speed_10m_max')) if g('wind_speed_10m_max') is not None else None,
                         'udari': round(g('wind_gusts_10m_max')) if g('wind_gusts_10m_max') is not None else None,
                         'sneg_cm': round(g('snowfall_sum') or 0), 'sunce_h': round((g('sunshine_duration') or 0) / 3600, 1)})
    # prethodni dani ostaju (prognoza tog jutra), da se vidi i juče
    try: old = json.load(open(tdir + '/data/vreme.json')).get('dani', [])
    except Exception: old = []
    ids = {a['id'] for a in A}
    keep = [x for x in old if x['date'] < TODAY.isoformat() and x['id'] in ids and x['date'] >= (TODAY - datetime.timedelta(days=7)).isoformat()]
    out = {'izdato': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), 'izvor': 'Open-Meteo (CC BY 4.0)',
           'visine': {a['id']: e for a, e in zip(A, elev)}, 'dani': sorted(keep + rows, key=lambda x: (x['date'], x['id']))}
    json.dump(out, open(tdir + '/data/vreme.json', 'w'), ensure_ascii=False, indent=1)
    print(pf, ': prognoza za', len(A), 'skijališta,', len(rows), 'dana')
