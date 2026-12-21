#!/usr/bin/env bash
# Run in a freshly staged starter package with a compiled RWF generator.
set -euo pipefail
tests=$(cd "$(dirname "$0")" && pwd -P)
mode=$1
cd "$2"
prepare() {
    cat >parts <<'PARTS'
#![dialect(Rust)]
use crate::rwf::*;
pub fn panel(title: &str, children: Html) -> Html {
    html! { <section>{title}{children}</section> }
}
pub fn footer() -> Html { html! { <footer>Fin</footer> } }
PARTS
    jq --rawfile parts parts --rawfile views "$tests/views.rt" \
      '.["parts.rt"]=$parts | .["views.rt"]=$views' source.json >valid
    reject() {
        count=$((count+1))
        jq --arg value "$1" '.["views.rt"] |= sub("<Message [{]name[}] />";$value)' valid >"bad-$count.json"
        echo "$2" >"bad-$count.error"
    }
    count=0
    reject '<Message />' 'missing argument name'
    reject '<Message {name} {name} />' 'duplicate argument name'
    reject '<Message typo={name} />' 'unknown argument typo'
    reject '<Missing />' 'unknown component'
    reject '<Card title="Title" />' 'missing argument children'
    reject '<Card title="Title" children={simple}>Body</Card>' 'duplicate argument children'
    reject '<Card title="Title">Body</Other>' 'expected </Card>'
    reject '<Badge label={label} >Body</Badge>' 'unknown argument children'
}
if [[ $mode == --prepare ]]; then prepare; exit 0; fi
[[ $mode == --run ]]
generator=$3
for file in bad-*.json; do
    cp "$file" source.json
    if { "$generator"; } >log 2>&1 || ! grep -Fq -f "${file%.json}.error" log; then
        cat log >&2
        echo "Expected $(cat "${file%.json}.error") for $file" >&2
        exit 1
    fi
done
echo 'PASS component diagnostics'
cp valid source.json
"$generator"
sed 's/host::main();/assert!(http::run(views::test()).is_ok());/' main.rt >entry
mv entry main.rt
bash "$tests/compile.sh" view_test
./view_test
