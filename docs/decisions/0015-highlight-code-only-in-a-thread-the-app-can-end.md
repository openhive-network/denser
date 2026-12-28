---
date: 2026-12-16
status: accepted
decision-makers: []
consulted: []
informed: []

id: DR-015
proposed_by: claude
area: packages/renderer/syntax-highlight
related_issues: [1988]
related_decisions: [DR-003, DR-012]
---

# Highlight code only in a thread the app can end

## Context and Problem Statement

Shiki's JavaScript regex engine runs the precompiled TextMate grammars as V8 regexes, and several of
those (Go, CSS, PHP, JavaScript/TypeScript) take exponential time in the length of one line. The
highlighting budgets (200 ms a server page, 10 ms a line) were checked between regex searches, so a
single search on an 80-character line held the blog's server process, or the reader's tab, for
minutes. Nothing in the thread running a regex can stop it.

## Considered Options

* Tokenize in a thread of its own and end the thread when a search outruns its time: a worker
  thread on the server, a Web Worker in the browser
* A regex engine whose single search can be bounded
* Keep highlighting in the rendering thread and remove the grammars found to stall

## Decision Outcome

Chosen option: **"Tokenize in a thread of its own and end it"**, because it bounds every grammar,
including expressions no checker could read, with the engine and grammars the blog already ships;
ending a thread (`Worker.terminate()`) stops a running V8 regex within a millisecond. Removing
grammars proves nothing for the rest, and no bounded engine was at hand for both Node and browsers.

* Server: `ThreadHighlighter` keeps the plugin's synchronous, line-at-a-time interface, so the
  server render and its budgets stay as they are. Each request to the thread (start a block,
  tokenize one line, give the HTML) waits with `Atomics.wait` for the line's time limit plus
  50 ms; past it, the thread is ended and another one started that loads the same grammars. Until
  it has, `hasLanguage` is false and blocks are served plain. A stopped block is cached plain and
  counted as timed out.
* Browser: the main thread never runs a grammar. `WebWorkerHighlighter` sends one block at a time
  to a Web Worker and ends it when the answer is 100 ms later than the block's time limit (1 s; 2 s
  a page); the plugin caches the worker's sanitized HTML and the next render serves it.
* The worker scripts are bundle entries (`new Worker(new URL(…, import.meta.url))`). As DR-012
  requires of a new worker, the blog gives the bundled worker scripts their own CSP
  (`script-src 'self'`), by the path the bundler emits them at
  (`/_next/static/chunks/turbopack-worker-*.js`) and whatever the request's headers, so a cache
  keyed by URL cannot keep a copy with the no-script baseline (#2089). A missing name there answers
  a non-HTML 404 in a production build. A fixture spec checks the name a real build emits against
  the rule.
* `REACT_APP_CODE_HIGHLIGHTING_ENABLED=no` turns highlighting off without a code change: no fence
  language resolves to a grammar, the server starts no thread, the browser no worker.

### Consequences

* Good, because no code block can hold a server render longer than its budget plus about 50 ms,
  nor block the reader's main thread; every grammar is covered, the ones not yet known to stall too.
* Good, because the browser highlights costly grammars (C++) it used to leave plain, and the
  main-thread task budgets, grammar warm-up slices and their tuning are gone.
* Bad, because every highlighting change now crosses a thread boundary: the server's
  `ThreadHighlighter` protocol, the Web Worker protocol, and their bundle entries must be kept in
  step, and code a worker runs cannot reach the app's main-thread state.
* Bad, because a server render waits synchronously (`Atomics.wait`) on the highlight thread, and
  after each stop the blocks of every page stay plain while the new thread loads its grammars
  (about a second in the unit tests). A body that stalls the grammar is cached plain, so repeating
  it costs nothing.
* Bad, because the server holds a second V8 isolate with Shiki and every grammar loaded.
