// The same Prettier plugins and PostgreSQL parser for Rattle templates.
// This module only receives strings. It has no access to the filesystem.
import {format as prettier} from "prettier"
import htmlPlugin from "prettier-html"
import * as sqlCst from "prettier-plugin-sql-cst"
import {scan, parse} from "libpg-query"

// Treat Rattle expressions, attribute values and text as opaque. Prettier sees
// neutral block elements so HTML recovery rules cannot restructure RWF tags.
async function html(node, slice, indent, newline) {
  const printWidth = Math.max(40, 100 - indent.length);
  const parts = [];
  let input = '';
  function token(mask, value, inline = false) {
    if (mask.startsWith('a')) input += ' ';
    input += mask;
    parts.push({ mask, value, inline });
  }
  function visit([name, start, opening, end, attrs, children]) {
    token('<div', '<' + name);
    for (const [key, values] of attrs) {
      let field = key;
      if (values.length) {
        const [[a, b]] = values;
        field += '=' + (["'", '"'].includes(slice(a - 1, a)) ? slice(a - 1, b + 1) : slice(a, b));
      }
      token('a'.repeat(field.length), field);
    }
    if (opening === end) {
      token('/>', slice(opening - 2, opening) === '/>' ? '/>' : '>');
      return;
    }
    token('>', '>');
    for (const child of children) {
      // Rattle loops and adjacent splices each occupy a block.
      if (typeof child === 'function')
        token(children.length === 1 ? 'x'.repeat(printWidth + 1) : '<div />', child);
      else if (child.length === 6) {
        // Give nested components their own line even when the parent fits.
        if (/^[A-Z]/.test(child[0])) input += '\n';
        visit(child);
      } else {
        const value = slice(...child);
        token(child.mixed ? 'x' : 'x'.repeat(value.length), value, child.mixed);
      }
    }
    token('</div>', '</' + name + '>', children[0]?.mixed);
  }
  visit(node);
  const layout = await prettier(input, {
    parser: 'html',
    plugins: [htmlPlugin],
    htmlWhitespaceSensitivity: 'ignore',
    printWidth,
  });
  let result = '',
    offset = 0;
  for (const { mask, value, inline } of parts) {
    const next = layout.indexOf(mask, offset);
    const gap = layout.slice(offset, next);
    if (next < 0 || gap.trim()) throw Error('Unexpected HTML formatter output');
    if (!inline && gap.includes('\n'))
      result += newline + indent + gap.split('\n').at(-1);
    else if (mask.startsWith('a') || value === '/>') result += ' ';
    result += typeof value === 'function' ? await value(indent + gap.split('\n').at(-1)) : value;
    offset = next + mask.length;
  }
  if (layout.slice(offset).trim()) throw Error('Unexpected trailing HTML');
  return result;
}

async function tree(sql) {
  return JSON.stringify(await parse(sql), (key, value) =>
    ['location', 'stmt_location', 'stmt_len', 'list_start', 'list_end'].includes(key)
      ? undefined
      : value,
  );
}

async function sqlLayout(original, pieces, indent, newline) {
  const body = await prettier(pieces.map(({ mask }) => mask).join(''), {
    plugins: [sqlCst],
    parser: 'postgresql',
    printWidth: Math.max(40, 100 - indent.length - 2),
    sqlWrap: 'collapse',
    sqlParamTypes: ['$nr'],
    sqlKeywordCase: 'preserve',
    sqlLiteralCase: 'preserve',
    sqlTypeCase: 'preserve',
    sqlCanonicalSyntax: false,
    sqlFinalSemicolon: false,
    embeddedLanguageFormatting: 'off',
  });
  if ((await tree(original)) !== (await tree(body))) throw Error('PostgreSQL parse tree changed');

  // Only take whitespace from Prettier. Restore source expressions verbatim.
  const line = newline + indent + '  ';
  let result = line;
  let at = 0;
  for (const { mask, value } of pieces) {
    if (!mask.trim()) continue;
    const next = body.indexOf(mask, at);
    if (next < 0 || body.slice(at, next).trim()) throw Error('SQL formatter changed a token');
    result += body.slice(at, next).replaceAll('\n', line) + value;
    at = next + mask.length;
  }
  if (body.slice(at).trim()) throw Error('Unexpected trailing SQL');
  return result + newline + indent;
}

