/* Shared by the two functions: database, result-code check, teacher password.
   DATABASE_URL comes from the Neon database connected to the Vercel project; TEACHER_PASSWORD is set by the teacher.
   Files whose name starts with "_" are not served as routes. */
const crypto = require("crypto");
const { neon } = require("@neondatabase/serverless");

const N = 11;
const A = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const norm = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
const fnv = s => { let h = 0x811c9dc5; for (const x of Buffer.from(s, "utf8")) { h ^= x; h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
const b32 = (n, len) => { let s = ""; for (let i = 0; i < len; i++) { s = A[n % 32] + s; n = Math.floor(n / 32); } return s; };
const makeCode = (name, group, mask, ymd) => { const m = mask.toString(16).toUpperCase().padStart(2, "0"); return m + "-" + ymd + "-" + b32(fnv(["ALSN-SIM-v1", norm(name), norm(group), m, ymd].join("|")), 5); };

let ready = null;
function db() {
  if (!process.env.DATABASE_URL) return null;
  const sql = neon(process.env.DATABASE_URL);
  if (!ready) ready = sql`CREATE TABLE IF NOT EXISTS alsn_results (
      id serial PRIMARY KEY, name text NOT NULL, grp text NOT NULL, name_key text NOT NULL, grp_key text NOT NULL,
      mask integer NOT NULL, code text NOT NULL, sends integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (name_key, grp_key))`.catch(e => { ready = null; throw e; });
  return { sql, ready };
}
function teacherOk(req) {
  const want = process.env.TEACHER_PASSWORD || "", got = String(req.headers["x-teacher-key"] || "");
  if (!want || !got) return false;
  const a = crypto.createHash("sha256").update(want).digest(), b = crypto.createHash("sha256").update(got).digest();
  return crypto.timingSafeEqual(a, b);
}
const send = (res, code, obj) => { res.setHeader("Cache-Control", "no-store"); res.status(code).json(obj); };
module.exports = { N, norm, makeCode, db, teacherOk, send };
