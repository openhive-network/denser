import type { TFunction } from 'i18next';
import type { ApiSetEngine } from '@hiveio/healthchecker-component/engine';
import { parseNodeReason, type TNodeReasonCode } from '@transaction/lib/api-sets/reasons';
import { formatDateTime } from '@ui/lib/locale-format';

type TReasonText = (t: TFunction, detail: string, locale: string) => string;

const REASON_TEXTS: Readonly<Record<TNodeReasonCode, TReasonText>> = {
  other_api_set_url: (t) => t('api_sets.reasons.other_api_set_url'),
  not_fyp_url: (t) => t('api_sets.reasons.not_fyp_url'),
  no_backend: (t, answer) => t('api_sets.reasons.no_backend', { answer }),
  method_not_found: (t) => t('api_sets.reasons.method_not_found'),
  api_not_found: (t) => t('api_sets.reasons.api_not_found'),
  calls_failed: (t) => t('api_sets.reasons.calls_failed'),
  not_probed_before: (t, until, locale) =>
    t('api_sets.reasons.not_probed_before', { time: formatDateTime(until, locale, 'dateTime') }),
  check_failed: (t, request) => t('api_sets.reasons.check_failed', { request })
};

/**
 * An engine's `reason` in the app's language: the `api_sets.reasons` keys of both apps for a reason
 * of denser's own, and a node's own text as it came.
 */
export function translateNodeReason(t: TFunction, locale: string, reason: string): string {
  const parsed = parseNodeReason(reason);
  return parsed ? REASON_TEXTS[parsed.code](t, parsed.detail, locale) : reason;
}

/**
 * `engine` with the reasons of its `rankings` passed through `translate`, for the package component,
 * which prints a reason as it is. Everything else is `engine` itself, run on it: its events come from
 * an `EventTarget`, which rejects any other receiver.
 */
export function withTranslatedReasons(
  engine: ApiSetEngine,
  translate: (reason: string) => string
): ApiSetEngine {
  const rankings: ApiSetEngine['rankings'] = (setId) =>
    engine
      .rankings(setId)
      .map((ranking) => (ranking.reason ? { ...ranking, reason: translate(ranking.reason) } : ranking));
  return new Proxy(engine, {
    get(target, property) {
      if (property === 'rankings') return rankings;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}
