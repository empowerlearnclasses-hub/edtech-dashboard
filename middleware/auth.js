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

// ---------- Classes & joinees permissions ----------
// Admin always has everything. For staff, "edit" automatically includes "view".
const isAdmin = (u) => !!u && u.role === 'admin';
function canViewClasses(u) { return isAdmin(u) || (!!u && !!(u.perm_view_classes || u.perm_edit_classes)); }
function canEditClasses(u) { return isAdmin(u) || (!!u && !!u.perm_edit_classes); }
function canViewJoinees(u) { return isAdmin(u) || (!!u && !!(u.perm_view_joinees || u.perm_edit_joinees)); }
function canEditJoinees(u) { return isAdmin(u) || (!!u && !!u.perm_edit_joinees); }
function canExportJoinees(u) { return isAdmin(u) || (!!u && !!u.perm_export_joinees); }
function ownClassesOnly(u) { return !isAdmin(u) && !!u && !!u.perm_own_classes_only; }
function canSeeClass(u, cls) {
  if (!canViewClasses(u)) return false;
  return !ownClassesOnly(u) || cls.staff_id === u.id;
}

function guard(check, message) {
  return (req, res, next) => {
    if (!check(req.session.user)) {
      return res.status(403).render('error', { message, user: req.session.user });
    }
    next();
  };
}
const requireViewClasses = guard(canViewClasses, 'You do not have permission to view classes.');
const requireEditClasses = guard(canEditClasses, 'You do not have permission to create or change classes.');
const requireEditJoinees = guard(canEditJoinees, 'You do not have permission to add or change joinees.');
const requireExportJoinees = guard((u) => canExportJoinees(u) && canViewJoinees(u), 'You do not have permission to export joinees.');

module.exports = {
  requireLogin, requireAdmin, PERM_FIELDS,
  canViewClasses, canEditClasses, canViewJoinees, canEditJoinees, canExportJoinees, ownClassesOnly, canSeeClass,
  requireViewClasses, requireEditClasses, requireEditJoinees, requireExportJoinees,
};
