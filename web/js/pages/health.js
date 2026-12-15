// Santé : état du serveur eCasa, matériel, alimentation, services et stockage.

import { get } from "../api.js";
import { attachLineTooltip, chartLegend, lineChart } from "../charts.js";
import { icon } from "../icons.js";
import {
  bytes,
  escapeHtml,
  fmtDate,
  fmtDateTime,
  fmtNumber,
  fmtPercent,
  fmtTime,
  uptime,
  weekdayShort,
} from "../utils.js";

let root = null;
let requestId = 0;

// Fenêtres glissantes : 24 h, 7 jours ou 30 jours ; 7 jours par défaut.
// Les relevés persistants sont agrégés en seaux de 15 minutes.
const MEMORY_WINDOW_DAYS = 7;
const MEMORY_PERIODS = [[1, "Jour"], [7, "Semaine"], [30, "Mois"]];
let memoryDays = MEMORY_WINDOW_DAYS;
let disposers = [];
let modalRequestId = 0;

function cleanupCharts() {
  modalRequestId += 1;
  disposers.splice(0).forEach((dispose) => dispose());
}
// Pas successifs des libellés d'abscisse ; le plus petit qui tient dans la
// largeur est retenu, d'où une échelle qui s'adapte à la fenêtre réelle.
const MEMORY_TICK_STEPS = [
  30 * 60 * 1000,
  60 * 60 * 1000,
  2 * 60 * 60 * 1000,
  3 * 60 * 60 * 1000,
  6 * 60 * 60 * 1000,
  12 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
  2 * 24 * 60 * 60 * 1000,
  7 * 24 * 60 * 60 * 1000,
];
const MEMORY_MAX_TICKS = 7;

export default {
  title: "Santé",

  async mount(view) {
    root = view;
    view.innerHTML = `
      <div class="page">
        <div class="page-head">
          <div>
            <h1 class="page-title">Santé</h1>
            <p class="page-sub">État du serveur, du matériel et des services.</p>
          </div>
          <div class="page-actions">
            <button class="btn btn-sm" type="button" id="healthRefresh">${icon("refresh", 15)} Actualiser</button>
          </div>
        </div>
        <div id="healthContent">
          <div class="boot" style="min-height:240px"><span class="spinner"></span><p>Chargement de la santé du serveur…</p></div>
        </div>
      </div>
    `;

    view.querySelector("#healthRefresh")?.addEventListener("click", load);

    await load();
  },

  unmount() {
    requestId += 1;
    cleanupCharts();
    root = null;
  },
};

async function load() {
  if (!root) return;
  const host = root.querySelector("#healthContent");
  if (!host) return;

  const id = ++requestId;
  cleanupCharts();
  host.innerHTML = `<div class="boot" style="min-height:240px"><span class="spinner"></span><p>Chargement de la santé du serveur…</p></div>`;

  try {
    const health = await get("/api/system/health");
    if (id !== requestId) return;
    // Métriques CPU (60 points), mémoire eCasa, et Tailscale sont facultatives :
    // un échec sur l'un d'eux ne doit pas masquer le reste de la page.
    const [state, tailscale, memory] = await Promise.all([
      get("/api/state").catch(() => null),
      get("/api/tailscale/status").catch(() => null),
      loadMemory(),
    ]);
    if (id !== requestId) return;
    paint(health, state?.cpu, tailscale, health.network, memory);
  } catch (err) {
    if (id !== requestId) return;
    host.innerHTML = `<div class="card card-pad">
      <div class="hint is-bad">${escapeHtml(err.message)}</div>
      <button class="btn btn-sm mt-2" type="button" id="healthRetry">${icon("refresh", 15)} Réessayer</button>
    </div>`;
    root.querySelector("#healthRetry")?.addEventListener("click", load);
  }
}

/**
 * Charge l'historique mémoire de la fenêtre glissante sélectionnée.
 *
 * `/api/stats/memory?days=N` lit l'historique persistant (seaux de 15 min,
 * 180 jours conservés) : c'est la seule source qui couvre plusieurs jours.
 * Si ce magasin est encore vide (installation neuve, historique purgé), on
 * retombe sur le relevé minute par minute des 60 dernières minutes plutôt
 * que d'afficher une carte vide.
 */
