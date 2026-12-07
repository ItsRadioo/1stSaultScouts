# Scout Base

The portal is hosted on GitHub Pages. Firebase Authentication and Firestore use the group's Spark project, `st-sault-scout-base`.

To deploy rules, publish `firestore.rules` in the project's Firestore Rules editor or run `firebase deploy --project st-sault-scout-base --only firestore:rules`. The first administrator is seeded in the Firebase console as `members/{lowercase Google email}` with a string field named `role` set to `admin`.

Administrators add the recipient's Google address using **Access & requests**, then send the prepared draft through their email app. First Google sign-in creates the Firebase user account. Firestore independently checks membership on every inventory access. Scouters submit equipment changes for administrator review. Reviewed updates are applied in a transaction.
