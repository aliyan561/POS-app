import { format, isSameDay, isSameWeek, parseISO } from 'date-fns';

const clinicClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

// Represent Karachi calendar fields locally for date-fns filtering and chart labels.
export function analyticsDate(value = new Date()) {
  const parts = Object.fromEntries(clinicClock.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return parseISO(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`);
}

export function matchesAnalyticsDate(value, filter, month, now = new Date()) {
  if (filter === 'all') return true;
  const date = analyticsDate(value);
  const today = analyticsDate(now);
  if (filter === 'daily') return isSameDay(date, today);
  if (filter === 'weekly') return isSameWeek(date, today, { weekStartsOn: 1 });
  return !month || format(date, 'yyyy-MM') === month;
}

export async function fetchAnalyticsOrders(client) {
  const orders = [];
  // Explicit pages avoid silently truncating analytics at the API row limit.
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('orders').select(`
      id, order_date, final_total_pkr, discount_applied_pkr,
      patients ( id ),
      order_items ( quantity, service_id, services ( price_pkr ) )
    `).order('order_date', { ascending: true }).order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    orders.push(...(data || []));
    if (!data || data.length < pageSize) return orders;
  }
}
