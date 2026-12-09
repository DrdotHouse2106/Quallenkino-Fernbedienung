import { APP_VERSION } from './version.js';
import { log as diagnosticsLog } from './diagnostics.js';
import { ApiError } from './logic.js';

export { ApiError, normalizeServerUrl, TICKS_PER_SECOND } from './logic.js';

/**
 * Schlanker Client für die Jellyfin-REST-API.
 * Kapselt Authentifizierung, Fehlerbehandlung und alle benötigten Endpunkte.
 */

const CLIENT_NAME = 'Jellyfin Remote';
const CLIENT_VERSION = APP_VERSION;

/** So lange darf eine Anfrage dauern, bevor sie abgebrochen wird. */
const REQUEST_TIMEOUT = 10_000;

/** Ermittelt einen lesbaren Gerätenamen für das Jellyfin-Dashboard. */
function detectDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  return 'Browser';
}

/** Läuft die App als native iOS-/Android-App (Capacitor)? */
export const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());

function statusMessage(status) {
  switch (status) {
    case 401: return 'Zugriff verweigert – das API-Token ist ungültig.';
    case 403: return 'Keine Berechtigung für diese Aktion.';
    case 404: return 'Nicht gefunden – ist das Gerät noch verbunden?';
    default:  return `Serverfehler (HTTP ${status}).`;
  }
}

function networkMessage(serverUrl) {
  if (location.protocol === 'https:' && serverUrl.startsWith('http:')) {
    return 'Die App läuft über HTTPS, der Server aber über HTTP. Browser blockieren solche Anfragen (Mixed Content).';
  }
  return 'Server nicht erreichbar. URL, Netzwerk und CORS-Einstellungen prüfen.';
}

export class JellyfinApi {
  /**
   * @param {object} options
   * @param {string} options.serverUrl
   * @param {string} [options.token]  Ohne Token sind nur öffentliche Endpunkte und die Anmeldung möglich.
   * @param {string} options.deviceId
   * @param {Function} [options.onUnauthorized]  Wird bei HTTP 401 aufgerufen (Token widerrufen/abgelaufen).
   */
  constructor({ serverUrl, token, deviceId, onUnauthorized }) {
    this.serverUrl = serverUrl;
    this.token = token;
    this.onUnauthorized = onUnauthorized;
    this.authHeader =
      `MediaBrowser Client="${CLIENT_NAME}", Device="${detectDeviceName()}", ` +
      `DeviceId="${deviceId}", Version="${CLIENT_VERSION}"` +
      (token ? `, Token="${token}"` : '');
  }

  /**
   * Zentrale Request-Funktion. Gibt JSON, Text oder null (204) zurück.
   * Antwortet der Server nicht innerhalb von `timeout` ms, wird die Anfrage abgebrochen.
   */
  async request(path, { method = 'GET', query, body, signal, timeout = REQUEST_TIMEOUT } = {}) {
    const url = new URL(this.serverUrl + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
    }

    const headers = { Authorization: this.authHeader, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    // Eigener AbortController: bricht bei Zeitüberschreitung ab und reicht einen Abbruch des Aufrufers weiter.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    const forwardAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener('abort', forwardAbort, { once: true });

    const startedAt = performance.now();
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        cache: 'no-store',
      });

      // Diagnose: Befehle protokollieren (ohne die ständige Abfrage der Sitzungen und das Protokoll selbst).
      if (method !== 'GET' && !path.startsWith('/JellyfinRemote/Diagnostics')) {
        diagnosticsLog(`${method} ${path.replace(/[0-9a-f]{32}/g, '…')}${url.search} → ${response.status} (${Math.round(performance.now() - startedAt)} ms)`);
      }

      if (!response.ok) {
        if (response.status === 401) this.onUnauthorized?.();
        throw new ApiError(statusMessage(response.status), response.status);
      }
      if (response.status === 204) return null;

