// The popup: the list of notes and the editor. Storage lives in storage.js.

const FIELDS = ["title", "episode", "time", "url"];

let currentHost = null;   // host of the active tab (null on chrome:// pages etc.)
let currentTabId = null;
let currentUrl = null;
let currentTitle = "";    // title of the active tab, used to prefill new notes
let editing = null;       // { entry, isNew, dirty, saving } while the editor is open
let saveTimer = null;
let notes = [];           // what the list view shows, before searching
let showFinished = false; // whether the finished notes are unfolded
let deleted = null;       // the last deleted note, while it can be undone

function formatDate(ts) {
  if (!ts) return "";
  const date = new Date(ts);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleString(undefined, {
    day: "numeric", month: "short", year, hour: "2-digit", minute: "2-digit"
  });
}

// The url is prefilled on new entries, so it doesn't count as typed content.
const isEmpty = (e) => ["title", "episode", "time"].every((f) => !(e[f] || "").trim());

// "(2) The Sopranos S4E1 | WMovies" on wmovies.cc -> "The Sopranos S4E1"
function cleanTitle(title, host) {
  const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const t = (title || "").replace(/^\(\d+\+?\)\s*/, "").trim();
  const m = t.match(/^(.+)\s[-–—|·]\s(.+?)$/);
  if (!m) return t;
  const site = plain(m[2]);
  const isSite = site && (plain(host) === site || host.split(".").some((part) => plain(part) === site));
  return isSite ? m[1].trim() : t;
}

// Change the episode or page number: "S4E01" -> "S4E02", "3/10" -> "4/10".
// Returns null if there is no number to change or it would drop below 1.
function stepProgress(text, delta) {
  const re = /\d+(?=\s*(?:\/|of)\s*\d+\D*$)|\d+(?=\D*$)/i;
  const m = (text || "").match(re);
  if (!m || Number(m[0]) + delta < 1) return null;
  return text.replace(re, (n) => String(Number(n) + delta).padStart(n.length, "0"));
}

// "S4E12" -> "S5E01", "4x12" -> "5x01". Returns null without a season and episode.
function nextSeason(text) {
  const re = /(\d+)(\s*x\s*|[\s,.:-]*e(?:p(?:isode)?)?\.?\s*)(\d+)/i;
  if (!re.test(text || "")) return null;
  return text.replace(re, (_, season, sep, episode) =>
    String(Number(season) + 1).padStart(season.length, "0") + sep + "1".padStart(episode.length, "0"));
}

// Shift "mm:ss" or "h:mm:ss" by a number of seconds, keeping its format. An
// empty time counts as 0. Returns null if it can't be read or is already at 0.
function stepTime(text, delta) {
  const m = ((text || "").trim() || "00:00").match(/^(?:(\d+):)?(\d+):([0-5]\d)$/);
  if (!m || (m[1] && Number(m[2]) > 59)) return null;
  const old = Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  if (old === 0 && delta < 0) return null;
  const total = Math.max(0, old + delta);
  const pad = (n, length = 2) => String(n).padStart(length, "0");
  const minutes = Math.floor(total / 60);
  // Times like "75:00" stay in minutes; "59:30" + 1m becomes "1:00:30".
  if (!m[1] && (total < 3600 || old >= 3600)) return `${pad(minutes, m[2].length)}:${pad(total % 60)}`;
  return `${pad(Math.floor(minutes / 60), m[1]?.length || 1)}:${pad(minutes % 60)}:${pad(total % 60)}`;
}

// ---------- List view ----------

async function showList() {
  $("editView").classList.add("hidden");
  $("listView").classList.remove("hidden");

  notes = await loadNotes();
  renderList();
}

