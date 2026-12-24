const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const verifyPhone = require("../api/phone-verification");
const startMpesa = require("../api/mpesa");
const mpesaCallback = require("../api/mpesa-callback");
const provisionStaff = require("../api/staff-provision");
const transitionOrder = require("../api/order-transition");

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload)
  };
}

async function invoke(handler, request) {
  const response = {
    headers: {},
    statusCode: 200,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    }
  };
  await handler(request, response);
  return response;
}

async function withEnvironment(values, fetchMock, callback) {
  const originalFetch = global.fetch;
  const originalValues = Object.fromEntries(
    Object.keys(values).map(key => [key, process.env[key]])
  );
  Object.assign(process.env, values);
  global.fetch = fetchMock;
  try {
    await callback();
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalValues)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function createSessionGuardHarness(exitMarker) {
  const source = fs.readFileSync(path.join(__dirname, "..", "supabase-client.js"), "utf8");
  const localValues = new Map([["sb-epomafzfxamjklingsjp-auth-token", "saved-session"]]);
  const sessionValues = new Map(exitMarker ? [["barizi-session-exit", "1"]] : []);
  const localStorage = createStorage(localValues);
  const sessionStorage = createStorage(sessionValues);
  const windowListeners = new Map();
  const documentListeners = new Map();
  const navigationListeners = new Map();
  const signOutScopes = [];
  const timers = [];
  const client = {
    auth: {
      signOut(options) {
        signOutScopes.push(options.scope);
        return Promise.resolve({ error: null });
      }
    }
  };
  const window = {
    supabase: { createClient: () => client },
    location: {
      href: "https://barizi.test/customer.html",
      origin: "https://barizi.test",
      replace(url) { this.href = url; },
      assign(url) { this.href = url; }
    },
    navigation: {
      addEventListener(name, listener) { navigationListeners.set(name, listener); }
    },
    addEventListener(name, listener) { windowListeners.set(name, listener); },
    setTimeout(callback, delay) {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      if (timer) timer.cleared = true;
    }
  };
  const document = {
    addEventListener(name, listener) { documentListeners.set(name, listener); }
  };
  vm.runInNewContext(source, {
    window,
    document,
    localStorage,
    sessionStorage,
    URL,
    console,
    Promise
  });
  return {
    documentListeners,
    localStorage,
    navigationListeners,
    sessionStorage,
    signOutScopes,
    timers,
    window,
    windowListeners
  };
}

function createStorage(values) {
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

test("checkout validates Kenyan mobile format and the 10-to-13-digit range", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const start = source.indexOf("function normalizePhone(");
  const end = source.indexOf("\nfunction loadState(", start);
  assert.ok(start >= 0 && end > start, "phone normalizer exists");

  const context = {};
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);

  assert.equal(context.normalizePhone("0712 345 678"), "254712345678");
  assert.equal(context.normalizePhone("+254712345678"), "254712345678");
  assert.equal(context.normalizePhone("712345678"), "");
  assert.equal(context.normalizePhone("2547123456789"), "");

  const apiSource = fs.readFileSync(path.join(__dirname, "..", "api", "mpesa.js"), "utf8");
  const apiStart = apiSource.indexOf("function normalizeKenyanPhone(");
  const apiEnd = apiSource.indexOf("\nfunction mpesaTimestamp(", apiStart);
  assert.ok(apiStart >= 0 && apiEnd > apiStart, "STK phone normalizer exists");
  vm.runInContext(apiSource.slice(apiStart, apiEnd), context);
  assert.equal(context.normalizeKenyanPhone("0712 345 678"), "254712345678");
  assert.equal(context.normalizeKenyanPhone("712345678"), "");
});

test("phone verification returns the normalized verified phone", async () => {
  const phone = "254712345678";
  let storedTokenHash = "";
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    BARIZI_OTP_HMAC_SECRET: "test-hmac-secret"
  }, async (url, options = {}) => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001",
        app_metadata: { barizi_role: "customer" }
      });
    }
    if (url.endsWith("/rpc/barizi_verify_phone_otp_and_trust_device")) {
      storedTokenHash = JSON.parse(options.body).p_device_token_hash;
      return jsonResponse(200, true);
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(verifyPhone, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: { action: "verify-code", phone: "0712 345 678", code: "123456" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.phone, phone);
    assert.match(response.payload.trustedDeviceToken, /^[a-f0-9]{64}$/);
    assert.equal(
      storedTokenHash,
      crypto.createHash("sha256").update(response.payload.trustedDeviceToken).digest("hex")
    );
  });
});

test("an invalid phone code does not issue browser trust", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    BARIZI_OTP_HMAC_SECRET: "test-hmac-secret"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001",
        app_metadata: { barizi_role: "customer" }
      });
    }
    if (url.endsWith("/rpc/barizi_verify_phone_otp_and_trust_device")) {
      return jsonResponse(200, false);
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(verifyPhone, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: { action: "verify-code", phone: "0712 345 678", code: "123456" }
    });

    assert.equal(response.statusCode, 400);
    assert.equal(response.payload.trustedDeviceToken, undefined);
  });
});

test("phone OTP database outages are not misreported as rate limits", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    BARIZI_OTP_HMAC_SECRET: "test-hmac-secret"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001",
        app_metadata: { barizi_role: "customer" }
      });
    }
    if (url.endsWith("/rpc/barizi_request_phone_otp")) {
      return jsonResponse(404, {
        code: "PGRST202",
        message: "Could not find function public.barizi_request_phone_otp."
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(verifyPhone, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: { action: "send-code", phone: "0712 345 678" }
    });

    assert.equal(response.statusCode, 500);
    assert.match(response.payload.error, /couldn't complete phone verification/i);
    assert.doesNotMatch(response.payload.error, /PGRST|function public/i);
  });
});

