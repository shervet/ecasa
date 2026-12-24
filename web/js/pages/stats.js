// Statistiques : températures intérieures, consignes et météo extérieure.

import { get, query } from "../api.js";
import { attachBarTooltip, barChart, chartLegend, lineChart } from "../charts.js";
import { icon } from "../icons.js";
import { devicesInRoom, store } from "../state.js";
import { toastError } from "../toast.js";
import {
  addDays,
  bucketAxisTicks,
  escapeHtml,
  fmtDate,
  fmtNumber,
  fmtTemp,
  isoDay,
  parseDate,
  readPref,
  sortByPosition,
  todayIso,
  writePref,
} from "../utils.js";

// Largeur utile réduite (téléphone) : moins de graduations sur l'axe X.
const NARROW_CHART = typeof matchMedia === "function"
  && matchMedia("(max-width: 900px), (pointer: coarse)").matches;

const RANGES = [
  ["day", "Jour"],
  ["week", "Semaine"],
  ["month", "Mois"],
];

const ENERGY_VIEWS = [
  ["day", "Jour"],
  ["week", "Semaine"],
  ["month", "Mois"],
  ["year", "Année"],
];

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

let root = null;
let range = readPref("stats.range", "week");
let anchor = readPref("stats.anchor", todayIso());
let roomId = readPref("stats.room", null);
let data = null;
let loading = false;
let requestId = 0;
let energyView = readPref("stats.energyView", "month");
let energyMonth = Number(readPref("stats.energyMonth", new Date().getMonth() + 1));
let energyDay = readPref("stats.energyDay", todayIso());
let energyAsOf = readPref("stats.energyAsOf", "0") === "1";
let energyInitial = true;
let energyRequestId = 0;
let energyPayload = null;
let periodCount = Number(readPref("statsPeriodCount", 7));
const PERIOD_COUNTS = [5, 7, 12];
let temperatureTooltipAbort = null;
const hiddenTempSeries = new Set();
const hiddenEnergySeries = new Set();
// ---- Consommation électrique des actionneurs Wiser ----
const WISER_PERIODS = [
  ["day", "Jour"],
  ["week", "Semaine"],
  ["month", "Mois"],
  ["year", "Année"],
];
const WISER_LIMITS = { day: 14, week: 12, month: 12, year: 8 };
let wiserPeriod = readPref("stats.wiserPeriod", "day") || "day";
let wiserRequestId = 0;

function wiserLabels(period, items) {
  const MONTHS = [
    "janv.", "févr.", "mars", "avr.", "mai", "juin",
    "juil.", "août", "sept.", "oct.", "nov.", "déc.",
  ];
  return items.map((item) => {
    if (period === "day") {
      const [, month, day] = String(item.date || "").split("-");
      return day && month ? `${day}/${month}` : String(item.date || "");
    }
    if (period === "week") return item.label || "S?";
    if (period === "month") {
      const [year, month] = String(item.month || "").split("-");
      return `${MONTHS[Number(month) - 1] || month} ${String(year || "").slice(2)}`;
    }
    return String(item.year || "");
  });
}

async function loadWiserEnergy() {
  const host = root?.querySelector("#energyContent");
  if (!host) return;
  const id = ++wiserRequestId;
  host.innerHTML = `<div class="card card-pad">
    <div class="boot" style="min-height:160px"><span class="spinner"></span><p>Chargement de la consommation…</p></div>
  </div>`;
  try {
    const payload = await get(`/api/energy/history?period=${wiserPeriod}`);
    if (id !== wiserRequestId) return;
    paintWiserEnergy(payload);
  } catch (err) {
    if (id !== wiserRequestId) return;
    host.innerHTML = `<div class="card card-pad">
      <div class="hint is-bad">${escapeHtml(err.message)}</div>
      <button class="btn btn-sm mt-2" type="button" id="wiserEnergyRetry">${icon("refresh", 15)} Réessayer</button>
    </div>`;
    root.querySelector("#wiserEnergyRetry")?.addEventListener("click", loadWiserEnergy);
    toastError(err);
  }
}

/**
 * Construit les séries par pièce pour le graphique cumulé.
 *
 * Les périodes sont indexées par pièce : une pièce peut n'avoir des
 * relevés que sur une partie de la fenêtre. On aligne donc chaque pièce
 * sur la liste globale des périodes (ordre + bornes communes), sinon les
 * tranches empilées seraient décalées d'une barre à l'autre.
 */
function wiserPerPieceSeries(payload, period, items) {
  const perPiece = Array.isArray(payload?.per_piece) ? payload.per_piece : [];
  if (!perPiece.length) return null;

  const key = {
    day: "daily",
    week: "weekly",
    month: "monthly",
    year: "yearly",
  }[period] || "daily";

  // Clé d'identification d'une période (date / semaine / mois / année).
  const periodKey = (item) => {
    if (!item) return "";
    if (key === "daily") return String(item.date || "");
    if (key === "weekly") return String(item.week || item.label || "");
    if (key === "monthly") return String(item.month || "");
    return String(item.year || "");
  };

  // Index des périodes globales : c'est l'ordre d'affichage de référence.
  const indexByKey = new Map();
  items.forEach((item, index) => indexByKey.set(periodKey(item), index));

  const palette = [
    "var(--series-1)",
    "var(--series-2)",
    "var(--series-3)",
    "var(--series-4)",
    "var(--series-5)",
    "var(--series-6)",
  ];

  const series = [];
  perPiece.forEach((piece, pieceIndex) => {
    const values = new Array(items.length).fill(0);
    const periods = Array.isArray(piece?.[key]) ? piece[key] : [];
    periods.forEach((entry) => {
      const index = indexByKey.get(periodKey(entry));
      if (index === undefined) return;
      values[index] = Number(entry.total_kwh) || 0;
    });
    if (!values.some((value) => value > 0)) return;
    series.push({
      key: `piece-${pieceIndex}-${piece.label || ""}`,
      label: piece.label || `Pièce ${pieceIndex + 1}`,
      color: palette[pieceIndex % palette.length],
      values,
    });
  });

  return series.length ? series : null;
}

/**
 * Rappel des pieces Wiser impossibles a mesurer.
 *
 * Le graphique ne dessine que les pieces ayant au moins une ligne dans
 * ``energy.jsonl``. Un actionneur dont le compteur ne bouge jamais (ou dont
 * le hub n'expose aucun compteur) ferait donc disparaître sa piece sans
 * aucune explication : on l'affiche en badge au lieu de la taire.
 *
 *   "stale"    -> le hub publie un compteur, mais sa valeur ne bouge pas ;
 *   "no_meter" -> le hub n'expose aucun compteur pour cet actionneur.
 */
