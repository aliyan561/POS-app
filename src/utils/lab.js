const timeZone = 'Asia/Karachi';
const inputFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const displayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone, day: '2-digit', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

export function collectionNow() {
  return inputFormat.format(new Date()).replace(' ', 'T');
}

export function collectionTimestamp(value) {
  if (!value) return null;
  const date = new Date(value + '+05:00');
  return Number.isFinite(date.getTime()) && date <= new Date() ? date.toISOString() : null;
}

export function sampleDetails(timestamp) {
  return timestamp ? `Sample received: ${displayFormat.format(new Date(timestamp))}` : '';
}

export function discountDetails(item) {
  return item.unit_discount_pkr ? `Discount: Rs ${item.unit_discount_pkr * item.quantity}` : '';
}

export function unitDiscount(item) {
  const value = Number(item.discount || 0);
  const percent = item.discountType === 'percentage';
  if (value < 0 || value > (percent ? 100 : item.price_pkr)) return NaN;
  const amount = percent ? Math.round(item.price_pkr * value / 100) : value;
  return Number.isSafeInteger(amount) ? amount : NaN;
}