test("phone OTP cooldown is returned as a rate limit", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    BARIZI_OTP_HMAC_SECRET: "test-hmac-secret"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001",
        app_metadata: { barizi_role: "customer" }
      });
    }
    if (url.endsWith("/rpc/barizi_request_phone_otp")) {
      return jsonResponse(400, {
        code: "P0001",
        message: "Wait one minute before requesting another code."
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(verifyPhone, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: { action: "send-code", phone: "0712 345 678" }
    });

    assert.equal(response.statusCode, 429);
    assert.match(response.payload.error, /Wait one minute/);
  });
});

test("missing order-transition RPCs return a safe server error", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "staff-id" });
    }
    if (url.endsWith("/rpc/barizi_transition_order")) {
      return jsonResponse(404, {
        code: "PGRST202",
        message: "Could not find function public.barizi_transition_order."
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(transitionOrder, {
      method: "POST",
      headers: { authorization: "Bearer staff-token" },
      body: {
        action: "start_preparing",
        orderId: "00000000-0000-4000-8000-000000000002"
      }
    });

    assert.equal(response.statusCode, 500);
    assert.match(response.payload.error, /order could not be updated/i);
    assert.doesNotMatch(response.payload.error, /PGRST|function public/i);
  });
});

test("staff invitation conflicts return actionable text without exposing Auth details", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001",
        email: "admin@example.test",
        email_confirmed_at: "2026-01-01T00:00:00Z",
        app_metadata: { barizi_role: "admin" }
      });
    }
    if (url.includes("/auth/v1/invite?redirect_to=")) {
      return jsonResponse(422, {
        code: "user_already_exists",
        message: "User already registered"
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(provisionStaff, {
      method: "POST",
      headers: { authorization: "Bearer admin-token" },
      body: { action: "invite", email: "staff@example.test", name: "Staff Member", role: "chef" }
    });

    assert.equal(response.statusCode, 409);
    assert.match(response.payload.error, /already has an account/i);
    assert.doesNotMatch(response.payload.error, /user_already_exists|Supabase/i);
  });
});

test("order creation returns the committed order ID without requiring a verified phone", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const start = source.indexOf("async function createRemoteOrder(");
  const end = source.indexOf("\nasync function apiPost(", start);
  assert.ok(start >= 0 && end > start, "createRemoteOrder function exists");

  const calls = [];
  const context = {
    DB: {
      rpc: async (name, parameters) => {
        calls.push({ name, parameters });
        return { data: "00000000-0000-4000-8000-000000000002", error: null };
      },
      from() {
        throw new Error("Order creation must not depend on a follow-up read.");
      }
    },
    normalizePhone: value => value
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const orderId = await vm.runInContext(
    'createRemoteOrder([{id: 1}], "254712345678", "Reception", "", true)',
    context
  );

  assert.equal(orderId, "00000000-0000-4000-8000-000000000002");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "place_barizi_order_with_notifications");
  assert.equal(calls[0].parameters.p_phone, "254712345678");
  assert.equal(calls[0].parameters.p_trusted_device_token, null);
});

test("API calls refresh a stale Supabase session and retry once", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const start = source.indexOf("async function apiPost(");
  const end = source.indexOf("\nfunction checkoutOrderFailureMessage(", start);
  assert.ok(start >= 0 && end > start, "apiPost function exists");

  const authorizationHeaders = [];
  const context = {
    DB: {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "stale-token" } },
          error: null
        }),
        refreshSession: async () => ({
          data: { session: { access_token: "fresh-token" } },
          error: null
        })
      }
    },
    fetch: async (_path, options) => {
      authorizationHeaders.push(options.headers.Authorization);
      const stale = authorizationHeaders.length === 1;
      return {
        ok: !stale,
        status: stale ? 403 : 200,
        json: async () => stale
          ? { code: "AUTH_SESSION_EXPIRED", error: "Your sign-in may have expired." }
          : { message: "STK prompt sent." }
      };
    }
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const result = await vm.runInContext(
    'apiPost("/api/mpesa", { action: "start" })',
    context
  );

  assert.equal(result.message, "STK prompt sent.");
  assert.deepEqual(authorizationHeaders, [
    "Bearer stale-token",
    "Bearer fresh-token"
  ]);
});

test("role changes navigate the account to its live dashboard without signing out", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const start = source.indexOf("async function refreshCurrentRole(");
  const end = source.indexOf("\nlet liveRefreshInProgress=", start);
  assert.ok(start >= 0 && end > start, "refreshCurrentRole function exists");

  const destinations = [];
  const context = {
    AUTH_USER: { role: "customer" },
    PAGE_TABS: { customer: "menu", admin: "over" },
    ROLE_NAMES: { customer: "Customer", admin: "Admin" },
    roleKey: role => role,
    S: { role: "customer" },
    DB: {
      auth: {
        getUser: async () => ({
          data: { user: { app_metadata: { barizi_role: "admin" } } },
          error: null
        }),
        refreshSession: async () => {
          throw new Error("refreshSession should not run for a valid user response");
        }
      }
    },
    window: {
      bariziNavigateWithinSystem: (destination, internal) => destinations.push([destination, internal])
    }
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const changed = await vm.runInContext("refreshCurrentRole()", context);

  assert.equal(changed, true);
  assert.equal(context.AUTH_USER.role, "admin");
  assert.equal(context.S.role, "admin");
  assert.deepEqual(destinations, [["admin.html", true]]);
});

