#!/usr/bin/env python3
"""Convert a Geofabrik state .osm.pbf (pre-filtered with osmium tags-filter) into a
Dirt Atlas state package: gzipped JSON lines, one ½° tile per line, Overpass-style elements."""
import sys, re, json, gzip, math, datetime
from collections import defaultdict
import osmium

TILE = 0.5
HW_A = set('motorway motorway_link trunk trunk_link primary primary_link secondary secondary_link tertiary tertiary_link unclassified road track path bridleway'.split())
UNP = re.compile(r'^(unpaved|gravel|fine_gravel|dirt|earth|ground|grass|sand|mud|compacted|pebblestone|rock|rocks|woodchips|soil|clay|stone|salt|shells|snow|ice)')
GRADE = re.compile(r'^grade[2-5]$')
KEEP = set('highway surface tracktype name ref oneway access motor_vehicle vehicle motorcycle motorcar ohv dirtbike atv bicycle foot smoothness 4wd_only seasonal winter_road ice_road maxspeed abandoned disused razed overgrown trail_visibility tiger:reviewed'.split())
PLACES = {'city', 'town', 'village', 'hamlet', 'locality'}
NAT = {'peak', 'saddle', 'spring'}
TOUR = {'camp_site', 'viewpoint', 'wilderness_hut', 'alpine_hut'}
AMEN = {'fuel', 'drinking_water'}
POI_KEEP = {'name', 'place', 'natural', 'tourism', 'amenity', 'brand', 'ele', 'fuel:ethanol_free', 'fuel:e0', 'description', 'note', 'backcountry', 'camp_site', 'impromptu', 'fee', 'tents', 'caravans', 'access', 'operator', 'operator:type', 'shop'}

def tk(lat, lon): return f"{math.floor(lat / TILE)}_{math.floor(lon / TILE)}"
def touched(pts):
    s = set()
    for i, (_, la, lo) in enumerate(pts):
        s.add(tk(la, lo))
        if i:
            _, pa, po = pts[i - 1]
            steps = int(max(abs(la - pa), abs(lo - po)) / 0.05)
            for k in range(1, steps):
                t = k / steps; s.add(tk(pa + (la - pa) * t, po + (lo - po) * t))
    return s

tiles = defaultdict(lambda: {'n': {}, 'e': []})

class H(osmium.SimpleHandler):
    def node(self, n):
        t = n.tags
        if not len(t): return
        ok = (t.get('place') in PLACES and 'name' in t) or (t.get('natural') in NAT and 'name' in t) or t.get('tourism') in TOUR or t.get('amenity') in AMEN
        if ok and n.location.valid():
            la, lo = n.location.lat, n.location.lon
            tiles[tk(la, lo)]['e'].append({'type': 'node', 'id': n.id, 'lat': round(la, 7), 'lon': round(lo, 7), 'tags': {k: v for k, v in t if k in POI_KEEP}})
    def way(self, w):
        t = w.tags; h = t.get('highway')
        pts = [(nd.ref, nd.location.lat, nd.location.lon) for nd in w.nodes if nd.location.valid()]
        if len(pts) < 1: return
        if h and (h in HW_A or (h in ('residential', 'service', 'living_street') and UNP.match(t.get('surface', ''))) or (h in ('residential', 'service') and GRADE.match(t.get('tracktype', '')))):
            if len(pts) < 2: return
            el = {'type': 'way', 'id': w.id, 'nodes': [p[0] for p in pts], 'tags': {k: v for k, v in t if k in KEEP}}
            for key in touched(pts):
                T = tiles[key]; T['e'].append(el); nd = T['n']
                for p in pts: nd[p[0]] = (p[1], p[2])
        elif t.get('waterway') == 'river' and len(pts) >= 2:
            el = {'type': 'way', 'id': w.id, 'tags': {'waterway': 'river'}, 'geometry': [{'lat': round(p[1], 5), 'lon': round(p[2], 5)} for p in pts]}
            for key in touched(pts): tiles[key]['e'].append(el)
        elif t.get('amenity') == 'fuel' or t.get('tourism') == 'camp_site':
            la = sum(p[1] for p in pts) / len(pts); lo = sum(p[2] for p in pts) / len(pts)
            tiles[tk(la, lo)]['e'].append({'type': 'way', 'id': w.id, 'center': {'lat': round(la, 7), 'lon': round(lo, 7)}, 'tags': {k: v for k, v in t if k in POI_KEEP}})

def main():
    src, ab, out = sys.argv[1], sys.argv[2], sys.argv[3]
    H().apply_file(src, locations=True, idx='flex_mem')
    with gzip.open(out, 'wt', compresslevel=6) as f:
        f.write(json.dumps({'format': 'datlas-json1', 'state': ab, 'built': datetime.date.today().isoformat(), 'tiles': len(tiles)}) + '\n')
        for key, T in tiles.items():
            els = T['e'] + [{'type': 'node', 'id': i, 'lat': round(a, 7), 'lon': round(b, 7)} for i, (a, b) in T['n'].items()]
            f.write(json.dumps({'key': key, 'elements': els}, separators=(',', ':')) + '\n')
    print(ab, 'tiles:', len(tiles))

if __name__ == '__main__': main()
