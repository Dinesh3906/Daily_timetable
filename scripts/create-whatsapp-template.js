const fs = require("fs");
const https = require("https");
const path = require("path");

const root = path.join(__dirname, "..");
loadEnvFile(path.join(root, ".env"));

const rawTemplateName = process.env.WHATSAPP_TEMPLATE_NAME || "daily_task_reminder";
const config = {
  accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  apiVersion: process.env.WHATSAPP_API_VERSION || "v23.0",
  templateName: rawTemplateName === "daily_task_reminder_v5" ? "daily_task_reminder" : rawTemplateName,
  templateLanguage: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en_US",
};

const template = {
  name: config.templateName,
  language: config.templateLanguage,
  category: "UTILITY",
  components: [
    {
      type: "HEADER",
      format: "TEXT",
      text: "Task reminder",
    },
    {
      type: "BODY",
      text: "Hello! This is a friendly reminder from your Daily Routine timetable. Your scheduled task \"{{1}}\" is set to start at {{2}} on {{3}}. The duration for this task is {{4}}. Please be prepared. Have a great and productive day!",
      example: {
        body_text: [["Study maths", "6:30 PM", "Jun 9, 2026", "30 min"]],
      },
    },
    {
      type: "FOOTER",
      text: "Daily Routine",
    },
  ],
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

async function main() {
  if (!config.accessToken || !config.phoneNumberId) {
    throw new Error("Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID to .env first.");
  }

  const lookup = await findBusinessAccountId();
  const businessAccountId = config.businessAccountId || lookup.businessAccountId;

  if (lookup.submitted) {
    reportSuccess();
    return;
  }

  if (!businessAccountId) {
    throw new Error(
      "Could not find WhatsApp Business Account ID. Copy it from WhatsApp Manager and add WHATSAPP_BUSINESS_ACCOUNT_ID to .env.",
    );
  }

  const result = await submitTemplate(businessAccountId);

  if (result.status >= 200 && result.status < 300) {
    reportSuccess();
    return;
  }

  const error = result.body?.error?.message || JSON.stringify(result.body);
  throw new Error(`Template submission failed (${result.status}): ${error}`);
}

async function findBusinessAccountId() {
  if (config.businessAccountId) {
    return { businessAccountId: config.businessAccountId, submitted: false };
  }

  const result = await graphRequest(
    "GET",
    `/${config.phoneNumberId}?fields=whatsapp_business_account`,
  );

  if (result.status >= 200 && result.status < 300) {
    return {
      businessAccountId: result.body?.whatsapp_business_account?.id || "",
      submitted: false,
    };
  }

  console.log(`Phone number lookup failed (${result.status}): ${getGraphError(result)}`);
  console.log("Trying the provided ID as a WhatsApp Business Account ID...");

  const candidate = await submitTemplate(config.phoneNumberId, true);
  if (candidate.status >= 200 && candidate.status < 300) {
    return { businessAccountId: config.phoneNumberId, submitted: true };
  }

  console.log(`Business account attempt failed (${candidate.status}): ${getGraphError(candidate)}`);
  return { businessAccountId: "", submitted: false };
}

function submitTemplate(businessAccountId, dryReturn = false) {
  const result = graphRequest("POST", `/${businessAccountId}/message_templates`, template);
  return dryReturn ? result : result;
}

function getGraphError(result) {
  return result.body?.error?.message || JSON.stringify(result.body) || "No response body.";
}

function reportSuccess() {
  console.log(`Template submitted: ${config.templateName}`);
  console.log(`Language: ${config.templateLanguage}`);
  console.log("Wait for Meta approval before relying on template reminders.");
}

function graphRequest(method, graphPath, body = null) {
  const payload = body ? JSON.stringify(body) : "";
  const options = {
    hostname: "graph.facebook.com",
    path: `/${config.apiVersion}${graphPath}`,
    method,
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      "Content-Type": "application/json",
    },
  };

  if (payload) {
    options.headers["Content-Length"] = Buffer.byteLength(payload);
  }

  return new Promise((resolve, reject) => {
    const request = https.request(options, (response) => {
      let data = "";

      response.on("data", (chunk) => {
        data += chunk;
      });

      response.on("end", () => {
        resolve({
          status: response.statusCode,
          body: parseJson(data),
        });
      });
    });

    request.on("error", reject);

    if (payload) {
      request.write(payload);
    }

    request.end();
  });
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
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