test("admin chef activity is a read-only customer-order lifecycle view", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const start = source.indexOf("function vAdminChefActivity(){");
  const end = source.indexOf("\nfunction vAdminReviews(", start);
  assert.ok(start >= 0 && end > start, "admin chef activity view exists");

  const context = {
    S: {
      orders: [{
        id: "BB1001",
        dbId: "order-1",
        customerName: "Customer",
        items: [{ n: "Pilau", quantity: 2 }],
        createdAt: Date.parse("2026-12-24T08:00:00Z"),
        paymentStatus: "received",
        total: 1900,
        status: "done",
        preparedByName: "Chef One",
        preparingStartedAt: "2026-12-24T08:05:00Z",
        packedByName: "Chef One",
        packedAt: "2026-12-24T08:20:00Z",
        dispatchedByName: "Gate One",
        dispatchedAt: "2026-12-24T08:25:00Z",
        rider: "Rider One",
        arrivedAt: "2026-12-24T08:45:00Z",
        completedAt: "2026-12-24T08:50:00Z"
      }],
      orderEvents: [
        { order_id: "order-1", order_number: "BB1001", action: "order_placed", actor_name: "Customer", actor_role: "customer", created_at: "2026-12-24T08:00:00Z" },
        { order_id: "order-1", order_number: "BB1001", action: "prep", actor_name: "Chef One", actor_role: "chef", created_at: "2026-12-24T08:05:00Z" },
        { order_id: "order-1", order_number: "BB1001", action: "deliver", actor_name: "Rider One", actor_role: "rider", created_at: "2026-12-24T08:50:00Z" }
      ]
    },
    st: { done: "Completed" },
    esc: value => String(value == null ? "" : value),
    KES: value => `KES ${value}`,
    fmtDuration: () => "15 min"
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const html = vm.runInContext("vAdminChefActivity()", context);

  assert.match(html, /read-only oversight/i);
  assert.match(html, /Customer order/);
  assert.match(html, /Prepared by/);
  assert.match(html, /Gate dispatch/);
  assert.match(html, /Completed/);
  assert.match(html, /order placed/i);
  assert.doesNotMatch(html, /data-a=/);
});

test("concurrent checkout clicks create only one order", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const start = source.indexOf("async function act(a,i,el){");
  const end = source.indexOf('\ndocument.addEventListener("change"', start);
  assert.ok(start >= 0 && end > start, "order action handler exists");

  let releaseOrder, createCalls = 0, orderArguments;
  const button = { disabled: false, isConnected: true };
  const elements = new Map([
    ["#ph", { value: "0712345678" }],
    ["#loc", { value: "Reception" }],
    ["#cus", { value: "" }],
    ["#inAppNotifications", { checked: true }]
  ]);
  const context = {
    S: { cart: [{ id: 1 }], phone: "", loc: "", tab: "cart" },
    window: {},
    checkoutInProgress: false,
    sessionUser: () => ({ id: "customer-id", role: "customer" }),
    O: () => undefined,
    $: selector => elements.get(selector),
    normalizePhone: phone => phone === "0712345678" ? "254712345678" : "",
    createRemoteOrder: (...args) => {
      createCalls++;
      orderArguments = args;
      return new Promise(resolve => { releaseOrder = resolve; });
    },
    apiPost: async () => ({ message: "STK prompt sent." }),
    loadRemoteState: async () => {},
    render() {},
    saveState() {},
    toast() {},
    console
  };
  vm.createContext(context);
  vm.runInContext(`let checkoutInProgress = false;\n${source.slice(start, end)}`, context);

  const firstCheckout = context.act("pay", null, button);
  const secondCheckout = context.act("pay", null, button);
  assert.equal(createCalls, 1);
  assert.equal(orderArguments[1], "254712345678");
  assert.equal(button.disabled, true);

  releaseOrder("00000000-0000-4000-8000-000000000002");
  await Promise.all([firstCheckout, secondCheckout]);

  assert.equal(createCalls, 1);
  assert.equal(button.disabled, false);
  assert.equal(context.S.cart.length, 0);
});

test("checkout reports whether Supabase save or STK start failed", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const helperStart = source.indexOf("function checkoutOrderFailureMessage(");
  const helperEnd = source.indexOf("\nasync function loadStaffRiders(", helperStart);
  const actionStart = source.indexOf("async function act(a,i,el){");
  const actionEnd = source.indexOf('\ndocument.addEventListener("change"', actionStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "checkout error helpers exist");
  assert.ok(actionStart >= 0 && actionEnd > actionStart, "order action handler exists");

  const messages = [];
  let apiCalls = 0;
  const elements = new Map([
    ["#ph", { value: "0712345678" }],
    ["#loc", { value: "Reception" }],
    ["#cus", { value: "" }],
    ["#inAppNotifications", { checked: false }]
  ]);
  const context = {
    S: { cart: [{ id: 1 }], phone: "", loc: "", tab: "cart" },
    window: {},
    checkoutInProgress: false,
    sessionUser: () => ({ id: "customer-id", role: "customer" }),
    O: () => undefined,
    $: selector => elements.get(selector),
    normalizePhone: () => "254712345678",
    createRemoteOrder: async () => {
      throw Object.assign(new Error("JWT expired"), { status: 401, code: "PGRST301" });
    },
    apiPost: async () => { apiCalls++; },
    loadRemoteState: async () => {},
    render() {},
    saveState() {},
    toast: message => messages.push(message),
    console
  };
  vm.createContext(context);
  vm.runInContext(source.slice(helperStart, helperEnd), context);
  vm.runInContext(`let checkoutInProgress = false;\n${source.slice(actionStart, actionEnd)}`, context);

  await context.act("pay", null, { disabled: false, isConnected: true });
  assert.match(messages.pop(), /Supabase authentication failed/);
  assert.equal(apiCalls, 0);

  context.S.cart = [{ id: 1 }];
  context.createRemoteOrder = async () => {
    throw Object.assign(new Error("Supabase unavailable"), { status: 503, code: "NETWORK_ERROR" });
  };
  await context.act("pay", null, { disabled: false, isConnected: true });
  assert.match(messages.pop(), /Supabase could not save or confirm the order/);
  assert.equal(apiCalls, 0);

  context.S.cart = [{ id: 1 }];
  context.createRemoteOrder = async () => "order-id";
  context.apiPost = async () => {
    apiCalls++;
    throw Object.assign(new Error("Safaricom could not start the STK request."), {
      status: 502,
      code: "STK_START_FAILED"
    });
  };
  await context.act("pay", null, { disabled: false, isConnected: true });
  assert.match(messages.pop(), /STK request failed \[STK_START_FAILED\]/);
  assert.equal(apiCalls, 1);
  assert.equal(context.S.cart.length, 1);
});

