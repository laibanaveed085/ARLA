import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { menu } from "../menu-data.js";
import {
  calculateTotals,
  getDeliveryZone,
  getPublicOrderConfig,
  parseDeliveryFee,
  parseDeliveryZones,
} from "../lib/order-utils.js";

test("calculates item subtotal, tax, delivery, and total in integer cents", () => {
  const result = calculateTotals([
    { priceCents: 1199, quantity: 2 },
    { priceCents: 299, quantity: 1 },
  ], 6.5, 250, true);

  assert.deepEqual(result, {
    subtotalCents: 2697,
    deliveryFeeCents: 250,
    taxCents: 192,
    totalCents: 3139,
  });
});

test("taxes the food subtotal only when delivery is configured as nontaxable", () => {
  const result = calculateTotals([{ priceCents: 1000, quantity: 1 }], 5, 400, false);
  assert.deepEqual(result, {
    subtotalCents: 1000,
    deliveryFeeCents: 400,
    taxCents: 50,
    totalCents: 1450,
  });
});

test("matches a delivery zone by both configured city and ZIP", () => {
  const zones = [{
    city: "Rockville",
    zipCodes: ["20850"],
    feeCents: 0,
    minimumCents: 0,
  }];

  assert.equal(getDeliveryZone(zones, "Rockville", "20850"), zones[0]);
  assert.equal(getDeliveryZone(zones, "Rockville", "20851"), null);
  assert.equal(getDeliveryZone(zones, "Germantown", "20850"), null);
});

test("rejects delivery zones with unverified cities, ZIPs, or invalid fees", () => {
  assert.throws(() => parseDeliveryZones('[{"city":"Somewhere","zipCodes":["12345"],"feeCents":0,"minimumCents":0}]'));
  assert.throws(() => parseDeliveryZones('[{"city":"Rockville","zipCodes":["1234"],"feeCents":0,"minimumCents":0}]'));
  assert.throws(() => parseDeliveryZones('[{"city":"Rockville","zipCodes":["20850"],"feeCents":-1,"minimumCents":0}]'));
  assert.throws(() => parseDeliveryZones('[{"city":"Rockville","zipCodes":["20850"],"feeCents":0,"minimumCents":0},{"city":"Rockville","zipCodes":["20850"],"feeCents":100,"minimumCents":0}]'));
});

test("uses the requested $2.99 delivery fee by default and supports zone overrides", () => {
  assert.equal(parseDeliveryFee(undefined), 299);
  assert.equal(parseDeliveryFee("299"), 299);
  assert.throws(() => parseDeliveryFee("-1"));
  assert.throws(() => parseDeliveryFee("2.99"));

  const config = getPublicOrderConfig({
    ARLA_DELIVERY_ZONES: '[{"city":"Gaithersburg","zipCodes":["20878"],"minimumCents":0}]',
  });
  assert.equal(config.deliveryFeeCents, 299);
  assert.equal(config.deliveryZones[0].feeCents, 299);
});

test("does not enable checkout until backend, staff, and tax configuration exist", () => {
  const incomplete = getPublicOrderConfig({});
  assert.equal(incomplete.orderingEnabled, false);
  assert.ok(incomplete.configurationIssues.includes("secure order database"));
  assert.ok(incomplete.configurationIssues.includes("sales tax settings"));

  const complete = getPublicOrderConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "public-test-key",
    SUPABASE_SERVICE_ROLE_KEY: "server-only-test-key",
    ARLA_STAFF_EMAILS: "staff@example.test",
    ARLA_TAX_RATE: "0",
    ARLA_TAX_DELIVERY: "false",
    ARLA_DELIVERY_ZONES: "[]",
    STRIPE_SECRET_KEY: "sk_test_example",
    STRIPE_WEBHOOK_SECRET: "whsec_example",
    PUBLIC_SITE_URL: "https://www.thearla.com",
  });
  assert.equal(complete.orderingEnabled, true);
  assert.equal(complete.stripePaymentsEnabled, true);
  assert.equal(complete.taxRatePercent, 0);

  const invalidRedirectUrl = getPublicOrderConfig({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "public-test-key",
    SUPABASE_SERVICE_ROLE_KEY: "server-only-test-key",
    ARLA_STAFF_EMAILS: "staff@example.test",
    ARLA_TAX_RATE: "0",
    ARLA_TAX_DELIVERY: "false",
    ARLA_DELIVERY_ZONES: "[]",
    STRIPE_SECRET_KEY: "sk_test_example",
    STRIPE_WEBHOOK_SECRET: "whsec_example",
    PUBLIC_SITE_URL: "https://www.thearla.com/redirect?next=example",
  });
  assert.equal(invalidRedirectUrl.stripePaymentsEnabled, false);
  assert.ok(invalidRedirectUrl.paymentConfigurationIssues.includes("HTTPS public site URL"));
});

