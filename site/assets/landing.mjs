import { mountHorizon } from './horizon.mjs'
import { highlightExamples } from './guide-syntax.mjs'

function mountAgentDialog(signal, fr) {
  const dialog = document.getElementById('agent-dialog')
  if (!dialog?.showModal) return
  const open = document.querySelector('[aria-controls="agent-dialog"]')
  const prompt = dialog.querySelector('textarea')
  const status = dialog.querySelector('[role="status"]')
  prompt.value = prompt.defaultValue.replace('@guide', dialog.querySelector('a').href)
  open.hidden = false
  open.addEventListener('click', () => {
    status.textContent = ''
    dialog.showModal()
    window.posthog?.capture('agent_prompt_dialog_opened')
  }, {signal})
  dialog.querySelector('#copy-prompt').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(prompt.value)
      status.textContent = fr ? 'Prompt copié !' : 'Prompt copied!'
      window.posthog?.capture('agent_prompt_copied')
    } catch (error) {
      window.posthog?.captureLog({ level: 'warn', body: 'agent prompt clipboard write failed', attributes: { error_name: error.name } })
      prompt.focus()
      prompt.select()
      status.textContent = fr ? 'Copiez le texte sélectionné.' : 'Copy the selected text manually.'
    }
  }, {signal})
}

// Walk through a favorite without starting PGlite or changing the visitor's network.
function mountOfflineDemo(signal, fr) {
  const demo = document.querySelector('.offline-demo')
  if (!demo) return
  const network = demo.querySelector('.offline-network')
  const status = demo.querySelector('[role="status"]')
  const button = demo.querySelector('button')
  const label = button.querySelector('span')
  const steps = [
    [status.textContent, label.textContent],
    fr ? ['Favori enregistré dans PGlite. Un envoi en attente.', 'Se reconnecter']
       : ['Saved in PGlite. One change queued.', 'Reconnect'],
    fr ? ['Favori confirmé par le serveur. File vide.', 'Recommencer']
       : ['Server confirmed the favorite. Queue empty.', 'Try again'],
  ]
  const offline = network.textContent
  button.hidden = false
  button.addEventListener('click', () => {
    const next = (Number(demo.dataset.step) + 1) % steps.length
    demo.dataset.step = next
    network.textContent = next === 2 ? (fr ? 'En ligne' : 'Online') : offline
    status.textContent = steps[next][0]
    label.textContent = steps[next][1]
  }, {signal})
}

