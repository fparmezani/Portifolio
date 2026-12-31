import { pool, useNeon, consent } from "./neon.js";
import { userClient } from "./supabase.js";

export function registerAccount(app, authenticate) {
  function route(method, path, handler) {
    app[method]("/me/" + path, async (req, res) => {
      const auth = await authenticate(req, res);
      if (!auth) return;
      try {
        const result = await handler(auth.user.id, req.body ?? {}, useNeon ? null : userClient(auth.token));
        if (result?.error) throw result.error;
        res.set("Cache-Control", "no-store").json({ data: result?.data ?? null });
      } catch (error) {
        console.error("account", path, error.code);
        res.status(error.code === "invalid_input" ? 400 : 503).json({ error: "Falha ao acessar a conta." });
      }
    });
  }
  function check(valid) {
    if (!valid) throw Object.assign(new Error(), { code: "invalid_input" });
  }
  route("get", "profile", async (id, _, client) => {
    if (client) return client.from("profiles").select("*").eq("id", id).maybeSingle();
    return { data: (await pool.query("SELECT * FROM profiles WHERE id=$1", [id])).rows[0] };
  });
  route("post", "consent", (id, { ofertas }, client) => {
    check(typeof ofertas === "boolean");
    return client ? client.rpc("registrar_aceite", { ofertas }) : consent(id, ofertas);
  });
  route("post", "whatsapp", (id, { whatsapp }, client) => {
    check(typeof whatsapp === "string" && /^\+?\d{10,15}$/.test(whatsapp));
    if (client) return client.from("profiles").update({ whatsapp }).eq("id", id);
    return pool.query("UPDATE profiles SET whatsapp=$2 WHERE id=$1", [id, whatsapp]);
  });
  route("post", "usage", (id, { ferramenta, evento, detalhes = {} }, client) => {
    check(["simulador","raio-x"].includes(ferramenta) && typeof evento === "string" && evento.length <= 200);
    if (client) return client.from("uso_ferramentas").insert({ ferramenta, evento, detalhes });
    return pool.query("INSERT INTO uso_ferramentas(user_id,ferramenta,evento,detalhes) VALUES ($1,$2,$3,$4)",
      [id, ferramenta, evento, JSON.stringify(detalhes)]);
  });
  route("get", "views", async (id, _, client) => {
    if (client) return client.from("simulador_vistas").select("pergunta_id").eq("user_id", id);
    return { data: (await pool.query("SELECT pergunta_id FROM simulador_vistas WHERE user_id=$1", [id])).rows };
  });
  route("post", "views", (id, { pergunta_id }, client) => {
    check(["string","number"].includes(typeof pergunta_id) && String(pergunta_id).length <= 200);
    if (client) return client.from("simulador_vistas").upsert({ user_id:id, pergunta_id },
      { onConflict:"user_id,pergunta_id", ignoreDuplicates:true });
    return pool.query("INSERT INTO simulador_vistas(user_id,pergunta_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, pergunta_id]);
  });
}
