#!/usr/bin/env bash
# Exercise the actual static export over HTTP, including GitHub Pages prefixes.
set -euo pipefail
base=${1:?Pass a site URL including its project prefix}
base=${base%/}
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-site-XXXXXXXX")
source "$(dirname "$0")/../tools/chromium.sh"
trap 'chrome_stop; rm -r "$tmp"' EXIT
chrome_start
cdp Page.enable
cdp Runtime.enable
cdp Network.enable
cdp Emulation.setEmulatedMedia '{"features":[{"name":"prefers-reduced-motion","value":"reduce"}]}'

wait_for() {
    local until=$((SECONDS+20))
    while (( SECONDS < until )); do
        evaluate "Boolean($1)"
        if jq -e '.result.result.value==true' "$tmp/response" >/dev/null; then return; fi
        sleep .1
    done
    evaluate '[location.href,document.body?.innerText.slice(0,180)]'
    jq '.result.result.value' "$tmp/response" >&2
    echo "Timed out waiting for $1" >&2
    return 1
}

visit() {
    local url=$base$1
    cdp Page.navigate "$(jq -nc --arg url "$url" '{$url}')"
    wait_for "location.href === '$url' && document.readyState === 'complete'"
}
width() {
    cdp Emulation.setDeviceMetricsOverride "{\"width\":$1,\"height\":844,\"deviceScaleFactor\":1,\"mobile\":false}"
}

check_prompt() {
    width "$1"
    visit "$2"
    wait_for "document.querySelector('[aria-controls=agent-dialog]')?.offsetWidth"
    evaluate "$(cat <<'JS'
(async () => {
    const assert = (ok, why) => { if (!ok) throw Error(why) }
    const open = document.querySelector('[aria-controls=agent-dialog]')
    const dialog = document.getElementById('agent-dialog')
    const copy = dialog.querySelector('#copy-prompt')
    const prompt = dialog.querySelector('textarea')
    const status = dialog.querySelector('[role=status]')
    open.click()
    assert(dialog.open && dialog.scrollWidth <= dialog.clientWidth, 'Dialog layout')
    const guide = new URL('agent.md', document.querySelector('#code-link').href.replace(/(fr\/)?code\/$/, ''))
    assert(prompt.value.includes(guide.href) && !prompt.value.includes('@guide'), 'Agent URL')
    const response = await fetch(guide)
    assert(response.ok && (await response.text()).includes('rwf new --out'), 'Unusable guide')
    let copied
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        async writeText(text) { copied = text }
    }})
    copy.click()
    await Promise.resolve()
    assert(copied === prompt.value && status.textContent, 'Copy failed')
    dialog.querySelector('.agent-close').click()
    assert(!dialog.open, 'Close failed')
    open.click()
    assert(!status.textContent, 'Stale confirmation')
    navigator.clipboard.writeText = async () => { throw Error('Denied') }
    copy.click()
    await Promise.resolve()
    assert(document.activeElement === prompt && prompt.selectionStart === 0 &&
        prompt.selectionEnd === prompt.value.length && status.textContent, 'Manual copy failed')
    dialog.close()
    delete navigator.clipboard
    return copied
})()
JS
)"
    jq -r '.result.result.value' "$tmp/response"
}

