const test = require("node:test");
const assert = require("node:assert/strict");
const { open, note, wait } = require("./helpers");

const popup = (options) => open("popup.js", options);
const onSite = { url: "https://a.com/" };

test("saving: a new note is stored with its site", async () => {
  const app = await popup({ ...onSite, title: "" });
  await app.click("add");
  app.type("title", "Lost");
  await app.click("back");
  const [saved] = Object.values(app.store);
  assert.equal(saved.title, "Lost");
  assert.equal(saved.host, "a.com");
});

test("saving: a new note without text is discarded", async () => {
  const app = await popup({ ...onSite, title: "Page title" });
  await app.click("add");
  assert.equal(app.el("f-title").value, "Page title");
  app.type("title", "");
  await app.click("back");
  assert.deepEqual(app.store, {});
});

test("saving: an existing note survives having its text cleared", async () => {
  const app = await popup({ ...onSite, store: { "note:1": note("1") } });
  app.type("title", "");
  app.type("episode", "");
  await app.click("back");
  assert.equal(app.store["note:1"].title, "");
});

test("saving: closing the popup stores pending edits in one write", async () => {
  for (const event of ["blur", "pagehide"]) {
    const app = await popup({ ...onSite, store: { "note:1": note("1") } });
    app.type("title", "New");
    app.window(event);
    assert.equal(app.store["note:1"].title, "New");
    assert.equal(app.writes, 1);
  }
});

test("moving: changing the site is a single write", async () => {
  const app = await popup({ ...onSite, store: { "note:1": note("1") } });
  app.type("url", "b.com/x");
  await app.change("url");
  assert.equal(app.store["note:1"].host, "b.com");
  assert.equal(app.store["note:1"].url, "https://b.com/x");
  assert.equal(app.writes, 1);
});

test("moving: a failed write keeps the note and can be retried", async () => {
  const app = await popup({ ...onSite, store: { "note:1": note("1") }, failSet: () => true });
  app.type("url", "https://b.com/");
  await app.click("back");
  assert.equal(app.store["note:1"].host, "a.com");
  assert.match(app.el("status").textContent, /Save failed/);
  assert.ok(app.el("listView").classList.contains("hidden"), "the editor stays open");
  app.failSet = null;
  await app.click("back");
  assert.equal(app.store["note:1"].host, "b.com");
  assert.equal(app.el("status").textContent, "");
});

test("deleting: can be undone", async () => {
  const app = await popup({ ...onSite, store: { "note:1": note("1") } });
  await app.click("confirmYes");
  assert.deepEqual(app.store, {});
  await app.click("undo");
  assert.equal(app.store["note:1"].title, "Show");
});

test("deleting: a failure keeps the note", async () => {
  const app = await popup({ ...onSite, store: { "note:1": note("1") } });
  app.failRemove = true;
  await app.click("confirmYes");
  assert.ok(app.store["note:1"]);
  assert.match(app.el("status").textContent, /Delete failed/);
});

const legacy = () => ({
  "site:a.com": [
    { id: "1", title: "A", url: "https://a.com/", updated: 5 },
    { id: "2", title: "B", url: "https://b.com/", updated: 6 }
  ]
});

test("migrating: per-site lists become separate notes", async () => {
  const { store } = await popup({ store: legacy() });
  assert.deepEqual(Object.keys(store).sort(), ["note:1", "note:2"]);
  assert.equal(store["note:2"].host, "b.com");
});

test("migrating: a failure keeps the old notes, visible and for a retry", async () => {
  const store = legacy();
  const app = await popup({ store, failSet: () => true, exports: ["loadNotes"] });
  assert.equal(store["site:a.com"].length, 2);
  assert.equal((await app.fn.loadNotes()).length, 2);
  await popup({ store });
  assert.deepEqual(Object.keys(store).sort(), ["note:1", "note:2"]);
});

test("migrating: doesn't overwrite a newer note", async () => {
  const store = { ...legacy(), "note:1": note("1", { title: "Newer", updated: 9 }) };
  await popup({ store });
  assert.equal(store["note:1"].title, "Newer");
});

test("opening: jumps to a note only when it's clear which one is meant", async () => {
  const opened = async (...notes) => {
    const app = await popup({ url: "https://a.com/new", store: Object.fromEntries(notes.map((n) => ["note:" + n.id, n])) });
    return app.el("listView").classList.contains("hidden") ? app.el("f-title").value : null;
  };
  const one = note("1", { title: "One" });
  const two = note("2", { title: "Two" });
  assert.equal(await opened(one), "One");
  assert.equal(await opened(one, two), null);
  assert.equal(await opened(one, { ...two, url: "https://a.com/new" }), "Two");
  assert.equal(await opened(one, { ...two, finished: true }), "One");
});

