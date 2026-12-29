// Runs the extension's pages in Node with a minimal stand-in for the browser.
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

function element() {
  const classes = new Set();
  return {
    value: "", textContent: "", children: [], listeners: {}, attributes: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c))
    },
    set innerHTML(_) { this.children = []; },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.children.push(node); },
    querySelector: () => element(),
    focus() {}, select() {}, click() {}
  };
}

// Opens a page. `store` is the stored data and is changed in place; set
// `failSet` or `failRemove` on the result to make writes fail.
async function open(page, { store = {}, url = "chrome://newtab", title = "", failSet = null, exports = [] } = {}) {
  const elements = {};
  const windowListeners = element();
  const app = { store, failSet, failRemove: false, writes: 0 };
  const chrome = {
    storage: {
      sync: {
        get: async () => structuredClone(store),
        set: async (items) => {
          app.writes++;
          if (Object.keys(items).some((key) => app.failSet?.(key))) throw new Error("quota");
          Object.assign(store, structuredClone(items));
        },
        remove: async (key) => {
          if (app.failRemove) throw new Error("remove");
          delete store[key];
        }
      }
    },
    tabs: { query: async () => [{ id: 1, url, title }], create() {} },
    permissions: { contains: async () => false }
  };
  const document = {
    getElementById: (id) => (elements[id] ??= element()),
    createElement: element,
    addEventListener() {}
  };
  const code = `${read("storage.js")}\n${read(page)}\nreturn { ${exports.join(", ")} };`;
  app.fn = new Function("document", "window", "chrome", code)(document, windowListeners, chrome);
  const fire = (target, type, event) => (target.listeners[type] || []).forEach((fn) => fn(event));
  app.el = document.getElementById;
  app.click = async (id) => { fire(app.el(id), "click", {}); await wait(); };
  app.type = (field, value) => {
    const target = app.el("f-" + field);
    target.value = value;
    fire(target, "input", { target });
  };
  app.change = async (field) => { fire(app.el("f-" + field), "change", {}); await wait(); };
  app.window = (type) => fire(windowListeners, type, {});
  await wait();
  return app;
}

const note = (id, fields = {}) => ({
  id, host: "a.com", title: "Show", episode: "S1E01", time: "", url: "https://a.com/", updated: 1, ...fields
});

module.exports = { open, note, wait };
