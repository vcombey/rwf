# Génération incrémentale dans RWF

Sur le scénario à 300 routes et une requête paramétrée commune, **changer un titre prend 0,287 s de génération en médiane contre 1,559 s avant**. Le nouveau générateur sans cache entre deux exécutions prend 0,229 s. Le gain mesuré vient surtout des optimisations communes aux deux modes. Pour ces vues courtes, les mesures ne montrent aucun gain supplémentaire du cache sur l’édition à 300 routes.

Les **4,54 s** du [premier essai](README.md) chronométraient le générateur entier après la modification d’un seul titre. Cette durée inclut la vérification du SQL de toutes les routes. La charge du Mac a varié depuis. Les écarts ci-dessous utilisent une nouvelle mesure de référence dans le même environnement que chaque variante.

## Résultats du 21 décembre 2026

Secondes murales. « Avant » correspond à `419d449`. Les deux autres colonnes utilisent les changements de ce worktree, avec ou sans instantané entre passages. Chaque ligne donne la médiane de N passages. Le premier passage par taille démarre sans instantané, avec PostgreSQL déjà prêt. Les caches disque restent intacts.

| Routes | Textes SQL | Cas | N | Avant | Nouveau sans cache | Nouveau incrémental |
|---:|---:|---|---:|---:|---:|---:|
| 30 | 1 | Froid | 1 | 1,234 | 0,894 | 0,586 |
| 30 | 1 | Identique | 3 | 0,377 | 0,204 | 0,206 |
| 30 | 1 | Titre modifié | 3 | 0,304 | 0,205 | 0,216 |
| 300 | 1 | Froid | 1 | 1,224 | 0,270 | 0,329 |
| 300 | 1 | Identique | 3 | 2,721 | 0,507 | 0,449 |
| 300 | 1 | Titre modifié | 3 | 1,559 | 0,229 | 0,287 |
| 3 000 | 1 | Froid | 1 | 22,455 | 1,608 | 2,112 |
| 3 000 | 1 | Identique | 1 | 38,358 | 2,080 | 1,910 |
| 3 000 | 1 | Titre modifié | 1 | 36,865 | 4,770 | 3,123 |
| 300 | 300 | Froid | 1 | 2,223 | 2,273 | 3,871 |
| 300 | 300 | Identique | 5 | 2,147 | 2,213 | 2,360 |
| 300 | 300 | Titre modifié | 5 | 2,221 | 2,311 | 2,169 |

Données individuelles pour [30 et 300 routes](results-final.jsonl), [3 000 routes](results-final-3000.jsonl) et [300 requêtes différentes](results-final-distinct.jsonl). Les 28 comparaisons donnent les mêmes fichiers octet par octet pour les trois variantes. Chacune des quatre configurations rejette une base injoignable avec un cache chaud et détecte la colonne inexistante.

Les trois éditions à 30 routes vont de 0,257 à 0,304 s avant et de 0,194 à 0,221 s après. À 300 routes avec SQL partagé, elles vont de 1,401 à 4,732 s avant, de 0,222 à 0,697 s en génération complète optimisée et de 0,266 à 0,961 s en incrémental. Une édition réutilise 301 expansions sur 302 et un passage identique les 302. Les 300 liaisons SQL restent présentes.

À 3 000 routes, une édition réutilise 3 001 expansions sur 3 002. Un seul essai ne permet pas de quantifier précisément le gain. Le diagnostic SQL arrive en 0,510 s.

**Avec 300 requêtes différentes, aucun gain établi.** La variante `--distinct` ajoute une condition `AND t.id >= i` avec une constante propre à chaque route. Les cinq éditions vont de 1,275 à 2,289 s avant, de 1,923 à 7,847 s en génération complète optimisée et de 1,157 à 3,111 s en incrémental. La médiane sans changement augmente de 2,147 à 2,360 s. Les 300 textes restent vérifiés à chaque fois. Le diagnostic SQL arrive en 1,021 s.

La préparation hôte passe de 0,560 à 0,156 s à 30 routes, de 1,890 à 0,312 s à 300 et de 19,577 à 1,585 s à 3 000 (une mesure par taille, SQL commun). Elle est chronométrée séparément.

