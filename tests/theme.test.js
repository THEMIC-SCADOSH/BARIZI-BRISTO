const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function createThemeHarness({ systemDark = true, storedPreference = null } = {}) {
  const values = new Map();
  if (storedPreference !== null) {
    values.set("barizi-theme-preference", storedPreference);
  }
  const listeners = [];
  const media = {
    matches: systemDark,
    addEventListener(name, listener) {
      if (name === "change") listeners.push(listener);
    }
  };
  const documentElement = {
    dataset: {},
    style: {}
  };
  const document = {
    documentElement,
    readyState: "complete",
    querySelector() {
      return null;
    }
  };
  const window = {
    matchMedia() {
      return media;
    }
  };
  const localStorage = {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    }
  };
  const source = fs.readFileSync(path.join(__dirname, "..", "theme.js"), "utf8");
  vm.runInNewContext(source, {
    window,
    document,
    localStorage,
    console,
    Promise
  });
  return {
    documentElement,
    listeners,
    media,
    values,
    window
  };
}

test("theme follows device default and reacts to system changes", () => {
  const harness = createThemeHarness({ systemDark: true });
  assert.equal(harness.window.bariziTheme.getPreference(), "system");
  assert.equal(harness.documentElement.dataset.theme, "dark");

  harness.media.matches = false;
  harness.listeners[0]({ matches: false });
  assert.equal(harness.documentElement.dataset.theme, "light");
});

test("theme preference syncs from an account and saves locally", async () => {
  const harness = createThemeHarness();
  const client = {
    auth: {
      async getSession() {
        return { data: { session: { user: { id: "user-123" } } }, error: null };
      }
    },
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          return { data: { theme: "light" }, error: null };
        }
      };
    }
  };

  await harness.window.bariziTheme.sync(client);
  assert.equal(harness.window.bariziTheme.getPreference(), "light");
  assert.equal(harness.documentElement.dataset.theme, "light");
  assert.equal(harness.values.get("barizi-theme-preference:user-123"), "light");
});

test("explicit theme changes update the authenticated profile", async () => {
  const harness = createThemeHarness();
  let updatedTheme;
  const client = {
    auth: {
      async getSession() {
        return { data: { session: { user: { id: "user-456" } } }, error: null };
      }
    },
    from() {
      return {
        select() {
          return this;
        },
        eq(column, value) {
          if (column === "id" && value === "user-456") return this;
          throw new Error("Unexpected profile filter.");
        },
        async maybeSingle() {
          return { data: { theme: "system" }, error: null };
        },
        update(payload) {
          updatedTheme = payload.theme;
          return this;
        }
      };
    }
  };

  await harness.window.bariziTheme.sync(client);
  await harness.window.bariziTheme.setPreference("dark");
  assert.equal(updatedTheme, "dark");
  assert.equal(harness.documentElement.dataset.theme, "dark");
  assert.equal(harness.values.get("barizi-theme-preference:user-456"), "dark");
});
