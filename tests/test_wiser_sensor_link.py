"""Sonde de référence d'une clim Atlantic : la règle est par pièce eCasa.

Incident du 2026-12-19 : les pièces « Salon » (clim Atlantic) et « Salon
wiser » (thermostat Wiser) affichaient exactement la même température. L'ancienne
règle d'association automatique reliait toute clim au thermostat Wiser dont la
pièce du *hub* s'appelait « Salon », sans regarder les pièces eCasa : la clim
affichait donc `wiser_ambient` (l'ambiance du Wiser) au lieu de sa propre sonde.
"""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ecasa import main as server  # noqa: E402
from ecasa.atlantic import MockAtlanticClient  # noqa: E402
from ecasa.engine import Engine, _auto_sensor_link, _is_legacy_salon_link  # noqa: E402
from ecasa.storage import MemoryStore  # noqa: E402

CLIM = 28129468
WISER = 9001
HUB_ROOMS = [{"id": 1, "name": "Salon"}]


class FakeWiserClient:
    def __init__(self, rooms=None, actuators=None):
        self._rooms = list(rooms or [])
        self._actuators = list(actuators or [])

    def get_rooms(self):
        return [dict(item) for item in self._rooms]

    def get_actuators(self):
        return [dict(item) for item in self._actuators]


class SensorLinkTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.store = MemoryStore(
            str(root / "state.json"), str(root / "history")
        )
        self.addCleanup(self.store.close)
        # « Salon » existe déjà dans un magasin neuf ; « Salon wiser » est
        # ajoutée pour reproduire la séparation faite par l'utilisateur.
        self.salon = next(
            room for room in self.store.rooms() if room["name"] == "Salon"
        )
        self.salon_wiser = next(
            (room for room in self.store.rooms() if room["name"] == "Salon wiser"),
            None,
        ) or self.store.add_room("Salon wiser")
        self.store.upsert_device(CLIM, "Clim")
        self.store.update_device(CLIM, {
            "device_type": "atlantic",
            "room_id": self.salon["id"],
            "cap_mode": 7,
            "cap_setpoint": 40,
            "cap_ambient": 117,
        })
        self.store.upsert_device(WISER, "Salon (Wiser)")
        self.store.update_device(WISER, {
            "device_type": "wiser",
            "wiser_room_id": 1,
            "room_id": self.salon_wiser["id"],
        })

    # -------------------------------------------------- règle par pièce eCasa

    def test_thermostat_in_another_room_is_not_linked(self):
        clim = self.store.device(CLIM)
        self.assertIsNone(_auto_sensor_link(self.store, clim))

    def test_thermostat_in_the_same_room_is_linked(self):
        self.store.update_device(WISER, {"room_id": self.salon["id"]})
        clim = self.store.device(CLIM)
        self.assertEqual(_auto_sensor_link(self.store, clim), WISER)

    def test_manual_choice_is_never_rewritten(self):
        self.store.update_device(WISER, {"room_id": self.salon["id"]})
        self.store.update_device(CLIM, {"temp_sensor_locked": 1})
        clim = self.store.device(CLIM)
        self.assertIsNone(_auto_sensor_link(self.store, clim))

    def test_clim_without_room_or_type_is_ignored(self):
        self.assertIsNone(_auto_sensor_link(self.store, {"device_type": "wiser"}))
        self.assertIsNone(_auto_sensor_link(self.store, {
            "device_type": "atlantic", "room_id": None,
        }))

    # ------------------------------------------------- nettoyage de l'ancien lien

    def test_legacy_salon_link_across_rooms_is_detected(self):
        self.store.update_device(CLIM, {"temp_sensor_device_id": WISER})
        clim = self.store.device(CLIM)
        self.assertTrue(
            _is_legacy_salon_link(self.store, clim, WISER, HUB_ROOMS)
        )

    def test_legacy_link_is_kept_when_the_rooms_match(self):
        self.store.update_device(WISER, {"room_id": self.salon["id"]})
        clim = self.store.device(CLIM)
        self.assertFalse(
            _is_legacy_salon_link(self.store, clim, WISER, HUB_ROOMS)
        )

    def test_other_sensor_is_kept(self):
        # Un capteur choisi ailleurs (pas la pièce « salon » du hub) est épargné.
        self.store.upsert_device(9004, "Bureau (Wiser)")
        self.store.update_device(9004, {
            "device_type": "wiser", "wiser_room_id": 4, "room_id": 3,
        })
        self.store.update_device(CLIM, {"temp_sensor_device_id": 9004})
        clim = self.store.device(CLIM)
        self.assertFalse(
            _is_legacy_salon_link(self.store, clim, 9004, HUB_ROOMS)
        )

    # ----------------------------------------------------- enregistrement UI

    def test_manual_sensor_choice_is_flagged_locked(self):
        """PUT /api/devices/{id} avec le capteur marque le choix comme manuel."""
        status, payload = self._put_device({"temp_sensor_device_id": 0})
        self.assertEqual(status, 200)
        device = payload["device"]
        self.assertEqual(device["temp_sensor_device_id"], 0)
        self.assertEqual(device["temp_sensor_locked"], 1)
        self.assertEqual(self.store.device(CLIM)["temp_sensor_locked"], 1)

    def test_unrelated_update_does_not_lock_the_sensor(self):
        """Sans le capteur dans le corps, le verrou n'est pas posé."""
        status, payload = self._put_device({"name": "Clim salon"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["device"]["name"], "Clim salon")
        self.assertFalse(self.store.device(CLIM).get("temp_sensor_locked"))

    def _put_device(self, changes):
        """Joue PUT /api/devices/{id} sans ouvrir de socket."""

        class Handler(server.Handler):
            def __init__(self, app, method, path, body):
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

        handler = Handler(
            SimpleNamespace(store=self.store, engine=None),
            "PUT",
            f"/api/devices/{CLIM}",
            json.dumps(changes).encode("utf-8"),
        )
        handler._api("PUT", f"/api/devices/{CLIM}")
        return handler.responses[-1]

    # ------------------------------------------------------------- bout en bout

    def _poll(self):
        cloud = MockAtlanticClient([{"device_id": CLIM, "name": "Clim"}])
        engine = Engine(
            self.store,
            cloud,
            wiser_client=FakeWiserClient(rooms=HUB_ROOMS),
        )
        engine.poll()
        return self.store.device(CLIM)

    def test_poll_drops_the_legacy_link(self):
        """La clim hérite d'un lien « salon » : il est retiré au premier poll."""
        self.store.update_device(CLIM, {"temp_sensor_device_id": WISER})
        self.assertEqual(self._poll()["temp_sensor_device_id"], 0)

    def test_poll_links_a_thermostat_of_the_same_room(self):
        self.store.update_device(WISER, {"room_id": self.salon["id"]})
        self.assertEqual(self._poll()["temp_sensor_device_id"], WISER)

    def test_poll_keeps_a_manual_choice(self):
        self.store.update_device(WISER, {"room_id": self.salon["id"]})
        self.store.update_device(CLIM, {
            "temp_sensor_locked": 1, "temp_sensor_device_id": 0,
        })
        self.assertEqual(self._poll()["temp_sensor_device_id"], 0)


if __name__ == "__main__":
    unittest.main()
