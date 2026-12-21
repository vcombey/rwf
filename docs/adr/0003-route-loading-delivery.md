# Show the route loading view after 150 ms

An applicable `loading.rt` enables both delivery paths automatically, without changes to the route action. Start the page request immediately. If the result is ready within 150 ms, return it normally so fast pages avoid a flash and retain their HTTP status.

For internal HTMX navigation, display the loading view in the current document while the request continues. For a direct HTML visit or reload, stream the layout and loading view once the delay has elapsed and required checks have passed, then finish the same response with the action result. Both paths use one page request.

## Preparing internal navigation

Include HTML templates only for page destinations linked from the rendered page. Resolve each destination's [inherited loading view](0002-route-loading-scope.md) and include one template per distinct loading file and locale. This keeps the view ready for a click without downloading every loading view in the application.

For example, 30 article links and 10 profile links need two templates when the sections have separate loading files. If both inherit the same root file, they need just one. Links introduced by an HTMX update follow the same rule, including links inside shared layouts that remain on screen.

During HTMX navigation, the latest destination wins. Cancel a superseded request and ignore its late response. Keep the previous page available until the new one arrives so a network failure can restore it. If the server returns a 404 page, display it at the destination URL.

## Before streaming

Complete required authentication checks before sending any HTML. If the action can still determine a redirect, a session cookie or another required response header, wait for the full result on direct visits. HTTP headers cannot be changed after streaming begins.

The browser may rely on JavaScript to replace the loading view and update the document title and metadata. The streaming path has no requirement to work with JavaScript disabled.

## Consequences

Once the server sends the initial HTML with HTTP 200, the document status stays 200. If the action later returns an error, replace the loading view with the matching error page and mark it `noindex`. Record both the HTTP status sent and the action's actual error status in logs and metrics so a late 404 or 500 remains visible.

HTMX navigation retains the actual response status. JSON responses and routes without an applicable loading view keep their existing behavior.
