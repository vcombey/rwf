# Client mail transactionnel dans RWF (`mail::*`)

> Document de design issu de la revue d'architecture (voir aussi [ADR 0009](adr/0009-mail-client.md)).

Le client mail de RWF s'inspire directement d'`ihp-mail` (emails typés dans `mail/`, corps HTML rédigé avec le moteur de vues natif, variante texte brut générée automatiquement, parité MIME complète, envoi direct `async`), tout en respectant les principes de RWF : pas de trait cérémonieux là où une fonction pure suffit, configuration explicite par variables d'environnement, comportement *fail-closed*, règles de sécurité prouvées dans [native/rules.rt](../native/rules.rt) et dépendance C conditionnelle dans [tools/stage.sh](../tools/stage.sh).

## 1. Philosophie : ce qu'on reprend d'IHP et ce qu'on adapte à RWF

| Aspect | IHP (`ihp-mail`) | RWF (`mail::*`) |
| --- | --- | --- |
| Définition d'un mail | `struct` + instance `BuildMail` | Fonction pure dans `mail/*.rt` retournant `Mail` (builder fluent, sans trait) |
| Rendu HTML | `[hsx\|...\|]` | `html!` + `url!` + composants Rattle (`<MailLayout>`) + `msg_*(locale)` |
| Variante `text/plain` | Auto-générée si omise (strip HTML) | Auto-générée si `.text(...)` est omis, en préservant les URLs des liens |
| Liens dans les emails | URLs complètes via `urlTo` | `url!(/...)` normal, résolu automatiquement avec `RWF_ORIGIN` (*fail-closed* si absent) |
| Parité MIME | `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `html`, `text`, `headers`, `attachments` | Identique dès la v1, avec bornes de taille et anti-injection prouvées |
| Configuration | `Config/Config.hs` | Variables `RWF_MAIL_*` + `RWF_MAIL_FROM` par défaut (comme `RWF_OAUTH_*`) |
| Backends v1 | `Sendmail`, `SMTP`, `SES`, `SendGrid` | `smtp` (SMTPS/STARTTLS + loopback dev), `resend` (HTTPS JSON), sinks `file` / `memory` / `log` |
| Exécution | `sendMail` direct | `mail::send(mail).await -> Result<Sent, MailError>` (hors reactor Coil) |

## 2. Surface API côté application (`#![dialect(Rattle)]`)

Les emails d'une application vivent par convention dans un dossier `mail/` (ex. `mail/layout.rt`, `mail/welcome.rt`). Aucune magie compilateur supplémentaire n'est ajoutée : `mail/` est un module Rattle ordinaire.

### Types publics

```rust
pub struct Address { /* champs privés */ }
impl Address {
    /// Valide une adresse simple ("camille@example.com").
    pub fn new(email: &str) -> Result<Self, MailError>;
    /// Valide une adresse avec nom d'affichage ("Camille", "camille@example.com").
    pub fn named(name: &str, email: &str) -> Result<Self, MailError>;
    /// Parse "camille@example.com" ou "Camille <camille@example.com>".
    pub fn parse(raw: &str) -> Result<Self, MailError>;
    pub fn email(&self) -> &str;
    pub fn name(&self) -> Option<&str>;
}

pub struct Attachment { /* champs privés */ }
impl Attachment {
    pub fn new(name: &str, content_type: &str, content: Vec<u8>) -> Result<Self, MailError>;
}

pub struct Mail { /* champs privés */ }
impl Mail {
    /// Crée un mail avec un destinataire initial et un sujet.
    /// L'expéditeur par défaut vient de RWF_MAIL_FROM sauf appel à `.from(...)`.
    pub fn new(to: Address, subject: impl Into<String>) -> Self;
    pub fn from(self, sender: Address) -> Self;
    pub fn to(self, recipient: Address) -> Self;
    pub fn cc(self, recipient: Address) -> Self;
    pub fn bcc(self, recipient: Address) -> Self;
    pub fn reply_to(self, address: Address) -> Self;
    pub fn html(self, body: Html) -> Self;
    pub fn text(self, body: impl Into<String>) -> Self;
    pub fn header(self, name: impl Into<String>, value: impl Into<String>) -> Self;
    pub fn attach(self, attachment: Attachment) -> Self;
}

pub struct Sent {
    pub message_id: String,
}

pub enum MailError {
    /// Aucun transport configuré (RWF_MAIL_TRANSPORT absent) ou RWF_MAIL_FROM manquant.
    Unconfigured,
    /// Un lien relatif (/...) apparaît dans le HTML alors que RWF_ORIGIN est absent.
    MissingOrigin,
    /// Adresse, en-tête (CRLF ou réservé), corps vide ou limite de taille invalide.
    Invalid(String),
    /// Le serveur SMTP (4xx/5xx) ou l'API Resend (4xx/5xx) a rejeté le message.
    Rejected(u16, String),
    /// Erreur réseau, DNS, TLS ou timeout.
    Transport(String),
    /// Le pool de workers d'envoi est saturé (backpressure bornée).
    Overloaded,
}

pub fn configured() -> bool;
pub fn build(mail: &Mail) -> Result<RenderedMail, MailError>;
pub async fn send(mail: Mail) -> Result<Sent, MailError>;
```

