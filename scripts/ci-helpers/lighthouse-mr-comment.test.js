const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('child_process');
const http = require('http');
const path = require('path');

const SCRIPT = path.join(__dirname, 'lighthouse-mr-comment.js');
const REPORT = path.join(__dirname, 'fixtures', 'lighthouse-report-trending.json');
const MR_IID = '1192';

// A GitLab API stub: `respond(req)` returns [status, body]; every request is recorded.
async function startApi(t, respond) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body });
      const [status, payload] = respond(req);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/api/v4`, requests };
}

function runScript(apiUrl) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [SCRIPT, REPORT],
      {
        env: {
          PATH: process.env.PATH,
          CI_API_V4_URL: apiUrl,
          CI_PROJECT_ID: '399',
          CI_MERGE_REQUEST_IID: MR_IID,
          CI_PIPELINE_URL: 'https://gitlab.example/pipelines/1',
          LIGHTHOUSE_MR_COMMENT_TOKEN: 'revoked-token',
        },
      },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })
    );
  });
}

const revoked = { error: 'invalid_token', error_description: 'Token was revoked.' };

for (const status of [401, 403]) {
  test(`a ${status} from the API makes the job warn, post nothing and exit 0`, async (t) => {
    const api = await startApi(t, () => [status, revoked]);
    const { code, stderr } = await runScript(api.url);
    assert.equal(code, 0);
    assert.match(stderr, /refused the token, posting no comment/);
    assert.deepEqual(api.requests.map((r) => r.method), ['GET']);
  });
}

test('a token refused only on POST still exits 0 after deleting the old comment', async (t) => {
  const api = await startApi(t, (req) => {
    if (req.method === 'GET') return [200, [{ id: 7, body: '<!-- lighthouse-metrics-comment -->\nold' }]];
    if (req.method === 'DELETE') return [204, ''];
    return [401, revoked];
  });
  const { code } = await runScript(api.url);
  assert.equal(code, 0);
  assert.deepEqual(
    api.requests.map((r) => `${r.method} ${r.url}`),
    [
      `GET /api/v4/projects/399/merge_requests/${MR_IID}/notes?per_page=100`,
      `DELETE /api/v4/projects/399/merge_requests/${MR_IID}/notes/7`,
      `POST /api/v4/projects/399/merge_requests/${MR_IID}/notes`,
    ]
  );
});

test('any other API failure still fails the job', async (t) => {
  const api = await startApi(t, (req) => (req.method === 'GET' ? [200, []] : [500, { message: 'boom' }]));
  const { code, stderr } = await runScript(api.url);
  assert.equal(code, 1);
  assert.match(stderr, /POST .* failed: 500/);
});

test('an accepted token posts the comment', async (t) => {
  const api = await startApi(t, (req) => (req.method === 'GET' ? [200, []] : [201, { id: 8 }]));
  const { code } = await runScript(api.url);
  assert.equal(code, 0);
  const post = api.requests.find((r) => r.method === 'POST');
  assert.match(JSON.parse(post.body).body, /^<!-- lighthouse-metrics-comment -->\n## 🚦 Lighthouse Results/);
});
