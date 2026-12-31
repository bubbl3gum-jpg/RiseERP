/**
 * Dark-mode WCAG-AA contrast probe.
 *
 * Drives Puppeteer against the running dev server, logs in as test admin,
 * forces dark mode, walks every authenticated route, and reports computed-
 * style contrast offenders.
 *
 * Output:
 *   - stdout: deduped markdown table sorted by ratio asc.
 *   - scratch/contrast-offenders.json: full per-page list.
 *
 * Run: tsx scripts/contrast-probe.ts
 *
 * Assumes the dev server is already up (npm run dev). Will not start it.
 */
import puppeteer, { type Browser, type Page } from 'puppeteer';
import { writeFileSync, mkdirSync } from 'fs';
import { dirname, resolve } from 'path';

const BASE_URL = process.env.PROBE_BASE_URL || 'http://localhost:5001';
const ADMIN_EMAIL = process.env.PROBE_ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.PROBE_ADMIN_PASSWORD || '';

if (!ADMIN_PASSWORD || !ADMIN_EMAIL) {
  throw new Error("Set PROBE_ADMIN_EMAIL and PROBE_ADMIN_PASSWORD for an isolated test account.");
}

// Routes derived from client/src/App.tsx <Route> declarations.
// Pages that need a permission the admin lacks are still listed; admin has
// `admin:settings` and most reads, so everything below should render.
const ROUTES = [
  '/',
  '/sales-entry',
  '/settlements',
  '/stock-opname',
  '/transfers',
  '/virtual-inventory',
  '/price-lists',
  '/payment-methods',
  '/reference-sheet',
  '/discounts',
  '/document-templates',
  '/admin-settings',
  '/analytics',
  '/receivables',
  '/hr-letters',
  '/bazars',
];

// In-page probe — kept as a raw string so tsx/esbuild's __name() wrapper
// doesn't end up in the serialised function body (which would ReferenceError
// inside the browser realm).
const probeSrc = `(() => {
  const parseHsl = (s) => {
    const m = s.match(/hsla?\\(([^)]+)\\)/i);
    if (!m) return null;
    const parts = m[1].split(/[ ,/]+/).filter(Boolean).map(parseFloat);
    return { h: parts[0], s: parts[1], l: parts[2] };
  };
  const hslToRgb = (hsl) => {
    let { h, s, l } = hsl;
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
  };
  const lum = (rgb) => {
    const a = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  };
  const ratio = (rgb1, rgb2) => {
    const L1 = lum(rgb1), L2 = lum(rgb2);
    return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  };
  const toRgb = (str) => {
    if (!str) return null;
    if (str.startsWith('rgb')) {
      const nums = str.match(/[\\d.]+/g);
      if (!nums || nums.length < 3) return null;
      return [Number(nums[0]), Number(nums[1]), Number(nums[2])];
    }
    const h = parseHsl(str);
    return h ? hslToRgb(h) : null;
  };
  const findBg = (el) => {
    let n = el;
    while (n && n !== document.documentElement) {
      const bg = getComputedStyle(n).backgroundColor;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
      n = n.parentElement;
    }
    return getComputedStyle(document.body).backgroundColor;
  };
  const offenders = [];
  const seen = new Set();
  for (const el of Array.from(document.querySelectorAll('*'))) {
    const text = el.textContent && el.textContent.trim();
    if (!text || el.children.length > 0) continue;
    if (text.length < 1 || text.length > 200) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const fg = toRgb(cs.color);
    const bgStr = findBg(el);
    const bg = toRgb(bgStr);
    if (!fg || !bg) continue;
    const r = ratio(fg, bg);
    const px = parseFloat(cs.fontSize);
    const bold = parseInt(cs.fontWeight, 10) >= 700;
    const isLarge = px >= 24 || (px >= 18.66 && bold);
    const required = isLarge ? 3.0 : 4.5;
    if (r < required) {
      const cls = String(el.className || '').slice(0, 80);
      const key = cls + '|' + cs.color + '|' + cs.fontSize;
      if (seen.has(key)) continue;
      seen.add(key);
      offenders.push({
        url: location.pathname,
        tag: el.tagName.toLowerCase(),
        cls,
        text: text.slice(0, 40),
        color: cs.color,
        bg: bgStr,
        ratio: +r.toFixed(2),
        fontSize: cs.fontSize,
        weight: cs.fontWeight,
        required,
      });
    }
  }
  return offenders;
})()`;

