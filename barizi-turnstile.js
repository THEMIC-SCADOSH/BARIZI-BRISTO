(function () {
  let configPromise;
  let scriptPromise;

  function setMessage(element, text, type) {
    if (!element) return;
    element.textContent = text;
    element.hidden = !text;
    element.className = "turnstile-message" + (type ? " " + type : "");
    element.setAttribute("role", type === "alert" ? "alert" : "status");
  }

  function getSiteKey() {
    if (!configPromise) {
      configPromise = fetch("/api/turnstile-config", {
        headers: { Accept: "application/json" }
      }).then(async function (response) {
        let config;
        try {
          config = await response.json();
        } catch (error) {
          throw new Error("Turnstile configuration could not be loaded.");
        }
        if (!response.ok) {
          throw new Error(config.error || "Turnstile configuration could not be loaded.");
        }
        if (!config.siteKey) {
          throw new Error("Turnstile site key is missing from this deployment.");
        }
        return config.siteKey;
      });
    }
    return configPromise;
  }

  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    if (!scriptPromise) {
      scriptPromise = new Promise(function (resolve, reject) {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.onload = function () {
          if (window.turnstile) resolve();
          else reject(new Error("Cloudflare Turnstile did not initialize."));
        };
        script.onerror = function () {
          reject(new Error("Cloudflare Turnstile could not be loaded."));
        };
        document.head.appendChild(script);
      });
    }
    return scriptPromise;
  }

  async function mount(container, messageElement) {
    let widgetId = null;
    let ready = false;
    let token = "";

    const challenge = {
      get ready() {
        return ready;
      },
      getToken: function () {
        return token;
      },
      setError: function (message) {
        setMessage(messageElement, message, "alert");
      },
      reset: function () {
        token = "";
        if (ready && window.turnstile) {
          try {
            window.turnstile.reset(widgetId);
          } catch (error) {
            console.error("Could not reset the Turnstile challenge.", error);
            setMessage(messageElement, "Could not reload the security check. Refresh the page and try again.", "alert");
            return;
          }
        }
        setMessage(messageElement, ready ? "Complete a new security check to continue." : "", "mut");
      }
    };

    try {
      const siteKey = await getSiteKey();
      await loadTurnstile();
      widgetId = window.turnstile.render(container, {
        sitekey: siteKey,
        action: "barizi_auth",
        callback: function (captchaToken) {
          token = captchaToken || "";
          setMessage(messageElement, token ? "Security check completed." : "Complete the security check to continue.", "mut");
        },
        "expired-callback": function () {
          token = "";
          setMessage(messageElement, "Security check expired. Complete it again to continue.", "alert");
        },
        "timeout-callback": function () {
          token = "";
          setMessage(messageElement, "Security check timed out. Please try again.", "alert");
        },
        "error-callback": function () {
          token = "";
          setMessage(messageElement, "Turnstile could not verify this challenge. Please retry it.", "alert");
        }
      });
      ready = widgetId !== undefined && widgetId !== null;
      if (!ready) throw new Error("Cloudflare Turnstile did not create a challenge.");
    } catch (error) {
      console.error("Could not initialize the Turnstile challenge.", error);
      setMessage(messageElement, error.message || "Turnstile is unavailable. Authentication is disabled until it can load.", "alert");
    }

    return challenge;
  }

  window.bariziTurnstile = { mount: mount };
})();
