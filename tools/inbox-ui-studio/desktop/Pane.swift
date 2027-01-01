import Cocoa
import ApplicationServices

func attribute(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, key as CFString, &result) == .success else { return nil }
    return result
}

func children(_ node: AXUIElement) -> [AXUIElement] {
    attribute(node, "AXChildren") as? [AXUIElement] ?? []
}

func rect(_ node: AXUIElement) -> CGRect? {
    guard let origin = attribute(node, "AXPosition"), let size = attribute(node, "AXSize") else { return nil }
    var p = CGPoint.zero, s = CGSize.zero
    guard AXValueGetValue(origin as! AXValue, .cgPoint, &p),
          AXValueGetValue(size as! AXValue, .cgSize, &s) else { return nil }
    return CGRect(origin: p, size: s)
}

func panel(_ node: AXUIElement, path: String, inside: Bool = false, depth: Int = 0) -> CGRect? {
    if depth > 42 { return nil }
    let classes = attribute(node, "AXDOMClassList") as? [String] ?? []
    if classes.contains("dframe-sidebar") { return nil }
    let web = attribute(node, "AXRole") as? String == "AXWebArea"
    if web {
        guard let url = attribute(node, "AXURL") as? URL, url.host == "claude.ai", url.path == path else { return nil }
    }
    if inside, let title = attribute(node, "AXTitle") as? String,
       title.hasPrefix("Status Asks"), title.contains("Questions"), title.contains("Dismiss a glance"),
       let parent = attribute(node, "AXParent") {
        return rect(parent as! AXUIElement)
    }
    for child in children(node) {
        if let result = panel(child, path: path, inside: inside || web, depth: depth + 1) { return result }
    }
    return nil
}

let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.anthropic.claudefordesktop")
guard apps.count == 1, let app = apps.first, app.isActive, let bundle = app.bundleURL,
      let version = Bundle(url: bundle)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
      let window = attribute(AXUIElementCreateApplication(app.processIdentifier), "AXFocusedWindow"),
      let frame = panel(window as! AXUIElement, path: "/epitaxy/" + CommandLine.arguments[1]),
      let screen = NSScreen.screens.first, frame.minX >= 0, frame.minY >= 0,
      frame.maxX <= screen.frame.width, frame.maxY <= screen.frame.height else { exit(1) }
let scale = screen.backingScaleFactor
let bounds = [frame.minX, frame.minY, frame.maxX, frame.maxY].map { Int(($0 * scale).rounded()) }
let output: [String: Any] = ["bounds": bounds, "scale": scale, "app": version,
    "os": ProcessInfo.processInfo.operatingSystemVersionString, "font": NSFont.systemFont(ofSize: 13).fontName,
    "screen": [Int(screen.frame.width * scale), Int(screen.frame.height * scale)]]
print(String(decoding: try JSONSerialization.data(withJSONObject: output), as: UTF8.self))
