"""geo/r/index.json: the built sections (name, length, single-track or not, stations) for the network page and the picker."""
import json, glob, os
R = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "geo", "r"); out = {}
for f in sorted(glob.glob(R + "/*/section.js")):
    s = open(f, encoding="utf-8").read(); d = json.loads(s[s.index("=") + 1:].strip().rstrip(";"))
    out[d["key"]] = {"name": d["name"], "len": d["len"], "tracks": 1 if d.get("single") and sum(b - a for a, b in d["single"]) > d["len"] / 2 else 2, "st": len(d["st"])}
json.dump(out, open(R + "/index.json", "w"), ensure_ascii=False, separators=(",", ":")); print(len(out), "sections")
