// The phone page: what waits on you first, with the buttons to answer it.
// It runs as it is, with no build step.

const $ = (id) => document.getElementById(id);
const main = $("main");
const notice = $("notice");

let view; // the newest state from the Mac
let offset = 0; // the phone's clock minus the Mac's
let source;
let alerts = false; // this phone takes alerts
let publicKey;
let show = new URLSearchParams(location.hash.slice(1)).get("s"); // the session an alert opened
const drafts = new Map(); // session → the reply you are writing
const replying = new Set();
const errors = new Map();
const pressed = new Set(); // sessions with an action on its way to the Mac

const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Makes an element. Text goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name === "class" ? "class" : name, value === true ? "" : value);
  }
  node.append(...children.filter((c) => c !== undefined && c !== false && c !== null));
  return node;
}

class Failed extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function call(path, body) {
  let res;
  try {
    res = await fetch(path, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Failed(0, "Could not reach your Mac. Is it awake?");
  }
  if (!res.ok) throw new Failed(res.status, (await res.text()) || "That did not work. Try again.");
  return res.json();
}

const STATE = { waiting: "Waiting", idle: "Idle", working: "Working", background: "In the background", unknown: "Running" };

function ago(since) {
  const minutes = Math.floor((Date.now() - offset - since) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/** Sends one action. `at` names the card that shows an error. */
async function act(s, body, at = s.key) {
  if (pressed.has(at)) return;
  pressed.add(at);
  errors.delete(at);
  try {
    await call("/act", { key: s.key, seen: s.seen, ...body });
    if (body.action === "reply") {
      drafts.delete(s.key);
      replying.delete(s.key);
    }
    if (body.action === "answerQuestion") drafts.delete(at);
    if (body.action === "undo" && s.outgoing.kind === "reply") {
      drafts.set(s.key, s.outgoing.text);
      replying.add(s.key);
    }
  } catch (error) {
    if (error.status === 401) return start();
    errors.set(at, error.message);
  } finally {
    pressed.delete(at);
  }
  render();
}

function outgoing(s) {
  const out = s.outgoing;
  if (out.state === "failed") {
    return [
      el("p", { class: "sending" }, el("strong", {}, out.text)),
      el("p", { class: "error" }, `Not sent. ${out.error}`),
      el("div", { class: "row" }, el("button", { type: "button", id: `undo-${s.key}`, onclick: () => act(s, { action: "undo", id: out.id }) }, out.kind === "reply" ? "Edit the message" : "Dismiss")),
    ];
  }
  const left = el("span", { "data-until": out.until }, out.state === "sending" ? "Sending…" : countdown(out.until));
  if (out.state === "sending") left.removeAttribute("data-until");
  return [
    el("p", { class: "sending" }, el("strong", {}, out.text), left),
    out.state === "held" &&
      el(
        "div",
        { class: "row" },
        el("button", { type: "button", id: `undo-${s.key}`, onclick: () => act(s, { action: "undo", id: out.id }) }, "Undo"),
        el("button", { type: "button", id: `now-${s.key}`, onclick: () => act(s, { action: "sendNow", id: out.id }) }, "Send now"),
      ),
  ];
}

const countdown = (until) => `Sending in ${Math.min(5, Math.max(1, Math.ceil((until - (Date.now() - offset)) / 1000)))} s`;

function replyForm(s) {
  const id = `reply-${s.key}`;
  const box = el("textarea", { id, rows: 3, oninput: (e) => drafts.set(s.key, e.target.value) });
  box.value = drafts.get(s.key) ?? "";
  return el(
    "form",
    {
      onsubmit: (e) => {
        e.preventDefault();
        if (box.value.trim()) void act(s, { action: "reply", text: box.value });
        else box.focus();
      },
    },
    el("label", { for: id }, "Your reply", box),
    el(
      "div",
      { class: "row" },
      el("button", { type: "button", id: `cancel-${s.key}`, onclick: () => (replying.delete(s.key), render()) }, "Cancel"),
      el("button", { type: "submit", id: `send-${s.key}`, class: "primary" }, "Send reply"),
    ),
  );
}

function card(s) {
  const waiting = s.state === "waiting";
  const sending = s.outgoing && s.outgoing.state !== "failed";
  const parts = [
    el("h2", {}, s.title),
    el("p", { class: "meta" }, el("span", { class: `state-${s.state}` }, STATE[s.state] ?? s.state), ` · ${s.project} · `, el("span", { "data-since": s.since }, ago(s.since))),
    s.asks && el("p", { class: `asks ${s.asks.kind}` }, s.asks.text),
    s.menu?.question && s.menu.question !== s.asks?.text && el("p", { class: "question" }, s.menu.question),
    !s.suggestion && s.said && el("p", { class: "said" }, s.said),
    s.suggestion?.title && el("p", { class: "question" }, s.suggestion.title),
    s.suggestion?.steps.length > 0 && el("ul", { class: "steps" }, ...s.suggestion.steps.map((step) => el("li", {}, step))),
    s.suggestion && el("p", { class: "said" }, `Claude asks: ${s.suggestion.text}`),
  ];
  if (s.outgoing) parts.push(...outgoing(s));
  if (!sending) {
    if (s.menu) {
      parts.push(
        el(
          "div",
          { class: "actions" },
          ...s.menu.options.map((o) =>
            el("button", { type: "button", id: `o${o.index}-${s.key}`, onclick: () => act(s, { action: "choose", index: o.index }) }, o.label, o.detail && el("small", {}, o.detail)),
          ),
        ),
        s.menu.more && el("p", { class: "hint" }, "To type an answer, use the terminal on your Mac."),
      );
    } else if (waiting) parts.push(el("p", { class: "hint" }, "Ward cannot answer this one from here. Answer it on your Mac."));
    if (s.canReply && replying.has(s.key)) parts.push(replyForm(s));
    else if (s.canReply) {
      parts.push(
        el(
          "div",
          { class: "row" },
          el("button", { type: "button", id: `r-${s.key}`, onclick: () => (replying.add(s.key), render(), $(`reply-${s.key}`)?.focus()) }, "Reply"),
          s.suggestion && el("button", { type: "button", id: `ok-${s.key}`, class: "primary", onclick: () => act(s, { action: "ok" }) }, "Go ahead"),
        ),
      );
    }
  }
  if (errors.has(s.key)) parts.push(el("p", { class: "error", role: "alert" }, errors.get(s.key)));
  return el("li", { id: `s-${s.key}`, class: waiting ? "card waiting" : "card" }, ...parts);
}

/** A question that can wait. It has a list of its own, below the sessions. */
function question(q) {
  const id = `q-${q.id}`;
  const send = (body) => act({ key: q.key, seen: undefined }, { id: q.id, ...body }, id);
  const answer = (text) => (text.trim() ? send({ action: "answerQuestion", text }) : undefined);
  const parts = [
    el("h3", {}, q.title),
    q.detail && el("p", { class: "said" }, q.detail),
    el("p", { class: "meta" }, `${q.project} · ${q.session} · `, el("span", { "data-since": q.time }, ago(q.time))),
  ];
  if (q.queued) {
    parts.push(
      el("p", { class: "question" }, `Your answer: ${q.answer}`),
      el("p", { class: "hint" }, q.blocked ? "The session is idle, but its input has text in it. Ward waits, so it does not mix with it." : "Ward sends it when the session is next idle."),
      el(
        "div",
        { class: "row" },
        el("button", { type: "button", id: `back-${id}`, onclick: () => send({ action: "reopenQuestion" }) }, "Take back"),
        q.blocked && el("button", { type: "button", id: `force-${id}`, onclick: () => send({ action: "answerQuestion", text: q.answer, force: true }) }, "Send anyway"),
      ),
    );
  } else {
    const box = el("textarea", { id, rows: 2, oninput: (e) => drafts.set(id, e.target.value) });
    box.value = drafts.get(id) ?? q.answer ?? "";
    parts.push(
      q.choices && el("div", { class: "actions" }, ...q.choices.map((c, i) => el("button", { type: "button", id: `c${i}-${id}`, onclick: () => answer(c) }, c))),
      el(
        "form",
        {
          onsubmit: (e) => {
            e.preventDefault();
            if (box.value.trim()) void answer(box.value);
            else box.focus();
          },
        },
        el("label", { for: id }, q.choices ? "Or write your own answer" : "Your answer", box),
        el(
          "div",
          { class: "row" },
          el("button", { type: "button", id: `dismiss-${id}`, onclick: () => send({ action: "dismissQuestion" }) }, "Dismiss"),
          el("button", { type: "submit", id: `answer-${id}` }, "Answer"),
        ),
      ),
    );
  }
  if (errors.has(id)) parts.push(el("p", { class: "error", role: "alert" }, errors.get(id)));
  return el("li", { class: "card" }, ...parts);
}

function render() {
  if (!view) return;
  const waiting = view.sessions.filter((s) => s.state === "waiting").length;
  const count = waiting ? `${waiting} ${waiting === 1 ? "waits" : "wait"} on you` : "Nothing waits on you";
  if ($("count").textContent !== count) $("count").textContent = count;
  $("count").className = waiting ? "waiting" : "";

  // Drawing again must not take the keyboard away from the reply you write, nor scroll a long command back.
  const active = document.activeElement;
  const focus = active?.id && main.contains(active) ? { id: active.id, from: active.selectionStart, to: active.selectionEnd } : undefined;
  const scrolled = new Map([...main.querySelectorAll(".asks")].map((n) => [n.closest(".card").id, n.scrollTop]));
  main.replaceChildren(
    view.sessions.length
      ? el("ul", { class: "list" }, ...view.sessions.map(card))
      : el("p", { class: "empty" }, "No sessions run on your Mac. They show here when Claude Code starts."),
    ...(view.questions.length ? [el("h2", { class: "part" }, "No rush"), el("ul", { class: "list" }, ...view.questions.map(question))] : []),
    el("footer", {}, ...alertsPart()),
  );
  for (const [id, top] of scrolled) {
    const asks = $(id)?.querySelector(".asks");
    if (asks && top) asks.scrollTop = top;
  }
  if (focus) {
    const again = $(focus.id);
    again?.focus({ preventScroll: true });
    if (again?.setSelectionRange && focus.from != null) again.setSelectionRange(focus.from, focus.to);
  }
  if (show) {
    const target = $(`s-${show}`);
    show = undefined;
    history.replaceState(null, "", "/");
    target?.scrollIntoView();
  }
}

function alertsPart() {
  if (!("PushManager" in window)) {
    if (apple && !standalone) return [el("p", { class: "hint" }, "For alerts, tap Share, then Add to Home Screen, and open Ward from there.")];
    return [el("p", { class: "hint" }, "This browser cannot show alerts.")];
  }
  const error = errors.get("alerts");
  return [
    el("button", { type: "button", id: "alerts", onclick: () => toggleAlerts() }, alerts ? "Turn off alerts" : "Turn on alerts"),
    el("p", { class: "hint" }, alerts ? "This phone gets an alert when a session has waited 10 seconds." : "Get an alert on this phone when a session waits on you."),
    error && el("p", { class: "error", role: "alert" }, error),
  ];
}

async function toggleAlerts() {
  errors.delete("alerts");
  try {
    const worker = await navigator.serviceWorker.ready;
    if (alerts) {
      await call("/alerts", { subscription: null });
      await (await worker.pushManager.getSubscription())?.unsubscribe();
      alerts = false;
    } else {
      if ((await Notification.requestPermission()) !== "granted") throw new Error("Alerts are blocked. Allow them for Ward in your phone's settings.");
      const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      await call("/alerts", { subscription });
      alerts = true;
    }
  } catch (error) {
    errors.set("alerts", error.message);
  }
  render();
}

function pairing() {
  source?.close();
  view = undefined;
  $("count").textContent = "";
  const code = el("input", { id: "code", name: "code", autocomplete: "one-time-code", autocapitalize: "characters", spellcheck: "false", maxlength: 9, required: true });
  const fromLink = new URLSearchParams(location.hash.slice(1)).get("code");
  if (fromLink) code.value = fromLink;
  const error = el("p", { class: "error", role: "alert" });
  const install = apple && !standalone;
  main.replaceChildren(
    el(
      "form",
      {
        class: "panel",
        onsubmit: async (e) => {
          e.preventDefault();
          error.textContent = "";
          try {
            await call("/pair", { code: code.value, name: /iPad/.test(navigator.userAgent) ? "iPad" : apple ? "iPhone" : /Android/.test(navigator.userAgent) ? "Android phone" : "Browser" });
            history.replaceState(null, "", "/");
            await start();
          } catch (e) {
            error.textContent = e.message;
          }
        },
      },
      el("h2", {}, "Pair this phone"),
      install && el("p", { class: "question" }, "First tap Share, then Add to Home Screen. Open Ward from there and type the code: the Home Screen app is paired on its own, and only it can show alerts."),
      el("label", { for: "code" }, "Code from Ward on your Mac", code),
      el("button", { type: "submit", class: install ? "" : "primary" }, install ? "Pair this browser instead" : "Pair this phone"),
      error,
    ),
  );
}

function tell(text) {
  notice.hidden = !text;
  if (notice.textContent !== text) notice.textContent = text;
}

function connect() {
  source?.close();
  source = new EventSource("/stream");
  source.onmessage = (event) => {
    view = JSON.parse(event.data);
    offset = Date.now() - view.now;
    tell("");
    render();
  };
  source.onerror = () => {
    tell("Lost the connection to your Mac. Trying again…");
    if (source.readyState === EventSource.CLOSED) setTimeout(start, 3000); // refused: the phone may have been removed
  };
}

let starting = false;
async function start() {
  if (starting) return;
  starting = true;
  try {
    ({ alerts, publicKey } = await call("/me"));
    if (alerts && "serviceWorker" in navigator) {
      const subscription = await (await navigator.serviceWorker.ready).pushManager?.getSubscription();
      if (!subscription) alerts = false; // turned off in the phone's settings
    }
    connect();
  } catch (error) {
    if (error.status === 401) {
      tell("");
      pairing();
    } else {
      tell(error.message);
      setTimeout(start, 3000);
    }
  } finally {
    starting = false;
  }
}

setInterval(() => {
  for (const node of main.querySelectorAll("[data-until]")) node.textContent = countdown(Number(node.dataset.until));
  for (const node of main.querySelectorAll("[data-since]")) node.textContent = ago(Number(node.dataset.since));
}, 1000);

// A phone cuts the connection while the page is hidden: open it again at once when you return.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && view) void start();
});
if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (event) => {
    show = event.data?.show;
    render();
  });
}
void start();
