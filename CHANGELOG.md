# Journal des modifications

Toutes les modifications notables d'eCasa sont consignées ici. Le format
s'inspire de [Keep a Changelog](https://keepachangelog.com/fr/1.0.0/) et le
projet suit le [versionnage sémantique](https://semver.org/lang/fr/).

## [Non publié] - 24 décembre 2026 - Statistiques : la vue mois compare des mois

### Modifié

- Le graphique **Températures** en vue **mois** découpait le mois courant heure
  par heure (744 seaux) : l'axe des X ne pouvait donc porter que des jours,
  alors que la consommation électrique compare des mois entre eux. La vue mois
  est désormais une **fenêtre glissante de 7 mois** terminée par le mois de la
  date de référence, **un point par mois** (ambiance, consigne, extérieur),
  libellés `Sep 26`, `Oct 26`… comme dans la carte Consommation.
- Les mois de tête et de queue sans aucune mesure sont retirés de la courbe
  (un mois creux au milieu reste visible, la trouée dit la vérité) ; le champ
  `months` de `/api/stats` donne le nombre de mois effectivement renvoyés.
- La navigation par flèches décale toujours la fenêtre d'un mois ; le
  sous-titre de la carte affiche la fenêtre (`juin 26 → déc. 26`).
- Le tableau Détail liste maintenant un mois par ligne au lieu d'une heure.

### Ajouté

- `month_window()` et `window_bounds()` (`ecasa/stats.py`) : bornes de la
  fenêtre mensuelle, franchissement d'année géré (janvier remonte sur l'année
  précédente). `period_bounds()` garde ses bornes calendaires pour les autres
  vues.
- Tests : `tests/test_stats.py` (fenêtre de 7 mois, franchissement d'année,
  agrégation un point par mois avec extérieur moyenné, mois creux conservé au
  milieu, fenêtre sans mesure) et `tests/js/stats-axis-ticks.test.mjs` (un
  libellé par mois, espacement quand la place manque).
- Service worker `ecasa-v136`.

## [Non publié] - 24 décembre 2026 - Statistiques : axe des X des températures

### Corrigé

- Le graphique **Températures** de l'onglet Statistiques agrége ses mesures par
  heure (semaine, mois) ou par quart d'heure (jour). Libellé un par seau, le
  moteur de graphiques n'en gardait qu'un sur N pour tenir dans la largeur et
  débitait des heures isolées : en vue semaine on lisait « lun. / 21h », en vue
  mois « 09 / 14h », sans rapport avec la période affichée. La consommation
  électrique, dont les seaux sont déjà bornés par jour ou par mois, était épargnée.

### Ajouté

- `bucketAxisTicks()` (`web/js/utils.js`) pose des graduations explicites,
  transmises à `lineChart()` via `xTicks` :
  - vue **jour** : une heure pile toutes les trois heures (`00h`, `03h`, …) ;
  - vue **semaine** : un libellé par jour, jour de la semaine plus la date
    (`lun.` au-dessus de `21/12`) ;
  - vue **mois** : la date (`01/12`), espacée d'autant que le mois est long
    pour rester lisible ;
  - téléphone (`max-width: 900px` ou pointeur grossier) : cinq graduations
    maximum au lieu de huit.
- Tests `tests/js/stats-axis-ticks.test.mjs` (7 cas : pas d'heure isolée en
  semaine, espacement en mois, bornes inférieure et supérieure, seaux vides ou
  sans relevé de minuit, calendrier du dimanche).
- Service worker `ecasa-v135`.

## [Non publié] - 19 décembre 2026 - Salon et Salon wiser : deux relevés distincts

### Corrigé

- Les pièces « Salon » (clim Atlantic) et « Salon wiser » (thermostat Wiser)
  affichaient **exactement la même température** : l'association automatique
  reliait la clim au thermostat Wiser dont la pièce du *hub* s'appelait
  « Salon », sans tenir compte des pièces eCasa. La clim affichait alors
  `wiser_ambient` au lieu de sa propre sonde (écart réel : 19,0 °C contre
  18,5 °C). L'association est désormais **par pièce eCasa** : un thermostat
  d'une autre pièce n'est jamais emprunté, et les liaisons héritées de
  l'ancienne règle sont retirées au premier cycle.

