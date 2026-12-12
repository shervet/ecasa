import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeAwaySupported } from "../../web/js/utils.js";
import { roomSummary } from "../../web/js/state.js";

const native = {
  device_id: 1, room_id: 1, device_type: "atlantic",
  cap_away: 100261, cap_away_dates: 100260,
  current: { ambient: 20.5, temp: null, native_away: true, mode: "heat" },
  desired: { temp: null, mode: "heat", native_away: true },
};
const room = { id: 1, actuator_device_id: 1 };

test("absence native seulement si les deux commandes Atlantic sont disponibles", () => {
  assert.equal(nativeAwaySupported(native), true);
  assert.equal(nativeAwaySupported({ ...native, cap_away_dates: 0 }), false);
  assert.equal(nativeAwaySupported({ ...native, cap_away: 0 }), false);
  assert.equal(nativeAwaySupported({ ...native, device_type: "wiser" }), false);
  assert.equal(nativeAwaySupported({}), false);
});

test("le hors gel natif n'invente pas de consigne a zero", () => {
  const summary = roomSummary({ devices: [native] }, room);
  assert.equal(summary.target, null);
  assert.equal(summary.native_away, true);
  assert.equal(summary.ambient, 20.5);
});

test("une consigne Wiser reste numerique dans une piece mixte", () => {
  const wiser = {
    device_id: 2, room_id: 1, device_type: "wiser",
    current: { ambient: 19.5 }, desired: { temp: 10, mode: "off" },
  };
  const summary = roomSummary({ devices: [native, wiser] }, { ...room, actuator_device_id: 2 });
  assert.equal(summary.target, 10);
  assert.equal(summary.native_away, false);
});

test("un retour au planning remplace le libelle natif", () => {
  const device = { ...native, desired: { mode: "heat", temp: 20 } };
  const summary = roomSummary({ devices: [device] }, room);
  assert.equal(summary.native_away, false);
  assert.equal(summary.target, 20);
});

test("sans decision moteur, l'etat natif reel reste visible", () => {
  const summary = roomSummary({ devices: [{ ...native, desired: null }] }, room);
  assert.equal(summary.native_away, true);
  assert.equal(summary.target, null);
});
