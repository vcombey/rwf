// Stateful lexical highlighters for the explorer, guide excerpts, and landing comparisons.

const RT_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'decreases',
  'dyn', 'else', 'ensures', 'enum', 'extern', 'false', 'fn', 'for', 'if',
  'impl', 'in', 'invariant', 'let', 'loop', 'macro_rules', 'match', 'mod',
  'move', 'mut', 'pub', 'ref', 'requires', 'return', 'self', 'static',
  'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while',
])

const RT_PRIMITIVE_TYPES = new Set([
  'bool', 'char', 'str', 'f32', 'f64',
  'i8', 'i16', 'i32', 'i64', 'i128', 'isize',
  'u8', 'u16', 'u32', 'u64', 'u128', 'usize',
])

const JS_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const',
  'continue', 'debugger', 'default', 'delete', 'do', 'else', 'export',
  'extends', 'false', 'finally', 'for', 'from', 'function', 'get', 'if',
  'import', 'in', 'instanceof', 'let', 'new', 'null', 'of', 'return', 'set',
  'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof',
  'undefined', 'var', 'void', 'while', 'with', 'yield',
])

const SQL_KEYWORDS = new Set([
  'ADD', 'ALL', 'ALTER', 'ALWAYS', 'AND', 'ANY', 'ARRAY', 'AS', 'ASC',
  'BEGIN', 'BETWEEN', 'BOTH', 'BY', 'CASCADE', 'CASE', 'CHECK', 'COLUMN',
  'COMMIT', 'CONFLICT', 'CONSTRAINT', 'CREATE', 'CROSS', 'DEFAULT', 'DELETE',
  'DESC', 'DISTINCT', 'DO', 'DROP', 'ELSE', 'END', 'EXCEPT', 'EXISTS',
  'FALSE', 'FOREIGN', 'FROM', 'FULL', 'FUNCTION', 'GENERATED', 'GROUP',
  'HAVING', 'IDENTITY', 'IF', 'IMMUTABLE', 'IN', 'INDEX', 'INNER', 'INSERT',
  'INTERSECT', 'INTO', 'IS', 'JOIN', 'KEY', 'LANGUAGE', 'LATERAL', 'LEFT',
  'LIMIT', 'NOT', 'NOTHING', 'NULL', 'OFFSET', 'ON', 'ONLY', 'OR', 'ORDER',
  'OUTER', 'PRIMARY', 'REFERENCES', 'REPLACE', 'RETURNING', 'RETURNS',
  'RIGHT', 'ROLLBACK', 'SELECT', 'SET', 'STABLE', 'TABLE', 'THEN', 'TRIGGER',
  'TRUE', 'UNION', 'UNIQUE', 'UPDATE', 'USING', 'VALUES', 'VIEW', 'VOLATILE',
  'WHEN', 'WHERE', 'WITH',
])

const SQL_LOWER_KEYWORDS = new Set(['both', 'false', 'null', 'true'])
const SQL_TABLE_PREV = new Set(['INTO', 'ON', 'REFERENCES', 'TABLE'])

const SQL_TYPES = new Set([
  'bigint', 'bigserial', 'bool', 'boolean', 'bytea', 'char', 'date',
  'decimal', 'double', 'int', 'int2', 'int4', 'int8', 'integer', 'interval',
  'json', 'jsonb', 'numeric', 'real', 'serial', 'smallint', 'text', 'time',
  'timestamp', 'timestamptz', 'uuid', 'varchar',
])

const ANTT_KEYWORDS = new Set([
  'abbrev', 'as', 'case', 'data', 'elim', 'from', 'fun', 'import', 'in',
  'let', 'mod', 'of', 'open', 'pub', 'record', 'struct', 'use', 'where', 'with',
])

function readQuoted(source, start, quote, allowNewline = false) {
  let i = start + 1
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (!allowNewline && ch === '\n') return -1
    if (ch === quote) return i + 1
    i++
  }
  return -1
}

function readBlockComment(source, start, nested = false) {
  let depth = 1
  let i = start + 2
  while (i < source.length && depth > 0) {
    if (nested && source[i] === '/' && source[i + 1] === '*') {
      depth++
      i += 2
    } else if (source[i] === '*' && source[i + 1] === '/') {
      depth--
      i += 2
    } else {
      i++
    }
  }
  return i
}

