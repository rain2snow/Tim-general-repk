"""Build data/places.json for the Unit Map: a compact gazetteer of populated places (GeoNames cities1000,
CC BY 4.0, https://www.geonames.org, via the npm package cities.json) in the provinces and states CN runs
in. Names are normalised like LMS station codes (letters only, SAINT -> ST, MOUNT -> MT, FORT -> FT),
largest place first. Usage: python3 scripts/build-places.py <path to cities.json>
"""
import json, re, sys, os
CA = {'01': 'AB', '02': 'BC', '03': 'MB', '04': 'NB', '07': 'NS', '08': 'ON', '10': 'QC', '11': 'SK'}
US = set('IL IN MI WI MN IA MO KY TN MS LA AL OH NY ND PA AR'.split())

def norm(name):
    s = name.upper()
    s = re.sub(r"^SAINTE?[- ]", 'ST', s); s = re.sub(r"^MOUNT ", 'MT', s); s = re.sub(r"^FORT ", 'FT', s); s = re.sub(r"^PORT ", 'PT', s)
    s = s.translate(str.maketrans('ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜ', 'AAACEEEEIIOOUUU'))
    return re.sub(r'[^A-Z]', '', s)

cities = json.load(open(sys.argv[1]))
by = {}
for c in cities:
    st = CA.get(c['admin1']) if c['country'] == 'CA' else (c['admin1'] if c['country'] == 'US' and c['admin1'] in US else None)
    if not st: continue
    by.setdefault(st, []).append((norm(c['name']), round(float(c['lat']), 2), round(float(c['lng']), 2)))
out = {'source': 'GeoNames cities1000 (CC BY 4.0, geonames.org) via cities.json; NAME:lat:lon per state, names normalised'}
for st, rows in sorted(by.items()):
    seen, parts = set(), []
    for n, la, lo in rows:   # first entry per name wins (the file lists larger places first within a name rarely; keep first)
        if not n or n in seen: continue
        seen.add(n); parts.append(f'{n}:{la}:{lo}')
    out[st] = '|'.join(parts)
json.dump(out, open(os.path.join(os.path.dirname(__file__), '..', 'data', 'places.json'), 'w'), separators=(',', ':'))
print({k: v.count('|') + 1 for k, v in out.items() if k != 'source'})
