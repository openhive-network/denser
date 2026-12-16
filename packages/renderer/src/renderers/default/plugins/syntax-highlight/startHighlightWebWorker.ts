import type {StartHighlightWebWorker} from './WebWorkerHighlighter';

/** Starts HighlightWebWorker, a bundle entry of its own (`new Worker(new URL(…))`). */
export const startHighlightWebWorker: StartHighlightWebWorker = () =>
    new Worker(new URL('./HighlightWebWorker.ts', import.meta.url), {type: 'module'});
