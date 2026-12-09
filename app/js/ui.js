/**
 * Kleine, wiederverwendbare UI-Hilfsfunktionen.
 */

export { formatTicks, itemSubtitle } from './logic.js';

export const $ = (selector, root = document) => root.querySelector(selector);

/**
 * Erzeugt ein DOM-Element. Texte werden immer über textContent gesetzt,
 * damit Daten vom Server niemals als HTML interpretiert werden.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'html') el.innerHTML = value; // nur für statische Icons verwenden
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

/** Verzögert Aufrufe, bis für `wait` ms keine neuen Aufrufe mehr kamen. */
export function debounce(fn, wait = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/** Lässt höchstens einen Aufruf pro `wait` ms durch – der letzte Aufruf geht nie verloren. */
export function throttle(fn, wait = 150) {
  let last = 0;
  let timer;
  return (...args) => {
    const remaining = wait - (Date.now() - last);
    clearTimeout(timer);
    if (remaining <= 0) {
      last = Date.now();
      fn(...args);
    } else {
      timer = setTimeout(() => {
        last = Date.now();
        fn(...args);
      }, remaining);
    }
  };
}

/**
 * Gehaltene Taste wiederholen: Nach kurzer Pause löst `action(button)` so lange erneut aus, bis
 * losgelassen wird. Der Klick beim Loslassen zählt dann nicht noch einmal.
 */
export function holdRepeat(root, selector, action, { delay = 450, interval = 200 } = {}) {
  let timer = null;
  let repeated = false;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
  };

  root.addEventListener('pointerdown', (event) => {
    stop();
    repeated = false;
    const button = event.target.closest(selector);
    if (!button || event.button > 0) return;
    const again = () => {
      repeated = true;
      action(button);
      timer = setTimeout(again, interval);
    };
    timer = setTimeout(again, delay);
  });
  root.addEventListener('pointerout', (event) => {
    const button = event.target.closest(selector);
    if (button && !button.contains(event.relatedTarget)) stop();
  });
  for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, stop);

  // Langes Drücken öffnet auf Touch-Geräten sonst das Kontextmenü.
  root.addEventListener('contextmenu', (event) => {
    if (event.target.closest(selector)) event.preventDefault();
  });
  root.addEventListener(
    'click',
    (event) => {
      if (!repeated || !event.target.closest(selector)) return;
      repeated = false;
      event.stopImmediatePropagation();
    },
    true,
  );
}

// ---------- Toast-Benachrichtigungen ----------

let toastTimer;

export function toast(message, type = 'info') {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('is-error', type === 'error');
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), type === 'error' ? 4000 : 2200);
}

/** Zeigt einen Fehler als Toast an (Abbrüche durch AbortController werden ignoriert). */
export function showError(err) {
  if (err?.name === 'AbortError') return;
  console.error(err);
  toast(err?.message || 'Unbekannter Fehler', 'error');
}

/** Setzt einen Button während einer asynchronen Aktion in den Ladezustand. */
export async function withLoading(button, task) {
  button.classList.add('is-loading');
  button.disabled = true;
  try {
    return await task();
  } finally {
    button.classList.remove('is-loading');
    button.disabled = false;
  }
}
