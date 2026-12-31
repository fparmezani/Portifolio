import * as db from "./neon.js";

export async function getCredits(userId) {
  return (await db.scalar("SELECT credits AS result FROM public.profiles WHERE id=$1", [userId])) ?? 0;
}

export async function consumirCredito(auth, ferramenta, quantidade = 1) {
  return db.consume(auth.user.id, ferramenta, quantidade);
}

export async function reembolsarCredito(userId, ferramenta, quantidade = 1) {
  return db.scalar("SELECT public.reembolsar_credito($1,$2,$3) AS result", [userId, ferramenta, quantidade]);
}

export async function adicionarCompra(userId, quantidade, stripeSessionId) {
  return db.purchase(userId, quantidade, stripeSessionId);
}

export async function getCreditHistory(userId, limit = 50) {
  return (await db.pool.query(
    "SELECT id, delta, reason, ferramenta, stripe_session_id, created_at FROM public.credit_ledger WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2", [userId, limit])).rows;
}