function lexSql(source, offset = 0, spans = []) {
  const push = (s, e, kind) => { if (e > s) spans.push({ start: offset + s, end: offset + e, kind }) }
  let i = 0
  let prevKw = ''
  while (i < source.length) {
    const ch = source[i]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
    if (ch === '-' && source[i + 1] === '-') {
      const nl = source.indexOf('\n', i + 2)
      const end = nl < 0 ? source.length : nl
      push(i, end, 'comment')
      i = end
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = readBlockComment(source, i)
      push(i, end, 'comment')
      i = end
      continue
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1
      while (j < source.length && source[j] !== '\n') {
        if (source[j] === ch) {
          if (source[j + 1] === ch) { j += 2; continue }
          j++
          break
        }
        j++
      }
      push(i, j, 'string')
      prevKw = ''
      i = j
      continue
    }
    if (ch === '$') {
      if (source[i + 1] === '$') {
        push(i, i + 2, 'operator')
        prevKw = ''
        i += 2
        continue
      }
      const m = source.slice(i).match(/^\$\d+/)
      if (m) {
        push(i, i + m[0].length, 'parameter')
        prevKw = ''
        i += m[0].length
        continue
      }
    }
    if (ch === '{') {
      const m = source.slice(i).match(/^\{[a-zA-Z_]\w*(?:\.\w+)*\}/)
      if (m) {
        push(i, i + m[0].length, 'parameter')
        prevKw = ''
        i += m[0].length
        continue
      }
    }
    const op = source.slice(i).match(/^(?:::|\|\||<>|<=|>=|@>|<@)/)
    if (op) {
      push(i, i + op[0].length, 'operator')
      prevKw = ''
      i += op[0].length
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const m = source.slice(i).match(/^\d+(?:\.\d+)?\b/)
      if (m) {
        push(i, i + m[0].length, 'number')
        prevKw = ''
        i += m[0].length
        continue
      }
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const m = source.slice(i).match(/^[a-zA-Z_]\w*/)
      const word = m[0]
      const end = i + word.length
      const isCall = source[end] === '('
      if (SQL_KEYWORDS.has(word) || SQL_LOWER_KEYWORDS.has(word)) {
        push(i, end, 'keyword')
        prevKw = word.toUpperCase()
      } else if (!isCall && SQL_TYPES.has(word.toLowerCase())) {
        push(i, end, 'type')
        prevKw = ''
      } else if (isCall && !SQL_TABLE_PREV.has(prevKw)) {
        push(i, end, 'function')
        prevKw = ''
      } else {
        prevKw = ''
      }
      i = end
      continue
    }
    if (ch !== '.') prevKw = ''
    i++
  }
  return spans
}

