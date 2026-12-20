import {layoutKeys, updateElement} from './rwf-layout.mjs';
import morphdom from './morphdom.mjs';

const textInputTypes = new Set(['text', 'search', 'email', 'tel', 'url', 'password']);
const validityAttributes = ['aria-invalid', 'aria-describedby', 'data-rwf-invalid', 'data-rwf-original-invalid'];

// Inspect the browser's successful controls, including external owners and the submitter.
function contractIssue(form, submitter) {
  const rules = JSON.parse(form.dataset.rwfFields);
  const fields = new FormData(form, submitter);
  for (const [name, rule] of Object.entries(rules)) {
    const values = fields.getAll(name);
    if (rule.present && !values.length) return [name, `Missing ${name}.`];
    if (rule.type !== 'array' && values.length > 1) return [name, `Supply one value for ${name}.`];
    if (rule.blankIsAbsent && values[0] === '') continue;
    const spec = rule.type === 'array' ? rule.items : rule;
    for (const value of values) {
      if (typeof value !== 'string') return [name, 'This form accepts text values.'];
      if (spec?.type === 'string') {
        const length = Array.from(value).length;
        if (length > spec.maxLength) return [name, `Use at most ${spec.maxLength} characters.`];
        if (length < spec.minLength) return [name, `Use at least ${spec.minLength} characters.`];
      }
      if (spec?.type === 'boolean' && value !== 'true' && value !== 'false') return [name, 'Choose true or false.'];
      if (['boolean', 'string'].includes(spec?.type) && spec.enum && !spec.enum.some(option => String(option) === value)) return [name, 'Choose a listed value.'];
    }
  }
  if (form.hasAttribute('data-rwf-closed')) {
    for (const name of fields.keys()) {
      if (name !== '_csrf' && !Object.hasOwn(rules, name)) return [name, `Unknown form field ${name}.`];
    }
  }
}

function reportContractIssue(form, [name, message]) {
  const control = Array.from(form.elements).find(field => field.name === name && field.willValidate);
  if (control && !control.validity.customError) {
    control.setCustomValidity(message);
    control.reportValidity();
    control.setCustomValidity('');
  } else {
    const alert = document.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.setAttribute('data-rwf-contract-error', '');
    alert.textContent = message;
    form.append(alert);
  }
}

document.addEventListener('submit', event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-rwf-fields')) return;
  form.querySelector(':scope > [data-rwf-contract-error]')?.remove();
  if (['formaction', 'formmethod', 'formenctype'].some(attr => event.submitter?.hasAttribute(attr))) {
    event.preventDefault();
    event.stopImmediatePropagation();
    reportContractIssue(form, ['', 'This button changes the destination of a contract form.']);
    return;
  }
  if (form.noValidate || event.submitter?.formNoValidate) return;
  const issue = contractIssue(form, event.submitter ?? undefined);
  if (issue) {
    event.preventDefault();
    event.stopImmediatePropagation();
    reportContractIssue(form, issue);
  }
}, true);

function responseMediaType(xhr) {
  return xhr.getResponseHeader('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
}

function clearSubmittedField(form, formData) {
  const name = form.getAttribute('data-rwf-clear-on-204');
  if (!name) return;

  const field = form.elements.namedItem(name);
  const textField = field instanceof HTMLTextAreaElement ||
    (field instanceof HTMLInputElement && textInputTypes.has(field.type));
  if (!textField || field.name !== name) return;

  const submitted = formData.getAll(name);
  if (submitted.length === 1 && field.value === submitted[0]) field.value = '';
}

function showFormError(trigger, xhr) {
  const id = trigger.getAttribute('data-rwf-form-error');
  if (!id) return;
  const template = document.getElementById(id);
  if (!(template instanceof HTMLTemplateElement) || !template.content.firstElementChild) return;

  const alert = template.content.firstElementChild.cloneNode(true);
  if (responseMediaType(xhr) === 'text/plain' && xhr.responseText.trim()) alert.textContent = xhr.responseText;
  alert.setAttribute('data-rwf-form-alert', '');
  trigger.append(alert);
}

function syncValidity(from, to) {
  for (const attr of validityAttributes) {
    if (to.hasAttribute(attr)) from.setAttribute(attr, to.getAttribute(attr));
    else from.removeAttribute(attr);
  }
}

function clearFieldError(form, error) {
  error.closest('ui-field[data-rwf-field]')?.removeAttribute('invalid');
  for (const control of form.querySelectorAll('[data-rwf-invalid]')) {
    if (control.dataset.rwfInvalid !== error.id) continue;
    const help = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== error.id);
    if (help.length) control.setAttribute('aria-describedby', help.join(' '));
    else control.removeAttribute('aria-describedby');
    if (control.dataset.rwfOriginalInvalid) control.setAttribute('aria-invalid', control.dataset.rwfOriginalInvalid);
    else control.removeAttribute('aria-invalid');
    delete control.dataset.rwfInvalid;
    delete control.dataset.rwfOriginalInvalid;
  }
  if (error.matches('ui-field-error')) error.remove();
  else if (error.hasAttribute('data-rwf-field-error')) {
    error.replaceChildren();
    error.hidden = true;
    error.removeAttribute('role');
    error.removeAttribute('id');
    delete error.dataset.rwfErrorFor;
  } else error.remove();
}

