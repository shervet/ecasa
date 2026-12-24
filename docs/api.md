# API HTTP

Toutes les routes renvoient du JSON. Le serveur écoute sur `http://<hôte>:<port>`
(8780 par défaut) et sert aussi l'interface statique.

## Sécurité

- Les routes **sensibles** (réglages, Pronote, Tailscale, arrêt/redémarrage, import)
  sont réservées à la machine locale, sauf si `allow_remote_admin` est activé.
- « Machine locale » signifie **un vrai loopback** (127.0.0.0/8, `::1`) ou le
  réseau Tailscale (100.64.0.0/10). Les adresses du réseau local privé
  (192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12) ne comptent **pas** comme locales :
  pour administrer eCasa depuis le Wi‑Fi de la maison, active
  `allow_remote_admin` dans `config.json`, ou passe par Tailscale.
- Les routes en lecture (`/api/state`, `/api/meta`, `/api/energy`,
  `/api/weather`, `/api/system`, `/api/health`) restent accessibles sur le
  réseau local.
- Aucune authentification par jeton : eCasa est prévu pour un réseau de confiance
  (maison) ou un accès via Tailscale.
- Les secrets ne sont jamais renvoyés : seulement des booléens `*_set`.

## État et configuration

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/state` | Snapshot complet du moteur (pièces, appareils, plannings, forçages). |
| GET | `/api/meta` | Modes, jours, heure serveur. |
| GET | `/api/system` | Mémoire, disque, uptime, réseau, version. |
| GET | `/api/config` | Configuration publique (sans secrets). |
| PUT | `/api/config` | Enregistre la configuration. |
| POST | `/api/config/test` | Teste le compte Cozytouch. |
| PUT | `/api/settings` | Moteur, alternance A/B, défauts climatisation. |
| GET | `/api/weeks` | Surcharges de semaine A/B. |
| PUT | `/api/weeks` | Enregistre les surcharges. |
| GET | `/api/models` | Liste les modèles de planning (persistés côté serveur). |
| PUT | `/api/models` | Enregistre l'ensemble des modèles (`{"models":[...]}`). |

## Pièces, appareils, planning

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/rooms` | Liste des pièces. |
| POST | `/api/rooms` | Crée une pièce. |
| PUT/DELETE | `/api/rooms/{id}` | Modifie ou supprime une pièce. |
| PUT/DELETE | `/api/devices/{id}` | Modifie ou supprime un appareil. |
| PUT | `/api/programs/{id}/{A\|B}` | Planning d'une pièce ou d'un appareil. |
| POST | `/api/override` | Forçage temporaire (`device_id`, `mode`, `temp`, `minutes`). |
| DELETE | `/api/override/{device_id}` | Reprise du planning. |
| POST | `/api/apply` | Applique immédiatement l'état cible. |
| POST | `/api/sync` | Resynchronise les appareils. |

## Pronote

| Méthode | Route | Rôle |
| --- | --- | --- |
| POST | `/api/pronote/search` | Recherche un établissement. |
| POST | `/api/pronote/test` | Teste le compte. |
| POST | `/api/pronote/preview` | Aperçu d'une semaine (`week`, `switch_day`). |
| POST | `/api/pronote/import` | Importe (`room_id`, `weeks`, `days`, `scopes`, `switch_day`). |

`preview` renvoie aussi `scopes` : la portion de chaque jour que l'import a le droit
d'écrire (`full`, `prefix`, `suffix`). Le renvoyer tel quel à `import` garantit un
résultat identique à l'aperçu.

## Calendrier scolaire

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/school-calendar?zone=A` | Vacances de la zone, prochaine fermeture, état d'activation. |
| POST | `/api/school-calendar/refresh` | Force le téléchargement (`{zone}`), erreur 502 si l'API est injoignable. |

Le calendrier est mis en cache dans `data/school_calendar.json`. L'import
Pronote remplace les jours de fermeture par le planning de vacances choisi,
uniquement pour les semaines A/B déclarées « avec l'enfant ».

## Wiser

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/wiser/find` | Cherche le hub sur le réseau. |
| GET | `/api/wiser/schedules` | Liste les plannings disponibles. |
| GET | `/api/wiser/schedule/{id}` | Planning d'un appareil. |
| POST | `/api/wiser/import` | Importe dans eCasa. |

## Page d'accueil (snapshot)

`GET /api/state` renvoie un objet avec :

