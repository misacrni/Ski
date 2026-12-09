"""Iz OpenStreetMap izvoda (Geofabrik, filtriran osmium-om) pravi kompaktan fajl osm/pistes-<id>.json
sa skijaškim stazama (piste:type=downhill). Aplikacija ga koristi umesto Overpass upita.
Podaci: © OpenStreetMap contributors, licenca ODbL."""
import json, math, sys, datetime
import osmium

def meters(a, b):
    la = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 111195, (a[1] - b[1]) * 111195 * math.cos(la))

def simplify(line, step=12):
    if len(line) < 2:
        return [[round(p[0], 5), round(p[1], 5)] for p in line]
    out = [line[0]]
    for p in line[1:-1]:
        if meters(out[-1], p) >= step:
            out.append(p)
    out.append(line[-1])
    return [[round(p[0], 5), round(p[1], 5)] for p in out]

class H(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways, self.rels = {}, []
    def way(self, w):
        pts = [(n.lat, n.lon) for n in w.nodes if n.location.valid()]
        if len(pts) >= 2:
            self.ways[w.id] = ({t.k: t.v for t in w.tags}, pts)
    def relation(self, r):
        tags = {t.k: t.v for t in r.tags}
        if tags.get('piste:type') == 'downhill':
            self.rels.append((r.id, tags, [m.ref for m in r.members if m.type == 'w']))

def main(src, rid, bbox, name=''):
    h = H()
    h.apply_file(src, locations=True)
    pistes, in_rel = [], set()
    for r_id, tags, refs in h.rels:
        lines = []
        for ref in refs:
            if ref in h.ways:
                lines.append(simplify(h.ways[ref][1]))
                in_rel.add(ref)
        if lines:
            pistes.append({'k': f'r{r_id}', 'n': tags.get('name') or tags.get('piste:name') or tags.get('ref') or '', 'd': tags.get('piste:difficulty', ''), 'l': lines})
    for w_id, (tags, pts) in h.ways.items():
        if w_id in in_rel or tags.get('piste:type') != 'downhill' or tags.get('area') == 'yes':
            continue
        pistes.append({'k': f'w{w_id}', 'n': tags.get('piste:name') or tags.get('name') or tags.get('ref') or '', 'd': tags.get('piste:difficulty', ''), 'l': [simplify(pts)]})
    out = {'v': 1, 'region': rid, 'name': name, 'bbox': bbox, 'generated': datetime.datetime.utcnow().isoformat() + 'Z',
           'license': '© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)', 'pistes': pistes}
    json.dump(out, open(f'osm/pistes-{rid}.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f'{rid}: {len(pistes)} staza ({len(h.rels)} relacija, {len(h.ways)} linija)')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), sys.argv[4] if len(sys.argv) > 4 else '')
