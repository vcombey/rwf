# Rattle Web Framework

RWF helps developers and their coding agents build web applications in Rattle.

## Language

**Starter**:
The minimal RWF project a developer can adapt into their first site.
_Avoid_: Journal, demo site

**Journal**:
The example publishing application that demonstrates RWF features together.
_Avoid_: Starter

**Static export**

The website build runs the RWF application offline and saves each page as an `index.html`. GitHub Pages serves these files and their assets.

**Local preview**

The development server started by `rwf start`. It watches the current project and uses a disposable PostgreSQL database when migrations or fixtures are present.

**Path parameter**

A variable part of a URL. For `/posts/42`, the OpenAPI path `/posts/{id}` captures `42` as `id`. Its GET action lives in `routes/posts/[id]/get.rt`.

**Field constraint**

A rule declared by the request schema, such as a minimum length. RWF checks it before calling the field’s business rule.

**Form control**

A `Control<F>` carries the display state and feedback for one non-secret property of a request model. The generated field type `F` determines which initial value the view can supply. A rejected submission can still be displayed exactly as entered.

**Business error**

A reason for rejecting a field after it satisfies its schema. Each field has an associated error type. The view maps this error to a message.

**Validation preview**

A request to check selected fields without executing the action. Secret fields can return feedback while keeping their values private.

**View component**:
A reusable part of a page whose inputs are the parameters of an ordinary function that returns HTML.
_Avoid_: Web Component

**Auto Refresh**:
RWF checks the **Refresh predicate** saved during rendering before calling the GET action again. It sends changed HTML to the open page over a WebSocket.

**Refresh predicate**:
A function that decides whether a batch of changes can affect an open page or a selection in the **Sync scope** for a given viewer.

**Shared layout**:
The part of the page that surrounds the changing content and belongs to both the current route and the destination route.
_Avoid_: Page content

**Journal account**:
The local identity to which **Journal** attributes articles, comments and other activity.
_Avoid_: Provider account, email address

**Local session**:
A visit managed by the application, either anonymous or associated with a signed-in user. In **Journal**, several visits can belong to the same **Journal account**.
_Avoid_: Provider session, access token

**Service credential**:
A credential accepted by an RWF application for a service calling a protected operation. It carries no **Journal account** identity.
_Avoid_: User session, delegated access

**External identity**:
A subject authenticated by a particular provider. An external identity can be associated with a **Journal account**.
_Avoid_: Email address, local user

**Delegated access**:
Permission for the application to call another service on someone's behalf within the approved scope.
_Avoid_: Sign-in, **Local session**

**Route loading view**:
The temporary view of a destination page while its content is pending, whether the reader opens it directly, reloads it or follows a link.
_Avoid_: Component loading indicator

**Streaming route response**:
A route response whose body the application can send in parts as it produces them.
_Avoid_: **Route loading view**, **Auto Refresh**

**Route URL**:
A destination built from a declared route and its parameters. A link and a form can share the same destination while requesting different operations.
_Avoid_: Operation

**Transactional mail**:
An application email built as a `Mail` value from `html!` and `url!` views and sent asynchronously via `mail::send` over SMTP, Resend or a local sink.
_Avoid_: Background job, newsletter

**Mail sink**:
A local non-network delivery backend (`file`, `memory` or `log`) selected via `RWF_MAIL_TRANSPORT` for development previews and offline tests.
_Avoid_: Mock server

**Browser replica**:
A PostgreSQL database persisted in the browser for a single viewer identity, holding the subset of application data defined by its **Sync scope**.
_Avoid_: Local DB, client cache

**RWF DevTools**:
The built-in inspector on HTML pages served by `rwf dev`. Its panel and
structured browser logs use the same event records.

**Row provenance**:
The download rules that selected a row in the latest authorized server
projection. RWF DevTools displays every matching rule and counts a row
once under the first match when reporting unique totals.

**Action timeline**:
The events for one browser action, grouped by its diagnostic trace ID,
including any related reconciliation cycles and replay outcome.

**Reconciliation**:
The worker checks the session, replays pending writes and updates the
**Browser replica** from a server snapshot or delta.

**Offline-capable route**:
An application route marked to execute in the browser against the **Browser replica** as well as on the server.
_Avoid_: Local route

**Sync scope**:
The rows and columns selected by **Eager views** and requested **Sync slices** under PostgreSQL row-level policies for a **Browser replica**.
_Avoid_: Sync config

**Eager view**:
An ordinary PostgreSQL view named `offline.<table>` that selects unchanged columns and the full primary key from `public.<table>` for a viewer. Each view has a **Refresh predicate**.

**Sync slice**:
A named selection of keys within a **Sync scope**. Journal uses slices on demand for visited destinations.
_Avoid_: Sync stream, shape, bucket

**Offline fallback**:
The automatic shift of an **Offline-capable route** from the server to the **Browser replica** when the server is unreachable.
_Avoid_: Offline mode

**Mutation outbox**:
The persistent queue stored inside a **Browser replica** holding offline write requests to be replayed in order against the server once connectivity returns.
_Avoid_: Action queue, sync queue
