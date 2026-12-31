// Auditoria somente leitura. Nunca imprime dados pessoais ou strings de conexão.
import pg from "pg";
import { createHash } from "node:crypto";

const source = new URL(process.env.SUPABASE_DB_URL);
const target = new URL(process.env.NEON_DATABASE_URL);
const project = new URL(process.env.SUPABASE_URL).hostname.split(".")[0];
if (source.hostname === "db." + project + ".supabase.co") {
  source.hostname = "aws-1-sa-east-1.pooler.supabase.com";
  source.username = "postgres." + project;
  source.port = "5432";
}
if (!source.hostname.endsWith(".pooler.supabase.com") || source.username !== "postgres." + project ||
    !target.hostname.endsWith(".neon.tech")) throw new Error("Confira os projetos de origem e destino.");

async function audit(url, label) {
  url.searchParams.set("sslmode", "verify-full");
  const db = new pg.Client({connectionString:url.href, connectionTimeoutMillis:10000});
  const result = {};
  try {
    await db.connect();
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    for (const [table, order] of [["profiles","id"],["credit_ledger","id"],
      ["simulador_vistas","user_id,pergunta_id"],["uso_ferramentas","id"],["auth.users","id"]]) {
      const sql = table === "auth.users" ? "SELECT id FROM auth.users" : "SELECT * FROM public." + table;
      const { rows } = await db.query(`SELECT to_jsonb(t)::text AS line FROM (${sql}) t ORDER BY ${order}`);
      result[table] = { count:rows.length, digest:createHash("sha256").update(rows.map(r=>r.line).join("\n")).digest("hex") };
    }
    const {rows:[stats]} = await db.query(`
      SELECT sum(credits)::text AS saldo,
        count(*) FILTER (WHERE credits < 0) AS negativos,
        (SELECT count(*) FROM auth.users a LEFT JOIN profiles p ON p.id=a.id WHERE p.id IS NULL) AS sem_perfil
      FROM public.profiles`);
    console.log(label,stats);
    if (stats.negativos !== "0" || stats.sem_perfil !== "0") throw new Error("Saldo ou vínculo inválido");
    for (const table of ["credit_ledger","uso_ferramentas"]) {
      const {rows:[seq]} = await db.query(`SELECT last_value, is_called,
        (SELECT max(id) FROM public.${table}) AS max_id FROM public.${table}_id_seq`);
      if (seq.max_id && BigInt(seq.last_value) + BigInt(seq.is_called) <= BigInt(seq.max_id))
        throw new Error("Sequência atrasada em " + table);
    }
    await db.query("COMMIT");
    return result;
  } finally { await db.end(); }
}
try {
  const [a,b] = await Promise.all([audit(source,"Supabase"),audit(target,"Neon")]);
  for (const name of Object.keys(a)) {
    const ok = a[name].digest === b[name].digest;
    console.log(name,a[name].count,b[name].count,ok ? "OK" : "DIVERGENTE");
    if (!ok) process.exitCode = 1;
  }
} catch (e) {
  console.error("Auditoria interrompida", e.code || e.message);
  process.exitCode = 1;
}