test("login preserves CAPTCHA errors, explains bad credentials, and requires a session", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "login.html"), "utf8");
  const script = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(script, "login inline script exists");

  let rendered = false, token = "", loginResponse = "invalid", signInAttempts = 0, challengeResets = 0, navigations = 0;
  const authMessage = {
    textContent: "",
    className: "",
    hidden: true,
    setAttribute() {}
  };
  const challengeMessage = {};
  const button = { disabled: false, isConnected: true };
  const signInPassword = { value: "wrong", type: "password" };
  const signUpPassword = { value: "new-password", type: "password" };
  const makeToggle = () => ({
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; }
  });
  const signInToggle = makeToggle(), signUpToggle = makeToggle();
  const form = {
    elements: { email: { value: "guest@example.test" }, password: signInPassword },
    querySelector: () => button
  };
  const signUpForm = { querySelector: () => button, elements: { password: signUpPassword } };
  const dialog = { showModal() {}, close() {} };
  const app = {
    classList: { contains: () => false, add() {} },
    set innerHTML(value) { rendered = true; }
  };
  const elements = new Map([
    ["#app", app],
    ["#signInForm", form],
    ["#authMessage", authMessage],
    ["#signInPassword", signInPassword],
    ["#signUpPassword", signUpPassword],
    ["#toggleSignInPassword", signInToggle],
    ["#toggleSignUpPassword", signUpToggle],
    ["#signInCaptcha", {}],
    ["#signInCaptchaMessage", challengeMessage],
    ["#newCustomerDialog", dialog],
    ["#signUpForm", signUpForm],
    ["#signUpCaptcha", {}],
    ["#signUpCaptchaMessage", {}],
    ["#newCustomer", {}],
    ["#closeNewCustomer", {}],
    ["#loginVideo", { addEventListener() {}, play: () => Promise.resolve() }],
    ["#audioToggle", { setAttribute() {} }],
    ["#toast", {}]
  ]);
  const challenge = {
    ready: true,
    getToken: () => token,
    setError(message) { challengeMessage.textContent = message; },
    reset() { challengeResets++; }
  };
  const db = {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      signInWithPassword: async () => {
        signInAttempts++;
        if (loginResponse === "missing-session") {
          return { data: { user: { id: "customer-id" }, session: null }, error: null };
        }
        return { data: null, error: new Error("Invalid login credentials") };
      }
    }
  };
  const context = {
    window: {
      bariziSupabase: db,
      bariziTurnstile: { mount: async () => challenge },
      bariziNavigateWithinSystem() { navigations++; },
      setTimeout: () => 1
    },
    document: {
      querySelector: selector => selector === "#signInForm" && !rendered ? null : elements.get(selector),
      addEventListener() {}
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { removeItem() {} },
    setTimeout: () => 1,
    clearTimeout() {},
    console: { error() {}, warn() {} }
  };

  vm.runInNewContext(script[1], context);
  await new Promise(resolve => setImmediate(resolve));
  signInToggle.onclick();
  assert.equal(signInPassword.type, "text");
  assert.equal(signInToggle.attributes["aria-pressed"], "true");
  assert.equal(signInToggle.attributes["aria-label"], "Hide password");
  signInToggle.onclick();
  assert.equal(signInPassword.type, "password");
  assert.equal(signInToggle.attributes["aria-pressed"], "false");
  signUpToggle.onclick();
  assert.equal(signUpPassword.type, "text");
  await form.onsubmit({ preventDefault() {}, currentTarget: form });
  assert.match(challengeMessage.textContent, /security check hasn't completed/i);
  assert.equal(signInAttempts, 0);
  assert.equal(challengeResets, 0);

  token = "captcha-token";
  await form.onsubmit({ preventDefault() {}, currentTarget: form });
  assert.match(authMessage.textContent, /email or password is incorrect/i);
  assert.equal(signInAttempts, 1);
  assert.equal(challengeResets, 1);

  loginResponse = "missing-session";
  await form.onsubmit({ preventDefault() {}, currentTarget: form });
  assert.match(authMessage.textContent, /sign-in couldn't be completed/i);
  assert.equal(signInAttempts, 2);
  assert.equal(challengeResets, 2);
  assert.equal(navigations, 0);
});

test("admin dashboard remains available when the optional rider list fails", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const riderStart = source.indexOf("async function loadStaffRidersSafely(){");
  const riderEnd = source.indexOf("\nasync function transitionOrder", riderStart);
  const initializeStart = source.indexOf("async function initialize(){");
  const initializeEnd = source.indexOf("\nconst P=s=>", initializeStart);
  assert.ok(riderStart >= 0 && riderEnd > riderStart, "safe rider loader exists");
  assert.ok(initializeStart >= 0 && initializeEnd > initializeStart, "dashboard initializer exists");

  let renderCount = 0, errorScreenCount = 0, riderApiCalls = 0;
  const toastMessages = [];
  const profileQuery = {
    select() { return this; },
    eq() { return this; },
    maybeSingle: async () => ({
      data: { display_name: "Administrator", username: "admin" },
      error: null
    })
  };
  const context = {
    AUTH_USER: null,
    DB: {
      auth: { getUser: async () => ({
        data: { user: { id: "admin-id", email: "admin@example.test", app_metadata: { barizi_role: "admin" } } },
        error: null
      }) },
      from: () => profileQuery
    },
    PAGE: "admin",
    PAGE_TABS: { admin: "over" },
    S: { role: "customer", staffRiders: [] },
    staffRiderLoadErrorShown: false,
    console: { error() {} },
    loadRemoteState: async () => {},
    loadStaffRiders: async () => {
      riderApiCalls++;
      throw new Error("Rider-list API temporarily unavailable.");
    },
    render() { renderCount++; },
    restoreCustomerState() {},
    roleKey: () => "admin",
    setInterval: () => 1,
    showDataLoadError() { errorScreenCount++; },
    toast(message) { toastMessages.push(message); },
    document: {
      visibilityState: "visible",
      activeElement: null,
      addEventListener() {},
      querySelector() { return null; }
    },
    window: {
      bariziNavigateWithinSystem() {},
      addEventListener() {}
    },
    remoteRefreshTimer: null
  };
  const definitions = source.slice(riderStart, riderEnd) + "\n" +
    source.slice(initializeStart, initializeEnd);
  vm.createContext(context);
  vm.runInContext(definitions, context);

  await context.initialize();

  assert.equal(riderApiCalls, 1);
  assert.equal(renderCount, 1);
  assert.equal(errorScreenCount, 0);
  assert.equal(context.S.staffRiders.length, 0);
  assert.match(toastMessages[0], /dashboard is available/i);
});