### Du générateur à la réponse en test

Avec le nouveau générateur incrémental, le scénario commun produit 20 réponses contrôlées sur entrée standard, dont six après correction d’une erreur de type. Les colonnes de durée totale incluent le rejeu. Les médianes de différentes étapes ne s’additionnent pas.

| Routes | Froid jusqu’au rejeu | Identique jusqu’au rejeu | Édition jusqu’au rejeu | Compilation Rattle après édition | Premier diagnostic de type | Premier diagnostic SQL |
|---:|---:|---:|---:|---:|---:|---:|
| 30 | 7,874 | 0,386 | 0,494 | 0,144 | 0,111 | 0,173 |
| 300 | 10,380 | 0,629 | 1,265 | 0,810 | 0,590 | 0,253 |

Le diagnostic de type part de la modification du module déjà généré. Celui de SQL part de l’appel au générateur sur une source invalide. Un seul diagnostic SQL par taille. La comparaison appariée porte sur la génération. Seule la nouvelle variante incrémentale a été recompilée et rejouée dans cette série. À 3 000 routes, la [limite mémoire atteinte sur le premier essai](README.md#limite-à-3-000-routes) motive la mesure de génération seule.

### Contrôles effectués

- [Tests des vues](../../tests/views.sh) réussis avec changement de signature d’un composant, modification de l’identifiant d’opération, instantané invalide et comparaison avec une génération complète. [Suite OpenAPI](../../tests/openapi.sh) réussie, dont les contrats GitHub et Stripe.
- [Tests du lanceur](../../tests/cli.sh) réussis avec un double de Bazel. Le test couvre aussi 129 fichiers avec un nom contenant un saut de ligne, un renommage et une suppression. Un échec du verdict ne publie pas l’instantané, un fichier corrompu ou un générateur différent impose une passe complète. Ce test contrôle l’ordre des opérations. Le verdict réel reste à vérifier.
- Sur une base PostgreSQL 17 jetable et trois routes, changer la nullabilité de `tickets.title` sans toucher aux sources a produit `Option<String>` et un résultat identique au mode complet. Supprimer la colonne a déclenché une erreur localisée en `routes/board1/get.rt:8:16`. La restaurer avec `NOT NULL` a redonné les octets initiaux.

## Ce qui est réutilisé

- [La préparation](../../tools/stage.sh) lit jusqu’à 64 fichiers par appel à jq. Les noms et les contenus passent en données. Les fichiers sont redécouverts à chaque passage, suppressions comprises.
- [La découverte des routes](../../compiler/routes.rt) utilise des index pour les collisions de noms, de chemins et de types de réponse. Le générateur indexe aussi les modules par fichier et les chemins avec plusieurs méthodes.
- [Le générateur SQL](../../compiler/sqlgen.rt) interroge PostgreSQL pour chaque texte préparé distinct à chaque génération. Pour deux appels identiques il partage description, signature, cardinalité, nullabilité et origines. Chaque appel garde ses paramètres, son identifiant, sa projection et ses vérifications de types. Aucune conclusion SQL n’est réutilisée entre deux exécutions.
- [Le cache de développement](../../compiler/incremental.rt) compare les chemins et toutes les signatures, y compris les fonctions privées, les arguments dans l’ordre et le type de retour. Si cet ensemble change, toutes les expansions sont recalculées. Sinon, il compare pour chaque fichier le texte complet après transformation SQL. Il réutilise seulement les expansions inchangées. Le code de routage demande en plus un contrat identique et indépendant du schéma PostgreSQL. Un contrat résolu depuis la base est toujours réévalué.
- [Le lanceur](../../tools/build.sh) utilise un répertoire privé par session `rwf dev`. Il contrôle les empreintes SHA-256 du générateur vérifié et des données précédentes. Une empreinte différente force un démarrage à froid. La publication du cache intervient après le verdict de l’application. Un échec conserve la version précédente. Une sortie de cache de plus de 32 Mio n’est pas publiée. Les commandes ordinaires de génération, de contrôle et de construction ne chargent pas ce cache.

Le générateur reparcourt les déclarations, analyse les appels SQL et écrit un paquet frais. Il ne maintient aucun processus PostgreSQL persistant et ne déduit pas la validité du schéma de la date des migrations.

L’instantané privé contient des chaînes UTF-8 préfixées par leur longueur en octets, dans l’ordre déterministe des modules. Ce format évite d’échapper tous les fichiers Rattle dans du JSON puis de les analyser une deuxième fois. La lecture vérifie les bornes, y compris les limites de caractères UTF-8. La version d’essai en JSON et ses [résultats intermédiaires](essai-json.md) sont documentés séparément.

## Méthode de comparaison

`--compare` extrait uniquement les répertoires nécessaires de la révision Git locale `419d449cb78e380c81edf692bf4132280b99bd2e` dans le dossier temporaire. Les scripts préparent les mêmes sources, comparent les dictionnaires obtenus puis construisent l’ancien et le nouveau générateur. L’ordre alterne entre les paires d’itérations. Chaque entrée est traitée par trois variantes dans le même environnement.

1. `baseline_s` mesure la génération de référence.
2. `full_s` mesure le générateur modifié sans réutilisation entre éditions, avec les nouveaux index et la déduplication SQL.
3. `generation_s` mesure le générateur modifié avec `--incremental`, lecture et écriture de son instantané comprises. Le benchmark passe directement l’instantané d’un appel au suivant. Les copies entre répertoires et les empreintes du lanceur sont hors chronomètre.

À chaque itération, le script compare octet par octet les modules, `main.rt`, `generated.rt`, le contrat public et la correspondance des chemins. Le cas modifié change le titre de la première route. `reused` compte les modules dont l’expansion de vue a été réutilisée. `distinct_sql` compte les textes préparés que PostgreSQL a dû vérifier.

Les trois variantes utilisent le même PostgreSQL privé et une seule compilation active pendant la comparaison finale. Les [conditions d’exécution](README.md#protocole-et-caches) et les limites matérielles du premier benchmark s’appliquent. Mac partagé, charge variable, Linux amd64 sur arm64, un cœur et 2 800 Mio pour le compilateur. Les petits écarts sont sensibles à la concurrence. Comparer les variantes d’une même série. Les séries entre elles n’ont pas bénéficié du même temps processeur.

**Portée des mesures.** Les tests utilisent `tests/compile.sh` sans preuve, en dehors du serveur. À 30 et 300 routes avec la requête commune, le script compile aussi l’application issue du nouveau générateur et rejoue la requête sur l’entrée standard. Les autres séries isolent la génération. Le contrôle de schéma, la préparation, la génération, le typage et le rejeu sont des opérations distinctes. Les chiffres ne mesurent ni la détection de changement de `rwf dev`, ni un redémarrage, ni un délai HTTP servi. Le parcours de preuve complet reste à vérifier sur un hôte adapté après [l’interruption à froid](bootstrap.log.txt).

## Suites recommandées

1. Pour les applications avec beaucoup de SQL différent, compter et chronométrer les échanges PostgreSQL de description, d’origine et de cardinalité. Tester le regroupement des lectures de catalogue dans une même génération. Conserver les tests de dérive du schéma et de perte de connexion.
2. Mesurer des vues complexes et la boucle complète sur une machine dédiée. Isoler la copie et le contrôle de l’instantané, puis la vérification Bazel et le redémarrage jusqu’au premier contenu HTTP changé. La comparaison actuelle ne permet pas de prédire ces durées.

## Reproduire depuis la racine

Le commit de référence doit être disponible localement, en plus des [prérequis du benchmark](README.md#reproduire).

```sh
python3 -B benchmarks/compilation/run.py --offline --compare 30 300 > paire.jsonl
python3 -B benchmarks/compilation/run.py --offline --compare --generation-only --rounds 1 3000 > grande.jsonl
python3 -B benchmarks/compilation/run.py --offline --compare --generation-only --rounds 5 --distinct 300 > distinctes.jsonl
python3 -B benchmarks/compilation/summary.py paire.jsonl grande.jsonl distinctes.jsonl
```
