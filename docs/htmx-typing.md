# Typage de HTML et HTMX dans RWF

## Comportement après correction

Dans Journal, la même destination peut servir à afficher le formulaire de connexion et à envoyer les identifiants. Le code suivant conserve les attributs HTML habituels.

```rust
let login = url!(/login);
html! {
    <a href={login.clone()}>Connexion</a>
    <form action={login} method="post"><input name="email" /></form>
}
```

Remplacer le lien par `<button hx-delete={login.clone()}></button>` échoue au typage. La forme directe `hx-delete={url!(/login)}` échoue dès l’expansion de la macro car la règle DELETE manque. Le [générateur](../compiler/links.rt) associe aux URL les opérations compatibles avec leurs paramètres. Les [attributs](../src/rwf.rt) vérifient ensuite les capacités requises.

| Usage | Contrôle |
| --- | --- |
| `href`, `hx-push-url`, `action` | GET pour les liens et les formulaires par défaut, POST avec `method="post"` ou `"POST"`. |
| `hx-get`, `hx-post`, `hx-delete`, `hx-put`, `hx-patch` | Méthode de l’attribut et paramètres de l’opération. Un échange par défaut exige une réponse HTML ou une redirection 303. |
| `hx-swap="none"` | L’opération doit exister. Une réponse vide 204 convient. |
| `hx-select` avec remplacement | L’opération doit proposer du HTML. Une redirection seule ne fournit aucun fragment. |
| `hx-select="#id"` avec `url!` direct | Le générateur cherche l’identifiant dans le fichier de la route de réponse et les modules partagés. |
| `hx-target="#id"` | Le générateur vérifie si l’application déclare cet identifiant. Le navigateur vérifie la présence de la cible au moment de la requête. |

### Limites

- Les capacités concernent les expressions typées. Les attributs littéraux, le HTML de confiance, les attributs hérités et les changements par script peuvent sortir du contrôle. Employer une méthode de formulaire littérale et placer les directives sur le même élément. Les en-têtes et le corps soumis restent contrôlés à l’exécution.
- Une URL sans attribut choisit l’opération d’après la première clé de requête si elle est distinctive. En cas d’ambiguïté, GET reste prioritaire. Deux signatures de paramètres différentes peuvent demander la forme directe pour inférer le bon type. Pour conserver uniquement la possibilité de naviguer vers une page HTML, `.page()` produit un `Url`. Voir [la redirection de Journal](../examples/journal/routes/articles/post.rt) et [l’action générique d’un champ](../examples/journal/components/account_field.rt).
- L’analyse d’identifiants constitue un contrôle de cohérence des sources. Un identifiant dynamique dans le fichier concerné empêche de conclure à son absence. Un identifiant déclaré mais jamais rendu peut passer. Un identifiant injecté par JavaScript peut demander un sélecteur dynamique. Les sélecteurs CSS composés et les correspondances multiples restent à tester dans le DOM.
- La représentation est vérifiée à partir du contrat. Les en-têtes de négociation, le statut effectif et le HTML produit peuvent varier. Le cas d’une réponse JSON contenant du balisage exige de garder cette distinction en tête.
- Un formulaire uniquement muni de `hx-post` ne reçoit toujours pas les règles automatiques de `method="post" action={...}`. Conserver ces deux attributs pour profiter de la validation de RWF et du comportement natif.

## Témoin au commit `419d449`

Dans [Journal](../examples/journal/openapi.yaml), `/login` accepte GET et POST. Le [test isolé](../tests/htmx.sh) reproduit ces deux méthodes dans le Starter, avec un formulaire simplifié. Il ajoute une route de test `/items` où GET accepte `page` et DELETE accepte `force`, et une route `/api` qui ne déclare que du JSON.