async function login(page: Page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#username', { timeout: 10_000 });
  await page.type('#username', ADMIN_EMAIL);
  await page.type('#password', ADMIN_PASSWORD);
  // The SPA uses wouter (client-side routing); a real `navigation` event
  // never fires on login. Just click and poll for the URL change.
  await page.click('[data-testid="button-next"]');
  // App.tsx routes /login → Dashboard for authenticated users so pathname
  // can stay /login. Use the access-token + login-form-gone instead.
  await page.waitForFunction(
    () => !!localStorage.getItem('accessToken') && !document.querySelector('#username'),
    { timeout: 30_000, polling: 250 },
  );
}

async function setDarkMode(page: Page) {
  await page.evaluate(() => {
    localStorage.setItem('salesstock-theme', 'dark');
    document.documentElement.classList.add('dark');
    document.documentElement.classList.remove('light');
  });
  // A reload makes ThemeProvider re-read localStorage cleanly.
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'), { timeout: 5_000 });
}

async function probe(page: Page, route: string) {
  await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle0', timeout: 30_000 });
  // Give post-mount queries a beat to render content.
  await new Promise(r => setTimeout(r, 600));
  // eval the raw probe source in the browser realm; avoids esbuild __name()
  return page.evaluate(probeSrc as unknown as () => unknown[]) as Promise<Array<Record<string, unknown>>>;
}

async function main() {
  // Reuse pdfGenerator's sandbox toggle.
  const disableSandbox = process.env.PUPPETEER_DISABLE_SANDBOX === 'true';
  const args: string[] = ['--disable-dev-shm-usage', '--disable-gpu'];
  if (disableSandbox) args.push('--no-sandbox', '--disable-setuid-sandbox');

  let browser: Browser | null = null;
  try {
    browser = await puppeteer.launch({
      headless: true,
      args,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    page.on('pageerror', e => console.error(`  [pageerror] ${e.message}`));
    page.on('console', msg => {
      const t = msg.type();
      if (t === 'error' || t === 'warning') console.error(`  [console.${t}] ${msg.text().slice(0, 200)}`);
    });

    // Reachability sanity: error fast if the server is down.
    try {
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 10_000 });
    } catch (e) {
      console.error(`✗ Cannot reach ${BASE_URL} — is the dev server running?`);
      process.exit(2);
    }

    console.error(`→ logging in as ${ADMIN_EMAIL}`);
    await login(page);

    console.error('→ forcing dark mode');
    await setDarkMode(page);

    const all: Array<Record<string, unknown>> = [];
    for (const route of ROUTES) {
      try {
        const offenders = await probe(page, route);
        console.error(`  ${route.padEnd(22)} ${offenders.length} offender(s)`);
        all.push(...offenders);
      } catch (e: any) {
        console.error(`  ${route.padEnd(22)} ERROR: ${e?.message || e}`);
      }
    }

    // Dedupe by class + color + bg (token-level identity).
    const dedupKey = (o: any) => `${o.cls}|${o.color}|${o.bg}`;
    const groups = new Map<string, { rep: any; pages: Set<string>; count: number }>();
    for (const o of all) {
      const k = dedupKey(o);
      const g = groups.get(k);
      if (g) {
        g.pages.add(String(o.url));
        g.count++;
      } else {
        groups.set(k, { rep: o, pages: new Set([String(o.url)]), count: 1 });
      }
    }
    const dedup = Array.from(groups.values())
      .map(g => ({ ...g.rep, pages: Array.from(g.pages).sort(), occurrences: g.count }))
      .sort((a: any, b: any) => a.ratio - b.ratio);

    const outPath = resolve(process.cwd(), 'scratch', 'contrast-offenders.json');
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify({ generatedAt: new Date().toISOString(), total: all.length, deduped: dedup.length, all, dedup }, null, 2));
    console.error(`→ wrote ${outPath}`);

    // Markdown table
    if (dedup.length === 0) {
      console.log('Offenders: 0');
    } else {
      console.log(`Offenders: ${dedup.length} unique (${all.length} total across ${ROUTES.length} routes)\n`);
      console.log('| ratio | required | tag | text | color | bg | classes | pages |');
      console.log('|------:|---------:|-----|------|-------|-----|---------|-------|');
      for (const o of dedup as any[]) {
        const cls = String(o.cls || '').replace(/\|/g, '\\|').slice(0, 60);
        const text = String(o.text || '').replace(/\|/g, '\\|').slice(0, 32);
        const pages = (o.pages || []).join(', ');
        console.log(`| ${o.ratio} | ${o.required} | ${o.tag} | ${text} | ${o.color} | ${o.bg} | \`${cls}\` | ${pages} |`);
      }
    }
  } finally {
    if (browser) await browser.close();
  }
}

main().catch(e => {
  console.error('probe failed:', e);
  process.exit(1);
});
