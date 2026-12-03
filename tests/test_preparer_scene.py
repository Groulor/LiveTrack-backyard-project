"""Vérifie la préparation de la scène 3D (ignoré si les données IGN ne sont pas téléchargées)."""
import json
from pathlib import Path

import numpy as np
import pytest

RACINE = Path(__file__).resolve().parent.parent
pytestmark = pytest.mark.skipif(not (RACINE / "data" / "ign" / "manifeste.json").exists(), reason="données IGN absentes (voir tools/telecharger-donnees-ign.html)")


@pytest.fixture(scope="module")
def scene():
    from tools import preparer_scene
    preparer_scene.main()
    return json.loads((RACINE / "web" / "data" / "scene.json").read_text(encoding="utf-8"))


def test_trace_dans_l_emprise(scene):
    for x, z, *_ in scene["trace"]["points"]:
        assert abs(x) < scene["largeur_m"] / 2 and abs(z) < scene["hauteur_m"] / 2


def test_longueur_du_trace(scene):
    assert 6150 <= scene["trace"]["longueur_m"] <= 6300


def test_altitudes_plausibles(scene):
    assert 150 < scene["altitude_min"] < scene["altitude_max"] < 400
    for _, _, alt, _ in scene["trace"]["points"]:
        assert 190 < alt < 260


def test_grilles_completes(scene):
    for g in scene["grilles"].values():
        h = np.fromfile(RACINE / "web" / "data" / g["fichier"], dtype="<f4")
        assert h.size == g["colonnes"] * g["lignes"]
        assert np.isfinite(h).all()


def test_arbres(scene):
    a = np.fromfile(RACINE / "web" / "data" / scene["arbres"]["fichier"], dtype="<f4").reshape(-1, len(scene["arbres"]["colonnes"]))
    assert len(a) == scene["arbres"]["nombre"] > 10_000          # la boucle traverse la forêt de Tronçais
    assert (a[:, 3] > 4).all() and (a[:, 3] <= 30).all()          # hauteurs en mètres
    assert (a[:, 5:8] >= 0).all() and (a[:, 5:8] <= 1).all()      # couleurs normalisées
    assert set(np.unique(a[:, 8])) <= {0, 1}                       # feuillu ou conifère


def test_batiments(scene):
    b = json.loads((RACINE / "web" / "data" / scene["batiments"]["fichier"]).read_text(encoding="utf-8"))
    assert len(b) == scene["batiments"]["nombre"]
    assert 50 < len(b) < 2000
    for bat in b:
        assert len(bat["contour"]) >= 3
        assert 1 <= bat["mur"] <= bat["faite"] <= 40
        assert 150 < bat["sol"] < 400
        if bat["rectangle"]:
            _, _, longueur, largeur, _ = bat["rectangle"]
            assert 0 < largeur <= longueur + 0.5


def test_masques(scene):
    from PIL import Image
    m = np.asarray(Image.open(RACINE / "web" / "data" / scene["textures"]["masques"]))
    eau = m[..., 1] > 128
    assert 0.002 < eau.mean() < 0.1                                # quelques étangs, pas plus
    assert m[..., 0][eau].mean() < 10                              # pas de végétation sur l'eau