| Cas | Observation | Où la garantie s’arrête |
| --- | --- | --- |
| `href` et `hx-get` avec `url!` | Tous deux refusent un booléen dans le segment texte ou le paramètre entier. | Le [générateur](../compiler/routes.rt) choisit GET par défaut si la route le permet. |
| `url!(DELETE /login)` | Rattle refuse cet appel. | `hx-delete={url!(/login)}` compile et produit `hx-delete="/login"`. La méthode de l’attribut ne participe pas au choix de la règle de macro. |
| `hx-delete={url!(/items?page={2_i32})}` | Rendu en `hx-delete="/items?page=2"`. | Le paramètre a été contrôlé pour GET. |
| Expressions dans les attributs | `action`, `hx-post` et `hx-delete` refusent un `String`. `hx-put` accepte un `String` arbitraire. | Dans [attr!](../src/rwf.rt), PUT et PATCH passent par le cas texte générique. Les littéraux ont leur propre règle. Un `Url` déjà calculé ne conserve aucune méthode. |
| Formulaire | Un formulaire classique peut viser en POST une route qui offre seulement GET. | [La liaison](../host/forms.rt) recherche `method="post"` et `action` au rendu. Le serveur lit les données reçues séparément. |
| Représentation | Une réponse HTML refuse `String` et la réponse JSON du test refuse `Html`. Un `hx-get` vers `/api` compile. | [La négociation HTTP](../host/host.rt) tient compte de la route et de Accept. Le déclencheur ignore le type de la réponse. |
| Sélecteurs | `hx-target={false}` échoue. Deux sélecteurs textuels absents compilent. | La cible appartient au DOM courant. La sélection porte sur la réponse. Le type `Html` ne décrit ni la présence ni l’unicité des éléments. |

Le [test de rendu](../tests/htmx.rt) utilise les macros de RWF et les types générés. Les sources du test sont ajoutées après génération. Il ne valide donc pas la transformation des composants. Les actions supplémentaires sont des squelettes. Le rejeu utilise `--request` sur l’entrée standard, sans serveur en écoute.

## Vérifications HTTP

La même action `GET /hello/Ada` rend une page complète avec `Accept: text/html`, puis le fragment `<h1 id="greeting">Hello, Ada!</h1>` avec `HX-Request: true`. Avec ce même en-tête HTMX et `Accept: application/json`, elle renvoie `{"name":"Ada"}`. Un client peut toujours envoyer `DELETE /login` directement. Le serveur répond 405.

Un essai local complémentaire a compilé un sous-ensemble de Journal avec ses vraies vues de connexion, inscription, édition et formulaire de commentaire. Les domaines PostgreSQL ont été remplacés par des scalaires de test et les actions manquantes générées. Renommer `comment-form` dans la vue de réponse a fait échouer la génération sur un lien de test reproduisant celui de Journal. Ce contrôle ne couvre pas la compilation de Journal avec sa base.

## Preuves et navigateur

[Le compilateur de test](../tests/compile.sh) emploie `build --unproved`. Une erreur de typage ou une assertion de rendu ne constitue pas un théorème AnTT. Les [spécifications de Journal](../examples/journal/specs/lib.antt) décrivent les résultats de `status`, `update` et `draft` selon un nombre de lignes ou une taille. La présence d’un attribut HTMX ne change pas ces énoncés. Ils ne relient pas un clic, la requête émise et le DOM après échange.

## Vérifications dans Chrome

[Le test navigateur](../tests/htmx_browser.sh) exécute HTMX 2.0.11 et les gestionnaires RWF dans un profil temporaire. Lancer `bash tests/htmx_browser.sh` avec Chrome, Node.js, jq et les outils de téléchargement du dépôt. Le serveur local fournit des réponses fixes. Il contrôle l’en-tête HX-Request et le verbe DELETE. Ce test isole le client de la négociation du serveur RWF.

