// Graphiques SVG autonomes (aucune librairie, aucun canvas).

import { escapeHtml, fmtNumber } from "./utils.js";

const W = 760;

// Détection tactile / largeurs étroites : utilisée pour agrandir les axes
const TOUCH = typeof matchMedia === "function" && matchMedia("(max-width: 900px), (pointer: coarse)").matches;
const K = TOUCH ? 2.9 : 1;
const primaryFont = Math.round(10.5 * K * 10) / 10;
const secondaryFont = Math.round(9.5 * K * 10) / 10;
const M = {
  top: TOUCH ? Math.round(primaryFont + 14) : 16,
  right: 14,
  bottom: TOUCH ? 70 : 30,
  left: TOUCH ? 76 : 42,
};

function niceMax(value, divisions = 4) {
  if (!(value > 0)) return 1;
  const rough = value / divisions;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10]
    .map((factor) => factor * power)
    .find((candidate) => candidate >= rough) || 10 * power;
  return step * divisions;
}

/**
 * Pas des labels d'abscisses : ne garde que ceux qui tiennent reellement
 * dans la largeur disponible, avec un plancher de 3 labels affiches.
 */
function splitLabel(label) {
  const raw = String(label ?? "");
  // Stats uses " || " as separator; memory ticks use "|".
  if (raw.includes("||")) return raw.split("||").map((part) => part.trim());
  if (raw.includes("|")) return raw.split("|").map((part) => part.trim());
  return [raw];
}

export function computeLabelStep({
  count = 0,
  labels = [],
  innerW = 0,
  primaryFont = 10.5,
  secondaryFont = 9.5,
  maxLabels = 12,
} = {}) {
  const longest = labels.reduce(
    (m, l) => Math.max(m, ...splitLabel(l).map((p) => p.length)),
    0
  );
  const estLabelW = Math.max(longest * primaryFont * 0.62, secondaryFont * 4) + 16;
  const fit = Math.max(3, Math.floor(innerW / estLabelW));
  const effectiveMax = Math.max(3, Math.min(maxLabels, fit));
  return Math.max(1, Math.ceil(count / effectiveMax));
}

/**
 * Courbes multi-series.
 * series: [{ key, label, color, values: (number|null)[], dashed?, area?, y2? }]
 *   y2: true => trace sur l'axe droit (secondes unites, ex. degC vs %)
 * unit: unite axe gauche
 * unit2: unite axe droit (par defaut egale a unit)
 * xs: horodatages (epoch ms) alignes sur les series. Fourni, l'axe X devient
 *   proportionnel au temps (les trous ne sont plus ecrases). Absent = indexe.
 * xTicks: [{ i, label }] libelles d'abscisse explicites (indices dans xs/labels).
 */
