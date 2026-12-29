// Shows one notification in Ward's name, and opens the session's card when you click it.
// Ward compiles this into a small app (core/mac/notifier.ts): macOS gives notifications only to apps.
//
//   allow                      ask macOS for permission; prints "allowed" or "denied"
//   show <title> <text> <url>  show a notification; prints "shown", "denied" or "failed"
//   (nothing)                  macOS starts the app this way when you click a notification

import AppKit
import UserNotifications

final class Notifier: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  let center = UNUserNotificationCenter.current()
  let args = Array(CommandLine.arguments.dropFirst())

  func finish(_ result: String? = nil) {
    if let result { print(result) }
    fflush(stdout)
    exit(0)
  }

  // Before launch ends: a click arrives right after it.
  func applicationWillFinishLaunching(_: Notification) { center.delegate = self }

  func applicationDidFinishLaunching(_: Notification) {
    guard let command = args.first, ["allow", "show"].contains(command) else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 5) { self.finish() }
      return
    }
    center.requestAuthorization(options: [.alert]) { allowed, _ in
      guard allowed else { return self.finish("denied") }
      guard command == "show", self.args.count == 4 else { return self.finish("allowed") }
      let content = UNMutableNotificationContent()
      content.title = self.args[1]
      content.body = self.args[2]
      content.userInfo = ["url": self.args[3]]
      // The address names the session, so a new notification replaces the session's last one.
      self.center.add(UNNotificationRequest(identifier: self.args[3], content: content, trigger: nil)) { error in
        self.finish(error == nil ? "shown" : "failed")
      }
    }
  }

  func userNotificationCenter(_: UNUserNotificationCenter, willPresent _: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .list])
  }

  func userNotificationCenter(_: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    if let text = response.notification.request.content.userInfo["url"] as? String, let url = URL(string: text), url.scheme == "http" {
      // Ward's own app shows the card when it is installed; the browser does otherwise.
      var app = URLComponents(string: "ward://open")!
      app.fragment = url.fragment
      if NSWorkspace.shared.urlForApplication(withBundleIdentifier: "dev.ward.app") == nil || !NSWorkspace.shared.open(app.url!) {
        NSWorkspace.shared.open(url)
      }
    }
    done()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.finish() }
  }
}

let app = NSApplication.shared
let notifier = Notifier()
app.delegate = notifier
app.setActivationPolicy(.accessory)
app.run()
