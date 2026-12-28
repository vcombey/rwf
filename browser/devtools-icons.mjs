// Fixed geometry only. Runtime labels and user data always use textContent.
const symbols={
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon:'<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>',
  orbit:'<circle cx="12" cy="12" r="7.6"/><ellipse cx="12" cy="12" rx="13" ry="2.9" transform="rotate(-31 12 12)"/>',
  timeline:'<path d="M2 12h5l3-9 4 18 3-9h5"/>',
  events:'<path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/>',
  database:'<ellipse cx="12" cy="5.5" rx="8" ry="3.5"/><path d="M4 5.5v13c0 4.7 16 4.7 16 0v-13M4 12c0 4.7 16 4.7 16 0"/>',
  network:'<path d="M2 8a16 16 0 0 1 20 0M5.5 12a11 11 0 0 1 13 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19.5" r=".7"/>',
  expand:'<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
  shrink:'<path d="M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3"/>',
  close:'<path d="M5 5l14 14m0-14L5 19"/>',
  clear:'<path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7"/>',
  save:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  sync:'<path d="M20 5v5h-5m5 0a8.3 8.3 0 0 0-14-4M4 19v-5h5m-5 0a8.3 8.3 0 0 0 14 4"/>',
  outbox:'<path d="M2 14l4-10h12l4 10v6H2zm0 0h6l2 3h4l2-3h6"/>',
  issues:'<path d="M10.4 4.5q1.6-3 3.2 0L22 19q1 2-1.6 2H3.6Q1 21 2 19zM12 10v4m0 3v.2"/>',
  check:'<path d="m5 12 4.5 4.5L19 7"/>',
  table:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/>',
  browser:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6 6.5h.3"/>',
  local:'<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  server:'<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.3M7 16.5h.3"/>',
  slow:'<path d="M3 18a10 10 0 1 1 18 0H3Zm9-4 5-5"/>',
  offline:'<path d="M2 8a16 16 0 0 1 3-2m4-1a16 16 0 0 1 13 3M5.5 12A11 11 0 0 1 9 10m5 0a11 11 0 0 1 4.5 2M9 16a5 5 0 0 1 6 0M12 20h.2M3 3l18 18"/>',
  play:'<path d="m6 4 13 8-13 8z"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="3"/>',
  arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>',
};
export function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+symbols[name]+'</svg>';
}
