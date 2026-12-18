// Rupees with paise when there are any: ₹160, ₹41.04, ₹1,338.50.
export const rs = (n) => { const v = Number(n || 0); return `₹${v.toLocaleString('en-IN', Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; };
