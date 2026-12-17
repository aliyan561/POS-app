import { useState } from 'react';
import { supabase } from '../supabase';
import { localTimeInput, reportingDate, reportingTimestamp } from '../utils/lab';

export function ReportingLine({ item }) {
  const time = reportingDate(item);
  return time ? <div style={{ fontSize: '12px', whiteSpace: 'normal' }}><strong>Reporting Date &amp; Time</strong><br />{time}</div> : null;
}

export function ReportingEditor({ item, order, editable, onSaved }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const timestamp = reportingTimestamp(draft);
  const tooEarly = timestamp && Date.parse(timestamp) < Date.parse(order.sample_collected_at);

  async function save() {
    if (!timestamp || tooEarly || saving) return;
    setSaving(true);
    setError('');
    try {
      let query = supabase.from('order_items').update({ reporting_at: timestamp })
        .eq('order_id', order.id).eq('service_id', item.service_id);
      if (item.id != null) query = query.eq('id', item.id);
      const { data, error } = await query.select('reporting_at').single();
      if (error) throw error;
      onSaved(data.reporting_at);
      setDraft(null);
    } catch (err) {
      setError(err.message?.includes('reporting_at')
        ? 'Reporting time storage is unavailable. Check the lab migration.'
        : 'Could not save. Check your connection and permission to update this visit.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="reporting-editor">
      {draft === null ? (
        <>
          <span>Reporting Date &amp; Time<br /><strong>{reportingDate(item)}</strong></span>
          {editable && <button className="btn btn-outline" onClick={() => setDraft(localTimeInput(item.reporting_at))}>
            {item.reporting_at ? 'Edit time' : 'Set time'}
          </button>}
        </>
      ) : (
        <>
          <label>Reporting Date &amp; Time
            <input type="datetime-local" className="form-control" value={draft} disabled={saving}
              min={localTimeInput(order.sample_collected_at)} onChange={e => setDraft(e.target.value)} />
          </label>
          <button className="btn btn-primary" disabled={!timestamp || tooEarly || saving} onClick={save}>
            {saving ? 'Saving…' : 'Save time'}
          </button>
          <button className="btn btn-outline" disabled={saving} onClick={() => { setDraft(null); setError(''); }}>Cancel</button>
          {(tooEarly || error) && <small role="alert">{tooEarly ? 'Reporting cannot be before collection.' : error}</small>}
        </>
      )}
    </div>
  );
}
