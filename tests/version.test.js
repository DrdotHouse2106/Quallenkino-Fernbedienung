import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Der Release-Workflow setzt die Versionsnummer an allen Stellen gemeinsam.
// Dieser Test fällt auf, wenn eine Stelle von Hand geändert wurde oder im Workflow fehlt.
test('App, Plugin, Offline-Speicher und package.json tragen dieselbe Version', () => {
  const app = read('app/js/version.js').match(/APP_VERSION = '([^']+)'/)[1];
  assert.equal(read('plugin/Jellyfin.Plugin.Remote/Jellyfin.Plugin.Remote.csproj').match(/<Version>([^<]+)<\/Version>/)[1], app);
  assert.equal(read('app/service-worker.js').match(/CACHE_NAME = 'jellyfin-remote-([^']+)'/)[1], app);
  assert.equal(JSON.parse(read('package.json')).version, app);
  assert.equal(JSON.parse(read('package-lock.json')).version, app);
});
