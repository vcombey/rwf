// Bundle a portable reading copy. No server, npm install or analytics.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { edition } from './edition.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = path => readFileSync(resolve(root, path), 'utf8')
const asset = path => read('site/assets/' + path)
const local = path => read('site/review/' + path)
const groups = JSON.parse(read('site/guide.json'))
const pages = groups.flatMap(group => group.pages)
const slugs = ['guide', ...pages.map(page => page.slug)]
const decisions = JSON.parse(local('decisions.json'))
const variants = {}
const sources = {}
const styles = ['atelier', 'conception']
const list = dir => readdirSync(resolve(root, dir)).sort()

assert.equal(new Set(slugs).size, slugs.length)
assert.deepEqual(list('site/review/chapters'), slugs.map(s => s + '.json').sort())
assert.deepEqual(list('docs/adr').filter(f => f.endsWith('.md')), decisions.map(d => d.file))
for (const adr of decisions) {
  adr.source = read('docs/adr/' + adr.file)
  assert(adr.pages.length && adr.pages.every(slug => slugs.includes(slug)), adr.file)
}

function validate(slug, part, keys) {
  assert.deepEqual(Object.keys(part).sort(), keys.sort(), slug)
  for (const field of keys) {
    if (['steps', 'id', 'file', 'lines'].includes(field)) continue
    const pairs = field === 'tips' ? part.tips : [part[field]]
    assert(pairs.length, slug + '.' + field)
    for (const pair of pairs) {
      assert(Array.isArray(pair) && pair.length === 2, slug + '.' + field)
      for (const text of pair) {
        assert(typeof text === 'string' && text.trim(), slug + '.' + field)
        if (['title', 'intro', 'section'].includes(field)) assert(!text.includes('<'), slug)
        assert(!/<(?!\/?code>|\/a>|a [^>]*href="https:\/\/)/.test(text), slug + ' ' + text)
      }
    }
  }
}

function includeSource({ file, lines }) {
  if (!file) return
  sources[file] ??= read(file)
  if (lines) {
    const [start, end] = lines
    assert(1 <= start && start <= end && end <= sources[file].trimEnd().split('\n').length, file)
  }
}

for (const page of [{ slug: 'guide' }, ...pages]) {
  const { slug, steps } = page
  const versions = JSON.parse(local('chapters/' + slug + '.json'))
  const drafts = slug === 'htmx' ? ['reseau', 'typage'] : []
  assert.deepEqual(Object.keys(versions).sort(), [...styles, ...drafts].sort(), slug)
  for (const [name, copy] of Object.entries(versions)) {
    const keys = ['intro', 'title']
    if (slug !== 'guide') keys.push('section', 'lead', 'detail', 'tips')
    if (drafts.includes(name)) {
      keys.push('file', 'lines', 'steps')
      const ids = new Set(['example', 'troubleshooting'])
      for (const part of copy.steps) {
        validate(slug, part, ['id', 'title', 'lead', 'file', 'lines', 'detail'])
        assert(/^[a-z][a-z0-9-]*$/.test(part.id) && !ids.has(part.id), part.id)
        ids.add(part.id)
      }
      for (const part of [copy, ...copy.steps]) includeSource(part)
    } else if (steps) {
      keys.push('steps')
      assert.deepEqual(copy.steps.map(s => s.id), steps.map(s => s.id), slug)
      for (const part of copy.steps) validate(slug, part, ['id', 'title', 'lead', 'detail'])
    }
    validate(slug, copy, keys)
  }
  variants[slug] = versions
  for (const part of [page, ...steps || []]) includeSource(part)
}

const data = { groups, variants, sources, decisions }
if (process.argv[2] === '--guide') {
  const variant = process.argv[3]
  assert(styles.includes(variant), 'Specify atelier or conception')
  const choices = Object.fromEntries(slugs.map(s => [s, variant]))
  console.log(JSON.stringify(edition(data, choices), null, 2))
} else {
  const path = resolve(process.argv[2] || root + 'build/relecture.html')
  const font = name => readFileSync(resolve(root, 'site/assets/' + name + '.woff2')).toString('base64')
  const files = {
    fonts: ['instrument-serif', 'space-grotesk'].map(name =>
      '/* ' + asset(name + '.OFL.txt') + ' */\n@font-face{font-family:' + name +
      ';src:url(data:font/woff2;base64,' + font(name) + ') format("woff2")}').join('\n'),
    css: local('review.css'),
    data: JSON.stringify(data).replaceAll('<', '\\u003c'),
    script: [asset('guide-syntax.mjs'), local('edition.mjs'), local('review.mjs')].join('\n')
  }
  const html = local('template.html').replace(/<!-- (fonts|css|data|script) -->/g, (_, key) => files[key])
  mkdirSync(dirname(path), {recursive: true})
  writeFileSync(path, html)
  console.log(path, '·', slugs.length, 'pages ·', decisions.length, 'ADR')
}
