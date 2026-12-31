import puppeteer, { type Browser } from 'puppeteer';
import { htmlEscape, SafeHtml } from './security';

interface PdfOptions {
  paperSize?: string;
  orientation?: string;
  marginTop?: number;
  marginBottom?: number;
  marginLeft?: number;
  marginRight?: number;
}

// ---------------------------------------------------------------------------
// Whitelist of legal paperSize / orientation values (audit finding M)
// Free-form values from request bodies are no longer allowed.
// ---------------------------------------------------------------------------
const ALLOWED_PAPER_SIZES = new Set(['A4', 'A5', 'A3', 'Letter', 'Legal', 'Tabloid']);
const ALLOWED_ORIENTATIONS = new Set(['portrait', 'landscape']);

function sanitisePaperSize(input?: string): string {
  if (input && ALLOWED_PAPER_SIZES.has(input)) return input;
  return 'A4';
}
function sanitiseOrientation(input?: string): 'portrait' | 'landscape' {
  if (input && ALLOWED_ORIENTATIONS.has(input)) return input as 'portrait' | 'landscape';
  return 'portrait';
}
function clampMargin(input: number | undefined, fallback: number): number {
  const n = typeof input === 'number' && Number.isFinite(input) ? input : fallback;
  return Math.max(0, Math.min(100, n));
}

// ---------------------------------------------------------------------------
// HTML-escaping template engine (audit finding C-02)
// All {{var}} substitutions are HTML-escaped by default. To intentionally
// emit HTML (e.g. an admin-authored template fragment, or a SafeHtml-wrapped
// signature data URL), wrap the value in safeHtml() / SafeHtml.
// ---------------------------------------------------------------------------
function escape(value: unknown): string {
  if (value instanceof SafeHtml) return value.html;
  return htmlEscape(value);
}

