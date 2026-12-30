/*
 * The client-chosen fields of the event and page-visit log lines. Each is printed only in its own
 * form, so that it cannot add a field or a line. Free of Node imports: the middleware runs this in
 * the Edge runtime.
 */

/** Printed for an address that is missing or is no IP address */
export const UNKNOWN_IP = 'unknown';
/** Printed for any other value that is missing or has not its field's form; no account can have this name */
export const NOT_PRINTED = 'n/a';

/** The longest IPv6 text (45 characters) with a zone of an interface name (`%` and 15 characters) */
const MAX_IP_LENGTH = 61;
const IPV4_PART = /^(?:0|[1-9][0-9]{0,2})$/;
const IPV6_GROUP = /^[0-9a-f]{1,4}$/i;
const IPV6_ZONE = /^[0-9a-z.:-]+$/i;
const IPV6_GROUPS = 8;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => IPV4_PART.test(part) && Number(part) <= 255);
}

function isIpv6(value: string): boolean {
  const zoneStart = value.indexOf('%');
  if (zoneStart !== -1 && !IPV6_ZONE.test(value.slice(zoneStart + 1))) return false;
  let address = zoneStart === -1 ? value : value.slice(0, zoneStart);

  // An IPv4 address at the end stands for the last two groups
  const tailStart = address.lastIndexOf(':') + 1;
  const tail = address.slice(tailStart);
  if (tail.includes('.')) {
    if (!isIpv4(tail)) return false;
    address = `${address.slice(0, tailStart)}0:0`;
  }

  const halves = address.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap((half) => (half === '' && halves.length === 2 ? [] : half.split(':')));
  if (!groups.every((group) => IPV6_GROUP.test(group))) return false;
  return halves.length === 2 ? groups.length < IPV6_GROUPS : groups.length === IPV6_GROUPS;
}

/** `ip` when it is an IP address as `isIP` of `node:net` has it, else `unknown` */
export function loggedIp(ip: string | undefined): string {
  if (!ip || ip.length > MAX_IP_LENGTH) return UNKNOWN_IP;
  return isIpv4(ip) || isIpv6(ip) ? ip : UNKNOWN_IP;
}

/** `sessionId` when it is a UUID, else `n/a` */
export function loggedSessionId(sessionId: string | undefined): string {
  return sessionId && UUID_PATTERN.test(sessionId) ? sessionId : NOT_PRINTED;
}
