from math import ceil
from time import sleep
from typing import Literal
from urllib.parse import urlparse

from appium.webdriver import Remote
from appium.webdriver.common.appiumby import AppiumBy as By
from appium.webdriver.webelement import WebElement
from selenium.common.exceptions import NoSuchElementException, UnknownMethodException
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys

from ..accessibility import UIAutomator2AccessibilityTree, XCUITestAccessibilityTree
from ..logutils import get_logger
from ..tools.click_tool import ClickTool
from ..tools.drag_and_drop_tool import DragAndDropTool
from ..tools.press_key_tool import PressKeyTool
from ..tools.type_tool import TypeTool
from .base_driver import BaseDriver
from .keys import Key
from .map_gestures import ZoomDirection
from .scroll_area import ScrollDirection

logger = get_logger(__name__)

BROWSER_APP_IDS = {"com.apple.mobilesafari", "com.android.chrome"}


class AppiumDriver(BaseDriver):
    def __init__(self, driver: Remote):
        self.driver = driver
        self.supported_tools = {
            ClickTool,
            DragAndDropTool,
            PressKeyTool,
            TypeTool,
        }
        self.autoswitch_contexts = True
        self.delay: float = 0
        self.hide_keyboard_after_typing = False
        self.double_fetch_page_source = False
        self.platform: Literal["ios", "android"]
        if self.driver.capabilities.get("automationName", "").lower() == "uiautomator2":
            self.platform = "android"
        else:
            self.platform = "ios"

    def _fetch_accessibility_tree(self) -> XCUITestAccessibilityTree | UIAutomator2AccessibilityTree:
        self._ensure_native_app_context()
        sleep(self.delay)
        # Hacky workaround for cloud providers reporting stale page source.
        # Intentionally fetch and discard the page source to refresh internal state.
        if self.double_fetch_page_source:
            _ = self.driver.page_source
        xml_string = self.driver.page_source

        if self.platform == "android":
            return UIAutomator2AccessibilityTree(xml_string)
        else:
            return XCUITestAccessibilityTree(xml_string)

    def click(self, id: int) -> None:
        self._ensure_native_app_context()
        element = self.find_element(id)
        self._scroll_into_view(element)
        element.click()

    def drag_slider(self, id: int, value: float) -> None:
        raise NotImplementedError("Dragging slider is not supported for this driver")

    def drag_and_drop(self, from_id: int, to_id: int) -> None:
        self._ensure_native_app_context()
        from_element = self.find_element(from_id)
        to_element = self.find_element(to_id)
        self._scroll_into_view(from_element)
        self.driver.drag_and_drop(from_element, to_element)

    def press_key(self, key: Key) -> None:
        self._ensure_native_app_context()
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

    def back(self) -> None:
        self.driver.back()

    def visit(self, url: str) -> None:
        self.driver.get(url)

    def quit(self) -> None:
        self.driver.quit()

    @property
    def screenshot(self) -> str:
        return self.driver.get_screenshot_as_base64()

    def element_screenshot(self, id: int) -> str:
        self._ensure_native_app_context()
        return self.find_element(id).screenshot_as_base64

    def scroll_to(self, id: int):
        element = self.find_element(id)
        self._scroll_into_view(element)

    def scroll_in_direction(self, id: int, direction: ScrollDirection):
        raise NotImplementedError("Scrolling in direction is not supported for this driver")

    def pan_in_direction(self, id: int, direction: ScrollDirection):
        raise NotImplementedError("Panning in direction is not supported for this driver")

    def zoom(self, id: int, direction: ZoomDirection):
        raise NotImplementedError("Zooming is not supported for this driver")

    @property
    def title(self) -> str:
        self._ensure_webview_context()
        try:
            return self.driver.title
        except UnknownMethodException:
            return ""

    def type(self, id: int, text: str):
        self._ensure_native_app_context()
        element = self.find_element(id)
        self._scroll_into_view(element)
        element.clear()
        element.send_keys(text)
        if self.hide_keyboard_after_typing and self.driver.is_keyboard_shown():
            self._hide_keyboard()

    @property
    def url(self) -> str:
        self._ensure_webview_context()
        try:
            return self.driver.current_url
        except UnknownMethodException:
            return ""

    @property
    def app(self) -> str:
        """
        Identifies the app under test. In mobile browsers, it's the website rather than the browser,
        so different websites don't share the cache and learned lessons.
        """
        caps = self.driver.capabilities
        app_id = (
            caps.get("appPackage")
            or caps.get("bundleId")
            or caps.get("appium:appPackage")
            or caps.get("appium:bundleId")
        )

        if caps.get("browserName") or app_id in BROWSER_APP_IDS:
            url = self.url
            if url:
                return urlparse(url).hostname or "unknown"

        return app_id or "unknown"

    def find_element(self, id: int) -> WebElement:
        element = self.accessibility_tree.element_by_id(id)
        if self.platform == "ios":
            return self._find_element_ios(element)
        else:
            return self._find_element_android(element)

    def execute_script(self, script: str):
        self._ensure_webview_context()
        self.driver.execute_script(script)

    def _ensure_native_app_context(self):
        if not self.autoswitch_contexts:
            return

        if self.driver.current_context != "NATIVE_APP":
            self.driver.switch_to.context("NATIVE_APP")

    def _ensure_webview_context(self):
        if not self.autoswitch_contexts:
            return

        for context in reversed(self.driver.contexts):
            if "WEBVIEW" in context:
                self.driver.switch_to.context(context)
                return

    # Use iOS Predicate locators for XCUITest
    def _find_element_ios(self, element):
        predicate = f'type == "{element.type}"'

        props = {}
        if element.name:
            props["name"] = element.name
        if element.value:
            props["value"] = element.value
        if element.label:
            props["label"] = element.label

        if props:
            props = [f'{k} == "{v}"' for k, v in props.items()]
            props_str = " AND ".join(props)
            predicate += f" AND {props_str}"

        index = element.index or 0
        logger.debug(f"Finding element by predicate: {predicate} (index {index})")
        if not index:
            return self.driver.find_element(By.IOS_PREDICATE, predicate)  # type: ignore[reportReturnType]

        # Multiple elements match the predicate, pick the one from the tree
        elements = self.driver.find_elements(By.IOS_PREDICATE, predicate)
        if index >= len(elements):
            raise NoSuchElementException(
                f"No element found by predicate: {predicate} at index {index}, found {len(elements)} elements"
            )
        return elements[index]  # type: ignore[reportReturnType]

    # Use XPath for UIAutomator2
    def _find_element_android(self, element):
        xpath = f"//{element.type}"

        props = {}
        if element.androidresourceid:
            props["resource-id"] = element.androidresourceid
        if element.androidbounds:
            props["bounds"] = element.androidbounds

        if props:
            props = [f'@{k}="{v}"' for k, v in props.items()]
            xpath += f"[{' and '.join(props)}]"

        logger.debug(f"Finding element by xpath: {xpath}")
        return self.driver.find_element(By.XPATH, xpath)  # type: ignore[reportReturnType]

    def _hide_keyboard(self):
        if self.platform == "android":
            self.driver.hide_keyboard()
        else:
            # Tap to the top left corner of the keyboard to dismiss it
            keyboard = self.driver.find_element(By.IOS_PREDICATE, 'type == "XCUIElementTypeKeyboard"')
            size = keyboard.size
            actions = ActionChains(self.driver)
            actions.move_to_element(keyboard)
            actions.move_by_offset(-ceil(size["width"] / 2), -ceil(size["height"] / 2))
            actions.click()
            actions.perform()

    def _scroll_into_view(self, element: WebElement):
        if self.platform == "android":
            self._scroll_into_view_android(element)
        else:
            self.driver.execute_script("mobile: scrollToElement", {"elementId": element.id})

    def _scroll_into_view_android(self, element: WebElement, max_scrolls: int = 10, direction: str = "up"):
        """
        Scroll to element on Android using swipe gestures.
        Implementation based on WebDriverIO's scrollIntoView for native mobile apps.

        Args:
            element: The WebElement to scroll to
            max_scrolls: Maximum number of swipe attempts (default: 10)
            direction: Scroll direction - "up" scrolls content down, "down" scrolls content up (default: "up")
        """
        if element.is_displayed():
            return

        # Calculate swipe coordinates based on direction
        window_size = self.driver.get_window_size()
        width = window_size["width"]
        height = window_size["height"]
        # Use center horizontal position and 20% to 80% vertical range
        center_x = width // 2
        start_y = int(height * 0.8) if direction == "up" else int(height * 0.2)
        end_y = int(height * 0.2) if direction == "up" else int(height * 0.8)

        for scroll_count in range(max_scrolls):
            try:
                if element.is_displayed():
                    logger.debug(f"Element scrolled into view after {scroll_count} swipes")
                    return
            except Exception as e:
                # Element might be stale, continue scrolling
                logger.debug(f"Element check failed: {e}")

            logger.debug(f"Performing swipe {scroll_count + 1}/{max_scrolls} in direction '{direction}'")
            self.driver.swipe(center_x, start_y, center_x, end_y, duration=300)
            sleep(0.1)

        # Element still not visible after max scrolls
        logger.warning(
            f"Element not visible after {max_scrolls} scrolls. "
            f"Try adjusting the scroll direction or increase max_scrolls."
        )

    def switch_to_next_tab(self) -> None:
        raise NotImplementedError("Tab switching not supported for this driver")

    def switch_to_previous_tab(self) -> None:
        raise NotImplementedError("Tab switching not supported for this driver")

    def print_to_pdf(self, filepath: str):
        raise NotImplementedError("Printing to PDF not supported for this driver")
