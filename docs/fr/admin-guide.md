# Administration

## La console d'administration
<!-- help: admin -->

La console règle l'application pour tout le monde. **Aide**, en bas de son menu, ouvre ce guide au chapitre de la page affichée.

[Trouver un réglage par la recherche de la console](../media/help/fr/admin-search.webm)

### Qui voit quoi

| Rôle | Dans la console |
|---|---|
| **Utilisateur** | Rien : ni l'icône, ni la console |
| **Modérateur** | **Vue d'ensemble** et **Supervision** (**Métriques**, **Activité**, journaux techniques), en lecture seule |
| **Administrateur** | Tout, y compris le journal de sécurité |

Un administrateur peut aussi exécuter des commandes sur le serveur par certains réglages : donnez ce rôle au moins de personnes possible.

### Ouvrir la console

1. Dans le chat, cliquez sur l'icône bouclier **Administration**, en bas de la barre latérale. La session est partagée : vous êtes déjà connecté.
2. La console s'ouvre sur **Vue d'ensemble**. Choisissez une page dans la barre latérale : il y a six groupes.
3. **Retour au chat**, en bas de la barre latérale, vous ramène au chat.

Si vous administrez plus que vous ne discutez, activez **Ouvrir la console à la connexion** dans le menu du compte de la console.

### Modifier un réglage

