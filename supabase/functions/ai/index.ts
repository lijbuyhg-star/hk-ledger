// ============================================================================
//  Supabase Edge Function：ai
//  用途：在伺服器端代理呼叫 NVIDIA NIM（OpenAI 相容）API。
//        前端 → 本函式 → NVIDIA。金鑰直接寫入本函式（見下方 NVIDIA_API_KEY），
//        所有裝置開啟 App 即可使用 AI，且繞過「瀏覽器無法直連 NVIDIA（無 CORS）」的限制。
//
//  部署步驟（在專案根目錄執行）：
//    1) npx supabase login
//    2) npx supabase link --project-ref fexrlymdicwoyzamapvt
//    3) npx supabase functions deploy ai
//       ※ 金鑰已內嵌，毋須再設定 secrets。如需輪替金鑰：
//         npx supabase secrets set NVIDIA_API_KEY=nvapi-xxxxxxxx
//
//  前端呼叫：
//    const { data } = await supabase.functions.invoke('ai', {
//      body: { messages: [{ role:'user', content:'...' }], json: true }
//    });  // data = { ok:true, text:'...' }
// ============================================================================
// deno-lint-ignore-file no-explicit-any

// 金鑰一律由 Supabase Edge Function 的環境變數提供（伺服器端），
// 不寫入程式碼、不進版本控制，避免外洩。
// 設定方式：npx supabase secrets set NVIDIA_API_KEY=nvapi-xxxxxxxx
const NVIDIA_API_KEY = (Deno.env.get("NVIDIA_API_KEY") ?? "").trim();
const MODEL = Deno.env.get("NVIDIA_MODEL") ??
  "nvidia/nemotron-3.5-super-vl-120b-a12b";
const ENDPOINT = Deno.env.get("NVIDIA_ENDPOINT") ??
  "https://integrate.api.nvidia.com/v1/chat/completions";

// 固定允許所有來源（Access-Control-Allow-Origin: *）：
// 本 App 為個人自用、金鑰只留在伺服器端，開放 * 可避免 GitHub Pages 網域被 CORS 擋住。
function corsFor(_req: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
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

  // 本 App 為個人自用：不強制登入，任何裝置開啟即可使用 AI
  // （金鑰只留在伺服器端，前端拿不到；Gateway 已驗證專案 apikey）。
  if (!NVIDIA_API_KEY) return json(cors, { ok: false, error: "NVIDIA_API_KEY 未設定" }, 500);

  try {
    const { messages, max_tokens = 2500, temperature = 0.2, json: wantJson = false } = await req.json();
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

    let res = await callNvidia(!!wantJson);
    if (!res.ok && wantJson && res.status === 400) res = await callNvidia(false);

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
