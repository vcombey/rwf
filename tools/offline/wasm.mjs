import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
const pkg = process.argv[2];
const read = name => readFileSync(pkg + '/' + name, 'utf8');
const out = pkg + '/wasm';
const manifest = JSON.parse(read('offline.json'));
const sources = JSON.parse(read('sources.json'));

// Strip only proof syntax outside literals and comments. Unsupported Rattle
// constructs are errors from rustc, never substituted with placeholder code.
function rust(source) {
  const tokens = /\/\/[^\n]*|\/\*[^]*?\*\/|r(#+)"[^]*?"\1|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|#!\[(?:dialect|targets|total)[^\]]*\]|#\[(?:total|derive\(Drop\))\]|use std::marker::Unconditional;|\+\s*(?:Unconditional|Drop)\b|\b(?:ghost|requires|ensures)(?:\s+\w+\s*:?)?\s*\{|[{}]/g;
  let result = '', offset = 0, depth = 0, field = false;
  for (const match of source.matchAll(tokens)) {
    const [token] = match;
    if (depth) {
      if (token === '{') depth++;
      if (token === '}' && --depth === 0) {
        offset = match.index + 1;
        if (field && /[,;]/.test(source[offset])) offset++;
      }
    } else if (/^(?:#|use std::marker|\+|ghost|ensures|requires)/.test(token)) {
      result += source.slice(offset,match.index);
      offset = match.index + token.length;
      if (token.endsWith('{')) { depth = 1; field = token.startsWith('ghost'); }
    }
  }
  if (depth) throw new Error('incomplete proof block');
  return result + source.slice(offset);
}

function emit(name, source) {
  const file = out + '/' + name + '.rs';
  mkdirSync(dirname(file), {recursive:true});
  writeFileSync(file, rust(source));
}
function section(name, from, until) {
  const text = read(name + '.rt'), i = text.indexOf(from), j = text.indexOf(until,i+1);
  if (i < 0 || j < 0) throw new Error('missing shared definition ' + name + ' ' + from);
  return text.slice(i,j);
}

const modules = new Set(), statements = new Set();
function include(name) {
  if (modules.has(name)) return;
  const path = name + '.rt', source = read(path);
  if (!source.startsWith('#![dialect(Rattle)]') ||
      /\b(oauth|mail|mailer|crypto|http_client|client|federation|std::(?:env|fs|net|process)|Redirect::SignIn|Redirect::SignOut|hash_password|verify_password|unsafe)\b|\b(?:include|include_str|include_bytes|env|option_env)\s*!/.test(source))
    throw new Error(sources[path] + ': server-only capability in offline route');
  modules.add(name);
  for (const [,key] of source.matchAll(/\bsql!\(\s*(stmt_\w+)/g)) statements.add(key);
  for (const file of Object.keys(sources)) {
    const dep = file.slice(0,-3);
    if (new RegExp('\\bcrate::' + dep.replaceAll('/', '::') + '\\b').test(source)) include(dep);
  }
  emit(name,source);
}
for (const route of manifest.routes) include('route_' + route.name);
let generated = read('browser.generated');
// Shared components may match validation errors from other forms.
for (const [definition,name] of read('generated.rt').matchAll(/^pub enum (\w+Error)\{[^{}]*\}$/gm)) {
  if (!generated.includes('pub enum ' + name + '{')) generated += '\n' + definition;
}
for (const [,name] of generated.matchAll(/crate::(source_\d+)::layout/g)) include(name);

const queries = [];
emit('generated',generated.split('\n').filter(line => {
  const key = line.match(/^(?:statement!\(|")(stmt_\w+)/)?.[1];
  if (!key) return true;
  if (!statements.has(key)) return false;
  if (line.startsWith('"')) queries.push(JSON.parse(line.match(/Some\(\(("(?:\\.|[^"\\])*")/)[1]));
  return true;
}).join('\n'));
if (queries.length !== statements.size) throw new Error('missing offline statement');
// Check column access, joins, predicates and function resolution against the
// actual projected schema, including columns used only in WHERE or RETURNING.
const schema = 'rwf_check_' + process.pid;
execFileSync('psql',['-Xq','-v','ON_ERROR_STOP=1'],{input:
  'BEGIN; CREATE SCHEMA ' + schema + '; SET LOCAL search_path=' + schema + ',pg_catalog;\n' +
  manifest.ddl + '\n' + queries.map((sql,i) => {
    if (/\b(?:public|pg_catalog|information_schema|rwf_runtime)\s*\.|;|\\/.test(sql))
      throw new Error('offline statements must use the projected search path');
    return 'PREPARE q' + i + ' AS ' + sql + ';';
  }).join('\n') + '\nROLLBACK;\n'});

for (const name of ['bindings','encoding','errors','input','schema','transport','wire','rows','json','pattern'])
  emit(name,read(name + '.rt'));
emit('rules',read('rwf_host/rules.rt'));
emit('rwf',read('rwf.rt').split('pub use crate::streaming')[0]
  .replace(/pub fn hash_password[^]*?use crate::channel::reply;/,'use crate::channel::reply;')
  .replace('pub use crate::channel::transaction;',''));
emit('crypto',section('crypto','use std::fmt::Write','pub fn random_bytes') +
  section('crypto','pub fn equal','fn pbkdf'));
emit('host',section('host','pub struct Route','use crate::channel') +
  'use std::collections::BTreeMap;\n' + section('host','pub type Map','pub struct Response') +
  section('host','pub fn matches','fn weight') + 'pub ' + section('host','fn shared_layouts','// Form feedback'));
emit('forms',section('forms','use crate::rwf','pub async fn feedback'));
emit('channel',readFileSync(new URL('bridge.rs',import.meta.url),'utf8') +
  '\n' + section('channel','pub struct Incoming','    pub async fn run') +
  'pub fn csrf_status(&self,_:&str)->u32 {403} }\n');
function declarations(prefix) {
  const dirs = new Set();
  let text = '';
  for (const file of modules) {
    if (!file.startsWith(prefix)) continue;
    const [child, sub] = file.slice(prefix.length).split('/');
    if (sub) dirs.add(child);
    else text += 'pub mod ' + child + ';\n';
  }
  for (const child of dirs) text += 'pub mod ' + child + ' {\n' + declarations(prefix+child+'/') + '}\n';
  return text;
}
let policy = '';
if (existsSync(pkg+'/policy.rt')) {
  emit('policy',read('policy.rt'));
  policy = 'extern crate self as policy; mod policy_impl {include!("policy.rs");} pub use policy_impl::*;';
}
emit('lib',read('browser.urls') + '\n' + policy + '\n' +
  'extern crate self as rwf_rules; mod rules; pub use rules::*;\n' +
  'mod postgres { pub use crate::Cardinality; }\n' +
  '#[macro_use] mod rwf; #[macro_use] mod bindings;\n' +
  'mod encoding; mod errors; mod input; mod schema; mod transport; mod wire; mod rows; mod json; mod pattern;\n' +
  'mod host; mod generated; mod channel; mod crypto; mod forms;\n' + declarations(''));
execFileSync('rustc',['--edition=2021','--crate-type=cdylib','--target=wasm32-unknown-unknown',
  '-Awarnings','-Copt-level=s','-Cstrip=symbols','lib.rs','-o','../routes.wasm'],{cwd:out,stdio:'inherit'});