function wiserUnmeteredNote(payload) {
  const status = Array.isArray(payload?.pieces_status) ? payload.pieces_status : [];
  const unmetered = status.filter(
    (piece) => piece && (piece.state === "stale" || piece.state === "no_meter"),
  );
  if (!unmetered.length) return "";

  const pills = unmetered
    .map((piece) => {
      const stale = piece.state === "stale";
      const since = stale && piece.since ? parseDate(String(piece.since)) : null;
      const suffix = since ? ` depuis le ${fmtDate(since)}` : "";
      const label = stale ? "compteur figé" : "non mesuré";
      const actuators = Array.isArray(piece.actuator_ids)
        ? piece.actuator_ids.join(", ")
        : "";
      const detail = stale
        ? `Le hub publie un compteur pour l'actionneur ${actuators}, mais sa valeur ne bouge pas.`
        : `Le hub n'expose aucun compteur électrique pour l'actionneur ${actuators}.`;
      return `<span class="pill ${stale ? "pill-warn" : "pill-bad"}" title="${escapeHtml(
        detail,
      )}">${escapeHtml(
        piece.label || "Pièce",
      )} · ${escapeHtml(label + suffix)}</span>`;
    })
    .join(" ");

  return `<div class="hint mt-2">
    <div class="row-between wrap" style="gap:6px">${pills}</div>
    <p class="tiny muted mt-1">Ces pièces ne peuvent pas apparaître sur le
      graphique : aucune énergie n'est mesurée pour leur actionneur Wiser.
      À vérifier côté relais ou dans l'application Wiser.</p>
  </div>`;
}

function paintWiserEnergy(payload) {
  const host = root?.querySelector("#energyContent");
  if (!host) return;

  const key = {
    day: "daily",
    week: "weekly",
    month: "monthly",
    year: "yearly",
  }[wiserPeriod] || "daily";
  const all = Array.isArray(payload?.[key]) ? payload[key] : [];
  const limit = WISER_LIMITS[wiserPeriod] || 12;
  const items = all.slice(-limit);
  const labels = wiserLabels(wiserPeriod, items);
  const values = items.map((item) => Number(item.total_kwh) || 0);
  const total = values.reduce((sum, value) => sum + value, 0);

  const controls = `<div class="segmented" id="wiserPeriodPicker">
    ${WISER_PERIODS.map(
      ([value, label]) =>
        `<button type="button" data-wiser-period="${value}" class="${value === wiserPeriod ? "is-active" : ""}">${label}</button>`
    ).join("")}
  </div>`;

  // Ventilation par pièce : une série par pièce, barres empilées.
  // Sans donnée de pièce (hub ancien, historique sans "r"), on retombe sur
  // la série unique « Consommation ».
  const pieceSeries = wiserPerPieceSeries(payload, wiserPeriod, items);
  const series = pieceSeries || [{
    key: "total",
    label: "Consommation",
    color: "var(--series-1)",
    values,
  }];

  // Tableau de la période cliquée : consommation par pièce + total, à la
  // manière du graphique électrique (une ligne par année). Utile seulement
  // quand la ventilation par pièce est disponible.
  const wiserTable = pieceSeries
    ? {
        labels,
        head: ["Pièce", "Conso"],
        showVariation: false,
        rows: items.map((item, index) => {
          const rows = pieceSeries
            .map((s) => {
              const value = Number(s.values?.[index]);
              return Number.isFinite(value) && value > 0
                ? { label: s.label, value, color: s.color }
                : null;
            })
            .filter(Boolean);
          rows.push({
            label: "Total",
            value: Number(item.total_kwh) || 0,
            color: "var(--primary)",
          });
          return rows;
        }),
      }
    : null;

  // Les actionneurs Wiser exposent CurrentSummationDelivered : le fichier
  // energy.jsonl se remplit à chaque delta positif du compteur.
  const body = items.length
    ? `<div class="row-between wrap" style="gap:10px;align-items:baseline">
         <span class="tiny muted">${items.length} période${items.length > 1 ? "s" : ""} · total ${total.toFixed(1)} kWh</span>
       </div>
       ${barChart({
         labels,
         series,
         stacked: Boolean(pieceSeries),
         unit: "kWh",
         ariaLabel: "Consommation électrique des actionneurs Wiser",
       })}
       ${chartLegend(series)}`
    : `<div class="empty" style="padding:18px 0">
         <span class="empty-icon">${icon("zap", 24)}</span>
         <strong>Aucune consommation enregistrée</strong>
         <p class="tiny muted">Les actionneurs Wiser n'ont pas encore signalé d'énergie consommée depuis la mise à jour. Le graphique se remplit dès que le chauffage consomme (compteur <code>CurrentSummationDelivered</code>).</p>
       </div>`;

  host.innerHTML = `<div class="card card-pad">
    <div class="row-between wrap" style="gap:10px;align-items:center">
      <h2 class="card-title">Consommation chauffage (Wiser)</h2>
      ${controls}
    </div>
    ${body}
    ${wiserUnmeteredNote(payload)}
  </div>`;

  // Bulle de consommation au survol / appui sur les barres, comme le
  // graphique de consommation électrique : au clic, le tableau détaille la
  // consommation par pièce et le total de la période.
  const barWrap = host.querySelector(".chart-wrap");
  if (barWrap && items.length) attachBarTooltip(barWrap, { unit: "kWh", table: wiserTable });

  host.querySelectorAll("[data-wiser-period]").forEach((button) => {
    button.addEventListener("click", () => {
      wiserPeriod = button.dataset.wiserPeriod;
      writePref("stats.wiserPeriod", wiserPeriod);
      loadWiserEnergy();
    });
  });
}

export default {
  title: "Statistiques",

  async mount(view) {
    root = view;
    if (!RANGES.some(([key]) => key === range)) range = "week";
    if (!ENERGY_VIEWS.some(([key]) => key === energyView)) energyView = "month";
    if (!Number.isInteger(energyMonth) || energyMonth < 1 || energyMonth > 12) {
      energyMonth = new Date().getMonth() + 1;
    }
    if (!PERIOD_COUNTS.includes(periodCount)) periodCount = 7;
    if (!parseDate(energyDay)) energyDay = todayIso();
    const energyDate = parseDate(energyDay);
    if (energyDate && energyDate.getMonth() + 1 !== energyMonth) {
      // Garde le dernier jour du mois choisi : la fenêtre « 7 jours » est
      // ainsi utile dès l'ouverture, sans rester bloquée sur le 1er.
      energyDay = defaultEnergyDay(energyMonth);
    }
    if (!parseDate(anchor)) anchor = todayIso();

    const rooms = roomOptions();
    if (!rooms.some((room) => String(room.id) === String(roomId))) {
      roomId = rooms[0]?.id ?? null;
    }

    // La carte « Consommation chauffage (Wiser) » n'a de sens que si un Hub
    // Wiser est configuré et qu'au moins un actionneur renvoie un compteur
    // électrique (CurrentSummationDelivered). Sans cela, rien à afficher.
    const wiserStatus = store.state?.wiser_status;
    const wiserEnergyDevices = Array.isArray(wiserStatus?.energy_devices)
      ? wiserStatus.energy_devices
      : null;
    const showWiserEnergy =
      wiserStatus?.enabled === true &&
      (wiserEnergyDevices === null || wiserEnergyDevices.length > 0);

    view.innerHTML = `
      <div class="page">
        <div class="page-head">
          <div>
            <h1 class="page-title">Statistiques</h1>
            <p class="page-sub" id="statsSub">Historique agrégé par tranche de 15 min (jour), par heure (semaine/mois).</p>
          </div>
          <div class="page-actions">
            <label class="field" style="min-width:200px">
              <span class="sr-only">Pièce</span>
              <select class="select" id="statsRoom"></select>
            </label>
          </div>
        </div>

        <div id="statsContent">
          <div class="boot" style="min-height:240px"><span class="spinner"></span><p>Chargement des mesures…</p></div>
        </div>
        <div id="medEnergyContent" class="mt-2"></div>
         ${showWiserEnergy ? `<div id="energyContent" class="mt-2"></div>` : ""}
      </div>
    `;

    paintRoomSelect();

    view.querySelector("#statsRoom").addEventListener("change", (event) => {
      roomId = event.target.value;
      writePref("stats.room", roomId);
      load();
    });

    await load();
    // Les deux cartes de consommation chargent en arrière-plan : un appel
    // Enedis lent ne retarde pas l'affichage des courbes de température.
    // #energyContent = actionneurs Wiser (seulement si un compteur existe) ;
    // #medEnergyContent = compteur Enedis.
    if (showWiserEnergy) loadWiserEnergy();
    loadEnergy();
  },

  unmount() {
    energyRequestId += 1;
    temperatureTooltipAbort?.abort();
    temperatureTooltipAbort = null;
    energyPayload = null;
    root = null;
  },
};