export function lineChart({
  series = [],
  labels = [],
  height = 240,
  unit = "?C",
  unit2 = null,
  yMin = null,
  yMax = null,
  y2Min = null,
  y2Max = null,
  showPoints = false,
  ariaLabel = "Graphique des temp?ratures",
  xs = null,
  xTicks = null,
} = {}) {
  const visible = series.filter((item) => Array.isArray(item.values) && item.values.length);

  const y1Series = visible.filter((item) => item.y2 !== true);
  const y2Series = visible.filter((item) => item.y2 === true);

  const all1 = y1Series.flatMap((item) => item.values).filter((value) => Number.isFinite(value));
  const all2 = y2Series.flatMap((item) => item.values).filter((value) => Number.isFinite(value));

  if (!all1.length && !all2.length) {
    return `<div class="empty" style="padding:28px 12px">
      <p>Aucune mesure sur cette p?riode.</p>
    </div>`;
  }

  const H = height;
  const M_right = y2Series.length ? (TOUCH ? 88 : 42) : 14;
  const innerW = W - M.left - M_right;
  const innerH = H - M.top - M.bottom;

  // --- axe gauche (y1) ---
  let hasY1 = all1.length > 0;
  let min1 = hasY1 ? (yMin === null ? Math.min(...all1) : yMin) : 0;
  let max1 = hasY1 ? (yMax === null ? Math.max(...all1) : yMax) : 1;
  if (hasY1) {
    if (max1 - min1 < 2) {
      const center = (max1 + min1) / 2;
      min1 = center - 1;
      max1 = center + 1;
    }
    const padding = (max1 - min1) * 0.12;
    min1 -= padding;
    max1 += padding;
  }
  const y1 = (value) => M.top + innerH - ((value - min1) / (max1 - min1)) * innerH;

  // --- axe droit (y2) ---
  let hasY2 = all2.length > 0;
  let min2 = hasY2 ? (y2Min === null ? Math.min(...all2) : y2Min) : 0;
  let max2 = hasY2 ? (y2Max === null ? Math.max(...all2) : y2Max) : 1;
  if (hasY2) {
    if (max2 - min2 < 2) {
      const center = (max2 + min2) / 2;
      min2 = center - 1;
      max2 = center + 1;
    }
    const padding = (max2 - min2) * 0.12;
    min2 -= padding;
    max2 += padding;
  }
  const y2 = (value) => M.top + innerH - ((value - min2) / (max2 - min2)) * innerH;

  const unitRight = unit2 || unit;

  const count = Math.max(labels.length, ...visible.map((item) => item.values.length), 2);

  // X position: default = evenly spaced by index (original behavior).
  // Only use time-proportional layout when valid timestamps are provided.
  let x = (index) => M.left + (innerW * index) / Math.max(1, count - 1);
  if (Array.isArray(xs) && xs.length >= 2) {
    const stamps = xs.slice(0, count).map((value) => Number(value));
    const finite = stamps.filter((value) => Number.isFinite(value));
    if (finite.length >= 2) {
      const firstStamp = finite[0];
      const lastStamp = finite[finite.length - 1];
      if (lastStamp > firstStamp) {
        x = (index) => {
          const stamp = stamps[index];
          const clamped = Number.isFinite(stamp)
            ? Math.min(Math.max(stamp, firstStamp), lastStamp)
            : firstStamp;
          return M.left + (innerW * (clamped - firstStamp)) / (lastStamp - firstStamp);
        };
      }
    }
  }

  const gridCount = 4;
  let grid = "";

  // Graduations et labels axe gauche
  if (hasY1) {
    for (let i = 0; i <= gridCount; i += 1) {
      const value = min1 + ((max1 - min1) * i) / gridCount;
      const py = y1(value);
      grid += `<line x1="${M.left}" y1="${py.toFixed(1)}" x2="${W - M_right}" y2="${py.toFixed(1)}" stroke="var(--line)" stroke-width="1" stroke-dasharray="${i === 0 ? "0" : "3 5"}" opacity="0.8"/>`;
      grid += `<text x="${M.left - 8}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-size="${primaryFont}" fill="var(--faint)">${fmtNumber(value, Number.isInteger(value) ? 0 : 1)}</text>`;
    }
    grid += `<text x="${M.left - 8}" y="${Math.round(primaryFont * 0.8) + 2}" text-anchor="end" font-size="${primaryFont}" fill="var(--faint)">${unit}</text>`;
  }

  // Graduations et labels axe droit
  if (hasY2) {
    const rightX = W - M_right + 6;
    for (let i = 0; i <= gridCount; i += 1) {
      const value = min2 + ((max2 - min2) * i) / gridCount;
      const py = y2(value);
      grid += `<text x="${rightX}" y="${(py + 3.5).toFixed(1)}" text-anchor="start" font-size="${primaryFont}" fill="var(--faint)">${fmtNumber(value, Number.isInteger(value) ? 0 : 1)}${unitRight}</text>`;
    }
  }

  const textFont = primaryFont;
  const tspanFont = secondaryFont;
  const xLabel = (index, label) => {
    const parts = splitLabel(label);
    if (parts.length > 1) {
      const [line1, line2] = parts;
      const line1Y = TOUCH ? H - M.bottom + Math.round(0.72 * primaryFont) + 4 : H - 20;
      return `<text x="${x(index).toFixed(1)}" y="${line1Y}" text-anchor="middle" font-size="${textFont}" fill="var(--faint)">${escapeHtml(line1)}<tspan x="${x(index).toFixed(1)}" dy="${TOUCH ? Math.round(0.9 * secondaryFont) : 12}" font-size="${tspanFont}">${escapeHtml(line2)}</tspan></text>`;
    }
    return `<text x="${x(index).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="${textFont}" fill="var(--faint)">${escapeHtml(String(label ?? ""))}</text>`;
  };

  let xLabels = "";
  if (Array.isArray(xTicks) && xTicks.length) {
    for (const tick of xTicks) {
      const label = tick?.label;
      const index = Number(tick?.i);
      if (label === undefined || label === null || label === "") continue;
      if (!Number.isInteger(index) || index < 0 || index >= count) continue;
      xLabels += xLabel(index, label);
    }
  } else {
    const step = computeLabelStep({
      count,
      labels,
      innerW,
      primaryFont,
      secondaryFont,
      maxLabels: 8,
    });
    let lastLabel = null;
    for (let i = 0; i < count; i += step) {
      const label = labels[i];
      if (label === undefined) continue;
      if (label === lastLabel) continue;
      lastLabel = label;
      xLabels += xLabel(i, label);
    }
  }

  let paths = "";
  let points = "";

  for (const item of visible) {
    const color = item.color || "var(--primary)";
    const useY2 = item.y2 === true;
    const yf = useY2 ? y2 : y1;

    const drawn = [];
    item.values.forEach((value, index) => {
      if (Number.isFinite(value)) drawn.push({ x: x(index), y: yf(value) });
    });

    if (!drawn.length) continue;

    if (drawn.length === 1) {
      points += `<circle cx="${drawn[0].x.toFixed(1)}" cy="${drawn[0].y.toFixed(1)}" r="2.8" fill="${color}" data-series="${escapeHtml(item.key)}" class="chart-series"/>`;
      continue;
    }

    if (item.area !== false && item.key === visible[0]?.key && !useY2) {
      const first = drawn[0].x.toFixed(1);
      const last = drawn[drawn.length - 1].x.toFixed(1);
      const base = y1(Math.max(min1, Math.min(max1, min1)));
      paths += `<path d="M ${first} ${base} L ${drawn.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L ")} L ${last} ${base} Z" fill="${color}" opacity="0.09" data-series="${escapeHtml(item.key)}" class="chart-series"/>`;
    }

    let d;
    if (item.step) {
      d = `M ${drawn[0].x.toFixed(1)} ${drawn[0].y.toFixed(1)}`;
      for (let i = 1; i < drawn.length; i += 1) {
        d += ` H ${drawn[i].x.toFixed(1)} V ${drawn[i].y.toFixed(1)}`;
      }
    } else {
      d = `M ${drawn.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L ")}`;
    }
    // Serie en escalier : coins nets pour un vrai step-after.
    const strokeShape = item.step
      ? 'shape-rendering="crispEdges" stroke-linejoin="miter" stroke-linecap="butt"'
      : 'stroke-linejoin="round" stroke-linecap="round"';
    paths += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" ${strokeShape} ${item.dashed ? 'stroke-dasharray="5 5"' : ""} data-series="${escapeHtml(item.key)}" class="chart-series"/>`;
  }

  return `<div class="chart-wrap">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(ariaLabel)}"
      data-chart-left="${M.left}" data-chart-innerw="${innerW}" data-chart-count="${count}"
      data-chart-width="${W}" data-chart-height="${H}">
      ${grid}
      ${paths}
      ${points}
      ${xLabels}
    </svg>
  </div>`;
}

