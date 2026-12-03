"""BD TOPO de l'IGN (compléments téléchargés) : bâtiments, eau, routes et forêts, ramenés dans le repère de la scène.

Les fichiers viennent de tools/telecharger-donnees-ign.html (bouton « compléments ») et sont décrits
par data/ign/complements.json. Toutes les fonctions travaillent sur la grille du LiDAR (ligne 0 = nord).
"""
import json
import math

import numpy as np
from PIL import Image, ImageDraw

R_TERRE = 6378137.0

# Largeur dessinée des voies (mètres) et valeur dans le masque des routes : 255 goudron, 150 empierré, 80 terre
VOIES = {
    "Route à 1 chaussée": (None, 255),
    "Route à 2 chaussées": (None, 255),
    "Route empierrée": (4.0, 150),
    "Chemin": (3.0, 80),
    "Sentier": (1.5, 80),
}


class Projection:
    """Longitude, latitude → mètres de scène (x vers l'est, z vers le sud) et pixels de la grille LiDAR."""

    def __init__(self, emprise, largeur_m, hauteur_m, forme):
        self.x0, self.y0, self.x1, self.y1 = emprise
        self.largeur_m, self.hauteur_m = largeur_m, hauteur_m
        self.h, self.w = forme

    def uv(self, lon, lat):
        mx = math.radians(lon) * R_TERRE
        my = math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R_TERRE
        return (mx - self.x0) / (self.x1 - self.x0), (self.y1 - my) / (self.y1 - self.y0)

    def local(self, lon, lat):
        u, v = self.uv(lon, lat)
        return (u - 0.5) * self.largeur_m, (v - 0.5) * self.hauteur_m

    def pixel(self, lon, lat):
        u, v = self.uv(lon, lat)
        return u * self.w, v * self.h


def lire(ign, nom):
    """Objets d'une couche BD TOPO, ou liste vide si les compléments n'ont pas été téléchargés."""
    chemin = ign / "complements.json"
    if not chemin.exists():
        return []
    vecteurs = json.loads(chemin.read_text(encoding="utf-8")).get("vecteurs", {})
    if nom not in vecteurs:
        return []
    return [f for f in json.loads((ign / vecteurs[nom]["fichier"]).read_text(encoding="utf-8"))["features"] if f.get("geometry")]


def polygones(geometrie):
    """Liste de polygones (contour extérieur puis trous), coordonnées (lon, lat) sans l'altitude."""
    coords = geometrie["coordinates"]
    if geometrie["type"] == "Polygon":
        coords = [coords]
    return [[[(p[0], p[1]) for p in anneau] for anneau in poly] for poly in coords]


def raster_polygones(objets, proj, filtre=lambda p: True):
    """Masque booléen des polygones retenus par le filtre (appliqué aux propriétés)."""
    img = Image.new("L", (proj.w, proj.h), 0)
    dessin = ImageDraw.Draw(img)
    for f in objets:
        if not filtre(f["properties"]):
            continue
        for poly in polygones(f["geometry"]):
            for k, anneau in enumerate(poly):
                dessin.polygon([proj.pixel(*p) for p in anneau], fill=0 if k else 255)
    return np.asarray(img) > 127


def raster_lignes(objets, proj, largeur_et_valeur):
    """Masque des lignes : chaque objet est tracé avec la largeur (mètres) et la valeur que donne la fonction."""
    img = Image.new("L", (proj.w, proj.h), 0)
    dessin = ImageDraw.Draw(img)
    pas = proj.largeur_m / proj.w
    for f in sorted(objets, key=lambda f: largeur_et_valeur(f["properties"])[1]):
        largeur, valeur = largeur_et_valeur(f["properties"])
        if not valeur:
            continue
        lignes = f["geometry"]["coordinates"]
        if f["geometry"]["type"] == "LineString":
            lignes = [lignes]
        for ligne in lignes:
            points = [proj.pixel(p[0], p[1]) for p in ligne]
            dessin.line(points, fill=valeur, width=max(1, round(largeur / pas)), joint="curve")
    return np.asarray(img)


