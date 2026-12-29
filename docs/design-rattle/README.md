# RWF vu depuis Rattle

Revue de [DESIGN.md](../../DESIGN.md) sur `419d449`. Les numéros renvoient à ses décisions. Les essais sont des patches indépendants sur des copies de [Journal](../../examples/journal). Les constats ci-dessous décrivent cette révision historique. Les patchs conservent les noms de dossiers de cette révision. Dans la version actuelle, `_slug` est devenu `[slug]` et `_username` est devenu `[username]` pour les paramètres de chemin.

**Intégration sur la base de `1164296`.** RWF reprend la correction MCP pour JSON, les contrôles d’existence SQL et les arguments nommés de l’éditeur. Le prototype de règles reste ici pour comparaison avec la [validation typée intégrée séparément](https://github.com/vcombey/rwf/pull/19). Depuis la revue, [le verbe est inféré au point d’utilisation](../adr/0005-infer-url-method.md). Depuis, les deux routes déclarent chacune leur formulaire et partagent des champs typés comme [le titre](../../examples/journal/components/article_title.rt). La recherche de Journal conserve son corps obligatoire. Le regroupement des paramètres demeure une expérience. Les mesures ci-dessous portent uniquement sur les essais historiques.

## Décisions proposées

1. **Corriger le descripteur MCP des corps facultatifs.** Une seule condition dans le générateur suffit pour la recherche JSON testée. Le contrat actuel de Journal exige toujours le corps. Le rendre facultatif sert ici à reproduire le défaut.
2. **Adopter deux conventions dans Journal.** Écrire `EXISTS` quand la réponse métier est un booléen. Nommer les quatre contrôles de l'éditeur et préciser le verbe du formulaire quand le chemin est partagé. Ces changements utilisent déjà les interfaces publiques.
3. **Garder les règles du brouillon dans le modèle de Journal.** Une petite énumération réduit les décisions répétées au prix de 16 lignes. La retenir si le texte de validation ou la normalisation évoluent ensemble. Éviter une nouvelle syntaxe de formulaire.
4. **Conserver les arguments positionnels par défaut.** Un enregistrement de paramètres devient intéressant quand deux arguments de même type risquent d'être inversés. Le gain est faible dans les deux routes testées. Ne pas généraliser la détection par nom de type.

Le critère est ce qu'un auteur doit connaître au point d'appel. Une convention vaut son coût quand elle supprime une décision répétée ou rend une erreur détectable. Je distingue la génération, le typage Rattle, les contrôles d'exécution et les propriétés prouvées. Les exemples « avant → après » hors patches sont des comparaisons de conception. Certains représentent volontairement des interfaces écartées.

## Un cas complet — chercher sans filtre

Aujourd'hui `QUERY /articles` exige un objet. `{}` suffit. [L'action](../../examples/journal/routes/articles/query.rt) transforme `authors` et `tags` absents en tableaux vides. Dans le SQL généré, les deux occurrences de `{authors}` partagent `$1`. Les tags occupent `$2`, les dates `$3` et `$4`. La limite de 50 donne une liste de `ArticleHit`. Les 20 articles des fixtures tiennent dans cette liste. Le filtre `{"authors":["camille"]}` en laisse quatre.

Avec [optional.patch](optional.patch), le contrat devient `required: false`. La nouvelle signature rend l'absence observable. Journal choisit de lui donner le même sens que `{}` avant de préparer les valeurs SQL.

```rust
// Avant
input: ArticleSearch

// Après, dans la variante seulement
input: Option<ArticleSearch>
let input = input.unwrap_or(ArticleSearch {
    authors: None, tags: None, fromUnix: None, untilUnix: None,
});
```

[La découverte des routes](../../compiler/routes.rt) calcule déjà `optional_json`. Le dispatcher s'en sert pour fournir `None`. Mais `descriptor` ajoute toujours `body` à `required`. [L'adaptateur JSON-RPC](../../src/rpc.rt) consulte ce tableau avant de rappeler la route. L'échec précède donc l'action et son SQL.

| Journal testé | HTTP sans corps | `tools/list` pour searchArticles | `tools/call` avec `arguments: {}` |
| --- | --- | --- | --- |
| Référence | Corps exigé par le contrat, omission HTTP non rejouée | `required: ["body"]` | `-32602` |
| Recherche facultative | 200, 20 articles | `required: ["body"]` | `-32602` |
| Même contrat avec [mcp.patch](mcp.patch) | 200, 20 articles | `required: []` | 20 articles structurés |

```rust
// Avant
required.push("body".to_string());
// Après
if !r.optional_json || r.media[0] != "application/json" { required.push("body".to_string()); }
```

