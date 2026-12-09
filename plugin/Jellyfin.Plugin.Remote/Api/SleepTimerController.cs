using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.Remote.Api;

/// <summary>
/// Einschlaf-Timer der Fernbedienung: pausiert die Wiedergabe eines Geräts nach einer Zeit
/// oder stoppt sie nach der laufenden Folge. Nur für angemeldete Benutzer und nur für Geräte,
/// die sie nach den Regeln von Jellyfin fernsteuern dürfen.
/// </summary>
[ApiController]
[Authorize]
[Route("JellyfinRemote/SleepTimer")]
public class SleepTimerController : ControllerBase
{
    private const int MaxMinutes = 600;

    private readonly ISessionManager _sessionManager;
    private readonly SleepTimerService _timers;

    /// <summary>
    /// Initializes a new instance of the <see cref="SleepTimerController"/> class.
    /// </summary>
    /// <param name="sessionManager">Sitzungen des Servers.</param>
    /// <param name="timers">Die laufenden Timer.</param>
    public SleepTimerController(ISessionManager sessionManager, SleepTimerService timers)
    {
        _sessionManager = sessionManager;
        _timers = timers;
    }

    /// <summary>Der laufende Timer eines Geräts.</summary>
    /// <param name="deviceId">Geräte-ID.</param>
    /// <returns>Der Timer, oder 204, wenn keiner läuft.</returns>
    [HttpGet]
    public ActionResult<SleepTimerInfo> Get([FromQuery] string? deviceId)
    {
        if (!CanControl(deviceId))
        {
            return NotFound();
        }

        var info = _timers.Get(deviceId!);
        return info is null ? NoContent() : info;
    }

    /// <summary>Stellt den Timer eines Geräts (ersetzt einen laufenden).</summary>
    /// <param name="request">Gerät und Dauer.</param>
    /// <returns>Der gestellte Timer; 409, wenn „bis zum Ende der Folge“ gewählt ist und nichts läuft.</returns>
    [HttpPost]
    public ActionResult<SleepTimerInfo> Set([FromBody] SleepTimerRequest? request)
    {
        if (request is null || (!request.EndOfItem && (request.Minutes < 1 || request.Minutes > MaxMinutes)))
        {
            return BadRequest();
        }

        if (!CanControl(request.DeviceId))
        {
            return NotFound();
        }

        if (!request.EndOfItem)
        {
            return _timers.StartMinutes(request.DeviceId!, request.Minutes);
        }

        var info = _timers.StartEndOfItem(request.DeviceId!);
        return info is null ? Conflict() : info;
    }

    /// <summary>Bricht den Timer eines Geräts ab.</summary>
    /// <param name="deviceId">Geräte-ID.</param>
    /// <returns>204 No Content.</returns>
    [HttpDelete]
    public IActionResult Cancel([FromQuery] string? deviceId)
    {
        if (!CanControl(deviceId))
        {
            return NotFound();
        }

        _timers.Cancel(deviceId!);
        return NoContent();
    }

    /// <summary>
    /// Darf der Aufrufer das Gerät fernsteuern? Geprüft wird mit derselben Abfrage wie bei
    /// GET /Sessions?ControllableByUserId=… – es gelten also die Rechte aus dem Benutzerprofil.
    /// </summary>
    private bool CanControl(string? deviceId)
    {
        if (string.IsNullOrEmpty(deviceId))
        {
            return false;
        }

        var isApiKey = bool.TryParse(User.FindFirst("Jellyfin-IsApiKey")?.Value, out var value) && value;
        _ = Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out var userId);
        return _sessionManager.GetSessions(userId, deviceId, null, isApiKey ? null : userId, isApiKey).Count > 0;
    }
}
