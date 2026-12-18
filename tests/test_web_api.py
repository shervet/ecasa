"""Tests des endpoints web ajoutés : température annuelle, périodes, liaisons."""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ecasa import main  # noqa: E402
from ecasa.storage import MemoryStore  # noqa: E402

DAYS = [
    [
        {"time": "07:00", "mode": "heat", "temp": 20.0},
        {"time": "20:00", "mode": "heat", "temp": 20.0},
    ]
    if index in (0, 4)
    else []
    for index in range(7)
]


class _ApiHandler(main.Handler):
    """Handler HTTP minimal : aucune socket, réponses capturées."""

    def __init__(self, app, method, path, body=b""):
        self.server = SimpleNamespace(app=app)
        self.client_address = ("127.0.0.1", 0)
        self.command = method
        self.path = path
        self.headers = {"Content-Length": str(len(body))}
        self.rfile = io.BytesIO(body)
        self.wfile = io.BytesIO()
        self.responses = []

    def _json(self, status, payload):
        self.responses.append((status, payload))


class _ApiTestBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.store = MemoryStore(
            str(root / "state.json"),
            str(root / "history"),
            structural_delay=0.05,
        )
        self.addCleanup(self.store.close)
        self.saved = self.store.set_week_models([
            {"name": "Confort", "days": {"A": DAYS, "B": DAYS}},
        ])
        self.model_id = self.saved[0]["id"]

        self.weather = mock.Mock()
        self.weather.cached_hours.return_value = {
            date.today().isoformat(): {0: 12.0},
        }
        self.app = SimpleNamespace(
            store=self.store,
            engine=SimpleNamespace(tick=mock.Mock()),
            weather=self.weather,
        )

        patcher = mock.patch.object(
            main,
            "load_config",
            return_value={
                "weather_enabled": True,
                "weather_latitude": 48.85,
                "weather_longitude": 2.35,
            },
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def call(self, method, path, body=None):
        raw = b"" if body is None else json.dumps(body).encode("utf-8")
        handler = _ApiHandler(self.app, method, path, raw)
        handler._api(method, path.split("?", 1)[0])
        return handler.responses[-1]


class WebApiTests(_ApiTestBase):
    def test_quiet_fan_setting_is_saved_and_applied(self):
        status, payload = self.call(
            "PUT", "/api/settings", {"atlantic_fan_default": "quiet"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["settings"]["atlantic_fan_default"], "quiet")
        self.assertEqual(self.store.settings()["atlantic_fan_default"], "quiet")
        self.app.engine.tick.assert_called_once_with(force=True)

    def test_annual_temperature_endpoint(self):
        status, payload = self.call(
            "GET", "/api/stats/temperature?range=year"
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["range"], "year")
        self.assertEqual(payload["avg_c"], 12.0)
        self.assertEqual(payload["coverage_days"], 1)
        self.assertEqual(payload["source"], "weather")

    def test_annual_temperature_rejects_other_range(self):
        status, payload = self.call(
            "GET", "/api/stats/temperature?range=month"
        )
        self.assertEqual(status, 400)
        self.assertIn("year", payload["error"])

    def test_week_stats_endpoint_fills_temperature_buckets(self):
        room = self.store.add_room("Chambre test")
        device_id = 9002
        self.store.upsert_device(device_id, "Chambre (Wiser)")
        self.store.update_room(room["id"], {"actuator_device_id": device_id})
        self.store.update_device(
            device_id,
            {"room_id": room["id"], "device_type": "wiser"},
        )

        # Semaine du lundi 16 au dimanche 22 novembre : le jeudi 20 n'a
        # aucune mesure et doit rester a None.
        rows = []
        hours = {}
        for day in range(16, 23):
            if day == 20:
                continue
            day_key = f"2026-11-{day:02d}"
            hours[day_key] = {8: 10.0 + day, 9: 12.0 + day}
            for hour, ambient in ((8, 2.0 + day), (9, 4.0 + day)):
                rows.append(
                    {
                        "device_id": device_id,
                        "ts": f"{day_key}T{hour:02d}:00:00",
                        "ambient": ambient,
                        "setpoint": 19.0,
                    }
                )
        self.store.add_samples(rows)
        self.weather.hourly.return_value = SimpleNamespace(
            hours=hours,
            source="fake-meteo",
            latitude=48.85,
            longitude=2.35,
        )

        status, payload = self.call(
            "GET",
            f"/api/stats?range=week&room_id={room['id']}&date=2026-11-18",
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["start"], "2026-11-16")
        self.assertEqual(payload["end"], "2026-11-22")
        # Vue semaine : granularité horaire (24 h × 7 jours = 168 buckets).
        self.assertEqual(len(payload["buckets"]), 168)
        buckets = {
            (item["date"], item["hour"]): item for item in payload["buckets"]
        }

        monday_08 = buckets[("2026-11-16", 8)]
        self.assertEqual(monday_08["ambient"], 18.0)
        self.assertEqual(monday_08["setpoint"], 19.0)
        self.assertEqual(monday_08["outside"], 26.0)
        self.assertEqual(monday_08["count"], 1)

        monday_09 = buckets[("2026-11-16", 9)]
        self.assertEqual(monday_09["ambient"], 20.0)
        self.assertEqual(monday_09["outside"], 28.0)

        tuesday_08 = buckets[("2026-11-17", 8)]
        self.assertEqual(tuesday_08["ambient"], 19.0)
        self.assertEqual(tuesday_08["outside"], 27.0)

        # Le jeudi 20 n'a aucune mesure : toutes ses heures restent vides.
        for hour in (0, 8, 9, 23):
            empty = buckets[("2026-11-20", hour)]
            self.assertIsNone(empty["ambient"])
            self.assertIsNone(empty["setpoint"])
            self.assertIsNone(empty["outside"])
            self.assertEqual(empty["count"], 0)

    def test_energy_rejects_invalid_period_count(self):
        for value in ("6", "0", "13", "abc"):
            status, payload = self.call(
                "GET", f"/api/energy?view=week&periods={value}"
            )
            self.assertEqual(status, 400, value)
            self.assertIn("periods", payload["error"])

    def test_wiser_energy_history_aggregates_day_week_month_year(self):
        hist = Path(self.store.history_dir)
        hist.mkdir(parents=True, exist_ok=True)
        records = [
            {"d": 1, "t": "2026-11-29T10:00", "e": 1.5},   # dimanche, W48
            {"d": 3, "t": "2026-11-30T10:00", "e": 2.0},   # lundi, W49
            {"d": 3, "t": "2026-12-06T10:00", "e": 0.5},   # dimanche, W49
            {"d": 7, "t": "2026-12-07T10:00", "e": 4.0},   # lundi, W50
            {"d": 7, "t": "pas-une-date", "e": 9.0},       # ignoré
            {"d": 7, "t": "2026-12-08T10:00", "e": -2.0},  # delta négatif ignoré
        ]
        (hist / "energy.jsonl").write_text(
            "\n".join(json.dumps(record) for record in records) + "\n",
            encoding="utf-8",
        )

        status, payload = self.call("GET", "/api/energy/history?period=week")
        self.assertEqual(status, 200)
        weeks = {row["week"]: row for row in payload["weekly"]}
        self.assertEqual(weeks["2026-W48"]["total_kwh"], 1.5)
        self.assertEqual(weeks["2026-W49"]["total_kwh"], 2.5)
        self.assertEqual(weeks["2026-W49"]["start"], "2026-11-30")
        self.assertEqual(weeks["2026-W49"]["label"], "S49")
        self.assertEqual(weeks["2026-W50"]["total_kwh"], 4.0)

        status, payload = self.call("GET", "/api/energy/history?period=day")
        days = {row["date"]: row["total_kwh"] for row in payload["daily"]}
        self.assertEqual(days["2026-11-30"], 2.0)
        self.assertEqual(days["2026-12-06"], 0.5)
        self.assertNotIn("2026-12-08", days)

        status, payload = self.call("GET", "/api/energy/history?period=month")
        months = {row["month"]: row["total_kwh"] for row in payload["monthly"]}
        self.assertEqual(months["2026-11"], 3.5)
        self.assertEqual(months["2026-12"], 4.5)

        status, payload = self.call("GET", "/api/energy/history?period=year")
        years = {row["year"]: row["total_kwh"] for row in payload["yearly"]}
        self.assertEqual(years["2026"], 8.0)

    def _add_wiser_devices(self):
        """Quatre zones Wiser, comme sur le Hub reel (1..4)."""
        for wiser_room_id, name in (
            (1, "Salon"),
            (2, "Chambre"),
            (3, "Chambre Hugo"),
            (4, "Bureau"),
        ):
            room = next(
                (item for item in self.store.rooms() if item["name"] == name),
                None,
            )
            if room is None:
                room = self.store.add_room(name)
            device_id = 9000 + wiser_room_id
            self.store.upsert_device(device_id, f"{name} (Wiser)")
            self.store.update_device(
                device_id,
                {
                    "device_type": "wiser",
                    "wiser_room_id": wiser_room_id,
                    "room_id": room["id"],
                },
            )

    def _write_legacy_energy(self):
        hist = Path(self.store.history_dir)
        hist.mkdir(parents=True, exist_ok=True)
        # Lignes historiques sans "r" : "d" est l'actionneur, pas la piece.
        records = [
            {"d": 1, "t": "2026-12-07T10:00", "e": 1.0},
            {"d": 3, "t": "2026-12-07T10:05", "e": 2.0},
            {"d": 6, "t": "2026-12-07T10:10", "e": 3.0},
            {"d": 7, "t": "2026-12-07T10:15", "e": 4.0},
            # "r" reste prioritaire quand il est present.
            {"d": 6, "t": "2026-12-07T10:20", "e": 0.5, "r": 3},
            # Actionneur inconnu : doit rester "Non attribue".
            {"d": 99, "t": "2026-12-07T10:25", "e": 9.0},
        ]
        (hist / "energy.jsonl").write_text(
            "\n".join(json.dumps(record) for record in records) + "\n",
            encoding="utf-8",
        )

    def test_wiser_energy_history_attributes_legacy_actuators(self):
        """Les anciennes lignes sans "r" passent par le mappage actionneur -> piece."""
        self._add_wiser_devices()
        # Mappage persiste par le moteur apres un poll.
        for device_id, ids in (
            (9001, [1]),
            (9002, [3]),
            (9003, [6]),
            (9004, [7]),
        ):
            self.store.update_device(
                device_id, {"wiser_actuator_ids": ids}
            )
        self._write_legacy_energy()

        status, payload = self.call("GET", "/api/energy/history?period=year")
        self.assertEqual(status, 200)
        per_piece = {
            row["label"]: row["total_kwh"] for row in payload["per_piece"]
        }
        self.assertEqual(
            per_piece,
            {
                "Salon": 1.0,
                "Chambre": 2.0,
                "Chambre Hugo": 3.5,
                "Bureau": 4.0,
                "Non attribue": 9.0,
            },
        )

    def _write_single_actuator_energy(self):
        """Une seule pièce CONSOMME : l'actionneur 6 (Chambre Hugo)."""
        hist = Path(self.store.history_dir)
        hist.mkdir(parents=True, exist_ok=True)
        records = [
            {"d": 6, "r": 3, "t": "2026-12-17T08:00", "e": 1.0},
            {"d": 6, "r": 3, "t": "2026-12-17T09:00", "e": 0.5},
        ]
        (hist / "energy.jsonl").write_text(
            "\n".join(json.dumps(record) for record in records) + "\n",
            encoding="utf-8",
        )

    def test_wiser_energy_history_flags_unmetered_pieces(self):
        """Une pièce au compteur figé est listée, pas silencieusement absente."""
        self._add_wiser_devices()
        for device_id, ids in (
            (9001, [1]),
            (9002, [3]),
            (9003, [6]),
            (9004, [7]),
        ):
            self.store.update_device(device_id, {"wiser_actuator_ids": ids})
        self.app.engine.wiser_actuator_rooms = {1: 1, 3: 2, 6: 3, 7: 4}
        # Seul l'actionneur 6 (Chambre Hugo) a déjà varié ; les trois autres
        # renvoient un compteur qui ne bouge jamais.
        self.app.engine.wiser_energy_devices = {1, 3, 6, 7}
        self.app.engine.wiser_stale_actuators = lambda: [
            {"id": 1, "room_id": 1, "room_name": "Salon", "since": "2026-12-07T08:00:00"},
            {"id": 3, "room_id": 2, "room_name": "Chambre", "since": "2026-12-07T08:00:00"},
            {"id": 7, "room_id": 4, "room_name": "Bureau", "since": "2026-12-07T08:00:00"},
        ]
        self._write_legacy_energy()

        status, payload = self.call("GET", "/api/energy/history?period=day")
        self.assertEqual(status, 200)
        states = {row["label"]: row["state"] for row in payload["pieces_status"]}
        self.assertEqual(states["Chambre Hugo"], "ok")
        self.assertEqual(states["Salon"], "stale")
        self.assertEqual(states["Chambre"], "stale")
        self.assertEqual(states["Bureau"], "stale")
        salon = next(
            row for row in payload["pieces_status"] if row["label"] == "Salon"
        )
        self.assertEqual(salon["actuator_ids"], [1])
        self.assertEqual(salon["since"], "2026-12-07T08:00:00")

    def test_wiser_energy_history_marks_missing_meter(self):
        """Sans compteur exposé par le hub, la pièce est « no_meter »."""
        self._add_wiser_devices()
        for device_id, ids in (
            (9001, [1]),
            (9002, [3]),
            (9003, [6]),
            (9004, [7]),
        ):
            self.store.update_device(device_id, {"wiser_actuator_ids": ids})
        # Aucun actionneur « vivant » hormis 6, aucun compteur figé.
        self.app.engine.wiser_energy_devices = {6}
        self.app.engine.wiser_stale_actuators = lambda: []
        self._write_single_actuator_energy()

        status, payload = self.call("GET", "/api/energy/history?period=day")
        self.assertEqual(status, 200)
        states = {row["label"]: row["state"] for row in payload["pieces_status"]}
        self.assertEqual(states["Chambre Hugo"], "ok")
        self.assertEqual(states["Salon"], "no_meter")
        self.assertEqual(states["Bureau"], "no_meter")

    def test_wiser_energy_history_idle_piece_with_live_meter(self):
        """Compteur vivant mais pièce jamais chauffée : état « idle », pas une alerte."""
        self._add_wiser_devices()
        for device_id, ids in (
            (9001, [1]),
            (9003, [6]),
        ):
            self.store.update_device(device_id, {"wiser_actuator_ids": ids})
        self.app.engine.wiser_energy_devices = {1, 6}
        self.app.engine.wiser_stale_actuators = lambda: []
        self._write_single_actuator_energy()

        status, payload = self.call("GET", "/api/energy/history?period=day")
        self.assertEqual(status, 200)
        states = {row["label"]: row["state"] for row in payload["pieces_status"]}
        self.assertEqual(states["Salon"], "idle")
        self.assertEqual(states["Chambre Hugo"], "ok")

    def test_wiser_energy_history_uses_runtime_actuator_map(self):
        """Sans mappage persiste, la table runtime du moteur suffit."""
        self._add_wiser_devices()
        self.app.engine.wiser_actuator_rooms = {1: 1, 3: 2, 6: 3, 7: 4}
        self._write_legacy_energy()

        status, payload = self.call("GET", "/api/energy/history?period=year")
        self.assertEqual(status, 200)
        per_piece = {
            row["label"]: row["total_kwh"] for row in payload["per_piece"]
        }
        self.assertEqual(per_piece["Chambre"], 2.0)
        self.assertEqual(per_piece["Chambre Hugo"], 3.5)
        self.assertEqual(per_piece["Non attribue"], 9.0)

    def test_link_endpoint_copies_then_detach_keeps_copy(self):
        status, payload = self.call(
            "PUT", "/api/model-links/1", {"model_id": self.model_id}
        )
        self.assertEqual(status, 200)
        self.assertEqual(
            payload["links"]["1"]["model_id"], self.model_id
        )
        copied = self.store.slots(room_id=1, week="A")
        self.assertEqual(len(copied), 4)
        self.assertTrue(self.store.room_matches_model(1, self.model_id))

        status, payload = self.call("DELETE", "/api/model-links/1")
        self.assertEqual(status, 200)
        self.assertNotIn("1", payload["links"])
        self.assertEqual(self.store.slots(room_id=1, week="A"), copied)

    def test_memory_days_window_is_rolling_not_calendar(self):
        """`days=N` couvre N x 24 h : pas N dates calendaires.

        Un releve situe a 6 j 20 h est DANS la fenetre glissante de 7 jours
        mais AVANT minuit du jour J-6 : l'ancien calcul calendaire le
        perdait, et la courbe de la page Sante n'affichait alors qu'une
        fraction de la semaine demandee.
        """
        now = datetime.now()
        # Hors fenetre glissante (7 j 2 h) : doit rester exclu.
        self.assertTrue(
            self.store.add_sample(0, 50.0, 110.0, ts=now - timedelta(days=7, hours=2))
        )
        self.assertTrue(
            self.store.add_sample(0, 40.0, 100.0, ts=now - timedelta(days=6, hours=20))
        )
        self.assertTrue(
            self.store.add_sample(0, 55.0, 130.0, ts=now - timedelta(days=1))
        )

        status, payload = self.call("GET", "/api/stats/memory?days=7")
        self.assertEqual(status, 200)
        self.assertEqual(payload["range"], "days")
        self.assertEqual(payload["days"], 7)
        rss = {sample["rss_mb"] for sample in payload["samples"]}
        self.assertIn(100.0, rss)
        self.assertIn(130.0, rss)
        self.assertNotIn(110.0, rss)

    def test_memory_history_is_isolated_from_temperature_samples(self):
        now = datetime.now() - timedelta(minutes=30)
        self.store.add_sample(42, 19.5, 21.0, ts=now)
        self.store.add_sample(0, 25.0, 128.0, ts=now)
        self.store.flush(force=True)

        status, payload = self.call("GET", "/api/stats/memory?days=7")
        self.assertEqual(status, 200)
        self.assertEqual(payload["device_id"], 0)
        self.assertEqual(len(payload["samples"]), 1)
        self.assertEqual(payload["samples"][0]["percent"], 25.0)
        self.assertEqual(payload["samples"][0]["rss_mb"], 128.0)
        self.assertNotIn("ambient", payload["samples"][0])

    def test_memory_day_week_month_windows_return_only_memory_in_window(self):
        now = datetime.now()
        for age, rss in [(20, 120.0), (3, 130.0), (0, 140.0)]:
            moment = now - timedelta(days=age, hours=1)
            self.store.add_sample(0, 25.0, rss, ts=moment)
            self.store.add_sample(42, 19.5, 21.0, ts=moment)
        for days, expected in [(1, [140.0]), (7, [130.0, 140.0]),
                               (30, [120.0, 130.0, 140.0])]:
            with self.subTest(days=days):
                status, payload = self.call("GET", f"/api/stats/memory?days={days}")
                self.assertEqual(status, 200)
                self.assertEqual(payload["days"], days)
                self.assertEqual([row["rss_mb"] for row in payload["samples"]], expected)
                self.assertTrue(all(row["percent"] == 25.0 for row in payload["samples"]))

    def test_memory_days_defaults_to_seven_and_clamps(self):
        status, payload = self.call("GET", "/api/stats/memory?days=99")
        self.assertEqual(status, 200)
        self.assertEqual(payload["days"], 31)
        status, payload = self.call("GET", "/api/stats/memory?range=week")
        self.assertEqual(status, 200)
        self.assertEqual(payload["range"], "week")


class SchoolApiTests(_ApiTestBase):
    """Endpoints du calendrier scolaire, des vacances et du préchauffage."""

    def test_absence_window_is_saved_and_cleared(self):
        status, payload = self.call(
            "PUT",
            "/api/settings",
            {
                "presence_mode": "present",
                "absence_start": "2026-10-17",
                "absence_until": "2026-11-01",
            },
        )
        self.assertEqual(status, 200)
        settings = payload["settings"]
        self.assertEqual(settings["absence_start"], "2026-10-17")
        self.assertEqual(settings["absence_until"], "2026-11-01")

        status, payload = self.call(
            "PUT", "/api/settings", {"presence_mode": "present"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["settings"]["absence_start"], "")
        self.assertEqual(payload["settings"]["absence_until"], "")

    def test_absence_window_rejects_bad_dates(self):
        status, payload = self.call(
            "PUT", "/api/settings", {"absence_start": "17/10/2026"}
        )
        self.assertEqual(status, 400)
        self.assertIn("date", payload["error"].lower())

        status, payload = self.call(
            "PUT",
            "/api/settings",
            {"absence_start": "2026-11-02", "absence_until": "2026-11-01"},
        )
        self.assertEqual(status, 400)

    def test_preheat_cap_is_validated(self):
        status, payload = self.call(
            "PUT", "/api/settings", {"preheat_max_minutes": "90"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["settings"]["preheat_max_minutes"], "90")

        status, _payload = self.call(
            "PUT", "/api/settings", {"preheat_max_minutes": "999"}
        )
        self.assertEqual(status, 400)

    def test_school_calendar_endpoint(self):
        fake = mock.Mock()
        fake.ensure.return_value = [
            {"name": "Vacances de la Toussaint", "start": "2026-10-17",
             "end": "2026-11-02"},
        ]
        fake.ranges.return_value = fake.ensure.return_value
        fake.next_holiday.return_value = {
            "date": "2026-10-17",
            "name": "Vacances de la Toussaint",
            "kind": "school",
        }
        with mock.patch.object(
            main, "school_calendar_service", return_value=fake
        ):
            status, payload = self.call("GET", "/api/school-calendar?zone=A")
        self.assertEqual(status, 200)
        self.assertEqual(payload["zone"], "A")
        self.assertEqual(len(payload["ranges"]), 1)
        self.assertEqual(payload["next"]["name"], "Vacances de la Toussaint")

    def test_school_calendar_requires_zone(self):
        status, payload = self.call("GET", "/api/school-calendar")
        self.assertEqual(status, 200)
        self.assertEqual(payload["zone"], "")

    def test_room_preheat_toggle_is_persisted(self):
        room = self.store.add_room("Salon test")
        updated = self.store.update_room(room["id"], {"preheat": True})
        self.assertTrue(updated["preheat"])
        updated = self.store.update_room(room["id"], {"preheat": False})
        self.assertFalse(updated["preheat"])


if __name__ == "__main__":
    unittest.main()
