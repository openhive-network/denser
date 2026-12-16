import * as path from 'path';
import {Worker} from 'node:worker_threads';
import type {StartHighlightThread} from './ThreadHighlighter';

const THREAD_ENTRY = path.join(__dirname, 'HighlightWorkerThread.ts');

/** Starts HighlightWorkerThread from its TypeScript source through ts-node, as the unit tests run. */
export const startTestHighlightThread: StartHighlightThread = (workerData, transferList) =>
    new Worker(`require('ts-node/register'); require(${JSON.stringify(THREAD_ENTRY)});`, {
        eval: true,
        workerData,
        transferList,
        env: {...process.env, TS_NODE_TRANSPILE_ONLY: 'true'}
    });
