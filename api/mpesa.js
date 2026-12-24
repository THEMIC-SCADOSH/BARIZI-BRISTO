const DEFAULT_SUPABASE_URL = "https://epomafzfxamjklingsjp.supabase.co";
const { deleteUnpaidInitialOrder } = require("./_lib/helpers");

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

async function requestJson(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  const responseContentType = response.headers && response.headers.get("content-type");
  if (!text) {
    const error = new Error("Safaricom returned an empty response.");
    error.status = response.status;
    error.code = "EMPTY_RESPONSE";
    error.responseContentType = responseContentType || null;
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const error = new Error("Safaricom returned an unreadable response.");
    error.status = response.status;
    error.code = "INVALID_JSON_RESPONSE";
    error.responseContentType = responseContentType || null;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(data.errorMessage || data.error || data.ResponseDescription || "Safaricom rejected the request.");
    error.status = response.status;
    error.code = data.errorCode || data.code || "";
    throw error;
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
    error.code = data.code;
    throw error;
  }
  return data;
}

function normalizeKenyanPhone(value) {
  let phone = String(value || "").replace(/\D/g, "");
  if (phone.length < 10 || phone.length > 13) return "";
  if (phone.startsWith("0")) phone = `254${phone.slice(1)}`;
  return /^254[17]\d{8}$/.test(phone) ? phone : "";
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

async function accessToken(baseUrl, consumerKey, consumerSecret) {
  const response = await requestJson(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: {
      Authorization: `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64")}`,
      Accept: "application/json"
    }
  });
  if (!response.access_token) throw new Error("Safaricom did not return an access token.");
  return response.access_token;
}

