from unittest.mock import MagicMock, patch

import pytest

from alumnium.alumni import Alumni
from alumnium.area import Area
from alumnium.clients.http_client import HttpClient


def http_client() -> HttpClient:
    client = HttpClient.__new__(HttpClient)
    client.base_url = "http://localhost:8013"
    client.session_id = "session"
    return client


def find_element_body(**kwargs) -> dict:
    with patch("alumnium.clients.http_client.post") as post:
        post.return_value.json.return_value = {"elements": [{"id": 1, "explanation": "button"}]}
        element = http_client().find_element("login button", "<tree/>", app="app", **kwargs)

    assert element == {"id": 1, "explanation": "button"}
    assert post.call_args.args[0] == "http://localhost:8013/v1/sessions/session/elements"
    return post.call_args.kwargs["json"]


def test_find_element_omits_cache_by_default():
    assert find_element_body() == {"description": "login button", "accessibility_tree": "<tree/>", "app": "app"}


def test_find_element_sends_cache_false():
    assert find_element_body(cache=False) == {
        "description": "login button",
        "accessibility_tree": "<tree/>",
        "app": "app",
        "cache": False,
    }


def analyze_changes_body(**kwargs) -> dict:
    with patch("alumnium.clients.http_client.post") as post:
        post.return_value.json.return_value = {"result": "The map moved"}
        result = http_client().analyze_changes("<a/>", "http://a", "<b/>", "http://b", app="app", **kwargs)

    assert result == "The map moved"
    assert post.call_args.args[0] == "http://localhost:8013/v1/sessions/session/changes"
    return post.call_args.kwargs["json"]


def test_analyze_changes_omits_screenshots_by_default():
    assert analyze_changes_body() == {
        "before": {"accessibility_tree": "<a/>", "url": "http://a"},
        "after": {"accessibility_tree": "<b/>", "url": "http://b"},
        "app": "app",
    }


def test_analyze_changes_sends_screenshots():
    body = analyze_changes_body(before_screenshot="before", after_screenshot="after")

    assert body["before"]["screenshot"] == "before"
    assert body["after"]["screenshot"] == "after"


def test_alumni_find_passes_cache_to_client():
    alumni = MagicMock()
    alumni.client.find_element.return_value = {"id": 1}

    Alumni.find(alumni, "login button", cache=False)

    assert alumni.client.find_element.call_args.kwargs["cache"] is False


def test_area_find_passes_cache_to_client():
    area = MagicMock()
    area.client.find_element.return_value = {"id": 1}

    Area.find(area, "login button", cache=False)

    assert area.client.find_element.call_args.kwargs["cache"] is False


def create_session_body(**kwargs) -> dict:
    with patch("alumnium.clients.http_client.post") as post:
        post.return_value.json.return_value = {"session_id": "session", "model": "openai/gpt-5-nano"}
        HttpClient("http://localhost:8013", None, "chromium", {}, **kwargs)

    assert post.call_args.args[0] == "http://localhost:8013/v1/sessions"
    return post.call_args.kwargs["json"]


def test_init_omits_knowledge_by_default():
    assert "knowledge" not in create_session_body()


def test_init_sends_knowledge_scope():
    assert create_session_body(knowledge="shop")["knowledge"] == "shop"


def test_add_lesson_raises_with_server_message():
    with patch("alumnium.clients.http_client.post") as post:
        post.return_value.ok = False
        post.return_value.json.return_value = {"message": "Error: Can't learn do lesson before the app is known"}
        with pytest.raises(RuntimeError, match="before the app is known"):
            http_client().add_lesson("do", "log in", ["click 'Login'"], app="about:blank")


def test_forget_lesson_sends_app():
    with patch("alumnium.clients.http_client.post") as post:
        post.return_value.json.return_value = {"forgotten": True}
        assert http_client().forget_lesson("do", "log in", app="example.com")

    assert post.call_args.kwargs["json"] == {
        "kind": "do",
        "instruction": "log in",
        "layer": "product",
        "app": "example.com",
    }
