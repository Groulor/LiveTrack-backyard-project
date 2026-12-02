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