async function loadMemory(days = memoryDays) {
  const history = await get(`/api/stats/memory?days=${days}`).catch(() => null);
  const samples = Array.isArray(history?.samples) ? history.samples : [];
  if (samples.length) {
    return { samples, days, requestedDays: days, source: "history" };
  }
  const realtime = await get("/api/stats/memory-realtime").catch(() => null);
  return {
    samples: Array.isArray(realtime?.samples) ? realtime.samples : [],
    days: null,
    requestedDays: days,
    source: "realtime",
  };
}

function paint(health, cpu, tailscale, network, memory) {
  const host = root?.querySelector("#healthContent");
  if (!host || !health) return;

  const app = health.app || {};
  const system = health.system || {};
  const power = health.power || {};
  const services = health.services || {};
  const engine = services.engine || {};
  const pronote = services.pronote || {};
  const tokens = services.tokens || {};
  const atlantic = tokens.atlantic || {};
  const storage = health.storage || {};
  const update = health.update || {};

  host.innerHTML = `
    ${cardApp(app, network)}
    ${cardSystem(system, cpu)}
    ${cardMemory(memory, system.memory)}
    ${cardPower(power)}
    ${cardServices(engine, pronote, atlantic)}
    ${cardStorage(storage)}
    ${cardUpdate(update)}
    ${tailscale ? cardTailscale(tailscale) : ""}
  `;

  disposers.push(bindMemoryPanel(host.querySelector("[data-memory-panel]"), memory, system.memory));
  // Only the explicit button opens the modal; taps on curves inspect samples.
  host.querySelector("[data-open-memory]")?.addEventListener("click", () => {
    openMemoryModal(system.memory);
  });
  const cpuXs = (cpu?.ts || []).map((ts) => new Date(ts).getTime());
  const cpuDetails = cpuXs.map((_, i) => `<strong>${escapeHtml(fmtDateTime(cpu.ts[i]))}</strong><br>
    Charge CPU : ${fmtNumber(cpu.load?.[i], 1)} %<br>Température CPU : ${fmtNumber(cpu.temp?.[i], 1)} °C`);
  disposers.push(attachLineTooltip(host.querySelector("[data-cpu-chart] .chart-wrap"), {
    xs: cpuXs, details: cpuDetails,
  }));
}

function kpi(iconName, label, value, sub = "", cls = "") {
  return `<div class="kpi">
    <div class="k-label">${icon(iconName, 14)} ${escapeHtml(label)}</div>
    <div class="k-value ${cls}">${escapeHtml(value)}</div>
    ${sub ? `<div class="k-sub">${escapeHtml(sub)}</div>` : ""}
  </div>`;
}

function cardShell(iconName, title, sub, pill, body, attributes = "") {
  return `<div class="card mt-2"${attributes}>
    <div class="card-head">
      <div>
        <div class="card-title">${icon(iconName, 18)} ${escapeHtml(title)}</div>
        ${sub ? `<div class="card-sub">${escapeHtml(sub)}</div>` : ""}
      </div>
      ${pill || ""}
    </div>
    <div class="card-body">${body}</div>
  </div>`;
}

function cardApp(app, network) {
  const mock = Boolean(app.mock);
  const urls = Array.isArray(network?.urls) ? network.urls : [];
  const lan = urls[0] || "—";
  return cardShell(
    "server",
    "Application",
    `PID ${app.pid ?? "—"} · démarrée le ${fmtDateTime(app.started_at)}`,
    `<span class="pill ${mock ? "pill-warn" : "pill-ok"}">${mock ? "Simulation" : "Réel"}</span>`,
    `<div class="kpi-grid">
      ${kpi("tag", "Version", app.version ?? "—")}
      ${kpi("history", "Uptime", app.uptime != null ? uptime(app.uptime) : "—", `${fmtNumber(app.uptime ?? 0)} s`)}
      ${kpi("clock", "Démarrée à", fmtDateTime(app.started_at))}
      ${kpi("server", "PID", app.pid ?? "—")}
      ${kpi("wifi", "Adresse LAN", lan, "", "url")}
    </div>`
  );
}