function roomOptions() {
  const state = store.state;
  if (!state) return [];
  return sortByPosition(state.rooms || [])
    .map((room) => ({ ...room, devices: devicesInRoom(state, room.id) }))
    .filter((room) => room.devices.length);
}

function paintRoomSelect() {
  const select = root?.querySelector("#statsRoom");
  if (!select) return;
  const rooms = roomOptions();
  select.innerHTML = rooms.length
    ? rooms.map((room) => `<option value="${room.id}"${String(room.id) === String(roomId) ? " selected" : ""}>${escapeHtml(room.name)}</option>`).join("")
    : `<option value="">Aucune pièce équipée</option>`;
  select.disabled = !rooms.length;
}

function shift(direction) {
  if (range === "day") anchor = isoDay(addDays(anchor, direction));
  else if (range === "week") anchor = isoDay(addDays(anchor, direction * 7));
  else {
    const date = parseDate(anchor) || new Date();
    date.setMonth(date.getMonth() + direction);
    anchor = isoDay(date);
  }
  if (anchor > todayIso()) anchor = todayIso();
  writePref("stats.anchor", anchor);
  load();
}

async function load() {
  if (!root) return;
  const host = root.querySelector("#statsContent");
  if (!host) return;

  const rooms = roomOptions();
  if (!rooms.length) {
    host.innerHTML = `<div class="empty card">
      <span class="empty-icon">${icon("chart", 24)}</span>
      <strong>Aucune donnée à afficher</strong>
      <p>Ajoute un appareil à une pièce et laisse eCasa relever les températures.</p>
    </div>`;
    return;
  }

  if (!roomId) roomId = rooms[0].id;
  const id = ++requestId;
  loading = true;
  host.innerHTML = `<div class="boot" style="min-height:240px"><span class="spinner"></span><p>Chargement des mesures…</p></div>`;

  try {
    const payload = await get(`/api/stats${query({ range, date: anchor, room_id: roomId })}`);
    if (id !== requestId) return;
    data = payload;
    paint();
  } catch (err) {
    if (id !== requestId) return;
    host.innerHTML = `<div class="card card-pad">
      <div class="hint is-bad">${escapeHtml(err.message)}</div>
      <button class="btn btn-sm mt-2" type="button" id="statsRetry">${icon("refresh", 15)} Réessayer</button>
    </div>`;
    root.querySelector("#statsRetry")?.addEventListener("click", load);
    toastError(err);
  } finally {
    loading = false;
  }
}

