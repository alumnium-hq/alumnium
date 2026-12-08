from asyncio import AbstractEventLoop, CancelledError, Task, create_task, run_coroutine_threadsafe
from base64 import b64encode
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from time import monotonic
from urllib.parse import urlparse

from playwright.async_api import CDPSession, Error, Frame, Locator, Page, TimeoutError

from .. import FULL_PAGE_SCREENSHOT
from ..accessibility import ChromiumAccessibilityTree
from ..logutils import get_logger
from ..tools.click_tool import ClickTool
from ..tools.drag_and_drop_tool import DragAndDropTool
from ..tools.hover_tool import HoverTool
from ..tools.press_key_tool import PressKeyTool
from ..tools.type_tool import TypeTool
from ..tools.upload_tool import UploadTool
from .base_driver import BaseDriver
from .keys import Key
from .map_gestures import (
    PAN_HOLD_DELAY,
    PAN_SETTLE_DELAY,
    PAN_STEPS,
    ZOOM_SETTLE_DELAY,
    ZOOM_WHEEL_PROBE,
    ZOOM_WHEEL_RECEIVED,
    ZoomDirection,
    clip_to_viewport,
    pan_points,
    remaining_zoom_wheel_deltas,
    zoom_wheel_delta,
)
from .map_state import (
    CLIPPED_SIDE_EVALUATE_SCRIPT,
    CONTROL_AT_EVALUATE_SCRIPT,
    CONTROL_AT_PAGE_SCRIPT,
    STATE_EVALUATE_SCRIPT,
    clipped_error,
    control_error,
    pan_to,
    zoom_point,
    zoom_state,
)
from .playwright_driver import PlaywrightDriver
from .scroll_area import EVALUATE_SCRIPT, SETTLE_DELAY, ScrollDirection, wheel_delta
from .slider import AsyncSliderActions, Slider, SliderPoint
from .waiter import WAITER_SCRIPT, WAITER_SNAPSHOT_SCRIPT, wait_for_page_to_load_async

logger = get_logger(__name__)


@dataclass
class _NewTabAction:
    announced: bool = False
    pages: list[Page] = field(default_factory=list)


