"""Prépare les fichiers de la scène 3D à partir des données IGN et du tracé GPX.

Entrées :
  data/ign/manifeste.json et les tuiles qu'il décrit (photo aérienne, MNT, MNS LiDAR HD)
  data/ign/complements.json, facultatif (BD TOPO, paysage élargi)
  data/parcours/boucle.gpx

Sorties (web/data/, régénérables, non versionnées) :
  ortho_4k.jpg, ortho_2k.jpg   photo aérienne assemblée (ordinateur, téléphone)
  masques_2k.webp               R : hauteur de végétation (0 à 30 m), G : eau, B : routes
  sol_hd.bin, sol_sd.bin       grilles d'altitude du sol nu (float32, en mètres)
  arbres.bin                   un houppier par arbre repéré dans le LiDAR (float32, 9 colonnes)
  ortho_large.jpg, sol_large.bin  paysage élargi autour de la zone (si les compléments sont téléchargés)
  batiments.json               bâtiments repérés (rectangle orienté, hauteur, couleur du toit)
  scene.json                   dimensions, grilles, tracé et description des fichiers ci-dessus

Dépendances : numpy, Pillow, scipy.

Usage : python tools/preparer_scene.py
"""
import json
import math
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

try:                                   # lancé comme script (python tools/preparer_scene.py)
    import bdtopo
except ImportError:                    # importé depuis les tests
    from tools import bdtopo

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
        prefixe, extension = couche["fichiers"][0].rsplit("_", 2)[0], couche["fichiers"][0].rsplit(".", 1)[1]
        ligne = [lecteur(IGN / f"{prefixe}_{r}_{k}.{extension}") for k in range(couche["cols"])]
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


def max_local(a, rayon):
    """Maximum sur une fenêtre carrée de côté 2 * rayon + 1."""
    p = np.pad(a, rayon, mode="edge")
    m = a.copy()
    for dy in range(2 * rayon + 1):
        for dx in range(2 * rayon + 1):
            np.maximum(m, p[dy:dy + a.shape[0], dx:dx + a.shape[1]], out=m)
    return m


def arbres(vegetation, mnt, ortho, pas_x, pas_z, largeur_m, hauteur_m, graine=7):
    """Repère les houppiers dans le modèle de hauteur de végétation : un arbre par sommet local de plus de 4 m.

    Renvoie un tableau (n, 8) : x, z, altitude du sol, hauteur, rayon du houppier (mètres),
    puis la couleur moyenne du houppier sur la photo aérienne (r, v, b entre 0 et 1).
    """
    lisse = flou(vegetation, 1)
    sommet = (lisse >= max_local(lisse, 2)) & (lisse > 4)
    j, i = np.nonzero(sommet)
    h = lisse[j, i]
    # Rayon du houppier : distance au plus proche sommet voisin, bornée (chênes de futaie : 3 à 8 m)
    x = (i + 0.5) * pas_x - largeur_m / 2
    z = (j + 0.5) * pas_z - hauteur_m / 2
    rng = np.random.default_rng(graine)
    rayon = np.clip(2.6 + 0.22 * h, 3.0, 8.0) * rng.uniform(0.85, 1.15, h.size)
    oh, ow = ortho.shape[:2]
    photo = ortho.astype(np.float32) / 255
    oj = np.clip(((j + 0.5) / vegetation.shape[0] * oh).astype(int), 0, oh - 1)
    oi = np.clip(((i + 0.5) / vegetation.shape[1] * ow).astype(int), 0, ow - 1)
    couleur = sum(photo[np.clip(oj + dy, 0, oh - 1), np.clip(oi + dx, 0, ow - 1)] for dy in (-2, 0, 2) for dx in (-2, 0, 2)) / 9
    return np.column_stack([x, z, mnt[j, i], h, rayon, couleur]).astype("<f4")


def eau_libre(photo):
    """Étangs et mares : zones sombres, bleutées et sans aucune texture sur la photo (au moins 600 m²)."""
    lum = photo.mean(axis=2)
    moyenne = ndi.uniform_filter(lum, 7)
    ecart = np.sqrt(np.maximum(ndi.uniform_filter(lum * lum, 7) - moyenne ** 2, 0))
    eau = (ndi.uniform_filter(lum, 5) < 0.24) & (ecart < 0.01) & (photo[..., 2] > photo[..., 0])
    eau = ndi.binary_fill_holes(ndi.binary_closing(ndi.binary_opening(eau, iterations=2), iterations=3))
    etiquettes, n = ndi.label(eau)
    tailles = ndi.sum(eau, etiquettes, range(1, n + 1))
    return np.isin(etiquettes, 1 + np.nonzero(tailles > 250)[0])


