"""Preuzima skijaške staze (piste:type=downhill) iz OpenStreetMap-a za oblasti iz osm/request.json
i upisuje kompaktan fajl osm/pistes-<id>.json koji aplikacija koristi umesto direktnih Overpass upita.
Podaci: © OpenStreetMap contributors, licenca ODbL."""
import json, math, time, urllib.parse, urllib.request, datetime, sys

SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter']
UA = 'Ski-plan/1.0 (github.com/misacrni/Ski)'

def query(bb):
    b = ','.join(f'{x:.4f}' for x in bb)
    q = f'[out:json][timeout:120];way["piste:type"="downhill"]({b});out tags geom;rel["piste:type"="downhill"]({b});out body;'
    data = urllib.parse.urlencode({'data': q}).encode()
    last = None
    for rnd in range(3):
        for url in SERVERS:
            try:
                req = urllib.request.Request(url, data=data, headers={'User-Agent': UA})
                with urllib.request.urlopen(req, timeout=180) as r:
                    j = json.loads(r.read().decode('utf-8'))
                if isinstance(j.get('elements'), list):
                    return j['elements']
                last = 'bez elements'
            except Exception as e:
                last = repr(e)[:200]
            time.sleep(5)
        time.sleep(20)
    raise RuntimeError(f'Overpass nije odgovorio za {bb}: {last}')

def meters(a, b):
    la = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 111195, (a[1] - b[1]) * 111195 * math.cos(la))

def simplify(line, step=12):
    out = [line[0]]
    for p in line[1:-1]:
        if meters(out[-1], p) >= step:
            out.append(p)
    if len(line) > 1:
        out.append(line[-1])
    return [[round(p[0], 5), round(p[1], 5)] for p in out]

def main():
    req = json.load(open('osm/request.json'))
    tl, tn = req.get('tile', [0.1, 0.12])
    for reg in req['regions']:
        s, w, n, e = reg['bbox']
        ways, rels = {}, {}
        nlat, nlon = max(1, math.ceil((n - s) / tl)), max(1, math.ceil((e - w) / tn))
        for i in range(nlat):
            for k in range(nlon):
                bb = [s + i * (n - s) / nlat, w + k * (e - w) / nlon, s + (i + 1) * (n - s) / nlat, w + (k + 1) * (e - w) / nlon]
                els = query(bb)
                for el in els:
                    if el['type'] == 'way' and 'geometry' in el:
                        ways[el['id']] = el
                    elif el['type'] == 'relation':
                        rels[el['id']] = el
                print(f"{reg['id']}: pločica {i * nlon + k + 1}/{nlat * nlon}, staza do sada {len(ways)}", flush=True)
                time.sleep(3)
        pistes, in_rel = [], set()
        for rid, el in rels.items():
            t = el.get('tags', {})
            lines = []
            for m in el.get('members', []):
                wv = ways.get(m.get('ref')) if m.get('type') == 'way' else None
                if wv:
                    lines.append(simplify([[g['lat'], g['lon']] for g in wv['geometry']]))
                    in_rel.add(wv['id'])
            if lines:
                pistes.append({'k': f'r{rid}', 'n': t.get('name') or t.get('piste:name') or t.get('ref') or '', 'd': t.get('piste:difficulty', ''), 'l': lines})
        for wid, el in ways.items():
            if wid in in_rel:
                continue
            t = el.get('tags', {})
            if t.get('area') == 'yes':
                continue
            pistes.append({'k': f'w{wid}', 'n': t.get('piste:name') or t.get('name') or t.get('ref') or '', 'd': t.get('piste:difficulty', ''), 'l': [simplify([[g['lat'], g['lon']] for g in el['geometry']])]})
        out = {'v': 1, 'region': reg['id'], 'bbox': reg['bbox'], 'generated': datetime.datetime.utcnow().isoformat() + 'Z',
               'license': '© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)', 'pistes': pistes}
        json.dump(out, open(f"osm/pistes-{reg['id']}.json", 'w'), ensure_ascii=False, separators=(',', ':'))
        print(f"{reg['id']}: {len(pistes)} staza upisano", flush=True)

if __name__ == '__main__':
    main()
