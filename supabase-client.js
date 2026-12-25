(function () {
  const SUPABASE_URL = "https://epomafzfxamjklingsjp.supabase.co";
  const AUTH_STORAGE_KEY = "sb-epomafzfxamjklingsjp-auth-token";
  const EXIT_MARKER = "barizi-session-exit";
  const SYSTEM_PATHS = new Set([
    "/",
    "/index.html",
    "/login.html",
    "/customer.html",
    "/barizi%20bristo%20%e2%80%93%20resort%20delivery%20system.html",
    "/chef.html",
    "/gate.html",
    "/rider.html",
    "/accountant.html",
    "/admin.html",
    "/staff-setup.html",
    "/staff-accept.html",
    "/reset-password.html",
    "/update-password.html"
  ]);
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    throw new Error("Supabase client library did not load.");
  }

  let returningAfterExit = false;
  try {
    returningAfterExit = sessionStorage.getItem(EXIT_MARKER) === "1";
    if (returningAfterExit) {
      sessionStorage.removeItem(EXIT_MARKER);
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch (error) {
    console.error("Could not check the Barizi session-exit marker.", error);
  }

  const client = window.supabase.createClient(
    SUPABASE_URL,
    "sb_publishable_dqR5jHZSoxE_Uo2nJRgKvg_kFG5RC_D",
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: AUTH_STORAGE_KEY
      }
    }
  );
  window.bariziSupabase = client;
  if (window.bariziTheme && typeof window.bariziTheme.sync === "function") {
    window.bariziTheme.sync(client).catch(error => {
      console.error("Could not synchronize the Barizi theme preference.", error);
    });
  }

  let sameOriginNavigationPending = false;
  let internalNavigationTimer = null;
  let exitStarted = false;

  function clearInternalNavigationPending() {
    sameOriginNavigationPending = false;
    if (internalNavigationTimer !== null) {
      window.clearTimeout(internalNavigationTimer);
      internalNavigationTimer = null;
    }
  }

  function clearLocalSession() {
    try {
      const signOut = client.auth.signOut({ scope: "local" });
      if (signOut && typeof signOut.catch === "function") {
        signOut.catch(error => console.error("Could not clear the local Barizi session.", error));
      }
    } catch (error) {
      console.error("Could not clear the local Barizi session.", error);
    }
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch (error) {
      console.error("Could not remove the saved Barizi session.", error);
    }
  }

  function beginExit() {
    clearInternalNavigationPending();
    try {
      sessionStorage.setItem(EXIT_MARKER, "1");
    } catch (error) {
      console.error("Could not save the Barizi session-exit marker.", error);
    }
    if (exitStarted) return;
    exitStarted = true;
    clearLocalSession();
  }

  function markInternalNavigation() {
    sameOriginNavigationPending = true;
    if (internalNavigationTimer !== null) window.clearTimeout(internalNavigationTimer);
    internalNavigationTimer = window.setTimeout(() => {
      sameOriginNavigationPending = false;
      internalNavigationTimer = null;
    }, 15000);
  }

  function isSystemDestination(destination) {
    return destination.origin === window.location.origin &&
      SYSTEM_PATHS.has(destination.pathname.toLowerCase());
  }

  function navigateWithinSystem(path, replace) {
    const destination = new URL(path, window.location.href);
    if (!isSystemDestination(destination)) {
      beginExit();
      if (replace) window.location.replace(destination.href);
      else window.location.assign(destination.href);
      return;
    }
    markInternalNavigation();
    if (replace) window.location.replace(destination.href);
    else window.location.assign(destination.href);
  }

  function handleDestination(destination) {
    if (isSystemDestination(destination)) markInternalNavigation();
    else beginExit();
  }

  document.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target && typeof event.target.closest === "function"
      ? event.target.closest("a[href]")
      : null;
    if (!anchor || (anchor.target && anchor.target.toLowerCase() !== "_self") ||
        anchor.hasAttribute("download")) return;
    try {
      handleDestination(new URL(anchor.href, window.location.href));
    } catch (error) {
      console.error("Could not inspect a Barizi link destination.", error);
    }
  });

  document.addEventListener("submit", event => {
    if (event.defaultPrevented) return;
    const form = event.target;
    if (!form || (form.target && form.target.toLowerCase() !== "_self")) return;
    try {
      handleDestination(new URL(form.action || window.location.href, window.location.href));
    } catch (error) {
      console.error("Could not inspect a Barizi form destination.", error);
    }
  });

  if (window.navigation && typeof window.navigation.addEventListener === "function") {
    window.navigation.addEventListener("navigate", event => {
      try {
        handleDestination(new URL(event.destination.url, window.location.href));
      } catch (error) {
        console.error("Could not inspect a Barizi navigation destination.", error);
      }
    });
  }

  window.addEventListener("pagehide", () => {
    const isInternalNavigation = sameOriginNavigationPending;
    clearInternalNavigationPending();
    if (!isInternalNavigation) beginExit();
  });

  window.addEventListener("pageshow", event => {
    clearInternalNavigationPending();
    if (!event.persisted) return;
    try {
      if (sessionStorage.getItem(EXIT_MARKER) !== "1") return;
      sessionStorage.removeItem(EXIT_MARKER);
    } catch (error) {
      console.error("Could not check the Barizi session-exit marker.", error);
    }
    clearLocalSession();
    navigateWithinSystem("login.html", true);
  });

  window.bariziNavigateWithinSystem = navigateWithinSystem;

  if (returningAfterExit) clearLocalSession();
})();
