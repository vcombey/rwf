// Resolve source spans against the exact snapshot shipped with the explorer.
// This is a static index. Don't guess a target from a globally unique spelling.
import { api, framework, hooks } from './framework.mjs'
import { tokenizeLines } from './guide-syntax.mjs'

const declaration = /^(?:pub(?:\(crate\))? )?(?:async )?(?:fn|struct|enum|type|trait|const|mod|macro_rules!)\s+(\w+)/
const sqlStart = /\bsql!\([^"]*?"/

function define(file, line, start, name) {
  const symbol = { path: file.path, line: line + 1, uses: [] }
  file.tokens[line].push({ start, name, symbol })
  return symbol
}

function reference(file, i, start, name, symbol, owner, direct = false) {
  if (!symbol) return
  const line = i + 1
  file.tokens[i].push({ start, name, target: symbol })
  const last = symbol.uses.at(-1)
  if (last?.path === file.path && last.line === line) last.direct ||= direct
  else symbol.uses.push({ path: file.path, line, owner, direct })
}

// Index the OpenAPI source of generated types and match each HTTP operation
// to its own action. Route modules all declare a function called action.
function contract(file, index, messages) {
  let route, operation, section, schema, handler
  const components = new Map()
  file.lines.forEach((line, i) => {
    const path = line.match(/^  (\/[^:]*):$/)
    if (path) {
      route = path[1].replace(/\{(\w+)\}/g, '[$1]')
      const key = path[1].replace(/\{\w+\}/g, '{}')
      file.defs.set(key, define(file, i, 2, path[1]))
    }
    const verb = line.match(/^    (get|post|query|delete|put|patch):$/)
    if (verb) {
      const path = 'routes' + (route === '/' ? '' : route) + '/' + verb[1] + '.rt'
      operation = define(file, i, 4, verb[1])
      handler = index.get(path)
    }
    const id = line.match(/^      operationId: (\w+)/)
    if (id && operation) {
      const title = id[1][0].toUpperCase() + id[1].slice(1)
      for (const suffix of ['Response','View','Field','200Payload']) file.defs.set(title + suffix, operation)
      reference(file, i, id[0].length - id[1].length, id[1], handler?.defs.get('action'), id[1], true)
    }
    // RWF generates the validator and message calls from these contract keys.
    if (/^      requestBody:/.test(line)) {
      reference(file, i, 6, 'requestBody', handler?.defs.get('validate'), route)
    }
    const group = line.match(/^  (\w+):$/)
    if (group) section = group[1]
    const key = line.match(/^    (['"]?)(\w+)\1:/)
    if (key && section) {
      const symbol = define(file, i, 4 + key[1].length, key[2])
      components.set(section + '/' + key[2], symbol)
      if (section === 'schemas') {
        schema = key[2]
        file.defs.set(schema, symbol)
      }
    }
    const field = line.match(/^        (\w+):/)
    if (section === 'schemas' && field) {
      reference(file, i, 8, field[1], messages.get(schema + '.' + field[1]), schema)
    }
  })
  file.lines.forEach((line, i) => {
    for (const ref of line.matchAll(/(?<=['"])#\/components\/(\w+\/(\w+))/g)) {
      reference(file, i, ref.index + ref[0].length - ref[2].length, ref[2], components.get(ref[1]), '$ref')
    }
  })
}

// Match overloads by arity, counting commas only in the outer argument list.
function sqlSignature(name, args) {
  let depth = 0, count = /^\s*\)/.test(args) ? 0 : 1
  for (const char of args) {
    if (char === '(') depth++
    if (char === ')') {
      if (!depth) return name.toLowerCase() + '/' + count
      depth--
    }
    if (char === ',' && !depth) count++
  }
}

function database(file, i, line, db, owner, offset = 0, direct = true) {
  line = line.replace(/--.*|'(?:''|[^'])*'/g, m => (m.startsWith("'") ? '?' : '').padEnd(m.length))
  for (const m of line.matchAll(/\b(?:FROM|INTO|JOIN|UPDATE|REFERENCES|ON)\s+(\w+)/gi)) {
    reference(file, i, offset + m.index + m[0].length - m[1].length, m[1], db.tables.get(m[1]), owner)
  }
  for (const m of line.matchAll(/\b(\w+)\s*\(/g)) {
    const key = sqlSignature(m[1], line.slice(m.index + m[0].length))
    const fn = db.functions.get(key)
    if (fn?.path === file.path && fn.line === i + 1) continue
    reference(file, i, offset + m.index, m[1], fn, owner, direct)
  }
}

function javascript(file) {
  const spans = tokenizeLines(file.lines, 'js')
  file.lines.forEach((line, i) => {
    for (const m of line.matchAll(/(?<![.\w$])([a-zA-Z_$][\w$]*)\s*(?=[(,)])/g)) {
      const fn = file.defs.get(m[1])
      if (!fn || file.tokens[i].some(t => t.start === m.index)) continue
      if (spans[i].some(s => s.start <= m.index && m.index < s.end && ['string','comment'].includes(s.kind))) continue
      reference(file, i, m.index, m[1], fn, file.path, line[m.index + m[0].length] === '(')
    }
  })
}

function rattle(file, index, db) {
  const {path, lines, tokens, defs} = file
  const module = name => index.get(name === 'generated' ? 'openapi.yaml' : name.replaceAll('::', '/') + '.rt')
  const imports = new Map()
  const importedModules = new Map()
  // tools/stage.sh exposes the optional verification library as policy.
  if (index.has('specs/policy.rt')) importedModules.set('policy', index.get('specs/policy.rt'))
  const resolveModule = name => importedModules.get(name) || module(name)
  for (const line of lines) {
    const use = line.match(/^(?:pub )?use crate::([\w:]+)::(.+);/)
    if (!use) continue
    const source = module(use[1])
    if (use[2] === '*') {
      if (!source) continue
      for (const [name, def] of source.defs) imports.set(name, def)
    } else for (const item of use[2].replace(/[{}]/g, '').split(',')) {
      const [name, alias] = item.trim().split(/\s+as\s+/)
      // A module import such as crate::model::draft has no parent model.rt.
      const child = module(use[1] + '::' + name)
      if (child) importedModules.set(alias || name, child)
      if (!source) continue
      imports.set(alias || name, source.defs.get(name))
      imports.set(name, source.defs.get(name))
    }
  }
  const syntax = tokenizeLines(lines, 'rt')
  let owner = path, sql = false
  lines.forEach((line, i) => {
    const def = tokens[i][0]
    if (def) owner = def.name
    let source = line
    const start = !sql && line.match(sqlStart)
    if (start || sql) {
      const from = sql ? 0 : start.index + start[0].indexOf('"') + 1
      if (!sql) tokens[i].push({start: from - 1, name: '"', sql: true})
      const delimiter = sql || '"' + (start[0].match(/r(#+)"$/)?.[1] || '')
      const end = line.indexOf(delimiter, from)
      database(file, i, line.slice(from, end < 0 ? undefined : end), db, owner, from)
      sql = end < 0 && delimiter
      if (!sql) tokens[i].push({start: end, name: '"', sql: false})
      const left = start ? from - 1 : 0
      const right = sql ? line.length : end + delimiter.length
      source = line.slice(0, left).padEnd(right) + line.slice(right)
    }
    // Keep the original offsets when skipping literals, comments and SQL.
    source = source.replace(/\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'/g, m => ' '.repeat(m.length))
    if (/^\s*sync_function!\(/.test(source)) database(file, i, source, db, path, 0, false)
    for (const match of source.matchAll(/\b[A-Za-z_]\w*/g)) {
      const {index: at, 0: name} = match
      if (def?.start === at) continue
      const before = source.slice(0, at)
      const after = source.slice(at + name.length)
      const direct = /^\s*(?:!|(?:::<[^>]+>)?\()/.test(after)
      const qualified = before.match(/(\w+)::$/)
      let symbol
      if (before.endsWith('<') && /^[A-Z]/.test(name) && syntax[i].some(s => s.kind === 'tag' && s.end === at)) {
        const fn = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
          .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase()
        const component = defs.get(fn) || imports.get(fn)
        if (component) {
          reference(file, i, at, name, component, owner, true)
          continue
        }
      }
      if (name === 'url' && after.startsWith('!(')) {
        const route = after.slice(2).split(/[?)]/, 1)[0].replace(/\{[^}]+\}/g, '{}')
        symbol = module('generated')?.defs.get(route)
        reference(file, i, at, name, symbol, owner, true)
        continue
      }
      if (qualified && qualified[1] !== 'crate') {
        const prefix = before.match(/\bcrate::((?:\w+::)+)$/)?.[1].slice(0, -2)
        const parent = prefix ? module(prefix) : resolveModule(qualified[1])
        symbol = parent?.defs.get(name)
      } else if (qualified || /^::/.test(after) && /^[a-z]/.test(name)) {
        const target = qualified ? module(name) : resolveModule(name)
        if (target) {
          tokens[i].push({start: at, name, target: {path: target.path}})
          continue
        }
      } else if (!before.endsWith('.') && (direct || /^[A-Z]/.test(name) || /^(?:pub )?use /.test(source))) {
        symbol = defs.get(name) || imports.get(name)
        if (name.startsWith('msg_')) symbol ??= index.get('messages.mf2.json')?.defs.get(name)
      }
      if (!symbol && qualified?.[1] === 'crate' && name === 'rwf') {
        tokens[i].push({ start: at, name, href: framework })
      } else if (!symbol && (!qualified || qualified[1] === 'rwf') && !before.endsWith('.') && api.has(name) &&
                 (direct || /^[A-Z]/.test(name) || source.startsWith('use crate::rwf'))) {
        tokens[i].push({ start: at, name, href: framework + '#L' + api.get(name) })
      } else {
        reference(file, i, at, name, symbol, owner, direct)
      }
    }
  })
}

export function sourceIndex(files) {
  const index = new Map()
  const db = { tables: new Map(), functions: new Map() }
  const messages = new Map()
  const rank = p => p === 'routes/get.rt' ? 0 : p.includes('/') ? 2 : 1
  for (const path of Object.keys(files).sort((a,b) => rank(a) - rank(b))) {
    const lines = files[path].replace(/\n$/, '').split('\n')
    const file = {path, lines, tokens: lines.map(() => []), defs: new Map()}
    index.set(path, file)
    const hookFile = path.replace(/^routes\/.*\//, 'routes/')
    let form
    lines.forEach((line, i) => {
      if (path.endsWith('.rt')) {
        const def = line.match(declaration)
        if (def) {
          file.defs.set(def[1], define(file, i, def[0].length - def[1].length, def[1]))
          const href = hooks.get(hookFile + ':' + def[1])
          if (href) file.tokens[i][0].href = href
        }
        if (line.startsWith('impl ')) form = line.match(/^impl (\w+)Messages for \1 \{/)?.[1]
        if (line.startsWith('}')) form = undefined
        const method = form && line.match(/^\s+fn ((\w+)_message)\(/)
        if (method) messages.set(form + '.' + method[2], define(file, i, line.indexOf(method[1]), method[1]))
      } else if (path.endsWith('.mjs')) {
        const fn = line.match(/^(?:export )?(?:async )?function ([\w$]+)\(/)
        if (fn) file.defs.set(fn[1], define(file, i, fn[0].length - fn[1].length - 1, fn[1]))
      } else if (path.endsWith('messages.mf2.json')) {
        const key = line.match(/^      "(\w+)":/)
        if (key && !file.defs.has('msg_' + key[1])) file.defs.set('msg_' + key[1], define(file, i, 7, key[1]))
      } else if (path.endsWith('.sql')) {
        const table = line.match(/^CREATE TABLE (\w+)/i)
        if (table) db.tables.set(table[1], define(file, i, 13, table[1]))
        const fn = line.match(/^CREATE (?:OR REPLACE )?FUNCTION (\w+)\s*\((.*)/i)
        if (fn) {
          const symbol = define(file, i, line.indexOf(fn[1]), fn[1])
          file.defs.set(fn[1], symbol)
          const key = sqlSignature(fn[1], fn[2])
          if (key) db.functions.set(key, db.functions.has(key) ? null : symbol)
        }
      }
    })
  }
  contract(index.get('openapi.yaml'), index, messages)
  for (const file of index.values()) {
    if (file.path.endsWith('.rt')) rattle(file, index, db)
    if (file.path.endsWith('.sql')) file.lines.forEach((line,i) => database(file, i, line, db, file.path))
    if (file.path.endsWith('.mjs')) javascript(file)
    for (const row of file.tokens) row.sort((a,b) => a.start - b.start)
  }
  return index
}
