import { tokenizeLines } from './guide-syntax.mjs'
import { sourceIndex } from './source-index.mjs'

const fr = document.documentElement.lang === 'fr'
const references = (n, name) => n + (fr ? ' références à ' : ' references to ') + name

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

function link(label, path, line, className) {
  const node = element('a', label, className)
  node.href = '#' + encodeURI(path) + (line ? ':' + line : '')
  return node
}

function callerButton(name, uses, menu) {
  const button = element('button', name, 'source-callers')
  button.title = (fr ? 'Afficher ' : 'Show ') + references(uses.length, name)
  if (menu.showPopover) button.popoverTargetElement = menu
  button.onclick = () => {
    menu.replaceChildren(element('strong', references(uses.length, name)))
    for (const use of uses) {
      const entry = link('', use.path, use.line)
      entry.append(element('span', use.owner))
      entry.append(element('small', use.path + ':' + use.line + (use.direct ? (fr ? ' · Appel' : ' · Call') : (fr ? ' · Référence' : ' · Reference'))))
      menu.append(entry)
    }
    if (!menu.showPopover) menu.hidden = false
    window.posthog?.capture('source_references_opened', { symbol: name, reference_count: uses.length })
    const rect = button.getBoundingClientRect()
    const below = innerHeight - rect.bottom
    const above = below < 220 && rect.top > below
    menu.style.maxHeight = Math.min(340, (above ? rect.top : below) - 16) + 'px'
    menu.style.top = above ? 'auto' : rect.bottom + 4 + 'px'
    menu.style.bottom = above ? innerHeight - rect.top + 4 + 'px' : 'auto'
    menu.style.left = Math.max(8, Math.min(rect.left, innerWidth - 396)) + 'px'
  }
  return button
}

function appendHighlighted(parent, line, from, to, spans) {
  let cursor = from
  for (const span of spans) {
    if (span.end <= from) continue
    if (span.start >= to) break
    const s = Math.max(span.start, from)
    const e = Math.min(span.end, to)
    if (cursor < s) parent.append(line.slice(cursor, s))
    parent.append(element('span', line.slice(s, e), 'syntax-' + span.kind))
    cursor = e
  }
  if (cursor < to) parent.append(line.slice(cursor, to))
}

function applySyntax(node, line, start, end, spans) {
  const covering = spans.find(s => s.start <= start && s.end >= end)
  if (covering) {
    node.classList.add('syntax-' + covering.kind)
  } else if (spans.some(s => s.end > start && s.start < end)) {
    node.textContent = ''
    appendHighlighted(node, line, start, end, spans)
  }
}

function renderSource(index, path, menu) {
  const { lines, tokens } = index.get(path)
  const language = path.endsWith('.mjs') ? 'js' : path.split('.').pop()
  const highlighted = tokenizeLines(lines, language)
  const fragment = document.createDocumentFragment()
  lines.forEach((line, i) => {
    const row = element('span', '', 'source-row')
    const number = link(i + 1, path, i + 1, 'source-number')
    number.tabIndex = -1
    const content = element('span', '', 'source-text')
    const spans = highlighted[i]
    let end = 0
    for (const part of tokens[i] ?? []) {
      const { start, name, symbol, target } = part
      if (start < end) continue
      const uses = symbol?.uses.slice().sort((a,b) => Number(b.direct) - Number(a.direct))
      if (!part.href && !target && !uses?.length) continue
      appendHighlighted(content, line, end, start, spans)
      end = start + name.length
      if (part.href) {
        const api = element('a', name)
        api.href = part.href
        api.title = fr ? 'Voir dans RWF sur GitHub' : 'View in RWF on GitHub'
        applySyntax(api, line, start, end, spans)
        content.append(api)
        continue
      }
      const dest = target || uses[0]
      const jump = uses?.length > 1 ? callerButton(name, uses, menu) : link(name, dest.path, dest.line)
      if (!jump.title) jump.title = (uses ? (fr ? 'Référence dans ' : 'Go to reference in ') : (fr ? 'Aller à ' : 'Go to ')) + dest.path + (dest.line ? ':' + dest.line : '')
      applySyntax(jump, line, start, end, spans)
      content.append(jump)
    }
    appendHighlighted(content, line, end, line.length, spans)
    // Keep leading spaces with the first token when a long expression wraps.
    if (content.firstChild?.nodeType === Node.TEXT_NODE && /^\s+$/.test(content.firstChild.data)) {
      content.firstChild.replaceWith(element('span', content.firstChild.data, 'source-indent'))
    }
    row.append(number, content)
    fragment.append(row)
  })
  return fragment
}

function fileTree(index) {
  const root = element('div')
  const folders = new Map([['', root]])
  for (const path of index.keys()) {
    const parts = path.split('/')
    const name = parts.pop()
    let parent = root, prefix = ''
    for (const part of parts) {
      prefix += part + '/'
      if (!folders.has(prefix)) {
        const group = element('details')
        const heading = element('summary', part)
        group.append(heading)
        parent.append(group)
        folders.set(prefix, group)
      }
      parent = folders.get(prefix)
    }
    const entry = link(name, path)
    entry.dataset.path = path
    parent.append(entry)
  }
  return root
}

