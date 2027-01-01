import { pool, consent } from "./neon.js";

export function registerAccount(app, authenticate) {
  function route(method, path, handler) {
    app[method]("/me/" + path, async (req, res) => {
      const auth = await authenticate(req, res);
      if (!auth) return;
      try {
        const result = await handler(auth.user.id, req.body ?? {});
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
  route("get", "profile", async (id, _) => {
    return { data: (await pool.query("SELECT * FROM profiles WHERE id=$1", [id])).rows[0] };
  });
  route("post", "consent", (id, { ofertas }) => {
    check(typeof ofertas === "boolean");
    return consent(id, ofertas);
  });
  route("post", "whatsapp", (id, { whatsapp }) => {
    check(typeof whatsapp === "string" && /^\+?\d{10,15}$/.test(whatsapp));
    return pool.query("UPDATE profiles SET whatsapp=$2 WHERE id=$1", [id, whatsapp]);
  });
  route("post", "usage", (id, { ferramenta, evento, detalhes = {} }) => {
    check(["simulador","raio-x","kit-reel-tecnico"].includes(ferramenta) && typeof evento === "string" && evento.length <= 200);
    return pool.query("INSERT INTO uso_ferramentas(user_id,ferramenta,evento,detalhes) VALUES ($1,$2,$3,$4)",
      [id, ferramenta, evento, JSON.stringify(detalhes)]);
  });
  route("get", "views", async (id, _) => {
    return { data: (await pool.query("SELECT pergunta_id FROM simulador_vistas WHERE user_id=$1", [id])).rows };
  });
  route("post", "views", (id, { pergunta_id }) => {
    check(["string","number"].includes(typeof pergunta_id) && String(pergunta_id).length <= 200);
    return pool.query("INSERT INTO simulador_vistas(user_id,pergunta_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, pergunta_id]);
  });
}
