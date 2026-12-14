import type { Page } from '@playwright/test';

const FIXTURE_PROXY_PORT = 8200;

type Json = Record<string, unknown>;

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Makes the browser's API node answer `method` with the result `forge` rewrites, in place. Only the
 * page's requests are rewritten: the blog's server reads the fixture proxy as recorded, as it reads
 * the operator's nodes whatever node the browser uses. Register after `installBroadcastInterceptor`,
 * so this route is asked first. `forged()` counts the answers rewritten.
 */
async function forgeBrowserAnswers(
  page: Page,
  method: string,
  forge: (result: unknown) => void
): Promise<{ forged: () => number }> {
  let forged = 0;
  await page.route(
    (url) => url.hostname === 'localhost' && url.port === String(FIXTURE_PROXY_PORT),
    async (route) => {
      const body: unknown = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
      if (!isJson(body) || body.method !== method) return route.fallback();
      const response = await route.fetch();
      const answer: unknown = await response.json();
      if (isJson(answer)) {
        forge(answer.result);
        forged++;
      }
      await route.fulfill({ response, json: answer });
    }
  );
  return { forged: () => forged };
}

/**
 * The browser's `database_api.find_accounts` answers `account` with `forge` applied to its parsed
 * `posting_json_metadata`.
 */
export const forgeBrowserPostingMetadata = (page: Page, account: string, forge: (metadata: Json) => void) =>
  forgeBrowserAnswers(page, 'database_api.find_accounts', (result) => {
    const accounts = isJson(result) && Array.isArray(result.accounts) ? result.accounts : [];
    for (const entry of accounts) {
      if (!isJson(entry) || entry.name !== account || typeof entry.posting_json_metadata !== 'string') continue;
      const metadata: unknown = JSON.parse(entry.posting_json_metadata || '{}');
      if (!isJson(metadata)) continue;
      forge(metadata);
      entry.posting_json_metadata = JSON.stringify(metadata);
    }
  });

/** The browser's `bridge.get_discussion` answers the comment `author/permlink` with `forge` applied to its `json_metadata`. */
export const forgeBrowserCommentMetadata = (
  page: Page,
  author: string,
  permlink: string,
  forge: (metadata: Json) => void
) =>
  forgeBrowserAnswers(page, 'bridge.get_discussion', (result) => {
    const entry = isJson(result) ? result[`${author}/${permlink}`] : undefined;
    if (!isJson(entry)) return;
    const metadata = isJson(entry.json_metadata) ? entry.json_metadata : {};
    forge(metadata);
    entry.json_metadata = metadata;
  });

/** Makes the blog's `GET /api/<route>` fail, as when its server cannot reach the operator's nodes. */
export const failBlogRoute = (page: Page, route: 'posting-metadata' | 'comment-metadata') =>
  page.route(`**/api/${route}?*`, (request) =>
    request.fulfill({ status: 503, json: { error: { message: 'Service Unavailable' } } })
  );

/** The parsed `json_metadata` of a broadcast's first operation (a `comment_operation`). */
export function commentJsonMetadataOf(params: unknown): Json {
  const trx = isJson(params) && isJson(params.trx) ? params.trx : {};
  const operation = Array.isArray(trx.operations) ? trx.operations[0] : undefined;
  const value = isJson(operation) && isJson(operation.value) ? operation.value : {};
  const metadata: unknown = typeof value.json_metadata === 'string' ? JSON.parse(value.json_metadata) : null;
  return isJson(metadata) ? metadata : {};
}

/** The parsed `posting_json_metadata` of a broadcast's first operation (an `account_update2_operation`). */
export function postingJsonMetadataOf(params: unknown): Json {
  const trx = isJson(params) && isJson(params.trx) ? params.trx : {};
  const operation = Array.isArray(trx.operations) ? trx.operations[0] : undefined;
  const value = isJson(operation) && isJson(operation.value) ? operation.value : {};
  const metadata: unknown =
    typeof value.posting_json_metadata === 'string' ? JSON.parse(value.posting_json_metadata) : null;
  return isJson(metadata) ? metadata : {};
}