const icon = (path, size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"></path></svg>`;
const PENCIL = icon("M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z", 15);
const CHEVRON = icon("M9 6l6 6-6 6", 14);

function div(className, text) {
  const node = document.createElement("div");
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderList() {
  const query = $("search").value.trim().toLowerCase();
  const matches = notes.filter((e) =>
    [e.title, e.host].some((s) => (s || "").toLowerCase().includes(query)));
  $("search").classList.toggle("hidden", notes.length === 0);

  const list = $("list");
  list.innerHTML = "";

  if (matches.length === 0) {
    list.innerHTML = notes.length > 0
      ? '<p class="muted empty">No notes match your search.</p>'
      : '<p class="muted empty">No notes yet. Press <b>Add</b> on a site you\'re watching or reading.</p>';
    return;
  }

  const finished = matches.filter((e) => e.finished);
  renderGroups(list, matches.filter((e) => !e.finished));
  if (finished.length === 0) return;

  // Finished notes are folded away, but a search always shows its matches.
  const open = showFinished || !!query;
  const toggle = document.createElement("button");
  toggle.className = "finished-toggle";
  toggle.innerHTML = `${CHEVRON}Finished (${finished.length})`;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.disabled = !!query;
  toggle.addEventListener("click", () => {
    showFinished = !showFinished;
    renderList();
    list.querySelector(".finished-toggle").focus();
  });
  list.appendChild(toggle);
  if (open) {
    const section = div("finished");
    renderGroups(section, finished);
    list.appendChild(section);
  }
}

function renderGroups(parent, shown) {
  const groups = new Map();
  for (const note of shown) {
    if (!groups.has(note.host)) groups.set(note.host, []);
    groups.get(note.host).push(note);
  }

  // Current site first, then the rest by most recently updated.
  const latest = (h) => Math.max(0, ...groups.get(h).map((e) => e.updated || 0));
  const hosts = [...groups.keys()]
    .sort((a, b) => (a === currentHost ? -1 : b === currentHost ? 1 : latest(b) - latest(a)));

  for (const host of hosts) {
    const here = host === currentHost && !!host;
    const section = div(here && !parent.classList.contains("finished") ? "group here" : "group");
    const heading = document.createElement("h2");
    heading.className = "group-title";
    heading.textContent = here ? `On this site, ${host}` : host || "Other";
    const items = div("items");
    section.append(heading, items);
    const entries = groups.get(host).sort((a, b) => (b.updated || 0) - (a.updated || 0));
    for (const e of entries) {
      const item = div("item");

      const linkable = !!hostOf(e.url); // only http(s) links can be opened
      const main = document.createElement(linkable ? "a" : "div");
      main.className = "item-main";
      if (linkable) {
        main.href = e.url;
        main.title = "Open " + e.url;
        main.addEventListener("click", (ev) => {
          ev.preventDefault();
          chrome.tabs.create({ url: e.url });
        });
      }
      const text = div("item-text");
      text.append(div("item-title", e.title || "Untitled"), div("item-date", formatDate(e.updated)));
      main.append(text);
      if (e.episode || e.time) {
        const place = div("item-place");
        // Without an episode or page, the time is the place.
        place.append(div("item-episode", e.episode || e.time));
        if (e.episode && e.time) place.append(div("item-time", e.time));
        main.append(place);
      }

      const edit = document.createElement("button");
      edit.className = "icon";
      edit.title = "Edit";
      edit.setAttribute("aria-label", "Edit " + (e.title || "Untitled"));
      edit.innerHTML = PENCIL;
      edit.addEventListener("click", () => openEditor(e));

      item.append(main, edit);
      items.appendChild(item);
    }
    parent.appendChild(section);
  }
}

$("backup").addEventListener("click", () => chrome.tabs.create({ url: "backup.html" }));

$("search").addEventListener("input", renderList);
$("search").addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || !$("search").value) return;
  ev.preventDefault(); // clear the search instead of closing the popup
  $("search").value = "";
  renderList();
});

function setDeleted(note) {
  deleted = note;
  $("undoText").textContent = note ? `Deleted ${note.title || "Untitled"}` : "";
  $("undoBar").classList.toggle("hidden", !note);
}

$("undo").addEventListener("click", async () => {
  if (!deleted || !(await saveNote(deleted))) return;
  setDeleted(null);
  await showList();
  $("search").focus();
});

// ---------- Editor view ----------

function openEditor(entry, isNew = false) {
  editing = { entry, isNew, dirty: false, saving: Promise.resolve(true) };
  setDeleted(null);

  $("listView").classList.add("hidden");
  $("editView").classList.remove("hidden");
  for (const f of FIELDS) $("f-" + f).value = entry[f] || "";
  $("f-finished").checked = !!entry.finished;
  clearTimeMessages();
  checkUrl();
  checkSteps();
  $("f-title").focus();
}

function touch() {
  editing.entry.updated = Date.now();
  editing.dirty = true;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
}

// Store pending edits with a single write, issued synchronously so it still goes
// out while the popup is closing. Resolves to false if the edits aren't stored.
function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const session = editing;
  if (session?.dirty) {
    session.dirty = false;
    // A new note without any text isn't kept, even if it was stored while typing.
    const discard = session.isNew && isEmpty(session.entry);
    session.saving = (discard ? discardNote(session.entry.id) : saveNote(session.entry)).then((ok) => {
      if (!ok) session.dirty = true; // retry on the next save
      return ok;
    });
  }
  return session ? session.saving : Promise.resolve(true);
}

