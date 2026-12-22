#!/usr/bin/env bash
# Use a private starter staged by tools/stage.sh, with the offline Rattle compiler.
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
cd "$2"
if [[ $1 == --prepare ]]; then
    jq '
        def emptyOp($name): {operationId:$name,responses:{"204":{description:"Done"}}};
        def query($name;$type): {name:$name,in:"query",schema:{type:$type}};
        .paths["/login"] = {
            get:{operationId:"account",responses:.paths["/"].get.responses},
            post:(emptyOp("login") + {requestBody:{required:true,content:{
                "application/x-www-form-urlencoded":{schema:{
                    type:"object",additionalProperties:false,required:["email"],
                    properties:{email:{type:"string",minLength:1}}
                }}
            }}})
        } |
        .paths["/items"] = {
            get:{operationId:"listing",responses:.paths["/"].get.responses,parameters:[query("page";"integer")]},
            delete:(emptyOp("clearItems") + {parameters:[query("force";"boolean")]}),
            patch:emptyOp("editItems"),put:emptyOp("replaceItems")
        } |
        .paths["/article/{id}"] = {
            parameters:[{name:"id",in:"path",required:true,schema:{type:"integer"}}],
            get:{operationId:"article",responses:.paths["/"].get.responses},
            delete:(emptyOp("deleteArticle") | .responses["303"]={description:"Return to feed"})
        } |
        .paths["/api"] = {get:{operationId:"dataOnly",responses:{"200":{
            description:"JSON",content:{"application/json":{schema:{type:"string"}}}
        }}}}
    ' openapi.input.json >contract
    mv contract openapi.input.json
    jq '
        .["routes/get.rt"] |= sub("<h1>";"<h1 id=\"slot\">") |
        .["routes/get.rt"] |= sub("<a href=";"<a hx-select=\"#greeting\" hx-target=\"#slot\" hx-get={url!(/hello/{name})} href=") |
        .["routes/hello/[name]/get.rt"] |= sub("<h1>";"<h1 id=\"greeting\">")
    ' source.json >views
    mv views source.json
    exit
