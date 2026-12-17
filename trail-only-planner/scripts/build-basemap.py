"""Build data/basemap.json for the Unit Map: simplified province / state outlines (Canada + US) and the
large lakes, clipped to CN's territory. Source: Natural Earth 1:50m (public domain),
https://github.com/nvkelso/natural-earth-vector (geojson/ne_50m_admin_1_states_provinces_lakes.geojson,
geojson/ne_50m_lakes.geojson). Usage: python3 scripts/build-basemap.py <dir with the two geojson files>
"""
import json, sys, os

BBOX = (24.0, 62.5, -137.0, -52.0)   # lat min, lat max, lon min, lon max
TOL = 0.04                           # degrees, Douglas-Peucker tolerance

def dp(pts, tol):
    if len(pts) < 3: return pts
    (y1, x1), (y2, x2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1; n = (dx * dx + dy * dy) ** 0.5 or 1e-12
    best, idx = -1, 0
    for i in range(1, len(pts) - 1):
        y, x = pts[i]
        d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / n
        if d > best: best, idx = d, i
    if best <= tol: return [pts[0], pts[-1]]
    return dp(pts[:idx + 1], tol)[:-1] + dp(pts[idx:], tol)

def rings(geom):
    polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]
    for poly in polys:
        for ring in poly: yield ring

def inside_bbox(ring):
    return any(BBOX[0] <= la <= BBOX[1] and BBOX[2] <= lo <= BBOX[3] for lo, la in ring)

def simplify(ring, min_pts=4):
    pts = [[round(la, 2), round(lo, 2)] for lo, la in ring]
    h = len(pts) // 2   # a closed ring: simplify each half (DP needs distinct end points)
    out = dp(pts[:h + 1], TOL)[:-1] + dp(pts[h:], TOL)
    return out if len(out) >= min_pts else None

src = sys.argv[1]
admin = json.load(open(os.path.join(src, 'ne_50m_admin_1_states_provinces_lakes.geojson')))
lakes = json.load(open(os.path.join(src, 'ne_50m_lakes.geojson')))
out = {'source': 'Natural Earth 1:50m admin-1 states/provinces and lakes (public domain), simplified', 'regions': [], 'lakes': []}
for f in admin['features']:
    p = f['properties']
    if p.get('iso_a2') not in ('CA', 'US'): continue
    code = (p.get('postal') or '').upper()
    for ring in rings(f['geometry']):
        if not inside_bbox(ring): continue
        s = simplify(ring)
        if s: out['regions'].append({'c': code, 'p': s})
for f in lakes['features']:
    p = f['properties']
    if (p.get('scalerank') or 9) > 2: continue
    for ring in rings(f['geometry']):
        if not inside_bbox(ring): continue
        s = simplify(ring)
        if s: out['lakes'].append(s)
json.dump(out, open(os.path.join(os.path.dirname(__file__), '..', 'data', 'basemap.json'), 'w'), separators=(',', ':'))
print(len(out['regions']), 'region rings,', len(out['lakes']), 'lakes')
