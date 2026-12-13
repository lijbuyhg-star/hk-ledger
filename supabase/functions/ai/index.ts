// ============================================================================
//  Supabase Edge Function：ai
//  用途：在伺服器端安全地代理呼叫 NVIDIA NIM（OpenAI 相容）API。
//        前端 → 本函式（需登入 JWT）→ NVIDIA。金鑰只留在 Supabase，不會外洩，
//        同時繞過「瀏覽器無法直連 NVIDIA（無 CORS）」的限制。
//
//  部署步驟（在專案根目錄執行）：
//    1) supabase login
//    2) supabase link --project-ref <你的專案 ref>
//    3) supabase secrets set NVIDIA_API_KEY=nvapi-xxxxxxxx
//       （可選）supabase secrets set NVIDIA_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
//       （建議）supabase secrets set ALLOWED_ORIGINS=https://<你的帳號>.github.io,http://localhost:5173
//    4) supabase functions deploy ai
//       ※ 切勿再加 --no-verify-jwt；本專案 config.toml 已設 verify_jwt = true，
//         Gateway 會驗證 JWT，只有「已登入」的使用者可呼叫。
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

// 允許的來源白名單（逗號分隔）。預設僅本機；部署前請把 GitHub Pages 網址加入，
// 或設定 ALLOWED_ORIGINS 環境變數，避免其他網站盜用你的 AI 額度。
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ??
  "http://localhost:5173,http://127.0.0.1:5173")
  .split(",").map((s) => s.trim()).filter(Boolean);

function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : (ALLOWED_ORIGINS[0] ?? "null"),
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

/** 讀取 JWT 的 payload（Gateway 已驗簽，這裡只取角色判斷是否為登入使用者）。
 *  anon key 本身也是合法 JWT，會被 Gateway 放行，故須在此排除 role === 'anon'。 */
function jwtPayload(req: Request): any {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function json(cors: Record<string, string>, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(cors, { ok: false, error: "Method not allowed" }, 405);

  // 需要「已登入」的使用者：排除只有 anon key 的匿名呼叫，避免額度被盜用
  const claims = jwtPayload(req);
  if (!claims || claims.role === "anon") {
    return json(cors, { ok: false, error: "需要登入後才能使用 AI" }, 401);
  }
  if (!NVIDIA_API_KEY) return json(cors, { ok: false, error: "NVIDIA_API_KEY 未設定" }, 500);

  try {
    const { messages, max_tokens = 2500, temperature = 0.2, json = false } = await req.json();
    if (!Array.isArray(messages) || !messages.length) {
      return json(cors, { ok: false, error: "messages 不可為空" }, 400);
    }

    // json=true 時要求模型輸出 JSON（response_format）；若模型不支援而回 400，再退回一般模式。
    const callNvidia = (jsonMode: boolean) =>
      fetch(ENDPOINT, {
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
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
      });

    let res = await callNvidia(!!json);
    if (!res.ok && json && res.status === 400) res = await callNvidia(false);

    if (!res.ok) {
      const t = await res.text();
      throw new Error(`NVIDIA ${res.status}: ${t.slice(0, 400)}`);
    }
    const data = await res.json();
    const ch = data?.choices?.[0];
    const text = ch?.message?.content ?? "";
    return json(cors, { ok: true, text, finish: ch?.finish_reason ?? null });
  } catch (e) {
    return json(cors, { ok: false, error: String((e as any)?.message ?? e) }, 502);
  }
});
