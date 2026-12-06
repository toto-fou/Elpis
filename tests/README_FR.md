# Tests d'Elpis (dépôt de développement)

[English](README.md) · **Français**

Ce dossier, les `test/` des applications et des paquets (`apps/*/test/`,
`packages/*/test/`, `apps/frontend/test/`, `services/browser/test/`)
et les configurations Vitest et pytest ne sont pas publiés : le dépôt public
reçoit l'arbre de développement sans eux. Un
contributeur externe y lance `npm ci`, `npm run typecheck`, `npm run lint` et
`npm run build` ; les mainteneurs passent ici la suite complète avant de
fusionner.

## Suite complète

```bash
npm ci                                    # Node ≥ 24 (.nvmrc)
npm run verifier                          # typage, lint, format, build web, Vitest, rejeu des goldens
npx vitest run <chemins>                  # tests ciblés (apps/core, apps/toolhost, packages, frontend)
npx vitest run --project web <chemins>    # frontend seul (happy-dom)
npx vitest run --project core             # un projet par dossier d'apps/ et packages/ : « core » = apps/core seul
node tests/frontend/reel/run-all.mjs      # parcours réels : core TS réel + Chromium, ports libres
```

- PostgreSQL : `ELPIS_TEST_PG=postgres://elpis:elpis@127.0.0.1:55491/elpis npm run verifier`
  avec un serveur jetable
  (`docker run -d --name pg -e POSTGRES_USER=elpis -e POSTGRES_PASSWORD=elpis -e POSTGRES_DB=elpis -p 55491:5432 postgres:17-alpine`).
  Sans la variable, les tests PostgreSQL sont sautés.
- Les tests qui exigent l'image Docker du bac à sable ou un LLM réel sont
  sautés : c'est attendu.
- Machine partagée et peu dotée : préfixer les commandes lourdes par `lourd`
  (file d'attente), et `NODE_OPTIONS=--max-old-space-size=3072` pour
  `npm run verifier`.
- Parcours réels : `ELPIS_NODE_MODULES` (le `node_modules` qui contient
  Playwright, par exemple celui de `services/browser`) et
  `PLAYWRIGHT_BROWSERS_PATH`. Un écran porté en SFC reçoit son parcours
  (`tests/frontend/reel/*-reel-verify.mjs`).

## Python restant

```bash
venv/bin/pip install -r requirements-dev.txt   # une fois : pytest, pytest-asyncio, pytest-xdist, mypy, fastapi, httpx
venv/bin/pytest                                # toute la suite, en parallèle (-n auto)
venv/bin/pytest -n0 tests/deploy               # en série
venv/bin/pytest -o addopts="" --pdb tests/x.py::test_y
venv/bin/ruff check . && venv/bin/mypy         # lint et typage (pyproject.toml)
```

- Toujours le **pytest du venv** : sans `pytest-xdist`, l'option `-n auto` de
  `pytest.ini` échoue. `LLAMA_IP=127.0.0.1 LLAMA_PORT=1` : aucun moteur LLM.
- Des tests Python lisent les fichiers du déploiement
  (`tests/deploy/test_install_bootstrap_contract.py`…) :
  `TMPDIR` court (`mkdir -p /tmp/elpis-v && TMPDIR=/tmp/elpis-v …`),
  sinon « AF_UNIX path too long ».
- `tests/conftest.py` isole la suite de l'instance : `APP_CONFIG_PATH` vise un
  fichier absent, `LLAMA_IP`/`LLAMA_PORT` un port fermé, et `ELPIS_AUDIT_DIR`,
  `APP_DB_PATH`, `APP_SANDBOX_DIR`, `APP_FILE_HISTORY_DIR`, `APP_USER_SKILLS_DIR`,
  `SKILLS_LOCK_PATH` ainsi que le journal applicatif un dossier temporaire : la
  suite n'écrit rien dans `user_db/`, `user_sandboxes/` ni `logs/`.
  Ne jamais lancer pytest dans la copie de production.
- Un `swallow` qui avale un `ImportError`, `NameError` ou `AttributeError` fait
  échouer le test.
- Un test ne lit pas le source pour y chercher du texte : il vérifie un
  comportement (sauf les gardes statiques assumées : Tailwind, transitions,
  frontière Python).
- Substituer une dépendance : patcher le module qui **lit** le nom.
- Le moteur Office (`services/office/elpis_office`) se teste directement
  (`tests/office/`, `pythonpath = . services/office` dans `pytest.ini`) ; le worker
  (`python -m elpis_office`) parle sur le descripteur 3 (`test_office_canal.py`).
- Aucun test Python n'exige Docker (simulé) ni de base serveur.
- Identifiants de `parametrize` **déterministes** : xdist compare les
  collectes des workers.
- `tests/test_frontiere_python.py` : aucun import vers un module Python
  disparu (`llm_core`, `server`, elpis-tools…) depuis le Python restant, `deploy/` et les scripts ; la liste des fichiers
  retirés est `tests/frontiere_python_disparus.txt`.

## Enregistrements et goldens

Règles de modification et ajout d'une action d'outil : [docs/testing.md](../docs/testing.md#recordings-and-goldens) (en anglais).

- Goldens de la boucle, du flux de chat et des charges utiles (`tests/goldens/`) :
  JSON simple, dans la forme que rend le code TypeScript ; les tests les rejouent
  et comparent la sortie valeur pour valeur (format : `tests/goldens/README.md`).
- Enregistrements des fonctions pures ou déterministes
  (`packages/…/test/vecteurs/*.json`, `apps/core/test/vecteurs/*.json`) : JSON
  simple dans la même forme, rejoués par le test voisin avec `toEqual`.
- Un fichier qui change se réécrit depuis la racine du dépôt (un test lancé d'un
  sous-dossier saute `vitest.config.mts` et ses réglages d'environnement) : le
  diff est relu avant d'être gardé. Une réorganisation du code ne doit en
  changer aucun.
- Exception gelée : `apps/core/test/bureau/` lit encore `vecteurs/bureau*.json`
  par `apps/core/test/vecteurs-moteur.ts` ; les deux partent avec cette zone.

## Tests front historiques et bancs

- Tests front : `apps/frontend/test/**` (Vitest, projet `web`, import direct des
  modules TS et montage des SFC) pour tout nouveau test ; restent
  `tests/frontend/test_*.js` (CommonJS) et `*-unit.mjs` (ESM), exécutés par
  `tests/frontend/test_js_units.py` (`tests/frontend/lib/harnais.js`).
- Tests navigateur sur faux serveur (Playwright, à la main, après
  `npm run build:web`) : une paire `tests/frontend/<x>-server.mjs` +
  `<x>-verify.mjs`, recette en tête de chaque fichier, par exemple
  `PERF_PORT=8940 node tests/frontend/tailwind-server.mjs &` puis
  `PERF_PORT=8940 node tests/frontend/tailwind-verify.mjs`.
- Invariants vérifiés par des tests nommés : séparation main/admin
  (`apps/core/test/separation-processus.test.ts`), autorité des tokens
  (`apps/core/test/context/tokens-autorite.test.ts`), annulation hors
  événements (`apps/core/test/turn/annulation-hors-evenements.test.ts`), ordre
  du flux (`apps/core/test/turn/goldens-flux-route.test.ts`,
  `readme-flux.test.ts`), réglages vifs (`packages/config/test/reglages-vifs.test.ts`),
  `/work` jamais touché depuis l'hôte (`vitest.garde-travail.mts`).
