from __future__ import annotations

import asyncio
import urllib.parse
from pathlib import Path
from typing import Any, Optional

from playwright.async_api import BrowserContext, Page, async_playwright

from .verification import make_result, verify_file_exists

CHROME_PATHS = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path.home() / r"AppData\Local\Google\Chrome\Application\chrome.exe",
]


def _find_chrome() -> str:
    for p in CHROME_PATHS:
        if p.exists():
            return str(p)
    raise FileNotFoundError("Google Chrome executable not found on this machine.")


class BrowserController:
    def __init__(self) -> None:
        self._playwright = None
        self._context: Optional[BrowserContext] = None
        self._active_page: Optional[Page] = None
        self._lock = asyncio.Lock()

    async def ensure_browser(self) -> tuple[BrowserContext, Page]:
        async with self._lock:
            if self._context is not None:
                try:
                    pages = self._context.pages
                    if pages:
                        if self._active_page is None or self._active_page.is_closed():
                            self._active_page = pages[-1]
                        return self._context, self._active_page
                except Exception:
                    self._context = None
                    self._active_page = None

            if self._playwright is None:
                self._playwright = await async_playwright().start()

            profile_dir = Path.cwd() / "data" / "chrome-profile-aria"
            profile_dir.mkdir(parents=True, exist_ok=True)
            chrome_exe = _find_chrome()

            try:
                self._context = await self._playwright.chromium.launch_persistent_context(
                    user_data_dir=str(profile_dir),
                    executable_path=chrome_exe,
                    headless=False,
                    accept_downloads=True,
                    viewport=None,
                    ignore_default_args=["--enable-automation"],
                    args=["--start-maximized", "--no-first-run", "--no-default-browser-check"],
                )
            except Exception:
                # Fallback to non-persistent context if profile is locked by another process
                browser = await self._playwright.chromium.launch(
                    executable_path=chrome_exe,
                    headless=False,
                    ignore_default_args=["--enable-automation"],
                    args=["--start-maximized", "--no-first-run", "--no-default-browser-check"],
                )
                self._context = await browser.new_context(accept_downloads=True, no_viewport=True)
            pages = self._context.pages
            self._active_page = pages[0] if pages else await self._context.new_page()
            return self._context, self._active_page

    async def launch_browser(self) -> dict[str, Any]:
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            title = await page.title()
            return make_result(
                "launch_browser",
                True,
                True,
                f"Launched Google Chrome (active page: {page.url})",
                extra={"url": page.url, "title": title},
            )
        except Exception as exc:
            return make_result("launch_browser", False, False, f"Failed to launch Chrome: {exc}", str(exc))

    async def navigate_to_url(self, url: str) -> dict[str, Any]:
        target = url if url.startswith(("http://", "https://")) else f"https://{url}"
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            await page.goto(target, wait_until="domcontentloaded", timeout=25000)
            title = await page.title()
            actual_url = page.url
            return make_result(
                "navigate_to_url",
                True,
                True,
                f"Navigated to {actual_url} (Title: \"{title}\")",
                extra={"url": actual_url, "title": title},
            )
        except Exception as exc:
            return make_result("navigate_to_url", False, False, f"Failed to open {target}: {exc}", str(exc))

    async def google_search(self, query: str) -> dict[str, Any]:
        search_url = f"https://www.google.com/search?q={urllib.parse.quote_plus(query)}"
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            await page.goto(search_url, wait_until="domcontentloaded", timeout=25000)
            if "/sorry/" in page.url:
                return make_result(
                    "google_search",
                    False,
                    False,
                    "Google blocked automated search with an anti-bot verification challenge (/sorry/index). Please complete the check in Chrome.",
                    "Google anti-bot challenge (/sorry/index)",
                    extra={"query": query, "url": page.url, "results": []},
                )
            try:
                await page.wait_for_selector("h3", timeout=5000)
            except Exception:
                await page.wait_for_timeout(1500)
            results = await page.evaluate(
                """() => {
                    const out = [];
                    const seen = new Set();
                    for (const h3 of Array.from(document.querySelectorAll('a h3'))) {
                        const a = h3.closest('a');
                        if (!a || !a.href || !a.href.startsWith('http') || seen.has(a.href)) continue;
                        seen.add(a.href);
                        const container = a.closest('div.g, div.MjjYud, div[data-sokoban-container]') || a.parentElement;
                        out.push({
                            title: (h3.textContent || '').trim(),
                            url: a.href,
                            snippet: (container ? container.textContent : '').replace(h3.textContent || '', '').trim().slice(0, 260)
                        });
                        if (out.length >= 10) break;
                    }
                    return out;
                }"""
            )
            title = await page.title()
            return make_result(
                "google_search",
                True,
                True,
                f"Searched Google for \"{query}\" ({len(results)} results verified on \"{title}\").",
                extra={"query": query, "url": page.url, "title": title, "results": results},
            )
        except Exception as exc:
            return make_result("google_search", False, False, f"Google search failed: {exc}", str(exc))

    async def read_page_content(self) -> dict[str, Any]:
        try:
            _ctx, page = await self.ensure_browser()
            title = await page.title()
            url = page.url
            data = await page.evaluate(
                """() => {
                    const text = (document.body?.innerText || '').replace(/\\s+\\n/g, '\\n').trim().slice(0, 8000);
                    const links = Array.from(document.querySelectorAll('a[href]'))
                        .map(a => ({ text: (a.textContent || '').trim().slice(0, 80), href: a.href }))
                        .filter(l => l.text && l.href.startsWith('http'))
                        .slice(0, 25);
                    return { text, links };
                }"""
            )
            return make_result(
                "read_page_content",
                True,
                True,
                f"Read webpage \"{title}\" ({url}).",
                extra={"title": title, "url": url, "content": data["text"], "links": data["links"]},
            )
        except Exception as exc:
            return make_result("read_page_content", False, False, f"Failed to read page: {exc}", str(exc))

    async def click_element(self, target: str) -> dict[str, Any]:
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            loc = page.locator(target).first
            if await loc.count() > 0:
                await loc.click(timeout=5000)
                return make_result("click_element", True, True, f"Clicked element \"{target}\".")
            await page.get_by_text(target, exact=False).first.click(timeout=5000)
            return make_result("click_element", True, True, f"Clicked text \"{target}\".")
        except Exception as exc:
            return make_result("click_element", False, False, f"Could not click \"{target}\": {exc}", str(exc))

    async def fill_input(self, selector_or_label: str, value: str) -> dict[str, Any]:
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            loc = page.locator(selector_or_label).first
            if await loc.count() == 0:
                loc = page.get_by_label(selector_or_label, exact=False).first
            if await loc.count() == 0:
                loc = page.get_by_placeholder(selector_or_label, exact=False).first
            await loc.fill(value, timeout=5000)
            actual = await loc.input_value(timeout=2000)
            verified = actual == value
            return make_result(
                "fill_input",
                True,
                verified,
                f"Filled \"{selector_or_label}\" (readback verified: {verified}).",
                None if verified else "Readback mismatch",
            )
        except Exception as exc:
            return make_result("fill_input", False, False, f"Failed to fill \"{selector_or_label}\": {exc}", str(exc))

    async def select_dropdown(self, selector_or_label: str, value: str) -> dict[str, Any]:
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            loc = page.locator(selector_or_label).first
            if await loc.count() == 0:
                loc = page.get_by_label(selector_or_label, exact=False).first
            selected = await loc.select_option(value, timeout=5000)
            return make_result("select_dropdown", True, bool(selected), f"Selected \"{value}\" in \"{selector_or_label}\".")
        except Exception as exc:
            return make_result("select_dropdown", False, False, f"Dropdown selection failed: {exc}", str(exc))

    async def upload_file(self, selector: str, file_path: str) -> dict[str, Any]:
        p = Path(file_path).resolve()
        if not p.exists():
            return make_result("upload_file", False, False, f"File not found: {p}", "Not found")
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            await page.locator(selector).first.set_input_files(str(p))
            return make_result("upload_file", True, True, f"Uploaded \"{p}\" to \"{selector}\".")
        except Exception as exc:
            return make_result("upload_file", False, False, f"File upload failed: {exc}", str(exc))

    async def download_file(self, trigger_selector: str, save_dir: str = "Downloads") -> dict[str, Any]:
        dest_dir = Path.home() / "Downloads" if save_dir.lower() == "downloads" else Path(save_dir)
        dest_dir.mkdir(parents=True, exist_ok=True)
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            async with page.expect_download(timeout=20000) as dl_info:
                await page.locator(trigger_selector).first.click()
            dl = await dl_info.value
            dest = dest_dir / dl.suggested_filename
            await dl.save_as(str(dest))
            ok, msg, _ = verify_file_exists(dest)
            return make_result("download_file", ok, ok, msg, extra={"path": str(dest)})
        except Exception as exc:
            return make_result("download_file", False, False, f"Download failed: {exc}", str(exc))

    async def manage_tabs(self, action: str, index_or_url: Optional[str] = None) -> dict[str, Any]:
        try:
            ctx, _page = await self.ensure_browser()
            pages = ctx.pages
            if action == "list":
                tabs = []
                for idx, p in enumerate(pages):
                    tabs.append({"index": idx, "title": await p.title(), "url": p.url})
                return make_result("manage_tabs", True, True, f"Found {len(tabs)} open tab(s).", extra={"tabs": tabs})
            if action == "new":
                np = await ctx.new_page()
                self._active_page = np
                if index_or_url:
                    url = index_or_url if index_or_url.startswith(("http://", "https://")) else f"https://{index_or_url}"
                    await np.goto(url, wait_until="domcontentloaded", timeout=20000)
                return make_result("manage_tabs", True, True, f"Opened new tab ({np.url}).")
            idx = int(index_or_url or 0)
            if idx < 0 or idx >= len(pages):
                return make_result("manage_tabs", False, False, f"Invalid tab index: {idx}", "Out of range")
            if action == "switch":
                self._active_page = pages[idx]
                await self._active_page.bring_to_front()
                return make_result("manage_tabs", True, True, f"Switched to tab {idx} ({self._active_page.url}).")
            if action == "close":
                await pages[idx].close()
                rem = ctx.pages
                self._active_page = rem[-1] if rem else None
                return make_result("manage_tabs", True, True, f"Closed tab {idx}.")
            return make_result("manage_tabs", False, False, f"Unsupported tab action: {action}", "Unsupported")
        except Exception as exc:
            return make_result("manage_tabs", False, False, f"Tab management error: {exc}", str(exc))

    async def whatsapp_send_message(self, contact_name: str, message: str) -> dict[str, Any]:
        try:
            _ctx, page = await self.ensure_browser()
            await page.bring_to_front()
            if "web.whatsapp.com" not in page.url:
                await page.goto("https://web.whatsapp.com", wait_until="domcontentloaded", timeout=30000)

            search_box = page.locator('div[contenteditable="true"][data-tab="3"], div[role="textbox"][title*="Search"]').first
            try:
                await search_box.wait_for(state="visible", timeout=20000)
            except Exception:
                return make_result(
                    "whatsapp_send_message",
                    False,
                    False,
                    "WhatsApp Web is open, but not logged in. Please scan the QR code in Chrome and retry.",
                    "Not authenticated",
                )

            await search_box.click()
            await search_box.fill(contact_name)
            await page.wait_for_timeout(1000)

            contact = page.locator(f'span[title*="{contact_name}"], span:has-text("{contact_name}")').first
            if await contact.count() == 0:
                return make_result("whatsapp_send_message", False, False, f"Contact \"{contact_name}\" not found.", "Contact not found")

            await contact.click()
            await page.wait_for_timeout(600)

            msg_box = page.locator('div[contenteditable="true"][data-tab="10"], footer div[contenteditable="true"]').first
            await msg_box.wait_for(state="visible", timeout=8000)
            await msg_box.click()
            await msg_box.fill(message)
            await page.keyboard.press("Enter")
            await page.wait_for_timeout(1000)

            # Verify message appears in conversation
            sent_bubble = page.locator(f'div.message-out span:has-text("{message[:40]}")').last
            verified = await sent_bubble.count() > 0
            return make_result(
                "whatsapp_send_message",
                True,
                verified,
                f"Sent WhatsApp message to \"{contact_name}\" (verified in chat: {verified}).",
                None if verified else "Could not verify sent bubble in DOM",
            )
        except Exception as exc:
            return make_result("whatsapp_send_message", False, False, f"WhatsApp automation failed: {exc}", str(exc))


browser_controller = BrowserController()
