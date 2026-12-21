# Compiler un centre de support de 30 à 3 000 routes

**[Comparaison avant/après de la génération incrémentale](comparaison.md)**

Cette page conserve les chiffres du premier benchmark. Les nouvelles commandes avec `--compare` refont la mesure de référence à partir de Git et comparent les fichiers produits.

Le 21 décembre 2026, sur RWF `419d449cb78e380c81edf692bf4132280b99bd2e`, modifier un titre à 300 routes prend **6,38 s** jusqu’à la réponse rejouée en test. Sur ces trois essais, la génération prend 4,54 s en médiane et la recompilation incrémentale 1,26 s. Les deux étapes méritent des mesures distinctes.

**Aucune latence HTTP servie validée sur cette machine.** Les durées de réponse ci-dessous concernent le mode de test du dépôt, sans écoute réseau. Le compilateur de test ne fournit aucun verdict de preuve. Ne pas utiliser ces chiffres comme latence de `rwf dev`.

## Ce que fait une route

`GET /board1` lit les tickets d’une équipe avec une jointure, un paramètre entier, un tri et une limite. Le gestionnaire asynchrone applique `policy::draft` aux titres et compose des cartes dans une vue HTML. Le test vérifie le statut 200, le numéro de version du titre, « Ticket 1 » et « Support » issus de PostgreSQL, y compris après chaque correction.

[Le générateur de cas](fixture.py) produit N opérations OpenAPI, N fichiers de routes avec leurs propres types de réponse et N appels anonymes à `sql!`. Le SQL est identique et paramétré par tableau. Le générateur RWF associe une identité distincte à chaque fichier. Le script compte les N liaisons de cardinalité `Many` dans `generated.rt`. Une migration crée deux tables, une clé étrangère, une contrainte et un index. Le jeu de données contient une seule équipe et un ticket par tableau, avec 300 tickets pour la série commune 30/300.

Le composant `Card`, le layout du starter et les trois spécifications et preuves de Journal sont partagés. Seule la règle `draft` est appelée. Ce scénario mesure la croissance du nombre de routes, avec un schéma et des preuves de taille fixe. Il ne couvre ni des milliers de requêtes différentes ni des formulaires ou des règles métier de complexité croissante.

## Limite à 3 000 routes

Le conteneur dédié à ce palier a compilé le générateur en 26,955 s et produit **3 000 routes et 3 000 requêtes SQL** en 72,287 s après 65,908 s de préparation hôte. Le fichier `generated.rt` atteint 5 129 621 octets, contre 511 814 à 300 routes et 52 187 à 30. La compilation de l’application a été interrompue après **136,755 s**. Le processus est sorti avec le signal 9, le pic a atteint exactement 2 936 012 800 octets et le groupe de contrôle a enregistré un `oom_kill`. La limite mémoire a donc été atteinte avant la limite de temps. La taille minimale suffisante reste inconnue.

La faute SQL a été détectée en 2,818 s lors d’une exécution distincte du générateur après cet arrêt. Aucun temps à chaud, de typage ou de réponse à 3 000 routes n’a pu être obtenu. La commande à cette taille renvoie un code non nul en cas d’échec et conserve les observations déjà écrites. Pour préserver les autres compilations actives, le plafond local n’a pas été relevé.

## Reproduire

Depuis la racine du dépôt, avec Bash, Python 3, jq, OpenSSL, tar, curl et Docker. Les deux images locales sont requises (`--pull=never`). Le nom local de l’image Rattle est configurable par `RATTLE_IMAGE`. Le candidat local n’a pas de digest de registre. Pour reproduire ailleurs, l’image [référencée en CI](../../.github/workflows/checks.yml) est une alternative à vérifier avec le manifeste et la révision indiqués plus bas. Le téléchargement initial de Coil par [stage.sh](../../tools/stage.sh) est contrôlé par SHA-256. Le contrat est écrit en JSON, sous-ensemble de YAML, puis lu par jq via un adaptateur local temporaire.

```sh
# Amorçage isolé des preuves puis du générateur
bash benchmarks/compilation/bootstrap.sh

# Sur un hôte dédié disposant de cette mémoire, vérification avant écoute locale
python3 -B benchmarks/compilation/run.py --memory-mib 12288 30 300 3000

# Mesures de laboratoire sans serveur
python3 -B benchmarks/compilation/run.py --offline --compare 30 300 > mesures-rwf.jsonl
python3 -B benchmarks/compilation/run.py --offline --compare --generation-only --rounds 1 3000 > mesures-rwf-3000.jsonl
python3 -B benchmarks/compilation/summary.py mesures-rwf*.jsonl

# Relire les données livrées
python3 -B benchmarks/compilation/summary.py
```

