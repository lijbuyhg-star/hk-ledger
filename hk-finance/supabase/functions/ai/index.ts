// ============================================================================
//  Supabase Edge Function：ai
//  用途：在伺服器端安全地代理呼叫 NVIDIA NIM（OpenAI 相容）API。
//        前端 → 本函式（已附 CORS）→ NVIDIA。金鑰只留在 Supabase，不會外洩，
//        同時繞過「瀏覽器無法直連 NVIDIA（無 CORS）」的限制。
//
//  部署步驟（在專案根目錄執行）：
//    1) supabase login
//    2) supabase link --project-ref <你的專案 ref>
//    3) supabase secrets set NVIDIA_API_KEY=nvapi-xxxxxxxx
//       （可選）supabase secrets set NVIDIA_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
//    4) supabase functions deploy ai --no-verify-jwt
//
//  前端呼叫：
//    const { data } = await supabase.functions.invoke('ai', {
//      body: { messages: [{ role:'user', content:'...' }], json: true }
//    });  // data = { ok:true, text:'...' }
// ============================================================================
// deno-lint-ignore-file no-explicit-any

const NVIDIA_API_KEY = Deno.env.get("NVIDIA_API_KEY") ?? "";
const MODEL = Deno.env.get("NVIDIA_MODEL") ??
  "nvidia/nemotron-3.5-super-vl-120b-a12b";
const ENDPOINT = Deno.env.get("NVIDIA_ENDPOINT") ??
  "https://integrate.api.nvidia.com/v1/chat/completions";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  if (!NVIDIA_API_KEY) return json({ ok: false, error: "NVIDIA_API_KEY 未設定" }, 500);

  try {
    const { messages, max_tokens = 1500, temperature = 0.2 } = await req.json();
    if (!Array.isArray(messages) || !messages.length) {
      return json({ ok: false, error: "messages 不可為空" }, 400);
    }

    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${NVIDIA_API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature,
        max_tokens,
        // 關閉推理模式，避免回應被思考過程佔滿（NVIDIA Nemotron 系列支援）
        chat_template_kwargs: { thinking: false },
      }),
    });

    if (!res.ok) {
      const t = await res.text();
      throw new Error(`NVIDIA ${res.status}: ${t.slice(0, 400)}`);
    }
    const data = await res.json();
    const ch = data?.choices?.[0];
    const text = ch?.message?.content ?? "";
    return json({ ok: true, text, finish: ch?.finish_reason ?? null });
  } catch (e) {
    return json({ ok: false, error: String((e as any)?.message ?? e) }, 502);
  }
});