async function attachMpesaRequest(supabaseUrl, serviceRoleKey, paymentId, stkResponse) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await supabaseRequest(`${supabaseUrl}/rest/v1/rpc/barizi_attach_mpesa_request`, serviceRoleKey, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({
          p_payment_id: paymentId,
          p_checkout_request_id: stkResponse.CheckoutRequestID,
          p_merchant_request_id: stkResponse.MerchantRequestID
        })
      });
      return;
    } catch (error) {
      lastError = error;
      if (attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 100 * (2 ** attempt)));
      }
    }
  }
  throw lastError;
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return respond(response, 405, { error: "Method not allowed." });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  if (!serviceRoleKey) {
    return respond(response, 503, {
      code: "STK_NOT_CONFIGURED",
      error: "STK payments are not configured on this deployment.",
      configurationIssues: ["SUPABASE_SERVICE_ROLE_KEY"]
    });
  }

  const authorization = request.headers && request.headers.authorization;
  const tokenMatch = authorization && authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) {
    return respond(response, 401, {
      code: "AUTH_REQUIRED",
      error: "Sign in before starting an STK payment."
    });
  }

  const body = parseBody(request);
  if (!body || body.action !== "start" || !["initial", "balance"].includes(body.stage) ||
      typeof body.orderId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.orderId)) {
    return respond(response, 400, {
      code: "INVALID_PAYMENT_REQUEST",
      error: "A valid order and payment stage are required."
    });
  }

  const environment = process.env.MPESA_ENVIRONMENT;
  const transactionType = process.env.MPESA_TRANSACTION_TYPE || "CustomerPayBillOnline";
  const callbackUrl = process.env.MPESA_CALLBACK_URL;
  const callbackToken = process.env.MPESA_CALLBACK_TOKEN;
  const shortcode = process.env.MPESA_SHORTCODE;
  const passkey = process.env.MPESA_PASSKEY;
  const consumerKey = process.env.MPESA_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
  const configurationIssues = [];
  if (!["sandbox", "production"].includes(environment)) {
    configurationIssues.push("MPESA_ENVIRONMENT");
  }
  if (!["CustomerPayBillOnline", "CustomerBuyGoodsOnline"].includes(transactionType)) {
    configurationIssues.push("MPESA_TRANSACTION_TYPE");
  }
  for (const [name, value] of [
    ["MPESA_CALLBACK_URL", callbackUrl],
    ["MPESA_CALLBACK_TOKEN", callbackToken],
    ["MPESA_SHORTCODE", shortcode],
    ["MPESA_PASSKEY", passkey],
    ["MPESA_CONSUMER_KEY", consumerKey],
    ["MPESA_CONSUMER_SECRET", consumerSecret]
  ]) {
    if (typeof value !== "string" || !value.trim()) {
      configurationIssues.push(name);
    }
  }
  if (configurationIssues.length) {
    return respond(response, 503, {
      code: "STK_CONFIGURATION_INCOMPLETE",
      error: "Safaricom Daraja configuration is incomplete.",
      configurationIssues
    });
  }
  const host = environment === "sandbox"
    ? "https://sandbox.safaricom.co.ke"
    : "https://api.safaricom.co.ke";
  let callback;
  try {
    callback = new URL(callbackUrl);
  } catch {
    return respond(response, 503, {
      code: "CALLBACK_URL_INVALID",
      error: "The M-Pesa callback URL must be a valid HTTPS URL."
    });
  }
  if (callback.protocol !== "https:" || !callback.hostname) {
    return respond(response, 503, {
      code: "CALLBACK_URL_INVALID",
      error: "The M-Pesa callback URL must be a valid HTTPS URL."
    });
  }
  callback.searchParams.set("token", callbackToken);

  let paymentId;
  let stkAccepted = false;
  let paymentStep = "authenticate_customer";
  try {
    const user = await supabaseRequest(`${supabaseUrl}/auth/v1/user`, serviceRoleKey, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenMatch[1]}` }
    });
    const role = user.app_metadata && user.app_metadata.barizi_role;
    if (body.stage === "initial" && role && role !== "customer") {
      return respond(response, 403, {
        code: "ORDERING_CUSTOMER_REQUIRED",
        error: "Only the ordering customer can start the initial payment."
      });
    }
    if (body.stage === "balance" &&
        (!user.app_metadata || user.app_metadata.barizi_role !== "rider")) {
      return respond(response, 403, {
        code: "RIDER_ROLE_REQUIRED",
        error: "Only an assigned rider can request the delivery balance."
      });
    }

    paymentStep = "create_payment_attempt";
    const rpc = await supabaseRequest(`${supabaseUrl}/rest/v1/rpc/barizi_create_mpesa_attempt`, serviceRoleKey, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceRoleKey}` },
      body: JSON.stringify({
        p_order_id: body.orderId,
        p_user_id: user.id,
        p_stage: body.stage
      })
    });
    const attempt = Array.isArray(rpc) ? rpc[0] : rpc;
    if (!attempt || !attempt.payment_id || !attempt.payment_amount ||
        !attempt.payment_phone || !attempt.account_reference) {
      throw new Error("Supabase did not create a valid payment attempt.");
    }
    paymentId = attempt.payment_id;
    const phone = normalizeKenyanPhone(attempt.payment_phone);
    const amount = Math.round(Number(attempt.payment_amount));
    if (!phone || !Number.isSafeInteger(amount) || amount < 1 ||
        String(attempt.account_reference).length > 12) {
      throw new Error("The stored order has invalid STK payment details.");
    }

    paymentStep = "daraja_oauth";
    const token = await accessToken(host, consumerKey, consumerSecret);
    const timestamp = mpesaTimestamp();
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
    paymentStep = "daraja_stk_push";
    const stkResponse = await requestJson(`${host}/mpesa/stkpush/v1/processrequest`, {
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
        TransactionType: transactionType,
        Amount: amount,
        PartyA: phone,
        PartyB: shortcode,
        PhoneNumber: phone,
        CallBackURL: callback.toString(),
        AccountReference: attempt.account_reference,
        TransactionDesc: body.stage === "initial" ? "Barizi order deposit" : "Barizi order balance"
      })
    });
    if (String(stkResponse.ResponseCode) !== "0" ||
        !stkResponse.CheckoutRequestID || !stkResponse.MerchantRequestID) {
      throw new Error(stkResponse.ResponseDescription || "Safaricom did not accept the STK request.");
    }
    stkAccepted = true;

    paymentStep = "save_callback_reference";
    await attachMpesaRequest(supabaseUrl, serviceRoleKey, paymentId, stkResponse);
    return respond(response, 200, {
      message: `STK prompt sent for KES ${amount}. Approve it on the phone number provided to continue.`
    });
  } catch (error) {
    if ((error.status === 400 &&
         /payment request is already in progress/i.test(error.message)) ||
        (error.code === "23505" &&
         /barizi_one_pending_payment_per_order_stage/.test(error.message))) {
      return respond(response, 409, {
        code: "PAYMENT_ALREADY_PENDING",
        error: "An STK request is already pending. Check the phone before retrying."
      });
    }
    console.error("Could not start Barizi M-Pesa STK payment.", {
      step: paymentStep,
      orderId: body.orderId,
      paymentId: paymentId || null,
      status: error.status || null,
      code: error.code || null,
      responseContentType: error.responseContentType || null,
      message: error.message || "Unknown payment error."
    });
    if (paymentId && !stkAccepted) {
      try {
        await supabaseRequest(`${supabaseUrl}/rest/v1/rpc/barizi_fail_mpesa_attempt`, serviceRoleKey, {
          method: "POST",
          headers: { Authorization: `Bearer ${serviceRoleKey}` },
          body: JSON.stringify({
            p_payment_id: paymentId,
            p_result_description: "STK request could not be started."
          })
        });
      } catch (recordError) {
        console.error("Could not mark the failed STK attempt.", recordError.message);
      }
      try {
        await deleteUnpaidInitialOrder(supabaseUrl, serviceRoleKey, body.orderId);
      } catch (cleanupError) {
        console.error("Could not remove the unpaid order after STK failure.", cleanupError.message);
      }
    }
    if (stkAccepted) {
      return respond(response, 503, {
        code: "CALLBACK_REFERENCE_SAVE_FAILED",
        error: "Safaricom accepted the STK request, but Barizi could not save its callback details. Do not retry yet; ask the restaurant to verify the payment."
      });
    }
    const isCustomerAuthFailure = paymentStep === "authenticate_customer" &&
      [401, 403].includes(error.status);
    const isPaymentAttemptRejected = paymentStep === "create_payment_attempt" &&
      error.status === 400 && error.code === "P0001";
    const status = isCustomerAuthFailure
      ? 401
      : isPaymentAttemptRejected
        ? 400
        : 502;
    return respond(response, status, {
      code: status === 401
        ? "AUTH_SESSION_EXPIRED"
        : isPaymentAttemptRejected
          ? "PAYMENT_ATTEMPT_REJECTED"
          : "STK_START_FAILED",
      error: status === 401
        ? "Your sign-in may have expired. Sign in again."
        : isPaymentAttemptRejected
          ? error.message
          : "Safaricom could not start the STK request. The order remains unpaid; retry or contact the restaurant."
    });
  }
};
