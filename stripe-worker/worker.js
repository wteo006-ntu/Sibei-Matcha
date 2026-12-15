// Sibei Matcha: Stripe payment helper (runs as a free Cloudflare Worker)
//
// Your menu page sends the cart here. This Worker looks up the REAL prices below
// (so nobody can change prices in their browser), asks Stripe to create a secure
// payment page, and sends the customer there.
//
// Set these in Cloudflare: Worker > Settings > Variables and Secrets
//   STRIPE_SECRET_KEY   type "Secret"  your Stripe secret key: sk_test_... (testing) or sk_live_... (real money)
//   SITE_URL            type "Text"    your menu's address, e.g. https://YOUR-USERNAME.github.io/drinks/
// Optional, for filling in the address from a Singapore postal code (free OneMap account):
//   ONEMAP_EMAIL        type "Text"    the email you registered with OneMap
//   ONEMAP_PASSWORD     type "Secret"  your OneMap password

// ============ KEEP THESE THE SAME AS THE DRINKS IN index.html ============
const CURRENCY = "sgd";
const PRICES = {               // drink name (exactly as in index.html) : price in CENTS
  "Test Drink":            50,  // $0.50, hidden test item (Stripe's minimum in SGD)
  "Classic Matcha Latte": 650,  // $6.50
  "Strawberry Matcha":    750,
  "Oat Matcha Latte":     700,
  "Matcha Cream Cloud":   780,
  "Yuzu Matcha Tonic":    750,
  "Usucha":               550,
  "Iced Hojicha Latte":   650,
};
// =========================================================================

export default {
  async fetch(request, env) {
    if (!env.STRIPE_SECRET_KEY || !env.SITE_URL) {
      return new Response("Worker is missing STRIPE_SECRET_KEY or SITE_URL.", { status: 500 });
    }
    const site = new URL(env.SITE_URL);
    const cors = {
      "Access-Control-Allow-Origin": site.origin,   // only your menu page may use this Worker
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
    };
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    try {
      if (request.method === "POST" && url.pathname === "/checkout") {
        return json(await createCheckout(await request.json(), env, site));
      }
      if (request.method === "GET" && url.pathname === "/postal") {
        return json(await postalLookup(url.searchParams.get("code"), env));
      }
      if (request.method === "GET" && url.pathname === "/session") {
        return json(await getSession(url.searchParams.get("id"), env));
      }
      return json({ error: "Not found" }, 404);
    } catch (err) {
      return json({ error: err.publicMessage || "Payment service error. Please try again." }, err.status || 500);
    }
  },
};

function fail(message, status = 400) {
  const e = new Error(message);
  e.publicMessage = message;
  e.status = status;
  return e;
}

// Text from the customer: strip control characters and limit the length
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

// The success/cancel links must contain {CHECKOUT_SESSION_ID} literally, so build them by hand
function siteLink(site, param) {
  const base = site.href.split("#")[0];
  return base + (base.includes("?") ? "&" : "?") + param;
}

