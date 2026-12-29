# Leftoff

A small browser extension (Manifest V3) for keeping quick, per-site notes so you can remember where you left off in any show, film or book.

## Installation

1. Clone or download this repository.
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the project folder.
4. Optionally pin Leftoff to the toolbar.

### Updating

Pull or download the latest version into the same folder, then click the reload icon on Leftoff at `chrome://extensions`. Avoid removing and re-adding the extension, as that can delete your saved notes. If you have to, [export them](#backup) first.

## Usage

Open Leftoff by clicking its toolbar icon or pressing **Alt+N** (the shortcut can be changed at `chrome://extensions/shortcuts`). It opens as a small popup that closes when you click elsewhere on the page.

### Adding a note

1. Go to the site where you're watching or reading something.
2. Open Leftoff and press **+ Add**.
3. Fill in any of the fields:
   - **Title**: the show, film or book. Prefilled with the page's title.
   - **Progress**: where you are, e.g. `S2E05` or `p. 112`.
   - **Time**: the timestamp, e.g. `00:42:10`.
   - **URL**: prefilled with the current page.
4. Press **← Back** when you're done. Changes save automatically as you type.

The prefilled title is enough to save the note. To discard a new note, clear its text and go back.

### Picking up where you left off

- The list shows your notes grouped by website, with the current site first and the rest ordered by most recently updated. Within a site, the most recently updated note comes first.
- Search by title or site with the box above the list.
- Click a note to open its saved URL in a new tab.
- Click the **✎** button on a note to edit it.
- Leftoff opens straight to a note's editor if the note has the same URL as the page you're on, or if it's the only unfinished note for that site. Otherwise you see the list. Press **← Back** to see the full list.

### Editing a note

- The buttons under **Progress** go back or forward one episode or page (**−1**, **+1**) or to the first episode of the next season (**Season +**, so `S4E12` becomes `S5E01`). They also clear the time.
- The buttons under **Time** move it back or forward (**−1m**, **+1m**, **+10m**) or clear it (**✕**).
- The **clock button** next to the time fills in the current time of the video on the page. Many streaming sites embed their player from another site. Leftoff then asks for permission to read it, which you only have to give once.
- Tick **Finished** to move a note out of the main list. Finished notes are folded away at the bottom of the list, and still show up in searches.
- Buttons that don't apply to what you've typed are disabled.
- **Update URL** (the refresh icon next to the URL field) replaces the note's URL with the current tab's URL. This is handy for saving the exact episode or chapter page. It's disabled on pages that can't be linked (like `chrome://` pages).
- Editing the URL to a different site moves the note to that site's group.
- **Delete** removes the note after a confirmation. You can still press **Undo** until you open another note or close the popup.

### Notes

- Notes are kept per website, and `www.` is ignored, so `www.example.com` and `example.com` share a group.
- Adding a note only works on regular `http(s)` pages. On other pages (such as `chrome://` pages), **+ Add** is disabled.

## Backup

Press **Backup** above the list to open the backup page.

- **Export notes** saves all your notes to a JSON file.
- **Choose file…** imports an exported file. Your current notes stay; if a note exists in both, the most recently updated one is kept.

## Storage and permissions

Notes are stored with `chrome.storage.sync`, so they follow you across devices where you're signed in to the browser. Browser sync storage has size limits, which is plenty for text notes.

| Permission  | Why                                                       |
| ----------- | --------------------------------------------------------- |
| `storage`   | Save your notes.                                          |
| `activeTab` | Read the URL and title of the current tab to prefill and link notes. |
| `scripting` | Read the video's current time, only when you press the clock button. |
| Access to all sites (optional) | Read the time from players embedded from another site. Only asked for when you need it, and you can take it back under **Details** > **Site access** at `chrome://extensions`. |

Leftoff has no server of its own and doesn't send your notes anywhere. If sync is turned on in your browser, the browser itself stores them on its maker's servers to keep your devices up to date.

## Development

There is nothing to build. Run the tests with [Node.js](https://nodejs.org) 20 or newer:

```
node --test
```

## License

[MIT](LICENSE)
