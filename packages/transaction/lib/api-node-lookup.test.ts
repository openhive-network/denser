import dgram from 'node:dgram';
import dns, { type LookupAddress, type LookupOptions } from 'node:dns';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'mocha';
import { expect } from 'chai';
import {
  createApiNodeLookup,
  namesInHostsFile,
  type IAddressResolver,
  type TLookup
} from './api-node-lookup';

const API_HOST = 'api.example';

const dnsError = (code: string) => Object.assign(new Error(code), { code });

/** A resolver answering from `answers` per hostname (an Error rejects), recording its queries. */
const fakeResolver = (answers: Record<string, { v4?: string[] | Error; v6?: string[] | Error }>) => {
  const queries: string[] = [];
  const answer = async (list: string[] | Error | undefined) => {
    if (list instanceof Error) throw list;
    if (!list) throw dnsError(dns.NODATA);
    return list;
  };
  const resolver: IAddressResolver = {
    resolve4: (hostname) => {
      queries.push(`A ${hostname}`);
      return answer(answers[hostname]?.v4);
    },
    resolve6: (hostname) => {
      queries.push(`AAAA ${hostname}`);
      return answer(answers[hostname]?.v6);
    }
  };
  return { resolver, queries };
};

/** A fallback (`getaddrinfo`) answering 127.0.0.1, recording the names it was asked. */
const fakeFallback = () => {
  const asked: string[] = [];
  const fallback: TLookup = (hostname, options, callback) => {
    asked.push(hostname);
    if (typeof options === 'object' && options.all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
    else callback(null, '127.0.0.1', 4);
  };
  return { fallback, asked };
};

const lookupOf =
  (lookup: TLookup) =>
  (hostname: string, options: LookupOptions | number) =>
    new Promise<{ address: string | LookupAddress[]; family?: number }>((resolve, reject) => {
      lookup(hostname, options, (error, address, family) =>
        error ? reject(error) : resolve({ address, family })
      );
    });

describe('createApiNodeLookup', () => {
  it("resolves an API node's name through the resolver, IPv4 addresses first", async () => {
    const { resolver, queries } = fakeResolver({ [API_HOST]: { v4: ['10.0.0.1'], v6: ['fd00::1'] } });
    const { fallback, asked } = fakeFallback();
    const lookup = lookupOf(createApiNodeLookup(['API.example'], resolver, fallback));

    expect(await lookup(API_HOST, { all: true })).to.deep.equal({
      address: [
        { address: '10.0.0.1', family: 4 },
        { address: 'fd00::1', family: 6 }
      ],
      family: undefined
    });
    expect(await lookup(API_HOST, 0)).to.deep.equal({ address: '10.0.0.1', family: 4 });
    expect(await lookup(API_HOST, { family: 6 })).to.deep.equal({ address: 'fd00::1', family: 6 });
    expect(queries).to.deep.equal([
      `A ${API_HOST}`,
      `AAAA ${API_HOST}`,
      `A ${API_HOST}`,
      `AAAA ${API_HOST}`,
      `AAAA ${API_HOST}`
    ]);
    expect(asked).to.deep.equal([]);
  });

  it('answers the addresses of one family when the other has none', async () => {
    const { resolver } = fakeResolver({ [API_HOST]: { v6: ['fd00::1'] } });
    const lookup = lookupOf(createApiNodeLookup([API_HOST], resolver, fakeFallback().fallback));

    expect(await lookup(API_HOST, {})).to.deep.equal({ address: 'fd00::1', family: 6 });
  });

  it('leaves other names, and an API node name DNS does not know, to getaddrinfo', async () => {
    const { resolver, queries } = fakeResolver({
      [API_HOST]: { v4: dnsError(dns.NOTFOUND), v6: dnsError(dns.NOTFOUND) }
    });
    const { fallback, asked } = fakeFallback();
    const lookup = lookupOf(createApiNodeLookup([API_HOST], resolver, fallback));

    expect(await lookup('localhost', { all: true })).to.deep.equal({
      address: [{ address: '127.0.0.1', family: 4 }],
      family: undefined
    });
    expect(await lookup(API_HOST, 4)).to.deep.equal({ address: '127.0.0.1', family: 4 });
    expect(asked).to.deep.equal(['localhost', API_HOST]);
    expect(queries).to.deep.equal([`A ${API_HOST}`]);
  });

  it('leaves an API node name the hosts file maps to getaddrinfo, even when DNS knows it', async () => {
    const { resolver, queries } = fakeResolver({
      [API_HOST]: { v4: ['203.0.113.7'] },
      'other.example': { v4: ['10.0.0.2'] }
    });
    const { fallback, asked } = fakeFallback();
    const hostsFileNames = namesInHostsFile('127.0.0.1 localhost\n172.17.0.1\tAPI.example # host-gateway\n');
    const lookup = lookupOf(
      createApiNodeLookup([API_HOST, 'other.example'], resolver, fallback, hostsFileNames)
    );

    expect(await lookup(API_HOST, {})).to.deep.equal({ address: '127.0.0.1', family: 4 });
    expect(await lookup('other.example', 4)).to.deep.equal({ address: '10.0.0.2', family: 4 });
    expect(asked).to.deep.equal([API_HOST]);
    expect(queries).to.deep.equal(['A other.example']);
  });

  it("fails an API node's lookup when its DNS server stays silent, without asking getaddrinfo", async () => {
    // A DNS server that takes queries and never answers, as one did for an unresolvable node.
    const silent = dgram.createSocket('udp4');
    let received = 0;
    silent.on('message', () => {
      received += 1;
    });
    await new Promise<void>((resolve) => silent.bind(0, '127.0.0.1', resolve));
    try {
      const resolver = new dns.promises.Resolver({ timeout: 50, tries: 1 });
      resolver.setServers([`127.0.0.1:${(silent.address() as AddressInfo).port}`]);
      const { fallback, asked } = fakeFallback();
      const lookup = lookupOf(createApiNodeLookup([API_HOST], resolver, fallback));

      const error = await lookup(API_HOST, { all: true }).then(
        () => null,
        (failure: NodeJS.ErrnoException) => failure
      );
      expect(error?.code).to.equal(dns.TIMEOUT);
      expect(asked).to.deep.equal([]);
      expect(received).to.be.above(0);
    } finally {
      silent.close();
    }
  });
});

describe('namesInHostsFile', () => {
  it('lists every name of every mapping, lower-cased, skipping comments and blank lines', () => {
    const text = [
      '# The following lines are desirable for IPv6 capable hosts',
      '127.0.0.1\tlocalhost',
      '',
      '::1     ip6-localhost ip6-loopback',
      '  172.17.0.1  Denser.Example api.denser.example  # extra_hosts\r',
      '#10.0.0.9 commented.example'
    ].join('\n');

    expect([...namesInHostsFile(text)]).to.deep.equal([
      'localhost',
      'ip6-localhost',
      'ip6-loopback',
      'denser.example',
      'api.denser.example'
    ]);
  });
});
