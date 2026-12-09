# Creative Studio rollout checklist

Creative Studio is an optional module for existing clients. Do not import the
reference artifact's sample clients or content into the live database.

## Before release

- Obtain separate approval to publish the application and deploy Firebase rules.
  No GitHub push is part of this work.
- Confirm the API server and both web applications are released together.
- Verify the deployed database rules deny direct browser access to creative
  records, internal threads, delivery records and configuration. An API-only UI
  is not a substitute for database rules.
- Use test identities in an isolated environment to verify a client cannot read
  another client's data, internal messages or drafts. Verify revoked and
  unverified accounts fail closed. Never disable authentication for previews.
- Verify BH/CSM client owners can access their own studio settings without gaining
  unrelated Control Centre privileges.
- Keep email automation disabled until the sender, recipients and previews have
  been approved. Obtain permission before sending even a test email.
- The existing custom-domain host has separate runtime configuration. Validate
  that host rather than assuming development credentials or services carry over.
- Background automation requires continuously running hosting. Check the actual
  production process and its logs; development tests do not prove live delivery.

## Controlled activation

1. Create/manage clients through the normal client directory.
2. Enable one approved existing client in Control Centre → Creative Studio.
3. Create an internal draft deliverable and confirm ordinary tasks, metrics,
   billing and reminders remain unchanged.
4. Add reference assets using HTTPS links. Check underlying SharePoint/file
   permissions separately; Flow Pro does not grant access to those files.
5. Share a revision with a designated verified client approver. Verify reference
   approval, final approval, revision invalidation and manual scheduling tracking.
6. Check desktop and mobile, including a second session and refresh.
7. After explicit approval, enable email delivery for the pilot client and check
   delivery history, timezone, cooldown and recipient scope.
8. Enable further clients individually once the pilot is confirmed.

## Stop or reverse activation

Disable a client's Creative Studio configuration to stop its studio access and
future reminders without deleting deliverables, normal tasks or portal membership.
Disable email automation independently when investigating delivery. Do not delete
history or retry an uncertain email blindly: the provider may already have accepted
it even if the response was lost.

Mark scheduled records that a person scheduled a post elsewhere. It never publishes
to a social network. External asset links are not copied or backed up by Flow Pro.

## Private PDF Storage & Provisioning Requirements

### Verified current environment status
- **Provisioning status:** As verified via Firebase Admin (`storage.getBuckets()`), the current Firebase project has **0 provisioned Cloud Storage buckets**. Although `VITE_FIREBASE_STORAGE_BUCKET` is present in environment variables, no matching GCS bucket currently exists.
- **No silent substitution:** When no bucket is provisioned or reachable, PDF uploads fail closed with `503 STORAGE_UNAVAILABLE` and Control Centre surfaces an unavailable-storage warning; saved HTTPS links remain fully functional.
- **Required before enabling PDF uploads in production (requires user approval):**
  1. Provision a private Google Cloud Storage / Firebase Storage bucket in the desired region (e.g., `asia-south1`) on a billing-enabled plan and confirm service-account IAM permissions (`storage.objects.create/get/delete/list` and `storage.buckets.get`).
  2. Set `CREATIVE_STUDIO_STORAGE_BUCKET` (or `FIREBASE_STORAGE_BUCKET`) on the API server runtime (including any separate custom-domain runtime).
  3. Deploy `storage.rules` (referenced in `firebase.json`), which enforces `allow read, write: if false;` so all PDF access goes strictly through authenticated API routes.
  4. Configure Google Cloud Billing **budget alerts** (e.g., at 50%, 80%, 100% of monthly spend). Note that budget alerts are notifications only and **do not cap cloud charges**.

### Application capacity controls vs. provider billing
- Desktop Control Centre → Creative Studio → **Repository storage & retention** provides application-level capacity controls: a configurable cap (default 500 MB), in-app warnings at 80% and 90%, and upload blocking (`507 APP_CAPACITY_EXCEEDED`) at 100%. Saved HTTPS links and existing PDF downloads remain usable when the app cap is reached.
- These controls are **application limits**, not a Firebase billing cap or guaranteed free-tier allowance.
- Cloud Storage **soft-delete retention**, **object versioning**, and **backups** can retain chargeable bytes after Flow Pro deletes an object. Admin SDK does not expose provider-retained byte totals, so Control Centre displays them separately as unexposed and documents the bucket's reported soft-delete/versioning metadata.

### Safe retention, trash, and export-before-delete procedure
- Removing a PDF moves it to **recoverable trash**; archiving a campaign never deletes or hides associated files.
- **Automatic purge is disabled by default.** Enabling it requires explicit admin opt-in confirmation, enforces a minimum 7-day pre-deletion warning window (including when shortening a retention policy), and skips any file marked **Retained** or still active.
- **Export & verify-before-delete procedure** (recommended for archived-campaign PDFs past the 12-month review window):
  1. Open Control Centre → Creative Studio → **Repository storage & retention** → **Archived campaigns**.
  2. Download each candidate PDF from the Repository view and save it to approved external archival storage (e.g., SharePoint / Drive).
  3. Verify the exported file opens cleanly and matches the expected page count/content, and optionally save the external HTTPS link back in the Repository.
  4. Mark any file that must stay in Flow Pro as **Retained**, then select verified files for **Move to trash** (and later **Permanently purge** after confirmation).
  5. Click **Reconcile with bucket** to confirm live/trash counters match stored objects.
