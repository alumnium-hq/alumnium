from abc import abstractmethod
from time import sleep
from typing import TYPE_CHECKING, Callable
from urllib.parse import urlparse

from retry import retry
from selenium.common.exceptions import MoveTargetOutOfBoundsException, WebDriverException
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.actions.wheel_input import ScrollOrigin
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.remote.errorhandler import ElementNotInteractableException, JavascriptException
from selenium.webdriver.remote.webdriver import WebDriver
from selenium.webdriver.remote.webelement import WebElement

from .. import FULL_PAGE_SCREENSHOT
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
    ZOOM_WHEEL_STEPS,
    ZoomDirection,
    pan_points,
    zoom_wheel_delta,
)
from .map_state import (
    CONTROL_AT_EXECUTE_SCRIPT,
    STATE_EXECUTE_SCRIPT,
    control_error,
    pan_to,
    zoom_point,
    zoom_state,
)
from .scroll_area import EXECUTE_SCRIPT, SETTLE_DELAY, ScrollDirection, wheel_delta
from .slider import Slider, SliderActions
from .waiter import WAITER_SCRIPT, WAITER_SNAPSHOT_SCRIPT, wait_for_page_to_load

if TYPE_CHECKING:
    from .selenium import BiDiDriver, CdpDriver

logger = get_logger(__name__)


