const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const methodOverride = require('method-override');
const path = require('path');
require('dotenv').config();

const { pool, initSchema } = require('./db/database');
const db = require('./db/database');
const { requireLogin } = require('./middleware/auth');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Shared label for displaying a role — the underlying role value stays 'sales_staff'
// everywhere in the code/DB; only what's shown to people changes.
app.locals.roleLabel = (role) => {
  const labels = { admin: 'Admin', sales_staff: 'Sales Team', staff: 'Staff', faculty: 'Faculty' };
  return labels[role] || role;
};

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
app.use(express.static(path.join(__dirname, 'public')));
// Served explicitly (not just via the public/ static mount above) so a hosted deployment
// can point UPLOAD_DIR at a persistent volume outside public/ and uploaded logos/QR codes
// still resolve at the same /uploads/... URLs the app already uses.
app.use('/uploads', express.static(process.env.UPLOAD_DIR || path.join(__dirname, 'public', 'uploads')));

app.use(session({
  // Sessions live in Postgres too now (connect-pg-simple auto-creates its own "session"
  // table on first use) — this means logins survive a redeploy the same way the rest of
  // the app's data does, instead of resetting every time the container restarts.
  store: new pgSession({ pool, tableName: 'session', createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || 'edtech-dashboard-local-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 8 * 60 * 60 * 1000 }, // 8 hour session
}));

// Make the current user available to every view.
app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  next();
});

app.use('/', require('./routes/auth'));
app.use('/settings', require('./routes/settings'));

// ---------- HOME ----------
// The only page behind the login is Company Settings.
app.get('/', requireLogin, (req, res) => res.redirect('/settings/company'));

app.use((req, res) => {
  res.status(404).render('error', { message: 'Page not found.', user: req.session.user });
});

(async () => {
  try {
    await initSchema();
    app.listen(PORT, () => {
      console.log(`\nEdTech Dashboard running at http://localhost:${PORT}\n`);
    });
  } catch (err) {
    console.error('Failed to start: could not initialize the database.', err.message);
    process.exit(1);
  }
})();
