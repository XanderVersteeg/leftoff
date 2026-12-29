const test = require("node:test");
const assert = require("node:assert/strict");
const { open, note } = require("./helpers");

const backup = (options) => open("backup.js", { ...options, exports: ["importNotes"] });
const file = (...notes) => JSON.stringify({ app: "leftoff", format: 1, notes });

test("importing: adds missing notes and keeps the newest version of others", async () => {
  const store = { "note:1": note("1", { title: "Newer", updated: 9 }), "note:2": note("2", { title: "Older" }) };
  const app = await backup({ store });
  const result = await app.fn.importNotes(file(
    note("1", { title: "Older", updated: 5 }),
    note("2", { title: "Newer", updated: 5 }),
    note("3", { finished: true }),
    null
  ));
  assert.deepEqual(result, { added: 1, updated: 1, skipped: 1 });
  assert.equal(store["note:1"].title, "Newer");
  assert.equal(store["note:2"].title, "Newer");
  assert.equal(store["note:3"].finished, true);
});

test("importing: refuses files that aren't a Leftoff export", async () => {
  const app = await backup();
  for (const text of ["nope", "null", "[]", '{"app":"leftoff","format":2,"notes":[]}']) {
    await assert.rejects(app.fn.importNotes(text));
  }
  assert.deepEqual(app.store, {});
});

test("importing: changes nothing if it doesn't fit", async () => {
  const app = await backup({ failSet: (key) => key === "note:2" });
  await assert.rejects(app.fn.importNotes(file(note("1"), note("2"))));
  assert.deepEqual(app.store, {});
});
