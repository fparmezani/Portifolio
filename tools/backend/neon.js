import pg from "pg";

const provider = process.env.DB_PROVIDER || "supabase";
if (!["neon", "supabase"].includes(provider)) throw new Error("DB_PROVIDER inválido");
export const useNeon = provider === "neon";

function connect() {
  const url = new URL(process.env.NEON_DATABASE_URL);
  if (!url.hostname.endsWith(".neon.tech")) throw new Error("Host Neon inválido");
  url.searchParams.set("sslmode", "verify-full");
  const pool = new pg.Pool({ connectionString: url.href, max: 5, connectionTimeoutMillis: 8000, allowExitOnIdle: true });
  pool.on("error", err => console.error("Neon pool", err.code));
  return pool;
}
export const pool = useNeon ? connect() : null;

async function transaction(id, run) {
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

// Só recebe a identidade validada por Supabase Auth. Os triggers concedem o bônus uma vez.
export async function ensureProfile(user) {
  const { id, email, user_metadata: m = {}, app_metadata: app = {} } = user;
  if ((await pool.query("SELECT 1 FROM public.profiles WHERE id=$1", [id])).rowCount) return;
  await transaction(id, async client => {
    await client.query("INSERT INTO auth.users(id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    await client.query(`INSERT INTO public.profiles
      (id,email,nome,avatar_url,provedor,origem,whatsapp,aceite_termos_em,aceite_ofertas,aceite_ofertas_em)
      VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8 THEN now() END,$9,CASE WHEN $9 THEN now() END)
      ON CONFLICT (id) DO NOTHING`, [id,email,m.nome ?? m.full_name ?? m.name,m.avatar_url,
      app.provider ?? "email",m.origem,m.whatsapp,m.aceite_termos === true,m.aceite_ofertas === true]);
  });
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
