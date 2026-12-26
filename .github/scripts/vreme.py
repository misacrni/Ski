"""Prognoza za izabrana skijališta putovanja: svaki dan za putovanja koja nisu završena, a za završena jednom,
iz arhive prognoza (stvarno vreme tih dana). Izvor: Open-Meteo (open-meteo.com, CC BY 4.0). Izlaz: trips/<id>/data/vreme.json.
Po skijalištu tri tačke: sredina (vreme i opis dana), dno i vrh (procena visine snega iz modela)."""
import json, glob, os, time, datetime, urllib.request, urllib.parse, urllib.error

UA = {'User-Agent': 'ski-plan (github.com/misacrni/Ski)'}
TODAY = datetime.date.today()

def nebo(code):
    """WMO kod -> nivo neba iz kriterijuma: A sunčano, B malo oblaka, C oblačno, D sneg ili magla, E kiša."""
    if code is None: return None
    if code <= 1: return 'A'
    if code == 2: return 'B'
    if code == 3: return 'C'
    if code in (45, 48) or 71 <= code <= 77 or code in (85, 86): return 'D'
    return 'E'

def deo(H, idx):
    """Opis dela dana iz sati: sneg, kiša, magla ili oblačnost."""
    if not idx: return None
    sn = sum(H['snowfall'][i] or 0 for i in idx)
    rn = sum(H['rain'][i] or 0 for i in idx)
    fog = sum(1 for i in idx if H['weather_code'][i] in (45, 48))
    cc = sum(H['cloud_cover'][i] or 0 for i in idx) / len(idx)
    if sn >= 0.2: return 'slab sneg' if sn < 1.5 else 'sneg' if sn < 5 else 'jak sneg'
    if rn >= 0.3: return 'slaba kiša' if rn < 2 else 'kiša'
    if fog >= len(idx) / 2: return 'magla'
    return 'sunčano' if cc < 25 else 'delimično oblačno' if cc < 60 else 'pretežno oblačno' if cc < 85 else 'oblačno'

def opis(am, pm):
    if not am and not pm: return ''
    if am == pm or not pm: return (am or pm).capitalize() + ' ceo dan'
    if not am: return pm.capitalize() + ' popodne'
    return am.capitalize() + ' pre podne, ' + pm + ' popodne'

def fetch(points, start=None, end=None):
    q = {'latitude': ','.join(str(p[0]) for p in points), 'longitude': ','.join(str(p[1]) for p in points),
         'elevation': ','.join(str(p[2]) for p in points), 'timezone': 'Europe/Belgrade',
         'daily': 'weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,wind_gusts_10m_max,snowfall_sum,sunshine_duration',
         'hourly': 'weather_code,snowfall,rain,cloud_cover,snow_depth'}
    if start:
        q.update({'start_date': start, 'end_date': end}); base = 'https://historical-forecast-api.open-meteo.com/v1/forecast?'
    else:
        q['forecast_days'] = 16;  # najduže što Open-Meteo daje; posle 7 dana je okvirno
        base = 'https://api.open-meteo.com/v1/forecast?'
    # Open-Meteo ponekad vrati 429 (ograničenje po IP adresi, a GitHub runner-i dele adrese) ili 5xx: pokušaj ponovo, uz pauzu.
    for pokusaj in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(base + urllib.parse.urlencode(q), headers=UA), timeout=90) as r:
                res = json.load(r)
            return res if isinstance(res, list) else [res]
        except urllib.error.HTTPError as e:
            if e.code != 429 and e.code < 500 or pokusaj == 4: raise
            ra = e.headers.get('Retry-After') if e.headers else None
            pauza = min(120, int(ra)) if ra and ra.isdigit() else (15, 30, 60, 90)[pokusaj]
        except (urllib.error.URLError, TimeoutError) as e:
            if pokusaj == 4: raise
            pauza = (15, 30, 60, 90)[pokusaj]
        print('Open-Meteo nije odgovorio, ponovo za', pauza, 's'); time.sleep(pauza)

def snow_at_noon(R, d):
    H = R.get('hourly') or {}
    for t, v in zip(H.get('time') or [], H.get('snow_depth') or []):
        if t == d + 'T12:00' and v is not None: return round(v * 100)
    return None