Le mode par défaut utilise les paquets produits par le dépôt avec `proved = True`, les preuves de l’hôte et la bibliothèque de règles. [measure.py](measure.py) construit le générateur et l’application avec Bazel. [verified.py](verified.py) ne remplace le serveur qu’après succès, sur le même port, puis interroge la route et valide le contenu. Aucun repli automatique en cas d’échec. La mesure `to_http_s` commencerait après écriture de la source préparée et inclurait génération, vérification, copie, arrêt, démarrage et réponse complète. Le profil Bazel agrège les événements nommés Rattle disponibles en microsecondes. Leur absence ne signifie pas un coût nul. La collecte du profil complet et le chemin serveur restent à valider. Les journaux du premier benchmark précèdent l’ajout de la limite mémoire à l’en-tête JSON.

Le mode explicite `--offline` suit [tests/compile.sh](../../tests/compile.sh) et [tests/native_host.sh](../../tests/native_host.sh). Le conteneur ne dispose que de la boucle locale partagée avec PostgreSQL. Un processus Rattle incrémental par taille reçoit les sources régénérées. Chaque réponse est produite par une nouvelle invocation de `app --request` sur son entrée standard. Le script ne lance jamais de serveur avec ce binaire. Les fichiers de travail et les données PostgreSQL sont éphémères.

## Protocole et caches

- Machine partagée Apple M4, 10 cœurs, 24 Gio, macOS 27.0, Docker OrbStack avec 10 processeurs et 11,73 Gio. Les deux images Linux amd64 tournent sur arm64. Plusieurs autres compilations étaient actives. Charge moyenne à une minute observée entre 21 et 41 pendant la préparation et les séries 30/300. Les durées murales incluent la contention.
- Rattle `3237c1496bb7566637d2bacf51c67d8c984d4e56`, image locale `rattle-candidate:0.1` d’ID `sha256:f72ad3b217daf881a7ed15143ea36760d0bbe0e54646cb866b33586ea3d11435`, Bazel 9.3.1. Contrôle du manifeste des trois binaires avant exécution. PostgreSQL `postgres:17-alpine` de digest `sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325`. Hôte Python 3.14.7 et jq 1.7.1.
- Un cœur et 2 800 Mio sans swap pour Rattle, un job Bazel, un thread du compilateur hors ligne, un worker HTTP en mode vérifié. PostgreSQL limité à 0,5 cœur et 384 Mio, données sur tmpfs de 128 Mio. Aucun port publié. Une requête à la fois. Plafond de 180 s par génération ou réponse du compilateur de test, 1 200 s par appel Bazel du lanceur Python, 3 600 s par conteneur de mesure.
- Préparation hôte mesurée une fois par taille, après création de la fixture. `stage_host_s` incluait lors du premier benchmark un processus jq par fichier, la copie du runtime et l’extraction de Coil depuis le cache privé. Générateur de test construit en 18,285 s pour 30 et 300 ensemble. Ces deux coûts sont hors des durées par itération. La préparation hôte des 3 000 routes a commencé pendant les dernières itérations à 300. Les deux compilateurs de test ont tourné successivement.
- Froid signifie premier passage pour cette taille avec un nouveau processus de compilation. PostgreSQL est démarré, le générateur déjà compilé et les caches disque non purgés. Les tailles passent en ordre croissant. Le processus du générateur est relancé à chaque itération. Les mêmes chemins et le processus de compilation restent chauds pour les paires successives sans changement puis avec édition.
- `unchanged` relance explicitement la chaîne sur un contenu identique. Un observateur inactif ne fait pas ce travail. `edit` change seulement le titre de la première route dans `source.json`. Le chronomètre monotone part après l’écriture. Il exclut surveillance, préparation hôte, empaquetage des fichiers statiques et démarrage des conteneurs. La colonne totale mesure directement la durée jusqu’au contenu contrôlé, avec les vérifications intermédiaires. Les médianes de colonnes ne s’additionnent pas.
- L’erreur de type est injectée dans le fichier de route généré (entier affecté à un booléen). On chronomètre jusqu’à la première ligne d’erreur Rattle, puis la recompilation après restauration. L’erreur SQL vise une colonne inexistante de la première route dans la source préparée. Son délai va du lancement du générateur au diagnostic localisé. Ces deux mesures partent d’étapes différentes.

## Résultats

[Mesures 30 et 300](results.jsonl) et [mesures 3 000](results-3000.jsonl). Secondes, médiane [minimum – maximum] sur trois passages à chaud. Un seul passage à froid. Les temps de compilation hors ligne incluent le typage, la génération de code et l’édition de liens. Le compilateur ne donne pas de durée séparée pour chacun.