      const type = response.headers.get('content-type') ?? '';
      // Den Inhalt noch innerhalb des Zeitlimits lesen (await), nicht erst danach.
      return await (type.includes('json') ? response.json() : response.text());
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (timedOut) throw new ApiError('Zeitüberschreitung – der Server antwortet nicht.');
      if (err.name === 'AbortError') throw err;
      throw new ApiError(networkMessage(this.serverUrl));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forwardAbort);
    }
  }

  // ---------- System & Anmeldung ----------

  /** Öffentliche Serverinformationen – funktioniert ohne Anmeldung. */
  getPublicSystemInfo({ signal } = {}) {
    return this.request('/System/Info/Public', { signal });
  }

  /** Serverinformationen – dient als Verbindungstest (benötigt gültiges Token). */
  getSystemInfo() {
    return this.request('/System/Info');
  }

  /** Informationen des Jellyfin-Remote-Plugins (404, wenn es nicht installiert ist). */
  getPluginInfo({ signal } = {}) {
    return this.request('/JellyfinRemote/Info', { signal });
  }

  /** Wie getPluginInfo, aber nur einmal je Verbindung abgefragt und ohne Fehler: null, wenn das Plugin fehlt. */
  pluginInfo() {
    this.pluginInfoPromise ??= this.getPluginInfo().catch(() => null);
    return this.pluginInfoPromise;
  }

  /** Anmeldung mit Benutzername und Passwort. Liefert u. a. AccessToken und User. */
  authenticateByName(username, password) {
    return this.request('/Users/AuthenticateByName', {
      method: 'POST',
      body: { Username: username, Pw: password },
    });
  }

  /**
   * Prüft, ob eine WebSocket-Verbindung zum Server möglich ist. Jellyfin braucht sie,
   * um Geräte fernzusteuern – manche Reverse-Proxys blockieren sie.
   * @returns {Promise<boolean>}
   */
  testWebSocket(deviceId, timeout = 6000) {
    return new Promise((resolve) => {
      let socket;
      const done = (ok) => {
        clearTimeout(timer);
        try {
          socket?.close();
        } catch {
          // ignorieren
        }
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), timeout);
      try {
        socket = new WebSocket(this.socketUrl(deviceId));
        socket.onopen = () => done(true);
        socket.onerror = () => done(false);
        socket.onclose = () => done(false);
      } catch {
        done(false);
      }
    });
  }

  /** Adresse der Live-Verbindung (WebSocket) des Servers. */
  socketUrl(deviceId) {
    const url = new URL(`${this.serverUrl}/socket`);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('ApiKey', this.token);
    url.searchParams.set('deviceId', deviceId);
    return url;
  }

  /**
   * Öffnet die Live-Verbindung und abonniert Sitzungs-Ereignisse: Der Server meldet Änderungen
   * (Wiedergabe, Pause, Position …) dann von sich aus, statt dass alle 2 Sekunden gefragt wird.
   * @param {string} deviceId eigene Geräte-ID
   * @param {{ onSessions: (sessions: object[]) => void, onClose: () => void }} handlers
   * @returns {{ close: () => void }}
   */
  openSessionSocket(deviceId, { onSessions, onClose }) {
    const socket = new WebSocket(this.socketUrl(deviceId));
    let keepAlive = null;
    const send = (type, data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ MessageType: type, Data: data }));
    };
    // „0,1500“: sofort beginnen, danach höchstens alle 1,5 Sekunden eine Meldung.
    socket.onopen = () => send('SessionsStart', '0,1500');
    socket.onmessage = (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.MessageType === 'ForceKeepAlive') {
        // Der Server nennt die Frist in Sekunden und trennt, wenn so lange nichts kommt – also doppelt so oft melden.
        clearInterval(keepAlive);
        keepAlive = setInterval(() => send('KeepAlive'), Math.max(1, Number(message.Data) || 60) * 500);
      } else if (message.MessageType === 'Sessions' && Array.isArray(message.Data)) {
        onSessions(message.Data);
      }
    };
    socket.onclose = () => {
      clearInterval(keepAlive);
      onClose();
    };
    return {
      close() {
        socket.onclose = null;
        clearInterval(keepAlive);
        socket.close();
      },
    };
  }

  // ---------- Quick Connect ----------

  /** Ist Quick Connect auf dem Server aktiviert? */
  async isQuickConnectEnabled() {
    return (await this.request('/QuickConnect/Enabled')) === true;
  }

  /** Startet eine Quick-Connect-Anfrage. Liefert u. a. Code (zum Eingeben) und Secret. */
  initiateQuickConnect() {
    return this.request('/QuickConnect/Initiate', { method: 'POST' });
  }

  /** Status einer Quick-Connect-Anfrage (Authenticated = true, sobald bestätigt). */
  getQuickConnectState(secret, { signal } = {}) {
    return this.request('/QuickConnect/Connect', { query: { secret }, signal });
  }

  /** Anmeldung mit einer bestätigten Quick-Connect-Anfrage. */
  authenticateWithQuickConnect(secret) {
    return this.request('/Users/AuthenticateWithQuickConnect', { method: 'POST', body: { Secret: secret } });
  }

  /** Meldet das aktuelle Token am Server ab (widerruft es). */
  logout() {
    return this.request('/Sessions/Logout', { method: 'POST' });
  }

  // ---------- Sitzungen ----------

  /** Alle aktiven Sitzungen (nur die der letzten 15 Minuten). */
  getSessions({ deviceId } = {}) {
    return this.request('/Sessions', { query: { ActiveWithinSeconds: 900, DeviceId: deviceId } });
  }

  // ---------- Mediathek ----------

  /** Live-Suche nach Filmen, Serien und Episoden. */
  searchItems(term, { userId, signal, limit = 40 } = {}) {
    return this.request('/Items', {
      signal,
      query: {
        SearchTerm: term,
        IncludeItemTypes: 'Movie,Series,Episode',
        Recursive: true,
        Limit: limit,
        Fields: 'PrimaryImageAspectRatio',
        EnableImageTypes: 'Primary',
        ImageTypeLimit: 1,
        userId,
      },
    });
  }

  /** Nächste ungesehene Folge einer Serie (leer, wenn alles gesehen ist). */
  getNextUp(seriesId, userId) {
    return this.request('/Shows/NextUp', { query: { seriesId, userId, limit: 1 } });
  }

  /** Die ersten Folgen einer Serie. */
  getEpisodes(seriesId, userId, limit = 1) {
    return this.request(`/Shows/${encodeURIComponent(seriesId)}/Episodes`, { query: { userId, limit } });
  }

  /**
   * URL des Cover-Bildes. Bei Episoden wird bevorzugt das Serien-Poster genutzt,
   * damit alle Ergebnisse im einheitlichen Hochformat erscheinen.
   */
  imageUrl(item, height = 360) {
    let id = item.Id;
    let tag = item.ImageTags?.Primary;

    if (item.Type === 'Episode' && item.SeriesId && item.SeriesPrimaryImageTag) {
      id = item.SeriesId;
      tag = item.SeriesPrimaryImageTag;
    }
    if (!tag) return null;

    const params = new URLSearchParams({ fillHeight: height, quality: 85, tag });
    return `${this.serverUrl}/Items/${encodeURIComponent(id)}/Images/Primary?${params}`;
  }

  /** Bibliotheken des Benutzers (Filme, Serien, Live-TV, …). */
  getUserViews(userId) {
    return this.request('/UserViews', { query: { userId } });
  }

  /**
   * Apps und Einstellungen eines Fernsehers mit „Quallenkino“. Die TV-App legt sie in den
   * Anzeige-Einstellungen ab (CustomPrefs: apps als JSON, settings als Liste).
   */
  getTvClientDevice(deviceId, userId) {
    return this.request(`/DisplayPreferences/${encodeURIComponent(`tvclient-device-${deviceId}`)}`, {
      query: { client: 'tvclient', userId },
    });
  }

  // ---------- Fernsteuerung ----------

  /** Startet ein Element sofort auf dem Zielgerät (PlayCommand=PlayNow). */
  play(sessionId, itemId) {
    return this.request(`/Sessions/${encodeURIComponent(sessionId)}/Playing`, {
      method: 'POST',
      query: { playCommand: 'PlayNow', itemIds: itemId },
    });
  }

  /** Wiedergabesteuerung: PlayPause, Pause, Unpause, Stop, Seek, … */
  playstate(sessionId, command, query) {
    return this.request(`/Sessions/${encodeURIComponent(sessionId)}/Playing/${encodeURIComponent(command)}`, { method: 'POST', query });
  }

  /** Allgemeiner Befehl ohne Argumente: MoveUp, MoveDown, Select, Back, GoHome, ToggleMute, … */
  sendGeneralCommand(sessionId, command) {
    return this.request(`/Sessions/${encodeURIComponent(sessionId)}/Command/${encodeURIComponent(command)}`, { method: 'POST' });
  }

  /** Allgemeiner Befehl mit Argumenten, z. B. SendString { String: 'Text' }. */
  sendCommand(sessionId, name, args = {}) {
    return this.request(`/Sessions/${encodeURIComponent(sessionId)}/Command`, {
      method: 'POST',
      body: { Name: name, Arguments: args },
    });
  }

  /** Setzt die Lautstärke (0–100) auf dem Zielgerät. */
  setVolume(sessionId, volume) {
    return this.request(`/Sessions/${encodeURIComponent(sessionId)}/Command`, {
      method: 'POST',
      body: { Name: 'SetVolume', Arguments: { Volume: String(Math.round(volume)) } },
    });
  }

  // ---------- Einschlaf-Timer (führt das Plugin ab 1.4.0 am Server) ----------

  /** Laufender Timer des Geräts: { Mode: 'Time'|'Item', RemainingSeconds, ItemId } oder null. */
  getSleepTimer(deviceId) {
    return this.request('/JellyfinRemote/SleepTimer', { query: { deviceId } });
  }

  /** Stellt den Timer: nach `minutes` Minuten pausieren oder (endOfItem) nach der laufenden Folge stoppen. */
  setSleepTimer(deviceId, { minutes = 0, endOfItem = false }) {
    return this.request('/JellyfinRemote/SleepTimer', {
      method: 'POST',
      body: { DeviceId: deviceId, Minutes: minutes, EndOfItem: endOfItem },
    });
  }

  clearSleepTimer(deviceId) {
    return this.request('/JellyfinRemote/SleepTimer', { method: 'DELETE', query: { deviceId } });
  }
}