[Modifier un réglage de la console, puis l'enregistrer par la barre du bas](../media/help/fr/admin-save.webm)

1. Changez une ou plusieurs valeurs. Une barre les compte en bas de la page.
2. **Voir** détaille chaque changement, ancienne et nouvelle valeur, et permet d'en annuler un seul.
3. Cliquez sur **Enregistrer**, ou appuyez sur `Ctrl+S`. Le message **Modifications enregistrées** confirme.

- Rien n'est écrit tant que vous n'avez pas enregistré. Quitter la page avec des changements en cours demande s'il faut rester, abandonner ou enregistrer.
- Si un autre administrateur a changé la même valeur entre-temps, la console le signale. **Reprendre la valeur du serveur** garde la sienne, **Écraser** garde la vôtre.
- La plupart des réglages s'appliquent tout de suite. Les autres affichent le bandeau **Redémarrage nécessaire** sur toutes les pages, avec **Détail** et **Redémarrer**. Les réponses en cours se terminent avant le redémarrage.
- Certains blocs agissent immédiatement, sans la barre du bas : conteneurs, hôtes d'outils, révocations, sauvegardes.

### Trouver une page ou un réglage

| Touche | Effet |
|---|---|
| `Ctrl+K` | Rechercher une page, un réglage ou une action |
| `↑` `↓`, `Entrée` | Choisir un résultat, l'ouvrir |
| `Ctrl+S` | Enregistrer les modifications de l'écran |

La recherche lance aussi des actions : **Télécharger une sauvegarde**, **Créer un compte**, **Tester toutes les connexions**, **Redémarrer le serveur**, **Révoquer toutes les sessions**.

### Les pages en un coup d'œil

| Groupe | Pages |
|---|---|
| **Vue d'ensemble** | Ce qui est à traiter, état des services, dernières 24 heures |
| **Supervision** | **Métriques**, **Activité**, **Journaux** |
| **Modèles & services** | **Inférence**, **Compaction**, **Prompts**, **Vision & machines**, **Voix**, **Images**, **Outils MCP**, **Secrets**, **Sous-agents**, **Routines** |
| **Utilisateurs & accès** | **Comptes**, **Groupes**, **Droits par défaut**, **Mots de passe & sessions**, **SSO OpenID Connect**, **Accès HTTPS** |
| **Sandbox** | **Limites & politique**, **Réseau**, **Hôtes d'outils**, **Conteneurs** |
| **Système** | **Instance**, **Apparence**, **Données**, **Journalisation**, **Entretien** |

## Mettre en service une installation
<!-- help: admin-setup -->

Suivez ces étapes dans l'ordre avant d'ouvrir l'application à d'autres personnes. Le bloc **Installation** de la page **Vue d'ensemble** en coche une partie au fur et à mesure.

1. **Changez le mot de passe temporaire de l'administrateur**, si l'installation vous en a donné un.
2. **Activez HTTPS** : **Utilisateurs & accès** › **Accès HTTPS**. Sans lui, mots de passe et cookies circulent en clair. Voir [Activer HTTPS](#activer-https).
3. **Raccordez un moteur** : **Modèles & services** › **Inférence**, puis **Tester la connexion**. Voir [Raccorder des modèles](#raccorder-des-modèles).
4. **Fixez la règle de mot de passe** : **Utilisateurs & accès** › **Mots de passe & sessions**. Par défaut, il n'y en a pas.
5. **Choisissez le réseau des sandboxes** : **Sandbox** › **Réseau**. Par défaut, une sandbox n'a pas de réseau. Voir [Régler les sandboxes](#régler-les-sandboxes).
6. **Créez les groupes, puis les comptes** : **Utilisateurs & accès**. Voir [Gérer les comptes et les groupes](#gérer-les-comptes-et-les-groupes).
7. **Programmez une sauvegarde distante** : **Système** › **Données**. Voir [Sauvegarder et restaurer](#sauvegarder-et-restaurer).
8. **Nommez l'instance** et choisissez sa langue : **Système** › **Instance**.
9. Sur le serveur, lancez `./elpis doctor` : il vérifie toute l'installation et dit ce qui manque.

### Avant d'ouvrir à l'équipe

- Connectez-vous avec un compte ordinaire, dans une fenêtre privée, et envoyez un message : vous voyez ce que verront les autres.
- Vérifiez qu'un second administrateur existe, avec un mot de passe local : vous ne serez pas bloqué si le vôtre est perdu.
- Gardez une copie, hors du serveur, de `config.json`, `.env`, `mcp.json` et de la clé du coffre des secrets : les sauvegardes ne les contiennent pas.

## Gérer les comptes et les groupes
<!-- help: admin-accounts -->

Un compte appartient à une seule personne. Un groupe donne les mêmes accès à plusieurs comptes d'un coup : réglez les droits sur les groupes et gardez les réglages d'un compte pour les exceptions.

### Créer un compte

[Créer un compte dans la console : identifiant et mot de passe temporaire](../media/help/fr/admin-accounts.webm)

1. Ouvrez **Utilisateurs & accès** › **Comptes**, puis cliquez sur **Créer un compte**.
2. Saisissez l'**Identifiant** et un **Mot de passe temporaire**, puis choisissez le **Rôle**.
3. Cliquez sur **Créer** et transmettez le mot de passe à la personne. Elle doit le changer à sa première connexion.

### Créer un groupe

[Créer un groupe et choisir les serveurs de ses membres](../media/help/fr/admin-groups.webm)

1. Ouvrez **Utilisateurs & accès** › **Groupes**, puis cliquez sur **Nouveau groupe**.
2. Saisissez son **Nom**.
3. Sous **Accès des membres**, réglez les **Serveurs** utilisables par ses membres et le droit de charger et décharger les **Modèles**.
4. Cochez les **Membres**, puis cliquez sur **Créer**.

Les groupes décident aussi de qui utilise les images et les routines, et peuvent être remplis par le service de connexion de votre organisation.

### Quelle règle l'emporte

Pour les serveurs et les modèles, l'application lit les règles dans cet ordre :

1. **La règle propre du compte**, quand il en a une.
2. **Ses groupes**, additionnés. Pour les modèles, un seul groupe réglé sur **Oui** suffit.
3. **Aucune règle nulle part : tout est ouvert.**

Un administrateur a toujours accès à tout. Dans les réglages d'un compte, **Résultat** montre chaque serveur, ouvert ou non, et ce qui l'ouvre.

> Pour fermer un serveur à une partie de l'équipe, donnez une liste de serveurs à chaque groupe. Un compte sans groupe ni règle propre garde accès à tout : le filtre **Sans groupe** les montre.

### Modifier un compte

**Modifier**, sur sa ligne, ouvre ses réglages :

| Partie | Ce que vous réglez |
|---|---|
| **Compte** | Rôle, groupes, et compte actif ou non |
| **Inférence** | Serveurs autorisés, droit de charger et décharger les modèles |
| **Sandbox et machines** | Quota de disque en Mo (0 = illimité ; 5 120 Mo sans réglage), profil réseau, ordinateurs que l'assistant peut piloter, jetons |

### Mot de passe, départ, suppression

| Vous voulez… | Faites | Ce qui se passe |
|---|---|---|
| Donner un nouveau mot de passe | La clé, sur la ligne | La personne le change à sa prochaine connexion |
| Bloquer un compte | **Modifier** › **Désactiver** | Sessions fermées, jetons révoqués, routines bloquées. **Les données sont gardées**, et vous pouvez le réactiver |
| Couper seulement ses outils externes | **Modifier** › **Tout révoquer** | Jetons et applications autorisées ne marchent plus ; la personne peut toujours se connecter |
| Supprimer un compte | La corbeille, sur la ligne | **Ses conversations sont effacées définitivement.** La console demande ensuite que faire de la sandbox |

Quand quelqu'un part, désactivez d'abord le compte. Supprimez-le seulement quand plus personne n'a besoin de son contenu.

Si vous gardez la sandbox d'un compte supprimé, ses fichiers restent sur le serveur, dans un dossier renommé que la console ne montre pas. Un nouveau compte du même nom n'en hérite jamais.

Un compte issu du service de connexion de votre organisation est recréé à la connexion suivante de la personne si vous le supprimez seulement : pour interdire l'accès, désactivez-le.

L'application refuse de supprimer, désactiver ou rétrograder le dernier administrateur qui a un mot de passe local.

### Plusieurs comptes à la fois

Cochez-les dans la liste : vous pouvez les ajouter à un groupe ou les supprimer ensemble. **Admins** et **Sans groupe** filtrent la liste ; le champ de recherche prend un nom ou un groupe.

## Décider qui peut utiliser quoi
<!-- help: admin-rights -->

Chaque limite a sa page. Ce tableau dit où aller.

| Pour limiter… | Allez dans | Par défaut |
|---|---|---|
| Les serveurs d'inférence | **Groupes** ou **Comptes** | Tous ouverts |
| Le chargement et le déchargement des modèles | **Groupes** ou **Comptes** | Permis |
| Les fournisseurs externes avec une clé personnelle | **Droits par défaut** › **Fournisseurs autorisés** | **Aucun** |
| Le choix du modèle dans le chat | **Droits par défaut** › **Sélecteur de modèle** | **Affiché** |
| L'aperçu des fichiers Word, PowerPoint et Excel | **Droits par défaut** › **Aperçu Office** | Activé |
| Les images et le Studio | **Images** › **Accès** | Désactivés tant qu'aucun moteur n'est réglé |
| La voix | **Voix** | Désactivée |
| Les routines | **Routines** › **Groupes autorisés** | Tous les comptes |
| Les sous-agents | **Sous-agents** | Voir [Encadrer les sous-agents et les routines](#encadrer-les-sous-agents-et-les-routines) |
| Le réseau de la sandbox | **Réseau**, imposé depuis **Comptes** | Aucun réseau, au choix du compte |
| Les droits root dans la sandbox | **Limites & politique** › **Avancé** | Permis |
| Le pilotage d'un ordinateur | **Vision & machines**, puis **Comptes** | Administrateurs seulement, ou tout le monde, pour chaque machine |
| Les outils depuis une autre application | **Outils MCP** › **Jetons d'outils** | Permis |
| Le choix de l'habillage | **Apparence** › **Imposer le skin par défaut** | Au choix du compte |
| Les habillages créés par les comptes | **Apparence** › **Autoriser les habillages personnels** | Permis, 10 par compte |

### Fournisseurs externes

Un modèle d'un fournisseur externe reçoit les messages, les fichiers lus et les résultats des outils. C'est pourquoi aucun fournisseur n'est ouvert aux comptes ordinaires tant que vous ne l'avez pas coché dans **Fournisseurs autorisés**.

Fermer un fournisseur plus tard n'efface pas les connexions que les personnes avaient ajoutées : elles restent dans leurs paramètres, marquées comme fermées, et ne marchent plus. Les connecteurs que vous partagez dans **Inférence** ne dépendent pas de cette liste.

## Mots de passe et sessions
<!-- help: admin-sessions -->

Tout est dans **Utilisateurs & accès** › **Mots de passe & sessions**.

### La règle de mot de passe

Fixez une **Longueur minimale** et cochez les **Caractères obligatoires**. La règle s'applique à la création et au changement d'un mot de passe : les mots de passe existants continuent de marcher. Pour l'imposer à tous, réinitialisez les mots de passe.

### Durée des sessions

| Réglage | Effet | Par défaut |
|---|---|---|
| **Durée de connexion** | Au-delà, la personne se reconnecte | 24 heures |
| **Déconnexion sur inactivité** | Déconnecte après un temps sans activité ; 0 = jamais | Jamais |
| **Cookie chiffré** | Le navigateur n'envoie le cookie qu'en HTTPS | Suit l'accès HTTPS |

Les deux durées s'appliquent dès l'enregistrement.

### Déconnecter tout le monde

**Révoquer toutes les sessions** déconnecte tout le monde sauf vous, immédiatement. **Tous les jetons personnels et toutes les applications autorisées sont aussi révoqués, les vôtres compris** : les outils raccordés devront être autorisés à nouveau. Servez-vous-en après un incident ou un doute sur une session volée.

Pour une seule personne, désactivez son compte ou réinitialisez son mot de passe depuis **Comptes**.

## Se connecter avec les comptes de votre organisation
<!-- help: admin-sso -->

Avec **SSO OpenID Connect**, les personnes se connectent avec le compte qu'elles ont déjà dans votre organisation. L'application ne voit jamais leur mot de passe. Elle parle OpenID Connect : un annuaire se raccorde par un service qui propose ce protocole.

### Ce qu'il vous faut

- L'adresse https que les personnes tapent pour ouvrir l'application, saisie dans **URL de base**.
- HTTPS activé.
- **Un administrateur avec un mot de passe local**, gardé comme porte de secours. Ne rattachez pas votre propre compte d'administrateur.
- Chez le fournisseur : un client confidentiel, et un groupe qui contient les personnes autorisées à se connecter.

### Ajouter un fournisseur

1. Sous **Sources d'authentification**, cliquez sur **Ajouter**.
2. **Fournisseur** : saisissez son **Nom**, affiché sur le bouton de connexion, et son **Émetteur**, exactement comme le fournisseur l'annonce. **Vérifier** teste l'adresse, le certificat et les clés.
3. **Client** : copiez chez le fournisseur les deux adresses affichées, puis saisissez l'**ID client** et le **Secret client**.
4. **Accès** : saisissez au moins une valeur dans **Groupes requis**. Seuls ses membres peuvent se connecter.
5. **Activation** : lancez **Tester** avec un vrai compte. L'essai ne crée rien et montre ce qui a été reçu et les droits qui seraient donnés. Cochez ensuite **Activée**.
6. Vérifiez dans une fenêtre privée, comme le ferait une personne ordinaire.

Pour changer une source active, décochez d'abord **Activée** : cela ferme les sessions de ses comptes.

### Les personnes qui ont déjà un compte

Un compte local du même nom n'est pas repris automatiquement. Dans **Comptes à lier**, choisissez la source et le compte local, saisissez l'identifiant envoyé par le fournisseur, puis cliquez sur **Lier**. À sa première connexion, la personne saisit une fois son ancien mot de passe, sauf si vous avez coché **Sans ancien mot de passe** après avoir vérifié vous-même son identité.

### Rôles, groupes et second facteur

- **Rôles synchronisés** et **Groupes synchronisés** suivent les groupes du fournisseur, à chaque connexion. Sans eux, un nouveau compte est un utilisateur ordinaire.
- L'application n'a pas de second facteur à elle : elle peut exiger que le fournisseur en prouve un, sous **2FA**. C'est obligatoire pour donner le rôle d'administrateur par un groupe.

### Quand quelqu'un part

Retirez la personne du groupe requis chez le fournisseur et désactivez son compte ici pour tout couper d'un coup. Sinon, ses jetons et ses routines ne s'arrêtent qu'après le délai **Revérification (jours)** (14 jours par défaut).

### Réserver le mot de passe local aux administrateurs

Quand tout fonctionne, **Mot de passe local** peut passer sur **Admins seuls**. Les jetons et les routines des autres comptes locaux sont alors suspendus, jusqu'au retour sur **Tous**.

> **Si plus personne ne peut se connecter**, lancez `./elpis auth off` sur le serveur : la commande désactive tous les fournisseurs et rouvre le mot de passe local à tous.

## Raccorder des modèles
<!-- help: admin-models -->

La page **Modèles & services** › **Inférence** contient le moteur principal et les connecteurs partagés avec tout le monde.

### Le moteur principal

1. Sous **Moteur à configurer**, gardez **Moteur local (intégré)**.
2. Choisissez le **Type**. L'application s'y fie pour savoir ce que le moteur sait faire : elle ne devine pas.
3. Saisissez l'**Adresse** et, si le serveur en annonce plusieurs, le **Modèle**.
4. Si le serveur demande une clé, saisissez-la dans **Avancé** › **Clé API**.
5. Enregistrez, redémarrez si c'est demandé, puis cliquez sur **Tester la connexion**.

| Type | À choisir pour |
|---|---|
| llama.cpp | Charger et décharger les modèles depuis le chat |
| vLLM, SGLang | Beaucoup d'utilisateurs en même temps ; le modèle est choisi au lancement du serveur |
| Compatible OpenAI | Tout autre serveur ; pas de métriques, nombre de jetons estimé |

**Capacités** montre ce que le moteur répond (contexte, outils, réflexion, métriques) et l'option de lancement à ajouter quand il manque quelque chose. C'est le premier endroit à regarder quand un modèle ignore les outils ou montre sa réflexion dans la réponse.

### Les connecteurs partagés

**Ajouter** déclare un autre serveur ou un fournisseur externe, avec sa clé et son modèle par défaut. Il apparaît alors dans la liste des modèles de tout le monde, dans la limite des serveurs autorisés pour chaque compte. **Contexte** reste vide dans la plupart des cas : il est lu sur le serveur.

> Un connecteur vers un fournisseur externe lui envoie les messages de tous ceux qui le choisissent, avec votre clé et à vos frais. Réservez-le à un groupe si nécessaire.

### Partager le moteur équitablement

**Requêtes par compte** limite les demandes qu'un compte envoie en même temps, conversations, sous-agents et routines compris. Les autres attendent leur tour. 0, la valeur par défaut, ne limite rien : donnez une valeur si une seule personne peut remplir le moteur.

### Compaction des longues conversations

**Compaction** décide si les comptes peuvent faire résumer automatiquement leurs longues conversations, à partir de quel seuil et combien de fois par conversation. Chaque compte peut demander un seuil plus bas. La commande `/compact` marche dans tous les cas. Un autre modèle, plus petit, peut écrire les résumés.

### Prompts système

**Prompts** contient les consignes données au modèle : identité de l'assistant, compaction, mémoire, vision. Un changement s'applique au prochain appel, sans redémarrage. Un prompt que vous modifiez est marqué « modifié » et ne suit plus les mises à jour de l'application ; **Texte livré** revient à l'original.

Changez-les avec retenue : une phrase ajoutée ici part avec chaque message de chaque compte.

## Voix, images et vidéo
<!-- help: admin-media -->

Ces services tournent ailleurs, souvent sur une autre machine. L'application ne fait que les appeler, à l'adresse que vous donnez.

### Voix

1. Installez les services. Leurs scripts sont dans `deploy/voice/`, sur le serveur.
2. Dans **Voix**, saisissez l'adresse du service de **Reconnaissance**, du service de **Synthèse**, ou des deux.
3. Sous **Vérification**, testez les valeurs avant de les enregistrer.
4. Activez **Réglages de la voix** et enregistrez. Chacun active ensuite la dictée ou la lecture à voix haute dans ses propres paramètres.

- Le navigateur ne donne accès au micro qu'en HTTPS.
- **Vocabulaire** : saisissez vos noms propres, termes métier et sigles. C'est le réglage le plus efficace contre les erreurs de reconnaissance.
- Une adresse vide désactive seulement cette moitié du service.

### Images

1. Dans **Images**, onglet **Connexion**, choisissez le **Moteur** et saisissez son adresse, et sa clé s'il en demande une.
2. Testez, puis activez les réglages d'images et enregistrez.
3. **Limites** fixe la taille maximale, le nombre d'images par demande et le nombre d'images gardées par compte (50 par défaut). **Les plus anciennes sont supprimées.**
4. **Accès** choisit les groupes autorisés. Sans groupe coché, tous les comptes y ont accès.

La clé enregistrée est liée à l'adresse : si le moteur change de machine, saisissez-la à nouveau.

### Vidéo

Le bloc **Vidéo**, sur la même page, propose des vidéos dans le Studio aux comptes qui ont les images. Le temps de calcul augmente vite avec la durée et la taille : commencez par de petites valeurs.

## Outils MCP, ordinateurs et secrets
<!-- help: admin-tools -->

### Des outils pour d'autres applications

Dans **Outils MCP**, **Jetons d'outils externes** permet à chaque compte de créer des jetons dans ses paramètres, pour utiliser ses outils depuis un éditeur de code ou un script. Vous réglez :

- les **Familles autorisées** (fichiers, terminal, Git, navigateur…) : en retirer une agit tout de suite, même sur les jetons existants ;
- leur **Durée maximale** (90 jours par défaut) et le nombre de **Jetons par compte** (20 par défaut).

**Autorisation OAuth des clients MCP** permet à une application de demander l'accès à la personne, sans copier de jeton. **Clients enregistrés** liste les applications déjà connues ; en supprimer une retire toutes ses autorisations.

Désactiver **Jetons d'outils** arrête tous ces accès d'un coup.

### Des serveurs partagés avec tout le monde

Les outils livrés avec l'application sont listés dans **Outils par défaut**. Pour publier un autre serveur MCP à tous, ouvrez le panneau MCP du chat : un administrateur peut y partager le serveur qu'il ajoute. Un compte ordinaire ne peut ajouter qu'un serveur dont l'adresse n'est pas interne.

### Piloter un ordinateur

1. Installez l'agent de contrôle sur la machine cible : **Vision & machines** › **Installer l'agent sur une machine cible** donne la commande. À la fin, elle affiche un jeton.
2. Sous **Agents de contrôle**, cliquez sur **Ajouter**, puis saisissez un nom, le système, l'adresse et le jeton.
3. Choisissez qui peut s'en servir : **Administrateurs seulement** ou **Tout compte connecté**. Vous pouvez aussi l'ouvrir compte par compte, depuis **Comptes**.

> Qui a accès à une machine peut faire tout ce que permet sa session ouverte. Prenez une machine dédiée, sur un réseau de confiance, avec un compte qui a peu de droits.

### Mémoire des sites visités

Sur la même page, **Mémoire AX** liste les sites dont l'assistant a appris la structure. **Marquer périmé** lui fait réapprendre un site après une refonte. Vous pouvez aussi supprimer les identifiants enregistrés pour un site.

### Secrets de l'instance

**Secrets** regroupe les clés des connecteurs partagés, des serveurs MCP partagés et du moteur d'images. Une valeur se remplace, elle ne se relit jamais. La mention « clé à ressaisir » veut dire que la clé n'est plus lisible : saisissez-la à nouveau.

Ils sont chiffrés avec une clé gardée sur le serveur, hors des sauvegardes. `sudo ./elpis vault setup` la crée, `./elpis vault status` la vérifie. **Copiez-la en lieu sûr, loin des sauvegardes** : sans elle, il faut ressaisir tous les secrets.

## Régler les sandboxes
<!-- help: admin-sandbox -->

Chaque compte travaille dans son propre conteneur, isolé des autres. Ces pages règlent ce qu'il peut consommer et atteindre.

### Ressources

Dans **Limites & politique** :

| Réglage | Par défaut | S'applique |
|---|---|---|
| **Mémoire** | 2 048 Mo | Au prochain démarrage du conteneur |
| **Processeur** | 100, soit un cœur entier | Au prochain démarrage |
| **Processus** | 512 | Au prochain démarrage |
| **Durée d'une commande** | 600 secondes | Dès la prochaine commande |
| **Arrêt d'inactivité** | 24 heures | Utilisé par **Recycler les inactifs** |

Ces limites valent **par conteneur** : multipliez la mémoire par le nombre de personnes actives en même temps avant de l'augmenter.

**Espace disque** prévient le modèle à 85 % et refuse les écritures à 97 %, sur le quota du compte ou sur le disque. Les suppressions restent possibles.

### Choisir le réseau

[Créer un profil réseau limité à quelques adresses](../media/help/fr/admin-network.webm)

Un profil réseau dit ce qu'une sandbox peut atteindre. Chacun en choisit un dans ses paramètres ou avec `/sandbox`, sauf si vous en imposez un depuis **Comptes**.

| Mode | Ce qui sort |
|---|---|
| **Tout bloquer** | Rien |
| **Liste autorisée** | Seulement les adresses, domaines et ports listés |
| **Tout autoriser** | Internet, sauf les cases cochées sous **Refuser aussi** |

1. Dans **Réseau**, cliquez sur **Nouveau profil** et donnez-lui un nom et une description : les personnes les lisent au moment de choisir.
2. Choisissez le mode. Pour une liste, ajoutez chaque domaine et sous-domaine, ou les adresses, puis les ports, par exemple 443.
3. Regardez **Ce que voient les sandboxes**, en dessous : pour chaque destination, il montre si elle est permise ou refusée, et pourquoi.
4. Enregistrez. Le profil s'applique en 15 secondes au plus aux sandboxes en service, programmes déjà lancés compris, sans les redémarrer. Les connexions qu'il ne permet plus sont coupées.

- **Un profil ouvert sans protection atteint aussi votre réseau local, la machine hôte et, dans un cloud, ses métadonnées.** Cochez **Réseau local**, **Machine hôte** et **Métadonnées du cloud** sauf besoin contraire. **Réseau local** seul refuse aussi les deux autres.
- Dans une liste autorisée, seule leur adresse exacte ouvre la machine hôte et les métadonnées du cloud : un site ou un réseau IP qui y mène ne les ouvre pas.
- Un compte dont le profil a été supprimé n'a ni réseau ni dépôts Git tant qu'il n'en reçoit pas un autre.
- Quel que soit le profil, les commandes n'ouvrent que des connexions TCP en IPv4 : `ping` et UDP ne marchent pas. Une sandbox a au plus 256 connexions ouvertes à la fois, et 6 000 connexions et noms par minute.
- Le profil `isolated` est celui de repli : il ne peut pas être supprimé.

### Dépôts Git

Les outils Git de l'assistant passent par un relais sur le serveur, pas par le réseau de la sandbox. **Relais Git** a donc sa propre règle : **Tous** par défaut, **Serveurs choisis**, ou **Comptes Git** pour ne garder que les dépôts couverts par les comptes Git de chacun. Un serveur Git installé sur la machine d'Elpis s'ajoute dans **Serveurs choisis**.

Pour que rien ne sorte de la sandbox, choisissez **Tout bloquer** et **Serveurs choisis** sans en lister. Les serveurs MCP distants et les ordinateurs pilotés sont appelés par l'application, hors de la sandbox : ils suivent leurs propres réglages.

### Ce que le modèle en sait

Le niveau de réseau, les domaines et ports permis et les serveurs Git choisis sont donnés au modèle à chaque tour. Avec un fournisseur externe, ce texte part donc avec la conversation.

### Droits root

**Sudo**, dans la partie **Avancé** de **Limites & politique**, permet `sudo` dans la sandbox pour installer des paquets système, quel que soit le profil réseau. Refusé, il durcit le conteneur.

### Tâches de fond

La même page limite les commandes qui continuent après la réponse : 3 par conversation, 5 par compte et 24 heures au plus par défaut. **Réveils par heure** évite qu'une conversation se relance sans fin.

### Conteneurs en service

**Conteneurs** montre les conteneurs actifs. **Stopper** interrompt ce qui y tourne ; **Détruire** supprime le conteneur, pas les fichiers de `/work`. Après une mise à jour ou un changement de **Sudo**, **Recréer maintenant**, dans **Limites & politique**, applique les nouveaux réglages aux conteneurs déjà lancés.

**Hôtes d'outils** ne sert que si vous répartissez les sandboxes sur plusieurs serveurs : vous voyez où se trouve chaque compte et pouvez le déplacer. **Migrer** copie les fichiers, **Affecter** ne les copie pas.

## Encadrer les sous-agents et les routines
<!-- help: admin-automation -->

Les sous-agents et les routines appellent le modèle sans que personne n'écrive de message. Limitez-les si votre moteur est partagé.

### Sous-agents

Dans **Sous-agents** :

- **Lancements par tour** (12 par défaut) et **Jetons des agents par tour** (0 = sans plafond) limitent ce qu'un seul message peut déclencher.
- **Lecture seule** : un type coché ne modifie aucun fichier. **Imposer** empêche le compte de lever cette règle.
- **Réflexion** et **Budget de réflexion** fixent la part de réflexion de chaque type : plus de qualité, mais plus lent.
- **Délai d'un agent en fond** : au-delà, l'agent s'arrête et rend son rapport.
- **Session web du compte** : permise, un compte peut prêter à un agent ses sessions web ouvertes. Interdisez-la si vos équipes ont accès à des sites sensibles.

### Routines

Dans **Routines** :

- **Groupes autorisés** choisit qui peut créer et lancer des routines.
- **Places par compte** (5 par défaut) est le nombre d'exécutions simultanées d'un compte. Au-delà, une exécution attend au plus **Attente maximale** (15 minutes par défaut), puis elle est ignorée.
- **Webhooks publics** : désactivés, aucune routine ne peut être lancée par un appel extérieur.
- **Outils refusés** retire des catégories d'outils : une routine tourne sans personne pour la surveiller.
- **Toutes les routines** montre les routines de tous les comptes, avec leur dernière exécution, et permet d'en désactiver une.

## Identité et apparence
<!-- help: admin-identity -->

### Nom, logo et langue

Dans **Système** › **Instance** :

- **Identité** : le **Nom** et le **Logo** remplacent ceux de l'application et de l'assistant, pour tout le monde.
- **Langue** : la **Langue par défaut** est celle de la page de connexion et des comptes qui n'en ont pas choisi. Chacun choisit la sienne dans ses paramètres.
- **Écran d'accueil** : image ou pictogramme montré avant le premier message, et mascottes proposées.
- **Page de connexion** : titre, sous-titre, logo et couleurs, celles de l'habillage par défaut tant que **Couleurs du skin** est activé ; un navigateur qui a déjà ouvert l'application garde le dernier habillage utilisé, sauf si vous imposez celui par défaut. C'est la seule page visible sans compte : n'y écrivez rien d'interne.
- **Conversations récentes** : au-delà de ce nombre par compte, les plus anciennes sont archivées (100 par défaut).

### Habillages

Dans **Apparence**, **Actif** propose un habillage aux comptes et **Définir** choisit celui des comptes qui n'en ont pas choisi.

- **Imposer le skin par défaut** le donne à tout le monde. Les comptes ne gardent que le choix du mode clair ou sombre ; chacun retrouve l'habillage qu'il avait choisi quand vous désactivez l'option.
- **Olivia**, habillage par défaut d'une nouvelle instance, affiche son propre nom, son propre logo et sa mascotte animée : ce logo remplace vos images dans le panneau latéral, les conversations, le nouveau chat et la page de connexion.
- **Créer** part d'un habillage existant, avec un aperçu en direct.
- **Importer** ajoute un paquet, désactivé tant que vous ne l'avez pas regardé.
- Si vous supprimez un habillage, les comptes qui l'utilisent reviennent à celui par défaut.

## Activer HTTPS
<!-- help: admin-https -->

HTTPS chiffre ce qui circule entre les navigateurs et le serveur. Il est aussi nécessaire pour le micro, les notifications du navigateur et le service de connexion de votre organisation.

1. Sur le serveur, installez le frontal : `sudo deploy/caddy/install_caddy.sh`. Si votre organisation fournit un certificat, ajoutez `--cert` et `--key`, suivis des deux fichiers.
2. Dans **Utilisateurs & accès** › **Accès HTTPS**, vérifiez que **Frontal Caddy** est détecté.
3. Cliquez sur **Activer le HTTPS** et confirmez. L'application redémarre et vous conduit à la nouvelle adresse.
4. Donnez la nouvelle adresse à l'équipe : l'ancienne ne répond plus.

- Sans certificat de votre organisation, le serveur crée sa propre autorité. Les navigateurs avertissent tant qu'elle n'est pas installée sur les postes ; le serveur la propose à l'adresse `http://<serveur>/ca.crt`.
- La console vérifie que le frontal répond avant de couper l'accès direct : ce bouton ne peut pas vous enfermer dehors.
- **Repasser en HTTP** fait l'inverse. Tout le monde doit se reconnecter.
- Sans HTTPS, **Écoute** choisit entre le serveur seul et tout le réseau local, **en clair**.

## Sauvegarder et restaurer
<!-- help: admin-backup -->

Tout est dans **Système** › **Données**.

### Ce que contient une sauvegarde

| Portée | Contenu |
|---|---|
| **Complète** | Base de données, mémoire, sandboxes, images générées, habillages, skills, journal de sécurité |
| **Base de données** | Comptes, conversations, paramètres des comptes, mémoire, secrets chiffrés |
| **Sandboxes** | Les fichiers de chaque compte |

**Non compris, à copier à part** : `config.json`, `.env`, `mcp.json` et la clé du coffre des secrets. L'historique des fichiers de l'éditeur n'y est pas non plus.

Une archive contient tout ce que chacun a écrit : gardez-la avec autant de soin que le serveur lui-même.

### Télécharger une sauvegarde

Sous **Sauvegarde**, choisissez la portée, puis téléchargez. La fenêtre montre l'avancement ; vous pouvez annuler. Sur le serveur, `./elpis backup` fait la même chose et écrit dans `backups/`.

### Programmer une sauvegarde distante

1. Sous **Sauvegarde distante**, choisissez la **Destination** : un autre serveur en SFTP, par clé, ou un dossier réseau déjà monté.
2. Remplissez l'adresse et le dossier, qui doit exister, puis ajoutez la **Clé privée SSH**.
3. **Tester** vérifie la connexion, **Envoyer maintenant** envoie une première archive.
4. Activez **Automatique**, choisissez l'intervalle, puis **Enregistrer** : ce bloc a son propre bouton.

La page **Vue d'ensemble** prévient quand un envoi échoue ou quand la dernière sauvegarde est trop ancienne.

### Restaurer

> Une restauration remplace les données existantes, sans retour possible. Faites d'abord une sauvegarde de l'état actuel.

1. Sous **Zone sensible**, choisissez la portée, puis **Restaurer…**
2. Choisissez l'archive et tapez `RESTAURER` pour confirmer.
3. Si la base de données est remplacée, tout le monde est déconnecté, vous compris.
4. **Refaites ce qui a été fait depuis la sauvegarde** : comptes désactivés, jetons révoqués et mots de passe changés reviennent à leur ancien état.

Une archive trop grosse pour le navigateur (plus de 500 Mo par défaut) est refusée : augmentez `APP_MAX_RESTORE_MB` dans `.env` sur le serveur, puis redémarrez.

Essayez une restauration une fois, sur une autre machine, avant d'en avoir besoin : c'est la seule preuve que vos sauvegardes fonctionnent.

### Changer de base de données

L'application utilise un fichier SQLite local, qui convient à la plupart des installations. Pour passer à PostgreSQL :

1. Créez une base **vide**, puis remplissez **Connexion** et cliquez sur **Tester**.
2. **Simuler** compte ce qui serait copié, sans rien écrire.
3. **Migrer et basculer** suspend les écritures, copie, vérifie, puis redémarre sur la nouvelle base.

**Revenir à SQLite** fait l'inverse. Si le serveur PostgreSQL ne répond plus, lancez `./elpis db use sqlite` sur le serveur, puis redémarrez : l'application repart sur le fichier local, sans ce qui a été écrit depuis la bascule.

## Surveiller l'application
<!-- help: admin-monitoring -->

### Chaque jour : la vue d'ensemble

**Vue d'ensemble** suffit dans la plupart des cas. **À traiter** liste ce qui demande votre attention, avec un bouton qui mène à la bonne page ou agit directement. **Services** donne l'état de chaque service ; **Tout tester** les vérifie tous à nouveau.

### Métriques

**Métriques** montre l'usage sur 24 heures, 7 ou 30 jours : utilisateurs actifs, jetons, vitesse, latence, échecs, disque. **Options** choisit les indicateurs affichés, exporte les données en CSV et donne l'adresse et le jeton de la collecte Prometheus.

| Vous vous demandez… | Regardez |
|---|---|
| Le moteur est-il trop lent ? | La vitesse moyenne et la latence au 95e centile |
| Qui utilise le plus le moteur ? | Les jetons par utilisateur, et **Par compte** dans **Activité** |
| Faut-il plus de capacité ? | La mémoire, le disque et les pics par utilisateur |

### Activité : comprendre une réponse

**Activité** › **Exécutions** liste chaque tour de conversation, routine, sous-agent et image, avec sa durée, ses jetons et son statut. Cliquez sur une ligne pour voir son déroulé : chaque appel au modèle et chaque outil. Le contenu des messages n'est pas dans la liste.

**Appels d'outils** classe les outils par appels, échecs et durée. Un outil qui échoue souvent signale en général un service arrêté ou un profil réseau trop strict.

### Journaux techniques

**Journaux** › **Technique** montre les 300 dernières lignes, puis le direct. Filtrez par niveau, service ou texte. Sur le serveur, `./elpis logs main -f` donne la même chose.

## Le journal de sécurité
<!-- help: admin-security-log -->

Il note qui a fait quoi : connexions, comptes, droits, réglages, sauvegardes, exports, commandes, destinations demandées par les sandboxes. Chaque ligne est signée : une modification ou une suppression se voit. Seuls les administrateurs peuvent le lire, et chaque recherche est elle-même enregistrée.

[Filtrer le journal de sécurité et ouvrir une ligne](../media/help/fr/admin-log.webm)

### Chercher

1. Ouvrez **Journaux** › **Sécurité**.
2. Choisissez la période, puis une catégorie, un compte, une adresse IP ou un résultat.
3. Cliquez sur une ligne pour voir son détail. **Ce compte**, **Cette IP** et **Cette action** cherchent les lignes semblables.

### Exporter et vérifier

- **Exporter** : CSV pour un tableur, JSONL pour une enquête. Le JSONL garde les signatures. 366 jours au plus.
- **Vérifier l'intégrité** contrôle les signatures et cherche les lignes manquantes sur la période. Une anomalie n'est pas toujours une attaque : un serveur arrêté brutalement laisse aussi une trace. Gardez l'export et comparez-le à votre copie centrale.

### Le conserver

Dans **Système** › **Journalisation** :

- **Durée de conservation** : 365 jours par défaut, entre 180 et 1 095.
- **Geler la purge** : pendant une enquête, plus rien n'est supprimé. Le motif est obligatoire et enregistré.
- **Centralisation** : copiez le journal vers un serveur central, hors de portée de qui contrôlerait celui-ci. L'envoi se met en place sur le serveur ; la page montre son état, et **Écrire un événement de test** vérifie la chaîne de bout en bout.

Si la page le demande, lancez `sudo ./elpis audit setup` sur le serveur.

## Entretenir et mettre à jour
<!-- help: admin-upkeep -->

### Nettoyage automatique

Chaque jour, le serveur supprime les anciennes données et compacte la base. Dans **Entretien**, choisissez l'heure (6 h par défaut) et la durée de conservation de chaque type de données : métriques et appels d'outils 90 jours, usage, index de recherche et exécutions de routines 180 jours. 0 = sans limite.

Les conversations ne sont pas concernées : c'est **Conversations récentes** qui les limite.

### Mettre à jour

Sur le serveur, dans le dossier de l'application :

```bash
./elpis upgrade
```

La commande fait une sauvegarde complète, récupère la nouvelle version, reconstruit, redémarre, puis vérifie tout. Choisissez un moment calme et lisez d'abord `CHANGELOG.md`. Une mise à jour ne s'annule pas depuis la console : le retour arrière est décrit dans `docs/operations/rollback.md`.

### Commandes utiles

| Commande | Usage |
|---|---|
| `./elpis doctor` | Vérification complète, avec quoi faire pour chaque problème |
| `./elpis status` | État des services |
| `./elpis logs main -f` | Journal en direct (`main`, `admin` ou `toolhost`) |
| `./elpis restart` | Redémarrer |
| `./elpis backup` | Sauvegarde complète |
| `./elpis vault status` | État de la clé des secrets |
| `./elpis auth status` | État des fournisseurs de connexion |

Si les services ont été installés par `sudo ./elpis service install`, mettez `sudo` devant les commandes qui lisent les données : `doctor`, `backup`, `vault`, `auth`, `db`.

## Résoudre un problème
<!-- help: admin-troubleshooting -->

Commencez par **Vue d'ensemble**, puis `./elpis doctor`. Demandez à la personne l'heure et le texte de **Copier le détail** : vous retrouverez la réponse dans **Activité**.

### Plus personne ne peut se connecter

- **La page ne s'ouvre pas** : `./elpis status` sur le serveur, puis `./elpis logs main`.
- **Le service de connexion de votre organisation est en panne** : connectez-vous avec un administrateur local, ou lancez `./elpis auth off`.
- **Tous les administrateurs sont désactivés** : `./elpis auth reactivate <compte>`.

### Une seule personne ne peut pas se connecter

- Vérifiez dans **Comptes** que le compte est actif, puis réinitialisez le mot de passe.
- Avec le compte de votre organisation, le message affiche une **Référence**. Cherchez-la dans le journal de sécurité : la ligne donne la cause, le plus souvent un groupe manquant.
- « Trop de tentatives » : attendez un moment.

### Les réponses n'arrivent pas

- **Inférence** › **Tester la connexion**. Injoignable : vérifiez la machine du moteur, son adresse et son port.
- Le moteur répond mais une personne ne voit aucun modèle : regardez **Résultat** dans ses réglages.
- Tout est lent aux heures chargées : voyez les demandes en cours dans **Activité**, puis réglez **Requêtes par compte**.
- Le modèle n'utilise jamais ses outils : **Capacités** donne l'option à ajouter au moteur.

### Les commandes échouent dans la sandbox

- **Un téléchargement est refusé** : le profil réseau du compte. **Ce que voient les sandboxes** dit ce qui le refuse. Sauf si le profil bloque tout, le journal de sécurité donne la destination demandée.
- **`sudo` est refusé** : normal quand **Sudo** est refusé dans **Limites & politique** › **Avancé**.
- **Aucune sandbox ne démarre** : vérifiez dans **Limites & politique** que l'image Docker est chargée, puis `./elpis doctor`.
- **Les écritures sont refusées** : quota atteint ou disque plein. Augmentez le quota dans **Comptes** ou libérez de la place.

### Des clés sont à ressaisir

La clé du coffre des secrets a changé ou manque. `./elpis vault status` le dit. Remettez la clé d'origine si vous l'avez : tous les secrets redeviennent lisibles. Sinon, saisissez-les à nouveau.

### Une intrusion est suspectée

1. Désactivez le compte concerné, ou utilisez **Révoquer toutes les sessions** en cas de doute.
2. Cliquez sur **Geler la purge** dans **Journalisation**, pour que rien ne soit supprimé.
3. Exportez le journal de sécurité en JSONL et utilisez **Vérifier l'intégrité**.
4. Remplacez les clés des connecteurs partagés et les mots de passe concernés.

### Pour aller plus loin

La documentation technique, en anglais, est dans le dossier `docs/` de l'application : configuration, exploitation, fournisseurs de connexion, événements du journal de sécurité.
