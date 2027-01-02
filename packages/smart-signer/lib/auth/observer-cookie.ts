/**
 * Names the signed-in account to server renders. Until the browser closes, or for `maxAgeS` seconds.
 */
export function writeObserverCookie(username: string, maxAgeS?: number): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  const lifetime = maxAgeS === undefined ? '' : `; max-age=${maxAgeS}`;
  document.cookie = `observer=${username}; path=/; SameSite=Lax${lifetime}${secure}`;
}

export function clearObserverCookie(): void {
  document.cookie = 'observer=; path=/; max-age=0';
}
