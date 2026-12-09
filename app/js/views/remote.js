/**
 * Fernbedienung: Steuerkreuz, Wiedergabetasten, Lautstärke und
 * eine laufend aktualisierte „Läuft gerade“-Anzeige.
 */

import { ApiError } from '../api.js';
import { $, h, formatTicks, holdRepeat, itemSubtitle, throttle, toast, showError } from '../ui.js';
import {
  estimatePosition,
  findTargetSession,
  retryDelay,
  seekTarget,
  sleepAction,
  sleepFromServer,
  sleepLabel,
  streamOptions,
  supportsCommand,
} from '../logic.js';

const POLL_INTERVAL = 2000;
const LIVE_POLL_INTERVAL = 15_000; // solange der Server Änderungen selbst meldet
const SOCKET_RETRY = 30_000;

export function initRemoteView(app) {
  const view = $('#view-remote');
  const slider = $('#volume');
  const volumeValue = $('#volume-value');
  const seekSlider = $('#np-seek');
  const playButton = $('#btn-playpause');
  const muteButton = $('#btn-mute');

  const np = {
    art: $('#np-art'),
    title: $('#np-title'),
    sub: $('#np-sub'),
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

  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');

  function press(button) {
    const { cmd, play, seek } = button.dataset;
    if (cmd) {
      run((id) => app.api.sendGeneralCommand(id, cmd));
    } else if (play) {
      if (play === 'PlayPause') setPaused(!paused);
      run((id) => app.api.playstate(id, play)).then(() => setTimeout(() => active && refresh(), 500));
    } else if (seek) {
      seekBy(Number(seek));
    }
  }

  view.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    press(button);
    // Mit der Maus geklickte Tasten behalten den Fokus nicht – sonst würde die Leertaste sie erneut auslösen.
    if (event.detail && finePointer.matches) button.blur();
  });

  // Gehaltene Tasten wiederholen: Steuerkreuz und Spulen.
  holdRepeat(view, 'button[data-cmd^="Move"], button[data-seek]', press);

  // ---------- Position und Spulen ----------

  /** Zuletzt gemeldete Position und wann sie galt – dazwischen wird die Anzeige hochgerechnet. */
  let position = { ticks: 0, at: 0 };
  let lastReport = '';
  let positionLockedUntil = 0; // kurz nach einem Sprung meldet das Gerät oft noch die alte Position
  let paused = true;
  let seeking = false; // der Fortschrittsbalken wird gerade gezogen

  const duration = () => app.session?.NowPlayingItem?.RunTimeTicks ?? 0;
  const currentTicks = () => estimatePosition(position.ticks, position.at, { paused, duration: duration() });

  function paintSeek(ticks) {
    const total = duration();
    np.pos.textContent = formatTicks(ticks);
    seekSlider.style.setProperty('--val', `${total ? Math.min(100, (ticks / total) * 100) : 0}%`);
    seekSlider.setAttribute('aria-valuetext', `${formatTicks(ticks)} von ${formatTicks(total)}`);
  }

  function paintProgress() {
    const total = duration();
    np.dur.textContent = formatTicks(total);
    seekSlider.disabled = !total || app.session?.PlayState?.CanSeek === false;
    if (seeking) return; // beim Ziehen bestimmt der Finger die Anzeige
    const ticks = total ? currentTicks() : 0;
    seekSlider.value = total ? Math.round((ticks / total) * 1000) : 0;
    paintSeek(ticks);
  }

  /** Springt an eine Stelle und zeigt sie sofort an. */
  function seekTo(ticks) {
    position = { ticks, at: Date.now() };
    positionLockedUntil = Date.now() + 2500;
    paintProgress();
    return run((id) => app.api.playstate(id, 'Seek', { seekPositionTicks: ticks }));
  }

  /** Springt von der aktuellen (hochgerechneten) Position aus vor bzw. zurück. */
  async function seekBy(seconds) {
    if (app.session && !app.session.PlayState) await refresh();
    if (app.session && !app.session.NowPlayingItem) return showError(new ApiError('Auf dem Gerät läuft gerade nichts.'));
    return seekTo(seekTarget(currentTicks(), seconds, duration()));
  }

  // Fortschrittsbalken ziehen: beim Ziehen nur anzeigen, beim Loslassen springen.
  const sliderTicks = () => seekTarget((seekSlider.value / 1000) * duration(), 0, duration());
  const seekToSlider = throttle(() => seekTo(sliderTicks()), 300);

  seekSlider.addEventListener('input', () => {
    seeking = true;
    paintSeek(sliderTicks());
  });
  seekSlider.addEventListener('change', () => {
    seeking = false;
    seekToSlider();
  });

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

  // Jede Sekunde: Position weiterzählen, Restzeit anzeigen und einen Timer in der App auslösen.
  setInterval(() => {
    if (active && !paused && document.visibilityState === 'visible') paintProgress();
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

  function setPaused(value) {
    if (value !== paused) position = { ticks: currentTicks(), at: Date.now() }; // ab hier neu hochrechnen
    paused = value;
    // toggleAttribute statt .hidden: SVG-Elemente kennen die Eigenschaft „hidden“ nicht.
    $('#ico-play').toggleAttribute('hidden', !paused);
    $('#ico-pause').toggleAttribute('hidden', paused);
    playButton.setAttribute('aria-label', paused ? 'Wiedergabe' : 'Pause');
  }

  function render(session) {
    const item = session?.NowPlayingItem;
    const state = session?.PlayState ?? {};

    if (item) {
      np.title.textContent = item.Name;
      np.sub.textContent = itemSubtitle(item) || session.DeviceName;
      const url = app.api.imageUrl(item, 168);
      np.art.style.backgroundImage = url ? `url("${url}")` : '';

    } else {
      np.title.textContent = session ? 'Keine Wiedergabe' : 'Gerät nicht erreichbar';
      np.sub.textContent = session
        ? `${session.DeviceName} ist bereit – wähle etwas über die Suche.`
        : 'Ist Jellyfin auf dem Gerät geöffnet?';
      np.art.style.backgroundImage = '';
    }

    renderStreams(session);
    setPaused(!item || Boolean(state.IsPaused));
    paintProgress();

    const muted = Boolean(state.IsMuted);
    $('#ico-vol').toggleAttribute('hidden', muted);
    $('#ico-muted').toggleAttribute('hidden', !muted);
    muteButton.setAttribute('aria-pressed', String(muted));

    if (state.VolumeLevel != null && Date.now() > volumeLockedUntil) {
      slider.value = state.VolumeLevel;
      paintSlider();
    }
  }

  /** Übernimmt einen neuen Stand des Zielgeräts. */
  function accept(session) {
    // Jellyfin kennt die Position nur so genau, wie das Gerät sie meldet (oft alle paar Sekunden).
    // Eine unveränderte Meldung ist deshalb kein neuer Stand – sonst spränge die Anzeige zurück.
    const ticks = session?.PlayState?.PositionTicks ?? 0;
    const report = `${session?.NowPlayingItem?.Id}:${ticks}`;
    if (report !== lastReport && Date.now() > positionLockedUntil) position = { ticks, at: Date.now() };
    lastReport = report;
    render(session);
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
        accept(await app.resolveSession());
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

  // ---------- Live-Verbindung ----------

  let socket = null; // offene Live-Verbindung zum Server
  let live = false; // sie meldet den Stand des Zielgeräts – dann genügt eine seltene Abfrage zur Sicherheit
  let socketTimer = null;

  /**
   * Lässt sich den Stand vom Server melden, statt ihn alle 2 Sekunden abzufragen. Die Abfrage bleibt
   * als Rückfall: Sie läuft im alten Takt, solange die Verbindung fehlt oder das Zielgerät nicht nennt
   * (ältere Server melden Sitzungen nur Administratoren).
   */
  function openSocket() {
    clearTimeout(socketTimer);
    if (socket || !active || !app.api || document.visibilityState !== 'visible') return;
    const mine = app.api.openSessionSocket(app.deviceId, {
      onSessions(sessions) {
        const found = findTargetSession(sessions, app.config.targetDeviceId, app.session?.Id);
        const wasLive = live;
        live = Boolean(found);
        if (found) {
          accept(app.applySession(found));
          failures = 0;
          showConnection(null);
        } else if (wasLive) {
          poll(); // Gerät fehlt in der Meldung – sofort wieder selbst fragen
        }
      },
      onClose() {
        if (socket !== mine) return;
        const wasLive = live;
        socket = null;
        live = false;
        // Nur neu verbinden, wenn die Verbindung schon einmal getragen hat – sonst bleibt es bei der Abfrage.
        if (wasLive && active) socketTimer = setTimeout(openSocket, SOCKET_RETRY);
        poll();
      },
    });
    socket = mine;
  }

  function closeSocket() {
    clearTimeout(socketTimer);
    socket?.close();
    socket = null;
    live = false;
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
    if (wanted() && !pollTimer) pollTimer = setTimeout(poll, failures ? retryDelay(failures) : live ? LIVE_POLL_INTERVAL : POLL_INTERVAL);
  }

  function startPolling() {
    active = true;
    failures = 0;
    poll();
    openSocket();
    loadSleep();
  }

  function stopPolling() {
    active = false;
    closeSocket();
    showConnection(null);
    if (!sleepNeedsPolling()) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return closeSocket(); // im Hintergrund keine offene Verbindung halten
    poll();
    openSocket();
    if (active) loadSleep();
  });

  $('#btn-retry').addEventListener('click', poll);

  // ---------- Tastatur (am Computer) ----------

  const KEY_COMMANDS = {
    ArrowUp: 'MoveUp',
    ArrowDown: 'MoveDown',
    ArrowLeft: 'MoveLeft',
    ArrowRight: 'MoveRight',
    Enter: 'Select',
    Backspace: 'Back',
    Escape: 'Back',
  };
  let lastRepeatAt = 0;

  document.addEventListener('keydown', (event) => {
    if (!active || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, target } = event;
    // Regler und Auswahlfelder behalten ihre Tasten; auf einer Taste lösen Leertaste und Enter diese Taste aus.
    if (target.matches('input, select, textarea')) return;
    if ((key === ' ' || key === 'Enter') && target.matches('button, a')) return;

    const volumeStep = key === '+' ? 2 : key === '-' ? -2 : 0;
    const command = KEY_COMMANDS[key];
    if (!command && !volumeStep && key !== ' ' && key.toLowerCase() !== 'm') return;
    event.preventDefault();

    // Gehaltene Taste: Pfeile und Lautstärke wiederholen gebremst, alles andere nicht.
    if (event.repeat) {
      if (!(volumeStep || key.startsWith('Arrow')) || Date.now() - lastRepeatAt < 160) return;
    }
    lastRepeatAt = Date.now();

    if (volumeStep) {
      slider.value = slider.valueAsNumber + volumeStep;
      slider.dispatchEvent(new Event('input'));
    } else if (command) {
      run((id) => app.api.sendGeneralCommand(id, command));
    } else {
      press(key === ' ' ? playButton : muteButton);
    }
  });

  paintSlider();
  paintSleep();

  return { onShow: startPolling, onHide: stopPolling };
}
