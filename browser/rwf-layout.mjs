// History and Auto Refresh can deliver complete documents. Compare the
// rendered layout path, including bound parameters, before updating a subtree.
export function sharedOutlet(current, next, sameKey = (a, b) => a === b) {
  let shared;
  while (true) {
    current = current.querySelector('[data-rwf-outlet]');
    next = next.querySelector('[data-rwf-outlet]');
    if (!current || !next || !sameKey(current.dataset.rwfKey, next.dataset.rwfKey)) return shared;
    shared = {current, next};
  }
}

// Scope ids to their layout so a reused id never moves a draft between projects.
// One layout can render several sibling elements, even without explicit ids.
export function layoutKeys(current, next) {
  const keys = new WeakMap();
  for (const body of [current, next]) {
    const counts = new Map();
    for (const node of body.querySelectorAll('[data-rwf-layout], [id]')) {
      const layout = node.closest('[data-rwf-layout]')?.dataset.rwfLayout;
      const id = node.getAttribute('id');
      if (id) {
        keys.set(node, JSON.stringify([layout, id]));
      } else {
        const position = counts.get(layout) || 0;
        keys.set(node, JSON.stringify([layout, position]));
        counts.set(layout, position + 1);
      }
    }
  }
  return node => keys.get(node);
}

// Keep local disclosure state while still updating the menu contents.
export function updateElement(from, to, inLayout = true) {
  if (inLayout && from instanceof HTMLDetailsElement && !from.closest('[data-rwf-page]')) {
    to.toggleAttribute('open', from.open);
  }
  return !editing(from);
}

function editing(el) {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'hidden') return false;
    if (el.type === 'file') return true;
    return el === document.activeElement || el.value !== el.defaultValue || el.checked !== el.defaultChecked;
  }
  if (el instanceof HTMLTextAreaElement) return el === document.activeElement || el.value !== el.defaultValue;
  if (el instanceof HTMLSelectElement) {
    if (el === document.activeElement) return true;
    const options = Array.from(el.options);
    if (el.multiple) return options.some(o => o.selected !== o.defaultSelected);
    let initial = options.map(o => o.defaultSelected).lastIndexOf(true);
    if (initial < 0 && el.size <= 1) initial = options.findIndex(o => !o.matches(':disabled'));
    return el.selectedIndex !== initial;
  }
  return el.isContentEditable && el.contains(document.activeElement);
}
