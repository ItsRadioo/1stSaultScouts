# Scout Base deployment

Use a dedicated 1st Sault Ste. Marie Firebase project. In Firebase, register a web app, create a Firestore database, enable Authentication with Google, and add `1stsaultscouts.ca` to Authentication's authorized domains. Firebase Cloud Functions deployment needs Blaze billing.

From `scout-base/`, deploy `firebase deploy --project GROUP_PROJECT_ID --only firestore:rules,functions:scout-base`. Put the public web configuration and published function URL, without a trailing slash, in `config.js`.

Grant access in Firestore under `members/{lowercase-google-email}` with a string field named `role`. Set the first administrator to `admin` and Scouters to `scouter`. The backend checks Google sign-in and membership on every request. Direct reads and writes from browsers are denied.

If there are records on the original Scout Base, export its JSON backup and seed a Firestore document named `private/inventory` once during the switch. Set `data` to that complete JSON as a string and `revision` to number 1. Keep edits on one system during the switch. Old printed QR codes still point to the old site. Reprint labels from the new site after validating the migration.
