const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const provisionStaff = require("../api/staff-provision");
const transitionOrder = require("../api/order-transition");
const reconcileMpesa = require("../api/mpesa-reconcile");
const expireMpesa = require("../api/mpesa-expire");

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
    json: async () => payload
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

test("staff-provision list-users requires admin role and returns mapped accounts", async () => {
  await withEnvironment({ SUPABASE_SERVICE_ROLE_KEY: "srv-key" }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "u-cust", app_metadata: { barizi_role: "customer" } });
    }
    throw new Error(`Unexpected: ${url}`);
  }, async () => {
    const res = await invoke(provisionStaff, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { action: "list-users" }
    });
    assert.equal(res.statusCode, 403);
    assert.equal(res.payload.code, "ADMIN_REQUIRED");
  });

  await withEnvironment({ SUPABASE_SERVICE_ROLE_KEY: "srv-key" }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "u-admin", email: "admin@b.test", app_metadata: { barizi_role: "admin" } });
    }
    if (url.includes("/auth/v1/admin/users?page=1")) {
      return jsonResponse(200, {
        users: [
          { id: "u-cust", email: "c@b.test", user_metadata: { display_name: "Alice" }, app_metadata: { barizi_pending_role: "rider" }, email_confirmed_at: "2026-01-01T00:00:00Z" },
          { id: "u-admin", email: "admin@b.test", user_metadata: { display_name: "Boss" }, app_metadata: { barizi_role: "admin" }, email_confirmed_at: "2026-01-01T00:00:00Z" }
        ]
      });
    }
    throw new Error(`Unexpected: ${url}`);
  }, async () => {
    const res = await invoke(provisionStaff, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { action: "list-users" }
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.users[0].role, "admin");
    assert.equal(res.payload.users[1].pendingRole, "rider");
    assert.equal(res.payload.users[1].role, "customer");
  });
});

test("staff-provision assign-role promotes existing customer and clears pending invite", async () => {
  const targetId = "00000000-0000-4000-8000-000000000099";
  let savedMetadata = null;
  let auditLogged = false;

  await withEnvironment({ SUPABASE_SERVICE_ROLE_KEY: "srv-key" }, async (url, opts = {}) => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "u-admin", email: "admin@b.test", app_metadata: { barizi_role: "admin" } });
    }
    if (url.endsWith(`/auth/v1/admin/users/${targetId}`) && opts.method === "GET") {
      return jsonResponse(200, {
        id: targetId,
        email: "chef@b.test",
        app_metadata: { barizi_role: "customer", barizi_pending_role: "chef", barizi_invited_at: "2026-12-01" }
      });
    }
    if (url.endsWith(`/auth/v1/admin/users/${targetId}`) && opts.method === "PUT") {
      savedMetadata = JSON.parse(opts.body).app_metadata;
      return jsonResponse(200, { id: targetId, app_metadata: savedMetadata });
    }
    if (url.endsWith("/rest/v1/barizi_audit_log")) {
      auditLogged = true;
      return jsonResponse(201, {});
    }
    throw new Error(`Unexpected: ${opts.method} ${url}`);
  }, async () => {
    const res = await invoke(provisionStaff, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { action: "assign-role", userId: targetId, role: "chef" }
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.role, "chef");
    assert.match(res.payload.message, /dashboard will update automatically/i);
    assert.doesNotMatch(res.payload.message, /sign out/i);
    assert.equal(savedMetadata.barizi_role, "chef");
    assert.equal(savedMetadata.barizi_pending_role, undefined);
    assert.equal(savedMetadata.barizi_invited_at, undefined);
    assert.equal(auditLogged, true);
  });
});

