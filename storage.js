// Shared by the popup, the backup page and the permission page.
// Storage: chrome.storage.sync, one key per note:
//   "note:<id>" -> {id, host, title, episode, time, url, updated, finished}
// Older versions kept one array per site under "site:<hostname>"; see migrate().

const PREFIX = "note:";
const LEGACY_PREFIX = "site:";
// Embedded players usually come from another site, and which one keeps changing,
// so reading them takes access to all sites. It's optional: only asked for when
// the page itself has no video.
const PLAYER_ACCESS = { origins: ["*://*/*"] };
const $ = (id) => document.getElementById(id);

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

// These return whether the change was stored, so callers never discard a note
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

// For a new note that turned out empty. Unlike deleteNote it's a single write,
// so it still goes out while the popup is closing.
async function discardNote(id) {
  try {
    await chrome.storage.sync.remove(PREFIX + id);
    setStatus("");
    return true;
  } catch (e) {
    setStatus("Delete failed: " + e.message);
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
