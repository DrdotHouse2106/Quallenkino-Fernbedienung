namespace Jellyfin.Plugin.Remote.Api;

/// <summary>
/// Stand eines Einschlaf-Timers (Antwort von /JellyfinRemote/SleepTimer).
/// </summary>
public class SleepTimerInfo
{
    /// <summary>Gets or sets die Art: „Time“ (nach Ablauf pausieren) oder „Item“ (nach der laufenden Folge stoppen).</summary>
    public string Mode { get; set; } = string.Empty;

    /// <summary>Gets or sets den Zeitpunkt (UTC), an dem pausiert wird. Nur bei „Time“.</summary>
    public DateTime? EndsAt { get; set; }

    /// <summary>Gets die verbleibenden Sekunden. Nur bei „Time“. So spielt eine abweichende Uhr am Handy keine Rolle.</summary>
    public int? RemainingSeconds => EndsAt is null ? null : Math.Max(0, (int)(EndsAt.Value - DateTime.UtcNow).TotalSeconds);

    /// <summary>Gets or sets die ID des Titels, nach dessen Ende gestoppt wird. Nur bei „Item“.</summary>
    public string? ItemId { get; set; }
}