function cardSystem(system, cpu) {
  const memory = system.memory;
  const disk = system.disk;
  const ts = Array.isArray(cpu?.ts) ? cpu.ts : [];
  const load = Array.isArray(cpu?.load) ? cpu.load : [];
  const temp = Array.isArray(cpu?.temp) ? cpu.temp : [];
  const series = [
    { key: "load", label: "Charge CPU (%)", color: "var(--ok)", values: load, area: true },
    { key: "temp", label: "Température (°C)", color: "var(--warm)", values: temp, y2: true },
  ];
  return cardShell(
    "gauge",
    "Système",
    `Uptime hôte ${system.uptime != null ? uptime(system.uptime) : "—"} · CPU et température relevées toutes les 60 s`,
    "",
    `<div data-cpu-chart style="margin-bottom:12px">
      ${lineChart({ series, labels: ts.map((t) => fmtTime(t)), xs: ts.map((t) => new Date(t).getTime()), height: 220, unit: "%", unit2: "°C" })}
      ${chartLegend(series)}
    </div>
    <div class="kpi-grid">
      ${kpi("history", "Uptime hôte", system.uptime != null ? uptime(system.uptime) : "—")}
      ${kpi(
        "database",
        "Mémoire",
        memory ? `${bytes(memory.used)} / ${bytes(memory.total)}` : "—",
        memory ? fmtPercent(memory.percent) : "donnée indisponible"
      )}
      ${kpi(
        "save",
        "Disque",
        disk ? `${bytes(disk.used)} / ${bytes(disk.total)}` : "—",
        disk ? `${fmtPercent(disk.percent)} · ${disk.path || ""}` : "donnée indisponible"
      )}
      ${kpi("thermometer", "Température CPU", system.cpu_temp != null ? `${fmtNumber(system.cpu_temp, 1)} °C` : "—")}
    </div>`
  );
}

function memorySubtitle(memory) {
  if (memory?.source === "realtime") {
    return "Historique persistant indisponible · repli temps réel (60 s, dernière heure)";
  }
  const days = memory?.days ?? MEMORY_WINDOW_DAYS;
  return `Moyennes par tranche de 15 min · ${days === 1 ? "24 heures glissantes" : `${days} jours glissants`}`;
}

function memoryPanelBody(memory, systemMemory, height) {
  const days = memory?.requestedDays ?? memory?.days ?? memoryDays;
  return `<div class="segmented" aria-label="Période de mémoire">
    ${MEMORY_PERIODS.map(([value, label]) => `<button type="button" data-memory-days="${value}"
      aria-pressed="${days === value}" class="${days === value ? "is-active" : ""}">${label}</button>`).join("")}
    </div>
    <p class="hint mt-2">${escapeHtml(memorySubtitle(memory))}</p>
    ${memoryChartBody(memory, height, systemMemory)}`;
}

function cardMemory(memory, systemMemory) {
  return cardShell(
    "server", "Mémoire eCasa", "",
    '<button class="btn btn-sm" type="button" data-open-memory>Agrandir</button>',
    `<div data-memory-panel>${memoryPanelBody(memory, systemMemory, 420)}</div>`
  );
}

function bindMemoryPanel(panel, initialMemory, systemMemory, height = 420) {
  if (!panel) return () => {};
  let disposed = false;
  let version = 0;
  let removeTooltip = () => {};
  function bind(memory) {
    const rows = memoryRows(memory, systemMemory);
    const value = (n) => n === null ? "—" : `${fmtNumber(n, 1)} Mo`;
    removeTooltip = attachLineTooltip(panel.querySelector(".chart-wrap"), {
      xs: rows.map((row) => row.ms),
      details: rows.map((row) => `<strong>${escapeHtml(fmtDateTime(row.ts))}</strong><br>
        eCasa (RSS) : ${value(row.rss)}<br>
        RAM disponible : ${value(row.available)}<br>
        RAM utilisée : ${value(row.used)}${row.percent !== null ? ` · ${fmtNumber(row.percent, 1)} %` : ""}`),
    });
    panel.querySelectorAll("[data-memory-days]").forEach((button) => {
      button.addEventListener("click", async () => {
        const days = Number(button.dataset.memoryDays);
        if (!MEMORY_PERIODS.some(([n]) => n === days)) return;
        memoryDays = days;
        const id = ++version;
        panel.setAttribute("aria-busy", "true");
        const next = await loadMemory(days);
        if (disposed || version !== id) return;
        removeTooltip();
        panel.innerHTML = memoryPanelBody(next, systemMemory, height);
        panel.setAttribute("aria-busy", "false");
        bind(next);
      });
    });
  }
  bind(initialMemory);
  return () => { disposed = true; version += 1; removeTooltip(); };
}

