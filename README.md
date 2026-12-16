# Empower Learn — Batch Calendar

A small Node.js app for managing batches: class schedules, Working / Leave / Holiday days, Zoom links, and class and recording status. Login accounts are role-based (Admin, Sales Team, Staff, Faculty).

Menu: **Batches**, **Staff & Access** (Admin only), **Settings** (Admin only).

## Requirements

- Node.js 22 or later.
- A Postgres database (built for Supabase). See `DEPLOYMENT.md` for setup and free hosting on Render.

## Run locally

1. Copy `.env.example` to `.env` and set `DATABASE_URL`.
2. In this folder run:

```bash
npm install
npm start
```

3. Open http://localhost:4500 and log in with `admin` / `admin123`, then change the password (top-right, *Password*).

The first start creates the tables and the default admin account automatically.

## Access

- **Admin** — everything, including Staff & Access and Settings.
- **Sales Team** — automatic View on every batch calendar (to copy Zoom links).
- **Staff** — Batch View/Edit and Course edit, as ticked by the Admin.
- **Faculty** — sees only the calendar of the batch(es) they are set as Faculty on.

Batch Edit lets an account create batches, change the schedule, add Zoom links, and mark classes done and recordings uploaded.

## Batches

Each batch has a name, start and end date and an optional Faculty. Every day in the range starts as Working; mark days as Leave or Holiday, add a Zoom link (Working days only), and mark "Class done" and "Recording uploaded" separately.

## Project structure

```
server.js           Entry point
db/database.js      Postgres schema and default admin
middleware/auth.js  Access checks
routes/             auth, users, batches, courses, settings
views/              Pages (EJS)
public/css/         Styles
```