export function barChart({
  labels = [],
  series = [],
  height = 260,
  unit = "kWh",
  maxLabels = 12,
  ariaLabel = "Graphique en barres",
  outdoor = null,
  stacked = false,
} = {}) {
  const visible = series.filter(
    (item) => Array.isArray(item.values) && item.values.length
  );
  const all = visible.flatMap((item) => item.values).filter((value) => Number.isFinite(value));

  if (!all.length) {
    return `<div class="empty" style="padding:28px 12px">
      <p>Aucune donnée sur cette période.</p>
    </div>`;
  }

  const tempSeries = Array.isArray(outdoor)
    ? outdoor.filter((s) => Array.isArray(s?.values))
    : (outdoor && Array.isArray(outdoor.values) ? [outdoor] : []);
  const tempNums = tempSeries.flatMap((s) => s.values).filter((value) => Number.isFinite(value));
  const hasTemp = tempNums.length > 0;
  const right = hasTemp ? 42 : M.right;

  const H = height;
  const count = Math.max(labels.length, ...visible.map((item) => item.values.length), 1);
  const svgWidth = count > 20 ? Math.max(W, count * 22) : W;
  const innerW = svgWidth - M.left - right;
  const innerH = H - M.top - M.bottom;
  // En mode empilé, la hauteur de l'axe doit suivre le CUMUL des séries de
  // chaque groupe : c'est la hauteur totale de la barre qui est comparée à
  // la graduation, pas la valeur d'une seule tranche.
  const scaleMax = stacked
    ? Math.max(
        ...Array.from({ length: count }, (_, index) =>
          visible.reduce((sum, item) => {
            const value = item.values[index];
            return sum + (Number.isFinite(value) ? value : 0);
          }, 0)
        )
      )
    : Math.max(...all);
  const max = niceMax(scaleMax);
  const groupW = innerW / count;
  const groupPad = Math.min(8, groupW * 0.16);
  const barGap = Math.min(3, groupW * 0.06);
  // Séries réellement présentes dans chaque groupe (une barre par série
  // non nulle) : permet de centrer les barres quand un groupe n'a qu'une
  // série (ex. vue Année : une barre par année), sans décaler les barres
  // vers la droite comme le faisait l'ancien offset global par série.
  const seriesByGroup = Array.from({ length: count }, () => []);
  visible.forEach((item, seriesIndex) => {
    item.values.forEach((value, index) => {
      if (Number.isFinite(value) && index >= 0 && index < count) {
        seriesByGroup[index].push(seriesIndex);
      }
    });
  });
  const maxBarsPerGroup = Math.max(1, ...seriesByGroup.map((group) => group.length));
  // Empilé : une seule barre par groupe, partagée en tranches verticales.
  const barW = stacked
    ? Math.max(1, groupW - groupPad * 2)
    : Math.max(
        1,
        (groupW - groupPad * 2 - barGap * (maxBarsPerGroup - 1)) / maxBarsPerGroup
      );
  const y = (value) => M.top + innerH - (value / max) * innerH;
  // Palette dédiée aux séries : N, N-1 et N-2 restent nettement distinctes
  // (vert, orange, violet, bleu…), en clair comme en sombre.
  const palette = [
    "var(--series-1)",
    "var(--series-2)",
    "var(--series-3)",
    "var(--series-4)",
    "var(--series-5)",
    "var(--series-6)",
  ];

  const gridCount = 4;
  let grid = "";
  const gridFont = primaryFont;
  for (let i = 0; i <= gridCount; i += 1) {
    const value = (max * i) / gridCount;
    const py = y(value);
    grid += `<line x1="${M.left}" y1="${py.toFixed(1)}" x2="${svgWidth - right}" y2="${py.toFixed(1)}" stroke="var(--line)" stroke-width="1" stroke-dasharray="${i === 0 ? "0" : "3 5"}" opacity="0.8"/>`;
    grid += `<text x="${M.left - 8}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-size="${gridFont}" fill="var(--faint)">${fmtNumber(value, Number.isInteger(value) ? 0 : 1)}</text>`;
  }

// Étiquette d'unité autonome au-dessus de la graduation du haut
grid += `<text x="${M.left - 8}" y="${Math.round(primaryFont * 0.8) + 2}" text-anchor="end" font-size="${primaryFont}" fill="var(--faint)">${unit}</text>`;

  let bars = "";
  // Empilage : on parcourt les séries dans l'ordre et on cumule la base de
  // chaque tranche, pour que les pièces s'empilent les unes sur les autres.
  const stackBase = Array.from({ length: count }, () => 0);
  visible.forEach((item, seriesIndex) => {
    if (!item.color) item.color = palette[seriesIndex % palette.length];
    item.values.forEach((value, index) => {
      if (!Number.isFinite(value)) return;
      const title = `${labels[index] ?? index} · ${item.label} : ${fmtNumber(value, 1)} ${unit}`;
      if (stacked) {
        const base = stackBase[index];
        const top = base + value;
        stackBase[index] = top;
        const yTop = y(top);
        const yBase = y(base);
        const barH = Math.max(0, yBase - yTop);
        const x = M.left + groupW * index + (groupW - barW) / 2;
        bars += `<rect class="chart-bar" x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="${item.color}" data-index="${index}" data-label="${escapeHtml(labels[index] ?? index)}" data-series="${escapeHtml(item.label)}" data-value="${Number(value)}" role="img" aria-label="${escapeHtml(title)}"><title>${escapeHtml(title)}</title></rect>`;
        return;
      }
      const barH = Math.max(0, innerH - (y(value) - M.top));
      const siblings = seriesByGroup[index] || [];
      const position = Math.max(0, siblings.indexOf(seriesIndex));
      const totalWidth = siblings.length * barW + (siblings.length - 1) * barGap;
      const groupStart = M.left + groupW * index + (groupW - totalWidth) / 2;
      const x = groupStart + position * (barW + barGap);
      bars += `<rect class="chart-bar" x="${x.toFixed(1)}" y="${(M.top + innerH - barH).toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="${item.color}" data-index="${index}" data-label="${escapeHtml(labels[index] ?? index)}" data-series="${escapeHtml(item.label)}" data-value="${Number(value)}" role="img" aria-label="${escapeHtml(title)}"><title>${escapeHtml(title)}</title></rect>`;
    });
  });

  let tempLayer = "";
  if (hasTemp) {
    let tMin = Math.min(...tempNums);
    let tMax = Math.max(...tempNums);
    if (tMax - tMin < 1) {
      const c = (tMax + tMin) / 2;
      tMin = c - 0.5;
      tMax = c + 0.5;
    }
    const tPad = (tMax - tMin) * 0.12;
    tMin -= tPad;
    tMax += tPad;
    const ty = (value) => M.top + innerH - ((value - tMin) / (tMax - tMin)) * innerH;
    const tUnit = (tempSeries[0] && tempSeries[0].unit) || "°C";
    for (let i = 0; i <= gridCount; i += 1) {
      const value = tMin + ((tMax - tMin) * i) / gridCount;
      const py = ty(value);
      tempLayer += `<text x="${svgWidth - right + 6}" y="${(py + 3.5).toFixed(1)}" text-anchor="start" font-size="${gridFont}" fill="var(--faint)">${fmtNumber(value, 0)}${tUnit}</text>`;
    }
    tempSeries.forEach((ts) => {
      const vals = Array.isArray(ts.values) ? ts.values : [];
      const color = ts.color || "var(--warn, #f59e0b)";
      const pts = [];
      for (let i = 0; i < count; i += 1) {
        const v = vals[i];
        if (!Number.isFinite(v)) continue;
        pts.push({ i, x: M.left + groupW * i + groupW / 2, y: ty(v), v });
      }
      if (pts.length >= 2) {
        const d = `M ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L ")}`;
        tempLayer += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity="0.95" data-series="${escapeHtml(ts.key || ts.label || "")}" class="chart-series"/>`;
      }
      for (const p of pts) {
        const title = `${labels[p.i] ?? ""} · ${ts.label || "Temp. ext."} : ${fmtNumber(p.v, 1)} ${tUnit}`;
        tempLayer += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.4" fill="${color}" data-series="${escapeHtml(ts.key || ts.label || "")}" class="chart-series"><title>${escapeHtml(title)}</title></circle>`;
      }
    });
  }

  const step = computeLabelStep({
    count,
    labels,
    innerW,
    primaryFont,
    secondaryFont,
    maxLabels,
  });
  let xLabels = "";
  const textFont = primaryFont;
  const tspanFont = secondaryFont;
  for (let i = 0; i < count; i += step) {
    const label = labels[i];
    if (label === undefined) continue;
    const x = M.left + groupW * i + groupW / 2;
    const parts = String(label).split("|");
    if (parts.length > 1) {
      const line1Y = TOUCH ? H - M.bottom + Math.round(0.72 * primaryFont) + 4 : H - 20;
      xLabels += `<text x="${x.toFixed(1)}" y="${line1Y}" text-anchor="middle" font-size="${textFont}" fill="var(--faint)">${escapeHtml(parts[0])}<tspan x="${x.toFixed(1)}" dy="${TOUCH ? Math.round(0.9 * secondaryFont) : 12}" font-size="${tspanFont}">${escapeHtml(parts[1])}</tspan></text>`;
    } else {
      xLabels += `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="${textFont}" fill="var(--faint)">${escapeHtml(label)}</text>`;
    }
  }

  const scroll = svgWidth > W ? " is-scroll" : "";
  return `<div class="chart-wrap${scroll}">
    <svg viewBox="0 0 ${svgWidth} ${H}" role="img" aria-label="${escapeHtml(ariaLabel)}"${scroll ? ` style="width:${svgWidth}px;max-width:none"` : ""}>
      ${grid}
      ${bars}
      ${tempLayer}
      ${xLabels}
    </svg>
  </div>`;
}

