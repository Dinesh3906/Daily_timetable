# Security Notes

Do not commit WhatsApp credentials or saved user phone numbers.

Private local files:

```text
.env
routine-data.json
```

The app reads Meta WhatsApp credentials only from server environment variables:

```text
WHATSAPP_ACCESS_TOKEN
WHATSAPP_PHONE_NUMBER_ID
WHATSAPP_BUSINESS_ACCOUNT_ID
```

For deployment, set those values in the hosting provider's environment-variable settings. Never place them in `index.html`, `app.js`, `styles.css`, or any public frontend file.

The `/api/state` endpoint intentionally returns only:

```text
phoneNumberSaved
maskedPhoneNumber
```

It does not return the full saved WhatsApp number.

If this is deployed as a public multi-user website, add authentication before accepting real users. Without authentication, all visitors share the same server-side task store.