check_prompt 320 /fr/
wait_for "document.querySelector('.site-language[hreflang=en]')?.textContent.trim() === 'English' && document.querySelector('.site-header').scrollWidth <= innerWidth"
evaluate "document.querySelector('.site-language').click()"
wait_for "location.href === '$base/' && document.documentElement?.lang === 'en' && document.querySelector('#hero-title')"
check_prompt 1280 /
evaluate "location.hash = 'journal'"
wait_for "document.querySelector('.site-language[hreflang=fr]')?.hash === '#journal'"
evaluate "document.querySelector('.site-language').click()"
wait_for "location.href === '$base/fr/#journal' && document.documentElement?.lang === 'fr'"
width 1280
visit /
wait_for "document.querySelector('#code-link') && window.htmx"
wait_for "document.querySelector('.offline-example[data-example=articles] .syntax-keyword')"
width 375
evaluate "$(cat <<'JS'
(() => {
    const demo = document.querySelector('.offline-demo')
    for (const [tab, route, slice] of [
        ['comments', 'Comment', 'related_comments'],
        ['favorites', 'Unfavorite', 'related_favorites'],
        ['articles', 'CreateArticle', 'viewer_articles']
    ]) {
        demo.querySelector('input[value=' + tab + ']').click()
        const shown = [...demo.querySelectorAll('pre')].filter(pre => getComputedStyle(pre).visibility === 'visible')
        if (shown.length !== 1 || shown[0].scrollWidth > shown[0].clientWidth
            || !shown[0].textContent.includes('OfflineRoute::' + route + ',')
            || !shown[0].textContent.includes('sync_slice!(eager ' + slice + '(')) {
            throw Error('Wrong offline example for ' + tab)
        }
    }
})()
JS
)"
width 1280
evaluate "document.querySelector('#code-link').click()"
wait_for "document.querySelector('.source-tree [aria-current]')"
evaluate "$(cat <<'JS'
(async () => {
    const assert = (ok, why) => { if (!ok) throw Error(why) }
    const find = selector => document.querySelector(selector)
    const text = () => find('.selected .source-text')?.textContent || ''
    const token = name => Array.from(document.querySelectorAll('.source-text a')).find(a => a.textContent === name)
    const next = action => new Promise((resolve,reject) => {
        const timeout = setTimeout(() => reject(Error('Navigation from ' + location.hash)), 4000)
        addEventListener('hashchange', () => { clearTimeout(timeout); resolve() }, {once:true})
        action()
    })
    const files = await (await fetch(new URL('source.json', find('script[type=module]').src))).json()
    const {sourceIndex} = await import(new URL('source-index.mjs', find('script[type=module]').src))
    const index = sourceIndex(files)
    const policy = sourceIndex({
        'openapi.yaml': '',
        'specs/policy.rt': 'pub fn draft(size: u32) -> u16 { 200 }',
        'model/draft.rt': 'fn body() { policy::draft(1) }',
    })
    assert(policy.get('specs/policy.rt').defs.get('draft').uses[0]?.path === 'model/draft.rt', 'Missing policy library call')
    assert(files['static/app.css'] && files['openapi.yaml'], 'Missing application files')
    assert(!Object.keys(files).some(path => /^(src|host|compiler|starter|native|examples)\//.test(path)), 'Non-Journal source')
    assert(token('sql')?.href.startsWith('https://github.com/vcombey/rwf/blob/'), 'Framework source should open on GitHub')
    let links = 0
    for (const [path, file] of index) {
        assert(find('[data-path="' + path + '"]'), 'Missing file ' + path)
        if (file.defs.has('action') && path.startsWith('routes/')) {
            assert(file.defs.get('action').uses.length, 'Missing operation ' + path)
        }
        if (path.endsWith('.rt')) file.lines.forEach((line, i) => {
            const name = line.match(/^\s*(?:pub )?(?:async )?fn (\w+)/)?.[1]
            if (!name) return
            const def = file.tokens[i].find(t => t.name === name && t.symbol)
            if (name === 'validate' || (name.endsWith('_message') && name !== 'preview_message')) {
                const use = def?.symbol.uses.find(u => u.path === 'openapi.yaml')
                assert(use, 'Missing OpenAPI reference for ' + path + ':' + name)
            } else if (['layout','loading','error','not_found','login_url','preview_message','tools','routes'].includes(name)) {
                assert(def?.href?.match(/github\.com\/vcombey\/rwf\/blob\/[a-f0-9]+\/.+#L\d+$/), 'Missing RWF caller for ' + path)
            }
        })
        file.tokens.forEach((row, i) => {
            let end = 0
            for (const t of row) {
                assert(t.start >= end && file.lines[i].slice(t.start,t.start+t.name.length) === t.name, path + ':' + (i+1))
                end = t.start + t.name.length
                if (!t.target) continue
                links++
                const target = index.get(t.target.path)
                assert(target, 'Broken link from ' + path)
                if (!t.target.line) continue
                assert(target.tokens[t.target.line-1].some(part => part.symbol === t.target), 'Wrong definition in ' + target.path)
                assert(t.target.uses.some(use => use.path === path && use.line === i+1), 'No reverse reference ' + path)
            }
        })
    }
    assert(find('[aria-current]').getClientRects().length, 'Active file hidden')
    assert(find('pre .syntax-keyword') && find('pre .syntax-tag'), 'Missing highlighting')
    assert(!Array.from(document.querySelectorAll('pre .syntax-type')).some(el => el.textContent === 'Popular'), 'HTML text tokenized as Rust type')
    assert(token('articles')?.hash.includes('migrations/000_journal_schema.sql:'), 'Missing table')
    await next(() => token('url').click())
    assert(text().trim() === '/:', 'Wrong path for URL macro')
    assert(find('.selected button.syntax-attribute')?.textContent === '/', 'YAML path lost attribute class')
    assert(!find('pre code .source-row:first-child .syntax-number'), 'Semver split as YAML number')
    const pageRef = token('Page')
    assert(pageRef?.classList.contains('syntax-string') && pageRef.previousElementSibling?.classList.contains('syntax-string'), 'Broken YAML $ref string highlighting')
    await next(() => history.back())
    assert(token('sql') && token('html') && token('url'), 'Missing macro links')
    await next(() => token('Feed').click())
    assert(text().includes('fn feed('), 'Wrong component')
    const callers = find('.selected button.source-callers')
    callers.click()
    const menu = find('.source-references:popover-open')
    assert(menu?.querySelectorAll('a').length > 1, 'Missing callers')
    await next(() => menu.querySelector('a').click())
    assert(/feed\(|<Feed\b/.test(text()) && !menu.matches(':popover-open'), 'Wrong reference')
    await next(() => history.back())
    assert(text().includes('fn feed('), 'Broken browser history')
    await next(() => { location.hash = 'model/draft.rt' })
    assert(token('comment'), 'Missing comment validator reference')
    await next(() => token('comment').click())
    assert(text().includes('input.fields(draft::comment)'), 'Wrong comment validator reference')
    await next(() => token('comment').click())
    assert(text().includes('fn comment('), 'Wrong comment validator definition')
    for (const name of ['title', 'description', 'body']) {
        const button = Array.from(document.querySelectorAll('.source-callers')).find(b => b.textContent === name)
        assert(button, 'Missing validator references for ' + name)
        button.click()
        const paths = Array.from(menu.querySelectorAll('a'), a => decodeURI(a.hash.slice(1).split(':')[0]))
        assert(paths.sort().join() === 'routes/articles/post.rt,routes/editor/[slug]/post.rt', 'Wrong routes for ' + name)
        await next(() => menu.querySelector('a').click())
        assert(text().includes('draft::' + name), 'Wrong reference for ' + name)
        await next(() => token(name).click())
        assert(text().includes('fn ' + name + '('), 'Wrong definition for ' + name)
    }
    await next(() => { location.hash = 'routes/articles/post.rt' })
    await next(() => token('validate').click())
    assert(text().includes('requestBodies/ArticleForm'), 'Wrong form for validate')
    await next(() => find('.selected a.syntax-attribute').click())
    assert(text().includes('fn validate('), 'Wrong validator')
    await next(() => token('journal_slug').click())
    assert(text().includes('journal_slug(title text, article_id uuid)'), 'Wrong SQL overload')
    assert(index.get('migrations/000_journal_schema.sql').defs.get('journal_slug').uses.length === 0, 'Unused overload linked')
    assert(index.get('migrations/000_journal_schema.sql').defs.get('journal_tags').uses.length === 3, 'Missing SQL use')
    assert(index.get('migrations/001_offline.sql').defs.get('journal_version').uses.length === 3, 'Missing version use')
    await next(() => { location.hash = 'routes/editor/get.rt' })
    await next(() => token('body_message').click())
    assert(text().includes('schemas/ArticleFormBody'), 'Confused article and comment fields')
    await next(() => { location.hash = 'static/journal.mjs' })
    find('button.source-callers').click()
    assert(menu.querySelectorAll('a').length === 3, 'Missing Markdown call or event listeners')
    await next(() => menu.querySelector('a').click())
    assert(text().trim() === 'renderMarkdown();', 'Wrong Markdown call')
    const input = find('input')
    input.value = 'src/bindings.rt'
    input.dispatchEvent(new Event('input'))
    assert(!find('.source-results a'), 'Framework result in Journal search')
    input.value = 'routes/register/post.rt'
    input.dispatchEvent(new Event('input'))
    await next(() => input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'})))
    await next(() => token('Registration').click())
    assert(text().trim() === 'Registration:', 'Wrong schema')
    const login = 'routes/login/get.rt'
    const email = files[login].split('\n').findIndex(line => line.includes('form.email'))
    assert(email >= 0, 'Missing login field')
    await next(() => { location.hash = 'examples/journal/' + login + ':' + (email + 1) })
    assert(text().includes('form.email'), 'Journal alias')
    assert(token('msg_email_label')?.hash.includes('messages.mf2.json:'), 'Missing translation')
    await next(() => token('msg_email_label').click())
    assert(find('.selected .syntax-attribute')?.textContent === '"' && find('.selected .syntax-string')?.textContent === '"Email"', 'Broken JSON key/value highlighting')
    await next(() => history.back())
    await next(() => token('AccountField').click())
    assert(text().includes('fn account_field'), 'Missing account field component')
    assert(!find('pre form, pre input'), 'Rendered source as markup')
    return {files:index.size, links}
})()
JS
)"
jq '.result.result.value' "$tmp/response"
cdp Page.reload
wait_for "document.querySelector('.selected')?.textContent.includes('fn account_field')"
width 320
wait_for "document.querySelector('.site-language')?.hash === location.hash && document.querySelector('header').scrollWidth <= innerWidth"
evaluate "document.querySelector('.site-language').click()"
wait_for "document.documentElement?.lang === 'fr' && document.querySelector('.selected')?.textContent.includes('fn account_field')"
evaluate "document.querySelector('.site-language').click()"
wait_for "document.documentElement?.lang === 'en' && document.querySelector('.selected')?.textContent.includes('fn account_field')"
evaluate "document.querySelector('.source-toggle').click()"
wait_for "document.querySelector('aside').offsetWidth"
evaluate "document.querySelector('[data-path=\"routes/articles/post.rt\"]').click()"
wait_for "document.querySelector('pre .syntax-parameter') && !document.querySelector('aside').offsetWidth && document.querySelector('pre').scrollWidth <= innerWidth+1"

wait_for "document.querySelector('.source-home img')?.naturalWidth && !document.querySelector('.source-home').textContent.trim()"
evaluate "document.querySelector('.source-home').click()"
wait_for "location.href === '$base/' && document.querySelector('#hero-title')"

visit /fr/chapitres/journal/
wait_for "document.querySelector('#write') && document.body.scrollWidth <= innerWidth"
visit /fr/guide/
wait_for "document.querySelector('.library details:not([open])')"
for viewport in 960 1280; do
    width "$viewport"
    wait_for "document.querySelector('.library details[open]') && window.htmx"
    evaluate "$(cat <<'JS'
(() => {
    const library = document.querySelector('.library')
    const top = () => library.getBoundingClientRect().top
    const initial = top()
    library.scrollTop = 100
    if (library.scrollTop !== 100 || scrollY !== 0) throw Error('Cannot scroll chapters independently')
    for (const y of [500, document.documentElement.scrollHeight, 0]) {
        scrollTo(0, y)
        if (y && !scrollY) throw Error('Guide did not scroll')
        if (top() !== initial || library.scrollTop !== 100) throw Error('Reading moved the chapter list at ' + scrollY)
    }
    library.scrollTop = 0
})()
JS
)"
done
evaluate "document.querySelector('.library a[href$=\"/journal/\"]').click()"
wait_for "document.querySelector('#write') && document.querySelector('.site-language').pathname.endsWith('/chapitres/journal/')"
evaluate "document.querySelector('#write a').click()"
wait_for "document.querySelector('[aria-current]')?.dataset.path==='routes/articles/post.rt'"
wait_for "document.querySelector('.source-home img')?.naturalWidth && !document.querySelector('.source-home').textContent.trim()"
evaluate "document.querySelector('.source-home').click()"
wait_for "location.href === '$base/fr/' && document.querySelector('#hero-title')"
if grep -q 'Runtime.exceptionThrown' "$tmp/events"; then
    jq -r 'select(.method=="Runtime.exceptionThrown") | .params.exceptionDetails.exception.description' "$tmp/events" >&2
    exit 1
fi
echo 'Site navigation passed.'
