"""Zajedničko računanje ocene po katalog/kriterijumi.json (statička ocena i ocena za putovanje)."""
import json, math

K = json.load(open('katalog/kriterijumi.json'))
NIV = K['nivoi']

def nivo(v, kr):
    if v is None: return None
    p = kr['pragovi']
    for i, t in enumerate(p):
        if (v >= t) if kr.get('vise_je_bolje', True) else (v <= t):
            return NIV[i]
    return NIV[4]

def oznaka(o):
    if o is None: return ''
    for t, n in K['oznake']:
        if o >= t: return n
    return ''

def vrednosti(a, profil, dana=1):
    """a: dict sa km, rb, vmin, vmax, spust. Vraća vrednosti statičkih kriterijuma."""
    vmin, vmax = a.get('vmin'), a.get('vmax')
    vert = vmax - vmin if vmin is not None and vmax is not None and vmax > vmin else None
    kd = next(k for k in K['staticki'] if k['id'] == 'dovoljno')['km_po_danu'][profil]
    baza = a.get('rb') if profil == 'drustvo' else a.get('km')
    dov = round(baza / kd / max(1, dana), 2) if baza else None
    suma = round(min(100, max(0, 2000 - vmin) / vert * 100)) if vert else None
    return {'vertikala': vert, 'dovoljno': dov, 'vrh': vmax, 'spust': a.get('spust'), 'suma': suma}

def oceni(vals, profil, grupe=('staticki',)):
    bod, sw, swa, s = {}, 0, 0, 0
    for g in grupe:
        for kr in K[g]:
            w = kr[profil]; sw += w
            b = nivo(vals.get(kr['id']), kr); bod[kr['id']] = b
            if b is not None:
                s += w * b; swa += w
    o = round(s / swa) if swa else None
    return o, bod, round(swa / sw, 2) if sw else 0

def haversine(a, b, c, d):
    p = math.pi / 180
    return 2 * 6371 * math.asin(math.sqrt(math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2))