function paint() {
  const host = root?.querySelector("#statsContent");
  if (!host || !data) return;

  const summary = data.summary || {};
  const buckets = data.buckets || [];
  const sub = root.querySelector("#statsSub");
  if (sub) {
    sub.textContent = `${data.room_name} · ${periodLabel(data)} · ${summary.samples || 0} mesure${summary.samples > 1 ? "s" : ""}`;
  }

  const outsideValues = buckets.map((b) => b.outside);
  const series = [
    { key: "ambient", label: "Ambiance", color: "var(--warm)", values: buckets.map((b) => b.ambient) },
    { key: "setpoint", label: "Consigne", color: "var(--primary)", values: buckets.map((b) => b.setpoint), dashed: true, step: true },
    {
      key: "outside",
      label: "Extérieur",
      color: "var(--cool)",
      values: outsideValues,
      area: false,
    },
  ];

  const weather = data.weather || {};
  const gap = summary.gap_avg;

  host.innerHTML = `
    <div class="card mt-2">
      <div class="card-head">
        <div>
          <div class="card-title">${icon("activity", 18)} Températures</div>
          <div class="card-sub">${escapeHtml(periodLabel(data))}</div>
        </div>
        <span class="pill ${weather.ok ? "pill-ok" : "pill-ghost"}">${weather.ok ? "Météo incluse" : "Sans météo"}</span>
      </div>
      <div class="card-body">
        <div class="row-between wrap" style="gap:10px">
          <div class="segmented" id="statsRange">
            ${RANGES.map(([key, label]) => `<button type="button" data-range="${key}" class="${key === range ? "is-active" : ""}">${label}</button>`).join("")}
          </div>
          <div class="row" style="gap:6px">
            <button class="icon-btn" type="button" id="statsPrev" aria-label="Période précédente">${icon("chevron-left", 20)}</button>
            <button class="btn btn-sm" type="button" id="statsToday">Aujourd'hui</button>
            <button class="icon-btn" type="button" id="statsNext" aria-label="Période suivante">${icon("chevron-right", 20)}</button>
          </div>
        </div>
        <div style="margin-top:12px">
          ${lineChart({
            series,
            labels: buckets.map((bucket) => fmtBucketLabel(bucket, range)),
            // Graduations explicites : les seaux sont horaires (ou de 15 min),
            // le repli automatique du moteur débitait des heures isolées.
            xTicks: bucketAxisTicks(buckets, range, NARROW_CHART ? 5 : 8),
            height: 260,
            unit: "°C",
          })}
          ${chartLegend(series)}
          ${!weather.ok && weather.error ? `<p class="hint mt-2">${escapeHtml(weather.error)}</p>` : ""}
        </div>
        <div class="kpi-grid mt-2">
          ${kpi("thermometer", "Ambiance moyenne", `${fmtTemp(summary.ambient_avg)} °C`, `${fmtTemp(summary.ambient_min)} → ${fmtTemp(summary.ambient_max)} °C`)}
          ${kpi("flame", "Consigne moyenne", `${fmtTemp(summary.setpoint_avg)} °C`, "réglage appliqué")}
          ${kpi("cloud", "Extérieur moyen", `${fmtTemp(summary.outside_avg)} °C`, `${fmtTemp(summary.outside_min)} → ${fmtTemp(summary.outside_max)} °C`)}
          ${kpi(
            gap !== null && gap !== undefined && Number(gap) > 0 ? "trending-up" : "trending-down",
            "Écart moyen",
            `${gap === null || gap === undefined ? "—" : `${Number(gap) > 0 ? "+" : ""}${fmtTemp(gap)} °C`}`,
            "ambiance − consigne"
          )}
        </div>
      </div>
    </div>

    <details class="card card-details mt-2"${readPref("stats.detailOpen", false) ? " open" : ""}>
      <summary class="card-head">
        <div class="card-title">${icon("list", 18)} Détail</div>
        <span class="tiny muted">${summary.buckets_with_data || 0}/${buckets.length} périodes renseignées</span>
        ${icon("chevron-down", 18, "details-chevron")}
      </summary>
      <div class="card-body" style="overflow-x:auto">
        <table class="stats-table">
          <thead>
            <tr><th>Période</th><th>Ambiance</th><th>Consigne</th><th>Extérieur</th><th>Mesures</th></tr>
          </thead>
          <tbody>
            ${buckets
              .map(
                (bucket) => `<tr>
                  <td>${escapeHtml(bucket.label)}</td>
                  <td class="${bucket.ambient !== null ? "is-strong" : ""}">${fmtTemp(bucket.ambient)} °C</td>
                  <td>${fmtTemp(bucket.setpoint)} °C</td>
                  <td>${fmtTemp(bucket.outside)} °C</td>
                  <td>${bucket.count || "—"}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </details>

    <p class="hint mt-2">
      Les mesures sont agrégées par tranche de 15 min (jour) / heure (semaine/mois) en mémoire puis écrites par lots sur le disque.
      ${summary.first_sample ? `Historique du ${fmtDate(summary.first_sample)} au ${fmtDate(summary.last_sample)}.` : ""}
    </p>
  `;

  host.querySelectorAll("[data-range]").forEach((button) => {
    button.addEventListener("click", () => {
      range = button.dataset.range;
      writePref("stats.range", range);
      host.querySelectorAll("[data-range]").forEach((item) => {
        item.classList.toggle("is-active", item.dataset.range === range);
      });
      load();
    });
  });
  host.querySelector("#statsPrev")?.addEventListener("click", () => shift(-1));
  host.querySelector("#statsNext")?.addEventListener("click", () => shift(1));
  host.querySelector("#statsToday")?.addEventListener("click", () => {
    anchor = todayIso();
    writePref("stats.anchor", anchor);
    load();
  });

  attachChartTooltip();

  bindChartLegend(host, hiddenTempSeries);

  const details = host.querySelector(".card-details");
  if (details) {
    details.addEventListener("toggle", () => {
      writePref("stats.detailOpen", details.open);
    });
  }
}

function kpi(iconName, label, value, sub) {
  return `<div class="kpi">
    <div class="k-label">${icon(iconName, 14)} ${escapeHtml(label)}</div>
    <div class="k-value">${escapeHtml(value)}</div>
    <div class="k-sub">${escapeHtml(sub)}</div>
  </div>`;
}

function bindChartLegend(host, hiddenSet) {
  if (!host) return;
  const apply = () => {
    host.querySelectorAll(".chart-legend .lg").forEach((lg) => {
      const key = lg.dataset.key;
      if (hiddenSet.has(key)) lg.classList.add("is-hidden");
      else lg.classList.remove("is-hidden");
    });
    host.querySelectorAll(".chart-wrap").forEach((wrap) => {
      wrap.querySelectorAll("[data-series]").forEach((el) => {
        const key = el.getAttribute("data-series");
        if (hiddenSet.has(key)) el.style.display = "none";
        else el.style.display = "";
      });
    });
  };
  apply();
  host.querySelectorAll(".chart-legend .lg").forEach((lg) => {
    lg.addEventListener("click", () => {
      const key = lg.dataset.key;
      if (hiddenSet.has(key)) hiddenSet.delete(key);
      else hiddenSet.add(key);
      apply();
    });
  });
}

function attachChartTooltip() {
  const host = root?.querySelector("#statsContent");
  const wrap = host?.querySelector(".chart-wrap");
  const svg = wrap?.querySelector("svg");
  if (!wrap || !svg || !data?.buckets?.length) return;

  document.querySelectorAll(".chart-tooltip").forEach((t) => {
    if (t.dataset.owner === "temp") t.remove();
  });
  temperatureTooltipAbort?.abort();
  const controller = new AbortController();
  temperatureTooltipAbort = controller;

  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.dataset.owner = "temp";
  tooltip.style.position = "fixed";
  document.body.appendChild(tooltip);

  const buckets = data.buckets;
  // Géométrie réelle du graphique : marges et largeur utile sont annoncées par
  // lineChart() sur le SVG. Les recoder en dur ici décalait la bulle ; les
  // valeurs lues sur le SVG restent valables même si la marge évolue.
  const chartWidth = Number(svg.dataset.chartWidth) || 760;
  const M_LEFT = svg.dataset.chartLeft !== undefined ? Number(svg.dataset.chartLeft) : 42;
  const innerW = svg.dataset.chartInnerw !== undefined
    ? Number(svg.dataset.chartInnerw)
    : chartWidth - M_LEFT - 14;
  const count = Math.max(1, Number(svg.dataset.chartCount) || buckets.length);
  let pinned = false;

  function nearestIndex(clientX) {
    // getBoundingClientRect() renvoie la largeur CSS affichée du SVG, pas celle
    // du viewBox : quand le SVG est étiré, l'index calculé depuis ce ratio est
    // faux et le marqueur se décale. getScreenCTM() donne la transformation
    // réelle viewBox -> écran, donc la conversion client -> viewBox est exacte.
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = 0;
    const matrix = svg.getScreenCTM();
    let svgX;
    if (matrix) {
      svgX = point.matrixTransform(matrix.inverse()).x;
    } else {
      // Repli (CTM indisponible) : ancien calcul par ratio CSS.
      const rect = svg.getBoundingClientRect();
      svgX = ((clientX - rect.left) / rect.width) * chartWidth;
    }
    const idx = Math.round(((svgX - M_LEFT) / innerW) * (count - 1));
    return Math.max(0, Math.min(count - 1, idx));
  }

  function place(clientX, clientY) {
    // Mesure fiable : la bulle doit être visible avant offsetWidth/Height.
    tooltip.style.display = "block";
    const width = tooltip.offsetWidth || 0;
    const height = tooltip.offsetHeight || 0;
    const pad = 10;
    let left = clientX - width / 2;
    left = Math.max(pad, Math.min(left, Math.max(pad, window.innerWidth - width - pad)));
    // L'information apparaît juste au-dessus du doigt (ou en dessous si le
    // haut de l'écran est atteint), exactement là où l'on a cliqué.
    let top = clientY - height - 16;
    if (top < pad) top = clientY + 18;
    top = Math.max(pad, Math.min(top, Math.max(pad, window.innerHeight - height - pad)));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function show(event) {
    const index = nearestIndex(event.clientX);
    const bucket = buckets[index];
    if (!bucket) return;
    const lines = [`<strong>${escapeHtml(bucket.label || bucket.short || "")}</strong>`];
    if (bucket.ambient !== null && bucket.ambient !== undefined) lines.push(`Ambiance : ${fmtTemp(bucket.ambient)} °C`);
    if (bucket.setpoint !== null && bucket.setpoint !== undefined) lines.push(`Consigne : ${fmtTemp(bucket.setpoint)} °C`);
    if (bucket.outside !== null && bucket.outside !== undefined) lines.push(`Extérieur : ${fmtTemp(bucket.outside)} °C`);
    if (bucket.count) lines.push(`${bucket.count} mesure${bucket.count > 1 ? "s" : ""}`);
    tooltip.innerHTML = lines.join("<br>");
    place(event.clientX, event.clientY);

    // Repère vertical sur la position survolée/cliquée.
    let marker = svg.querySelector(".chart-marker");
    if (!marker) {
      marker = document.createElementNS("http://www.w3.org/2000/svg", "line");
      marker.setAttribute("class", "chart-marker");
      marker.setAttribute("stroke", "var(--faint)");
      marker.setAttribute("stroke-width", "1.2");
      marker.setAttribute("stroke-dasharray", "4 4");
      marker.setAttribute("y1", "16");
      marker.setAttribute("y2", String(svg.viewBox.baseVal.height - 30 || 230));
      svg.appendChild(marker);
    }
    const svgX = M_LEFT + (innerW * index) / Math.max(1, count - 1);
    marker.setAttribute("x1", svgX.toFixed(1));
    marker.setAttribute("x2", svgX.toFixed(1));
    marker.style.display = "";
  }

  function hide() {
    pinned = false;
    tooltip.style.display = "none";
    const marker = svg.querySelector(".chart-marker");
    if (marker) marker.style.display = "none";
  }

  svg.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || pinned) return;
    show(event);
  });
  svg.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse" || pinned) return;
    hide();
  });
  svg.addEventListener("pointerdown", (event) => {
    if (pinned) {
      hide();
    } else {
      pinned = true;
      show(event);
    }
  });

  // Un appui hors du graphique referme la bulle épinglée ; le défilement
  // de la page aussi, pour ne pas laisser une info figée à l'écran.
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!wrap.contains(event.target)) hide();
    },
    { capture: true, signal: controller.signal }
  );
  window.addEventListener("scroll", hide, {
    passive: true,
    capture: true,
    signal: controller.signal,
  });
}

function periodLabel(payload) {
  if (!payload) return "—";
  const start = parseDate(payload.start);
  const end = parseDate(payload.end);
  if (!start || !end) return payload.range_label || "—";
  if (payload.range === "day") {
    // Jour : ligne1 = jourNuméro mois, ligne2 = semaine / semaine courte
    const dayNum = start.getDate();
    const month = start.toLocaleString("fr-FR", { month: "short" });
    const weekday = start.toLocaleString("fr-FR", { weekday: "short" });
    // Exemple : "3 nov. || lun." ou "3 || nov."
    // On préfère jour + mois court en ligne1, semaine court en ligne2
    if (weekday) return `${dayNum} ${month} || ${weekday}`;
    return `${dayNum} ${month} ||`;
  }
  if (payload.range === "week") {
    // Semaine : ligne1 = jour court de la semaine, ligne2 = plage de dates
    const dow = start.toLocaleString("fr-FR", { weekday: "short" });
    const dayStart = start.getDate();
    const monthStart = start.toLocaleString("fr-FR", { month: "short" });
    const dayEnd = end.getDate();
    const monthEnd = end.toLocaleString("fr-FR", { month: "short" });
    return `${dow} || ${dayStart} ${monthStart} − ${dayEnd} ${monthEnd}`;
  }
  // mois et année
  const month = start.toLocaleString("fr-FR", { month: "short" });
  const year = start.getFullYear();
  return `${month} || ${year}`;
}

/** Étiquette deux lignes pour un bucket du graphique. */
function fmtBucketLabel(bucket, range) {
  if (!bucket) return "—";
  if (range === "day") {
    // Format: "HH:MM" (e.g., "14:30") -> "HH || MM"
    const label = bucket.label || bucket.short || "";
    if (label.includes(":")) {
      const parts = label.split(":");
      if (parts.length === 2) {
        return `${parts[0]}h || ${parts[1]}`;
      }
    }
    return label;
  }
  if (range === "week") {
    // Format: "Weekday DD/MM HHh" (e.g., "lundi 06/11 14h") -> "Weekday DD/MM || HHh"
    // short: "Day.HHh" (e.g., "lun.14h") -> "Day. || HHh"
    const label = bucket.short || bucket.label || "";
    if (label.includes(".")) {
      const parts = label.split(".");
      if (parts.length === 2) {
        return `${parts[0]}. || ${parts[1]}`;
      }
    }
    if (label.includes(" ")) {
      const parts = label.split(" ");
      if (parts.length >= 3) {
        return `${parts[0]} ${parts[1]} || ${parts[2]}`;
      }
    }
    return label;
  }
  if (range === "month") {
    // Format: "DD/MM HHh" (e.g., "06/11 14h") -> "DD/MM || HHh"
    // short: "DD HHh" (e.g., "06 14h") -> "DD || HHh"
    const label = bucket.short || bucket.label || "";
    if (label.includes(" ")) {
      const parts = label.split(" ");
      if (parts.length === 2) {
        return `${parts[0]} || ${parts[1]}`;
      }
    }
    return label;
  }
  return bucket.label || bucket.short || "";
}

/* ------------------------------------------------------- consommation */

async function loadEnergy(refresh = false) {
  if (!root) return;
  const host = root.querySelector("#medEnergyContent");
  if (!host) return;

  const id = ++energyRequestId;
  host.innerHTML = `<div class="card card-pad">
    <div class="boot" style="min-height:160px"><span class="spinner"></span><p>Chargement de la consommation…</p></div>
  </div>`;

  const isNav = energyView !== "year";
  try {
    const payload = await get(
      `/api/energy${query({
        view: energyView,
        // Les vues jour, semaine et mois sont ancrées sur un mois + un
        // jour : c'est ce couple qui pilote la navigation par flèches /
        // glisser (en vue mois, seuls le mois et l'année de la date
        // comptent ; en vue semaine, le mois et le jour du mois).
        month: isNav ? energyMonth : undefined,
        day: isNav && !energyInitial ? energyDay : undefined,
        // Nombre de périodes affichées (jour, semaine, mois) : 5, 7 ou 12.
        periods: isNav ? periodCount : undefined,
        // Option « à date » : coupe les autres années à la dernière conso.
        as_of: energyAsOf ? 1 : undefined,
        // Synchro manuelle : force l'appel à Enedis au lieu du cache de 3 h.
        refresh: refresh ? 1 : undefined,
      })}`
    );
    if (id !== energyRequestId) return;
    energyPayload = payload;
    energyInitial = false;
    // Synchronise energyDay/energyMonth avec la fenêtre réellement affichée
    // pour éviter toute désynchronisation lors de la navigation (la fenêtre
    // peut finir dans un autre mois que celui demandé).
    if (payload?.ok && payload.view === "day" && payload.window?.end) {
      const endMonth = payload.window.end_month || payload.month;
      const now = new Date();
      let year = now.getFullYear();
      if (endMonth > now.getMonth() + 1) year -= 1;
      energyDay = payload.window.end_iso
        ? payload.window.end_iso
        : isoDay(new Date(year, endMonth - 1, payload.window.end));
      energyMonth = endMonth;
      writePref("stats.energyDay", energyDay);
      writePref("stats.energyMonth", energyMonth);
    }
    paintEnergy(payload);
  } catch (err) {
    if (id !== energyRequestId) return;
    host.innerHTML = `<div class="card card-pad">
      <div class="hint is-bad">${escapeHtml(err.message)}</div>
      <button class="btn btn-sm mt-2" type="button" id="energyRetry">${icon("refresh", 15)} Réessayer</button>
    </div>`;
    root.querySelector("#energyRetry")?.addEventListener("click", loadEnergy);
    toastError(err);
  }
}

function paintEnergy(payload) {
  const host = root?.querySelector("#medEnergyContent");
  if (!host) return;

  energyPayload = payload;
  const ok = Boolean(payload?.ok);
  const summary = payload?.summary || {};
  const isNav = energyView !== "year";
  const [prevLabel, nextLabel] = {
    day: ["Jours précédents", "Jours suivants"],
    week: ["Semaines précédentes", "Semaines suivantes"],
    month: ["Mois précédents", "Mois suivants"],
  }[energyView] || ["Précédent", "Suivant"];

  // Le mois est placé entre les deux flèches : on change de bloc (7 jours,
  // 7 semaines ou 7 mois) sans quitter le sélecteur, et le libellé de
  // période reste lisible juste en dessous.
  const nav = isNav
    ? `<div class="energy-nav">
        <button class="icon-btn" type="button" id="energyPrev" aria-label="${prevLabel}"${navDisabled(payload, -1) ? " disabled" : ""}>${icon("chevron-left", 18)}</button>
        <label class="energy-month">
          <span class="sr-only">Mois</span>
          <select class="select" id="energyMonth">
            ${MONTHS.map(
              (label, index) =>
                `<option value="${index + 1}"${index + 1 === energyMonth ? " selected" : ""}>${label}</option>`
            ).join("")}
          </select>
        </label>
        <button class="icon-btn" type="button" id="energyNext" aria-label="${nextLabel}"${navDisabled(payload, 1) ? " disabled" : ""}>${icon("chevron-right", 18)}</button>
      </div>
      <div class="energy-period tiny muted">${escapeHtml(periodNavLabel(payload))}</div>`
    : "";

  const controls = `<div class="row-between wrap" style="gap:10px">
    <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
      <div class="segmented" id="energyView">
        ${ENERGY_VIEWS.map(
          ([key, label]) =>
            `<button type="button" data-energy-view="${key}" class="${key === energyView ? "is-active" : ""}">${label}</button>`
        ).join("")}
      </div>
      ${
        isNav
          ? `<div class="segmented" id="energyPeriods" title="Nombre de périodes affichées">
              ${PERIOD_COUNTS.map(
                (count) =>
                  `<button type="button" data-period-count="${count}" class="${count === periodCount ? "is-active" : ""}">${count}</button>`
              ).join("")}
            </div>`
          : ""
      }
      <span class="row" style="gap:6px;align-items:center">
        <label class="switch" title="Arrête la comparaison des autres années à la dernière date de conso de l'année en cours (ex. 16 nov). Vues Semaine, Mois, Année.">
          <input type="checkbox" id="energyAsOf"${energyAsOf ? " checked" : ""}>
          <span class="track"></span>
        </label>
        <span class="tiny muted">À date</span>
      </span>
    </div>
    ${
      isNav
        ? `<span class="tiny muted energy-swipe-hint">${icon("calendar-days", 14)} Glisser sur le graphique</span>`
        : ""
    }
  </div>
  ${nav}`;

  let body = "";
  if (!ok) {
    const hint = payload?.error || "Consommation indisponible.";
    const action =
      payload?.enabled === false || payload?.configured === false
        ? `<a class="btn btn-sm mt-2" href="#/settings">Ouvrir les réglages</a>`
        : "";
    body = `<div class="empty" style="padding:24px 12px">
      <span class="empty-icon">${icon("zap", 22)}</span>
      <strong>Consommation électrique</strong>
      <p>${escapeHtml(hint)}</p>
      ${action}
    </div>`;
  } else {
    const series = payload.series || [];
    const labels = payload.labels || [];
    const hasByYear = Array.isArray(summary.by_year) && summary.by_year.length;
    const outdoor = Array.isArray(payload.outdoor_temp) ? payload.outdoor_temp : null;
    const hasOutdoor = outdoor && outdoor.some((s) => Array.isArray(s.values) && s.values.some((v) => Number.isFinite(v)));
  // Clés distinctes des barres (années) pour que masquer une T° ext. ne masque
  // pas la barre de la même année, et vice-versa.
  const outdoorChart = hasOutdoor
    ? outdoor.map((s) => ({ ...s, key: `temp-${s.key || s.label}` }))
    : null;
  const tempLegend = hasOutdoor
    ? outdoor.map((s) => ({ key: `temp-${s.key || s.label}`, label: `T° ext. ${s.label || s.key || ""}`.trim(), color: s.color || "var(--warn, #f59e0b)" }))
    : [];
    const legendItems = [...series, ...tempLegend];
    body = `
      ${barChart({
        labels,
        series,
        height: 280,
        unit: "kWh",
        ariaLabel: "Consommation électrique",
        outdoor: hasOutdoor ? outdoorChart : null,
      })}
      ${chartLegend(legendItems)}
      ${hasByYear ? energyTable(payload) : energyKpiGrid(summary)}
      <p class="hint mt-2">
        Source ${escapeHtml(payload.source || "fournisseur d'énergie")}${
          payload.last_date ? ` · dernière donnée ${fmtDate(payload.last_date)}` : ""
        } · ${payload.days || 0} jour(s) en mémoire.
        ${payload.warning ? `<br><span class="is-bad">Données locales : ${escapeHtml(String(payload.warning))}</span>` : ""}
      </p>
    `;
  }

  host.innerHTML = `<div class="card">
    <div class="card-head">
      <div>
        <div class="card-title">${icon("zap", 18)} Consommation électrique</div>
        <div class="card-sub">${escapeHtml(energySubtitle(payload))}</div>
      </div>
      <div class="row" style="gap:8px;align-items:center">
        <span class="pill ${ok ? "pill-ok" : "pill-ghost"}">${ok ? "kWh" : "hors ligne"}</span>
        <button class="icon-btn" type="button" id="energyRefresh" aria-label="Synchroniser maintenant" title="Synchroniser maintenant">${icon("refresh", 16)}</button>
      </div>
    </div>
    <div class="card-body">
      ${controls}
      <div style="margin-top:12px">${body}</div>
    </div>
  </div>`;

  host.querySelectorAll("[data-energy-view]").forEach((button) => {
    button.addEventListener("click", () => {
      energyView = button.dataset.energyView;
      energyInitial = true;
      writePref("stats.energyView", energyView);
      // La vue mois déplace energyDay dans le temps (année incluse) : en
      // revenant aux vues jour / semaine, on repart sur l'année courante.
      const date = parseDate(energyDay);
      if (date && date.getFullYear() !== new Date().getFullYear()) {
        energyDay = defaultEnergyDay(energyMonth);
        writePref("stats.energyDay", energyDay);
      }
      loadEnergy();
    });
  });

  host.querySelectorAll("[data-period-count]").forEach((button) => {
    button.addEventListener("click", () => {
      const next = Number(button.dataset.periodCount);
      if (!PERIOD_COUNTS.includes(next) || next === periodCount) return;
      periodCount = next;
      writePref("statsPeriodCount", periodCount);
      host.querySelectorAll("[data-period-count]").forEach((item) => {
        item.classList.toggle(
          "is-active",
          Number(item.dataset.periodCount) === periodCount
        );
      });
      loadEnergy();
    });
  });

  host.querySelector("#energyAsOf")?.addEventListener("change", (event) => {
    energyAsOf = event.target.checked;
    writePref("stats.energyAsOf", energyAsOf ? "1" : "0");
    loadEnergy();
  });

  host.querySelector("#energyMonth")?.addEventListener("change", (event) => {
    energyMonth = Number(event.target.value) || new Date().getMonth() + 1;
    energyInitial = true;
    // Ouvre la fin du mois choisi (les 7 derniers jours disponibles), plutôt
    // que le 1er qui ne montrait qu'une journée.
    energyDay = defaultEnergyDay(energyMonth);
    writePref("stats.energyMonth", energyMonth);
    writePref("stats.energyDay", energyDay);
    loadEnergy();
  });

  host.querySelector("#energyPrev")?.addEventListener("click", () => shiftEnergy(-1));
  host.querySelector("#energyNext")?.addEventListener("click", () => shiftEnergy(1));
  // La synchro automatique n'a lieu qu'à 3 h : ce bouton permet de forcer
  // une actualisation manuelle à tout moment.
  host.querySelector("#energyRefresh")?.addEventListener("click", () => loadEnergy(true));

  const barWrap = host.querySelector(".chart-wrap");
  if (barWrap) {
    // Clic sur une barre : tableau des années pour la période cliquée.
    // Vue Année : chaque barre ne porte qu'une entrée, ce qui faisait basculer
    // la bulle en affichage simple. On réutilise le tableau complet (une ligne
    // par année) pour retrouver le même contenu qu'en vue mois/semaine.
    let barTable = payload?.tooltip;
    if (energyView === "year" && barTable && Array.isArray(barTable.rows)) {
      const allRows = barTable.rows.flat();
      if (allRows.length > 1) {
        barTable = {
          labels: barTable.labels,
          rows: barTable.rows.map(() => allRows),
        };
      }
    }
    attachBarTooltip(barWrap, { unit: "kWh", table: barTable });
    // En vue jour / semaine / mois, un glisser horizontal sur la courbe
    // change de bloc — même geste qu'un défilement en restant appuyé.
    if (isNav) attachEnergyDrag(barWrap);
  }
  bindChartLegend(host, hiddenEnergySeries);
}

/* ------------------------------------------------ navigation consommation */

function defaultEnergyDay(month) {
  const now = new Date();
  if (Number(month) === now.getMonth() + 1) return isoDay(now);
  const last = new Date(now.getFullYear(), Number(month), 0).getDate();
  return isoDay(new Date(now.getFullYear(), Number(month) - 1, last));
}

function shiftEnergy(direction) {
  if (energyView === "week") shiftEnergyWeek(direction);
  else if (energyView === "month") shiftEnergyMonth(direction);
  else if (energyView === "day") shiftEnergyDay(direction * periodCount);
}

function shiftEnergyWeek(direction) {
  // On change de semaine de référence (±1 semaine) : le bloc de 7
  // semaines affiché la suit.
  const window_ = energyPayload?.window;
  const base = parseDate(window_?.ref_iso || window_?.start_iso);
  if (!base || !window_) return;

  let target = addDays(base, direction * 7);
  const first = parseDate(window_.first_iso);
  const limit = parseDate(window_.limit_iso);
  if (first && target < first) target = first;
  if (limit && target > limit) target = limit;

  const iso = isoDay(target);
  if (iso === window_.ref_iso) return;
  energyDay = iso;
  energyMonth = target.getMonth() + 1;
  writePref("stats.energyDay", energyDay);
  writePref("stats.energyMonth", energyMonth);
  loadEnergy();
}

function shiftEnergyMonth(direction) {
  // On change de mois de référence (±1 mois) : le bloc de 7 mois la suit.
  // energyDay porte l'année (la navigation peut franchir le 1er janvier).
  const window_ = energyPayload?.window;
  const current = parseDate(energyDay) || new Date();
  const target = new Date(
    current.getFullYear(),
    current.getMonth() + direction,
    1
  );
  const key = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}`;
  // Bornes de navigation calculées par le serveur (YYYY-MM).
  if (window_?.first && key < window_.first) return;
  if (window_?.limit && key > window_.limit) return;
  energyMonth = target.getMonth() + 1;
  energyDay = isoDay(target);
  writePref("stats.energyMonth", energyMonth);
  writePref("stats.energyDay", energyDay);
  loadEnergy();
}

