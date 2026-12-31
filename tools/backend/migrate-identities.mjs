// Executar localmente na transição. Somente identificadores Google e UUIDs.
import pg from "pg";
import {createHmac,createHash} from "node:crypto";
import {pool} from "./neon.js";
const url=new URL(process.env.SUPABASE_DB_URL);
const project=new URL(process.env.SUPABASE_URL).hostname.split(".")[0];
if(url.hostname==="db."+project+".supabase.co"){
  url.hostname="aws-1-sa-east-1.pooler.supabase.com";
  url.username="postgres."+project;
}
if(!url.hostname.endsWith(".pooler.supabase.com") || url.username!=="postgres."+project) throw Error("Origem inválida");
url.searchParams.set("sslmode","verify-full");
const source=new pg.Client(url.href);
const db=await pool.connect();
try {
  await source.connect();
  const {rows}=await source.query(`SELECT u.id,i.provider_id, u.email_confirmed_at IS NOT NULL AS confirmed
    FROM auth.users u LEFT JOIN auth.identities i ON u.id=i.user_id AND i.provider='google'`);
  if(!rows.length || rows.some(r=>!r.confirmed || !r.provider_id)) throw Error("Conta sem Google confirmado");
  await db.query("BEGIN");
  await db.query(`CREATE TABLE IF NOT EXISTS auth.profile_identity (
    profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    google_subject text UNIQUE, neon_id uuid UNIQUE, legacy_optout_hash text,
    optout uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    CHECK (google_subject IS NOT NULL OR neon_id IS NOT NULL)
  ); REVOKE ALL ON auth.profile_identity FROM PUBLIC`);
  for(const r of rows){
    const sig=createHmac("sha256",process.env.EMAIL_UNSUB_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY)
      .update("sair:"+r.id).digest("base64url");
    const digest=createHash("sha256").update(sig).digest("hex");
    await db.query("INSERT INTO auth.profile_identity(profile_id,google_subject,legacy_optout_hash) VALUES ($1,$2,$3) ON CONFLICT(profile_id) DO NOTHING",[r.id,r.provider_id,digest]);
    if(!(await db.query("SELECT 1 FROM auth.profile_identity WHERE profile_id=$1 AND google_subject=$2",[r.id,r.provider_id])).rowCount) throw Error("Vínculo divergente");
  }
  if((await db.query("SELECT 1 FROM profiles p LEFT JOIN auth.profile_identity i ON i.profile_id=p.id WHERE i.profile_id IS NULL")).rowCount) throw Error("Perfil sem vínculo");
  await db.query("COMMIT");
  console.log("Contas Google verificadas:",rows.length);
} catch(e){await db.query("ROLLBACK");console.error(e.code || e.message);process.exitCode=1}
finally{db.release();await source.end();await pool.end()}
