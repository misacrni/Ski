"""Pravi osm/index.json: spisak skijališta sa okvirom i fajlom sa stazama. Aplikacija po njemu bira fajl za dan skijanja."""
import json, os, datetime
req = json.load(open('osm/request.json'))
regs = []
for r in req['regions']:
    f = f"osm/pistes-{r['id']}.json"
    if not os.path.exists(f):
        continue
    n = len(json.load(open(f))['pistes'])
    regs.append({'id': r['id'], 'name': r['name'], 'bbox': r['bbox'], 'file': f, 'pistes': n})
    print(f"{r['id']:14s} {n:5d} staza")
json.dump({'v': 1, 'generated': datetime.datetime.utcnow().isoformat() + 'Z',
           'license': '© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)', 'regions': regs},
          open('osm/index.json', 'w'), ensure_ascii=False, indent=1)
