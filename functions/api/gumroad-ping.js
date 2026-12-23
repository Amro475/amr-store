// Gumroad Ping -> Afifi Store purchases
// Gumroad sends a form-encoded POST on every sale (Settings > Advanced > Ping).
// Purchases are stored in the existing translation_cache key/value table:
//   target_lang = "store-promo" (the table's RLS only allows anon inserts
//   for store-promo/store-email; store-purchase is rejected with 401, which
//   surfaced as a 502 to Gumroad. The translated value is prefixed with
//   "purchase:" so the promo sender's JSON.parse skips these rows.)
//   source_hash = "purchase-<sha256(lowercase buyer email)>-<sale_id>"
//   translated  = JSON {product, permalink, kind, price, currency, date}
// The email itself is never stored, only its hash, so purchases cannot be
// enumerated; the account page hashes the signed-in email and queries by it.
// Note: this only drives the account-page display. It never grants file
// access (downloads stay on Gumroad), so a forged ping can at most add a
// fake row to the forger's own account view.

const SB = "https://agagxcizimsjktglualn.supabase.co";
const KEY = "sb_publishable_MON7r1Mlvfy8Ysl3uwKPrw_eT_wOjVf";

// Known Afifi Store products on Gumroad (permalink -> display info).
const PRODUCTS = {
  pzbnbr: { name: "Cute Bear", kind: "book" },
  bcimhe: { name: "Kids Coloring Book", kind: "book" },
  hkpjdc: { name: "قطة المدينة والفراشة", kind: "book" },
  brigu: { name: "The City Cat and the Butterfly", kind: "book" },
};

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sbHeaders(extra) {
  return Object.assign(
    { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
    extra || {},
  );
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "GET") return Response.json({ ok: true, service: "gumroad-ping" });
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

  // Optional shared secret: set GUMROAD_PING_SECRET in Cloudflare Pages and
  // append ?key=<secret> to the Ping URL in Gumroad.
  if (env && env.GUMROAD_PING_SECRET) {
    const key = new URL(request.url).searchParams.get("key") || "";
    if (key !== env.GUMROAD_PING_SECRET) return new Response("forbidden", { status: 403 });
  }

  let p = {};
  const ct = request.headers.get("content-type") || "";
  try {
    if (ct.includes("application/json")) p = await request.json();
    else p = Object.fromEntries((await request.formData()).entries());
  } catch {
    return new Response("bad body", { status: 400 });
  }

  // Verify seller when configured (GUMROAD_SELLER_ID env in Cloudflare Pages).
  if (env && env.GUMROAD_SELLER_ID && String(p.seller_id || "") !== env.GUMROAD_SELLER_ID) {
    return new Response("unknown seller", { status: 403 });
  }

  // Gumroad test pings only verify the endpoint; ack without storing.
  if (String(p.test) === "true") return Response.json({ ok: true, test: true });

  // permalink may be the short id or a full product URL depending on payload.
  const rawPermalink = String(p.short_product_id || p.permalink || p.product_permalink || "").trim();
  const permalink = rawPermalink.replace(/\/+$/, "").split("/").pop();
  const product = PRODUCTS[permalink];
  if (!product) return Response.json({ ok: true, ignored: "unknown product" });

  const email = String(p.email || "").trim().toLowerCase();
  const saleId = String(p.sale_id || "").trim();
  if (!email || !saleId) return new Response("missing email/sale_id", { status: 400 });

  const sourceHash = "purchase-" + (await sha256Hex(email)) + "-" + saleId;

  // Refunded sales remove the row again.
  if (String(p.refunded) === "true") {
    await fetch(
      SB + "/rest/v1/translation_cache?source_hash=eq." + encodeURIComponent(sourceHash) +
        "&target_lang=eq.store-promo",
      { method: "DELETE", headers: sbHeaders() },
    );
    return Response.json({ ok: true, refunded: true });
  }

  const record = {
    product: product.name,
    permalink,
    kind: product.kind,
    price: p.price != null ? Number(p.price) / 100 : null, // Gumroad sends cents
    currency: p.currency || "USD",
    date: p.sale_timestamp || new Date().toISOString(),
    test: String(p.test) === "true",
  };

  const r = await fetch(SB + "/rest/v1/translation_cache?on_conflict=source_hash,target_lang", {
    method: "POST",
    headers: sbHeaders({ Prefer: "resolution=merge-duplicates" }),
    body: JSON.stringify([
      { source_hash: sourceHash, target_lang: "store-promo", translated: "purchase:" + JSON.stringify(record) },
    ]),
  });
  if (!r.ok) return new Response("store failed: " + r.status, { status: 502 });
  return Response.json({ ok: true, stored: product.name });
}
