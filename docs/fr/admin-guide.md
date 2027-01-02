# Administration

## La console d'administration
<!-- help: admin -->

La console règle l'application pour tout le monde. **Aide de la page**, en bas de son panneau, ouvre ce guide au chapitre de la page affichée.

[Trouver un réglage par la recherche de la console](../media/help/fr/admin-search.webm)

### Qui voit quoi

| Rôle | Dans la console |
|---|---|
| **Utilisateur** | Rien : ni l'icône, ni la console |
| **Modérateur** | **Accueil** et **Activité**, en lecture seule, sans le journal de sécurité |
| **Administrateur** | Tout |

Un administrateur peut aussi exécuter des commandes sur le serveur par certains réglages : donnez ce rôle au moins de personnes possible.

### Ouvrir la console

1. Dans le chat, cliquez sur l'icône bouclier **Administration**, en bas du panneau. La session est partagée : vous êtes déjà connecté.
2. La console s'ouvre sur **Accueil**. Le panneau contient les familles de pages : un clic sur l'une d'elles déplie ses pages.
3. **Retour au chat** vous ramène au chat.

Si vous administrez plus que vous ne discutez, activez **Ouvrir à la connexion** dans le menu du compte de la console.

### Lire une page

Chaque page est une liste de lignes : un nom, la valeur en service, une commande. Les réglages que la plupart des installations ne touchent jamais sont sous **Réglages avancés**, qui dit combien sont encore à leur valeur par défaut. Un réglage changé porte une flèche qui rétablit cette valeur.

### Modifier un réglage