function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Points du graphique mémoire, triés et prêts à tracer.
 *
 * L'historique persistant ne mémorise que le pourcentage de RAM
 * (`percent`) et le RSS de eCasa (`rss_mb`) ; les Mo réellement utilisés
 * et les Mo disponibles sont donc reconstitués à partir de la RAM totale
 * du serveur. Le relevé
 * temps réel, lui, fournit directement `used_mb`.
 */
function memoryRows(memory, systemMemory) {
  const samples = Array.isArray(memory?.samples) ? memory.samples : [];
  const totalBytes = toNumber(systemMemory?.total);
  const totalMb = totalBytes && totalBytes > 0 ? totalBytes / (1024 * 1024) : null;
  const rows = [];
  for (const sample of samples) {
    const ts = new Date(sample?.ts);
    if (Number.isNaN(ts.getTime())) continue;
    const percent = toNumber(sample.percent);
    const rss = toNumber(sample.rss_mb);
    let used = toNumber(sample.used_mb);
    if (used === null && percent !== null && totalMb) {
      used = (percent * totalMb) / 100;
    }
    if (rss === null && percent === null && used === null) continue;
    // MemAvailable (rather than MemFree) includes reclaimable cache, just
    // like the server memory summary and free/htop. Never read CPU temperatures.
    const available = totalMb !== null && used !== null ? Math.max(0, totalMb - used) : null;
    rows.push({ ts, ms: ts.getTime(), percent, rss, used, available });
  }
  return rows.sort((a, b) => a.ms - b.ms);
}

/** Libellé d'un repère : heure seule, date + heure, ou jour + date. */
function memoryTickLabel(date, spanMs, step) {
  const DAY = 24 * 60 * 60 * 1000;
  if (step >= DAY) {
    return `${weekdayShort((date.getDay() + 6) % 7)}|${fmtDate(date)}`;
  }
  if (spanMs > DAY) return `${fmtDate(date)}|${fmtTime(date)}`;
  return fmtTime(date);
}

/**
 * Repères de l'axe X, choisis automatiquement selon l'étendue réelle des
 * données : pas de 30 min sur une heure, puis 1 h, 2 h, 3 h, 6 h, 12 h et
 * puis 1, 2 ou 7 jours pour les fenêtres longues. Les repères sont alignés sur minuit
 * local (donc sur les jours calendaires) et rattachés au point de mesure le
 * plus proche, puisque les seaux ne tombent pas forcément pile dessus.
 */
function memoryTicks(rows, spanMs) {
  if (rows.length < 2 || !(spanMs > 0)) return [];
  const step = MEMORY_TICK_STEPS.find((size) => spanMs / size <= MEMORY_MAX_TICKS)
    || MEMORY_TICK_STEPS[MEMORY_TICK_STEPS.length - 1];
  const first = rows[0].ms;
  const last = rows[rows.length - 1].ms;
  const midnight = new Date(first);
  midnight.setHours(0, 0, 0, 0);
  const origin = midnight.getTime();
  const start = Math.ceil((first - origin) / step);
  const ticks = [];
  let cursor = 0;
  let lastIndex = -1;
  for (let k = start; ; k += 1) {
    const ms = origin + k * step;
    if (ms > last) break;
    if (ms < first) continue;
    while (cursor < rows.length - 1 && rows[cursor + 1].ms < ms) cursor += 1;
    let index = cursor;
    if (
      cursor < rows.length - 1
      && Math.abs(rows[cursor + 1].ms - ms) < Math.abs(rows[cursor].ms - ms)
    ) {
      index = cursor + 1;
    }
    if (index === lastIndex) continue;
    lastIndex = index;
    ticks.push({ i: index, label: memoryTickLabel(new Date(ms), spanMs, step) });
    if (ticks.length >= 2 * MEMORY_MAX_TICKS) break;
  }
  return ticks;
}