| Routes | État | Génération | Compilation | Rejeu | Total jusqu’au rejeu |
|---:|---|---:|---:|---:|---:|
| 30 | Froid | 1,633 | 15,520 | 0,894 | 18,053 |
| 30 | Identique | 1,031 [0,664–1,143] | 0,023 [0,017–0,026] | 0,372 | 1,504 [0,936–1,540] |
| 30 | Titre modifié | 0,840 [0,777–1,046] | 0,408 [0,388–0,740] | 0,544 | 1,999 [1,641–2,125] |
| 300 | Froid | 8,324 | 26,218 | 1,997 | 36,561 |
| 300 | Identique | 4,969 [2,960–5,013] | 0,051 [0,033–0,103] | 0,677 | 5,686 [3,405–6,591] |
| 300 | Titre modifié | 4,545 [3,293–5,478] | 1,256 [1,074–1,964] | 0,540 | 6,379 [4,894–7,997] |

| Routes | Préparation hôte | Premier diagnostic SQL (1 essai) | Premier diagnostic de type | Correction compilée |
|---:|---:|---:|---:|---:|
| 30 | 1,461 | 0,840 | 0,448 [0,182–0,453] | 0,444 [0,383–0,720] |
| 300 | 6,534 | 0,605 | 0,711 [0,675–1,450] | 1,071 [1,054–2,446] |

Le maximum mémoire observé depuis le démarrage du conteneur de compilation, hors PostgreSQL, passe de 1,02 à 1,28 Gio. Les données de 30 et 300 précèdent l’ajout au script du détail des événements mémoire et du contrôle du libellé exact de l’erreur. Les six diagnostics enregistrés correspondent à `expected bool, found i32`. Les 20 réponses attendues ont été contrôlées. La dispersion et le faible nombre d’essais ne permettent pas de conclure qu’une édition serait plus rapide qu’un passage identique.

### Preuves

[Journal de l’amorçage](bootstrap.log.txt). Un essai préliminaire sans réseau a échoué à la résolution de `rules_rust` avec un cache Bazel vide. [bootstrap.sh](bootstrap.sh) a ensuite résolu ces dépendances et lancé la cible des preuves de Journal avec un plafond de 900 s. La dernière observation de `//bazel:checked_logic` indique 486 s sur cette étape. L’interruption et l’arrêt ont porté le temps mural à 920,634 s, sans événement OOM. Cette mesure est censurée. Elle ne donne ni le temps de preuve des règles, ni celui du générateur ou de l’application. Le script s’est arrêté avant le générateur. Aucune garantie du lanceur RWF n’a été modifiée.

Les estimations de Rattle (`bazel/proofs.bzl`, même révision) atteignent 7 900 Mo pour un théorème de grande bibliothèque et 5 000 Mo pour un verdict. Elles dépassent le plafond choisi ici. Ce sont des estimations, sans mesure de pic pour ces étapes sur cette application. Pour le parcours complet, privilégier Linux x86-64 dédié, avec de la marge pour la VM, Bazel et PostgreSQL. L’exemple avec `--memory-mib 12288` est une configuration à tester. Le défaut reste 2 800 Mio. Avec un cache Bazel vide et une seule action à la fois, le plafond de temps peut aussi être atteint.

## Priorités proposées lors du premier benchmark

1. **Mesurer la préparation avec une lecture groupée des fichiers.** La version d’origine de [stage.sh](../../tools/stage.sh) démarrait jq pour chaque fichier Rattle. Comparer les temps à entrées égales et exiger le même dictionnaire de sources, y compris les renommages, suppressions et chemins particuliers. La durée globale de préparation inclut d’autres opérations.
2. **Profiler la génération avant de modifier le compilateur.** À 300 routes, le passage identique coûte 4,97 s de génération contre 51 ms dans le compilateur chaud. Distinguer les allers-retours SQL de [sqlgen.rt](../../compiler/sqlgen.rt), la recherche de collisions deux à deux dans [routes.rt](../../compiler/routes.rt) et la recherche linéaire par fichier dans [main.rt](../../compiler/main.rt). Tester des index par nom et chemin, avec les mêmes diagnostics de collision. Toute réutilisation SQL doit préserver validation du schéma, origine, nullabilité et cardinalité.
3. **Isoler les coûts de preuve** sur une machine adaptée. Comparer une exécution vierge et les reconstructions de la même session, en gardant les mêmes labels Bazel. Conserver les preuves, le verdict et le contrôle de réponse. Avant toute conclusion sur l’expérience réelle, mesurer aussi la boucle complète de `rwf dev`, y compris la détection de changement.
