/* POST {name, group, code}: a student sends the result of the exercises. One row per student and group;
   a later send adds the exercises done since (bitwise OR), so a result never shrinks. */
const { N, norm, makeCode, db, send } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const name = String(b.name || "").trim().replace(/\s+/g, " "), group = String(b.group || "").trim().replace(/\s+/g, " ");
  const code = String(b.code || "").trim().toUpperCase();
  if (name.length < 3 || name.length > 80 || group.length < 1 || group.length > 30) return send(res, 400, { error: "fields" });
  const m = code.match(/^([0-9A-F]{2,3})-(\d{6})-([2-9A-HJ-NP-Z]{5})$/);
  if (!m) return send(res, 400, { error: "code" });
  const mask = parseInt(m[1], 16);
  if (mask >= 1 << N || makeCode(name, group, mask, m[2]) !== code) return send(res, 400, { error: "code" });
  const d = db(); if (!d) return send(res, 503, { error: "setup" });
  try {
    await d.ready;
    const rows = await d.sql`INSERT INTO alsn_results (name, grp, name_key, grp_key, mask, code)
      VALUES (${name}, ${group}, ${norm(name)}, ${norm(group)}, ${mask}, ${code})
      ON CONFLICT (name_key, grp_key) DO UPDATE SET mask = alsn_results.mask | EXCLUDED.mask, code = EXCLUDED.code,
        name = EXCLUDED.name, grp = EXCLUDED.grp, sends = alsn_results.sends + 1, updated_at = now()
      RETURNING mask`;
    return send(res, 200, { ok: true, mask: rows[0].mask });
  } catch (e) { return send(res, 500, { error: "db" }); }
};