class PlaywrightAsyncDriver(BaseDriver):
    def __init__(self, page: Page, loop: AbstractEventLoop):
        self.client = None
        self.page = page
        self.loop = loop
        self.autoswitch_to_new_tab = True
        self.full_page_screenshot = FULL_PAGE_SCREENSHOT
        self.supported_tools = {
            ClickTool,
            DragAndDropTool,
            HoverTool,
            PressKeyTool,
            TypeTool,
            UploadTool,
        }
        self.oopif_frames: set[Frame] = set()
        self._page_sessions: dict[Page, Task[CDPSession]] = {}
        self._tracked_pages: set[Page] = set()
        self._previous_page: Page | None = None
        self._new_tab_action: _NewTabAction | None = None
        self._run_async(self._setup_page_tracking(page))
        self._run_async(self.page.context.add_init_script(script=WAITER_SCRIPT))
        self._run_async(self._init_cdp_session())

    @property
    def platform(self) -> str:
        return "chromium"

    def _fetch_accessibility_tree(self) -> ChromiumAccessibilityTree:
        return self._run_async(self._accessibility_tree)

    async def _cached_or_fetched_accessibility_tree(self) -> ChromiumAccessibilityTree:
        cached = getattr(self, "_cached_accessibility_tree", None)
        if cached is None:
            cached = await self._accessibility_tree
            self._cached_accessibility_tree = cached
        return cached

    @property
    async def _accessibility_tree(self) -> ChromiumAccessibilityTree:
        await self._wait_for_page_to_load()

        frame_tree = await self._send_cdp_command("Page.getFrameTree")
        frame_ids = self._get_all_frame_ids(frame_tree["frameTree"])
        main_frame_id = frame_tree["frameTree"]["frame"]["id"]

        frame_id_to_playwright_frame = await self._build_playwright_frame_map(frame_tree)
        oopif_frame_ids = [fid for fid, f in frame_id_to_playwright_frame.items() if f in self.oopif_frames]
        logger.debug(f"Found {len(frame_ids)} same-process frames, {len(oopif_frame_ids)} OOPIFs")

        frame_to_iframe_map = await self._build_frame_owner_map(
            frame_tree["frameTree"], main_frame_id, oopif_frame_ids
        )

        all_nodes: list[dict] = []
        frame_index = 0

        for frame_id in frame_ids:
            playwright_frame = frame_id_to_playwright_frame.get(frame_id, self.page.main_frame)
            nodes = await self._get_frame_nodes(frame_id)
            self._merge_frame_nodes(nodes, frame_id, frame_to_iframe_map, playwright_frame, frame_index, all_nodes)
            frame_index += 1

        for oopif_frame_id in oopif_frame_ids:
            pw_frame = frame_id_to_playwright_frame[oopif_frame_id]
            nodes = await self._get_oopif_nodes(oopif_frame_id, pw_frame)
            self._merge_frame_nodes(nodes, oopif_frame_id, frame_to_iframe_map, pw_frame, frame_index, all_nodes)
            frame_index += 1

        return ChromiumAccessibilityTree({"nodes": all_nodes})

    def click(self, id: int):
        self._run_async(self._click(id))

    async def _click(self, id: int):
        element = await self._find_element(id)
        tag_name = await element.evaluate("el => el.tagName")
        if tag_name.lower() == "option":
            value = await element.evaluate("el => el.value")
            async with self._autoswitch_to_new_tab():
                await element.locator("xpath=ancestor::select").select_option(value)
        else:
            async with self._autoswitch_to_new_tab():
                await self._scroll_element_if_needed(element)
                # A click on an element that its container cuts off lands on something else.
                side = await element.evaluate(CLIPPED_SIDE_EVALUATE_SCRIPT)
                if side:
                    raise clipped_error(id, side)
                try:
                    await element.click(force=True)
                except Error:
                    # An element can have no size of its own while its content is on screen
                    # around it, as a map pin does. Playwright refuses to click it, so the
                    # click goes to its position.
                    box = await element.bounding_box()
                    if not box or (box["width"] > 0 and box["height"] > 0):
                        raise
                    await self.page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

    def drag_slider(self, id: int, value: float):
        self._run_async(self._drag_slider(id, value))

    async def _drag_slider(self, id: int, value: float):
        element = await self._find_element(id)
        await self._scroll_element_if_needed(element)
        mouse = self.page.mouse

        async def next(reset: bool):
            return await element.evaluate(Slider.EVALUATE_SCRIPT, [value, reset])

        async def move_mouse(point: SliderPoint, steps: int = 1):
            box = await element.bounding_box()
            if not box:
                raise RuntimeError(f"Slider {id} is not visible")
            x, y = point.offset()
            await mouse.move(box["x"] + x, box["y"] + y, steps=steps)

        async def down(point: SliderPoint):
            await move_mouse(point)
            await mouse.down()

        async def move(point: SliderPoint):
            await move_mouse(point, 5)

        is_slider = await Slider.set_async(
            AsyncSliderActions(
                next=next,
                down=down,
                move=move,
                up=mouse.up,
            )
        )
        if not is_slider:
            await element.fill(f"{value:g}")

    def drag_and_drop(self, from_id: int, to_id: int):
        self._run_async(self._drag_and_drop(from_id, to_id))

    async def _drag_and_drop(self, from_id: int, to_id: int):
        from_element = await self._find_element(from_id)
        to_element = await self._find_element(to_id)
        await self._scroll_element_if_needed(from_element)
        await from_element.drag_to(to_element)

    def hover(self, id: int):
        self._run_async(self._hover(id))

    async def _hover(self, id: int):
        element = await self._find_element(id)
        await self._scroll_element_into_center(element)
        await element.hover()

    def press_key(self, key: Key):
        self._run_async(self._press_key(key))

    async def _press_key(self, key: Key):
        async with self._autoswitch_to_new_tab():
            await self.page.keyboard.press(key.value)

    def quit(self):
        self._run_async(self._quit())

    async def _quit(self):
        await self.page.close()

    def back(self):
        self._run_async(self._back())

    async def _back(self):
        await self.page.go_back()

    def visit(self, url: str):
        self._run_async(self._visit(url))

    async def _visit(self, url: str):
        await self.page.goto(url)

    @property
    def screenshot(self) -> str:
        return self._run_async(self._screenshot)

    @property
    async def _screenshot(self) -> str:
        screenshot_bytes = await self.page.screenshot(full_page=self.full_page_screenshot)
        return b64encode(screenshot_bytes).decode()

    def element_screenshot(self, id: int) -> str:
        return self._run_async(self._element_screenshot(id))

    async def _element_screenshot(self, id: int) -> str:
        element = await self._find_element(id)
        return b64encode(await element.screenshot()).decode()

    def scroll_to(self, id: int):
        self._run_async(self._scroll_to(id))

    async def _scroll_to(self, id: int):
        element = await self._find_element(id)
        await self._scroll_element_into_center(element)

    def scroll_in_direction(self, id: int, direction: ScrollDirection):
        self._run_async(self._scroll_in_direction(id, direction))

    async def _scroll_in_direction(self, id: int, direction: ScrollDirection):
        element = await self._find_element(id)
        area = await element.evaluate(EVALUATE_SCRIPT)
        box = await element.bounding_box()
        if not area or not box:
            raise RuntimeError(f"Element {id} has no visible scroll area")
        # Wheel over the area like a user. The offset from the element's top-level
        # box keeps the point right inside cross-origin iframes too.
        await self.page.mouse.move(box["x"] + area["offsetX"], box["y"] + area["offsetY"])
        await self.page.mouse.wheel(*wheel_delta(direction, area))
        await self.page.wait_for_timeout(SETTLE_DELAY * 1000)

    def pan_in_direction(self, id: int, direction: ScrollDirection):
        self._run_async(self._pan_in_direction(id, direction))

    async def _pan_in_direction(self, id: int, direction: ScrollDirection):
        await self._drag(*pan_points(await self._visible_box(id), direction))

    def pan_to_location(self, id: int, location: dict):
        self._run_async(self._visible_box(id))
        pan_to(
            lambda: self.map_state(id),
            lambda start, end: self._run_async(self._drag(start, end)),
            location,
        )

    def map_state(self, id: int | None = None) -> dict | None:
        return self._run_async(self._map_state(id))

    async def _map_state(self, id: int | None = None) -> dict | None:
        if id is not None:
            return await (await self._find_element(id)).evaluate(STATE_EVALUATE_SCRIPT)
        try:
            return await self.page.evaluate(f"{STATE_EVALUATE_SCRIPT}(null)")
        except Error:
            # Only a report: a page that is navigating has none.
            return None

    async def _drag(self, start: tuple[float, float], end: tuple[float, float]):
        # Drag like a user: maps ignore a press and release without moves between,
        # and fling when released while the pointer is still moving.
        await self.page.mouse.move(*start)
        await self.page.mouse.down()
        try:
            await self.page.mouse.move(*end, steps=PAN_STEPS)
            await self.page.wait_for_timeout(PAN_HOLD_DELAY * 1000)
        finally:
            await self.page.mouse.up()
        await self.page.wait_for_timeout(PAN_SETTLE_DELAY * 1000)

    def zoom(self, id: int, direction: ZoomDirection, target: dict | None = None):
        self._run_async(self._zoom(id, direction, target))

    async def _zoom(self, id: int, direction: ZoomDirection, target: dict | None = None):
        box = await self._visible_box(id)
        point = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        if target:
            point = await self._zoom_point(id, box, target)
        # Wheel with Control held is what a trackpad pinch sends. Maps zoom on it
        # even when they leave the plain wheel to the page. They zoom around the
        # pointer, so what is under it stays in place.
        await self.page.mouse.move(*point)
        await self.page.evaluate(ZOOM_WHEEL_PROBE)
        await self.page.keyboard.down("Control")
        try:
            await self.page.mouse.wheel(0, zoom_wheel_delta(direction))
            received = await self.page.evaluate(ZOOM_WHEEL_RECEIVED)
            for delta in remaining_zoom_wheel_deltas(direction, received):
                await self.page.mouse.wheel(0, delta)
        finally:
            await self.page.keyboard.up("Control")
        await self.page.wait_for_timeout(ZOOM_SETTLE_DELAY * 1000)

    async def _zoom_point(self, id: int, box: dict, target: dict) -> tuple[float, float]:
        """Where to hold the pointer to zoom on the target, which must be in view."""
        pin = await self._find_element(target["id"]) if "id" in target else None
        state = zoom_state(await self._map_state(id), box)
        point = zoom_point(state, target, await pin.bounding_box() if pin else None)
        if pin:
            control = await pin.evaluate(CONTROL_AT_EVALUATE_SCRIPT, list(point))
        else:
            control = await self.page.evaluate(CONTROL_AT_PAGE_SCRIPT, list(point))
        if control:
            raise control_error(control)
        return point

    async def _visible_box(self, id: int) -> dict:
        """The part of the element that is on screen, in page viewport coordinates."""
        element = await self._find_element(id)
        await self._scroll_element_if_needed(element)
        box = await element.bounding_box()
        if not box:
            raise RuntimeError(f"Element {id} is not visible")
        viewport = self.page.viewport_size or await self.page.evaluate("({ width: innerWidth, height: innerHeight })")
        return clip_to_viewport(box, viewport)

    @property
    def title(self) -> str:
        return self._run_async(self._title)

    @property
    async def _title(self) -> str:
        return await self.page.title()

    def type(self, id: int, text: str):
        self._run_async(self._type(id, text))

    async def _type(self, id: int, text: str):
        element = await self._find_element(id)
        await self._scroll_element_if_needed(element)
        await element.fill(text)

    def upload(self, id: int, paths: list[str]):
        self._run_async(self._upload(id, paths))

    async def _upload(self, id: int, paths: list[str]):
        element = await self._find_element(id)
        async with self.page.expect_file_chooser(timeout=5000) as fc_info:
            await element.click(force=True)
        file_chooser = await fc_info.value
        await file_chooser.set_files(paths)

    @property
    def url(self) -> str:
        return self.page.url

    @property
    def app(self) -> str:
        return urlparse(self.page.url).hostname or "unknown"

    def find_element(self, id: int) -> Locator:
        return self._run_async(self._find_element(id))

    async def _find_element(self, id: int) -> Locator:
        accessibility_tree = await self._cached_or_fetched_accessibility_tree()
        accessibility_element = accessibility_tree.element_by_id(id)
        frame = accessibility_element.frame or self.page.main_frame

        backend_node_id = accessibility_element.backend_node_id
        if backend_node_id is None:
            raise ValueError(f"Element {id} has no backendNodeId")

        is_oopif = frame != self.page.main_frame and frame in self.oopif_frames
        if is_oopif:
            session = await self.page.context.new_cdp_session(frame)
        else:
            if self.client is None:
                self.client = await self.page.context.new_cdp_session(self.page)
            session = self.client
        try:
            # Beware!
            await session.send("DOM.enable")
            await session.send("DOM.getFlattenedDocument")
            node_ids = await session.send(
                "DOM.pushNodesByBackendIdsToFrontend",
                {"backendNodeIds": [backend_node_id]},
            )
            node_id = node_ids["nodeIds"][0]
            await session.send(
                "DOM.setAttributeValue",
                {
                    "nodeId": node_id,
                    "name": "data-alumnium-id",
                    "value": str(backend_node_id),
                },
            )
        finally:
            if is_oopif:
                await session.detach()

        # TODO: We need to remove the attribute after we are done with the element,
        # but Playwright locator is lazy and we cannot guarantee when it is safe to do so.
        return frame.locator(f"css=[data-alumnium-id='{backend_node_id}']")

    def execute_script(self, script: str):
        self._run_async(self._execute_script(script))

    async def _execute_script(self, script: str):
        await self.page.evaluate(f"() => {{ {script} }}")

    def print_to_pdf(self, filepath: str):
        self._run_async(self._print_to_pdf(filepath))

    async def _print_to_pdf(self, filepath: str):
        await self.page.pdf(path=filepath)

    async def _scroll_element_if_needed(self, element: Locator):
        try:
            logger.debug("Attempting to hover over element")
            await element.hover(trial=True, timeout=200)
        except TimeoutError as error:
            logger.debug(error.message)
            logger.debug("Hover failed, scrolling into view instead")
            await self._scroll_element_into_center(element)

    async def _scroll_element_into_center(self, element: Locator):
        await element.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")

    async def _wait_for_page_to_load(self):
        if self.client is None:
            await self._init_cdp_session()

        logger.debug("Waiting for page to finish loading:")
        try:
            loaded, pending = await wait_for_page_to_load_async(
                lambda: self.page.evaluate(WAITER_SNAPSHOT_SCRIPT),
            )
            if not loaded:
                logger.debug(f"  <- Timed out waiting for page to load; pending requests: {pending}")
            else:
                logger.debug("  <- Page finished loading")
        except Error as error:
            if PlaywrightDriver.CONTEXT_WAS_DESTROYED_ERROR in error.message:
                logger.debug("  <- Page context has changed, retrying")
                await self._wait_for_page_to_load()
            else:
                raise error

    @asynccontextmanager
    async def _autoswitch_to_new_tab(self):
        if self.client is None:
            await self._init_cdp_session()

        if not self.autoswitch_to_new_tab:
            yield
            return

        context = self.page.context
        action = _NewTabAction()
        self._new_tab_action = action
        try:
            yield
            if not action.pages:
                try:
                    await self.page.wait_for_timeout(PlaywrightDriver.NEW_TAB_DELAY)
                except Error:
                    pass

            page = next((page for page in reversed(action.pages) if not page.is_closed()), None)
            if page is None and action.announced:
                page = await self._wait_for_announced_tab(context, action)
            if page is None:
                return

            logger.debug(f"Auto-switching to new tab: {page.url}")
            await self._activate_page(page)
        finally:
            if self._new_tab_action is action:
                self._new_tab_action = None

    async def _cdp_session(self) -> CDPSession:
        if self.client is None:
            return await self._init_cdp_session()
        return self.client

    async def _send_cdp_command(self, method: str, params: dict | None = None):
        return await (await self._cdp_session()).send(method, params or {})

    async def _init_cdp_session(self) -> CDPSession:
        self.oopif_frames.clear()
        self.client = await self._init_page_session(self.page)
        await self._enable_target_auto_attach()
        return self.client

    def _init_page_session(self, page: Page) -> Task[CDPSession]:
        task = self._page_sessions.get(page)
        if task is None:
            task = create_task(self._create_page_session(page))
            self._page_sessions[page] = task
            task.add_done_callback(self._page_session_ready)
        return task

    @staticmethod
    def _page_session_ready(task: Task[CDPSession]):
        if not task.cancelled() and (error := task.exception()) is not None:
            logger.debug(f"Could not initialize tab CDP session: {error}")

    async def _create_page_session(self, page: Page) -> CDPSession:
        session = None
        try:
            if page.is_closed():
                raise Error("Page is closed")
            session = await page.context.new_cdp_session(page)
            await self._configure_page_session(session, page)
            return session
        except Error:
            self._page_sessions.pop(page, None)
            if session is not None:
                await self._detach_session(session)
            raise

    async def _configure_page_session(self, session: CDPSession, page: Page):
        await session.send("Page.enable")
        await session.send(
            "Page.addScriptToEvaluateOnNewDocument",
            {"source": WAITER_SCRIPT, "runImmediately": True},
        )
        session.on(
            "Page.windowOpen",
            lambda event: self._on_window_open(event) if page is self.page else None,
        )

    def _on_window_open(self, _event: dict):
        if self._new_tab_action is not None:
            self._new_tab_action.announced = True

    async def _wait_for_announced_tab(self, context, action: _NewTabAction) -> Page | None:
        deadline = monotonic() + PlaywrightDriver.NEW_TAB_TIMEOUT / 1000
        while monotonic() < deadline:
            timeout = max(1, min(100, int((deadline - monotonic()) * 1000)))
            try:
                page = await context.wait_for_event("page", timeout=timeout)
            except TimeoutError:
                page = None
            if page is not None:
                return page
            page = next((page for page in reversed(action.pages) if not page.is_closed()), None)
            if page is not None:
                return page
        return None

    async def _enable_target_auto_attach(self):
        try:
            await self._send_cdp_command(
                "Target.setAutoAttach",
                {
                    "autoAttach": True,
                    "waitForDebuggerOnStart": False,
                    "flatten": True,
                },
            )
        except Exception as e:
            logger.debug(f"Could not enable Target.setAutoAttach: {e}")

    async def _build_playwright_frame_map(self, frame_tree: dict) -> dict[str, Frame]:
        frame_map: dict[str, Frame] = {}

        self._map_frame_tree(frame_tree["frameTree"], self.page.main_frame, frame_map)

        self.oopif_frames.clear()
        for pw_frame in self.page.frames:
            if pw_frame == self.page.main_frame:
                continue
            if pw_frame in frame_map.values():
                continue
            try:
                frame_session = await self.page.context.new_cdp_session(pw_frame)
                ft = await frame_session.send("Page.getFrameTree")
                await frame_session.detach()
                root_frame_id = ft["frameTree"]["frame"]["id"]
                frame_map[root_frame_id] = pw_frame
                self.oopif_frames.add(pw_frame)
                logger.debug(f"Mapped OOPIF {root_frame_id[:20]}... to Playwright frame")
            except Exception as e:
                logger.debug(f"Could not detect OOPIF frame: {e}")

        return frame_map

    async def _build_frame_owner_map(
        self,
        frame_info: dict,
        main_frame_id: str,
        oopif_frame_ids: list[str],
    ) -> dict[str, int]:
        frame_to_iframe_map: dict[str, int] = {}
        await self._send_cdp_command("DOM.enable")

        async def walk(fi: dict):
            frame_id = fi["frame"]["id"]
            if frame_id != main_frame_id:
                try:
                    owner_info = await self._send_cdp_command("DOM.getFrameOwner", {"frameId": frame_id})
                    frame_to_iframe_map[frame_id] = owner_info["backendNodeId"]
                    logger.debug(
                        f"Frame {frame_id[:20]}... owned by iframe backendNodeId={owner_info['backendNodeId']}"
                    )
                except Exception as e:
                    logger.debug(f"Could not get frame owner for {frame_id[:20]}...: {e}")
            for child in fi.get("childFrames", []):
                await walk(child)

        await walk(frame_info)

        for oopif_frame_id in oopif_frame_ids:
            try:
                owner_info = await self._send_cdp_command("DOM.getFrameOwner", {"frameId": oopif_frame_id})
                frame_to_iframe_map[oopif_frame_id] = owner_info["backendNodeId"]
                logger.debug(
                    f"OOPIF {oopif_frame_id[:20]}... owned by iframe backendNodeId={owner_info['backendNodeId']}"
                )
            except Exception as e:
                logger.debug(f"Could not get frame owner for OOPIF {oopif_frame_id[:20]}...: {e}")

        return frame_to_iframe_map

    async def _get_frame_nodes(self, frame_id: str) -> list[dict]:
        try:
            response = await self._send_cdp_command("Accessibility.getFullAXTree", {"frameId": frame_id})
            nodes = response.get("nodes", [])
            logger.debug(f"  -> Frame {frame_id[:20]}...: {len(nodes)} nodes")
            return nodes
        except Exception as e:
            logger.debug(f"  -> Frame {frame_id[:20]}...: failed ({e})")
            return []

    async def _get_oopif_nodes(self, frame_id: str, playwright_frame: Frame) -> list[dict]:
        try:
            frame_session = await self.page.context.new_cdp_session(playwright_frame)
            response = await frame_session.send("Accessibility.getFullAXTree", {})
            await frame_session.detach()
            nodes = response.get("nodes", [])
            logger.debug(f"  -> OOPIF {frame_id[:20]}...: {len(nodes)} nodes")
            return nodes
        except Exception as e:
            logger.debug(f"  -> OOPIF {frame_id[:20]}...: failed ({e})")
            return []

    def _merge_frame_nodes(
        self,
        nodes: list[dict],
        frame_id: str,
        frame_to_iframe_map: dict[str, int],
        playwright_frame: Frame,
        frame_index: int,
        all_nodes: list[dict],
    ):
        prefix = f"f{frame_index}:"
        for node in nodes:
            if node.get("nodeId") is not None:
                node["nodeId"] = prefix + str(node["nodeId"])
            if node.get("parentId") is not None:
                node["parentId"] = prefix + str(node["parentId"])
            if node.get("childIds") is not None:
                node["childIds"] = [prefix + str(cid) for cid in node["childIds"]]
            node["_frame"] = playwright_frame
            if node.get("parentId") is None and frame_id in frame_to_iframe_map:
                node["_parent_iframe_backend_node_id"] = frame_to_iframe_map[frame_id]
            all_nodes.append(node)

    async def _setup_page_tracking(self, initial_page: Page):
        initial_page.context.on("page", self._on_page_opened)
        self._track_page(initial_page)

    def _track_page(self, page: Page):
        if page in self._tracked_pages:
            return
        self._tracked_pages.add(page)
        page.on("close", self._on_page_close)

    @staticmethod
    async def _detach_session(session: CDPSession):
        try:
            await session.detach()
        except Error:
            pass

    async def _detach_page_session(self, task: Task[CDPSession]):
        try:
            await self._detach_session(await task)
        except (Error, CancelledError):
            pass

    def _on_page_opened(self, page: Page):
        logger.debug(f"New tab opened: {page.url}")
        self._track_page(page)
        if self._new_tab_action is not None:
            self._new_tab_action.pages.append(page)

    def _on_page_close(self, page: Page):
        logger.debug(f"Page closed: {page.url}")
        self._tracked_pages.discard(page)
        task = self._page_sessions.pop(page, None)
        if task is not None:
            create_task(self._detach_page_session(task))
        if self._new_tab_action is not None:
            self._new_tab_action.pages = [opened for opened in self._new_tab_action.pages if opened != page]
        if page is not self.page:
            return
        previous = self._previous_page
        if previous is None or previous.is_closed():
            return
        self.page = previous
        self._previous_page = None
        self.reset_accessibility_tree()
        self.client = None

    def _get_all_frame_ids(self, frame_info: dict) -> list[str]:
        frame_ids = [frame_info["frame"]["id"]]
        for child in frame_info.get("childFrames", []):
            frame_ids.extend(self._get_all_frame_ids(child))
        return frame_ids

    def _map_frame_tree(self, frame_info: dict, playwright_frame: Frame, frame_map: dict[str, Frame]) -> None:
        # Pair CDP and Playwright frames by tree position rather than by URL alone:
        # iframes written with document.write (e.g. ad slots) inherit their parent's
        # URL, and must never be mapped onto the main frame or a sibling.
        frame_map[frame_info["frame"]["id"]] = playwright_frame
        unmatched = list(frame_info.get("childFrames", []))
        pending = list(playwright_frame.child_frames)

        def take(matches) -> None:
            for frame in list(pending):
                child = next((child for child in unmatched if matches(child, frame)), None)
                if child is None:
                    continue
                unmatched.remove(child)
                pending.remove(frame)
                self._map_frame_tree(child, frame, frame_map)

        take(lambda child, frame: child["frame"]["url"] == frame.url and child["frame"].get("name", "") == frame.name)
        take(lambda child, frame: child["frame"]["url"] == frame.url)

    def switch_to_next_tab(self):
        self._run_async(self._switch_to_next_tab())

    async def _switch_to_next_tab(self):
        try:
            await self.page.wait_for_timeout(100)
        except Error:
            pass
        pages = self._open_tabs()
        if len(pages) <= 1:
            return

        current_index = pages.index(self.page)
        await self._activate_page(pages[(current_index + 1) % len(pages)])
        await self.page.wait_for_load_state()

    def switch_to_previous_tab(self):
        self._run_async(self._switch_to_previous_tab())

    async def _switch_to_previous_tab(self):
        try:
            await self.page.wait_for_timeout(100)
        except Error:
            pass
        pages = self._open_tabs()
        if len(pages) <= 1:
            return

        current_index = pages.index(self.page)
        await self._activate_page(pages[(current_index - 1) % len(pages)])
        await self.page.wait_for_load_state()

    async def _activate_page(self, page: Page):
        if page is not self.page:
            self._previous_page = self.page
        self.page = page
        self._track_page(page)
        self.reset_accessibility_tree()
        await self._init_cdp_session()

    def _open_tabs(self) -> list[Page]:
        return [page for page in self.page.context.pages if not page.is_closed()]

    def _run_async(self, coro):
        future = run_coroutine_threadsafe(coro, self.loop)
        return future.result()
