import sanitize from 'sanitize-html';
import type { JsonMetadata } from '@hive/common-hiveio-packages/wax';
import remarkableStripper, { BLOCK_BREAK } from './remmarkable-stripper.ts';

const MAX_SUMMARY_LENGTH = 200;
// Ends a block in a way that already separates it from the next: sentence punctuation (ASCII or
// full-width) or a comma, optionally followed by closing quotes or brackets.
const SENTENCE_END = /[.!?:;…,。！？：；，]['"’”)\]」』]*$/;
// An image or link whose `(url` has no closing parenthesis, which markdown leaves as literal text;
// the URL must run to whitespace, a block break or the end, so a closed one (in a code span) stays.
const UNCLOSED_IMAGE_OR_LINK = /(!?)\[([^\]\n]*)\]\([^\s)\u001e]*(?=[\s\u001e]|$)/g;

function extractBodySummary(body: string, stripQuotes = false) {
  let desc = body;

  if (stripQuotes) desc = desc.replace(/^\s*>[\s\S]*?.*\s*/g, '');
  desc = desc.replaceAll(BLOCK_BREAK, '');
  desc = remarkableStripper.render(desc); // render markdown to html
  desc = sanitize(desc, { allowedTags: [] }); // remove all html, leaving text
  desc = unescapeSanitizedText(desc);
  desc = desc.replace(UNCLOSED_IMAGE_OR_LINK, (_match, bang: string, text: string) => (bang ? '' : text));

  // Strip any raw URLs from preview text
  desc = desc.replace(/https?:\/\/[^\s]+/g, '');

  desc = joinBlocks(desc.split(BLOCK_BREAK).map((block) => block.replace(/[^\S\n]+/g, ' ').trim()));

  // Grab only the first line (not working as expected. does rendering/sanitizing strip newlines?)
  desc = desc.trim().split('\n')[0].trim();

  if (desc.length > MAX_SUMMARY_LENGTH) {
    desc = desc.substring(0, MAX_SUMMARY_LENGTH).trim();

    // Truncate, remove the last (likely partial) word (along with random punctuation), and add ellipses
    desc = desc
      .substring(0, 180)
      .trim()
      .replace(/[,!?]?\s+[^\s]+$/, '…');
  }

  return desc;
}

// Ends each block that isn't already a sentence with a period, so headings and list items don't run on.
function joinBlocks(blocks: string[]) {
  return blocks
    .filter(Boolean)
    .map((block, i, nonEmpty) => (i === nonEmpty.length - 1 || SENTENCE_END.test(block) ? block : `${block}.`))
    .join(' ');
}

// Some clients write a whole markdown body into the description; a card must still show a short line.
function isMalformedDescription(description: string) {
  return description.includes('\n') || description.length > MAX_SUMMARY_LENGTH;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * The text a post card shows: the metadata description or summary, whichever is first a non-empty
 * string, else the first line of the body as plain text. A multi-line or over-long description is
 * cleaned like a body, falling back to the body when nothing remains. Renders markdown with Remarkable, so client code must load this module lazily.
 */
export function getPostSummary(jsonMetadata: JsonMetadata, body: string, stripQuotes = false) {
  // json_metadata is client-written JSON, so the declared string types are not guaranteed at runtime.
  const shortDescription = nonEmptyString(jsonMetadata?.description) ?? nonEmptyString(jsonMetadata?.summary);

  if (!shortDescription) {
    return extractBodySummary(body, stripQuotes);
  }

  if (!isMalformedDescription(shortDescription)) {
    return shortDescription;
  }

  return extractBodySummary(shortDescription, stripQuotes) || extractBodySummary(body, stripQuotes);
}

// sanitize-html's parser decodes every entity (the HTML5 named set and numeric ones), then escapes
// only these three characters back in the text it emits, so reversing them decodes the text once.
const SANITIZED_ESCAPES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };

const unescapeSanitizedText = (text: string) => text.replace(/&(?:amp|lt|gt);/g, (entity) => SANITIZED_ESCAPES[entity]);
