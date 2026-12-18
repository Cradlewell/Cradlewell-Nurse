// The bill photo that was just refused on Travel allowance, handed to the request screen so she does not add it again.
// { date, uri, file: { name, data } }; taken once.
let held = null;
export const holdBill = (photo) => { held = photo; };
export const takeBill = (date) => { const p = held?.date === date ? held : null; held = null; return p; };
