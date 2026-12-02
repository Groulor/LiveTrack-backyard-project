"""Prépare les fichiers de la scène 3D à partir des données IGN et du tracé GPX.

Entrées :
  data/ign/manifeste.json et les tuiles qu'il décrit (photo aérienne, MNT, MNS LiDAR HD)
  data/parcours/boucle.gpx

Sorties (web/data/, régénérables, non versionnées) :
  ortho_4k.jpg, ortho_2k.jpg   photo aérienne assemblée (ordinateur, téléphone)
  relief_2k.webp                R : normale X, G : normale Y, B : hauteur de végétation (0 à 30 m)
  terrain_hd.bin, terrain_sd.bin  grilles d'altitude (float32, en mètres)
  scene.json                   dimensions, grilles, tracé et repères kilométriques

Usage : python tools/preparer_scene.py
"""
import json
import math
import re
from pathlib import Path

import numpy as np
from PIL import Image

RACINE = Path(__file__).resolve().parent.parent
IGN = RACINE / "data" / "ign"
GPX = RACINE / "data" / "parcours" / "boucle.gpx"
SORTIE = RACINE / "web" / "data"
R_TERRE = 6378137.0

Image.MAX_IMAGE_PIXELS = None


def assembler(couche, lecteur):
    """Assemble les tuiles d'une couche décrite dans le manifeste (ligne 0 = nord)."""
    lignes = []
    for r in range(couche["rows"]):
        ligne = [lecteur(IGN / f'{couche["fichiers"][0].split("_")[0]}_{r}_{k}.{couche["fichiers"][0].split(".")[-1]}')
                 for k in range(couche["cols"])]
        lignes.append(np.concatenate(ligne, axis=1))
    return np.concatenate(lignes, axis=0)


def lire_bil(largeur, hauteur):
    def lecteur(chemin):
        a = np.fromfile(chemin, dtype="<f4").reshape(hauteur, largeur)
        a[(a < -100) | (a > 5000)] = np.nan
        return a
    return lecteur


def boucher_trous(a):
    """Remplace les valeurs manquantes par la moyenne des voisins (quelques passes suffisent ici)."""
    a = a.copy()
    for _ in range(50):
        trous = np.isnan(a)
        if not trous.any():
            break
        p = np.pad(a, 1, mode="edge")
        voisins = np.stack([p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:]])
        moy = np.nanmean(np.where(np.isnan(voisins), np.nan, voisins), axis=0)
        a[trous] = moy[trous]
    return np.nan_to_num(a, nan=float(np.nanmean(a)))


def flou(a, rayon):
    """Flou boîte séparable répété (approche un flou gaussien sans dépendance)."""
    for _ in range(3):
        for axe in (0, 1):
            c = np.cumsum(np.pad(a, [(rayon + 1, rayon) if i == axe else (0, 0) for i in range(2)], mode="edge"), axis=axe)
            a = (np.take(c, range(2 * rayon + 1, c.shape[axe]), axis=axe) - np.take(c, range(0, c.shape[axe] - 2 * rayon - 1), axis=axe)) / (2 * rayon + 1)
    return a


def reduire(a, forme):
    """Réduit une grille en moyennant (forme = (hauteur, largeur))."""
    img = Image.fromarray(a.astype(np.float32), mode="F")
    return np.asarray(img.resize((forme[1], forme[0]), Image.BOX), dtype=np.float32)


def mercator(lon, lat):
    return math.radians(lon) * R_TERRE, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R_TERRE


