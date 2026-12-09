using System.Collections.Concurrent;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Session;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.Remote.Api;

/// <summary>
/// Einschlaf-Timer je gesteuertem Gerät. Er läuft am Server und damit auch dann weiter, wenn das Handy
/// schläft oder die Fernbedienung geschlossen ist. Die Timer liegen nur im Arbeitsspeicher:
/// Ein Neustart von Jellyfin löscht sie.
/// </summary>
public sealed class SleepTimerService : IDisposable
{
    /// <summary>So lange nach dem Ende einer Folge wird eine von selbst startende nächste Folge gestoppt.</summary>
    private static readonly TimeSpan NextItemWindow = TimeSpan.FromMinutes(2);

    private readonly ISessionManager _sessionManager;
    private readonly ILogger<SleepTimerService> _logger;
    private readonly ConcurrentDictionary<string, Entry> _timers = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Initializes a new instance of the <see cref="SleepTimerService"/> class.
    /// </summary>
    /// <param name="sessionManager">Sitzungen des Servers.</param>
    /// <param name="logger">Logger.</param>
    public SleepTimerService(ISessionManager sessionManager, ILogger<SleepTimerService> logger)
    {
        _sessionManager = sessionManager;
        _logger = logger;
        _sessionManager.PlaybackStart += OnPlaybackStart;
        _sessionManager.PlaybackStopped += OnPlaybackStopped;
    }

    /// <summary>Liefert den laufenden Timer eines Geräts.</summary>
    /// <param name="deviceId">Geräte-ID.</param>
    /// <returns>Der Timer oder null.</returns>
    public SleepTimerInfo? Get(string deviceId) => _timers.TryGetValue(deviceId, out var entry) ? entry.Info : null;

    /// <summary>Pausiert die Wiedergabe des Geräts nach der angegebenen Zeit.</summary>
    /// <param name="deviceId">Geräte-ID.</param>
    /// <param name="minutes">Dauer in Minuten.</param>
    /// <returns>Der gestellte Timer.</returns>
    public SleepTimerInfo StartMinutes(string deviceId, int minutes)
    {
        var delay = TimeSpan.FromMinutes(minutes);
        var entry = Replace(deviceId, new Entry(new SleepTimerInfo { Mode = "Time", EndsAt = DateTime.UtcNow + delay }, Guid.Empty));
        _ = RemoveLaterAsync(deviceId, entry, delay, pause: true);
        return entry.Info;
    }

    /// <summary>Stoppt die Wiedergabe des Geräts, sobald der laufende Titel zu Ende ist (die nächste Folge startet nicht).</summary>
    /// <param name="deviceId">Geräte-ID.</param>
    /// <returns>Der gestellte Timer oder null, wenn auf dem Gerät nichts läuft.</returns>
    public SleepTimerInfo? StartEndOfItem(string deviceId)
    {
        var itemId = FindSession(deviceId)?.NowPlayingItem?.Id ?? Guid.Empty;
        if (itemId == Guid.Empty)
        {
            return null;
        }

        return Replace(deviceId, new Entry(new SleepTimerInfo { Mode = "Item", ItemId = itemId.ToString("N") }, itemId)).Info;
    }

    /// <summary>Bricht den Timer eines Geräts ab.</summary>
    /// <param name="deviceId">Geräte-ID.</param>
    public void Cancel(string deviceId)
    {
        if (_timers.TryRemove(deviceId, out var entry))
        {
            entry.Cts.Cancel();
        }
    }

    /// <inheritdoc />
    public void Dispose()
    {
        _sessionManager.PlaybackStart -= OnPlaybackStart;
        _sessionManager.PlaybackStopped -= OnPlaybackStopped;
        foreach (var deviceId in _timers.Keys)
        {
            Cancel(deviceId);
        }
    }

    private Entry Replace(string deviceId, Entry entry)
    {
        _timers.AddOrUpdate(deviceId, entry, (_, old) =>
        {
            old.Cts.Cancel();
            return entry;
        });
        return entry;
    }

