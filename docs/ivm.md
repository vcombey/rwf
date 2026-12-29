# Maintenance incrémentale des vues pour Journal

[ADR 0014](adr/0014-eager-views-and-refresh-predicates.md) retient les vues PostgreSQL et un moteur d’invalidation commun à Auto Refresh et à la synchronisation `eager`. Chaque vue `eager` a son propre `should_refresh`, pur et synchrone. Le moteur évalue les prédicats sans accès à la base, avant l’appel de la route ou la lecture de la vue. La déclaration de clés d’abonnement par l’application est reportée. PostgreSQL standard suffit et aucune extension n’a été mesurée.

## Trois coûts à distinguer

1. **Trouver les destinataires.** Pour un commentaire sur un article, retrouver les pages ouvertes sur cet article et les répliques qui le contiennent. Tester tous les abonnements un par un conserve un coût proportionnel au nombre d’abonnements même si tous les prédicats répondent faux.
2. **Décider si le résultat peut changer.** Le prédicat de l’application peut exclure un lot avant de lancer les lectures coûteuses. Sur une modification de référence, examiner l’ancienne et la nouvelle valeur. Les changements de droits et les lots incomplets nécessitent une vérification indépendante.
3. **Calculer les différences.** Un booléen ne dit pas quelles lignes ont changé. La maintenance incrémentale des vues (IVM) conserve un état et calcule les ajouts et retraits à partir des changements en entrée. PostgreSQL [réexécute la requête](https://www.postgresql.org/docs/18/sql-refreshmaterializedview.html) lors d’un `REFRESH MATERIALIZED VIEW`, y compris avec `CONCURRENTLY`.

## Exemple de dépendance entre vues

Dans le modèle retenu, la vue `offline.article_comments` fournit les colonnes à synchroniser de `public.article_comments`. Elle peut sélectionner ses lignes avec `WHERE article_id IN (SELECT id FROM offline.articles)`. RWF retrouve cette dépendance dans le catalogue PostgreSQL. Pour un ajout de commentaire, le prédicat peut consulter les identifiants des articles retenus lors de la dernière sélection du visiteur, sans relire la base.

Une expérience sur une base temporaire de Journal a vérifié la dépendance dans `pg_rewrite` et `pg_depend`. Un commentaire est ajouté au 50e article. Une publication plus récente fait sortir cet article du classement sans modifier le commentaire. À la relecture des vues sous `rwf_sync`, le commentaire disparaît pour le visiteur anonyme et reste visible pour l’auteur de l’article, qui conserve toutes ses publications. Ce test vérifie les résultats SQL. Le moteur suit ces dépendances à chaque changement du résultat amont.

## Où se fait le travail aujourd’hui

Dans [Auto Refresh](../host/live.rt), une connexion PostgreSQL écoute les notifications et charge une fois les références de chaque lot. Les abonnements partagent les événements en mémoire. Après contrôle du propriétaire et de la session, RWF évalue le [prédicat typé](../src/rwf.rt) enregistré lors du dernier rendu. La [page article](../examples/journal/routes/article/%5Bslug%5D/get.rt) conserve notamment les identifiants de l’article et de son auteur. Un commentaire sur B évite tout appel au GET de A, y compris les lectures SQL et le rendu. Un changement pertinent relance le GET et renouvelle les clés, même si le HTML reste identique. Le serveur parcourt encore les abonnements et décode les lignes typées pour chaque prédicat concerné. Le [fil](../examples/journal/routes/get.rt) accepte toujours tout changement de favori.

La [synchronisation HTTP](../host/offline.rt) consulte le même journal en mémoire. Le [moteur de sélection](../host/eager_sync.rt) ne relit que les vues invalidées pour un delta reconnu. Chaque vue concernée est relue entièrement sous `rwf_sync`. Les clés et révisions des autres vues restent inchangées.

## Cas à vérifier sur Journal

| Changement | Auto Refresh | Réplique eager |
|---|---|---|
| Nouveau commentaire sur A | La page de A peut changer. Le fil qui ne montre aucun commentaire peut être épargné. | Si A est retenu, récupérer le commentaire et, au besoin, son auteur. Le classement des articles reste inchangé. |
| Un favori passe de A à B | Examiner les pages et compteurs de A et de B. | Vérifier les deux clés et les profils encore nécessaires. |
| Un article entre dans les 50 premiers | Une page du fil peut changer même si l’article y était absent. | Vérifier la sortie du 50e et ses dépendances. L’auteur peut garder cet article parmi ses propres publications. |
| Changement du corps de A | La page de A change, son rang reste identique. | Mettre à jour le contenu de A si la réplique le contient. |
| Droits révoqués ou perte de notifications | Revalider la session et les données affichées. | Relire le périmètre autorisé concerné, même si le prédicat ordinaire aurait répondu faux. |

## Options techniques

| Option | Intérêt pour les deux usages | Limite pour Journal |
|---|---|---|
| PostgreSQL et index existants | Relire une clé, un groupe ou une fenêtre bornée. L’index [articles_timeline](../examples/journal/migrations/000_journal_schema.sql) couvre le tri des 50 articles. | RWF doit encore identifier les destinataires et les dépendances à vérifier. |
| [pg_ivm](https://github.com/sraoss/pg_ivm) | Maintenir un compteur partagé de favoris par article dans la transaction d’écriture. | Coût et verrous sur les écritures. Les définitions excluent notamment `ORDER BY`, `LIMIT`, `UNION` et les vues en entrée. |
| [pg_trickle](https://trickle-labs.github.io/pg-trickle/FAQ.html) | Maintenir une fenêtre ordonnée partagée en mode différentiel. | [Les droits du propriétaire](https://trickle-labs.github.io/pg-trickle/tutorials/ROW_LEVEL_SECURITY.html) gouvernent la lecture des sources. Si la RLS s’applique à ce propriétaire, le mode différentiel explicite est rejeté et le mode automatique revient au calcul complet. |
| [Materialize](https://materialize.com/docs/ingest-data/postgres/) | Ingestion de PostgreSQL, [classements](https://materialize.com/docs/transform-data/idiomatic-materialize-sql/top-k/) et [flux de différences](https://materialize.com/docs/sql/subscribe/). | Service et état supplémentaires. La session PostgreSQL d’un visiteur ne se transmet pas à une vue partagée. |
| [Feldera et DBSP](https://docs.feldera.com/sql/intro/) | Transformer des changements en sortie incrémentale, y compris [certains classements bornés](https://docs.feldera.com/sql/aggregates/). | Pipeline distinct. Il faut modéliser les identités, alimenter le pipeline et vérifier la cohérence avec PostgreSQL. |

Pour Journal, comparer d’abord une relecture indexée du top 50 public par lot à sa maintenance incrémentale. Vérifier séparément les droits et publications personnelles de chaque visiteur. Une page qui affiche dix articles et une réplique qui en conserve cinquante peuvent partager le calcul du classement si elles utilisent le même ordre et les mêmes règles de visibilité. Le rendu HTML et les droits des visiteurs restent propres à chaque requête.

## Rattrapage et validation

Le journal [change_notifications](../src/refresh.sql) sert à Auto Refresh et à détecter certains curseurs expirés. Une expérience sur PostgreSQL 18.7 avec les migrations et les triggers de Journal reproduit deux limites pour une future optimisation.

- Après une première écriture validée, ouvrir une transaction A et modifier un article. Dans une transaction B, modifier un autre article et valider B avant A. Les identifiants visibles passent de `{1, 3}` à `{1, 2, 3}` lorsque A valide. Une lecture limitée à `id > 3` perd le changement de A.
- Un `TRUNCATE` sur les commentaires produit une notification de table sans nouvelle ligne dans ce journal.

[Le test natif](../tests/native_live.rt) maintient A ouverte pendant que B valide. Il consomme réellement la notification 3 et lit un instantané HTTP où seules les écritures 1 et 3 sont visibles. À la validation de A, la notification 2 arrive après la 3. Son identifiant sert à retrouver la ligne. Le curseur du journal en mémoire avance dans l’ordre des notifications reçues. Le GET de A retrouve donc son commentaire sans attendre une quatrième écriture. Une rupture de l’écoute ou un dépassement du journal impose un rattrapage complet. Une référence purgée ou indécodable invalide les pages qui surveillent sa table.

Le [delta HTTP](../host/offline.rt) utilise les bornes du journal et l’époque du serveur pour détecter certains curseurs périmés. Lorsque le maximum reste à 3, le prédicat des commentaires reçoit tout de même la notification 2. Le test vérifie que seules les vues des commentaires et des profils sont relues. Le test vérifie que le delta contient alors le seul commentaire tardif. Un filtre `id > dernier_id` perdrait cette écriture. Toute optimisation future doit préserver cette garantie.

Pour comparer les stratégies, rejouer les cas ci-dessus et contrôler après chaque lot le contenu autorisé de chaque réplique et le HTML contre un recalcul de référence. Mesurer les lectures SQL par lot, les prédicats évalués, les GET exécutés, les lignes relues, le coût des écritures et le délai jusqu’à l’affichage. Faire varier le nombre d’abonnés à un même article puis à des articles différents.
