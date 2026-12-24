import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketAxisTicks } from "../../web/js/utils.js";

const WEEKDAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];

function dayBuckets() {
  // /api/stats?range=day : 96 seaux de 15 min.
  const buckets = [];
  for (let hour = 0; hour < 24; hour += 1) {
    for (const quarter of [0, 15, 30, 45]) {
      buckets.push({ hour, quarter, date: "2026-12-21" });
    }
  }
  return buckets;
}

function hourlyBuckets(startIso, days) {
  // /api/stats?range=week|month : un seau par heure.
  const buckets = [];
  const start = new Date(`${startIso}T12:00:00`);
  for (let offset = 0; offset < days; offset += 1) {
    const day = new Date(start.getTime() + offset * 86400000);
    for (let hour = 0; hour < 24; hour += 1) {
      buckets.push({
        hour,
        date: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`,
      });
    }
  }
  return buckets;
}

test("vue jour : une graduation toutes les trois heures, jamais de minute", () => {
  const ticks = bucketAxisTicks(dayBuckets(), "day", 8);
  assert.equal(ticks.length, 8);
  assert.deepEqual(ticks.map((tick) => tick.label), [
    "00h", "03h", "06h", "09h", "12h", "15h", "18h", "21h",
  ]);
  assert.deepEqual(ticks.map((tick) => tick.i), [0, 12, 24, 36, 48, 60, 72, 84]);
});

test("vue semaine : un libelle par jour (jour de la semaine + date)", () => {
  // Lundi 21 décembre 2026.
  const ticks = bucketAxisTicks(hourlyBuckets("2026-12-21", 7), "week", 8);
  assert.equal(ticks.length, 7);
  assert.deepEqual(ticks.map((tick) => tick.i), [0, 24, 48, 72, 96, 120, 144]);
  assert.deepEqual(ticks.map((tick) => tick.label), [
    "lun. || 21/12", "mar. || 22/12", "mer. || 23/12", "jeu. || 24/12",
    "ven. || 25/12", "sam. || 26/12", "dim. || 27/12",
  ]);
  // Plus aucune heure isolée sur l'axe : c'etait le bug signalé.
  assert.ok(ticks.every((tick) => !/\d{2}h/.test(tick.label)));
});

test("vue mois : les dates sont espacees pour tenir dans la largeur", () => {
  const ticks = bucketAxisTicks(hourlyBuckets("2026-12-01", 31), "month", 8);
  assert.deepEqual(ticks.map((tick) => tick.label), [
    "01/12", "05/12", "09/12", "13/12", "17/12", "21/12", "25/12", "29/12",
  ]);
  assert.deepEqual(ticks.map((tick) => tick.i), [0, 96, 192, 288, 384, 480, 576, 672]);
});

test("petit ecran : moins de graduations en semaine", () => {
  const ticks = bucketAxisTicks(hourlyBuckets("2026-12-21", 7), "week", 5);
  assert.deepEqual(ticks.map((tick) => tick.label), [
    "lun. || 21/12", "mer. || 23/12", "ven. || 25/12", "dim. || 27/12",
  ]);
});

test("cas limites : seau vide ou sans relevé de minuit", () => {
  assert.deepEqual(bucketAxisTicks([], "week", 8), []);
  assert.deepEqual(bucketAxisTicks(null, "month", 8), []);
  const noMidnight = hourlyBuckets("2026-12-21", 7).filter((b) => b.hour !== 0);
  assert.deepEqual(bucketAxisTicks(noMidnight, "week", 8), []);
  // Une date invalide ne produit pas de libellé vide.
  const broken = hourlyBuckets("2026-12-21", 7).map((bucket, index) => (
    bucket.hour === 0 ? { ...bucket, date: "pas-une-date" } : bucket
  ));
  assert.deepEqual(bucketAxisTicks(broken, "week", 8), []);
});

test("les graduations respectent la borne inferieure de trois libellés", () => {
  const ticks = bucketAxisTicks(hourlyBuckets("2026-12-01", 31), "month", 1);
  assert.ok(ticks.length >= 3);
  assert.ok(ticks.length <= 31);
});

test("le jour de la semaine suit le calendrier local (dimanche = dim.)", () => {
  // Dimanche 20 décembre 2026.
  const ticks = bucketAxisTicks(hourlyBuckets("2026-12-20", 7), "week", 8);
  assert.equal(ticks[0].label, "dim. || 20/12");
  assert.equal(ticks[1].label, "lun. || 21/12");
  assert.ok(WEEKDAYS.includes(ticks[0].label.split(" || ")[0]));
});
