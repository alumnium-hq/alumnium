/** A list row at `y` under a band with a floating button and a tab bar, as XCTest describes it. */
export function overlaidSource(y: number): string {
  return [
    "Application bundle identifier: com.example.app",
    "Application, label: 'App'",
    " Window, {{0.0, 0.0}, {400.0, 800.0}}, hitPoint: {200.0, 400.0}",
    "  Other, {{0.0, 0.0}, {400.0, 800.0}}, hitPoint: {200.0, 400.0}",
    `   Button, {{0.0, ${y}.0}, {400.0, 60.0}}, label: 'Log out', hitPoint: {200.0, ${y + 30}.0}`,
    `    StaticText, {{20.0, ${y}.0}, {360.0, 60.0}}, label: 'Log out', hitPoint: {200.0, ${y + 30}.0}`,
    "  Other, {{0.0, 640.0}, {400.0, 160.0}}, hitPoint: {200.0, 720.0}",
    "   Button, {{120.0, 640.0}, {160.0, 50.0}}, label: 'Switch', hitPoint: {200.0, 665.0}",
    "  Other, {{0.0, 720.0}, {400.0, 80.0}}, hitPoint: {200.0, 760.0}",
    "   Button, {{0.0, 720.0}, {100.0, 80.0}}, identifier: 'tab-home', label: 'Home', hitPoint: {50.0, 760.0}",
  ].join("\n");
}
