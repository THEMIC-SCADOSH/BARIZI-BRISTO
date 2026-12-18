const crypto = require("node:crypto");

const DEFAULT_SUPABASE_URL = "https://epomafzfxamjklingsjp.supabase.co";

function respond(response, status, payload) {
  return response.status(status).json(payload);
}

function parseBody(request) {
  if (request.body && typeof request.body === "object") return request.body;
  if (typeof request.body === "string") {
    try {
      return JSON.parse(request.body);
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeKenyanPhone(value) {
  let phone = String(value || "").replace(/\D/g, "");
  if (phone.startsWith("0")) phone = `254${phone.slice(1)}`;
  if (!/^254[17]\d{8}$/.test(phone)) return "";
  return phone;
}

async function supabaseRequest(url, apiKey, options) {
  const result = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: apiKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await result.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!result.ok) {
    const error = new Error(data.message || data.msg || data.hint || "Supabase request failed.");
    error.status = result.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

async function sendSms(phone, message) {
  const apiKey = process.env.AFRICASTALKING_API_KEY;
  const username = process.env.AFRICASTALKING_USERNAME;
  const environment = process.env.AFRICASTALKING_ENVIRONMENT;
  if (!apiKey || !username || !["sandbox", "production"].includes(environment)) {
    throw new Error("Africa's Talking server configuration is incomplete.");
  }
  const host = environment === "sandbox"
    ? "https://api.sandbox.africastalking.com"
    : "https://api.africastalking.com";
  const form = new URLSearchParams({ username, to: `+${phone}`, message });
  if (process.env.AFRICASTALKING_SENDER_ID) {
    form.set("from", process.env.AFRICASTALKING_SENDER_ID);
  }
  const response = await fetch(`${host}/version1/messaging`, {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: {
      apiKey,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: form.toString()
  });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error("Africa's Talking returned an unreadable response.");
  }
  const recipient = result.SMSMessageData &&
    Array.isArray(result.SMSMessageData.Recipients) &&
    result.SMSMessageData.Recipients[0];
  if (!response.ok || !recipient ||
      !["100", "101"].includes(String(recipient.statusCode))) {
    throw new Error("Africa's Talking did not accept the SMS.");
  }
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return respond(response, 405, { error: "Method not allowed." });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const hmacSecret = process.env.BARIZI_OTP_HMAC_SECRET;
  const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  if (!serviceRoleKey || !hmacSecret) {
    return respond(response, 503, { error: "Phone verification is not configured on this deployment." });
  }

  const authorization = request.headers && request.headers.authorization;
  const tokenMatch = authorization && authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return respond(response, 401, { error: "Sign in before verifying a phone number." });

  const body = parseBody(request);
  if (!body || !["send-code", "verify-code"].includes(body.action)) {
    return respond(response, 400, { error: "Choose a valid phone-verification action." });
  }
  const phone = normalizeKenyanPhone(body.phone);
  if (!phone) return respond(response, 400, { error: "Enter a valid Kenyan mobile number." });

  try {
    const user = await supabaseRequest(`${supabaseUrl}/auth/v1/user`, serviceRoleKey, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenMatch[1]}` }
    });
    if (!user.app_metadata || user.app_metadata.barizi_role !== "customer") {
      return respond(response, 403, { error: "Only customer accounts can verify checkout phone numbers." });
    }
    const rpc = async (name, parameters) => supabaseRequest(
      `${supabaseUrl}/rest/v1/rpc/${name}`,
      serviceRoleKey,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify(parameters)
      }
    );

    if (body.action === "send-code") {
      const code = String(crypto.randomInt(100000, 1000000));
      const codeHash = crypto.createHmac("sha256", hmacSecret)
        .update(`${user.id}:${phone}:${code}`)
        .digest("hex");
      try {
        await rpc("barizi_request_phone_otp", {
          p_user_id: user.id,
          p_phone: phone,
          p_code_hash: codeHash
        });
      } catch (error) {
        if (error.code === "P0001" &&
            /^(Wait one minute|The code request limit)/.test(error.message)) {
          return respond(response, 429, { error: error.message });
        }
        throw error;
      }
      try {
        await sendSms(phone, `Barizi verification code: ${code}. It expires in 5 minutes. Do not share this code.`);
      } catch (error) {
        console.error("Barizi phone verification SMS was not accepted.", error.message);
        return respond(response, 502, { error: "The SMS could not be sent. Wait one minute and try again." });
      }
      return respond(response, 200, { message: "Verification code sent." });
    }

    if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      return respond(response, 400, { error: "Enter the 6-digit code sent to your phone." });
    }
    const codeHash = crypto.createHmac("sha256", hmacSecret)
      .update(`${user.id}:${phone}:${body.code}`)
      .digest("hex");
    const trustedDeviceToken = crypto.randomBytes(32).toString("hex");
    const trustedDeviceTokenHash = crypto.createHash("sha256")
      .update(trustedDeviceToken)
      .digest("hex");
    const verified = await rpc("barizi_verify_phone_otp_and_trust_device", {
      p_user_id: user.id,
      p_phone: phone,
      p_code_hash: codeHash,
      p_device_token_hash: trustedDeviceTokenHash
    });
    if (verified !== true) {
      return respond(response, 400, { error: "The code is incorrect, expired, or already used. Request a new code." });
    }
    return respond(response, 200, {
      message: "Phone number verified on this browser.",
      phone,
      trustedDeviceToken
    });
  } catch (error) {
    console.error("Barizi phone verification failed.", error);
    const status = error.status === 401 ? 401 : 500;
    return respond(response, status, {
      error: status === 401
        ? "Your sign-in may have expired. Sign in again."
        : "We couldn't complete phone verification. Check your connection and try again. If it continues, contact the restaurant administrator."
    });
  }
};
