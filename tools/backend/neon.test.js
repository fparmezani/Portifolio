import express from "express";
import { registerAccount } from "./account.js";
﻿import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { pool, ensureProfile } from "./neon.js";
import { consumirCredito, reembolsarCredito, getCredits, getCreditHistory } from "./credits.js";
import { handleStripeWebhook } from "./stripe-billing.js";
import { descadastrar } from "./descadastro.js";

test("Neon staging: perfil, créditos, consentimento e webhook", { skip: process.env.TEST_NEON_STAGING !== "1" }, async () => {
  assert.ok(new URL(process.env.NEON_DATABASE_URL).hostname.startsWith("ep-lucky-breeze-b6x1sfip"));
  const id = randomUUID();
  const user = { id, email: id + "@example.invalid" };
  try {
    await Promise.all([ensureProfile(user), ensureProfile(user)]);
    assert.equal(await getCredits(id), 10);
    const app = express();
    app.use(express.json());
    registerAccount(app, async () => ({ user }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    async function call(path, body) {
      const res = await fetch("http://127.0.0.1:" + server.address().port + "/me/" + path, {
        method: body ? "POST" : "GET", headers: {"Content-Type":"application/json"}, body:JSON.stringify(body)
      });
      assert.equal(res.status, 200);
      return (await res.json()).data;
    }
    try {
      await call("consent", {ofertas:true});
      await call("whatsapp", {whatsapp:"5511999999999",id:randomUUID()});
      const me = await call("profile");
      assert.equal(me.id,id);
      assert.equal(me.whatsapp,"5511999999999");
      assert.equal(me.aceite_ofertas,true);
      await call("usage", {ferramenta:"raio-x",evento:"test"});
      await call("usage", {ferramenta:"kit-reel-tecnico",evento:"desbloqueou"});
      assert.equal((await pool.query("SELECT 1 FROM uso_ferramentas WHERE user_id=$1 AND ferramenta='kit-reel-tecnico'",[id])).rowCount,1);
      await call("views", {pergunta_id:"test"});
      await call("views", {pergunta_id:"test"});
      assert.deepEqual(await call("views"),[{pergunta_id:"test"}]);
    } finally {
      server.close();
    }
    await descadastrar(id);
    const profile = (await pool.query("SELECT * FROM profiles WHERE id=$1",[id])).rows[0];
    assert.ok(profile.aceite_termos_em);
    assert.equal(profile.aceite_ofertas, false);
    assert.equal(await consumirCredito({user},"raio-x",3),7);
    assert.equal(await reembolsarCredito(id,"raio-x",3),10);
    assert.equal(await consumirCredito({user},"simulador"),9);
    const attempts = await Promise.allSettled([1,2].map(() => consumirCredito({user},"raio-x",6)));
    assert.equal(attempts.filter(r => r.status === "fulfilled").length,1);
    assert.equal(attempts.find(r => r.status === "rejected").reason.code,"insufficient_credits");
    assert.equal(await getCredits(id),3);
    process.env.STRIPE_SECRET_KEY = "sk_test_fake";
    const secret = process.env.STRIPE_WEBHOOK_SECRET = randomUUID();
    const session = { id:"cs_test_"+id, metadata:{user_id:id,credits:"20"} };
    function webhook(payment_status) {
      const payload = JSON.stringify({type:"checkout.session.completed",data:{object:{...session,payment_status}}});
      const signature = Stripe.webhooks.generateTestHeaderString({payload,secret});
      return handleStripeWebhook(Buffer.from(payload),signature);
    }
    assert.ok((await webhook("unpaid")).skipped);
    await Promise.all([webhook("paid"),webhook("paid")]);
    assert.equal(await getCredits(id),23);
    assert.equal((await getCreditHistory(id)).filter(r => r.stripe_session_id === session.id).length,1);
  } finally {
    await pool.query("DELETE FROM auth.users WHERE id=$1",[id]);
    assert.equal((await pool.query("SELECT 1 FROM profiles WHERE id=$1",[id])).rowCount,0);
    await pool.end();
  }
});