function renderTemplate(template: string, data: Record<string, any>): string {
  let result = template;

  // {{#key}}...{{/key}} — repeating section.
  const blockRegex = /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
  result = result.replace(blockRegex, (_, key, blockContent) => {
    const items = data[key];
    if (Array.isArray(items)) {
      return items.map((item: Record<string, any>) => {
        let row = blockContent;
        // Per-item placeholders — escape values.
        for (const [k, v] of Object.entries(item)) {
          row = row.replace(new RegExp(`\\{\\{${escapeRegExp(k)}\\}\\}`, 'g'), escape(v));
        }
        return row;
      }).join('');
    }
    if (items) return blockContent;
    return '';
  });

  // {{^key}}...{{/key}} — inverted section.
  const invertedBlockRegex = /\{\{\^(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
  result = result.replace(invertedBlockRegex, (_, key, blockContent) => {
    const value = data[key];
    if (!value || (Array.isArray(value) && value.length === 0)) return blockContent;
    return '';
  });

  // Top-level {{var}} substitutions — escape values.
  for (const [key, value] of Object.entries(data)) {
    if (value instanceof SafeHtml) {
      result = result.replace(new RegExp(`\\{\\{${escapeRegExp(key)}\\}\\}`, 'g'), value.html);
      continue;
    }
    if (typeof value !== 'object' || value === null) {
      result = result.replace(new RegExp(`\\{\\{${escapeRegExp(key)}\\}\\}`, 'g'), escape(value));
    }
  }

  return result;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Concurrency cap + browser reuse (audit finding H-06)
// One headless Chrome shared across requests; max N pages in flight.
// ---------------------------------------------------------------------------
const MAX_CONCURRENT = Math.max(1, parseInt(process.env.PDF_MAX_CONCURRENCY || '2', 10));
let inFlight = 0;
const queue: Array<() => void> = [];
function acquire(): Promise<void> {
  return new Promise((resolve) => {
    const tryRun = () => {
      if (inFlight < MAX_CONCURRENT) {
        inFlight++;
        resolve();
      } else {
        queue.push(tryRun);
      }
    };
    tryRun();
  });
}
function release() {
  inFlight = Math.max(0, inFlight - 1);
  const next = queue.shift();
  if (next) next();
}

let sharedBrowser: Browser | null = null;
let browserStarting: Promise<Browser> | null = null;

async function getBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.connected) return sharedBrowser;
  if (browserStarting) return browserStarting;

  // --no-sandbox is retained behind an explicit env opt-in (audit finding C-03).
  // In production deployments use a Chromium image that ships with user-namespace
  // support and DO NOT set PUPPETEER_DISABLE_SANDBOX=true.
  const disableSandbox = process.env.PUPPETEER_DISABLE_SANDBOX === 'true';
  const args: string[] = [
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-pings',
    '--disable-extensions',
    '--disable-features=Translate',
  ];
  if (disableSandbox) {
    args.push('--no-sandbox', '--disable-setuid-sandbox');
    if (process.env.NODE_ENV === 'production') {
      // eslint-disable-next-line no-console
      console.warn('[pdfGenerator] PUPPETEER_DISABLE_SANDBOX=true in production — running Chromium without a sandbox is dangerous.');
    }
  }

  browserStarting = puppeteer.launch({
    headless: true,
    args,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
  }).then((b) => {
    sharedBrowser = b;
    b.on('disconnected', () => {
      sharedBrowser = null;
    });
    return b;
  }).finally(() => {
    browserStarting = null;
  });
  return browserStarting;
}

const PAGE_TIMEOUT_MS = Math.max(2000, parseInt(process.env.PDF_TIMEOUT_MS || '15000', 10));

export async function generatePdfFromTemplate(
  headerHtml: string,
  bodyHtml: string,
  footerHtml: string,
  cssStyles: string,
  data: Record<string, any>,
  options: PdfOptions = {},
): Promise<Buffer> {
  const renderedHeader = renderTemplate(headerHtml || '', data);
  const renderedBody = renderTemplate(bodyHtml || '', data);
  const renderedFooter = renderTemplate(footerHtml || '', data);
  const renderedCss = renderTemplate(cssStyles || '', data);

  const paperSize = sanitisePaperSize(options.paperSize);
  const orientation = sanitiseOrientation(options.orientation);
  const mt = clampMargin(options.marginTop, 20);
  const mr = clampMargin(options.marginRight, 20);
  const mb = clampMargin(options.marginBottom, 20);
  const ml = clampMargin(options.marginLeft, 20);

  const fullHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';">
  <style>
    ${renderedCss}
    @page {
      size: ${paperSize} ${orientation};
      margin: ${mt}mm ${mr}mm ${mb}mm ${ml}mm;
    }
  </style>
</head>
<body>
  ${renderedHeader}
  ${renderedBody}
  ${renderedFooter}
</body>
</html>`;

  await acquire();
  let page: any = null;
  try {
    const browser = await getBrowser();
    page = await browser.newPage();
    page.setDefaultNavigationTimeout(PAGE_TIMEOUT_MS);
    page.setDefaultTimeout(PAGE_TIMEOUT_MS);

    // Strict request allowlist (audit finding H-05): only data: URLs and the
    // initial about:blank for setContent are permitted. http(s), file://,
    // blob://, javascript: and everything else is aborted.
    await page.setRequestInterception(true);
    page.on('request', (request: any) => {
      const url = String(request.url() || '');
      if (url.startsWith('data:image/')) {
        request.continue();
        return;
      }
      if (url === 'about:blank' || url.startsWith('about:')) {
        request.continue();
        return;
      }
      request.abort();
    });

    await page.setContent(fullHtml, { waitUntil: 'load', timeout: PAGE_TIMEOUT_MS });

    const pdfBuffer = await page.pdf({
      format: paperSize as any,
      landscape: orientation === 'landscape',
      printBackground: true,
      timeout: PAGE_TIMEOUT_MS,
      margin: {
        top: `${mt}mm`,
        bottom: `${mb}mm`,
        left: `${ml}mm`,
        right: `${mr}mm`,
      },
    });

    return Buffer.from(pdfBuffer);
  } finally {
    if (page) {
      try { await page.close({ runBeforeUnload: false }); } catch { /* ignore */ }
    }
    release();
  }
}

export function formatCurrencyIDR(value: number | string): string {
  const num = typeof value === 'string' ? parseFloat(value) || 0 : value;
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(num);
}

export { renderTemplate };
