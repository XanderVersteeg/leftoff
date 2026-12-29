// Leftoff — per-website episode/timestamp notes.
// Storage: chrome.storage.sync, one key per note:
//   "note:<id>" -> {id, host, title, episode, time, url, updated}
// Older versions kept one array per site under "site:<hostname>"; see migrate().

const PREFIX = "note:";
const LEGACY_PREFIX = "site:";
const FIELDS = ["title", "episode", "time", "url"];
const $ = (id) => document.getElementById(id);

let currentHost = null;   // host of the active tab (null on chrome:// pages etc.)
let currentUrl = null;
let currentTitle = "";    // title of the active tab, used to prefill new notes
let editing = null;       // { entry, isNew, dirty, saving } while the editor is open
let saveTimer = null;
let notes = [];           // what the list view shows, before searching
let deleted = null;       // the last deleted note, while it can be undone

function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

// Errors stay visible until the next successful save or delete.
function setStatus(text) {
  $("status").textContent = text;
}

function formatDate(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleString(undefined, {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"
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
// Returns null if there is no number to change or it would drop below 0.
function stepProgress(text, delta) {
  const re = /\d+(?=\s*(?:\/|of)\s*\d+\D*$)|\d+(?=\D*$)/i;
  const m = (text || "").match(re);
  if (!m || Number(m[0]) + delta < 0) return null;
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

function normalizeUrl(url) {
  const s = (url || "").trim();
  if (!s) return "";
  // "example.com:8080" is a host with a port, not a scheme.
  const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d+([/?#]|$))/i.test(s);
  return hasScheme ? s : "https://" + s;
}

// A note belongs to the site its url points to; the stored host is only a
// fallback for notes without a usable url.
function withSite(note) {
  const url = normalizeUrl(note.url);
  return { ...note, url, host: hostOf(url) || note.host };
}

// Notes still in the old per-site format, keyed by id.
function legacyNotes(all, key) {
  const host = key.slice(LEGACY_PREFIX.length);
  return all[key].map((e, i) => ({ ...e, id: e.id || `${host}-${i}`, host }));
}
const legacyKeys = (all) => Object.keys(all).filter((k) => k.startsWith(LEGACY_PREFIX));
const isNewer = (a, b) => !b || (a.updated || 0) > (b.updated || 0);

async function loadNotes() {
  const all = await chrome.storage.sync.get(null);
  const notes = new Map();
  for (const key of Object.keys(all)) {
    if (key.startsWith(PREFIX)) notes.set(all[key].id, all[key]);
  }
  // Only present if migrating them failed; they must stay visible.
  for (const key of legacyKeys(all)) {
    for (const e of legacyNotes(all, key)) {
      if (isNewer(e, notes.get(e.id))) notes.set(e.id, e);
    }
  }
  return [...notes.values()].map(withSite);
}

// Both return whether the change was stored, so callers never discard a note
// (or the text in the editor) on the strength of a failed write.
async function saveNote(note) {
  try {
    await chrome.storage.sync.set({ [PREFIX + note.id]: note });
    setStatus("");
    return true;
  } catch (e) {
    setStatus("Save failed: " + e.message);
    return false;
  }
}

async function deleteNote(id) {
  try {
    const all = await chrome.storage.sync.get(null);
    for (const key of legacyKeys(all)) {
      const entries = legacyNotes(all, key);
      const rest = entries.filter((e) => e.id !== id);
      if (rest.length < entries.length) await chrome.storage.sync.set({ [key]: rest });
    }
    await chrome.storage.sync.remove(PREFIX + id);
    setStatus("");
    return true;
  } catch (e) {
    setStatus("Delete failed: " + e.message);
    return false;
  }
}

// Convert per-site arrays to one key per note. The old copy is removed only
// after the new ones are stored, so a failure at any point loses nothing and
// the next open tries again.
async function migrate() {
  const all = await chrome.storage.sync.get(null);
  for (const key of legacyKeys(all)) {
    const items = {};
    for (const e of legacyNotes(all, key)) {
      const k = PREFIX + e.id;
      if (isNewer(e, items[k] || all[k])) items[k] = withSite(e);
    }
    try {
      if (Object.keys(items).length) await chrome.storage.sync.set(items);
      Object.assign(all, items);
      await chrome.storage.sync.remove(key);
    } catch (e) {
      setStatus("Could not update stored notes: " + e.message);
    }
  }
}

// ---------- List view ----------

async function showList() {
  $("editView").classList.add("hidden");
  $("listView").classList.remove("hidden");

  notes = await loadNotes();
  renderList();
}

function renderList() {
  const query = $("search").value.trim().toLowerCase();
  const matches = notes.filter((e) =>
    [e.title, e.host].some((s) => (s || "").toLowerCase().includes(query)));
  $("search").classList.toggle("hidden", notes.length === 0);

  const groups = new Map();
  for (const note of matches) {
    if (!groups.has(note.host)) groups.set(note.host, []);
    groups.get(note.host).push(note);
  }
  const list = $("list");
  list.innerHTML = "";

  // Current site first, then the rest by most recently updated.
  const latest = (h) => Math.max(0, ...groups.get(h).map((e) => e.updated || 0));
  const hosts = [...groups.keys()]
    .sort((a, b) => (a === currentHost ? -1 : b === currentHost ? 1 : latest(b) - latest(a)));

  if (notes.length > 0 && hosts.length === 0) {
    list.innerHTML = '<p class="muted empty">No notes match your search.</p>';
    return;
  }
  if (hosts.length === 0) {
    list.innerHTML = '<p class="muted empty">No notes yet. Press <b>+ Add</b> on a site you\'re watching.</p>';
    return;
  }

  for (const host of hosts) {
    const section = document.createElement("div");
    section.className = "group";
    const heading = document.createElement("h2");
    heading.className = "group-title";
    heading.textContent = host || "Other";
    section.appendChild(heading);
    const entries = groups.get(host).sort((a, b) => (b.updated || 0) - (a.updated || 0));
    for (const e of entries) {
      const item = document.createElement("div");
      item.className = "item";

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
      const name = document.createElement("div");
      name.className = "item-title";
      name.textContent = e.title || "Untitled";
      const meta = document.createElement("div");
      meta.className = "item-meta muted";
      meta.textContent = [e.episode, e.time].filter(Boolean).join(" · ") || formatDate(e.updated);
      main.append(name, meta);

      const edit = document.createElement("button");
      edit.className = "ghost icon";
      edit.title = "Edit";
      edit.setAttribute("aria-label", "Edit " + (e.title || "Untitled"));
      edit.textContent = "✎";
      edit.addEventListener("click", () => openEditor(e));

      item.append(main, edit);
      section.appendChild(item);
    }
    list.appendChild(section);
  }
}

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
    session.saving = (discard ? deleteNote(session.entry.id) : saveNote(session.entry)).then((ok) => {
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

$("f-episode").addEventListener("input", checkSteps);
$("f-time").addEventListener("input", checkSteps);
for (const [id, [field, step]] of Object.entries(STEPS)) {
  $(id).addEventListener("click", () => {
    const { entry } = editing;
    entry[field] = step(entry[field]);
    if (field === "episode") entry.time = ""; // it belongs to the other episode
    $("f-episode").value = entry.episode || "";
    $("f-time").value = entry.time || "";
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
  const name = editing.entry.title || "this entry";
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

(async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentUrl = tab?.url || null;
  currentTitle = tab?.title || "";
  currentHost = currentUrl ? hostOf(currentUrl) : null;

  if (!currentHost) {
    $("add").disabled = true;
    $("relink").disabled = true; // nothing linkable on chrome:// and similar pages
  }

  await migrate();

  // Jump straight to the editor if it's clear which note is meant: the one for
  // this exact page, or the only one for this site. Otherwise show the list.
  if (currentHost) {
    const entries = (await loadNotes()).filter((e) => e.host === currentHost);
    const sameUrl = (a, b) => !!a && !!b && a.split("#")[0] === b.split("#")[0];
    const match = entries.find((e) => sameUrl(e.url, currentUrl))
      || (entries.length === 1 ? entries[0] : null);
    if (match) return openEditor(match);
  }
  showList();
})();
