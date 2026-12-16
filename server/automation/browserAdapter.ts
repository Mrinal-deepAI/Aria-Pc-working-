import { chromium, type BrowserContext, type Page } from 'playwright-core';
import path from 'path';
import fs from 'fs';

const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
];

function findChromePath(): string {
  for (const p of CHROME_PATHS) {
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error('Google Chrome executable not found on this machine.');
}

let context: BrowserContext | null = null;
let activePage: Page | null = null;

async function ensureBrowser(): Promise<{ context: BrowserContext; page: Page }> {
  if (context) {
    try {
      const pages = context.pages();
      if (pages.length > 0) {
        if (!activePage || activePage.isClosed()) {
          activePage = pages[pages.length - 1];
        }
        return { context, page: activePage };
      }
    } catch {
      context = null;
      activePage = null;
    }
  }

  const profileDir = path.resolve(process.cwd(), 'data', 'chrome-profile');
  if (!fs.existsSync(profileDir)) {
    fs.mkdirSync(profileDir, { recursive: true });
  }

  const executablePath = findChromePath();
  context = await chromium.launchPersistentContext(profileDir, {
    executablePath,
    headless: false,
    viewport: null,
    args: ['--start-maximized', '--no-first-run', '--no-default-browser-check'],
  });

  context.on('close', () => {
    context = null;
    activePage = null;
  });

  const pages = context.pages();
  activePage = pages.length > 0 ? pages[0] : await context.newPage();
  return { context, page: activePage };
}

export async function browserOpenUrl(url: string): Promise<{ ok: boolean; title: string; url: string; message: string }> {
  const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const { page } = await ensureBrowser();
  await page.bringToFront();
  await page.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 25000 });
  const title = await page.title();
  return { ok: true, title, url: page.url(), message: `Opened ${page.url()} ("${title}") in Google Chrome.` };
}

export async function browserGoogleSearch(query: string): Promise<{
  ok: boolean;
  query: string;
  results: Array<{ title: string; url: string; snippet: string }>;
  message: string;
}> {
  const { page } = await ensureBrowser();
  await page.bringToFront();
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForTimeout(1200);

  const results = await page.evaluate(() => {
    const items: Array<{ title: string; url: string; snippet: string }> = [];
    const blocks = document.querySelectorAll('div.g, div[data-sokoban-container]');
    for (const b of Array.from(blocks).slice(0, 10)) {
      const h3 = b.querySelector('h3');
      const a = b.querySelector('a');
      if (h3 && a && a.getAttribute('href')) {
        const href = a.getAttribute('href') || '';
        if (href.startsWith('http')) {
          items.push({
            title: h3.textContent?.trim() || '',
            url: href,
            snippet: (b.textContent || '').replace(h3.textContent || '', '').trim().slice(0, 260),
          });
        }
      }
    }
    return items;
  });

  return {
    ok: true,
    query,
    results,
    message: `Searched Google for "${query}" (${results.length} results extracted).`,
  };
}

export async function browserReadPage(): Promise<{
  ok: boolean;
  title: string;
  url: string;
  content: string;
  links: Array<{ text: string; href: string }>;
}> {
  const { page } = await ensureBrowser();
  const title = await page.title();
  const url = page.url();
  const data = await page.evaluate(() => {
    const text = (document.body?.innerText || '').replace(/\s+\n/g, '\n').trim().slice(0, 8000);
    const links = Array.from(document.querySelectorAll('a[href]'))
      .map((a) => ({
        text: (a.textContent || '').trim().slice(0, 80),
        href: (a as HTMLAnchorElement).href,
      }))
      .filter((l) => l.text && l.href.startsWith('http'))
      .slice(0, 25);
    return { text, links };
  });

  return { ok: true, title, url, content: data.text, links: data.links };
}