def batiments(vegetation, mnt, mns, photo, eau, pas_x, pas_z, largeur_m, hauteur_m):
    """Bâtiments : surfaces surélevées, lisses et non végétales, loin de l'eau et hors forêt.

    Chaque bâtiment devient un rectangle orienté (analyse en composantes principales de son emprise),
    au même format que bdtopo.batiments. Sert quand la BD TOPO n'a pas été téléchargée.
    """
    lum = photo.mean(axis=2)
    moyenne = ndi.uniform_filter(mns, 3)
    rugosite = np.sqrt(np.maximum(ndi.uniform_filter(mns * mns, 3) - moyenne ** 2, 0))
    vert = photo[..., 1] - (photo[..., 0] + photo[..., 2]) / 2
    masque = (vegetation > 2.5) & (vegetation < 16) & (vert < 0.02) & (rugosite < 1.2) & ~ndi.binary_dilation(eau, iterations=10)
    masque = ndi.binary_closing(ndi.binary_opening(masque))
    etiquettes, n = ndi.label(masque)
    entourage = ndi.uniform_filter((vegetation > 6).astype(np.float32), 17)
    liste = []
    for k, zone in enumerate(ndi.find_objects(etiquettes), start=1):
        sel = etiquettes[zone] == k
        if sel.sum() < 14:
            continue
        j, i = np.nonzero(sel)
        j, i = j + zone[0].start, i + zone[1].start
        if lum[j, i].mean() < 0.2 and (photo[j, i, 0] - photo[j, i, 1]).mean() < 0.04:
            continue                                   # tache sombre : souvent un trou dans la canopée
        if entourage[j, i].mean() > 0.55:
            continue                                   # en pleine forêt
        x, z = (i + 0.5) * pas_x - largeur_m / 2, (j + 0.5) * pas_z - hauteur_m / 2
        cx, cz = x.mean(), z.mean()
        cov = np.cov(np.vstack([x - cx, z - cz]))
        valeurs, vecteurs = np.linalg.eigh(cov)
        axe = vecteurs[:, 1]
        angle = math.atan2(axe[1], axe[0])
        u = (x - cx) * axe[0] + (z - cz) * axe[1]
        v = -(x - cx) * axe[1] + (z - cz) * axe[0]
        longueur, largeur = u.max() - u.min() + pas_x, v.max() - v.min() + pas_z
        cx += (u.max() + u.min()) / 2 * axe[0] - (v.max() + v.min()) / 2 * axe[1]
        cz += (u.max() + u.min()) / 2 * axe[1] + (v.max() + v.min()) / 2 * axe[0]
        if largeur > longueur:                         # emprise presque carrée : le faîtage suit le plus grand côté
            longueur, largeur, angle = largeur, longueur, angle + math.pi / 2
        mur = max(3.5, float(np.median(vegetation[j, i])) * 0.62)
        ax, az = math.cos(angle), math.sin(angle)
        coins = [(cx + u * ax - w * az, cz + u * az + w * ax) for u, w in
                 ((longueur / 2, largeur / 2), (longueur / 2, -largeur / 2), (-longueur / 2, -largeur / 2), (-longueur / 2, largeur / 2))]
        liste.append({
            "contour": [[round(float(x), 1), round(float(z), 1)] for x, z in coins],
            "sol": round(float(np.median(mnt[j, i])), 2), "mur": round(mur, 1), "faite": round(mur + min(largeur * 0.42, 5.5), 1),
            "toit": [round(float(c), 3) for c in np.median(photo[j, i], axis=0)],
            "rectangle": [round(float(cx), 1), round(float(cz), 1), round(float(longueur), 1), round(float(largeur), 1), round(angle, 3)],
            "nature": None,
        })
    return liste


