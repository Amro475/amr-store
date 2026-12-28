// Old domain -> new domain redirect (approved by Amr 2026-12-24).
// Both Cloudflare Pages projects deploy from the same repo, so this only
// redirects when the request arrives on the old afifi-store.pages.dev host.
// API paths stay working on the old host (Gumroad ping / promo), and
// /.well-known/ stays for the store APK's asset links verification.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (
    url.hostname === "afifi-store.pages.dev" &&
    !url.pathname.startsWith("/api/") &&
    !url.pathname.startsWith("/.well-known/") &&
    url.pathname !== "/inbox.html" &&
    url.pathname !== "/inbox" &&
    url.pathname !== "/links-admin.html" &&
    url.pathname !== "/links-admin"
  ) {
    url.hostname = "afifi-folio.pages.dev";
    return Response.redirect(url.toString(), 301);
  }
  return context.next();
}