| Clé | Type | Description |
| --- | --- | --- |
| `now`, `week`, `iso_week` | string | Horloge du serveur, semaine en cours et numéro ISO. |
| `rooms` | array | Liste des pièces (id, nom, position, appareils associés). |
| `devices` | array | Tous les appareils connus (id, nom, mode, consigne, ambiance, statut). |
| `settings` | object | Réglages globaux (moteur, Pronote, alternance, etc.). |
| `presence` | object | Présence / absence / vacances (`reason`, `until`). |
| `weather` | object | Température extérieure, prévision. |
| `wiser_status` | object | `enabled`, `connected`, `rooms_count`, `energy_devices` (actionneurs avec compteur), `stale_actuators` (actionneurs dont le compteur ne bouge jamais : `id`, `room_id`, `room_name`, `since`, `value_kwh`). |
| `status` | object | `mock`, `last_poll`, `last_error`, `last_action`, `running`. |
| `storage` | object | `write_pending`, `write_total`, `write_size`, `write_rate`, `disk_usage`. |
| `logs` | array | Derniers événements (type, message, ts). |
| `model_links` | object | Pièces liées aux modèles (`{room_id: model_id, ...}`). |
| `model_names` | object | Noms des modèles (`{model_id: "Nom", ...}`). |
| `update` | object | `available`, `behind`, `current`, `remote`, `branch`, `error`. |
| `cpu` | object | Charge CPU (60 points), température CPU (Pi), uptime. |
| `disk` | object | Utilisation disque (total, used, free). |
| `system` | object | Hostname, os, architecture, python. |

## Historiques

L'historique horaire est stocké dans `data/history/` :

- fichier `history-YYYY-MM.jsonl` (par mois, ajout-only), une ligne par échantillon ;
- une ligne : `{"ts": "2024-01-15T08:00", "d": 123, "ambient": 215, "setpoint": 200, "mode": "heat"}` ;
- le facteur 10 est utilisé pour les températures (dixièmes de degré) ;
- un fichier `energy.jsonl` par jour dans le même dossier contient le delta de consommation Wiser ;
- le fichier `energy.json` dans `data/` est le cache MyElectricalData (format JSON).

## Calendrier scolaire

Les vacances sont stockées dans `data/school_calendar.json` :

- format : `{"zone": "A", "vacations": ["2024-07-01", "2024-08-31"], "holidays": [...]}` ;
- téléchargées quotidiennement depuis `data.education.gouv.fr` (dataset
  `fr-en-calendrier-scolaire`) si la zone est activée ;
- les jours fériés sont calculés localement (algorithme de Pâques) ;
- le TTL du cache est de 30 jours ;
- le bouton **Actualiser** force un re-téléchargement immédiat.

| Méthode | Route | Rôle |
| --- | --- | --- |
| POST | `/api/connectors/test` | Teste un connecteur (`{"id": "daikin"}`) et renvoie ses appareils. |
| GET | `/api/connectors/{id}/devices` | Liste les appareils du connecteur (mode, consigne, ambiance). |
| POST | `/api/connectors/{id}/apply` | Applique un mode et une consigne (`{"device_id": …, "mode": "heat", "temp": 20.5}`). |
| GET | `/api/connectors/{id}/snapshot` | Lecture des états (zone/amies pour Frisquet). |
| POST | `/api/connectors/{id}/order` | Envoie une consigne (Frisquet : `{"device_id": "CH:1", "mode": "heat", "temp": 21.5}`). |
| GET | `/api/discover` | Liste les appareils découverts sur le compte Atlantic. |
| POST | `/api/discover` | Rafraîchit la découverte des appareils. |

Le catalogue (libellés, champs, état) est exposé par `GET /api/meta` (clé
`connectors`) et rendu en panneaux dépliables dans Réglages → Appareils.

