# Équipements

eCasa pilote le chauffage et la climatisation, regroupés en **pièces** :

- **Atlantic / Cozytouch** : chauffage et climatisation via le cloud Atlantic.
- **Schneider Wiser** : thermostats et actionneurs via la passerelle locale.
- **Connecteurs tiers** : Daikin, Bosch, Netatmo, Mitsubishi et Frisquet, chacun
  avec son panneau dédié dans **Réglages → Appareils**.

Une pièce associe un thermostat et un actionneur ; le planning s'applique à la pièce
entière. Plusieurs appareils peuvent être associés à la même pièce.

## Atlantic / Cozytouch

### Connexion

Renseigner dans **Réglages → Appareils → Cozytouch / Atlantic** (ou `config.json`)
l'e-mail et le mot de passe du compte Cozytouch, puis **Tester la connexion**.

Sans identifiants, eCasa démarre en **simulation** : appareils fictifs, interface
complète, aucune écriture réelle. Pratique pour découvrir l'outil ou développer.

### Modes et consignes

Selon les capacités exposées par l'appareil :

| Mode | Usage |
| --- | --- |
| `off` | Arrêt. |
| `heat` | Chauffage, consigne de confort/réduit. |
| `cool` | Climatisation, consigne de froid. |
| `dry` | Déshumidification. |
| `fan` | Ventilation seule. |
| `auto` | Régulation automatique si l'appareil le permet. |

eCasa applique la consigne du créneau de planning en cours (confort ou réduit) et
respecte les capacités réelles de l'appareil : une consigne hors plage est bornée.

### Climatisation : soufflerie et orientation

Dans **Réglages → Appareils → Cozytouch / Atlantic → Réglages climatisation**, deux
défauts sont appliqués à chaque cycle sur les appareils qui exposent ces capacités :

- **Soufflerie** (`atlantic_fan_default`) : vide (inchangé), `low`, `med`, `high`, `auto`, `quiet` (silencieuse, appareils compatibles).
- **Orientation du flux** (`atlantic_airflow_default`) : vide, `swing` (balayage) ou
  `pos1` … `pos6` (position fixe).

Le choix **Silencieuse** active la capacité Cozytouch `100802` avec la vitesse
basse (`100801 = 1`) : ce n'est pas simplement la vitesse basse. Choisir ensuite
une autre vitesse désactive le silencieux. Un appareil sans cette capacité ignore
le choix silencieux, sans modifier sa ventilation.

Une valeur vide laisse le réglage fait sur la télécommande. Aucune écriture n'est faite
quand l'appareil est à l'arrêt, et les deux capacités sont réécrites après un changement
de mode (certaines télécommandes les réinitialisent).

### Capteur de température d'une clim Atlantic

Une clim peut afficher la température d'un **thermostat Wiser** plutôt que la
sienne : c'est le champ *Capteur de température* de **Réglages → Appareils**
(`temp_sensor_device_id`). eCasa propose alors automatiquement un thermostat
Wiser **de la même pièce eCasa** ; deux pièces séparées (« Salon » avec la clim,
« Salon wiser » avec le thermostat) gardent chacune leur relevé, sinon les deux
cartes affichent le même nombre et on croit à deux sondes en panne.

- Un choix fait à la main (une sonde, ou « Aucun capteur dédié ») est
  **définitif** : il est marque `temp_sensor_locked` et l'association
  automatique ne le réécrit plus.
- Les anciennes liaisons créées par la règle « la pièce du hub dont le nom
  contient *salon* » sont retirées au premier cycle quand le thermostat se
  trouve dans une autre pièce eCasa.

### Absence / hors gel natif Atlantic