test("the homepage hides the menu and routes Order Now to the ordering page", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  const visibleText = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

  assert.match(html, /<title>ARLA Café \| Pakistani Hospitality in Gaithersburg<\/title>/);
  assert.match(html, /href="menu\.html">Order Now/);
  assert.match(html, /GOOD FOOD ♥ WARM HEARTS\./);
  assert.match(html, /href="#about">About Us/);
  assert.match(html, /href="#contact">Contact/);
  assert.doesNotMatch(html, /featured-card|featured-grid|gallery-grid|gallery-item|id="gallery"/);
  assert.doesNotMatch(html, /assets\/menu\//);
  assert.doesNotMatch(visibleText, /\$\d+\.\d{2}/);
  for (const item of menu) {
    assert.ok(!visibleText.toLowerCase().includes(item.name.toLowerCase()), `homepage does not show ${item.name}`);
    assert.ok(!visibleText.toLowerCase().includes(item.description.toLowerCase()), `homepage does not show the ${item.name} description`);
  }
  assert.match(styles, /url\("assets\/arla-restaurant-interior\.jpg"\)/);
  assert.ok((await readFile(new URL("../assets/arla-restaurant-interior.jpg", import.meta.url))).byteLength > 100_000);
  assert.doesNotMatch(html, /data-order-item=|id="checkout-form"|id="cart-list"/);
});