export function chartLegend(series = []) {
  return `<div class="chart-legend">${series
    .map(
      (item) =>
        `<span class="lg" data-key="${escapeHtml(item.key || item.label)}" style="--c:${item.color || "var(--primary)"}">${escapeHtml(item.label)}</span>`
    )
    .join("")}</div>`;
}

const TOOLTIP_DISMISS = "chart-tooltip:dismiss";
let tooltipDismissBound = false;
// Chaque bulle connaît son graphique : indispensable puisqu'elle vit dans
// <body> et non dans le conteneur du graphique.
const tooltipOwners = new WeakMap();

/** Supprime les bulles dont le graphique a été remplacé par un rendu. */
function purgeTooltips() {
  document.querySelectorAll(".chart-tooltip").forEach((tip) => {
    // Seules les bulles créées par attachBarTooltip sont suivies dans la
    // WeakMap : les autres (tooltip température, etc.) ne doivent pas être
    // supprimées.
    if (!tooltipOwners.has(tip)) return;
    const owner = tooltipOwners.get(tip);
    if (owner && owner.isConnected) return;
    tooltipOwners.delete(tip);
    tip.remove();
  });
}

/** Referme les bulles quand on touche ailleurs ou qu'on fait défiler la page. */
function bindTooltipDismiss() {
  if (tooltipDismissBound) return;
  tooltipDismissBound = true;

  const dismissAll = (event) => {
    document.querySelectorAll(".chart-tooltip").forEach((tip) => {
      if (!tip.style.display || tip.style.display === "none") return;
      if (event.type === "pointerdown" && tip.dataset.lineChart === "true"
        && tooltipOwners.get(tip)?.contains(event.target)) return;
      tip.dispatchEvent(new Event(TOOLTIP_DISMISS));
    });
  };

  // Un appui dans le graphique referme puis rouvre la bulle via l'écouteur
  // du graphique lui-même : le résultat reste la barre touchée.
  document.addEventListener("pointerdown", dismissAll, true);

  // La bulle est ancrée à une barre : on la referme dès que la page bouge.
  window.addEventListener("scroll", dismissAll, {
    passive: true,
    capture: true,
  });
}

