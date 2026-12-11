const http = require('http');
const createHttpPatch = require('zapier-platform-core/src/tools/create-http-patch');

const seen = [];
const server = http.createServer((req, res) => {
  seen.push({ method: req.method, header: req.headers['x-probe'] || null });
  res.end('ok');
});

const logger = () => {};
createHttpPatch({ storeKey: 'k', storeValue: 'v' })(http, logger);

server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}/hook`;
  const req = http.request(url, { method: 'POST', headers: { 'x-probe': 'yes' } }, (res) => {
    res.resume();
    res.on('end', () => finish());
  });
  req.on('error', () => finish());
  req.end('payload');
});

let done = false;
function finish() {
  if (done) return;
  done = true;
  console.log('server saw:', JSON.stringify(seen));
  server.close();
  process.exit(0);
}
setTimeout(() => { console.log('timeout; server saw:', JSON.stringify(seen)); process.exit(0); }, 4000);
