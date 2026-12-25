# Sessions chiffrées, connexion OIDC et délégation OAuth dans RWF

Camille publie dans Journal. Qui signe l’article ? Le compte local porté par son cookie de session chiffré. Se connecter auprès d’un fournisseur, autoriser Journal à importer un article et autoriser un agent à publier pour Camille sont trois décisions différentes.

## Sessions locales chiffrées (`rwf_session`)

Les sessions RWF utilisent un cookie stateless chiffré et authentifié en **ChaCha20-Poly1305** (`coil::cipher`), sur le modèle de `clientsession` dans IHP : aucune table de sessions en base et aucune requête PostgreSQL par requête HTTP ni écriture sur les `GET` anonymes.

- Définir `RWF_SESSION_KEY` dans l’environnement en déploiement (clé dérivée via HKDF-SHA-256).
- En développement local (`rwf dev` ou `--request`), si `RWF_SESSION_KEY` est absente, RWF crée automatiquement `.rwf_session_key` (ou `RWF_SESSION_KEY_FILE`) pour conserver la session entre redémarrages.
- Le cookie porte `HttpOnly; SameSite=Lax; Max-Age=2592000` (30 jours), plus `Secure` lorsque `RWF_OAUTH_ORIGIN` ou `RWF_ORIGIN` commence par `https://`.

## Ajouter des routes OAuth / OIDC dans son `openapi.yaml`

RWF ne réserve aucune route cachée et n’impose aucun nom d’URL : l’application choisit ses propres routes dans `openapi.yaml` et appelle les helpers `oauth::*`. Journal donne un exemple complet avec [openapi.yaml](../examples/journal/openapi.yaml), [routes/auth/google/post.rt](../examples/journal/routes/auth/google/post.rt), [routes/auth/google/callback/get.rt](../examples/journal/routes/auth/google/callback/get.rt), [auth.rt](../examples/journal/auth.rt), la [page de connexion](../examples/journal/routes/login/get.rt) et [Migrations/000_journal_schema.sql](../examples/journal/Migrations/000_journal_schema.sql).

1. **Déclarer les routes dans `openapi.yaml`** : une route `POST` (corps `EmptyForm`, protégée automatiquement par CSRF) et une route `GET` de retour (callback).
2. **Afficher son propre formulaire HTML** sur la page de connexion (avec `hx-boost="false"`, habillage libre, masqué si `!oauth::configured(&Provider::google())`) :

```rust
if oauth::configured(&Provider::google()) {
    html! {
      <form method="post" action={url!(/auth/google)} hx-boost="false">
        <button type="submit">"Continuer avec Google"</button>
      </form>
    }
}
```

3. **Démarrer le flux dans la route `POST`** avec `oauth::begin(provider, url!(...))` :

```rust
pub async fn action(_ctx: Context, _input: EmptyForm) -> Action<StartGoogleLoginResponse> {
    match oauth::begin(Provider::google(), url!(/auth/google/callback)).await {
        Ok(redirect) => Ok(StartGoogleLoginResponse::Status303(redirect)),
        Err(OAuthError::Forbidden) => Ok(StartGoogleLoginResponse::Status403(String::new())),
        Err(OAuthError::BadRequest) => Ok(StartGoogleLoginResponse::Status400(String::new())),
    }
}
```

4. **Vérifier le retour dans la route `GET`** avec `oauth::login(provider, url!(...))`, puis appliquer sa propre règle métier :

```rust
pub async fn action(_ctx: Context) -> Action<GoogleCallbackResponse> {
    match oauth::login(Provider::google(), url!(/auth/google/callback)).await {
        Ok((identity, _)) => Ok(GoogleCallbackResponse::Status303(
            crate::auth::sign_in_identity(identity).await?,
        )),
        Err(OAuthError::Forbidden) => Ok(GoogleCallbackResponse::Status403(String::new())),
        Err(OAuthError::BadRequest) => Ok(GoogleCallbackResponse::Status400(String::new())),
    }
}
```

Dans Journal, [auth.rt](../examples/journal/auth.rt) recherche le couple exact `(issuer, subject)` dans `journal_logins` et renvoie `Redirect::SignIn(row.user_id, url!(/))` uniquement s’il existe. Un compte inconnu retourne sur `/login` sans session authentifiée. Ne jamais associer automatiquement deux comptes par email.

### Configuration serveur

Les applications qui appellent `oauth::*` compilent le client OAuth/OIDC directement dans l’exécutable Rattle en liant `libcurl` (backend OpenSSL) et OpenSSL 3 (`libcrypto`) via [native/oauth_crypto.c](../native/oauth_crypto.c), recensé dans `app.verdict.axioms`. Les applications sans `oauth::*` conservent leur compilation Rattle pure sans dépendance native.

