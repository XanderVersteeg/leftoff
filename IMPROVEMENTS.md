# Improvements

Ordered by priority. Ticked items are done; their "Problem" text describes the old behavior. Items marked **reproduced** were confirmed by running `popup.js` against a mocked browser; the others come from reading the code.

## 1. Bugs that can lose notes

- [x] **Moving a note to another site can delete it** (reproduced)
  - Problem: `relocate()` and `migrate()` remove the note from the old site before saving it to the new one, and `putSite()` hides save errors. If the second save fails, the note is gone.
  - Fix: save to the new site first, remove from the old one only if that worked, and let `putSite()` report failure.
- [x] **Clearing a note's text deletes it without asking** (reproduced)
  - Problem: emptying Title, Progress and Time on an existing note and pressing **← Back** deletes it. That rule is meant for new notes only.
  - Fix: mark new notes as unsaved and only discard those automatically.
- [x] **Closing the popup can interrupt a save**
  - Problem: typing is saved after 300 ms. If the popup closes sooner, the save starts while the popup is shutting down, and may involve several steps if the URL changed.
  - Fix: on close, do one direct save without moving the note. Handle any move the next time Leftoff opens.
- [x] **A site can run out of space**
  - Problem: all notes for a site share one sync storage item, which the browser limits to about 8 KB. Long URLs fill it faster. After that, saves fail.
  - Fix: store each note under its own key (`note:<id>`) and migrate existing notes. This also makes moves a single save and stops two devices overwriting each other's notes for the same site.

## 2. Other bugs

- [x] **Empty "Untitled" notes get saved** (reproduced)
  - Problem: pressing **+ Add**, then **Update URL**, then closing the popup saves an empty note.
  - Fix: don't store a new note until it has a title, progress or time.
- [x] **Addresses with a port aren't recognised** (reproduced)
  - Problem: `example.com:8080/x` typed without `https://` is treated as having a scheme called `example.com:`, so the note isn't filed under that site and its link won't open properly.
  - Fix: only accept `http://` and `https://` as existing schemes, and show a message for anything else.
- [x] **Save errors are easy to miss**
  - Problem: "Save failed" disappears after 1.5 seconds.
  - Fix: keep errors visible until the next successful save.

## 3. Usability

- [x] **Don't open the wrong note automatically.** On a site with several shows, Leftoff opens the most recently edited note even if it's for a different show. Open the editor only on an exact URL match or when the site has one note; otherwise show the list.
- [x] **Show site names in the list.** Notes are grouped by site, but the groups have no headings.
- [x] **Add search** by title and site.
- [x] **Prefill the title** from the page's tab title when adding a note.
- [x] **Add a "+1" button** for the next episode or page, which also clears the time.
- [x] **Add undo after deleting** a note.
- [x] **Improve keyboard and screen reader support.** Let Escape cancel the delete dialog instead of closing the popup, keep focus inside the dialog, and give each ✎ button a label that includes the note's title.

## 4. New features

- [x] **Export and import** notes as a JSON file, so removing the extension doesn't mean losing them.
- [x] **Read the time from the video** with a "use current time" button. This needs the `scripting` permission and won't work with every embedded player.
- [x] **Mark notes as finished** and hide them from the main list.

## 5. Project upkeep

- [x] **Add tests** for saving, moving, deleting and migrating notes.
- [x] **Run the migration once** instead of every time the popup opens. Now only runs while notes in the old format exist.
- [x] **Remove unused CSS**, such as `.site`, `.updated`, `.link-line`, `.hint` and the `textarea` rules.
- [x] **Use one set of names.** The popup says "Bookmarks", a code comment says "Site Notes", and the extension is called Leftoff.
- [x] **Correct the README's privacy line.** It says nothing is sent to any server, but browser sync stores notes on the browser vendor's servers when it's turned on.
- [x] **Add a license and a GitHub description**, since the repository is public.