/**
 * Tooltip interactif pour les barres d'un graphique en barres.
 * Affiche label, série et valeur au survol dans une fenêtre flottante
 * placée au-dessus de la barre cliquée.
 *
 * Au clic (ou appui), la bulle épingle un **tableau** de la période
 * cliquée — une ligne par année de la comparaison — quand le serveur
 * fournit ``table`` ({ labels, rows: [[{ label, value, days, color }]] })
 * et que plusieurs lignes sont utiles ; sinon elle garde l'affichage
 * simple.
 *
 * La bulle est ajoutée à <body> avec un positionnement fixe : aucun
 * conteneur qui défile, aucun `overflow` ni `backdrop-filter` d'un ancêtre
 * ne peut la rogner ou la cacher derrière la navigation.
 */
export function attachBarTooltip(wrap, { unit = "", table = null } = {}) {
  if (!wrap) return;
  bindTooltipDismiss();
  purgeTooltips();

  let tooltip = wrap.__chartTooltip;
  if (!tooltip || !tooltip.isConnected) {
    tooltip = document.createElement("div");
    tooltip.className = "chart-tooltip";
    tooltip.setAttribute("role", "tooltip");
    tooltip.style.position = "fixed";
    document.body.appendChild(tooltip);
    wrap.__chartTooltip = tooltip;
    tooltipOwners.set(tooltip, wrap);
  }

  let activeRect = null;
  let pinned = false;

  function place() {
    if (!activeRect || !tooltip.isConnected) return;
    // La bulle doit être mesurable avant d'être positionnée.
    tooltip.style.display = "block";

    const rect = activeRect.getBoundingClientRect();
    const width = tooltip.offsetWidth || 0;
    const height = tooltip.offsetHeight || 0;
    const pad = 8;

    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(pad, Math.min(left, Math.max(pad, window.innerWidth - width - pad)));

    // Juste au-dessus de la barre ; en dessous si le haut de l'écran manque.
    let top = rect.top - height - 10;
    if (top < pad) top = rect.bottom + 10;
    top = Math.max(pad, Math.min(top, Math.max(pad, window.innerHeight - height - pad)));

    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  // Lignes du tableau de la période cliquée (une ligne par année), telles
  // que calculées par le serveur — aucun total n'est recalculé ici.
  function tableRows(rect) {
    if (!table || !Array.isArray(table.rows)) return null;
    const index = Number(rect.dataset.index);
    if (!Number.isInteger(index)) return null;
    const rows = table.rows[index];
    return Array.isArray(rows) ? rows : null;
  }

  function tooltipTable(rows) {
    // En-tête et colonnes configurables (rétrocompatible : par défaut le
    // format « Année / Conso / Variation » du graphique électrique).
    const showVariation = table?.showVariation !== false;
    const head = Array.isArray(table?.head) && table.head.length
      ? table.head
      : ["Année", "Conso", "Variation"];
    const body = rows
      .map((row) => {
        const value =
          row.value === null || row.value === undefined
            ? "—"
            : `${fmtNumber(Number(row.value), 1)} ${unit}`.trim();
        const cells = `<td><span class="chart-tooltip-dot" style="background:${row.color || "var(--primary)"}"></span>${escapeHtml(row.label)}</td>
          <td class="num">${escapeHtml(value)}</td>`;
        if (!showVariation) return `<tr>${cells}</tr>`;
        const variation =
          row.variation === null || row.variation === undefined
            ? "—"
            : `${Number(row.variation) > 0 ? "+" : ""}${fmtNumber(Number(row.variation), 1)} %`;
        return `<tr>${cells}<td class="num">${escapeHtml(variation)}</td></tr>`;
      })
      .join("");
    const header = showVariation
      ? `<tr><th>${escapeHtml(head[0] ?? "Année")}</th><th class="num">${escapeHtml(head[1] ?? "Conso")}</th><th class="num">${escapeHtml(head[2] ?? "Variation")}</th></tr>`
      : `<tr><th>${escapeHtml(head[0] ?? "Année")}</th><th class="num">${escapeHtml(head[1] ?? "Conso")}</th></tr>`;
    return `<table class="chart-tooltip-table">
      <thead>${header}</thead>
      <tbody>${body}</tbody>
    </table>`;
  }

  function show(rect, withTable = false) {
    activeRect = rect;
    const label = (rect.dataset.label ?? "").split("|")[0];
    const series = rect.dataset.series ?? "";
    const raw = rect.dataset.value;
    const valueText =
      raw === "" || raw === undefined
        ? "—"
        : `${fmtNumber(Number(raw), 1)} ${unit}`.trim();
    const rows = withTable ? tableRows(rect) : null;
    if (rows && rows.length > 1) {
      tooltip.innerHTML =
        (label ? `<strong>${escapeHtml(label)}</strong>` : "") +
        tooltipTable(rows);
    } else {
      // Une seule série (ou pas de tableau) : affichage simple.
      tooltip.innerHTML = [
        label ? `<strong>${escapeHtml(label)}</strong>` : "",
        series ? escapeHtml(series) : "",
        escapeHtml(valueText),
      ]
        .filter(Boolean)
        .join("<br>");
    }
    place();
  }

  function hide() {
    activeRect = null;
    pinned = false;
    tooltip.style.display = "none";
  }

  // event.target peut être un noeud SVG : closest() n'existe que sur Element.
  function barFrom(event) {
    const target = event.target;
    if (!target || typeof target.closest !== "function") return null;
    return target.closest("rect[data-value]");
  }

  tooltip.addEventListener(TOOLTIP_DISMISS, hide);

  // Sur ordinateur, la bulle suit la barre survolée ; sur mobile, un appui
  // l'épingle au-dessus de la barre touchée.
  wrap.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse" || pinned) return;
    const rect = barFrom(event);
    if (rect) show(rect);
  });
  wrap.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || pinned) return;
    const rect = barFrom(event);
    if (rect) show(rect);
  });
  wrap.addEventListener("pointerout", (event) => {
    if (event.pointerType !== "mouse" || pinned) return;
    if (!wrap.contains(event.relatedTarget)) hide();
  });
  wrap.addEventListener("pointerdown", (event) => {
    const rect = barFrom(event);
    if (rect) {
      pinned = true;
      // Au clic : le tableau des années de la comparaison, s'il est utile.
      show(rect, true);
    } else {
      // Appui dans le vide : on referme la valeur affichée.
      hide();
    }
  });
}

