const ALLOWED_ORIGINS = ["https://muhlicooli.github.io"];
const MODELS_FAST = ["@cf/meta/llama-3.1-8b-instruct-fast", "@cf/openai/gpt-oss-20b"];
const MODELS_BIG  = ["@cf/qwen/qwen3.8-27b", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"];



const MAX_CHARS = 10000;   // Auswertung mit 10 Fragen + Berufsliste braucht ca. 6.400 bis 7.800 Zeichen

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const ok = ALLOWED_ORIGINS.includes(origin);
    const cors = {
      "Access-Control-Allow-Origin": ok ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST" || !ok) return json({ error: "forbidden" }, 403);

    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

    // Spracherkennung
    if (typeof body.audio === "string") {
      if (body.audio.length > 4_000_000) return json({ error: "too long" }, 413);
      if (!env.AI) return json({ error: "ai failed", detail: "Bindung AI fehlt" }, 502);
      const errs = [];
      try {
        const bin = atob(body.audio); const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const out = await env.AI.run("@cf/openai/whisper", { audio: [...bytes] });
        return json({ text: String(out && out.text || "").trim() });
      } catch (e) { errs.push("whisper: " + String((e && e.message) || e).slice(0, 150)); }
      try {
        const out = await env.AI.run("@cf/openai/whisper-large-v3-turbo", { audio: body.audio, language: "de", task: "transcribe" });
        return json({ text: String(out && out.text || "").trim() });
      } catch (e) { errs.push("turbo: " + String((e && e.message) || e).slice(0, 150)); }
      return json({ error: "stt failed", detail: errs.join(" | ") }, 502);
    }

    const msgs = body.messages;
    if (!Array.isArray(msgs) || msgs.length < 1 || msgs.length > 4) return json({ error: "bad messages" }, 400);
    let total = 0;
    for (const m of msgs) {
      if (!m || !["system", "user"].includes(m.role) || typeof m.content !== "string") return json({ error: "bad message" }, 400);
      total += m.content.length;
    }
    if (total > MAX_CHARS) return json({ error: "too long" }, 413);

    // Output-Tokens 
const max_tokens = Math.min(Math.max(Math.floor(Number(body.max_tokens) || 80), 1), 800);
    const temperature = Math.min(Math.max(Number(body.temperature) || 0.5, 0), 1);

    if (!env.AI) return json({ error: "ai failed", detail: "Bindung AI fehlt (Settings > Bindings > Workers AI, Name: AI)" }, 502);
    const errors = [];
    for (const model of (body.big ? MODELS_BIG : MODELS_FAST)) {
      try {
        const out = await env.AI.run(model, { messages: msgs, max_tokens, temperature });
        const text = typeof out === "string" ? out : (out && (out.response || out.result?.response || out.choices?.[0]?.message?.content)) || "";
        if (text.trim()) return json({ text: text.trim(), model });
        errors.push(model + ": leere Antwort");
      } catch (e) {
        errors.push(model + ": " + String((e && e.message) || e).slice(0, 150));
      }
    }
    return json({ error: "ai failed", detail: errors.join(" | ").slice(0, 500) }, 502);
  }
};