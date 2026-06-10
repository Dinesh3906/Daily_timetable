# Daily Routine WhatsApp Reminders

Run the website:

```powershell
node server.js
```

Then open:

```text
http://127.0.0.1:4173
```

The server stores tasks and the saved WhatsApp number in `routine-data.json`, which is ignored by Git.
Credentials are loaded from `.env`, which is also ignored by Git. For a hosted website, add these values as environment variables in the hosting dashboard instead of uploading `.env`.

## WhatsApp Setup

Automatic WhatsApp reminders need the official WhatsApp Cloud API.

1. Copy `.env.example` to `.env`.
2. Add your Meta WhatsApp Cloud API token and phone number ID:

```text
WHATSAPP_ACCESS_TOKEN=your_meta_whatsapp_cloud_api_access_token
WHATSAPP_PHONE_NUMBER_ID=your_meta_whatsapp_phone_number_id
WHATSAPP_BUSINESS_ACCOUNT_ID=your_whatsapp_business_account_id
WHATSAPP_API_VERSION=v23.0
WHATSAPP_TEMPLATE_NAME=daily_task_reminder_v5
WHATSAPP_TEMPLATE_LANGUAGE=en_US
```

3. Submit the reminder template for Meta approval:

```powershell
node scripts/create-whatsapp-template.js
```

4. Restart the server.
5. Open the website, enter your WhatsApp number with country code, and click `Save and send test`.
6. Keep `node server.js` running. The server checks due tasks and sends direct WhatsApp reminders.

The default approved template is:

```text
Name: daily_task_reminder_v5
Category: UTILITY
Body: Reminder: {{1}} is scheduled at {{2}} on {{3}}. Duration: {{4}}.
Footer: Daily Routine
```

If the script says it cannot find the WhatsApp Business Account ID, get it from:

1. Open Meta Business Suite or Business Settings.
2. Go to `WhatsApp Manager`.
3. Open the WhatsApp account connected to your app.
4. Copy the `WhatsApp Business Account ID`.
5. Paste it into `.env` as `WHATSAPP_BUSINESS_ACCOUNT_ID`.

The same template is also saved in `whatsapp-template.json` if you want to create it manually in WhatsApp Manager.

Without a template, the app sends normal text messages. Those can be blocked by WhatsApp if the conversation window is not open.