export function mountLanding(signal) {
  // Keep the links shared before the explorer moved to its own page.
  function redirectCodeLink() {
    if (location.hash === '#code' || location.hash.startsWith('#code/')) {
      const target = new URL(document.getElementById('code-link').href)
      target.hash = location.hash.slice('#code/'.length)
      location.replace(target)
    }
  }
  redirectCodeLink()
  window.addEventListener('hashchange', redirectCodeLink, { signal })
  const scene = document.querySelector('.scene')
  if (scene) mountHorizon(scene, signal)

  const fr = document.documentElement.lang === 'fr'
  mountAgentDialog(signal, fr)
  mountOfflineDemo(signal, fr)
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const demos = document.querySelectorAll('[data-feature-animation]')
  const visible = new Set()
  const timers = new WeakMap()
  const contracts = new WeakMap()

  for (const demo of demos) {
    if (!demo.hasAttribute('data-mismatch-type')) continue

    const inputs = Array.from(demo.querySelectorAll('.contract-input'), input => ({
      input,
      valid: input.textContent,
      invalid: input.dataset.invalidValue ?? demo.dataset.mismatchType,
    }))
    const status = demo.querySelector('.contract-status')
    contracts.set(demo, { inputs, status, validStatus: status.textContent, nextError: 0 })
  }

  function showTypecheck(demo, mismatch) {
    const contract = contracts.get(demo)
    if (!contract || demo.hasAttribute('data-mismatch') === mismatch) return

    const { inputs, status, validStatus } = contract
    demo.toggleAttribute('data-mismatch', mismatch)
    const selected = demo.hasAttribute('data-cycle-errors') ? inputs[contract.nextError] : null
    for (const item of inputs) {
      const failed = mismatch && (!selected || selected === item)
      item.input.textContent = failed ? item.invalid : item.valid
      item.input.toggleAttribute('data-invalid', failed)
    }
    if (selected) {
      const field = demo.querySelector('.openapi-form-code .contract-input')
      demo.querySelector('.openapi-editor input').name = field.textContent
      if (mismatch) contract.nextError = (contract.nextError + 1) % inputs.length
    }
    status.textContent = mismatch ? (selected?.input.dataset.errorLabel ?? demo.dataset.failedStatus ?? (fr ? 'Échec du typage' : 'Type check failed')) : validStatus
  }

  const sqlDemo = document.querySelector('.sql-demo')
  let sqlStep = 0

  function showSqlStep(step) {
    const swapped = step === 1
    if (sqlDemo.hasAttribute('data-alias-swap') !== swapped) {
      sqlDemo.toggleAttribute('data-alias-swap', swapped)
      const username = sqlDemo.querySelector('[data-link="article.author.username"]')
      const following = sqlDemo.querySelector('[data-link="article.author.following"]')
      const next = username.nextSibling
      following.replaceWith(username)
      next.before(following)
    }
    showTypecheck(sqlDemo, step === 3)
    const { status, validStatus } = contracts.get(sqlDemo)
    status.textContent = swapped ? (fr ? 'Échec · alias' : 'Build failed · aliases') : step === 3 ? (fr ? 'Échec · adresse' : 'Build failed · address') : validStatus
  }

  const searchDemo = document.querySelector('#htmx-demo')
  const searchComparison = document.querySelector('.htmx-markup')
  if (searchComparison) {
    const surface = searchComparison.querySelector('.search-comparison-surface')
    const divider = surface.querySelector('[role="slider"]')
    const left = surface.querySelector('.search-comparison-left')
    const right = surface.querySelector('.search-comparison-right')
    const picker = searchComparison.querySelector('select')
    highlightExamples(searchComparison)
    const defaultSplit = Number(divider.getAttribute('aria-valuenow'))
    let split = defaultSplit
    let dragStart

    function setSplit(value) {
      split = Math.max(0, Math.min(100, Math.round(value)))
      surface.style.setProperty('--search-split', String(split / 100))
      divider.setAttribute('aria-valuenow', String(split))
      divider.setAttribute('aria-valuetext', `${split}% ${picker.selectedOptions[0].textContent}, ${100 - split}% HTMX`)
      left.inert = split === 0
      right.inert = split === 100
    }

    const preview = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio < 0.6) return
      preview.disconnect()
      if (!reducedMotion.matches) surface.setAttribute('data-drag-preview', '')
    }, { threshold: 0.6 })
    preview.observe(surface)
    signal.addEventListener('abort', () => preview.disconnect(), {once: true})

    function stopPreview() {
      preview.disconnect()
      surface.removeAttribute('data-drag-preview')
    }
    searchComparison.addEventListener('focusin', stopPreview)
    picker.addEventListener('change', () => {
      for (const example of left.querySelectorAll('[data-search-implementation]')) {
        example.hidden = example.dataset.searchImplementation !== picker.value
      }
      setSplit(split === 0 ? defaultSplit : split)
      window.posthog?.capture('code_comparison_selected', { implementation: picker.value })
    })

    divider.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return
      const position = parseFloat(getComputedStyle(surface).getPropertyValue('--search-split'))
      stopPreview()
      setSplit(position * 100)
      dragStart = { x: event.clientX, split }
      divider.focus({ preventScroll: true })
      divider.setPointerCapture(event.pointerId)
    })
    divider.addEventListener('pointermove', event => {
      if (!divider.hasPointerCapture(event.pointerId)) return
      const travel = surface.clientWidth - divider.offsetWidth
      const delta = (event.clientX - dragStart.x) / travel
      setSplit(dragStart.split + delta * 100)
    })
    divider.addEventListener('keydown', event => {
      const positions = { ArrowLeft: split - 5, ArrowDown: split - 5, ArrowRight: split + 5, ArrowUp: split + 5, Home: 0, End: 100 }
      if (!Object.hasOwn(positions, event.key)) return
      event.preventDefault()
      setSplit(positions[event.key])
    })
  }
  let searchTypingTimer
  const searchParams = new URLSearchParams(location.search)
  let previewSearch = !searchParams.has('q') && !searchParams.has('page')
  let previewHasTyped = false

  // Demonstrate the same debounced request a visitor makes, without adding history entries.
  function typePreviewSearch(term) {
    if (!searchDemo?.querySelector("form[hx-get]")) return
    const input = searchDemo.querySelector('input[name="q"]')
    input.form.setAttribute('hx-push-url', 'false')
    previewHasTyped = true
    let erasing = input.value.length > 0
    let length = 0
    function typeNext() {
      if (erasing) {
        input.value = input.value.slice(0, -1)
        erasing = input.value.length > 0
      } else {
        input.value = term.slice(0, ++length)
      }
      input.dispatchEvent(new Event('input', { bubbles: true }))
      if (length < term.length) searchTypingTimer = setTimeout(typeNext, erasing ? 85 : 195)
    }
    typeNext()
  }

  if (searchDemo?.querySelector('form[hx-get]')) {
    // Cover the debounce interval; HTMX owns the indicator while the request is in flight.
    searchDemo.addEventListener('input', event => {
      if (event.target.id === 'htmx-query' && window.htmx) searchDemo.setAttribute('data-search-pending', '')
    })
    const clearPending = () => searchDemo.removeAttribute('data-search-pending')
    searchDemo.addEventListener('htmx:beforeRequest', event => {
      if (event.detail.elt.matches('.htmx-search')) clearPending()
    })
    addEventListener('popstate', clearPending, {signal})
    searchDemo.addEventListener('htmx:beforeSwap', event => {
      // HTMX has saved the history URL. Skip its post-swap scroll to the section.
      if (event.detail.target.id === 'htmx-results') event.detail.pathInfo.anchor = ''
    })

    function stopPreview() {
      if (!previewSearch) return
      previewSearch = false
      stopAnimation(searchDemo)
    }
    searchDemo.addEventListener('pointerdown', event => {
      if (event.target.closest('#htmx-results')) stopPreview()
    })
    searchDemo.addEventListener('wheel', event => {
      const list = event.target.closest('#htmx-results')
      if (list && (event.deltaY < 0 ? list.scrollTop > 0 : event.deltaY > 0 && list.scrollTop + list.clientHeight < list.scrollHeight)) stopPreview()
    }, { passive: true })
    addEventListener('popstate', stopPreview, {signal})
    searchDemo.addEventListener('beforeinput', event => {
      if (!event.isTrusted) return
      if (previewHasTyped && event.target.id === 'htmx-query') event.target.select()
      stopPreview()
    })
    function manualSearch(event) {
      if (event.type === 'input' && !event.isTrusted) return
      stopPreview()
      const form = event.target.closest('.htmx-search')
      if (!form) return
      if (form.getAttribute('hx-push-url') === 'false') window.htmx?.trigger(form, 'htmx:abort')
      form.setAttribute('hx-push-url', 'true')
      previewHasTyped = false
    }
    searchDemo.addEventListener('input', manualSearch, true)
    searchDemo.addEventListener('submit', manualSearch, true)
    // HTMX history serializes attributes. Save the query for the results being left.
    document.addEventListener('htmx:beforeHistorySave', () => {
      const input = searchDemo.querySelector('#htmx-query')
      if (input) input.defaultValue = searchDemo.querySelector('#htmx-results').dataset.query
    }, {signal})
  }

  function stopAnimation(demo) {
    if (demo === searchDemo) clearTimeout(searchTypingTimer)
    clearTimeout(timers.get(demo))
    timers.delete(demo)
    demo.removeAttribute('data-playing')
    const links = linkStates.get(demo)
    if (links) links.auto = false
    if (demo === sqlDemo) {
      sqlStep = 0
      showSqlStep(sqlStep)
    } else showTypecheck(demo, false)
    renderLinks(demo)
  }

  function playAnimation(demo, mismatch = true) {
    if (demo.hasAttribute('data-playing')) {
      demo.removeAttribute('data-playing')
      void demo.offsetWidth
    }
    const links = linkStates.get(demo)
    if (links) links.auto = true
    if (demo === searchDemo) typePreviewSearch(mismatch ? 'HTMX' : 'PostgreSQL')
    if (demo === sqlDemo) {
      showSqlStep(sqlStep)
      sqlStep = (sqlStep + 1) % 4
    } else showTypecheck(demo, mismatch)
    demo.setAttribute('data-playing', '')
    renderLinks(demo, true)
    const duration = Number(demo.dataset.animationDuration) || 2800
    timers.set(demo, setTimeout(() => playAnimation(demo, !mismatch), duration))
  }

  function syncAnimation(demo) {
    if (reducedMotion.matches || document.hidden || !visible.has(demo)) {
      stopAnimation(demo)
    } else if (!timers.has(demo) && (demo !== searchDemo || previewSearch)) {
      playAnimation(demo, !demo.matches('[data-cycle-errors], .proof-example'))
    }
  }

  function syncVisibleAnimations() {
    for (const demo of visible) syncAnimation(demo)
  }

  // ── Type links: animated arrows between a type and every place it is checked ──
  const SVG_NS = 'http://www.w3.org/2000/svg'
  const linkStates = new WeakMap()

  function svg(name, attributes = {}) {
    const element = document.createElementNS(SVG_NS, name)
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
    return element
  }

  function edgeGeometry(origin, source, target) {
    const s = source.getBoundingClientRect()
    const t = target.getBoundingClientRect()
    const sx = s.left + s.width / 2 - origin.left, sy = s.top + s.height / 2 - origin.top
    const tx = t.left + t.width / 2 - origin.left, ty = t.top + t.height / 2 - origin.top
    const gap = 4
    let start, end, c1, c2
    const separatedVertically = t.top > s.bottom + 6 || t.bottom < s.top - 6
    if (separatedVertically && Math.abs(ty - sy) > Math.abs(tx - sx) * 0.35) {
      const down = ty > sy
      start = [sx, (down ? s.bottom : s.top) - origin.top + (down ? 2 : -2)]
      end = [tx, (down ? t.top : t.bottom) - origin.top + (down ? -gap : gap)]
      const curve = Math.max(36, Math.abs(end[1] - start[1]) * 0.5) * (down ? 1 : -1)
      c1 = [start[0], start[1] + curve]
      c2 = [end[0], end[1] - curve]
    } else {
      const right = tx > sx
      start = [(right ? s.right : s.left) - origin.left + (right ? 2 : -2), sy]
      end = [(right ? t.left : t.right) - origin.left + (right ? -gap : gap), ty]
      const curve = Math.max(36, Math.abs(end[0] - start[0]) * 0.5) * (right ? 1 : -1)
      c1 = [start[0] + curve, start[1]]
      c2 = [end[0] - curve, end[1]]
    }
    return { start, end, c1, c2, d: `M${start} C${c1} ${c2} ${end}` }
  }

  function arrowHead([ex, ey], [cx, cy]) {
    const length = Math.hypot(ex - cx, ey - cy) || 1
    const ux = (ex - cx) / length, uy = (ey - cy) / length
    const bx = ex - ux * 9, by = ey - uy * 9
    return `${ex},${ey} ${bx - uy * 4.5},${by + ux * 4.5} ${bx + uy * 4.5},${by - ux * 4.5}`
  }

  function renderLinks(demo, animate = false) {
    const state = linkStates.get(demo)
    if (!state) return
    const focus = state.pinned ?? state.hover
    demo.toggleAttribute('data-link-focus', Boolean(focus))
    for (const token of state.tokens) token.classList.toggle('is-linked', token.dataset.linkKey === focus)
    let edges = focus ? state.edges.filter(edge => edge.key === focus) : state.auto ? state.edges : []
    if (!focus && demo === sqlDemo) {
      if (demo.hasAttribute('data-alias-swap')) edges = edges.filter(edge => edge.key.startsWith('article.author.'))
      else if (demo.hasAttribute('data-mismatch')) edges = edges.filter(edge => edge.key === 'address')
    }
    const origin = demo.getBoundingClientRect()
    state.layer.setAttribute('viewBox', `0 0 ${origin.width} ${origin.height}`)
    state.layer.classList.toggle('is-static', !animate && !focus)
    state.layer.replaceChildren()
    for (const [index, edge] of edges.entries()) {
      if (![edge.source, edge.target].every(token => {
        const rect = token.getBoundingClientRect()
        const clip = token.closest('pre')?.getBoundingClientRect()
        return rect.width && rect.height && (!clip || (rect.top >= clip.top && rect.bottom <= clip.bottom))
      })) continue
      const geometry = edgeGeometry(origin, edge.source, edge.target)
      const color = getComputedStyle(edge.source).getPropertyValue('--trace').trim() || '#ffd7b7'
      const delay = focus ? 0 : demo === sqlDemo ? 180 + index * 390 : edge.delay
      const group = svg('g', { class: 'type-link', style: `--link-color: ${color}; --link-delay: ${delay}ms` })
      group.append(
        svg('path', { class: 'type-link-glow', d: geometry.d, pathLength: 1 }),
        svg('path', { class: 'type-link-path', d: geometry.d, pathLength: 1 }),
        svg('path', { class: 'type-link-comet', d: geometry.d, pathLength: 1 }),
        svg('circle', { class: 'type-link-dot', cx: geometry.start[0], cy: geometry.start[1], r: 2.6 }),
        svg('polygon', { class: 'type-link-head', points: arrowHead(geometry.end, geometry.c2) }),
      )
      state.layer.append(group)
    }
  }

  function setupLinks(demo) {
    const sources = demo.querySelectorAll('[data-link-source]')
    if (!sources.length) return
    const layer = svg('svg', { class: 'type-links', 'aria-hidden': 'true' })
    demo.append(layer)
    const tokens = Array.from(demo.querySelectorAll('[data-link-source], [data-link]'))
    const edges = []
    for (const source of sources) {
      const key = source.dataset.linkSource
      const delay = 180 + Array.from(sources).indexOf(source) * Math.min(780, 3800 / sources.length)
      for (const target of demo.querySelectorAll(`[data-link="${key}"]`)) edges.push({ key, source, target, delay })
    }
    const state = { layer, tokens, edges, hover: null, pinned: null, auto: false }
    linkStates.set(demo, state)

    for (const token of tokens) {
      const key = token.dataset.linkSource ?? token.dataset.link
      token.dataset.linkKey = key
      token.classList.add('link-token')
      if (!token.hasAttribute('tabindex')) token.tabIndex = 0
      token.setAttribute('role', 'button')
      token.setAttribute('aria-pressed', 'false')
      token.title = 'Click to trace this type'
      const enter = () => { state.hover = key; renderLinks(demo) }
      const leave = () => { if (state.hover === key) state.hover = null; renderLinks(demo) }
      token.addEventListener('pointerenter', enter)
      token.addEventListener('pointerleave', leave)
      token.addEventListener('focus', enter)
      token.addEventListener('blur', leave)
      const toggle = event => {
        event.preventDefault()
        event.stopPropagation()
        state.pinned = state.pinned === key ? null : key
        if (state.pinned) window.posthog?.capture('type_link_traced', { link_key: key, section_id: demo.closest('section')?.id })
        for (const other of tokens) other.setAttribute('aria-pressed', String(other.dataset.linkKey === state.pinned))
        renderLinks(demo)
      }
      token.addEventListener('click', toggle)
      token.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') toggle(event) })
    }
    document.addEventListener('click', event => {
      if (!state.pinned || event.target.closest('.link-token')) return
      state.pinned = null
      for (const token of tokens) token.setAttribute('aria-pressed', 'false')
      renderLinks(demo)
    }, {signal})
    const resize = new ResizeObserver(() => renderLinks(demo))
    resize.observe(demo)
    signal.addEventListener('abort', () => resize.disconnect(), {once: true})
    for (const pre of demo.querySelectorAll('pre')) pre.addEventListener('scroll', () => renderLinks(demo), { passive: true })
  }

  for (const demo of demos) setupLinks(demo)
  addEventListener('load', () => { for (const demo of demos) renderLinks(demo) }, {signal})

  const revealThreshold = 0.6
  const autoplay = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const demo = entry.target.closest('[data-feature-animation]')
      if (entry.intersectionRatio === 0) visible.delete(demo)
      else if (entry.intersectionRatio >= revealThreshold || demo === searchDemo || demo.classList.contains('contract-demo')) visible.add(demo)
      syncAnimation(demo)
    }
  }, { rootMargin: '-40px 0px -70px', threshold: [0, 0.01, revealThreshold] })

  for (const demo of demos) autoplay.observe(demo.querySelector('[data-animation-trigger]') || demo)
  reducedMotion.addEventListener('change', syncVisibleAnimations, {signal})
  document.addEventListener('visibilitychange', syncVisibleAnimations, {signal})

  function showBrowserAddress(link) {
    link.querySelector('.browser-url').textContent = link.host + link.pathname + link.search
  }
  document.querySelectorAll('.browser-address').forEach(showBrowserAddress)
  searchDemo?.addEventListener('htmx:afterSwap', event => {
    if (event.detail.target.id !== 'htmx-results') return
    const link = searchDemo.querySelector('.browser-address')
    const query = searchDemo.querySelector('#htmx-results').dataset.query
    link.search = query ? new URLSearchParams({ q: query }).toString() : ''
    showBrowserAddress(link)
  })

  const revealable = Array.from(document.querySelectorAll(
    '.selling-point .point-copy, .selling-point .example, .htmx-showcase, .openapi-contract, .openapi-box, .journal-inner > *',
  )).filter(element => !element.matches('.openapi-demo') && !element.parentElement.closest('.htmx-showcase'))

  if (!reducedMotion.matches && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('motion')
    const groups = new Map()
    for (const element of revealable) {
      const group = element.closest('section') || document.body
      const index = groups.get(group) ?? 0
      groups.set(group, index + 1)
      element.dataset.reveal = ''
      element.style.setProperty('--reveal-delay', `${Math.min(index, 5) * 90}ms`)
    }
    const reveal = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.setAttribute('data-revealed', '')
        reveal.unobserve(entry.target)
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 })
    signal.addEventListener('abort', () => reveal.disconnect(), {once: true})
    for (const element of revealable) reveal.observe(element)
  }

  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    for (const card of document.querySelectorAll('.example:not(.openapi-demo), .openapi-box, .openapi-contract')) {
      card.addEventListener('pointermove', event => {
        const bounds = card.getBoundingClientRect()
        card.style.setProperty('--mx', `${event.clientX - bounds.left}px`)
        card.style.setProperty('--my', `${event.clientY - bounds.top}px`)
      })
    }
  }

  signal.addEventListener('abort', () => {
    autoplay.disconnect()
    for (const demo of demos) stopAnimation(demo)
    document.documentElement.classList.remove('motion')
  }, {once: true})
}
