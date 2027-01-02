"""Build geo/network.json for network.html: Uzbekistan's railways from OpenStreetMap (via Overture Maps, ODbL),
coloured by regional railway division (by region, as on the division map), stations, and service routes computed
with OpenRailRouting (tools/net_routes.py). Inputs are made by tools/geo_fetch.py-style downloads in WORK."""
import json, sys, pyarrow.parquet as pq, shapely.wkb as W, shapely, shapely.prepared, shapely.geometry
from shapely.geometry import Point
WORK = sys.argv[1] if len(sys.argv) > 1 else "/home/user/net"; OUT = sys.argv[2] if len(sys.argv) > 2 else "geo/network.json"
uz = W.loads(pq.read_table(f"{WORK}/uzb.parquet").column("geometry")[0].as_py())
REG = {"Toshkent": 0, "Toshkent Viloyati": 0, "Sirdaryo Viloyati": 0, "Farg'ona Viloyati": 3, "Andijon Viloyati": 3, "Namangan Viloyati": 3,
       "Samarqand Viloyati": 1, "Navoiy Viloyati": 1, "Buxoro Viloyati": 1, "Qashqadaryo Viloyati": 4, "Surxondaryo Viloyati": 5,
       "Qaraqalpaqstan Respublikası": 2, "Xorazm Viloyati": 2, "Jizzax Viloyati": None}
rt = pq.read_table(f"{WORK}/regions.parquet").to_pylist()
regs = [(r["names"]["primary"], W.loads(r["geometry"])) for r in rt]
prep = [(n, shapely.prepared.prep(g), g) for n, g in regs]
def rju(x, y):
    p = Point(x, y)
    for n, pg, g in prep:
        if pg.contains(p):
            if n == "Jizzax Viloyati": return 0 if x >= 67.86 else 1          # Xovos–Jizzax Tashkent division, Jizzax–Samarqand Bukhara division
            if n == "Toshkent Viloyati" and x > 70.05 and y < 41.1: return 3   # Angren–Pop line: Kokand division
            return REG.get(n, 0)
    return None
def flat(g, tol, nd):
    g = g.simplify(tol, preserve_topology=False); out = []
    for ls in (g.geoms if hasattr(g, "geoms") else [g]):
        if ls.is_empty: continue
        cs = list(ls.exterior.coords) if ls.geom_type == "Polygon" else list(ls.coords)
        if len(cs) > 1: out.append([round(v, nd) for c in cs for v in c])
    return out
net = {"src": "OpenStreetMap contributors (ODbL), via Overture Maps 2026-12-16; routes: OpenRailRouting", "rju": ["toshkent", "buxoro", "qongirot", "qoqon", "qarshi", "termiz"]}
net["border"] = flat(uz.boundary, 0.01, 3)
net["regions"] = [flat(g.boundary, 0.012, 3) for n, g in regs]
rails = []
UB = uz.buffer(0.003); UBP = shapely.prepared.prep(UB)
for r in pq.read_table(f"{WORK}/rail_uz.parquet").to_pylist():
    fl = set()
    for f in (r["rail_flags"] or []): fl |= set(f.get("values") or [])
    if fl & {"is_abandoned", "is_disused", "is_under_construction"} or r["class"] in ("subway", "tram", "monorail", "light_rail"): continue
    g = W.loads(r["geometry"])
    if not UBP.contains(g): g = g.intersection(UB)
    if g.is_empty or g.length < 0.0015: continue
    m = g.interpolate(0.5, normalized=True) if g.geom_type == "LineString" else g.centroid
    k = rju(m.x, m.y)
    for p in flat(g, 0.00025, 4): rails.append([k if k is not None else 0, p])
# railways of the neighbouring states near the border (grey on the page), outside Uzbekistan only
OUTP = shapely.prepared.prep(uz.buffer(0.004))
for r in pq.read_table(f"{WORK}/rail_near.parquet").to_pylist():
    fl = set()
    for f in (r["rail_flags"] or []): fl |= set(f.get("values") or [])
    if fl & {"is_abandoned", "is_disused", "is_under_construction"} or r["class"] in ("subway", "tram", "monorail", "light_rail"): continue
    g = W.loads(r["geometry"])
    if OUTP.intersects(g): g = g.difference(uz.buffer(0.004))
    if g.is_empty or g.length < 0.0015: continue
    for p in flat(g, 0.0003, 4): rails.append([6, p])
net["rails"] = rails
sts = []
for o in json.load(open(f"{WORK}/stations_uz.json")):
    k = rju(o["lon"], o["lat"])
    sts.append([o["name"] or o["ru"] or "", o["ru"] or o["name"] or "", round(o["lon"], 4), round(o["lat"], 4), 0 if o["cls"] == "railway_station" else 1, k if k is not None else 0])
for o in json.load(open(f"{WORK}/stations_near.json")):
    nm = o["name"] or o["ru"] or ""; sts.append([o.get("en") or nm, o["ru"] or nm, round(o["lon"], 4), round(o["lat"], 4), 2, 6])
net["st"] = sts
rts = json.load(open(f"{WORK}/routes.json"))
net["routes"] = {k: {"km": v["km"], "seq": v["seq"], "p": [round(c, 4) for xy in shapely.geometry.LineString(v["pts"]).simplify(0.0004).coords for c in xy]} for k, v in rts.items()}
json.dump(net, open(OUT, "w"), separators=(",", ":"), ensure_ascii=False)
print("rails", len(rails), "stations", len(sts), "routes", len(net["routes"]))
