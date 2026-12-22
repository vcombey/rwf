# Use the same route loading view for direct visits and internal navigation

The `loading.rt` convention covers opening a URL, reloading the document and following an internal link. Readers should see the same loading view for a slow article regardless of how they reach it, even when there is no previous page running HTMX.

## Selecting a loading view

Start in the destination route directory and walk up to the nearest `loading.rt`. A root file supplies the default. For example, `routes/article/loading.rt` overrides `routes/loading.rt` for `/article/hello`, while `/profile/vincent` still uses the root file if it has no closer match.

## Declaring a loading view

Each `loading.rt` exports one of two signatures.

| Signature | Use |
| --- | --- |
| `pub fn loading() -> Html` | A skeleton that needs no translation. |
| `pub fn loading(locale: &str) -> Html` | A view that uses the application's message catalog. |

The compiler passes the page locale only when the function declares it. Both forms render synchronously without SQL or user data, so readers using the same locale can share the markup. The same signature works for [both delivery paths](0003-route-loading-delivery.md).

## Page navigation

Keep [shared layouts](0004-shared-layout-navigation.md) interactive while the destination loads. Form submissions, field validation, targeted HTMX updates such as feed pagination, and Auto Refresh leave the route loading view alone. Individual sections such as the comment form can already load independently with HTMX.
