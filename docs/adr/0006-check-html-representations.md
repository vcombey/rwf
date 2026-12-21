# Check the representation consumed by an HTMX swap

An HTMX interaction that needs HTML must reject a JSON-only operation at compile time. The server already checks which representations a handler can return, but a well-typed JSON response can still be inserted into a page as markup. A mutation with `hx-swap="none"` can legitimately succeed with `204 No Content`.
