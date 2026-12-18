"""Iz OpenStreetMap izvoda (Geofabrik, filtriran osmium-om) pravi kompaktan fajl osm/pistes-<id>.json
sa skijaškim stazama (piste:type=downhill). Aplikacija ga koristi umesto Overpass upita.
Podaci: © OpenStreetMap contributors, licenca ODbL."""
import json, math, sys, datetime, re, collections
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

# Ime staze: prvo pravo ime (i na drugim jezicima), a ako ga nema, broj staze (ref). U Austriji su staze često samo numerisane.
NAME_KEYS = ['piste:name', 'name', 'piste:name:de', 'name:de', 'name:it', 'name:fr', 'name:en', 'loc_name', 'official_name']
NUM = re.compile(r'^\s*\d+[a-zA-Z]?\s*$')

def realname(tags):
    for k in NAME_KEYS:
        v = (tags.get(k) or '').strip()
        if v and not NUM.match(v):
            return v
    return ''

def pref(tags):
    for k in ('piste:ref', 'ref', 'piste:name', 'name'):
        v = (tags.get(k) or '').strip()
        if v and NUM.match(v):
            return v
    return ''

def wname(tags):
    return realname(tags) or pref(tags)

def length(pts):
    return sum(meters(pts[i - 1], pts[i]) for i in range(1, len(pts)))

def entry(k, tags, lines):
    e = {'k': k, 'n': wname(tags), 'd': tags.get('piste:difficulty', ''), 'l': lines}
    r = pref(tags)
    if r and realname(tags):
        e['r'] = r
    return e

def main(src, rid, bbox, name=''):
    h = H()
    h.apply_file(src, locations=True)
    pistes, in_rel, tours = [], set(), 0
    for r_id, tags, refs in h.rels:
        rname = wname(tags)
        mem = [ref for ref in refs if ref in h.ways]
        if not mem:
            continue
        # Ture (Sellaronda, Grande Guerra, Giro delle Cime…) idu preko mnogo staza sa svojim imenima: nisu staza, preskaču se,
        # a njihovi delovi ostaju svoje staze.
        other = {realname(h.ways[ref][0]).strip().lower() for ref in mem} - {'', rname.strip().lower()}
        if sum(length(h.ways[ref][1]) for ref in mem) > 12000 or len(other) >= 3:
            tours += 1
            continue
        pistes.append(entry(f'r{r_id}', tags, [simplify(h.ways[ref][1]) for ref in mem]))
        # Deo relacije bez svog imena (ili sa istim imenom) pripada relaciji; deo sa drugim imenom je i svoja staza.
        for ref in mem:
            wn = realname(h.ways[ref][0]).strip().lower()
            if not wn or wn == rname.strip().lower():
                in_rel.add(ref)
    for w_id, (tags, pts) in h.ways.items():
        if w_id in in_rel or tags.get('piste:type') != 'downhill' or tags.get('area') == 'yes':
            continue
        pistes.append(entry(f'w{w_id}', tags, [simplify(pts)]))
    out = {'v': 1, 'region': rid, 'name': name, 'bbox': bbox, 'generated': datetime.datetime.utcnow().isoformat() + 'Z',
           'license': '© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)', 'pistes': pistes}
    json.dump(out, open(f'osm/pistes-{rid}.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    # Pregled: koliko staza ima pravo ime, samo broj ili ništa, i koje oznake imaju staze bez imena.
    downhill = [t for t, _ in h.ways.values() if t.get('piste:type') == 'downhill']
    noname = [t for t in downhill if not realname(t)]
    keys = collections.Counter(k for t in noname for k in t if k not in ('piste:type', 'piste:difficulty', 'piste:grooming'))
    print(f'  {rid}: linija {len(downhill)}, sa imenom {len(downhill) - len(noname)}, samo broj {sum(1 for t in noname if pref(t))}, bez ičega {sum(1 for t in noname if not pref(t))}; oznake bez imena: {keys.most_common(12)}')
    print(f'{rid}: {len(pistes)} staza ({len(h.rels)} relacija, od toga {tours} tura preskočeno, {len(h.ways)} linija)')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), sys.argv[4] if len(sys.argv) > 4 else '')
