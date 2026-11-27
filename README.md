# Financial Forms Management System (Supabase + Vercel edition)

Editable HTML versions of the nine accounting forms: Purchase Order, Purchase Request, Supplies Ledger
Card, Stock Card, Liquidation Report, General Ledger, Journal Entry Voucher, Disbursement Voucher and
Subsidiary Ledger. Built with HTML, CSS, vanilla JavaScript, Node.js and Express.

This edition stores its data in **Supabase** and is published on **Vercel**. It connects to Supabase with your
**Project URL + secret key** (no database password or connection string). The feature set is the same as the
original XAMPP/MySQL version, plus a sign-in prompt so the public site is not open to everyone.

---

## Deploy online (about 15 minutes)

### 1. Create the database in Supabase
1. Sign in at <https://supabase.com> and click **New project**. Choose a name and a region near you, and set
   a database password (you will not need it again for this app, but keep it somewhere safe).
2. When the project is ready, open **SQL Editor → New query**.
3. Open `database/supabase_schema.sql` from this folder, copy everything into the editor, and click **Run**.
   You should see "Success". Under **Table Editor** you will now see `documents`, `subsidiary_ledger`,
   `disbursement_voucher` and `activity_logs`.
   (The script is safe to run again; it never deletes data.)

### 2. Copy your Supabase URL and secret key
1. **Project URL:** looks like `https://abcdefghijklmnop.supabase.co` (your project reference + `.supabase.co`).
   It is shown in **Project Settings → Data API** (and in the project's Connect window).
2. **Secret key:** open **Project Settings → API Keys**. Copy the **Secret key** (starts with `sb_secret_`; click the
   eye icon to reveal it). If your project shows the older key style, use the **service_role** key from the
   "Legacy API keys" tab.

> **Use the secret key, not the publishable / anon key.** The schema deliberately blocks the publishable key
> from reading anything, so the app would show "Offline" with it. The secret key can read and write
> everything: keep it only in Vercel's environment variables. **Never** paste it into the web page code, send
> it in chat, or commit it to GitHub. If it leaks, create a new one in the same API Keys page.

### 3. Put the project on GitHub
Create a new (private) GitHub repository and upload this folder's contents to it. The `.gitignore` already keeps
`node_modules` and `.env` out. Do **not** commit a `.env` file.

### 4. Deploy on Vercel
1. Sign in at <https://vercel.com> and click **Add New → Project**, then import your GitHub repository.
2. Leave **Framework Preset** as **Other**. Leave the build and output settings empty.
3. Open **Environment Variables** and add:

   | Name | Value |
   |------|-------|
   | `SUPABASE_URL` | your Project URL from step 2 |
   | `SUPABASE_SECRET_KEY` | your secret key from step 2 |
   | `APP_USERS` | `yourname:a-strong-password` (add more people as `alice:pw1,bob:pw2`) |
   | `APP_TIMEZONE` | `Asia/Manila` (optional; used for documents that have no date) |

4. Click **Deploy**. When it finishes, open the Vercel URL. Your browser asks for a username and password
   (from `APP_USERS`). The dashboard should show **Database: Connected**.

To change a password or key later: edit it in Vercel → Settings → Environment Variables, then **Redeploy**.

> **Why a sign-in?** The original app had no login. On a public URL that would let anyone read and edit your
> financial documents. If `APP_USERS` is missing, the Vercel site deliberately shows a "not configured" message
> instead of opening up. The username a person signs in with is saved in each document's history.
> It is a shared-password gate, not per-user roles: everyone who can sign in can do everything,
> including approving.

### If something goes wrong
The dashboard's database status and the Vercel logs (Deployments → latest → Logs) show the reason.

| Message / symptom | Likely cause |
|---------|--------------|
| "This site is not configured yet" | `APP_USERS` is not set in Vercel. Add it and redeploy. |
| `SUPABASE_URL is not set` / `SUPABASE_SECRET_KEY is not set` | Missing environment variable. Add it and redeploy. |
| "holds the publishable key" / "holds the anon key" | You pasted the wrong key. Use the secret / service_role key. |
| "Could not find the function … Did you run database/supabase_schema.sql" | The SQL in step 1 was not run, or was run in a different Supabase project. Run it, then try again. |
| "permission denied" or "Invalid API key" | The key belongs to a different project than the URL, or was regenerated. Copy both again from the same project. |
| Page loads but is unstyled or logos are missing | Check that `vercel.json` was uploaded to the repository root. |

---

## Run it on your own computer
1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and fill in `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (you can use the same
   Supabase project). Leave `APP_USERS` empty to skip the sign-in prompt locally.
4. Run `npm start` and open <http://localhost:3000>.
5. `npm test` runs the automated tests (they do not need a database).

---

## What changed from the MySQL version
- The server now talks to Supabase through its API using `@supabase/supabase-js`, instead of `mysql2`.
  Each save, status change and report runs as a **database function** defined in `database/supabase_schema.sql`,
  so multi-table saves are all-or-nothing. The screens and the app's own API are unchanged.
- `database/supabase_schema.sql` replaces the MySQL schema and its migration. The unused `users` table was dropped.
- **Locked down by default:** Row Level Security is on and public access is removed from every table and function,
  so the publishable key cannot read or change anything. Only the server, holding the secret key, can.
- `api/index.js` and `vercel.json` run the Express app as a Vercel function; `backend/server.js` is for local use.
- `backend/auth.js` adds the sign-in prompt. `cors` was removed (the page and the API share one address).
- Timestamps are shown in the viewer's local time.
- Saving a document with no real changes now reports "no values" changed, instead of listing every nested field.

## Included features
- Analytics dashboard, document list with search and filters, and filterable reports with CSV export.
- Create, save, edit drafts; Draft → For Review → Approved → Completed workflow; archive and restore.
- Document history for creates, edits and status changes.
- Server-side checks: non-negative amounts, two-decimal precision, voucher totals, ledger balances,
  and balanced journal and disbursement entries.
- Print and Save as PDF with paper sizes (A0–A6, Letter, Legal, Tabloid, Executive) and orientation.

## Still to be aware of
- The layouts follow the supplied screenshots as closely as practical; compare them with your instructor's
  originals before submission.
- Approvals are not role-based: anyone with a sign-in can approve. Add per-user roles before using this as a real approval system.
- Archived documents are kept, never permanently deleted.
