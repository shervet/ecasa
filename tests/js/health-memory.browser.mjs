// Run with Node and Playwright installed, or set PLAYWRIGHT_PATH to its module.
// This harness serves only web assets and mocked read-only APIs: no devices.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ headless: true });
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: mobile, isMobile: mobile });
    const page = await context.newPage();
    const errors = [];
    const requests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let delayDay = false;
    let emptyHistory = false;
    const samples = [
      { ts: "2026-12-15T00:00:00", percent: 50, rss_mb: 100 },
      { ts: "2026-12-15T01:00:00", percent: 25, rss_mb: 128 },
      { ts: "2026-12-15T10:00:00", percent: 30, rss_mb: 140 },
    ];
    await page.route("http://ecasa.test/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith("/api/")) {
        requests.push(url.pathname + url.search);
        let payload = {};
        if (url.pathname === "/api/system/health") payload = { system: { memory: { total: 1024 ** 3, used: 256 * 1024 ** 2 } } };
        if (url.pathname === "/api/state") payload = { cpu: { ts: samples.map((s) => s.ts), load: [10, 20, 15], temp: [61, 62, 63] } };
        if (url.pathname === "/api/stats/memory") {
          if (delayDay && url.searchParams.get("days") === "1") await new Promise((r) => setTimeout(r, 200));
          payload = { days: Number(url.searchParams.get("days")), samples: emptyHistory ? [] : samples };
        }
        if (url.pathname === "/api/stats/memory-realtime") payload = { samples: [] };
        return route.fulfill({ json: payload });
      }
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/style.css"><div id="view"></div><script type="module">import health from '/js/pages/health.js'; window.healthPage = health; await health.mount(document.querySelector('#view'));</script>` });
      const path = resolve("web", "." + url.pathname);
      return route.fulfill({ body: await readFile(path), contentType: extname(path) === ".js" ? "text/javascript" : "text/css" });
    });
    await page.goto("http://ecasa.test/");
    const panel = page.locator("#healthContent [data-memory-panel]");
    await panel.locator("svg[data-chart-width]").waitFor();
    assert.ok(requests.includes("/api/stats/memory?days=7"));
    assert.match(await panel.innerText(), /Historique disponible/);
    async function select(scope, days) {
      const response = page.waitForResponse((res) => res.url().endsWith(`/api/stats/memory?days=${days}`));
      await scope.locator(`[data-memory-days="${days}"]`).click();
      await response;
      await scope.locator(`[data-memory-days="${days}"][aria-pressed="true"]`).waitFor();
    }
    await select(panel, 1);
    await select(panel, 30);
    await select(panel, 7);
    const svg = panel.locator("svg[data-chart-width]");
    assert.equal(await svg.locator('text[text-anchor="start"]').count(), 0, "No right Y-axis");
    assert.equal(await svg.locator("text").filter({ hasText: /^Mo$/ }).count(), 1, "One MB axis label");
    // Real SVG coordinate transformation, including mobile aspect-ratio scaling.
    await svg.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    // Recalculate after scrolling.
    async function tapSample() {
      const pt = await svg.evaluate((svg) => {
        const p = svg.createSVGPoint();
        p.x = Number(svg.dataset.chartLeft) + 0.12 * Number(svg.dataset.chartInnerw);
        p.y = Number(svg.dataset.chartHeight) / 2;
        const q = p.matrixTransform(svg.getScreenCTM()); return { x: q.x, y: q.y };
      });
      if (mobile) await page.touchscreen.tap(pt.x, pt.y); else await page.mouse.click(pt.x, pt.y);
    }
    await tapSample();
    const tip = page.locator('.chart-tooltip:visible');
    await tip.waitFor();
    assert.match(await tip.innerText(), /128[,.]0 Mo/); // nearest actual timestamp, not sample zero
    assert.match(await tip.innerText(), /768[,.]0 Mo/);
    assert.doesNotMatch(await tip.innerText(), /°C/);
    assert.equal(await page.locator(".modal-overlay").count(), 0);
    // Same sample toggles off, then outside click and scroll also dismiss.
    await tapSample();
    assert.equal(await tip.count(), 0);
    await tapSample();
    await page.locator(".page-title").click();
    assert.equal(await tip.count(), 0);
    await svg.scrollIntoViewIfNeeded();
    await tapSample();
    await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
    assert.equal(await tip.count(), 0);
    // Modal retains period controls and its own tooltip, cleaned up on close.
    await page.locator("[data-open-memory]").click();
    const modal = page.locator(".modal-overlay");
    await modal.waitFor();
    await select(modal, 30);
    await modal.locator("svg[data-chart-width]").dispatchEvent("pointerdown", { clientX: 100, clientY: 200, pointerType: "touch", button: 0 });
    assert.equal(await tip.count(), 1);
    await modal.locator("[data-modal-close]").click();
    assert.equal(await tip.count(), 0);
    assert.equal(await page.locator(".modal-overlay").count(), 0);
    // A slow day request must not overwrite a later month selection.
    delayDay = true;
    await panel.locator('[data-memory-days="1"]').click();
    await select(panel, 30);
    await page.waitForTimeout(300);
    assert.equal(await panel.locator('[data-memory-days="30"]').getAttribute("aria-pressed"), "true");
    // Empty histories still leave the controls usable.
    emptyHistory = true;
    await select(panel, 1);
    assert.match(await panel.innerText(), /indisponibles/);
    emptyHistory = false;
    await select(panel, 7);
    await page.evaluate(() => window.healthPage.unmount());
    assert.equal(await page.locator(".chart-tooltip").count(), 0);
    assert.deepEqual(errors, []);
    console.log(`Health memory browser checks passed (${mobile ? "touch" : "desktop"})`);
    await context.close();
  }
} finally { await browser.close(); }
