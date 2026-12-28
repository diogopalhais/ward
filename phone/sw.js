// Shows Ward's alerts, and opens the session when you tap one. It stores no
// pages: without a connection to your Mac there is nothing to answer.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // an empty alert still has to show something
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "Ward", {
      body: message.body || "A session needs you",
      tag: message.key, // a newer alert for the same session replaces the old one
      icon: "/icon-180.png",
      data: { key: message.key },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.key ? `/#s=${encodeURIComponent(event.notification.data.key)}` : "/";
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!open) return self.clients.openWindow(url);
      open.postMessage({ show: event.notification.data?.key });
      return open.focus();
    })(),
  );
});