    /// <summary>Entfernt den Timer nach der Wartezeit und pausiert dabei auf Wunsch die Wiedergabe.</summary>
    private async Task RemoveLaterAsync(string deviceId, Entry entry, TimeSpan delay, bool pause)
    {
        try
        {
            await Task.Delay(delay, entry.Cts.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        // Nur wenn dieser Timer noch der aktuelle ist (nicht inzwischen ersetzt oder abgebrochen).
        if (!_timers.TryRemove(new KeyValuePair<string, Entry>(deviceId, entry)) || !pause)
        {
            return;
        }

        var session = FindSession(deviceId);
        if (session?.NowPlayingItem is not null && session.PlayState?.IsPaused != true)
        {
            await SendAsync(session, PlaystateCommand.Pause).ConfigureAwait(false);
        }
    }

    private void OnPlaybackStopped(object? sender, PlaybackStopEventArgs e)
    {
        var deviceId = e.DeviceId ?? e.Session?.DeviceId;
        if (deviceId is null
            || !_timers.TryGetValue(deviceId, out var entry)
            || entry.ItemId == Guid.Empty
            || e.Item?.Id != entry.ItemId)
        {
            return;
        }

        if (!e.PlayedToCompletion)
        {
            // Von Hand beendet – der Timer hat nichts mehr zu tun.
            _timers.TryRemove(new KeyValuePair<string, Entry>(deviceId, entry));
            return;
        }

        // Die Folge ist zu Ende: stoppen, bevor das Gerät die nächste startet.
        // Startet sie trotzdem, greift OnPlaybackStart (für kurze Zeit).
        entry.Ended = true;
        _ = RemoveLaterAsync(deviceId, entry, NextItemWindow, pause: false);
        if (e.Session is not null)
        {
            _ = SendAsync(e.Session, PlaystateCommand.Stop);
        }
    }

    private void OnPlaybackStart(object? sender, PlaybackProgressEventArgs e)
    {
        var deviceId = e.DeviceId ?? e.Session?.DeviceId;
        if (deviceId is null
            || !_timers.TryGetValue(deviceId, out var entry)
            || entry.ItemId == Guid.Empty
            || e.Item?.Id == entry.ItemId)
        {
            return;
        }

        // Ein anderer Titel läuft – der Timer ist erledigt. Folgt er direkt auf das Ende der Folge
        // (automatisch gestartete nächste Folge), wird er gestoppt.
        if (_timers.TryRemove(new KeyValuePair<string, Entry>(deviceId, entry)))
        {
            entry.Cts.Cancel();
            if (entry.Ended && e.Session is not null)
            {
                _ = SendAsync(e.Session, PlaystateCommand.Stop);
            }
        }
    }

    private SessionInfo? FindSession(string deviceId) => _sessionManager.Sessions
        .Where(session => string.Equals(session.DeviceId, deviceId, StringComparison.OrdinalIgnoreCase))
        .OrderByDescending(session => session.NowPlayingItem is not null)
        .ThenByDescending(session => session.LastActivityDate)
        .FirstOrDefault();

    private async Task SendAsync(SessionInfo session, PlaystateCommand command)
    {
        try
        {
            // Ohne steuernde Sitzung: Die Berechtigung wurde beim Stellen des Timers geprüft.
            await _sessionManager.SendPlaystateCommand(
                string.Empty,
                session.Id,
                new PlaystateRequest { Command = command },
                CancellationToken.None).ConfigureAwait(false);
            _logger.LogInformation("Jellyfin Remote: Einschlaf-Timer hat {Command} an {Device} gesendet", command, session.DeviceName);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Jellyfin Remote: Einschlaf-Timer konnte {Command} nicht an {Device} senden", command, session.DeviceName);
        }
    }

    private sealed class Entry
    {
        public Entry(SleepTimerInfo info, Guid itemId)
        {
            Info = info;
            ItemId = itemId;
        }

        public SleepTimerInfo Info { get; }

        /// <summary>Gets den Titel, nach dessen Ende gestoppt wird (leer bei einem Timer nach Zeit).</summary>
        public Guid ItemId { get; }

        /// <summary>Gets or sets a value indicating whether der Titel zu Ende gespielt wurde.</summary>
        public bool Ended { get; set; }

        public CancellationTokenSource Cts { get; } = new();
    }
}
