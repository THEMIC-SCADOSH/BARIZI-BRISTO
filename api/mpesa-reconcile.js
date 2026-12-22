const {
  getBearerToken,
  getSupabaseUrl,
  isUuid,
  parseBody,
  respond,
  roleFromUser,
  supabaseFetch
} = require("./_lib/helpers");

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
  const response = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: {
      Authorization: `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64")}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    throw new Error(data.errorMessage || "Safaricom did not return an access token.");
  }
  return data.access_token;
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return respond(response, 405, { error: "Method not allowed." });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = getSupabaseUrl();
  const environment = process.env.MPESA_ENVIRONMENT;
  const shortcode = process.env.MPESA_SHORTCODE;
  const passkey = process.env.MPESA_PASSKEY;
  const consumerKey = process.env.MPESA_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET;

  if (!serviceRoleKey) {
    return respond(response, 503, { error: "Payment reconciliation is not configured on this deployment." });
  }

  const token = getBearerToken(request);
  if (!token) return respond(response, 401, { error: "Sign in before reconciling payments." });

  const body = parseBody(request);
  if (!body || !isUuid(body.paymentId)) {
    return respond(response, 400, { error: "A valid payment ID is required." });
  }

  try {
    const user = await supabaseFetch(`${supabaseUrl}/auth/v1/user`, serviceRoleKey, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!["admin", "accountant"].includes(roleFromUser(user))) {
      return respond(response, 403, { error: "Only an administrator or accountant can reconcile STK payments." });
    }

    const rows = await supabaseFetch(
      `${supabaseUrl}/rest/v1/barizi_mpesa_payments?id=eq.${encodeURIComponent(body.paymentId)}&select=id,status,amount,phone,checkout_request_id,created_at`,
      serviceRoleKey,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${serviceRoleKey}` }
      }
    );
    const payment = Array.isArray(rows) ? rows[0] : null;
    if (!payment) return respond(response, 404, { error: "Payment attempt not found." });
    if (!["initiating", "pending"].includes(payment.status)) {
      return respond(response, 200, { message: `Payment is already finalized as ${payment.status}.`, status: payment.status });
    }

    if (payment.status === "initiating" || !payment.checkout_request_id) {
      const ageMs = Date.now() - Date.parse(payment.created_at);
      if (ageMs < 120000) {
        return respond(response, 409, { error: "This STK request is still initializing. Wait 2 minutes before clearing it." });
      }
      await supabaseFetch(`${supabaseUrl}/rest/v1/rpc/barizi_fail_mpesa_attempt`, serviceRoleKey, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({
          p_payment_id: payment.id,
          p_result_description: "Expired stuck initiating attempt (reconciled by staff)."
        })
      });
      return respond(response, 200, { message: "Stuck initializing payment attempt cleared as failed.", status: "failed" });
    }

    if (!["sandbox", "production"].includes(environment) || !shortcode || !passkey || !consumerKey || !consumerSecret) {
      return respond(response, 503, { error: "Safaricom Daraja credentials are not configured on this deployment." });
    }

    const host = environment === "sandbox" ? "https://sandbox.safaricom.co.ke" : "https://api.safaricom.co.ke";
    const darajaToken = await mpesaAccessToken(host, consumerKey, consumerSecret);
    const timestamp = mpesaTimestamp();
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
    const queryResponse = await fetch(`${host}/mpesa/stkpushquery/v1/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${darajaToken}`,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: payment.checkout_request_id
      }),
      signal: AbortSignal.timeout(15000)
    });
    const queryData = await queryResponse.json();
    const resultCode = queryData.ResultCode !== undefined ? String(queryData.ResultCode) : "";
    if (!resultCode) {
      return respond(response, 502, {
        error: queryData.errorMessage || queryData.ResponseDescription || "Safaricom did not return a final result for this STK request yet."
      });
    }

    if (resultCode === "0") {
      return respond(response, 200, {
        message: "Safaricom reports this payment SUCCEEDED. Verify the M-Pesa receipt in Daraja/statement before manually confirming.",
        darajaResultCode: resultCode,
        darajaDescription: queryData.ResultDesc || "Success"
      });
    }

    await supabaseFetch(`${supabaseUrl}/rest/v1/rpc/barizi_finish_mpesa_payment`, serviceRoleKey, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceRoleKey}` },
      body: JSON.stringify({
        p_checkout_request_id: payment.checkout_request_id,
        p_result_code: resultCode,
        p_result_description: String(queryData.ResultDesc || "Cancelled or expired (reconciled via STK query)."),
        p_amount: null,
        p_phone: null,
        p_receipt_number: null
      })
    });

    return respond(response, 200, {
      message: `Reconciled as failed (${queryData.ResultDesc || resultCode}). Customer/rider can retry STK now.`,
      status: "failed"
    });
  } catch (error) {
    console.error("Barizi M-Pesa reconciliation failed.", error);
    return respond(response, 500, { error: "Could not reconcile this payment attempt right now." });
  }
};