// The buttons under Progress and Time. Each returns the field's new value, or
// null if it doesn't apply to the current one (the button is then disabled).
const STEPS = {
  prev: ["episode", (v) => stepProgress(v, -1)],
  next: ["episode", (v) => stepProgress(v, 1)],
  nextSeason: ["episode", nextSeason],
  timeBack: ["time", (v) => stepTime(v, -60)],
  timeForward: ["time", (v) => stepTime(v, 60)],
  timeForward10: ["time", (v) => stepTime(v, 600)],
  timeClear: ["time", (v) => (v ? "" : null)]
};

function checkSteps() {
  for (const [id, [field, step]] of Object.entries(STEPS)) {
    const disabled = step(editing.entry[field]) === null;
    // Disabling the focused button would drop keyboard focus.
    if (disabled && document.activeElement === $(id)) $("f-" + field).focus();
    $(id).disabled = disabled;
  }
}

function checkUrl() {
  const { url } = editing.entry;
  $("urlError").textContent = url && !hostOf(url) ? "Enter a valid http:// or https:// address." : "";
}

// Once the url is finished, tidy it and file the note under its site.
function finishUrl() {
  Object.assign(editing.entry, withSite(editing.entry));
  $("f-url").value = editing.entry.url;
  checkUrl();
}

for (const f of FIELDS) {
  $("f-" + f).addEventListener("input", (ev) => {
    editing.entry[f] = ev.target.value;
    touch();
    scheduleSave();
  });
}
$("f-url").addEventListener("input", () => { $("urlError").textContent = ""; });
// Leaving the url field (or pressing Enter) finalises it.
$("f-url").addEventListener("change", () => {
  finishUrl();
  save();
});

$("f-finished").addEventListener("change", (ev) => {
  editing.entry.finished = ev.target.checked;
  touch();
  save();
});

// Runs inside every frame of the page: reports the position in seconds of the
// video being watched, if any. That's the largest one, even if it's paused while
// a small ad plays; of equally large ones, the one that's playing.
function reportVideo(request) {
  const area = (v) => v.clientWidth * v.clientHeight;
  const [video] = [...document.querySelectorAll("video")]
    .filter((v) => v.currentTime > 0)
    .sort((a, b) => area(b) - area(a) || a.paused - b.paused);
  if (!video) return;
  chrome.runtime.sendMessage({ request, time: video.currentTime, paused: video.paused, area: area(video) })
    .catch(() => {}); // the popup was closed
}

// The same choice between the reports of all frames.
const bestVideo = (reports) =>
  [...reports].sort((a, b) => b.area - a.area || a.paused - b.paused)[0];

async function videoTime() {
  // Frames report by themselves, because executeScript only answers once all of
  // them have: one that's stuck (common on streaming sites) would block the rest.
  const request = crypto.randomUUID();
  const found = [];
  const collect = (message) => { if (message?.request === request) found.push(message); };
  chrome.runtime.onMessage.addListener(collect);
  try {
    await Promise.race([
      // Frames Leftoff has no access to are skipped.
      chrome.scripting.executeScript({
        target: { tabId: currentTabId, allFrames: true },
        injectImmediately: true, // don't wait for frames that never finish loading
        func: reportVideo,
        args: [request]
      }),
      new Promise((resolve) => setTimeout(resolve, 1500))
    ]);
    // Let reports that are still on their way arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
  } catch {
    // Pages extensions may not touch, such as the Web Store.
  } finally {
    chrome.runtime.onMessage.removeListener(collect);
  }
  return bestVideo(found)?.time ?? null;
}

function clearTimeMessages() {
  $("timeError").textContent = "";
  $("allowPlayers").classList.add("hidden");
}

