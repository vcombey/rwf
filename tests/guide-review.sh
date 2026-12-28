#!/usr/bin/env bash
# Exercise the exact file readers open, including storage, downloads and the site export.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
source tools/chromium.sh
trap 'chrome_stop; rm -r "$tmp"' EXIT
node site/review/build.mjs "$tmp/review.html"
chrome_start
cdp Page.enable
cdp Runtime.enable
cdp Browser.setDownloadBehavior "$(jq -nc --arg downloadPath "$tmp" '{behavior:"allow",$downloadPath}')"
cdp Page.navigate "$(jq -nc --arg url "file://$tmp/review.html" '{$url}')"

ready() {
    for ((i=0;i<80;i++)); do
        evaluate "document.readyState === 'complete' && Boolean(document.querySelector('#text h1'))"
        if jq -e '.result.result.value' "$tmp/response" >/dev/null; then return; fi
        sleep .1
    done
    echo 'Review did not load' >&2
    return 1
}
width() {
    cdp Emulation.setDeviceMetricsOverride "{\"width\":$1,\"height\":844,\"deviceScaleFactor\":1,\"mobile\":false}"
}
width 1366
ready
evaluate "$(cat <<'JS'
(async () => {
    const find = sel => document.querySelector(sel)
    const all = sel => [...document.querySelectorAll(sel)]
    const click = sel => find(sel).click()
    const assert = (ok, message) => { if (!ok) throw Error(message+' '+location.hash) }
    const data = JSON.parse(find('#data').textContent)
    const pages = [{slug:'guide', ...data.groups[0].overview}, ...data.groups.flatMap(g => g.pages)]
    const visit = async slug => {
        if (location.hash === '#'+slug) return
        const changed = new Promise(resolve => addEventListener('hashchange',resolve,{once:true}))
        location.hash = slug
        await changed
    }
    assert(all('nav a').length === pages.length, 'Incomplete navigation')
    assert(find('[data-mode=compare][aria-pressed=true]'), 'Compare should be the default')
    for (const page of pages) {
        await visit(page.slug)
        for (const lang of [0,1]) {
            click('[data-locale="'+lang+'"]')
            const options = data.variants[page.slug]
            const trial = page.slug === 'htmx'
            const ids = trial ? ['reseau','typage'] : ['atelier','conception']
            const headings = all('#text h1')
            const titles = [...ids.map(id => options[id].title[lang]), page.title[lang]]
            assert(headings.length === 3 && headings.every((h,i) => h.textContent === titles[i]), 'Wrong versions')
            const columns = headings.map(h => h.getBoundingClientRect())
            assert(columns.every((box,i) => box.width > 0 && (!i || box.left >= columns[i-1].right)),
                'Expected three columns')
            const buttons = all('#headings button[data-choice]')
            assert(buttons.map(b => b.dataset.choice).join() === [...ids,'original'].join() &&
                buttons.every(b => b.offsetWidth && !b.disabled), 'Missing choice buttons')
            assert(!find('[data-side]'), 'Unexpected column selector')
            assert(all('.example').length === (trial ? 7 : page.slug === 'guide' ? 0 : 1 + (page.steps?.length || 0)), 'Excerpts')
            if (trial) {
                const code = all('article').map(el => el.querySelector('pre').textContent)
                assert(code[0].includes('hx-select="#comment-form"') && code[1].includes('hx-get') &&
                       code[2].includes('method="post"'), 'HTMX sources')
                click('#drafts')
                assert(find('[data-choice=atelier]') && all('.example').length === 1, 'Old drafts')
                click('#drafts')
                for (const id of [...ids,'original']) {
                    click('[data-mode='+id+']')
                    assert(all('h1').length === 1 && all('.example').length === (id==='original'?1:3), 'Single draft')
                    click('[data-choice='+id+']')
                    const exported = JSON.parse(localStorage.getItem('rwf.review.v1'))
                    assert(exported.choices.htmx === id, 'HTMX choice')
                }
                click('[data-mode=compare]')
                click('[data-choice=typage]')
            }
            assert(!find('pre input, pre form, #text script'), 'Markup leaked')
            assert(find('#reader').scrollWidth <= find('#reader').clientWidth, 'Overflow')
        }
        click('[data-mode=original]')
        assert(find('#text h1').textContent === page.title[1], 'Original')
        click('[data-mode=compare]')
    }
    await visit('guide')
    click('[data-choice=atelier]')
    await visit('installation')
    click('[data-choice=original]')
    assert(find('[data-choice=original][aria-pressed=true]') && find('#progress').value === 3,
        'Original should count as a choice')
    await visit('vues-html')
    click('#adr')
    assert(all('#records pre').length === data.decisions.length, 'Missing ADR')
    find('#references').close()
    click('#code')
    assert(!find('.example[open]'), 'Code still shown')
    click('#code')
    assert(find('pre .syntax-keyword'), 'Syntax highlighting')
    click('[data-choice=original]')
    click('#undo')
    assert(find('#progress').value === 3, 'Undo should remove just the current choice')
    click('[data-choice=conception]')
    click('#notes')
    find('#memo').value = 'Test note <i>data</i>'
    find('#memo').dispatchEvent(new Event('input'))
    find('#notepad').close()
    click('#export')
    click('#save')
    click('#guideDownload')
    find('#exports').close()
    return true
})()
JS
)"
for ((i=0;i<100;i++)); do
    if [[ -s $tmp/guide.json && -s $tmp/relecture-rwf.json ]]; then break; fi
    sleep .05
