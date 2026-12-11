const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const createHttpPatch = require('zapier-platform-core/src/tools/create-http-patch');

// Patch a private copy of the http object so tests don't touch the real one.
function patchedHttp() {
  const object = { request: http.request.bind(http) };
  createHttpPatch({ storeKey: 'k', storeValue: 'v' })(object, () => {});
  return object;
}

function startServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, probe: req.headers['x-probe'] || null });
    res.end('ok');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}/hook` })
    );
  });
}

function request(client, ...args) {
  return new Promise((resolve, reject) => {
    const req = client.request(...args, (res) => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', reject);
    req.end('payload');
  });
}

test('http.request(url, options, callback) keeps the method and headers', async () => {
  const { server, seen, url } = await startServer();
  try {
    await request(patchedHttp(), url, { method: 'POST', headers: { 'x-probe': 'yes' } });
    assert.deepStrictEqual(seen, [{ method: 'POST', probe: 'yes' }]);
  } finally {
    server.close();
  }
});

test('http.request(options, callback) still works', async () => {
  const { server, seen, url } = await startServer();
  try {
    await request(patchedHttp(), new URL(url), { method: 'POST', headers: { 'x-probe': 'yes' } });
    assert.deepStrictEqual(seen, [{ method: 'POST', probe: 'yes' }]);
  } finally {
    server.close();
  }
});

test('http.request(url, callback) still sends a GET', async () => {
  const { server, seen, url } = await startServer();
  try {
    await request(patchedHttp(), url);
    assert.deepStrictEqual(seen, [{ method: 'GET', probe: null }]);
  } finally {
    server.close();
  }
});
