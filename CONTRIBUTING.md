# Contribuer : méthode Git

## Branches
- `main` est toujours stable et déployable. On n'y pousse jamais directement : tout passe par une **pull request**.
- **Une branche par sujet**, nommée d'après lui : `donnees-ign`, `scene-3d`, `fix-heure-de-retour`.
- Si une étape dépend d'une autre pas encore fusionnée, la nouvelle branche part de la précédente et sa PR la cible. Après la fusion de la première, on recible la seconde vers `main`.

## Quand faire un commit
- **Un commit = un changement logique complet.** Par exemple : le modèle et sa migration, puis la logique, puis ses tests, puis la documentation. Jamais « fin de journée » ni « WIP ».
- **On commit quand c'est fini et testé**, pas avant.
- **Un bug trouvé en route a son propre commit**, séparé de la fonctionnalité en cours. Il se relit, se comprend et s'annule indépendamment.
- On ne mélange pas un refactoring et une fonctionnalité dans le même commit.
- **Chaque commit doit passer les tests à lui seul**, pas seulement le dernier de la branche. C'est ce qui permet de retrouver l'origine d'un bug avec `git bisect`.
- Tant que ce n'est pas poussé, on peut corriger son dernier commit (`git commit --amend`) ou réorganiser les commits. Une fois poussé sur `main`, on ne réécrit plus l'historique.
- Les dates sont toujours les vraies.

## Messages de commit
Format : `Zone : ce qui change, et pourquoi si ce n'est pas évident`.

```
API : création de compte avec un e-mail déjà pris → 409 au lieu d'une erreur 500
Ingestion : limiteur de quota partagé (Redis, deux fenêtres, réserves par priorité)
Tests : base en mémoire fixée avant l'import (les tests vidaient la base locale)
Docs : procédure de bascule SQLite vers Postgres
UI : accueil une page format tablette, analyses détaillées en panneaux latéraux
```

Les zones sont toujours les mêmes : `API`, `Front`, `UI`, `Ingestion`, `Tests`, `Docs`, `Docker`, `CI`. Le message dit l'effet et la raison, jamais seulement « fix » ou « update ». Messages en français, sans tiret long.

## Avant chaque commit
1. `git diff` relu en entier.
2. Tests lancés, sur la vraie base si possible (Postgres plutôt que SQLite, qui cache des bugs).
3. `git status` vérifié : jamais de `.env`, de clé, de base de données ni de fichier généré.
4. Lint et formatage.

## Vérifier chaque commit de la branche avant d'ouvrir la PR

```bash
for c in $(git rev-list --reverse main..HEAD); do
  git worktree add -q /tmp/verif $c
  (cd /tmp/verif && echo "$(git log -1 --format='%h %s')" && pytest -q | tail -1)
  git worktree remove --force /tmp/verif
done
```

## Pull requests
- **Une PR par étape**, avec une description qui suit toujours le même plan :
  - **Objet** : quoi et pourquoi, avec un lien vers la note de décision s'il y en a une.
  - **Changements** : groupés par partie du code.
  - **Bugs trouvés en route.**
  - **Tests** : ce qui est couvert, et les vérifications faites à la main.
  - **À faire au déploiement** : nouvelles variables, migrations, précautions.
- **Fusion en « merge commit »**, pas en « squash » : on garde les petits commits lisibles dans l'historique.
- Une PR se relit par quelqu'un d'autre quand c'est possible.

## Ce qui va avec le code
- **Une modification de modèle s'accompagne de sa migration**, dans la même PR, et elle est réversible.
- **Un choix d'architecture s'accompagne d'une note de décision** (`docs/adr/NNNN-titre.md`) : contexte, décision, alternatives écartées, conséquences.
- **Les mesures** (performances, tests de charge) sont versionnées dans `docs/mesures/`.

## Identité
Configurée une fois par dépôt, pour que tous les commits portent le même nom :

```bash
git config user.name "Prénom Nom"
git config user.email "adresse@exemple.fr"
```

Aucune mention d'outil ou d'assistant dans les commits, les messages, les PR ou les fichiers.