[Modifier un réglage de la console, puis l'enregistrer par la barre du bas](../media/help/fr/admin-save.webm)

1. Changez une ou plusieurs valeurs. Une barre les compte en bas de la page.
2. **Voir** détaille chaque changement, avant et après, et permet d'en annuler un seul.
3. Cliquez sur **Enregistrer**, ou appuyez sur `Ctrl+S`. Le message **Modifications enregistrées** confirme.

- Rien n'est écrit tant que vous n'avez pas enregistré. Quitter la page avec des changements en cours demande s'il faut rester, les ignorer ou les enregistrer.
- Si un autre administrateur a changé la même valeur entre-temps, la console le signale et vous laisse garder la sienne ou la vôtre.
- La plupart des réglages s'appliquent tout de suite. Les autres affichent le bandeau **Redémarrage nécessaire**, avec **Détail** et **Redémarrer**. Les réponses en cours se terminent avant le redémarrage.
- Ce qui agit sur quelque chose en marche (arrêter une sandbox, déconnecter tout le monde, envoyer une sauvegarde) agit immédiatement, sans la barre du bas.

### Trouver une page ou un réglage

| Touche | Effet |
|---|---|
| `Ctrl+K` | Rechercher une page, un réglage, un dossier ou une action |
| `↑` `↓`, `Entrée` | Choisir un résultat, l'ouvrir |
| `Ctrl+S` | Enregistrer les modifications de l'écran |

La recherche lance aussi des actions : **Télécharger une sauvegarde**, **Créer un compte**, **Ajouter un moteur**, **Tester toutes les connexions**, **Redémarrer le serveur**, **Révoquer toutes les sessions**.

### Les pages en un coup d'œil

| Famille | Pages |
|---|---|
| **Accueil** | Ce qui vous attend, l'état des services, la journée en cours |
| **Activité** | **Métriques**, **Exécutions**, **Appels d'outils**, **Journal technique**, **Journal de sécurité** |
| **Modèles** | **Moteurs**, **Compaction**, **Voix**, **Images**, **Vidéo** |
| **Assistant** | **Serveurs MCP**, **Sous-agents**, **Routines**, **Prompts**, **Machines pilotées** |
| **Sandbox** | **Ressources**, **Réseau**, **Tâches de fond**, **Conteneurs**, **Hôtes d'outils** |
| **Utilisateurs** | **Comptes**, **Groupes et droits**, **Mots de passe**, **Sessions**, **SSO**, **Accès externes** |
| **Apparence** | **Identité**, **Accueil**, **Page de connexion**, **Skins**, **Langue** |
| **Fonctions bêta** | Un interrupteur par fonction encore à l'essai |
| **Données** | **Sauvegardes**, **Base de données**, **Conservation**, **Journal de sécurité**, **Dossiers** |
| **Système** | **HTTPS**, **Secrets**, **Version**, **Réglages modifiés**, **Historique** |

## Mettre en service une installation
<!-- help: admin-setup -->

Sur une installation neuve, **Accueil** affiche **Mise en service** : le moteur, le HTTPS, les mots de passe, les comptes, la sauvegarde et une première conversation. Chaque étape s'ouvre sur place et se coche une fois faite. **Plus tard** en met une de côté.

La liste entière, dans l'ordre, avant d'ouvrir l'application aux autres :

1. **Changez le mot de passe temporaire de l'administrateur**, si l'installation vous en a donné un.
2. **Activez HTTPS** : **Système** › **HTTPS**. Sans lui, mots de passe et cookies circulent en clair. Voir [Activer HTTPS](#activer-https).
3. **Raccordez un moteur** : **Modèles** › **Moteurs**. Voir [Raccorder des modèles](#raccorder-des-modèles).
4. **Choisissez la règle de mot de passe** : **Utilisateurs** › **Mots de passe**. Par défaut, il n'y en a pas.
5. **Choisissez le réseau des sandboxes** : **Sandbox** › **Réseau**. Par défaut, une sandbox n'a pas de réseau. Voir [Régler les sandboxes](#régler-les-sandboxes).
6. **Réglez les droits, puis créez les groupes et les comptes** : **Utilisateurs**. Voir [Gérer les comptes et les groupes](#gérer-les-comptes-et-les-groupes).
7. **Programmez une sauvegarde distante** : **Données** › **Sauvegardes**. Voir [Sauvegarder et restaurer](#sauvegarder-et-restaurer).
8. **Nommez l'instance**, dans **Apparence** › **Identité**, et choisissez sa langue, dans **Langue**.
9. Sur le serveur, lancez `./elpis doctor` : la commande vérifie toute l'installation et dit ce qui manque.

### Avant d'ouvrir à l'équipe

- Connectez-vous avec un compte ordinaire, dans une fenêtre privée, et envoyez un message : vous voyez ce que les autres verront.
- Vérifiez qu'un deuxième administrateur existe, avec un mot de passe local : vous ne serez pas enfermé dehors si le vôtre est perdu.
- Gardez une copie, hors du serveur, de `config.json`, `.env`, `mcp.json` et de la clé du coffre des secrets : les sauvegardes ne les contiennent pas. **Données** › **Dossiers** donne leur emplacement.

## Gérer les comptes et les groupes
<!-- help: admin-accounts -->

Un compte appartient à une seule personne. Un groupe donne les mêmes droits à plusieurs comptes d'un coup : réglez les droits sur les groupes et gardez les exceptions d'un compte pour les cas particuliers.

### Créer un compte

[Créer un compte dans la console : identifiant et mot de passe temporaire](../media/help/fr/admin-accounts.webm)

1. Ouvrez **Utilisateurs** › **Comptes**, puis cliquez sur **Créer un compte**.
2. Saisissez l'**Identifiant** et un **Mot de passe temporaire**, puis choisissez le rôle et les groupes.
3. Créez-le et transmettez le mot de passe à la personne. Elle doit le changer à sa première connexion.

### Créer un groupe

[Créer un groupe et ajouter ses membres](../media/help/fr/admin-groups.webm)

1. Dans **Comptes**, cliquez sur l'image de chaque futur membre, puis **Ajouter à un groupe** › **Groupe**. Sans membre, cliquez sur **Groupe** au-dessus du tableau.
2. Saisissez son nom. Pour ajouter un membre plus tard, ouvrez la ligne du compte, puis ses **Groupes**.
3. Donnez-lui ses droits dans **Groupes et droits**. Un nouveau groupe n'en a aucun à lui : ses membres gardent ceux de tous les comptes.

Dans **Comptes**, un clic sur le nom d'un groupe ne montre que ses membres ; le crayon et la corbeille à côté le modifient ou le suppriment.

### Modifier un compte

Cliquez sur sa ligne. Elle s'ouvre sur :

- son **Rôle** et ses **Groupes** ;
- ses **Exceptions** : un droit différent de celui de ses groupes ;
- son **Dossier**, l'emplacement de ses fichiers sur le serveur ;
- ses **Jetons**, jetons personnels et applications autorisées, avec **Tout révoquer** ;
- son mot de passe, et les boutons pour le désactiver ou le supprimer.

### Mot de passe, départ, suppression

| Vous voulez… | Faites | Ce qui se passe |
|---|---|---|
| Donner un nouveau mot de passe | **Nouveau mot de passe** | La personne le change à sa prochaine connexion |
| Bloquer un compte | **Désactiver** | Sessions fermées, jetons révoqués, routines bloquées. **Les données sont gardées**, et vous pouvez le réactiver |
| Couper seulement ses outils externes | **Tout révoquer** | Jetons et applications autorisées ne marchent plus ; la personne peut toujours se connecter |
| Supprimer un compte | **Supprimer** | **Ses conversations sont effacées définitivement.** La console demande ensuite que faire de la sandbox |

Quand quelqu'un part, désactivez d'abord le compte. Supprimez-le seulement quand plus personne n'a besoin de son contenu.

Si vous gardez la sandbox d'un compte supprimé, ses fichiers restent sur le serveur, dans un dossier renommé que la console ne montre pas. Un nouveau compte du même nom n'en hérite jamais.

Un compte issu du service de connexion de votre organisation est recréé à la connexion suivante de la personne si vous le supprimez seulement : pour interdire l'accès, désactivez-le.

L'application refuse de supprimer, désactiver ou rétrograder le dernier administrateur qui a un mot de passe local.

### Plusieurs comptes à la fois

Cliquez sur l'image des comptes pour les sélectionner : vous pouvez les ajouter à un groupe, les retirer de celui qui est affiché, révoquer leurs jetons ou les supprimer ensemble. Le champ de recherche prend un nom ou un groupe.

## Décider qui peut utiliser quoi
<!-- help: admin-rights -->

**Utilisateurs** › **Groupes et droits** est un seul tableau : une ligne par droit, une colonne pour tous les comptes, une par groupe. Cliquez sur une case pour la changer.

### Quelle règle l'emporte

Pour chaque droit, l'application lit dans cet ordre :

1. **L'exception du compte**, quand il en a une.
2. **Ses groupes.** Dans plusieurs groupes, le plus large s'applique.
3. **La valeur de tous les comptes.**

Une valeur en gris est celle de tous les comptes : le groupe n'a rien à lui. Un administrateur a tous les droits. Deux d'entre eux suivent quand même le tableau : le disque, et un profil réseau donné au compte par exception.

> Pour fermer quelque chose au plus grand nombre, refusez-le à tous les comptes et permettez-le à un groupe. Un groupe ne peut pas retirer à ses membres ce qu'un autre de leurs groupes leur donne.

### Les droits

| Droit | Ce qu'il ouvre | Par défaut |
|---|---|---|
| **Moteurs** | Les moteurs que les comptes peuvent utiliser | Tous |
| **Charger un modèle** | Charger et décharger les modèles du moteur | Permis |
| **Images et vidéo** | Les images, les vidéos et le Studio | Permis, dès qu'un moteur est réglé |
| **Routines** | Créer et lancer des routines | Permis |
| **Réseau de la sandbox** | Le profil réseau de la sandbox ; au choix, le compte le prend dans ses paramètres | Au choix, sans réseau d'ici là |
| **Disque de la sandbox** | La place donnée aux fichiers de chaque sandbox | 5 Go |
| **Machines pilotées** | Les machines que l'assistant peut piloter | Toutes celles déclarées |
| **Choix du modèle** | Choisir le modèle et le moteur, dans les conversations et les routines. Refusé : ceux de la console | Permis |
| **Clé personnelle** | Les services extérieurs qu'un compte peut brancher avec sa propre clé | **Aucun** |
| **Aperçu Office** | Word, PowerPoint et Excel dans l'éditeur | Permis |

**Choix du modèle** retire seulement le choix des écrans. Ce qu'un compte peut vraiment atteindre se règle par **Moteurs**.

### Services extérieurs

Un service extérieur reçoit les messages, les fichiers lus et les résultats des outils. C'est pourquoi **Clé personnelle** est fermé tant que vous ne l'ouvrez pas.

Fermer un service plus tard n'efface pas les connexions que les personnes avaient ajoutées : elles restent dans leurs paramètres, marquées comme fermées, et ne marchent plus. Les moteurs que vous déclarez dans la console ne dépendent pas de ce droit.

### Fonctions bêta

**Fonctions bêta** liste les fonctions encore à l'essai. Sur **Non**, une fonction n'est plus proposée à aucun compte ; ce qu'elle contient est gardé et revient avec **Oui**. Les pages ouvertes suivent une fois rechargées.

| Fonction | Pour les comptes |
|---|---|
| **Projets** | Proposés à tous |
| **Autorisations** | Désactivées : chaque compte les active dans **Paramètres** › **Autorisations** |

### Limites réglées ailleurs

| Pour limiter… | Allez dans |
|---|---|
| La voix | **Modèles** › **Voix** |
| Ce que consomment les sous-agents et les routines | **Assistant** › **Sous-agents**, **Routines** |
| Les droits administrateur dans la sandbox | **Sandbox** › **Ressources** |
| Les outils depuis une autre application | **Utilisateurs** › **Accès externes** |
| Le choix du skin | **Apparence** › **Skins** |

## Mots de passe et sessions
<!-- help: admin-sessions -->

### La règle de mot de passe

**Utilisateurs** › **Mots de passe** propose quatre règles : **Aucune règle**, **12 caractères**, **Stricte** (14 caractères, majuscule, chiffre et symbole) et **Sur mesure**, où vous fixez la longueur et les caractères obligatoires. La règle s'applique à la création et au changement d'un mot de passe : les mots de passe existants continuent de marcher. Pour l'imposer à tous, donnez de nouveaux mots de passe.

### Durée des sessions

Dans **Utilisateurs** › **Sessions** :

| Réglage | Effet | Par défaut |
|---|---|---|
| **Durée de connexion** | Ensuite, la personne se reconnecte | 24 heures |
| **Sans activité** | Déconnecte après ce temps d'inactivité | Jamais |

Les deux durées s'appliquent dès l'enregistrement. **Cookie** dit si la session ne circule qu'en HTTPS.

### Déconnecter tout le monde

**Déconnecter tout le monde** ferme toutes les sessions sauf la vôtre, immédiatement. **Tous les jetons personnels et toutes les applications autorisées sont aussi révoqués, les vôtres compris** : les outils raccordés devront être autorisés à nouveau. Servez-vous-en après un incident ou un doute sur une session volée.

Pour une seule personne, désactivez son compte ou donnez-lui un nouveau mot de passe depuis **Comptes**.

## Se connecter avec les comptes de votre organisation
<!-- help: admin-sso -->

Avec le **SSO**, les personnes se connectent avec le compte qu'elles ont déjà dans votre organisation. L'application ne voit jamais leur mot de passe. Elle parle OpenID Connect : un annuaire se raccorde par un service qui propose ce protocole.

### Ce qu'il vous faut

- L'adresse https que les personnes tapent pour ouvrir l'application, saisie dans **Adresse de l'application**.
- HTTPS activé.
- **Un administrateur avec un mot de passe local**, gardé comme porte de secours. Ne liez pas votre propre compte d'administrateur.
- Chez le fournisseur : un client confidentiel, et un groupe qui contient les personnes autorisées à se connecter.

La page dit ce qui manque encore, avec le bouton qui y mène.

### Ajouter une source

1. Dans **Utilisateurs** › **SSO**, cliquez sur **Ajouter une source**, puis choisissez le fournisseur.
2. Saisissez son **Nom**, affiché sur le bouton de connexion, et l'adresse de son **Émetteur**, exactement comme le fournisseur l'annonce. L'adresse, le certificat et les clés sont vérifiés.
3. **À déclarer** donne les adresses à copier chez le fournisseur. Saisissez ensuite l'**ID client** et le **Secret client**.
4. Saisissez au moins une valeur dans **Groupes admis**. Seuls leurs membres peuvent se connecter.
5. Enregistrez, puis cliquez sur **Essayer avec un compte** et connectez-vous avec un vrai compte. L'essai ne crée rien et montre ce qui a été reçu et les droits qui seraient donnés.
6. Cliquez sur **Activer**, puis vérifiez dans une fenêtre privée, comme le ferait une personne ordinaire.

Pour changer une source active, désactivez-la d'abord : cela ferme les sessions de ses comptes.

### Les personnes qui ont déjà un compte

Un compte local du même nom n'est pas repris automatiquement. Dans la source, sous **Comptes à lier**, cliquez sur **Lier un compte**, choisissez le compte local et saisissez l'identifiant envoyé par le fournisseur. À sa première connexion, la personne saisit une fois son ancien mot de passe, sauf si vous avez choisi **Sans ancien mot de passe** après avoir vérifié vous-même son identité.

### Rôles, groupes et second facteur

- **Rôles synchronisés** et **Groupes synchronisés** suivent les groupes du fournisseur, à chaque connexion. Sans eux, un nouveau compte est un utilisateur ordinaire.
- L'application n'a pas de second facteur à elle : elle peut exiger que le fournisseur en prouve un. C'est obligatoire pour donner le rôle d'administrateur par un groupe.

### Quand quelqu'un part

Retirez la personne du groupe admis chez le fournisseur et désactivez son compte ici pour tout couper d'un coup. Sinon, ses jetons et ses routines ne s'arrêtent qu'après le délai **Revérification** (14 jours par défaut).

### Réserver le mot de passe local aux administrateurs

Quand tout fonctionne, **Mot de passe local** peut être réservé aux administrateurs. Les jetons et les routines des autres comptes locaux sont alors suspendus, jusqu'au retour en arrière.

> **Si plus personne ne peut se connecter**, lancez `./elpis auth off` sur le serveur : la commande désactive toutes les sources et rouvre le mot de passe local à tous.

## Raccorder des modèles
<!-- help: admin-models -->

**Modèles** › **Moteurs** liste les moteurs proposés aux comptes : vos propres serveurs et des services extérieurs.

### Ajouter un moteur

1. Cliquez sur **Ajouter un moteur**.
2. Saisissez son **Adresse**. Elle est essayée dès qu'elle est saisie : le type, le modèle et le contexte sont lus sur le moteur.
3. S'il en demande une, saisissez sa **Clé**.
4. Donnez-lui un **Nom** et enregistrez. Il apparaît dans la liste des modèles de chaque compte qui y a droit.

Un clic sur une ligne montre ce que le moteur répond : contexte, outils, réflexion, métriques. C'est le premier endroit à regarder quand un modèle ignore les outils ou montre sa réflexion dans la réponse. **Tester** le relit.

| Type | À choisir pour |
|---|---|
| llama.cpp | Charger et décharger les modèles depuis le chat |
| vLLM, SGLang | Beaucoup d'utilisateurs en même temps ; le modèle est choisi au lancement du serveur |
| Compatible OpenAI | Tout autre serveur ; pas de métriques, nombre de tokens estimé |

**Contexte** reste vide dans la plupart des cas : il est lu sur le moteur. Si le moteur ne le donne pas, saisissez-le : sans lui, les longues conversations ne sont pas résumées.

> Un service extérieur reçoit les messages de tous ceux qui le choisissent, avec votre clé et à vos frais. Réservez-le à un groupe par le droit **Moteurs** si nécessaire.

### Partager le moteur équitablement

**Requêtes par compte** limite les demandes qu'un compte envoie en même temps, conversations, sous-agents et routines compris. Les autres attendent leur tour. 0, la valeur par défaut, ne limite rien : donnez une valeur si une seule personne peut remplir le moteur.

### Compaction des longues conversations

**Modèles** › **Compaction** fait résumer les longues conversations quand leur contexte se remplit. **Déclencher à** dit à partir de quand ; chaque compte peut choisir un autre seuil. La commande `/compact` marche dans tous les cas. Un **Moteur dédié**, plus petit et plus rapide, peut écrire les résumés.

### Prompts

**Assistant** › **Prompts** contient les consignes données au modèle : début de chaque conversation, compaction, mémoire, lecture des écrans. Un changement s'applique au prochain appel, sans redémarrage. Un texte modifié est marqué et ne suit plus les mises à jour de l'application ; **Texte d'origine** le rétablit.

Changez-les avec retenue : une phrase ajoutée ici part avec chaque message de chaque compte.

## Voix, images et vidéo
<!-- help: admin-media -->

Ces services tournent ailleurs, souvent sur une autre machine. L'application ne fait que les appeler, à l'adresse que vous donnez. Une adresse vide éteint le service.

### Voix

1. Installez les services. Leurs scripts sont dans `deploy/voice/`, sur le serveur.
2. Dans **Modèles** › **Voix**, saisissez l'adresse de la **Dictée**, de la **Lecture**, ou des deux. Chacune est essayée dès qu'elle est saisie.
3. Enregistrez. Chacun active ensuite la dictée ou la lecture à voix haute dans ses propres paramètres.

- Le navigateur ne donne accès au micro qu'en HTTPS.
- **Vocabulaire** : saisissez vos noms propres, termes métier et sigles. C'est le réglage le plus efficace contre les erreurs de reconnaissance.

### Images

1. Dans **Modèles** › **Images**, saisissez l'adresse du moteur, et sa clé s'il en demande une.
2. Enregistrez. Les comptes qui ont le droit **Images et vidéo** peuvent s'en servir.
3. **Gardées par compte** fixe le nombre d'images gardées (50 par défaut). **Les plus anciennes sont effacées.** La taille maximale et le nombre d'images par demande se règlent sur la même page.

La clé enregistrée est liée à l'adresse : si le moteur change de machine, saisissez-la à nouveau.

### Vidéo

**Modèles** › **Vidéo** propose des vidéos dans le Studio aux mêmes comptes. Le temps de calcul augmente vite avec la durée et la taille : commencez par de petites valeurs.

## Outils MCP, ordinateurs et secrets
<!-- help: admin-tools -->

### Des serveurs partagés avec tout le monde

**Assistant** › **Serveurs MCP** liste les serveurs de l'instance, puis les outils de l'application elle-même.

1. Cliquez sur **Ajouter un serveur** et saisissez son **Adresse**. Elle est essayée dès qu'elle est saisie, et ses outils s'affichent.
2. S'il demande une clé ou un mot de passe, saisissez-le. Il est gardé chiffré sur le serveur et jamais réaffiché.
3. Enregistrez. Le serveur est proposé à tous les comptes dès le message suivant.

- L'interrupteur d'un serveur le propose ou le retire, sans le supprimer.
- Un serveur déclaré dans `mcp.json` se change dans ce fichier ; **Relire mcp.json** prend les changements en compte.
- **Au départ**, sur les outils de l'application, dit lesquels sont allumés dans une nouvelle conversation.

Un compte ordinaire peut ajouter ses propres serveurs, mais seulement à une adresse qui n'est pas interne.

### Des outils pour d'autres applications

**Utilisateurs** › **Accès externes** permet à chaque compte d'utiliser ses outils depuis un éditeur de code ou un script, avec un jeton créé dans ses paramètres. Vous réglez :

- les **Outils permis** (fichiers, commandes, Git, navigateur…) : en retirer une famille agit tout de suite, même sur les jetons existants ;
- la **Durée d'un jeton** (90 jours par défaut) et le nombre de **Jetons par compte** (20 par défaut).

**Autorisation OAuth** permet à une application de demander l'accès à la personne, sans copier de jeton. **Applications** liste celles déjà connues ; en retirer une retire toutes ses autorisations.

Couper l'accès sur cette page arrête tout d'un coup.

### Piloter un ordinateur

1. Dans **Assistant** › **Machines pilotées**, **Installer l'agent** donne la commande à lancer sur la machine cible. À la fin, elle affiche un jeton.
2. Cliquez sur **Ajouter une machine**, puis saisissez un nom, le système, l'adresse et le jeton.
3. Choisissez qui peut s'en servir par le droit **Machines pilotées**, dans **Groupes et droits**.

> Qui a accès à une machine peut faire tout ce que permet sa session ouverte. Prenez une machine dédiée, sur un réseau de confiance, avec un compte qui a peu de droits.

### Mémoire des sites visités

Sur la même page, **Mémoire des écrans** liste les sites dont l'assistant a appris la structure. **Réapprendre** fait relire un site après une refonte ; **Oublier** l'efface.

### Secrets

**Système** › **Secrets** regroupe les clés données dans la console : moteurs, serveurs MCP, images. Une valeur se remplace, elle ne se relit jamais. Une clé qui n'est plus lisible est signalée : saisissez-la à nouveau.

Ils sont chiffrés avec une clé gardée sur le serveur, hors des sauvegardes. `sudo ./elpis vault setup` la crée, `./elpis vault status` la vérifie. **Copiez-la en lieu sûr, loin des sauvegardes** : sans elle, il faut ressaisir tous les secrets.

## Régler les sandboxes
<!-- help: admin-sandbox -->

Chaque compte travaille dans son propre conteneur, isolé des autres. Ces pages règlent ce qu'il peut consommer et atteindre.

### Ressources

Dans **Sandbox** › **Ressources** :

| Réglage | Par défaut | S'applique |
|---|---|---|
| **Mémoire** | 2 Go | Au prochain démarrage de la sandbox |
| **Processeur** | Un cœur entier | Au prochain démarrage |
| **Processus** | 512 | Au prochain démarrage |
| **Durée d'une commande** | 10 minutes | Dès la prochaine commande |

Ces limites valent **par sandbox** : multipliez la mémoire par le nombre de personnes actives en même temps avant de l'augmenter. Le disque est un droit : **Disque de la sandbox**, dans **Groupes et droits**.

**Alerte disque** prévient le modèle à 85 % et **Refus d'écriture** refuse les écritures à 97 %, sur le disque du compte ou de la machine. Les suppressions restent possibles.

### Choisir le réseau

[Créer un profil réseau limité à quelques adresses](../media/help/fr/admin-network.webm)

Un profil réseau dit ce qu'une sandbox peut atteindre. Chacun en choisit un dans ses paramètres ou avec `/sandbox`, sauf si vous en donnez un à son groupe ou à son compte dans **Groupes et droits**.

La page dessine le profil sélectionné : la sandbox, Elpis, qui contrôle chaque connexion sortante, et les destinations. Un interrupteur autorise ou refuse une destination. Un clic sur un élément ouvre ses réglages à côté du schéma.

| Destination | Ce qu'elle autorise |
|---|---|
| Un **groupe** | Les sites, adresses et réseaux IP qu'il contient. Les groupes sont communs à tous les profils |
| **Dépôts Git** | Les outils Git de l'assistant et de l'éditeur |
| **Autres destinations** | Tous les sites Internet, ainsi que le réseau local, la machine hôte ou les métadonnées du cloud si vous les activez |

1. Dans **Réseau**, cliquez sur **Nouveau**, à côté de **Profils**, et donnez au profil un nom et une description : les personnes les lisent au moment de choisir.
2. Cliquez sur **Nouveau**, à côté de **Destinations**, nommez le groupe et ajoutez ses adresses : un site par son nom exact (un sous-domaine s'ajoute à part), une adresse IP ou un réseau IP. Vous pouvez coller toute une liste. Le nouveau groupe est autorisé pour le profil sélectionné ; son interrupteur l'autorise pour un autre.
3. Cliquez sur **Elpis** pour limiter les ports, par exemple `443`, ou pour indiquer le serveur DNS à interroger pour les noms absents de vos groupes : ils doivent mener à une adresse de ces groupes.
4. Sous **Tester un accès**, toujours dans **Elpis**, saisissez une destination, par exemple `github.com:443`. La console dit si le profil l'autorise, avant l'enregistrement. En cas de refus, elle dit pourquoi et propose de l'autoriser.
5. Enregistrez. Le profil s'applique en 15 secondes au plus aux sandboxes en service, programmes déjà lancés compris, sans les redémarrer. Les connexions qu'il ne permet plus sont coupées.

- Un profil qui n'autorise ni groupe ni autre destination est sans réseau.
- Une modification d'un groupe vaut pour tous les profils qui l'utilisent. Les réglages du groupe les nomment.
- **Autres destinations** refuse le réseau local, la machine hôte et les métadonnées du cloud tant que vous ne les activez pas ; les deux derniers nécessitent le premier. Pour n'ouvrir qu'un service interne, placez son adresse dans un groupe et autorisez ce groupe.
- Dans un groupe, seule leur adresse exacte ouvre la machine hôte et les métadonnées du cloud : un site ou un réseau IP qui y mène ne les ouvre pas.
- Un compte dont le profil a été supprimé n'a ni réseau ni dépôts Git tant qu'il n'en reçoit pas un autre.
- Quel que soit le profil, les commandes n'ouvrent que des connexions TCP en IPv4 : `ping` et UDP ne marchent pas. Une sandbox a au plus 256 connexions ouvertes à la fois, et 6 000 connexions et noms par minute.
- Le profil de repli, celui des comptes qui n'en ont pas d'autre, est toujours sans réseau. Il ne peut pas être supprimé.

### Dépôts Git

Les outils Git de l'assistant et de l'éditeur passent par un relais sur le serveur, pas par le réseau de la sandbox. **Dépôts Git** a donc sa propre règle : **Tous** par défaut, **Sélection** pour lister des serveurs ou des organisations, ou **Comptes Git** pour ne garder que les dépôts couverts par les comptes Git de chacun. Son interrupteur les refuse tous. Les refus d'un profil ouvert s'appliquent aussi à ces outils ; un serveur choisi y échappe, sauf aux métadonnées du cloud. Un serveur Git installé sur la machine d'Elpis s'ajoute dans **Sélection**.

Une commande `git` tapée dans le terminal suit le réseau du profil.

Pour que rien ne sorte de la sandbox, désactivez toutes les destinations, **Dépôts Git** compris. Les serveurs MCP distants et les ordinateurs pilotés sont appelés par l'application, hors de la sandbox : ils suivent leurs propres réglages.

### Ce que le modèle en sait

Le niveau de réseau, les domaines et ports permis et les serveurs Git choisis sont donnés au modèle à chaque tour. Avec un fournisseur externe, ce texte part donc avec la conversation.

### Droits administrateur

**Droits administrateur**, dans **Ressources**, permet `sudo` dans la sandbox pour installer des paquets système, quel que soit le profil réseau. Refusés, le système de la sandbox est en lecture seule. Après un changement, la page propose de recréer les sandboxes déjà en marche.

### Tâches de fond

**Sandbox** › **Tâches de fond** limite les commandes qui continuent après la réponse : 3 par conversation, 5 par compte et 24 heures au plus par défaut. **Réveils par heure** évite qu'une conversation se relance sans fin.

### Sandboxes en service

**Sandbox** › **Conteneurs** les montre, avec leur processeur et leur mémoire. **Arrêter** interrompt ce qui tourne dans l'une d'elles ; la supprimer fait aussi perdre les paquets installés, jamais les fichiers. **Arrêter les inactives** arrête celles qui ne servent plus depuis la durée **Inactive après** (24 heures par défaut).

**Hôtes d'outils** ne sert que si vous répartissez les sandboxes sur plusieurs serveurs : vous voyez où se trouve chaque compte. **Déplacer** déplace aussi ses fichiers, **Affecter seulement** ne les déplace pas.

## Encadrer les sous-agents et les routines
<!-- help: admin-automation -->

Les sous-agents et les routines appellent le modèle sans que personne n'écrive de message. Limitez-les si votre moteur est partagé.

### Sous-agents

Dans **Assistant** › **Sous-agents** :

- **Lancements par tour** (12 par défaut) et **Tokens par tour** (0 = sans limite) bornent ce qu'un seul message peut déclencher.
- **Lecture seule** : un type choisi ne modifie aucun fichier.
- **Réflexion** et **Budget de réflexion** fixent la part de réflexion de chaque type : plus de qualité, mais plus lent.
- **Durée en fond** : au-delà, l'agent s'arrête et rend son rapport.
- **Session web du compte** : permise, un compte peut prêter sa session de navigateur à ses agents. Interdisez-la si vos équipes ont accès à des sites sensibles.

### Routines

Qui peut créer des routines est un droit : **Routines**, dans **Groupes et droits**. Dans **Assistant** › **Routines** :

- **Par compte** (5 par défaut) est le nombre d'exécutions simultanées d'un compte. Au-delà, une exécution attend au plus **Attente maximale** (15 minutes par défaut), puis elle est sautée.
- **Webhooks publics** : désactivés, aucune routine ne peut être lancée par un appel extérieur.
- **Outils refusés** retire des familles d'outils : une routine tourne sans personne pour la surveiller.
- **Routines des comptes** les montre toutes, avec leur dernière exécution, et permet d'en mettre une en pause.

## Identité et apparence
<!-- help: admin-identity -->

### Nom, logo et langue

Dans **Apparence** :

- **Identité** : le **Nom** et le **Logo** remplacent ceux de l'application et de l'assistant, pour tout le monde.
- **Accueil** : image ou pictogramme montré avant le premier message, et mascottes proposées.
- **Page de connexion** : titre, sous-titre, logo et couleurs, celles du skin par défaut tant que **Couleurs du skin** est activé. C'est la seule page visible sans compte : n'y écrivez rien d'interne.
- **Langue** : la **Langue par défaut** est celle de la page de connexion et des comptes qui n'en ont pas choisi. Chacun choisit la sienne dans ses paramètres.

### Skins

Dans **Apparence** › **Skins**, l'interrupteur d'un skin le propose aux comptes, et **Par défaut** choisit celui des comptes qui n'en ont pas choisi.

- **Choix des comptes** : **Imposé**, tout le monde reçoit le skin par défaut et ne garde que le mode clair ou sombre. Chacun retrouve celui qu'il avait choisi quand vous rendez le choix libre.
- **Skins personnels** : permis par défaut, chaque compte peut créer les siens, 10 au plus.
- **Olivia**, skin par défaut d'une nouvelle instance, affiche son propre nom, son propre logo et sa mascotte animée : ce logo remplace vos images dans le panneau latéral, les conversations, le nouveau chat et la page de connexion.
- **Créer un skin** part d'un skin existant, avec un aperçu en direct.
- **Importer** ajoute un paquet, désactivé tant que vous ne l'avez pas regardé.
- Si vous supprimez un skin, les comptes qui l'utilisent reviennent à celui par défaut.

## Activer HTTPS
<!-- help: admin-https -->

HTTPS chiffre ce qui circule entre les navigateurs et le serveur. Il est aussi nécessaire pour le micro, les notifications du navigateur et le service de connexion de votre organisation.

1. Sur le serveur, installez le frontal : `sudo deploy/caddy/install_caddy.sh`. Si votre organisation fournit un certificat, ajoutez `--cert` et `--key`, suivis des deux fichiers.
2. Dans **Système** › **HTTPS**, vérifiez que Caddy est détecté sur ce serveur.
3. Activez le HTTPS et confirmez. L'application redémarre et vous conduit à la nouvelle adresse.
4. Donnez la nouvelle adresse à l'équipe : l'ancienne ne répond plus.

- Sans certificat de votre organisation, le serveur crée sa propre autorité. Les navigateurs avertissent tant qu'elle n'est pas installée sur les postes ; le serveur la propose à l'adresse `http://<serveur>/ca.crt`.
- La console vérifie que le frontal répond avant de couper l'accès direct : ce bouton ne peut pas vous enfermer dehors.
- **Désactiver le HTTPS** fait l'inverse. Tout le monde doit se reconnecter.
- Sans HTTPS, **Écoute** choisit entre ce serveur seul et tout le réseau local, **en clair**.

## Sauvegarder et restaurer
<!-- help: admin-backup -->

Tout est dans **Données** › **Sauvegardes**.

### Ce que contient une sauvegarde

| Contenu | Ce qu'il comprend |
|---|---|
| **Complète** | Base de données, mémoire, sandboxes, images générées, skins, skills, journal de sécurité |
| **Base de données** | Comptes, conversations, paramètres des comptes, mémoire, secrets chiffrés |
| **Sandboxes** | Les fichiers de chaque compte |

**Non compris, à copier à part** : `config.json`, `.env`, `mcp.json` et la clé du coffre des secrets. L'historique des fichiers de l'éditeur n'y est pas non plus.

Une archive contient tout ce que chacun a écrit : gardez-la avec autant de soin que le serveur lui-même.

### Sauvegarder maintenant

Sous **Maintenant**, choisissez le contenu, puis cliquez sur **Sauvegarder**. La fenêtre montre l'avancement ; vous pouvez annuler. Sur le serveur, `./elpis backup` fait la même chose et écrit dans `backups/`.

### Programmer une sauvegarde distante

1. Activez **Sauvegarde distante** et saisissez l'**Adresse** de la destination : `sftp://compte@serveur/dossier`, ou le chemin d'un dossier réseau déjà monté, par exemple `/mnt/nas/elpis`. Le dossier doit exister.
2. En SFTP, téléversez la **Clé privée SSH**.
3. Choisissez la **Fréquence** et enregistrez.
4. **Envoyer maintenant** envoie une première archive.

La page **Accueil** prévient quand un envoi échoue ou quand la dernière sauvegarde est trop ancienne.

### Restaurer

> Une restauration remplace les données existantes, sans retour possible. Faites d'abord une sauvegarde de l'état actuel.

1. Sous **Restaurer**, choisissez le contenu, puis cliquez sur **Choisir une archive**.
2. Tapez `RESTAURER` pour confirmer.
3. Si la base de données est remplacée, tout le monde est déconnecté, vous compris.
4. **Refaites ce qui a été fait depuis la sauvegarde** : comptes désactivés, jetons révoqués et mots de passe changés reviennent à leur ancien état.

Une archive trop grosse pour le navigateur (plus de 500 Mo par défaut) est refusée : augmentez `APP_MAX_RESTORE_MB` dans `.env` sur le serveur, puis redémarrez.

Essayez une restauration une fois, sur une autre machine, avant d'en avoir besoin : c'est la seule preuve que vos sauvegardes fonctionnent.

### Changer de base de données

L'application utilise un fichier SQLite local, qui convient jusqu'à une vingtaine de personnes à la fois. Pour passer à PostgreSQL, dans **Données** › **Base de données** :

1. Créez une base **vide** sur le serveur PostgreSQL.
2. Sous **Passer à PostgreSQL**, saisissez son adresse et son mot de passe. Elle est essayée dès qu'elle est saisie.
3. **Simuler** compte ce qui serait copié, sans rien écrire.
4. **Migrer et basculer** suspend les écritures, copie, vérifie, puis redémarre sur la nouvelle base.

**Revenir à SQLite** fait l'inverse. Si le serveur PostgreSQL ne répond plus, lancez `./elpis db use sqlite` sur le serveur, puis redémarrez : l'application repart sur le fichier local, sans ce qui a été écrit depuis la bascule.

## Surveiller l'application
<!-- help: admin-monitoring -->

### Chaque jour : l'accueil

**Accueil** suffit dans la plupart des cas. La page dit si tout fonctionne, liste ce qui vous attend avec le bouton qui le règle, et donne l'état de chaque service. **Tout tester** les vérifie tous à nouveau.

### Métriques

**Activité** › **Métriques** montre des graphiques sur un jour, 7 jours, 30 jours ou les dates de votre choix, jusqu'à un an ; **Direct** suit les dix dernières minutes. Les filtres par utilisateur, origine, modèle et outil s'ajoutent et s'appliquent à toutes les vues, sauf **Serveur**.

| Vue | Contenu |
|---|---|
| **Vue d'ensemble** | Six chiffres principaux et leur évolution depuis la période précédente ; celui que vous choisissez remplit le grand graphique |
| **Utilisation** | Tokens, comptes, affluence, messages, routines |
| **Modèles** | Réponses, vitesse et durée de chaque modèle, cache, échecs |
| **Outils** | Appels, outils les plus lents, échecs, fichiers écrits |
| **Serveur** | Processeur, mémoire, disque, dossiers, sandboxes, base de données |
| **Explorer** | N'importe quelle mesure, répartie comme vous voulez |

- **Zoomer** : cliquez sur un jour pour l'ouvrir, ou glissez sur plusieurs jours.
- **Suivre un chiffre** : cliquez sur une heure pour lister ses exécutions ou ses appels d'outils, sur une barre pour filtrer sur son nom, sur un point pour ouvrir son exécution.
- **Agrandir** ouvre un graphique avec son tableau et son fichier CSV.

En haut à droite, un bouton exporte toute la vue en CSV, un autre donne l'adresse et le jeton de la collecte Prometheus.

| Vous vous demandez… | Regardez |
|---|---|
| Le moteur est-il trop lent ? | **Modèles** : **Vitesse** et **Durée des réponses** |
| Qui utilise le plus le moteur ? | **Utilisation** : **Comptes** |
| Faut-il plus de capacité ? | **Serveur** : **Mémoire** et **Disque** face à leur capacité |

### Exécutions : comprendre une réponse

**Activité** › **Exécutions** liste chaque tour de conversation, routine, sous-agent et image, avec sa durée, ses tokens et son état. Cliquez sur une ligne pour voir son déroulé : chaque appel au modèle et chaque outil. Le contenu des messages n'est pas dans la liste.

**Activité** › **Appels d'outils** donne, pour chaque outil, ses appels, ses échecs et leurs causes. Un outil qui échoue souvent signale en général un service arrêté ou un profil réseau trop strict.

### Journal technique

**Activité** › **Journal technique** montre les dernières lignes, puis le direct. Filtrez par niveau, service ou texte. Sur le serveur, `./elpis logs main -f` donne la même chose.

## Le journal de sécurité
<!-- help: admin-security-log -->

Il note qui a fait quoi : connexions, comptes, droits, réglages, sauvegardes, exports, commandes, destinations demandées par les sandboxes. Chaque ligne est signée : une modification ou une suppression se voit. Seuls les administrateurs peuvent le lire, et chaque recherche est elle-même enregistrée.

[Filtrer le journal de sécurité et ouvrir une ligne](../media/help/fr/admin-log.webm)

### Chercher

1. Ouvrez **Activité** › **Journal de sécurité**.
2. Choisissez la période, puis une catégorie, un compte, une adresse IP ou un résultat.
3. Cliquez sur une ligne pour voir son détail. **Ce compte**, **Cette IP** et **Cette action** cherchent les lignes semblables.

### Exporter et vérifier

- **Exporter** : CSV pour un tableur, JSONL pour une enquête. Le JSONL garde les signatures. 366 jours au plus.
- **Vérifier l'intégrité** contrôle les signatures et cherche les lignes manquantes sur la période. Une anomalie n'est pas toujours une attaque : un serveur arrêté brutalement laisse aussi une trace. Gardez l'export et comparez-le à votre copie centrale.

### Le conserver

Dans **Données** › **Journal de sécurité** :

- **Conservation** : 365 jours par défaut, entre 180 et 1 095.
- **Geler**, à côté de la prochaine purge : pendant une enquête, plus rien n'est supprimé. Le motif est obligatoire et enregistré.
- **Envoi vers syslog** : copiez le journal vers un serveur central, hors de portée de qui contrôlerait celui-ci. L'envoi se met en place sur le serveur ; la page montre son état, et **Événement de test** vérifie la chaîne de bout en bout.

Si la page le demande, lancez `sudo ./elpis audit setup` sur le serveur.

## Entretenir et mettre à jour
<!-- help: admin-upkeep -->

### Nettoyage automatique

Chaque jour, le serveur supprime les anciennes données et compacte la base. Dans **Données** › **Conservation**, choisissez la durée de chaque type de données : compteurs et appels d'outils 90 jours, consommation, messages indexés pour la recherche et exécutions de routines 180 jours. 0 = sans limite. **Heure de la purge** : 6 h par défaut.

Les conversations ne sont pas supprimées : au-delà de **Conversations récentes** (100 par compte par défaut), les plus anciennes sont archivées.

### Où sont les fichiers

**Données** › **Dossiers** donne l'emplacement et la taille de tout ce que l'application utilise sur le serveur : base de données, fichiers des comptes, mémoire, skills, sauvegardes, journaux, configuration. Les pages concernées le rappellent en bas, et la recherche trouve un dossier par son nom. **Copier la liste** met le tout dans le presse-papiers.

### Retrouver un changement

- **Système** › **Réglages modifiés** liste ce qui n'est pas à sa valeur par défaut, avec la clé à utiliser dans `config.json`. **Télécharger config.json** donne le fichier, sans les secrets.
- **Système** › **Historique** dit qui a changé quoi et quand, avant et après. **Rétablir** remet une ancienne valeur dans la page : elle est écrite quand vous enregistrez.

### Mettre à jour

Sur le serveur, dans le dossier de l'application :

```bash
./elpis upgrade
```

La commande fait une sauvegarde complète, récupère la nouvelle version, reconstruit, redémarre, puis vérifie tout. Choisissez un moment calme et lisez d'abord `CHANGELOG.md`. Une mise à jour ne s'annule pas depuis la console : le retour arrière est décrit dans `docs/operations/rollback.md`. **Système** › **Version** donne la version installée.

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

Commencez par **Accueil**, puis `./elpis doctor`. Demandez à la personne l'heure et le texte de **Copier le détail** : vous retrouverez la réponse dans **Activité** › **Exécutions**.

### Plus personne ne peut se connecter

- **La page ne s'ouvre pas** : `./elpis status` sur le serveur, puis `./elpis logs main`.
- **Le service de connexion de votre organisation est en panne** : connectez-vous avec un administrateur local, ou lancez `./elpis auth off`.
- **Tous les administrateurs sont désactivés** : `./elpis auth reactivate <compte>`.

### Une seule personne ne peut pas se connecter

- Vérifiez dans **Comptes** que le compte n'est pas désactivé, puis donnez un nouveau mot de passe.
- Avec le compte de votre organisation, le message affiche une **Référence**. Cherchez-la dans le journal de sécurité : la ligne donne la cause, le plus souvent un groupe manquant.
- « Trop de tentatives » : attendez un moment.

### Les réponses n'arrivent pas

- **Modèles** › **Moteurs**, puis **Tester**. Injoignable : vérifiez la machine du moteur, son adresse et son port.
- Le moteur répond mais une personne ne voit aucun modèle : regardez le droit **Moteurs**, pour ses groupes et dans ses exceptions.
- Tout est lent aux heures chargées : voyez les exécutions en cours dans **Exécutions**, puis réglez **Requêtes par compte**.
- Le modèle n'utilise jamais ses outils : ouvrez la ligne du moteur et lisez ce qu'il dit des outils.

### Les commandes échouent dans la sandbox

- **Un téléchargement est refusé** : le profil réseau du compte. **Tester un accès**, dans **Sandbox** › **Réseau**, dit ce qui le refuse et propose de l'autoriser. Sauf si le profil est sans réseau, le journal de sécurité donne la destination demandée.
- **`sudo` est refusé** : normal quand les **Droits administrateur** sont refusés dans **Ressources**.
- **Aucune sandbox ne démarre** : vérifiez dans **Ressources** que l'image Docker est là, puis `./elpis doctor`.
- **Les écritures sont refusées** : place épuisée ou disque plein. Donnez plus de **Disque de la sandbox** ou libérez de la place.

### Des clés sont à ressaisir

La clé du coffre des secrets a changé ou manque. `./elpis vault status` le dit. Remettez la clé d'origine si vous l'avez : tous les secrets redeviennent lisibles. Sinon, saisissez-les à nouveau.

### Une intrusion est suspectée

1. Désactivez le compte concerné, ou utilisez **Déconnecter tout le monde** en cas de doute.
2. Dans **Données** › **Journal de sécurité**, cliquez sur **Geler**, pour que rien ne soit supprimé.
3. Exportez le journal de sécurité en JSONL et utilisez **Vérifier l'intégrité**.
4. Remplacez les clés des moteurs et les mots de passe concernés.

### Pour aller plus loin

La documentation technique, en anglais, est dans le dossier `docs/` de l'application : configuration, exploitation, fournisseurs de connexion, événements du journal de sécurité.