**Portée.** Le correctif réutilise la décision HTTP. Il ne rend aucun outil supplémentaire accessible. Le cas « corps présent égal à null » relève du schéma de la valeur. L'essai porte sur JSON. Le nom `optional_json` couvre aussi certains médias texte et binaires, alors que `rpc::request` traite les corps non JSON comme des formulaires. Le patch final limite donc l’assouplissement au premier média JSON, celui retenu pour l’outil. Le traitement des autres médias reste à spécifier. Vérifier également les collisions entre un paramètre nommé `body` et le corps, et entre deux paramètres de même nom en chemin et en query. Une seule clé du dictionnaire MCP ne peut porter ces deux valeurs.

## Interfaces essayées sur Journal

### Routes et inférence des arguments — 01–03, 05, 07–08, 29, 50

[query.patch](query.patch) inverse la liste partagée de paramètres dans OpenAPI, puis regroupe les paramètres de query de deux opérations. La macro de lien garde sa syntaxe. Le changement est local à la construction des arguments du dispatcher et aux deux signatures.

```rust
// Avant
pub async fn action(ctx: Visitor, tag: Option<String>, filter: Option<FeedFilter>,
                    page: Option<PageNumber>) -> Action<HomeResponse>

// Après
pub async fn action(ctx: Visitor, query: HomeQuery) -> Action<HomeResponse>
let HomeQuery { tag, feed: filter, page } = query;
```

Pour `/?tag=maps&page=0`, le dispatcher lit maintenant `p0 = Some(PageNumber(0))`, `p1 = None`, `p2 = Some("maps")` (notation descriptive). Il construit `HomeQuery{page:p0,feed:p1,tag:p2,}`. Le nom local `filter` peut différer du nom HTTP `feed`. La même expérience sur `/feed` produit `FeedQuery`.

**Arbitrage.** Le type rend le rattachement visible et résiste à une permutation. Ici, les trois types diffèrent déjà. Rattle détecterait aussi une permutation dans un appel positionnel. Deux structures distinctes, deux déstructurations et 13 lignes de générateur s'ajoutent pour ces deux routes. Le prototype relit la signature et reconnaît le nom attendu. Un schéma existant nommé `HomeQuery`, un alias ou une qualification de module peuvent rendre cette convention ambiguë. `sync` continue à écrire les formes positionnelles. Réexaminer avec une route ayant plusieurs filtres de même type et des tests de collision. Ne jamais regrouper selon un seuil d'arité qui changerait la signature dès l'ajout d'un filtre.

### Typed SQL — 11, 16–20, 25

[sql.patch](sql.patch) change trois expressions sans ajouter de requête. L'inscription demande si le nom existe. Elle ne consomme jamais l'identifiant du compte trouvé.

```rust
// Avant
let conflict = sql!("SELECT id FROM users WHERE username = {name}
    AND id IS DISTINCT FROM {current}::uuid LIMIT 1").await.optional()?;
conflict.is_some()

// Après
let conflict = sql!("SELECT EXISTS (SELECT 1 FROM users WHERE username = {name}
    AND id IS DISTINCT FROM {current}::uuid) AS taken").await?;
conflict.taken
```

**Adopter** pour le nom et l'adresse. Un booléen total exprime les deux résultats, la panne reste une erreur. La sous-requête allonge le SQL, mais l'appelant ne traite plus l'absence. Aucune hypothèse de gain de temps. La comparaison directe avec `username` garde l'origine. L'expression `lower({address})` ne prouve aucune identité pour l'argument. L'exclusion du propriétaire et la vérification après conflit restent indispensables.

