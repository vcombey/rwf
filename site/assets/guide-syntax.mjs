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
function tokenize(source, language, fragment) {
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
    tokenize(code.textContent, code.dataset.language, fragment)
    code.replaceChildren(fragment)
  }
}
