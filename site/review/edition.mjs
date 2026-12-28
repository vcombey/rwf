// The first drafts inherit their excerpts. Standalone drafts carry their own.
export function edition({ groups, variants, decisions }, choices) {
  function revise(page) {
    const version = choices[page.slug]
    if (!version || version === 'original') return page
    const copy = variants[page.slug][version]
    // Keep familiar topic names in navigation even when the chapter title is a question.
    const result = { ...page, ...copy, label: page.label || page.title }
    if (page.steps && !copy.file) result.steps = page.steps.map((part, i) => ({ ...part, ...copy.steps[i] }))
    const refs = decisions.filter(d => d.pages.includes(page.slug))
    if (refs.length) result.adr = refs.map(d => ({ path: d.file, title: d.title }))
    return result
  }

  return groups.map(group => {
    const result = { ...group, pages: group.pages.map(revise) }
    if (group.overview && choices.guide && choices.guide !== 'original') {
      result.overview = variants.guide[choices.guide]
    }
    return result
  })
}