function shiftEnergyDay(delta) {
  // Fenêtre glissante de 7 jours : chaque cran décale la fin de fenêtre de
  // 7 jours. On ancre sur la date ISO renvoyée par le serveur, ce qui
  // permet de traverser les mois et les années sans saut.
  const window_ = energyPayload?.window;
  const anchor =
    parseDate(window_?.end_iso) || parseDate(energyDay) || new Date();
  const target = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() + delta
  );
  energyMonth = target.getMonth() + 1;
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const day = Math.min(Math.max(target.getDate(), 1), lastDay);
  energyDay = isoDay(new Date(target.getFullYear(), target.getMonth(), day));
  writePref("stats.energyMonth", energyMonth);
  writePref("stats.energyDay", energyDay);
  loadEnergy();
}

function navDisabled(payload, direction) {
  const window_ = payload?.window;
  if (!window_) return true;
  if (payload.view === "week" || payload.view === "month") {
    // Navigation libre : on peut toujours se déplacer ; le serveur borne
    // la cible via first/limit si elle dépasse la plage disponible.
    return false;
  }
  if (payload.view === "day") {
    // Fenêtre glissante de 7 jours : on s'arrête au début de l'historique
    // et à aujourd'hui (aucun jour futur).
    if (direction < 0) {
      return !window_.first_iso || window_.end_iso <= window_.first_iso;
    }
    return !window_.limit_iso || window_.end_iso >= window_.limit_iso;
  }
  return false;
}

