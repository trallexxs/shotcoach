/**
 * Inline SVG icons (stroke-based, they inherit `currentColor`).
 * Kept as strings so the app needs no image requests or icon library.
 */

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

/** One icon per direction the AI can return. */
export const DIRECTION_ICONS = {
  up: svg('<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>'),
  down: svg('<path d="M12 5v14"/><path d="M5 12l7 7 7-7"/>'),
  left: svg('<path d="M19 12H5"/><path d="M12 5l-7 7 7 7"/>'),
  right: svg('<path d="M5 12h14"/><path d="M12 5l7 7-7 7"/>'),
  // "closer" → subject gets bigger; "back" → subject gets smaller.
  closer: svg('<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>'),
  back: svg('<path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M3 21l7-7"/>'),
  tilt_up: svg('<path d="M10 9l5-5 5 5"/><path d="M4 20h7a4 4 0 0 0 4-4V4"/>'),
  tilt_down: svg('<path d="M10 15l5 5 5-5"/><path d="M4 4h7a4 4 0 0 1 4 4v12"/>'),
  hold: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 10"/>'),
  looking: svg('<circle cx="12" cy="12" r="3"/><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/>'),
};

export const UI_ICONS = {
  pause: svg('<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>'),
  play: svg('<path d="M7 5l12 7-12 7z"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
  volume: svg('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>'),
  muted: svg('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M22 9l-6 6"/><path d="M16 9l6 6"/>'),
  flip: svg(
    '<path d="M20 7h-3l-2-3H9L7 7H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1z"/><path d="M9.5 15.5a3.2 3.2 0 0 0 5.4-1"/><path d="M14.5 11.5a3.2 3.2 0 0 0-5.4 1"/><path d="M15 12.5l-.1-1.9-1.9.3"/><path d="M9 14.5l.1 1.9 1.9-.3"/>',
  ),
  grid: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/><path d="M3 9h18"/><path d="M3 15h18"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>'),
  camera: svg('<path d="M20 7h-3l-2-3H9L7 7H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1z"/><circle cx="12" cy="13" r="3.5"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  alert: svg('<path d="M12 3l10 18H2z"/><path d="M12 10v5"/><path d="M12 18v.01"/>'),
  close: svg('<path d="M6 6l12 12"/><path d="M18 6L6 18"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  // Stack of clips with a play triangle
  library: svg('<rect x="3" y="7" width="14" height="14" rx="2.5"/><path d="M7 3.5h11a2.5 2.5 0 0 1 2.5 2.5v11"/><path d="M8.5 11v6l4.8-3z"/>'),
  // Frame with a record dot = auto-record
  auto: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="3" fill="currentColor"/>'),
  flashOn: svg('<path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z" fill="currentColor"/>'),
  flashOff: svg('<path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z"/><path d="M3 3l18 18"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
  // Speech bubble with a spark = coach tips
  settings: svg('<path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/>'),
  tips: svg('<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M12 8.2l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z"/>'),
  download: svg('<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>'),
  share: svg('<path d="M12 15V3"/><path d="M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>'),
};

/** Fills every element that has data-icon="name" with that icon. */
export function renderIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    const name = el.dataset.icon;
    el.innerHTML = UI_ICONS[name] || DIRECTION_ICONS[name] || "";
  });
}
