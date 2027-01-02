"""Split the Uzbek network into simulator sections, junction to junction, routed with OpenRailRouting; a corridor longer
than 260 km is split at the stations nearest its thirds or half. Writes tools/sections.json (keeps entries already there)."""
import json, math, os, re, urllib.request as U, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); NET = os.environ.get("NET", "/home/user/net"); ORR = os.environ.get("ORR", "http://localhost:8989")
P = {}
exec("\n".join(open(HERE + "/net_routes.py").read().split("\n")[2:5]))     # the point table P of net_routes.py
P["JizzaxSim"] = (40.09779, 67.84202)
TY = ["speed", "hsr", "pass", "freight"]; TP = ["pass", "freight"]
C = [  # key, waypoints, train types that run there (main lines with Afrosiyob / Manguberdi, others passenger + freight)
  ("samarqand-navoiy", ["Samarqand", "Navoiy"], TY), ("navoiy-buxoro", ["Navoiy", "Buxoro"], TY),
  ("samarqand-qarshi", ["Samarqand", "Qarshi"], ["speed", "pass", "freight"]), ("qarshi-termiz", ["Qarshi", "Boysun", "Qumqorgon", "Termiz"], TP),
  ("buxoro-miskin", ["Buxoro", "Miskin"], ["hsr", "pass", "freight"]), ("miskin-xiva", ["Miskin", "Urganch", "Xiva"], ["hsr", "pass", "freight"]),
  ("navoiy-miskin", ["Navoiy", "Uchquduq", "Miskin"], TP), ("miskin-qongirot", ["Miskin", "Nukus", "Qongirot"], TP),
  ("toshkent-pop", ["T", "Angren", "Pop"], TP), ("pop-andijon", ["Pop", "Namangan", "Andijon"], TP), ("qoqon-andijon", ["Qoqon", "Margilon", "Andijon"], TP),
  ("xovos-bekobod", ["Xovos", "Bekobod"], TP), ("toshkent-xojakent", ["T", "Xojakent"], TP), ("termiz-sariosiyo", ["Termiz", "Sariosiyo"], TP),
  ("qarshi-kitob", ["Qarshi", "Kitob"], TP), ("navoiy-zarafshon", ["Navoiy", "YZarafshon"], TP), ("buxoro-olot", ["Buxoro", "Olot"], TP),
  ("bekobod-qoqon", ["Bekobod", "Xujand", "Konibodom", "Qoqon"], TP), ("olot-turkmanobod", ["Olot", "Farob", "Turkmanobod"], TP),
  ("qarshi-termiz-kerki", ["Talimarjon", "Kerki", "Kelif", "Termiz"], TP), ("nukus-urganch", ["Nukus", "Dashoguz", "Urganch"], TP),
  ("toshkent-shymkent", ["T", "Sariagoch", "Shymkent"], TP), ("andijon-osh", ["Andijon", "Qorasuv", "Osh"], TP), ("sariosiyo-dushanbe", ["Sariosiyo", "Dushanbe"], TP)]
op = U.build_opener(U.ProxyHandler({}))
def route(pts):
    q = ORR + "/route?profile=all_tracks&points_encoded=false&" + "&".join(f"point={a},{b}" for a, b in pts)
    p = json.load(op.open(q))["paths"][0]; return np.array(p["points"]["coordinates"]), p["distance"] / 1000
def cum(L): return np.r_[0, np.cumsum(np.hypot(np.diff(L[:, 0]) * np.cos(np.radians(L[:-1, 1])), np.diff(L[:, 1])) * 111.2)]
STS = json.load(open(NET + "/stations_uz.json")) + [dict(s, cls="railway_station") for s in json.load(open(NET + "/stations_near.json"))]
def nearest_station(lon, lat, big=True):
    best = None
    for s in STS:
        if big and s["cls"] != "railway_station": continue
        d = math.hypot((s["lon"] - lon) * math.cos(math.radians(lat)), s["lat"] - lat) * 111.2
        if best is None or d < best[0]: best = (d, s)
    return best
UZ = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳҷӣӯәөүұің", ["a","b","v","g","d","e","yo","j","z","i","y","k","l","m","n","o","p","r","s","t","u","f","x","s","ch","sh","sh","","i","","e","yu","ya","oʻ","q","gʻ","h","j","i","u","a","o","u","u","i","ng"]))
def uzl(t): return "".join((UZ.get(c.lower(), c).capitalize() if c != c.lower() else UZ.get(c, c)) for c in t)
def nm(s):
    ru = s.get("ru") or s.get("name") or "?"; uz = s.get("uz") or s.get("name") or ru
    if re.search("[а-яА-ЯёЁ]", uz): uz = uzl(uz)
    return ru, uz
TR = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳҷӣӯәөүұің", ["a","b","v","g","d","e","yo","zh","z","i","y","k","l","m","n","o","p","r","s","t","u","f","kh","ts","ch","sh","shch","","y","","e","yu","ya","u","k","g","kh","j","i","u","a","o","u","u","i","ng"]))
def en(ru): return "".join((TR.get(c.lower(), c).capitalize() if c != c.lower() else TR.get(c, c)) for c in ru)
out = json.load(open(HERE + "/sections.json"))
for key, seq, types in C:
    L, km = route([P[s] for s in seq]); c = cum(L); n = 1 if km <= 260 else 2 if km <= 480 else 3
    cuts = [0]
    for q in range(1, n):
        i = int(np.abs(c - c[-1] * q / n).argmin()); d, s = nearest_station(*L[i])
        j = int(np.hypot((L[:, 0] - s["lon"]) * math.cos(math.radians(s["lat"])), L[:, 1] - s["lat"]).argmin()); cuts.append(j)
    cuts.append(len(L) - 1)
    for q in range(n):
        a, b = cuts[q], cuts[q + 1]; k = key if n == 1 else f"{key}-{q + 1}"
        idx = np.linspace(a, b, max(2, int((c[b] - c[a]) / 40) + 2)).round().astype(int)
        via = [[round(float(L[i, 1]), 5), round(float(L[i, 0]), 5)] for i in idx]
        sa, sb = nearest_station(*L[a])[1], nearest_station(*L[b])[1]; (ra, ua), (rb, ub) = nm(sa), nm(sb)
        out[k] = {"ru": f"{ra} — {rb}", "uz": f"{ua} — {ub}", "en": f"{en(ra)} — {en(rb)}", "via": via, "types": types, "km_orr": round(c[b] - c[a], 1)}
        print(f"{k:24s} {c[b]-c[a]:7.1f} km  {ua} — {ub}")
json.dump(out, open(HERE + "/sections.json", "w"), ensure_ascii=False, indent=1)
