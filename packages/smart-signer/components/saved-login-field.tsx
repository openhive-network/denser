/**
 * Names the login (`savedLoginName`) that the password of the form around it belongs to, for the
 * browser's password manager alone: it fills in and updates the entry of that name, and leaves the
 * account's others as they are. Rendered, not `hidden`, as not every browser reads a field that is.
 */
export function SavedLoginField({ name }: { name: string }) {
  return (
    <input
      type="text"
      name="username"
      autoComplete="username"
      value={name}
      readOnly
      tabIndex={-1}
      aria-hidden="true"
      className="sr-only"
      data-testid="saved-login-name"
    />
  );
}
