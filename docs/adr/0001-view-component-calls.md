# Keep component functions callable by name and by tag

View components are ordinary functions returning `Html` or async functions returning `Task<Html>`. Their parameters supply the names and types of the inputs, so authors declare each input once.

Both `{tags(article.tags)}` and `<Tags items={article.tags} />` call the same function. A tag names each argument, which helps when several parameters share a type. Keeping ordinary calls also lets controllers prepare fragments before rendering a page.

In element content, `{expr}` uses the value's type to choose how to render it. Text such as `{article.title}` is escaped. An `Html` value such as `{children}` or a previously rendered `{posts}` fragment retains its markup. This removes the need for a separate `@{expr}` syntax or a rule that treats function calls differently from variables.

## Text and expressions can share a line

Accept both plain text and string expressions in element content. Plain text keeps sentences readable. Explicit strings let authors control spaces and punctuation precisely, and existing views can keep their strings. These three spellings must produce the same output.

```jsx
<p>{"Bonjour "}{user.name}{" !"}</p>
<p>Bonjour {user.name} !</p>
<p>Bonjour{" "}{user.name} !</p>
```

For a name of `Tom & Ana`, all three render `<p>Bonjour Tom &amp; Ana !</p>`. Formatting the source must preserve the rendered text, including spaces next to expressions and links. Journal's invitation to sign in or register is a regression case for mixed content.

```jsx
<p><a href={url!(/login)}>Sign in</a>{" or "}<a href={url!(/register)}>create an account</a> to leave a comment.</p>
```

## How tags map to functions

- Resolve a PascalCase tag through the corresponding snake_case function in the current scope, using ordinary imports. For example, `AccountField` names `account_field`. Lowercase elements such as `<ui-button>` remain HTML.
- Match attributes to parameter names. The shorthand `{page}` means `page={page}`. Renaming a parameter therefore affects callers that use tags.
- Write the same arguments as in a direct call, including explicit borrows. Journal's `favorite` takes `&ArticleSlug`, so its tag uses `slug={&a.slug}`. The following article link can reuse `a.slug`.
- A tag with no attributes or content can call a function with no arguments. For example, `<Footer />` calls `footer()`.
- Pass nested markup as a single `Html` argument named `children`.
- Supply `None` for an omitted `Option<T>` parameter. A supplied expression must already have type `Option<T>`, so forwarding an optional value needs no conversion.
- For an async function returning `Task<Html>`, the tag awaits the result and propagates errors with `?`. The enclosing context must support both operations.

For example, these two alternatives render Journal's feed for a visitor without a user ID. Both propagate errors to the caller.

```rust
html! { <Feed source={Source::Home(tag, following)} {page} /> }
html! { {feed(None, Source::Home(tag, following), page).await?} }
```

## Conditional content

Keep conditions in ordinary Rattle expressions. The existing `for` syntax stays available. Journal's pagination can decide whether to show the next link without adding an `if` construct to the markup grammar.

```rust
html! {
    <ui-pagination-list data-slot="pagination-list">
        {page_link(&link, page - 1, "Previous")}
        {if more { page_link(&link, page + 1, "Next") } else { html! {} }}
    </ui-pagination-list>
}
```