### Ajouté

- `temp_sensor_locked` : un capteur choisi à la main dans Réglages (une sonde
  ou « Aucun capteur dédié ») n'est plus réécrit par l'association
  automatique. Le panneau n'envoie `temp_sensor_device_id` que s'il a changé.
- Service worker `ecasa-v134`.
- Tests `tests/test_wiser_sensor_link.py` (12 cas : même pièce, pièce
  différente, choix manuel, nettoyage de l'ancien lien, verrou posé par
  `PUT /api/devices`, bout en bout via `Engine.poll()`).

## [Non publié] - 19 décembre 2026 - Planning : le plan vacances n'efface plus les retours

### Ajouté

- `pronote_holiday_applied` (config) : trace de la semaine pour laquelle le plan
  « vacances » a déjà été écrit. La synchro Pronote nocturne, qui porte sur la
  même semaine, **conserve désormais le planning existant** des jours de vacances
  au lieu de les réécrire : une retouche faite à la main dans le Planning
  (un samedi, par exemple) survit à la synchro du soir. Une semaine différente
  repart d'un tampon neuf et le plan vacances s'applique de nouveau.

### Corrigé

- Le plan « vacances » n'est plus écrit chaque nuit par-dessus les créneaux
  modifiés à la main ; il ne l'est qu'une fois par semaine.

## [Non publié] - 19 décembre 2026 - Planning : les jours de vacances ne verrouillent plus

### Corrigé

- Pendant les vacances scolaires, le plan « vacances » du calendrier remplissait
  la journée **et** la marquait comme jour de cours : la pièce liée à Pronote
  était alors entièrement verrouillée dans le Planning, samedi et dimanche
  compris. Ces jours ne sont plus enregistrés comme jours de cours — le plan
  vacances s'applique toujours, mais la journée redevient éditable. Un vrai
  jour de cours (portée complète) reste verrouillé, et le jour d'alternance
  toujours libre.

### Ajouté

- Tests : `test_holiday_days_are_not_locked_as_school_days` et
  `test_weekend_without_holiday_stays_locked`.

## [Non publié] - 18 décembre 2026 - Consommation Wiser : pièces non mesurées

### Ajouté

- `/api/energy/history` renvoie `pieces_status` : une entrée par pièce Wiser du
  hub avec son libellé, ses actionneurs et un état — `ok` (mesurée), `stale`
  (compteur publié mais jamais variable), `no_meter` (aucun compteur exposé) ou
  `idle` (compteur vivant, pièce jamais chauffée).
- `wiser_status.stale_actuators` dans `/api/state` : actionneurs dont le hub
  publie un `CurrentSummationDelivered` qui ne bouge jamais (`id`, `room_id`,
  `room_name`, `since`, `value_kwh`). Seules les pièces déjà observées en
  demande de chaleur sont concernées : un radiateur à l'arrêt (hors gel) a
  normalement un compteur immobile.
- Sous le graphique **Consommation chauffage (Wiser)**, un badge par pièce
  impossible à mesurer — « compteur figé depuis le … » ou « non mesuré » — avec
  l'explication au survol. Ces pièces n'étaient auparavant que absentes du
  graphique, sans aucun indice.

### Corrigé

- Une pièce dont l'actionneur Wiser ne renvoie aucune variation de compteur
  disparaissait silencieusement des statistiques : le salon pouvait chauffer
  pendant des jours sans jamais apparaître. La pièce est désormais signalée.

### Modifié

- `get_rooms()` expose `output_on` et `demand_percent` (état réel de la pièce
  côté hub), utilisés pour distinguer compteur figé et pièce éteinte.
- Service worker `ecasa-v133`.

## [Non publié] - 15 décembre 2026 - Santé : périodes et détails mémoire

### Ajouté

- Sélecteur **Jour / Semaine / Mois** pour la mémoire dans Santé et sa vue
  agrandie : fenêtres glissantes de 24 h, 7 jours et 30 jours, chargées depuis
  l'historique persistant. Les dates réellement couvertes sont affichées ;
  aucun relevé n'est inventé pour compléter une période incomplète.
