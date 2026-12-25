# ربط مشتريات Gumroad تلقائيًا — إعداد مرة واحدة

الكود جاهز: `functions/api/gumroad-ping.js` + عرض المشتريات في صفحة «حسابي» (`index.html`).
بعد نشر الملفين على Cloudflare Pages، خطوة واحدة في Gumroad:

1. افتح Gumroad ← **Settings** ← **Advanced**.
2. في خانة **Ping** حط الرابط:
   `https://afifi-folio.pages.dev/api/gumroad-ping`
3. احفظ، ودوس **Send test ping** لو متاحة للتأكد.

## تقوية اختيارية (مُستحسنة)
- في Cloudflare Pages ← afifi-folio ← Settings ← Environment variables:
  - `GUMROAD_SELLER_ID` = رقم البائع بتاعك (بيظهر في بيانات أي عملية شراء / إعدادات Gumroad).
  - `GUMROAD_PING_SECRET` = كلمة سر من اختيارك، وساعتها رابط الـPing يبقى
    `https://afifi-folio.pages.dev/api/gumroad-ping?key=الكلمة`
- من غيرهم الربط شغال برضه: الكود بيقبل بس منتجات المتجر المعروفة (Cute Bear / Kids Coloring Book)،
  والمشتريات بتتعرض في الحساب بس — التحميل نفسه يفضل من Gumroad، فمفيش وصول لملفات من غير شراء حقيقي.

## إزاي بيشتغل
- كل عملية شراء، Gumroad يبعت إشعار للرابط، فيتسجل الشراء مربوطًا ببصمة (hash) إيميل المشتري — الإيميل نفسه مش بيتخزن.
- العميل يسجل دخول في Afifi Folio بنفس إيميل الشراء، يلاقي مشترياته وكتبه في «حسابي» على طول.
- لو الشراء اترد (refund) بيتمسح من حسابه.
- منتج جديد على Gumroad؟ ضيف الـpermalink بتاعه في قائمة `PRODUCTS` في `functions/api/gumroad-ping.js` (kind: book أو program).