function memoryChartBody(memory, height, systemMemory) {
  const rows = memoryRows(memory, systemMemory);
  const spanMs = rows.length > 1 ? rows[rows.length - 1].ms - rows[0].ms : 0;
  const last = rows[rows.length - 1] || {};
  const series = [
    { key: "rss", label: "eCasa (Mo)", color: "var(--cool)", values: rows.map((row) => row.rss) },
    {
      key: "available",
      label: "RAM disponible (Mo)",
      color: "var(--series-1)",
      values: rows.map((row) => row.available),
    },
  ];
  const windowLabel = memory?.source === "realtime"
    ? "sur la dernière heure"
    : `sur ${memory?.days ?? MEMORY_WINDOW_DAYS} jours glissants`;
  const ticks = memoryTicks(rows, spanMs);
  // Repères explicites quand la fenêtre le permet ; sinon (un seul relevé)
  // on retombe sur les libellés indexés classiques du moteur de graphiques.
  const labels = ticks.length ? rows.map(() => "") : rows.map((row) => fmtTime(row.ts));
  if (!rows.length) return `<p class="hint">Données de mémoire indisponibles pour cette période.</p>`;
  return `<div style="margin-top:12px">
      ${lineChart({
        series,
        labels,
        xs: rows.map((row) => row.ms),
        xTicks: ticks,
        height,
        unit: "Mo",
        ariaLabel: "Mémoire eCasa et RAM disponible",
      })}
      ${chartLegend(series)}
    </div>
    <div class="kpi-grid mt-2">
      ${kpi("server", "eCasa (dernier relevé)", last.rss != null ? `${fmtNumber(last.rss, 1)} Mo` : "—",
        last.ts ? `relevé de ${fmtTime(last.ts)}` : "")}
      ${kpi("memory", "RAM disponible", last.available != null ? `${fmtNumber(last.available, 0)} Mo` : "—",
        systemMemory ? `${bytes(systemMemory.used)} / ${bytes(systemMemory.total)}` : "")}
      ${kpi("history", "Relevés", fmtNumber(rows.length), windowLabel)}
    </div>
    <p class="hint mt-2">Historique disponible : ${escapeHtml(fmtDateTime(rows[0].ts))} → ${escapeHtml(fmtDateTime(last.ts))}.
      Touchez la courbe pour consulter un relevé. Les périodes sans relevés ne sont pas reconstituées.</p>`;
}