done
jq -e '.choices == {"guide":"atelier","installation":"original","vues-html":"conception","htmx":"typage"} and .notes["vues-html"] == "Test note <i>data</i>"' "$tmp/relecture-rwf.json" >/dev/null
jq -e --slurpfile htmx site/review/chapters/htmx.json '
    .[].pages[] | select(.slug=="htmx") |
    .title == $htmx[0].typage.title and .steps == $htmx[0].typage.steps and .lines == [92,101]
  ' "$tmp/guide.json" >/dev/null
jq -e --slurpfile original site/guide.json --slurpfile home site/review/chapters/guide.json \
  --slurpfile html site/review/chapters/vues-html.json '
    .[0].overview == $home[0].atelier and
    .[0].pages[0].slug == "installation" and .[0].pages == $original[0][0].pages and
    (.[].pages[] | select(.slug=="vues-html") |
     .lead == $html[0].conception.lead and .steps[0].file == "starter/routes/layout.rt" and (.adr | length)>0)
  ' "$tmp/guide.json" >/dev/null
cdp Page.reload
ready
width 320
evaluate "$(cat <<'JS'
(async () => {
    const find = sel => document.querySelector(sel)
    const assert = (ok, message) => { if (!ok) throw Error(message) }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    assert(find('#progress').value === 4 && find('nav a[href="#installation"] .flag.original') &&
        find('nav a[href="#htmx"] .flag.typage'),
        'Lost explicit original choice')
    find('#notes').click()
    assert(find('#memo').value === 'Test note <i>data</i>', 'Lost note')
    find('#notepad').close()
    assert(!find('aside').offsetWidth && document.body.scrollWidth <= innerWidth, 'Mobile layout')
    assert(document.querySelectorAll('#text h1').length === 1, 'Expected one mobile column')
    for (const mode of ['atelier','conception','original']) {
        const tab = find('[data-mode='+mode+']')
        assert(tab.offsetWidth, 'Missing mobile tab')
        tab.click()
        assert(document.querySelectorAll('#text h1').length === 1 && find('[data-choice='+mode+']'),
            'Wrong mobile version')
        const keep = find('[data-choice=original]')
        assert(keep && keep.offsetWidth && keep.getBoundingClientRect().right <= innerWidth,
            'Original choice off screen')
        if (mode === 'atelier') {
            keep.click()
            assert(keep.getAttribute('aria-pressed') === 'true' && find('#progress').value === 4,
                'Cannot switch directly to original')
        }
    }
    find('#openNav').click()
    const search = find('#search')
    search.value = 'depannage'
    search.dispatchEvent(new Event('input'))
    assert(find('nav a').hash === '#depannage', 'Search')
    find('#closeNav').click()
    find('#export').click()
    const upload = find('#upload')
    const send = async content => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([content], 'backup.json', {type:'application/json'}))
        upload.files = transfer.files
        await upload.onchange({target:upload})
    }
    await send('{"choices":{}}')
    assert(find('#fileStatus').textContent && find('#progress').value === 4, 'Invalid import changed choices')
    const saved = JSON.parse(localStorage.getItem('rwf.review.v1'))
    window.confirm = () => true
    await send(JSON.stringify({...saved, choices:{mail:'reseau'}}))
    assert(find('#fileStatus').textContent && find('#progress').value === 4, 'Draft accepted on wrong page')
    await send(JSON.stringify({...saved, choices:{htmx:'atelier'}}))
    assert(find('#progress').value === 1 && !find('#exports').open, 'Restore failed')
    const changed = new Promise(resolve => addEventListener('hashchange',resolve,{once:true}))
    location.hash = 'htmx'
    await changed
    for (const id of ['reseau','typage','original']) {
        find('[data-mode='+id+']').click()
        assert(find('[data-choice='+id+']').offsetWidth && find('#reader').scrollWidth <= find('#reader').clientWidth,
            'Mobile HTMX')
    }
    find('#drafts').click()
    assert(find('[data-choice=atelier][aria-pressed=true]'), 'Older choice missing')
    return true
})()
JS
)"
if [[ -f $tmp/events ]] && grep -q 'Runtime.exceptionThrown' "$tmp/events"; then
    echo 'JavaScript error in review' >&2
    exit 1
fi
chrome_stop
echo 'PASS offline comparison, choices, notes, downloads and restore'
bash site/build.sh "$tmp/mixed" "$tmp/guide.json"
bash site/check.sh "$tmp/mixed"
grep -q '0001-view-component-calls.md' "$tmp/mixed/fr/chapitres/vues-html/index.html"