test("staff-provision assign-role blocks demoting the last admin", async () => {
  const adminId = "00000000-0000-4000-8000-000000000001";
  await withEnvironment({ SUPABASE_SERVICE_ROLE_KEY: "srv-key" }, async (url, opts = {}) => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: adminId, email: "admin@b.test", app_metadata: { barizi_role: "admin" } });
    }
    if (url.endsWith(`/auth/v1/admin/users/${adminId}`) && opts.method === "GET") {
      return jsonResponse(200, { id: adminId, email: "admin@b.test", app_metadata: { barizi_role: "admin" } });
    }
    if (url.includes("/auth/v1/admin/users?page=1")) {
      return jsonResponse(200, { users: [{ id: adminId, email: "admin@b.test", app_metadata: { barizi_role: "admin" } }] });
    }
    throw new Error(`Unexpected: ${opts.method} ${url}`);
  }, async () => {
    const res = await invoke(provisionStaff, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { action: "assign-role", userId: adminId, role: "customer" }
    });
    assert.equal(res.statusCode, 409);
    assert.equal(res.payload.code, "LAST_ADMIN_PROTECTED");
  });
});

test("staff-provision blocks destructive reset-auth-users unless explicitly enabled", async () => {
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "srv-key",
    BARIZI_INITIAL_ADMIN_EMAIL: "owner@b.test",
    BARIZI_ALLOW_DESTRUCTIVE_RESET: "false"
  }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "u1", email: "owner@b.test", email_confirmed_at: "2026-01-01", app_metadata: { barizi_role: "admin" } });
    }
    throw new Error(`Unexpected: ${url}`);
  }, async () => {
    const res = await invoke(provisionStaff, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { action: "reset-auth-users", confirmation: "DELETE OTHER AUTH USERS" }
    });
    assert.equal(res.statusCode, 403);
    assert.equal(res.payload.code, "RESET_DISABLED");
  });
});

test("order-transition forwards reassign_rider and cancel reason to RPC", async () => {
  const orderId = "00000000-0000-4000-8000-000000000010";
  const riderId = "00000000-0000-4000-8000-000000000020";
  let capturedBody = null;

  await withEnvironment({ SUPABASE_SERVICE_ROLE_KEY: "srv-key" }, async (url, opts = {}) => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "u-gate", app_metadata: { barizi_role: "gate" } });
    }
    if (url.endsWith("/rest/v1/rpc/barizi_transition_order")) {
      capturedBody = JSON.parse(opts.body);
      return jsonResponse(200, { id: orderId, status: "enroute", rider_name: "Sam" });
    }
    throw new Error(`Unexpected: ${url}`);
  }, async () => {
    const res = await invoke(transitionOrder, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { action: "reassign_rider", orderId, riderId, reason: "Shift handover" }
    });
    assert.equal(res.statusCode, 200);
    assert.equal(capturedBody.p_action, "reassign_rider");
    assert.equal(capturedBody.p_rider_id, riderId);
    assert.equal(capturedBody.p_reason, "Shift handover");
  });
});

test("mpesa-reconcile clears stale initiating attempts and rejects non-staff", async () => {
  const paymentId = "00000000-0000-4000-8000-000000000055";
  let failedCalled = false;

  await withEnvironment({ SUPABASE_SERVICE_ROLE_KEY: "srv-key" }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "u-cust", app_metadata: { barizi_role: "customer" } });
    }
    throw new Error(`Unexpected: ${url}`);
  }, async () => {
    const res = await invoke(reconcileMpesa, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { paymentId }
    });

    assert.equal(res.statusCode, 403);
  });

  await withEnvironment({ SUPABASE_SERVICE_ROLE_KEY: "srv-key" }, async url => {
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: "u-admin", app_metadata: { barizi_role: "admin" } });
    }
    if (url.includes("/rest/v1/barizi_mpesa_payments?")) {
      return jsonResponse(200, [{
        id: paymentId,
        status: "initiating",
        checkout_request_id: null,
        created_at: new Date(Date.now() - 5 * 60000).toISOString()
      }]);
    }
    if (url.endsWith("/rest/v1/rpc/barizi_fail_mpesa_attempt")) {
      failedCalled = true;
      return jsonResponse(200, {});
    }
    throw new Error(`Unexpected: ${url}`);
  }, async () => {
    const res = await invoke(reconcileMpesa, {
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { paymentId }
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.status, "failed");
    assert.equal(failedCalled, true);
  });
});

