"""Absence Atlantic native : reproduire le bouton 10 °C sans consigne imposee."""

import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

from ecasa.atlantic import AtlanticError, ExecutionTimeout, MockAtlanticClient
from ecasa.engine import AWAY_CAP, AWAY_DATES_CAP, AWAY_FOREVER, Engine, detect_caps
from ecasa.storage import MemoryStore

DEVICE_ID = 1001
PAIR = "[0,18446744073709551615]"
NORMAL = {"mode": "heat", "temp": 20, "mode_label": "Chaud"}


class Client:
    def __init__(self, fail_on=None, timeout=False):
        self.writes = []
        self.fail_on = fail_on
        self.timeout = timeout

    def write_capability(self, device_id, cap_id, value, wait=True):
        self.writes.append((cap_id, value))
        if cap_id == self.fail_on:
            raise AtlanticError("HTTP 403")
        if self.timeout:
            raise ExecutionTimeout("non confirmee", 42)
        return True


def make_engine(active=False, settings=None, overrides=None, client=None):
    store = MemoryStore(None)
    store.upsert_device(DEVICE_ID, "Murao")
    caps = {
        7: "4", 40: "16", 117: "20.5", 172: "7", 177: "24", 184: "0",
        100801: "5", 100802: "1", 100803: "4", 100804: "0",
        AWAY_CAP: "1" if active else "0",
        AWAY_DATES_CAP: PAIR if active else "[0,0]",
    }
    caps.update(overrides or {})
    store.update_device(DEVICE_ID, detect_caps(caps))
    store.set_settings(settings or {"presence_mode": "absent"})
    client = client or Client()
    engine = Engine(store, client)
    engine.state = {DEVICE_ID: caps}
    engine.availability = {DEVICE_ID: True}
    engine._cloud_ok = True
    return engine, store, client


