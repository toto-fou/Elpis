<p align="center">
  <img src="apps/frontend/elpis-256.png" alt="Logo d'Elpis" width="128">
</p>

<h1 align="center">Elpis</h1>

<p align="center">
  <strong>Atelier d'ingénierie agentique auto-hébergé, pour les équipes qui partagent une infrastructure LLM locale.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licence MIT" src="https://img.shields.io/badge/licence-MIT-blue"></a>
  <a href="https://github.com/toto-fou/Elpis/releases"><img alt="Dernière version" src="https://img.shields.io/github/v/release/toto-fou/Elpis?label=version"></a>
  <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-core-3178C6?logo=typescript&logoColor=white">
  <img alt="Debian 12/13, Ubuntu 24.04" src="https://img.shields.io/badge/Debian%2012%2F13%20%C2%B7%20Ubuntu%2024.04-amd64-A81D33?logo=debian&logoColor=white">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Français</b>
</p>

<p align="center">
  <img src="docs/media/elpis-demo-fr.gif" alt="Démo d'Elpis : l'agent trace une régression de latence, puis la corrige en direct dans l'éditeur de la sandbox et lance les tests" width="100%">
</p>

> **D'Elpis à Olivia.** Une nouvelle instance s'ouvre maintenant avec l'habillage
> **Olivia** : un nouveau nom, un nouveau logo et une mascotte à l'écran. C'est une
> première ébauche d'un changement de marque progressif. Pour l'instant, le projet, le
> dépôt, les commandes (`./elpis`) et les réglages gardent le nom Elpis, et l'habillage
> Elpis reste disponible dans la console d'administration.

Elpis réunit, sur votre serveur, tout ce qu'il faut pour travailler sur du code
avec un agent :

- **Chat agentique** : outils (fichiers, shell, Git, navigateur, documents
  Office, graphiques), sous-agents, mémoire long terme, skills, serveurs MCP
  externes.
- **Éditeur de code** : Monaco, sandbox Docker par utilisateur, terminal,
  Git intégré, aperçus (HTML, PDF, Office, applications web que vous lancez).
- **Réseau maîtrisé** : un profil dit ce que chaque sandbox peut joindre ;
  `/sandbox` en change depuis le chat, sauf si l'administrateur en impose un.
- **Autorisations** (bêta) : l'agent demande avant de joindre votre réseau
  local, de pousser avec Git ou d'ouvrir un fichier sensible, et vos propres
  règles peuvent demander ou interdire. Éteintes tant que chaque compte ne les
  active pas.
- **Projets** (bêta) : des conversations qui partagent des instructions, une
  mémoire et un dossier.
- **Routines** : tâches planifiées ou déclenchées par webhook.
- **Administration** : utilisateurs et groupes, connecteurs LLM, sandboxes,
  sauvegardes, métriques.
- **SSO OpenID Connect** : authentification unique par un fournisseur OpenID
  Connect, éteinte par défaut ([guide](docs/sso-oidc.md), en anglais).

Le core est écrit en TypeScript et tourne sur Node.js 24. Il parle à
`llama-server` (llama.cpp) ou à tout serveur compatible OpenAI. L'interface
existe en français et en anglais.

## Pourquoi Elpis

- **Une sandbox Docker par utilisateur**, avec quotas : l'agent édite, lance
  les tests et versionne dans un vrai environnement, isolé des autres.
- **Un runtime agentique durable** : verrous entre process, annulation,
  reprise d'une exécution détachée, enregistrement sans écrasement.
- **Une inférence locale partagée** : llama.cpp, vLLM ou SGLang servent
  plusieurs utilisateurs sur les mêmes GPU, chaque moteur gérant sa propre
  concurrence ; un plafond par compte évite qu'un compte prenne toutes les
  requêtes.
- **Éditeur, Git et terminal dans la même sandbox** que l'agent : ce qu'il
  fait se relit, se teste et se corrige au même endroit.
