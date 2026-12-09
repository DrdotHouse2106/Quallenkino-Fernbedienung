/**
 * Reine Logik ohne Oberfläche und ohne Netz. Dadurch lässt sie sich mit „node --test“ prüfen
 * (siehe tests/).
 */

/** Jellyfin rechnet Zeiten in "Ticks" (100 ns). */
export const TICKS_PER_SECOND = 10_000_000;

/** Fehler einer Anfrage. status 0 = keine Antwort vom Server (Netz weg, Zeitüberschreitung). */
export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * Bereinigt eine eingegebene Server-URL:
 * ergänzt fehlendes Protokoll und entfernt abschließende Schrägstriche.
 */
export function normalizeServerUrl(input) {
  let url = String(input ?? '').trim();
  if (!url) throw new ApiError('Bitte eine Server-URL eingeben.');
  // Ohne Angabe HTTPS annehmen – Zugangsdaten sollen nie versehentlich unverschlüsselt übertragen werden.
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new ApiError('Die Server-URL ist ungültig.');
  }
  return (parsed.origin + parsed.pathname).replace(/\/+$/, '');
}

/** Formatiert Jellyfin-Ticks als m:ss bzw. h:mm:ss. */
export function formatTicks(ticks = 0) {
  const total = Math.max(0, Math.floor(ticks / TICKS_PER_SECOND));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Untertitel für ein Medienelement, z. B. "Serie · S01E03" oder "2019 · Film". */
export function itemSubtitle(item) {
  if (item.Type === 'Episode') {
    const pad = (n) => String(n ?? 0).padStart(2, '0');
    const code = item.ParentIndexNumber != null ? `S${pad(item.ParentIndexNumber)}E${pad(item.IndexNumber)}` : '';
    return [item.SeriesName, code].filter(Boolean).join(' · ');
  }
  return [item.ProductionYear, item.Type === 'Series' ? 'Serie' : 'Film'].filter(Boolean).join(' · ');
}

/**
 * Sucht die Sitzung des Zielgeräts in einer Sitzungsliste. Jellyfin vergibt bei jeder
 * Neuverbindung eine neue Sitzungs-ID – daher zuerst über die Geräte-ID suchen.
 */
export function findTargetSession(sessions, deviceId, sessionId) {
  return (
    sessions.find((s) => s.DeviceId && s.DeviceId === deviceId) ??
    sessions.find((s) => sessionId && s.Id === sessionId) ??
    null
  );
}

/** Wartezeit bis zum nächsten Versuch nach `failures` Fehlschlägen in Folge: 2, 4, 8, höchstens 15 Sekunden. */
export function retryDelay(failures, base = 2000, max = 15_000) {
  return Math.min(max, base * 2 ** Math.max(0, failures - 1));
}

/**
 * Schätzt die aktuelle Wiedergabeposition: zuletzt gemeldete Position plus die seither
 * vergangene Zeit (nicht bei Pause), höchstens bis zum Ende.
 */
export function estimatePosition(ticks, at, { paused = false, duration = 0, now = Date.now() } = {}) {
  const position = paused ? ticks : ticks + Math.max(0, now - at) * (TICKS_PER_SECOND / 1000);
  return duration ? Math.min(position, duration) : position;
}

/** Zielposition für einen Sprung um `seconds` – begrenzt auf Anfang bis eine Sekunde vor dem Ende. */
export function seekTarget(position, seconds, duration = Infinity) {
  const target = Math.min(position + seconds * TICKS_PER_SECOND, (duration || Infinity) - TICKS_PER_SECOND);
  return Math.round(Math.max(0, target));
}
