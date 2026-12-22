# Office Work Tracker

Personal Office Work Tracker built with vanilla HTML, CSS, JavaScript, and Supabase (Postgres + Auth + JS SDK). No frameworks, no build step.

## Features

- **Authentication (Supabase Auth)**: Email + password Sign In, Sign Up, Forgot Password reset flow, persistent sessions across page reloads, and Log Out.
- **Meeting Tracker**:
  - Log meetings/activities with extensible `activity_type` dropdown ("Add new type").
  - Client-side validation (`end_time > start_time`) and automatic `duration` calculation (stored in minutes).
  - Sortable log table with inline Edit and Delete (with confirmation).
  - Daily Summary panel + Weekly (Mon–Sun) horizontal bar breakdown.
  - Export (CSV, Excel `.xlsx`, PDF) and Import (CSV, Excel `.xlsx`/`.xls`, PDF).
- **Working Time Tracker**:
  - Log daily work with `location` (`Office` / `WFH`), `check_in`, `check_out`, `break_minutes`, `task_title`, `description`, `status`, and `remarks`.
  - Auto-computed read-only `day`, `total_hrs`, and `net_hrs`.
  - Filterable by Location and Status, sortable by Date, with inline Edit and Delete (with confirmation).
  - Auto-generated Weekly Summary (per-day Office/WFH/Combined net hours, breaks, task counts by status).
  - Auto-generated Monthly Report KPI table (Days Logged, Total Net Hours, Tasks Completed, Tasks Pending, Total Break Hrs, Avg Net Hrs/Day split by Office / WFH / Combined).
  - Export (CSV, Excel `.xlsx`, PDF) and Import (CSV, Excel `.xlsx`/`.xls`, PDF).
- **Reminder (Scheduled Email & Browser Alerts)**:
  - Schedule one-time or recurring (`Daily`, `Weekdays`, `Weekly`) reminders with manual `Date`, `Time` (hour & minute), and `Remind Before (min)` offset for Meeting Tracker, Working Time Tracker, or Both.
  - Inline Edit, Pause/Resume, and Delete (with confirmation), plus live browser notifications while open.
  - Automated email delivery via GitHub Actions cron (`.github/workflows/reminders.yml`) using Gmail/SMTP or Resend, or via the optional Supabase Edge Function (`supabase/functions/send-reminders`).
- **UI**: Light-only "Sunlit Architectural Ledger" theme with smooth scrolling, touch-friendly targets, and responsive desktop & mobile layout.

## Setup Instructions

1. **Create a Supabase Project**:
   - Go to [supabase.com](https://supabase.com) and create a new project.
2. **Run the Database Schema**:
   - Open the **SQL Editor** in your Supabase dashboard.
   - Copy and run the contents of `supabase/schema.sql`.
   - This creates the `meetings`, `work_log`, and `reminders` tables and enables **Row Level Security (RLS)** so only the authenticated owner (`auth.uid() = user_id`) can read or write their rows.
3. **Configure Credentials**:
   - Copy `.env.example` to `.env` (or `js/config.example.js` to `js/config.js`) — both `.env` and `js/config.js` are gitignored so your project URL and key are never pushed to GitHub.
   - Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `.env` to your project's URL and `anon` public key (found in **Project Settings -> API**).
   - Run `node scripts/sync-env.js` to generate `js/config.js` from `.env` (recommended, as it works across `file://`, `npx serve`, Live Server, and all static servers; if `js/config.js` is not generated, `auth.js` will also attempt to fetch `.env` directly when served by a server that allows dotfiles such as `python -m http.server 8080`).
4. **Configure Auth Redirect URL (for Password Reset)**:
   - In Supabase Dashboard -> **Authentication -> URL Configuration**, add your local URL (e.g. `http://localhost:5500` or `http://127.0.0.1:8080`) to **Redirect URLs**.
5. **Run Locally**:
   - Serve the folder with any static HTTP server, for example:
     ```bash
     npx serve .
     # or
     python -m http.server 8080
     ```
   - Open the URL in your browser and use **Sign Up** to create your personal account.

## Deploying to GitHub Pages

1. In your GitHub repository, go to **Settings -> Pages** and set **Source** to **GitHub Actions**.
2. Go to **Settings -> Secrets and variables -> Actions** and add two repository secrets (using the values from your `.env`):
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
3. In Supabase Dashboard -> **Authentication -> URL Configuration**, add your GitHub Pages URL (e.g. `https://<username>.github.io/<repo>/`) to **Site URL** / **Redirect URLs**.
4. Push to `main` (or `master`) — `.github/workflows/deploy.yml` generates `js/config.js` from those secrets during build and deploys to GitHub Pages without exposing `.env` or `js/config.js` in GitHub.

### Enabling Reminder Emails (GitHub Actions)

`.github/workflows/reminders.yml` checks `public.reminders` every 5 minutes and sends due reminder emails. Add these Repository Secrets under **Settings -> Secrets and variables -> Actions**:
- `SUPABASE_SERVICE_ROLE_KEY` (found in Supabase Dashboard -> **Project Settings -> API Keys**: either create/copy a **Secret key** starting with `sb_secret_...`, or copy `service_role` under the **Legacy anon, service_role API keys** tab)
- Email provider (choose one):
  - **Gmail / SMTP**: `SMTP_USER` (your Gmail address) and `SMTP_PASS` (a 16-character Gmail App Password; optionally `SMTP_HOST` / `SMTP_PORT` for non-Gmail SMTP)
  - **Resend**: `RESEND_API_KEY` (and optionally `REMINDER_FROM_EMAIL`)

## Import / Export Formats (CSV, Excel, PDF)

Both pages support exporting the current filtered view to **CSV (`.csv`)**, **Excel (`.xlsx`)**, or **PDF (`.pdf`)**, and importing from **CSV**, **Excel (`.xlsx` / `.xls`)**, or **tabular PDF (`.pdf`)** using the same column order:

- **Meetings CSV** (`date,activity_type,description,start_time,end_time,duration`):
  - `date`: `YYYY-MM-DD`
  - `start_time` / `end_time`: `HH:MM` (24-hour)
  - `duration`: minutes (recomputed from `start_time` and `end_time` on import)
- **Work Log CSV** (`date,day,location,check_in,check_out,break_minutes,total_hrs,net_hrs,task_title,description,status,remarks`):
  - `date`: `YYYY-MM-DD`
  - `location`: `Office` or `WFH`
  - `check_in` / `check_out`: `HH:MM` (24-hour)
  - `break_minutes`: integer >= 0
  - `day`, `total_hrs`, `net_hrs`: recomputed automatically on import
  - `status`: `Completed`, `In Progress`, `Pending`, `Cancelled`, or `Deferred`
