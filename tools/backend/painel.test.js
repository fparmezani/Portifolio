import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";

const DONO = process.env.PAINEL_PROFILE_ID = randomUUID();

test("Neon staging: painel", { skip: process.env.TEST_NEON_STAGING !== "1" }, async () => {
  assert.ok(new URL(process.env.NEON_DATABASE_URL).hostname.startsWith("ep-lucky-breeze-b6x1sfip"));
  const { pool, ensureProfile, consume, purchase } = await import("./neon.js");
  const { reembolsarCredito } = await import("./credits.js");
  const { registerPainel } = await import("./painel.js");
  const cliente = randomUUID();
  let logado = null;
  const app = express();
  registerPainel(app, async (_req, res) => logado ? { user: { id: logado } } : (res.status(401).json({}), null));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const call = (qs = "") => fetch(`http://127.0.0.1:${server.address().port}/me/painel${qs}`);
  try {
    assert.equal((await call()).status, 401);
    logado = cliente;
    const negado = await call();
    assert.equal(negado.status, 403);
    assert.deepEqual(Object.keys(await negado.json()), ["error"]);
    logado = DONO;
    const antes = await (await call("?dias=7")).json();
    assert.equal(antes.dias.length, 7);
    for (const id of [DONO, cliente]) await ensureProfile({ id, email: id + "@example.invalid" });
    await consume(DONO, "raio-x", 3);
    await consume(cliente, "raio-x", 3);
    await consume(cliente, "raio-x", 3);
    await reembolsarCredito(cliente, "raio-x", 3);
    await consume(cliente, "simulador", 1);
    await purchase(cliente, 100, "cs_test_" + cliente);
    await pool.query("UPDATE credit_ledger SET created_at=now()-interval '2 days' WHERE user_id=$1 AND ferramenta='simulador'", [cliente]);
    const soma = (p, k) => p.dias.reduce((t, d) => t + d[k], 0);
    const depois = await (await call("?dias=7")).json();
    const esperado = { cadastros: 1, raiox: 2, devolvidas: 1, simulados: 1, usados: 4, comprados: 100, compras: 1 };
    for (const [k, v] of Object.entries(esperado)) assert.equal(soma(depois, k) - soma(antes, k), v, k);
    for (const k of ["cadastraram", "usaram", "voltaram", "compraram"]) assert.equal(depois.jornada[k] - antes.jornada[k], 1, k);
    const comDono = await (await call("?dias=7&meus=1")).json();
    assert.equal(soma(comDono, "raiox") - soma(depois, "raiox"), 1);
    assert.equal((await (await call("?dias=999999")).json()).dias.length, 30);
  } finally {
    server.close();
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1)", [[DONO, cliente]]);
    await pool.end();
  }
});
