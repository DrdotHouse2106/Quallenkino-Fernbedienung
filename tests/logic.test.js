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
