const timeZone = 'Asia/Karachi';
const inputFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const displayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone, day: '2-digit', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

export function localTimeInput(timestamp) {
  if (!timestamp) return '';
  return inputFormat.format(new Date(timestamp)).replace(' ', 'T');
}

export function collectionNow() {
  return localTimeInput(new Date());
}

export function reportingTimestamp(value) {
  if (!value) return null;
  const date = new Date(value + '+05:00');
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function collectionTimestamp(value) {
  const timestamp = reportingTimestamp(value);
  return timestamp && Date.parse(timestamp) <= Date.now() ? timestamp : null;
}

export function reportingDate(item) {
  if (item.reporting_at) return displayFormat.format(new Date(item.reporting_at));
  return item.is_lab || item.unit_discount_pkr != null ? 'Pending' : '';
}

export function sampleDetails(timestamp) {
  return timestamp ? `Collection Date & Time: ${displayFormat.format(new Date(timestamp))}` : '';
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
