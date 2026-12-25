// إشعارات الأخبار العاجلة (Web Push) بدون مكتبات خارجية:
// - مفاتيح VAPID تُشتق حتمياً من سر الخادم الموجود أصلاً (لا مفاتيح جديدة تُحفظ)
// - الاشتراكات تُخزن في جدول translation_cache كقيم مفتاح/قيمة (service_role فقط)
// - تشفير الحمولة وفق RFC 8291 (aes128gcm) وتوقيع VAPID وفق RFC 8292



let SECRET="";

// ---------- أدوات ترميز ----------
function b64url(bytes) {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const raw = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const enc = new TextEncoder();

// ---------- منحنى P-256 (لاشتقاق المفتاح العام من الخاص) ----------
const P = (1n << 256n) - (1n << 224n) + (1n << 192n) + (1n << 96n) - 1n;
const A = P - 3n;
const N =
  0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const GX =
  0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
const GY =
  0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;

function mod(a, m = P) {
  const r = a % m;
  return r < 0n ? r + m : r;
}
function modInv(a, m = P) {
  let [oldR, r] = [mod(a, m), m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  return mod(oldS, m);
}
function pointAdd(p, q) {
  if (!p) return q;
  if (!q) return p;
  let lambda;
  if (p.x === q.x) {
    if (mod(p.y + q.y) === 0n) return null;
    lambda = mod((3n * p.x * p.x + A) * modInv(2n * p.y));
  } else {
    lambda = mod((q.y - p.y) * modInv(q.x - p.x));
  }
  const x = mod(lambda * lambda - p.x - q.x);
  const y = mod(lambda * (p.x - x) - p.y);
  return { x, y };
}
function pointMul(k, p) {
  let result = null;
  let addend = p;
  while (k > 0n) {
    if (k & 1n) result = pointAdd(result, addend);
    addend = pointAdd(addend, addend);
    k >>= 1n;
  }
  return result;
}
function bigintToBytes(v, len = 32) {
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

// ---------- مفاتيح VAPID ----------
let cachedKeys=null;

async function vapidKeys() {
  if (cachedKeys) return cachedKeys;
  const secret =
    SECRET;
  if (!secret) throw new Error("push secret missing");
  const base = await crypto.subtle.importKey("raw",enc.encode(secret),"HKDF",false,["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode("b-inline-push"),
      info: enc.encode("vapid-keypair-v1"),
    },
    base,
    256,
  );
  const d = (BigInt("0x" + Array.from(new Uint8Array(bits), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("")) % (N - 1n)) + 1n;
  const pub = pointMul(d, { x: GX, y: GY });
  const publicBytes = new Uint8Array(65);
  publicBytes[0] = 4;
  publicBytes.set(bigintToBytes(pub.x), 1);
  publicBytes.set(bigintToBytes(pub.y), 33);
  cachedKeys = {
    publicKey: b64url(publicBytes),
    privateJwk: {
      kty: "EC",
      crv: "P-256",
      x: b64url(bigintToBytes(pub.x)),
      y: b64url(bigintToBytes(pub.y)),
      d: b64url(bigintToBytes(d)),
    },
  };
  return cachedKeys;
}

async function vapidPublicKey() {
  return (await vapidKeys()).publicKey;
}

async function vapidAuth(audience) {
  const { publicKey, privateJwk } = await vapidKeys();
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64url(
    enc.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: "mailto:support@b-inline.news",
      }),
    ),
  );
  const key = await crypto.subtle.importKey("jwk",privateJwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    enc.encode(`${header}.${payload}`),
  );
  return `vapid t=${header}.${payload}.${b64url(new Uint8Array(sig))}, k=${publicKey}`;
}

// ---------- تشفير الحمولة RFC 8291 ----------
async function hkdf(
  salt,
  ikm,
  info,
  length,
) {
  const base = await crypto.subtle.importKey("raw",ikm,"HKDF",false,["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt, info: info },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

async function encryptPayload(
  sub,
  plaintext,
) {
  const uaPublic = b64urlDecode(sub.keys.p256dh);
  const authSecret = b64urlDecode(sub.keys.auth);

  const ephemeral = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const asPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", ephemeral.publicKey),
  );
  const uaKey = await crypto.subtle.importKey("raw",uaPublic,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaKey },
      ephemeral.privateKey,
      256,
    ),
  );

  const keyInfo = new Uint8Array([
    ...enc.encode("WebPush: info\0"),
    ...uaPublic,
    ...asPublic,
  ]);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);
  const padded = new Uint8Array(plaintext.length + 1);
  padded.set(plaintext);
  padded[plaintext.length] = 2; // delimiter للسجل الأخير
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      aesKey,
      padded,
    ),
  );

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);

  const body = new Uint8Array(header.length + cipher.length);
  body.set(header);
  body.set(cipher, header.length);
  return body;
}


