/**
 * Open a new window for printing an existing rendered DOM subtree.
 *
 * Audit ID: M-07. Replaces the previous
 *   `printWindow.document.write(`...${el.innerHTML}...`)`
 * pattern, which sent strings through the new window's HTML parser. Three
 * concrete attack surfaces are removed:
 *   1. Title interpolation (`${selectedLetter?.letterNumber}`) — now set via
 *      `textContent` so it is never parsed as HTML.
 *   2. The print stylesheet — now set via `textContent` of a `<style>` node.
 *   3. Body content — deep-cloned from the already-rendered React DOM via
 *      `Document.importNode(sourceEl, true)`, so React's per-render escaping
 *      carries over and no HTML string is ever reparsed.
 */
export function openPrintWindow(opts: {
  sourceEl: Element;
  title: string;
  styles: string;
  delayMs?: number;
}): void {
  const { sourceEl, title, styles, delayMs = 300 } = opts;
  const printWindow = window.open("", "_blank");
  if (!printWindow) return;

  const doc = printWindow.document;
  doc.documentElement.lang = "en";

  const titleEl = doc.createElement("title");
  titleEl.textContent = title;
  doc.head.appendChild(titleEl);

  const styleEl = doc.createElement("style");
  styleEl.textContent = styles;
  doc.head.appendChild(styleEl);

  doc.body.appendChild(doc.importNode(sourceEl, true));

  printWindow.focus();
  setTimeout(() => printWindow.print(), delayMs);
}
