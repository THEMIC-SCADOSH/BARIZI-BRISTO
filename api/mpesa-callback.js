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

function callbackToken(request) {
  if (request.query && typeof request.query.token === "string") return request.query.token;
  try {
    return new URL(request.url, "https://barizi-bristo.vercel.app").searchParams.get("token") || "";
  } catch {
    return "";
  }
}

function normalizeKenyanPhone(value) {
  let phone = String(value || "").replace(/\D/g, "");
  if (phone.startsWith("0")) phone = `254${phone.slice(1)}`;
  return /^254[17]\d{8}$/.test(phone) ? phone : "";
}

function callbackItem(items, name) {
  const item = Array.isArray(items) && items.find(entry => entry.Name === name);
  return item ? item.Value : null;
}

async function requestJson(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error("Safaricom returned an unreadable response.");
  }
  if (!response.ok) {
    throw new Error(data.errorMessage || data.error || data.ResponseDescription || "Safaricom rejected the request.");
  }
  return data;
}

async function supabaseRequest(url, serviceRoleKey, options) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: serviceRoleKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!response.ok) {
    const error = new Error(data.message || data.msg || data.hint || "Supabase request failed.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function mpesaTimestamp() {
  const values = {};
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date()).forEach(part => {
    if (part.type !== "literal") values[part.type] = part.value;
  });
  return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`;
}

async function mpesaAccessToken(baseUrl, consumerKey, consumerSecret) {
  const response = await requestJson(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: {
      Authorization: `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64")}`,
      Accept: "application/json"
    }
  });
  if (!response.access_token) throw new Error("Safaricom did not return an access token.");
  return response.access_token;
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
  if (process.env.AFRICASTALKING_SENDER_ID) form.set("from", process.env.AFRICASTALKING_SENDER_ID);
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
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Africa's Talking returned an unreadable response.");
  }
  const recipient = data.SMSMessageData &&
    Array.isArray(data.SMSMessageData.Recipients) &&
    data.SMSMessageData.Recipients[0];
  if (!response.ok || !recipient ||
      !["100", "101"].includes(String(recipient.statusCode))) {
    throw new Error("Africa's Talking did not accept the payment SMS.");
  }
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return respond(response, 405, { error: "Method not allowed." });
  }

  const expectedToken = process.env.MPESA_CALLBACK_TOKEN || "";
  const suppliedToken = callbackToken(request);
  if (!expectedToken || !suppliedToken ||
      Buffer.byteLength(expectedToken) !== Buffer.byteLength(suppliedToken) ||
      !require("node:crypto").timingSafeEqual(Buffer.from(expectedToken), Buffer.from(suppliedToken))) {
    return respond(response, 403, { error: "Callback authorization failed." });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  const environment = process.env.MPESA_ENVIRONMENT;
  const shortcode = process.env.MPESA_SHORTCODE;
  const passkey = process.env.MPESA_PASSKEY;
  const consumerKey = process.env.MPESA_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
  if (!serviceRoleKey || !["sandbox", "production"].includes(environment) ||
      !shortcode || !passkey || !consumerKey || !consumerSecret) {
    return respond(response, 503, { error: "The M-Pesa callback is not configured." });
  }

  const payload = parseBody(request);
  const callback = payload && payload.Body && payload.Body.stkCallback;
  const checkoutRequestId = callback && callback.CheckoutRequestID;
  if (!checkoutRequestId || callback.ResultCode === undefined) {
    return respond(response, 400, { error: "Invalid Safaricom callback payload." });
  }

  const resultCode = String(callback.ResultCode);
  let amount = null, phone = null, receiptNumber = null;
  try {
    if (resultCode === "0") {
      const metadata = callback.CallbackMetadata && callback.CallbackMetadata.Item;
      amount = Number(callbackItem(metadata, "Amount"));
      phone = normalizeKenyanPhone(callbackItem(metadata, "PhoneNumber"));
      receiptNumber = callbackItem(metadata, "MpesaReceiptNumber");
      if (!Number.isFinite(amount) || !phone || !receiptNumber) {
        return respond(response, 400, { error: "Successful callback is missing payment details." });
      }

      const host = environment === "sandbox"
        ? "https://sandbox.safaricom.co.ke"
        : "https://api.safaricom.co.ke";
      const token = await mpesaAccessToken(host, consumerKey, consumerSecret);
      const timestamp = mpesaTimestamp();
      const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
      const verified = await requestJson(`${host}/mpesa/stkpushquery/v1/query`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          BusinessShortCode: shortcode,
          Password: password,
          Timestamp: timestamp,
          CheckoutRequestID: checkoutRequestId
        })
      });
      if (String(verified.CheckoutRequestID) !== String(checkoutRequestId) ||
          String(verified.ResponseCode) !== "0" ||
          String(verified.ResultCode) !== "0") {
        throw new Error("The STK status query did not confirm this payment.");
      }
    }

    const result = await supabaseRequest(`${supabaseUrl}/rest/v1/rpc/barizi_finish_mpesa_payment`,
      serviceRoleKey, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({
          p_checkout_request_id: checkoutRequestId,
          p_result_code: resultCode,
          p_result_description: String(callback.ResultDesc || "M-Pesa callback received."),
          p_amount: amount,
          p_phone: phone,
          p_receipt_number: receiptNumber
        })
      });

    if (result.status === "succeeded" && !result.duplicate) {
      const balance = Number(result.stage === "initial" ? result.order_total : 0);
      const message = result.stage === "initial"
        ? `Barizi: KES ${Math.round(Number(result.amount))} received for order ${result.order_number} (M-Pesa ${result.receipt_number}). The kitchen has been notified.`
        : `Barizi: M-Pesa balance received for order ${result.order_number}. Receipt ${result.receipt_number}.`;
      try {
        await sendSms(result.phone, message);
      } catch (error) {
        console.error("Payment was confirmed but its SMS could not be sent.", error.message);
      }
      return respond(response, 200, { ResultCode: 0, ResultDesc: "Payment recorded." });
    }
    return respond(response, 200, { ResultCode: 0, ResultDesc: "Callback processed." });
  } catch (error) {
    console.error("Safaricom callback could not be reconciled.", error);
    return respond(response, 503, { error: "Callback could not be reconciled; Safaricom may retry." });
  }
};