function discardStaleErrors(incoming, submitted, current) {
  for (const error of incoming.querySelectorAll('[data-rwf-error-for]')) {
    const previous = submitted.getAll(error.dataset.rwfErrorFor);
    const now = current.getAll(error.dataset.rwfErrorFor);
    if (previous.length !== now.length || !previous.every((value, i) => value === now[i])) clearFieldError(incoming, error);
  }
}

function swapValidationForm(detail) {
  const {requestConfig, xhr} = detail;
  const form = requestConfig.elt;
  if (xhr.status !== 422 || !(form instanceof HTMLFormElement) || !form.isConnected || responseMediaType(xhr) !== 'text/html') return;
  const template = document.createElement('template');
  template.innerHTML = detail.serverResponse;
  const incoming = template.content.firstElementChild;
  if (!(incoming instanceof HTMLFormElement) || !incoming.hasAttribute('data-rwf-invalid-form') ||
      incoming.getAttribute('action') !== form.getAttribute('action')) return;

  requestConfig.rwfValidationHandled = true;
  detail.shouldSwap = false;
  incoming.querySelectorAll('script').forEach(script => script.remove());
  discardStaleErrors(incoming, requestConfig.formData, new FormData(form));
  morphdom(form, incoming, {
    onBeforeElUpdated(from, to) {
      // Keep the live controls and their selection, including secrets the server never echoes.
      if (!from.matches('input:not([type="hidden"]), textarea, select')) return true;
      syncValidity(from, to);
      return false;
    },
  });
  window.htmx.process(form);
}

// Let HTMX handle history, titles, focus and events. Only change the body swap.
function installLayouts() {
  const root = document.documentElement;
  if (!root.hasAttribute('data-rwf-root') || !window.htmx) return;
  root.setAttribute('hx-ext', [root.getAttribute('hx-ext') || root.dataset.hxExt, 'rwf-layout'].filter(Boolean).join(','));
  window.htmx.defineExtension('rwf-layout', {
    handleSwap(style, target, fragment) {
      if (style !== 'rwf-layout' || target !== document.body) return false;
      const body = document.createElement('body');
      body.append(fragment);
      // Page markers own a subscription bound to the outgoing URL.
      for (const node of target.querySelectorAll('[data-rwf-page], meta[name="rwf-auto-refresh"]')) node.remove();
      morphdom(target, body, {
        childrenOnly: true,
        getNodeKey: layoutKeys(target, body),
        onBeforeElUpdated: updateElement,
      });
      return [target];
    },
  });
}
if (window.htmx) installLayouts();
else document.addEventListener('DOMContentLoaded', installLayouts, {once: true});

const layoutHead = 'link[rel="stylesheet"], meta[name="description"], meta[name="theme-color"]';
const csrfMeta = 'meta[name="rwf-csrf"]';
// The root identifies the scripts loaded by the browser. A POST-only response
// can update the body, but cannot load a new document without replaying the
// mutation. Use HX-Location to switch roots immediately via a GET.
const rootAttributes = ['lang', 'dir', 'hx-boost'];
const bodyAttributes = ['class', 'hx-history'];

function copyAttributes(current, incoming, attributes) {
  for (const name of attributes) {
    if (incoming.hasAttribute(name)) current.setAttribute(name, incoming.getAttribute(name));
    else current.removeAttribute(name);
  }
}

// HTMX swaps the contents of body. Carry the destination layout and its passive
// head assets across that boundary without executing scripts from responses.
function parsePage(html) {
  if (!/^\s*(?:<!doctype html[^>]*>\s*)?<html[\s>]/i.test(html)) return;
  return new DOMParser().parseFromString(html, 'text/html');
}

