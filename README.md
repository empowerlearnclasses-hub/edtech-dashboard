# Empower Learn

A minimal Node.js app with an admin login and a Company Settings page (name, address, contact details, logo).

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

The first start creates the tables and the default admin account automatically. Only the admin account can sign in.

## Project structure

```
server.js           Entry point
db/database.js      Postgres schema and default admin
middleware/auth.js  Login and admin checks
routes/             auth, settings
views/              Pages (EJS)
public/css/         Styles
```
