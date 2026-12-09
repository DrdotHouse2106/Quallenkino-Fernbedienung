// Tests der reinen Logik (ohne Browser): npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ApiError,
  TICKS_PER_SECOND,
  estimatePosition,
  findTargetSession,
  formatTicks,
  itemSubtitle,
  normalizeServerUrl,
  retryDelay,
  seekTarget,
  sleepAction,
  sleepFromServer,
  sleepLabel,
  streamOptions,
  supportsCommand,
} from '../app/js/logic.js';

const S = TICKS_PER_SECOND;

test('normalizeServerUrl ergänzt HTTPS und entfernt Schrägstriche am Ende', () => {
  assert.equal(normalizeServerUrl(' jellyfin.example.de/ '), 'https://jellyfin.example.de');
  assert.equal(normalizeServerUrl('http://192.168.1.5:8096/jellyfin//'), 'http://192.168.1.5:8096/jellyfin');
  assert.equal(normalizeServerUrl('HTTPS://Jellyfin.Example.de'), 'https://jellyfin.example.de');
});

test('normalizeServerUrl lehnt leere und ungültige Eingaben ab', () => {
  assert.throws(() => normalizeServerUrl(''), ApiError);
  assert.throws(() => normalizeServerUrl(null), ApiError);
  assert.throws(() => normalizeServerUrl('http://'), ApiError);
});

test('formatTicks zeigt m:ss bzw. h:mm:ss', () => {
  assert.equal(formatTicks(), '0:00');
  assert.equal(formatTicks(-5 * S), '0:00');
  assert.equal(formatTicks(75 * S), '1:15');
  assert.equal(formatTicks(3725 * S), '1:02:05');
});

test('itemSubtitle für Folge, Serie und Film', () => {
  assert.equal(itemSubtitle({ Type: 'Episode', SeriesName: 'Dark', ParentIndexNumber: 1, IndexNumber: 3 }), 'Dark · S01E03');
  assert.equal(itemSubtitle({ Type: 'Episode', SeriesName: 'Dark' }), 'Dark');
  assert.equal(itemSubtitle({ Type: 'Series', ProductionYear: 2017 }), '2017 · Serie');
  assert.equal(itemSubtitle({ Type: 'Movie', ProductionYear: 2019 }), '2019 · Film');
  assert.equal(itemSubtitle({ Type: 'Movie' }), 'Film');
});

test('findTargetSession sucht zuerst über die Geräte-ID, dann über die Sitzungs-ID', () => {
  const sessions = [
    { Id: 'a', DeviceId: 'tv' },
    { Id: 'b', DeviceId: 'handy' },
  ];
  assert.equal(findTargetSession(sessions, 'tv', 'b').Id, 'a');
  assert.equal(findTargetSession(sessions, 'weg', 'b').Id, 'b');
  assert.equal(findTargetSession(sessions, 'weg', 'weg'), null);
  assert.equal(findTargetSession([{ Id: undefined }], null, undefined), null);
});

test('retryDelay wächst von 2 auf höchstens 15 Sekunden', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 20].map((n) => retryDelay(n)), [2000, 4000, 8000, 15000, 15000, 15000]);
  assert.equal(retryDelay(0), 2000);
});

test('estimatePosition rechnet die vergangene Zeit dazu, aber nicht bei Pause und nicht über das Ende', () => {
  assert.equal(estimatePosition(10 * S, 1000, { now: 4000 }), 13 * S);
  assert.equal(estimatePosition(10 * S, 1000, { now: 4000, paused: true }), 10 * S);
  assert.equal(estimatePosition(10 * S, 1000, { now: 4000, duration: 12 * S }), 12 * S);
  assert.equal(estimatePosition(10 * S, 5000, { now: 4000 }), 10 * S);
});

test('seekTarget bleibt zwischen Anfang und einer Sekunde vor dem Ende', () => {
  assert.equal(seekTarget(30 * S, 10, 100 * S), 40 * S);
  assert.equal(seekTarget(5 * S, -10, 100 * S), 0);
  assert.equal(seekTarget(95 * S, 10, 100 * S), 99 * S);
  assert.equal(seekTarget(30 * S, 10), 40 * S);
  assert.equal(seekTarget(30 * S, 10, 0), 40 * S);
});

