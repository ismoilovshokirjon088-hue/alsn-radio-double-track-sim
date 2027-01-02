"""Read Overture Maps GeoParquet (OSM-derived, ODbL) from its public S3 bucket by HTTP range requests,
keeping only row groups whose bbox overlaps BB. Usage: python3 -I ov.py <theme> <type> <out.parquet>"""
import sys, re, io, json, requests, pyarrow.parquet as pq, pyarrow as pa, concurrent.futures as cf
REL = "release/2026-12-16.0"; B = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
import os
BB = tuple(map(float, os.environ["GEO_BB"].split(","))) if os.environ.get("GEO_BB") else (67.70, 40.02, 69.40, 41.40)   # lon/lat; default: Tashkent – Jizzakh corridor
S = requests.Session()
class HF(io.RawIOBase):
    def __init__(s, url, size): s.url, s.size, s.pos, s.cache = url, size, 0, {}
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.pos
    def seek(s, o, w=0): s.pos = o if w == 0 else s.pos + o if w == 1 else s.size + o; return s.pos
    def read(s, n=-1):
        if n < 0: n = s.size - s.pos
        n = min(n, s.size - s.pos)
        if n <= 0: return b""
        for k in range(4):
            try:
                r = S.get(s.url, headers={"Range": f"bytes={s.pos}-{s.pos+n-1}"}, timeout=120); r.raise_for_status(); break
            except Exception:
                if k == 3: raise
        s.pos += len(r.content); return r.content
    def readinto(s, b): d = s.read(len(b)); b[:len(d)] = d; return len(d)
def files(theme, typ):
    x = S.get(B + f"?list-type=2&prefix={REL}/theme={theme}/type={typ}/", timeout=60).text
    return [(k, int(z)) for k, z in re.findall(r"<Key>([^<]*)</Key>.*?<Size>(\d+)</Size>", x)]
def rgs(meta):
    names = [meta.schema.column(i).path for i in range(meta.num_columns)]
    ix = {n: names.index(n) for n in ("bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax") if n in names}
    out = []
    for g in range(meta.num_row_groups):
        rg = meta.row_group(g); st = {n: rg.column(i).statistics for n, i in ix.items()}
        if any(v is None or not v.has_min_max for v in st.values()): out.append(g); continue
        if st["bbox.xmax"].max < BB[0] or st["bbox.xmin"].min > BB[2] or st["bbox.ymax"].max < BB[1] or st["bbox.ymin"].min > BB[3]: continue
        out.append(g)
    return out
def one(kz):
    k, z = kz; f = pq.ParquetFile(io.BufferedReader(HF(B + k, z), 1 << 20)); g = rgs(f.metadata)
    if not g: return None
    t = f.read_row_groups(g)
    b = t.column("bbox").combine_chunks()
    xmin, xmax, ymin, ymax = (b.field(n).to_numpy(zero_copy_only=False) for n in ("xmin", "xmax", "ymin", "ymax"))
    m = (xmax >= BB[0]) & (xmin <= BB[2]) & (ymax >= BB[1]) & (ymin <= BB[3])
    return t.filter(pa.array(m)) if m.any() else None
if __name__ == "__main__":
    th, ty, out = sys.argv[1:4]; fs = files(th, ty); print(len(fs), "files", flush=True)
    parts = []
    with cf.ThreadPoolExecutor(12) as ex:
        for i, t in enumerate(ex.map(one, fs)):
            if t is not None and t.num_rows: parts.append(t); print("file", i, t.num_rows, flush=True)
    if parts:
        T = pa.concat_tables(parts, promote_options="permissive"); pq.write_table(T, out); print("rows", T.num_rows)
