from datetime import datetime
from os import getenv
from pathlib import Path
from time import sleep

from appium.options.android import UiAutomator2Options
from appium.options.ios import XCUITestOptions
from appium.webdriver.client_config import AppiumClientConfig
from appium.webdriver.webdriver import WebDriver as Appium
from behave import fixture, use_fixture
from behave.contrib.scenario_autoretry import patch_scenario_with_autoretry
from playwright.sync_api import Page, sync_playwright
from selenium.webdriver.chrome.options import Options as ChromeOptions
from selenium.webdriver.chrome.webdriver import WebDriver as ChromeDriver
from selenium.webdriver.firefox.options import Options as FirefoxOptions
from selenium.webdriver.firefox.webdriver import WebDriver as FirefoxDriver
from selenium.webdriver.remote.webdriver import WebDriver as SeleniumWebDriver

from alumnium import Alumni
from alumnium.drivers.appium_driver import AppiumDriver
from examples.test_threshold import get_pass_threshold, process_pass_threshold

driver_name = getenv("ALUMNIUM_DRIVER", "selenium")
headless = getenv("ALUMNIUM_PLAYWRIGHT_HEADLESS", "true")
selenium_browser = getenv("ALUMNIUM_SELENIUM_BROWSER", "chrome")
selenium_browser_version = getenv("ALUMNIUM_SELENIUM_BROWSER_VERSION")
model_label = getenv("ALUMNIUM_MODEL")
run_model_name = f"ALUMNIUM_MODEL={model_label}" if model_label else "server-set model"
get_pass_threshold()


@fixture
def driver(context):
    if driver_name == "playwright":
        with sync_playwright() as playwright:
            is_headless = headless.lower() == "true"
            browser = playwright.chromium.launch(headless=is_headless)
            browser_context = browser.new_context(record_video_dir="reports/videos/")
            browser_context.tracing.start(screenshots=True, snapshots=True)
            context.driver = browser_context.new_page()
            yield context.driver
            browser_context.tracing.stop(path="reports/traces/behave.zip")
    elif driver_name == "selenium" and selenium_browser == "firefox":
        options = FirefoxOptions()
        options.enable_bidi = True
        options.browser_version = selenium_browser_version or "stable"
        context.driver = FirefoxDriver(options=options)
        yield context.driver
        context.driver.quit()
    elif driver_name == "selenium":
        options = ChromeOptions()
        if selenium_browser_version:
            options.browser_version = selenium_browser_version
        context.driver = ChromeDriver(options=options)
        yield context.driver
        context.driver.quit()
    elif driver_name == "appium-ios":
        options = XCUITestOptions()
        options.automation_name = "XCUITest"
        options.device_name = "iPhone 16"
        options.platform_name = "iOS"

        lt_username = getenv("LT_USERNAME")
        lt_access_key = getenv("LT_ACCESS_KEY")

        if lt_username and lt_access_key:
            options.platform_version = "18"
            options.app = "lt://APP10160422151774312193564972"  # mise //packages/python:test/system/upload:ios-app
            options.set_capability(
                "lt:options",
                {
                    "build": "Python - iOS",
                    "name": f"Behave ({run_model_name})",
                    "isRealMobile": True,
                    "network": False,
                    "visual": True,
                    "video": True,
                    "w3c": True,
                },
            )

            client_config = AppiumClientConfig(
                username=lt_username,
                password=lt_access_key,
                remote_server_addr="https://mobile-hub.lambdatest.com/wd/hub",
                direct_connection=True,
            )
        else:
            options.platform_version = "18.4"
            # https://github.com/ayodejiayankola/To-Do-App-SwiftUI
            options.app = f"{Path(__file__).parent}/support/ToDoList.app"
            options.new_command_timeout = 300
            options.wda_launch_timeout = 90_000  # ms

            client_config = AppiumClientConfig(
                remote_server_addr="http://localhost:4723",
                direct_connection=True,
            )

        context.app = options.app
        context.driver = Appium(
            options=options,
            client_config=client_config,
        )

        yield context.driver
    elif driver_name == "appium-android":
        options = UiAutomator2Options()
        options.automation_name = "UiAutomator2"
        options.device_name = "Android Device"
        options.platform_name = "Android"

        lt_username = getenv("LT_USERNAME")
        lt_access_key = getenv("LT_ACCESS_KEY")

        if lt_username and lt_access_key:
            options.platform_version = "16"
            options.app = "lt://APP10160422151774312238697602"  # mise //packages/python:test/system/upload:android-app
            options.set_capability(
                "lt:options",
                {
                    "build": "Python - Android",
                    "name": f"Behave ({run_model_name})",
                    "isRealMobile": True,
                    "network": False,
                    "visual": True,
                    "video": True,
                    "w3c": True,
                },
            )

            client_config = AppiumClientConfig(
                username=lt_username,
                password=lt_access_key,
                remote_server_addr="https://mobile-hub.lambdatest.com/wd/hub",
                direct_connection=True,
            )
        else:
            options.platform_version = "16"
            # https://github.com/android/architecture-samples
            options.app = f"{Path(__file__).parent}/support/TodoList.apk"
            options.new_command_timeout = 300

            client_config = AppiumClientConfig(
                remote_server_addr="http://localhost:4723",
                direct_connection=True,
            )

        context.app = options.app
        context.driver = Appium(
            options=options,
            client_config=client_config,
        )

        yield context.driver
    else:
        raise NotImplementedError(f"Driver {driver_name} not implemented")


