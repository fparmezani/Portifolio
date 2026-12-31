import {createRemoteJWKSet, jwtVerify, errors} from "jose";
import {pool,transaction,ensureProfile} from "./neon.js";

const host = new URL(process.env.NEON_DATABASE_URL).hostname;
const endpoint = host.replace("-pooler.", ".").replace(".", ".neonauth.");
const issuer = "https://" + endpoint;
const keys = createRemoteJWKSet(new URL(issuer+"/neondb/auth/.well-known/jwks.json"));

export async function resolveProfile(subject) {
  return transaction(subject, async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1))",[subject]);
    const {rows:[user]} = await client.query(`SELECT u.id,u.email,u.name,u.image,a."accountId" AS google
      FROM neon_auth."user" u LEFT JOIN neon_auth.account a
      ON a."userId"=u.id AND a."providerId"='google'
      WHERE u.id=$1 AND u."emailVerified" AND NOT coalesce(u.banned,false)`,[subject]);
    if (!user) return null;
    return bindIdentity(client,user);
  });
}

// Recebe exclusivamente a linha confirmada pelo Neon Auth.
export async function bindIdentity(client,user) {
  const subject=user.id;
  const links = await client.query(`SELECT profile_id,neon_id FROM auth.profile_identity
    WHERE neon_id=$1 OR google_subject=$2 FOR UPDATE`,[subject,user.google]);
  if (links.rowCount > 1) throw Error("Identidades conflitantes");
  const link = links.rows[0];
  if (link) {
    if (link.neon_id && link.neon_id !== subject) return null;
    if (!link.neon_id) await client.query("UPDATE auth.profile_identity SET neon_id=$1 WHERE profile_id=$2",[subject,link.profile_id]);
    return {id:link.profile_id,email:user.email};
  }
  // Nunca associar uma conta antiga somente pelo endereço de e-mail.
  if ((await client.query("SELECT 1 FROM profiles WHERE id=$1 OR lower(email)=lower($2)",[subject,user.email])).rowCount) return null;
  await ensureProfile(user,client);
  await client.query("INSERT INTO auth.profile_identity(profile_id,neon_id,google_subject) VALUES ($1,$1,$2)",[subject,user.google]);
  return {id:subject,email:user.email};
}

export async function requireUser(req) {
  const token = /^Bearer ([^ ]+)$/.exec(req.headers.authorization || "")?.[1];
  if (!token) return null;
  let payload;
  try {
    ({payload}=await jwtVerify(token,keys,{issuer,audience:issuer,requiredClaims:["exp","sub","iat"]}));
  } catch (e) {
    if (e instanceof errors.JOSEError && !(e instanceof errors.JWKSTimeout)) return null;
    throw e;
  }
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(payload.sub)) return null;
  const user=await resolveProfile(payload.sub);
  return user ? {user} : null;
}
