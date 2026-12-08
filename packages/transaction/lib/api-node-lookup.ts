import dns, { type LookupAddress, type LookupOptions } from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('app');

/** The c-ares queries of `dns.Resolver` (`dns.promises.Resolver`), which run off libuv's threadpool. */
export interface IAddressResolver {
  resolve4(hostname: string): Promise<string[]>;
  resolve6(hostname: string): Promise<string[]>;
}

type TLookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number
) => void;

/** The shape of `dns.lookup` that `net.connect` (and so `fetch`) calls. */
export type TLookup = (hostname: string, options: LookupOptions | number, callback: TLookupCallback) => void;

/**
 * Answers DNS gave quickly that say the name is not in DNS (or no DNS server is reachable): the
 * name may still be in the hosts file or need a search domain, which only `getaddrinfo` reads.
 */
const NOT_IN_DNS = new Set<string>([dns.NOTFOUND, dns.NODATA, dns.REFUSED, dns.CONNREFUSED]);

const FAMILY_NAMES: Record<string, number> = { IPv4: 4, IPv6: 6 };

const familyOf = (options: LookupOptions | number): number => {
  const family = typeof options === 'number' ? options : options.family;
  return typeof family === 'string' ? (FAMILY_NAMES[family] ?? 0) : (family ?? 0);
};

const addressesOf = (query: Promise<string[]>, family: number): Promise<LookupAddress[]> =>
  query.then((list) => list.map((address) => ({ address, family })));

const resolveAddresses = async (
  resolver: IAddressResolver,
  hostname: string,
  family: number
): Promise<LookupAddress[]> => {
  const queries = [
    ...(family !== 6 ? [addressesOf(resolver.resolve4(hostname), 4)] : []),
    ...(family !== 4 ? [addressesOf(resolver.resolve6(hostname), 6)] : [])
  ];
  const settled = await Promise.allSettled(queries);
  const addresses = settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  if (addresses.length > 0) return addresses;
  const rejected = settled.find((result) => result.status === 'rejected');
  if (rejected?.status === 'rejected') throw rejected.reason;
  throw Object.assign(new Error(`no address of ${hostname}`), { code: dns.NODATA });
};

const isNotInDns = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && NOT_IN_DNS.has(error.code);

/** The names a hosts file (`/etc/hosts` format) maps to an address, lower-cased. */
export function namesInHostsFile(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split('\n')) {
    const [, ...lineNames] = line.replace(/#.*/, '').trim().split(/\s+/);
    lineNames.forEach((name) => names.add(name.toLowerCase()));
  }
  return names;
}

/**
 * A `dns.lookup` that resolves the names of `hosts` through `resolver` (IPv4 addresses first), so a
 * name whose DNS server never answers holds no thread of libuv's pool, where `getaddrinfo` runs and
 * which every other name's lookup waits for. A name of `hostsFileNames` (the hosts file maps it, and
 * only `getaddrinfo` reads that file), a name `resolver` finds not in DNS, and every other host, is
 * looked up by `fallback` (`getaddrinfo`). Any other failure of `resolver` (a timeout, SERVFAIL) is
 * the lookup's error.
 */
export function createApiNodeLookup(
  hosts: Iterable<string>,
  resolver: IAddressResolver,
  fallback: TLookup,
  hostsFileNames: ReadonlySet<string> = new Set()
): TLookup {
  const apiHosts = new Set(
    [...hosts].map((host) => host.toLowerCase()).filter((host) => !hostsFileNames.has(host))
  );
  return (hostname, options, callback) => {
    if (!apiHosts.has(hostname.toLowerCase())) return fallback(hostname, options, callback);
    const all = typeof options === 'object' && options.all === true;
    resolveAddresses(resolver, hostname, familyOf(options)).then(
      (addresses) => {
        if (all) return callback(null, addresses);
        const [{ address, family }] = addresses;
        callback(null, address, family);
      },
      (error: NodeJS.ErrnoException) => {
        if (isNotInDns(error)) return fallback(hostname, options, callback);
        callback(error, all ? [] : '');
      }
    );
  };
}

const hostOf = (node: string): string | null => {
  try {
    return new URL(node).hostname;
  } catch {
    return null;
  }
};

/** The hosts file `getaddrinfo` reads on this platform. */
const hostsFilePath = (): string =>
  process.platform === 'win32'
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
    : '/etc/hosts';

const readHostsFileNames = (): Set<string> => {
  const file = hostsFilePath();
  try {
    return namesInHostsFile(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    logger.warn(error, 'Cannot read the hosts file %s, resolving every API node name through DNS', file);
    return new Set();
  }
};

/**
 * Makes `dns.lookup`, which `fetch` connects through, resolve the names of `nodes` (the operator's
 * API nodes) through c-ares, see `createApiNodeLookup`. The names the hosts file maps when this is
 * called (e.g. a container's `extra_hosts`) stay on `getaddrinfo`, which honours that file. For the
 * server process only: the browser resolves names itself.
 */
export function installApiNodeLookup(nodes: readonly string[]): void {
  const hostsFileNames = readHostsFileNames();
  const named = nodes.map(hostOf).filter((host): host is string => host !== null);
  const inHostsFile = (host: string) => hostsFileNames.has(host.toLowerCase());
  const hosts = named.filter((host) => !inHostsFile(host));
  const pinned = named.filter(inHostsFile);
  if (pinned.length > 0) logger.info('Resolving API node names from the hosts file: %s', pinned.join(', '));
  if (hosts.length === 0) return;
  // The module's own lookup, taken before `dns.lookup` is replaced below.
  const original = dns.lookup;
  // One branch per overload of `dns.lookup`.
  const getaddrinfo: TLookup = (hostname, options, callback) =>
    typeof options === 'number'
      ? original(hostname, options, callback)
      : original(hostname, options, callback);
  const lookup = createApiNodeLookup(named, new dns.promises.Resolver(), getaddrinfo, hostsFileNames);
  Object.assign(dns, { lookup });
  logger.info('Resolving API node names off the threadpool: %s', hosts.join(', '));
}