async function openMemoryModal(systemMemory) {
  const id = ++modalRequestId;
  const memory = await loadMemory();
  if (!root || id !== modalRequestId) return;
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Mémoire eCasa">
      <header class="modal-head">
        <div>
          <h2 class="modal-title">Mémoire eCasa</h2>
          <p class="modal-sub">Sélectionnez une période, puis touchez un relevé pour le détailler.</p>
        </div>
        <button class="modal-close" type="button" data-modal-close aria-label="Fermer">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </header>
      <div class="modal-body">
        <div data-memory-panel>${memoryPanelBody(memory, systemMemory, 640)}</div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const disposePanel = bindMemoryPanel(overlay.querySelector("[data-memory-panel]"), memory, systemMemory, 640);
  const close = () => {
    disposers = disposers.filter((dispose) => dispose !== close);
    disposePanel();
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  overlay.querySelector("[data-modal-close]")?.addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  disposers.push(close);
}

function cardPower(power) {
  if (!power.supported) {
    return cardShell(
      "zap",
      "Alimentation",
      "",
      '<span class="pill pill-ghost">Non supporté</span>',
      `<p class="hint">La mesure d'alimentation (vcgencmd) n'est pas disponible sur ce serveur.</p>`
    );
  }
  const incidents = Array.isArray(power.incidents) ? power.incidents : [];
  const alert = Boolean(power.undervoltage_history);
  const hint = alert
    ? `<p class="hint is-bad">Historique de sous-tension détecté : vérifie l'alimentation (chargeur/câble) du serveur.</p>`
    : "";
  const incidentsHtml = incidents.length
    ? `<ul class="hint mt-1">${incidents.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
    : `<p class="hint is-ok">${alert ? "Aucun incident actif, mais un historique existe." : "Aucun incident signalé."}</p>`;
  return cardShell(
    "zap",
    "Alimentation",
    `Lecture brute : ${power.raw ?? "—"}`,
    `<span class="pill ${power.ok && !alert ? "pill-ok" : "pill-warn"}">${power.ok && !alert ? "Normal" : "Attention"}</span>`,
    `${hint}${incidentsHtml}`
  );
}
function cardServices(engine, pronote, atlantic) {
  const running = Boolean(engine.running);
  const expires = atlantic.expires_in_secondes;
  return cardShell(
    "hub",
    "Services",
    "",
    `<span class="pill ${running ? "pill-ok" : "pill-warn"}">${running ? "Moteur actif" : "Moteur arrêté"}${engine.mock ? " · simulation" : ""}</span>`,
    `<div class="kpi-grid">
      ${kpi("activity", "Dernière lecture", engine.last_poll ? fmtDateTime(engine.last_poll) : "—")}
      ${kpi("school", "PRONOTE", pronote.last_sync_day ? `${pronote.last_sync_day}${pronote.is_today ? " (aujourd'hui)" : ""}` : "jamais synchronisé",
        pronote.pronote_enabled ? `activé${pronote.pronote_auto_enabled ? ` · auto toutes les ${pronote.pronote_sync_minutes ?? "?"} min` : " · manuel"}` : "désactivé")}
      ${kpi("key", "Jeton Atlantic", expires != null ? `expire dans ${uptime(expires)}` : "—", `${fmtNumber(expires ?? 0)} s restantes`)}
    </div>`
  );
}

function cardStorage(storage) {
  return cardShell(
    "database",
    "Stockage",
    `${escapeHtml(String(storage.mode || "mémoire + snapshots"))} · ${escapeHtml(String(storage.state_path || ""))}`,
    "",
    `<div class="kpi-grid">
      ${kpi("save", "État", bytes(storage.state_size), `${fmtNumber(storage.state_writes ?? 0)} écritures`)}
      ${kpi("history", "Historique", bytes(storage.history_size), `${fmtNumber(storage.history_files ?? 0)} fichier(s) · ${fmtNumber(storage.history_buckets ?? 0)} seaux`)}
      ${kpi("clock", "En attente", fmtNumber(storage.pending_history ?? 0), "écritures en file")}
      ${kpi("list", "Écritures historique", fmtNumber(storage.history_writes ?? 0))}
    </div>`
  );
}

function cardUpdate(update) {
  const available = Boolean(update.available);
  const body = available
    ? `<div class="kpi-grid">
        ${kpi("alert", "Mise à jour disponible", `${fmtNumber(update.behind ?? 0)} commit(s) en attente`)}
        ${kpi("tag", "Version actuelle", update.current || "—")}
        ${kpi("git", "Version distante", update.remote || "—", update.branch ? `branche ${update.branch}` : "")}
        ${kpi("clock", "Vérifiée le", fmtDateTime(update.checked_at))}
      </div>`
    : `<p class="hint is-ok">${update.error ? `Vérification en échec : ${escapeHtml(String(update.error))}` : "Aucune mise à jour disponible."}${update.checked_at ? ` (vérifié le ${fmtDateTime(update.checked_at)})` : ""}</p>`;
  return cardShell(
    "download",
    "Mise à jour",
    "",
    `<span class="pill ${available ? "pill-warn" : "pill-ok"}">${available ? "Disponible" : "À jour"}</span>`,
    body
  );
}

function cardTailscale(ts) {
  const stateLabel = !ts.installed
    ? "Non installé"
    : ts.running
      ? "Connecté"
      : ts.backend_state || "Arrêté";
  const url = ts.https_url || ts.serve_url || "";
  return cardShell(
    "wifi",
    "Tailscale",
    "",
    `<span class="pill ${ts.running ? "pill-ok" : "pill-ghost"}">${escapeHtml(stateLabel)}</span>`,
    `<div class="kpi-grid">
      ${kpi("wifi", "Adresse", ts.ip || "—", ts.dns_name ? String(ts.dns_name) : "")}
      ${kpi("link", "URL", url || "—", "", "url-value")}
      ${kpi("shield", "Serve HTTPS", ts.https_ready ? "prêt" : ts.serve_active ? "actif" : "inactif", ts.hostname ? `hôte ${ts.hostname}` : "")}
      ${kpi("info", "État", stateLabel, ts.enabled === false ? "désactivé dans la configuration" : "")}
    </div>`
  );
}