class SeleniumDriver(BaseDriver):
    """
    WebDriver actions shared by the browser-specific Selenium drivers, which
    differ in how they build accessibility trees and locate elements.
    """

    @staticmethod
    def of(driver: WebDriver) -> "CdpDriver | BiDiDriver":
        from .selenium import BiDiDriver, CdpDriver

        if driver.capabilities.get("browserName", "").lower() == "firefox":
            return BiDiDriver(driver)
        else:
            return CdpDriver(driver)

    def __init__(self, driver: WebDriver):
        self.driver = driver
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
        self._init_page_scripts()

    @property
    @abstractmethod
    def platform(self) -> str:
        pass

    @abstractmethod
    def _init_page_scripts(self):
        pass

    @abstractmethod
    def find_element(self, id: int) -> WebElement:
        pass

    def _close_connections(self):
        pass

    def _with_navigation_wait(self, func: Callable):
        return func()

    @staticmethod
    def _autoswitch_to_new_tab(func: Callable) -> Callable:  # type: ignore[reportSelfClsParameterName]
        """Decorator that automatically switches to new tabs opened during method execution."""

        def wrapper(self: "SeleniumDriver", *args, **kwargs):
            if not self.autoswitch_to_new_tab:
                return self._with_navigation_wait(lambda: func(self, *args, **kwargs))

            current_handles = self.driver.window_handles
            result = self._with_navigation_wait(lambda: func(self, *args, **kwargs))
            new_handles = self.driver.window_handles
            new_tabs = [handle for handle in new_handles if handle not in current_handles]
            if new_tabs:
                # Only switch to the last new tab opened, as only one tab can be active at a time.
                # This is intentional and avoids unnecessary context switches.
                last_handle = new_tabs[-1]
                if last_handle != self.driver.current_window_handle:
                    self.driver.switch_to.window(last_handle)
                    logger.debug(f"Auto-switching to new tab: {self.driver.title} ({self.driver.current_url})")
            return result

        return wrapper

    @_autoswitch_to_new_tab
    def click(self, id: int):
        element = self.find_element(id)
        self._scroll_element_into_center(element)
        try:
            ActionChains(self.driver).move_to_element(element).click().perform()
        except (ElementNotInteractableException, MoveTargetOutOfBoundsException):
            # Fallback to direct click if ActionChains fails (e.g. for <option> elements,
            # which Firefox reports as out of bounds)
            element.click()

    def drag_slider(self, id: int, value: float):
        element = self.find_element(id)
        self._scroll_element_into_center(element)
        is_slider = Slider.set(
            SliderActions(
                next=lambda reset: self.driver.execute_script(Slider.EXECUTE_SCRIPT, element, value, reset),
                # Pointer offsets are relative to the element's center. The pointer
                # stays pressed between performs until it is released.
                down=lambda point: (
                    ActionChains(self.driver)
                    .move_to_element_with_offset(element, *point.center_offset())
                    .click_and_hold()
                    .perform()
                ),
                move=lambda point: (
                    ActionChains(self.driver, duration=100)
                    .move_to_element_with_offset(element, *point.center_offset())
                    .perform()
                ),
                up=lambda: ActionChains(self.driver).release().perform(),
            )
        )
        if not is_slider:
            self.driver.execute_script(Slider.SET_INPUT_VALUE_SCRIPT, element, str(value))

    def drag_and_drop(self, from_id: int, to_id: int):
        from_element = self.find_element(from_id)
        to_element = self.find_element(to_id)
        self._scroll_element_into_center(from_element)
        actions = ActionChains(self.driver)
        actions.drag_and_drop(from_element, to_element).perform()

    def hover(self, id: int):
        element = self.find_element(id)
        self._scroll_element_into_center(element)
        actions = ActionChains(self.driver)
        actions.move_to_element(element).perform()

    @_autoswitch_to_new_tab
    def press_key(self, key: Key):
        keys = []
        if key == Key.BACKSPACE:
            keys.append(Keys.BACKSPACE)
        elif key == Key.ENTER:
            keys.append(Keys.ENTER)
        elif key == Key.ESCAPE:
            keys.append(Keys.ESCAPE)
        elif key == Key.SPACE:
            keys.append(Keys.SPACE)
        elif key == Key.TAB:
            keys.append(Keys.TAB)
        elif key == Key.ARROW_DOWN:
            keys.append(Keys.ARROW_DOWN)
        elif key == Key.ARROW_UP:
            keys.append(Keys.ARROW_UP)
        elif key == Key.ARROW_LEFT:
            keys.append(Keys.ARROW_LEFT)
        elif key == Key.ARROW_RIGHT:
            keys.append(Keys.ARROW_RIGHT)
        elif key == Key.HOME:
            keys.append(Keys.HOME)
        elif key == Key.END:
            keys.append(Keys.END)
        elif key == Key.PAGE_UP:
            keys.append(Keys.PAGE_UP)
        elif key == Key.PAGE_DOWN:
            keys.append(Keys.PAGE_DOWN)

        ActionChains(self.driver).send_keys(*keys).perform()

    def quit(self):
        self._close_connections()
        self.driver.quit()

    def back(self):
        self.driver.back()

    def visit(self, url: str):
        self.driver.get(url)

    def element_screenshot(self, id: int) -> str:
        return self.find_element(id).screenshot_as_base64

    def scroll_to(self, id: int):
        element = self.find_element(id)
        self._scroll_element_into_center(element)

    def scroll_in_direction(self, id: int, direction: ScrollDirection):
        area = self.driver.execute_script(EXECUTE_SCRIPT, self.find_element(id))
        if not area:
            raise RuntimeError(f"Element {id} has no visible scroll area")
        origin = ScrollOrigin.from_viewport(round(area["viewportX"]), round(area["viewportY"]))
        ActionChains(self.driver).scroll_from_origin(origin, *wheel_delta(direction, area)).perform()
        sleep(SETTLE_DELAY)

    def pan_in_direction(self, id: int, direction: ScrollDirection):
        element = self.find_element(id)
        self._scroll_element_into_center(element)
        # Pointer offsets are relative to the center of the element's visible part.
        width, height = self._visible_size(element)
        start, end = pan_points({"x": -width / 2, "y": -height / 2, "width": width, "height": height}, direction)
        # Drag like a user: maps ignore a press and release without moves between,
        # and fling when released while the pointer is still moving.
        actions = ActionChains(self.driver, duration=20)
        actions.move_to_element_with_offset(element, round(start[0]), round(start[1])).click_and_hold()
        for step in range(1, PAN_STEPS + 1):
            progress = step / PAN_STEPS
            actions.move_to_element_with_offset(
                element,
                round(start[0] + (end[0] - start[0]) * progress),
                round(start[1] + (end[1] - start[1]) * progress),
            )
        try:
            actions.pause(PAN_HOLD_DELAY).release().perform()
        except Exception:
            # A failed move would leave the button held for the rest of the session.
            actions.reset_actions()
            raise
        sleep(PAN_SETTLE_DELAY)

    def pan_to_location(self, id: int, location: dict):
        self._scroll_element_into_center(self.find_element(id))
        pan_to(lambda: self.map_state(id), self._drag, location)

    def map_state(self, id: int | None = None) -> dict | None:
        if id is not None:
            return self.driver.execute_script(STATE_EXECUTE_SCRIPT, self.find_element(id))
        try:
            return self.driver.execute_script(STATE_EXECUTE_SCRIPT, None)
        except WebDriverException:
            # Only a report: a page that is navigating has none.
            return None

    def _drag(self, start: tuple[float, float], end: tuple[float, float]):
        """Drags between two points of the viewport like a user, as pan_in_direction does."""
        actions = ActionChains(self.driver, duration=20)
        pointer = actions.w3c_actions.pointer_action
        pointer.move_to_location(round(start[0]), round(start[1]))
        pointer.pointer_down()
        for step in range(1, PAN_STEPS + 1):
            progress = step / PAN_STEPS
            pointer.move_to_location(
                round(start[0] + (end[0] - start[0]) * progress),
                round(start[1] + (end[1] - start[1]) * progress),
            )
        pointer.pause(PAN_HOLD_DELAY)
        pointer.pointer_up()
        try:
            actions.perform()
        except Exception:
            # A failed move would leave the button held for the rest of the session.
            actions.reset_actions()
            raise
        sleep(PAN_SETTLE_DELAY)

    def _zoom_point(self, id: int, target: dict) -> tuple[float, float]:
        """Where to hold the pointer to zoom on the target, which must be in view."""
        state = self.map_state(id)
        if not state:
            raise RuntimeError("Map has no visible area")
        pin = self.find_element(target["id"]) if "id" in target else None
        rect = (
            self.driver.execute_script("return arguments[0].getBoundingClientRect().toJSON();", pin) if pin else None
        )
        point = zoom_point(zoom_state(state, state["box"]), target, rect)
        control = self.driver.execute_script(CONTROL_AT_EXECUTE_SCRIPT, pin, *point)
        if control:
            raise control_error(control)
        return point

    def zoom(self, id: int, direction: ZoomDirection, target: dict | None = None):
        element = self.find_element(id)
        self._scroll_element_into_center(element)
        # Wheel with Control held is what a trackpad pinch sends. Maps zoom on it
        # even when they leave the plain wheel to the page.
        # Each wheel move is performed on its own: Chrome drops moves that are
        # chained into one sequence. Control stays held between performs.
        origin = ScrollOrigin.from_element(element)
        if target:
            # Maps zoom around the pointer, so what is under it stays in place.
            point = self._zoom_point(id, target)
            origin = ScrollOrigin.from_viewport(round(point[0]), round(point[1]))
        ActionChains(self.driver).key_down(Keys.CONTROL).perform()
        try:
            for _ in range(ZOOM_WHEEL_STEPS):
                ActionChains(self.driver).scroll_from_origin(origin, 0, zoom_wheel_delta(direction)).perform()
        finally:
            ActionChains(self.driver).key_up(Keys.CONTROL).perform()
        sleep(ZOOM_SETTLE_DELAY)

    def _visible_size(self, element: WebElement) -> tuple[float, float]:
        """The size of the element, limited to what fits on screen."""
        rect = element.rect
        width, height = self.driver.execute_script("return [window.innerWidth, window.innerHeight];")
        return min(rect["width"], width), min(rect["height"], height)

    @property
    def title(self) -> str:
        return self.driver.title

    def type(self, id: int, text: str):
        element = self.find_element(id)
        self._scroll_element_into_center(element)
        element.clear()
        element.send_keys(text)

    def upload(self, id: int, paths: list[str]):
        element = self.find_element(id)
        element.send_keys("\n".join(paths))

    @property
    def url(self) -> str:
        return self.driver.current_url

    @property
    def app(self) -> str:
        return urlparse(self.driver.current_url).hostname or "unknown"

    def execute_script(self, script: str):
        self.driver.execute_script(script)

    def switch_to_next_tab(self):
        handles = self.driver.window_handles
        if len(handles) <= 1:
            return
        current_index = handles.index(self.driver.current_window_handle)
        next_index = (current_index + 1) % len(handles)
        self.driver.switch_to.window(handles[next_index])
        logger.debug(f"Switched to next tab: {self.driver.title} ({self.driver.current_url})")

    def switch_to_previous_tab(self):
        handles = self.driver.window_handles
        if len(handles) <= 1:
            return
        current_index = handles.index(self.driver.current_window_handle)
        prev_index = (current_index - 1) % len(handles)
        self.driver.switch_to.window(handles[prev_index])
        logger.debug(f"Switched to previous tab: {self.driver.title} ({self.driver.current_url})")

    def _scroll_element_into_center(self, element: WebElement):
        self.driver.execute_script("arguments[0].scrollIntoView({block: 'center', behavior: 'instant'});", element)

    @retry(JavascriptException, tries=2, delay=0.1, backoff=2)  # type: ignore[reportArgumentType]
    def _wait_for_page_to_load(self):
        logger.debug("Waiting for page to finish loading:")
        loaded, pending = wait_for_page_to_load(self._waiter_snapshot)
        if not loaded:
            logger.debug(f"  <- Timed out waiting for page to load; pending requests: {pending}")
        else:
            logger.debug("  <- Page finished loading")

    def _waiter_snapshot(self) -> dict | None:
        snapshot = self.driver.execute_script(f"return {WAITER_SNAPSHOT_SCRIPT}")
        if snapshot is None:
            self.driver.execute_script(WAITER_SCRIPT)
            snapshot = self.driver.execute_script(f"return {WAITER_SNAPSHOT_SCRIPT}")
        return snapshot
