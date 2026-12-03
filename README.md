# La Backyard de l'Hirondelle · suivi en direct

Site de suivi en direct de la Backyard de l'Hirondelle (forêt de Tronçais, 5 et 6 juin 2027) : chaque coureur est suivi sur la boucle de 6,23 km grâce à son téléphone ou à sa montre, et le public voit la course en temps réel sur une carte 3D.

## Ce que contient le dépôt

| Dossier | Contenu |
| --- | --- |
| `data/parcours/` | Le tracé officiel de la boucle (GPX). |
| `data/ign/` | Les données IGN de la zone (photo aérienne, altitudes LiDAR HD, BD TOPO), téléchargées une fois avec l'outil prévu. Non versionnées, trop lourdes. |
| `tools/` | Outils de préparation des données. |
| `web/` | Le site : scène 3D (three.js) et interface. `web/data/` est généré par `tools/preparer_scene.py`. |
| `tests/` | Tests (`python -m pytest`). |
| `docs/adr/` | Notes de décision d'architecture. |

## Préparer les données IGN

1. Ouvrir `tools/telecharger-donnees-ign.html` dans Chrome ou Edge (double-clic).
2. Cliquer sur « Tout télécharger ». La page récupère auprès de la Géoplateforme de l'IGN :
   - la photo aérienne et les altitudes LiDAR HD de la zone (décrites dans `manifeste.json`) ;
   - les compléments (décrits dans `complements.json`) : la BD TOPO de la zone (bâtiments, routes et chemins, plans d'eau, cours d'eau, zones de végétation) et un paysage élargi en basse définition.
3. Choisir le dossier `data/ign/` du dépôt, ou récupérer l'archive et la décompresser dedans.

Si les données de base sont déjà là, « Seulement les compléments » ne télécharge que la BD TOPO et le paysage élargi.

Les données IGN sont sous Licence Ouverte (Etalab 2.0) et doivent être créditées : « Source : IGN, Géoplateforme ».

## Lancer le site en local

1. Télécharger les données IGN (voir plus haut) dans `data/ign/`.
2. Préparer la scène : `python tools/preparer_scene.py` (Python 3, numpy, Pillow et scipy).
3. Servir le dossier `web/` : `python -m http.server 8000 --directory web`, puis ouvrir http://localhost:8000.

Paramètres d'adresse utiles :

| Paramètre | Effet |
| --- | --- |
| `?ambiance=jour`, `soir` ou `nuit` | Force la lumière (sinon selon l'heure de course : soir de 20:00 à 22:00, nuit jusqu'à 5:00, aube jusqu'à 7:00). |
| `?vitesse=60` | Vitesse de la simulation, en secondes de course par seconde (4 par défaut). |
| `?t=24000` | Instant de départ de la simulation, en secondes depuis 17:00. |
| `?fixe` | Coupe la rotation automatique de la caméra. |
| `?camera=proche` | Démarre au plus près du coureur suivi. |
| `?camera=x,z,distance,angle,azimut` | Démarre sur un point précis (mètres depuis le centre de la zone, angles en radians). |

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md) : une branche par sujet, des commits courts et complets, une pull request par étape.
