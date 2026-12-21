import { marked } from './marked.mjs';
import DOMPurify from './purify.mjs';

// Back and forward bypass hx-sync. Cancel the outstanding page link first.
window.addEventListener('popstate', () => window.htmx.trigger(document.body, 'htmx:abort'), true);

function renderMarkdown() {
  for (const article of document.querySelectorAll('[data-markdown="true"].whitespace-pre-wrap')) {
    const markdown = marked.parse(article.textContent);
    article.replaceChildren(DOMPurify.sanitize(markdown, {
      RETURN_DOM_FRAGMENT: true,
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['form', 'input', 'button', 'iframe', 'style'],
      FORBID_ATTR: ['style'],
    }));
    article.classList.remove('whitespace-pre-wrap');
  }
}

renderMarkdown();
document.addEventListener('rwf:refresh', renderMarkdown);
document.addEventListener('htmx:load', renderMarkdown);