Pour le fragment de profil, `SELECT id FROM users WHERE username = {username} LIMIT 1` devient la même requête sans limite. L'index unique suffit. Un nom inconnu doit toujours donner 404. Pour le détail d'article avec jointure, **garder la limite**. [L'analyse](../../compiler/cardinality.rt) reconnaît une relation simple, certains sous-selects et CTE, les agrégats et les bornes constantes. Elle ne démontre pas l'unicité d'une jointure arbitraire. `LIMIT 1` borne le résultat et peut masquer plusieurs candidats. Il ne remplace jamais une contrainte d'unicité métier.

### Validation du brouillon — 07, 23–26, 36, 42

[rules.patch](rules.patch) fait choisir une règle une seule fois par champ et par opération. Dans la version actuelle, `validate` et `issue` maintiennent chacun une correspondance pour le titre, la description, le corps et les tags, dans deux actions.

```rust
// Avant, deux branches indépendantes
CreateArticleField::Body => required(value, Message::EnterBody, false)
CreateArticleField::Body => Some(Message::EnterBody)

// Après, une branche et deux consommateurs
CreateArticleField::Body => Rule::Preserve(Message::EnterBody)
Ok(rule(field).validate(value))
rule(field).issue(code)
```

Les quatre correspondances exhaustives deviennent deux. Les occurrences de `EnterTitle`, `EnterDescription` et `EnterBody` dans les deux actions passent de 12 à 6. Les types `CreateArticleField` et `UpdateArticleField` restent distincts. Un nouveau champ doit encore être classé dans chaque opération. `Trim` nettoie titre et description. `Preserve` vérifie le contenu sans perdre les espaces du Markdown. `Optional` laisse les contraintes OpenAPI s'appliquer. La fonction prouvée `policy::draft` reste appelée par `required`.

**Coût.** Deux méthodes et une énumération en plus dans le modèle, soit +16 lignes nettes. La règle commune ne supprime pas la différence entre le contrôle initial du schéma et le passage métier. Pour un seul champ, conserver la fonction directe des commentaires. Une macro déclarant les hooks compliquerait leur découverte avant expansion par le lecteur de tokens.

### Composants et liens — 13, 15, 24, 27, 34, 54–55

[editor.patch](editor.patch) réutilise la fonction `editor` de la révision historique. L'ordre de quatre valeurs de type `Control` mérite des noms.

```rust
// Avant
crate::components::editor::editor(url!(/articles), "Write an article",
    form.title, form.description, form.body, form.tags)

// Après import de editor
html! {
  <Editor action={url!(POST /articles)} heading="Write an article"
    title={form.title} description={form.description}
    body={form.body} tags={form.tags} />
}
```

**Adopter aux deux appels.** +14 lignes sur deux fichiers dans la mise en forme du patch. Les noms manquants, inconnus ou dupliqués sont détectés avant compilation. Rattle vérifie ensuite les types et les emprunts. `title={form.body}` reste typable, le contrôle ne porte pas l'identité du champ dans son type. Une structure de propriétés écrite à la main doublerait la signature. Garder les appels directs pour `tags(labels)`. Les noms des arguments d'une balise deviennent une interface publique. Un renommage doit migrer les vues.

`/articles` sert QUERY et POST. `/editor/{slug}` sert GET et POST. Dans les deux cas, le verbe explicite choisit les paramètres de la bonne opération. Le résultat est toujours un `Url`. Le verbe n'est pas encodé dans son type, et la balise HTML doit toujours déclarer `method="post"`.

## Revue des autres choix et des interactions

Ces tableaux couvrent aussi les décisions regroupées dans le document de départ. Chaque ligne oppose le code actuel à une option de conception, puis tranche. Les fichiers cités donnent le point d'entrée de l'implémentation. Les tests existants indiqués ici sont des références de lecture. Les contrôles effectivement exécutés sont recensés à la fin.

### Structure et interfaces publiques

| Décision | Actuel → alternative | Recommandation, garantie et coût |
| --- | --- | --- |
| 01, 02, 03, 05 · projet | `routes/article/_slug/get.rt` et `model/account.rt` → registre central et modules déclarés à la main | **Garder les chemins et les imports Rattle ordinaires.** Le nom de l'opération donne une identité stable au code généré, les répertoires conservent les paramètres et les tirets. Un registre ferait maintenir une troisième correspondance avec OpenAPI. Le prix est la réservation de noms et le rejet des collisions. [main.rt](../../compiler/main.rt) |
| 04 · fil | `Source::Profile(name, favorites)` → `Source::Profile(name, Tab::Favorites)` | **Faire circuler le choix nommé au prochain changement du fil.** Le type actuel écarte déjà profil + filtre de page d'accueil. Les deux appels au profil perdent ensuite le sens du booléen. Déplacer `Tab` vers un module commun et convertir la query booléenne une fois. Le SQL gardera des booléens. Aucun besoin d'un type générique de fil dans RWF. [feed.rt](../../examples/journal/components/feed.rt) |
| 06, 44 · découverte | `rwf check --app examples/journal` ou recherche ascendante → projet implicite et base systématique | **Garder la découverte et la base à la demande.** Le starter reste exécutable sans PostgreSQL quand aucun domaine SQL n’est requis. Les applications produisent toutes `app`, ce qui impose de distinguer les répertoires de sortie. [rwf](../../rwf) |
| 07, 08 · inférence de source | `pub async fn validate` détecté par tokens → annotation ou analyse sémantique complète | **Conserver les conventions limitées.** Elles évitent une déclaration parallèle et permettent de trouver les vrais appels de macros. Le générateur ne résout pas tous les alias ni les fonctions créées par une macro. Limiter les déductions aux signatures qu'il sait lire. Rattle reste responsable des types. [source.rt](../../compiler/source.rt) |
| 08, 53 · diagnostic et exploration | `route_createArticle.rt` → chemin utilisateur via `sources.json` | **Garder la correspondance et l'export des sources applicatives.** Un auteur peut corriger son fichier sans lire le dispatcher. La substitution de chemin ne garantit pas la colonne exacte après expansion. Les artefacts générés restent utiles pour diagnostiquer un défaut du framework. [build.sh](../../tools/build.sh) |
| 09, 53 · modèle | `ArticleView { article: ArticleDetails, owner, … }` → ajouter `owner` et la date formatée au schéma partagé | **Conserver la projection locale.** Le lecteur JSON n'hérite pas des détails de rendu. Coût explicite des alias SQL et du type local, évité pour les lignes anonymes consommées sur place. [article](../../examples/journal/routes/article/[slug]/get.rt) |
| 10–12, 14 · scalaires | `ArticleSlug`, `Username`, `PageNumber::new(page)` → `String`, `i32` et validation volontaire | **Garder les types nominaux** pour identités et contraintes. Une confusion entre deux identités échoue au typage. La plage 0…99999 est vérifiée à l'exécution. Encodage et relecture du schéma coûtent du travail à chaque constructeur. Aucun théorème de longueur ne découle du type seul. [bindings.rt](../../src/bindings.rt) |
| 10–12, 14, 26 · raffinements | `ArticleFormTitle` contraint le texte soumis → durcir `ArticleTitle` partout | **Séparer entrée et stockage** lorsqu'une valeur historique reste lisible mais ne doit plus être saisie. Préférer une référence directe quand les contraintes sont identiques. Les types supplémentaires et conversions doivent acheter une vraie différence de domaine. [contract.rt](../../compiler/contract.rt) |
| 13, 27 · liens | `url!(/profile/{name}?{page})` → concaténation ou fonction distincte par verbe | **Garder une macro** et préciser le verbe si les listes peuvent diverger. Le générateur émet les formes qualifiées pour les chemins à plusieurs opérations. Une concaténation reporterait l'encodage sur chaque appelant. Le chemin écrit dans la vue reste à migrer lors d'un renommage. [routes.rt](../../compiler/routes.rt) |
| 44 · identité | `SignedIn`, `Visitor`, `Context`, `Config` → un contexte avec utilisateur facultatif partout | **Garder les signatures spécialisées.** La politique OpenAPI et la génération fournissent l'identifiant aux actions protégées. La signature influe aussi sur l'ouverture d'une session publique. Rendre ce coût visible dans les exemples. `login_url() -> Option<Url>` donne un choix local entre redirection et 401. Le droit de modifier une ligne reste dans le prédicat SQL. |
| 50 · démarrage | `rwf sync` crée l'action absente avec `Failure::Unimplemented` → réécrire tous les squelettes | **Garder la création exclusive.** Le lien physique préserve une création concurrente. Un changement de contrat impose de corriger les signatures existantes à la compilation. [sync.sh](../../tools/sync.sh) |

### SQL, erreurs et exécution

| Décision | Actuel → alternative | Recommandation, garantie et coût |
| --- | --- | --- |
| 07, 17–19 · paramètres | `{input.title}` répété → positions `$1` et liste manuelle | **Garder les chemins de valeurs.** Une seule évaluation, indices par ordre d'apparition, littéraux et commentaires ignorés. Calculer `let address = …` en Rattle pour toute expression. Un parseur d'expressions imbriqué compliquerait les diagnostics et les effets. [sqlgen.rt](../../compiler/sqlgen.rt) |
| 11, 20 · provenance | `author_id = {user.id}` → tous les UUID acceptent `String` | **Conserver la provenance des affectations et comparaisons directes**, avec réemploi des clés étrangères validées compatibles. Le code généré de suppression de commentaire attend `ArticleCommentId, UserId, ArticleSlug`. Une fonction SQL arbitraire perd cette garantie. Les comparaisons via `lower` en sont un exemple concret. Coût de préparation, de catalogue et de dépendance à l'arbre PostgreSQL. |
| 16, 22 · cardinalité | `.await?` sur une clé unique, `.await.optional()?` au login → toujours `Vec` et `.first()` | **Garder l'inférence prudente.** Zéro ligne requise produit `Missing`, traduit selon les réponses déclarées. Une absence métier devient `None`. Le pilote refuse une cardinalité excessive avant commit. Le trait `Optional` existe sur tout `Task<T>`. Il ne prouve pas qu'une requête est singulière et transforme seulement `Missing`. [rwf.rt](../../src/rwf.rt), [postgres.rt](../../native/postgres.rt) |
| 17–20 · projection | `sql!(as ArticleHit, …)` → ligne anonyme puis copie de chaque champ | **Nommer à la frontière publique**, inférer dans la vue. La projection vérifie les origines disponibles et la construction Rattle. Les alias imbriqués comme `"article.author.username"` engagent davantage de noms. Les garder quand ils remplacent une reconstruction complète. |
| 20 · nullabilité | `array_remove(tags, NULL::text)` → supposer tous les éléments présents | **Rendre l'intention visible dans le SQL.** Un tableau non nul peut contenir des NULL. Conserver `Option` dans les jointures externes et pour `NULLIF`. Un `coalesce` qui laisse des alternatives nulles ne suffit pas toujours. Les résultats de fonctions inconnues restent une limite de l'analyse. [cardinality.rt](../../compiler/cardinality.rt) |
| 21, 39 · transaction | `transaction(async { … }).await` → transaction implicite pour chaque action | **Conserver la portée explicite.** Une commande isolée conserve son contrôle. Les groupes imbriqués ont des points de sauvegarde. Une erreur SQL contrôlée invalide la portée même si elle est interceptée. Rendre l'action entière atomique prolongerait les verrous pendant le rendu. Le décodage applicatif d'une ligne après une commande isolée ne doit pas être confondu avec le contrôle pré-commit. [channel.rt](../../host/channel.rt) |
| 21, 39 · asynchronisme | `sql!(…).await?` → insertion automatique de toutes les attentes | **Laisser l'attente dans l'action.** Elle rend visible le point de suspension et la propagation de l'erreur. Le coût du composant asynchrone sous forme de balise est moins visible. Pour une requête coûteuse préférer `let posts = feed(…).await?;` puis `{posts}`. |
| 39 · Coil et pilote | Emprunt par action, état restauré à chaque poll → connexion globale ou pilote sans provenance | **Garder le pilote et le prêt borné.** La signature SQL utilise OID de table et numéro de colonne. La réutilisation exige une connexion au repos et `DISCARD ALL`. Une tâche interrompue libère sa réservation. Le stockage local suppose des workers fixes et conserve un conteneur vide par worker. Le hachage et les fichiers peuvent bloquer. Mesurer avant de déplacer le travail. |
| 40 · charge HTTP | 64 places et rejet 503 → file sans borne | **Garder la limite et les journaux par opération.** Le pool par worker est de `floor(32 / workers)`, les places peuvent donc être inégalement occupées. Les journaux omettent les arguments. Les seuils de la préversion ne constituent pas une capacité garantie. [http.rt](../../host/http.rt) |
| 42 · politiques | `policy::update(if updated.is_some() { 1 } else { 0 })` → preuve de l'action entière | **Conserver les trois fonctions totales.** Zéro, une et plusieurs lignes donnent 404, succès et 500 dans la politique. L'appelant ci-dessus ne fournit que 0 ou 1. Le pilote traite séparément l'excès. La preuve du calcul ne couvre ni l'appartenance, ni la ligne effectivement ciblée, ni la longueur fournie. [policy.rt](../../examples/journal/specs/policy.rt), [tests/policies.sh](../../tests/policies.sh) |

### Formulaires, composants et pages

| Décision | Actuel → alternative | Recommandation, garantie et coût |
| --- | --- | --- |
| 07, 23, 24 · hooks | `validate(ctx, field, &mut text)` et `issue(field, code)` → objet de validation global | **Conserver les fonctions optionnelles.** La première validation du schéma précède le hook, une seconde vérifie la valeur modifiée, le texte non secret soumis reste disponible. L'énumération de champ empêche les fautes de nom, le code d'erreur reste un `&str`. Si les comparaisons de codes prolifèrent, envisager une enum ouverte avec cas inconnu. [input.rt](../../src/input.rt) |
| 24, 26 · saisie et erreurs | `form.email: Control`, `form.secret_password: Feedback` → une seule structure avec `value: Option<String>` | **Garder les deux types.** La valeur du mot de passe n'est pas accessible dans la vue générée, même par erreur. Le mot de passe est disponible à l'action de connexion. Ne rien déduire sur la confidentialité d'un texte que l'application journaliserait elle-même. La différence de nom est un coût acceptable. |
| 25 · unicité | Vérification puis écriture puis recherche du propriétaire en cas d'échec → se fier à la première lecture | **Garder la contrainte SQL et la relecture.** La première lecture améliore le retour utilisateur sans réserver le nom. Le conflit peut venir de l'adresse. L'absence de cause identifiée laisse une erreur de base. Le coût supplémentaire est surtout sur le chemin d'échec. [account.rt](../../examples/journal/model/account.rt) |
| 24, 54–55 · réaffichage | `form.title.or(a.title.into_inner())` → reconstruire la vue à la main dans le POST | **Garder le GET réutilisé.** L'ordre des attributs ne détermine pas le formulaire. L'action cible, la page compatible et le contrôle local guident le rejeu. Plusieurs GET exigent une origine et un chemin compatibles sans ambiguïté. Le GET peut relancer des lectures. Les champs CSRF attendent la session finale. Le HTML brut sort de ce contrat. [forms.rt](../../host/forms.rt), [tests/native_forms.rt](../../tests/native_forms.rt) |
| 15, 34 · rendu | `{title}` et `{children}` → interpolation brute ou préfixe spécial pour un fragment | **Garder la sélection par type.** Texte échappé, structure de `Html` conservée, `Url` vérifié pour les attributs concernés. `Html::trusted` impose une revue locale. Le préambule et les visibilités internes ne constituent pas une isolation du code de l'application. |
| 34 · composants | `<Favorite slug={&slug} … />` → structure de propriétés et trait obligatoires | **Garder les fonctions ordinaires** et les emprunts écrits. Les arguments optionnels absents deviennent `None`, les enfants un `Html`. La résolution d'import et la conversion PascalCase restent un coût du générateur. L'appel direct demeure disponible pour les noms ambigus. [ADR 0001](../adr/0001-view-component-calls.md), [views.rt](../../compiler/views.rt) |
| 32–33 · mises en page | `page.with_title("RWF / Journal")` et imbrication par répertoires → marqueurs de remplacement dans chaque vue | **Garder le calcul par chemin.** Une navigation globale peut conserver le préfixe commun. Un fragment ciblé garde son propre destinataire. Une URL source incertaine exige un document entier. Une page qui change l'adresse doit maintenir sa cohérence avec les layouts. Le premier fragment de tête reste une convention à documenter. [ADR 0004](../adr/0004-shared-layout-navigation.md) |
| 35 · ressources | Références littérales du code → toutes les bibliothèques sur toutes les pages | **Conserver la sélection au build.** L'application évite d'embarquer des dépendances inutilisées. Une URL calculée doit être fournie explicitement et une détection textuelle peut retenir du contenu superflu. [assets.sh](../../tools/assets.sh) |
| 36 · messages | `Message::EnterTitle`, `msg_settings(locale)` → chaînes traduites à la main dans chaque route | **Conserver les clés typées.** La génération compare les signatures et interpole chaque argument une seule fois. Le sélecteur entier gère notamment zéro en français et des valeurs exactes. Le sous-ensemble de MessageFormat oblige à rejeter la syntaxe inconnue. Les libellés encore en anglais dans l'éditeur restent un choix de Journal. [messages.rt](../../compiler/messages.rt) |

### HTTP, OpenAPI et MCP

| Décision | Actuel → alternative | Recommandation, garantie et coût |
| --- | --- | --- |
| 13, 27 · représentation | `F: Format<ArticleDetails>` → deux actions ou un tuple `(Html, ArticleDetails)` | **Garder le trait.** Le corps associé empêche une réponse HTML inconditionnelle au client JSON. Précision sur [DESIGN.md](../../DESIGN.md) après migration async, la fermeture de `respond` est synchrone. [L'article](../../examples/journal/routes/article/[slug]/get.rt) attend les commentaires avant la fermeture, uniquement dans la branche HTML, et construit un vecteur vide pour JSON. Une fermeture future supprimerait cette branche mais imposerait de revoir les captures et signatures. Attendre un second usage. |
| 13, 27 · publication | `F::select(row, \|a\| url!(/article/{a.slug}))` → tester manuellement `Accept` | **Conserver `RedirectOrJson`.** Un seul INSERT. Le client JSON reçoit 201 et le slug, le navigateur une redirection 303. La signature générique est plus longue mais rend le choix de représentation commun aux deux chemins. |
| 28 · erreurs | `Err(Failure::Missing)` et `not_found.rt` → retourner du HTML directement dans chaque action | **Garder le gestionnaire le plus proche.** Un 404 absent du contrat peut devenir 500. Un problème JSON déclaré conserve son contenu. Le document autonome de `error.rt` réduit la dépendance au layout en échec. Coût de la résolution par dossier. |
| 29 · transport | Paramètres typés, tableaux ordonnés, en-têtes groupés → dictionnaire de chaînes | **Conserver les lecteurs spécialisés.** Un scalaire répété est rejeté, les listes gardent l'ordre et les valeurs vides. Les en-têtes normalisés évitent des arguments positionnels supplémentaires. La convention de crochets de `deepObject` doit être symétrique en lecture et en génération. Rejeter les styles sans lecteur. [contracts.sh](../../tests/contracts.sh) |
| 29 · statuts | `Status204` et constructeurs contrôlés pour classe ou défaut → `(u32, body)` | **Garder les variantes par opération.** Un code exact prévaut sur la classe, qui prévaut sur le défaut. La vérification dynamique du nombre demeure nécessaire. Les variantes par média et en-têtes augmentent la taille du code. Garder `Location` dans la redirection. |
| 30 · absence | `Option<Nullable<T>>` → `Option<T>` | **Préserver les trois états quand le contrat l'exige.** Omission, null explicite et valeur concrète doivent survivre au décodage et à l'encodage. La double correspondance coûte une branche, utile pour une modification partielle. Pour un champ requis nullable, seul `Nullable<T>` suffit. [native_json.rt](../../tests/native_json.rt) |
| 31 · symboles et objets | Clé `type` → membre `type_`, objets anonymes nommés localement, dictionnaire `additional` → tout en JSON libre | **Conserver le nom sur le fil et générer un nom Rattle.** Les collisions deviennent des diagnostics. Les dictionnaires typés préservent les clés ouvertes. Un type public stable mérite un schéma nommé, le nom synthétique d'une réponse inline dépend de l'opération et du statut. |
| 31 · unions et intersections | `oneOf` exclusif, `anyOf` avec `Overlap(JsonValue)`, `allOf` intersecté → première branche compatible | **Conserver la validation avant sélection.** La première branche perdrait l'ambiguïté. `Never` exprime un domaine vide même pour un champ omissible. Coût de validation des branches et noms `Case0` sensibles à leur ordre. Traduire en enum métier si ces noms sortent du module HTTP. [contract.rt](../../compiler/contract.rt) |
| 31 · récursion | Indirection ciblée et alias enveloppés → tout placer dans `Box` | **Garder l'analyse de graphe.** Rejeter les cycles sans descente dans une valeur. Une référence récursive finie reste constructible. Les chemins récursifs coûtent des allocations et exigent des limites de validation. [graph.rt](../../compiler/graph.rt) |
| 31 · formats et volume | `Decimal`, `Vec<u8>`, médias distincts → conversion flottante ou texte universel | **Conserver les représentations fidèles.** Le prix est un codec spécifique et des limites explicites. Le plafond de 32 Mio pour le compilateur est distinct du corps HTTP de 1 Mio. Les expressions régulières prises en charge forment un sous-ensemble. Lire [les limites du corpus](../../tests/openapi/README.md) avant de promettre une compatibilité. |
| 31, 44 · accès | Identifiants HTTP par schéma ou session Journal → identité implicite commune | **Préserver la distinction.** Basic et Bearer ne créent pas un utilisateur Journal. Les combinaisons non prises en charge échouent à la génération. Une configuration manquante refuse l'accès. Les opérations avec ces identifiants sont exclues de la sélection MCP. |
| 09, 31, 53 · outils | `vec![McpTool::Article, McpTool::SearchArticles, McpTool::CreateArticle]` → toutes les routes JSON | **Garder la liste explicite.** Une opération supplémentaire requiert une décision locale. Éligibilité du générateur, inscription et autorisation à l'exécution sont trois contrôles distincts. L'adaptateur encode les arguments, transmet session et en-tête CSRF, puis rappelle le chemin HTTP. Ce détour coûte une sérialisation mais évite une seconde logique métier. Les en-têtes d'opération et paramètres profonds sont exclus. [mcp.rt](../../examples/journal/mcp.rt), [rpc.rt](../../src/rpc.rt) |

### Développement, vérification et distribution

| Décision | Actuel → alternative | Recommandation, garantie et coût |
| --- | --- | --- |
| 07–08 · formatage | Positions du générateur et lecteur de secours → deux grammaires autonomes | **Préférer les positions du générateur** et garder le mode local sans Linux. Tester les deux sur chaînes brutes, Unicode, espaces entre texte et liens. La conversion octets vers UTF-16 et la divergence du lecteur de secours restent à surveiller. [formatting.sh](../../tests/formatting.sh) |
| 43, 49, 52 · apprentissage et preuves | Starter manuel ou guidé, simulations et preuves séparées → afficher le même verdict pour tout | **Garder les deux parcours et nommer le niveau de preuve.** Le test rapide ne doit jamais servir des requêtes réseau. Les builds de développement et de livraison vérifient le générateur puis l'application. Le coût de Bazel achète un verdict sur les obligations déclarées. Conserver les contre-exemples de politiques. |
| 45 · migrations | `rwf db check` → lancer les fixtures dans la base de travail | **Garder le cluster privé et la transaction jetable.** Les erreurs sont reproductibles sans toucher aux données existantes. Il faut PostgreSQL local et un utilisateur non root. Les fixtures ne simulent ni volume réel ni migration de données historiques. [db-check.sh](../../tools/db-check.sh) |
| 46, 51 · développement | Arbres propres, labels réutilisés, dernier processus valide → arrêt puis reconstruction sur place | **Garder le remplacement après succès.** La copie et le hachage coûtent du temps mais évitent les fichiers périmés et les interruptions à chaque erreur. Conserver le port réellement attribué. Un redémarrage réussi garde une courte interruption. [rwf](../../rwf), [build.sh](../../tools/build.sh) |
| 41, 47, 48 · distribution | Préversion Linux x86-64, compilateur fixé, outils de construction séparés → promettre un exécutable universel et un export statique | **Maintenir la portée actuelle.** Le serveur, le pilote et le générateur s'écrivent en Rattle. Les outils de build, le navigateur et PostgreSQL restent des prérequis distincts. Un export statique devrait définir le comportement des sessions, écritures et pages personnalisées. Ce travail ne découle pas de la génération d'HTML. |

## Vérifications et reproduction

Six compilations complètes de Journal, chacune avec 28 routes et 23 instructions SQL générées. **143 requêtes HTTP au total**, plusieurs rejouant les mêmes scénarios. Les trois rejets de compilation sont supplémentaires.

| Variante | Requêtes réussies, erreurs attendues incluses | Ce qui a été vérifié |
| --- | ---: | --- |
| `base` | 23 | Version inchangée, recherche, liste MCP, profil, inscription, édition, paramètres |
| `optional` | 24 | Corps facultatif accepté en HTTP, rejeté en MCP |
| `sql+editor+rules` | 23 | Contrôles de compte, profil absent, balises nommées, création et édition valides et invalides |
| `query` | 24 | Ordre OpenAPI inversé, lecture de la structure générée, filtre de la page et du fragment |
| `optional+mcp` | 24 | Premier essai de correction avec la seule condition `!r.optional_json` |
| `optional+mcp+query+sql+editor+rules` | 25 | Ensemble des patches finaux, dont la restriction du correctif MCP au JSON |

Le scénario écrit `"  Texte  "` et `"  Court  "`, contrôle les valeurs préremplies, rejette un corps composé d'espaces, édite le titre et relit le JSON. Résultat attendu et observé pour les trois champs, `"Modifié"`, `"Court"` et `"  A & B  "`. Les contrôles de compte incluent un nom occupé, un e-mail occupé et la conservation de sa propre adresse. Le test vérifie les trois noms d'outils, le corps toujours requis de `createArticle`, le rejet de `deleteComment` et le filtre par auteur.

Sur la variante combinée, trois mutations des sources générées ont échoué à la compilation avec le diagnostic attendu. Un champ inconnu de `HomeQuery` donne `missing`, un slug à la place de l'identifiant de commentaire donne `ArticleCommentId`, un outil de connexion non éligible donne `Login`. Ces mutations contrôlent la frontière du typage après génération.

### Rejouer depuis la racine du worktree

```sh
python3 docs/design-rattle/essais.py base optional sql+editor+rules query optional+mcp optional+mcp+query+sql+editor+rules
```

[essais.py](essais.py) extrait la révision Git `419d449` dans un répertoire temporaire du worktree et y applique les patches. Un clone superficiel doit contenir cette révision. Les noms séparés par `+` forment une seule application. Chaque application dispose de sa base vierge avec migrations et fixtures. Le générateur compilé est réutilisé à sources identiques durant la commande. [replay.py](replay.py) utilise uniquement `--request`. Le rejeu utilise la version finale du patch MCP pour toutes les variantes qui le citent.

Prérequis de cet essai local, Python 3 avec PyYAML, Bash, jq, patch, curl, OpenSSL, tar et Docker avec les images locales `postgres:17` et `rattle-candidate:0.1`. Les variables `POSTGRES_IMAGE` et `RATTLE_IMAGE` acceptent d'autres noms locaux compatibles. Le script ne télécharge aucune image. Le montage de travail est le seul répertoire temporaire partagé. Les deux conteneurs partagent un espace réseau sans accès externe, avec PostgreSQL sur la boucle locale. [coil.sh](../../tools/coil.sh) récupère depuis l'hôte l'archive publique épinglée et vérifie son empreinte dans le cache temporaire. L'empreinte du compilateur Linux x86-64 est vérifiée contre celle de DESIGN.md. Le nom de l'image locale ne garantit pas son identité complète avec celle de CI.

**Limites.** La compilation directe par [tests/compile.sh](../../tests/compile.sh) emploie `--unproved`. Aucun verdict Bazel ou AnTT nouveau. Aucun serveur HTTP, navigateur, test de charge, course d'inscription, corpus OpenAPI complet ou mesure de performance. Les essais groupés vérifient la coexistence des changements, sans isoler le coût de chaque modification. Les patches ne modifient aucun contrat publié.
