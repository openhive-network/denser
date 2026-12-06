import badDomainList from './bad-domains';

// Base used to resolve relative links ("/@user", "#anchor") so that they get a harmless host.
const RELATIVE_BASE = 'https://relative.invalid/';

/** `host` without trailing dots. A loop, not /\.+$/: that expression takes quadratic time on a long run of dots. */
function stripTrailingDots(host: string): string {
    let end = host.length;
    while (end > 0 && host.charCodeAt(end - 1) === 0x2e) {
        end--;
    }
    return host.slice(0, end);
}

/**
 * Returns the host a browser will open for this URL, or null if the URL cannot be parsed.
 *
 * Uses the WHATWG URL parser (the same one browsers use), so the result is lowercase without
 * depending on the locale, full-width letters and dots are folded, percent-encoding is decoded and
 * non-ASCII names become punycode. A trailing dot is removed ("evil.com." opens "evil.com").
 *
 * @param url - absolute or relative URL
 * @param base - base for relative URLs
 */
export function urlHost(url: string, base: string = RELATIVE_BASE): string | null {
    try {
        return stripTrailingDots(new URL(url, base).hostname.toLowerCase());
    } catch {
        return null;
    }
}

/**
 * Normalizes a list of domains the same way as urlHost, so an entry written in Unicode also matches
 * its punycode form and the other way round.
 */
export function normalizeDomainList(domains: readonly string[]): Set<string> {
    const result = new Set<string>();
    for (const domain of domains) {
        const entry = domain.trim();
        if (!entry) continue;
        const host = urlHost(`https://${entry}/`);
        if (host) result.add(host);
    }
    return result;
}

/**
 * Is the host one of the domains, or a subdomain of one of them?
 * "a.evil.com" matches "evil.com"; "notevil.com" and "evil.com.example.org" do not.
 */
export function hostInList(host: string, domains: ReadonlySet<string>): boolean {
    let candidate = host;
    while (candidate) {
        if (domains.has(candidate)) return true;
        const dot = candidate.indexOf('.');
        if (dot === -1) return false;
        candidate = candidate.slice(dot + 1);
    }
    return false;
}

const badDomains = normalizeDomainList(badDomainList);

export class Phishing {
    /**
     * Does this URL lead to a listed domain (see bad-domains.ts)?
     * A URL that cannot be parsed counts as phishy: its destination cannot be checked.
     *
     * @param {string} questionableUrl
     * @returns {boolean}
     */
    public static looksPhishy = (questionableUrl: string): boolean => {
        const host = urlHost(questionableUrl);
        if (host === null) return true;
        return hostInList(host, badDomains);
    };
}