// Only interpret RWF macros. Keep host expressions, strings and comments opaque.
// Matching delimiter indices let the HTML parser skip a whole expression at once.
function lex(source) {
  const pattern =
    /\s+|\/\/[^\r\n]*|\/\*|(?:br|r)(#*)"|b?"(?:\\[\s\S]|[^"\\])*"|b?'(?:\\(?:u\{[\da-fA-F_]+\}|x[\da-fA-F]{2}|.)|[^'\\])'|[\p{ID_Start}_][\p{ID_Continue}]*|\d+|./guy;
  const tokens = [],
    stack = [];
  const pairs = new Map([
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ]);
  // Match compiler/source.rt. Text is opaque, including apostrophes, quotes
  // and punctuation which would otherwise be read as Rattle syntax.
  let mode = 'code';
  const parents = [];
  while (pattern.lastIndex < source.length) {
    if (mode === 'markup') {
      const start = pattern.lastIndex;
      const rest = source.slice(start).trimStart();
      const first = source.length - rest.length;
      if (/^for\s+\w+\s+in\s+\w+\s*\{/.test(rest)) mode = 'loop';
      else if (!/^\/[/*]/.test(rest)) {
        const n = rest.search(/[<{}]/);
        const end = n < 0 ? source.length : first + n;
        if (end > start) {
          const value = source.slice(start, end);
          if (n !== 0 || (!value.includes('\n') && rest[0] !== '}' && source[start - 1] !== '{'))
            tokens.push({ start, end, value, text: true, next: tokens.length + 1 });
          pattern.lastIndex = end;
          continue;
        }
        if (rest[0] === '<') mode = 'tag';
      }
    }
    const match = pattern.exec(source);
    if (!match) throw Error('Invalid Rattle source');
    const [value, hashes] = match;
    if (/^\s/.test(value)) continue;
    if (hashes !== undefined) {
      const close = source.indexOf('"' + hashes, pattern.lastIndex);
      if (close < 0) throw Error('Unclosed raw string');
      pattern.lastIndex = close + hashes.length + 1;
    } else if (value === '/*') {
      const delimiters = /\/\*|\*\//g;
      delimiters.lastIndex = pattern.lastIndex;
      for (let depth = 1; depth;) {
        const delimiter = delimiters.exec(source);
        if (!delimiter) throw Error('Unclosed block comment');
        depth += delimiter[0] === '/*' ? 1 : -1;
      }
      pattern.lastIndex = delimiters.lastIndex;
    } else if (value === '"') throw Error('Unclosed string');
    const start = match.index,
      end = pattern.lastIndex;
    const token = { start, end, value: source.slice(start, end), next: tokens.length + 1 };
    if (value === '{') {
      parents.push(mode === 'loop' ? 'markup' : mode);
      mode = mode === 'loop' || (tokens.at(-2)?.value === 'html' && tokens.at(-1)?.value === '!')
        ? 'markup' : 'code';
    } else if (value === '}') mode = parents.pop();
    else if (mode === 'tag' && value === '>') mode = 'markup';
    if (pairs.has(value)) stack.push(token);
    else if ([')', ']', '}'].includes(value)) {
      const open = stack.pop();
      if (pairs.get(open?.value) !== value) throw Error('Unmatched ' + value);
      open.next = token.next;
    }
    tokens.push(token);
  }
  if (stack.length) throw Error('Unclosed ' + stack.at(-1).value);
  return tokens;
}

export async function formatRattle(source, html, sqlLayout, offsets) {
  const tokens = lex(source);
  const statements = new Map();
  const at = (i) => tokens[i]?.value;
  const slice = (a, b) => source.slice(a, b);
  const span = (i, end) => slice(tokens[i].start, tokens[end - 1].end);
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const padding = (pos) => slice(source.lastIndexOf('\n', pos) + 1, pos).match(/^[ \t]*/)[0];
  const comment = (i) => /^\/[/*]/.test(at(i));

  async function sql(i, end, indent) {
    const bare = /^(?:r#*)?"/.test(at(i));
    const named = !bare && at(i) !== 'as';
    const comma = bare ? i - 1 : i + (named ? (at(i + 1) === 'as' ? 3 : 1) : 2);
    const literal = at(comma + 1);
    const prefix = literal?.match(/^(?:r(#*))?"/);
    if ((!bare && at(comma) !== ',') || !prefix || (!prefix[1] && literal.includes('\\')))
      throw Error('Expected a SQL literal, use a raw string for quoted identifiers');
    const suffix = '"' + (prefix[1] ?? '');
    const template = literal.slice(prefix[0].length, -suffix.length);
    // The SQL parser sees PostgreSQL placeholders. Restore only exact param
    // tokens, never matching the same text inside a quoted SQL value.
    const bindings = [];
    const original = named ? template : template.replace(
      /'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\/|(\$\w*\$)[\s\S]*?\1|\{\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\}|\$\d+/g,
      (match, dollar, key) => {
        if (key) {
          bindings.push(match);
          return '$' + bindings.length;
        }
        if (/^\$\d/.test(match)) throw Error('Use named SQL parameters');
        return match;
      });
    const bytes = new TextEncoder().encode(original)
    const decode = (lo, hi) => new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(lo,hi));
    const pieces = [];
    let offset = 0;
    for (const token of (await scan(original)).tokens) {
      // libpg-query reports UTF-8 byte positions, JS indexes UTF-16.
      const gap = decode(offset, token.start);
      if (gap.trim()) throw Error('Unrecognized SQL token');
      if (gap) pieces.push({ mask: gap, value: gap });
      const value = decode(token.start, token.end);
      pieces.push({ mask: value, value });
      offset = token.end;
    }
    if (!pieces.length || decode(offset).trim()) throw Error('Invalid SQL');
    const body = await sqlLayout(original, pieces, indent, newline);
    const before = pieces.filter(({ value }) => value.trim());
    const after = (await scan(body)).tokens;
    if (before.length !== after.length || before.some(({ value }, i) => value !== after[i].text))
      throw Error('SQL token sequence changed');
    let restored = body;
    if (bindings.length) {
      const encoded = new TextEncoder().encode(body);
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const chunks = [];
      let start = 0;
      for (const token of after) {
        if (!/^\$\d+$/.test(token.text)) continue;
        chunks.push(decoder.decode(encoded.subarray(start, token.start)), bindings[Number(token.text.slice(1))-1]);
        start = token.end;
      }
      chunks.push(decoder.decode(encoded.subarray(start)));
      restored = chunks.join('');
    }
    const replacement = prefix[0] + restored + suffix;
    statements.set(comma + 1, replacement);
    let result = (bare ? '' : span(i, comma) + ', ') + replacement;
    const args = [];
    for (let pos = comma + 2; pos < end;) {
      if (at(pos++) !== ',' || pos === end) throw Error('Expected a SQL parameter');
      const first = pos;
      while (pos < end && at(pos) !== ',') {
        if (comment(pos)) return result + slice(tokens[comma + 1].end, tokens[end].start);
        pos = tokens[pos].next;
      }
      args.push(span(first, pos));
    }
    if (!args.length) return result;
    const tail = ', ' + args.join(', ');
    if (indent.length + tail.length + 4 <= 100 && !tail.includes('\n')) return result + tail;
    const line = newline + indent;
    return result + ',' + line + '  ' + args.join(',' + line + '  ') + line;
  }

  // Construct tag tuples, using native JS offsets.
  function view(start, end) {
    let i = start;
    function expect(value) {
      if (at(i) !== value) throw Error('Expected ' + value + ' in html!, found ' + at(i));
      i++;
    }
    function name() {
      const first = i++;
      while (at(i) === '-') i += 2;
      const key = span(first, i);
      if (!/^[\w]+(?:\s*-\s*[\w]+)*$/.test(key)) throw Error('Invalid HTML name ' + key);
      return key.replace(/\s+/g, '');
    }
    function node() {
      const first = i;
      if (tokens[i].text) {
        const { start, end } = tokens[i++];
        return [start, end];
      }
      if (comment(i)) {
        const value = at(i++);
        return () => value;
      }
      if (at(i) === 'for') {
        i += 2;
        expect('in');
        i++;
        const open = i;
        expect('{');
        i = tokens[open].next;
        const body = view(open + 1, i - 1);
        return async (indent) => span(first, open) + ' {' + (await body(indent)) + '}';
      }
      if (at(i) === '{') {
        i = tokens[i].next;
        const stop = i;
        const expr = [tokens[first].start, tokens[i - 1].end];
        return /\n|\b(?:html|sql)\s*!/.test(slice(...expr))
          ? (indent) => rewrite(first, stop, indent)
          : expr;
      }
      expect('<');
      const tag = name(),
        attrs = [];
      while (i < end && !['/', '>'].includes(at(i))) {
        if (at(i) === '{' && /^[A-Z]/.test(tag)) {
          if (!/^\w+$/.test(at(i + 1)) || at(i + 2) !== '}') throw Error('Invalid component shorthand');
          attrs.push(['{' + at(i + 1) + '}', []]);
          i += 3;
          continue;
        }
        const key = name();
        expect('=');
        const value = tokens[i];
        i = value.next;
        attrs.push([key, [[value.start, tokens[i - 1].end]]]);
      }
      const empty = at(i) === '/';
      if (empty) i++;
      expect('>');
      const opening = tokens[i - 1].end;
      const children = [];
      if (!empty) {
        let mixed = false;
        while (i < end && !(at(i) === '<' && at(i + 1) === '/')) {
          if (tokens[i].text) mixed = true;
          children.push(node());
        }
        // A reflow between inline links and text can add or remove a space.
        // Keep the entire mixed run together, after validating nested tags.
        if (mixed) {
          const run = [opening, tokens[i].start];
          run.mixed = true;
          children.splice(0, children.length, run);
        }
        expect('<');
        expect('/');
        if (name() !== tag) throw Error('Expected </' + tag + '>');
        expect('>');
      }
      // Separate block-level expressions when there is no literal text.
      if (children.length > 1) {
        for (const [j, child] of children.entries()) {
          if (Array.isArray(child) && child.length === 2) children[j] = () => slice(...child);
        }
      }
      if (empty && slice(opening - 2, opening) !== '/>') throw Error('Expected />');
      return [tag, tokens[first].start, opening, tokens[i - 1].end, attrs, children];
    }

    const roots = [];
    let mixed = false;
    while (i < end) {
      if (tokens[i].text) mixed = true;
      roots.push(node());
    }
    return async (indent) => {
      if (mixed) return slice(tokens[start - 1].end, tokens[end].start);
      if (!roots.length) return '';
      const inner = indent + '  ';
      let output = '';
      for (const root of roots) {
        output += newline + inner;
        if (typeof root === 'function') output += await root(inner);
        else if (root.length === 2) output += slice(...root);
        else output += await html(root, slice, inner, newline);
      }
      return output + newline + indent;
    };
  }

  async function rewrite(start, end, base) {
    let cursor = tokens[start].start,
      result = '',
      depth = 0;
    for (let i = start; i < end; i++) {
      const token = tokens[i];
      if (at(i) === 'macro_rules' && at(i + 1) === '!') {
        i = tokens[i + 3].next - 1;
        continue;
      }
      // Reindent only whitespace between tokens inside a multiline splice.
      if (at(i) === '}') depth--;
      const indent =
        base === undefined ? padding(token.start) : base + '  '.repeat(Math.max(0, depth - 1));
      if (base !== undefined && slice(cursor, token.start).includes('\n')) {
        result += newline + indent;
        cursor = token.start;
      }
      if (at(i) === '{') depth++;
      const isHtml = at(i) === 'html' && at(i + 2) === '{';
      const isSql = at(i) === 'sql' && at(i + 2) === '(';
      if (at(i + 1) === '!' && (isHtml || isSql) && (!offsets || offsets.includes(token.start))) {
        const close = tokens[i + 2].next - 1;
        try {
          result +=
            slice(cursor, token.start) +
            token.value +
            (isHtml
              ? '! {' + (await view(i + 3, close)(indent)) + '}'
              : '!(' + (await sql(i + 3, close, indent)) + ')');
        } catch (error) {
          throw Error(
            'line ' + source.slice(0, token.start).split('\n').length +
            ', column ' + (Array.from(source.slice(0, token.start).split('\n').pop()).length + 1) + ': ' + error.message,
          );
        }
        i = close;
        cursor = tokens[i].end;
      } else if (base !== undefined) {
        result += slice(cursor, token.end);
        cursor = token.end;
      }
    }
    return result + slice(cursor, tokens[end - 1].end);
  }

  if (!tokens.length) return source;
  const output =
    slice(0, tokens[0].start) + (await rewrite(0, tokens.length)) + slice(tokens.at(-1).end);
  // Even a moved line comment must never absorb the next closing tag.
  const after = lex(output);
  if (
    tokens.length !== after.length ||
    tokens.some((t, i) => (statements.get(i) ?? t.value) !== after[i].value)
  )
    throw Error('Rattle formatter changed a token');
  return output;
}

globalThis.formatFiles = async (files, offsets = []) => {
  const changes = []
  for (const [index, source] of files.entries()) {
    try {
      const result = await formatRattle(source, html, sqlLayout, offsets[index])
      if (result !== source) changes.push({index, result})
    } catch (e) {
      return {index, error:e.message}
    }
  }
  return {changes}
}
