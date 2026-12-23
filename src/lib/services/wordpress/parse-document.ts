/*
  WordPress markup, parsed. In the browser this is the browser's own parser,
  whose documents are inert: nothing in them runs or loads until it is put on
  the page, and the scrubber runs before that. Tests in node get linkedom's
  DOMParser from ~/test/dom. The Worker never parses article markup (ADR 0012).
*/
export function parseDocument(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

/**
 * an element's text, with a space at each line break and around each block:
 * `textContent` joins the words either side
 */
export function textOf(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  for (const edge of copy.querySelectorAll(
    "br, p, h1, h2, h3, h4, h5, h6, li, dt, dd, pre, blockquote, th, td",
  )) {
    edge.before(" ");
    edge.after(" ");
  }
  return copy.textContent;
}
