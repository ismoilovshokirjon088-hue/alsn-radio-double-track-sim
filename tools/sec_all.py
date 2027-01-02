"""Build every section of tools/sections.json: Overture themes for its bounding box, the Copernicus tiles it needs, then
sec_build.py. Usage: python3 sec_all.py <work root> [key ...]   (env as sec_build.py)"""
import json, os, sys, subprocess, concurrent.futures as cf
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = sys.argv[1]; REPO = os.path.dirname(HERE)
CFG = json.load(open(HERE + "/sections.json")); keys = sys.argv[2:] or list(CFG)
DEMD = os.environ.get("DEMD", "/home/user/sec/dem"); os.makedirs(DEMD, exist_ok=True)
TH = [("transportation", "segment", "seg"), ("base", "water", "water"), ("base", "land", "land"), ("base", "land_use", "land_use"), ("base", "infrastructure", "infrastructure"), ("buildings", "building", "bld")]
def one(k):
    v = CFG[k]["via"]; la = [p[0] for p in v]; lo = [p[1] for p in v]
    bb = (min(lo) - .06, min(la) - .06, max(lo) + .06, max(la) + .06); W = f"{ROOT}/{k}"; os.makedirs(W, exist_ok=True)
    env = dict(os.environ, GEO_BB=",".join(f"{x:.3f}" for x in bb))
    ps = [subprocess.Popen(["python3", "-I", HERE + "/geo_fetch.py", a, b, f"{W}/{o}.parquet"], env=env, stdout=open(f"{W}/log_{o}.txt", "w"), stderr=subprocess.STDOUT)
          for a, b, o in TH if not os.path.exists(f"{W}/{o}.parquet")]
    for p in ps: p.wait()
    for a in range(int(bb[1] - .1) - (1 if bb[1] - .1 < 0 else 0), int(bb[3] + .1) + 1):
        for b in range(int(bb[0] - .1), int(bb[2] + .1) + 1):
            n = f"Copernicus_DSM_COG_10_N{a:02d}_00_E{b:03d}_00_DEM"; f = f"{DEMD}/{n}.tif"
            if not os.path.exists(f): subprocess.run(["curl", "-s", "-f", "-o", f, f"https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif"])
    r = subprocess.run(["python3", "-I", "-W", "ignore", HERE + "/sec_build.py", k, W, f"{REPO}/geo/r/{k}"], capture_output=True, text=True)
    open(f"{W}/build.log", "w").write(r.stdout + r.stderr)
    return k, r.returncode, (r.stdout.strip().split("\n") or [""])[-1]
with cf.ThreadPoolExecutor(int(os.environ.get("JOBS", "2"))) as ex:
    for k, rc, last in ex.map(one, keys): print(k, rc, last, flush=True)