async function sendPush(sub,payload){try{const auth=await vapidAuth(new URL(sub.endpoint).origin);const body=await encryptPayload(sub,enc.encode(JSON.stringify(payload)));const r=await fetch(sub.endpoint,{method:"POST",headers:{Authorization:auth,"Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream",TTL:"86400",Urgency:"high"},body});return r.ok?r.status:r.status+":"+(await r.text()).slice(0,200)}catch(e){return String(e&&e.message||e)}}
const SB="https://agagxcizimsjktglualn.supabase.co",KEY="sb_publishable_MON7r1Mlvfy8Ysl3uwKPrw_eT_wOjVf";
export async function onRequest(context){SECRET=context.env.PROMO_SECRET||"store-promo-secret-v1";const url=new URL(context.request.url);
 if(context.request.method==="GET")return Response.json({publicKey:await vapidPublicKey()});
 const token=(context.request.headers.get("authorization")||"").replace("Bearer ","");
 const u=await fetch(SB+"/auth/v1/user",{headers:{apikey:KEY,Authorization:"Bearer "+token}}).then(r=>r.json()).catch(()=>({}));
 if(u.email!=="amrahmed475@gmail.com")return Response.json({error:"manager only"},{status:403});
 const d=await context.request.json();
 const rows=await fetch(SB+"/rest/v1/translation_cache?select=translated&target_lang=eq.store-promo",{headers:{apikey:KEY,Authorization:"Bearer "+KEY}}).then(r=>r.json());
 const subs=(Array.isArray(rows)?rows:[]).map(r=>{try{return JSON.parse(r.translated)}catch{return null}}).filter(Boolean);
 const results=await Promise.all(subs.map(s=>sendPush(s,{title:d.title,body:d.body,url:d.url||"https://afifi-folio.pages.dev/"})));
 const erows=await fetch(SB+"/rest/v1/translation_cache?select=translated&target_lang=eq.store-email",{headers:{apikey:KEY,Authorization:"Bearer "+KEY}}).then(r=>r.json()).catch(()=>[]);const emails=(Array.isArray(erows)?erows:[]).map(r=>r.translated).filter(Boolean);let emailSent=0;if(context.env.MAILJET_API_KEY&&context.env.MAILJET_SECRET_KEY&&emails.length){const br=await fetch("https://api.mailjet.com/v3.1/send",{method:"POST",headers:{Authorization:"Basic "+btoa(context.env.MAILJET_API_KEY+":"+context.env.MAILJET_SECRET_KEY),"Content-Type":"application/json"},body:JSON.stringify({Messages:[{From:{Email:"amrahmed475@gmail.com",Name:"Afifi Folio"},To:emails.map(Email=>({Email})),Subject:d.title,HTMLPart:`<div dir="rtl" style="font-family:sans-serif"><h2>${d.title}</h2><p>${d.body}</p><p><a href="${d.url||"https://afifi-folio.pages.dev/"}">افتح العرض</a></p></div><hr><p style="color:#666;font-size:12px">Afifi Folio — Alexandria, Egypt<br>وصلتك الرسالة لأنك اشتركت في عروض Afifi Folio. لإلغاء الاشتراك رد على الإيميل بكلمة إلغاء.</p></div>`}]})});if(br.ok)emailSent=emails.length;}return Response.json({sent:results.filter(x=>x>=200&&x<300).length,total:subs.length,emailSent,emailTotal:emails.length});}
