import pg from "pg";

function connect() {
  const url = new URL(process.env.NEON_DATABASE_URL);
  if (!url.hostname.endsWith(".neon.tech")) throw new Error("Host Neon inválido");
  url.searchParams.set("sslmode", "verify-full");
  const pool = new pg.Pool({ connectionString: url.href, max: 5, connectionTimeoutMillis: 8000, allowExitOnIdle: true });
  pool.on("error", err => console.error("Neon pool", err.code));
  return pool;
}
export const pool = connect();

export async function transaction(id, run) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [id]);
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.message === "insufficient_credits") err.code = err.message;
    throw err;
  } finally {
    client.release();
  }
}

export async function ensureProfile(user, client) {
  if (!client) return transaction(user.id, db => ensureProfile(user, db));
  await client.query("INSERT INTO auth.users(id) VALUES ($1) ON CONFLICT DO NOTHING", [user.id]);
  await client.query(`INSERT INTO public.profiles(id,email,nome,avatar_url,provedor)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
    [user.id,user.email,user.name,user.image,user.google ? "google" : "email"]);
}

export async function scalar(sql, args, client = pool) {
  return (await client.query(sql, args)).rows[0]?.result;
}

export function consume(id, tool, amount) {
  return transaction(id, client => scalar("SELECT public.consumir_credito($1,$2) AS result", [tool,amount], client));
}

export function purchase(id, amount, session) {
  return transaction(id, async client => {
    // Serializa entregas simultâneas do mesmo checkout antes da verificação da RPC.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [session]);
    return scalar("SELECT public.adicionar_creditos_compra($1,$2,$3) AS result", [id,amount,session], client);
  });
}

export function consent(id, offers) {
  return transaction(id, client => client.query("SELECT public.registrar_aceite($1)", [offers]));
}
