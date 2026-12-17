// Keep the patient ID and MR on the shared record. Explicit nulls and false
// values in a visit must override the corresponding patient values.
export function visitDetails(patient) {
  const { id: _id, mr_number: _mr, ...details } = patient;
  return details;
}

export function withVisitDetails(order) {
  if (!order.visit_details || !order.patients) return order;
  return {
    ...order,
    patients: { ...order.patients, ...visitDetails(order.visit_details) },
  };
}

// Keep older installations readable while the additive migration is pending.
export async function readVisits(query) {
  const result = await query('visit_details,');
  if (result.error?.message?.includes('visit_details')) return query('');
  return result;
}
