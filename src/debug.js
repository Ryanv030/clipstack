'use strict';
// Development only. Loaded when CLIPSTACK_DEBUG_PORT is set; lets a test
// script on this machine open the panel, run code in it and save a picture.

const http = require('http');
const fs = require('fs');

module.exports = function startDebugServer(port, api) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      let out = 'ok';
      switch (url.pathname) {
        case '/show':
          api.setSticky(url.searchParams.get('sticky') === '1');
          api.show();
          break;
        case '/hide':
          api.setSticky(false);
          api.hide();
          break;
        case '/record':
          api.setSticky(true);
          api.record();
          break;
        case '/state':
          out = api.state();
          break;
        case '/eval':
          out = await api.win().webContents.executeJavaScript(body, true);
          break;
        case '/shot': {
          const img = await api.win().webContents.capturePage();
          fs.writeFileSync(url.searchParams.get('path'), img.toPNG());
          break;
        }
        case '/items':
          out = api.store().items.map((x) => ({ ...x, text: x.text?.slice(0, 80), html: x.html?.length, rtf: x.rtf?.length }));
          break;
        default:
          res.statusCode = 404;
          out = 'unknown';
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(out === undefined ? null : out));
    } catch (err) {
      res.statusCode = 500;
      res.end(String(err && err.stack ? err.stack : err));
    }
  });
  server.listen(port, '127.0.0.1');
};
