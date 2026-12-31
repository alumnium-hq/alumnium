# ruff: noqa: E501
import unicodedata
from pathlib import Path

from pytest import fixture, raises

from alumnium.accessibility import UIAutomator2AccessibilityTree


def tree(filename: str) -> UIAutomator2AccessibilityTree:
    with open(Path(__file__).parent.parent / "fixtures" / f"{filename}.xml", "r", encoding="UTF-8") as f:
        xml = unicodedata.normalize("NFKC", f.read())
    return UIAutomator2AccessibilityTree(xml)


@fixture
def simple_tree() -> UIAutomator2AccessibilityTree:
    return tree("uiautomator2_accessibility_tree")


def test_element_by_id(simple_tree: UIAutomator2AccessibilityTree):
    print(simple_tree.to_str())
    element = simple_tree.element_by_id(9)
    assert element.id == 9
    assert element.androidresourceid == "org.wikipedia.alpha:id/fragment_container"
    assert element.type == "android.widget.FrameLayout"


def test_scope_to_area_returns_original_if_not_found(simple_tree: UIAutomator2AccessibilityTree):
    # Try to scope to a non-existent element
    result = simple_tree.scope_to_area(99999)
    # Should return the original tree when element not found
    assert result.to_str() == simple_tree.to_str()


def test_scope_to_area_preserves_full_tree_ids(simple_tree: UIAutomator2AccessibilityTree):
    area = simple_tree.scope_to_area(9)

    assert area.element_by_id(9) == simple_tree.element_by_id(9)
    assert area.element_by_id(12) == simple_tree.element_by_id(12)
    with raises(KeyError):
        area.element_by_id(8)