test("internal navigation keeps the Barizi session", () => {
  const harness = createSessionGuardHarness(false);
  harness.window.bariziNavigateWithinSystem("chef.html", true);
  assert.equal(harness.timers[0].delay, 15000);
  harness.windowListeners.get("pagehide")();

  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), "saved-session");
  assert.deepEqual(harness.signOutScopes, []);
});

test("leaving Barizi clears the local session and requires login on return", () => {
  const harness = createSessionGuardHarness(false);
  harness.navigationListeners.get("navigate")({
    destination: { url: "https://outside.example/" }
  });
  harness.windowListeners.get("pagehide")();

  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), null);
  assert.equal(harness.sessionStorage.getItem("barizi-session-exit"), "1");
  assert.ok(harness.signOutScopes.every(scope => scope === "local"));
});

test("navigating to a same-origin page outside Barizi signs out", () => {
  const harness = createSessionGuardHarness(false);
  harness.navigationListeners.get("navigate")({
    destination: { url: "https://barizi.test/unrecognized.html" }
  });

  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), null);
  assert.equal(harness.sessionStorage.getItem("barizi-session-exit"), "1");
});

test("the legacy customer page is treated as an internal Barizi destination", () => {
  const harness = createSessionGuardHarness(false);
  const destination = new URL(
    "Barizi Bristo – Resort Delivery System.html",
    harness.window.location.href
  );
  harness.navigationListeners.get("navigate")({
    destination: { url: destination.href }
  });

  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), "saved-session");
  assert.deepEqual(harness.signOutScopes, []);
});

test("only external navigation in the current tab signs out", () => {
  const harness = createSessionGuardHarness(false);
  const click = harness.documentListeners.get("click");
  const externalLink = target => ({
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: {
      closest: () => ({
        href: "https://outside.example/",
        target,
        hasAttribute: () => false
      })
    }
  });

  click(externalLink("_blank"));
  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), "saved-session");

  click(externalLink(""));
  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), null);
});

