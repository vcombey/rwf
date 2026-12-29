# Exécution hors-ligne (Local-First) dans RWF

**État expérimental.** Journal sert les pages depuis le serveur tant qu’il répond. Après une première visite en ligne, le navigateur peut exécuter 14 routes HTML avec WebAssembly et PGlite. Pour essayer le mode hors ligne, suivre [le guide de Journal](../examples/journal/README.md#run-locally) et attendre l’événement `rwf:offline-ready`.

**Que reçoit le navigateur ?** [Les vues SQL](../examples/journal/migrations/002_eager.sql) sélectionnent les 50 articles les plus récents, les articles du visiteur, son profil et ses abonnements. Les 20 derniers slugs et les 20 derniers noms de profil visités ajoutent les articles correspondants et jusqu’à 30 articles par profil. Les commentaires, favoris et profils liés complètent cet ensemble. Chaque vue doit renvoyer une seule ligne par clé primaire. Un doublon interrompt la synchronisation. La limite de 50 ne borne donc ni le nombre total de lignes ni le nombre d’octets. La [migration](../examples/journal/migrations/001_offline.sql) exclut les adresses électroniques et les empreintes des mots de passe et limite les abonnements au visiteur.

**Limites actuelles.** Le serveur relit en entier chaque vue invalidée pour ce visiteur. La taille des requêtes est limitée à 1 Mio, y compris les clés et empreintes des lignes déjà reçues. Le runtime conserve les conflits et signale les erreurs par des événements DOM. Journal ne fournit pas encore d’interface de résolution. Les données remises au navigateur restent consultables par toute personne ayant accès à son profil, y compris hors connexion. Une révocation à distance ne peut effacer une copie déjà téléchargée.

Les décisions structurantes sont consignées dans :
- [ADR 0010 — Cible WebAssembly + PGlite et mode online-first](adr/0010-wasm-local-first-target.md)
- [ADR 0011 — Rejeu HTTP idempotent et clés dérivées](adr/0011-offline-mutation-replay.md)
- [ADR 0012 — DDL PGlite dérivé du catalogue et protocole de sync](adr/0012-browser-replica-sync-scope.md)
- [ADR 0013 — RLS forcé sur `rwf_sync` et moteur sur triggers vs WAL](adr/0013-rls-and-trigger-sync-engine.md)
- [GLOSSARY.md](../GLOSSARY.md) pour la terminologie canonique (**Browser replica**, **Offline-capable route**, **Sync scope**, **Sync slice**, **Offline fallback**, **Mutation outbox**).

---

## 1. Vue d’ensemble et positionnement

### Principes directeurs

1. **Online-first avec Offline fallback** : en ligne, le serveur Rattle vérifié reste la source de vérité. En arrière-plan, le navigateur hydrate un **Browser replica** PGlite ; si le serveur devient injoignable, les **Offline-capable routes** basculent sur le réplica local et les écritures sont enregistrées dans la **Mutation outbox** pour être rejouées contre le serveur à la reconnexion.
2. **Vraies routes HTML & vrai PostgreSQL** : contrairement à la branche expérimentale IHP (`local-ihp-rebased`) qui transpilait un sous-ensemble CRUD syntaxique en JS avec des `LOCAL_RENDERERS` écrits à la main et du scraping DOM, RWF compile les vraies routes `#![dialect(Rattle)]` (`html!`, `url!`, `msg_*`, `validate`, `auto_refresh`, `sql!`) vers `wasm32-unknown-unknown` et les exécute sur PGlite.
3. **Activation conditionnelle** : sur le modèle de `oauth::` ([tools/stage.sh](../tools/stage.sh)) et de [mcp.rt](../examples/journal/mcp.rt), la présence d’un fichier racine `offline.rt` active la cible `wasm32` + PGlite. Les applications sans `offline.rt` restent 100 % Rattle pur + JavaScript, sans aucune dépendance `rustc`/`wasm32`/PGlite (amendement conditionnel à [DESIGN.md](../DESIGN.md) #48).
4. **Sécurité fail-closed par PostgreSQL** : la synchronisation ne fait pas confiance aux filtres applicatifs seuls — toute table répliquée impose **PostgreSQL Row-Level Security (RLS)** et des **`GRANT SELECT (colonnes)`** sur un rôle non-propriétaire `rwf_sync`, vérifiés dans `pg_catalog` à la compilation.

---

## 2. Compilation dual-target (`x86-64` Rattle + `wasm32` Rust)

Rattle cible uniquement Linux x86-64. Les routes, composants et modèles d’une application RWF (`#![dialect(Rattle)]`) n’ajoutent au Rust standard qu’un petit ensemble de constructions de vérification (`#![dialect(Rattle)]`, `#[derive(Drop)]`, `#[total]`, `ghost`, `requires`/`ensures`).

Lorsqu’une application contient `offline.rt`, le générateur RWF produit deux cibles à partir des **mêmes sources** :

1. **Cible serveur** : binaire Linux x86-64 compilé après les vérifications Rattle (`app.verdict.*`), qui sert les requêtes en ligne, le rejeu de la **Mutation outbox** et les endpoints `/_rwf/sync`.
2. **Cible navigateur (`wasm32-unknown-unknown`)** : un crate Rust généré contenant uniquement les modules nécessaires aux routes listées dans `offline.rt::routes()` (routes, composants, modèles, `validate`, `should_refresh`, layouts, messages MF2, `rwf_rules`), débarrassé des annotations Rattle-only, compilé avec `rustc --target wasm32-unknown-unknown` et relié à un adaptateur `async` vers PGlite.

### Contrôles compilatoires sur les Offline-capable routes

[La génération Wasm](../tools/offline/wasm.mjs) exige le dialecte Rattle pour les modules sélectionnés et écarte les opérations de streaming. Elle vérifie les références aux API serveur connues, puis utilise `PREPARE` dans un schéma temporaire contenant les projections pour contrôler les requêtes `sql!`. Le compilateur Rust rejette les constructions non prises en charge. La détection des API est textuelle et peut produire des faux positifs ou manquer des références indirectes. L’application et ses migrations sont des entrées de compilation de confiance. Vérifier tout code, toute fonction SQL et toute constante destinés au navigateur.

### Hypothèses de confiance

- Les preuves Rattle portent sur les propriétés vérifiées du programme serveur. Le verdict ne couvre pas l’exécutable lié dans son ensemble.
- Le module navigateur `wasm32` compile les mêmes sources prouvées `#![dialect(Rattle)]` via `rustc`, sans théorème binaire sur le Wasm émis : `rustc`, le runtime navigateur et PGlite sont des hypothèses de confiance explicites pour l’exécution hors-ligne.
- Toute écriture hors-ligne est de toute façon re-validée et re-exécutée par le binaire serveur Rattle vérifié au moment du rejeu.

---

## 3. Configuration des données synchronisées (`offline.rt` + PostgreSQL RLS)

La conception sépare strictement **deux responsabilités** :

1. **Autorisation (*« Qu’est-ce que cet utilisateur a le droit de voir ? »*)** → **PostgreSQL RLS + Column-Level `GRANT`** sur le rôle dédié `rwf_sync` (*fail-closed*).
2. **Sélection du volume (*« Quelle fenêtre télécharger dans PGlite ? »*)** → vues PostgreSQL `offline.*` et sélections `on_demand` de `offline.rt`.

### 3.1 Rôle `rwf_sync`, RLS et Column-Level Security

- La migration de l’application définit un rôle `NOLOGIN`, non-superuser et non-propriétaire de tables : `rwf_sync`.
- Toute lecture de synchronisation sur `/_rwf/sync` s’exécute dans une transaction PostgreSQL dédiée :
  ```sql
  SET LOCAL ROLE rwf_sync;
  SET LOCAL rwf.user_id = '<uuid ou chaîne vide si anonyme>';
  ```
  Ces paramètres sont réinitialisés automatiquement à la fin de la transaction et par `DISCARD ALL` dans le pool ([DESIGN.md](../DESIGN.md)).
- **Portée du rôle** : `rwf_sync` est imposé sur tout le pipeline `/_rwf/sync` (où le client reçoit des lignes brutes pour PGlite). Les routes serveur normales continuent de tourner sous le rôle DB applicatif habituel (aucune casse sur `/login`, `/register` ou les apps existantes), tout en laissant les apps libres d’activer `FORCE ROW LEVEL SECURITY` partout si elles le souhaitent.
- **Vérifications `pg_catalog` à la compilation et dans `rwf db check`** :
  1. Chaque table source doit avoir `pg_class.relrowsecurity = true` ;
  2. Chaque table doit disposer d’au moins une `POLICY FOR SELECT` applicable à `rwf_sync` (ou `PUBLIC`) ;
  3. RWF vérifie les privilèges `REVOKE ALL ON TABLE t FROM rwf_sync; GRANT SELECT (c1, c2, ...) ON TABLE t TO rwf_sync;` restreints **exclusivement** aux colonnes projetées dans la vue (ex. `users.password_hash` et `users.email` ne sont jamais lisibles par `rwf_sync`).

### 3.2 Définir les vues et leurs prédicats

1. Dans [offline.rt](../examples/journal/offline.rt), `routes()` liste les opérations à compiler pour le navigateur. Les vues `eager` sont communes à toutes ces routes.
2. Sur PostgreSQL 15 ou ultérieur, créer une vue ordinaire `offline.<table>` avec `security_invoker = true` dans une [migration](../examples/journal/migrations/002_eager.sql). Accorder au rôle `rwf_sync` l’usage du schéma et la lecture de la vue. La session fournit `rwf.user_id` pour la transaction, vide pour un visiteur anonyme.
3. Projeter les colonnes d’une même ligne de `public.<table>` sous leur nom d’origine, y compris toutes les colonnes de la clé primaire. Les filtres peuvent employer des expressions SQL. Le [contrôle de provenance](../tools/offline/views.mjs) exige des colonnes directes dans chaque branche d’un `UNION`. Une origine impossible à vérifier entraîne un refus, même si les noms et les types correspondent. RWF examine la représentation interne de PostgreSQL dans `pg_rewrite` et peut donc refuser certaines requêtes valides après un changement de version.
4. Inclure les parents dans leurs propres vues SQL. Par exemple, `offline.users` sélectionne les auteurs des articles et des commentaires retenus. Les clés étrangères n’ajoutent aucune ligne. Les contraintes différées de PGlite vérifient le résultat. `rwf db check` teste aussi la sélection anonyme sur les données de test.
5. Placer un prédicat pur et synchrone dans `eager/<table>.rt`. Le [prédicat des commentaires](../examples/journal/eager/article_comments.rt) examine les anciennes et nouvelles valeurs sans faire de SQL. `previous.viewer()` donne l’identité éventuelle. `previous.contains("article_favorites", &[user_id, article_id])` attend les valeurs textuelles dans l’ordre de la clé primaire. En cas de doute, renvoyer `true`. Un faux négatif peut laisser la copie périmée.
6. Conserver les sélections `on_demand`, le budget et les fonctions SQL partagées dans `offline.rt`. Le serveur borne chaque liste de valeurs à `sync_budget!(pins = 20)` par défaut, puis résout les clés sous `rwf_sync`. Les vues peuvent lire ces clés dans le paramètre transactionnel JSON `rwf.requested`. Toute valeur demandée par le client reste soumise à la RLS. Les fonctions de `sync_function!` doivent être SQL, `IMMUTABLE` et exécutées avec les droits de l’appelant.

Pour migrer une application existante, remplacer ensemble les déclarations de tables, les tranches `eager` et les déclarations de clés étrangères. Le format historique reste disponible en l’absence de vues.

### 3.3 Réduire les téléchargements de Journal

Pour garder les dix derniers articles du fil, reprendre la définition de `offline.articles` dans une nouvelle migration avec `CREATE OR REPLACE VIEW` et remplacer `LIMIT 50` par `LIMIT 10`. Le visiteur connecté conserve tous ses articles grâce à la condition sur `author_id`. Pour garder cinq articles par profil visité et trois valeurs distinctes par paramètre, modifier [offline.rt](../examples/journal/offline.rt).

```diff
-sync_budget!(pins = 20);
+sync_budget!(pins = 3);

-  ORDER BY a.created_at DESC, a.id DESC LIMIT 30
+  ORDER BY a.created_at DESC, a.id DESC LIMIT 5
```

Avec les [60 articles de test](../tests/offline-window.sql) ajoutés aux fixtures, un visiteur anonyme reçoit dix articles en ouvrant le fil avec la variante ci-dessus. La visite en ligne de `/article/test-window-60` en ajoute un. La visite de `/profile/theo` en ajoute quatre autres, car Théo a publié quatre articles dans les fixtures. Les commentaires et les favoris suivent automatiquement cet ensemble via `offline.articles`.

Après modification, lancer `./rwf db check --app examples/journal` puis appliquer la migration et reconstruire Journal avec `./rwf build --app examples/journal --out /chemin/vers/un-nouveau-dossier` ou laisser `rwf dev` le reconstruire. Le changement de configuration modifie l’empreinte du schéma. Recharger en ligne pour récupérer la nouvelle version. Pour modifier les colonnes, mettre également à jour les droits du rôle `rwf_sync` dans une nouvelle migration.

### 3.4 Sémantique du réplica partiel

- **Agrégats par entité (`count(*)`)** : en synchronisant la tranche enfant complète pour chaque entité synchronisée (ex. tous les `article_favorites` et `article_comments` de `offline.articles`), les compteurs affichés sur les articles synchronisés restent exacts hors-ligne.
- **Listes globales bornées et ressources absentes** : le contexte de route expose `ctx.is_offline() -> bool`. Lorsqu’une route `GET` offline-capable lève `Failure::Missing` pendant un **Offline fallback** sur une ressource absente du **Browser replica** (ex. un ancien slug jamais visité), le runtime distingue cet état d’un vrai `404` serveur et affiche le message générique d’indisponibilité hors ligne.

---

## 4. Schéma PGlite et protocole de synchronisation (`/_rwf/sync`)

### 4.1 DDL PGlite généré depuis le catalogue PostgreSQL

Le **Browser replica** n’exécute pas les fichiers `migrations/*.sql` bruts (qui casseraient par exemple sur `users.password_hash text NOT NULL` sans valeur par défaut et exposeraient le schéma privé).

À la génération, le compilateur interroge `pg_catalog` (comme [compiler/refresh.rt](../compiler/refresh.rt)) et émet le DDL PGlite contenant :
- uniquement les tables et colonnes projetées par les vues ;
- leurs clés primaires, contraintes `CHECK`/`UNIQUE`/`FOREIGN KEY` ne référençant que des colonnes allow-listées, sans recopier les index secondaires ;
- les fonctions SQL déclarées par `sync_function!` (ex. `journal_tags`, `journal_slug`) ;
- le runtime crée séparément `_rwf_meta` (curseur, époque, empreinte du schéma, clés, révisions et pages visitées) et `_rwf_outbox`.

Le DDL est estampillé par un **`schema_hash`** (SHA-256). Lorsque `schema_hash` change après un déploiement, le navigateur tente d’abord de vider la **Mutation outbox** en ligne, puis reconstruit proprement le **Browser replica** depuis un snapshot neuf (ou préserve les entrées d’outbox en attente avant réhydratation).

### 4.2 Protocole 2 temps `(epoch, cursor)`

Le [serveur](../host/offline.rt) lit les marqueurs et les données dans une transaction `REPEATABLE READ READ ONLY`. Les marqueurs sont l’heure de démarrage de PostgreSQL et l’intervalle des identifiants de `rwf_runtime.change_notifications`. Les lectures des tables applicatives passent sous `rwf_sync` avec l’identité issue de la session.

1. `POST /_rwf/sync/snapshot` renvoie les valeurs projetées et une empreinte SHA-256 par ligne.
2. `POST /_rwf/sync/delta` reçoit les clés et les empreintes connues du navigateur. Le serveur renvoie les lignes nouvelles ou modifiées, et les clés déjà connues qui sortent de la sélection avec `v: null`. Les valeurs des lignes devenues privées ne sont pas renvoyées.
3. Une époque différente ou un curseur hors fenêtre déclenche `resync_required`. Le navigateur reconstruit les tables applicatives dans une transaction PGlite en conservant la file des écritures.

### 4.3 Coût et isolation

Le Worker demande les changements après navigation, au retour en ligne, au retour au premier plan et toutes les 30 secondes au repos. Le [moteur](../host/eager_sync.rt) associe une empreinte de l’identité, des paramètres visités et des révisions à une position dans le journal partagé d’Auto Refresh. Il conserve au maximum 4 096 positions en mémoire. Les notifications suivent leur ordre de réception. Une transaction qui valide l’identifiant 2 après l’identifiant 3 reste détectable.

Pour un delta connu, le moteur évalue les prédicats avant les lectures. Si le résultat d’une vue change, ses dépendances inverses issues de `pg_depend` sont vérifiées dans l’ordre. Une modification de `offline.articles` peut ainsi retirer des commentaires et des favoris, puis des profils. Même quand aucune vue ne doit être relue, le serveur vérifie la session, les marqueurs et les droits. Les données brutes des notifications restent sur le serveur.

Une empreinte inconnue, un redémarrage, une interruption de l’écoute ou une perte d’événements impose une comparaison complète. Une notification encore en transit sera traitée lors du prochain delta. Le moteur ne matérialise pas les vues. Voir [l’étude sur la maintenance incrémentale](ivm.md).

---

## 5. Mutations hors-ligne, `Mutation outbox`, `Idempotency-Key` et `request_uuid()`

### 5.1 Flux complet d’une écriture (en ligne, coupure, hors-ligne, rejeu)

1. **En ligne (avant l’envoi)** : pour tout formulaire ou déclencheur HTMX `POST`/`PUT`/`DELETE` ciblant une **Offline-capable route**, [browser/rwf-htmx.mjs](../browser/rwf-htmx.mjs) génère un UUID v4 frais (`crypto.randomUUID()`) et l’envoie en en-tête `Idempotency-Key`.
2. **Bascule hors-ligne ou coupure mid-flight** : si le navigateur est `offline` ou si l’envoi réseau échoue sans réponse HTTP définitive, le Worker exécute la vraie action + `validate` en Wasm dans **une seule transaction PGlite** qui :
   - applique les requêtes `sql!` de l’action sur le **Browser replica** ;
   - insère l’entrée correspondante dans `_rwf_outbox` (`idempotency_key`, `method`, `url`, `content_type`, `body`, `expected_version`, `created_at`) ;
   - collecte les changements de lignes pour déclencher **Auto Refresh** local.
3. **Rejeu serveur FIFO à la reconnexion** : les entrées de `_rwf_outbox` sont rejouées dans l’ordre contre les vraies routes HTTP du serveur avec le même `Idempotency-Key`, le cookie `rwf_session` actif et le jeton CSRF courant (rafraîchi par le manifeste viewer avant le rejeu).

### 5.2 Table serveur `rwf_runtime.idempotency_keys`

La commande `rwf install-refresh` installe [la table de déduplication](../src/offline.sql) pour les applications qui ont un fichier `offline.rt`. [Le serveur](../host/offline.rt) vérifie la session, l’identité et le jeton CSRF avant la consultation de cette table. Seules les écritures HTML authentifiées sont éligibles.

Un verrou transactionnel sérialise les essais concurrents par utilisateur et par clé. Le serveur compare l’opération, le chemin, la query string et l’empreinte du corps et de la version attendue. Un changement entraîne un `409`. Un essai identique récupère le statut, le type et le corps du résultat précédent. La mutation et son résultat sont validés ensemble. Les essais en échec sont annulés. Le nettoyage des entrées de plus de 30 jours intervient lors des nouvelles écritures. Au-delà de cette durée, la déduplication n’est plus garantie.

### 5.3 Clés stables entre PGlite et PostgreSQL : `request_uuid(label)`

Pour qu’une ressource créée hors-ligne (ex. un article) conserve **exactement** le même `id` et le même `slug` dans PGlite et lors du rejeu sur PostgreSQL — permettant d’enchaîner création → lecture → édition → commentaire avant reconnexion sans réécriture fragile d’URLs — RWF expose `request_uuid(label: &str) -> String` :

- Si `Idempotency-Key` est présent : dérive un UUID version 8 par SHA-256 à partir de l’utilisateur, de la clé validée et du libellé.
- Si `Idempotency-Key` est absent (client API/curl classique) : génère un UUID aléatoire côté serveur.
- Les colonnes serveur `GENERATED ALWAYS AS IDENTITY` / `SERIAL` restent autorisées hors-ligne uniquement pour des créations non référencées localement avant reconnexion (*fire-and-forget*) ; toute création chaînable hors-ligne utilise `request_uuid(...)`.

### 5.4 Propriétés de sécurité

- **Isolation par utilisateur** : `PRIMARY KEY (scope_user, key)` et l’inclusion de `scope_user` dans `request_uuid` séparent les espaces de clés des utilisateurs.
- **Aucun contournement d’autorisation** : le rejeu passe par la route HTTP complète (`SignedIn`, CSRF, validation OpenAPI, `WHERE author_id = {user.id}`, contraintes `PRIMARY KEY`/`UNIQUE` de PostgreSQL) ; un client forgeant un UUID existant subit un rejet SQL, jamais un écrasement.
- **Jamais pour des secrets** : `request_uuid` sert uniquement aux identifiants de ressources ; `crypto::token` reste serveur-only.

### 5.5 Conflits, erreurs et convergence

- **Convergence serveur autoritaire** : après le traitement de la file, un nouveau snapshot resynchronise le **Browser replica** vers l’état exact committé par PostgreSQL.
- **Détection de conflit optimiste** : une route d’édition (ex. `POST /editor/[slug]`) peut inclure une précondition optimiste (dans Journal, l’empreinte du titre, de la description, du texte et des tags au chargement du formulaire) et renvoyer `409`/`412` si la ligne serveur a évolué entre-temps.
- **Quarantaine (`409` / `412` / `422` / `404`)** : l’entrée en échec passe en quarantaine (sans détruire le texte de l’utilisateur et sans bloquer les mutations indépendantes) et émet un événement DOM `rwf:outbox-conflict` ou `rwf:outbox-error` pour permettre à l’UI de proposer *« Garder la version serveur »* (resync) ou *« Ré-éditer »*.
- **Expiration de session (`401` / `403`)** : le rejeu est mis en **pause** (jamais purgé) et émet `rwf:outbox-auth-required` jusqu’à ce que l’utilisateur se reconnecte sur le même compte.

---

## 6. Runtime navigateur, bascule, multi-onglets et packaging

### 6.1 Machine à états de connectivité

```mermaid
stateDiagram-v2
    [*] --> online
    online --> offline : Erreur réseau / 502-504 / timeout GET-POST
    offline --> replaying : Identité confirmée
    replaying --> online : Outbox vide + deltas tirés
    replaying --> offline : Coupure pendant rejeu
    replaying --> replaying : Pause 401/403 (attente reconnexion)
```

- **Read-your-own-writes** : tant que l’état est `offline` **ou** `replaying` (outbox non vide), toutes les **Offline-capable routes** lisent et écrivent contre le **Browser replica** afin qu’un `GET` serveur ne masque jamais une écriture locale en attente.
- **Probe léger** : déclenché par les événements navigateur `online` / `visibilitychange` et un backoff exponentiel sur `/_rwf/offline/viewer`.

### 6.2 Parité HTMX, Shared layouts, Auto Refresh et routes serveur-only

- **HTMX & Shared layouts** : le routeur Wasm implémente le même protocole `HX-Request` et `HX-Current-URL` ([ADR 0004](adr/0004-shared-layout-navigation.md)) que le serveur.
- **Auto Refresh local**. Après un rendu local, le worker Wasm conserve le prédicat et ses clés par document, utilisateur, chemin et paramètres. Il teste les changements de PGlite avant de lancer le GET. Un refus évite toutes les requêtes de la route. Si le contexte manque (première page servie par le serveur, éviction ou redémarrage du worker), si une ligne surveillée est illisible ou si la réplique est reconstruite, le GET complet rétablit la surveillance. [Le navigateur](../browser/rwf-auto-refresh.mjs) applique le HTML avec `morphdom` et émet `rwf:refresh`.
- **Navigation hors ligne** — Si une route nécessite le serveur (par exemple `/login`) ou si un article manque dans PGlite, RWF émet `rwf:offline-unavailable` et affiche un message sans remplacer la page ni ajouter d’entrée à l’historique HTMX. Précédent et Suivant peuvent relire les routes locales dans PGlite. En accès direct ou après rechargement, la page de secours propose de revenir en arrière, de rejoindre l’accueil si la route est locale ou de réessayer. Elle réessaie automatiquement à la reconnexion.

### 6.3 Identité hors-ligne et isolation multi-utilisateurs

- Le cookie `rwf_session` reste `HttpOnly` et illisible par JavaScript. En ligne, un endpoint léger (`GET /_rwf/offline/viewer`, `Cache-Control: no-store`) fournit au runtime l’identité non secrète du visiteur (`user` ou chaîne vide, `locale`, jeton CSRF courant, `schema`).
- Chaque identité possède son propre **Browser replica** isolé (`idb://rwf-replica-<user_id_or_anon>`).
- Le signal HTTP `RWF-Logout` déclenche la suppression des tables locales et de la file. Une identité différente pendant le rejeu bloque le Worker. Une expiration de session conserve la file pour une reconnexion au même compte.

### 6.4 Coordination multi-onglets

Un seul propriétaire détient l’instance PGlite, l’état de connectivité et la boucle de rejeu de la **Mutation outbox** par `(origine, identité)` :
- **`SharedWorker`** par défaut : tous les onglets ouverts partagent une unique instance PGlite + Wasm et reçoivent instantanément les patches **Auto Refresh** locaux.
- **Repli `Web Locks API` + `BroadcastChannel`** sur les navigateurs sans `SharedWorker` (Safari, Android WebView) : un seul onglet leader détient le verrou exclusif PGlite et relaie les requêtes/patches aux autres onglets.

### 6.5 Service Worker minimal et packaging PGlite / Wasm

- **Service Worker minimal** : met uniquement en cache l’app shell (HTML bootstrap minimal, bundle Wasm de l’app, PGlite et assets statiques versionnés par hash de build) pour survivre à un `F5` ou à l’ouverture directe d’une URL hors-ligne. Il n’exécute pas PGlite lui-même (évite les évictions et les conflits de verrous OPFS/IndexedDB).
- **Assets auto-hébergés et épinglés** : le runtime PGlite est épinglé par version + SHA-256 (sur le modèle de `tools/coil.sh`) et servi depuis `/_rwf/offline/` (aucun CDN tiers).
- **Chargement paresseux** : en mode online-first, le premier rendu reste 100 % serveur. Le Worker charge PGlite + le module Wasm et lance le snapshot initial en arrière-plan après le premier affichage (`requestIdleCallback` / post-load), puis émet `rwf:offline-ready` une fois le **Browser replica** prêt.

---

## 7. Exemple de référence : `examples/journal`

### 7.1 Découpage des routes

- **`GET` offline-capable** : `/`, `/feed`, `/article/[slug]`, `/article/[slug]/comments`, `/profile/[username]`, `/profile/[username]/feed`, `/profile/[username]/favorites`, `/editor`, `/editor/[slug]`.
- **`POST`/`DELETE` offline-capable** :
  - `POST /articles` (création d’article chaînable via `request_uuid("article")` + `journal_slug(title, id)`) ;
  - `POST /editor/[slug]` (édition avec détection de conflit optimiste sur l’empreinte du contenu) ;
  - `POST` / `DELETE /article/[slug]/favorite` (toggles idempotents) ;
  - `POST /article/[slug]/comments` (création de commentaire ; pour permettre aussi la suppression hors-ligne avant reconnexion, une migration optionnelle peut passer `article_comments.id` en UUID dérivé de `request_uuid("comment")`).
- **Accès en ligne uniquement** : `/login`, `/register`, `/logout`, `/auth/google`, `/auth/google/callback`, `/auth/microsoft`, `/auth/microsoft/callback`, `/settings`.

### 7.2 Code et validation

- [Vues SQL](../examples/journal/migrations/002_eager.sql) et [sélections à la demande](../examples/journal/offline.rt)
- [Rôle PostgreSQL, politiques RLS et fonctions partagées](../examples/journal/migrations/001_offline.sql)
- [Création avec identifiant stable](../examples/journal/routes/articles/post.rt) et [édition conditionnelle](../examples/journal/routes/editor/%5Bslug%5D/post.rt)
- [Procédure de test sur une base jetable](../examples/journal/README.md#offline-browser-integration) et [scénarios Chromium](../tests/offline-browser.mjs)
- [Test du prédicat dans Wasm](../tests/offline-refresh.mjs). Après `rwf generate --app examples/journal --out /tmp/journal-modules`, lancez `node tests/offline-refresh.mjs /tmp/journal-modules/routes.wasm` pour compter les lectures SQL de la route et vérifier le rattrapage.
