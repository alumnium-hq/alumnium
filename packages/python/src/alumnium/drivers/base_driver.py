from abc import ABC, abstractmethod

from ..accessibility import BaseAccessibilityTree
from . import Element
from .keys import Key
from .map_gestures import ZoomDirection
from .scroll_area import ScrollDirection


class BaseDriver(ABC):
    @property
    def accessibility_tree(self) -> BaseAccessibilityTree:
        cached = getattr(self, "_cached_accessibility_tree", None)
        if cached is None:
            cached = self._fetch_accessibility_tree()
            self.set_accessibility_tree(cached)
        return cached

    def set_accessibility_tree(self, tree: BaseAccessibilityTree):
        self._cached_accessibility_tree = tree

    def reset_accessibility_tree(self):
        self._cached_accessibility_tree = None

    @abstractmethod
    def _fetch_accessibility_tree(self) -> BaseAccessibilityTree:
        pass

    @abstractmethod
    def click(self, id: int):
        pass

    @abstractmethod
    def drag_slider(self, id: int, value: float):
        pass

    @abstractmethod
    def drag_and_drop(self, from_id: int, to_id: int):
        pass

    @abstractmethod
    def press_key(self, key: Key):
        pass

    @abstractmethod
    def quit(self):
        pass

    @abstractmethod
    def back(self):
        pass

    @abstractmethod
    def visit(self, url: str):
        pass

    @property
    @abstractmethod
    def screenshot(self) -> str:
        pass

    def element_screenshot(self, id: int) -> str:
        """
        Takes a screenshot of a single element. Drivers that cannot capture
        individual elements fall back to the whole page/screen screenshot.
        """
        return self.screenshot

    @abstractmethod
    def scroll_to(self, id: int):
        pass

    @abstractmethod
    def scroll_in_direction(self, id: int, direction: ScrollDirection):
        pass

    @abstractmethod
    def pan_in_direction(self, id: int, direction: ScrollDirection):
        pass

    @abstractmethod
    def zoom(self, id: int, direction: ZoomDirection, target: dict | None = None):
        pass

    def pan_to_location(self, id: int, location: dict):
        """Drags a map until the location is at its center. Only browsers can."""
        raise NotImplementedError("Panning a map to a location is not supported here")

    def map_state(self, id: int | None = None) -> dict | None:
        """What the map on screen shows, or None when there is none to describe."""
        return None

    @property
    @abstractmethod
    def title(self) -> str:
        pass

    @abstractmethod
    def type(self, id: int, text: str):
        pass

    @property
    @abstractmethod
    def url(self) -> str:
        pass

    @property
    @abstractmethod
    def app(self) -> str:
        pass

    @abstractmethod
    def find_element(self, id: int) -> Element:
        pass

    @abstractmethod
    def execute_script(self, script: str):
        pass

    @abstractmethod
    def switch_to_next_tab(self):
        pass

    @abstractmethod
    def switch_to_previous_tab(self):
        pass

    @abstractmethod
    def print_to_pdf(self, filepath: str):
        pass