async function createCheckout(body, env, site) {
  const items = Array.isArray(body && body.items) ? body.items : [];
  if (items.length === 0) throw fail("Your cart is empty.");
  if (items.length > 30) throw fail("Too many items in one order.");

  const p = new URLSearchParams();
  p.set("mode", "payment");

  items.forEach((item, i) => {
    const name = String(item && item.name || "");
    const qty = Number(item && item.qty);
    if (!Object.prototype.hasOwnProperty.call(PRICES, name)) {
      throw fail(`"${clean(name, 60)}" isn't available for online payment right now. Please refresh the menu.`);
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw fail("Please check the drink quantities.");
    p.set(`line_items[${i}][price_data][currency]`, CURRENCY);
    // e.g. "Classic Matcha Latte · 50% sweet" or "Classic Matcha Latte · 1× 50%, 1× 0% sweet"
    const sw = String(item.sweetness || "");
    const sweet = /^[0-9a-z%× ,]{1,80}$/.test(sw) && /\d%/.test(sw) ? ` · ${sw} sweet` : "";
    p.set(`line_items[${i}][price_data][product_data][name]`, name + sweet);
    p.set(`line_items[${i}][price_data][unit_amount]`, String(PRICES[name]));
    p.set(`line_items[${i}][quantity]`, String(qty));
  });

  const ref = clean(body.ref, 20).replace(/[^A-Za-z0-9-]/g, "") || "WEB-" + Date.now().toString(36).toUpperCase();
  const name = clean(body.name, 100);
  const phone = clean(body.phone, 30).replace(/[^0-9+ ()-]/g, "");

  p.set("success_url", siteLink(site, "paid={CHECKOUT_SESSION_ID}"));
  p.set("cancel_url", siteLink(site, "cancelled=1"));
  p.set("client_reference_id", ref);
  // Shows in the payments list in your Stripe dashboard, e.g. "Order SM-4K2Q - Alex - 9123 4567"
  p.set("payment_intent_data[description]", [`Order ${ref}`, name, phone].filter(Boolean).join(" - "));

  // Order details, visible on the payment in your Stripe dashboard
  const meta = {
    ref,
    name,
    mobile: phone,
    sweetness: clean(body.sweetness, 450),
    pickup_or_delivery: clean(body.time, 100),
    address: clean(body.address, 300),
    notes: clean(body.notes, 450),
  };
  for (const [k, v] of Object.entries(meta)) {
    if (v) { p.set(`metadata[${k}]`, v); p.set(`payment_intent_data[metadata][${k}]`, v); }
  }

  const session = await stripe("POST", "/v1/checkout/sessions", env, p);
  return { url: session.url };
}

async function getSession(id, env) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(id || "")) throw fail("Invalid payment reference.");
  const s = await stripe("GET", `/v1/checkout/sessions/${id}`, env);
  return {
    paid: s.payment_status === "paid",
    status: s.payment_status,
    ref: s.client_reference_id,
    total: s.amount_total,        // in cents
    currency: s.currency,
  };
}

// ---------- Singapore postal code -> street address (OneMap, by the Singapore Land Authority) ----------
let oneMapToken = null, oneMapExpiry = 0;

async function oneMapLogin(env) {
  if (oneMapToken && Date.now() < oneMapExpiry - 3600e3) return oneMapToken;
  const res = await fetch("https://www.onemap.gov.sg/api/auth/post/getToken", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: env.ONEMAP_EMAIL, password: env.ONEMAP_PASSWORD }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    console.log("OneMap login failed:", res.status, data.error || data.message);
    throw fail("Address lookup is unavailable right now. Please type your address.", 503);
  }
  oneMapToken = data.access_token;
  oneMapExpiry = Number(data.expiry_timestamp) * 1000 || Date.now() + 48 * 3600e3;
  return oneMapToken;
}

async function postalLookup(code, env) {
  if (!/^\d{6}$/.test(code || "")) throw fail("Singapore postal codes have 6 digits.");
  if (!env.ONEMAP_EMAIL || !env.ONEMAP_PASSWORD) throw fail("Address lookup isn't set up. Please type your address.", 501);
  const url = `https://www.onemap.gov.sg/api/common/elastic/search?searchVal=${code}&returnGeom=N&getAddrDetails=Y&pageNum=1`;
  let token = await oneMapLogin(env);
  let res = await fetch(url, { headers: { Authorization: token } });
  if (res.status === 401) res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
  if (res.status === 401) {                       // token no longer valid: log in again once
    oneMapToken = null;
    token = await oneMapLogin(env);
    res = await fetch(url, { headers: { Authorization: token } });
  }
  const data = await res.json().catch(() => ({}));
  const hit = (data.results || []).find(r => r.POSTAL === code);
  if (!hit) throw fail("Postal code not found.", 404);
  const nil = v => !v || v === "NIL";
  const title = s => s.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase());
  const street = [nil(hit.BLK_NO) ? "" : hit.BLK_NO, hit.ROAD_NAME].filter(Boolean).join(" ");
  const address = [street, nil(hit.BUILDING) ? "" : hit.BUILDING].filter(Boolean).join(", ");
  return { address: title(address), postal: code };
}

async function stripe(method, path, env, params) {
  const res = await fetch("https://api.stripe.com" + path, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: params ? params.toString() : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.log("Stripe error:", res.status, data.error && data.error.message);
    throw fail("The payment service couldn't start the payment. Please try again.", 502);
  }
  return data;
}
