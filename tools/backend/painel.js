import { pool } from "./neon.js";

// Perfil do dono do site. O id sozinho não dá acesso: ele sai do login já validado.
const DONO = process.env.PAINEL_PROFILE_ID || "97a65952-68a2-49ed-a752-76eba836a063";
const PERIODOS = [7, 30, 90];

// Os números saem do extrato de créditos, gravado pelo servidor em toda análise e compra.
// "devolvido" é a leitura do Raio-X que falhou; ajustes manuais (ferramenta 'ajuste') ficam fora.
const SQL = `
WITH dias AS (
  SELECT d::date AS dia FROM generate_series(
    (now() AT TIME ZONE 'America/Sao_Paulo')::date - ($1::int - 1),
    (now() AT TIME ZONE 'America/Sao_Paulo')::date, interval '1 day') d
), pessoas AS (
  SELECT id, (created_at AT TIME ZONE 'America/Sao_Paulo')::date AS dia
  FROM profiles WHERE $3 OR id <> $2::uuid
), mov AS (
  SELECT l.user_id, l.delta, l.reason, l.ferramenta,
         (l.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS dia
  FROM credit_ledger l JOIN pessoas p ON p.id = l.user_id
), por_dia AS (
  SELECT d.dia,
    (SELECT count(*) FROM pessoas p WHERE p.dia = d.dia)::int AS cadastros,
    count(m.*) FILTER (WHERE m.reason='uso' AND m.ferramenta='raio-x')::int AS raiox,
    count(m.*) FILTER (WHERE m.reason='reembolso' AND m.ferramenta='raio-x')::int AS devolvidas,
    count(m.*) FILTER (WHERE m.reason='uso' AND m.ferramenta='simulador')::int AS simulados,
    coalesce(-sum(m.delta) FILTER (WHERE m.reason='uso' OR (m.reason='reembolso' AND m.ferramenta IN ('raio-x','simulador'))),0)::int AS usados,
    coalesce(sum(m.delta) FILTER (WHERE m.reason='compra_stripe'),0)::int AS comprados,
    count(m.*) FILTER (WHERE m.reason='compra_stripe')::int AS compras
  FROM dias d LEFT JOIN mov m ON m.dia = d.dia GROUP BY d.dia
), jornada AS (
  SELECT p.id,
    count(DISTINCT m.dia) FILTER (WHERE m.reason='uso') AS dias_de_uso,
    bool_or(m.reason='compra_stripe') AS comprou
  FROM pessoas p LEFT JOIN mov m ON m.user_id = p.id
  WHERE p.dia >= (SELECT min(dia) FROM dias) GROUP BY p.id
)
SELECT
  (SELECT json_agg(json_build_object('dia', to_char(dia,'YYYY-MM-DD'), 'cadastros', cadastros, 'raiox', raiox,
    'devolvidas', devolvidas, 'simulados', simulados, 'usados', usados, 'comprados', comprados, 'compras', compras) ORDER BY dia)
   FROM por_dia) AS dias,
  (SELECT json_build_object('cadastraram', count(*), 'usaram', count(*) FILTER (WHERE dias_de_uso > 0),
    'voltaram', count(*) FILTER (WHERE dias_de_uso > 1), 'compraram', count(*) FILTER (WHERE comprou)) FROM jornada) AS jornada,
  (SELECT count(*)::int FROM pessoas) AS contas`;

export async function lerPainel(dias, incluirDono) {
  return (await pool.query(SQL, [dias, DONO, incluirDono])).rows[0];
}

export function registerPainel(app, authenticate) {
  app.get("/me/painel", async (req, res) => {
    const auth = await authenticate(req, res);
    if (!auth) return;
    res.set("Cache-Control", "no-store");
    if (auth.user.id !== DONO) return res.status(403).json({ error: "Este painel é privado." });
    const dias = PERIODOS.includes(Number(req.query.dias)) ? Number(req.query.dias) : 30;
    try {
      res.json(await lerPainel(dias, req.query.meus === "1"));
    } catch (error) {
      console.error("me/painel", error && error.code);
      res.status(503).json({ error: "Não consegui ler os números agora." });
    }
  });
}