function applyPageLayout(page, fromHistory = false) {
  if (!page) return;
  copyAttributes(document.documentElement, page.documentElement, rootAttributes);
  copyAttributes(document.body, page.body, bodyAttributes);
  const selector = fromHistory ? layoutHead : layoutHead + ', ' + csrfMeta;
  const previous = new Set(document.head.querySelectorAll(selector));
  for (const el of page.head.querySelectorAll(selector)) {
    const next = document.createElement(el.localName);
    const attributes = el.localName === 'link' ? ['rel', 'href', 'media', 'integrity', 'crossorigin', 'referrerpolicy'] : ['name', 'content'];
    for (const key of attributes) {
      if (el.hasAttribute(key)) next.setAttribute(key, el.getAttribute(key));
    }
    const match = Array.from(previous).find(node => node.isEqualNode(next));
    if (match) previous.delete(match);
    else document.head.append(next);
  }
  for (const el of previous) el.remove();
}

// HTMX caches body contents and title. Keep the public layout alongside them.
// Session tokens stay in the live document and never enter this snapshot.
document.addEventListener('htmx:historyItemCreated', ({detail}) => {
  const snapshot = document.implementation.createHTMLDocument('');
  copyAttributes(snapshot.documentElement, document.documentElement, [...rootAttributes, 'data-rwf-root']);
  copyAttributes(snapshot.body, document.body, bodyAttributes);
  snapshot.head.replaceChildren(...Array.from(document.head.querySelectorAll(layoutHead), el => el.cloneNode()));
  detail.item.rwfLayout = snapshot.documentElement.outerHTML;
});

function restoreLayout({detail}) {
  if (detail.historyElt !== document.body) return;
  const page = parsePage(detail.item ? detail.item.rwfLayout : detail.response);
  if (!page) return;
  if (page.documentElement.dataset.rwfRoot !== document.documentElement.dataset.rwfRoot) {
    detail.swapSpec.swapStyle = 'none';
    location.replace(detail.xhr?.responseURL || location.href);
    return;
  }
  if (page.documentElement.hasAttribute('data-rwf-root')) detail.swapSpec.swapStyle = 'rwf-layout';
  applyPageLayout(page, Boolean(detail.item));
}
document.addEventListener('htmx:historyCacheHit', restoreLayout);
document.addEventListener('htmx:historyCacheMissLoad', restoreLayout);

// A preview only owns its target until another request or a final submit takes over.
const previews = new WeakMap();

function previewIsCurrent({requestConfig, target, xhr, shouldSwap}) {
  const {form, names, targets} = requestConfig.rwfPreview;
  if (!form.isConnected || previews.get(form) !== targets || targets.get(target) !== xhr) return false;
  const current = new FormData(form);
  const submitted = requestConfig.formData;
  const fields = names ?? new Set([...submitted.keys(), ...current.keys()]);
  for (const name of fields) {
    const previous = submitted.getAll(name);
    const now = current.getAll(name);
    if (previous.length !== now.length || previous.some((value, i) => value !== now[i])) return false;
  }
  if (!shouldSwap || xhr.status !== 200) return true;
  for (const error of form.querySelectorAll('[data-rwf-error-for]')) {
    if (fields.has(error.dataset.rwfErrorFor)) clearFieldError(form, error);
  }
  return true;
}

document.addEventListener('htmx:beforeSwap', ({ detail }) => {
  if (detail.requestConfig?.rwfPreview && !previewIsCurrent(detail)) {
    detail.shouldSwap = false;
    return;
  }
  swapValidationForm(detail);
  const { boosted, requestConfig, target, xhr } = detail;
  if (target !== document.body) return;
  if (boosted && requestConfig.verb === 'get' && detail.isError) {
    const mediaType = responseMediaType(xhr);
    if (mediaType === 'text/plain') {
      const message = document.createElement('pre');
      message.textContent = xhr.responseText;
      detail.serverResponse = message.outerHTML;
    }
    if (mediaType === 'text/html' || mediaType === 'text/plain') detail.shouldSwap = true;
  }

  if (!detail.shouldSwap) return;
  const swap = requestConfig.elt.closest('[hx-swap], [data-hx-swap]');
  const style = detail.swapOverride || swap?.getAttribute('hx-swap') || swap?.dataset.hxSwap;
  if (style && !/^innerHTML(?:\s|$)/.test(style)) return;
  const page = parsePage(detail.serverResponse);
  if (!page) return;
  requestConfig.rwfPage = page;
  if (requestConfig.verb !== 'get' || (!boosted && requestConfig.elt !== document.body)) return;
  if (page.documentElement.dataset.rwfRoot !== document.documentElement.dataset.rwfRoot) {
    // HX-Location follows a mutation with a GET. Never repeat the original form.
    detail.shouldSwap = false;
    const url = new URL(xhr.responseURL);
    if (detail.pathInfo.anchor) url.hash = detail.pathInfo.anchor;
    location.assign(url);
  } else if (page.documentElement.hasAttribute('data-rwf-root')) {
    detail.swapOverride = style ? style.replace(/^innerHTML/, 'rwf-layout') : 'rwf-layout';
  }
});

