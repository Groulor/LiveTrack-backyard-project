# 0001 · Une scène 3D sur mesure plutôt qu'un moteur de carte

Date : 2 décembre 2026
Statut : acceptée

## Contexte

Le site de suivi doit montrer la boucle et les coureurs sur une carte dont le rendu soit premium : relief en volume, lumière rasante, brume, caméra inclinée, tracé lumineux. Les premières maquettes posaient une photo aérienne à plat, inclinée en CSS : le rendu restait « une photo penchée » et non un terrain.

La zone à montrer est petite et fixe : environ 3 × 4 km autour d'une boucle de 6,23 km, dans la forêt de Tronçais. Le relief y est faible (de 208 à 247 m sur la boucle).

## Décision

Construire une scène 3D sur mesure avec three.js :

- un maillage de terrain issu des altitudes LiDAR HD de l'IGN (MNT pour le sol, MNS pour la hauteur des arbres), avec une exagération verticale réglable ;
- la photo aérienne IGN plaquée sur ce terrain ;
- des effets propres (lumière, brume, flou de profondeur, halo du tracé, ambiance jour ou nuit) écrits en shaders ;
- le tracé GPX et les coureurs dessinés dans la scène.

Les données IGN de la zone sont téléchargées une seule fois (outil `tools/telecharger-donnees-ign.html`), préparées, puis servies comme fichiers statiques par notre serveur.

## Alternatives écartées

- **MapLibre GL avec tuiles IGN en direct.** Très bon moteur générique, mais le style est contraint (pas de shaders libres sur le terrain, effets limités), et le site dépendrait des serveurs IGN pendant la course.
- **Photo aérienne inclinée en CSS** (premières maquettes). Pas de volume, rendu plat.
- **Rendu pré-calculé (vidéo ou images Blender).** Très beau, mais figé : impossible de suivre un coureur en direct ou de déplacer la caméra.

## Conséquences

- Contrôle total du rendu, et aucune dépendance externe le jour de la course.
- Il faut un petit pipeline de préparation des données (assemblage des tuiles, conversion des altitudes en maillage).
- Si la zone change (autre lieu de course), il suffit de relancer l'outil de téléchargement avec une autre emprise.
- Le rendu doit rester fluide sur téléphone : maillage simplifié et textures adaptées sur mobile.