### Exemple d'utilisation (« comme une vue RWF »)

```rust
// examples/journal/mail/layout.rt
#![dialect(Rattle)]
use crate::rwf::*;

pub fn mail_layout(title: &str, children: Html) -> Html {
    html! {
      <html>
        <head><meta charset="utf-8" /><title>{title}</title></head>
        <body style="font-family: system-ui, sans-serif; color: #111; line-height: 1.5;">
          <main style="max-width: 600px; margin: 0 auto; padding: 24px;">
            <header style="border-bottom: 1px solid #e5e7eb; padding-bottom: 12px; margin-bottom: 20px;">
              <strong>{"Journal"}</strong>
            </header>
            {children}
          </main>
        </body>
      </html>
    }
}
```

```rust
// examples/journal/mail/welcome.rt
#![dialect(Rattle)]
use crate::rwf::*;
use crate::generated::*;
use crate::mail::layout::mail_layout;

pub fn welcome(username: &str, to: mail::Address, locale: &str) -> mail::Mail {
    let subject = msg_welcome_mail_subject(locale);
    mail::Mail::new(to, &subject)
        .html(html! {
          <MailLayout title={&subject}>
            <h1>{msg_welcome_mail_heading(locale, username)}</h1>
            <p>{msg_welcome_mail_body(locale)}</p>
            <p>
              <a href={url!(/editor)}>{msg_write_article(locale)}</a>
              {" · "}
              <a href={url!(/settings)}>{msg_settings(locale)}</a>
            </p>
          </MailLayout>
        })
}
```

```rust
// Dans examples/journal/routes/register/post.rt (après commit de l'utilisateur)
if mail::configured() {
    if let Ok(to) = mail::Address::named(input.username.as_str(), input.email.as_str()) {
        if let Err(err) = mail::send(crate::mail::welcome(input.username.as_str(), to, &ctx.locale)).await {
            // L'inscription est déjà enregistrée : on journalise l'échec sans bloquer la connexion.
            eprintln!("welcome mail failed: {err:?}");
        }
    }
}
```

Ce cas d'usage montre l'intérêt de retourner `Result<Sent, MailError>` plutôt qu'un `Task<()>` opaque : une route d'inscription peut décider que l'échec d'un mail de bienvenue n'annule pas la création du compte, tandis qu'une route de réinitialisation de mot de passe peut renvoyer une erreur explicite à l'utilisateur.

## 3. Rendu HTML, résolution des URLs et `text/plain` automatique

### Résolution des URLs relatives (`RWF_ORIGIN`)
Dans un mail construit avec `html!`, l'auteur écrit `<a href={url!(/settings)}>` ou `<img src="/static/logo.png">` exactement comme dans une route web. Lors de `mail::build` / `mail::send` :

1. Le moteur parcourt les attributs `href="..."` et `src="..."` du HTML rendu.
2. Si une valeur commence par `/` (et non `//`) :
   - RWF lit `RWF_ORIGIN` (repli sur `RWF_OAUTH_ORIGIN` si défini, normalisé sans slash final).
   - L'origine doit être `https://...`, ou `http://127.0.0.1[:port]` / `http://localhost[:port]` en développement local (même règle que `oauth::`).
   - Si aucune origine valide n'est configurée, `mail::build` et `mail::send` échouent immédiatement avec **`MailError::MissingOrigin`** (y compris en mode capture `file`/`memory`, afin de détecter l'oubli dès le développement).
   - Sinon, `/settings` devient `https://journal.example/settings`.