test("staff invitation retry saves a changed password and recovers an already activated role", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "staff-accept.html"), "utf8");
  const script = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(script, "staff acceptance inline script exists");

  const pendingUser = {
    email: "staff@example.test",
    email_confirmed_at: "2026-01-01T00:00:00Z",
    app_metadata: { barizi_pending_role: "chef" }
  };
  const activeUser = {
    ...pendingUser,
    app_metadata: { barizi_role: "chef" }
  };
  const passwords = [];
  const destinations = [];
  let submitHandler, acceptRequests = 0, signInCount = 0, refreshCount = 0;
  const button = { disabled: false };
  const form = {
    hidden: true,
    querySelector: () => button,
    addEventListener(name, handler) {
      if (name === "submit") submitHandler = handler;
    }
  };
  const message = { textContent: "", className: "" };
  const password = { value: "" }, confirmation = { value: "" };
  const challenge = {
    ready: true,
    getToken: () => "captcha-token",
    reset() {},
    setError() {}
  };
  const elements = new Map([
    ["#acceptForm", form],
    ["#acceptMessage", message],
    ["#staffAcceptCaptchaMessage", {}],
    ["#staffAcceptCaptcha", {}],
    ["#staffPassword", password],
    ["#staffPasswordConfirm", confirmation]
  ]);
  const db = {
    auth: {
      getSession: async () => ({
        data: { session: { user: pendingUser } },
        error: null
      }),
      updateUser: async ({ password: value }) => {
        passwords.push(value);
        return { error: null };
      },
      signInWithPassword: async () => {
        signInCount++;
        const user = signInCount === 1 ? pendingUser : activeUser;
        return { data: { user, session: { user, access_token: "staff-token" } }, error: null };
      },
      refreshSession: async () => {
        refreshCount++;
        return { data: null, error: new Error("temporary refresh failure") };
      }
    }
  };
  const context = {
    window: {
      bariziSupabase: db,
      bariziTurnstile: { mount: async () => challenge },
      bariziNavigateWithinSystem: (...args) => destinations.push(args)
    },
    document: { querySelector: selector => elements.get(selector) },
    fetch: async () => {
      acceptRequests++;
      return { ok: true, json: async () => ({}) };
    },
    console: { error() {} }
  };

  vm.runInNewContext(script[1], context);
  await new Promise(resolve => setImmediate(resolve));

  password.value = confirmation.value = "FirstPassword!123";
  await submitHandler({ preventDefault() {} });
  assert.match(message.textContent, /couldn't finish accepting/i);
  assert.equal(acceptRequests, 1);

  password.value = confirmation.value = "ChangedPassword!456";
  await submitHandler({ preventDefault() {} });

  assert.deepEqual(passwords, ["FirstPassword!123", "ChangedPassword!456"]);
  assert.equal(acceptRequests, 1);
  assert.equal(refreshCount, 1);
  assert.deepEqual(destinations, [["chef.html", true]]);
});

test("initial administrator setup retry recovers after role assignment succeeds", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "staff-setup.html"), "utf8");
  const script = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(script, "administrator setup inline script exists");

  const buttonHandlers = new Map(), retryHandlers = new Map(), destinations = [];
  const button = {
    disabled: true,
    addEventListener(name, handler) { buttonHandlers.set(name, handler); }
  };
  const retryButton = {
    disabled: false,
    hidden: false,
    addEventListener(name, handler) { retryHandlers.set(name, handler); }
  };
  const message = { textContent: "" };
  const app = { classList: { add() {} } };
  const elements = new Map([
    ["#bootstrapAdmin", button],
    ["#retrySetup", retryButton],
    ["#setupMessage", message],
    ["#app", app]
  ]);
  let refreshCount = 0, setupRequests = 0;
  const session = role => ({
    access_token: "admin-token",
    user: { app_metadata: { barizi_role: role } }
  });
  const context = {
    window: {
      bariziSupabase: {
        auth: {
          getSession: async () => ({ data: { session: session("customer") }, error: null }),
          refreshSession: async () => {
            refreshCount++;
            if (refreshCount === 1) return { data: { session: session("customer") }, error: null };
            if (refreshCount === 2) return { data: null, error: new Error("temporary refresh failure") };
            return { data: { session: session("admin") }, error: null };
          }
        }
      },
      bariziNavigateWithinSystem: (...args) => destinations.push(args)
    },
    document: { querySelector: selector => elements.get(selector) },
    fetch: async () => {
      setupRequests++;
      return { ok: true, json: async () => ({ message: "Initial administrator role assigned." }) };
    },
    console: { error() {} }
  };

  vm.runInNewContext(script[1], context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.disabled, false);

  await buttonHandlers.get("click")();
  assert.match(message.textContent, /couldn't finish setup/i);
  assert.equal(setupRequests, 1);

  await buttonHandlers.get("click")();
  assert.equal(setupRequests, 1);
  assert.deepEqual(destinations, [["admin.html", true]]);
});

test("closing the page clears the local session", () => {
  const harness = createSessionGuardHarness(false);
  harness.windowListeners.get("pagehide")();

  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), null);
  assert.equal(harness.sessionStorage.getItem("barizi-session-exit"), "1");
});

test("returning after leaving starts without a saved session", () => {
  const harness = createSessionGuardHarness(true);

  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), null);
  assert.equal(harness.sessionStorage.getItem("barizi-session-exit"), null);
  assert.deepEqual(harness.signOutScopes, ["local"]);
});

test("returning to a restored page redirects to sign-in", () => {
  const harness = createSessionGuardHarness(false);
  harness.navigationListeners.get("navigate")({
    destination: { url: "https://outside.example/" }
  });
  harness.windowListeners.get("pageshow")({ persisted: true });

  assert.equal(harness.window.location.href, "https://barizi.test/login.html");
  assert.equal(harness.localStorage.getItem("sb-epomafzfxamjklingsjp-auth-token"), null);
});

test("incomplete STK configuration reports variable names without secret values", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "Sandbox",
    MPESA_TRANSACTION_TYPE: "InvalidTransactionType",
    MPESA_CALLBACK_URL: "https://barizi.example/api/mpesa-callback",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async () => {
    throw new Error("No outbound request should occur for incomplete STK configuration.");
  }, async () => {
    const response = await invoke(startMpesa, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: {
        action: "start",
        stage: "initial",
        orderId: "00000000-0000-4000-8000-000000000002"
      }
    });

    assert.equal(response.statusCode, 503);
    assert.equal(response.payload.code, "STK_CONFIGURATION_INCOMPLETE");
    assert.deepEqual(response.payload.configurationIssues, [
      "MPESA_ENVIRONMENT",
      "MPESA_TRANSACTION_TYPE"
    ]);
    assert.equal(JSON.stringify(response.payload).includes("test-"), false);
  });
});

