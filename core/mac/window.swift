// Ward as an app of its own: one window with Ward's page, a Dock icon that
// counts the sessions that need you, and no browser. scripts/install-app.sh
// compiles it. The server stays what it was: the app starts it when it is off.
//
//   ward://open#s=<session>   shows that session's card (a notification opens this)

import AppKit
import WebKit

/// An address from the app's own Info.plist, written by scripts/install-app.sh.
func setting(_ key: String) -> String { Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "" }

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  let home = URL(string: setting("WardURL"))!
  let command = setting("WardCommand") // the repo's bin/ward, which can start the server
  var window: NSWindow!
  var web: WKWebView!
  var starting = false
  var blank = 0 // how many times in a row the page loaded and showed nothing
  var started = false // by the app, since the page last loaded: it tries once, then says what is wrong
  var card: String? // asked for before the page was there

  /// --background in src/styles/tokens.css, light and dark.
  let page = NSColor(name: nil) { look in
    look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(srgbRed: 0.055, green: 0.076, blue: 0.066, alpha: 1) : NSColor(srgbRed: 0.968, green: 0.980, blue: 0.974, alpha: 1)
  }

  func applicationDidFinishLaunching(_: Notification) {
    NSApp.mainMenu = menu()
    let config = WKWebViewConfiguration()
    config.userContentController.add(self, name: "ward")
    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.underPageBackgroundColor = page
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Ward"
    window.titleVisibility = .hidden // the page has the name
    window.titlebarAppearsTransparent = true // the page's colour runs to the top
    window.backgroundColor = page
    window.minSize = NSSize(width: 340, height: 400)
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = web
    window.center()
    window.setFrameAutosaveName("Ward") // comes back where you left it
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    open()
  }

  // Closing the window keeps the app in the Dock, with its count. The Dock icon brings the window back.
  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }
  func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows _: Bool) -> Bool { show(); return true }

  func application(_: NSApplication, open urls: [URL]) {
    // Any page can open a ward:// link, so it can do one thing only: show a card.
    guard let part = urls.first?.fragment, part.hasPrefix("s=") else { return show() }
    card = part
    if web?.url?.host == home.host, web.isLoading == false { go() }
    if window != nil { show() }
  }

  func show() {
    window?.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  func open() { web.load(URLRequest(url: home, cachePolicy: .reloadIgnoringLocalCacheData)) }

  func go() {
    guard let part = card else { return }
    card = nil
    web.callAsyncJavaScript("location.hash = part", arguments: ["part": part], in: nil, in: .page) { _ in }
  }

  // The page says how many sessions need you.
  func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == home.host, let body = message.body as? [String: Any] else { return }
    if let n = body["needsYou"] as? Int { NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil }
  }

  // MARK: Pages

  func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url, action.targetFrame?.isMainFrame != false else { return decisionHandler(.allow) }
    let ours = url.host == home.host && url.port == home.port
    if ours || url.scheme == "about" { return decisionHandler(.allow) }
    outside(url)
    decisionHandler(.cancel)
  }

  func webView(_: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url { outside(url) }
    return nil
  }

  /// Other sites open in your browser.
  func outside(_ url: URL) {
    if ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
  }

  func webView(_: WKWebView, didFinish _: WKNavigation!) {
    guard web.url?.host == home.host else { return }
    started = false
    go()
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.check() }
  }

  /// A page that loads while the server restarts can be an error page or miss
  /// its scripts. It stays empty and cannot recover, so load it again.
  func check() {
    guard web.url?.host == home.host, !web.isLoading else { return }
    web.evaluateJavaScript("document.getElementById('root')?.childElementCount ?? 0") { shown, _ in
      if let n = shown as? Int, n > 0 { self.blank = 0; return }
      self.blank += 1
      if self.blank < 5 { return self.open() }
      self.blank = 0
      self.say("Ward’s page stays empty.", "Its log is ~/Library/Logs/ward.log.", retry: true)
    }
  }
  func webViewWebContentProcessDidTerminate(_: WKWebView) { open() }
  func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) { failed(error) }
  func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) { failed(error) }

  // MARK: The server is off

  func failed(_ error: Error) {
    if (error as NSError).code == NSURLErrorCancelled { return }
    NSApp.dockTile.badgeLabel = nil
    if starting { return }
    if started {
      started = false
      return say("Ward does not answer.", error.localizedDescription, retry: true)
    }
    starting = true
    say("Starting Ward…")
    let run = Process()
    run.executableURL = URL(fileURLWithPath: "/bin/zsh")
    // A login shell, so that node is on the PATH as in your terminal.
    run.arguments = ["-lc", "exec \"$0\" start", command]
    let out = Pipe()
    run.standardOutput = out
    run.standardError = out
    run.standardInput = FileHandle.nullDevice
    run.terminationHandler = { done in
      let text = String(decoding: out.fileHandleForReading.availableData, as: UTF8.self)
      DispatchQueue.main.async {
        self.starting = false
        if done.terminationStatus == 0 { self.started = true; self.open() } else { self.say("Ward did not start.", text.isEmpty ? "Its log is ~/Library/Logs/ward.log." : text, retry: true) }
      }
    }
    do { try run.run() } catch {
      starting = false
      say("Ward did not start.", "\(command) is missing. If you moved Ward’s folder, run scripts/install-app.sh there.", retry: true)
    }
  }

  func say(_ title: String, _ detail: String = "", retry: Bool = false) {
    let safe = { (s: String) in s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;") }
    web.loadHTMLString("""
      <!doctype html><meta name="color-scheme" content="light dark"><title>Ward</title>
      <style>body{font:13px/1.5 -apple-system;display:grid;place-content:center;min-height:90vh;text-align:center;gap:8px;padding:0 24px}h1{font-size:15px;font-weight:500;margin:0}p{margin:0;white-space:pre-wrap;opacity:.75}a{color:LinkText}</style>
      <h1>\(safe(title))</h1><p>\(safe(detail))</p>\(retry ? "<p><a href=\"\(home.absoluteString)\">Try again</a></p>" : "")
      """, baseURL: nil)
  }

  // MARK: Menus

  @objc func reload() { open() }
  @objc func browser() { NSWorkspace.shared.open(home) }
  @objc func bigger() { web.pageZoom = min(2, web.pageZoom + 0.1) }
  @objc func smaller() { web.pageZoom = max(0.7, web.pageZoom - 0.1) }
  @objc func actual() { web.pageZoom = 1 }
  @objc func float(_ item: NSMenuItem) {
    window.level = window.level == .floating ? .normal : .floating
    item.state = window.level == .floating ? .on : .off
  }

  func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
      let menu = NSMenu(title: title)
      items.forEach(menu.addItem)
      let top = NSMenuItem()
      top.submenu = menu
      bar.addItem(top)
      return menu
    }
    func item(_ title: String, _ action: Selector, _ key: String = "", _ flags: NSEvent.ModifierFlags = .command, own: Bool = false) -> NSMenuItem {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = flags
      if own { item.target = self }
      return item
    }
    _ = add("Ward", [
      item("About Ward", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
      item("Hide Ward", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), .separator(),
      item("Quit Ward", #selector(NSApplication.terminate(_:)), "q"),
    ])
    // Without these, copy and paste do not work in the page's fields.
    _ = add("Edit", [
      item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    _ = add("View", [
      item("Reload", #selector(reload), "r", own: true), item("Open in Browser", #selector(browser), "o", own: true), .separator(),
      item("Actual Size", #selector(actual), "0", own: true), item("Zoom In", #selector(bigger), "+", own: true), item("Zoom Out", #selector(smaller), "-", own: true), .separator(),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    NSApp.windowsMenu = add("Window", [
      item("Close", #selector(NSWindow.performClose(_:)), "w"), item("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Keep on Top", #selector(float(_:)), "t", [.command, .shift], own: true),
    ])
    return bar
  }
}

// `--icon <in> <out>`: used once, when the app is built. Draws the icon in the rounded square that macOS apps have.
let args = CommandLine.arguments
if args.count == 4, args[1] == "--icon", let image = NSImage(contentsOfFile: args[2]) {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let box = NSRect(x: 100, y: 100, width: 824, height: 824)
  NSBezierPath(roundedRect: box, xRadius: 185, yRadius: 185).addClip()
  image.draw(in: box)
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[3]))
  exit(0)
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
