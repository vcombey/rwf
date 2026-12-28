const $ = selector => document.querySelector(selector)
const $$ = selector => Array.from(document.querySelectorAll(selector))
const book = JSON.parse($('#data').textContent)
const { groups, variants, decisions, sources } = book
const versions = {
  atelier: ['A', 'Atelier', 'Essayer dans le projet'],
  conception: ['B', 'Conception', 'Comprendre les choix'],
  reseau: ['C', 'Réseau', 'Observer deux onglets'],
  typage: ['D', 'Typage', 'Lire le contrat HTTP'],
  original: ['O', 'Original', 'Guide actuel']
}
const icons = {
  search: 'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  sidebar: 'M3 4h18v16H3zM9 4v16',
  split: 'M2 4h20v16H2zM9 4v16M15 4v16',
  check: 'M4 13l5 5L20 6',
  note: 'M16 4H4v16h16V9M9 15l1-4 9-9 3 3-9 9z',
  book: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
  filter: 'M3 5h18M6 12h12M9 19h6',
  close: 'M6 6l12 12M6 18L18 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  upload: 'M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5',
  code: 'M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
  prev: 'M20 12H4m7-7-7 7 7 7',
  next: 'M4 12h16m-7-7 7 7-7 7',
  down: 'M6 9l6 6 6-6',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  drive: 'M3 12l3-8h12l3 8v7H3zM3 12h18m-4 3.5h.2'
}

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`
}
for (const el of $$('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon))

const pages = [{slug:'guide', ...groups[0].overview}, ...groups.flatMap(g => g.pages)]
const slugs = pages.map(p => p.slug)
const storageKey = 'rwf.review.v1'
const narrow = matchMedia('(max-width: 760px)')
const drawer = matchMedia('(max-width: 1080px)')
const tr = pair => pair[locale]
const fr = (french, english) => locale ? french : english
const pad = n => String(n).padStart(2, '0')
const escapeText = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const normalize = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
const count = () => Object.keys(review.choices).length

function validateReview(value) {
  if (value?.format !== storageKey) throw Error()
  for (const [field, check] of [
    ['choices', (v, slug) => typeof v === 'string' && (v === 'original' || Object.hasOwn(variants[slug], v))],
    ['notes', v => typeof v === 'string']
  ]) {
    const items = value[field]
    if (!items || Array.isArray(items) || typeof items !== 'object') throw Error()
    for (const [slug, v] of Object.entries(items)) {
      if (!slugs.includes(slug) || !check(v, slug)) throw Error()
    }
  }
  return { format:storageKey, choices:value.choices, notes:value.notes }
}

let review = {format:storageKey, choices:{}, notes:{}}
let last = 'guide'
try {
  const saved = localStorage.getItem(storageKey)
  if (saved) {
    const data = JSON.parse(saved)
    review = validateReview(data)
    if (slugs.includes(data.last)) last = data.last
  }
} catch { $('#storage').textContent = 'Sauvegarde locale indisponible' }

let current = slugs.includes(location.hash.slice(1)) ? location.hash.slice(1) : last
let locale = 1
let previousDrafts = false
const trial = () => current === 'htmx' && !previousDrafts
const pair = () => trial() ? ['reseau','typage'] : ['atelier','conception']
function mobileMode() {
  const saved = review.choices[current]
  return saved === 'original' || pair().includes(saved) ? saved : pair()[0]
}
let mode = narrow.matches ? mobileMode() : 'compare'
let showCode = true
let pending = false

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({...review, last:current}))
    $('#storage').innerHTML = icon('drive') + 'Enregistré sur cet appareil'
  } catch {
    $('#storage').textContent = 'Stockage bloqué. Exportez vos choix avant de fermer.'
  }
}

function navigation(scroll = false) {
  const query = normalize($('#search').value.trim())
  $('#progress').max = pages.length
  $('#progress').value = count()
  $('#count').textContent = count() + ' / ' + pages.length
  const listing = items => items.map(page => {
    const {slug} = page
    const choice = review.choices[slug]
    const active = slug === current
    if (pending && choice) return ''
    const titles = Object.values(variants[slug]).flatMap(v => v.title)
    if (!normalize([slug, ...page.title, ...titles].join(' ')).includes(query)) return ''
    const marker = choice ? `<span class="flag ${choice}" title="${versions[choice][1]}">${versions[choice][0]}</span>` : ''
    return `<a href="#${slug}" ${active ? 'aria-current="page"' : ''}>
      <small>${slug === 'guide' ? icon('book') : pad(slugs.indexOf(slug))}</small>
      <span>${slug === 'guide' ? fr('Accueil du guide','Guide home') : tr(page.title)}</span>
      ${review.notes[slug] ? icon('note') : ''}${marker}</a>`
  }).join('')
  const html = listing([pages[0]]) + groups.map(group => {
    const entries = listing(group.pages)
    return entries && '<h3>' + tr(group.name) + '</h3>' + entries
  }).join('')
  $('#chapters').innerHTML = html || (pending && count() === pages.length ?
    '<p>Toutes les pages ont un choix.</p>' : '<p>Aucune page trouvée.</p>')
  if (scroll) $('#chapters [aria-current]')?.scrollIntoView({block:'nearest'})
  $('#notes').classList.toggle('has-note', Boolean(review.notes[current]))
}

function actions() {
  const choice = review.choices[current]
  const index = slugs.indexOf(current)
  const available = slug => !pending || !review.choices[slug]
  const previous = slugs.slice(0, index).findLast(available)
  const next = slugs.slice(index + 1).find(available)
  $('#prev').disabled = !previous
  $('#next').disabled = !next
  $('#prev').onclick = () => { location.hash = previous }
  $('#next').onclick = () => { location.hash = next }
  const state = choice ? `<b class="${choice}">${icon('check')}${versions[choice][1]}</b>
    <button id="undo">Annuler</button>` : 'À décider'
  $('#status').innerHTML = `<span>${pad(index + 1)} / ${pages.length}</span>${state}`
  if (choice) $('#undo').onclick = () => choose(choice)
  for (const btn of $$('[data-choice]')) {
    const picked = btn.dataset.choice === choice
    btn.setAttribute('aria-pressed', picked)
    const shortcut = btn.classList.contains('keep-original')
    const caption = shortcut ? (picked ? 'Original retenu' : 'Garder l’original') : (picked ? 'Retenue' : 'Choisir')
    btn.innerHTML = icon(picked ? 'check' : 'bookmark') + caption
    btn.title = picked ? 'Retirer ce choix' : 'Retenir cette version en français et en anglais'
    btn.setAttribute('aria-label', (picked ? 'Retirer ' : 'Choisir ') + versions[btn.dataset.choice][1])
    btn.onclick = () => choose(btn.dataset.choice)
  }
}

function choose(id) {
  if (review.choices[current] === id) delete review.choices[current]
  else review.choices[current] = id
  persist()
  actions()
  navigation()
}

function versionBar(id) {
  const [key, name, subtitle] = versions[id]
  const shortcut = mode !== 'compare' && id !== 'original'
    ? '<button data-choice="original" class="original keep-original"></button>' : ''
  return `<div class="version ${id}"><span class="flag">${key}</span>
    <div><strong>${name}</strong><small>${subtitle}</small></div>
    <button data-choice="${id}"></button>${shortcut}</div>`
}

function example(part, compact = false) {
  const { file, lines } = part
  let code = part.sample
  if (file) {
    code = sources[file]
    if (lines) code = code.split('\n').slice(lines[0]-1,lines[1]).join('\n')
  }
  if (compact) {
    const indent = Math.min(...code.split('\n').filter(s => s.trim()).map(s => s.search(/\S/)))
    code = code.split('\n').map(s => s.slice(indent)).join('\n')
  }
  const lang = file ? file.split('.').at(-1) : code.startsWith('POST ') ? 'http' : 'sh'
  const label = file ? file.replace('examples/journal/', '') + (lines ? ' · ' + lines.join('–') : '') :
    lang === 'http' ? fr('Requête HTTP','HTTP request') : 'Terminal'
  return `<details class="example" ${showCode ? 'open' : ''}>
    <summary>${icon('code')}<span>${escapeText(label)}</span>${icon('down')}</summary>
    <pre tabindex="0"><code data-language="${lang}">${escapeText(code.trimEnd())}</code></pre></details>`
}

function notesFor(p) {
  return '<h2>' + (p.lead ? fr('Repères pratiques','Practical notes') : fr('Dépannage','Troubleshooting')) +
    '</h2><ul>' + p.tips.map(pair => '<li>' + tr(pair) + '</li>').join('') + '</ul>'
}

function sectionHeading(s, i) {
  return `<h2><small>${pad(i+1)}</small>${tr(i ? s.title : s.section)}</h2>` +
    (s.lead ? '<p>' + tr(s.lead) + '</p>' : '')
}

function topic(base, copies) {
  const row = render => '<div class="columns">' + copies.map((p,i) =>
    `<div class="cell">${render(p,i)}</div>`).join('') + '</div>'
  let html = row(p => `<h1>${tr(p.title)}</h1><p class="intro">${tr(p.intro)}</p>`)
  if (current === 'guide') {
    // All cards below the opening reflect the choices made so far.
    const selected = edition(book, review.choices)
    return html + '<div class="contents"><h2>' + fr('Sommaire de votre sélection','Contents of your selection') + '</h2>' +
      selected.map(group => '<h3>' + tr(group.name) + '</h3>' + group.pages.map(p =>
        `<a href="#${p.slug}">${tr(p.title)}</a><p>${tr(p.intro)}</p>`).join('')).join('') + '</div>'
  }
  if (trial()) {
    // Let each author choose the excerpts and their order independently.
    html += row(p => '<article>' + [p, ...p.steps || []].map((s, i) =>
      sectionHeading(s, i) + example(s, true) + '<p>' + tr(s.detail) + '</p>'
    ).join('') + notesFor(p) + '</article>')
  } else {
    for (const [i, part] of [base,...base.steps || []].entries()) {
      const section = page => i ? page.steps[i-1] : page
      html += row(p => sectionHeading(section(p), i))
      html += example(part)
      html += row(p => '<p>' + tr(section(p).detail) + '</p>')
    }
    html += row(notesFor)
  }
  const refs = decisions.filter(d => d.pages.includes(current))
  if (refs.length) html += '<div class="contents"><h3>' + fr('Décisions associées','Related decisions') +
    '</h3>' + refs.map(d => `<button data-adr="${d.file}">ADR ${d.file.slice(0,4)} · ${tr(d.title)}</button>`).join('') + '</div>'
  return html
}

function render(top = true) {
  const base = pages[slugs.indexOf(current)]
  const available = [...pair(), 'original']
  if (mode !== 'compare' && !available.includes(mode)) mode = mobileMode()
  const ids = mode === 'compare' ? available : [mode]
  const copies = ids.map(id => id === 'original' ? base : variants[current][id])
  const group = groups.find(g => g.pages.includes(base))
  const references = decisions.filter(d => d.pages.includes(current)).length
  $('#adr').innerHTML = icon('book') + 'ADR' + (references ? ' · ' + references : '')
  $('#crumb').innerHTML = (group ? '<span>' + tr(group.name) + ' / </span>' : '') + tr(base.title)
  document.title = tr(base.title) + ' · Relecture RWF'
  $('main').classList.toggle('single', mode !== 'compare')
  $('#code').hidden = current === 'guide'
  $('#drafts').hidden = current !== 'htmx'
  $('#drafts').textContent = previousDrafts ? 'Nouvelles versions' : 'Anciennes versions'
  for (const btn of $$('[data-mode]')) {
    btn.hidden = btn.dataset.mode !== 'compare' && !available.includes(btn.dataset.mode)
    btn.setAttribute('aria-pressed', btn.dataset.mode === mode)
  }
  for (const btn of $$('[data-locale]')) btn.setAttribute('aria-pressed', Number(btn.dataset.locale) === locale)
  $('#headings').innerHTML = '<div class="columns">' + ids.map(versionBar).join('') + '</div>'
  $('#text').lang = locale ? 'fr' : 'en'
  $('#text').innerHTML = topic(base, copies)
  highlightExamples($('#text'))
  for (const link of $$('#text a[href^="https:"]')) {
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
  for (const btn of $$('[data-adr]')) btn.onclick = () => showReferences(btn.dataset.adr)
  if (top) $('#reader').scrollTop = 0
  navigation(top)
  actions()
}

function toggleDrawer(open) {
  document.body.classList.toggle('expanded', open)
  $('#veil').hidden = !drawer.matches || !open
  $('main').inert = open && drawer.matches
  $('#openNav').setAttribute('aria-expanded', open)
  if (open && drawer.matches) $('#search').focus()
}
$('#openNav').onclick = () => toggleDrawer(!document.body.classList.contains('expanded'))
$('#closeNav').onclick = $('#veil').onclick = () => toggleDrawer(false)
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && drawer.matches) toggleDrawer(false)
})
drawer.onchange = () => toggleDrawer(!drawer.matches)
narrow.onchange = () => {
  if (narrow.matches && mode === 'compare') mode = mobileMode()
  render(false)
}
function visit() {
  const slug = location.hash.slice(1) || last
  if (!slugs.includes(slug)) return
  current = slug
  if (drawer.matches) toggleDrawer(false)
  render()
  persist()
}
addEventListener('hashchange', visit)
$('#chapters').onclick = e => {
  if (e.target.closest('a') && drawer.matches) toggleDrawer(false)
}
$('#search').oninput = () => navigation()
$('#pending').onclick = () => {
  pending = !pending
  $('#pending').setAttribute('aria-pressed', pending)
  actions()
  navigation()
}
for (const btn of $$('[data-mode]')) btn.onclick = () => {
  mode = btn.dataset.mode
  render()
}
$('#drafts').onclick = () => {
  previousDrafts = !previousDrafts
  mode = narrow.matches ? mobileMode() : 'compare'
  render()
}
for (const btn of $$('[data-locale]')) btn.onclick = () => {
  locale = Number(btn.dataset.locale)
  render(false)
}
$('#code').onclick = () => {
  showCode = !showCode
  $('#code').setAttribute('aria-pressed',showCode)
  for (const detail of $$('.example')) detail.open = showCode
}
$('#notes').onclick = () => {
  $('#notePage').textContent = tr(pages[slugs.indexOf(current)].title)
  $('#memo').value = review.notes[current] || ''
  $('#notepad').showModal()
  $('#memo').focus()
}
$('#memo').oninput = e => {
  if (e.target.value.trim()) review.notes[current] = e.target.value
  else delete review.notes[current]
  persist()
  navigation()
}
function showReferences(selected) {
  const related = d => d.pages.includes(current)
  const records = [...decisions].sort((a,b) => related(b) - related(a))
  $('#records').innerHTML = records.map(d => `<details ${selected === d.file ? 'open' : ''}>
    <summary><small>ADR ${d.file.slice(0,4)}</small>${tr(d.title)}${related(d) ? icon('bookmark') : ''}</summary>
    <p>${tr(d.why)}</p>
    <div>${d.pages.map(slug => `<a href="#${slug}">${tr(pages[slugs.indexOf(slug)].title)}</a>`).join('')}</div>
    <details><summary>Texte intégral · EN</summary><pre lang="en">${escapeText(d.source)}</pre></details></details>`).join('')
  $('#references').showModal()
  $('#records details[open]')?.scrollIntoView({block:'nearest'})
}
$('#records').onclick = event => {
  if (event.target.closest('a')) $('#references').close()
}
$('#adr').onclick = () => showReferences()

function download(name, value) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + '\n'], {type:'application/json'}))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
$('#export').onclick = () => {
  $('#summary').textContent = count() + ' choix sur ' + pages.length + ' pages'
  $('#fileStatus').textContent = ''
  $('#exports').showModal()
}
$('#guideDownload').onclick = () => download('guide.json', edition(book, review.choices))
$('#save').onclick = () => download('relecture-rwf.json', review)
$('#load').onclick = () => $('#upload').click()
$('#upload').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  event.target.value = ''
  try {
    const next = validateReview(JSON.parse(await file.text()))
    if ((count() || Object.keys(review.notes).length) && !confirm('Remplacer tous les choix et notes actuels par cette sauvegarde ?')) return
    review = next
    persist()
    render()
    $('#exports').close()
  } catch {
    $('#fileStatus').textContent = 'Sauvegarde non reconnue. Importez un fichier relecture-rwf.json.'
  }
}
toggleDrawer(!drawer.matches)
render()
if (!$('#storage').textContent) persist()
