(function () {
  const VALID_PREFERENCES = new Set(["system", "light", "dark"]);
  const LEGACY_STORAGE_KEY = "barizi-theme-preference";
  const USER_STORAGE_PREFIX = "barizi-theme-preference:";
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  let preference = "system";
  let userId = null;
  let supabaseClient = null;

  function normalizePreference(value) {
    return VALID_PREFERENCES.has(value) ? value : "system";
  }

  function readPreference(key) {
    try {
      return normalizePreference(localStorage.getItem(key));
    } catch (error) {
      console.error("Could not read the saved Barizi theme preference.", error);
      return "system";
    }
  }

  function savePreference(value, id) {
    try {
      localStorage.setItem(id ? USER_STORAGE_PREFIX + id : LEGACY_STORAGE_KEY, value);
    } catch (error) {
      console.error("Could not save the Barizi theme preference.", error);
    }
  }

  function applyPreference(value) {
    preference = normalizePreference(value);
    const effectiveTheme = preference === "system"
      ? (media.matches ? "dark" : "light")
      : preference;
    document.documentElement.dataset.theme = effectiveTheme;
    document.documentElement.dataset.themePreference = preference;
    document.documentElement.style.colorScheme = effectiveTheme;
    const select = document.querySelector("[data-theme-select]");
    if (select) select.value = preference;
  }

  function updateControlStatus(message) {
    const select = document.querySelector("[data-theme-select]");
    if (!select) return;
    select.setAttribute("aria-invalid", message ? "true" : "false");
    select.title = message || "Choose a theme";
  }

  async function saveServerPreference(value) {
    if (!supabaseClient || !userId) return;
    const { error } = await supabaseClient
      .from("profiles")
      .update({ theme: value })
      .eq("id", userId);
    if (error) throw error;
  }

  async function setPreference(value) {
    const nextPreference = normalizePreference(value);
    applyPreference(nextPreference);
    savePreference(nextPreference, userId);
    updateControlStatus("");
    try {
      await saveServerPreference(nextPreference);
    } catch (error) {
      updateControlStatus("Could not save this theme preference.");
      console.error("Could not save the Barizi theme preference to the account.", error);
      throw error;
    }
  }

  async function sync(client) {
    supabaseClient = client;
    const { data, error } = await client.auth.getSession();
    if (error) {
      console.error("Could not read the Barizi session for theme sync.", error);
      applyPreference(readPreference(LEGACY_STORAGE_KEY));
      return;
    }
    const session = data && data.session;
    if (!session || !session.user) {
      userId = null;
      applyPreference(readPreference(LEGACY_STORAGE_KEY));
      return;
    }

    userId = session.user.id;
    const localPreference = readPreference(USER_STORAGE_PREFIX + userId);
    const profileResult = await client
      .from("profiles")
      .select("theme")
      .eq("id", userId)
      .maybeSingle();
    if (profileResult.error) {
      console.error("Could not load the account theme preference.", profileResult.error);
      applyPreference(localPreference);
      return;
    }
    const serverPreference = normalizePreference(profileResult.data && profileResult.data.theme);
    applyPreference(serverPreference);
    savePreference(serverPreference, userId);
  }

  function mountControl() {
    const header = document.querySelector("header");
    if (!header || header.querySelector("[data-theme-control]")) return;
    const label = document.createElement("label");
    label.className = "theme-control";
    label.dataset.themeControl = "";
    label.appendChild(document.createTextNode("Theme "));
    const select = document.createElement("select");
    select.dataset.themeSelect = "";
    select.setAttribute("aria-label", "Theme preference");
    ["system", "light", "dark"].forEach(value => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value === "system"
        ? "Device default"
        : value.charAt(0).toUpperCase() + value.slice(1);
      select.appendChild(option);
    });
    select.value = preference;
    select.addEventListener("change", async () => {
      select.disabled = true;
      try {
        await setPreference(select.value);
      } catch (error) {
        console.error("The theme control could not apply the selected preference.", error);
      } finally {
        select.disabled = false;
      }
    });
    label.appendChild(select);
    header.appendChild(label);
  }

  function initialize() {
    applyPreference(readPreference(LEGACY_STORAGE_KEY));
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountControl, { once: true });
    } else {
      mountControl();
    }
    const handleSystemThemeChange = () => {
      if (preference === "system") applyPreference("system");
    };
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", handleSystemThemeChange);
    } else if (typeof media.addListener === "function") {
      media.addListener(handleSystemThemeChange);
    }
  }

  window.bariziTheme = {
    sync,
    setPreference,
    getPreference: () => preference
  };
  initialize();
})();
