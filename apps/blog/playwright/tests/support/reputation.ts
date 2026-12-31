import { expect } from '@playwright/test';

export interface IReputationReading {
  /** The reputation as the card shows it: "(45)". */
  shownText: string;
  /** The author's reputation of an API read made after the card was rendered. */
  apiReputation: number;
}

const reputationLabel = (reputation: number) => `(${Math.floor(reputation)})`;

/**
 * Expects a card to show the API's reputation, and returns the reading that did. A vote between the
 * render and the read changes the reputation, so after a mismatch the page is reloaded and read
 * again, at most `maxReloads` times. Rejects when the last reading still differs.
 */
export async function expectShownReputationToSettle<T extends IReputationReading>(
  read: () => Promise<T>,
  reload: () => Promise<void>,
  maxReloads: number
): Promise<T> {
  let reading = await read();
  for (let reloads = 0; reloads < maxReloads; reloads++) {
    if (reading.shownText.includes(reputationLabel(reading.apiReputation))) return reading;
    await reload();
    reading = await read();
  }
  expect(reading.shownText, `reputation shown vs API after ${maxReloads} reloads`).toContain(
    reputationLabel(reading.apiReputation)
  );
  return reading;
}
