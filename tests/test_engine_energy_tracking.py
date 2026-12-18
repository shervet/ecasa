"""Non-régression : le suivi d'énergie Wiser ne doit jamais casser poll().

Incident du 2026-12-06 : le bloc énergie ajouté dans ``Engine.poll()`` utilisait
``Path``, ``ROOT`` et ``json`` sans les importer → ``NameError`` à chaque cycle
dès que le Hub Wiser répondait → service systemd en boucle de redémarrage.
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ecasa.engine import Engine  # noqa: E402
from ecasa.storage import MemoryStore  # noqa: E402
from ecasa.wiser import WiserError  # noqa: E402


class EmptyCloudClient:
    """Cloud Atlantic sans appareil : seul le bloc Wiser nous intéresse."""

    def get_setup(self):
        return {"devices": []}


class FakeWiserClient:
    def __init__(self, actuators=None):
        self.actuators = list(actuators or [])

    def get_rooms(self):
        return []

    def get_actuators(self):
        return [dict(item) for item in self.actuators]


class EnergyTrackingTests(unittest.TestCase):
    def test_poll_without_history_dir_does_not_crash(self):
        store = MemoryStore(None)
        wiser = FakeWiserClient(
            [{"id": 5, "current_summation_delivered": 1000}]
        )
        engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)

        engine.poll()
        self.assertIsNone(engine.last_error)
        # Premier passage : la valeur courante sert de référence, aucune
        # écriture de delta n'est produite.
        self.assertEqual(engine.wiser_energy_prev[5], 1.0)

        wiser.actuators = [{"id": 5, "current_summation_delivered": 1500}]
        engine.poll()
        self.assertIsNone(engine.last_error)
        self.assertEqual(engine.wiser_energy_prev[5], 1.5)
        self.assertEqual(engine.wiser_energy[5], 1.5)

    def test_poll_writes_delta_to_history_energy_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = MemoryStore(None, history_dir=tmp)
            wiser = FakeWiserClient(
                [{"id": 7, "current_summation_delivered": 2000}]
            )
            engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)

            energy_file = Path(store.history_dir) / "energy.jsonl"

            engine.poll()
            self.assertIsNone(engine.last_error)
            self.assertFalse(energy_file.exists())

            wiser.actuators = [{"id": 7, "current_summation_delivered": 2750}]
            engine.poll()
            self.assertIsNone(engine.last_error)
            self.assertTrue(energy_file.is_file())

            lines = energy_file.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(lines), 1)
            record = json.loads(lines[0])
            self.assertEqual(record["d"], 7)
            self.assertAlmostEqual(record["e"], 0.75)
            self.assertIn("T", record["t"])

    def test_poll_ignores_actuator_without_id(self):
        store = MemoryStore(None)
        wiser = FakeWiserClient(
            [
                {"id": None, "current_summation_delivered": 1000},
                {"id": 9, "current_summation_delivered": 3000},
            ]
        )
        engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)

        engine.poll()
        self.assertIsNone(engine.last_error)
        self.assertNotIn(None, engine.wiser_energy_prev)
        self.assertEqual(engine.wiser_energy_prev[9], 3.0)

    def test_frozen_counter_is_reported_as_stale_actuator(self):
        """Un compteur figé pendant que la pièce chauffe doit être signalé."""
        from datetime import timedelta

        store = MemoryStore(None)

        class RoomsWiser(FakeWiserClient):
            def get_rooms(self):
                return [
                    {"id": 1, "name": "Salon", "output_on": True},
                    {"id": 2, "name": "Chambre", "output_on": True},
                ]

        wiser = RoomsWiser(
            [
                # Actionneur 1 (Salon) : compteur figé, comme sur le hub réel.
                {"id": 1, "room_id": 1, "current_summation_delivered": 1000},
                # Actionneur 2 : compteur qui progresse normalement.
                {"id": 2, "room_id": 2, "current_summation_delivered": 500},
            ]
        )
        engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)
        engine.poll()
        # Un seul relevé : la valeur courante sert de référence, pas d'alerte.
        self.assertEqual(engine.wiser_stale_actuators(), [])

        wiser.actuators = [
            {"id": 1, "room_id": 1, "current_summation_delivered": 1000},
            {"id": 2, "room_id": 2, "current_summation_delivered": 900},
        ]
        engine.poll()
        # Anti-alerte au démarrage : le délai n'est pas écoulé.
        self.assertEqual(engine.wiser_stale_actuators(), [])

        engine.wiser_energy_first_seen[1] -= timedelta(hours=5)
        stale = engine.wiser_stale_actuators()
        self.assertEqual([item["id"] for item in stale], [1])
        self.assertEqual(stale[0]["room_id"], 1)
        self.assertIsNotNone(stale[0]["since"])
        # Le compteur vivant (2) n'est jamais signalé.
        self.assertNotIn(2, [item["id"] for item in stale])

    def test_idle_room_with_still_counter_is_not_reported(self):
        """Hors gel : compteur immobile mais pièce jamais en chauffe = normal."""
        from datetime import timedelta

        store = MemoryStore(None)

        class ColdRoomWiser(FakeWiserClient):
            def get_rooms(self):
                # Bureau en hors gel : le hub ne demande aucune chaleur.
                return [{"id": 4, "name": "Bureau", "output_on": False, "demand_percent": 0}]

        wiser = ColdRoomWiser(
            [{"id": 7, "room_id": 4, "current_summation_delivered": 379229}]
        )
        engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)
        engine.poll()
        engine.wiser_energy_first_seen[7] -= timedelta(hours=10)
        engine.poll()

        self.assertEqual(engine.wiser_stale_actuators(), [])

    def test_stale_actuator_carries_hub_room_name(self):
        """Le badge doit pouvoir nommer la pièce du hub, pas l'actionneur."""
        from datetime import timedelta

        class RoomsWiser(FakeWiserClient):
            def get_rooms(self):
                return [{"id": 1, "name": "Salon", "output_on": True}]

        store = MemoryStore(None)
        wiser = RoomsWiser([{"id": 1, "room_id": 1, "current_summation_delivered": 1000}])
        engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)
        engine.poll()
        engine.wiser_energy_first_seen[1] -= timedelta(hours=5)

        stale = engine.wiser_stale_actuators()
        self.assertEqual(stale[0]["room_name"], "Salon")

    def test_poll_reports_wiser_error_without_raising(self):
        class BrokenWiser(FakeWiserClient):
            def get_actuators(self):
                raise WiserError("hub injoignable")

        engine = Engine(
            MemoryStore(None), EmptyCloudClient(), wiser_client=BrokenWiser()
        )

        engine.poll()  # ne doit pas lever
        self.assertIn("Wiser", engine.last_error or "")
        self.assertIn("hub injoignable", engine.last_error or "")

    def test_poll_survives_unexpected_energy_error(self):
        class WeirdActuator(FakeWiserClient):
            def get_actuators(self):
                return [{"id": 1, "current_summation_delivered": "pas-un-nombre"}]

        engine = Engine(
            MemoryStore(None), EmptyCloudClient(), wiser_client=WeirdActuator()
        )

        engine.poll()  # conversion impossible : absorbée, pas de crash
        self.assertIn("Wiser énergie", engine.last_error or "")

    def test_actuator_without_counter_is_ignored(self):
        """Un actionneur sans CurrentSummationDelivered ne produit rien."""
        with tempfile.TemporaryDirectory() as tmp:
            store = MemoryStore(None, history_dir=tmp)
            wiser = FakeWiserClient(
                [
                    {"id": 1, "current_summation_delivered": None},
                    {"id": 2, "current_summation_delivered": 4000},
                ]
            )
            engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)

            engine.poll()
            self.assertIsNone(engine.last_error)
            self.assertEqual(engine.wiser_energy_devices, {2})
            self.assertNotIn(1, engine.wiser_energy_prev)

            energy_file = Path(store.history_dir) / "energy.jsonl"
            self.assertFalse(energy_file.exists())

    def test_late_counter_does_not_create_fake_consumption(self):
        """Le compteur absent puis présent ne doit pas être compté d'un coup."""
        with tempfile.TemporaryDirectory() as tmp:
            store = MemoryStore(None, history_dir=tmp)
            wiser = FakeWiserClient(
                [{"id": 3, "current_summation_delivered": None}]
            )
            engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)

            engine.poll()
            self.assertEqual(engine.wiser_energy_devices, set())

            wiser.actuators = [{"id": 3, "current_summation_delivered": 9000}]
            engine.poll()
            self.assertIsNone(engine.last_error)

            energy_file = Path(store.history_dir) / "energy.jsonl"
            self.assertFalse(energy_file.exists())
            self.assertEqual(engine.wiser_energy_devices, {3})
            self.assertEqual(engine.wiser_energy_prev[3], 9.0)

    def test_snapshot_exposes_energy_devices(self):
        store = MemoryStore(None)
        wiser = FakeWiserClient(
            [
                {"id": 4, "current_summation_delivered": 1500},
                {"id": 8, "current_summation_delivered": None},
            ]
        )
        engine = Engine(store, EmptyCloudClient(), wiser_client=wiser)
        engine.poll()

        status = engine.snapshot()["wiser_status"]
        self.assertTrue(status["enabled"])
        self.assertEqual(status["energy_devices"], [4])

    def test_snapshot_without_wiser_has_empty_energy_devices(self):
        engine = Engine(MemoryStore(None), EmptyCloudClient())
        status = engine.snapshot()["wiser_status"]
        self.assertFalse(status["enabled"])
        self.assertEqual(status["energy_devices"], [])


if __name__ == "__main__":
    unittest.main()
