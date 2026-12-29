// The backup page: export all notes to a JSON file and import them again. It's a
// separate tab because a popup can close when the file picker opens.

const plural = (n) => `${n} ${n === 1 ? "note" : "notes"}`;

function show(result, error = "") {
  $("result").textContent = result;
  setStatus(error);
}

$("export").addEventListener("click", async () => {
  try {
    const notes = await loadNotes();
    if (notes.length === 0) return show("There are no notes to export yet.");
    const now = new Date();
    const data = { app: "leftoff", format: 1, exported: now.toISOString(), notes };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    const link = document.createElement("a");
    link.href = url;
    link.download = `leftoff-notes-${day}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    show(`Exported ${plural(notes.length)}.`);
  } catch (e) {
    show("", "Export failed: " + e.message);
  }
});

// Keep only the fields Leftoff knows, with the right types. Returns null if
// there is no usable note in it.
function readNote(raw) {
  if (!raw || typeof raw !== "object") return null;
  const text = (v) => (typeof v === "string" ? v : "");
  const note = {
    id: text(raw.id) || crypto.randomUUID(),
    host: text(raw.host),
    title: text(raw.title),
    episode: text(raw.episode),
    time: text(raw.time),
    url: text(raw.url),
    updated: Number.isFinite(raw.updated) ? raw.updated : 0,
    finished: raw.finished === true
  };
  return note.title || note.episode || note.time || note.url ? withSite(note) : null;
}

async function importNotes(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("this isn't a valid JSON file.");
  }
  if (data?.app !== "leftoff" || !Array.isArray(data.notes)) {
    throw new Error("this isn't a Leftoff export.");
  }
  if (data.format !== 1) throw new Error("this file was made by a newer version of Leftoff.");

  const current = new Map((await loadNotes()).map((n) => [n.id, n]));
  const items = {};
  let skipped = 0;
  for (const raw of data.notes) {
    const note = readNote(raw);
    if (!note) skipped++;
    else if (isNewer(note, items[PREFIX + note.id] || current.get(note.id))) items[PREFIX + note.id] = note;
  }
  const changed = Object.values(items);
  // One write, so a file that doesn't fit is refused as a whole.
  if (changed.length) await chrome.storage.sync.set(items);

  const updated = changed.filter((n) => current.has(n.id)).length;
  return { added: changed.length - updated, updated, skipped };
}

$("import").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async () => {
  const [file] = $("file").files;
  if (!file) return;
  try {
    const { added, updated, skipped } = await importNotes(await file.text());
    const parts = [`Added ${plural(added)}, updated ${updated}.`];
    if (added + updated === 0) parts[0] = "Nothing to import: you already have these notes.";
    if (skipped) parts.push(`Skipped ${skipped} that couldn't be read.`);
    show(parts.join(" "));
  } catch (e) {
    show("", "Nothing was imported: " + e.message);
  }
  $("file").value = ""; // so the same file can be chosen again
});
