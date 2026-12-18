const DEFAULT_SUPABASE_URL = "https://epomafzfxamjklingsjp.supabase.co";
const ACTIONS = new Set([
  "start_preparing", "pack", "dispatch", "arrive", "deliver",
  "customer_confirm", "cancel", "refund_processed"
]);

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
    throw new Error("Africa's Talking did not accept the status SMS.");
  }
}

function statusMessage(order, action) {
  const orderNumber = order.order_number || order.id;
  if (action === "start_preparing") return `Barizi: Order ${orderNumber} is being prepared.`;
  if (action === "pack") return `Barizi: Order ${orderNumber} is packed and waiting at the gate.`;
  if (action === "dispatch") return `Barizi: Order ${orderNumber} is on the way with ${order.rider_name || "your assigned rider"}.`;
  if (action === "arrive") {
    const balance = Math.max(0, Number(order.total_amount) - Number(order.amount_paid));
    return balance
      ? `Barizi: Your rider has arrived for order ${orderNumber}. KES ${Math.round(balance)} balance will be requested by STK.`
      : `Barizi: Your rider has arrived with order ${orderNumber}.`;
  }
  if (action === "deliver") return `Barizi: Order ${orderNumber} has been handed over. Confirm receipt in your account.`;
  if (action === "customer_confirm") return `Barizi: Thank you for confirming receipt of order ${orderNumber}.`;
  if (action === "cancel") {
    return order.refund_status === "manual_review"
      ? `Barizi: Order ${orderNumber} was cancelled. Accounts must review your M-Pesa refund; it is not automatic.`
      : `Barizi: Order ${orderNumber} was cancelled.`;
  }
  if (action === "refund_processed") {
    return `Barizi: Accounts marked the refund for order ${orderNumber} as processed. Reference: ${order.refund_reference}.`;
  }
  return "";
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
    return respond(response, 503, { error: "Order workflow is not configured on this deployment." });
  }
  const authorization = request.headers && request.headers.authorization;
  const tokenMatch = authorization && authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return respond(response, 401, { error: "Sign in before updating an order." });

  const body = parseBody(request);
  if (!body || !ACTIONS.has(body.action) ||
      typeof body.orderId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.orderId)) {
    return respond(response, 400, { error: "Choose a valid order transition." });
  }
  if (body.action === "dispatch" && !/^[0-9a-f-]{36}$/i.test(String(body.riderId || ""))) {
    return respond(response, 400, { error: "Assign an active rider before dispatch." });
  }
  if (body.action === "refund_processed" &&
      (typeof body.refundReference !== "string" || body.refundReference.trim().length < 3)) {
    return respond(response, 400, { error: "Enter the M-Pesa refund reference after processing it." });
  }

  try {
    const user = await supabaseRequest(`${supabaseUrl}/auth/v1/user`, serviceRoleKey, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenMatch[1]}` }
    });
    const order = await supabaseRequest(`${supabaseUrl}/rest/v1/rpc/barizi_transition_order`, serviceRoleKey, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenMatch[1]}` },
      body: JSON.stringify({
        p_order_id: body.orderId,
        p_action: body.action,
        p_rider_id: body.riderId || null,
        p_refund_reference: body.refundReference || null
      })
    });

    const notification = statusMessage(order, body.action);
    let notificationWarning = "";
    if (notification && order.phone) {
      try {
        await sendSms(order.phone, notification);
      } catch (error) {
        console.error("Order status changed but its SMS could not be sent.", error.message);
        notificationWarning = "Order status was updated, but its SMS notification could not be sent.";
      }
    }
    return respond(response, 200, {
      message: "Order status updated.",
      order,
      notificationWarning,
      actorId: user.id
    });
  } catch (error) {
    console.error("Barizi order transition failed.", error);
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    return respond(response, status, {
      error: status === 500
        ? "The order could not be updated. Check the server logs and Supabase configuration."
        : error.message
    });
  }
};
