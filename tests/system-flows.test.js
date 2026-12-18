const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const verifyPhone = require("../api/phone-verification");
const startMpesa = require("../api/mpesa");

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
