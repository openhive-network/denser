import { createElement, type ComponentProps } from 'react';
import { Trans as TransOrg } from 'react-i18next';

type TransProps = ComponentProps<typeof TransOrg>;

const MARKUP_CHARACTERS = /[&<>]/g;
const MARKUP_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

function escapeMarkup(text: string): string {
  return text.replace(MARKUP_CHARACTERS, (character) => MARKUP_ENTITIES[character]);
}

function escapeValues(values: TransProps['values']): TransProps['values'] {
  if (!values) return values;
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? escapeMarkup(value) : value])
  );
}

/**
 * react-i18next's `Trans`, with its `values` kept as text. `Trans` interpolates the values and then parses the
 * whole string as markup, and interpolation does not escape (`I18N_INTERPOLATION`), so a value holding tags
 * (a post's author line, a community title) would become elements, or instances of a `components` entry.
 * String values are escaped here and `shouldUnescape` turns the entities back into text after parsing; only
 * the translation itself may hold tags.
 */
export function Trans(props: TransProps) {
  return createElement(TransOrg, { ...props, values: escapeValues(props.values), shouldUnescape: true });
}
