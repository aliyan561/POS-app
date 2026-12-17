import { unitDiscount } from '../utils/lab';

export default function TestDiscount({ item, onChange }) {
  const percent = item.discountType === 'percentage';
  const max = percent ? 100 : Number(item.price_pkr);
  return (
    <div className="test-discount">
      <div className="summary-row">
        <span>Discount per test</span>
        <select className="form-control" aria-label="Test discount type"
          value={item.discountType || 'amount'}
          onChange={e => onChange({ discountType: e.target.value })}>
          <option value="amount">Rs</option>
          <option value="percentage">%</option>
        </select>
        <input className="form-control" aria-label="Test discount" type="number"
          min="0" max={max} step={percent ? 'any' : 1} placeholder="0"
          value={item.discount ?? ''} onChange={e => onChange({ discount: e.target.value })} />
      </div>
      {!Number.isFinite(unitDiscount(item)) && <small role="alert">Enter {percent ? '0–100%' : `whole rupees from 0 to ${max}`}.</small>}
    </div>
  );
}
