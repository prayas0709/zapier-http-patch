# zapier-platform-core: the HTTP logging patch turns POSTs into GETs

A reproducible defect in `zapier-platform-core` (19.2.0 and current `main`), with a fix and tests.

## The gap

`packages/core/src/tools/create-http-patch.js` replaces `http.request`/`https.request` with a
two-argument wrapper:

```js
object.request = (options, callback) => { ... }
```

Node also accepts `request(url, options[, callback])`, which is the form `got` uses. With that
form the wrapper treats the URL as the options and the real options object as the callback, so
it forwards only the URL. The request goes out as a bare `GET`: method, headers, agent and
timeouts are dropped, and the caller's callback never fires.

For any app whose dependency uses `got` (the Transloadit SDK is the reporter's case), every POST
reaches the API as a GET and returns 404. The only built-in escape is `flags.skipHttpPatch`,
which turns off request logging for the whole app.

## Evidence

`repro.js` starts a local server, applies the patch to an http object, and calls
`http.request(url, { method: 'POST', headers: { 'x-probe': 'yes' } }, cb)`.

Before the fix:

```
timeout; server saw: [{"method":"GET","header":null}]
```

The server received a GET with no header, and the callback never ran, so the client hung.

After the fix:

```
server saw: [{"method":"POST","header":"yes"}]
```

`http-patch.test.js` (node:test, no dependencies beyond the package) covers three cases: the
url-first form keeps method and headers, the options-first form still works, and the plain
`request(url, cb)` form still sends a GET.

```
# tests 3
# pass 3
# fail 0
```

On unpatched `zapier-platform-core` the first test never settles: the callback is dropped.

## The fix

Normalise both call signatures at the top of the wrapper, and forward the original arguments:

```diff
--- /tmp/http-patch.orig.js	2026-12-11 20:18:32.840393105 +0530
+++ /tmp/http-patch.fixed.js	2026-12-11 20:18:36.050448023 +0530
@@ -21,23 +21,35 @@
     object.patchedByZapier = true;
 
     // Proxy the request method
-    object.request = (options, callback) => {
+    object.request = function (options, optionsOrCallback, maybeCallback) {
+      // Node also accepts http.request(url, options[, callback]). With that form the
+      // real options arrive in the second argument, so forwarding only the first one
+      // drops the method, headers, agent and timeouts and every request goes out as a
+      // bare GET. Normalise both forms before anything else reads them.
+      const urlFirst = typeof options === 'string' || options instanceof URL;
+      const requestOptions = urlFirst ? optionsOrCallback || {} : options;
+      const callback = urlFirst ? maybeCallback : optionsOrCallback;
+      const callOriginal = (cb) =>
+        urlFirst
+          ? originalRequest(options, requestOptions, cb)
+          : originalRequest(requestOptions, cb);
+
       // `options` can be an object or a string. If options is a string, it is
       // automatically parsed with url.parse().
       // See https://nodejs.org/docs/latest-v14.x/api/http.html#http_http_request_options_callback
       let requestUrl;
       if (typeof options === 'string') {
         requestUrl = options;
-      } else if (typeof options.url === 'string') {
+      } else if (typeof requestOptions.url === 'string') {
         // XXX: Somehow options.url is available for some requests although
         // http.request doesn't really accept it. Without this else-if, many
         // HTTP requests don't work. Should take a deeper look at this
         // weirdness.
-        requestUrl = options.url;
+        requestUrl = requestOptions.url;
       } else {
         requestUrl =
-          options.href ||
-          `${options.protocol || 'https:'}//${options.host}${options.path}`;
+          requestOptions.href ||
+          `${requestOptions.protocol || 'https:'}//${requestOptions.host}${requestOptions.path}`;
       }
 
       const loggerUrl =
@@ -45,12 +57,12 @@
 
       // Ignore logger requests
       if (requestUrl.indexOf(loggerUrl) !== -1) {
-        return originalRequest(options, callback);
+        return callOriginal(callback);
       }
 
       // Ignore requests made via the request client (z.request)
-      if (_.get(options.headers, 'user-agent', []).indexOf('Zapier') !== -1) {
-        return originalRequest(options, callback);
+      if (_.get(requestOptions.headers, 'user-agent', []).indexOf('Zapier') !== -1) {
+        return callOriginal(callback);
       }
 
       // Proxy the callback to get the response
@@ -62,7 +74,7 @@
         // Limitation: This doesn't capture the request content-type if it's set afterwards, like:
         //   const req = https.request(options, callback);
         //   req.setHeader('Content-Type', 'text/plain');
-        const requestContentType = getContentType(options.headers || {});
+        const requestContentType = getContentType(requestOptions.headers || {});
         const responseContentType = getContentType(response.headers || {});
 
         const shouldIncludeRequestData =
@@ -77,10 +89,10 @@
             // Using a custom request_type to differentiate from z.request() since `request_via_client` is not logged in GL
             request_type: 'patched-devplatform-outbound',
             request_url: requestUrl,
-            request_method: options.method || 'GET',
-            request_headers: options.headers,
+            request_method: requestOptions.method || 'GET',
+            request_headers: requestOptions.headers,
             request_data: shouldIncludeRequestData
-              ? options.body || ''
+              ? requestOptions.body || ''
               : '<unsupported format>',
             request_via_client: false,
             response_status_code: response.statusCode,
@@ -132,7 +144,7 @@
         }
       };
 
-      return originalRequest(options, newCallback);
+      return callOriginal(newCallback);
     };
   };
 
```

## How to run

```bash
mkdir zap && cd zap && npm init -y && npm i zapier-platform-core
cp repro.js http-patch.test.js .
node repro.js
node --test http-patch.test.js
```

## Limits

- Reproduced against the published `zapier-platform-core` source shipped in `node_modules`, with
  a local HTTP server. Not run inside a real Zapier app or through `createAppTester`.
- Only the `http`/`https` `request` entry points are covered. `get`, `request` on the `got` side
  and the `https.Agent` path were not audited.
- The fix keeps the existing logging behaviour; it does not change what gets logged.