/** Mini barres pour la répartition des modes sur une période. */
export function modeBars(rows = []) {
  if (!rows.length) return "";
  const total = rows.reduce((sum, row) => sum + row.count, 0) || 1;
  return `<div class="stack" style="gap:8px">${rows
    .map(
      (row) => `<div class="row-between" style="gap:10px">
        <span class="tiny" style="min-width:96px">${escapeHtml(row.label)}</span>
        <span style="flex:1;height:8px;border-radius:999px;background:var(--surface-3);overflow:hidden">
          <span style="display:block;height:100%;width:${((row.count / total) * 100).toFixed(1)}%;background:${row.color}"></span>
        </span>
        <span class="tiny mono" style="min-width:44px;text-align:right">${Math.round((row.count / total) * 100)} %</span>
      </div>`
    )
    .join("")}</div>`;
}

/** Nearest real sample on a time axis (not a uniformly spaced index). */
export function nearestTimeIndex(xs, stamp) {
  if (!xs.length) return -1;
  let low = 0;
  let high = xs.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (xs[mid] < stamp) low = mid + 1;
    else high = mid;
  }
  return low > 0 && stamp - xs[low - 1] <= xs[low] - stamp ? low - 1 : low;
}

/** Hover/tap details for a line chart. Returns a disposer for page/modal cleanup.
 * xs must contain sorted timestamps, aligned with the supplied tooltip HTML.
 */
