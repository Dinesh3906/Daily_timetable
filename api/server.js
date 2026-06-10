const fs = require("fs");
const https = require("https");
const http = require("http");
const path = require("path");
const crypto = require("crypto");

const host = "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const root = path.join(__dirname, "..");

loadEnvFile(path.join(root, ".env"));

const admin = require("firebase-admin");
const { getFirestore } = require("firebase-admin/firestore");
let firebaseAdminAuth = {};

try {
  firebaseAdminAuth = require("firebase-admin/auth");
} catch (error) {
  console.warn("Firebase Admin auth module is not available:", error.message);
}
let firebaseAdminEnabled = false;
let db = null;

if (
  process.env.FIREBASE_PROJECT_ID &&
  process.env.FIREBASE_CLIENT_EMAIL &&
  process.env.FIREBASE_PRIVATE_KEY
) {
  try {
    const rawKey = process.env.FIREBASE_PRIVATE_KEY || "";
    const privateKey = rawKey.replace(/^["']|["']$/g, "").replace(/\\n/g, "\n");
    admin.initializeApp({
      credential: admin.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: privateKey,
      }),
    });
    db = getFirestore();
    firebaseAdminEnabled = true;
    console.log("Firebase Admin SDK initialized successfully.");
  } catch (error) {
    console.error("Firebase Admin initialization failed:", error.message);
  }
} else {
  console.warn("Firebase Admin credentials not set. Background reminders will be disabled.");
}

const rawTemplateName = process.env.WHATSAPP_TEMPLATE_NAME || "daily_task_reminder";
const whatsappConfig = {
  accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  apiVersion: process.env.WHATSAPP_API_VERSION || "v23.0",
  templateName: rawTemplateName === "daily_task_reminder_v5" ? "daily_task_reminder" : rawTemplateName,
  templateLanguage: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en_US",
};

let reminderCheckInProgress = false;
let firebaseCertsCache = {
  certs: null,
  expiresAt: 0,
};

const firebaseCertsUrl = new URL(
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com",
);

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const server = http.createServer((request, response) => {
  const url = new URL(request.url, `http://${host}:${port}`);

  if (url.pathname.startsWith("/api/")) {
    handleApi(request, response, url);
    return;
  }

  const pathname = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const requestedPath = path.normalize(path.join(root, pathname));
  const relativePath = path.relative(root, requestedPath);

  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(requestedPath, (error, data) => {
    if (error) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(requestedPath)] || "application/octet-stream",
    });
    response.end(data);
  });
});

async function verifyAuth(request) {
  if (!firebaseAdminEnabled) {
    throw new Error("Firebase Admin SDK is not configured on the server.");
  }

  const authHeader = request.headers["authorization"] || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("Missing or invalid Authorization header.");
  }

  const idToken = authHeader.split(" ")[1];
  const auth = getFirebaseAuth();

  if (auth) {
    return auth.verifyIdToken(idToken);
  }

  return verifyFirebaseIdToken(idToken);
}

function getFirebaseAuth() {
  if (typeof firebaseAdminAuth.getAuth === "function") {
    return firebaseAdminAuth.getAuth();
  }

  if (firebaseAdminAuth.default && typeof firebaseAdminAuth.default.getAuth === "function") {
    return firebaseAdminAuth.default.getAuth();
  }

  if (typeof admin.auth === "function") {
    return admin.auth();
  }

  if (admin.default && typeof admin.default.auth === "function") {
    return admin.default.auth();
  }

  return null;
}

