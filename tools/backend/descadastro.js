import {pool} from "./neon.js";
import {createHash} from "node:crypto";

const BASE = process.env.PUBLIC_API_URL || "https://api.fernandoparmezani.com.br";
export async function linkDescadastro(userId) {
  const {rows:[link]} = await pool.query("SELECT optout FROM auth.profile_identity WHERE profile_id=$1",[userId]);
  if (!link) throw Error("Perfil não encontrado");
  return BASE+"/email/sair?u="+encodeURIComponent(userId)+"&t="+link.optout;
}

export async function assinaturaValida(userId, token) {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(userId) || typeof token!=="string") return false;
  const hash=createHash("sha256").update(token).digest("hex");
  const result=await pool.query("SELECT 1 FROM auth.profile_identity WHERE profile_id=$1 AND (optout::text=$2 OR legacy_optout_hash=$3)",[userId,token,hash]);
  return result.rowCount===1;
}

export async function descadastrar(userId) {
  await pool.query("UPDATE public.profiles SET aceite_ofertas=false, aceite_ofertas_em=NULL WHERE id=$1", [userId]);
}

export function paginaDescadastro(ok) {
  const titulo = ok ? "Pronto, você saiu da lista" : "Link inválido";
  const texto = ok
    ? "Você não vai mais receber conteúdos e ofertas por e-mail. Sua conta e seus créditos continuam iguais. E-mails de conta, como confirmação e troca de senha, continuam chegando."
    : "Não consegui confirmar este link. Escreva para fparmezani@gmail.com que eu tiro você da lista.";
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${titulo}</title>
<style>body{margin:0;background:#020814;color:#eaf2ff;font:16px/1.6 Arial,Helvetica,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px}
main{max-width:480px;background:#0b1a33;border:1px solid rgba(93,152,255,.25);border-radius:14px;padding:28px}h1{margin:0 0 12px;font-size:22px}a{color:#4fd2ff}</style></head>
<body><main><h1>${titulo}</h1><p>${texto}</p><p><a href="https://fernandoparmezani.com.br/tools/">Voltar para as ferramentas</a></p></main></body></html>`;
}