- **Une console d'administration** : comptes, connecteurs, sandbox, base,
  sauvegardes, métriques.

Là où une interface de chat LLM généraliste s'arrête à la conversation,
Elpis vise le travail sur du code, avec un environnement d'exécution par
utilisateur et une inférence partagée. Suite prévue :
[ROADMAP.md](ROADMAP.md).

## Architecture

```mermaid
flowchart LR
    vous([Votre navigateur]) --> main["<b>main</b> :8001<br/>chat, éditeur, routines"]
    vous --> admin["<b>admin</b> :8002<br/>console"]
    main --> llm["<b>Moteur LLM</b><br/>llama-server ou<br/>compatible OpenAI"]
    main & admin --> db[("SQLite ou<br/>PostgreSQL")]
    main & admin --> host["<b>toolhost</b> :8765<br/>outils, règles réseau"]
    subgraph docker["Docker"]
        box["<b>sandbox</b>, une par compte<br/>fichiers, shell, Git,<br/>navigateur<br/>sans carte réseau"]
        proxy["<b>proxy réseau</b><br/>ni secret, ni Docker"]
    end
    host --> box
    box -- "commandes" --> proxy
    proxy -. "autorisé ?" .-> host
    proxy --> net([Réseau local, internet])
    host -- "navigateur, Git" --> net
```

- **main** et **admin** sont deux process du même core TypeScript (Node.js 24,
  Fastify).
- **toolhost**, en TypeScript lui aussi, exécute les outils. Lui seul pilote
  Docker, et il juge chaque connexion d'une sandbox.
- Une **sandbox** n'a pas de carte réseau. Ses commandes sortent par le
  **proxy**, un conteneur à part qui interroge l'hôte d'outils pour chaque
  destination ; le navigateur et Git sortent par l'hôte d'outils, avec les mêmes
  règles.

Restent en Python : l'agent et le redirecteur réseau de chaque sandbox,
l'assistant d'installation, le serveur local de synthèse vocale et l'agent de
bureau (ces deux derniers facultatifs). Pour aller plus loin :
[ARCHITECTURE.md](ARCHITECTURE.md) pour la carte du code,
[docs/architecture.md](docs/architecture.md) pour les schémas (en anglais).

## Sécurité

Le conteneur de chaque utilisateur est la frontière de sécurité. Le serveur
ne lit ni n'écrit le contenu d'une sandbox : fichiers, éditeur, archives et
Git passent par un agent qui tourne dans le conteneur, sous l'utilisateur de
la sandbox (le réseau de Git passe par un relais de l'hôte qui y ajoute les
identifiants). Un conteneur n'a pas de réseau à lui : chaque connexion est jugée
sur l'hôte, selon le profil réseau du compte, et ce qu'aucune règle n'autorise
est refusé. Le compte de l'hôte d'outils pilote Docker : réservez à Elpis une
machine ou une VM dédiée. Modèle de menace et signalement :
[SECURITY.md](SECURITY.md).

