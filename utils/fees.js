// Works out paid / pending / status for one student in one class.
function feeInfo(fee, paid) {
  const f = Number(fee) || 0;
  const p = Number(paid) || 0;
  const pending = Math.max(f - p, 0);
  let status = 'unpaid';
  if (f > 0 && p >= f) status = 'paid';
  else if (p > 0) status = 'part';
  else if (f === 0) status = 'nofee';
  return { fee: f, paid: p, pending, status };
}
const inr = (n) => '₹' + (Number(n) || 0).toLocaleString('en-IN');
module.exports = { feeInfo, inr };
