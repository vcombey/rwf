// Isolated in the inspector's shadow root. No app CSS or font downloads.
export const style=`
:host {
  all:initial; position:fixed; z-index:2147483647;
  --gap:16px; --pad:20px; --paper:#1c1c1c; --base:#212120; --hover:#2d2c2b;
  --ink:#f4f3ef; --muted:#b3b2ae; --subtle:#999994; --line:#343432; --edge:#464643;
  --accent:#ff9968; --orange:#f36b30; --ok:#77d6af; --warn:#ffaa72; --danger:#ff9082;
  --ui:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
  --mono:"SFMono-Regular",Consolas,"Liberation Mono",monospace;
  color:var(--ink); color-scheme:dark; font:13px/1.45 var(--ui);
  font-variant-numeric:tabular-nums; -webkit-font-smoothing:antialiased;
  direction:ltr; text-align:left; pointer-events:none;
  inset:max(var(--gap),env(safe-area-inset-top)) max(var(--gap),env(safe-area-inset-right))
        max(var(--gap),env(safe-area-inset-bottom)) max(var(--gap),env(safe-area-inset-left));
  --x:0%; --y:1; --badge-height:36px;
  --offset:calc((100% - var(--badge-height)) * var(--y));
}
:host([data-theme="light"]) {
  color-scheme:light; --paper:#fff; --base:#f8f8f7; --hover:#f1f1ef;
  --ink:#222322; --muted:#656664; --subtle:#767774; --line:#e6e5e2; --edge:#d8d8d5;
  --accent:#d34b14; --ok:#117353; --warn:#b0431b; --danger:#bb3329;
}
* {box-sizing:border-box}
[hidden] {display:none!important}
svg {display:block;width:16px;height:16px;flex:none}
button,summary {font:inherit;cursor:pointer;color:inherit;display:flex;align-items:center;gap:7px}
button {border:0;background:transparent;justify-content:center;white-space:nowrap;min-height:30px;
  padding:0 9px;border-radius:6px;font-weight:500;line-height:1.2}
button:disabled {opacity:.55;cursor:default}
button:hover:not(:disabled),summary:hover {background:var(--hover)}
button:active:not(:disabled) {opacity:.72}
:focus-visible {outline:2px solid var(--orange);outline-offset:-2px}
summary {list-style:none;min-width:0}
summary::-webkit-details-marker {display:none}
summary:after {content:"";width:5px;height:5px;border-right:1.5px solid var(--subtle);
  border-bottom:1.5px solid var(--subtle);transform:rotate(-45deg);margin:0 3px 0 5px;flex:none}
details[open]>summary:after {transform:rotate(45deg) translateY(-2px)}
h2,p,pre {margin:0}
h2 {font-size:14px;font-weight:600;letter-spacing:-.02em}
small,aside,p {font-size:12px;color:var(--muted)}
aside,pre,code,p {overflow-wrap:anywhere}
code,time,pre {font:12px/1.5 var(--mono)}
pre {background:var(--base);white-space:pre-wrap;max-height:230px;overflow:auto;padding:14px var(--pad)}
aside {padding:6px var(--pad)}
.info {flex:1;min-width:0}
.warn {color:var(--warn)!important}
.local,.accepted {color:var(--ok)}
#panel,#badge {position:absolute;pointer-events:auto;left:var(--x);translate:calc(-1 * var(--x)) 0}
#badge {
  top:var(--offset);height:var(--badge-height);touch-action:none;user-select:none;cursor:grab;
  min-height:36px;border-radius:20px;gap:7px;background:#1e1e1d;color:white;padding:0 13px 0 10px;
  border:1px solid #ffffff25;box-shadow:0 2px 6px #0002,0 5px 16px #0001;font-size:12px;
}
#badge:hover {background:#323230}
#badge:active {cursor:grabbing}
#badge svg,.brand svg {width:23px;height:23px;color:var(--orange)}
#badge b {font-weight:700;letter-spacing:-.015em}
#label,#net {display:flex;align-items:center;gap:7px;font-size:12px}
#label {border-left:1px solid #ffffff36;color:#efeeea;padding-left:10px;margin-left:3px}
#label:before,#net:before {content:"";border-radius:50%;width:7px;height:7px;background:#26a577}
:host([data-signal=busy]) #label:before,#net.warn:before {background:#ed9736}
:host([data-signal=error]) #label:before {background:#fa725b}
#panel {
  width:min(500px,100%);height:618px;
  bottom:calc(100% - var(--offset) + 10px);max-height:calc(var(--offset) - 10px);
  background:var(--paper);border:1px solid var(--edge);border-radius:14px;
  box-shadow:0 20px 60px -16px #16100a38,0 3px 14px #16100a12,0 1px 3px #0001;
  overflow:hidden;display:flex;flex-direction:column;
}
:host([data-below]) #panel {
  bottom:auto;top:calc(var(--offset) + var(--badge-height) + 10px);
  max-height:calc(100% - var(--offset) - var(--badge-height) - 10px);
}
#panel.wide {width:min(760px,100%);height:100%}
:host([data-below]) {--wide-offset:0px}
#panel.wide:not([hidden]),#panel.wide:not([hidden]) + #badge {
  --offset:var(--wide-offset,calc(100% - var(--badge-height)));
}
header,nav,footer,.pair,.heading,.toolbar,.brand,#probe,.links,.route,.outcome {display:flex;align-items:center;gap:8px}
header,nav,footer,.toolbar {flex:none}
header {padding:12px 12px 5px var(--pad);gap:2px}
.brand {margin-right:auto;gap:5px;font-weight:450;letter-spacing:-.025em;font-size:15px}
.brand b {margin-left:3px;font-weight:700}
#net {margin-right:9px;color:var(--muted)}
header button,.heading button {width:30px;padding:0;color:var(--muted)}
header button svg {width:17px;height:17px}
#tabs {gap:23px;padding:0 var(--pad);box-shadow:inset 0 -1px var(--line)}
#tabs button {position:relative;min-height:42px;padding:0;border-radius:0;color:var(--muted);
  font-size:13px;font-weight:500;letter-spacing:-.01em;background:none}
#tabs button:is(:hover,[aria-pressed=true]) {color:var(--ink)}
#tabs button[aria-pressed=true]:after {content:"";position:absolute;inset:auto 0 0;height:2px;background:var(--orange)}
#tabs button[aria-pressed=true] svg {color:var(--accent)}
.view {flex:1;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--edge) transparent}
#events {min-height:0;flex:1;display:flex;flex-direction:column}
footer,.toolbar {border-top:1px solid var(--line);padding:5px calc(var(--pad) - 8px);gap:4px}
footer {background:var(--base);color:var(--muted)}
footer button,.toolbar button {font-size:12px;padding:0 8px;gap:6px}
footer svg,.toolbar svg {width:15px;height:15px}
#issues {margin-left:auto}
#notice:not(:empty) {padding:9px var(--pad);border-top:1px solid var(--line);color:var(--muted);overflow-wrap:anywhere}
.empty {text-align:center;padding:56px var(--pad)}
/* One action per disclosure. Its spine connects the actual request stages. */
.action {border-bottom:1px solid var(--line)}
.action>summary {gap:12px;padding:15px var(--pad)}
.action>summary .info {display:grid;gap:4px}
.route b {font:600 12px var(--mono);color:var(--accent)}
.route code {font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.outcome {gap:4px;font-size:12px;font-weight:550;text-transform:capitalize}
.outcome svg {stroke-width:2}
.outcome.queued {color:var(--warn)}
.steps {position:relative;padding:0 0 12px}
.steps:before {content:"";position:absolute;top:15px;bottom:27px;left:calc(var(--pad) + 10px);width:1px;background:var(--edge)}
.steps details {position:relative}
.steps summary {padding:4px var(--pad);min-height:32px;gap:12px;font-size:13.5px}
.steps .phase {margin-top:5px}
.steps .phase:before {content:"";position:absolute;top:-3px;left:calc(var(--pad) + 32px);right:var(--pad);border-top:1px solid var(--line)}
.steps .phase .step {font-weight:600}
.steps summary:after {opacity:0}
.steps summary:is(:hover,:focus-visible):after,.steps details[open] summary:after {opacity:1}
.steps summary:hover,.steps details[open]>summary {background:var(--base)}
.steps .info {display:flex;align-items:center;gap:8px}
.steps .info code {font-size:11px;color:var(--muted)}
.steps .tag {display:grid;place-items:center;flex:none;width:21px;height:23px;background:var(--paper);color:var(--muted)}
.steps summary:hover .tag,.steps details[open] .tag {background:var(--base)}
.steps .tag svg {width:15px;height:15px}
.steps .tag.local {color:var(--accent)}
.steps .tag.success {color:var(--ok)}
.steps time {text-align:right;width:58px;color:var(--muted)}
.bar {flex:none;width:15%;height:4px}
.bar[style] {background:var(--hover);border-radius:1px}
.bar[style]:before {content:"";display:block;width:max(2px,var(--width));height:100%;background:var(--orange);border-radius:1px}
.steps .phase~details .bar[style]:before {background:var(--subtle)}
#filters {padding:8px calc(var(--pad) - 8px);gap:2px;border-bottom:1px solid var(--line)}
#filters button {font-size:12px;color:var(--muted)}
#filters [aria-pressed=true] {color:var(--ink);background:var(--hover)}
.toolbar small {margin-right:auto;padding-left:8px}
#list details {border-bottom:1px solid var(--line)}
#list summary {padding:10px var(--pad);gap:10px}
#list .tag {min-width:55px;font-size:12px;font-weight:550}
#list .info small {display:block;overflow-wrap:anywhere;margin-top:1px}
#list time {color:var(--muted);font-size:11px}
#list p {padding:40px var(--pad);text-align:center}
.links,#scope {padding:7px var(--pad) 10px}
.links button,#scope button {background:var(--hover);font-size:12px}
#scope button {color:var(--accent)}
/* Replica tables and controls */
.group,.heading {padding:18px var(--pad)}
.heading {gap:10px;padding-block:12px}
#size {margin-left:auto}
.group+.group,#database .group {border-top:1px solid var(--line)}
.group p {margin-top:3px}
.group button,.table-info button {border:1px solid var(--edge);box-shadow:0 1px 1px #00000008;padding:0 12px;min-height:33px;font-size:12px}
.group button.primary {background:var(--ink);color:var(--paper);border-color:transparent}
.group button.primary:hover {opacity:.85}
.group button svg {width:14px;height:14px}
.pair {gap:10px}
.group>.pair {margin-top:12px}
.group.pair,.table-info .pair,#database .pair {justify-content:space-between}
input,textarea {width:100%;min-width:0;border-radius:6px;background:var(--paper);border:1px solid var(--edge);
  padding:7px 10px;color:var(--ink);font:12px/1.5 var(--mono)}
textarea {display:block;min-height:76px;margin-top:10px;resize:vertical;background:var(--base)}
#probe {margin-top:10px}
#availability aside {padding:6px 0 0}
#schema>details>summary,#result summary {min-height:38px;gap:10px;padding:7px var(--pad)}
#schema>details>summary svg {color:var(--subtle)}
#schema>details>summary small {min-width:62px;text-align:right}
#schema>details>summary code {font-size:13px}
#schema>details[open]>summary {font-weight:600;color:var(--accent)}
.table-info {padding:12px var(--pad);background:var(--base);border-block:1px solid var(--line)}
.table-info p,#pins {font-size:11.5px;color:var(--muted)}
#pins:not(:empty) {padding:10px var(--pad) 14px}
.table-info .pair {align-items:start}
.columns {font-size:12px;line-height:30px;min-width:0}
.columns code {display:block;color:var(--muted)}
.table-info button {background:var(--paper)}
.rule {display:grid;grid-template-columns:1fr 54px 58px;align-items:center;gap:10px;padding:7px 0;
  border-top:1px solid var(--line);font-size:12px}
.rule span {text-align:right}
.rule small {display:block;font-size:11px}
.rule.headings {text-transform:uppercase;letter-spacing:.05em;font-size:10px;color:var(--muted);font-weight:600;margin-top:8px;border:0}
.rule.headings span:first-child {text-align:left}
#result>small {display:block;margin:10px 0}
#result summary {padding-inline:0;border-top:1px solid var(--line)}
#result code,#result small {display:block}
.modes {margin-top:12px}
.modes button {display:flex;width:100%;padding:0 12px;min-height:39px;border:0;box-shadow:none;
  color:var(--muted);gap:10px;font-size:13px}
.modes button svg {width:16px;height:16px}
.modes button span {color:var(--ink)}
.modes button small {margin-left:auto}
.modes button i {width:14px;height:14px;border:1px solid var(--edge);border-radius:50%}
.modes button[aria-pressed=true] {background:var(--base);color:var(--accent)}
.modes button[aria-pressed=true] i {border:4px solid var(--orange)}
#rebuild {color:var(--danger)}
@media(max-width:515px) {
  :host {--gap:9px;--pad:14px}
  #tabs {justify-content:space-between;gap:0}
  #tabs button {gap:4px;font-size:12px}
  #expand,.bar {display:none}
  .steps summary {gap:8px}
  .steps summary:after {display:none}
  .steps .info {gap:4px}
  .action>summary {gap:5px}
  .action>summary small,.steps time {font-size:11px}
  .route code {font-size:12px}
  footer button,#filters button {font-size:11.5px;padding:0 5px;gap:4px}
  footer,.toolbar {gap:0}
  .rule {gap:4px}
  .modes button {padding:0 6px;gap:7px}
  .modes button small {font-size:11px}
  #list .tag {min-width:45px;font-size:11px}
  #list summary {gap:5px}
}
@media(max-width:380px) {
  #tabs button svg,.toolbar svg,#schema>details>summary svg {display:none}
  #tabs button {font-size:13px}
  .modes button {font-size:12px}
  #schema>details>summary small {min-width:48px}
  #net {font-size:11px}
  .steps .step {font-size:12px}
}
@media(max-width:355px) {
  footer button:not(#issues) svg,.outcome svg {display:none}
  .modes button svg {display:none}
  .brand {font-size:13px}
  #filters button {font-size:11px}
  .toolbar small {font-size:10px}
}
@media(max-height:500px) {
  header {padding-block:3px}
  #tabs button {min-height:31px}
  footer {padding-block:0}
}
@media(prefers-reduced-motion:no-preference) {
  #panel {animation:open .14s ease-out}
  @keyframes open {from {opacity:0;transform:translateY(4px)}}
}
`;