@fixture
def alumnium(context):
    context.al = Alumni(context.driver)
    if isinstance(context.al.driver, AppiumDriver):
        context.al.driver.autoswitch_contexts = False  # Slow!
        context.al.driver.delay = 0.1
        if driver_name == "appium-android":
            context.al.driver.hide_keyboard_after_typing = True
            context.al.driver.delay = 2
            # Workaround for LambdaTest stale page source issue
            context.al.driver.double_fetch_page_source = True

    context.al.knowledge.on("web").do(
        goal='create a new task "this is Al"',
        actions=[
            'type "this is Al" in textbox "what needs to be done"',
            'press key "Enter"',
        ],
    )
    context.al.knowledge.on("web").do(
        goal='mark the "this is Al" task as completed',
        actions=['click checkbox near the "this is Al" task'],
    )
    context.al.knowledge.on("web").do(
        goal='delete the "this is Al" task',
        actions=[
            'hover the "this is Al" task',
            'click button "x" near the "this is Al" task',
        ],
    )

    context.al.knowledge.on("ios").do(
        goal='create a new task "this is Al"',
        actions=[
            'type "this is Al" to a text field',
            "click save button",
        ],
    )
    context.al.knowledge.on("ios").do(
        goal='mark the "this is Al" task as completed',
        actions=['click image near the "this is Al" task'],
    )
    context.al.knowledge.on("ios").do(
        goal='delete the "this is Al" task',
        actions=[
            "click edit button",
            'click image "-" near the "this is Al" task',
            'click button "Delete" near the "this is Al" task',
            "click done button",
        ],
    )
    context.al.knowledge.on("ios").check(
        '"this is Al" task is marked as completed',
        "completed task has a checkmark circle image to the left of the task title",
    )
    context.al.knowledge.on("ios").check(
        '"this is Al" task is not marked as completed',
        "uncompleted task has a circle image to the left of the task title",
    )

    context.al.knowledge.on("android").do(
        goal='create a new task "this is Al"',
        actions=[
            'type "this is Al" in "Title" textbox',
            'type "this is Al" in "Enter your task here" textbox',
            "click button 'Save'",
        ],
    )
    context.al.knowledge.on("android").do(
        goal='mark the "this is Al" task as completed',
        actions=['click checkbox near the "this is Al" task'],
    )
    context.al.knowledge.on("android").do(
        goal='delete the "this is Al" task',
        actions=[
            "click on the 'this is Al' task to open details (click on its parent View)",
            "click button 'Delete'",
        ],
    )
    context.al.knowledge.on("android").get("titles of tasks", "texts of TextViews with Checkboxes")

    yield context.al
    context.al.quit()


def before_all(context):
    context.scenario_results = {}
    use_fixture(driver, context)
    use_fixture(alumnium, context)

    for formatter in context._runner.formatters:
        if formatter.name == "html-pretty":
            context.embed = formatter.embed


def before_feature(_, feature):
    if getenv("CI", "false").lower() == "true":
        for scenario in feature.walk_scenarios():
            patch_scenario_with_autoretry(scenario, max_attempts=2)


def after_scenario(context, scenario):
    scenario_key = (scenario.filename, scenario.line)
    if scenario.status == "passed":
        context.scenario_results[scenario_key] = "passed"
        context.al.cache.save()
    else:
        context.scenario_results[scenario_key] = "error" if scenario.hook_failed else "failed"
        context.al.cache.discard()

    for formatter in context._runner.formatters:
        if formatter.name == "html-pretty":
            timestamp = datetime.now().strftime("%H-%M-%S")
            if isinstance(context.driver, (SeleniumWebDriver, Appium)):
                context.driver.save_screenshot(f"reports/screenshot-{timestamp}.png")
            elif isinstance(context.driver, Page):
                context.driver.screenshot(path=f"reports/screenshot-{timestamp}.png")
            formatter.embed(
                mime_type="image/png",
                data=f"reports/screenshot-{timestamp}.png",
                caption="Screenshot",
            )
            formatter.embed(
                mime_type="text/plain",
                data=f"Usage: {context.al.stats}",
                caption="Tokens used",
            )

    if isinstance(context.driver, Appium):
        if driver_name == "appium-ios":
            context.driver.terminate_app("com.ayodeji.TodoList")
            context.driver.remove_app("com.ayodeji.TodoList")
            context.driver.install_app(context.app)
        elif driver_name == "appium-android":
            context.driver.terminate_app("com.example.android.architecture.blueprints.main")
            context.driver.remove_app("com.example.android.architecture.blueprints.main")
            context.driver.install_app(context.app)
            context.driver.activate_app("com.example.android.architecture.blueprints.main")
            sleep(2)


def after_all(context):
    results = list(context.scenario_results.values())
    if context.aborted or "error" in results:
        return
    threshold_status = process_pass_threshold(results.count("passed"), results.count("failed"))
    context._runner.failed = threshold_status != 0
