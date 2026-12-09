# Jellyfin Remote

[![Buy me a coffee](https://img.shields.io/badge/☕_Buy_me_a_coffee-PayPal-0070ba?style=for-the-badge&logo=paypal&logoColor=white)](https://paypal.me/DrdotHouse)

*[Deutsche Version](README.md)*

A minimalist Progressive Web App (PWA) that turns your phone into a remote control and library browser for your [Jellyfin](https://jellyfin.org) server. Written in plain HTML5, CSS3 and ES6 JavaScript – no frameworks, no build step.

The app can be used in three ways:

1. **As a Jellyfin plugin** – the app is then available at `https://jellyfin.example.com/remote/` and linked in the Jellyfin menu. No extra server, no Docker, no proxy changes.
2. **As an installed PWA** – "Add to Home Screen" in Safari, starts full screen like a real app.
3. **As a native iPhone app** – the same code, built in Xcode with [Capacitor](https://capacitorjs.com). Works together with the plugin (pairing by QR code).

> The user interface is German. Labels are quoted here as they appear in the app, with a translation.

## Features

- **Sign-in** – with your Jellyfin account (user name/password), with **Quick Connect** (confirm a code in a signed-in Jellyfin app, no password needed) or with an API token. Opened from within Jellyfin, the remote is **signed in automatically**. If the app runs on the same domain as Jellyfin, the server URL is detected automatically.
- **Choose a target device** – lists all active sessions (`/Sessions`). Controllable devices (e.g. Jellyfin on the TV) can be selected.
- **Live search** – searches movies, series and episodes while you type (debounced) and shows covers. A tap starts playback on the target device right away; for a series, the next unwatched episode.
- **Remote control** – D-pad (up, down, left, right, OK) plus back, home and on-screen display. Held arrow buttons repeat. On a computer the keyboard works too: arrow keys, Enter (OK), Backspace or Esc (back), Space (play/pause), `+`/`-` (volume), `M` (mute).
- **Playback** – play/pause, 10 seconds back/forward (hold to keep seeking), stop, volume slider and mute. The progress bar can be dragged.
- **Audio, subtitles, next episode** – choose the audio track ("Ton") and subtitles ("Untertitel") of the running title, jump to the next episode ("Nächste").
- **Sleep timer** ("Einschlaf-Timer") – pauses playback after 15, 30, 45, 60 or 90 minutes, or stops it after the current episode ("Bis zum Ende der Folge"). With the plugin the timer runs on the server and also fires when the phone is asleep; without the plugin it only runs inside the app (see [Troubleshooting](#troubleshooting)).
- **Now playing** – title, cover and progress of the current item. The server reports changes by itself through its live connection (WebSocket); where that is not possible the app polls every 2 seconds as before. In between the time display keeps counting on its own. Both rest while the app is in the background.
- **Connection loss is visible** – a notice "Keine Verbindung" (no connection) appears, the app retries on its own at growing intervals (2, 4, 8, at most 15 seconds) or at once via "Jetzt versuchen". Requests time out after 10 seconds.
- **Menu** – open sections (home, search, settings) and libraries (movies, series, live TV …) directly on the TV. With the TV app **[Quallenkino](https://github.com/DrdotHouse2106/Jellyfin-TV-Client)** (Android TV / Fire TV) also TV guide, recordings and schedule as well as the **TV's own apps** (Netflix, YouTube, …) and its **settings** (Wi-Fi, Bluetooth, picture, sound).
- **PWA** – installable; the app shell is cached offline by a service worker.

## Project structure

```
├── app/                          The app itself (HTML, CSS, JavaScript)
│   ├── index.html · manifest.json · service-worker.js
│   ├── css/ · icons/
│   └── js/                       app.js · api.js · logic.js (pure logic, tested) · storage.js · ui.js · views/
├── plugin/Jellyfin.Plugin.Remote/  Jellyfin plugin (C#, .NET 10)
│   ├── Plugin.cs                 plugin definition and settings page
│   ├── Api/                      serves the app at /remote/, sleep timer, diagnostics
│   ├── Middleware/               adds the remote link to the web client
│   ├── Configuration/            settings and settings page (with QR codes)
│   └── Web/                      header script, QR code library
├── jellyfin-repository.json      plugin repository for Jellyfin
├── tests/                        tests of the pure logic (npm test)
├── .github/workflows/            checks on every push, plugin release on a tag
├── capacitor.config.json         configuration of the iPhone app
├── scripts/ios-configure.mjs     completes the iOS project (URL scheme)
└── resources/                    app icon and splash screen (iOS)
```

---

## Jellyfin plugin

The plugin contains the complete app and serves it through Jellyfin itself – at the same address as your server, e.g. `https://jellyfin.example.com/remote/`. You need neither Docker nor a change to your reverse proxy.

**Requirement:** Jellyfin **12.2** or newer.

### Installation

1. In the Jellyfin dashboard choose **Plugins → Repositories → "+"** and add the shared repository of all DrdotHouse2106 plugins ([Quallenkino-Plugins](https://github.com/DrdotHouse2106/Quallenkino-Plugins)):
   - Name: `DrdotHouse2106`
   - URL: `https://raw.githubusercontent.com/DrdotHouse2106/Quallenkino-Plugins/main/manifest.json`

   Alternatively this plugin only: `https://raw.githubusercontent.com/DrdotHouse2106/Quallenkino-Fernbedienung/main/jellyfin-repository.json`
2. Install **Jellyfin Remote** under **Plugins → Catalog**.
3. **Restart** Jellyfin.
4. Done: open `https://jellyfin.example.com/remote` and sign in with your Jellyfin account.

Updates then show up in the dashboard automatically.

### What the plugin does

- **App at `/remote/`** – the server URL is detected automatically (also with a configured base URL); you only have to sign in.
- **Automatic sign-in** – tapping "Fernbedienung" (remote) in Jellyfin (browser or the Jellyfin app for iOS/Android) opens it signed in, in the same window, with a back button to Jellyfin. For this the plugin uses Quick Connect with your existing sign-in to issue a separate token for the remote – it appears in the dashboard under **Devices** as "Jellyfin Remote" and can be signed out there at any time. Requirement: **Quick Connect** is enabled (Dashboard → General, default: on); otherwise the normal sign-in opens.
- **Link in the web client** – an entry "Fernbedienung" in the side menu and a remote icon next to the search in the header. Both can be switched off in the plugin settings. The web client's files are **not modified** – the plugin only adds to them while serving.
- **Settings page** (Dashboard → Plugins → Jellyfin Remote, or "Fernbedienung" in the dashboard menu) with two QR codes:
  - **Open in the browser** – opens the web app on the phone.
  - **Connect in the iPhone app** – opens the iPhone app and fills in the server URL.
- **Public address** – enter e.g. `https://jellyfin.example.com` there so the QR codes are right even when you open the dashboard via the IP address at home.
- **Sleep timer on the server** – the remote sets it via `/JellyfinRemote/SleepTimer`; the plugin then pauses or stops playback itself. Timers are kept in memory only: restarting Jellyfin clears them.
- **Info endpoint** `GET /JellyfinRemote/Info` – lets the iPhone app detect that the plugin is installed.

After switching the links on or off, reload the web client (on a computer **Ctrl + F5**).

### Publishing a new version

First add a section `## <version>` with the changes to [`CHANGELOG.md`](CHANGELOG.md) (kept in German) – it appears in Jellyfin in the plugin's version history and in the GitHub release.

The GitHub Action [`.github/workflows/plugin-release.yml`](.github/workflows/plugin-release.yml) builds the plugin, creates a GitHub release and updates `jellyfin-repository.json`. The shared repository [Quallenkino-Plugins](https://github.com/DrdotHouse2106/Quallenkino-Plugins) picks up new versions automatically (checked every 15 minutes):

```bash
git tag v1.0.1
git push origin v1.0.1
```

Alternatively enter a version under **Actions → Plugin-Release → Run workflow**.

The workflow writes the version number everywhere: `app/js/version.js`, the offline cache (`CACHE_NAME`), the plugin project file as well as `package.json` and `package-lock.json`. Nothing has to be bumped by hand; `tests/version.test.js` checks that all places agree.

On every push [`.github/workflows/ci.yml`](.github/workflows/ci.yml) additionally runs the tests (`npm test`), a syntax check of all JavaScript files and a build of the plugin. This does not create a release.

### Manual installation (without a repository)

```bash
npm run plugin:build      # or: dotnet publish plugin/Jellyfin.Plugin.Remote -c Release -o plugin/dist
```

Copy `plugin/dist/Jellyfin.Plugin.Remote.dll` into a new folder `plugins/JellyfinRemote/` in the Jellyfin data directory (with Docker usually `/config/plugins/`) and restart Jellyfin.

---

## Building the native iPhone app

The app is prepared for [Capacitor](https://capacitorjs.com). Capacitor packs the `app/` folder unchanged into a native iOS app that you can put on your iPhone with Xcode or publish in the App Store.

### Requirements

- A Mac with **Xcode** (from the App Store) and **Node.js 20+**
- An Apple ID (free is enough for testing on your own iPhone – the app then runs for 7 days and has to be reinstalled; the **Apple Developer Program** at 99 €/year removes this limit and enables TestFlight/App Store)

### First-time setup

```bash
npm install
npm run ios:add      # creates the ios/ folder, the URL scheme, icons and splash screens
npm run ios:open     # opens the project in Xcode
```

In Xcode:

1. Select the **App** project on the left → **Signing & Capabilities** → choose your **Team** (Apple ID).
2. Adjust the **Bundle Identifier** if needed (default: `com.example.jellyfinremote` – change it to your own for your builds, e.g. `com.yourname.jellyfinremote`, see `capacitor.config.json`).
3. Connect the iPhone by cable, select it as the target at the top and press **▶ Run**.
4. On first start on the iPhone: **Settings → General → VPN & Device Management** → trust the developer.

### After code changes

```bash
npm run ios:sync     # copies app/ into the iOS project
```

Then press **▶ Run** in Xcode again.

### Notes on the native app

- **Pairing with the plugin:** scan the QR code "In der iPhone-App verbinden" in the plugin settings with the camera – the app opens and the server URL is filled in (URL scheme `jellyfinremote://connect?server=…`; the app asks before accepting it). Without the plugin you enter the server URL once by hand.
- The iPhone app needs **no server of its own** – all app files are inside the app; it talks to Jellyfin directly.
- The app sends requests to Jellyfin from its own origin (`capacitor://localhost`). Jellyfin allows such requests by default (CORS). If your reverse proxy removes or overrides CORS headers, they have to be allowed there.
- iOS only allows **HTTPS** connections by default. For a plain HTTP server at home an exception has to be added to `ios/App/App/Info.plist` under `NSAppTransportSecurity` – as narrow as possible: `NSAllowsLocalNetworking` (local network addresses only) or `NSExceptionDomains` for exactly your own server. `NSAllowsArbitraryLoads` switches the protection off for **all** connections and should not be used. Better still: make the server reachable via HTTPS internally as well.
- The `ios/` folder is generated locally and excluded by `.gitignore`. Remove the entry if you want to version it.

---

## Testing locally

```bash
npm install          # once, pinned versions from package-lock.json
npm run serve        # or: python3 -m http.server 8080 --directory app
npm test             # tests of the pure logic (node --test, no extra packages)
```

Then open `http://<IP-of-the-computer>:8080`. Over plain HTTP everything works except the offline cache. If the app is served via HTTPS, Jellyfin must be reachable via HTTPS too (browsers block the requests otherwise – "mixed content").

After changing app files, raise the constant `CACHE_NAME` in `app/service-worker.js` so installed PWAs load the new version (a release does this automatically).

## Jellyfin endpoints used

| Function | Endpoint |
| --- | --- |
| Detect server | `GET /System/Info/Public` |
| Detect plugin | `GET /JellyfinRemote/Info` (plugin only) |
| Sign-in | `POST /Users/AuthenticateByName` |
| Quick Connect | `GET /QuickConnect/Enabled`, `POST /QuickConnect/Initiate`, `GET /QuickConnect/Connect`, `POST /QuickConnect/Authorize`, `POST /Users/AuthenticateWithQuickConnect` |
| Sign-out | `POST /Sessions/Logout` |
| Check token | `GET /System/Info` |
| Sessions | `GET /Sessions`; ongoing changes through the live connection `/socket` (`SessionsStart`), otherwise polling every 2 seconds |
| Search | `GET /Items?SearchTerm=…&IncludeItemTypes=Movie,Series,Episode&Recursive=true` |
| Next episode of a series | `GET /Shows/NextUp?seriesId=…&userId=…`, otherwise `GET /Shows/{SeriesId}/Episodes?limit=1` |
| Play | `POST /Sessions/{SessionId}/Playing?playCommand=PlayNow&itemIds={ItemId}` |
| Navigation | `POST /Sessions/{SessionId}/Command/{MoveUp\|MoveDown\|MoveLeft\|MoveRight\|Select\|Back\|GoHome\|ToggleOsd\|ToggleMute}` |
| Play/pause, stop | `POST /Sessions/{SessionId}/Playing/{PlayPause\|Stop}` |
| Seeking, progress bar | `POST /Sessions/{SessionId}/Playing/Seek?seekPositionTicks=…` |
| Volume | `POST /Sessions/{SessionId}/Command` with `{"Name":"SetVolume","Arguments":{"Volume":"50"}}` |
| Audio, subtitles | `POST /Sessions/{SessionId}/Command` with `SetAudioStreamIndex` or `SetSubtitleStreamIndex` and `{"Index":"2"}` (subtitles off: `-1`) |
| Next episode | `POST /Sessions/{SessionId}/Playing/NextTrack` |
| Sleep timer | `GET`, `POST`, `DELETE /JellyfinRemote/SleepTimer` (plugin 1.4.0 or newer only); without the plugin `POST /Sessions/{SessionId}/Playing/{Pause\|Stop}` from the app |

> **Note:** In the Jellyfin API "play" is triggered via `POST /Sessions/{id}/Playing` with `playCommand=PlayNow` and `itemIds`. There is no `/Playing/Play` endpoint – `/Playing/{command}` is only for playback control (pause, stop, seek …).

Because Jellyfin assigns a new session ID each time a client reconnects, the app remembers the **device ID** of the target device and looks up the current session again automatically.

## D-pad in the browser

When the remote controls the Jellyfin web client (e.g. Chrome on the TV or a PC), the plugin handles the arrow keys itself in the normal layout: one press selects the next tile, row headings and extra buttons are skipped, and a clear frame shows the selection. In the **TV layout** (Jellyfin → Settings → Display → Layout), during playback and in dialogs, navigation stays with the web client.

## Diagnostics log

A diagnostics log can be switched on under **Dashboard → Plugins → Jellyfin Remote → Fehlersuche** (troubleshooting). It records commands sent by the remote (with response time) and commands received on the controlled devices together with the selected element. The log is shown on the same page and can be copied; it is kept in memory only. After switching it on, reload the remote and the controlled Jellyfin windows once.

## Device "not controllable"?

Jellyfin can only remote-control a device while there is a live connection (**WebSocket**) between device and server. The remote checks this itself and shows a notice when no device is controllable:

- **Jellyfin is not open on the device** – start the Jellyfin app on the TV or keep the browser tab open. Ended sessions stay in the list for up to 15 minutes.
- **The reverse proxy blocks WebSockets** – then no device is controllable. Enable WebSocket support:
  - *Nginx Proxy Manager:* switch on "Websockets Support" for the proxy host.
  - *Nginx:* Jellyfin uses the path `/socket` for the live connection. The easiest way is a separate `location` block (also works if the main block contains `proxy_set_header Connection "";`):

    ```nginx
    location /socket {
        proxy_pass http://127.0.0.1:8096;   # same address as in the main block
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }
    ```
  - *Caddy* and *Traefik* pass WebSockets through automatically.

## Troubleshooting

Hurdles you typically run into during installation and use – each with symptom, cause and fix. This section is extended continuously.

### Installation and updates

**Plugin does not show up in the catalog**
- *Cause:* The repository is missing or wrong, or Jellyfin has not reloaded the list yet.
- *Fix:* Check the URL from [Installation](#installation) under **Dashboard → Plugins → Repositories** (it ends in `manifest.json` or `jellyfin-repository.json`). Then reopen the catalog page.

**A new version does not appear as an update**
- *Cause:* The shared repository picks up new versions with a delay (checked every 15 minutes), and Jellyfin itself only queries repositories occasionally.
- *Fix:* Wait a little, or start the plugin update task by hand under **Dashboard → Scheduled Tasks**.

**After installation `/remote/`, the menu entry or the settings page are missing**
- *Cause:* Jellyfin loads plugins only at start-up; the web client keeps the old page in memory.
- *Fix:* **Restart** Jellyfin, then reload open Jellyfin windows (on a computer **Ctrl + F5**). Close the Jellyfin app on phone/tablet completely and reopen it.

**After an update the old version is still active**
- *Cause:* Several versions are in Jellyfin's plugin folder (e.g. one copied by hand and one from the catalog), or Jellyfin was not restarted after the update.
- *Fix:* The `plugins` folder of the Jellyfin data directory must contain only **one** folder "Jellyfin Remote_…"; delete older ones and restart Jellyfin. The installed version is shown at the bottom of the remote's sign-in screen and in the dashboard under **Plugins**.

**D-pad in the browser makes double steps or only reacts after a reload**
- *Cause:* The controlled Jellyfin window still runs the script of an older plugin version.
- *Fix:* After every plugin update, reload the controlled Jellyfin windows (e.g. the browser on the TV) once.

### Configuration and backup

**Where are the settings stored?**
- *Plugin:* in `plugins/configurations/Jellyfin.Plugin.Remote.xml` in the Jellyfin data directory (Docker usually `/config`, Linux package `/var/lib/jellyfin`, Windows `%ProgramData%\Jellyfin\Server`). To back up, copy this file – or simply back up the whole data directory, as Jellyfin recommends anyway.
- *Remote:* server address, token, target device and device ID are stored only in the browser's or app's storage on the phone, not on the server. No backup is needed: after changing device or browser, just sign in again.

**Resetting the remote**
- Open the connection settings (sign-in screen) in the remote and choose **"Abmelden & Daten löschen"** (sign out & delete data). The token is revoked on the server as well.
- Old sign-ins can be removed in the dashboard under **Devices** (name "Jellyfin Remote").

### Sign-in

**No automatic sign-in when opened from Jellyfin**
- *Cause:* **Quick Connect** is switched off on the server.
- *Fix:* Enable Quick Connect (**Dashboard → General**) or sign in normally with user name and password.

**Quick Connect code is not accepted**
- *Cause:* The code has to be confirmed in an **already signed-in** Jellyfin app and is only valid briefly.
- *Fix:* Open **Settings → Quick Connect** in Jellyfin (browser or app) and enter the code while it is shown in the remote.

**Message "Link ignoriert: Er verweist auf einen fremden Server"** (link ignored: it points to a foreign server)
- *Cause:* The link contains `?server=…` with an address other than the one the remote runs under. This protects against planted servers.
- *Fix:* Open the remote via your own server's address (`…/remote/`) or use the QR code from the plugin settings.

**"Server nicht erreichbar" (server not reachable) or a hint about "mixed content"**
- *Cause:* The remote runs via HTTPS but the server via HTTP; browsers block that. Without a scheme the app also assumes HTTPS.
- *Fix:* Enter the server address with the right scheme (`http://` or `https://`). For access from outside, make the server reachable via HTTPS. For plain HTTP the iPhone app needs a narrow exception in `Info.plist` (`NSAllowsLocalNetworking` or `NSExceptionDomains`) (see [Notes on the native app](#notes-on-the-native-app)).

**QR code in the plugin settings contains the wrong address**
- *Cause:* The dashboard was opened via an internal address.
- *Fix:* Enter the server's **public address** in the plugin settings.

### Devices and control

**A device is missing from the list**
- *Cause:* Jellyfin is not open on the device, or it belongs to another user.
- *Fix:* Start Jellyfin on the device. Jellyfin only shows other users' devices if your own account may control them (**Dashboard → Users → Profile → "Allow remote control of other users"** or **"… of shared devices"**).

**Device is in the list but "nicht steuerbar" (not controllable) or does not react**
- *Cause:* Usually the reverse proxy blocks the live connection (WebSocket); less often the device is asleep or the browser tab is in the background.
- *Fix:* See [Device "not controllable"?](#device-not-controllable) – with Nginx add the `location /socket` block. Keep the Jellyfin tab on the controlled device in the foreground.

**Notice "Keine Verbindung" (no connection) in the remote**
- *Cause:* The server did not answer (Wi-Fi gone, server restarting, request timed out after 10 seconds).
- *Fix:* The remote retries on its own; "Jetzt versuchen" retries at once. The notice disappears as soon as the server answers again.

**Search results appear on the phone instead of the TV**
- *Fix:* Switch on **"Auf dem Fernseher anzeigen"** (show on the TV) in the remote's search. The search term is then sent to the target device, and a small D-pad remains on the phone.

**The sleep timer did not stop playback**
- *Cause:* Without the plugin (or with a plugin version before 1.4.0) the timer only runs inside the app. If the phone sleeps or the remote is closed, it cannot send anything. The remote shows below the buttons where the timer runs.
- *Fix:* Install plugin 1.4.0 or newer – then the server runs the timer. After a Jellyfin restart a running timer is gone and has to be set again.

**"Bis zum Ende der Folge" (until the end of the episode) – the next episode flashes up briefly**
- *Cause:* Jellyfin cannot switch off a device's auto-continue in advance. The plugin stops playback as soon as the episode has ended or the next one starts.

**Audio or subtitles cannot be chosen (button greyed out)**
- *Cause:* Nothing is playing, the title has only one audio track or no subtitles, or the app on the device does not accept these commands.

**Arrow keys behave differently than expected in the browser**
- *Cause:* In the **TV layout**, during playback and in dialogs the Jellyfin web client handles navigation itself.
- *Fix:* For the plugin's tile navigation choose the normal layout (desktop/mobile) in Jellyfin under **Settings → Display → Layout**.

**The on-screen display (OSD) button does nothing in the browser**
- *Cause:* The Jellyfin web client does not implement this command. It works in the TV apps.

**Remote icon in the header is missing on a computer**
- *Cause:* Since version 1.3.3 the icon is shown on phones and tablets only by default.
- *Fix:* Switch off **"Symbol nur auf Handys und Tablets"** (icon on phones and tablets only) in the plugin settings. The menu entry "Fernbedienung" is always there regardless.

**Installed web app (home screen) opens with a browser bar after an update**
- *Cause:* Versions before 1.3.7 installed the app under the versioned path (`/remote/v…/`).
- *Fix:* Remove it from the home screen once and add it again; from 1.3.7 on it stays valid across updates.

### Debugging

**Diagnostics log stays empty**
- *Cause:* The windows still run without logging.
- *Fix:* After switching it on, reload both the remote and the controlled Jellyfin windows. The log is kept in memory only and is empty after a Jellyfin restart. Only administrators can read it.

## Security

- With account sign-in **not the password** but only the access token issued by Jellyfin is stored. The sign-in appears in the Jellyfin dashboard under **Devices** and can be removed there at any time. "Abmelden & Daten löschen" also revokes the token on the server.
- The token is kept in the browser's or app's `localStorage`. This storage is **not encrypted** – anyone with access to the unlocked device can read it.
- If the token is revoked, the app returns to the sign-in automatically.
- When the user or server changes – including the automatic sign-in from within Jellyfin – the old token is signed out on the server first. No valid tokens are left behind, and the device list in the dashboard does not grow.
- Links with `?server=…` are only accepted by the web app if they point to its own server; the iPhone app asks before using `jellyfinremote://connect?server=…`. Nobody can plant a foreign server address with a prepared link.
- A server address entered without `http://` or `https://` is treated as **HTTPS**.
- For access from outside **HTTPS is mandatory**, otherwise password and token would be sent unencrypted.
- The files served by the plugin (`/remote/…`, `/JellyfinRemote/…`) can be fetched without signing in – they contain only the app itself, no data of your server. `GET /JellyfinRemote/Info` does not reveal settings either (such as the public server address). Everything else, including the sleep timer, requires the normal Jellyfin sign-in.
- The release workflow builds exactly the pushed tag, accepts the version only after validation (protection against injected shell code) and uses GitHub Actions at pinned versions (commit SHA). The tools for building the app and local testing (`@capacitor/assets`, `http-server`) are pinned in `package.json` instead of being fetched via `npx`.
- The diagnostics log records only the page without parameters, no search terms and no texts sent via SendString.

## Requirements

- Plugin: Jellyfin 12.2 or newer
- App without the plugin: Jellyfin 10.8 or newer
- A controllable client on the target device (e.g. Jellyfin for Android TV, Jellyfin Web in the TV's browser, Jellyfin Media Player)

## Support the project

Development costs time and money (servers, test devices, AI tools). If you like the project, a small donation is very welcome:

[![Donate via PayPal](https://img.shields.io/badge/Donate-PayPal-0070ba?logo=paypal&logoColor=white)](https://paypal.me/DrdotHouse)

### 🎮 Got a gamer streak too?

Then my other project might be just right for you: **[ZockerDB](https://zockerdb.de)** – your game
collection in one place. Track games, consoles and accessories (including barcode scanning with your
phone), rate and manage them, with price history, editions and PAL/USK details. Use it directly at
[zockerdb.de](https://zockerdb.de) or self-host [ZockerDB Basis](https://github.com/DrdotHouse2106/ZockerDBBasis) on your own server.

## License

This project is licensed under the [GNU General Public License v3.0](LICENSE) (GPL-3.0).