Par défaut, un compte non administrateur ne peut brancher aucun fournisseur
cloud (Anthropic, OpenAI, Mistral…) avec sa propre clé : il utilise le moteur
de l'instance et les connecteurs partagés par l'administrateur. L'administrateur
ouvre les fournisseurs voulus dans Console d'administration › Utilisateurs › Groupes
et droits › Clé personnelle (`llm.allowed_provider_types`,
[docs/configuration.md](docs/configuration/llm-engine.md#cloud-providers-for-accounts-llmallowed_provider_types)).

## Prérequis

- Debian 12/13 ou Ubuntu 24.04 (amd64), avec `sudo` (ou lancé en root). Debian 13 est la
  référence.
- `git` pour cloner le dépôt (`sudo apt install git`), ou l'archive de la
  version voulue.
- Un moteur d'inférence : `llama-server` (llama.cpp) ou tout serveur
  **compatible OpenAI** (vLLM, Ollama, LM Studio…), ou un fournisseur distant.

Le reste vient d'`install.sh` : les paquets de l'OS par apt (Python, polices,
Docker, Caddy, PostgreSQL selon les
composants choisis), Node.js 24 dans `node/`, et ce qui suit.

## Installation

```bash
git clone https://github.com/toto-fou/Elpis.git elpis && cd elpis    # 1
./install.sh                                   # 2
```

À la première installation, `./install.sh` demande d'abord le mode, où que soit le clone :
**Installation standard** (recommandé) : Elpis démarre avec la machine, en services systemd
chacun sous son propre compte système ([docs/operations.md](docs/operations/service-accounts.md#service-accounts)) ;
un clone que ces comptes ne peuvent pas atteindre, comme dans un dossier personnel, est d'abord
déplacé dans `/opt/elpis`, et l'installation continue de là. **Essai dans ce dossier** :
`./elpis start` à la demande, sous votre compte, sans démarrage automatique. Sans questions,
`--standard` fait comme le premier choix.

`install.sh` demande sudo tout de suite (une fois, gardé actif pendant
l'installation), installe le socle système s'il manque, puis ouvre un
**assistant par pages** dans le terminal : toutes les questions d'abord, un
résumé, et l'installation se déroule ensuite sans autre question.
L'écran de l'assistant reste jusqu'à la fin et suit l'installation : ses
étapes, une barre de progression, le temps passé et les dernières lignes de
l'étape en cours. À la fin, les étapes et le bilan restent dans le terminal ;
en cas d'échec, l'étape en cause, ses dernières lignes et le chemin du journal
de l'installation. Toute la sortie va dans ce journal
(`/var/log/elpis-install.log` sous root, sinon `logs/install.log`, ou `.install.log`
avec un compte par service ou un dossier des données à part). Avec
`--plain`, `--yes` ou sans terminal, la sortie défile en texte simple.

Côté système, il installe par `apt-get` (sans question, `apt-get update`
d'abord) les paquets de [deploy/apt-prerequisites.txt](deploy/apt-prerequisites.txt)
qui manquent :

- le **socle**, avant l'assistant, qui tourne en Python : `python3`,
  `python3-venv`, `git`, `curl`, `ca-certificates`, `openssl` ;
- après le résumé, qui les liste, les **polices** des aperçus Office et des PDF,
  et les **groupes des composants choisis** : Docker (`docker.io`) pour la sandbox, Caddy pour
  le HTTPS, PostgreSQL pour une base locale, `build-essential` pour construire
  l'hôte d'outils (sans paquet hors ligne). Avec la sandbox, le compte de
  l'application entre dans le groupe `docker`, sauf avec `--service`, où seul le
  compte de service de l'hôte d'outils le reçoit.

Hors ligne, apt passe par le miroir du LAN ou le support de l'OS. Sans droits
administrateur, ou si apt échoue, `install.sh` s'arrête sur la liste des
paquets manquants et la commande apt à lancer. `--no-apt` vérifie les paquets
sans les installer (même arrêt s'il en manque) ; `--skip-system` ne les
vérifie ni ne les installe (autre système : installez l'équivalent du
fichier). `./install.sh --dry-run` montre tout ce qui serait fait, sans
question, sans sudo et sans rien écrire.

Ce qu'il installe ensuite, dans le dossier du dépôt et sous le compte de
l'application :

- `node/` : Node.js 24.21, l'archive officielle de nodejs.org vérifiée par sa
  somme SHA-256 (figée dans `deploy/node/node.env`) et gardée sans npm, npx ni
  corepack ;
- les bundles du core (`apps/core/dist`), de l'hôte d'outils
  (`apps/toolhost/dist`) et de l'interface (`apps/frontend/dist`), construits par
  `npm ci` puis `npm run build` avec le npm de l'archive, retiré ensuite ;
- `venv/` : l'environnement Python de la
  configuration et de l'installateur (`requirements.txt`) ;
- le service navigateur (`services/browser/` : `npm ci`, son bundle
  `services/browser/dist` et le headless shell de Chromium par Playwright), qui
  tourne dans chaque sandbox, l'image Docker de la sandbox, puis la base de données et la configuration.

Une installation **en ligne** a besoin d'accéder à : nodejs.org (Node.js), au
registre npm (dépendances du core, de l'interface et du navigateur), à PyPI
(venv), au CDN de Playwright (Chromium). La construction
de l'image de la sandbox tire en plus l'image `debian:bookworm-slim` de Docker
Hub, des paquets des miroirs Debian et de PyPI, et des outils publiés sur
GitHub et download.mozilla.org (Firefox ESR). Un serveur **sans accès à
internet** s'installe depuis un paquet préparé sur une machine connectée :
[docs/operations.md](docs/operations/offline-install.md#installing-an-offline-server),
« Installing an offline server ».

| Page | Contenu |
|---|---|
| Langue | langue de l'interface ; chaque compte peut choisir la sienne |
| Composants | navigateur piloté, Caddy (HTTPS) ; image sandbox (construite, tirée d'un registre, aucune) |
| Base | SQLite, PostgreSQL préparé sur la machine, ou serveur PostgreSQL existant (hôte, port, identifiants, TLS) |
| LLM | type de serveur, adresse (sondée), modèle choisi parmi ceux annoncés, fournisseur cloud facultatif |
| Accès | HTTP direct, HTTPS certificat local ou Let's Encrypt ; écoute (ce serveur seulement, par défaut, ou réseau local) ; nom d'hôte |
| Voix · Admin | adresses de vos serveurs vocaux, s'il y en a ; compte administrateur |
| Résumé | tout ce qui sera fait ; démarrage (services systemd, maintenant, plus tard) |

Clavier : ↑↓ pour se déplacer, Espace coche, Entrée valide et avance, Tab
change de page, Échap quitte sans rien modifier. Une réponse désactive ce
qu'elle rend inutile : sans Caddy, pas de HTTPS ; base locale, rien à saisir ;
sans droits administrateur, rien qui en demande. La base de données est préparée et **testée** juste après
l'environnement Python : un échec arrête l'installation (ou propose
réessayer, modifier, SQLite). `sudo ./install.sh` fonctionne aussi :
l'application tourne alors sous le compte qui a lancé sudo, jamais en root.
En root sans sudo (Debian minimale), elle tourne sous le propriétaire du
dépôt ou, pour un clone fait en root, sous le compte qui avait ouvert la session
avant `su -` ; après une connexion directe en root, indiquez-le
(`ELPIS_USER=nom ./install.sh`).

Puis ouvrez `http://<serveur>:8001` (ou `https://<serveur>/` en HTTPS) et
connectez-vous avec le compte admin. Sans HTTPS, une installation neuve
n'écoute que sur `127.0.0.1` : `http://127.0.0.1:8001` depuis le serveur, ou
`./elpis configure --listen lan` pour ouvrir au réseau local (HTTP en clair).

Chaque étape reste disponible seule :

```bash
./elpis configure              # revoir la configuration (valeurs actuelles proposées)
sudo ./elpis service install   # services systemd
./elpis start | stop | status | logs [service] | doctor
./elpis backup | upgrade       # sauvegarde, mise à jour (docs/operations.md)
./elpis db info | check | transfer | use       # base de données
./elpis data-dir | sandbox-dir [DOSSIER]       # dossier des données ou des sandboxes : l'afficher, ou le déplacer là
```

**Sans question** (automatisation, CI) : chaque question a son option.

```bash
./install.sh --yes --standard -- \
    --llm-url http://gpu.example.lan:8080 --admin-user admin
# mot de passe admin : ELPIS_CFG_ADMIN_PASSWORD=… (sinon généré et affiché une fois)
```

| Option de `install.sh` | Effet |
|---|---|
| `--yes` | aucune question (réponses par défaut + options) |
| `--plain` | questions en lignes, sans l'assistant par pages |
| `--dry-run` | affiche dans l'ordre ce qui serait fait, sans question, sans sudo et sans rien écrire ; code non nul si l'installation s'arrêterait |
| `--with-caddy` / `--no-caddy` | frontal HTTPS Caddy (paquet `caddy` installé par apt, puis configuré) |
| `--no-browser` | sans le service navigateur |
| `--sandbox build\|pull\|none`, `--pull IMAGE` | image sandbox construite, tirée, ou aucune |
| `--db sqlite\|postgres-local\|external` | base de données : fichier SQLite (défaut), PostgreSQL préparé sur la machine (paquet `postgresql` installé par apt), ou serveur PostgreSQL existant |
| `--data-dir <dossier>` | dossier des données hors du code (base, sandboxes, sauvegardes), par exemple `/var/lib/elpis` (pour le déplacer plus tard : [Moving the data](docs/configuration/installation.md#moving-data)) |
| `--offline <dir>` | sans réseau, depuis un paquet produit par `make_release.sh` (apt : miroir du LAN ou support de l'OS) |
| `--no-apt` | paquets apt vérifiés, jamais installés : s'il en manque, la commande apt à lancer, puis arrêt |
| `--skip-system` | paquets apt ni vérifiés ni installés (autre système) |
| `--standard` | installation standard : services systemd, un compte par service, clone déplacé dans `/opt/elpis` si ces comptes ne l'atteignent pas |
| `--service` / `--start` / `--no-start` | démarrage après installation (`--service` ne déplace jamais le clone : il s'arrête si les comptes des services ne l'atteignent pas) |
| `-- <options>` | transmises à `./elpis configure` (`./elpis configure --help`) |

## Documentation

La documentation est en anglais ; le guide utilisateur et le guide
d'administration existent aussi en français.

**Utiliser**

- [Guide utilisateur](docs/fr/user-guide.md)

**Administrer**

- [Guide d'administration](docs/fr/admin-guide.md)
- [Installation et configuration](docs/configuration.md)
- [Exploitation](docs/operations.md) : installation hors ligne, mise à jour,
  retour à la version Python (tag `python-final`), sauvegardes, supervision
- [Authentification unique (SSO OpenID Connect)](docs/sso-oidc.md)

**Comprendre et contribuer**

- [ARCHITECTURE.md](ARCHITECTURE.md) : carte du code (process, paquets,
  invariants)
- [Architecture, API, sous-systèmes](docs/architecture.md) : les schémas, et une
  page par domaine
- [La sandbox et son réseau](docs/sandbox.md) ·
  [Passerelle sandbox](docs/sandbox-gateway.md) · [Outils](docs/tools.md) ·
  [Compteurs de tokens](docs/token-counters.md)
- [PRODUCT.md](PRODUCT.md) · [DESIGN.md](DESIGN.md) : public, principes,
  système visuel
- [AGENTS.md](AGENTS.md) : consignes pour les agents de code (commandes,
  conventions, pièges)
- [Tests](docs/testing.md) : le kit de tests de développement (`devs/main`
  seulement)
- [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](ROADMAP.md)

## Contribuer, sécurité, licence

- [CONTRIBUTING.md](CONTRIBUTING.md) (sign-off DCO, code assisté par IA) ·
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- Faille de sécurité : signalement privé, voir [SECURITY.md](SECURITY.md).
- Licence **MIT** ([LICENSE](LICENSE), [NOTICE](NOTICE)). Composants
  tiers : [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Mainteneur et titulaire des droits : [toto-fou](https://github.com/toto-fou)
  ([AUTHORS](AUTHORS)).
