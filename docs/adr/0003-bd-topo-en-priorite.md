# 0003 · La BD TOPO en priorité, la détection en repli

Date : 3 décembre 2026
Statut : acceptée

## Contexte

Le monde miniature (note 0002) devine les bâtiments et les étangs à partir du LiDAR et de la photo. Ça marche, mais avec des erreurs : toits d'ardoise manqués, faux bâtiments au bord de l'eau, pas de routes ni de distinction entre feuillus et conifères. La BD TOPO de l'IGN décrit tout cela directement, et la page de téléchargement sait maintenant la récupérer (avec un paysage élargi en basse définition).

## Décision

- Quand `data/ign/complements.json` est présent, `tools/preparer_scene.py` prend dans la BD TOPO : les contours et hauteurs des bâtiments (murs et faîtage mesurés), les plans d'eau et cours d'eau, les routes et chemins, et les zones de conifères.
- Sinon, il garde la détection dans le LiDAR et la photo. Les deux sources écrivent le même format, la scène ne fait pas la différence.
- Le LiDAR reste la seule source pour les arbres (position, hauteur, couleur) ; la BD TOPO sert à les retirer de l'eau, des routes et des bâtiments, et à choisir leur forme.
- Le paysage élargi est un second maillage, plus grossier, troué sous la zone détaillée et posé un peu plus bas pour ne jamais passer devant.

## Conséquences

- Bâtiments à leur vraie place et à leur vraie hauteur, église et château compris ; routes nettes ; pinèdes en cônes.
- Le site reste fonctionnel sans les compléments, avec un rendu un peu moins juste.
- Une étape de plus au téléchargement des données (bouton « compléments »).
