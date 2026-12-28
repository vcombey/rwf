import { highlightExamples } from './guide-syntax.mjs';
import { mountLanding } from './landing.mjs';

function closestDemoRegion() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  if (/^(America|US|Canada|Mexico|Brazil|Chile)\/|^(Pacific\/Honolulu|Atlantic\/Bermuda)$/.test(tz)) return 'us';
  if (/^(Europe|Africa|Asia|Australia|Indian)\//.test(tz)) return 'eu';
  return new Date().getTimezoneOffset() > 120 ? 'us' : 'eu';
}

function mountDemoLinks(root, signal) {
  const region = closestDemoRegion();
  const locale = document.documentElement.lang === 'fr' ? 'fr' : 'en';
  for (const link of root.querySelectorAll('a[data-journal-demo]')) {
    const target = region === 'us' ? link.dataset.journalDemoUs : link.dataset.journalDemoEu;
    if (target) link.href = target;
    link.dataset.journalDemoRegion = region;
    link.addEventListener('click', () => {
      window.posthog?.capture('journal_demo_opened', { locale, region });
    }, {signal});
  }
}

// Only the length and result count are sent, never the text a visitor typed.
let searchSubmitted = false;
let lastSearch = '';
function trackSearch(term, resultsCount) {
  if (!term || term === lastSearch) return;
  lastSearch = term;
  window.posthog?.capture('guide_searched', {
    query_length: term.length,
    results_count: resultsCount,
    surface: document.querySelector('.site-header') ? 'landing' : 'guide',
  });
}
document.addEventListener('submit', event => {
  if (event.target.querySelector('input[name="q"]')) searchSubmitted = true;
}, true);

function initializeStaticSearch(root, signal) {
  const query = new URLSearchParams(location.search).get('q') ?? '';

  for (const region of root.querySelectorAll('[data-static-search]')) {
    const entries = Array.from(region.querySelectorAll('[data-search-text]'), element => ({
      element,
      text: element.dataset.searchText.toLowerCase(),
    }));
    const empty = region.querySelector('[data-search-empty]');
    const count = region.querySelector('[data-search-count]');
    const input = region.querySelector('input[name="q"]');
    const search = input ?? document.querySelector('.mast input[name="q"]');

    function filter(value) {
      const term = value.trim().toLowerCase();
      let matches = 0;
      for (const { element, text } of entries) {
        element.hidden = !text.includes(term);
        if (!element.hidden) matches++;
      }
      empty.hidden = matches !== 0;
      if (count) count.textContent = matches + (document.documentElement.lang === 'fr' ? ' chapitre' : ' chapter') + (matches === 1 ? '' : 's');
      return matches;
    }

    if (search) search.value = query;
    const initialMatches = filter(query);
    if (searchSubmitted) {
      searchSubmitted = false;
      trackSearch(query.trim().toLowerCase(), initialMatches);
    }
    let typingTimer;
    signal.addEventListener('abort', () => clearTimeout(typingTimer), {once: true});
    search?.addEventListener('input', event => {
      const matches = filter(search.value);
      clearTimeout(typingTimer);
      const term = search.value.trim().toLowerCase();
      if (event.isTrusted) typingTimer = setTimeout(() => trackSearch(term, matches), 1000);
    }, {signal});
  }
}

function mountGuide(signal, language) {
  // The search form can wrap onto a second line on narrow screens.
  const mast = document.querySelector('.mast');
  if (mast) {
    const syncMastHeight = () => document.documentElement.style.setProperty('--mast-height', mast.offsetHeight + 'px');
    syncMastHeight();
    const observer = new ResizeObserver(syncMastHeight);
    observer.observe(mast);
    signal.addEventListener('abort', () => observer.disconnect(), {once: true});
  }

  const menu = document.querySelector('.library details');
  const narrow = matchMedia('(max-width: 48rem)');
  function sizeMenu() {
    if (menu) menu.open = !narrow.matches;
  }
  sizeMenu();
  narrow.addEventListener('change', sizeMenu, {signal});

  const guidePage = document.querySelector('#guide-page');
  const chapterLinks = document.querySelectorAll('.library a[href]');
  const search = mast?.querySelector('input[name="q"]');
  // Resolve the site root from the asset URL to keep the static export's base path.
  const guideRoot = new URL('../', import.meta.url);
  const french = document.documentElement.lang === 'fr';

  function updateChapterSelection() {
    const path = location.pathname.replace(/\/$/, '');
    for (const link of chapterLinks) {
      const active = link.pathname.replace(/\/$/, '') === path;
      link.setAttribute('aria-current', active ? 'page' : 'false');
    }
  }

  let searchController;
  signal.addEventListener('abort', () => searchController?.abort(), {once: true});
  function updateGuidePage() {
    if (!guidePage) return;
    highlightExamples(guidePage);
    updateChapterSelection();
    if (language) {
      const localeRoot = new URL(french ? 'fr/' : '', guideRoot);
      const alternateRoot = new URL(french ? '' : 'fr/', guideRoot);
      const path = location.pathname.slice(localeRoot.pathname.length);
      language.href = new URL(path + location.search + location.hash, alternateRoot).href;
    }
    if (search && search.value === search.defaultValue) {
      search.defaultValue = new URLSearchParams(location.search).get('q') ?? '';
      search.value = search.defaultValue;
    }
    searchController?.abort();
    searchController = new AbortController();
    initializeStaticSearch(guidePage, searchController.signal);
    mountDemoLinks(guidePage, searchController.signal);
  }

  updateGuidePage();
  document.addEventListener('htmx:afterSwap', event => {
    if (event.target === guidePage && event.detail.xhr) updateGuidePage();
  }, {signal});
}

let current;
function mountPage() {
  current?.abort();
  current = new AbortController();
  const language = document.querySelector('.site-language');
  if (language) {
    const preserveSection = () => { language.hash = location.hash; };
    preserveSection();
    window.addEventListener('hashchange', preserveSection, {signal: current.signal});
    // Boosted links capture their initial href. Use the page and anchor now displayed.
    language.addEventListener('htmx:configRequest', ({detail}) => {
      detail.path = language.pathname + language.search + language.hash;
    }, {signal: current.signal});
  }
  if (document.querySelector('.site-header')) {
    initializeStaticSearch(document, current.signal);
    mountDemoLinks(document, current.signal);
    mountLanding(current.signal);
  } else {
    mountGuide(current.signal, language);
  }
}

mountPage();
document.addEventListener('htmx:afterSwap', ({detail}) => {
  if (detail.target === document.body) mountPage();
});
document.addEventListener('htmx:historyRestore', mountPage);