function periodNavLabel(payload) {
  const window_ = payload?.window;
  if (!window_) return "";
  if (payload.view === "week") return window_.label || "";
  if (payload.view === "month") return window_.label || "";
  if (payload.view === "day") return dayWindowLabel(window_, energyDay);
  return "";
}

function attachEnergyDrag(wrap) {
  wrap.classList.add("is-draggable");
  // Seuil volontairement court : sur un téléphone, un glisser de 3 cm doit
  // suffire. Le geste reste horizontal uniquement pour laisser le
  // défilement vertical de la page (touch-action: pan-y).
  const threshold = 30;
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let tracking = false;
  let moved = false;

  const finish = () => {
    tracking = false;
    wrap.classList.remove("is-dragging");
  };

  wrap.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    tracking = true;
    moved = false;
    lastDx = 0;
    startX = event.clientX;
    startY = event.clientY;
    wrap.classList.add("is-dragging");
    try {
      wrap.setPointerCapture(event.pointerId);
    } catch {
      /* capture non disponible (ancien WebView) : on continue sans */
    }
  });

  wrap.addEventListener("pointermove", (event) => {
    if (!tracking) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    lastDx = dx;
    if (!moved) {
      // On ne prend la main que sur un geste franchement horizontal :
      // le défilement vertical de la page reste possible.
      if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
      moved = true;
    }
    if (Math.abs(dx) >= threshold) {
      finish();
      shiftEnergy(dx < 0 ? 1 : -1);
    }
  });

  wrap.addEventListener("pointerup", () => {
    // Repli : un glisser un peu court mais net est quand même pris en compte.
    if (tracking && moved && Math.abs(lastDx) >= 20) {
      finish();
      shiftEnergy(lastDx < 0 ? 1 : -1);
      return;
    }
    finish();
  });
  wrap.addEventListener("pointercancel", finish);
  wrap.addEventListener("pointerleave", () => {
    if (tracking && !moved) finish();
  });
  // Un glisser ne doit pas déclencher le clic de barre (info) à la fin.
  wrap.addEventListener(
    "click",
    (event) => {
      if (!moved) return;
      event.preventDefault();
      event.stopPropagation();
      moved = false;
    },
    true
  );
}