async function useVideoTime() {
  clearTimeMessages();
  if (!chrome.scripting) {
    // The popup's files are newer than the manifest the browser has loaded.
    $("timeError").textContent = "Leftoff was updated. Click its reload icon on the extensions page to finish.";
    return;
  }
  const session = editing;
  const seconds = await videoTime();
  const canReadPlayers = seconds !== null || await chrome.permissions.contains(PLAYER_ACCESS);
  if (editing !== session) return; // the editor was closed or reopened meanwhile
  if (seconds === null) {
    if (canReadPlayers) $("timeError").textContent = "No started video found on this page.";
    else $("allowPlayers").classList.remove("hidden");
    return;
  }
  editing.entry.time = stepTime("00:00", Math.floor(seconds));
  $("f-time").value = editing.entry.time;
  checkSteps();
  touch();
  save();
}
$("videoTime").addEventListener("click", useVideoTime);
$("allow").addEventListener("click", () => chrome.tabs.create({ url: "allow.html" }));
$("f-time").addEventListener("input", clearTimeMessages);

$("f-episode").addEventListener("input", checkSteps);
$("f-time").addEventListener("input", checkSteps);
for (const [id, [field, step]] of Object.entries(STEPS)) {
  $(id).addEventListener("click", () => {
    const { entry } = editing;
    entry[field] = step(entry[field]);
    if (field === "episode") entry.time = ""; // it belongs to the other episode
    $("f-episode").value = entry.episode || "";
    $("f-time").value = entry.time || "";
    clearTimeMessages();
    checkSteps();
    touch();
    scheduleSave();
  });
}

$("relink").addEventListener("click", async () => {
  editing.entry.url = currentUrl;
  $("f-url").value = currentUrl || "";
  touch();
  finishUrl();
  await save();
});

$("delete").addEventListener("click", () => {
  const name = editing.entry.title || "this note";
  $("confirmText").textContent = `Delete ${name}?`;
  $("confirm").classList.remove("hidden");
  $("editView").inert = true; // keep focus inside the dialog
  $("confirmNo").focus();
});
function closeConfirm() {
  $("confirm").classList.add("hidden");
  $("editView").inert = false;
  $("delete").focus();
}
$("confirmNo").addEventListener("click", closeConfirm);
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || $("confirm").classList.contains("hidden")) return;
  ev.preventDefault(); // cancel the dialog instead of closing the popup
  closeConfirm();
});
$("confirmYes").addEventListener("click", async () => {
  closeConfirm();
  clearTimeout(saveTimer);
  saveTimer = null;
  const { dirty } = editing;
  editing.dirty = false; // closing the popup now must not save the note again
  if (!(await deleteNote(editing.entry.id))) {
    editing.dirty = dirty;
    return;
  }
  const { entry } = editing;
  editing = null;
  await showList();
  setDeleted(entry);
  $("undo").focus();
});

$("back").addEventListener("click", async () => {
  finishUrl();
  if (!(await save())) return; // keep the text on screen if it isn't stored
  editing = null;
  showList();
});

$("add").addEventListener("click", () => {
  $("search").value = "";
  const title = cleanTitle(currentTitle, currentHost);
  openEditor({
    id: crypto.randomUUID(),
    host: currentHost,
    title, episode: "", time: "",
    url: currentUrl,
    updated: Date.now()
  }, true);
  // A prefilled title is enough to keep the note; without any text it's
  // discarded (see save). Selected, so typing replaces it.
  editing.dirty = true;
  $("f-title").select();
});

// Store pending edits if the popup closes mid-typing.
window.addEventListener("blur", save);
window.addEventListener("pagehide", save);

// What identifies a page: not http or https, "www." or a place on the page. Some
// sites keep the actual page after "#/" or "#!", so that part does count.
function pageKey(url) {
  if (!hostOf(url)) return null;
  const u = new URL(url);
  return u.host.replace(/^www\./, "") + u.pathname + u.search + (/^#[!/]/.test(u.hash) ? u.hash : "");
}

(async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id ?? null;
  currentUrl = tab?.url || null;
  currentTitle = tab?.title || "";
  currentHost = currentUrl ? hostOf(currentUrl) : null;

  if (!currentHost) {
    $("add").disabled = true;
    $("relink").disabled = true; // nothing linkable on chrome:// and similar pages
    $("videoTime").disabled = true;
  }

  await migrate();

  // Jump straight to the editor if it's clear which note is meant: the one for
  // this exact page, or the only unfinished one for this site. Otherwise show
  // the list.
  if (currentHost) {
    const entries = (await loadNotes()).filter((e) => e.host === currentHost);
    const active = entries.filter((e) => !e.finished);
    const candidates = [...active, ...entries];
    const match = candidates.find((e) => e.url === currentUrl)
      || candidates.find((e) => pageKey(e.url) === pageKey(currentUrl))
      || (active.length === 1 ? active[0] : null);
    if (match) return openEditor(match);
  }
  showList();
})();
