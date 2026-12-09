// Tests des API-Clients mit nachgestelltem fetch (ohne Browser): npm test
import test from 'node:test';
import assert from 'node:assert/strict';

// api.js erwartet einen Browser – das Nötigste nachstellen, bevor das Modul geladen wird.
globalThis.window ??= {};
globalThis.location ??= { protocol: 'http:' };

const { JellyfinApi, ApiError } = await import('../app/js/api.js');

const api = (options = {}) => new JellyfinApi({ serverUrl: 'http://jellyfin.test', token: 't', deviceId: 'd', ...options });

function mockFetch(t, impl) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    calls.push({ url: String(url), init });
    return impl(url, init);
  });
  return calls;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** fetch, das nie antwortet und nur auf den Abbruch reagiert (wie das echte fetch auch auf einen früheren). */
const hanging = (url, { signal }) =>
  new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('abgebrochen', 'AbortError'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort);
  });

test('request schickt Anmeldung und Abfrageparameter und liefert JSON', async (t) => {
  const calls = mockFetch(t, async () => json([{ Id: 'a' }]));
  const sessions = await api().getSessions({ deviceId: 'tv 1' });
  assert.deepEqual(sessions, [{ Id: 'a' }]);
  assert.equal(calls[0].url, 'http://jellyfin.test/Sessions?ActiveWithinSeconds=900&DeviceId=tv+1');
  assert.match(calls[0].init.headers.Authorization, /Token="t"/);
});

test('request: 204 ergibt null', async (t) => {
  mockFetch(t, async () => new Response(null, { status: 204 }));
  assert.equal(await api().playstate('s', 'Pause'), null);
});

test('request: HTTP-Fehler wird zu ApiError mit Status, 401 ruft onUnauthorized', async (t) => {
  let unauthorized = 0;
  mockFetch(t, async () => new Response('', { status: 401 }));
  await assert.rejects(api({ onUnauthorized: () => unauthorized++ }).getSystemInfo(), (err) => err instanceof ApiError && err.status === 401);
  assert.equal(unauthorized, 1);
});

test('request: Netzfehler wird zu ApiError mit Status 0', async (t) => {
  mockFetch(t, async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(api().getSystemInfo(), (err) => err instanceof ApiError && err.status === 0);
});

test('request: Zeitlimit bricht eine hängende Anfrage ab', async (t) => {
  mockFetch(t, hanging);
  await assert.rejects(
    api().request('/System/Info', { timeout: 20 }),
    (err) => err instanceof ApiError && err.status === 0 && /Zeitüberschreitung/.test(err.message),
  );
});

test('request: Abbruch durch den Aufrufer bleibt ein AbortError', async (t) => {
  mockFetch(t, hanging);
  const controller = new AbortController();
  const promise = api().request('/Items', { signal: controller.signal });
  controller.abort();
  await assert.rejects(promise, { name: 'AbortError' });

  // Schon vorher abgebrochen
  await assert.rejects(api().request('/Items', { signal: controller.signal }), { name: 'AbortError' });
});
