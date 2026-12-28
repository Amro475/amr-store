// حفظ مباشر لصفحة الروابط: القراءة عامة، والكتابة لحساب المدير فقط.
// التخزين في KV binding باسم LINKS_KV (نفس الـ namespace مربوط في مشروعي
// afifi-folio و afifi-store على Cloudflare Pages) تحت مفتاح links-data.
const SB = "https://agagxcizimsjktglualn.supabase.co";
const KEY = "sb_publishable_MON7r1Mlvfy8Ysl3uwKPrw_eT_wOjVf";
const MANAGER = "amrahmed475@gmail.com";
const MAX_BYTES = 5000000; // ~1.5MB (الصورة مضغوطة في المتصفح)
const FIELDS = ["name", "handle", "bio", "bioAr", "place", "status", "song", "photoData"];

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function cleanString(v, max) {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function validate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const out = {};
  for (const f of FIELDS) {
    out[f] = cleanString(input[f], f === "photoData" ? MAX_BYTES : 300);
  }
  if (out.photoData && !out.photoData.startsWith("data:image/") && !out.photoData.startsWith("https://") && out.photoData.includes(" ")) {
    return null;
  }
  if (!Array.isArray(input.links) || input.links.length > 40) return null;
  out.links = [];
  for (const l of input.links) {
    if (!Array.isArray(l) || l.length < 4) return null;
    const [title, sub, url, icon] = l.map((x) => cleanString(x, 500));
    if (url && !/^https:\/\//.test(url)) return null;
    out.links.push([title, sub, url, icon.replace(/[^a-z0-9_-]/gi, "")]);
  }
  return out;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.LINKS_KV) {
    return json(
      { error: "kv_not_bound", message: "تخزين الروابط (LINKS_KV) غير مربوط في Cloudflare بعد." },
      501,
    );
  }
  if (request.method === "GET") {
    const raw = await env.LINKS_KV.get("links-data");
    if (!raw) return json({ data: null });
    try {
      return json({ data: JSON.parse(raw) });
    } catch {
      return json({ data: null });
    }
  }
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized", message: "سجّل الدخول الأول." }, 401);
  const user = await fetch(SB + "/auth/v1/user", {
    headers: { apikey: KEY, Authorization: "Bearer " + token },
  })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  if (user.email !== MANAGER) {
    return json({ error: "manager_only", message: "الحفظ لحساب المدير فقط." }, 403);
  }
  const text = await request.text();
  if (text.length > MAX_BYTES) {
    return json({ error: "too_large", message: "البيانات كبيرة جدًا، صغّر الصورة." }, 413);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const data = validate(parsed);
  if (!data) return json({ error: "invalid_data", message: "فيه بيانات غير صالحة." }, 400);
  await env.LINKS_KV.put("links-data", JSON.stringify(data));
  return json({ ok: true });
}