async function verifyFirebaseIdToken(idToken) {
  const parts = String(idToken || "").split(".");

  if (parts.length !== 3) {
    throw new Error("Invalid Firebase ID token.");
  }

  const header = decodeJwtPart(parts[0], "header");
  const payload = decodeJwtPart(parts[1], "payload");
  const projectId = process.env.FIREBASE_PROJECT_ID || "";
  const now = Math.floor(Date.now() / 1000);

  if (!projectId) {
    throw new Error("Firebase project ID is not configured on the server.");
  }

  if (header.alg !== "RS256") {
    throw new Error("Invalid Firebase ID token algorithm.");
  }

  if (!header.kid) {
    throw new Error("Invalid Firebase ID token key ID.");
  }

  if (payload.aud !== projectId) {
    throw new Error("Invalid Firebase ID token audience.");
  }

  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Invalid Firebase ID token issuer.");
  }

  if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128) {
    throw new Error("Invalid Firebase ID token subject.");
  }

  if (typeof payload.exp !== "number" || payload.exp <= now) {
    throw new Error("Firebase ID token has expired.");
  }

  if (typeof payload.iat !== "number" || payload.iat > now + 300) {
    throw new Error("Invalid Firebase ID token issue time.");
  }

  if (payload.auth_time !== undefined && (typeof payload.auth_time !== "number" || payload.auth_time > now + 300)) {
    throw new Error("Invalid Firebase ID token auth time.");
  }

  const certs = await getFirebasePublicCerts();
  const cert = certs[header.kid];

  if (!cert) {
    throw new Error("Firebase ID token signing certificate was not found.");
  }

  const tokenBody = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToBuffer(parts[2]);
  const valid = crypto.verify("RSA-SHA256", tokenBody, cert, signature);

  if (!valid) {
    throw new Error("Invalid Firebase ID token signature.");
  }

  return {
    ...payload,
    uid: payload.sub,
  };
}

function getFirebasePublicCerts() {
  if (firebaseCertsCache.certs && firebaseCertsCache.expiresAt > Date.now() + 60000) {
    return Promise.resolve(firebaseCertsCache.certs);
  }

  return new Promise((resolve, reject) => {
    const certRequest = https.request(
      {
        hostname: firebaseCertsUrl.hostname,
        path: `${firebaseCertsUrl.pathname}${firebaseCertsUrl.search}`,
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      },
      (certResponse) => {
        let data = "";

        certResponse.on("data", (chunk) => {
          data += chunk;
        });

        certResponse.on("end", () => {
          const certs = parseJson(data);

          if (certResponse.statusCode < 200 || certResponse.statusCode >= 300 || !certs) {
            reject(new Error("Could not fetch Firebase public certificates."));
            return;
          }

          firebaseCertsCache = {
            certs,
            expiresAt: Date.now() + parseMaxAge(certResponse.headers["cache-control"]) * 1000,
          };
          resolve(certs);
        });
      },
    );

    certRequest.setTimeout(10000, () => {
      certRequest.destroy(new Error("Timed out fetching Firebase public certificates."));
    });

    certRequest.on("error", reject);
    certRequest.end();
  });
}