- Bulles sur les courbes mémoire : survol souris ou clic/appui pour épingler
  l'horodatage, le RSS eCasa, la RAM disponible et la RAM utilisée. Le repère
  suit le relevé réellement le plus proche dans le temps, même avec des trous.
  Nouvel appui, clic extérieur, Échap ou défilement pour fermer.
- Même interaction sur la courbe CPU de Santé ; bouton **Agrandir** distinct
  pour que consulter un relevé mémoire n'ouvre plus la vue agrandie.

### Modifié

- **Un seul axe Y en Mo** partagé par eCasa et la RAM disponible, sans axe droit.
- Conservation d'un historique persistant même s'il ne contient qu'un relevé ;
  repli temps réel uniquement s'il est vide ou indisponible.
- Service worker `ecasa-v132`.
- Tests API des fenêtres et des sources mémoire, tests de proximité temporelle,
  et contrôles navigateur bureau/tactile des sélecteurs, bulles, vue agrandie,
  requêtes concurrentes et nettoyage des interactions.

## [Non publié] - 15 décembre 2026 - Santé : RAM disponible

### Corrigé

- Le graphique mémoire de Santé affiche le RSS eCasa (Mo, axe gauche) et
  la RAM disponible de la machine (Mo, axe droit), au lieu du pourcentage
  de RAM utilisée. L'historique reste sur 7 jours avec repli temps réel.
  La RAM disponible est calculée depuis la RAM totale et la mémoire utilisée
  (convention MemAvailable, cache récupérable inclus).
- Le libellé accessible du graphique mémoire ne parle plus de températures.
  Les graphiques de Statistiques conservent leur comportement par défaut.
- Service worker `ecasa-v131` ; page Santé ajoutée à la coquille en cache.
- Tests de non-régression : rendu Santé avec données CPU distinctes, repli
  temps réel et isolation de l'API mémoire vis-à-vis des températures.

## [Non publi?] - 15 d?cembre 2026 - sant? : m?moire sur 7 jours glissants

### Modifi?

- **Graphique "M?moire eCasa" de la page Sant?.** Il ne lisait que
  `/api/stats/memory-realtime` (60 points en m?moire vive, donc 1 h) : la
  courbe restait bloqu?e sur la derni?re heure malgr? le filtre "7 jours"
  du frontend. La page interroge maintenant `/api/stats/memory?days=7`,
  aliment? par l'historique persistant (seaux de 15 min, 180 jours conserv?s),
  avec repli sur le temps r?el quand ce magasin est encore vide (installation
  neuve). L'axe X devient **proportionnel au temps** et ses graduations
  s'adaptent automatiquement ? l'?tendue r?elle des donn?es : pas de 30 min,
  puis 1 h, 2 h, 3 h, 6 h, 12 h et 24 h au-del? de quelques jours, align?s sur
  minuit local. Libell?s `HH:MM` sur moins d'un jour, `date|heure` ensuite,
  `jour|date` au pas quotidien. eCasa reste en Mo (axe gauche) et la RAM
  syst?me passe en % (axe droit) : la tendance de eCasa n'est plus ?cras?e par
  l'?chelle de la RAM totale.
