# Keep shared layouts in place during page navigation

When a reader follows an ordinary internal link, RWF should skip the shared layout functions on the server and keep their existing content in the browser. RWF should infer the update target from where the layout places its child, so authors can use ordinary links without configuring HTMX.

An internal link with `hx-boost="true"` navigates between pages when its effective target is the document body, whether the link declares the attribute or inherits it. A boosted link targeting a specific region such as `#preview` requests a fragment without route layouts. HTMX handles the request and browser history.

An explicit `hx-get` retrieves the action's HTML without running any route layouts, even when the destination has a layout of its own. HTMX retains control of the target and swap behavior. A global inherited target would redirect local interactions such as Journal's comment form into the main page area.

## Identifying shared layouts

Resolve the starting route from HTMX's `HX-Current-URL` and the destination from the request URL. Compare their layout chains from the root and keep the common prefix. Resolving the starting route only requires route metadata. Its action and layout functions never run for this comparison.

This keeps the navigation protocol simple and assumes the address bar reflects the layouts on screen. A targeted update that pushes a new URL must keep that URL consistent with the surrounding layouts. Journal's feed pagination can change the page number while keeping the same surrounding layout.

Compare decoded path segments through each layout, ignoring the query string and fragment. A profile layout stays mounted across tabs for Alice and is rebuilt when switching to Bob. If the current URL is missing, invalid, from another host or unknown to the router, return a full document.

Sign-in and sign-out change the session even when the path stays the same. Use `HX-Redirect` to reload the entire document after these changes.
