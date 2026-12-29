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
let editing = null;       // { entry, isNew, dirty, saving } while the editor is open
let saveTimer = null;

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

  const groups = new Map();
  for (const note of await loadNotes()) {
    if (!groups.has(note.host)) groups.set(note.host, []);
    groups.get(note.host).push(note);
  }
  const list = $("list");
  list.innerHTML = "";

  // Current site first, then the rest by most recently updated.
  const latest = (h) => Math.max(0, ...groups.get(h).map((e) => e.updated || 0));
  const hosts = [...groups.keys()]
    .sort((a, b) => (a === currentHost ? -1 : b === currentHost ? 1 : latest(b) - latest(a)));

  if (hosts.length === 0) {
    list.innerHTML = '<p class="muted empty">No notes yet. Press <b>+ Add</b> on a site you\'re watching.</p>';
    return;
  }

  for (const host of hosts) {
    const section = document.createElement("div");
    section.className = "group";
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
      edit.textContent = "✎";
      edit.addEventListener("click", () => openEditor(e));

      item.append(main, edit);
      section.appendChild(item);
    }
    list.appendChild(section);
  }
}

// ---------- Editor view ----------

function openEditor(entry, isNew = false) {
  editing = { entry, isNew, dirty: false, saving: Promise.resolve(true) };

  $("listView").classList.add("hidden");
  $("editView").classList.remove("hidden");
  for (const f of FIELDS) $("f-" + f).value = entry[f] || "";
  checkUrl();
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
  $("confirmNo").focus();
});
$("confirmNo").addEventListener("click", () => $("confirm").classList.add("hidden"));
$("confirmYes").addEventListener("click", async () => {
  $("confirm").classList.add("hidden");
  clearTimeout(saveTimer);
  saveTimer = null;
  const { dirty } = editing;
  editing.dirty = false; // closing the popup now must not save the note again
  if (!(await deleteNote(editing.entry.id))) {
    editing.dirty = dirty;
    return;
  }
  editing = null;
  showList();
});

$("back").addEventListener("click", async () => {
  finishUrl();
  if (!(await save())) return; // keep the text on screen if it isn't stored
  editing = null;
  showList();
});

$("add").addEventListener("click", () => {
  // Not stored until it has a title, progress or time (see save).
  openEditor({
    id: crypto.randomUUID(),
    host: currentHost,
    title: "", episode: "", time: "",
    url: currentUrl,
    updated: Date.now()
  }, true);
});

// Store pending edits if the popup closes mid-typing.
window.addEventListener("blur", save);
window.addEventListener("pagehide", save);

(async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentUrl = tab?.url || null;
  currentHost = currentUrl ? hostOf(currentUrl) : null;

  if (!currentHost) {
    $("add").disabled = true;
    $("relink").disabled = true; // nothing linkable on chrome:// and similar pages
  }

  await migrate();

  // If this site is already bookmarked, jump straight to its editor: prefer the
  // entry with the same URL, otherwise the most recently updated one for the site.
  if (currentHost) {
    const entries = (await loadNotes()).filter((e) => e.host === currentHost);
    const sameUrl = (a, b) => !!a && !!b && a.split("#")[0] === b.split("#")[0];
    const match = entries.find((e) => sameUrl(e.url, currentUrl))
      || [...entries].sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
    if (match) return openEditor(match);
  }
  showList();
})();
