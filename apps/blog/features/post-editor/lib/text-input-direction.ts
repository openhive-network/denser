const LETTER = /\p{L}/u;

/**
 * The `dir` of a one-line text field: `"auto"` once its value holds a letter, so the
 * text takes the direction of its first letter; otherwise undefined, so an empty field
 * (and its placeholder) keeps the UI direction. Browsers disagree on what `dir="auto"`
 * resolves to without a strong character.
 */
export function textInputDir(value: string | undefined): "auto" | undefined {
  return value && LETTER.test(value) ? "auto" : undefined;
}