Quand l'appareil expose les capacités `100260` (période d'absence) et `100261`
(état d'absence), les modes **Absent** et **Vacances** d'eCasa utilisent désormais
l'absence native : la température est gérée par la clim, sans écrire de consigne,
de vitesse de ventilation ou de position de volets. Le mode Chauffage est
sélectionné si nécessaire, pour ne pas rester en Froid ou à l'arrêt.

Sur la Murao Smart testée, le bouton **10 °C** de la télécommande fait passer
`100261` à `1` et `100260` à `[0,18446744073709551615]`. eCasa reproduit ces
paramètres pour une absence sans échéance côté clim ; le retour est géré par eCasa.
Il ne modifie pas la consigne générique d'absence `172` (7 °C sur cet appareil),
qui ne permet pas de déduire la température réellement utilisée par le mode natif.
La consigne de chauffage normale retournée par l'API (16 °C dans ce test) n'est
pas affichée comme une consigne de hors gel : l'interface indique **Hors gel natif**.

Au retour en **Présent** ou à la fin des vacances, eCasa désactive l'absence
native, efface sa période puis réapplique le planning. Cela suppose que le moteur
eCasa soit actif ; il ne programme pas de date de retour dans la clim.
Les anciens réglages de température et mode hors gel restent conservés mais ne
sont plus utilisés sur les appareils compatibles. Sur les appareils sans ces
capacités, le comportement réglable précédent est conservé. Wiser est inchangé.

### Forçages temporaires

Depuis l'accueil ou la feuille d'un appareil : choisir un mode et une consigne, puis
une durée. eCasa applique le forçage immédiatement et **reprend le planning
automatiquement** à l'échéance. Un forçage peut être annulé à tout moment.

### Confirmation des ordres

Les ordres Atlantic passent par le cloud : la confirmation peut prendre de quelques
secondes à une minute. Si elle n'arrive pas dans la fenêtre d'attente, eCasa conserve
l'état demandé et journalise un **avertissement** (niveau `avertissement`, pas une
erreur) : l'ordre est généralement appliqué avec du retard.

## Schneider Wiser

### Découverte

1. **Réglages → Appareils → Schneider Wiser** : activer la passerelle.
2. Renseigner l'adresse du hub (ou cliquer sur **Chercher le Hub**).
3. Saisir la clé locale du hub, puis **Tester**.

### Appareils et plannings

eCasa lit les pièces, thermostats et actionneurs du hub. Les plannings Wiser (par pièce
et par jour) peuvent être importés dans son propre planning : l'import convertit les
points de consigne Wiser en créneaux eCasa et **remplace le planning de l'appareil pour
les semaines choisies** (A, B ou les deux).

### Consommation électrique

Les actionneurs Wiser qui exposent un compteur (`CurrentSummationDelivered`) sont suivis
automatiquement :

- chaque delta positif du compteur est enregistré dans `data/history/energy.jsonl` ;
- l'onglet **Stats** affiche la carte **« Consommation chauffage (Wiser) »** avec les
  vues Jour, Semaine, Mois et Année ;
- un actionneur sans compteur (ou qui renvoie une valeur vide) est ignoré : il ne
  produit ni ligne ni faux pic ;
- **un compteur « figé »** (le hub publie une valeur `CurrentSummationDelivered`
  qui ne bouge jamais, par exemple un relais sans mesure réelle) ne peut jamais
  produire de ligne : la pièce correspondante est alors listée sous le graphique
  avec un badge **« compteur figé »** (ou **« non mesuré »** si le hub n'expose
  aucun compteur), au lieu de disparaître sans explication. Ces actionneurs sont
  également exposés dans `wiser_status.stale_actuators` de `/api/state` ;
- seules les pièces **réellement en demande de chaleur** sont signalées ainsi :
  une pièce à l'arrêt (hors gel) a normalement un compteur immobile, et l'alerter
  serait un faux positif. Un délai d'une heure après le démarrage évite aussi
  l'alerte prématurée juste après un redémarrage ;
- la carte n'apparaît **que si un Hub Wiser est configuré et qu'au moins un actionneur
  renvoie une consommation**. Sans cela, elle est totalement absente de la page.

Contrairement à la consommation Enedis (compteur Linky), cette mesure est celle des
radiateurs pilotés par Wiser : elle ne couvre pas la maison entière.

## Autres systèmes (connecteurs)

Chaque système a son panneau dépliable dans **Réglages → Appareils** : on saisit les
accès, on active l'interrupteur du panneau, on enregistre, puis **Synchroniser** liste
les appareils détectés avec leur mode, leur consigne et l'ambiance. Une ligne = un
appareil : choisir le mode, la consigne, puis **Appliquer** (commande envoyée
immédiatement).