def masque_routes(objets, proj):
    def voie(p):
        largeur, valeur = VOIES.get(p.get("nature"), (None, 0))
        return (largeur or p.get("largeur_de_chaussee") or 5.0, valeur)
    return raster_lignes(objets, proj, voie)


def masque_eau(surfaces, cours, proj):
    eau = raster_polygones(surfaces, proj)
    ruisseaux = raster_lignes(cours, proj, lambda p: (2.5, 0 if p.get("position_par_rapport_au_sol") == "-1" else 255))
    return eau | (ruisseaux > 0)


def masque_coniferes(zones, proj):
    return raster_polygones(zones, proj, lambda p: "conifères" in (p.get("nature") or "") or p.get("nature") == "Peupleraie")


def rectangle_minimal(points):
    """Plus petit rectangle orienté contenant les points : (cx, cz, longueur, largeur, angle de l'axe long)."""
    p = np.asarray(points, dtype=float)
    meilleur = None
    for i in range(len(p)):
        a, b = p[i], p[(i + 1) % len(p)]
        d = b - a
        if not d.any():
            continue
        ux = d / np.hypot(*d)
        uy = np.array([-ux[1], ux[0]])
        u, v = p @ ux, p @ uy
        aire = (u.max() - u.min()) * (v.max() - v.min())
        if meilleur is None or aire < meilleur[0]:
            meilleur = (aire, ux, uy, u, v)
    _, ux, uy, u, v = meilleur
    lu, lv = u.max() - u.min(), v.max() - v.min()
    centre = ux * (u.max() + u.min()) / 2 + uy * (v.max() + v.min()) / 2
    if lv > lu:
        ux, lu, lv = uy, lv, lu
    return float(centre[0]), float(centre[1]), float(lu), float(lv), math.atan2(ux[1], ux[0])


def aire(points):
    p = np.asarray(points, dtype=float)
    return abs(np.dot(p[:, 0], np.roll(p[:, 1], 1)) - np.dot(p[:, 1], np.roll(p[:, 0], 1))) / 2


def batiments(objets, proj, mnt, vegetation, photo):
    """Bâtiments au format de la scène.

    Chaque bâtiment : contour (mètres de scène), altitude du sol, hauteur des murs, hauteur du faîtage
    au-dessus du sol (0 pour un toit plat), couleur du toit relevée sur la photo, et rectangle orienté
    quand l'emprise est presque rectangulaire (toit à deux pans).
    """
    liste = []
    for f in objets:
        p = f["properties"]
        for poly in polygones(f["geometry"]):
            contour = [proj.local(*q) for q in poly[0][:-1]]
            if len(contour) < 3 or aire(contour) < 12:
                continue
            masque = Image.new("L", (proj.w, proj.h), 0)
            ImageDraw.Draw(masque).polygon([proj.pixel(*q) for q in poly[0]], fill=255)
            j, i = np.nonzero(np.asarray(masque))
            if len(j) == 0:
                continue
            sol = p.get("altitude_minimale_sol") or float(np.median(mnt[j, i]))
            mur = p.get("hauteur") or float(np.clip(np.median(vegetation[j, i]) * 0.7, 2.5, 12))
            faite = (p["altitude_maximale_toit"] - sol) if p.get("altitude_maximale_toit") else None
            rect = rectangle_minimal(contour)
            rectangulaire = aire(contour) / (rect[2] * rect[3]) > 0.85
            if faite is None or faite < mur:
                faite = mur + min(rect[3] * 0.42, 5.5) if rectangulaire else mur
            if faite - mur < 0.8:
                faite = mur
            toit = np.median(photo[j, i], axis=0)
            liste.append({
                "contour": [[round(x, 1), round(z, 1)] for x, z in contour],
                "sol": round(float(sol), 2), "mur": round(float(mur), 1), "faite": round(float(faite), 1),
                "toit": [round(float(c), 3) for c in toit],
                "rectangle": [round(v, 3) for v in rect] if rectangulaire else None,
                "nature": p.get("nature"),
            })
    return liste