test("five-minute unpaid-order cleanup removes provisional order data", async () => {
  const orderId = "00000000-0000-4000-8000-000000000009";
  const requests = [];
  await withEnvironment({
    CRON_SECRET: "cron-secret",
    SUPABASE_SERVICE_ROLE_KEY: "service-key",
    SUPABASE_URL: "https://supabase.example"
  }, async url => {
    requests.push(url);
    if (url.includes("/rest/v1/orders?status=eq.awaiting_payment")) {
      return jsonResponse(200, [{ id: orderId }]);
    }
    if (url.includes("/rest/v1/barizi_order_events?")) {
      return jsonResponse(200, []);
    }
    if (url.includes("/rest/v1/barizi_mpesa_payments?")) {
      return jsonResponse(200, []);
    }
    if (url.includes("/rest/v1/orders?id=eq.")) {
      return jsonResponse(200, [{ id: orderId }]);
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(expireMpesa, {
      method: "GET",
      headers: { authorization: "Bearer cron-secret" }
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.payload, { expired: 1 });
    assert.equal(requests.filter(url => url.includes("/rest/v1/barizi_order_events?")).length, 1);
    assert.equal(requests.filter(url => url.includes("/rest/v1/barizi_mpesa_payments?")).length, 1);
  });
});

test("customer cleanup expires only the customer's old unpaid orders", async () => {
  const customerId = "00000000-0000-4000-8000-000000000011";
  const orderId = "00000000-0000-4000-8000-000000000012";
  const requests = [];
  await withEnvironment({
    SUPABASE_SERVICE_ROLE_KEY: "service-key",
    SUPABASE_URL: "https://supabase.example"
  }, async url => {
    requests.push(url);
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, { id: customerId });
    }
    if (url.includes("/rest/v1/orders?customer_id=eq.")) {
      return jsonResponse(200, [{ id: orderId }]);
    }
    if (url.includes("/rest/v1/barizi_order_events?")) {
      return jsonResponse(200, []);
    }
    if (url.includes("/rest/v1/barizi_mpesa_payments?")) {
      return jsonResponse(200, []);
    }
    if (url.includes("/rest/v1/orders?id=eq.")) {
      return jsonResponse(200, [{ id: orderId }]);
    }
    throw new Error(`Unexpected request: ${url}`);
  }, async () => {
    const response = await invoke(expireMpesa, {
      method: "POST",
      headers: { authorization: "Bearer customer-token" },
      body: { action: "expire-own" }
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.payload, { expired: 1 });
    assert.ok(requests.some(url => url.includes(`customer_id=eq.${customerId}`)));
  });
});

test("frontend helpers sanitize CSV formulas and compute safe offer discounts", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  const start = source.indexOf("function csvCell(");
  const end = source.indexOf("\nfunction openReasonDialog(", start);
  assert.ok(start >= 0 && end > start);

  const context = { KES: n => `KES ${Math.round(n)}` };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);

  assert.equal(context.csvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
  assert.equal(context.calcOfferDiscount(1000, { discount_type: "percentage", discount_value: 20, min_order_amount: 500 }), 200);
  assert.equal(context.calcOfferDiscount(400, { discount_type: "percentage", discount_value: 20, min_order_amount: 500 }), 0);
  assert.equal(context.calcOfferDiscount(500, { discount_type: "fixed_kes", discount_value: 1000, min_order_amount: 0 }), 499);
});

test("localStorage-restored chat messages never carry safeHtml privilege", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  assert.match(source, /safeHtml:false/);
  assert.match(source, /m\.b&&m\.safeHtml\?m\.t:esc\(m\.t\)/);
});