// hx-select can replace just the message, leaving the original input in place.
document.addEventListener('htmx:afterSwap', ({ detail: { requestConfig } }) => {
  const preview = requestConfig?.rwfPreview;
  if (!preview) return;
  const {form, names} = preview;
  for (const error of form.querySelectorAll('[data-rwf-error-for]')) {
    const name = error.dataset.rwfErrorFor;
    if (!error.id || (names && !names.has(name))) continue;
    for (const control of form.elements) {
      if (control.name !== name || control.type === 'hidden' || control.dataset.rwfInvalid === error.id) continue;
      const ids = new Set((control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
      ids.add(error.id);
      control.dataset.rwfOriginalInvalid = control.getAttribute('aria-invalid') || '';
      control.dataset.rwfInvalid = error.id;
      control.setAttribute('aria-invalid', 'true');
      control.setAttribute('aria-describedby', [...ids].join(' '));
    }
    error.closest('ui-field[data-rwf-field]')?.setAttribute('invalid', '');
  }
});

// HTMX saves the outgoing page to history before swapping. Apply the new
// layout afterwards so its history policy never affects the outgoing page.
document.addEventListener('htmx:afterSwap', ({detail}) => {
  if (detail.target === document.body) applyPageLayout(detail.requestConfig?.rwfPage);
}, true);

function mountSwagger() {
  const root = document.querySelector('body > #swagger-ui[data-submit-methods]');
  if (root) import('./swagger-ui/swagger-ui-init.js').then(module => module.mountSwagger(root));
}
mountSwagger();
document.addEventListener('htmx:afterSwap', mountSwagger);
document.addEventListener('htmx:historyRestore', mountSwagger);

document.addEventListener('htmx:configRequest', ({ detail }) => {
  // HX-Location and live page refreshes issue a GET from body via htmx.ajax.
  if (detail.verb === 'get' && detail.elt === document.body && detail.target === document.body) {
    detail.headers['HX-Boosted'] = 'true';
  }
  if (!['post', 'put', 'patch', 'delete'].includes(detail.verb.toLowerCase())) return;
  let url;
  try {
    url = new URL(detail.path, document.baseURI);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin) return;

  const token = document.querySelector('meta[name="rwf-csrf"]')?.content;
  if (token) detail.headers['X-CSRF-Token'] = token;
});

document.addEventListener('htmx:beforeRequest', ({ detail: { elt, requestConfig, target, xhr } }) => {
  const selection = requestConfig.headers['RWF-Validate'];
  const form = elt.form || elt.closest('form');
  if (selection && form) {
    const targets = previews.get(form) ?? new WeakMap();
    targets.set(target, xhr);
    previews.set(form, targets);
    const names = selection === '*' ? null : new Set(selection.split(',').map(name => name.trim()));
    requestConfig.rwfPreview = {form, names, targets};
    return;
  }
  if (elt instanceof HTMLFormElement) previews.delete(elt);
  if (elt.matches('form[data-rwf-invalid-form]')) {
    for (const error of elt.querySelectorAll('[data-rwf-error-for]')) clearFieldError(elt, error);
    elt.removeAttribute('data-rwf-invalid-form');
  }
  if (elt.matches('[data-rwf-form-error]')) {
    elt.querySelector(':scope > [data-rwf-form-alert]')?.remove();
  }
});

document.addEventListener('htmx:afterRequest', ({ detail: { requestConfig, xhr } }) => {
  const trigger = requestConfig.elt;
  if (!trigger.isConnected) return;
  if (xhr.status === 204 && trigger instanceof HTMLFormElement) clearSubmittedField(trigger, requestConfig.formData);
  else if (!requestConfig.rwfValidationHandled && (xhr.status === 0 || xhr.status >= 400)) showFormError(trigger, xhr);
});
