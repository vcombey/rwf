// Resolve source spans against the exact snapshot shipped with the explorer.
// This is a static index. Don't guess a target from a globally unique spelling.
export const journal = 'examples/journal/'
const proof = 'examples/verified-delete/'
const declaration = /^(?:pub(?:\(crate\))? )?(?:fn|struct|enum|type|trait|const|mod|macro_rules!)\s+(\w+)/
const sqlStart = /\b(?:sql|one)!\([^"]*?"/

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

function project(path) {
  if (path.startsWith('starter/')) return 'starter/'
  if (path.startsWith(proof)) return proof
  return journal
}

function modulePath(path, name) {
  const root = project(path)
  if (root === proof) return root + 'src/' + name + '.rt'
  if (['components','mcp','validation','refresh'].includes(name)) return root + name + '.rt'
  if (name === 'generated') return root + 'openapi.yaml'
  if (path.startsWith('compiler/')) return 'compiler/' + name + '.rt'
  if (['host','http','forms','channel','live','crypto'].includes(name)) return 'host/' + name + '.rt'
  if (name === 'postgres') return 'native/postgres.rt'
  return 'src/' + name + '.rt'
}

// Index the OpenAPI source of generated types and match each HTTP operation
// to its own action. Route modules all declare a function called action.
function contract(file, index) {
  const root = project(file.path)
  let route, operation, section
  const components = new Map()
  file.lines.forEach((line, i) => {
    const path = line.match(/^  (\/[^:]*):$/)
    if (path) {
      route = path[1].replace(/\{(\w+)\}/g, '_$1')
      const key = path[1].replace(/\{\w+\}/g, '{}')
      file.defs.set(key, define(file, i, 2, path[1]))
    }
    const verb = line.match(/^    (get|post|query|delete|put|patch):$/)
    if (verb) {
      const path = root + 'routes' + (route === '/' ? '' : route) + '/' + verb[1] + '.rt'
      operation = define(file, i, 4, verb[1])
      operation.action = index.get(path)?.defs.get('action')
    }
    const id = line.match(/^      operationId: (\w+)/)
    if (id && operation) {
      const title = id[1][0].toUpperCase() + id[1].slice(1)
      for (const suffix of ['Response','View','Field','200Payload']) file.defs.set(title + suffix, operation)
      reference(file, i, id[0].length - id[1].length, id[1], operation.action, id[1], true)
    }
    const group = line.match(/^  (\w+):$/)
    if (group) section = group[1]
    const key = line.match(/^    (\w+):/)
    if (key && section) {
      const symbol = define(file, i, 4, key[1])
      components.set(section + '/' + key[1], symbol)
      if (section === 'schemas') file.defs.set(key[1], symbol)
    }
  })
  file.lines.forEach((line, i) => {
    for (const ref of line.matchAll(/#\/components\/(\w+\/(\w+))/g)) {
      reference(file, i, ref.index + ref[0].length - ref[2].length, ref[2], components.get(ref[1]), '$ref')
    }
  })
}

function database(file, i, line, tables, owner, offset = 0) {
  for (const m of line.matchAll(/\b(?:FROM|INTO|JOIN|UPDATE|REFERENCES|ON)\s+(\w+)/gi)) {
    reference(file, i, offset + m.index + m[0].length - m[1].length, m[1], tables.get(m[1]), owner)
  }
}

function rattle(file, index, tables) {
  const {path, lines, tokens, defs} = file
  const module = name => index.get(modulePath(path, name))
  const imports = new Map()
  for (const line of lines) {
    const use = line.match(/^(?:pub )?use crate::(\w+)::(.+);/)
    if (!use) continue
    const source = module(use[1])
    if (!source) continue
    const names = use[2] === '*' ? source.defs.keys() : use[2].match(/\w+/g) || []
    for (const name of names) imports.set(name, source.defs.get(name))
  }
  let owner = path, sql = false
  lines.forEach((line, i) => {
    const def = tokens[i][0]
    if (def) owner = def.name
    let source = line
    const start = !sql && line.match(sqlStart)
    if (start || sql) {
      const from = sql ? 0 : start.index + start[0].indexOf('"') + 1
      if (!sql) tokens[i].push({start: from - 1, name: '"', sql: true})
      const end = line.indexOf('"', from)
      database(file, i, line.slice(from, end < 0 ? undefined : end), tables, owner, from)
      sql = end < 0
      if (!sql) tokens[i].push({start: end, name: '"', sql: false})
      const left = start ? from - 1 : 0
      const right = sql ? line.length : end + 1
      source = line.slice(0, left).padEnd(right) + line.slice(right)
    }
    // Keep the original offsets when skipping literals, comments and SQL.
    source = source.replace(/\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'/g, m => ' '.repeat(m.length))
    for (const match of source.matchAll(/\b[A-Za-z_]\w*/g)) {
      const {index: at, 0: name} = match
      if (def?.start === at) continue
      const before = source.slice(0, at)
      const after = source.slice(at + name.length)
      const direct = /^\s*(?:!|(?:::<[^>]+>)?\()/.test(after)
      const qualified = before.match(/(\w+)::$/)
      let symbol
      if (name === 'url' && after.startsWith('!(')) {
        const route = after.slice(2).split(/[?)]/, 1)[0].replace(/\{[^}]+\}/g, '{}')
        symbol = module('generated')?.defs.get(route)
        reference(file, i, at, name, symbol, owner, true)
        continue
      }
      if (qualified && qualified[1] !== 'crate') {
        symbol = module(qualified[1])?.defs.get(name)
      } else if (qualified || /^::/.test(after) && /^[a-z]/.test(name)) {
        const target = module(name)
        if (target) {
          tokens[i].push({start: at, name, target: {path: target.path}})
          continue
        }
      } else if (!before.endsWith('.') && (direct || /^[A-Z]/.test(name) || /^(?:pub )?use /.test(source))) {
        symbol = defs.get(name) || imports.get(name)
        if (after.startsWith('!')) symbol ??= module('rwf')?.defs.get(name)
        if (name.startsWith('msg_')) symbol ??= index.get(project(path) + 'messages.mf2.json')?.defs.get(name)
      }
      reference(file, i, at, name, symbol, owner, direct)
    }
  })
}

export function sourceIndex(files) {
  const index = new Map()
  const tables = new Map()
  const rank = p => p === journal + 'routes/get.rt' ? 0 : p.startsWith(journal) ? 1 : 2
  for (const path of Object.keys(files).sort((a,b) => rank(a) - rank(b))) {
    const lines = files[path].replace(/\n$/, '').split('\n')
    const file = {path, lines, tokens: lines.map(() => []), defs: new Map()}
    index.set(path, file)
    lines.forEach((line, i) => {
      if (path.endsWith('.rt')) {
        const def = line.match(declaration)
        if (def) file.defs.set(def[1], define(file, i, def[0].length - def[1].length, def[1]))
      } else if (path.endsWith('messages.mf2.json')) {
        const key = line.match(/^      "(\w+)":/)
        if (key && !file.defs.has('msg_' + key[1])) file.defs.set('msg_' + key[1], define(file, i, 7, key[1]))
      } else if (path.endsWith('.sql')) {
        const table = line.match(/^CREATE TABLE (\w+)/i)
        if (table) tables.set(table[1], define(file, i, 13, table[1]))
      }
    })
  }
  for (const file of index.values()) {
    if (file.path.endsWith('openapi.yaml')) contract(file, index)
    // Re-exported helpers keep the same declaration and reference list.
    for (const line of file.lines) {
      const use = line.match(/^pub use crate::(\w+)::(.+);/)
      if (!use) continue
      const source = index.get(modulePath(file.path, use[1]))
      for (const name of use[2].match(/\w+/g) || []) {
        const def = source?.defs.get(name)
        if (def) file.defs.set(name, def)
      }
    }
  }
  for (const file of index.values()) {
    if (file.path.endsWith('.rt')) rattle(file, index, tables)
    if (file.path.endsWith('.sql')) file.lines.forEach((line,i) => database(file, i, line, tables, file.path))
    for (const row of file.tokens) row.sort((a,b) => a.start - b.start)
  }
  return index
}