test("the ordering menu uses ARLA-provided photos only and leaves unmatched dishes photo-free", async () => {
  const html = await readFile(new URL("../menu.html", import.meta.url), "utf8");
  const home = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../menu.js", import.meta.url), "utf8");
  const credits = await readFile(new URL("../menu-photo-credits.html", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  const imagePages = await Promise.all(
    ["index.html", "menu.html", "review.html", "checkout.html", "order-confirmation.html"]
      .map((file) => readFile(new URL(`../${file}`, import.meta.url), "utf8")),
  );
  assert.match(html, /id="featured-menu-grid"/);
  assert.match(html, /id="full-menu-grid"/);
  assert.match(html, /id="category-nav"/);
  assert.match(html, /img-src 'self' data:/);
  assert.match(html, /<meta name="robots" content="index,follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.thearla\.com\/menu\.html">/);
  assert.match(html, /<title>ARLA Café — Menu &amp; Ordering<\/title>/);
  assert.match(html, /name="description" content="Explore the ARLA Café menu in Gaithersburg, Maryland/);
  assert.match(home, /<title>ARLA Café \| Pakistani Hospitality in Gaithersburg<\/title>/);
  assert.match(home, /<link rel="canonical" href="https:\/\/www\.thearla\.com\/">/);
  assert.doesNotMatch(html, /class="ordering-hero"|Welcome to ARLA|Good food,/);
  assert.doesNotMatch(html, /name="fulfillment"/);
  assert.match(script, /import \{ menu \} from "\.\/menu-data\.js"/);
  assert.match(script, /item\.description/);
  assert.match(script, /item\.image/);
  assert.match(script, /data-product-controls/);
  assert.equal(menu.length, 27);
  assert.ok(menu.every((item) => item.category && item.description));
  const providedPhotoIds = [
    "chicken-biryani", "chicken-pulao", "beef-pulao", "beef-biryani",
    "chicken-karahi", "achar-gosht", "nihari", "aloo-gosht",
    "bhindi-masala", "daal", "chicken-burger", "chicken-pasta",
    "pasta", "chicken-kebab", "beef-kebab", "shami-kebab",
    "roti", "fruit-chaat",
  ];
  const withoutProvidedPhotos = [
    "saag-paneer", "aloo-chicken", "spaghetti", "lasagna",
    "veggie-pasta", "chana", "paratha", "chai", "arla-royal-ember-beef-ribs",
  ];
  assert.deepEqual(
    menu.filter(({ image }) => image).map(({ id }) => id).sort(),
    providedPhotoIds.sort(),
  );
  assert.deepEqual(
    menu.filter(({ image }) => !image).map(({ id }) => id).sort(),
    withoutProvidedPhotos.sort(),
  );
  assert.equal(new Set(menu.filter(({ image }) => image).map(({ image }) => image)).size, providedPhotoIds.length);
  const kebabItems = menu.filter(({ id }) =>
    ["chicken-kebab", "beef-kebab", "shami-kebab"].includes(id));
  assert.equal(kebabItems.length, 3);
  assert.equal(kebabItems.find(({ id }) => id === "chicken-kebab").priceCents, 799);
  assert.ok(kebabItems.filter(({ id }) => id !== "chicken-kebab")
    .every(({ priceCents }) => priceCents === 799));
  assert.equal(menu.find(({ id }) => id === "fruit-chaat").name, "Fruit Salad");
  for (const item of menu.filter(({ image }) => image)) {
    assert.equal(item.image, `/assets/menu/${item.id}.jpg`);
    const image = await readFile(new URL(`../assets/menu/${item.id}.jpg`, import.meta.url));
    assert.ok(image.byteLength > 2000, `${item.name} photo is present`);
  }
  assert.deepEqual(
    (await readdir(new URL("../assets/menu/", import.meta.url))).filter((file) => file.endsWith(".jpg")).sort(),
    menu.filter(({ image }) => image).map(({ id }) => `${id}.jpg`).sort(),
  );
  assert.equal([...credits.matchAll(/<li><strong>/g)].length, providedPhotoIds.length);
  for (const item of menu.filter(({ image }) => image)) {
    const name = item.name.replace(/ \([^)]*\)$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(credits, new RegExp(`<strong>${name}</strong> — Photo provided by ARLA\\.`));
  }
  assert.match(script, /if \(item\.image\)/);
  assert.doesNotMatch(script, /Illustrative photo/);
  assert.doesNotMatch(styles, /images\.unsplash\.com/);
  assert.doesNotMatch(credits, /wikimedia|unsplash|commons/i);
  assert.ok(imagePages.every((page) => !/images\.unsplash\.com|wikimedia/i.test(page)));
  assert.match(html, /Items without a supplied photo are shown without one/);
  assert.match(html, /href="menu-photo-credits\.html"/);
});

test("applies the requested prices and portions while preserving a $20 signature exception", () => {
  const prices = new Map(menu.map(({ id, priceCents }) => [id, priceCents]));
  const expectedPrices = {
    "chicken-biryani": 1800,
    "beef-pulao": 1800,
    "chicken-karahi": 1800,
    nihari: 1800,
    "saag-paneer": 1800,
    "aloo-gosht": 1800,
    "chicken-burger": 799,
    "chicken-pasta": 1299,
    "veggie-pasta": 1199,
    "chicken-kebab": 799,
    "beef-kebab": 799,
    chana: 1700,
    roti: 200,
    paratha: 349,
    chai: 299,
    "fruit-chaat": 499,
    "arla-royal-ember-beef-ribs": 2000,
  };
  for (const [id, priceCents] of Object.entries(expectedPrices)) {
    assert.equal(prices.get(id), priceCents, id);
  }
  assert.equal(new Set(menu.map(({ id }) => id)).size, menu.length);
  assert.ok(menu.every(({ portion }) => typeof portion === "string" && portion.length > 0));
  assert.ok(menu.filter(({ id }) => id !== "arla-royal-ember-beef-ribs")
    .every(({ priceCents }) => priceCents <= 1800));
  assert.ok(menu.every(({ portion }) => !portion.includes("1/2 tray")));
  const ribs = menu.find(({ id }) => id === "arla-royal-ember-beef-ribs");
  assert.equal(ribs.category, "ARLA Signature Special");
  assert.equal(ribs.name, "ARLA Royal Ember Beef Ribs");
  assert.equal(ribs.description, "Slow-braised beef ribs with a Pakistani spice rub, roasted garlic, caramelized onion gravy, and saffron mashed potatoes.");
  assert.equal(ribs.signature, true);
  assert.equal(ribs.image, null);
});

test("the sitemap and robots file make the public menu discoverable to search crawlers", async () => {
  const sitemap = await readFile(new URL("../sitemap.xml", import.meta.url), "utf8");
  const robots = await readFile(new URL("../robots.txt", import.meta.url), "utf8");

  assert.match(sitemap, /<loc>https:\/\/www\.thearla\.com\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/www\.thearla\.com\/menu\.html<\/loc>/);
  assert.match(robots, /^User-agent: \*\nAllow: \/\n/m);
  assert.match(robots, /Sitemap: https:\/\/www\.thearla\.com\/sitemap\.xml/);
});

test("the cart persists across menu, review, and checkout routes", async () => {
  const store = await readFile(new URL("../cart-store.js", import.meta.url), "utf8");
  const menuPage = await readFile(new URL("../menu.html", import.meta.url), "utf8");
  const reviewPage = await readFile(new URL("../review.html", import.meta.url), "utf8");
  const checkoutPage = await readFile(new URL("../checkout.html", import.meta.url), "utf8");
  const reviewScript = await readFile(new URL("../review.js", import.meta.url), "utf8");
  const checkoutScript = await readFile(new URL("../checkout.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");

  assert.match(menuPage, /class="button button-outline menu-home-link" href="index\.html">← Back to Home/);
  assert.doesNotMatch(menuPage, /class="button nav-cta" data-review-order/);
  assert.ok(menuPage.indexOf("</main>") < menuPage.indexOf('id="basket-bar"'));
  assert.match(styles, /\.basket-bar\s*\{\s*position:\s*fixed/);
  assert.match(store, /export function clearCheckoutRequestId\(\)/);
  assert.match(store, /localStorage\.getItem\(CART_KEY\)/);
  assert.match(store, /localStorage\.setItem\(CART_KEY/);
  assert.match(store, /loadFulfillment/);
  assert.match(store, /loadOrderAddress/);
  assert.match(store, /saveOrderAddress/);
  assert.match(menuPage, /data-review-order/);
  assert.match(reviewPage, /id="review-items"/);
  assert.match(reviewPage, /id="checkout-link"/);
  assert.match(reviewPage, /name="fulfillment"/);
  assert.match(reviewPage, /id="review-address-fields"/);
  assert.match(reviewScript, /getDeliveryZone/);
  assert.match(reviewScript, /calculateTotals/);
  assert.match(reviewScript, /remove-item/);
  assert.match(reviewScript, /function persistCartChange[\s\S]*?clearCheckoutRequestId\(\)/);
  assert.match(checkoutPage, /id="checkout-form"/);
  assert.doesNotMatch(checkoutPage, /name="fulfillment"/);
  assert.match(checkoutPage, /id="checkout-fulfillment-details"/);
  assert.match(checkoutPage, /id="place-order-button"/);
  assert.match(checkoutScript, /Continue to secure payment/);
  assert.match(checkoutScript, /fetch\("\/api\/checkout-session"/);
  assert.match(checkoutScript, /loadOrderAddress/);
  assert.match(checkoutScript, /\/details changed\|failed\|expired\|no longer available\/i/);
  assert.match(checkoutScript, /fulfillment:\s*fulfillment\(\)/);
  assert.match(checkoutScript, /street:\s*orderAddress\.street/);
  assert.match(checkoutScript, /city:\s*orderAddress\.city/);
  assert.match(checkoutScript, /zipCode:\s*orderAddress\.zipCode/);
  const confirmationPage = await readFile(new URL("../order-confirmation.html", import.meta.url), "utf8");
  const confirmationScript = await readFile(new URL("../order-confirmation.js", import.meta.url), "utf8");
  const staffScript = await readFile(new URL("../staff.js", import.meta.url), "utf8");
  const staffApi = await readFile(new URL("../api/staff/orders.js", import.meta.url), "utf8");
  assert.match(confirmationScript, /api\/checkout-status/);
  assert.match(confirmationScript, /paymentStatus === "paid"/);
  assert.match(staffApi, /payment_status=in\.\(manual,paid\)/);
  assert.match(staffScript, /Paid · Stripe/);
  assert.match(confirmationPage, /Checking your payment/);
});