def preparer_paysage(largeur_m, hauteur_m):
    """Photo et relief élargis (trois fois l'emprise dans chaque direction), si les compléments sont là."""
    chemin = IGN / "complements.json"
    if not chemin.exists():
        return None
    couches = json.loads(chemin.read_text(encoding="utf-8")).get("couches", {})
    if "ortho_large" not in couches or "mnt_large" not in couches:
        return None
    photo = assembler(couches["ortho_large"], lambda p: np.asarray(Image.open(p).convert("RGB")))
    Image.fromarray(photo).save(SORTIE / "ortho_large.jpg", quality=86, optimize=True, progressive=True)
    c = couches["mnt_large"]
    sol = boucher_trous(assembler(c, lire_bil(c["largeur_tuile"], c["hauteur_tuile"])))
    sol.astype("<f4").tofile(SORTIE / "sol_large.bin")
    return {"ortho": "ortho_large.jpg", "fichier": "sol_large.bin", "colonnes": sol.shape[1], "lignes": sol.shape[0],
            "largeur_m": round(largeur_m * 3, 2), "hauteur_m": round(hauteur_m * 3, 2)}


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

    # Photo à la résolution du LiDAR, eau libre (le LiDAR invente une surface au-dessus des étangs : on l'efface)
    photo = np.asarray(img.resize((w, h), Image.BOX), dtype=np.float32) / 255
    # BD TOPO si les compléments ont été téléchargés, sinon détection dans le LiDAR et la photo
    proj = bdtopo.Projection((x0, y0, x1, y1), largeur_m, hauteur_m, mnt.shape)
    topo = {nom: bdtopo.lire(IGN, nom) for nom in ("batiments", "routes", "eau", "cours_eau", "vegetation")}
    eau = bdtopo.masque_eau(topo["eau"], topo["cours_eau"], proj) if topo["eau"] else eau_libre(photo)
    routes = bdtopo.masque_routes(topo["routes"], proj) if topo["routes"] else np.zeros(mnt.shape, np.uint8)
    coniferes = bdtopo.masque_coniferes(topo["vegetation"], proj) if topo["vegetation"] else np.zeros(mnt.shape, bool)
    # Le LiDAR invente une surface au-dessus de l'eau : on y efface la végétation
    vegetation[ndi.binary_dilation(eau, iterations=3)] = 0

    if topo["batiments"]:
        maisons = bdtopo.batiments(topo["batiments"], proj, mnt, vegetation, photo)
    else:
        maisons = batiments(vegetation, mnt, mns, photo, eau, pas_x, pas_z, largeur_m, hauteur_m)
    emprises = Image.new("L", (w, h), 0)
    dessin = ImageDraw.Draw(emprises)
    for m in maisons:
        dessin.polygon([((x / largeur_m + 0.5) * w, (z / hauteur_m + 0.5) * h) for x, z in m["contour"]], fill=255)
    emprises = np.asarray(emprises) > 0

    # Masques pour le sol : hauteur de végétation (sous-bois sombre), eau, routes (255 goudron, 150 empierré, 80 terre)
    masques = np.dstack([
        np.clip(vegetation / 30 * 255, 0, 255),
        np.clip(ndi.gaussian_filter(eau.astype(np.float32), 1.2) * 255, 0, 255),
        routes,
    ]).astype(np.uint8)
    Image.fromarray(masques).save(SORTIE / "masques_2k.webp", quality=92, method=6)

    # Grilles d'altitude du sol nu (les arbres et les maisons sont posés dessus)
    grilles = {}
    for nom, colonnes in (("hd", 640), ("sd", 320)):
        lignes = round(colonnes * hauteur_m / largeur_m)
        reduire(mnt, (lignes, colonnes)).astype("<f4").tofile(SORTIE / f"sol_{nom}.bin")
        grilles[nom] = {"fichier": f"sol_{nom}.bin", "colonnes": colonnes, "lignes": lignes}

    # Arbres un par un, sauf sur l'eau, les routes et les bâtiments ; espèce : 0 feuillu, 1 conifère
    foret = arbres(vegetation, mnt, ortho, pas_x, pas_z, largeur_m, hauteur_m)
    i = np.clip(((foret[:, 0] + largeur_m / 2) / pas_x).astype(int), 0, w - 1)
    j = np.clip(((foret[:, 1] + hauteur_m / 2) / pas_z).astype(int), 0, h - 1)
    interdit = ndi.binary_dilation(eau | emprises | (routes >= 150), iterations=1)
    garder = ~interdit[j, i]
    foret = np.column_stack([foret[garder], coniferes[j, i][garder].astype("<f4")]).astype("<f4")
    foret.tofile(SORTIE / "arbres.bin")
    (SORTIE / "batiments.json").write_text(json.dumps(maisons, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Paysage élargi en basse définition, pour prolonger la scène jusqu'à l'horizon
    paysage = preparer_paysage(largeur_m, hauteur_m)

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
        "altitude_min": round(float(mnt.min()), 2),
        "altitude_max": round(float(mnt.max()), 2),
        "grilles": grilles,
        "batiments": {"fichier": "batiments.json", "nombre": len(maisons)},
        "arbres": {"fichier": "arbres.bin", "colonnes": ["x", "z", "altitude_sol", "hauteur", "rayon", "r", "v", "b", "conifere"], "nombre": int(len(foret))},
        "paysage": paysage,
        "bd_topo": bool(topo["batiments"]),
        "textures": {"ortho_hd": "ortho_4k.jpg", "ortho_sd": "ortho_2k.jpg", "masques": "masques_2k.webp", "vegetation_max_m": 30},
        "trace": {"colonnes": ["x", "z", "altitude_sol", "distance"], "points": trace, "longueur_m": round(cumul, 1)},
    }
    (SORTIE / "scene.json").write_text(json.dumps(scene, separators=(",", ":")), encoding="utf-8")
    print(f"Emprise {largeur_m:.0f} × {hauteur_m:.0f} m, altitudes {mnt.min():.1f} à {mnt.max():.1f} m, tracé {cumul:.0f} m, {len(foret)} arbres, {len(maisons)} bâtiments")


if __name__ == "__main__":
    main()
