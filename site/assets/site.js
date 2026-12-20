import { mountHorizon } from './horizon.mjs'

const $ = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const {base, locale} = document.documentElement.dataset
const lang = document.documentElement.lang
const french = lang === 'fr'
const scene = $('.scene')
if (scene) mountHorizon(scene, new AbortController().signal)

function syncLocale() {
  const link = $('.locale')
  link.hash = location.hash
  link.search = location.search
}
syncLocale()
addEventListener('hashchange', syncLocale)

async function data(name) {
  const response = await fetch(base + 'assets/' + name + '.json')
  if (!response.ok) throw new Error(response.statusText)
  return response.json()
}

function highlight(el, source) {
  const tokens = /(\/\/[^\n]*|"(?:\\.|[^"\\])*"|\b(?:fn|let|if|else|use|mod|match|pub|struct|return|enum|mut|impl|for|in|SELECT|WHERE|INSERT|FROM|LIMIT|JOIN|RETURNING|DELETE|UPDATE|ORDER BY|AND)\b|\b[A-Z]\w*|\b\w+!|\b\w+(?=\())/g
  const parts = source.split(tokens)
  el.replaceChildren()
  parts.forEach((text, i) => {
    if (i % 2 === 0) return el.append(text)
    const token = document.createElement('span')
    token.className = text.startsWith('//') ? 'muted' : text.startsWith('"') ? 'str'
      : text.endsWith('!') || parts[i+1]?.startsWith('(') ? 'func'
      : /^[A-Z][a-z]/.test(text) ? 'ty' : 'kw'
    if (token.className === 'str' && /^"\s*(SELECT|INSERT|DELETE|UPDATE|WITH)\b/.test(text)) {
      const words = text.split(/(\b(?:SELECT|INSERT INTO|DELETE FROM|FROM|WHERE|UPDATE|RETURNING|LIMIT|OFFSET|AND|AS|ORDER BY|OR|EXISTS|JOIN|ON|SET|VALUES)\b|\$\d+)/g)
      words.forEach((word, j) => {
        if (j % 2 === 0) return token.append(word)
        const part = document.createElement('span')
        part.className = word.startsWith('$') ? 'ty' : 'kw'
        part.textContent = word
        token.append(part)
      })
    } else token.textContent = text
    el.append(token)
  })
}
for (const code of all('.prose pre code')) highlight(code, code.textContent)

async function search() {
  const input = $('.searchbox input')
  const results = $('[data-results]')
  const items = await data(lang)
  const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const params = new URLSearchParams(location.search)
  input.value = params.get('q') || ''
  function show() {
    const q = fold(input.value.trim())
    results.replaceChildren()
    if (!q && !scene && !location.pathname.includes('/recherche/')) return
    const matches = items.map(item => {
      const title = fold(item.title)
      const score = item.slug.startsWith(q) || title.startsWith(q) ? 0 : title.includes(q) ? 1
        : item.slug.includes(q) ? 2 : fold(item.intro).includes(q) ? 3 : 4
      return {item, score}
    }).filter(m => m.score < 4).sort((a,b) => a.score - b.score)
    for (const {item} of matches) {
      const link = document.createElement('a')
      link.href = locale + 'chapitres/' + item.slug + '/'
      link.textContent = item.title
      const desc = document.createElement('small')
      desc.textContent = item.intro
      link.append(desc)
      results.append(link)
      if (!q && results.children.length >= 3) break
    }
    if (!results.children.length) results.textContent = french ? 'Aucun résultat' : 'No results'
  }
  input.addEventListener('input', () => {
    if (!scene) {
      const url = new URL(location.href)
      if (input.value) url.searchParams.set('q', input.value)
      else url.searchParams.delete('q')
      history.replaceState({}, '', url)
      syncLocale()
    }
    show()
  })
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') results.querySelector('a')?.click()
  })
  show()
}
if ($('.searchbox')) search()

function demos(files) {
  for (const el of all('[data-file]')) highlight(el, files[el.dataset.file].trim())
  for (const button of all('[data-accept]')) button.onclick = () => {
    const json = button.dataset.accept === 'json'
    for (const tab of all('[data-accept]')) tab.setAttribute('aria-pressed', tab === button)
    $('#hello').classList.toggle('json', json)
    $('#hello').textContent = json ? JSON.stringify({name:'Ada'}) : 'Hello, Ada!'
  }
  $('#rows').oninput = e => {
    const count = Number(e.target.value)
    $('#count').textContent = count
    $('#status').textContent = ['404 Not Found','204 No Content'][count] || '500 Internal Server Error'
  }
  const sql = $('#sql')
  const source = sql.textContent
  $('#swap').onclick = e => {
    const wrong = e.currentTarget.getAttribute('aria-pressed') !== 'true'
    e.currentTarget.setAttribute('aria-pressed', wrong)
    highlight(sql, wrong ? source.replace('comment, user.id, slug','slug, user.id, comment') : source)
    const verdict = $('#verdict')
    verdict.textContent = wrong ? verdict.dataset.bad : verdict.dataset.good
    verdict.classList.toggle('error', wrong)
  }
  $('#comment').onsubmit = e => {
    e.preventDefault()
    const text = $('#comment input').value.trim()
    if (!text) return
    $('#comment input').value = ''
    for (const el of all('.message')) el.textContent = text
  }
  const messages = JSON.parse(files['examples/journal/messages.mf2.json']).locales
  for (const button of all('[data-locale-option]')) button.onclick = () => {
    for (const tab of all('[data-locale-option]')) tab.setAttribute('aria-pressed',tab===button)
    $('#translated').textContent = messages[button.dataset.localeOption].invalid_credentials
  }
  $('[data-locale-option="'+lang+'"]').click()
}

function explorer(files) {
  const tree = $('#tree')
  const filter = $('#filter')
  const paths = Object.keys(files)
  const first = 'examples/journal/routes/get.rt'
  function show() {
    const fragment = location.hash.slice(1)
    const path = paths.includes(fragment) ? fragment : first
    $('#filename').textContent = path
    $('#github').href = 'https://github.com/vcombey/rwf/blob/main/'+path
    highlight($('#source'), files[path])
    $('#source').parentElement.scrollTo(0,0)
    tree.replaceChildren()
    let directory
    for (const file of paths) {
      if (!file.toLowerCase().includes(filter.value.toLowerCase())) continue
      const item = document.createElement('a')
      item.href = '#'+file
      const split = file.lastIndexOf('/')
      const parent = file.slice(0, split)
      if (parent !== directory) {
        const heading = document.createElement('div')
        heading.className = 'folder'
        for (const segment of parent.split('/')) {
          if (heading.childElementCount) heading.append('/', document.createElement('wbr'))
          heading.append(Object.assign(document.createElement('span'), {textContent:segment}))
        }
        tree.append(heading)
        directory = parent
      }
      item.textContent = file.slice(split + 1)
      item.title = file
      item.setAttribute('aria-label', file)
      if (file === path) item.setAttribute('aria-current','page')
      tree.append(item)
    }
    const active = tree.querySelector('[aria-current]')
    if (active && !filter.value) tree.scrollTop = active.offsetTop - tree.offsetTop - 65
    if (!tree.childElementCount) tree.textContent = french ? 'Aucun fichier' : 'No files'
  }
  addEventListener('hashchange', show)
  filter.addEventListener('input', show)
  show()
}
if (scene) data('source').then(demos)
if ($('#tree')) data('source').then(explorer)
