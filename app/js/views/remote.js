/**
 * Fernbedienung: Steuerkreuz, Wiedergabetasten, Lautstärke und
 * eine laufend aktualisierte „Läuft gerade“-Anzeige.
 */

import { ApiError, TICKS_PER_SECOND } from '../api.js';
import { $, h, formatTicks, itemSubtitle, throttle, toast, showError } from '../ui.js';
import { retryDelay, sleepAction, sleepFromServer, sleepLabel, streamOptions, supportsCommand } from '../logic.js';

const POLL_INTERVAL = 2000;

export function initRemoteView(app) {
  const view = $('#view-remote');
  const slider = $('#volume');
  const volumeValue = $('#volume-value');

  const np = {
    art: $('#np-art'),
    title: $('#np-title'),
    sub: $('#np-sub'),
    progress: $('#np-progress'),
    pos: $('#np-pos'),
    dur: $('#np-dur'),
  };

  const connection = $('#connection-lost');
  const connectionText = $('#connection-lost-text');

  let active = false; // Ansicht sichtbar → laufend aktualisieren
  let pollTimer = null;
  let pending = null; // laufende Abfrage – es läuft nie mehr als eine gleichzeitig
  let failures = 0; // Fehlschläge in Folge
  let volumeLockedUntil = 0; // verhindert, dass das Polling den Regler beim Ziehen zurücksetzt

  /** Führt eine Aktion für das Zielgerät aus und zeigt Fehler an. */
  const run = (action) => app.withTarget(action).catch(showError);

  // ---------- Tasten (ein Listener für alle Buttons) ----------

  view.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const { cmd, play, seek } = button.dataset;

    if (cmd) {
      run((id) => app.api.sendGeneralCommand(id, cmd));
    } else if (play) {
      if (play === 'PlayPause') setPaused(!$('#ico-pause').hidden);
      run((id) => app.api.playstate(id, play)).then(() => setTimeout(() => active && refresh(), 500));
    } else if (seek) {
      run(() => seekBy(Number(seek)));
    }
  });

  /** Zeitpunkt der letzten Aktualisierung von app.session (für die Positionsschätzung). */
  let sessionUpdatedAt = 0;

  /**
   * Springt relativ zur aktuellen Position vor bzw. zurück. Die Position stammt aus der laufenden
   * Aktualisierung (höchstens 2 s alt, um die vergangene Zeit ergänzt) – so genügt eine einzige Anfrage.
   */
  async function seekBy(seconds) {
    let session = app.session;
    if (!session?.PlayState || Date.now() - sessionUpdatedAt > 5000) {
      session = await app.resolveSession();
      sessionUpdatedAt = Date.now();
    }
    const item = session?.NowPlayingItem;
    if (!item) throw new ApiError('Auf dem Gerät läuft gerade nichts.');

    const elapsed = session.PlayState?.IsPaused ? 0 : (Date.now() - sessionUpdatedAt) * 10_000;
    const position = (session.PlayState?.PositionTicks ?? 0) + elapsed;
    const duration = item.RunTimeTicks ?? Infinity;
    const target = Math.min(Math.max(0, position + seconds * TICKS_PER_SECOND), duration - TICKS_PER_SECOND);

    const ticks = Math.round(Math.max(0, target));
    await app.api.playstate(session.Id, 'Seek', { seekPositionTicks: ticks });
    // Sofort anzeigen und als Ausgangspunkt für weitere Sprünge merken.
    app.session = { ...session, PlayState: { ...session.PlayState, PositionTicks: ticks } };
    sessionUpdatedAt = Date.now();
    render(app.session);
  }

  // ---------- Lautstärke ----------

  const sendVolume = throttle((value) => run((id) => app.api.setVolume(id, value)), 200);

  function paintSlider() {
    slider.style.setProperty('--val', `${slider.value}%`);
    volumeValue.textContent = slider.value;
  }

  slider.addEventListener('input', () => {
    volumeLockedUntil = Date.now() + 2500;
    paintSlider();
    sendVolume(slider.valueAsNumber);
  });

  // ---------- Tonspur und Untertitel ----------

  const audioSelect = $('#select-audio');
  const subtitleSelect = $('#select-subtitle');
  let streamsKey = null; // erkennt, ob sich die Spuren geändert haben
  let streamsLockedUntil = 0; // verhindert, dass eine ältere Meldung des Geräts die neue Wahl zurücksetzt

  function fillSelect(select, options) {
    select.replaceChildren(...options.map(({ index, label }) => h('option', { value: String(index), text: label })));
    select.disabled = options.length < 2; // nichts zu wählen
    select.closest('.key').classList.toggle('is-disabled', select.disabled);
  }

  function renderStreams(session) {
    const item = session?.NowPlayingItem;
    const state = session?.PlayState ?? {};
    const audio = supportsCommand(session, 'SetAudioStreamIndex') ? streamOptions(item, 'Audio') : [];
    const subtitles = supportsCommand(session, 'SetSubtitleStreamIndex') ? streamOptions(item, 'Subtitle') : [];

    const key = JSON.stringify([item?.Id, audio, subtitles]);
    if (key !== streamsKey) {
      streamsKey = key;
      fillSelect(audioSelect, audio);
      fillSelect(subtitleSelect, subtitles.length ? [{ index: -1, label: 'Aus' }, ...subtitles] : []);
    }
    if (Date.now() < streamsLockedUntil) return;
    // Die Wahl des Geräts anzeigen – außer die Auswahl ist gerade geöffnet.
    if (document.activeElement !== audioSelect) audioSelect.value = String(state.AudioStreamIndex ?? audio[0]?.index ?? '');
    if (document.activeElement !== subtitleSelect) subtitleSelect.value = String(state.SubtitleStreamIndex ?? -1);
  }

  for (const [select, command] of [[audioSelect, 'SetAudioStreamIndex'], [subtitleSelect, 'SetSubtitleStreamIndex']]) {
    select.addEventListener('change', () => {
      streamsLockedUntil = Date.now() + 4000;
      select.blur();
      run((id) => app.api.sendCommand(id, command, { Index: select.value }));
    });
  }

  // ---------- Einschlaf-Timer ----------

  const sleepSelect = $('#select-sleep');
  const sleepText = $('#sleep-label');
  const sleepHint = $('#sleep-hint');

  /**
   * Laufender Timer: { endsAt } (nach Zeit pausieren) oder { itemId } (nach der Folge stoppen).
   * server = true: Das Plugin führt ihn am Server. Sonst läuft er nur in dieser App –
   * und greift nicht, wenn das Handy schläft oder die Fernbedienung geschlossen wird.
   */
  let sleep = null;

  const targetDeviceId = () => app.session?.DeviceId ?? app.config.targetDeviceId;

  function paintSleep() {
    sleepText.textContent = sleep ? sleepLabel(sleep) : 'Einschlaf-Timer';
    sleepText.closest('.key').classList.toggle('is-on', Boolean(sleep));
    if (document.activeElement !== sleepSelect) sleepSelect.value = sleep ? 'on' : 'off';
    sleepHint.hidden = !sleep;
    if (!sleep) return;
    sleepHint.textContent = sleep.server
      ? 'Der Einschlaf-Timer läuft am Server – auch wenn das Handy schläft oder die Fernbedienung geschlossen ist.'
      : 'Der Einschlaf-Timer läuft nur in dieser App: Schläft das Handy oder wird die Fernbedienung geschlossen, ' +
        'greift er nicht. Mit dem Jellyfin-Plugin ab Version 1.4.0 läuft er am Server.';
  }

  /** Führt das Plugin den Timer am Server? (ab Plugin 1.4.0) */
  const sleepOnServer = async () => Boolean(targetDeviceId() && (await app.api.pluginInfo())?.SleepTimer);

  /** Holt einen am Server laufenden Timer – z. B. nachdem die Fernbedienung neu geöffnet wurde. */
  async function loadSleep() {
    if (sleep && !sleep.server) {
      // Ein Timer in der App gilt für das Gerät, für das er gestellt wurde.
      if (sleep.deviceId !== targetDeviceId()) sleep = null;
    } else if (app.api && (await sleepOnServer())) {
      const info = await app.api.getSleepTimer(targetDeviceId()).catch(() => undefined);
      if (info !== undefined) sleep = sleepFromServer(info);
    }
    paintSleep();
  }

  /** Stellt den Timer: 'off', Minuten oder 'item' (bis zum Ende der Folge). */
  async function setSleep(choice) {
    const deviceId = targetDeviceId();
    const item = app.session?.NowPlayingItem;
    if (choice === 'item' && !item) throw new ApiError('Auf dem Gerät läuft gerade nichts.');

    if (await sleepOnServer()) {
      if (choice === 'off') {
        await app.api.clearSleepTimer(deviceId);
        sleep = null;
      } else {
        const request = choice === 'item' ? { endOfItem: true } : { minutes: Number(choice) };
        sleep = sleepFromServer(await app.api.setSleepTimer(deviceId, request));
      }
    } else if (choice === 'off') {
      sleep = null;
    } else {
      sleep = choice === 'item' ? { deviceId, itemId: item.Id } : { deviceId, endsAt: Date.now() + Number(choice) * 60_000 };
      if (active) poll();
    }
  }

  sleepSelect.addEventListener('change', () => {
    const choice = sleepSelect.value;
    sleepSelect.blur();
    if (!app.session) {
      paintSleep();
      run(() => {}); // weist auf das fehlende Zielgerät hin
      return;
    }
    setSleep(choice)
      .then(() => {
        if (choice === 'off') toast('Einschlaf-Timer aus.');
        else toast(choice === 'item' ? 'Einschlaf-Timer: Stopp nach dieser Folge.' : `Einschlaf-Timer: Pause in ${choice} Min.`);
      })
      .catch(showError)
      .finally(paintSleep);
  });

  /** Läuft ein Timer nur in der App, muss sie den Stand des Geräts weiter abfragen – auch in einer anderen Ansicht. */
  const sleepNeedsPolling = () => Boolean(sleep && !sleep.server);

  // Jede Sekunde: Restzeit anzeigen und einen Timer in der App auslösen.
  setInterval(() => {
    if (!sleep) return;
    if (sleep.server) {
      // Den Rest erledigt der Server; hier nur die Anzeige.
      if (sleep.endsAt && Date.now() >= sleep.endsAt) {
        sleep = null;
        setTimeout(() => active && refresh(), 1500);
      }
    } else {
      const action = sleepAction(sleep, app.session);
      if (action === 'ended') {
        sleep.endedAt ??= Date.now();
      } else if (action !== 'wait') {
        sleep = null;
        if (action !== 'done') {
          run((id) => app.api.playstate(id, action === 'pause' ? 'Pause' : 'Stop')).then(
            (ok) => ok && toast('Einschlaf-Timer: Wiedergabe angehalten.'),
          );
        }
      }
    }
    paintSleep();
  }, 1000);

  // ---------- Anzeige ----------

  function setPaused(paused) {
    $('#ico-play').hidden = !paused;
    $('#ico-pause').hidden = paused;
  }

  function render(session) {
    const item = session?.NowPlayingItem;
    const state = session?.PlayState ?? {};

    if (item) {
      np.title.textContent = item.Name;
      np.sub.textContent = itemSubtitle(item) || session.DeviceName;
      const url = app.api.imageUrl(item, 168);
      np.art.style.backgroundImage = url ? `url("${url}")` : '';

      const position = state.PositionTicks ?? 0;
      const duration = item.RunTimeTicks ?? 0;
      np.progress.style.width = duration ? `${Math.min(100, (position / duration) * 100)}%` : '0%';
      np.pos.textContent = formatTicks(position);
      np.dur.textContent = formatTicks(duration);
    } else {
      np.title.textContent = session ? 'Keine Wiedergabe' : 'Gerät nicht erreichbar';
      np.sub.textContent = session
        ? `${session.DeviceName} ist bereit – wähle etwas über die Suche.`
        : 'Ist Jellyfin auf dem Gerät geöffnet?';
      np.art.style.backgroundImage = '';
      np.progress.style.width = '0%';
      np.pos.textContent = np.dur.textContent = '0:00';
    }

    renderStreams(session);
    setPaused(!item || Boolean(state.IsPaused));
    $('#ico-vol').hidden = Boolean(state.IsMuted);
    $('#ico-muted').hidden = !state.IsMuted;

    if (state.VolumeLevel != null && Date.now() > volumeLockedUntil) {
      slider.value = state.VolumeLevel;
      paintSlider();
    }
  }

  /** Zeigt bzw. verbirgt den Hinweis „Keine Verbindung“. */
  function showConnection(err) {
    connection.hidden = !err;
    if (err) {
      connectionText.textContent = err.message;
      app.markOnline(false);
    }
  }

  /** Fragt den Stand des Zielgeräts ab. Läuft schon eine Abfrage, wird auf sie gewartet statt eine zweite zu starten. */
  function refresh() {
    pending ??= (async () => {
      try {
        render(await app.resolveSession());
        sessionUpdatedAt = Date.now();
        failures = 0;
        showConnection(null);
      } catch (err) {
        if (err.status === 401 || !app.api) return; // Anmeldung abgelaufen – die App wechselt zur Anmeldung
        failures += 1;
        showConnection(err);
      } finally {
        pending = null;
      }
    })();
    return pending;
  }

  /**
   * Aktualisiert laufend: Die nächste Abfrage startet erst, wenn die vorige beendet ist.
   * Nach Fehlschlägen wird in wachsenden Abständen neu versucht (2, 4, 8, höchstens 15 Sekunden).
   * Im Hintergrund (Seite nicht sichtbar) ruht die Abfrage.
   */
  async function poll() {
    clearTimeout(pollTimer);
    pollTimer = null;
    const wanted = () => (active || sleepNeedsPolling()) && app.api;
    if (!wanted()) return;
    if (app.session && document.visibilityState === 'visible') await refresh();
    if (wanted() && !pollTimer) pollTimer = setTimeout(poll, failures ? retryDelay(failures) : POLL_INTERVAL);
  }

  function startPolling() {
    active = true;
    failures = 0;
    poll();
    loadSleep();
  }

  function stopPolling() {
    active = false;
    showConnection(null);
    if (!sleepNeedsPolling()) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    poll();
    if (active) loadSleep();
  });

  $('#btn-retry').addEventListener('click', poll);

  paintSlider();
  paintSleep();

  return { onShow: startPolling, onHide: stopPolling };
}
