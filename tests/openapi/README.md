# OpenAPI compatibility corpus

These fixtures exercise the RWF generator and runtime against small projections of two real API descriptions. All HTTP traffic uses local request bytes. The handlers return synthetic data. No test contacts an API, sends a review request or needs an account.

| Source | Projection | What runs |
| --- | --- | --- |
| [GitHub REST 3.1.0](https://github.com/github/rest-api-description/blob/d560905bbf50d79e40d6a006ce2e5834cfd86a31/descriptions-next/api.github.com/api.github.com.json) | 11 operations, 11 named schemas and the referenced parameters, headers and responses | Generate and compile [the fixture application](service/routes), then replay 22 requests and inspect the results |
| [Stripe 3.0.0](https://github.com/stripe/openapi/blob/a8f2a259ab96578fa3475562e91614d420283530/openapi/spec3.json) | 6 named schemas including addresses, billing and country details | Compile and run [codec assertions](stripe.rt), then check that an operation inheriting the real authentication requirements fails generation |

The counts refer only to these projections. Full provider contracts, remote authentication and production interoperability are outside the test. The Stripe fixture has no routes. A negative test adds a synthetic operation to exercise its inherited security policy.

## What changes in an application

| Example | Rattle contract |
| --- | --- |
| [Rate limits](service/routes/rate_limit/get.rt) | The operation ID `rate-limit/get` stays intact in the public document and logs. The action returns `RateLimitGetResponse`. The inline `resources` record is local to the generated code. |
| [Users](service/routes/users/get.rt) | The JSON key `type` becomes `type_` in Rattle and serializes back to `type`. The integer `9007199254740993` round trips without rounding. |
| [Emojis](service/routes/emojis/get.rt) | An object with typed `additionalProperties` and no fixed fields becomes `Dictionary<T>`. Each value is validated. The country fixture also covers `Dictionary<Vec<String>>`. |
| [Release assets](service/routes/repos/_owner/_repo/releases/assets/_asset_id/get.rt) | A required `anyOf` with a null branch and a user reference becomes `Nullable<SimpleUser>`. Omitting the key fails. |
| [Repository variables](service/routes/repos/_owner/_repo/actions/variables/post.rt) | The inline JSON body generates `ActionsCreateRepoVariableInput`. Its required fields are checked before dispatch. |
| [Review requests](service/routes/repos/_owner/_repo/pulls/_pull_number/copilot-code-review/post.rt) | A JSON-only optional and nullable body becomes `Option<Nullable<PullsRequestCopilotCodeReviewInput>>`. Omission, `null` and `{}` reach different branches. The declared 422 response combines the general error and a constrained failure reason. |

## Boundaries

- An operation may replace a path-level parameter with the same name and location. It retains the inherited argument position. Duplicate entries in one list fail. Header names compare without regard to case. [OpenAPI 3.1 Path Item](https://spec.openapis.org/oas/v3.1.1.html#path-item-object)
- Single-branch compositions retain the branch type. In OpenAPI 3.0, `nullable` requires an explicit type on the same schema. The outer `nullable` on Stripe's `billing_details.address` cannot turn its referenced object into a nullable address. [OpenAPI 3.0 Schema Object](https://spec.openapis.org/oas/v3.0.4.html#schema-object)
- For OpenAPI 3.1, supported unions include a concrete type plus null and a two-branch `anyOf` or unambiguous `oneOf` with an explicit null branch. General unions and discriminators fail generation.
- Multi-branch `allOf` combines open records with declared properties. Required fields accumulate. Repeated properties must have identical definitions. Closed branches, incompatible constraints, recursive types and mixed fixed fields with a typed dictionary are rejected.
- RWF still requires object request bodies, supported media types and its session scheme for authenticated routes. Optional body support here applies to JSON-only operations. A form retains its existing submission and CSRF rules.
- Only the selected schema features have regression coverage. Unknown formats can be annotations. Successful generation alone does not certify that every possible OpenAPI constraint is enforced.

## Reproduce and extend

In a prepared Linux x86-64 Rattle workspace, set `RATTLE_ROOT` and run `bash tests/openapi.sh` from the repository root. The script uses the normal build dependencies and the pinned Coil archive. The fast suite compiles offline test executables and never opens a listener. CI stages inputs first and runs the compiler and fixtures with networking disabled. Use `rwf check` for application verification.

Run `bash tests/openapi/refresh.sh` to download the two pinned descriptions, verify their SHA-256 digests and compare the projections byte for byte. To use local copies instead, point `CORPUS_DIR` at a directory containing `github.json` and `stripe.json` with those digests.

For a new case, select the smallest real operation or schema in [extract.jq](extract.jq). Keep its security requirements and follow its local references. The projection drops examples, vendor metadata and prose, then supplies short response descriptions. Run `bash tests/openapi/refresh.sh --write`, inspect the diff and add both a passing input and an invalid one. Record the supported boundary in this file and [DESIGN.md](../../DESIGN.md).
