export interface NotificationRow {
  id: string | number;
  type: string;
  date: string;
  score: number;
  msg: string;
  url: string;
}

/** One answer to a notification read: `source` names its method and node, `failure` why it has no rows. */
export interface NotificationAnswer {
  source: string;
  rows: NotificationRow[];
  failure?: string;
}

/** A row as the page shows it. */
export interface ShownRow {
  id: string | null;
  date: string | null;
  text: string;
}

const describeShown = (row: ShownRow, index: number) =>
  `    shown at ${index}: id ${row.id}, ${row.date}, "${row.text}"`;

const describeReceived = (row: NotificationRow, index: number) =>
  `    answered at ${index}: id ${row.id}, ${row.type}, ${row.date}, score ${row.score}, "${row.msg}"`;

const isRendered = (shown: ShownRow[], { rows, failure }: NotificationAnswer) =>
  failure === undefined &&
  shown.length === rows.length &&
  rows.every((row, index) => String(row.id) === shown[index].id);

/** The latest answer whose rows are exactly the shown ones, in the same order. */
export const findRenderedAnswer = (shown: ShownRow[], answers: NotificationAnswer[]) =>
  answers.filter((answer) => isRendered(shown, answer)).at(-1);

function describeAnswer(shown: ShownRow[], { source, rows, failure }: NotificationAnswer): string[] {
  if (failure !== undefined) return [`  ${source} failed: ${failure}`];
  const shownIds = new Set(shown.map(({ id }) => id));
  const answeredIds = new Set(rows.map(({ id }) => String(id)));
  const differing = [
    ...shown.flatMap((row, index) =>
      row.id !== null && answeredIds.has(row.id) ? [] : [describeShown(row, index)]
    ),
    ...rows.flatMap((row, index) => (shownIds.has(String(row.id)) ? [] : [describeReceived(row, index)]))
  ];
  return [
    `  ${source} answered ${rows.length} rows; rows in only one of the two:`,
    ...(differing.length > 0 ? differing : ['    none, the order or a repeated row differs'])
  ];
}

/** Why no answer is the shown list: the repeated rows, and per answer the rows only one side has. */
export function describeNotificationMismatch(shown: ShownRow[], answers: NotificationAnswer[]): string {
  const repeated = shown.flatMap((row, index) =>
    shown.findIndex(({ id }) => id === row.id) < index ? [describeShown(row, index)] : []
  );
  return [
    `The page shows ${shown.length} notifications, which are not the rows of any of the ${answers.length} answers it received.`,
    ...(repeated.length > 0 ? ['  Shown more than once:', ...repeated] : []),
    ...answers.flatMap((answer) => describeAnswer(shown, answer))
  ].join('\n');
}
