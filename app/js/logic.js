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

/** Ton- oder Untertitelspuren eines Titels für die Auswahl: [{ index, label }]. type = 'Audio' | 'Subtitle'. */
export function streamOptions(item, type) {
  return (item?.MediaStreams ?? [])
    .filter((stream) => stream.Type === type)
    .map((stream, n) => ({
      index: stream.Index,
      label: stream.DisplayTitle || [stream.Language, stream.Codec].filter(Boolean).join(' · ') || `Spur ${n + 1}`,
    }));
}

/** Unterstützt das Zielgerät einen Befehl? Nennt das Gerät keine Befehle, wird es angenommen. */
export function supportsCommand(session, command) {
  const supported = session?.Capabilities?.SupportedCommands;
  return !Array.isArray(supported) || supported.length === 0 || supported.includes(command);
}

// ---------- Einschlaf-Timer ----------

/** So lange nach dem Ende einer Folge wird eine von selbst startende nächste Folge noch gestoppt. */
export const SLEEP_NEXT_ITEM_WINDOW = 2 * 60_000;

/** Ein Timer, der so lange überfällig ist (das Handy hat geschlafen), hält nichts mehr an. */
export const SLEEP_GRACE = 5 * 60_000;

/** Kurze Beschriftung eines laufenden Timers: { endsAt } (Zeit) oder { itemId } (bis zum Ende der Folge). */
export function sleepLabel(timer, now = Date.now()) {
  if (timer.itemId) return 'bis Folgenende';
  return `noch ${Math.max(1, Math.ceil((timer.endsAt - now) / 60_000))} Min.`;
}

/**
 * Was ein nur in der App laufender Einschlaf-Timer jetzt tun soll:
 * 'wait' (weiter warten), 'pause' (Zeit ist um), 'ended' (die Folge läuft nicht mehr – kurz abwarten,
 * ob die nächste startet), 'stop' (die nächste Folge hat begonnen) oder 'done' (nichts mehr zu tun).
 */
export function sleepAction(timer, session, now = Date.now()) {
  if (timer.itemId) {
    const playing = session?.NowPlayingItem;
    if (playing?.Id === timer.itemId) return 'wait';
    if (playing) return 'stop';
    return timer.endedAt && now - timer.endedAt > SLEEP_NEXT_ITEM_WINDOW ? 'done' : 'ended';
  }
  if (now < timer.endsAt) return 'wait';
  return now - timer.endsAt > SLEEP_GRACE ? 'done' : 'pause';
}

/** Wandelt die Antwort des Plugins (/JellyfinRemote/SleepTimer) in den Timer der App um. */
export function sleepFromServer(info, now = Date.now()) {
  if (!info?.Mode) return null;
  return info.Mode === 'Item'
    ? { server: true, itemId: info.ItemId }
    : { server: true, endsAt: now + (info.RemainingSeconds ?? 0) * 1000 };
}
