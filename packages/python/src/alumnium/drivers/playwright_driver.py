from base64 import b64encode
from contextlib import contextmanager
from dataclasses import dataclass, field
from os import getenv
from time import monotonic
from urllib.parse import urlparse

from playwright.sync_api import CDPSession, Error, Frame, Locator, Page, TimeoutError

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
from .scroll_area import EVALUATE_SCRIPT, SETTLE_DELAY, ScrollDirection, wheel_delta
from .slider import Slider, SliderActions, SliderPoint
from .waiter import WAITER_SCRIPT, WAITER_SNAPSHOT_SCRIPT, wait_for_page_to_load

logger = get_logger(__name__)


@dataclass
class _NewTabAction:
    announced: bool = False
    pages: list[Page] = field(default_factory=list)


class PlaywrightDriver(BaseDriver):
    NEW_TAB_DELAY = 200
    NEW_TAB_TIMEOUT = 10_000
    NOT_SELECTABLE_ERROR = "Element is not a <select> element"
    CONTEXT_WAS_DESTROYED_ERROR = "Execution context was destroyed"

    def __init__(self, page: Page):
        self.page = page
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
        self._page_sessions: dict[Page, CDPSession] = {}
        self._tracked_pages: set[Page] = set()
        self._previous_page: Page | None = None
        self._new_tab_action: _NewTabAction | None = None
        self.client: CDPSession | None = None
        self._setup_page_tracking(page)
        self.page.context.add_init_script(script=WAITER_SCRIPT)
        self._init_cdp_session()

    @property
    def platform(self) -> str:
        return "chromium"

    def _fetch_accessibility_tree(self) -> ChromiumAccessibilityTree:
        self._wait_for_page_to_load()

        frame_tree = self._send_cdp_command("Page.getFrameTree")
        frame_ids = self._get_all_frame_ids(frame_tree["frameTree"])
        main_frame_id = frame_tree["frameTree"]["frame"]["id"]

        frame_id_to_playwright_frame = self._build_playwright_frame_map(frame_tree)
        oopif_frame_ids = []
        for frame_id, frame in frame_id_to_playwright_frame.items():
            if frame in self.oopif_frames:
                oopif_frame_ids.append(frame_id)

        logger.debug(f"Found {len(frame_ids)} same-process frames, {len(oopif_frame_ids)} OOPIFs")

        frame_to_iframe_map = self._build_frame_owner_map(frame_tree["frameTree"], main_frame_id, oopif_frame_ids)

        all_nodes: list[dict] = []
        frame_index = 0

        for frame_id in frame_ids:
            playwright_frame = frame_id_to_playwright_frame.get(frame_id, self.page.main_frame)
            nodes = self._get_frame_nodes(frame_id)
            self._merge_frame_nodes(nodes, frame_id, frame_to_iframe_map, playwright_frame, frame_index, all_nodes)
            frame_index += 1

        for oopif_frame_id in oopif_frame_ids:
            pw_frame = frame_id_to_playwright_frame[oopif_frame_id]
            nodes = self._get_oopif_nodes(oopif_frame_id, pw_frame)
            self._merge_frame_nodes(nodes, oopif_frame_id, frame_to_iframe_map, pw_frame, frame_index, all_nodes)
            frame_index += 1

        return ChromiumAccessibilityTree({"nodes": all_nodes})

    def click(self, id: int):
        element = self.find_element(id)
        tag_name = element.evaluate("el => el.tagName")
        if tag_name.lower() == "option":
            value = element.evaluate("el => el.value")
            with self._autoswitch_to_new_tab():
                element.locator("xpath=ancestor::select").select_option(value)
        else:
            with self._autoswitch_to_new_tab():
                self._scroll_element_if_needed(element)
                # A click on an element that its container cuts off lands on something else.
                side = element.evaluate(CLIPPED_SIDE_EVALUATE_SCRIPT)
                if side:
                    raise clipped_error(id, side)
                try:
                    element.click(force=True)
                except Error:
                    # An element can have no size of its own while its content is on screen
                    # around it, as a map pin does. Playwright refuses to click it, so the
                    # click goes to its position.
                    box = element.bounding_box()
                    if not box or (box["width"] > 0 and box["height"] > 0):
                        raise
                    self.page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

    def drag_slider(self, id: int, value: float):
        element = self.find_element(id)
        self._scroll_element_if_needed(element)
        mouse = self.page.mouse

        def move_mouse(point: SliderPoint, steps: int = 1):
            box = element.bounding_box()
            if not box:
                raise RuntimeError(f"Slider {id} is not visible")
            x, y = point.offset()
            mouse.move(box["x"] + x, box["y"] + y, steps=steps)

        def down(point: SliderPoint):
            move_mouse(point)
            mouse.down()

        is_slider = Slider.set(
            SliderActions(
                next=lambda reset: element.evaluate(Slider.EVALUATE_SCRIPT, [value, reset]),
                down=down,
                move=lambda point: move_mouse(point, 5),
                up=mouse.up,
            )
        )
        if not is_slider:
            element.fill(f"{value:g}")

    def drag_and_drop(self, from_id: int, to_id: int):
        from_element = self.find_element(from_id)
        to_element = self.find_element(to_id)
        self._scroll_element_if_needed(from_element)
        from_element.drag_to(to_element)

    def hover(self, id: int):
        element = self.find_element(id)
        self._scroll_element_into_center(element)
        element.hover()

    def press_key(self, key: Key):
        with self._autoswitch_to_new_tab():
            self.page.keyboard.press(key.value)

    def quit(self):
        self.page.close()

    def back(self):
        self.page.go_back()

    def visit(self, url: str):
        self.page.goto(url)

    @property
    def screenshot(self) -> str:
        return b64encode(self.page.screenshot(full_page=self.full_page_screenshot)).decode()

    def element_screenshot(self, id: int) -> str:
        return b64encode(self.find_element(id).screenshot()).decode()

    def scroll_to(self, id: int):
        element = self.find_element(id)
        self._scroll_element_into_center(element)

    def scroll_in_direction(self, id: int, direction: ScrollDirection):
        element = self.find_element(id)
        area = element.evaluate(EVALUATE_SCRIPT)
        box = element.bounding_box()
        if not area or not box:
            raise RuntimeError(f"Element {id} has no visible scroll area")
        # Wheel over the area like a user. The offset from the element's top-level
        # box keeps the point right inside cross-origin iframes too.
        self.page.mouse.move(box["x"] + area["offsetX"], box["y"] + area["offsetY"])
        self.page.mouse.wheel(*wheel_delta(direction, area))
        self.page.wait_for_timeout(SETTLE_DELAY * 1000)

    def pan_in_direction(self, id: int, direction: ScrollDirection):
        self._drag(*pan_points(self._visible_box(id), direction))

    def pan_to_location(self, id: int, location: dict):
        self._visible_box(id)
        pan_to(lambda: self.map_state(id), self._drag, location)

    def map_state(self, id: int | None = None) -> dict | None:
        if id is not None:
            return self.find_element(id).evaluate(STATE_EVALUATE_SCRIPT)
        try:
            return self.page.evaluate(f"{STATE_EVALUATE_SCRIPT}(null)")
        except Error:
            # Only a report: a page that is navigating has none.
            return None

    def _drag(self, start: tuple[float, float], end: tuple[float, float]):
        # Drag like a user: maps ignore a press and release without moves between,
        # and fling when released while the pointer is still moving.
        self.page.mouse.move(*start)
        self.page.mouse.down()
        try:
            self.page.mouse.move(*end, steps=PAN_STEPS)
            self.page.wait_for_timeout(PAN_HOLD_DELAY * 1000)
        finally:
            self.page.mouse.up()
        self.page.wait_for_timeout(PAN_SETTLE_DELAY * 1000)

    def zoom(self, id: int, direction: ZoomDirection, target: dict | None = None):
        box = self._visible_box(id)
        point = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        if target:
            point = self._zoom_point(id, box, target)
        # Wheel with Control held is what a trackpad pinch sends. Maps zoom on it
        # even when they leave the plain wheel to the page. They zoom around the
        # pointer, so what is under it stays in place.
        self.page.mouse.move(*point)
        self.page.evaluate(ZOOM_WHEEL_PROBE)
        self.page.keyboard.down("Control")
        try:
            self.page.mouse.wheel(0, zoom_wheel_delta(direction))
            received = self.page.evaluate(ZOOM_WHEEL_RECEIVED)
            for delta in remaining_zoom_wheel_deltas(direction, received):
                self.page.mouse.wheel(0, delta)
        finally:
            self.page.keyboard.up("Control")
        self.page.wait_for_timeout(ZOOM_SETTLE_DELAY * 1000)

    def _zoom_point(self, id: int, box: dict, target: dict) -> tuple[float, float]:
        """Where to hold the pointer to zoom on the target, which must be in view."""
        pin = self.find_element(target["id"]) if "id" in target else None
        point = zoom_point(zoom_state(self.map_state(id), box), target, pin.bounding_box() if pin else None)
        if pin:
            control = pin.evaluate(CONTROL_AT_EVALUATE_SCRIPT, list(point))
        else:
            control = self.page.evaluate(CONTROL_AT_PAGE_SCRIPT, list(point))
        if control:
            raise control_error(control)
        return point

    def _visible_box(self, id: int) -> dict:
        """The part of the element that is on screen, in page viewport coordinates."""
        element = self.find_element(id)
        self._scroll_element_if_needed(element)
        box = element.bounding_box()
        if not box:
            raise RuntimeError(f"Element {id} is not visible")
        viewport = self.page.viewport_size or self.page.evaluate("({ width: innerWidth, height: innerHeight })")
        return clip_to_viewport(box, viewport)

    @property
    def title(self) -> str:
        return self.page.title()

    def type(self, id: int, text: str):
        element = self.find_element(id)
        self._scroll_element_if_needed(element)
        element.fill(text)

    def upload(self, id: int, paths: list[str]):
        element = self.find_element(id)
        with self.page.expect_file_chooser(timeout=5000) as fc_info:
            element.click(force=True)
        file_chooser = fc_info.value
        file_chooser.set_files(paths)

    @property
    def url(self) -> str:
        return self.page.url

    @property
    def app(self) -> str:
        return urlparse(self.page.url).hostname or "unknown"

    def find_element(self, id: int) -> Locator:
        accessibility_element = self.accessibility_tree.element_by_id(id)
        frame = accessibility_element.frame or self.page.main_frame

        backend_node_id = accessibility_element.backend_node_id
        if backend_node_id is None:
            raise ValueError(f"Element {id} has no backendNodeId")

        is_oopif = frame != self.page.main_frame and frame in self.oopif_frames
        session = self.page.context.new_cdp_session(frame) if is_oopif else self._cdp_session()
        try:
            # Beware!
            session.send("DOM.enable")
            session.send("DOM.getFlattenedDocument")
            node_ids = session.send(
                "DOM.pushNodesByBackendIdsToFrontend",
                {"backendNodeIds": [backend_node_id]},
            )
            node_id = node_ids["nodeIds"][0]
            session.send(
                "DOM.setAttributeValue",
                {
                    "nodeId": node_id,
                    "name": "data-alumnium-id",
                    "value": str(backend_node_id),
                },
            )
        finally:
            if is_oopif:
                session.detach()

        # TODO: We need to remove the attribute after we are done with the element,
        # but Playwright locator is lazy and we cannot guarantee when it is safe to do so.
        return frame.locator(f"css=[data-alumnium-id='{backend_node_id}']")

    def execute_script(self, script: str):
        self.page.evaluate(script)

    def print_to_pdf(self, filepath: str):
        self.page.pdf(path=filepath)

    def _scroll_element_if_needed(self, element: Locator):
        try:
            logger.debug("Attempting to hover over element")
            element.hover(trial=True, timeout=200)
        except TimeoutError as error:
            logger.debug(error.message)
            logger.debug("Hover failed, scrolling into view instead")
            self._scroll_element_into_center(element)

    def _scroll_element_into_center(self, element: Locator):
        element.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")

    def _wait_for_page_to_load(self):
        if self.client is None:
            self._init_cdp_session()
        logger.debug("Waiting for page to finish loading:")
        try:
            loaded, pending = wait_for_page_to_load(
                lambda: self.page.evaluate(WAITER_SNAPSHOT_SCRIPT),
                poll=lambda seconds: self.page.wait_for_timeout(seconds * 1000),
            )
            if not loaded:
                logger.debug(f"  <- Timed out waiting for page to load; pending requests: {pending}")
            else:
                logger.debug("  <- Page finished loading")
        except Error as error:
            if self.CONTEXT_WAS_DESTROYED_ERROR in error.message:
                logger.debug("  <- Page context has changed, retrying")
                self._wait_for_page_to_load()
            else:
                raise error

    @contextmanager
    def _autoswitch_to_new_tab(self):
        if self.client is None:
            self._init_cdp_session()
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
                    self.page.wait_for_timeout(self.NEW_TAB_DELAY)
                except Error:
                    pass

            page = next((page for page in reversed(action.pages) if not page.is_closed()), None)
            if page is None and action.announced:
                page = self._wait_for_announced_tab(context, action)
            if page is None:
                return

            logger.debug(f"Auto-switching to new tab: {page.url}")
            self._activate_page(page)
        finally:
            if self._new_tab_action is action:
                self._new_tab_action = None

    def _send_cdp_command(self, method: str, params: dict | None = None):
        return self._cdp_session().send(method, params or {})

    def _cdp_session(self) -> CDPSession:
        if self.client is None:
            return self._init_cdp_session()
        return self.client

    def _init_cdp_session(self) -> CDPSession:
        self.oopif_frames.clear()
        self.client = self._init_page_session(self.page)
        self._enable_target_auto_attach()
        return self.client

    def _init_page_session(self, page: Page) -> CDPSession:
        session = self._page_sessions.get(page)
        if session is not None:
            return session
        session = page.context.new_cdp_session(page)
        self._page_sessions[page] = session
        try:
            self._configure_page_session(session, page)
        except Error:
            self._page_sessions.pop(page, None)
            self._detach_session(session)
            raise
        return session

    def _configure_page_session(self, session: CDPSession, page: Page):
        session.send("Page.enable")
        session.send(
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

    def _wait_for_announced_tab(self, context, action: _NewTabAction) -> Page | None:
        deadline = monotonic() + self.NEW_TAB_TIMEOUT / 1000
        while monotonic() < deadline:
            timeout = max(1, min(100, int((deadline - monotonic()) * 1000)))
            try:
                page = context.wait_for_event("page", timeout=timeout)
            except TimeoutError:
                page = None
            if page is not None:
                return page
            page = next((page for page in reversed(action.pages) if not page.is_closed()), None)
            if page is not None:
                return page
        return None

    def _enable_target_auto_attach(self):
        try:
            self._send_cdp_command(
                "Target.setAutoAttach",
                {
                    "autoAttach": True,
                    "waitForDebuggerOnStart": False,
                    "flatten": True,
                },
            )
        except Exception as e:
            logger.debug(f"Could not enable Target.setAutoAttach: {e}")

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

    def _get_oopif_nodes(self, frame_id: str, playwright_frame: Frame) -> list[dict]:
        try:
            frame_session = self.page.context.new_cdp_session(playwright_frame)
            response = frame_session.send("Accessibility.getFullAXTree", {})
            frame_session.detach()
            nodes = response.get("nodes", [])
            logger.debug(f"  -> OOPIF {frame_id[:20]}...: {len(nodes)} nodes")
            return nodes
        except Exception as e:
            logger.debug(f"  -> OOPIF {frame_id[:20]}...: failed ({e})")
            return []

    def _build_playwright_frame_map(self, frame_tree: dict) -> dict[str, Frame]:
        frame_map: dict[str, Frame] = {}

        self._map_frame_tree(frame_tree["frameTree"], self.page.main_frame, frame_map)

        # OOPIFs are absent from Page.getFrameTree — open a per-frame CDP session
        # and compare root frame ids.
        self.oopif_frames.clear()
        for playwright_frame in self.page.frames:
            if playwright_frame == self.page.main_frame:
                continue
            if playwright_frame in frame_map.values():
                continue
            try:
                frame_session = self.page.context.new_cdp_session(playwright_frame)
                frame_tree = frame_session.send("Page.getFrameTree")
                frame_session.detach()
                root_frame_id = frame_tree["frameTree"]["frame"]["id"]
                frame_map[root_frame_id] = playwright_frame
                self.oopif_frames.add(playwright_frame)
                logger.debug(f"Mapped OOPIF {root_frame_id[:20]}... to Playwright frame")
            except Exception as e:
                logger.debug(f"Could not detect OOPIF frame: {e}")

        return frame_map

    def _build_frame_owner_map(
        self,
        frame_info: dict,
        main_frame_id: str,
        oopif_frame_ids: list[str],
    ) -> dict[str, int]:
        frame_to_iframe_map: dict[str, int] = {}
        self._send_cdp_command("DOM.enable")

        def walk(fi: dict):
            frame_id = fi["frame"]["id"]
            if frame_id != main_frame_id:
                try:
                    owner_info = self._send_cdp_command("DOM.getFrameOwner", {"frameId": frame_id})
                    frame_to_iframe_map[frame_id] = owner_info["backendNodeId"]
                    logger.debug(
                        f"Frame {frame_id[:20]}... owned by iframe backendNodeId={owner_info['backendNodeId']}"
                    )
                except Exception as e:
                    logger.debug(f"Could not get frame owner for {frame_id[:20]}...: {e}")
            for child in fi.get("childFrames", []):
                walk(child)

        walk(frame_info)

        for oopif_frame_id in oopif_frame_ids:
            try:
                owner_info = self._send_cdp_command("DOM.getFrameOwner", {"frameId": oopif_frame_id})
                frame_to_iframe_map[oopif_frame_id] = owner_info["backendNodeId"]
                logger.debug(
                    f"OOPIF {oopif_frame_id[:20]}... owned by iframe backendNodeId={owner_info['backendNodeId']}"
                )
            except Exception as e:
                logger.debug(f"Could not get frame owner for OOPIF {oopif_frame_id[:20]}...: {e}")

        return frame_to_iframe_map

    def _get_frame_nodes(self, frame_id: str) -> list[dict]:
        try:
            response = self._send_cdp_command("Accessibility.getFullAXTree", {"frameId": frame_id})
            nodes = response.get("nodes", [])
            logger.debug(f"  -> Frame {frame_id[:20]}...: {len(nodes)} nodes")
            return nodes
        except Exception as e:
            logger.debug(f"  -> Frame {frame_id[:20]}...: failed ({e})")
            return []

    def _setup_page_tracking(self, initial_page: Page):
        initial_page.context.on("page", self._on_page_opened)
        self._track_page(initial_page)

    def _track_page(self, page: Page):
        if page in self._tracked_pages:
            return
        self._tracked_pages.add(page)
        page.on("close", self._on_page_close)

    @staticmethod
    def _detach_session(session: CDPSession):
        try:
            session.detach()
        except Error:
            pass

    def _on_page_opened(self, page: Page):
        logger.debug(f"New tab opened: {page.url}")
        self._track_page(page)
        if self._new_tab_action is not None:
            self._new_tab_action.pages.append(page)

    def _on_page_close(self, page: Page):
        logger.debug(f"Page closed: {page.url}")
        self._tracked_pages.discard(page)
        session = self._page_sessions.pop(page, None)
        if session is not None:
            self._detach_session(session)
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
        try:
            self.page.wait_for_timeout(100)
        except Error:
            pass
        pages = self._open_tabs()
        if len(pages) <= 1:
            return  # Only one tab, nothing to switch

        current_index = pages.index(self.page)
        self._activate_page(pages[(current_index + 1) % len(pages)])
        self.page.wait_for_load_state()

    def switch_to_previous_tab(self):
        try:
            self.page.wait_for_timeout(100)
        except Error:
            pass
        pages = self._open_tabs()
        if len(pages) <= 1:
            return  # Only one tab, nothing to switch

        current_index = pages.index(self.page)
        self._activate_page(pages[(current_index - 1) % len(pages)])
        self.page.wait_for_load_state()

    def _activate_page(self, page: Page):
        if page is not self.page:
            self._previous_page = self.page
        self.page = page
        self._track_page(page)
        self.reset_accessibility_tree()
        self._init_cdp_session()

    def _open_tabs(self) -> list[Page]:
        return [page for page in self.page.context.pages if not page.is_closed()]