fi
[[ $1 == --run ]]
gen=$3
"$gen" --sync
# Preserve the starter's real HTML/JSON action and add the scaffolded actions.
sed 's/}$/,/' source.json >combined
sed 's/^{//' missing.json >>combined
reject_selector() {
    sed "$1" combined >source.json
    if { "$gen"; } >diagnostic 2>&1 || ! grep -Fq "$2" diagnostic; then
        cat diagnostic >&2
        echo "Expected rejection of $1 ($2)" >&2
        exit 1
    fi
    echo "PASS rejected $2"
}
reject_selector 's/#slot/#gone/g' 'hx-target: unknown fragment #gone'
reject_selector 's/#greeting/#slot/g' 'hx-select: unknown fragment #slot'
reject_selector 's/\\"greeting\\"/\\"renamed\\"/g' 'hx-select: unknown fragment #greeting'
mv combined source.json
"$gen"
cp "$tests/htmx.rt" probe.rt
echo 'mod probe;' >> main.rt
sed 's/host::main();/if std::env::args().nth(1).is_some() { host::main(); } else { probe::controls(); }/' main.rt >entry
mv entry main.rt
# Keep standard library compilation shared across independent negative examples.
coproc RATTLE_TEST { bash "$tests/compile.sh" htmx main.rt --incremental 2>&1; }
pid=$RATTLE_TEST_PID
compile() {
    local line
    : >diagnostic
    while IFS= read -r line <&"${RATTLE_TEST[0]}"; do
        case "$line" in
            ok|failed) result=$line; return ;;
            *) echo "$line" >>diagnostic ;;
        esac
    done
    cat diagnostic >&2
    exit 1
}
compile
if [[ $result != ok ]]; then cat diagnostic >&2; exit 1; fi
./htmx
# Same generated operation, three representations of the result. No listener.
request() {
    local method=$1 path=$2 status=$3 media=$4 hx=$5
    {
        printf '%s %s HTTP/1.1\r\nHost: localhost\r\nAccept: %s\r\n' "$method" "$path" "$media"
        if [[ $hx == yes ]]; then printf 'HX-Request: true\r\n'; fi
        printf '\r\n'
    } | ./htmx --request >response 2>events
    grep -q "^HTTP/1.1 $status " response || { head -c 500 response >&2; exit 1; }
}
request GET /hello/Ada 200 text/html no
grep -Fq '</main>' response
grep -Fq 'id="greeting">Hello, Ada!' response
request GET /hello/Ada 200 text/html yes
grep -Fq '<h1 id="greeting">Hello, Ada!</h1>' response
if grep -Fq '</main>' response; then exit 1; fi
request GET /hello/Ada 200 application/json yes
grep -Fq '{"name":"Ada"}' response
request DELETE /login 405 text/html yes
echo 'PASS full page, HTMX fragment, JSON negotiation and HTTP 405'
reject() {
    cp "$tests/htmx.rt" probe.rt
    printf '\nfn invalid() { %s }\n' "$1" >>probe.rt
    echo >&"${RATTLE_TEST[1]}"
    compile
    if [[ $result != failed ]] || ! grep -Fq "$2" diagnostic; then
        cat diagnostic >&2
        echo "Expected rejection of $1 ($2)" >&2
        exit 1
    fi
    echo "PASS rejected $1"
}
reject 'html! { <a href={url!(/hello/{false})}></a> };' bool
reject 'html! { <a hx-get={url!(/hello/{false})}></a> };' bool
reject 'html! { <a href={url!(/items?page={true})}></a> };' bool
reject 'html! { <a hx-get={url!(/items?page={true})}></a> };' bool
reject 'html! { <form action={String::from("/login")}></form> };' Url
reject 'html! { <form hx-post={String::from("/login")}></form> };' Url
reject 'html! { <button hx-delete={String::from("/login")}></button> };' Url
reject 'html! { <button hx-target={false}></button> };' bool
reject 'let _ = crate::generated::HomeResponse::Status200(String::new());' Html
reject 'let _ = crate::generated::DataOnlyResponse::Status200(html! {});' Html
reject 'let _ = url!(DELETE /login);' 'no rule'
reject 'html! { <button hx-delete={url!(/login)}></button> };' 'no rule'
reject 'let u=url!(/login); html! { <button hx-delete={u}></button> };' 'Swaps'
reject 'html! { <button hx-get={url!(/api)}></button> };' 'Swaps'
reject 'let u=url!(/api); html! { <button hx-get={u}></button> };' 'Swaps'
reject 'html! { <button hx-delete={url!(/items?page={2_i32})} hx-swap="none"></button> };' 'page'
reject 'html! { <button hx-delete={url!(/items?force={1_i32})} hx-swap="none"></button> };' 'i32'
reject 'let u=url!(/items?page={2_i32}); html! { <button hx-delete={u} hx-swap="none"></button> };' 'Supports'
reject 'html! { <button hx-patch={String::new()}></button> };' 'RouteUrl'
reject 'html! { <button hx-put={String::new()}></button> };' 'RouteUrl'
reject 'html! { <form method="post" action={url!(/hello/{String::from("x")})}></form> };' 'no rule'
reject 'html! { <button hx-delete={url!(/items)} hx-select="#part"></button> };' 'Fragment'
reject 'html! { <button hx-delete={url!(/article/{1_i32})} hx-select="#part"></button> };' 'Fragment'
reject 'html! { <button hx-delete={url!(/article/{false})}></button> };' 'bool'
reject 'let u=url!(/items?force={true}); html! { <a href={u}></a> };' 'Supports'
reject 'let u=url!(/hello/{String::from("x")}); submit(u);' 'Supports'
# Finish on a good build so the incremental compiler exits successfully.
cp "$tests/htmx.rt" probe.rt
echo >&"${RATTLE_TEST[1]}"
compile
if [[ $result != ok ]]; then cat diagnostic >&2; exit 1; fi
writer=${RATTLE_TEST[1]}
exec {writer}>&-
wait "$pid"