test("invalid Supabase JWTs return an authentication-session error", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "production",
    MPESA_CALLBACK_URL: "https://barizi.example/api/mpesa-callback",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(403, {
        message: "invalid JWT: unable to parse or verify signature"
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(startMpesa, {
      method: "POST",
      headers: { authorization: "Bearer invalid-token" },
      body: {
        action: "start",
        stage: "initial",
        orderId: "00000000-0000-4000-8000-000000000002"
      }
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.payload.code, "AUTH_SESSION_EXPIRED");
  });
});

test("duplicate pending STK attempts return a conflict response", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "sandbox",
    MPESA_CALLBACK_URL: "https://barizi.example/api/mpesa-callback",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001",
        app_metadata: { barizi_role: "customer" }
      });
    }
    if (url.endsWith("/rpc/barizi_create_mpesa_attempt")) {
      return jsonResponse(400, {
        code: "23505",
        message: 'duplicate key violates unique constraint "barizi_one_pending_payment_per_order_stage"'
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(startMpesa, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: {
        action: "start",
        stage: "initial",
        orderId: "00000000-0000-4000-8000-000000000002"
      }
    });

    assert.equal(response.statusCode, 409);
    assert.match(response.payload.error, /already pending/i);
  });
});

test("staff accounts cannot start the customer's initial STK payment", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "sandbox",
    MPESA_CALLBACK_URL: "https://barizi.example/api/mpesa-callback",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001",
        app_metadata: { barizi_role: "chef" }
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(startMpesa, {
      method: "POST",
      headers: { authorization: "Bearer chef-token" },
      body: {
        action: "start",
        stage: "initial",
        orderId: "00000000-0000-4000-8000-000000000002"
      }
    });

    assert.equal(response.statusCode, 403);
    assert.match(response.payload.error, /Only the ordering customer/);
  });
});

test("STK start creates an attempt and retries attaching the accepted Daraja request", async () => {
  const stkUrls = [], stkPayloads = [], attachedRequests = [];
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "production",
    MPESA_CALLBACK_URL: "https://barizi.example/api/mpesa-callback",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async (url, options = {}) => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "00000000-0000-4000-8000-000000000001"
      });
    }
    if (url.endsWith("/rpc/barizi_create_mpesa_attempt")) {
      return jsonResponse(200, [{
        payment_id: "00000000-0000-4000-8000-000000000003",
        payment_amount: 960,
        payment_phone: "254712345678",
        account_reference: "BB1001"
      }]);
    }
    if (url.includes("/oauth/v1/generate")) return jsonResponse(200, { access_token: "daraja-token" });
    if (url.endsWith("/mpesa/stkpush/v1/processrequest")) {
      stkUrls.push(url);
      stkPayloads.push(JSON.parse(options.body));
      return jsonResponse(200, {
        ResponseCode: "0",
        CheckoutRequestID: "ws_CO_123",
        MerchantRequestID: "merchant-123"
      });
    }
    if (url.endsWith("/rpc/barizi_attach_mpesa_request")) {
      attachedRequests.push(JSON.parse(options.body));
      if (attachedRequests.length === 1) return jsonResponse(503, { message: "Temporary database outage." });
      return jsonResponse(200, null);
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(startMpesa, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: {
        action: "start",
        stage: "initial",
        orderId: "00000000-0000-4000-8000-000000000002"
      }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(stkUrls[0], "https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest");
    assert.equal(stkPayloads.length, 1);
    assert.equal(stkPayloads[0].Amount, 960);
    assert.equal(stkPayloads[0].PhoneNumber, "254712345678");
    assert.equal(new URL(stkPayloads[0].CallBackURL).searchParams.get("token"), "test-callback-token");
    assert.deepEqual(attachedRequests, [{
      p_payment_id: "00000000-0000-4000-8000-000000000003",
      p_checkout_request_id: "ws_CO_123",
      p_merchant_request_id: "merchant-123"
    }, {
      p_payment_id: "00000000-0000-4000-8000-000000000003",
      p_checkout_request_id: "ws_CO_123",
      p_merchant_request_id: "merchant-123"
    }]);
  });
});

test("Daraja OAuth HTTP errors retain diagnostics without becoming auth-session errors", async () => {
  const errors = [];
  const originalConsoleError = console.error;
  console.error = (...args) => errors.push(args);
  try {
    await withEnvironment({
      SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
      SUPABASE_URL: "https://supabase.example",
      MPESA_ENVIRONMENT: "sandbox",
      MPESA_CALLBACK_URL: "https://barizi.example/api/mpesa-callback",
      MPESA_CALLBACK_TOKEN: "test-callback-token",
      MPESA_SHORTCODE: "174379",
      MPESA_PASSKEY: "test-passkey",
      MPESA_CONSUMER_KEY: "test-consumer-key",
      MPESA_CONSUMER_SECRET: "test-consumer-secret"
    }, async url => {
      if (url.endsWith("/auth/v1/user")) {
        return jsonResponse(200, {
          id: "00000000-0000-4000-8000-000000000001"
        });
      }
      if (url.endsWith("/rpc/barizi_create_mpesa_attempt")) {
        return jsonResponse(200, [{
          payment_id: "00000000-0000-4000-8000-000000000003",
          payment_amount: 960,
          payment_phone: "254712345678",
          account_reference: "BB1001"
        }]);
      }
      if (url.includes("/oauth/v1/generate")) {
        return {
          ok: false,
          status: 401,
          headers: { get: () => "text/html; charset=utf-8" },
          text: async () => "<html>Authentication rejected.</html>"
        };
      }
      if (url.endsWith("/rpc/barizi_fail_mpesa_attempt")) {
        return jsonResponse(200, null);
      }
      throw new Error(`Unexpected request: ${url}`);
    }, async () => {
      const response = await invoke(startMpesa, {
        method: "POST",
        headers: { authorization: "Bearer customer-token" },
        body: {
          action: "start",
          stage: "initial",
          orderId: "00000000-0000-4000-8000-000000000002"
        }
      });

      assert.equal(response.statusCode, 502);
      assert.equal(response.payload.code, "STK_START_FAILED");
    });
  } finally {
    console.error = originalConsoleError;
  }

  const log = errors.find(args => args[0] === "Could not start Barizi M-Pesa STK payment.");
  assert.ok(log);
  assert.equal(log[1].step, "daraja_oauth");
  assert.equal(log[1].status, 401);
  assert.equal(log[1].code, "INVALID_JSON_RESPONSE");
  assert.equal(log[1].responseContentType, "text/html; charset=utf-8");
});

