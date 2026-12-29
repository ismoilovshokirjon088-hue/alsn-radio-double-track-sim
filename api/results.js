/* GET: the teacher's list (header x-teacher-key = TEACHER_PASSWORD). DELETE ?id=N: remove one row. */
const { db, teacherOk, send } = require("./_lib");

module.exports = async (req, res) => {
  if (!process.env.TEACHER_PASSWORD) return send(res, 503, { error: "setup" });
  if (!teacherOk(req)) return send(res, 401, { error: "key" });
  const d = db(); if (!d) return send(res, 503, { error: "setup" });
  try {
    await d.ready;
    if (req.method === "GET") {
      const rows = await d.sql`SELECT id, name, grp, mask, code, sends, created_at, updated_at FROM alsn_results ORDER BY grp_key, name_key`;
      return send(res, 200, { rows });
    }
    if (req.method === "DELETE") {
      const id = parseInt(String((req.query && req.query.id) || ""), 10);
      if (!(id > 0)) return send(res, 400, { error: "id" });
      await d.sql`DELETE FROM alsn_results WHERE id = ${id}`;
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: "method" });
  } catch (e) { return send(res, 500, { error: "db" }); }
};
