# OpenAPI compatibility corpus

These fixtures exercise the RWF generator and runtime against small projections of two real API descriptions. All HTTP traffic uses local request bytes. The handlers return synthetic data. No test contacts an API, sends a review request or needs an account.

| Source | Projection | What runs |
| --- | --- | --- |
| [GitHub REST 3.1.0](https://github.com/github/rest-api-description/blob/d560905bbf50d79e40d6a006ce2e5834cfd86a31/descriptions-next/api.github.com/api.github.com.json) | 11 operations, 11 named schemas and the referenced parameters, headers and responses | Generate and compile [the fixture application](service/routes), then replay 22 HTTP requests and four local MCP calls and inspect the results |
| [Stripe 3.0.0](https://github.com/stripe/openapi/blob/a8f2a259ab96578fa3475562e91614d420283530/openapi/spec3.json) | 6 named schemas including addresses, billing and country details | Compile and run [codec assertions](stripe.rt), then check rejection of an unsupported security scheme |
| [Five local operations](requests/routes) | GitHub reaction keys, issue title and milestone, Stripe account filters and HTTP authentication | [Replay](replay.sh) accepted and rejected requests, including exact decimal bounds, a projection of Stripe’s recursive `invoice.latest_revision`, mutually recursive records, byte-for-byte binary transfer and an oversized HTTP body |

The [third fixture](requests.jq) combines selected input shapes with synthetic operations. The compact suite exercises local codecs and request handling. Running it does not require either provider's credentials. The separate full inventory measures source generation for each isolated operation and each named schema as both JSON input and output.

## Whole documents

| Pinned input | Operations | Named schema readers |
| --- | ---: | ---: |
| GitHub | 1,281 | 995 |
| Stripe | 612 | 1,538 |

Set `CORPUS_DIR` to a directory with the two original files named `github.json` and `stripe.json` and run `bash tests/openapi.sh`. The optional test verifies both digests, runs `--sync` against each entire description, uses the scaffolded handlers for generation and checks these counts and duplicate type declarations. For split runs, pass the variable during `--prepare`. The compact suite runs without the large inputs.

These counts describe generated sources. The compact suite compiles applications and exercises selected request and response paths. Neither test runs a provider implementation or verifies the full applications.

## What changes in an application

| Example | Rattle contract |
| --- | --- |
| [Rate limits](service/routes/rate_limit/get.rt) | The operation ID `rate-limit/get` stays intact in the public document and logs. The action returns `RateLimitGetResponse`. The inline `resources` record is local to the generated code. |
| [Users](service/routes/users/get.rt) | The JSON key `type` becomes `type_` in Rattle and serializes back to `type`. The integer `9007199254740993` round trips without rounding. |
| [Emojis](service/routes/emojis/get.rt) | An object with typed `additionalProperties` and no fixed fields becomes `Dictionary<T>`. Each value is validated. The country fixture also covers `Dictionary<Vec<String>>`. |
| [Release assets](service/routes/repos/[owner]/[repo]/releases/assets/[asset_id]/get.rt) | A required `anyOf` with a null branch and a user reference becomes `Nullable<SimpleUser>`. Omitting the key fails. |
| [Repository variables](service/routes/repos/[owner]/[repo]/actions/variables/post.rt) | The inline JSON body generates `ActionsCreateRepoVariableInput`. Its required fields are checked before dispatch. |
| [Review requests](service/routes/repos/[owner]/[repo]/pulls/[pull_number]/copilot-code-review/post.rt) | A JSON-only optional and nullable body becomes `Option<Nullable<PullsRequestCopilotCodeReviewInput>>`. Omission, `null` and `{}` reach different branches. The declared 422 response combines the general error and a constrained failure reason. |

## Boundaries

- An operation may replace a path-level parameter with the same name and location. It retains the inherited argument position. Duplicate entries in one list fail. Header names compare without regard to case. [OpenAPI 3.1 Path Item](https://spec.openapis.org/oas/v3.1.1.html#path-item-object)
- Single-branch compositions retain the branch type. In OpenAPI 3.0, `nullable` requires an explicit type on the same schema. The outer `nullable` on Stripe's `billing_details.address` cannot turn its referenced object into a nullable address. [OpenAPI 3.0 Schema Object](https://spec.openapis.org/oas/v3.0.4.html#schema-object)
- An unambiguous nullable wrapper uses `Nullable<T>`. Other alternatives generate `Case0`, `Case1`, etc. in declaration order. JSON readers check every branch of `oneOf` and reject multiple matches. When several `anyOf` branches match, `Overlap(JsonValue)` preserves the value. Branch constraints determine membership. Discriminator metadata does not choose a branch.
- Multi-branch `allOf` combines open records with declared properties. Required fields accumulate. Repeated fields intersect, including enum sets, record properties, array items and integer/number narrowing. Closed branches and unsupported conflicts still fail. A typed dictionary alongside declared fields is exposed as `additional`.
- Recursive `$ref` links must consume a property or an element on each cycle. For example, an invoice can hold an ID or a boxed invoice in `latest_revision`. Pure alias loops fail at generation. The public contract keeps its original references. A required field of type `Never` cannot be supplied by any valid request.
- A missing media schema on a JSON request allows any JSON value. An omitted body still differs from a present body. Binary uploads and PDF responses preserve raw bytes. An additional JSON media type such as `application/scim+json` gets its own response variant.
- JSON-only operations accept primitive and array bodies. A free object uses `Dictionary<JsonValue>`. A JSON `number` uses `Decimal`, which retains the original spelling, including exponents. Numeric `minimum`, `maximum`, exclusive bounds and exact decimal `multipleOf` are enforced without binary floating point; fixed-scale bounded `number` domains also expose a `ghost`-bounded scaled `i64`. Invalid `multipleOf <= 0` fails generation. Constrained named arrays enforce `minItems`, `maxItems` (with `ghost` length bounds) and `uniqueItems`. Forms still use object bodies and their existing submission rules.
- The compiler accepts JSON files up to 32 MiB. HTTP body and request JSON limits stay at 1 MiB. Inline expansion stops at depth 32 or 16,384 nodes per root. Runtime JSON depth is limited to 64. One validation walk shares a budget of 16,384 links, 128 nested links and 32 MiB of referenced schema text. Patterns support ASCII literals, anchors, classes, groups, alternation, `\d`/`\D`/`\w`/`\W`/`\s`/`\S`, `?`, `*`, `+` and `{n}`/`{n,}`/`{n,m}` counts up to 128. Anchored ASCII classes emit `ghost` per-byte predicates; general patterns up to 128 DFA states compile to static `#[total]` DFAs; larger patterns fall back to the bounded Thompson NFA. Unsupported syntax such as lookahead and backreferences fails generation.
- `style: deepObject` with `explode: true` reads and writes fields such as `created[gte]=10`. The Stripe convention supports scalar alternatives, repeated entries such as `expand[]=a&expand[]=b` and nested arrays of objects such as `filter[prices][0][id]`. [OpenAPI leaves the nested representation undefined](https://spec.openapis.org/oas/v3.1.1.html#style-values). Indices must start at zero without gaps. Scalar and bracket forms cannot be mixed. For GitHub query unions, use `cwes=79` for one scalar and `cwes[]=79` for a single-element array.
- Only the selected schema features have regression coverage. Unknown formats can be annotations. Successful generation alone does not certify that every possible OpenAPI constraint is enforced.

## HTTP credentials

For each declared HTTP scheme named `K`, supply one secret to the running server in `RWF_AUTH_K`, preserving case. [Basic](https://www.rfc-editor.org/rfc/rfc7617.html) expects the UTF-8 `username:password` pair before Base64 encoding. [Bearer](https://www.rfc-editor.org/rfc/rfc6750.html#section-2.1) expects the opaque token without the scheme prefix. Keep these out of the contract, generated sources and logs. Use TLS for credentials. The local tests use dummy values.

Separate entries in `security` are alternatives. A route with no configured matching credential returns 401 with a challenge. An operation may override the root policy with `security: []`. The HTTP check grants access to a configured service credential. It does not derive a user identity, verify JWT claims or initiate a cookie session. Mixed cookie and HTTP requirements, optional HTTP authentication, and multi-scheme conjunctions fail generation. Routes using HTTP credentials or deep query parameters are excluded from MCP tools.

## Reproduce and extend

In a prepared Linux x86-64 Rattle workspace, set `RATTLE_ROOT` and run `bash tests/openapi.sh` from the repository root. The script uses the normal build dependencies and the pinned Coil archive. The fast suite compiles offline test executables and never opens a listener. CI stages inputs first and runs the compiler and fixtures with networking disabled. Use `rwf check` for application verification.

Run `bash tests/openapi/refresh.sh` to download the two pinned descriptions, verify their SHA-256 digests and compare the projections byte for byte. To use local copies instead, point `CORPUS_DIR` at a directory containing `github.json` and `stripe.json` with those digests.

For a new case, select the smallest real operation or schema in [extract.jq](extract.jq). Keep its security requirements and follow its local references. The projection drops examples, vendor metadata and prose, then supplies short response descriptions. Run `bash tests/openapi/refresh.sh --write`, inspect the diff and add both a passing input and an invalid one. Record the supported boundary in this file and [DESIGN.md](../../DESIGN.md).
