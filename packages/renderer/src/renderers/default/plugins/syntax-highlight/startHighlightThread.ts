import {Worker} from 'node:worker_threads';
import type {StartHighlightThread} from './ThreadHighlighter';

/** Starts HighlightWorkerThread, a bundle entry of its own (`new Worker(new URL(…))`). */
export const startHighlightThread: StartHighlightThread = (workerData, transferList) =>
    new Worker(new URL('./HighlightWorkerThread.ts', import.meta.url), {workerData, transferList});