| Scénario | Requêtes | Résultat observé |
| --- | ---: | --- |
| Sélection de `#part` | 1 | Seul le fragment sélectionné apparaît. |
| `hx-select="#absent"` | 1 | HTTP 200, la cible est vidée avec le remplacement par défaut. |
| `hx-target="#absent"` | 0 | Événement `htmx:targetError`, contenu initial intact. |
| HTTP 200, `application/json` | 1 | Une chaîne JSON contenant `<i>data</i>` crée un élément `i` dans le DOM. |
| DELETE, `hx-swap="none"` | 1 | HTTP 204, contenu initial intact. |

La [décision sur les représentations](adr/0006-check-html-representations.md) évite le cas JSON quand une interaction attend du HTML. Une réponse de navigation mérite un traitement distinct. Dans Journal, la [suppression d’un article](../examples/journal/routes/article/[slug]/delete.rt) déclare 303 et 204. Pour la redirection du navigateur en mode HTMX, [le serveur](../host/host.rt) émet un 200 vide et un en-tête HX-Location. Cette branche a été vérifiée par lecture du code.

Le rendu d’un champ caché ne suffit pas pour conclure sur la transmission du jeton, car [le code navigateur](../browser/rwf-htmx.mjs) peut également ajouter un en-tête.

## Reproduction

Dans un environnement Linux x86-64 avec Bash 4.3+, les outils du Starter et `RATTLE_ROOT` configuré, exécuter depuis la racine du dépôt.

```bash
(
  set -eu
  root=$PWD
  tmp=$(mktemp -d "$root/.htmx-XXXXXXXX")
  trap 'rm -r "$tmp"' EXIT
  export RWF_ASSET_CACHE="$tmp/cache"
  bash tools/stage.sh generator "$tmp/gen"
  bash tools/stage.sh app "$tmp/app" "$root/starter" "$root/starter"
  bash tests/htmx.sh --prepare "$tmp/app"
  (cd "$tmp/gen" && bash "$root/tests/compile.sh" generator)
  bash tests/htmx.sh --run "$tmp/app" "$tmp/gen/generator"
)
```

Le test vérifie que le segment `a/b` donne `a%2Fb` dans les deux liens et compte les règles, champs requis et jetons cachés. Sur trois formulaires, seuls les deux portant `method` et `action` reçoivent ces ajouts, que le boost soit actif ou désactivé. Trois mutations de sélecteurs sont vérifiées par le générateur. Les 26 mutations de typage sont compilées séparément, puis la source valide est recompilée.

## Expérience sur l’inférence de la méthode

[Décision de syntaxe](adr/0005-infer-url-method.md) · [Modèle Rattle indépendant](../tests/htmx_inference.rt) · [Essai exécutable](../tests/htmx_inference.sh)

Exécuter `bash tests/htmx_inference.sh` dans le même environnement Rattle. Le modèle remplace les attributs par leurs fonctions consommatrices et représente un sous-ensemble des règles OpenAPI à la main. Il teste le typage. La sérialisation des paramètres, la génération des règles et le navigateur restent en dehors de ce modèle.

- **Choisir une seule méthode par valeur.** Rattle infère GET quand on crée une variable avant de la transmettre à un lien. La même variable transmise ensuite à un formulaire POST provoque un conflit. Si on lit seulement le texte avec `as_str()`, Rattle demande une annotation. [Le test PDF](../tests/openapi/requests/routes/pdf/get.rt) est un exemple réel de lecture sans requête.
- **Conserver les méthodes compatibles avec les paramètres fournis.** Le lien et le formulaire partagent une destination `/login` qui accepte GET et POST. DELETE échoue même après passage par une variable. Une destination `/items` accepte GET et DELETE dans le contrat de test. L’ajout de `page` réserve la destination à GET et celui de `force` à DELETE.
- **Choisir entre plusieurs destinations.** [Journal](../examples/journal/components/feed.rt) construit des liens différents selon la source du flux. Deux chemins ayant le même type peuvent partager les branches de l’expression. Si les deux chemins proposent une page HTML mais ont des capacités différentes, la correction permet de les ramener au type commun `Url` avec `.page()`.