| Système | Type | État | Champs |
| --- | --- | --- | --- |
| **Daikin** | Local (boîtier Wi-Fi, API HTTP) | **Opérationnel** : lecture (mode, consigne, ambiances) et écriture (`/aircon/set_control_info`). | Adresse du boîtier, clé d'accès (facultative). |
| **Bosch** | Local (contrôleur Smart Home, API HTTPS) | **Opérationnel** : appairage automatique au premier accès (`POST /smarthome/clients`), lecture des thermostats et écriture des consignes (`RoomClimateControl`). Au premier test, maintenir le bouton du contrôleur enfoncé ; le certificat client est généré et conservé dans `data/bosch/`. | Adresse, port (8444), mot de passe du contrôleur, certificat et clé client facultatifs. |
| **Netatmo** | Cloud (OAuth2, compte développeur) | **Opérationnel** : lecture des pièces et écriture des consignes manuelles. | Client ID, client secret, refresh token. |
| **Mitsubishi** | Cloud (MELCloud) | **Opérationnel** : lecture (ListDevices) et écriture (SetAta). | Identifiant et mot de passe MELCloud. |
| **Frisquet** | Cloud (API mobile Frisquet Connect) | **Bêta** : lecture des zones et envoi des consignes. API non officielle, à valider sur un compte réel. | Identifiant et mot de passe Frisquet Connect, numéro de site (0 = premier site du compte). |

### Activation des connecteurs

Tous les connecteurs tiers sont **inactifs par défaut** (`enabled = "0"`). Un système
fraîchement ajouté n'interroge son cloud qu'après activation explicite de l'interrupteur
du panneau, puis enregistrement. Le panneau reste replié et grisé tant qu'il est inactif.
L'activation est aussi nécessaire pour que **Tester** et **Synchroniser** fassent un
appel réseau.

### Frisquet : zones et consignes

Le connecteur Frisquet expose chaque **zone** de la chaudière comme un appareil :

- identifiant `"{identifiant_chaudiere}:{numero_zone}"` ;
- ambiance lue dans `TAMB` (dixièmes de °C) ;
- consigne lue selon le sélecteur : `CONS_CONF` (confort), `CONS_RED` (réduit) ou
  `CONS_HG` (hors gel) ;
- modes exposés : `auto`, `heat`, `off` ;
- écriture via `POST /api/v1/ordres/{identifiant}` (`SELECTEUR_Z*` et `CONS_CONF_Z*`),
  consigne bornée entre 5 et 25 °C.

Le numéro de site permet de choisir la chaudière quand le compte en contient plusieurs ;
laisser vide ou `0` sélectionne le premier site.

### Limites communes

- Les connecteurs se pilotent depuis leur panneau ou par l'API
  (`GET /api/connectors/{id}/devices`, `POST /api/connectors/{id}/apply`) ; ils ne sont
  pas encore branchés au planning automatique A/B ni à Pronote.
- Chaque appareil peut être **désactivé individuellement** (interrupteur de sa ligne) :
  eCasa continue de le lire mais ne lui envoie plus de consigne.
- Les secrets ne sont jamais renvoyés au navigateur : l'interface n'affiche qu'un
  indicateur « valeur enregistrée ».
- Frisquet est le seul connecteur marqué **bêta** : son API est celle de l'application
  mobile, non documentée par le fabricant.

## Planning

Le planning est un agenda 24 h par pièce, sur deux semaines (**A** et **B**) :

- créer, déplacer, supprimer un créneau ;
- consulter le **calendrier hebdomadaire** d'une pièce depuis l'accueil (feuille
  « Planning · Pièce ») ;
- dupliquer un jour ou une semaine ;
- copier la semaine A vers B (et inversement) ;
- enregistrer des **modèles** de semaine réutilisables (page **Modèles**, persistés
  côté serveur dans `data/state.json`) ;
- lier un modèle à une ou plusieurs pièces : la pièce suit alors les modifications du
  modèle ;
- appliquer des **surcharges** ponctuelles sans modifier le planning de base.

Un créneau définit une heure de début, un mode et une consigne. Le créneau s'applique
jusqu'au suivant.

## Semaines A/B

Deux modes :

- **Parité ISO** : A et B alternent une semaine sur deux.
- **Pas d'alternance** : toutes les semaines sont traitées comme la semaine A.

L'option **Inverser A et B** décale la parité sans changer les plannings.

Le **jour d'alternance** (lundi ou vendredi) est réglé dans la section Pronote : il
détermine quand la semaine bascule et quelle portion du vendredi/lundi appartient à
Pronote.