def main():
    for pf in sorted(glob.glob('trips/*/putovanje.json')):
        T = json.load(open(pf)); tdir = os.path.dirname(pf)
        if not T.get('od') or not T.get('do'): continue
        od, do = datetime.date.fromisoformat(T['od']), datetime.date.fromisoformat(T['do'])
        try: K = json.load(open(tdir + '/data/kandidati.json'))
        except Exception: print(pf, ': nema kandidati.json'); continue
        A = K.get('izabrana') or []
        if not A: continue
        try: old = json.load(open(tdir + '/data/vreme.json'))
        except Exception: old = {}
        ids = {a['id'] for a in A}
        try: pdays = sorted((json.load(open(tdir + '/data/plan.json')).get('dani') or {}).keys())
        except Exception: pdays = []
        if pdays: od, do = min(od, datetime.date.fromisoformat(pdays[0])), max(do, datetime.date.fromisoformat(pdays[-1]))
        past = TODAY > do
        if past:
            have = {(x['id'], x['date']) for x in old.get('dani', []) if 'opis' in x}
            need = [(a['id'], (od + datetime.timedelta(days=i)).isoformat()) for a in A for i in range((do - od).days + 1)]
            if all(n in have for n in need):
                print(pf, ': put je završen, vreme je već upisano'); continue
        pts = []
        for a in A:
            mid = round(((a.get('vmin') or 1500) + (a.get('vmax') or 2500)) / 2)
            dno = a.get('dno') or {'lat': a['lat'], 'lon': a['lon'], 'z': a.get('vmin') or 1500}
            vrh = a.get('vrh') or {'lat': a['lat'], 'lon': a['lon'], 'z': a.get('vmax') or 2500}
            pts += [(a['lat'], a['lon'], mid), (dno['lat'], dno['lon'], dno['z']), (vrh['lat'], vrh['lon'], vrh['z'])]
        try: res = fetch(pts, od.isoformat(), do.isoformat()) if past else fetch(pts)
        except Exception as e:
            print(pf, ': prognoza nije preuzeta, ostaje prethodna:', e); continue
        rows = []
        for k, a in enumerate(A):
            R, Rd, Rv = res[3 * k], res[3 * k + 1], res[3 * k + 2]
            D, H = R.get('daily') or {}, R.get('hourly') or {}
            for i, d in enumerate(D.get('time') or []):
                g = lambda key: (D.get(key) or [None] * 99)[i]
                hrs = [j for j, t in enumerate(H.get('time') or []) if t.startswith(d)]
                am = deo(H, [j for j in hrs if 9 <= int(H['time'][j][11:13]) < 12])
                pm = deo(H, [j for j in hrs if 12 <= int(H['time'][j][11:13]) < 16])
                code = g('weather_code')
                rows.append({'id': a['id'], 'date': d, 'code': code, 'nebo': nebo(code), 'opis': opis(am, pm),
                             'tmax': round(g('temperature_2m_max')) if g('temperature_2m_max') is not None else None,
                             'tmin': round(g('temperature_2m_min')) if g('temperature_2m_min') is not None else None,
                             'vetar': round(g('wind_speed_10m_max')) if g('wind_speed_10m_max') is not None else None,
                             'udari': round(g('wind_gusts_10m_max')) if g('wind_gusts_10m_max') is not None else None,
                             'sneg_cm': round(g('snowfall_sum') or 0), 'sunce_h': round((g('sunshine_duration') or 0) / 3600, 1),
                             'sneg_dno_cm': snow_at_noon(Rd, d), 'sneg_vrh_cm': snow_at_noon(Rv, d)})
        keep = [] if past else [x for x in old.get('dani', []) if x['id'] in ids and x['date'] < TODAY.isoformat()]
        out = {'izdato': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
               'izvor': 'Open-Meteo (CC BY 4.0)' + (', arhiva prognoza' if past else ''),
               'visine': {a['id']: p[2] for a, p in zip(A, pts[::3])}, 'dani': sorted(keep + rows, key=lambda x: (x['date'], x['id']))}
        json.dump(out, open(tdir + '/data/vreme.json', 'w'), ensure_ascii=False, indent=1)
        print(pf, ': prognoza za', len(A), 'skijališta,', len(rows), 'redova', '(arhiva)' if past else '')

if __name__ == '__main__':
    main()
