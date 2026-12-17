// Duplicate checks shared by the Student Master and the "add student to class" page.
const db = require('../db/database');

// Phone numbers are compared by digits only, so "99910 12345" and "9991012345" count as the same.
async function phoneClash(phone, exceptId) {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return null;
  return db.prepare(`
    SELECT id, name, phone FROM students
    WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = ? AND id <> ?
    LIMIT 1
  `).get(digits, exceptId || 0);
}

// Students that already have the same name (ignoring capitals and extra spaces).
async function nameMatches(name, exceptId) {
  const n = (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!n) return [];
  return db.prepare(`
    SELECT id, name, phone, email, place FROM students
    WHERE LOWER(regexp_replace(TRIM(name), '\\s+', ' ', 'g')) = ? AND id <> ?
    ORDER BY id LIMIT 10
  `).all(n, exceptId || 0);
}

module.exports = { phoneClash, nameMatches };
