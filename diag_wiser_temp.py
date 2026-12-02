"""Diagnostic: quelle est la VRAIE source de temperature du Salon ?"""
import json
import sys

sys.path.insert(0, "/home/admin/ecasa")
CFG = json.load(open("/home/admin/ecasa/config.json", encoding="utf-8"))

from ecasa.wiser import WiserClient  # noqa: E402

client = WiserClient(CFG["wiser_host"], CFG.get("wiser_secret") or "")
domain = client.get_domain()

raw_rooms = domain.get("Room") or []
if isinstance(raw_rooms, dict):
    raw_rooms = list(raw_rooms.values())
raw_stats = domain.get("RoomStat") or []
if isinstance(raw_stats, dict):
    raw_stats = list(raw_stats.values())
raw_devices = domain.get("Device") or []
if isinstance(raw_devices, dict):
    raw_devices = list(raw_devices.values())


def as_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


stats_by_id = {}
for s in raw_stats:
    if isinstance(s, dict) and s.get("id") is not None:
        stats_by_id[as_int(s["id"])] = s
for d in raw_devices:
    if isinstance(d, dict) and d.get("ProductType") == "RoomStat" and d.get("id") is not None:
        stats_by_id.setdefault(as_int(d["id"]), d)

print("PIECES WISER BRUTES (ce que le Hub expose)")
print("=" * 78)
for r in raw_rooms:
    if not isinstance(r, dict):
        continue
    rid = as_int(r.get("id"))
    name = r.get("Name")
    calc = r.get("CalculatedTemperature")
    setp = r.get("CurrentSetPoint")
    stat_id = r.get("RoomStatId")
    stat = stats_by_id.get(as_int(stat_id)) if stat_id is not None else None
    stat = stat or {}
    measured = stat.get("MeasuredTemperature")
    offset = stat.get("TemperatureOffset")
    disp = r.get("DisplayedSetPoint")
    print("%-22s id=%-4s" % (name, rid))
    print("   Room.CalculatedTemperature = %s   -> /10 = %s" % (calc, (calc / 10.0) if isinstance(calc, (int, float)) else "n/a"))
    print("   Room.RoomStatId            = %s" % stat_id)
    print("   RoomStat.MeasuredTemperature = %s -> /10 = %s" % (measured, (measured / 10.0) if isinstance(measured, (int, float)) else "n/a"))
    print("   RoomStat.TemperatureOffset = %s" % offset)
    print("   Room.CurrentSetPoint       = %s" % setp)
    print("   Room.DisplayedSetPoint     = %s" % disp)
    print("   RoomStat present           = %s (id %s in stats: %s)" % (bool(stat), as_int(stat_id), as_int(stat_id) in stats_by_id))
    print("   autres champs Room utiles  : %s" % json.dumps({k: v for k, v in r.items() if k in ("Mode", "HeatingRate", "DemandType", "ScheduleId", "ControlCapabilities", "RoomStatId")}, ensure_ascii=False))
    print("-" * 78)

print()
print("CE QUE ECASA UTILISE (get_rooms normalise)")
print("=" * 78)
for room in client.get_rooms():
    print("%-22s temp=%s consigne=%s humidite=%s has_room_stat=%s" % (
        room.get("name"), room.get("temp"), room.get("setpoint"),
        room.get("humidity"), room.get("has_room_stat")))