function lexRt(source) {
  const spans = []
  const push = (s, e, kind) => { if (e > s) spans.push({ start: s, end: e, kind }) }
  const stack = [{ mode: 'rust', braces: 0 }]
  let i = 0
  let afterFn = false

  // Detect mid-file excerpts in guide chapters that start inside html! or sql!.
  const trimmed = source.trimStart()
  if (/^<[a-zA-Z/]/.test(trimmed)) {
    stack[0] = { mode: 'html', braces: 0 }
  } else if (
    /^(?:SELECT|FROM|WHERE|ORDER\s+BY|GROUP\s+BY|LIMIT|OFFSET|JOIN|LEFT\s+JOIN|CROSS\s+JOIN|AND|OR|INSERT|UPDATE|DELETE|SET|VALUES|RETURNING)\b/.test(trimmed)
    && !trimmed.startsWith('sql!')
  ) {
    const close = source.match(/"#*\)\s*(?:\.\s*await|\?|\.|;|,)/)
    if (close) {
      lexSql(source.slice(0, close.index), 0, spans)
      const qLen = close[0].match(/^"#*/)[0].length
      push(close.index, close.index + qLen, 'string')
      i = close.index + qLen
    }
  }

  function lexRustInline(text, base) {
    for (const span of lexRt(text)) push(base + span.start, base + span.end, span.kind)
  }

  function skipSqlMacro(start) {
    // Emit `sql` as function, lex arguments until the SQL string literal, then lex SQL inside.
    push(start, start + 3, 'function')
    let pos = start + 4 // after `sql!`
    while (pos < source.length && /\s/.test(source[pos])) pos++
    if (source[pos] !== '(') return pos
    pos++
    let argStart = pos
    let parenDepth = 0
    while (pos < source.length) {
      const ch = source[pos]
      if (ch === '/' && source[pos + 1] === '/') {
        const nl = source.indexOf('\n', pos + 2)
        pos = nl < 0 ? source.length : nl
        continue
      }
      if (ch === '(') { parenDepth++; pos++; continue }
      if (ch === ')') {
        if (parenDepth === 0) {
          lexRustInline(source.slice(argStart, pos), argStart)
          return pos + 1
        }
        parenDepth--
        pos++
        continue
      }
      if (parenDepth === 0) {
        const raw = ch === 'r' ? source.slice(pos).match(/^r(#*)"/) : null
        if (raw || ch === '"') {
          if (pos > argStart) lexRustInline(source.slice(argStart, pos), argStart)
          const openLen = raw ? raw[0].length : 1
          const hashes = raw ? raw[1] : ''
          push(pos, pos + openLen, 'string')
          const contentStart = pos + openLen
          let contentEnd = source.length
          if (raw) {
            const closeDelim = '"' + hashes
            const found = source.indexOf(closeDelim, contentStart)
            contentEnd = found < 0 ? source.length : found
          } else {
            let j = contentStart
            while (j < source.length) {
              if (source[j] === '\\') { j += 2; continue }
              if (source[j] === '"') { contentEnd = j; break }
              j++
            }
          }
          lexSql(source.slice(contentStart, contentEnd), contentStart, spans)
          const closeLen = raw ? 1 + hashes.length : 1
          if (contentEnd < source.length) {
            push(contentEnd, Math.min(source.length, contentEnd + closeLen), 'string')
            return contentEnd + closeLen
          }
          return source.length
        }
      }
      pos++
    }
    return pos
  }

  while (i < source.length) {
    const top = stack[stack.length - 1]
    const ch = source[i]

    if (top.mode === 'html') {
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
      if (source.startsWith('<!--', i)) {
        const end = source.indexOf('-->', i + 4)
        const to = end < 0 ? source.length : end + 3
        push(i, to, 'comment')
        i = to
        continue
      }
      if (ch === '<') {
        const closeTag = source.slice(i).match(/^<\/([A-Za-z][\w:-]*)\s*>/)
        if (closeTag) {
          const name = closeTag[1]
          if (/^[A-Z]/.test(name)) {
            push(i, i + 2, 'tag')
            push(i + 2, i + 2 + name.length, 'type')
            push(i + closeTag[0].length - 1, i + closeTag[0].length, 'tag')
          } else {
            push(i, i + closeTag[0].length, 'tag')
          }
          i += closeTag[0].length
          continue
        }
        const openTag = source.slice(i).match(/^<([A-Za-z][\w:-]*)(?=[\s/>])/)
        if (openTag) {
          const name = openTag[1]
          if (/^[A-Z]/.test(name)) {
            push(i, i + 1, 'tag')
            push(i + 1, i + 1 + name.length, 'type')
          } else {
            push(i, i + 1 + name.length, 'tag')
          }
          stack.push({ mode: 'tag' })
          i += 1 + name.length
          continue
        }
      }
      if (ch === '{') {
        stack.push({ mode: 'rust', braces: 0 })
        i++
        continue
      }
      if (ch === '}') {
        if (stack.length > 1) stack.pop()
        i++
        continue
      }
      // `for item in collection {` inside html! { ... }
      if (ch === 'f' && (i === 0 || /[\s{]/.test(source[i - 1]))) {
        const loop = source.slice(i).match(/^for\b([^<{}\n]+)\{/)
        if (loop) {
          lexRustInline(source.slice(i, i + loop[0].length - 1), i)
          stack.push({ mode: 'html', braces: 0 })
          i += loop[0].length
          continue
        }
      }
      // Plain HTML text content: skip without Rust highlighting.
      let j = i + 1
      while (j < source.length && source[j] !== '<' && source[j] !== '{' && source[j] !== '}' && source[j] !== '\n') j++
      i = j
      continue
    }

    if (top.mode === 'tag') {
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
      if (ch === '/' && source[i + 1] === '>') {
        push(i, i + 2, 'tag')
        stack.pop()
        i += 2
        continue
      }
      if (ch === '>') {
        push(i, i + 1, 'tag')
        stack.pop()
        i++
        continue
      }
      if (ch === '{') {
        stack.push({ mode: 'rust', braces: 0 })
        i++
        continue
      }
      if (ch === '"' || ch === "'") {
        const end = readQuoted(source, i, ch)
        if (end > 0) { push(i, end, 'string'); i = end; continue }
      }
      const attr = source.slice(i).match(/^[\w:-]+(?=\s*=)/)
      if (attr) {
        push(i, i + attr[0].length, 'attribute')
        i += attr[0].length
        continue
      }
      i++
      continue
    }

    if (top.mode === 'url') {
      if (ch === ')') {
        if (top.parens === 0) { stack.pop(); i++; continue }
        top.parens--
        push(i, i + 1, 'string')
        i++
        continue
      }
      if (ch === '(') {
        top.parens++
        push(i, i + 1, 'string')
        i++
        continue
      }
      if (ch === '{') {
        const simple = source.slice(i).match(/^\{[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*\}/)
        if (simple) {
          push(i, i + simple[0].length, 'parameter')
          i += simple[0].length
          continue
        }
        stack.push({ mode: 'rust', braces: 0 })
        i++
        continue
      }
      if (ch === '\n') { i++; continue }
      let j = i + 1
      while (j < source.length && !'(){}\n'.includes(source[j])) j++
      push(i, j, 'string')
      i = j
      continue
    }

    // Mode: 'rust'
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
    if (ch === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i + 2)
      const end = nl < 0 ? source.length : nl
      push(i, end, 'comment')
      i = end
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = readBlockComment(source, i, true)
      push(i, end, 'comment')
      i = end
      continue
    }
    if (ch === '#' && (source[i + 1] === '[' || (source[i + 1] === '!' && source[i + 2] === '['))) {
      const openLen = source[i + 1] === '!' ? 3 : 2
      i += openLen
      const attr = source.slice(i).match(/^[a-zA-Z_]\w*/)
      if (attr) {
        push(i, i + attr[0].length, 'attribute')
        i += attr[0].length
      }
      continue
    }
    if (ch === 'r' && (source[i + 1] === '"' || source[i + 1] === '#')) {
      const raw = source.slice(i).match(/^r(#*)"/)
      if (raw) {
        const delim = '"' + raw[1]
        const found = source.indexOf(delim, i + raw[0].length)
        const end = found < 0 ? source.length : found + delim.length
        push(i, end, 'string')
        i = end
        continue
      }
    }
    if (ch === 'b' && source[i + 1] === '"') {
      const end = readQuoted(source, i + 1, '"')
      if (end > 0) { push(i, end, 'string'); i = end; continue }
    }
    if (ch === '"') {
      const end = readQuoted(source, i, '"')
      if (end > 0) { push(i, end, 'string'); i = end; continue }
    }
    if (ch === "'" || (ch === 'b' && source[i + 1] === "'")) {
      const qStart = ch === 'b' ? i + 1 : i
      const charLit = source.slice(qStart).match(/^'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]+\}|.)|[^'\\\n])'/)
      if (charLit) {
        push(i, qStart + charLit[0].length, 'string')
        i = qStart + charLit[0].length
        continue
      }
      if (ch === "'") {
        const life = source.slice(i).match(/^'[a-zA-Z_]\w*/)
        if (life) {
          push(i, i + life[0].length, 'parameter')
          i += life[0].length
          continue
        }
      }
    }
    if (ch === '{') {
      top.braces++
      afterFn = false
      i++
      continue
    }
    if (ch === '}') {
      afterFn = false
      if (top.braces > 0) top.braces--
      else if (stack.length > 1) stack.pop()
      i++
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const num = source.slice(i).match(/^(?:0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[iu](?:8|16|32|64|128|size)|f(?:32|64))?)\b/)
      if (num) {
        push(i, i + num[0].length, 'number')
        i += num[0].length
        continue
      }
    }
    const op = source.slice(i).match(/^(?:=>|->|::|&&|\|\||≡|\?)/)
    if (op) {
      push(i, i + op[0].length, 'operator')
      i += op[0].length
      continue
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const m = source.slice(i).match(/^[a-zA-Z_]\w*/)
      const word = m[0]
      const end = i + word.length
      if (word === 'sql' && source[end] === '!') {
        afterFn = false
        i = skipSqlMacro(i)
        continue
      }
      if (word === 'html' && source[end] === '!') {
        const open = source.slice(end + 1).match(/^\s*\{/)
        if (open) {
          push(i, end, 'function')
          afterFn = false
          stack.push({ mode: 'html', braces: 0 })
          i = end + 1 + open[0].length
          continue
        }
      }
      if (word === 'url' && source[end] === '!') {
        const open = source.slice(end + 1).match(/^\s*\(/)
        if (open) {
          push(i, end, 'function')
          afterFn = false
          stack.push({ mode: 'url', parens: 0 })
          i = end + 1 + open[0].length
          continue
        }
      }
      if (RT_KEYWORDS.has(word)) {
        push(i, end, 'keyword')
        afterFn = word === 'fn'
      } else if (afterFn) {
        push(i, end, 'function')
        afterFn = false
      } else if (/^[A-Z]/.test(word) || RT_PRIMITIVE_TYPES.has(word)) {
        push(i, end, 'type')
      } else if (/^\s*(?:!|::<\s*[^>]|\()/.test(source.slice(end))) {
        push(i, end, 'function')
      }
      i = end
      continue
    }
    afterFn = false
    i++
  }
  return spans
}

function lexYaml(source) {
  const spans = []
  const push = (s, e, kind) => { if (e > s) spans.push({ start: s, end: e, kind }) }
  const lines = source.split('\n')
  let blockIndent = null
  let base = 0

  function classifyScalar(raw, offset) {
    const trimmed = raw.trimEnd()
    if (!trimmed) return
    if (/^(?:true|false|null|~)$/.test(trimmed)) {
      push(offset, offset + trimmed.length, 'keyword')
    } else if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
      push(offset, offset + trimmed.length, 'number')
    }
  }

  function lexFlow(line, lineBase, start) {
    const stack = []
    let i = start
    while (i < line.length) {
      const ch = line[i]
      if (ch === ' ' || ch === '\t') { i++; continue }
      if (ch === '{') { stack.push({ kind: '{', key: true }); i++; continue }
      if (ch === '[') { stack.push({ kind: '[', key: false }); i++; continue }
      if (ch === '}' || ch === ']') { stack.pop(); i++; continue }
      if (ch === ',') { if (stack.length && stack[stack.length - 1].kind === '{') stack[stack.length - 1].key = true; i++; continue }
      if (ch === ':') { if (stack.length && stack[stack.length - 1].kind === '{') stack[stack.length - 1].key = false; i++; continue }
      if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
        push(lineBase + i, lineBase + line.length, 'comment')
        break
      }
      const top = stack[stack.length - 1]
      const isKey = top?.kind === '{' && top.key
      if (ch === "'" || ch === '"') {
        const re = ch === "'" ? /^'(?:''|[^'])*'/ : /^"(?:\\.|[^"\\])*"/
        const m = line.slice(i).match(re)
        if (m) {
          push(lineBase + i, lineBase + i + m[0].length, isKey ? 'attribute' : 'string')
          i += m[0].length
          continue
        }
      }
      if (ch === '&' || ch === '*') {
        const m = line.slice(i).match(/^[&*][^\s,[\]{}]+/)
        if (m) {
          push(lineBase + i, lineBase + i + m[0].length, 'type')
          i += m[0].length
          continue
        }
      }
      if (isKey) {
        const m = line.slice(i).match(/^[^,{}[\]:]+(?=\s*:)/)
        if (m) {
          const trimmed = m[0].trimEnd()
          push(lineBase + i, lineBase + i + trimmed.length, 'attribute')
          i += m[0].length
          continue
        }
      }
      const m = line.slice(i).match(/^[^,{}[\]]+/)
      if (m) {
        classifyScalar(m[0], lineBase + i)
        i += m[0].length
        continue
      }
      i++
    }
  }

  function lexValue(line, lineBase, start, lineIndent) {
    let i = start
    while (line[i] === ' ' || line[i] === '\t') i++
    if (i >= line.length) return
    if (line[i] === '#') {
      push(lineBase + i, lineBase + line.length, 'comment')
      return
    }
    const block = line.slice(i).match(/^([|>][+-]?\d*)(?=\s*(?:#|$))/)
    if (block) {
      push(lineBase + i, lineBase + i + block[1].length, 'operator')
      blockIndent = lineIndent
      const comment = line.slice(i + block[1].length).match(/\s+(#.*)$/)
      if (comment) {
        const at = line.length - comment[1].length
        push(lineBase + at, lineBase + line.length, 'comment')
      }
      return
    }
    if (line[i] === '&' || line[i] === '*') {
      const anchor = line.slice(i).match(/^[&*][^\s,[\]{}]+/)
      if (anchor) {
        push(lineBase + i, lineBase + i + anchor[0].length, 'type')
        i += anchor[0].length
        while (line[i] === ' ' || line[i] === '\t') i++
        if (i >= line.length) return
      }
    }
    if (line[i] === '{' || line[i] === '[') {
      lexFlow(line, lineBase, i)
      return
    }
    if (line[i] === "'" || line[i] === '"') {
      const re = line[i] === "'" ? /^'(?:''|[^'])*'/ : /^"(?:\\.|[^"\\])*"/
      const m = line.slice(i).match(re)
      if (m) {
        push(lineBase + i, lineBase + i + m[0].length, 'string')
        const rest = line.slice(i + m[0].length)
        const comment = rest.match(/^\s+(#.*)$/)
        if (comment) {
          const at = line.length - comment[1].length
          push(lineBase + at, lineBase + line.length, 'comment')
        }
        return
      }
    }
    const tailComment = line.slice(i).match(/(?<=\s)(#.*)$/)
    const valueEnd = tailComment ? i + tailComment.index : line.length
    classifyScalar(line.slice(i, valueEnd), lineBase + i)
    if (tailComment) push(lineBase + valueEnd, lineBase + line.length, 'comment')
  }

  for (const line of lines) {
    const lineBase = base
    base += line.length + 1
    if (blockIndent !== null) {
      if (/^\s*$/.test(line)) continue
      const indent = line.match(/^ */)[0].length
      if (indent > blockIndent) continue
      blockIndent = null
    }
    const commentLine = line.match(/^(\s*)(#.*)$/)
    if (commentLine) {
      push(lineBase + commentLine[1].length, lineBase + line.length, 'comment')
      continue
    }
    const lineIndent = line.match(/^ */)[0].length
    let i = lineIndent
    while (line[i] === '-' && (i + 1 === line.length || /\s/.test(line[i + 1]))) {
      i++
      while (line[i] === ' ') i++
    }
    if (i >= line.length) continue
    const quotedKey = line.slice(i).match(/^('(?:''|[^'])*'|"(?:\\.|[^"\\])*")(?=:(?:\s|$))/)
    if (quotedKey) {
      push(lineBase + i, lineBase + i + quotedKey[1].length, 'attribute')
      lexValue(line, lineBase, i + quotedKey[1].length + 1, lineIndent)
      continue
    }
    const plainKey = line.slice(i).match(/^(?![{[\]&*'"#|>])((?:[^:#]|:(?!\s|$)|(?<!\s)#)+?)(?=:(?:\s|$))/)
    if (plainKey) {
      push(lineBase + i, lineBase + i + plainKey[1].length, 'attribute')
      lexValue(line, lineBase, i + plainKey[1].length + 1, lineIndent)
      continue
    }
    lexValue(line, lineBase, i, lineIndent)
  }
  return spans
}

function lexJson(source) {
  const spans = []
  const re = /(?<attribute>"(?:\\.|[^"\\\n])*"(?=\s*:))|(?<string>"(?:\\.|[^"\\\n])*")|(?<keyword>\b(?:true|false|null)\b)|(?<number>-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g
  for (const m of source.matchAll(re)) {
    const kind = Object.keys(m.groups).find(k => m.groups[k] !== undefined)
    spans.push({ start: m.index, end: m.index + m[0].length, kind })
  }
  return spans
}

function lexJs(source, jsx = false) {
  const spans = []
  const push = (s, e, kind) => { if (e > s) spans.push({ start: s, end: e, kind }) }
  const stack = [{ mode: 'js', braces: 0 }]
  let i = 0

  while (i < source.length) {
    const top = stack[stack.length - 1]
    const ch = source[i]

    if (top.mode === 'jsx-tag') {
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
      if (ch === '/' && source[i + 1] === '>') {
        push(i, i + 2, 'tag')
        stack.pop()
        i += 2
        continue
      }
      if (ch === '>') {
        push(i, i + 1, 'tag')
        top.mode = 'jsx-text'
        i++
        continue
      }
      if (ch === '{') {
        stack.push({ mode: 'js', braces: 0 })
        i++
        continue
      }
      if (ch === '"' || ch === "'") {
        const end = readQuoted(source, i, ch)
        if (end > 0) { push(i, end, 'string'); i = end; continue }
      }
      const attr = source.slice(i).match(/^[\w:-]+(?=\s*=)/)
      if (attr) {
        push(i, i + attr[0].length, 'attribute')
        i += attr[0].length
        continue
      }
      i++
      continue
    }

    if (top.mode === 'jsx-text') {
      if (ch === '{') {
        stack.push({ mode: 'js', braces: 0 })
        i++
        continue
      }
      if (ch === '<') {
        if (source.startsWith('</>', i)) {
          push(i, i + 3, 'tag')
          stack.pop()
          i += 3
          continue
        }
        const closeTag = source.slice(i).match(/^<\/([A-Za-z][\w.-]*)\s*>/)
        if (closeTag) {
          const name = closeTag[1]
          if (/^[A-Z]/.test(name)) {
            push(i, i + 2, 'tag')
            push(i + 2, i + 2 + name.length, 'type')
            push(i + closeTag[0].length - 1, i + closeTag[0].length, 'tag')
          } else {
            push(i, i + closeTag[0].length, 'tag')
          }
          stack.pop()
          i += closeTag[0].length
          continue
        }
        if (source.startsWith('<>', i)) {
          push(i, i + 2, 'tag')
          stack.push({ mode: 'jsx-text' })
          i += 2
          continue
        }
        const openTag = source.slice(i).match(/^<([A-Za-z][\w.-]*)(?=[\s/>])/)
        if (openTag) {
          const name = openTag[1]
          if (/^[A-Z]/.test(name)) {
            push(i, i + 1, 'tag')
            push(i + 1, i + 1 + name.length, 'type')
          } else {
            push(i, i + 1 + name.length, 'tag')
          }
          stack.push({ mode: 'jsx-tag' })
          i += 1 + name.length
          continue
        }
      }
      let j = i + 1
      while (j < source.length && source[j] !== '<' && source[j] !== '{') j++
      i = j
      continue
    }

    // Mode: 'js'
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
    if (ch === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i + 2)
      const end = nl < 0 ? source.length : nl
      push(i, end, 'comment')
      i = end
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = readBlockComment(source, i)
      push(i, end, 'comment')
      i = end
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = readQuoted(source, i, ch, ch === '`')
      if (end > 0) { push(i, end, 'string'); i = end; continue }
    }
    if (jsx && ch === '<') {
      if (source.startsWith('<>', i)) {
        push(i, i + 2, 'tag')
        stack.push({ mode: 'jsx-text' })
        i += 2
        continue
      }
      const openTag = source.slice(i).match(/^<([A-Za-z][\w.-]*)(?=[\s/>])/)
      if (openTag) {
        const name = openTag[1]
        if (/^[A-Z]/.test(name)) {
          push(i, i + 1, 'tag')
          push(i + 1, i + 1 + name.length, 'type')
        } else {
          push(i, i + 1 + name.length, 'tag')
        }
        stack.push({ mode: 'jsx-tag' })
        i += 1 + name.length
        continue
      }
    }
    if (ch === '{') { top.braces++; i++; continue }
    if (ch === '}') {
      if (top.braces > 0) top.braces--
      else if (stack.length > 1) stack.pop()
      i++
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const num = source.slice(i).match(/^(?:0x[0-9a-fA-F_]+|\d+(?:\.\d+)?n?)\b/)
      if (num) { push(i, i + num[0].length, 'number'); i += num[0].length; continue }
    }
    const op = source.slice(i).match(/^(?:=>|===|!==|\?\?|\?\.|&&|\|\|)/)
    if (op) { push(i, i + op[0].length, 'operator'); i += op[0].length; continue }
    if (/[a-zA-Z_$]/.test(ch)) {
      const m = source.slice(i).match(/^[a-zA-Z_$][\w$]*/)
      const word = m[0]
      const end = i + word.length
      if (JS_KEYWORDS.has(word)) push(i, end, 'keyword')
      else if (/^\s*\(/.test(source.slice(end))) push(i, end, 'function')
      i = end
      continue
    }
    i++
  }
  return spans
}

function lexHtml(source) {
  const spans = []
  const push = (s, e, kind) => { if (e > s) spans.push({ start: s, end: e, kind }) }
  let i = 0
  let inTag = false
  while (i < source.length) {
    const ch = source[i]
    if (!inTag) {
      if (source.startsWith('<!--', i)) {
        const end = source.indexOf('-->', i + 4)
        const to = end < 0 ? source.length : end + 3
        push(i, to, 'comment')
        i = to
        continue
      }
      if (ch === '<') {
        const closeTag = source.slice(i).match(/^<\/[A-Za-z][\w:-]*\s*>/)
        if (closeTag) { push(i, i + closeTag[0].length, 'tag'); i += closeTag[0].length; continue }
        const openTag = source.slice(i).match(/^<[A-Za-z][\w:-]*(?=[\s/>])/)
        if (openTag) { push(i, i + openTag[0].length, 'tag'); inTag = true; i += openTag[0].length; continue }
      }
      i++
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
    if (ch === '/' && source[i + 1] === '>') { push(i, i + 2, 'tag'); inTag = false; i += 2; continue }
    if (ch === '>') { push(i, i + 1, 'tag'); inTag = false; i++; continue }
    if (ch === '"' || ch === "'") {
      const end = readQuoted(source, i, ch)
      if (end > 0) { push(i, end, 'string'); i = end; continue }
    }
    const attr = source.slice(i).match(/^[\w:-]+(?=\s*=)/)
    if (attr) { push(i, i + attr[0].length, 'attribute'); i += attr[0].length; continue }
    i++
  }
  return spans
}

function lexCss(source) {
  const spans = []
  const push = (s, e, kind) => { if (e > s) spans.push({ start: s, end: e, kind }) }
  // Skip highlighting giant minified lines (e.g. compiled Tailwind) to keep rendering instant.
  const lines = source.split('\n')
  let base = 0
  let inComment = false
  let braceDepth = 0
  for (const line of lines) {
    const lineBase = base
    base += line.length + 1
    if (line.length > 20000) {
      inComment = false
      continue
    }
    let i = 0
    while (i < line.length) {
      if (inComment) {
        const end = line.indexOf('*/', i)
        if (end < 0) { push(lineBase + i, lineBase + line.length, 'comment'); break }
        push(lineBase + i, lineBase + end + 2, 'comment')
        inComment = false
        i = end + 2
        continue
      }
      const ch = line[i]
      if (ch === ' ' || ch === '\t') { i++; continue }
      if (ch === '/' && line[i + 1] === '*') {
        const end = line.indexOf('*/', i + 2)
        if (end < 0) {
          push(lineBase + i, lineBase + line.length, 'comment')
          inComment = true
          break
        }
        push(lineBase + i, lineBase + end + 2, 'comment')
        i = end + 2
        continue
      }
      if (ch === '"' || ch === "'") {
        const end = readQuoted(line, i, ch)
        if (end > 0) { push(lineBase + i, lineBase + end, 'string'); i = end; continue }
      }
      if (ch === '{') { braceDepth++; i++; continue }
      if (ch === '}') { if (braceDepth > 0) braceDepth--; i++; continue }
      if (ch === '@') {
        const m = line.slice(i).match(/^@[\w-]+/)
        if (m) { push(lineBase + i, lineBase + i + m[0].length, 'keyword'); i += m[0].length; continue }
      }
      if (ch === '-' && line[i + 1] === '-') {
        const m = line.slice(i).match(/^--[\w-]+/)
        if (m) { push(lineBase + i, lineBase + i + m[0].length, 'parameter'); i += m[0].length; continue }
      }
      if (braceDepth > 0) {
        if (ch === '.') {
          const sel = line.slice(i).match(/^\.[a-zA-Z_-][\w-]*/)
          if (sel) { push(lineBase + i, lineBase + i + sel[0].length, 'tag'); i += sel[0].length; continue }
        }
        const prop = line.slice(i).match(/^[a-zA-Z-]+(?=\s*:)/)
        if (prop && (i === 0 || /[\s{;(]/.test(line[i - 1]))) {
          push(lineBase + i, lineBase + i + prop[0].length, 'attribute')
          i += prop[0].length
          continue
        }
        const fn = line.slice(i).match(/^[a-zA-Z_][\w-]*(?=\()/)
        if (fn) { push(lineBase + i, lineBase + i + fn[0].length, 'function'); i += fn[0].length; continue }
        const hex = line.slice(i).match(/^#[0-9a-fA-F]{3,8}\b/)
        if (hex) { push(lineBase + i, lineBase + i + hex[0].length, 'number'); i += hex[0].length; continue }
        const num = line.slice(i).match(/^(?:\d+\.?\d*|\.\d+)(?:%|px|rem|em|vh|vw|dvh|svh|ch|lh|fr|s|ms|deg|turn)?\b/)
        if (num && (i === 0 || /[\s:(,/-]/.test(line[i - 1]))) {
          push(lineBase + i, lineBase + i + num[0].length, 'number')
          i += num[0].length
          continue
        }
      } else {
        if (ch === '.' || ch === '#') {
          const sel = line.slice(i).match(/^[.#][\w-]+/)
          if (sel) { push(lineBase + i, lineBase + i + sel[0].length, 'tag'); i += sel[0].length; continue }
        }
        if (ch === ':') {
          const pseudo = line.slice(i).match(/^::?[\w-]+/)
          if (pseudo) { push(lineBase + i, lineBase + i + pseudo[0].length, 'attribute'); i += pseudo[0].length; continue }
        }
        const feature = line.slice(i).match(/^[a-zA-Z-]+(?=\s*:)/)
        if (feature && i > 0 && line[i - 1] === '(') {
          push(lineBase + i, lineBase + i + feature[0].length, 'attribute')
          i += feature[0].length
          continue
        }
      }
      i++
    }
  }
  return spans
}

function lexAntt(source) {
  const spans = []
  const push = (s, e, kind) => { if (e > s) spans.push({ start: s, end: e, kind }) }
  const lines = source.split('\n')
  let base = 0
  for (const line of lines) {
    const lineBase = base
    base += line.length + 1
    let i = 0
    let expectDef = false
    const lineDef = line.match(/^([a-z][\w-]*)(?=\s+[^\n]*=)/)
    while (i < line.length) {
      const ch = line[i]
      if (ch === ' ' || ch === '\t') { i++; continue }
      if (ch === '-' && line[i + 1] === '-') {
        push(lineBase + i, lineBase + line.length, 'comment')
        break
      }
      if (ch === '"') {
        const end = readQuoted(line, i, '"')
        if (end > 0) { push(lineBase + i, lineBase + end, 'string'); i = end; continue }
      }
      if (ch === 'ℕ') { push(lineBase + i, lineBase + i + 1, 'type'); i++; continue }
      if ('→↦≡|'.includes(ch) || (ch === ':' && line[i + 1] === '=')) {
        const len = ch === ':' ? 2 : 1
        push(lineBase + i, lineBase + i + len, 'operator')
        i += len
        continue
      }
      if (ch === ':') { push(lineBase + i, lineBase + i + 1, 'operator'); i++; continue }
      if (ch >= '0' && ch <= '9') {
        const m = line.slice(i).match(/^\d+\b/)
        if (m) { push(lineBase + i, lineBase + i + m[0].length, 'number'); i += m[0].length; continue }
      }
      if (/[a-zA-Z_]/.test(ch)) {
        const m = line.slice(i).match(/^[a-zA-Z_][\w-]*/)
        const word = m[0]
        const end = i + word.length
        if (ANTT_KEYWORDS.has(word)) {
          push(lineBase + i, lineBase + end, 'keyword')
          expectDef = word === 'pub' || word === 'abbrev' || word === 'mod'
        } else if (expectDef || (i === 0 && lineDef && word === lineDef[1])) {
          push(lineBase + i, lineBase + end, 'function')
          expectDef = false
        } else if (/^[A-Z]/.test(word)) {
          push(lineBase + i, lineBase + end, 'type')
        }
        i = end
        continue
      }
      expectDef = false
      i++
    }
  }
  return spans
}

function lexShell(source, offset = 0, spans = []) {
  const re = /(?<comment>(?:^|(?<=\s))#[^\n]*)|(?<string>"(?:\\.|[^"\\\n])*"|'(?:[^'\n])*')|(?<keyword>\b(?:export|cd|if|then|else|fi|for|in|do|done|while|case|esac|set|local|return)\b)|(?<parameter>\$(?:\{[^}]+\}|[A-Za-z_]\w*))|(?<attribute>(?<=\s)--?[\w-]+)|(?<number>(?<![.\w-])\d+(?![.\w-]))/gm
  for (const m of source.matchAll(re)) {
    const kind = Object.keys(m.groups).find(k => m.groups[k] !== undefined)
    spans.push({ start: offset + m.index, end: offset + m.index + m[0].length, kind })
  }
  return spans
}

function lexMarkdown(source) {
  const spans = []
  const push = (s, e, kind) => { if (e > s) spans.push({ start: s, end: e, kind }) }
  const lines = source.split('\n')
  let base = 0
  let fence = null
  for (const line of lines) {
    const lineBase = base
    base += line.length + 1
    const fenceMatch = line.match(/^```(\w*)\s*$/)
    if (fenceMatch) {
      push(lineBase, lineBase + line.length, 'comment')
      fence = fence === null ? (fenceMatch[1] || '') : null
      continue
    }
    if (fence !== null) {
      for (const s of lex(line, fence)) push(lineBase + s.start, lineBase + s.end, s.kind)
      continue
    }
    if (/^#{1,6}\s+/.test(line)) {
      push(lineBase, lineBase + line.length, 'type')
      continue
    }
    const inline = /(?<operator>^\s*[-*+](?=\s))|(?<attribute>`[^`\n]+`)|(?<link>!?\[[^\]]*\]\([^)]*\))|(?<string>https?:\/\/[^\s)>]+)|(?<keyword>\*\*[^*\n]+\*\*)/g
    for (const m of line.matchAll(inline)) {
      if (m.groups.link !== undefined) {
        const split = m[0].indexOf('](')
        push(lineBase + m.index, lineBase + m.index + split + 1, 'function')
        push(lineBase + m.index + split + 1, lineBase + m.index + m[0].length, 'string')
      } else {
        const kind = Object.keys(m.groups).find(k => m.groups[k] !== undefined)
        const trimLead = kind === 'operator' ? m[0].length - m[0].trimStart().length : 0
        push(lineBase + m.index + trimLead, lineBase + m.index + m[0].length, kind)
      }
    }
  }
  return spans
}

function lex(source, language) {
  switch (language) {
    case 'rt': return lexRt(source)
    case 'yaml': case 'yml': return lexYaml(source)
    case 'sql': return lexSql(source)
    case 'json': return lexJson(source)
    case 'js': case 'mjs': return lexJs(source, false)
    case 'jsx': return lexJs(source, true)
    case 'html': return lexHtml(source)
    case 'css': return lexCss(source)
    case 'antt': return lexAntt(source)
    case 'md': return lexMarkdown(source)
    case 'sh': case 'bash': return lexShell(source)
    default: return []
  }
}

export function tokenizeLines(source, language) {
  const text = Array.isArray(source) ? source.join('\n') : source
  const lines = Array.isArray(source) ? source : source.split('\n')
  const perLine = lines.map(() => [])
  const spans = lex(text, language)
  if (!spans.length) return perLine
  const starts = []
  let offset = 0
  for (const line of lines) {
    starts.push(offset)
    offset += line.length + 1
  }
  let row = 0
  for (const span of spans) {
    while (row + 1 < starts.length && starts[row + 1] <= span.start) row++
    let cur = row
    while (cur < lines.length) {
      const lineStart = starts[cur]
      const lineEnd = lineStart + lines[cur].length
      const s = Math.max(span.start, lineStart)
      const e = Math.min(span.end, lineEnd)
      if (e > s) perLine[cur].push({ start: s - lineStart, end: e - lineStart, kind: span.kind })
      if (span.end <= lineEnd) break
      cur++
    }
  }
  return perLine
}

// Keep code as text nodes, including markup examples displayed in HTML chapters.
export function tokenize(source, language, fragment) {
  const spans = lex(source, language)
  let end = 0
  for (const span of spans) {
    if (span.start < end) continue
    if (end < span.start) fragment.append(source.slice(end, span.start))
    const token = document.createElement('span')
    token.className = 'syntax-' + span.kind
    token.textContent = source.slice(span.start, span.end)
    fragment.append(token)
    end = span.end
  }
  if (end < source.length) fragment.append(source.slice(end))
}

export function highlightExamples(root) {
  for (const code of root.querySelectorAll('pre code[data-language]')) {
    const fragment = document.createDocumentFragment()
    tokenize(code.textContent, code.dataset.language, fragment)
    code.replaceChildren(fragment)
  }
}
