// Middleware helpers for authentication and permission checks

// The per-staff permission switches stored on each staff record.
const PERM_FIELDS = [
  'perm_view_classes',
  'perm_edit_classes',
  'perm_view_joinees',
  'perm_edit_joinees',
  'perm_own_classes_only',
  'perm_export_joinees',
];

function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') {
    return res.status(403).render('error', { message: 'Admin access only.', user: req.session.user });
  }
  next();
}

module.exports = { requireLogin, requireAdmin, PERM_FIELDS };