def main():
    manifeste = json.loads((IGN / "manifeste.json").read_text(encoding="utf-8"))
    x0, y0, x1, y1 = manifeste["emprise_epsg3857"]
    lat_centre = math.degrees(2 * math.atan(math.exp((y0 + y1) / 2 / R_TERRE)) - math.pi / 2)
    echelle = math.cos(math.radians(lat_centre))          # mètres Mercator → mètres au sol
    largeur_m, hauteur_m = (x1 - x0) * echelle, (y1 - y0) * echelle
    SORTIE.mkdir(parents=True, exist_ok=True)

    # Photo aérienne
    c = manifeste["couches"]["ortho"]
    ortho = assembler(c, lambda p: np.asarray(Image.open(p).convert("RGB")))
    img = Image.fromarray(ortho)
    img.save(SORTIE / "ortho_4k.jpg", quality=88, optimize=True, progressive=True)
    img.resize((2048, round(2048 * img.height / img.width)), Image.LANCZOS).save(SORTIE / "ortho_2k.jpg", quality=86, optimize=True, progressive=True)

    # Altitudes : sol (MNT) et surface avec la végétation (MNS)
    c = manifeste["couches"]["mnt"]
    mnt = boucher_trous(assembler(c, lire_bil(c["largeur_tuile"], c["hauteur_tuile"])))
    if "mns" in manifeste["couches"]:
        c = manifeste["couches"]["mns"]
        mns = boucher_trous(assembler(c, lire_bil(c["largeur_tuile"], c["hauteur_tuile"])))
    else:
        mns = mnt.copy()
    vegetation = np.clip(mns - mnt, 0, 30)
    h, w = mnt.shape
    pas_x, pas_z = largeur_m / w, hauteur_m / h

    # Surface du terrain affiché : le sol, plus une canopée adoucie et réduite (l'exagération verticale s'applique aussi aux arbres)
    canopee = flou(vegetation, 2)
    surface = mnt + 0.35 * canopee

    # Carte des normales (calculée sur la surface fine, avec la végétation réelle pour le détail des houppiers)
    fine = mnt + vegetation
    gz, gx = np.gradient(fine, pas_z, pas_x)
    nx, ny, nz = -gx, np.ones_like(gx), -gz
    norme = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, nz = nx / norme, nz / norme
    relief = np.dstack([
        np.clip((nx * 0.5 + 0.5) * 255, 0, 255),
        np.clip((nz * 0.5 + 0.5) * 255, 0, 255),
        np.clip(vegetation / 30 * 255, 0, 255),
    ]).astype(np.uint8)
    Image.fromarray(relief).save(SORTIE / "relief_2k.webp", quality=92, method=6)

    grilles = {}
    for nom, colonnes in (("hd", 640), ("sd", 320)):
        lignes = round(colonnes * hauteur_m / largeur_m)
        g = reduire(surface, (lignes, colonnes))
        g.astype("<f4").tofile(SORTIE / f"terrain_{nom}.bin")
        grilles[nom] = {"fichier": f"terrain_{nom}.bin", "colonnes": colonnes, "lignes": lignes}

    # Tracé GPX en coordonnées locales : x vers l'est, z vers le sud, origine au centre de l'emprise
    texte = GPX.read_text(encoding="utf-8")
    pts = [(float(a), float(b)) for a, b in re.findall(r'lat="([\d.]+)" lon="([\d.]+)"', texte)]
    trace, cumul = [], 0.0
    for i, (lat, lon) in enumerate(pts):
        mx, my = mercator(lon, lat)
        u, v = (mx - x0) / (x1 - x0), (y1 - my) / (y1 - y0)
        x, z = (u - 0.5) * largeur_m, (v - 0.5) * hauteur_m
        sol = float(mnt[min(h - 1, int(v * h)), min(w - 1, int(u * w))])
        if trace:
            cumul += math.hypot(x - trace[-1][0], z - trace[-1][1])
        trace.append([round(x, 2), round(z, 2), round(sol, 2), round(cumul, 1)])

    scene = {
        "source": manifeste["source"],
        "largeur_m": round(largeur_m, 2),
        "hauteur_m": round(hauteur_m, 2),
        "altitude_min": round(float(surface.min()), 2),
        "altitude_max": round(float(surface.max()), 2),
        "grilles": grilles,
        "textures": {"ortho_hd": "ortho_4k.jpg", "ortho_sd": "ortho_2k.jpg", "relief": "relief_2k.webp", "vegetation_max_m": 30},
        "trace": {"colonnes": ["x", "z", "altitude_sol", "distance"], "points": trace, "longueur_m": round(cumul, 1)},
    }
    (SORTIE / "scene.json").write_text(json.dumps(scene, separators=(",", ":")), encoding="utf-8")
    print(f"Emprise {largeur_m:.0f} × {hauteur_m:.0f} m, altitudes {surface.min():.1f} à {surface.max():.1f} m, tracé {cumul:.0f} m")


if __name__ == "__main__":
    main()
