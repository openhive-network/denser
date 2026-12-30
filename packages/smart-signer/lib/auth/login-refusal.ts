import createHttpError from 'http-errors';
import { ZodError } from 'zod';
import { isTransportError } from '@transaction/lib/wax-errors';

/** A refused login as the log shows it: the status answered and a reason that repeats nothing the client sent */
export interface LoginRefusal {
  status: number;
  reason: string;
}

/** The names of the login fields `error` is about, never its messages: zod's quote the value received */
function invalidFieldsReason(error: ZodError): string {
  const fields = new Set(error.issues.flatMap(({ path }) => path.slice(0, 1)));
  return fields.size > 0 ? `invalid_fields:${[...fields].join(',')}` : 'invalid_body';
}

/**
 * The status `apiHandler` answers `error`, thrown by the login route, with, and why: the fixed
 * `logReason` an http error was made with, the fields the schema refused, or for a 500 whether the
 * API node gave no usable answer.
 */
export function describeLoginRefusal(error: unknown): LoginRefusal {
  if (error instanceof ZodError) return { status: 400, reason: invalidFieldsReason(error) };
  if (createHttpError.isHttpError(error) && error.expose) {
    return { status: error.statusCode, reason: typeof error.logReason === 'string' ? error.logReason : 'refused' };
  }
  return { status: 500, reason: isTransportError(error) ? 'api_unavailable' : 'server_error' };
}
