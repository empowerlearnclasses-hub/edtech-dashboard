const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const methodOverride = require('method-override');
const path = require('path');
require('dotenv').config();

const { pool, initSchema } = require('./db/database');
const db = require('./db/database');
const { requireLogin, canViewClasses, canViewStudents, canDaily } = require('./middleware/auth');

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
// The logged-in user is re-read from the database on every request, so a deactivated
// account is logged out straight away and changed permissions apply immediately.
app.use(async (req, res, next) => {
  try {
    if (req.session.user) {
      const fresh = await db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(req.session.user.id);
      if (!fresh) {
        return req.session.destroy(() => res.redirect('/login'));
      }
      req.session.user = Object.assign({}, req.session.user, {
        name: fresh.name, role: fresh.role, designation: fresh.designation,
        perm_view_classes: fresh.perm_view_classes, perm_edit_classes: fresh.perm_edit_classes,
        perm_view_joinees: fresh.perm_view_joinees, perm_edit_joinees: fresh.perm_edit_joinees,
        perm_own_classes_only: fresh.perm_own_classes_only, perm_export_joinees: fresh.perm_export_joinees,
        perm_view_students: fresh.perm_view_students, perm_edit_students: fresh.perm_edit_students, perm_manage_fees: fresh.perm_manage_fees, perm_daily_updates: fresh.perm_daily_updates,
      });
    }
    res.locals.currentUser = req.session.user || null;
    next();
  } catch (err) { next(err); }
});

app.use('/', require('./routes/auth'));
app.use('/classes', require('./routes/classes'));
app.use('/students', require('./routes/students'));
app.use('/fees', require('./routes/fees'));
app.use('/daily', require('./routes/daily'));
app.use('/staff', require('./routes/staff'));
app.use('/settings', require('./routes/settings'));

// ---------- HOME ----------
// Everyone who can see classes lands on Classes; other staff land on a simple welcome page.
app.get('/', requireLogin, (req, res) => {
  const user = req.session.user;
  if (canViewClasses(user)) return res.redirect('/classes');
  if (canViewStudents(user)) return res.redirect('/students');
  if (canDaily(user)) return res.redirect('/daily');
  if (user.role === 'admin') return res.redirect('/settings/company');
  res.render('home', { user });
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