function decodeJwtPart(value, partName) {
  const parsed = parseJson(base64UrlToBuffer(value).toString("utf8"));

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid Firebase ID token ${partName}.`);
  }

  return parsed;
}

function base64UrlToBuffer(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 ? "=".repeat(4 - (normalized.length % 4)) : "";
  return Buffer.from(normalized + padding, "base64");
}

function parseMaxAge(cacheControl) {
  const match = String(cacheControl || "").match(/max-age=(\d+)/);
  return match ? Number(match[1]) : 3600;
}

async function handleApi(request, response, url) {
  if (request.method === "GET" && url.pathname === "/api/debug") {
    sendJson(response, 200, {
      firebaseAdminEnabled,
      whatsappConfigured: Boolean(whatsappConfig.accessToken && whatsappConfig.phoneNumberId),
      whatsappTemplateName: whatsappConfig.templateName,
      whatsappTemplateLanguage: whatsappConfig.templateLanguage,
      hasProjectId: Boolean(process.env.FIREBASE_PROJECT_ID),
      hasClientEmail: Boolean(process.env.FIREBASE_CLIENT_EMAIL),
      hasPrivateKey: Boolean(process.env.FIREBASE_PRIVATE_KEY),
      privateKeyLength: (process.env.FIREBASE_PRIVATE_KEY || "").length,
      privateKeyStart: (process.env.FIREBASE_PRIVATE_KEY || "").substring(0, 40),
      hasAccessToken: Boolean(process.env.WHATSAPP_ACCESS_TOKEN),
      hasPhoneNumberId: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID),
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/firebase-config") {
    sendJson(response, 200, {
      apiKey: process.env.FIREBASE_API_KEY || "",
      authDomain: process.env.FIREBASE_AUTH_DOMAIN || "",
      projectId: process.env.FIREBASE_PROJECT_ID || ""
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/whatsapp/status") {
    // Check if WhatsApp credentials are configured on the server
    sendJson(response, 200, {
      configured: Boolean(whatsappConfig.accessToken && whatsappConfig.phoneNumberId),
      apiVersion: whatsappConfig.apiVersion,
      mode: whatsappConfig.templateName ? "template" : "text",
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/cron-reminders") {
    const cronSecret = process.env.CRON_SECRET;
    const incomingSecret = url.searchParams.get("secret") || request.headers["x-cron-secret"];
    
    if (cronSecret && incomingSecret !== cronSecret) {
      sendJson(response, 401, { ok: false, error: "Unauthorized" });
      return;
    }

    try {
      await checkScheduledReminders();
      sendJson(response, 200, { ok: true, message: "Reminder check completed successfully." });
    } catch (error) {
      sendJson(response, 500, { ok: false, error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/whatsapp/reminder") {
    console.log("[WhatsApp POST] firebaseAdminEnabled:", firebaseAdminEnabled);
    console.log("[WhatsApp POST] auth header present:", Boolean(request.headers["authorization"]));
    console.log("[WhatsApp POST] whatsapp accessToken present:", Boolean(whatsappConfig.accessToken));
    console.log("[WhatsApp POST] whatsapp phoneNumberId present:", Boolean(whatsappConfig.phoneNumberId));

    if (!whatsappConfig.accessToken || !whatsappConfig.phoneNumberId) {
      console.error("[WhatsApp POST] FAILED: WhatsApp not configured");
      sendJson(response, 503, {
        ok: false,
        error: "WhatsApp Cloud API is not configured on the server.",
      });
      return;
    }

    try {
      console.log("[WhatsApp POST] Step 1: verifying auth...");
      const decodedToken = await verifyAuth(request);
      const uid = decodedToken.uid;
      console.log("[WhatsApp POST] Step 2: auth OK, uid:", uid);

      const body = await readJsonBody(request);
      const message = String(body.message || "").trim();
      const reminder = normalizeReminder(body.reminder || {});
      console.log("[WhatsApp POST] Step 3: body parsed, message length:", message.length);

      if (!message && !reminder.taskTitle) {
        sendJson(response, 400, { ok: false, error: "Message is required." });
        return;
      }

      console.log("[WhatsApp POST] Step 4: fetching user doc...");
      const userDoc = await db.collection("users").doc(uid).get();
      if (!userDoc.exists || !userDoc.data().phoneNumber) {
        console.error("[WhatsApp POST] FAILED: no phone number for user", uid);
        sendJson(response, 400, { ok: false, error: "Save a WhatsApp number first." });
        return;
      }

      const recipientPhoneNumber = userDoc.data().phoneNumber;
      console.log("[WhatsApp POST] Step 5: sending to phone:", recipientPhoneNumber.substring(0, 4) + "...");

      const result = await sendWhatsAppMessage(recipientPhoneNumber, {
        message: message.slice(0, 1000),
        reminder,
      });
      console.log("[WhatsApp POST] Step 6: send result:", JSON.stringify(result));

      sendJson(response, result.ok ? 200 : result.status || 502, result);
    } catch (error) {
      console.error("[WhatsApp POST] FAILED at error:", error.message);
      console.error("[WhatsApp POST] Stack:", error.stack);
      sendJson(response, 500, { ok: false, error: error.message || "WhatsApp send failed." });
    }
    return;
  }

  sendJson(response, 404, { ok: false, error: "API route not found." });
}

async function checkScheduledReminders() {
  if (!firebaseAdminEnabled || reminderCheckInProgress || !canSendWhatsApp()) {
    return;
  }

  reminderCheckInProgress = true;
  try {
    const now = new Date();
    
    // Fetch all user configurations from Firestore
    const usersSnapshot = await db.collection("users").get();

    const promises = usersSnapshot.docs.map(async (userDoc) => {
      try {
        const userData = userDoc.data();
        const phoneNumber = userData.phoneNumber;
        const tasks = userData.tasks || [];
        const done = userData.done || {};
        const whatsappReminded = userData.reminded || {};

        if (!phoneNumber || !tasks.length) {
          return;
        }

        const timezoneOffset = userData.timezoneOffset !== undefined ? userData.timezoneOffset : -330;
        const userNow = new Date(now.getTime() - (timezoneOffset * 60 * 1000));

        const todaysTasks = getTasksForDate(tasks, userNow);
        let docUpdated = false;

        const taskPromises = todaysTasks.map(async (task) => {
          const taskTime = new Date(userNow);
          const [hours, minutes] = task.time.split(":").map(Number);
          taskTime.setUTCHours(hours, minutes, 0, 0);

          const diffMs = userNow.getTime() - taskTime.getTime();
          const dateInputStr = userNow.toISOString().slice(0, 10);
          const instanceKey = `${task.id}:${dateInputStr}`;

          if (
            diffMs >= 0 &&
            diffMs < 900000 && // 15-minute window
            !whatsappReminded[instanceKey] &&
            !done[instanceKey]
          ) {
            try {
              const result = await sendWhatsAppMessage(phoneNumber, {
                message: `Task reminder\n${formatTime(task.time)} - ${task.title}\nDuration: ${task.duration} min`,
                reminder: createReminderDetails(task, userNow),
              });

              whatsappReminded[instanceKey] = {
                at: new Date().toISOString(),
                ok: Boolean(result.ok),
                error: result.error || "",
              };
              docUpdated = true;
            } catch (msgErr) {
              console.error(`Failed to send WhatsApp message to ${phoneNumber} for task ${task.id}:`, msgErr.message);
              whatsappReminded[instanceKey] = {
                at: new Date().toISOString(),
                ok: false,
                error: msgErr.message || "Network request failed",
              };
              docUpdated = true;
            }
          }
        });

        await Promise.all(taskPromises);

        if (docUpdated) {
          // Save back the updated reminded status to their document
          await db.collection("users").doc(userDoc.id).set({
            reminded: whatsappReminded
          }, { merge: true });
        }
      } catch (userErr) {
        console.error(`Error processing reminders for user ${userDoc.id}:`, userErr.message);
      }
    });

    await Promise.all(promises);
  } catch (error) {
    console.error("Error checking scheduled reminders:", error);
  } finally {
    reminderCheckInProgress = false;
  }
}

function canSendWhatsApp() {
  return Boolean(whatsappConfig.accessToken && whatsappConfig.phoneNumberId);
}

function sendWhatsAppMessage(to, details) {
  const reminder = normalizeReminder(details.reminder || {});
  const message = String(details.message || "").trim();
  const payload = JSON.stringify(
    whatsappConfig.templateName
      ? createTemplatePayload(to, reminder.taskTitle ? reminder : createFallbackReminder(message))
      : createTextPayload(to, message),
  );

  const requestOptions = {
    hostname: "graph.facebook.com",
    path: `/${whatsappConfig.apiVersion}/${whatsappConfig.phoneNumberId}/messages`,
    method: "POST",
    headers: {
      Authorization: `Bearer ${whatsappConfig.accessToken}`,
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload),
    },
  };

  return new Promise((resolve, reject) => {
    const apiRequest = https.request(requestOptions, (apiResponse) => {
      let data = "";

      apiResponse.on("data", (chunk) => {
        data += chunk;
      });

      apiResponse.on("end", () => {
        const parsed = parseJson(data);
        const ok = apiResponse.statusCode >= 200 && apiResponse.statusCode < 300;
        resolve({
          ok,
          status: apiResponse.statusCode,
          error: ok ? "" : parsed?.error?.message || "Meta WhatsApp API returned an error.",
          meta: parsed,
        });
      });
    });

    apiRequest.on("error", reject);
    apiRequest.write(payload);
    apiRequest.end();
  });
}

function createTextPayload(to, message) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "text",
    text: {
      preview_url: false,
      body: message,
    },
  };
}

function createTemplatePayload(to, message) {
  const templateName = whatsappConfig.templateName;
  
  const templatePayload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: whatsappConfig.templateLanguage },
    },
  };

  if (templateName === "hello_world") {
    // No body components - hello_world has no variables
  } else if (templateName === "task_due_reminder") {
    // 3 variables: task name, time, duration
    templatePayload.template.components = [
      {
        type: "body",
        parameters: [
          { type: "text", text: message.taskTitle },
          { type: "text", text: message.taskTime },
          { type: "text", text: message.duration },
        ],
      },
    ];
  } else {
    // daily_task_reminder: 4 variables: task name, time, date, duration
    templatePayload.template.components = [
      {
        type: "body",
        parameters: [
          { type: "text", text: message.taskTitle },
          { type: "text", text: message.taskTime },
          { type: "text", text: message.taskDate },
          { type: "text", text: message.duration },
        ],
      },
    ];
  }

  return templatePayload;
}

// Export the server for Vercel Serverless environment if required, but also keep standard startup
module.exports = server;

function createReminderDetails(task, date) {
  return normalizeReminder({
    taskTitle: task.title,
    taskTime: formatTime(task.time),
    taskDate: new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(date),
    duration: `${task.duration} min`,
  });
}

function createFallbackReminder(message) {
  return normalizeReminder({
    taskTitle: message || "Test reminder",
    taskTime: "now",
    taskDate: new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date()),
    duration: "not set",
  });
}

function normalizeReminder(reminder) {
  return {
    taskTitle: cleanTemplateValue(reminder.taskTitle || reminder.title || ""),
    taskTime: cleanTemplateValue(reminder.taskTime || reminder.time || ""),
    taskDate: cleanTemplateValue(reminder.taskDate || reminder.date || ""),
    duration: cleanTemplateValue(reminder.duration || ""),
  };
}

function cleanTemplateValue(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let data = "";

    request.on("data", (chunk) => {
      data += chunk;
      if (data.length > 20_000) {
        reject(new Error("Request body is too large."));
        request.destroy();
      }
    });

    request.on("end", () => {
      resolve(parseJson(data) || {});
    });

    request.on("error", reject);
  });
}

function normalizePhoneNumber(value) {
  const digits = String(value).replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : "";
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function getTasksForDate(tasks, date) {
  const dateInput = toDateInputValue(date);

  return tasks.filter((task) => {
    if (task.repeat === "one") {
      return task.startDate === dateInput;
    }

    if (task.repeat === "week") {
      return isWithinTaskDateRange(task, date, 7);
    }

    return isWithinTaskDateRange(task, date, task.daysCount || 1);
  });
}

function isWithinTaskDateRange(task, date, daysCount) {
  const start = parseDateInput(task.startDate);
  const end = new Date(start);
  end.setDate(end.getDate() + daysCount - 1);
  return stripTime(date) >= stripTime(start) && stripTime(date) <= stripTime(end);
}

function getTaskDateTime(task, date) {
  const result = new Date(date);
  const [hours, minutes] = task.time.split(":").map(Number);
  result.setHours(hours, minutes, 0, 0);
  return result;
}

function getInstanceKey(task, date) {
  return `${task.id}:${toDateInputValue(date)}`;
}

function formatTime(time) {
  const [hours, minutes] = time.split(":").map(Number);
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function toDateInputValue(date) {
  const local = new Date(date);
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  return local.toISOString().slice(0, 10);
}

function parseDateInput(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function stripTime(date) {
  const clean = new Date(date);
  clean.setHours(0, 0, 0, 0);
  return clean;
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return;
  }

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  lines.forEach((line) => {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      return;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) {
      return;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "");

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  });
}

// Avoid listening when run as a serverless function inside Vercel
if (process.env.NOW_REGION || process.env.VERCEL) {
  // Executed on Vercel
} else {
  server.listen(port, host, () => {
    console.log(`Task timetable running at http://${host}:${port}`);
  });
  
  setInterval(checkScheduledReminders, 15000);
  checkScheduledReminders();
}
