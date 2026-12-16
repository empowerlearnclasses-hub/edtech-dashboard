const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const methodOverride = require('method-override');
const path = require('path');
require('dotenv').config();

const { pool, initSchema } = require('./db/database');
const db = require('./db/database');
const { requireLogin, canViewBatches } = require('./middleware/auth');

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

// Make current user AND accurate nav visibility available to every view, on every route —
// not just the dashboard. Without this, pages other than the dashboard were falling back to
// "show the tab unless told not to," which leaked headings for sections a person can't
// actually open. This is computed once per request so nothing has to remember to pass it.
app.use(async (req, res, next) => {
  const user = req.session.user || null;
  res.locals.currentUser = user;
  if (user) {
    const isFacultyOnAnyBatch = !!(await db.prepare('SELECT 1 FROM batches WHERE faculty_id = ? LIMIT 1').get(user.id));
    res.locals.navShowBatches = canViewBatches(user) || isFacultyOnAnyBatch;
  }
  next();
});

app.use('/', require('./routes/auth'));
app.use('/users', require('./routes/users'));
app.use('/batches', require('./routes/batches'));
app.use('/courses', require('./routes/courses'));
app.use('/settings', require('./routes/settings'));

// ---------- HOME ----------
// There is no Dashboard any more — after login, everyone lands on Batches. A Faculty
// account that teaches exactly one batch goes straight to that batch's calendar.
app.get('/', requireLogin, async (req, res) => {
  const user = req.session.user;
  if (user.role === 'faculty') {
    const myBatches = await db.prepare('SELECT id FROM batches WHERE faculty_id = ?').all(user.id);
    if (myBatches.length === 1) return res.redirect('/batches/' + myBatches[0].id);
  }
  res.redirect('/batches');
});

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