3. Les URLs déjà absolues (`https://`, `http://`, `mailto:`, `cid:`, `#ancre`) sont laissées intactes. Les chemins relatifs ambigus (`//...`) ou schémas dangereux (`javascript:`) sont rejetés avec `MailError::Invalid`.

### Génération automatique de `text/plain`
Comme dans IHP, si `.text(...)` n'est pas fourni mais `.html(...)` l'est, RWF génère automatiquement la variante texte brut :
- Ignore les blocs `<head>`, `<style>` et `<script>`.
- Transforme `<br>`, `</p>`, `</div>`, `</h1..6>`, `</tr>`, `</li>` en sauts de ligne propres (en évitant les lignes vides multiples excessives).
- Préserve les liens `<a href="URL">Texte</a>` sous la forme `Texte (URL)` (ou `URL` seul si le texte est identique à l'URL), afin que les boutons de confirmation ou d'action restent utilisables dans les clients texte brut.
- Décode les entités HTML standard (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`) et normalise les espaces.
- Si ni `.html(...)` ni `.text(...)` n'est défini, `mail::build` renvoie `Err(MailError::Invalid("empty body"))`.

## 4. Encodage MIME & invariants de sécurité (`native/rules.rt`)

### Construction MIME en Rattle pur (`host/mail_mime.rt`)
- **En-têtes standard** : `From`, `To`, `Cc` (si non vide), `Reply-To` (si présent), `Subject`, `Date` (RFC 5322 UTC), `Message-ID` (`<uuid@domaine-from>`), `MIME-Version: 1.0`.
- **Encodage RFC 2047** : tout `Subject`, nom d'affichage d'`Address` ou nom de pièce jointe contenant des octets non-ASCII est encodé en `=?UTF-8?B?...?=` replié proprement.
- **Isolation de `Bcc`** : les adresses `Bcc` ne sont **jamais** sérialisées dans les en-têtes MIME. Elles sont transmises uniquement comme destinataires d'enveloppe SMTP (`RCPT TO`) ou dans le champ JSON `bcc` de Resend.
- **Structure des parties** :
  - Texte seul, sans pièces jointes → `text/plain; charset=utf-8` (`Content-Transfer-Encoding: base64` ou `quoted-printable`).
  - HTML (+ texte auto ou explicite), sans pièces jointes → `multipart/alternative` (`text/plain` d'abord, `text/html` ensuite).
  - Avec pièces jointes → `multipart/mixed` contenant le corps (`multipart/alternative` ou `text/plain`) suivi de chaque `Attachment` (`Content-Disposition: attachment; filename="..."`, `Content-Transfer-Encoding: base64`, lignes de 76 colonnes).
- **Fins de ligne & dot-stuffing** : toutes les lignes MIME sont terminées par `\r\n`, et pour SMTP toute ligne commençant par `.` est échappée en `..` (RFC 5321 §4.5.2).

### Règles totales vérifiées par AnTT (`native/rules.rt`)
Les décisions de sécurité critiques sont isolées dans [native/rules.rt](../native/rules.rt) (`#![total]`) et accompagnées de leurs preuves dans `native/proofs/` :
- `mail_header_value_safe` : prouve l'absence de `\r`, `\n` et `\0` (impossible d'injecter un nouvel en-tête).
- `mail_header_name_allowed` : valide la syntaxe token RFC 5322 et rejette tout en-tête réservé (`from`, `to`, `cc`, `bcc`, `subject`, `date`, `message-id`, `mime-version`, `content-type`, `content-transfer-encoding`, `reply-to`, `return-path`, `received`).
- `mail_smtp_tls_allowed(use_tls, is_loopback)` : prouve que `use_tls == false` n'est accepté que lorsque `is_loopback == true`.
- `mail_origin_allowed(is_https, is_loopback)` : prouve que `http://` n'est accepté que sur loopback (`127.0.0.1` / `localhost`).
- `mail_limits_ok(recipients, attachments, total_bytes)` : garantit des bornes dures (≤ 50 destinataires `to + cc + bcc`, ≤ 10 pièces jointes, ≤ 10 Mio de contenu total avant encodage).

## 5. Configuration par variables d'environnement (`RWF_MAIL_*`)

| Variable | Rôle |
| --- | --- |
| `RWF_MAIL_TRANSPORT` | Transport actif : `smtp`, `resend`, `file`, `memory`, ou `log`. Absent → `mail::configured() == false` (*fail-closed*). |
| `RWF_MAIL_FROM` | Expéditeur par défaut (`"Journal <noreply@example.com>"` ou `"noreply@example.com"`). Surchargeable via `.from(...)`. |
| `RWF_ORIGIN` | Origine du site sans slash final (`https://...`, ou `http://127.0.0.1:...` / `http://localhost:...` en dev). Repli sur `RWF_OAUTH_ORIGIN` si absent. |
| `RWF_MAIL_SMTP_URL` | URL SMTP : `smtps://host:465`, `smtp+starttls://host:587`, ou `smtp://127.0.0.1:1025` (plain autorisé uniquement sur loopback). |
| `RWF_MAIL_SMTP_USERNAME`, `RWF_MAIL_SMTP_PASSWORD` | Identifiants SMTP optionnels (jamais mis dans l'URL, transmis via `CURLOPT_USERNAME` / `CURLOPT_PASSWORD`). |
| `RWF_MAIL_RESEND_KEY` | Clé API Resend (`re_...`), envoyée dans `Authorization: Bearer ...`. |
| `RWF_MAIL_RESEND_ENDPOINT` | Optionnel, pour les tests hors-ligne uniquement (`https://127.0.0.1:...` avec `SSL_CERT_FILE`). Défaut : `https://api.resend.com/emails`. |
| `RWF_MAIL_DIR` | Dossier cible pour `RWF_MAIL_TRANSPORT=file` (défaut : `.rwf_mail`). |
| `SSL_CERT_FILE` | Autorité de certification personnalisée (utilisée pour les tests TLS hors-ligne). |

## 6. Transports, frontière C conditionnelle et isolation de Coil

### Dépendance native conditionnelle (`tools/stage.sh`)
Comme pour `oauth::`, le compilateur/stager inspecte `source.json` :
- Si l'application ne mentionne pas `\bmail::` (ni `\boauth::`), **aucune** dépendance C n'est liée : l'exécutable reste 100 % Rattle pur.
- Si l'application mentionne `\bmail::`, [tools/stage.sh](../tools/stage.sh) ajoute `host/mailer.rt`, `host/mail_types.rt`, `host/mail_mime.rt`, `native/mail_native.rt` et `native/mail_native.c`, lie `libcurl` (`-lcurl -pthread`), et enregistre `app::mail_native::*` dans `app.verdict.axioms`.
- Lorsque `oauth::` et `mail::` sont utilisés ensemble dans la même application (cas de `examples/journal`), `tools/stage.sh` fusionne proprement `cc_deps` et `axioms` dans une seule règle `rattle_binary` sans duplication.

### Exécution non-bloquante hors du reactor Coil
`curl_easy_perform` est bloquant. Pour éviter qu'une négociation SMTP ou un appel Resend lent ne gèle les 64 requêtes HTTP ou les 512 WebSockets live gérés par Coil :
- Un petit pool dédié borné (ex. 2 à 4 threads worker OS, initialisés paresseusement au premier envoi réseau) exécute les appels `mail_native`.
- La file d'attente est bornée (ex. 64 envois en attente) : au-delà, `mail::send` échoue immédiatement avec `MailError::Overloaded`.
- Le worker signale la complétion au futur Coil en attente (canal/waker) et restitue le `Result<Sent, MailError>` à l'action asynchrone.

### Durcissement `native/mail_native.c` (`libcurl` + OpenSSL)
- Vérification au démarrage que `libcurl` est compilé avec OpenSSL (même garde que `start_curl` dans [native/oauth_crypto.c](../native/oauth_crypto.c)).
- **SMTP** :
  - `CURLOPT_PROTOCOLS_STR` restreint à `"smtps"` ou `"smtp"`.
  - `CURLOPT_USE_SSL = CURLUSESSL_ALL` pour tout hôte non-loopback (jamais de rétrogradation silencieuse en clair).
  - `CURLOPT_SSL_VERIFYPEER = 1L`, `CURLOPT_SSL_VERIFYHOST = 2L`, `CURLOPT_SSLVERSION = CURL_SSLVERSION_TLSv1_2`, `CURLOPT_PROXY = ""`, `CURLOPT_DISALLOW_USERNAME_IN_URL = 1L`, `CURLOPT_NOSIGNAL = 1L`.
  - `CURLOPT_CONNECTTIMEOUT_MS = 5000`, `CURLOPT_TIMEOUT_MS = 15000`.
  - Enveloppe explicite via `CURLOPT_MAIL_FROM` et `CURLOPT_MAIL_RCPT` (`to + cc + bcc`).
- **Resend (`POST /emails`)** :
  - `CURLOPT_PROTOCOLS_STR = "https"`, `CURLOPT_FOLLOWLOCATION = 0L`, `CURLOPT_PROXY = ""`, TLS ≥ 1.2 + vérif cert/host stricte.
  - Corps JSON construit en Rattle (`from`, `to`, `cc`, `bcc`, `reply_to`, `subject`, `html`, `text`, `headers`, `attachments` base64).
  - Réponse bornée (64 Kio max) : 2xx parse `{"id": "..."}` → `Sent { message_id }`; 4xx/5xx → `MailError::Rejected(status, message)`.

### Sinks locaux dev & test (`file`, `memory`, `log`)
- **`file`** : crée `RWF_MAIL_DIR` si absent et écrit `<timestamp>-<id>.eml` (MIME complet) + `<timestamp>-<id>.html` (aperçu ouvrable directement dans le navigateur) + une ligne de log structurée indiquant `to`, `subject` et le chemin du `.html`. Aucun appel réseau.
- **`memory`** : stocke les messages rendus dans un tampon borné en mémoire (ex. 128 derniers messages) lisible par les suites de tests.
- **`log`** : journalise un résumé sans données sensibles ni écriture disque.

## 7. Plan de vérification hors-ligne et intégration

1. **Tests unitaires & MIME (`tests/mail.sh`)** :
   - Validation `Address` / `Attachment`, rejet CRLF et en-têtes réservés, bornes de taille et destinataires.
   - Résolution des URLs relatives (`url!`) avec `RWF_ORIGIN` et rejet `MailError::MissingOrigin` si absent.
   - Génération automatique `text/plain` depuis `Html` (préservation des liens, décodage d'entités, suppression `<style>`/`<script>`).
   - Structure MIME (`text/plain`, `multipart/alternative`, `multipart/mixed`, RFC 2047 UTF-8, dot-stuffing, vérification stricte que `Bcc` n'apparaît jamais dans les en-têtes).
2. **Preuves & falsification (`tests/policies.sh`)** :
   - Ajout des règles `mail_*` dans [native/rules.rt](../native/rules.rt), preuves AnTT, et tests de falsification dédiés.
3. **Tests transport hors-ligne (`tests/mail.sh` + serveur Python local sur `127.0.0.1`)** :
   - Relais SMTP loopback en clair (type Mailpit) + serveur SMTPS/STARTTLS avec CA éphémère (`SSL_CERT_FILE`), rejet certificat invalide, refus plain SMTP sur hôte non-loopback.
   - Faux endpoint HTTPS Resend (`200 {"id": "..."}`, `422` → `Rejected`, erreur TLS).
   - Test de non-blocage : envoi SMTP lent simultané avec requêtes HTTP/WebSocket sur Coil.
   - Sinks `file` (vérification `.eml` + `.html`), `memory`, `log`, et comportement *fail-closed* sans `RWF_MAIL_TRANSPORT`.
4. **Tests d'isolation `tools/stage.sh`** :
   - App sans `mail::` ni `oauth::` : 0 dépendance C, 0 axiome.
   - App avec `mail::` seul : `mail_native` sans `oauth_crypto`.
   - App avec `mail::` + `oauth::` (`examples/journal`) : les deux cohabitent proprement.
5. **Exemple & documentation bilingue** :
   - Ajout du mail de bienvenue dans `examples/journal/mail/` + appel dans [examples/journal/routes/register/post.rt](../examples/journal/routes/register/post.rt) + messages FR/EN dans [examples/journal/messages.mf2.json](../examples/journal/messages.mf2.json).
   - Mise à jour de [site/guide.json](../site/guide.json) (EN + FR), [site/agent.md](../site/agent.md), [README.md](../README.md) et [GLOSSARY.md](../GLOSSARY.md), validée par `site/build.sh` et `site/check.sh`.