function explore(files) {
  const index = sourceIndex(files)
  const pre = document.querySelector('pre')
  const code = pre.querySelector('code')
  const tree = document.querySelector('.source-tree')
  const search = document.querySelector('input')
  const menu = element('nav', '', 'source-references')
  function closeMenu() {
    if (menu.hidePopover) menu.hidePopover()
    else menu.hidden = true
  }
  if (menu.showPopover) menu.popover = 'auto'
  else {
    menu.hidden = true
    window.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu() })
    document.addEventListener('pointerdown', event => {
      if (!menu.contains(event.target)) closeMenu()
    })
  }
  menu.setAttribute('aria-label', fr ? 'Références' : 'References')
  menu.onclick = event => {
    const entry = event.target.closest('a')
    if (entry) {
      closeMenu()
      if (entry.hash === location.hash) navigate()
    }
  }
  document.body.append(menu)
  const folders = fileTree(index)
  tree.setAttribute('aria-busy', 'false')
  let path

  function filter() {
    const term = search.value.trim().toLowerCase()
    if (!term) {
      if (tree.firstChild !== folders) tree.replaceChildren(folders)
      const active = folders.querySelector('[aria-current]')
      if (active) active.removeAttribute('aria-current')
      const file = folders.querySelector('[data-path="' + CSS.escape(path) + '"]')
      for (let dir = file.parentElement; dir !== folders; dir = dir.parentElement) dir.open = true
      file.setAttribute('aria-current', 'true')
      const offset = file.offsetTop - tree.scrollTop
      if (offset < 0 || offset + file.offsetHeight > tree.clientHeight) tree.scrollTop = file.offsetTop - tree.clientHeight / 2
      return
    }
    const matches = element('div', '', 'source-results')
    for (const file of index.keys()) {
      if (file.toLowerCase().includes(term)) matches.append(link(file, file))
    }
    const hits = []
    for (const [file, { lines, tokens }] of index) {
      lines.forEach((line, i) => {
        const at = line.toLowerCase().indexOf(term)
        if (at < 0) return
        const start = Math.max(0, at - 18)
        const label = 'L' + (i + 1) + '  ' + line.slice(start, start + 100).trim()
        hits.push({ file, n: i + 1, label, definition: tokens[i].some(t => t.symbol && t.name.toLowerCase().includes(term)) })
      })
    }
    hits.sort((a, b) => b.definition - a.definition)
    for (const { file, n, label } of hits.slice(0, 100)) {
      const result = link(file, file, n)
      result.append(element('small', label))
      matches.append(result)
    }
    if (hits.length > 100) matches.append(element('p', fr ? '100 résultats sur ' + hits.length + '. Précisez la recherche.' : 'Showing 100 of ' + hits.length + ' hits. Refine your search.'))
    if (!matches.childElementCount) matches.append(element('p', fr ? 'Aucun résultat.' : 'No matching files.'))
    tree.replaceChildren(matches)
    tree.scrollTop = 0
  }

  function navigate() {
    closeMenu()
    document.querySelector('.site-language').hash = location.hash
    const match = location.hash.match(/^#(.+?)(?::(\d+))?$/)
    let file
    try { if (match) file = decodeURI(match[1]) } catch { /* Invalid fragment. */ }
    file = file?.replace(/^examples\/journal\//, '')
    const showFile = index.has(file)
    document.body.classList.toggle('view-file', showFile)
    if (!showFile) file = file === 'files' && path ? path : 'routes/get.rt'
    if (path !== file) {
      path = file
      document.title = path + ' · Journal · RWF'
      pre.setAttribute('aria-label', path)
      code.replaceChildren(renderSource(index, path, menu))
    }
    search.value = ''
    filter()
    code.querySelector('.selected')?.classList.remove('selected')
    const row = showFile && code.children[Number(match[2]) - 1]
    if (row) row.classList.add('selected')
    pre.scrollLeft = 0
    pre.scrollTop = row ? row.offsetTop - pre.clientHeight * .25 : 0
  }

  let searchTimer
  search.oninput = () => {
    filter()
    clearTimeout(searchTimer)
    const length = search.value.trim().length
    if (!length) return
    const count = tree.querySelectorAll('.source-results a').length
    // Send sizes only, never the text a visitor typed.
    searchTimer = setTimeout(() => window.posthog?.capture('source_searched', { query_length: length, results_count: count }), 1000)
  }
  search.onkeydown = event => {
    if (event.key === 'Enter') tree.querySelector('a')?.click()
    if (event.key === 'Escape') {
      search.value = ''
      filter()
    }
  }
  tree.onclick = code.onclick = event => {
    const link = event.target.closest('a')
    if (link && link.getAttribute('href').startsWith('#') && link.hash === location.hash) navigate()
  }
  document.querySelector('.source-toggle').onclick = () => { location.hash = 'files' }
  window.addEventListener('hashchange', () => {
    navigate()
    if (document.body.classList.contains('view-file')) {
      window.posthog?.capture('source_file_opened', { file_path: path, has_line: /:\d+$/.test(location.hash) })
    }
  })
  navigate()
}

try {
  const response = await fetch(new URL('./source.json', import.meta.url))
  if (!response.ok) throw new Error('Journal source unavailable')
  const files = await response.json()
  explore(files)
  window.posthog?.captureLog({ level: 'info', body: 'journal source loaded', attributes: { file_count: Object.keys(files).length } })
} catch (error) {
  console.error(error)
  window.posthog?.captureLog({ level: 'error', body: 'journal source load failed', attributes: { error_name: error.name } })
  const tree = document.querySelector('.source-tree')
  tree.setAttribute('aria-busy', 'false')
  tree.textContent = fr ? 'Chargement impossible.' : 'Could not load Journal.'
  document.body.classList.remove('view-file')
}
