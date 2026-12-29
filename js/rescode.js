/* Result code for the exercises: the student's page makes it, teacher.html checks it.
   Code = MM-YYMMDD-XXXXX: MM is the set of exercises done (one bit each, hex), YYMMDD the day it was made,
   XXXXX a check value (FNV-1a over the name, group, set and day). It runs in the browser without a server,
   so it shows that the code matches these details; it is not a cryptographic proof. */
(function () {
  "use strict";
  const A = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const norm = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  const fnv = s => { let h = 0x811c9dc5; const b = new TextEncoder().encode(s); for (const x of b) { h ^= x; h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
  const b32 = (n, len) => { let s = ""; for (let i = 0; i < len; i++) { s = A[n % 32] + s; n = Math.floor(n / 32); } return s; };
  const make = (name, group, mask, ymd) => { const m = mask.toString(16).toUpperCase().padStart(2, "0"); return m + "-" + ymd + "-" + b32(fnv(["ALSN-SIM-v1", norm(name), norm(group), m, ymd].join("|")), 5); };
  const today = () => { const d = new Date(), p = x => String(x).padStart(2, "0"); return p(d.getFullYear() % 100) + p(d.getMonth() + 1) + p(d.getDate()); };
  function check(name, group, code) {
    const c = String(code || "").trim().toUpperCase().replace(/\s+/g, "");
    const m = c.match(/^([0-9A-F]{2,3})-(\d{6})-([2-9A-HJ-NP-Z]{5})$/);
    if (!m) return null;
    const mask = parseInt(m[1], 16);
    return { ok: make(name, group, mask, m[2]) === c, mask, ymd: m[2] };
  }
  window.RESCODE = { make, check, today, norm };
})();