- **`/api/stats/memory?days=N`** renvoie d?sormais une vraie fen?tre glissante
  de N x 24 h termin?e maintenant, au lieu de N dates calendaires (qui
  couvraient jusqu'? un jour de moins que demand?). `docs/api.md` est align?.
- Service worker `ecasa-v127` (nouveaux `charts.js` et `health.js`).

### Corrig?

- **R?gression axe X des graphiques Statistiques.** Le refactor de `lineChart()`
  (support `xs`/`xTicks` pour la m?moire) ne g?rait que le s?parateur `|` alors
  que les libell?s de Statistiques utilisent ` || ` : la 2e ligne (minutes,
  heure, mois?) ?tait tronqu?e. Le parseur accepte d?sormais `||` et `|`.
- Service worker `ecasa-v129` (correctif rendu charts).

### Ajout?

- Tests `test_memory_days_window_is_rolling_not_calendar` (un relev? ? 6 j 20 h
  doit ?tre conserv?, un relev? ? 7 j 2 h exclu) et
  `test_memory_days_defaults_to_seven_and_clamps` (bornage 1-31 jours).

## [Non publié] — revue complète de l'application (26–27 novembre 2026)

Revue complète du serveur, du moteur et de l'interface, suivie de la correction
des anomalies confirmées. Analyse menée par modules (moteur, API, connecteurs,
météo, énergie, statistiques, frontend), chaque anomalie reproduite avant
correction et vérifiée après.

### Corrigé — Sécurité

- **Garde d'administration inopérante sur le réseau local.** `_loopback()`
  traitait toute adresse privée RFC1918/CGNAT comme « locale », donc n'importe
  quelle machine du réseau atteignait `/api/config` (écriture),
  `/api/control/stop`, `/api/config/restore` et `/api/pronote/*` sans
  identifiant, `allow_remote_admin` n'avait aucun effet. Le vrai loopback
  (127.0.0.0/8, `::1`) et la plage Tailscale CGNAT (100.64.0.0/10) seuls sont
  considérés locaux ; les adresses LAN privées exigent `allow_remote_admin`
  (`api.md` est mis à jour en conséquence).

### Corrigé — Pertes de données et corruption

- **`config.json` écrit de façon non atomique.** Une écriture interrompue
  laissait un JSON tronqué et le démarrage suivant s'arrêtait sur
  « config.json illisible ». L'écriture passe désormais par un fichier
  temporaire unique puis `os.replace` (atomique) avec `fsync` ; un
  `config.json` illisible est renommé `config.json.broken-<horodatage>` et le
  serveur démarre sur les valeurs par défaut au lieu de s'arrêter.
- **Effacement de secrets non désarmé.** Après un enregistrement, seul
  `med_token_clear` était décoché ; les cinq autres cases « Effacer … »
  restaient armées et `collect()` les renvoyait à chaque enregistrement
  automatique suivant — avec le champ secret laissé vide (comportement
  documenté « garder le secret enregistré »), ce qui effaçait le token, le mot
  de passe ou la clé. Toutes les cases `*_clear` sont maintenant désarmées
  après un enregistrement réussi ; l'effacement ponctuel fonctionne toujours.
- **`import_data` fusionnait au lieu de remplacer.** Les appareils absents de
  l'archive importée survivaient, les plannings anciens restaient en place et
  une charge sans `temp` levait une `KeyError` non attrapée (HTTP 500).
  L'import vide maintenant appareils, forçages, créneaux, alternances et
  liaisons avant d'appliquer la sauvegarde, et lève `ValueError` (400 lisible)
  pour une pièce ou un créneau invalide.
- **`update_device` échangeait silencieusement `temp_min`/`temp_max`** — et la
  borne rejetée restait appliquée. La plage est validée *avant* affectation et
  une plage incohérente est refusée avec un message explicite.

### Corrigé — Robustesse réseau et moteur

- **Erreurs de transport non enveloppées.** `_http()` et `_request()`
  n'attrapaient que `HTTPError` et `URLError` : un délai dépassé à la lecture
  du corps (`TimeoutError`) ou une déconnexion en cours de réponse
  (`RemoteDisconnected`) s'échappaient en exception brute. Le moteur
  n'appliquait plus son repli documenté (60 s / 30 s) et
  `_apply()` interrompait les écritures restantes d'une séquence. Ces erreurs
  sont maintenant converties en `AtlanticError` / `WiserError`.
- **`next_change()` ignorait les créneaux délégués.** Une climatisation qui
  applique le planning d'une pièce dont l'actionnaire Wiser ne sait pas
  changer de mode renvoyait `None` : l'interface affichait un état commandé
  sans prochain changement et le préchauffage ne se déclenchait jamais. Le
  calcul partage maintenant `_control_slots()` avec `desired_for()`.
- **Disponibilité Wiser par appareil.** Tout appareil Wiser était marqué
  disponible dès que le Hub répondait, alors que le chemin Atlantic utilise la
  vue par appareil. Un appareil n'est disponible que si sa pièce a été vue à la
  dernière lecture.
- **Avertissement répété.** Le message « Mode … non pris en charge » était
  réécrit à chaque lecture (`tick()`, `_record_samples()`, `snapshot()`), ce
  qui noyait le journal d'événements sous 800 entrées identiques. Il n'est
  plus émis qu'au premier changement par appareil.
- **429 pendant l'authentification.** Un refus trop de requêtes à la connexion
  perdait son `RateLimited` (et son `retry_after`), donc le repli du moteur.
  `RateLimited` est maintenant levé avec le délai fourni.
- **Fuite mémoire du suivi de disponibilité.** `_missing` conservait les
  compteurs des appareils supprimés par l'utilisateur ; ils sont purgés à
  chaque lecture.
- **`_outside_temp_at` renvoyait la prévision du jour** pour une date passée
  (valeur du mauvais jour) ; il renvoie désormais `None`.

### Corrigé — Météo et courbe de chauffe

- **Trou de 25 jours dans la météo.** Le seuil de bascule vers l'endpoint
  Météo-France était de 88 jours alors que l'horizon réel d'AROME est d'environ
  63 jours (vérifié le 26/11/2026 : 93 horodatages renvoyés dont 28 jours
  entièrement vides). Toute plage située entre 63 et 88 jours en arrière
  perdait ses données extérieures — statistiques, courbe d'énergie et
  apprentissage de la courbe de chauffe (120 jours). Le seuil passe à 55 jours
  et les jours de tête vides sont redemandés à l'endpoint archive au lieu
  d'être abandonnés.
- **Modèle de préchauffage incohérent.** `advance_minutes()` calculait
  `τ·60·ln((consigne − ambiance)/eps)` alors que `fit_tau()` calibre
  `τ = τ₀ + τ₁·t_ext`, une équation différente qui ignorait la température
  extérieure. Le préchauffage démarrait jusqu'à ~3× trop tôt et la table de
  courbe de chauffe affichée était plate (13 lignes identiques à 120 min).
  `advance_minutes()` utilise maintenant le modèle calibré
  `τ·60·ln((consigne − eps − t_ext)/(ambiance − t_ext))` quand la température
  extérieure est connue, et conserve l'ancienne branche sans météo.

### Corrigé — Interface et statistiques

- **Fuites d'écouteurs.** `updateChrome()` posait de nouveaux écouteurs
  `click`/`keydown` sur `#statusDot` à chaque appel — une paire par seconde
  (~28 000 par jour) et chaque clic les déclenchait toutes. Ils sont posés une
  seule fois.
- **Titre d'onglet en retard.** `document.title` était assigné après
  `await mount()` : l'onglet gardait le titre de la page précédente pendant
  toute la durée du montage des pages lentes (réglages, santé). Il est défini
  avant l'attente.
- **« Aucun Hub détecté » jamais affiché.** Une erreur de précédence
  (`a + b ? x : y`) faisait que la concaténation toujours vraie choisissait
  toujours le second message ; l'état vide de la recherche Wiser affichait
  l'astuce de récupération de clé à la place du message d'erreur.
- **Modifications non enregistrées perdues.** Changer l'appareil actif ou
  lier une pièce à un modèle reconstruisait tous les plannings sans la
  confirmation déjà présente au changement de semaine ; les éditions en cours
  étaient effacées silencieusement.
- **Granularité des statistiques.** La vue jour affiche 96 tranches de 15 min,
  la vue semaine 168 tranches horaires et la vue mois 24 × jours du mois. Le
  stockage agrégeait déjà par tranche de 15 minutes ; les statistiques ne
  l'exposaient pas.
- **Ordonnancement du journal d'historique.** `flush_history()` émettait les
  lignes JSONL dans l'ordre non déterministe d'un `set` ; elles sont
  désormais triées `(jour, tranche, appareil)`.
- **Graphique des températures.** Les trois séries (ambiance, consigne,
  extérieur) partageaient deux axes Y ; elles ont maintenant un axe unique
  basé sur le min/max de toutes les séries. Les points isolés sont rendus en
  courts segments horizontaux plutôt qu'en pastilles, pour éviter un
  graphique en pointillés en vue mois.
- **`temperature_series`** comparait la couverture à 31 × 24 heures même pour
  un mois court ou une fenêtre tronquée ; le seuil se base sur les heures
  réellement présentes.
- **`build_stats`** signalait silencieusement l'absence de consigne lorsque
  l'actionnaire enregistré n'était pas un appareil de la pièce ; un
  avertissement est maintenant écrit.

### Corrigé — Validation des entrées (HTTP 500 → 400)

- `set_slots()` levait `TypeError`/`AttributeError` (non attrapés par les
  routes, donc 500) sur une `temp` explicitement nulle, un jour qui n'est pas
  une liste ou un créneau qui n'est pas un dictionnaire. Tous les cas lèvent
  désormais `ValueError` ; une température absente ou nulle retombe sur la
  valeur par défaut de 20 °C.
- `set_slots()` acceptait un `device_id`/`room_id` inexistant et créait des
  plannings fantômes.
- `/api/override` bornait mal `minutes` : une valeur énorme provoquait un
  `OverflowError` non attrapé (500) et une grande valeur créait un forçage
  quasi permanent. La durée est bornée à 1–1440 minutes.
- `consoapi_url`, `consoapi_pdl` et `consoapi_start` étaient enregistrés sans
  passer par `validate_consoapi_values()`, contrairement aux champs `med_*`.
- `pronote_wake_minutes` / `pronote_bedtime_minutes` : l'enregistrement
  acceptait 24:00 que la lecture ramenait ensuite à 23:59 (décalage d'une
  minute sans retour). Les deux bornes sont alignées à 23:59.

### Corrigé — Énergie

- `daily()` avec `refresh` ne demandait que les 7 derniers jours : un cache
  disque partiel n'était jamais complété sur ce chemin. La fenêtre demandée
  couvre maintenant les jours manquants **et** la fenêtre de revalidation.
- `_merge_days()` n'écrasait jamais un jour déjà présent en cache disque : une
  valeur révisée par Enedis restait éternellement périmée. Les jours de la
  fenêtre de revalidation sont désormais réécrits.
- L'unité d'une grandeur (`Wh` / `kWh`) est lue explicitement au lieu d'être
  supposée en Wh.
- Suppression de `_year_chunks()` (code mort).

### Corrigé — Fiabilité du stockage

- **Course d'écriture sur `state.json.tmp`.** Le drapeau `_structural_dirty`
  était remis à zéro sous verrou *avant* l'écriture sur disque hors verrou :
  deux écritures concurrentes (fil de fond toutes les 2 s + `flush(force=True)`
  des routes) pouvaient entrelacer deux `json.dump` sur le même chemin et
  laisser un état tronqué ou mélangé, que le démarrage suivant rejetait.
  Un verrou dédié couvre maintenant toute la séquence
  « construction → écriture → `os.replace` », avec repli du drapeau en cas
  d'échec.
- `delete_room()` laissait les créneaux de la pièce supprimée (données
  orphelines réécrites à chaque instantané).

### Tests

Suite complète : **523 tests automatisés** (+ tests JS et vérification de
syntaxe de tous les modules), dont 9 nouveaux tests de régression couvrant la
délégation de `next_change`, le franchissement de semaine, la déduplication de
l'avertissement, la disponibilité Wiser par appareil et le comportement de
`_outside_temp_at` sur dates passées / journée courante.

### Commits

| Référence | Objet |
| --- | --- |
| `7bbaab7` | Sondage ≥ 5 min (`MIN_POLL_SECONDS` 30 → 300) et axe Y unique pour les températures |
| `91d6b72` | Granularité des statistiques : 15 min / heure / 24 × jours |
| `a41db6b` | Points isolés rendus en courts segments (courbe continue en vue mois) |
| `2452ca1` | Import `config_backup` indépendant du répertoire courant + test de granularité |
| `17cfcd6` | Stockage : format d'historique 15 min confirmé et documenté |
| `1b726ba` | Garde LAN, validation ConsoAPI, écriture atomique, durcissement du stockage |
| `fb0f19e` | Enveloppe des erreurs de transport, capacités du mock, identifiants Wiser, annuaire Pronote |
| `7fa2df8` | Correctifs frontend (désarmement des effacements, fuite d'écouteurs, titre, astuce Hub, éditions non enregistrées) |
| `4863a16` | Horizon météo Météo-France + modèle de préchauffage calibré |
| `b4e9762` | Moteur : `next_change` et délégation, avertissements uniques, repli disque de l'énergie, unité |