| Configuration | Valeur |
| --- | --- |
| `RWF_SESSION_KEY` | Secret serveur pour chiffrer les cookies `rwf_session` et `rwf_oauth` (sinon `.rwf_session_key` en dev). |
| `RWF_OAUTH_ORIGIN` | Origine exacte du site sans slash final. HTTPS, ou HTTP uniquement sur `127.0.0.1` et `localhost` en laboratoire. |
| `RWF_GOOGLE_ID`, `RWF_GOOGLE_SECRET` | Identifiants du client Web Google |
| `RWF_MICROSOFT_ID`, `RWF_MICROSOFT_SECRET`, `RWF_MICROSOFT_TENANT` | Client Web Microsoft Entra, locataire unique identifié par son UUID en minuscules |
| `RWF_<NOM>_ID`, `RWF_<NOM>_SECRET` | Autre fournisseur (`Provider::oidc("nom", ...)` ou `Provider::oauth("nom", ...)`). |

Enregistrer chez chaque fournisseur exactement `<origine><chemin_callback>` (ex. `http://127.0.0.1:8000/auth/google/callback`). Chaque fournisseur doit avoir son propre chemin de retour. Les modes Microsoft `common`, `organizations` et `consumers` sont exclus de ce profil.

### Délégation OAuth et renouvellement hors ligne

| Helper | Session requise | Usage |
| --- | --- | --- |
| `oauth::login(Provider::google(), cb)` | Anonyme (`Context`) | Connexion OIDC seule (`access == None`) |
| `oauth::login(Provider::google().with_scopes("..."), cb)` | Anonyme (`Context`) | Connexion OIDC + jeton délégué (`Some(Access)`) |
| `oauth::delegate(Provider::microsoft().delegate("User.Read"), cb)` | Connectée (`SignedIn`) | Délégation sur fournisseur OIDC |
| `oauth::delegate(Provider::oauth("archives", "https://...", "files.read"), cb)` | Connectée (`SignedIn`) | Délégation OAuth 2.0 pur (découverte RFC 8414) |
| `oauth::renew(provider.offline(), refresh_token)` | N/A (appel serveur) | Renouvellement `grant_type=refresh_token` |

Pour la délégation, déclarer les routes avec `security: [{Session: []}]` dans `openapi.yaml` afin d’obtenir `SignedIn`. Pour l’accès hors ligne, ajouter `.offline()` (Google reçoit `access_type=offline`, les autres fournisseurs OIDC reçoivent `offline_access` et `prompt=consent`). `oauth::renew` conserve l’ancien jeton de renouvellement si le fournisseur ne le fait pas tourner et rejette toute réduction de scopes. Aucun jeton délégué ne doit entrer dans un cookie, une vue ou une réponse MCP.

## Garanties et limites

- **Cookies AEAD séparés par domaine (`AAD`)** : `rwf_session` (`AAD = rwf_session:v1`) et `rwf_oauth` (`AAD = rwf_oauth:v1`, durée 5 min) utilisent `ChaCha20-Poly1305` avec nonce aléatoire de 96 bits. Le cookie `rwf_oauth` est lié au CSRF de la session courante, au fournisseur, à l’émetteur, au `client_id`, au chemin de callback exact, aux scopes, au `state`, au `nonce` et au `code_verifier`. Il est effacé (`Max-Age=0`) dès le callback ; une déconnexion ou une rotation de session invalide tout cookie `rwf_oauth` antérieur.
- **Limites des cookies stateless** : comme dans IHP `clientsession`, un cookie `rwf_session` volé reste valide jusqu’à son expiration `e` tant que la clé n’a pas tourné ; l’unicité d’un échange de code concurrent repose sur le caractère à usage unique du `code` chez le fournisseur (RFC 6749 §4.1.2).
- **Durcissement protocole et transport** : [host/federation.rt](../host/federation.rt) et [host/oidc.rt](../host/oidc.rt) imposent PKCE S256, `Host`/`Origin`, refus de `HX-Request`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, rejet des paramètres dupliqués ou interdits (`error`, `access_token`, `refresh_token`, `id_token`), contrôle `iss` (RFC 9207) et profil RS256 strict (`alg=RS256`, pas de `crit`/`b64`/`jku`/`jwk`/`x5u`, clé unique par `kid`, audience unique, `azp`, `nonce`, `exp`, `nbf`, `iat` ≤ 5 min, `at_hash`). La frontière C [native/oauth_crypto.c](../native/oauth_crypto.c) impose libcurl sur OpenSSL, HTTPS uniquement, TLS ≥ 1.2, vérification des certificats/hôtes, aucune redirection, aucun proxy, 1 Mio max et réponse 200 JSON / JWK Set.

## Tests hors réseau

- `bash tests/oauth.sh` teste hors réseau les cookies AEAD (`rwf_session`, `rwf_oauth`, rejet falsification/mauvaise clé/expiration/isolation AAD), les routes OpenAPI de Journal (`/auth/google`, `/auth/microsoft`) et un ensemble complet de routes OIDC + RFC 8414 + renouvellement contre [tests/oauth_provider.py](../tests/oauth_provider.py) sur `127.0.0.1` avec une CA éphémère passée via `SSL_CERT_FILE`.
- `bash tests/oidc.sh` exécute le modèle pédagogique Rattle ([tests/oidc/main.rt](../tests/oidc/main.rt)) sans réseau ni base de données.