test("successful Daraja callbacks are queried and reconciled with Supabase", async () => {
  let recordedPayment;
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "sandbox",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async (url, options = {}) => {
    if (url.includes("/oauth/v1/generate")) return jsonResponse(200, { access_token: "daraja-token" });
    if (url.endsWith("/mpesa/stkpushquery/v1/query")) {
      return jsonResponse(200, {
        CheckoutRequestID: "ws_CO_123",
        ResponseCode: "0",
        ResultCode: "0"
      });
    }
    if (url.endsWith("/rpc/barizi_finish_mpesa_payment")) {
      recordedPayment = JSON.parse(options.body);
      return jsonResponse(200, { status: "succeeded", duplicate: false });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(mpesaCallback, {
      method: "POST",
      query: { token: "test-callback-token" },
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: "ws_CO_123",
            ResultCode: 0,
            ResultDesc: "The service request is processed successfully.",
            CallbackMetadata: {
              Item: [
                { Name: "Amount", Value: 960 },
                { Name: "MpesaReceiptNumber", Value: "QAB1234567" },
                { Name: "PhoneNumber", Value: 254712345678 }
              ]
            }
          }
        }
      }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.ResultCode, 0);
    assert.deepEqual(recordedPayment, {
      p_checkout_request_id: "ws_CO_123",
      p_result_code: "0",
      p_result_description: "The service request is processed successfully.",
      p_amount: 960,
      p_phone: "254712345678",
      p_receipt_number: "QAB1234567"
    });
  });
});

test("payment callback failures include a diagnostic category", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "sandbox",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async url => {
    if (url.includes("/oauth/v1/generate")) return jsonResponse(200, { access_token: "daraja-token" });
    if (url.endsWith("/mpesa/stkpushquery/v1/query")) {
      return jsonResponse(503, { errorMessage: "Safaricom status query unavailable." });
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(mpesaCallback, {
      method: "POST",
      query: { token: "test-callback-token" },
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: "ws_CO_failed_reconcile",
            ResultCode: 0,
            ResultDesc: "Payment completed.",
            CallbackMetadata: {
              Item: [
                { Name: "Amount", Value: 960 },
                { Name: "MpesaReceiptNumber", Value: "QAB1234567" },
                { Name: "PhoneNumber", Value: 254712345678 }
              ]
            }
          }
        }
      }
    });

    assert.equal(response.statusCode, 503);
    assert.equal(response.payload.code, "PAYMENT_CONFIRMATION_FAILED");
  });
});

test("failed M-Pesa callbacks remove the provisional unpaid order", async () => {
  const orderId = "00000000-0000-4000-8000-000000000009";
  const requests = [];
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "sandbox",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async url => {
    requests.push(url);
    if (url.endsWith("/rest/v1/rpc/barizi_finish_mpesa_payment")) {
      return jsonResponse(200, { duplicate: false, status: "failed" });
    }
    if (url.includes("/rest/v1/barizi_mpesa_payments?checkout_request_id=eq.")) {
      return jsonResponse(200, [{ order_id: orderId, stage: "initial" }]);
    }
    if (url.includes("/rest/v1/barizi_order_events?")) {
      return jsonResponse(200, []);
    }
    if (url.includes("/rest/v1/barizi_mpesa_payments?order_id=eq.")) {
      return jsonResponse(200, []);
    }
    if (url.includes("/rest/v1/orders?id=eq.")) {
      return jsonResponse(200, [{ id: orderId }]);
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(mpesaCallback, {
      method: "POST",
      query: { token: "test-callback-token" },
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: "ws_CO_failed_callback",
            ResultCode: 1032,
            ResultDesc: "Request cancelled by user."
          }
        }
      }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(requests.filter(url => url.includes("/rest/v1/barizi_order_events?")).length, 1);
    assert.equal(requests.filter(url => url.includes("/rest/v1/barizi_mpesa_payments?order_id=eq.")).length, 1);
  });
});

test("an invalid Daraja callback URL fails as a configuration error", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_URL: "https://supabase.example",
    MPESA_ENVIRONMENT: "sandbox",
    MPESA_CALLBACK_URL: "https://%",
    MPESA_CALLBACK_TOKEN: "test-callback-token",
    MPESA_SHORTCODE: "174379",
    MPESA_PASSKEY: "test-passkey",
    MPESA_CONSUMER_KEY: "test-consumer-key",
    MPESA_CONSUMER_SECRET: "test-consumer-secret"
  }, async () => {
    throw new Error("No outbound request should occur for an invalid callback URL.");
  }, async () => {
    const response = await invoke(startMpesa, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: {
        action: "start",
        stage: "initial",
        orderId: "00000000-0000-4000-8000-000000000002"
      }
    });

    assert.equal(response.statusCode, 503);
    assert.match(response.payload.error, /valid HTTPS URL/i);
  });
});
