import type { Locator, Page, Response } from '@playwright/test';
import { isFromCompromisedAccount } from '../../../../../packages/ui/config/lists/compromised-accounts';
import { readJsonBody } from '../../../../../playwright/support/json-rpc';
import {
  describeNotificationMismatch,
  findRenderedAnswer,
  type NotificationAnswer,
  type NotificationRow,
  type ShownRow
} from './notificationMismatch';

// The page reads `lite.account_notifications` when its lite API set has a node serving it (the
// default node list includes one), else `bridge.account_notifications`; both answer in one shape.
const NOTIFICATIONS_METHODS = ['bridge.account_notifications', 'lite.account_notifications'];
const RENDER_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 250;

const readShownRows = (rows: Locator): Promise<ShownRow[]> =>
  rows.evaluateAll((elements) =>
    elements.map((element) => ({
      id: element.getAttribute('data-notification-id'),
      date: element.querySelector('time')?.getAttribute('datetime') ?? null,
      text: element.textContent ?? ''
    }))
  );

/**
 * The first-page notification answers the browser receives for `account`. Create it before the
 * navigation. The server reads the list as well, and its answer may differ, so the page is right
 * only once it shows one the browser received.
 */
export class NotificationAnswers {
  private readonly answers: NotificationAnswer[] = [];

  constructor(
    private readonly page: Page,
    private readonly account: string
  ) {
    page.on('response', (response) => void this.record(response));
  }

  /**
   * Waits until `rows` are exactly the rows of one answer, in its order, and returns that answer's
   * rows. Otherwise throws with the rows that differ from each answer.
   */
  async expectRenderedIn(rows: Locator): Promise<NotificationRow[]> {
    const deadline = Date.now() + RENDER_TIMEOUT_MS;
    for (;;) {
      const shown = await readShownRows(rows);
      const rendered = findRenderedAnswer(shown, this.answers);
      if (rendered) return rendered.rows;
      if (Date.now() >= deadline) throw new Error(describeNotificationMismatch(shown, this.answers));
      await this.page.waitForTimeout(POLL_INTERVAL_MS);
    }
  }

  private async record(response: Response) {
    const request = response.request();
    if (!request.postData()?.includes('account_notifications')) return;
    const { method, params } = request.postDataJSON();
    if (!NOTIFICATIONS_METHODS.includes(method) || params?.account !== this.account || params.last_id) return;

    const source = `${method} from ${new URL(response.url()).origin}`;
    try {
      const reply = await readJsonBody(response);
      if (!Array.isArray(reply.result)) throw new Error(`no list: ${JSON.stringify(reply.error ?? reply.result)}`);
      const received: NotificationRow[] = reply.result;
      // The page hides what a compromised account caused.
      this.answers.push({ source, rows: received.filter((row) => !isFromCompromisedAccount(row)) });
    } catch (error) {
      // Not fatal: the page then reads another node. It is part of the mismatch report.
      this.answers.push({ source, rows: [], failure: String(error) });
    }
  }
}
