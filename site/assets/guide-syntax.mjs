// Ordered lexical rules for the languages used in the guide's code samples.
const strings = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/
const number = /\b\d+(?:\.\d+)?n?\b/
const javascript = {
  comment: /\/\/[^\n]*/,
  string: strings,
  keyword: /\b(?:import|from|as|export|const|let|if|return|function|await|new|true|false|null|undefined)\b/,
  function: /\b[\w$]+(?=\s*\()/,
  number,
  operator: /=>|===|!==|\?\?|\?\.|&&|\|\|/,
}
const languages = {
  js: javascript,
  json: { string: strings, number },
  yaml: {
    comment: /^ *#.*/,
    attribute: /[\w$-]+(?=:)/,
    string: strings,
    keyword: /\b(?:true|false|required|null)\b/,
    number,
  },
  sql: {
    comment: /--.*/,
    string: strings,
    keyword: /\b(?:SELECT|INSERT|INTO|DELETE|FROM|WHERE|UPDATE|RETURNING|LIMIT|OFFSET|AND|AS|ORDER BY|GROUP BY|OR|EXISTS|JOIN|ON|SET|VALUES|CREATE|TABLE|NOT|NULL|IS|IN|CROSS|LEFT|WITH|CASE|WHEN|THEN|ELSE|END|DESC|ASC|REFERENCES|PRIMARY KEY|DEFAULT)\b/,
    parameter: /\$\d+|\{[a-zA-Z_]\w*(?:\.\w+)*\}/,
    function: /\b[a-z_]\w*(?=\()/,
    number,
  },
  rt: {
    comment: /\/\/.*/,
    string: strings,
    tag: /<\/?[a-z][\w:-]*(?=[\s/>])|\/>/,
    attribute: /\b[\w:-]+(?==)/,
    keyword: /\b(?:async|await|fn|let|if|else|use|mod|match|pub|struct|return|enum|mut|impl|for|in|as|trait|type|const|crate|self|true|false|while|loop|break|continue|where|macro_rules)\b/,
    type: /\b(?:[A-Z]\w*|str|bool|[iu](?:8|16|32|64|size))\b/,
    function: /\b\w+(?=\s*[(!])/,
    operator: /=>|->|\?|::|&&|\|\|/,
    number,
  },

  html: {
    comment: /<!--[\s\S]*?-->/,
    string: strings,
    tag: /<\/?[A-Za-z][\w:-]*|\/?>/,
    attribute: /\b[\w:-]+(?=\s*=)/,
  },
  jsx: {
    tag: /<\/?(?:[A-Za-z][\w.-]*(?=[\s/>])|(?=>))/,
    ...javascript,
  },
}

const patterns = new Map()
for (const [language, rules] of Object.entries(languages)) {
  const pattern = Object.entries(rules).map(([kind, rule]) => `(?<${kind}>${rule.source})`).join('|')
  patterns.set(language, new RegExp(pattern, 'gm'))
}

// Keep code as text nodes, including markup examples displayed in HTML chapters.
export function tokenize(source, language, fragment) {
  const regex = patterns.get(language)
  if (!regex) {
    fragment.append(source)
    return
  }
  let end = 0
  for (const match of source.matchAll(regex)) {
    if (end < match.index) fragment.append(source.slice(end, match.index))
    const token = document.createElement('span')
    const kind = Object.keys(match.groups).find(key => match.groups[key] !== undefined)
    token.className = 'syntax-' + kind
    token.textContent = match[0]
    fragment.append(token)
    end = match.index + match[0].length
  }
  if (end < source.length) fragment.append(source.slice(end))
}

export function highlightExamples(root) {
  for (const code of root.querySelectorAll('pre code[data-language]')) {
    const fragment = document.createDocumentFragment()
    const lang = code.dataset.language
    if (lang === 'rt') {
      const text = code.textContent
      let cursor = 0
      for (const match of text.matchAll(/(\bsql!\([^"]*?(?:r(#+))?")([\s\S]*?)"\2/g)) {
        tokenize(text.slice(cursor, match.index) + match[1], lang, fragment)
        tokenize(match[3], 'sql', fragment)
        fragment.append('"' + (match[2] || ''))
        cursor = match.index + match[0].length
      }
      tokenize(text.slice(cursor), lang, fragment)
    } else tokenize(code.textContent, lang, fragment)
    code.replaceChildren(fragment)
  }
}