export function attachLineTooltip(wrap, { xs = [], details = [] } = {}) {
  const svg = wrap?.querySelector("svg");
  if (!svg || !xs.length) return () => {};
  bindTooltipDismiss();
  purgeTooltips();
  const controller = new AbortController();
  const { signal } = controller;
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.dataset.lineChart = "true";
  tooltip.setAttribute("role", "tooltip");
  tooltip.style.position = "fixed";
  tooltip.style.display = "none";
  document.body.appendChild(tooltip);
  tooltipOwners.set(tooltip, wrap);
  let pinned = false;
  let selected = -1;
  const left = Number(svg.dataset.chartLeft);
  const innerW = Number(svg.dataset.chartInnerw);
  const width = Number(svg.dataset.chartWidth);
  const position = (i) => left + (xs.length > 1 && xs.at(-1) > xs[0]
    ? innerW * (xs[i] - xs[0]) / (xs.at(-1) - xs[0]) : 0);
  const marker = document.createElementNS("http://www.w3.org/2000/svg", "line");
  marker.setAttribute("class", "chart-marker");
  marker.setAttribute("stroke", "var(--faint)");
  marker.setAttribute("stroke-dasharray", "4 4");
  marker.setAttribute("y1", "16");
  marker.setAttribute("y2", String(Number(svg.dataset.chartHeight) - 30));
  marker.style.display = "none";
  svg.appendChild(marker);

  function hide() {
    pinned = false;
    selected = -1;
    tooltip.style.display = "none";
    marker.style.display = "none";
  }
  function show(event, pin = false) {
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const matrix = svg.getScreenCTM();
    const rect = svg.getBoundingClientRect();
    const x = matrix ? point.matrixTransform(matrix.inverse()).x
      : ((event.clientX - rect.left) / rect.width) * width;
    const fraction = Math.max(0, Math.min(1, (x - left) / innerW));
    const index = nearestTimeIndex(xs, xs[0] + fraction * (xs.at(-1) - xs[0]));
    if (pin && pinned && index === selected) { hide(); return; }
    pinned = pin;
    selected = index;
    tooltip.innerHTML = details[index] || "";
    tooltip.style.display = "block";
    const pad = 10;
    const tipW = tooltip.offsetWidth || 0;
    const tipH = tooltip.offsetHeight || 0;
    const tipX = Math.max(pad, Math.min(event.clientX - tipW / 2, window.innerWidth - tipW - pad));
    let tipY = event.clientY - tipH - 16;
    if (tipY < pad) tipY = event.clientY + 18;
    tipY = Math.max(pad, Math.min(tipY, window.innerHeight - tipH - pad));
    tooltip.style.left = `${tipX}px`;
    tooltip.style.top = `${tipY}px`;
    marker.setAttribute("x1", position(index).toFixed(1));
    marker.setAttribute("x2", position(index).toFixed(1));
    marker.style.display = "";
  }
  // Shared capture-phase dismissal preserves taps inside this line chart.
  tooltip.addEventListener(TOOLTIP_DISMISS, hide, { signal });
  svg.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse" && !pinned) show(event);
  }, { signal });
  svg.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !pinned) hide();
  }, { signal });
  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    show(event, true);
  }, { signal });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  }, { signal });
  return () => {
    controller.abort();
    tooltipOwners.delete(tooltip);
    tooltip.remove();
    marker.remove();
  };
}
