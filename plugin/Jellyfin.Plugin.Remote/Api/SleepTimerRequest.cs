namespace Jellyfin.Plugin.Remote.Api;

/// <summary>
/// Einschlaf-Timer stellen (POST /JellyfinRemote/SleepTimer).
/// </summary>
public class SleepTimerRequest
{
    /// <summary>Gets or sets die Geräte-ID des gesteuerten Geräts.</summary>
    public string? DeviceId { get; set; }

    /// <summary>Gets or sets die Dauer in Minuten, nach der die Wiedergabe pausiert wird.</summary>
    public int Minutes { get; set; }

    /// <summary>Gets or sets a value indicating whether stattdessen nach dem Ende der laufenden Folge gestoppt wird.</summary>
    public bool EndOfItem { get; set; }
}
