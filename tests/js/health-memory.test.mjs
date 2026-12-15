import assert from "node:assert/strict";
import { test } from "node:test";
import healthPage from "../../web/js/pages/health.js";
import { lineChart } from "../../web/js/charts.js";

// Exercise the real page loader and renderer, not a second implementation of
// its data mapping. CPU temperature is deliberately different from memory.
async function renderMemory(history, realtime = { samples: [] }) {
  const requests = [];
  const payloads = {
    "/api/system/health": { system: { memory: { total: 1024 ** 3, used: 256 * 1024 ** 2 } } },
    "/api/state": { cpu: { ts: ["2026-12-15T10:00:00"], temp: [67], load: [12] } },
    "/api/tailscale/status": null,
    "/api/stats/memory?days=7": history,
    "/api/stats/memory-realtime": realtime,
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (path) => {
    requests.push(path);
    assert.ok(Object.hasOwn(payloads, path), `Unexpected data source: ${path}`);
    return { ok: true, text: async () => JSON.stringify(payloads[path]) };
  };
  const host = { innerHTML: "", querySelector: () => null };
  const view = { innerHTML: "", querySelector: (selector) => selector === "#healthContent" ? host : null };
  try {
    await healthPage.mount(view);
    const memoryCard = host.innerHTML.split('data-open-memory')[1]?.split('<div class="card mt-2"')[0];
    assert.ok(memoryCard, host.innerHTML);
    return { html: memoryCard, requests };
  } finally {
    healthPage.unmount();
    globalThis.fetch = originalFetch;
  }
}

test("Santé uses persisted RSS and available machine RAM, not temperature", async () => {
  const { html, requests } = await renderMemory({ samples: [
    { ts: "2026-12-15T10:00:00", percent: 50, rss_mb: 100 },
    { ts: "2026-12-15T11:00:00", percent: 25, rss_mb: 128 },
  ] });
  assert.ok(requests.includes("/api/stats/memory?days=7"));
  assert.ok(!requests.includes("/api/stats/memory-realtime"));
  assert.match(html, /Mémoire eCasa et RAM disponible/);
  assert.match(html, /data-series="rss"/);
  assert.match(html, /data-series="available"/);
  assert.match(html, /128[,.]0 Mo/);
  assert.match(html, /768 Mo/); // 1024 MB total minus 25% used
  assert.doesNotMatch(html, /temp.rature|°C|\?C|RAM système \(%\)/i);
});

test("empty history falls back to actual realtime memory in MB", async () => {
  const { html, requests } = await renderMemory({ samples: [] }, { samples: [
    { ts: "2026-12-15T11:00:00", percent: 25, used_mb: 300, rss_mb: 150 },
  ] });
  assert.ok(requests.includes("/api/stats/memory-realtime"));
  assert.match(html, /724 Mo/); // explicit used_mb takes precedence over percent
  assert.match(html, /150[,.]0 Mo/);
  assert.doesNotMatch(html, /temp.rature|°C|\?C/i);
});

test("a single persisted sample is not discarded for the realtime fallback", async () => {
  const { html, requests } = await renderMemory({ samples: [
    { ts: "2026-12-15T11:00:00", percent: 25, rss_mb: 128 },
  ] });
  assert.ok(!requests.includes("/api/stats/memory-realtime"));
  assert.match(html, /128[,.]0 Mo/);
  assert.match(html, /Historique disponible/);
});

test("Statistics line charts retain their default temperature unit", () => {
  const html = lineChart({ series: [{ key: "ambient", values: [19, 21] }] });
  assert.match(html, /\?C/);
  assert.match(html, /Graphique des temp\?ratures/);
});
