"""Vérifie les outils de lecture de la BD TOPO (sans données téléchargées)."""
import math

import numpy as np

from tools import bdtopo

EMPRISE = [293883.46, 5882374.72, 298558.87, 5888375.04]


def test_projection_centre_et_coins():
    proj = bdtopo.Projection(EMPRISE, 3209, 4119, (2628, 2048))
    lon = math.degrees((EMPRISE[0] + EMPRISE[2]) / 2 / bdtopo.R_TERRE)
    lat = math.degrees(2 * math.atan(math.exp((EMPRISE[1] + EMPRISE[3]) / 2 / bdtopo.R_TERRE)) - math.pi / 2)
    x, z = proj.local(lon, lat)
    assert abs(x) < 0.01 and abs(z) < 0.01
    u, v = proj.pixel(math.degrees(EMPRISE[0] / bdtopo.R_TERRE), lat)
    assert abs(u) < 1e-6 and abs(v - 1314) < 1e-3


def test_rectangle_minimal_d_un_rectangle_tourne():
    a = math.radians(30)
    coins = [(10 * math.cos(a) - 4 * math.sin(a) * s, 10 * math.sin(a) + 4 * math.cos(a) * s) for s in (-1, 1)]
    coins += [(-x, -z) for x, z in coins]
    cx, cz, longueur, largeur, angle = bdtopo.rectangle_minimal(coins)
    assert abs(cx) < 1e-6 and abs(cz) < 1e-6
    assert abs(longueur - 20) < 1e-6 and abs(largeur - 8) < 1e-6
    assert abs(math.sin(angle - a)) < 1e-6


def test_raster_polygone_avec_trou():
    proj = bdtopo.Projection([0, 0, 100, 100], 100, 100, (100, 100))
    vers_lonlat = lambda x, y: (math.degrees(x / bdtopo.R_TERRE), math.degrees(2 * math.atan(math.exp(y / bdtopo.R_TERRE)) - math.pi / 2))
    carre = lambda a, b: [vers_lonlat(x, y) for x, y in ((a, a), (b, a), (b, b), (a, b), (a, a))]
    objet = {"properties": {}, "geometry": {"type": "Polygon", "coordinates": [carre(10, 90), carre(40, 60)]}}
    masque = bdtopo.raster_polygones([objet], proj)
    assert masque[20, 20] and not masque[50, 50] and not masque[5, 5]
    assert 0.57 < masque.mean() < 0.65                            # 80² - 20² = 6000 pixels sur 10 000, bords compris