## Statistiques

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/stats?range=day|week\|month&date=…&room_id=…` | Statistiques thermiques par pièce. Seaux : 96 de 15 min (`day`), 168 horaires (`week`), un par mois sur une fenêtre glissante de 7 mois terminée par celui de `date` (`month`, mois de tête et de queue sans mesure retirés, champ `months`). |
| GET | `/api/stats/temperature?date=YYYY-MM-DD` | Température moyenne extérieure pour une date. |
| GET | `/api/stats/memory?days=N` | Historique utilisation mémoire eCasa (RAM + RSS), un seau de 15 min par point. `days=N` (1 à 31) renvoie une **fenêtre glissante réelle** de N × 24 h terminée maintenant (`start_dt = now − N jours`), avec `start`/`end` en dates. La page Santé propose `days=1` (Jour), `days=7` (Semaine, défaut) et `days=30` (Mois). Alternative calendaire : `range=day`, `week`, `month` ou `all`. Les points contiennent `percent` (RAM utilisée) et `rss_mb` (RSS eCasa en Mo), jamais de températures. |
| GET | `/api/stats/memory-realtime` | Courbe mémoire temps réel (60 dernières minutes, un point par minute, en mémoire vive : perdue au redémarrage). Repli de la page Santé quand l'historique persistant est vide. |
| GET | `/api/weather` | Météo et température extérieure. |
| GET | `/api/weather/search?q=…` | Recherche de ville. |
| GET | `/api/energy?view=day\|week\|month\|year&month=…&refresh=1&as_of=1` | Consommation électrique. MyElectricalData (Enedis) ou ConsoAPI (bokup), selon `energy_provider`. |
| GET | `/api/energy/history?period=day\|week\|month\|year` | Consommation chauffage Wiser agrégée (`daily`, `weekly`, `monthly`, `yearly`) + ventilation `per_piece` par pièce. Inclut `pieces_status` : une entrée par pièce Wiser du hub avec `label`, `actuator_ids` et `state` ∈ `ok` (mesurée), `stale` (compteur publié mais jamais variable), `no_meter` (aucun compteur exposé) ou `idle` (compteur vivant, pièce jamais chauffée). |
| POST | `/api/energy/test` | Teste le jeton et le PDL. |

## Journal, sauvegarde, exploitation

Le journal est inclus dans `GET /api/state` (clé `logs`) : la page Journal de
l'interface le lit depuis l'état temps réel, sans route dédiée.

| Méthode | Route | Rôle |
| --- | --- | --- |
| DELETE | `/api/logs` | Vide le journal. |
| GET | `/api/export` | Sauvegarde complète JSON. |
| POST | `/api/import` | Restaure une sauvegarde. |
| POST | `/api/storage/flush` | Force l'écriture disque. |
| GET | `/api/health` | Sonde de vie (200 = OK). |
| POST | `/api/control/restart` | Redémarre le service et les services externes. |
| POST | `/api/control/stop` | Arrêt propre. |

## Tailscale

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/tailscale/status` | Diagnostic complet. |
| POST | `/api/tailscale/up` | Connecte le nœud. |
| POST | `/api/tailscale/serve/enable` | Publie en HTTPS. |
| POST | `/api/tailscale/serve/disable` | Dépublie. |
| POST | `/api/tailscale/install` | Installe / désinstalle le client. |
| POST | `/api/tailscale/uninstall` | Désinstalle le client. |

## Mise à jour

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/update/check` | Vérifie si une mise à jour est disponible sur origin (git fetch + comparaison) et rafraîchit le cache quotidien. |
| POST | `/api/update/apply` | Applique la mise à jour (git pull + dépendances) puis redémarre le serveur. |

Le snapshot `/api/state` expose aussi un objet `update`
(`available`, `behind`, `current`, `remote`, `branch`, `checked_at`, `error`)
alimenté par la vérification quotidienne : il permet d'afficher la pastille
sans lancer git à chaque requête.

## Historique quotidien

Le fichier `data/history/history-YYYY-MM.jsonl` (par mois, ajout-only) contient
une ligne par échantillon horaire (15 min) :

```json
{"ts": "2024-01-15T08:00", "d": 123, "ambient": 215, "setpoint": 200, "mode": "heat"}
```

- `ts` : horodatage ;
- `d` : id de l'appareil ;
- `ambient` : température ambiante (dixièmes de degré) ;
- `setpoint` : consigne (dixièmes de degré) ;
- `mode` : `heat`, `cool`, `off`, `auto`, `fan`, `dry` ;
- un fichier `energy.jsonl` par jour dans le même dossier contient le delta
  de consommation Wiser (champ `e` en kWh) ;
- le fichier `data/energy.json` est le cache MyElectricalData (format JSON).

## Exemples

```bash
# État complet
curl -s http://127.0.0.1:8780/api/state | jq .

# Forcer le salon en confort 21 °C pendant 2 h
curl -s -X POST http://127.0.0.1:8780/api/override \
  -H 'Content-Type: application/json' \
  -d '{"device_id": 1, "mode": "heat", "temp": 21, "minutes": 120}'

# Aperçu Pronote (semaine du 9 novembre 2026, bascule le lundi)
curl -s -X POST http://127.0.0.1:8780/api/pronote/preview \
  -H 'Content-Type: application/json' \
  -d '{"week": "2026-11-09", "switch_day": "monday"}'
```
