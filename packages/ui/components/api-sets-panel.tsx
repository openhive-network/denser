'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiSetsComponent, type ApiSetsLabels } from '@hiveio/healthchecker-component';
import type { ApiSetEngine } from '@hiveio/healthchecker-component/engine';
import { getBrowserApiSetEngine } from '@transaction/lib/api-sets/browser';
import { getBrowserConnectivity } from '@transaction/lib/connectivity';
import type { TApiSetChecks } from '@transaction/lib/api-sets/definitions';
import { getBrowserApiSetsConfig } from '@ui/config/browser-api-sets';
import { withTranslatedReasons } from '@ui/lib/api-sets-reasons';
import { createApiSetsSelectionStorage } from '@ui/lib/api-sets-storage';
import type { TApiSetTitles } from '@ui/lib/api-set-titles';
import { Button } from '@ui/components/button';

interface IApiSetsPanelProps {
  /** The server engine's node health, so the panel starts from the server's view. */
  snapshot: unknown;
  /** Builds the sets' health checks, run while the nodes are being checked. */
  createChecks?: () => Promise<TApiSetChecks>;
  checkLabel: string;
  stopLabel: string;
  /** Says that only the listed nodes can be chosen: the panel offers no custom nodes. */
  catalogOnlyNote: string;
  /** The package component's text in the app's language (`translateApiSetsLabels`). */
  labels: Partial<ApiSetsLabels>;
  /** The tab titles in the app's language (`translateApiSetTitles`). */
  setTitles: TApiSetTitles;
  /** A node's `reason` in the app's language (`translateNodeReason`). */
  translateReason: (reason: string) => string;
}

/**
 * The package component always renders its "Add Custom Node" form and has no option to leave it
 * out: the browser engine refuses custom nodes (see `getBrowserApiSetEngine`), so the form is
 * hidden, found by its URL input's test id (the form wraps the input's row) rather than by its place.
 */
const HIDE_CUSTOM_NODE_FORM = '[&_div:has(>div>[data-testid=api-address-input])]:hidden';

/**
 * The package's buttons (its set tabs among them) keep their text on one line at a fixed height, so a
 * long translated set title runs off a phone screen: they wrap instead and grow with their text.
 */
const WRAP_BUTTON_TEXT = '[&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal [&_button]:text-center';

/**
 * One tab per API set with its ranked nodes, where the user picks a node per set (or for every set
 * it serves) or keeps the automatic choice. Nodes are probed only while the user has the check on.
 */
export function ApiSetsPanel({
  snapshot,
  createChecks,
  checkLabel,
  stopLabel,
  catalogOnlyNote,
  labels,
  setTitles,
  translateReason
}: IApiSetsPanelProps) {
  const [engine, setEngine] = useState<ApiSetEngine>();
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const create = async () => {
      const checks = await createChecks?.();
      if (cancelled) return;
      const config = getBrowserApiSetsConfig();
      const storage = createApiSetsSelectionStorage(config.nodes);
      setEngine(getBrowserApiSetEngine({ config, storage, snapshot, checks }));
    };
    void create();
    return () => {
      cancelled = true;
    };
  }, [snapshot, createChecks]);

  useEffect(() => () => engine?.stop(), [engine]);

  // Offline every probe fails: probing pauses until the connection is back.
  useEffect(() => {
    const connectivity = getBrowserConnectivity();
    if (!engine || !checking || !connectivity) return;
    return connectivity.onChange((connected) => {
      if (connected) void engine.start();
      else engine.stop();
    });
  }, [engine, checking]);

  const toggleChecking = useCallback(() => {
    if (!engine) return;
    if (checking) engine.stop();
    else void engine.start();
    setChecking(!checking);
  }, [engine, checking]);

  const shownEngine = useMemo(
    () => engine && withTranslatedReasons(engine, translateReason),
    [engine, translateReason]
  );

  if (!shownEngine) return null;
  return (
    <div className="flex flex-col gap-2">
      <Button className="self-center" onClick={toggleChecking} data-testid="api-sets-check-toggle">
        {checking ? stopLabel : checkLabel}
      </Button>
      <div data-testid="api-sets-component">
        <ApiSetsComponent
          className={`m-4 ${HIDE_CUSTOM_NODE_FORM} ${WRAP_BUTTON_TEXT}`}
          engine={shownEngine}
          labels={labels}
          setTitles={setTitles}
        />
      </div>
      <p className="text-muted-foreground m-4 text-sm" data-testid="api-sets-catalog-only">
        {catalogOnlyNote}
      </p>
    </div>
  );
}