test("text helpers", async () => {
  const { fn } = await popup({ exports: ["stepProgress", "nextSeason", "stepTime", "cleanTitle", "normalizeUrl"] });
  assert.equal(fn.stepProgress("S4E09", 1), "S4E10");
  assert.equal(fn.stepProgress("3/10", 1), "4/10");
  assert.equal(fn.stepProgress("E0", -1), null);
  assert.equal(fn.nextSeason("S4E12"), "S5E01");
  assert.equal(fn.nextSeason("p. 112"), null);
  assert.equal(fn.stepTime("59:30", 60), "1:00:30");
  assert.equal(fn.stepTime("75:00", 60), "76:00");
  assert.equal(fn.stepTime("0:30", -60), "0:00");
  assert.equal(fn.cleanTitle("(2) The Wire | WMovies", "wmovies.cc"), "The Wire");
  assert.equal(fn.normalizeUrl("example.com:8080/x"), "https://example.com:8080/x");
  assert.equal(fn.normalizeUrl("chrome://x"), "chrome://x");
});

test("video time: a small playing ad doesn't beat the paused main video", async () => {
  const { fn } = await popup({ exports: ["reportVideo", "bestVideo"] });
  const video = (currentTime, paused, clientWidth, clientHeight) => ({ currentTime, paused, clientWidth, clientHeight });
  const report = (...videos) => {
    let sent = null;
    const run = new Function("document", "chrome", `(${fn.reportVideo})("id")`);
    run({ querySelectorAll: () => videos }, { runtime: { sendMessage: async (message) => { sent = message; } } });
    return sent;
  };
  const main = video(1473, true, 1280, 720);
  assert.equal(report(video(4, false, 300, 170), main).time, 1473);
  assert.equal(report(main, video(9, false, 1280, 720)).time, 9, "the same size: the playing one");
  assert.equal(report(video(0, false, 1280, 720)), null, "not started");
  // The same goes for videos in different frames.
  const ad = { time: 4, paused: false, area: 100 };
  const show = { time: 1473, paused: true, area: 9000 };
  assert.equal(fn.bestVideo([ad, show]).time, 1473);
  assert.equal(fn.bestVideo([]), undefined);
});

test("opening: finds the note for this exact page", async () => {
  const opened = async (url, ...urls) => {
    const store = Object.fromEntries(urls.map((u, i) => ["note:" + i, note(String(i), { title: u, url: u })]));
    const app = await popup({ url, store });
    return app.el("listView").classList.contains("hidden") ? app.el("f-title").value : null;
  };
  // Some sites keep the page after the #.
  assert.equal(await opened("https://a.com/#/two", "https://a.com/#/one", "https://a.com/#/two"), "https://a.com/#/two");
  assert.equal(await opened("https://a.com/#/three", "https://a.com/#/one", "https://a.com/#/two"), null);
  assert.equal(await opened("https://a.com/x#ep2", "https://a.com/x#ep1", "https://a.com/x#ep2"), "https://a.com/x#ep2");
  // Otherwise it's only a place on the page.
  assert.equal(await opened("https://a.com/x#comments", "https://a.com/x", "https://a.com/y"), "https://a.com/x");
  assert.equal(await opened("https://www.a.com/x", "https://a.com/x", "https://a.com/y"), "https://a.com/x");
  assert.equal(await opened("https://a.com/x?v=2", "https://a.com/x?v=1", "https://a.com/x?v=2"), "https://a.com/x?v=2");
});

test("dates: show the year unless it's this year", async () => {
  const { fn } = await popup({ exports: ["formatDate"] });
  const year = new Date().getFullYear();
  assert.match(fn.formatDate(new Date(year - 1, 5, 15).getTime()), new RegExp(String(year - 1)));
  assert.doesNotMatch(fn.formatDate(new Date(year, 5, 15).getTime()), new RegExp(String(year)));
});

test("progress: −1 stops at the first episode or page", async () => {
  const { fn } = await popup({ exports: ["stepProgress"] });
  assert.equal(fn.stepProgress("S4E02", -1), "S4E01");
  assert.equal(fn.stepProgress("S4E01", -1), null);
  assert.equal(fn.stepProgress("p. 1", -1), null);
  assert.equal(fn.stepProgress("E00", 1), "E01");
});

test("saving: clearing a new note and closing at once removes it", async () => {
  const app = await popup(onSite);
  await app.click("add");
  app.type("title", "Oops");
  await wait(350);
  assert.equal(Object.keys(app.store).length, 1);
  app.type("title", "");
  app.window("pagehide");
  assert.deepEqual(app.store, {}); // without waiting: the popup is gone by now
});
