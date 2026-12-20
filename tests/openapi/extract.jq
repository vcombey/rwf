# Project operations and all their local references. Omit prose and examples.
# Do not prune a schema's *properties* named description, example, etc.
def compact:
  walk(if type == "object" then
    del(.["x-github"], .["x-github-breaking-changes"], .["x-expandableFields"], .["x-stripeBypassValidation"]) |
    if (.description|type)=="string" then del(.description) else . end |
    if (.title|type)=="string" then del(.title) else . end |
    if (.summary|type)=="string" then del(.summary) else . end |
    if has("schema") or (.type|type)=="string" or (.type|type)=="array" then del(.examples,.example) else . end |
    if has("operationId") then del(.externalDocs,.tags) else . end
  else . end);
def references:
  [..|objects|.["$ref"]? // empty | ltrimstr("#/") | split("/") ] | unique;
def collect($doc):
  . as $out | [references[] as $key | select(($out|getpath($key)) == null) | $key] as $pending |
  if ($pending|length)==0 then .
  else reduce $pending[] as $path (.;
    setpath($path; ($doc|getpath($path) // error("missing \($path)") | compact))) | collect($doc)
  end;
def operations:
  {
    "/emojis": "get",
    "/gitignore/templates": "get",
    "/gitignore/templates/{name}": "get",
    "/licenses": "get",
    "/licenses/{license}": "get",
    "/rate_limit": "get",
    "/users": "get",
    "/zen": "get",
    "/repos/{owner}/{repo}/pulls/{pull_number}/copilot-code-review": "post",
    "/repos/{owner}/{repo}/releases/assets/{asset_id}": "get",
    "/repos/{owner}/{repo}/actions/variables": "post"
  };

. as $doc |
if $provider=="github" then
  {openapi, paths: (reduce (operations|to_entries[]) as {key:$path,value:$method} ({};
      ($doc.paths[$path] // error($path)) as $item |
      .[$path] = ({($method): ($item[$method] // error($method))}
        + (if $item|has("parameters") then {parameters:$item.parameters} else {} end))))}
  + (if has("security") then {security} else {} end)
else
  {openapi, paths:{}, security, components:{securitySchemes:.components.securitySchemes,
    schemas:(.components.schemas | {address,billing_details,invoice_setting_custom_field,country_spec})}}
end | compact | collect($doc) |
.info = ($doc.info | {title,version}) |
((.paths[][] | objects | .responses[]?), .components.responses[]?) |=
    if has("$ref") then . else .description="Response" end