test('streamOptions liefert die Spuren einer Art mit lesbarer Beschriftung', () => {
  const item = {
    MediaStreams: [
      { Type: 'Video', Index: 0, DisplayTitle: '1080p' },
      { Type: 'Audio', Index: 1, DisplayTitle: 'Deutsch – AC3 5.1' },
      { Type: 'Audio', Index: 2, Language: 'eng', Codec: 'aac' },
      { Type: 'Subtitle', Index: 3 },
    ],
  };
  assert.deepEqual(streamOptions(item, 'Audio'), [
    { index: 1, label: 'Deutsch – AC3 5.1' },
    { index: 2, label: 'eng · aac' },
  ]);
  assert.deepEqual(streamOptions(item, 'Subtitle'), [{ index: 3, label: 'Spur 1' }]);
  assert.deepEqual(streamOptions(undefined, 'Audio'), []);
  assert.deepEqual(streamOptions({}, 'Audio'), []);
});

test('supportsCommand: ohne Angabe des Geräts erlaubt, sonst nur genannte Befehle', () => {
  assert.equal(supportsCommand(null, 'SetAudioStreamIndex'), true);
  assert.equal(supportsCommand({ Capabilities: { SupportedCommands: [] } }, 'SetAudioStreamIndex'), true);
  assert.equal(supportsCommand({ Capabilities: { SupportedCommands: ['MoveUp'] } }, 'SetAudioStreamIndex'), false);
  assert.equal(supportsCommand({ Capabilities: { SupportedCommands: ['SetAudioStreamIndex'] } }, 'SetAudioStreamIndex'), true);
});

test('sleepLabel zeigt Restzeit (aufgerundet, mindestens 1) oder „bis Folgenende“', () => {
  assert.equal(sleepLabel({ endsAt: 30 * 60_000 }, 0), 'noch 30 Min.');
  assert.equal(sleepLabel({ endsAt: 30 * 60_000 }, 61_000), 'noch 29 Min.');
  assert.equal(sleepLabel({ endsAt: 1000 }, 5000), 'noch 1 Min.');
  assert.equal(sleepLabel({ itemId: 'a' }), 'bis Folgenende');
});

test('sleepAction nach Zeit: warten, pausieren, lange überfällig nichts mehr tun', () => {
  const timer = { endsAt: 60_000 };
  assert.equal(sleepAction(timer, null, 59_999), 'wait');
  assert.equal(sleepAction(timer, null, 60_000), 'pause');
  assert.equal(sleepAction(timer, null, 60_000 + 5 * 60_000), 'pause');
  assert.equal(sleepAction(timer, null, 60_001 + 5 * 60_000), 'done');
});

test('sleepAction bis zum Ende der Folge: nächste Folge stoppen, nach kurzer Zeit aufgeben', () => {
  const playing = (Id) => ({ NowPlayingItem: { Id } });
  assert.equal(sleepAction({ itemId: 'a' }, playing('a'), 0), 'wait');
  assert.equal(sleepAction({ itemId: 'a' }, playing('b'), 0), 'stop');
  assert.equal(sleepAction({ itemId: 'a' }, {}, 0), 'ended');
  assert.equal(sleepAction({ itemId: 'a', endedAt: 1000 }, null, 1000 + 2 * 60_000), 'ended');
  assert.equal(sleepAction({ itemId: 'a', endedAt: 1000 }, null, 1001 + 2 * 60_000), 'done');
  assert.equal(sleepAction({ itemId: 'a', endedAt: 1000 }, playing('b'), 5000), 'stop');
});

test('sleepFromServer rechnet mit der Restzeit des Servers statt mit dessen Uhr', () => {
  assert.equal(sleepFromServer(null), null);
  assert.equal(sleepFromServer(''), null);
  assert.deepEqual(sleepFromServer({ Mode: 'Time', RemainingSeconds: 90, EndsAt: '2000-01-01T00:00:00Z' }, 1000), { server: true, endsAt: 91_000 });
  assert.deepEqual(sleepFromServer({ Mode: 'Item', ItemId: 'abc' }), { server: true, itemId: 'abc' });
});