function energyTable(payload) {
  const summary = payload.summary || {};
  const rows = summary.by_year || [];
  if (!rows.length) return "";

  const view = payload.view;
  const window_ = payload.window || null;
  const firstHeader = {
    week: "Semaines",
    day: "Jour",
    month: "Mois",
    year: "Année",
  }[view] || "Période";
  const valueHeader =
    view === "week" || view === "month"
      ? "Total période"
      : view === "day"
        ? "Conso jour"
        : "Consommation";
  const partial = summary.partial
    ? `<p class="hint mt-2">Totaux à date : l’année en cours n’est pas terminée, la comparaison porte sur la même période.</p>`
    : "";

  return `<div class="energy-table-wrap">
    <table class="stats-table energy-table">
      <thead>
        <tr><th>${firstHeader}</th><th>${valueHeader}</th><th>Écart N-1</th></tr>
      </thead>
      <tbody>
        ${rows
          .map((row) => {
            const delta = row.delta_pct;
            return `<tr>
              <td class="energy-period-cell">${periodRowLabel(view, row.year, window_)}</td>
              <td>${row.kwh === null || row.kwh === undefined ? "—" : `${fmtNumber(row.kwh, 0)} kWh`}</td>
              <td>${delta === null || delta === undefined ? "—" : `${delta > 0 ? "+" : ""}${fmtNumber(delta, 1)} %`}</td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>
    ${partial}
  </div>`;
}

function periodRowLabel(view, year, window_) {
  if (view === "week" && window_) {
    return `<span class="period-name">${escapeHtml(window_.label || `Semaine ${window_.iso_week || ""}`)}</span><span class="period-year">${year}</span>`;
  }
  if (view === "month" && window_) {
    return `<span class="period-name">${escapeHtml(window_.range_label || window_.label || "")}</span><span class="period-year">${year}</span>`;
  }
  if (view === "day" && window_) {
    return `<span class="period-name">${escapeHtml(dayWindowLabel(window_, energyDay, year))}</span><span class="period-year">${year}</span>`;
  }
  return `<span class="period-name">${year}</span>`;
}

function energyKpiGrid(summary) {
  const delta = summary.delta_pct;
  return `<div class="kpi-grid">
    ${kpi(
      "zap",
      summary.label || `Année ${summary.year ?? ""}`,
      summary.total_kwh === null || summary.total_kwh === undefined
        ? "—"
        : `${fmtNumber(summary.total_kwh, 1)} kWh`,
      `${summary.days || 0} jour(s) relevés`
    )}
    ${kpi(
      "history",
      summary.previous_label || `Année ${summary.previous_year ?? ""}`,
      summary.previous_kwh === null || summary.previous_kwh === undefined
        ? "—"
        : `${fmtNumber(summary.previous_kwh, 1)} kWh`,
      "même période"
    )}
    ${kpi(
      delta !== null && delta !== undefined && delta > 0 ? "trending-up" : "trending-down",
      "Écart",
      delta === null || delta === undefined ? "—" : `${delta > 0 ? "+" : ""}${fmtNumber(delta, 1)} %`,
      "année sur année"
    )}
  </div>`;
}

function dayWindowLabel(window_, energyDayIso, year = null) {
  if (!window_) return "";
  // Hors comparaison par année, on affiche les dates réelles renvoyées par
  // le serveur (la fenêtre peut traverser un mois ou une année).
  if (!year) {
    const startIso = parseDate(window_.start_iso);
    const endIso = parseDate(window_.end_iso);
    if (startIso && endIso) {
      if (startIso.getTime() === endIso.getTime()) {
        return fmtDate(endIso, { day: "numeric", month: "long" });
      }
      const opts =
        startIso.getFullYear() === endIso.getFullYear()
          ? { day: "numeric", month: "short" }
          : { day: "numeric", month: "short", year: "numeric" };
      return `${fmtDate(startIso, opts)} → ${fmtDate(endIso, opts)}`;
    }
  }
  const date = parseDate(energyDayIso) || new Date();
  const displayYear = year ?? date.getFullYear();
  const startMonth = (window_.start_month || window_.month || energyMonth || 1) - 1;
  const endMonth = (window_.end_month || window_.month || energyMonth || 1) - 1;
  const start = new Date(displayYear, startMonth, window_.start);
  const end = new Date(displayYear, endMonth, window_.end);
  if (window_.start === window_.end) {
    return fmtDate(start, { day: "numeric", month: "long" });
  }
  return `${fmtDate(start)} → ${fmtDate(end)}`;
}

function energySubtitle(payload) {
  if (!payload) return "";
  const view = payload.view_label || "Mois";
  if (payload.view === "day") {
    return `${view} · ${payload.month_label || ""} · comparaison par année`;
  }
  if (payload.view === "week") {
    const label = payload.window?.label || view;
    return `${label} · comparaison par année`;
  }
  if (payload.view === "year") return `${view} · ${payload.as_of ? "total à date" : "année complète"} · comparaison par année`;
  return `${view} · comparaison par année`;
}
