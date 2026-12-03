# 0002 · Un monde miniature construit à partir du LiDAR

Date : 3 décembre 2026
Statut : acceptée

## Contexte

La première version de la scène 3D (note 0001) posait la photo aérienne sur le relief. Le rendu restait celui d'une photo plaquée, sombre et plate, loin de l'effet recherché : un monde miniature en volume, à la manière des jeux de gestion (Anno), avec une interface en verre par-dessus.

## Décision

Reconstruire le paysage en objets 3D à partir des données déjà téléchargées, sans nouvelle source :

- **Sol** : maillage du MNT (sol nu), teinté avec la photo aérienne étalonnée (verts de juin, ombres de la photo éclaircies, sous-bois sombre sous les arbres).
- **Forêt** : un houppier par sommet local du modèle de hauteur de végétation (MNS moins MNT), avec sa hauteur et sa vraie couleur relevée sur la photo. Environ 30 000 arbres dessinés en une seule instance.
- **Maisons** : surfaces surélevées, lisses et non végétales, regroupées puis ajustées en rectangles orientés ; murs clairs et toit à deux pans de la couleur relevée sur la photo.
- **Eau** : zones sombres, bleutées et sans texture sur la photo. Le LiDAR invente une surface au-dessus des étangs : on y efface la végétation.
- **Lumière** : soleil et ombres portées, trois réglages selon l'heure de course (jour, soir, nuit), fenêtres allumées le soir et la nuit, flou de maquette en haut et en bas de l'image.

La détection se fait une fois, dans `tools/preparer_scene.py`, qui écrit des fichiers statiques. Elle ajoute la dépendance `scipy` (étiquetage des zones, filtres).

## Alternatives écartées

- **Garder la photo plaquée** en jouant sur l'étalonnage : essayé avec plusieurs styles (maquette blanche, relief graphite, carte topographique, photo lumineuse), aucun ne donnait le volume voulu.
- **BD TOPO de l'IGN** pour les bâtiments et l'eau : plus précise (contours exacts, hauteurs mesurées), mais non téléchargée pour l'instant. Elle pourra remplacer la détection plus tard sans changer la scène.

## Conséquences

- Rendu bien plus riche, toujours sans dépendance externe le jour de la course.
- La détection fait quelques erreurs : bâtiments sombres manqués (toits d'ardoise), quelques faux bâtiments au bord des étangs.
- Charge plus lourde : environ 30 000 arbres et une carte d'ombres. À surveiller sur les téléphones d'entrée de gamme (carte d'ombres réduite sur mobile).