class NativeAwayTests(unittest.TestCase):
    def test_detect_requires_both_capabilities(self):
        for caps, expected in (({}, 0), ({AWAY_CAP: "0"}, 0),
                               ({AWAY_DATES_CAP: "[0,0]"}, 0),
                               ({AWAY_CAP: "0", AWAY_DATES_CAP: "[0,0]"}, AWAY_CAP)):
            with self.subTest(caps=caps):
                detected = detect_caps(caps)
                self.assertEqual(detected["cap_away"], expected)
                self.assertEqual(detected["cap_away_dates"], AWAY_DATES_CAP if expected else 0)

    def test_native_absence_ignores_saved_custom_temperature_and_mode(self):
        engine, store, _client = make_engine()
        store.update_device(DEVICE_ID, {"frost_temp": 25, "frost_mode": "cool"})
        desired, source, until = engine.desired_for(store.device(DEVICE_ID))
        self.assertEqual(desired, {
            "mode": "heat", "mode_label": "Hors gel natif", "temp": None, "native_away": True,
        })
        self.assertEqual(source, "absence")
        self.assertIsNone(until)
        # Anciennes valeurs conservees, pas ecrasees par la migration.
        self.assertEqual(store.device(DEVICE_ID)["frost_temp"], 25)

    def test_activation_only_writes_native_window_and_state(self):
        engine, store, client = make_engine(settings={
            "presence_mode": "absent", "atlantic_fan_default": "high",
            "atlantic_airflow_default": "pos6",
        })
        desired, _source, _until = engine.desired_for(store.device(DEVICE_ID))
        self.assertTrue(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(client.writes, [(AWAY_DATES_CAP, PAIR), (AWAY_CAP, "1")])
        self.assertEqual(engine.state[DEVICE_ID][40], "16")
        self.assertEqual(engine.state[DEVICE_ID][172], "7")
        self.assertEqual(engine.state[DEVICE_ID][100802], "1")
        self.assertEqual(engine.state[DEVICE_ID][100801], "5")
        self.assertIsNone(engine.last_error)

    def test_native_frost_from_cooling_or_off_selects_heat_without_temperature(self):
        for previous in ("3", "0", "1", "7", "8"):
            with self.subTest(previous=previous):
                engine, store, client = make_engine(overrides={7: previous})
                desired, _, _ = engine.desired_for(store.device(DEVICE_ID))
                self.assertTrue(engine._apply(store.device(DEVICE_ID), desired, force=True))
                self.assertEqual(client.writes, [
                    (7, "4"), (AWAY_DATES_CAP, PAIR), (AWAY_CAP, "1"),
                ])

    def test_heating_failure_does_not_activate_native_frost_in_cooling(self):
        engine, store, client = make_engine(overrides={7: "3"}, client=Client(fail_on=7))
        desired, _, _ = engine.desired_for(store.device(DEVICE_ID))
        self.assertFalse(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(client.writes, [(7, "4")])
        self.assertIn("Absence native", engine.last_error)

    def test_already_active_is_not_rewritten_even_when_forced(self):
        engine, store, client = make_engine(active=True, overrides={
            AWAY_DATES_CAP: json.dumps(AWAY_FOREVER),
        })
        desired, _, _ = engine.desired_for(store.device(DEVICE_ID))
        self.assertFalse(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(client.writes, [])

    def test_finite_native_window_is_replaced_by_ecasa_managed_window(self):
        engine, store, client = make_engine(active=True, overrides={AWAY_DATES_CAP: "[123,456]"})
        desired, _, _ = engine.desired_for(store.device(DEVICE_ID))
        self.assertTrue(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(client.writes, [(AWAY_DATES_CAP, PAIR), (AWAY_CAP, "1")])

    def test_current_does_not_report_normal_16_or_generic_7_as_frost_target(self):
        engine, _store, _client = make_engine(active=True)
        current = engine.current(DEVICE_ID)
        self.assertTrue(current["native_away"])
        self.assertIsNone(current["temp"])
        self.assertEqual(current["mode_label"], "Hors gel natif")
        self.assertEqual(current["ambient"], 20.5)

    def test_history_does_not_invent_a_temperature(self):
        engine, store, _client = make_engine(active=True)
        with mock.patch.object(store, "add_sample") as sample:
            engine._record_samples(datetime(2026, 12, 12, 16))
        self.assertEqual(sample.call_args.args[0:4], (DEVICE_ID, 20.5, None, "heat"))

    def test_snapshot_keeps_native_target_without_temperature(self):
        engine, _store, _client = make_engine(active=True)
        device = engine.snapshot()["devices"][0]
        self.assertTrue(device["desired"]["native_away"])
        self.assertIsNone(device["desired"]["temp"])
        self.assertIsNone(device["current"]["temp"])
        self.assertIsNone(device["next"])

    def test_return_to_present_clears_native_mode_before_restoring_comfort(self):
        engine, store, client = make_engine(active=True, overrides={40: "20"})
        self.assertTrue(engine._apply(store.device(DEVICE_ID), NORMAL, force=True))
        self.assertEqual(client.writes, [
            (AWAY_CAP, "0"), (AWAY_DATES_CAP, "[0,0]"),
            (184, "0"), (40, "20"), (7, "4"),
        ])
        self.assertFalse(engine.current(DEVICE_ID)["native_away"])
        self.assertEqual(engine.current(DEVICE_ID)["temp"], 20)
        self.assertFalse(engine._apply(store.device(DEVICE_ID), NORMAL, force=True))

    def test_return_reapplies_selected_ventilation_even_if_previous_values_match(self):
        engine, store, client = make_engine(active=True, overrides={100801: "3", 100803: "4"}, settings={
            "presence_mode": "absent", "atlantic_fan_default": "high",
            "atlantic_airflow_default": "pos4",
        })
        self.assertTrue(engine._apply(store.device(DEVICE_ID), NORMAL, force=True))
        self.assertEqual(client.writes[-4:], [
            (100802, "0"), (100801, "3"), (100804, "0"), (100803, "4"),
        ])

    def test_scheduled_away_is_cleared_before_comfort(self):
        engine, store, client = make_engine(overrides={AWAY_CAP: "2", AWAY_DATES_CAP: "[123,456]"})
        self.assertTrue(engine._apply(store.device(DEVICE_ID), NORMAL, force=True))
        self.assertEqual(client.writes[:2], [(AWAY_CAP, "0"), (AWAY_DATES_CAP, "[0,0]")])

    def test_return_to_off_does_not_send_temperature_or_fan(self):
        engine, store, client = make_engine(active=True)
        self.assertTrue(engine._apply(store.device(DEVICE_ID), {"mode": "off", "temp": 20}, force=True))
        self.assertEqual(client.writes, [
            (AWAY_CAP, "0"), (AWAY_DATES_CAP, "[0,0]"), (184, "0"), (7, "0"),
        ])

    def test_return_without_any_planning_only_disables_native_absence(self):
        engine, store, client = make_engine(active=True)
        store.set_settings({"presence_mode": "present"})
        engine.tick(force=True)
        self.assertEqual(client.writes, [(AWAY_CAP, "0"), (AWAY_DATES_CAP, "[0,0]")])
        engine.tick(force=True)
        self.assertEqual(len(client.writes), 2)

    def test_pause_prevents_any_native_command(self):
        engine, store, client = make_engine()
        store.set_settings({"engine_enabled": "0"})
        engine.tick(force=True)
        self.assertEqual(client.writes, [])

    def test_vacation_uses_native_mode_and_restores_override_at_return(self):
        engine, store, client = make_engine(settings={
            "presence_mode": "present", "absence_start": "2026-12-10", "absence_until": "2026-12-12",
        })
        store.set_override(DEVICE_ID, "heat", 20, datetime(2026, 12, 20))
        desired, source, _ = engine.desired_for(store.device(DEVICE_ID), datetime(2026, 12, 12))
        self.assertEqual(source, "absence")
        self.assertTrue(engine._apply(store.device(DEVICE_ID), desired, force=True))
        desired, source, _ = engine.desired_for(store.device(DEVICE_ID), datetime(2026, 12, 13))
        self.assertEqual(source, "override")
        self.assertEqual(desired["temp"], 20)
        self.assertTrue(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(client.writes[2:4], [(AWAY_CAP, "0"), (AWAY_DATES_CAP, "[0,0]")])

    def test_window_failure_does_not_activate_or_fall_back_to_fixed_target(self):
        engine, store, client = make_engine(client=Client(fail_on=AWAY_DATES_CAP))
        desired, _, _ = engine.desired_for(store.device(DEVICE_ID))
        self.assertFalse(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(client.writes, [(AWAY_DATES_CAP, PAIR)])
        self.assertEqual(engine.state[DEVICE_ID][AWAY_CAP], "0")
        self.assertIn("Absence native", engine.last_error)

    def test_state_failure_is_retryable_and_obeys_anti_flap(self):
        engine, store, client = make_engine(client=Client(fail_on=AWAY_CAP))
        desired, _, _ = engine.desired_for(store.device(DEVICE_ID))
        self.assertFalse(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(engine.state[DEVICE_ID][AWAY_DATES_CAP], PAIR)
        self.assertEqual(engine.state[DEVICE_ID][AWAY_CAP], "0")
        self.assertFalse(engine._apply(store.device(DEVICE_ID), desired))
        self.assertEqual(len(client.writes), 2)
        client.fail_on = None
        self.assertTrue(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(len(client.writes), 4)

    def test_timeout_remains_warning_and_is_not_repeated_immediately(self):
        engine, store, client = make_engine(client=Client(timeout=True))
        desired, _, _ = engine.desired_for(store.device(DEVICE_ID))
        self.assertTrue(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertIsNone(engine.last_error)
        self.assertIn("confirmation non reçue", engine.last_action)
        self.assertFalse(engine._apply(store.device(DEVICE_ID), desired, force=True))
        self.assertEqual(len(client.writes), 2)

    def test_clear_failure_does_not_apply_comfort_over_native_mode(self):
        engine, store, client = make_engine(active=True, client=Client(fail_on=AWAY_CAP))
        self.assertFalse(engine._apply(store.device(DEVICE_ID), NORMAL, force=True))
        self.assertEqual(client.writes, [(AWAY_CAP, "0")])
        self.assertTrue(engine.current(DEVICE_ID)["native_away"])

    def test_unsupported_native_request_is_not_silently_emulated(self):
        engine, store, client = make_engine()
        device = store.update_device(DEVICE_ID, {"cap_away": 0, "cap_away_dates": 0})
        self.assertFalse(engine._apply(device, {"native_away": True}, force=True))
        self.assertEqual(client.writes, [])
        self.assertIn("indisponible", engine.last_error)

    def test_mock_poll_backfills_existing_device_and_preserves_no_temperature(self):
        store = MemoryStore(None)
        store.upsert_device(DEVICE_ID, "Murao")
        # Emuler un snapshot d'avant les nouvelles capacites.
        store._devices[DEVICE_ID].pop("cap_away")
        store._devices[DEVICE_ID].pop("cap_away_dates")
        engine = Engine(store, MockAtlanticClient(store.devices()))
        engine.poll()
        device = store.device(DEVICE_ID)
        self.assertEqual(device["cap_away"], AWAY_CAP)
        self.assertEqual(device["cap_away_dates"], AWAY_DATES_CAP)
        store.set_settings({"presence_mode": "absent"})
        desired, _, _ = engine.desired_for(device)
        self.assertTrue(engine._apply(device, desired, force=True))
        engine.poll()
        self.assertTrue(engine.current(DEVICE_ID)["native_away"])
        self.assertIsNone(engine.current(DEVICE_ID)["temp"])

    def test_capabilities_persist_across_restart(self):
        with tempfile.TemporaryDirectory() as root:
            path = str(Path(root) / "state.json")
            store = MemoryStore(path)
            store.upsert_device(DEVICE_ID, "Murao")
            store.update_device(DEVICE_ID, {"cap_away": AWAY_CAP, "cap_away_dates": AWAY_DATES_CAP})
            store.flush(force=True)
            store.close()
            reloaded = MemoryStore(path)
            self.addCleanup(reloaded.close)
            self.assertEqual(reloaded.device(DEVICE_ID)["cap_away"], AWAY_CAP)
            self.assertEqual(reloaded.device(DEVICE_ID)["cap_away_dates"], AWAY_DATES_CAP)


if __name__ == "__main__":
    unittest.main()
