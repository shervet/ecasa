"""Tests du client Wiser : lecture et consigne manuelle."""

import unittest
from unittest import mock

from ecasa.wiser import WiserClient, WiserError, _humidity_percent


class WiserClientTests(unittest.TestCase):
    def test_set_room_temperature_uses_request_override(self):
        client = WiserClient("http://127.0.0.1:1", "secret")

        with mock.patch.object(client, "_request", return_value={}) as request:
            ok = client.set_room_temperature(3, 20.0)

        self.assertTrue(ok)
        request.assert_called_once_with(
            "PATCH",
            "/data/domain/Room/3",
            {"RequestOverride": {"Type": "Manual", "SetPoint": 200}},
        )


class HumidityTests(unittest.TestCase):
    def make_client(self):
        return WiserClient("http://127.0.0.1:1", "secret")

    def test_humidity_from_room_stat(self):
        client = self.make_client()
        domain = {
            "Room": [
                {
                    "id": 1,
                    "Name": "Salon",
                    "CalculatedTemperature": 214,
                    "CurrentSetPoint": 200,
                    "RoomStatId": 100,
                }
            ],
            "Device": [
                {"id": 100, "ProductType": "RoomStat", "MeasuredHumidity": 48}
            ],
        }
        with mock.patch.object(client, "get_domain", return_value=domain):
            rooms = client.get_rooms()
        self.assertEqual(rooms[0]["humidity"], 48.0)

    def test_humidity_from_roomstat_collection(self):
        """Format réel du Hub : les mesures sont dans la collection RoomStat."""
        client = self.make_client()
        domain = {
            "Room": [
                {
                    "id": 1,
                    "Name": "Salon",
                    "CalculatedTemperature": 171,
                    "CurrentSetPoint": 200,
                    "RoomStatId": 2,
                }
            ],
            "Device": [{"id": 2, "ProductType": "RoomStat"}],
            "RoomStat": [
                {"id": 2, "MeasuredTemperature": 171, "MeasuredHumidity": 62}
            ],
        }
        with mock.patch.object(client, "get_domain", return_value=domain):
            rooms = client.get_rooms()
        self.assertEqual(rooms[0]["humidity"], 62.0)
        self.assertTrue(rooms[0]["has_room_stat"])

    def test_humidity_falls_back_to_room_field(self):
        client = self.make_client()
        domain = {
            "Room": [
                {
                    "id": 2,
                    "Name": "Bureau",
                    "CalculatedTemperature": 196,
                    "Humidity": 455,
                }
            ],
            "Device": [],
        }
        with mock.patch.object(client, "get_domain", return_value=domain):
            rooms = client.get_rooms()
        self.assertEqual(rooms[0]["humidity"], 45.5)

    def test_missing_or_invalid_humidity_is_none(self):
        client = self.make_client()
        domain = {
            "Room": [
                {"id": 3, "CalculatedTemperature": 196, "Humidity": -32768},
                {"id": 4, "CalculatedTemperature": 196, "Humidity": 15000},
            ],
            "Device": [],
        }
        with mock.patch.object(client, "get_domain", return_value=domain):
            rooms = client.get_rooms()
        self.assertIsNone(rooms[0]["humidity"])
        self.assertIsNone(rooms[1]["humidity"])

    def test_percent_normalization(self):
        self.assertEqual(_humidity_percent(48), 48.0)
        self.assertEqual(_humidity_percent(480), 48.0)
        self.assertEqual(_humidity_percent(4800), 48.0)
        self.assertIsNone(_humidity_percent(0))
        self.assertIsNone(_humidity_percent(None))
        self.assertIsNone(_humidity_percent("n/a"))
        self.assertIsNone(_humidity_percent(-5))


class ActuatorRoomMappingTests(unittest.TestCase):
    """Tests du rattachement actionneur -> pièce via HeatingActuatorIds."""

    def test_get_actuators_uses_heating_actuator_ids_mapping(self):
        """Sur firmware 3.18.3+, le Hub expose HeatingActuatorIds sur Room."""
        client = WiserClient("http://127.0.0.1:1", "secret")

        # Simule un Hub qui expose les pièces avec leurs actionneurs.
        domain = {
            "Room": [
                {"id": 1, "Name": "Salon", "HeatingActuatorIds": [1]},
                {"id": 3, "Name": "Hugo", "HeatingActuatorIds": [6]},
            ],
            "Device": [
                {"id": 1, "ProductType": "HeatingActuator", "CurrentSummationDelivered": 100},
                {"id": 6, "ProductType": "HeatingActuator", "CurrentSummationDelivered": 200},
            ],
        }

        # Simule un 404 sur HeatingActuator → fallback sur Device.
        def mock_request(method, path, payload=None):
            if path == "/data/domain/HeatingActuator":
                raise WiserError("Hub Wiser HTTP 404")
            if path == "/data/domain/":
                return domain
            return {}

        with mock.patch.object(client, "_request", side_effect=mock_request):
            # get_rooms() construit le mapping HeatingActuatorIds -> room_id.
            client.get_rooms()
            # get_actuators() utilise ce mapping.
            actuators = client.get_actuators()

        # Actionneur 6 doit être rattaché à la pièce 3 (Hugo), pas "Non attribué".
        actuator_by_id = {a["id"]: a for a in actuators if a.get("id")}
        self.assertIn(1, actuator_by_id, "Actionneur 1 devrait exister")
        self.assertIn(6, actuator_by_id, "Actionneur 6 devrait exister")
        self.assertEqual(actuator_by_id[1]["room_id"], 1, "Actionneur 1 -> Salon (pièce 1)")
        self.assertEqual(actuator_by_id[6]["room_id"], 3, "Actionneur 6 -> Hugo (pièce 3)")

    def test_get_actuators_fallback_on_heating_actuator_404(self):
        """Quand HeatingActuator 404, les actuators sont dérivés de Device."""
        client = WiserClient("http://127.0.0.1:1", "secret")

        domain = {
            "Room": [
                {"id": 1, "Name": "Salon", "HeatingActuatorIds": [1]},
            ],
            "Device": [
                {"id": 1, "ProductType": "HeatingActuator", "room": 1, "CurrentSummationDelivered": 100},
            ],
        }

        def mock_request(method, path, payload=None):
            if path == "/data/domain/HeatingActuator":
                raise WiserError("Hub Wiser HTTP 404")
            if path == "/data/domain/":
                return domain
            return {}

        with mock.patch.object(client, "_request", side_effect=mock_request):
            client.get_rooms()
            actuators = client.get_actuators()

        self.assertEqual(len(actuators), 1, "Un seul actionneur détecté")
        self.assertEqual(actuators[0]["id"], 1)
        self.assertEqual(actuators[0]["room_id"], 1, "Rattaché à la pièce 1 via Device.room")


if __name__ == "__main__":
    unittest.main()
