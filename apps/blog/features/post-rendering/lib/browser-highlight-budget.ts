import { HighlightBudget } from '@hive/renderer';

/**
 * How much code the browser highlights in one task, in all of the page's bodies rendered in it
 * together: those the server left partly plain, and those rendered here (edits, replies just
 * posted). 50 ms of highlighting keeps the task well within 100 ms of the main thread. Blocks left
 * once it is spent stay plain, until a render in a later task highlights them, as long as the
 * page has highlighting time left. The blocks and bytes bound only the code highlighted anew:
 * blocks served from the cache take neither, so a body rendered again keeps every block an
 * earlier task highlighted. A block that has twice outrun all of a task's time is skipped by
 * later tasks with no more time (skipsOutrunBlocks), so it no longer holds up the blocks after it.
 */
const MAX_HIGHLIGHTED_BLOCKS_PER_TASK = 100;
const MAX_HIGHLIGHTED_UTF8_BYTES_PER_TASK = 512 * 1024;
const MAX_HIGHLIGHT_MILLISECONDS_PER_TASK = 50;

/** The time the browser highlights in total on one page, over all of its tasks. */
const MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE = 2000;

/**
 * The editor's preview highlights the author's own text again on each keystroke: this much in a
 * task, whatever the time its page has spent.
 */
const MAX_HIGHLIGHT_MILLISECONDS_PER_PREVIEW_TASK = 50;

interface PageHighlightTime {
  pathname: string;
  spentMilliseconds: number;
}

interface TaskHighlightBudget {
  budget: HighlightBudget;
  maxMilliseconds: number;
  /** The page the time spent counts to; none for the preview. */
  page?: PageHighlightTime;
}

let page: PageHighlightTime | undefined;
const tasks: { page?: TaskHighlightBudget; preview?: TaskHighlightBudget } = {};

function getPage(): PageHighlightTime {
  const { pathname } = window.location;
  if (page?.pathname !== pathname) page = { pathname, spentMilliseconds: 0 };
  return page;
}

function createTask(preview: boolean): TaskHighlightBudget {
  if (preview) {
    const maxMilliseconds = MAX_HIGHLIGHT_MILLISECONDS_PER_PREVIEW_TASK;
    const budget = new HighlightBudget(Infinity, Infinity, maxMilliseconds, undefined, { skipsOutrunBlocks: true });
    return { budget, maxMilliseconds };
  }
  const taskPage = getPage();
  const maxMilliseconds = Math.min(
    MAX_HIGHLIGHT_MILLISECONDS_PER_TASK,
    MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE - taskPage.spentMilliseconds
  );
  const budget = new HighlightBudget(
    MAX_HIGHLIGHTED_BLOCKS_PER_TASK,
    MAX_HIGHLIGHTED_UTF8_BYTES_PER_TASK,
    maxMilliseconds,
    undefined,
    { limitsCachedBlocks: false, skipsOutrunBlocks: true }
  );
  return { budget, maxMilliseconds, page: taskPage };
}

const spentInTask = ({ budget, maxMilliseconds }: TaskHighlightBudget): number =>
  maxMilliseconds - budget.millisecondsLeft();

/**
 * The budget of the current task, shared by every body (or every preview) rendered in it: for the
 * page's bodies its time left, up to a task's. Dropped once the task's synchronous work is done,
 * its time spent counted to its page.
 */
function getTask(preview: boolean): TaskHighlightBudget {
  const key = preview ? 'preview' : 'page';
  const existing = tasks[key];
  if (existing) return existing;
  const task = createTask(preview);
  tasks[key] = task;
  queueMicrotask(() => {
    if (task.page) task.page.spentMilliseconds += spentInTask(task);
    tasks[key] = undefined;
  });
  return task;
}

const leftPlainBlocks = (budget: HighlightBudget): number => budget.timedOutBlocks + budget.refusedBlocks;

const hasPageTimeLeft = (task: TaskHighlightBudget): boolean =>
  !task.page || task.page.spentMilliseconds + spentInTask(task) < MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE;

/**
 * Runs `render`, which highlights code within the budget it is given: the current task's (see
 * getTask), the editor's `preview` with one of its own. `unfinished` when blocks stayed plain
 * because the task's time, blocks or bytes ran out, and the page has time left (always, for the
 * preview): a render in a later task, with a budget of its own, may highlight them.
 */
export function highlightWithinBrowserBudget<T>(
  preview: boolean,
  render: (budget: HighlightBudget) => T
): { result: T; unfinished: boolean } {
  const task = getTask(preview);
  const leftPlainBefore = leftPlainBlocks(task.budget);
  const result = render(task.budget);
  const leftPlain = leftPlainBlocks(task.budget) > leftPlainBefore;
  return { result, unfinished: leftPlain && hasPageTimeLeft(task) };
}
