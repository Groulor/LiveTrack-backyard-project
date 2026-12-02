"""Vérifie que le tracé officiel correspond bien à la boucle annoncée (6,23 km, boucle fermée)."""
import math
import re
from pathlib import Path

GPX = Path(__file__).resolve().parent.parent / "data" / "parcours" / "boucle.gpx"


def points():
    texte = GPX.read_text(encoding="utf-8")
    return [
        (float(lat), float(lon), float(ele))
        for lat, lon, ele in re.findall(r'lat="([\d.]+)" lon="([\d.]+)">\s*<ele>([\d.]+)', texte)
    ]


def distance_m(a, b):
    lat = math.radians((a[0] + b[0]) / 2)
    dx = math.radians(b[1] - a[1]) * math.cos(lat) * 6371000
    dy = math.radians(b[0] - a[0]) * 6371000
    return math.hypot(dx, dy)


def test_longueur_de_la_boucle():
    pts = points()
    longueur = sum(distance_m(a, b) for a, b in zip(pts, pts[1:]))
    assert 6150 <= longueur <= 6300, longueur


def test_boucle_fermee():
    pts = points()
    assert distance_m(pts[0], pts[-1]) < 30


def test_denivele_positif():
    pts = points()
    d_plus = sum(max(0, b[2] - a[2]) for a, b in zip(pts, pts[1:]))
    assert 60 <= d_plus <= 85, d_plus
