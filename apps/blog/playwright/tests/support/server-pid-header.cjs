// Preloaded (node --require) into the server clusterLauncher.spec.ts starts: every
// response names the process that answered, in `x-server-pid`.
'use strict';

const { ServerResponse } = require('node:http');

const writeHead = ServerResponse.prototype.writeHead;
ServerResponse.prototype.writeHead = function writeHeadWithPid(...args) {
  if (!this.headersSent) this.setHeader('x-server-pid', String(process.pid));
  return writeHead.apply(this, args);
};