export async function browserClick(target: string): Promise<{ ok: boolean; message: string }> {
  const { page } = await ensureBrowser();
  await page.bringToFront();
  try {
    // Try CSS selector first, then visible text
    const bySelector = page.locator(target).first();
    if ((await bySelector.count()) > 0) {
      await bySelector.click({ timeout: 5000 });
      return { ok: true, message: `Clicked element "${target}".` };
    }
  } catch {
    // fallback to text
  }

  try {
    await page.getByText(target, { exact: false }).first().click({ timeout: 5000 });
    return { ok: true, message: `Clicked text "${target}".` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Could not click "${target}": ${msg}` };
  }
}

export async function browserFillForm(
  fields: Array<{ selectorOrLabel: string; value: string }>,
  submitSelectorOrText?: string
): Promise<{ ok: boolean; message: string }> {
  const { page } = await ensureBrowser();
  await page.bringToFront();
  const filled: string[] = [];

  for (const field of fields) {
    let done = false;
    try {
      const loc = page.locator(field.selectorOrLabel).first();
      if ((await loc.count()) > 0) {
        await loc.fill(field.value, { timeout: 4000 });
        done = true;
      }
    } catch {
      // try label/placeholder
    }
    if (!done) {
      try {
        await page.getByLabel(field.selectorOrLabel, { exact: false }).first().fill(field.value, { timeout: 4000 });
        done = true;
      } catch {
        try {
          await page.getByPlaceholder(field.selectorOrLabel, { exact: false }).first().fill(field.value, { timeout: 4000 });
          done = true;
        } catch {
          // ignore
        }
      }
    }
    if (done) filled.push(field.selectorOrLabel);
  }

  if (submitSelectorOrText) {
    const clickRes = await browserClick(submitSelectorOrText);
    return {
      ok: filled.length > 0 && clickRes.ok,
      message: `Filled fields [${filled.join(', ')}] and ${clickRes.message}`,
    };
  }

  return { ok: filled.length > 0, message: `Filled fields: ${filled.join(', ') || 'none matched'}.` };
}

export async function browserUploadFile(selector: string, filePath: string): Promise<{ ok: boolean; message: string }> {
  const { page } = await ensureBrowser();
  await page.bringToFront();
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, message: `File not found: ${resolved}` };
  }
  await page.locator(selector).first().setInputFiles(resolved);
  return { ok: true, message: `Uploaded "${resolved}" to "${selector}".` };
}

export async function browserManageTabs(
  action: 'list' | 'new' | 'switch' | 'close',
  indexOrUrl?: string | number
): Promise<{ ok: boolean; tabs?: Array<{ index: number; title: string; url: string }>; message: string }> {
  const { context: ctx } = await ensureBrowser();
  const pages = ctx.pages();

  if (action === 'list') {
    const tabs = await Promise.all(
      pages.map(async (p, idx) => ({
        index: idx,
        title: await p.title().catch(() => 'Untitled'),
        url: p.url(),
      }))
    );
    return { ok: true, tabs, message: `Found ${tabs.length} open browser tab(s).` };
  }

  if (action === 'new') {
    const newPage = await ctx.newPage();
    activePage = newPage;
    if (typeof indexOrUrl === 'string' && indexOrUrl.trim()) {
      const targetUrl = /^https?:\/\//i.test(indexOrUrl) ? indexOrUrl : `https://${indexOrUrl}`;
      await newPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    }
    return { ok: true, message: `Opened new browser tab.` };
  }

  const idx = typeof indexOrUrl === 'number' ? indexOrUrl : Number(indexOrUrl ?? 0);
  if (!Number.isFinite(idx) || idx < 0 || idx >= pages.length) {
    return { ok: false, message: `Invalid tab index: ${indexOrUrl}` };
  }

  if (action === 'switch') {
    activePage = pages[idx];
    await activePage.bringToFront();
    return { ok: true, message: `Switched to tab ${idx} (${activePage.url()}).` };
  }

  if (action === 'close') {
    await pages[idx].close();
    const remaining = ctx.pages();
    activePage = remaining.length > 0 ? remaining[remaining.length - 1] : null;
    return { ok: true, message: `Closed tab ${idx}.` };
  }

  return { ok: false, message: 'Unsupported tab action.' };
}

export async function whatsappSendMessage(
  contactName: string,
  message: string
): Promise<{ ok: boolean; message: string }> {
  const { page } = await ensureBrowser();
  await page.bringToFront();

  if (!page.url().includes('web.whatsapp.com')) {
    await page.goto('https://web.whatsapp.com', { waitUntil: 'domcontentloaded', timeout: 30000 });
  }

  // Wait up to 20s for WhatsApp Web chat list / search box to be ready
  const searchBox = page.locator('div[contenteditable="true"][data-tab="3"], div[role="textbox"][title*="Search"]').first();
  try {
    await searchBox.waitFor({ state: 'visible', timeout: 20000 });
  } catch {
    return {
      ok: false,
      message: 'WhatsApp Web is open, but not logged in yet. Please scan the QR code in Chrome and try again.',
    };
  }

  await searchBox.click();
  await searchBox.fill(contactName);
  await page.waitForTimeout(1000);

  // Click matching contact in sidebar
  const contact = page.locator(`span[title*="${contactName}"], span:has-text("${contactName}")`).first();
  if ((await contact.count()) === 0) {
    return { ok: false, message: `Could not find WhatsApp contact "${contactName}".` };
  }
  await contact.click();
  await page.waitForTimeout(500);

  // Type message in compose box and send
  const msgBox = page.locator('div[contenteditable="true"][data-tab="10"], footer div[contenteditable="true"]').first();
  await msgBox.waitFor({ state: 'visible', timeout: 8000 });
  await msgBox.click();
  await msgBox.fill(message);
  await page.keyboard.press('Enter');

  return { ok: true, message: `Sent WhatsApp message to "${contactName}": "${message}"` };
}
