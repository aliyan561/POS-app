import { visitDetails } from '../utils/visits';
import { ReportingLine } from '../components/ReportingTime';
import TestDiscount from '../components/TestDiscount';
import { collectionNow, collectionTimestamp, reportingTimestamp, sampleDetails, discountDetails, unitDiscount } from '../utils/lab';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '../supabase';
import { Plus, Minus, Trash2, Printer, Edit2, X, ChevronRight, Search, CreditCard, Banknote, Tag } from 'lucide-react';
import './PosPage.css';
import logoImg from '../../assets/with-text-logo.png';
import { useAuth } from '../auth';
import PatientLabel from '../components/PatientLabel';

export default function PosPage() {
  const { role } = useAuth();
  const [services, setServices] = useState([]);
  const [basketItems, setBasket] = useState([]);
  const [labMode, setLabMode] = useState(false);
  const [collectionTime, setCollectionTime] = useState('');
  const basket = basketItems.map(item => ({
    ...item,
    reporting_at: item.is_lab ? reportingTimestamp(item.reportingTime) : null,
    unit_discount_pkr: item.is_lab ? unitDiscount(item) : 0,
  }));
  const hasLab = basket.some(item => item.is_lab);
  const collectedAt = hasLab ? collectionTimestamp(collectionTime) : null;
  const validItems = basket.every(item => !item.is_lab || (
    Number.isFinite(item.unit_discount_pkr) && collectedAt && item.reporting_at &&
    Date.parse(item.reporting_at) >= Date.parse(collectedAt)
  ));
  const [patient, setPatient] = useState({ salutation: '', name: '', phone_number: '', visit_description: '', age: '', gender: '', referred_by: '', hospital: '', department: '', film: false, image: false, report: false, history: '' });
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [patientSearchMode, setPatientSearchMode] = useState('mr');
  const [patientSearch, setPatientSearch] = useState('');
  const [patientResults, setPatientResults] = useState([]);
  const [patientSearchMessage, setPatientSearchMessage] = useState('');
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const patientSearchRequest = useRef(0);
  const [phoneError, setPhoneError] = useState('');
  const [paidInput, setPaidInput] = useState('');
  const [discountValue, setDiscountValue] = useState('');
  const [discountType, setDiscountType] = useState('amount');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingServices, setIsLoadingServices] = useState(true);
  const [orderSuccess, setOrderSuccess] = useState(false);
  const [receiptId, setReceiptId] = useState(null);
  const [printMode, setPrintMode] = useState('both'); // 'both', 'original', 'token'
  const [labelPrintMode, setLabelPrintMode] = useState(false);

  // Service Modals State
  const [isAddServiceModalOpen, setIsAddServiceModalOpen] = useState(false);
  const [isEditServiceModalOpen, setIsEditServiceModalOpen] = useState(false);
  const [editingService, setEditingService] = useState(null);
  const [serviceForm, setServiceForm] = useState({ service_name: '', price_pkr: '', parent_id: '' });
  const addingLab = isAddServiceModalOpen && serviceForm.is_lab;
  const [isServiceSubmitting, setIsServiceSubmitting] = useState(false);

  // Sub-type Selection Modal State
  const [subTypeModalOpen, setSubTypeModalOpen] = useState(false);
  const [selectedParentService, setSelectedParentService] = useState(null);
  const [serviceSearch, setServiceSearch] = useState('');
  const [referredBySuggestions, setReferredBySuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  useEffect(() => {
    fetchServices();
    fetchReferredBySuggestions();
  }, []);

  function clearPatientSearch() {
    patientSearchRequest.current += 1;
    setIsSearchingPatients(false);
    setPatientResults([]);
    setPatientSearchMessage('');
  }

  async function searchPatients() {
    const request = ++patientSearchRequest.current;
    setPatientResults([]);
    setPatientSearchMessage('');
    const value = patientSearch.trim();
    const mr = value.replace(/^MR[\s-]*/i, '');
    let phone = value.replace(/[^\d]/g, '');
    if (phone.startsWith('92') && phone.length === 12) phone = '0' + phone.slice(2);
    if (patientSearchMode === 'mr' ? !/^\d+$/.test(mr) : !/^03\d{9}$/.test(phone)) {
      setIsSearchingPatients(false);
      setPatientSearchMessage(patientSearchMode === 'mr' ? 'Enter a valid MR number, e.g. MR-1001.' : 'Enter a complete mobile number, e.g. 0300-1234567.');
      return;
    }
    setIsSearchingPatients(true);
    try {
      let query = supabase.from('patients').select('*, orders(visit_details)')
        .order('order_date', { referencedTable: 'orders', ascending: false })
        .limit(1, { referencedTable: 'orders' });
      query = patientSearchMode === 'mr'
        ? query.eq('mr_number', mr)
        : query.in('phone_number', [phone, phone.slice(0, 4) + '-' + phone.slice(4), '+92' + phone.slice(1), '92' + phone.slice(1)]);
      const { data, error } = await query.order('mr_number', { ascending: false }).limit(50);
      if (request !== patientSearchRequest.current) return;
      if (error) throw error;
      setPatientResults((data || []).map(({ orders, ...record }) => ({
        ...record, ...visitDetails(orders?.[0]?.visit_details || {}),
      })));
      setPatientSearchMessage(data?.length ? 'Select a patient below to load their details.' : 'No patient found. You can enter a new patient below.');
    } catch {
      if (request === patientSearchRequest.current) setPatientSearchMessage('Patient search failed. Please try again.');
    } finally {
      if (request === patientSearchRequest.current) setIsSearchingPatients(false);
    }
  }

  function selectExistingPatient(record) {
    clearPatientSearch();
    setCollectionTime('');
    setSelectedPatient({ id: record.id, mr_number: record.mr_number });
    let phone = (record.phone_number || '').replace(/\D/g, '');
    if (phone.startsWith('92') && phone.length === 12) phone = '0' + phone.slice(2);
    setPatient(current => ({
      ...current,
      ...Object.fromEntries(['salutation', 'name', 'age', 'gender', 'referred_by', 'hospital', 'department', 'history'].map(key => [key, record[key] ?? ''])),
      phone_number: phone.length === 11 ? phone.slice(0, 4) + '-' + phone.slice(4) : record.phone_number || '',
      visit_description: '', film: false, image: false, report: false,
    }));
    setPhoneError('');
  }

  async function fetchReferredBySuggestions() {
    const { data } = await supabase
      .from('patients')
      .select('referred_by')
      .not('referred_by', 'is', null)
      .neq('referred_by', '');
    if (data) {
      const unique = [...new Set(data.map(r => r.referred_by.trim()).filter(Boolean))].sort();
      setReferredBySuggestions(unique);
    }
  }

  async function fetchServices() {
    setIsLoadingServices(true);
    const { data, error } = await supabase.from('services').select('*').order('price_pkr', { ascending: true });
    if (data) setServices(data);
    if (error) console.error("Error fetching services:", error);
    setIsLoadingServices(false);
  }

  // Handle reliable printing using effect and requestAnimationFrame
  useEffect(() => {
    if (orderSuccess && receiptId) {
      const runPrintSequence = async () => {
        // Step 1: Print Original
        setPrintMode('original');
        
        // Wait for React to render the original receipt only
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        
        window.print();
        
        // Step 2: Ask to print PDC Slip
        if (window.confirm("Original receipt printed. Click OK to print PDC Slip.")) {
          setPrintMode('token');
          // Wait for React to render the token receipt only
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          window.print();
        }
        
        // Step 3: Reset everything
        setPrintMode('both');
        setOrderSuccess(false);
        setReceiptId(null);
        setPatient({ salutation: '', name: '', phone_number: '', visit_description: '', age: '', gender: '', referred_by: '', hospital: '', department: '', film: false, image: false, report: false, history: '' });
        setSelectedPatient(null);
        setPatientSearch('');
        clearPatientSearch();
        setBasket([]);
        setCollectionTime('');
        setServiceSearch('');
        setPaidInput('');
        setDiscountValue('');
        setDiscountType('amount');
        setPaymentMethod('Cash');
        fetchReferredBySuggestions(); // refresh suggestions for any newly-typed name
      };
      
      runPrintSequence();
    }
  }, [orderSuccess, receiptId]);

  const visibleServices = services.filter(s => !!s.is_lab === labMode);
  const parentServices = visibleServices.filter(s => !s.parent_id);

  const filteredParentServices = parentServices.filter(service => {
    if (!serviceSearch.trim()) return true;
    const query = serviceSearch.toLowerCase();
    if (service.service_name.toLowerCase().includes(query)) return true;
    const children = visibleServices.filter(s => s.parent_id === service.id);
    return children.some(c => c.service_name.toLowerCase().includes(query));
  });

  // When searching, also get matching child services to show directly in grid
  const matchingChildServices = serviceSearch.trim() 
    ? visibleServices.filter(s => s.parent_id && s.service_name.toLowerCase().includes(serviceSearch.toLowerCase()))
    : [];

  const handleServiceClick = (service) => {
    const children = visibleServices.filter(s => s.parent_id === service.id);
    if (children.length > 0) {
      setSelectedParentService(service);
      setSubTypeModalOpen(true);
    } else {
      addToBasket(service);
    }
  };

  const addToBasket = (service) => {
    setBasket((prev) => {
      const existing = prev.find(item => item.id === service.id);
      if (existing) {
        return prev.map(item => item.id === service.id ? { ...item, quantity: item.quantity + 1 } : item);
      }
      // If it has a parent, attach the parent name for the basket UI
      let serviceName = service.service_name;
      if (service.parent_id) {
        const parent = services.find(s => s.id === service.parent_id);
        if (parent) serviceName = `${parent.service_name} (${service.service_name})`;
      }
      return [...prev, { ...service, service_name: serviceName, quantity: 1 }];
    });
    setSubTypeModalOpen(false); // Close modal if open
  };

  const updateLabItem = (id, changes) => {
    setBasket(prev => prev.map(item => item.id === id ? { ...item, ...changes } : item));
  };

  const updateQuantity = (id, delta) => {
    setBasket(prev => prev.map(item => {
      if (item.id === id) {
        const newQty = item.quantity + delta;
        return newQty > 0 ? { ...item, quantity: newQty } : item;
      }
      return item;
    }));
  };

  const removeFromBasket = (id) => {
    const next = basketItems.filter(item => item.id !== id);
    if (!next.some(item => item.is_lab)) setCollectionTime('');
    setBasket(next);
  };

  // Service Management Logic
  const handleAddServiceSubmit = async (e) => {
    e.preventDefault();
    if (!serviceForm.service_name.trim() || !serviceForm.price_pkr) return;
    setIsServiceSubmitting(true);
    
    const insertData = {
      service_name: serviceForm.service_name.trim(),
      ...(addingLab && { is_lab: true }),
      price_pkr: Number(serviceForm.price_pkr),
      parent_id: serviceForm.parent_id || null
    };

    const { error } = await supabase.from('services').insert([insertData]);

    setIsServiceSubmitting(false);
    if (error) {
      alert(addingLab ? 'Failed to add lab service. ' + error.message : 'Failed to add service');
      console.error(error);
    } else {
      setServiceSearch('');
      setIsAddServiceModalOpen(false);
      setServiceForm({ service_name: '', price_pkr: '', parent_id: '' });
      fetchServices();
    }
  };

  const openEditModal = (service, e) => {
    e.stopPropagation();
    setEditingService(service);
    setServiceForm({ 
      service_name: service.service_name,
      is_lab: service.is_lab,
      price_pkr: service.price_pkr,
      parent_id: service.parent_id || ''
    });
    setIsEditServiceModalOpen(true);
  };

  const handleEditServiceSubmit = async (e) => {
    e.preventDefault();
    if (!serviceForm.service_name || !serviceForm.price_pkr || !editingService) return;
    setIsServiceSubmitting(true);
    
    const { error } = await supabase.from('services').update({
      service_name: serviceForm.service_name,
      price_pkr: Number(serviceForm.price_pkr),
      parent_id: serviceForm.parent_id || null
    }).eq('id', editingService.id);

    setIsServiceSubmitting(false);
    if (error) {
      alert("Failed to update service");
      console.error(error);
    } else {
      setIsEditServiceModalOpen(false);
      setEditingService(null);
      setServiceForm({ service_name: '', price_pkr: '', parent_id: '' });
      fetchServices();
      
      // Update basket items if edited
      setBasket(prev => prev.map(item => {
        if (item.id === editingService.id) {
          let serviceName = serviceForm.service_name;
          if (serviceForm.parent_id) {
            const parent = services.find(s => s.id === serviceForm.parent_id);
            if (parent) serviceName = `${parent.service_name} (${serviceForm.service_name})`;
          }
          return { ...item, service_name: serviceName, price_pkr: serviceForm.price_pkr };
        }
        return item;
      }));
    }
  };

  const subtotal = basket.reduce((sum, item) => sum + (Number(item.price_pkr) * item.quantity), 0);
  const numericDiscount = Number(discountValue) || 0;
  const testDiscount = basket.reduce((sum, item) => sum + (item.unit_discount_pkr || 0) * item.quantity, 0);
  const remaining = subtotal - testDiscount;
  const extraDiscount = discountType === 'percentage' ? remaining * numericDiscount / 100 : numericDiscount;
  const discountAmount = testDiscount ? testDiscount + Math.min(remaining, Math.round(extraDiscount)) : extraDiscount;
  const finalTotal = Math.max(0, Math.round(subtotal - discountAmount));

  const paidAmount = paidInput === '' ? finalTotal : Number(paidInput);
  const validPayment = Number.isSafeInteger(paidAmount) && paidAmount >= 0 && paidAmount <= finalTotal;
  const balance = finalTotal - paidAmount;

  const handleCheckout = async () => {
    if (!patient.name || basket.length === 0 || !validItems || !validPayment) return;
    
    // Validate Phone Number if provided
    if (patient.phone_number && !/^03\d{2}-\d{7}$/.test(patient.phone_number)) {
      setPhoneError('Please enter a valid 11-digit mobile number (e.g., 0300-1234567)');
      return;
    }
    setPhoneError('');
    setIsSubmitting(true);

    try {
      // Verify storage before inserting a patient, including on normal bookings.
      const { error: setupError } = await supabase.from('orders')
        .select('visit_details', { head: true }).limit(1);
      if (setupError) {
        alert('Visit storage unavailable. Check the connection and run supabase_visit_details_migration.sql before booking.');
        return;
      }
      if (hasLab) {
        const { error } = await supabase.from('order_items').select('reporting_at', { head: true }).limit(1);
        if (error) {
          alert('Cannot verify reporting time storage. Check the connection and lab migration before booking.');
          return;
        }
      }
      const patientPayload = {
          salutation: patient.salutation || null,
          name: patient.name,
          phone_number: patient.phone_number,
          visit_description: patient.visit_description,
          age: patient.age ? Number(patient.age) : null,
          gender: patient.gender || null,
          referred_by: patient.referred_by || null,
          hospital: patient.hospital || null,
          department: patient.department || null,
          film: patient.film,
          image: patient.image,
          report: patient.report,
          history: patient.history || null
      };
      // A repeat visit never updates or replaces the shared MR record.
      let patientData = selectedPatient;
      if (!patientData) {
        const { data, error } = await supabase.from('patients')
          .insert([patientPayload]).select('id, mr_number').single();
        if (error) throw error;
        patientData = data;
      }

      const { data: orderData, error: orderError } = await supabase
        .from('orders')
        .insert([{
          patient_id: patientData.id,
          visit_details: { ...patientPayload, reporting: '' },
          ...(hasLab && { sample_collected_at: collectedAt }),
          discount_applied_pkr: Math.round(discountAmount),
          final_total_pkr: finalTotal,
          paid_amount_pkr: paidAmount,
          payment_method: paymentMethod
        }])
        .select()
        .single();

      if (orderError) throw orderError;

      const orderItems = basket.map(item => ({
        order_id: orderData.id,
        service_id: item.id,
        quantity: item.quantity,
        ...(item.is_lab && {
          reporting_at: item.reporting_at,
          unit_price_pkr: Number(item.price_pkr),
          unit_discount_pkr: item.unit_discount_pkr,
        }),
      }));

      const { error: itemsError } = await supabase.from('order_items').insert(orderItems);
      if (itemsError) {
        // Only remove a newly created patient when rolling back this booking.
        await supabase.from('orders').delete().eq('id', orderData.id);
        if (!selectedPatient) await supabase.from('patients').delete().eq('id', patientData.id);
        throw itemsError;
      }

      const generatedReceiptId = `MR-${patientData.mr_number}`;
      setReceiptId(generatedReceiptId);
      setOrderSuccess(true);
      
    } catch (error) {
      console.error("Checkout failed:", error);
      alert("Failed to process order. Check console for details.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={`pos-layout${labelPrintMode ? ' printing-label' : ''}`}>
      {/* Column 1: Live Receipt Preview */}
      <div className="pos-receipt-col">
        <div className="receipt-preview-wrapper">
          <div id="print-receipt">
            {/* Original Receipt */}
            {(printMode === 'both' || printMode === 'original') && (
              <>
                <div className="receipt-header">
                  <img src={logoImg} alt="Prime Diagnostic Centre Logo" className="receipt-logo" style={{ margin: '0 auto 10px auto', display: 'block', maxWidth: '100%' }} />
                  <h2>Prime Diagnostic Centre</h2>
                  <p>0314-1117447</p>
                  <p><strong>Customer Slip</strong></p>
                </div>
                <div className="receipt-details">
                  <p><strong>MR #:</strong> {receiptId || (selectedPatient ? `MR-${selectedPatient.mr_number}` : 'Pending')}</p>
                  <p><strong>Date:</strong> {new Date().toLocaleString()}</p>
                  {collectedAt && <p><strong>{sampleDetails(collectedAt)}</strong></p>}
                  <p><strong>Patient:</strong> {patient.salutation ? `${patient.salutation} ` : ''}{patient.name || 'N/A'}</p>
                  {(patient.age || patient.gender) && (
                    <p>
                      {patient.age && <span><strong>Age:</strong> {patient.age} &nbsp;&nbsp;</span>}
                      {patient.gender && <span><strong>Gender:</strong> {patient.gender}</span>}
                    </p>
                  )}
                  {patient.phone_number && <p><strong>Phone:</strong> {patient.phone_number}</p>}
                  {patient.referred_by && <p><strong>Referred by:</strong> {patient.referred_by}</p>}
                  {patient.hospital && <p><strong>Hospital:</strong> {patient.hospital}</p>}
                  {patient.department && <p><strong>Dept:</strong> {patient.department}</p>}
                </div>
                <table className="receipt-items">
                  <thead>
                    <tr>
                      <th>Service</th>
                      <th>Qty</th>
                      <th>Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {basket.map((item, idx) => (
                      <tr key={idx}>
                        <td>{item.service_name}<div style={{ whiteSpace: 'pre-line', fontSize: '12px' }}>{discountDetails(item)}</div><ReportingLine item={item} /></td>
                        <td>{item.quantity}</td>
                        <td>Rs {Number(item.price_pkr) * item.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ margin: '10px 0', fontSize: '13px', display: 'flex', gap: '15px', fontWeight: 'bold' }}>
                  <span>{patient.film ? '☑' : '☐'} Film</span>
                  <span>{patient.image ? '☑' : '☐'} Image</span>
                  <span>{patient.report ? '☑' : '☐'} Report</span>
                </div>
                <div style={{ margin: '8px 0', fontSize: '12px' }}>
                  <strong>History:</strong>
                  <div style={{
                    marginTop: '4px',
                    border: '1px solid #000',
                    borderRadius: '3px',
                    padding: '4px 6px',
                    minHeight: '52px'
                  }}>
                    {patient.history && patient.history.trim() ? (
                      <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: '1.3' }}>{patient.history}</p>
                    ) : (
                      <div>
                        <div style={{ borderBottom: '1px dotted #777', height: '16px' }}></div>
                        <div style={{ borderBottom: '1px dotted #777', height: '16px' }}></div>
                        <div style={{ height: '16px' }}></div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="receipt-totals">
                  <p>Subtotal: <span>Rs {subtotal}</span></p>
                  <p>Discount: <span>Rs {Math.round(discountAmount)} {!testDiscount && discountType === 'percentage' && discountValue ? `(${discountValue}%)` : ''}</span></p>
                  <h3>Total: <span>Rs {finalTotal}</span></h3>
                  <p>Paid: <span>Rs {paidAmount}</span></p>
                  <p>{balance > 0 ? 'Payable (balance due)' : 'Balance due'}: <span>Rs {balance}</span></p>
                  <p><strong>Payment:</strong> <span>{paymentMethod}</span></p>
                </div>
                <div className="receipt-footer">
                  {!hasLab && <p>Please collect your reports between 3:30 PM to 5:30 PM on reporting date</p>}
                  <p>We wish you good health</p>
                  <div style={{ borderTop: '1px dashed #000', margin: '15px 0' }}></div>
                  <p style={{ textAlign: 'center', fontSize: '11px', lineHeight: '1.4' }}>Address: RC 8-5-2, Mohanlal Bhagwandas Building, Civil Hospital Road, Off M.A. Jinnah Road, Karachi</p>
                </div>
              </>
            )}

            {/* ✂ Cut Line Separator (Only show when both are visible) */}
            {printMode === 'both' && (
              <div className="receipt-cut-line">
                <span>✂ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑ ‑</span>
              </div>
            )}

            {/* Token Receipt (PDC Slip) */}
            {(printMode === 'both' || printMode === 'token') && (
              <div className="token-receipt">
                <div className="receipt-header">
                  <h2>Prime Diagnostic Centre</h2>
                  <p><strong>PDC Slip</strong></p>
                </div>
                <div className="receipt-details">
                  <p><strong>MR #:</strong> {receiptId || (selectedPatient ? `MR-${selectedPatient.mr_number}` : 'Pending')}</p>
                  <p><strong>Date:</strong> {new Date().toLocaleString()}</p>
                  {collectedAt && <p><strong>{sampleDetails(collectedAt)}</strong></p>}
                  <p><strong>Patient:</strong> {patient.name || 'N/A'}</p>
                  {patient.age && <p><strong>Age:</strong> {patient.age}</p>}
                  {patient.referred_by && <p><strong>Referred by:</strong> {patient.referred_by}</p>}
                  {patient.department && <p><strong>Dept:</strong> {patient.department}</p>}
                </div>
                <table className="receipt-items">
                  <thead>
                    <tr>
                      <th>Service</th>
                      <th>Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {basket.map((item, idx) => (
                      <tr key={idx}>
                        <td>{item.service_name}<ReportingLine item={item} /></td>
                        <td>{item.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ margin: '10px 0', fontSize: '13px', display: 'flex', gap: '15px', fontWeight: 'bold' }}>
                  <span>{patient.film ? '☑' : '☐'} Film</span>
                  <span>{patient.image ? '☑' : '☐'} Image</span>
                  <span>{patient.report ? '☑' : '☐'} Report</span>
                </div>
                <div style={{ margin: '8px 0', fontSize: '12px' }}>
                  <strong>History:</strong>
                  <div style={{
                    marginTop: '4px',
                    border: '1px solid #000',
                    borderRadius: '3px',
                    padding: '4px 6px',
                    minHeight: '52px'
                  }}>
                    {patient.history && patient.history.trim() ? (
                      <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: '1.3' }}>{patient.history}</p>
                    ) : (
                      <div>
                        <div style={{ borderBottom: '1px dotted #777', height: '16px' }}></div>
                        <div style={{ borderBottom: '1px dotted #777', height: '16px' }}></div>
                        <div style={{ height: '16px' }}></div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Column 2: Patient & Services */}
      <div className="pos-middle-col no-print">
        <div className="card mb-4">
          <div className="card-header booking-header">
            <span>Patient Booking</span>
            <div className="booking-switch" role="group" aria-label="Service type">
              {[false, true].map(lab => (
                <button key={String(lab)} type="button" aria-pressed={labMode === lab}
                  onClick={() => { setLabMode(lab); setServiceSearch(''); }}>
                  {lab ? 'Lab Services' : 'Normal Services'}
                </button>
              ))}
            </div>
          </div>
          <div className="card-body">
            <div className="patient-lookup">
              <label className="form-label" htmlFor="patient-search">Find Existing Patient</label>
              <div className="patient-lookup-controls">
                <select className="form-control" aria-label="Search patients by" value={patientSearchMode} disabled={isSubmitting} onChange={e => { setPatientSearchMode(e.target.value); clearPatientSearch(); }}>
                  <option value="mr">MR Number</option>
                  <option value="mobile">Mobile Number</option>
                </select>
                <input id="patient-search" className="form-control" value={patientSearch} disabled={isSubmitting} placeholder={patientSearchMode === 'mr' ? 'e.g. MR-1001' : 'e.g. 0300-1234567'} onChange={e => { setPatientSearch(e.target.value); clearPatientSearch(); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); searchPatients(); } }} />
                <button type="button" className="btn btn-primary" disabled={isSearchingPatients || isSubmitting || !patientSearch.trim()} onClick={searchPatients}><Search size={16} /> {isSearchingPatients ? 'Searching…' : 'Search'}</button>
              </div>
              <div role="status" className="patient-lookup-message">{patientSearchMessage}</div>
              {patientResults.length > 0 && <div className="patient-lookup-results">
                {patientResults.map(record => <button type="button" key={record.id} disabled={isSubmitting} className="patient-lookup-result" onClick={() => selectExistingPatient(record)}>
                  <strong>{record.salutation} {record.name}</strong>
                  <span>MR-{record.mr_number} · {record.phone_number || 'No mobile number'}{record.age != null ? ` · Age ${record.age}` : ''}{record.gender ? ` · ${record.gender}` : ''}</span>
                </button>)}
              </div>}
              {selectedPatient && <div className="patient-lookup-selected">
                <span>Existing patient · <strong>MR-{selectedPatient.mr_number}</strong></span>
                <button type="button" className="btn btn-outline" disabled={isSubmitting} onClick={() => {
                  setCollectionTime('');
                  setSelectedPatient(null);
                  setPatient(current => Object.fromEntries(Object.keys(current).map(key => [key, ['film', 'image', 'report'].includes(key) ? false : ''])));
                  setPhoneError(''); setPatientSearch(''); clearPatientSearch();
                }}>New Patient</button>
              </div>}
            </div>
            <div className="form-group" style={{ display: 'flex', gap: '1rem' }}>
              <div style={{ flex: '0 0 120px' }}>
                <label className="form-label">Salutation</label>
                <select
                  className="form-control"
                  value={patient.salutation}
                  onChange={e => setPatient({...patient, salutation: e.target.value})}
                >
                  <option value="">--</option>
                  <option value="Mr.">Mr.</option>
                  <option value="Mrs.">Mrs.</option>
                  <option value="Ms.">Ms.</option>
                  <option value="Dr.">Dr.</option>
                  <option value="Prof.">Prof.</option>
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label className="form-label">Full Name *</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="John Doe"
                  value={patient.name}
                  onChange={e => setPatient({...patient, name: e.target.value})}
                />
              </div>
            </div>
            <div className="form-group" style={{ display: 'flex', gap: '1rem' }}>
              <div style={{ flex: 1 }}>
                <label className="form-label">Age</label>
                <input 
                  type="number" 
                  className="form-control" 
                  placeholder="e.g. 35"
                  value={patient.age}
                  onChange={e => setPatient({...patient, age: e.target.value})}
                  min="0"
                />
              </div>
              <div style={{ flex: 1 }}>
                <label className="form-label">Gender</label>
                <select 
                  className="form-control" 
                  value={patient.gender}
                  onChange={e => setPatient({...patient, gender: e.target.value})}
                >
                  <option value="">Select</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className="form-group" style={{ display: 'flex', gap: '1rem' }}>
              <div style={{ flex: 1 }}>
                <label className="form-label">Phone Number</label>
                <input 
                  type="text" 
                  className={`form-control ${phoneError ? 'is-invalid' : ''}`} 
                  placeholder="0300-1234567"
                  value={patient.phone_number}
                  onChange={e => {
                    let val = e.target.value.replace(/\D/g, '');
                    if (val.length > 4) {
                      val = val.substring(0, 4) + '-' + val.substring(4, 11);
                    }
                    setPatient({...patient, phone_number: val});
                    if (phoneError) setPhoneError('');
                  }}
                />
                {phoneError && <div className="text-danger" style={{ color: 'var(--danger)', fontSize: '0.8rem', marginTop: '0.25rem' }}>{phoneError}</div>}
              </div>
              <div style={{ flex: 1, position: 'relative' }}>
                <label className="form-label">Referred By</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Dr. Smith"
                  value={patient.referred_by}
                  autoComplete="off"
                  onChange={e => {
                    setPatient({...patient, referred_by: e.target.value});
                    setShowSuggestions(true);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                />
                {showSuggestions && patient.referred_by.trim() && (() => {
                  const filtered = referredBySuggestions.filter(s =>
                    s.toLowerCase().includes(patient.referred_by.toLowerCase())
                  );
                  return filtered.length > 0 ? (
                    <ul style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      background: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)',
                      boxShadow: 'var(--shadow-md)',
                      zIndex: 999,
                      maxHeight: '180px',
                      overflowY: 'auto',
                      listStyle: 'none',
                      padding: '0.25rem 0',
                      margin: '2px 0 0 0'
                    }}>
                      {filtered.map(name => (
                        <li
                          key={name}
                          onMouseDown={() => {
                            setPatient({...patient, referred_by: name});
                            setShowSuggestions(false);
                          }}
                          style={{
                            padding: '0.5rem 0.875rem',
                            fontSize: '0.9rem',
                            cursor: 'pointer',
                            color: 'var(--text-main)',
                            transition: 'background 0.15s'
                          }}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--primary-light)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          {name}
                        </li>
                      ))}
                    </ul>
                  ) : null;
                })()}
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Hospital</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Civil Hospital"
                value={patient.hospital}
                onChange={e => setPatient({...patient, hospital: e.target.value})}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Department / Specialty</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Neuro, Cardio, Ortho"
                value={patient.department}
                onChange={e => setPatient({...patient, department: e.target.value})}
              />
            </div>
            <div className="form-group" style={{ display: 'flex', gap: '1rem', marginTop: '0.5rem', marginBottom: '1rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: '500' }}>
                <input type="checkbox" checked={patient.film} onChange={e => setPatient({...patient, film: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                Film
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: '500' }}>
                <input type="checkbox" checked={patient.image} onChange={e => setPatient({...patient, image: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                Image
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: '500' }}>
                <input type="checkbox" checked={patient.report} onChange={e => setPatient({...patient, report: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                Report
              </label>
            </div>
            <div className="form-group">
              <label className="form-label">History</label>
              <textarea
                className="form-control"
                placeholder="Enter patient history notes..."
                value={patient.history}
                onChange={e => setPatient({...patient, history: e.target.value})}
                rows={3}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Search Services</label>
              <div style={{ position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input 
                  type="text" 
                  className="form-control" 
                  placeholder={labMode ? 'Search by test name...' : 'Search by service name...'}
                  value={serviceSearch}
                  onChange={e => setServiceSearch(e.target.value)}
                  style={{ paddingLeft: '32px' }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="card flex-1" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div className="card-header booking-header">
            {labMode ? 'Available Lab Services' : 'Available Services'}
            {labMode && (role === 'admin' || role === 'receptionist') && (
              <button className="btn btn-primary" onClick={() => {
                setServiceForm({ service_name: '', price_pkr: '', parent_id: '', is_lab: true });
                setIsAddServiceModalOpen(true);
              }}>
                <Plus size={16} /> Add a Lab Service
              </button>
            )}
          </div>
          <div className="card-body p-0" style={{ overflowY: 'auto' }}>
            {isLoadingServices ? (
              <div className="loading-spinner-container">
                <div className="spinner"></div>
                <p>Loading services...</p>
              </div>
            ) : (
              <div className="services-grid">
              {/* When searching, show matching child services directly */}
              {matchingChildServices.map(childService => {
                const parent = services.find(s => s.id === childService.parent_id);
                return (
                  <button 
                    key={childService.id} 
                    className="service-card"
                    onClick={() => addToBasket(childService)}
                    style={{ borderColor: 'var(--primary)', borderWidth: '2px' }}
                  >
                    <div className="service-card-header">
                      <span className="service-name">{childService.service_name}</span>
                      {role === 'admin' && (
                        <button className="edit-service-btn" onClick={(e) => openEditModal(childService, e)}>
                          <Edit2 size={14} />
                        </button>
                      )}
                    </div>
                    <span className="service-price">Rs {childService.price_pkr}</span>
                    {parent && <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>{parent.service_name}</span>}
                  </button>
                );
              })}
              {/* Show parent services (filtered) */}
              {filteredParentServices
                .filter(service => {
                  // If searching and all children already shown as direct matches, hide the parent "Select Sub-type" card
                  if (!serviceSearch.trim()) return true;
                  const query = serviceSearch.toLowerCase();
                  // If parent name matches, always show it
                  if (service.service_name.toLowerCase().includes(query)) return true;
                  // If parent doesn't match but children do, hide parent (children shown above)
                  return false;
                })
                .map(service => {
                const hasChildren = visibleServices.some(s => s.parent_id === service.id);
                return (
                  <button 
                    key={service.id} 
                    className="service-card"
                    onClick={() => handleServiceClick(service)}
                  >
                    <div className="service-card-header">
                      <span className="service-name">{service.is_lab && 'Lab · '}{service.service_name}</span>
                      {role === 'admin' && (
                        <button className="edit-service-btn" onClick={(e) => openEditModal(service, e)}>
                          <Edit2 size={14} />
                        </button>
                      )}
                    </div>
                    {hasChildren ? (
                      <span className="service-price text-muted" style={{fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '4px'}}>
                        Select Sub-type <ChevronRight size={14} />
                      </span>
                    ) : (
                      <span className="service-price">Rs {service.price_pkr}</span>
                    )}
                  </button>
                );
              })}
              {labMode && !filteredParentServices.length && !matchingChildServices.length && (
                <div className="empty-basket">{serviceSearch ? 'No matching tests.' : 'No lab services yet.'}</div>
              )}
              {/* Add New Service Button */}
              {!labMode && role === 'admin' && (
                <button 
                  className="service-card add-service-card"
                  onClick={() => {
                    setServiceForm({ service_name: '', price_pkr: '', parent_id: '' });
                    setIsAddServiceModalOpen(true);
                  }}
                >
                  <div className="add-service-icon">
                    <Plus size={24} />
                  </div>
                  <span className="service-name">Add New Service</span>
                </button>
              )}
            </div>
            )}
          </div>
        </div>
      </div>

      {/* Column 3: Basket */}
      <div className="pos-right-col no-print">
        <div className="card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="card-header flex-between">
            <span>Basket</span>
            <span className="badge">{basket.length} items</span>
          </div>
          <div className="basket-items" style={{ maxHeight: '400px', overflowY: 'auto' }}>
            {basket.length === 0 ? (
              <div className="empty-basket">Basket is empty</div>
            ) : (
              basket.map(item => (
                <div key={item.id} className="basket-item">
                  <div className="item-info">
                    <span className="item-name">{item.service_name}</span>
                    <span className="item-price">Rs {item.price_pkr}</span>
                  </div>
                  <div className="item-actions">
                    <button className="qty-btn" onClick={() => updateQuantity(item.id, -1)}><Minus size={14}/></button>
                    <span className="qty-val">{item.quantity}</span>
                    <button className="qty-btn" onClick={() => updateQuantity(item.id, 1)}><Plus size={14}/></button>
                    <button className="delete-btn" onClick={() => removeFromBasket(item.id)}><Trash2 size={16}/></button>
                  </div>
                  {item.is_lab && (
                    <>
                      <TestDiscount item={item} onChange={changes => updateLabItem(item.id, changes)} />
                      <label className="test-reporting-time">
                        Reporting Date &amp; Time *
                        <input type="datetime-local" className="form-control" required
                          aria-label={`Reporting Date & Time for ${item.service_name}`}
                          value={item.reportingTime || ''} min={collectionTime || undefined}
                          disabled={isSubmitting}
                          onChange={e => updateLabItem(item.id, { reportingTime: e.target.value })} />
                        {collectedAt && item.reporting_at && Date.parse(item.reporting_at) < Date.parse(collectedAt) &&
                          <small role="alert">Reporting cannot be before collection.</small>}
                      </label>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
          {hasLab && (
            <div className="collection-time">
              <label className="form-label" htmlFor="collection-time">Collection Date & Time *</label>
              <div>
                <input id="collection-time" type="datetime-local" required className="form-control"
                  value={collectionTime} onChange={e => setCollectionTime(e.target.value)}
                  aria-invalid={!!collectionTime && !collectedAt} disabled={isSubmitting} />
                <button className="btn btn-outline" disabled={isSubmitting} onClick={() => setCollectionTime(collectionNow())}>Now</button>
              </div>
              <small>{collectionTime && !collectedAt ? 'Enter a valid time in the past or use Now.' : 'One time for all tests in this visit (Karachi).'}</small>
            </div>
          )}
          <div className="basket-summary">
            <div className="summary-row">
              <span>Subtotal</span>
              <span>Rs {subtotal}</span>
            </div>
            {testDiscount > 0 && <div className="summary-row"><span>Test discounts</span><span>− Rs {testDiscount}</span></div>}
            <div className="summary-row discount-row" style={{ alignItems: 'center' }}>
              <span>{testDiscount ? 'Extra discount' : 'Discount'}</span>
              <div style={{ display: 'flex', gap: '0.5rem', width: '130px' }}>
                <select 
                  className="form-control" 
                  value={discountType}
                  onChange={e => setDiscountType(e.target.value)}
                  style={{ width: '55px', padding: '0.25rem', paddingRight: '0.1rem', fontSize: '0.85rem' }}
                >
                  <option value="amount">Rs</option>
                  <option value="percentage">%</option>
                </select>
                <input 
                  type="number" 
                  className="discount-input" 
                  value={discountValue} 
                  onChange={e => {
                    const val = e.target.value;
                    if (val === '' || Number(val) >= 0) {
                      setDiscountValue(val);
                    }
                  }}
                  min="0"
                  placeholder="0"
                  style={{ flex: 1, width: '100%' }}
                />
              </div>
            </div>
            <div className="summary-row payment-method-row">
              <span>Payment</span>
              <div className="payment-toggle">
                <button 
                  className={`payment-option ${paymentMethod === 'Cash' ? 'active' : ''}`}
                  onClick={() => setPaymentMethod('Cash')}
                >
                  <Banknote size={14} />
                  Cash
                </button>
                <button 
                  className={`payment-option ${paymentMethod === 'Card' ? 'active' : ''}`}
                  onClick={() => setPaymentMethod('Card')}
                >
                  <CreditCard size={14} />
                  Card
                </button>
              </div>
            </div>
            <div className="summary-row total-row">
              <span>Total</span>
              <span>Rs {finalTotal}</span>
            </div>
            
            <label className="summary-row">
              <span>Paid (Rs)</span>
              <input
                type="number"
                className="discount-input"
                min="0"
                max={finalTotal}
                step="1"
                value={paidInput}
                placeholder={String(finalTotal)}
                onChange={e => setPaidInput(e.target.value)}
                aria-invalid={!validPayment}
              />
            </label>
            <div className="summary-row">
              <span>Balance due</span>
              <span>{validPayment ? `Rs ${balance}` : '—'}</span>
            </div>
            {!validPayment && <p role="alert">Enter a whole rupee amount between Rs 0 and Rs {finalTotal}.</p>}
            {hasLab && !validItems && <small role="status">Check the collection time and each test’s reporting time and discount.</small>}
            <button
              className="btn btn-primary checkout-btn"
              onClick={handleCheckout}
              disabled={isSubmitting || basket.length === 0 || !patient.name || !validItems || !validPayment}
            >
              {isSubmitting ? 'Processing...' : (
                <>
                  <Printer size={18} />
                  Print Receipt & Checkout
                </>
              )}
            </button>

            <button
              className="btn btn-outline print-label-btn"
              onClick={() => {
                if (!patient.name) return;
                setLabelPrintMode(true);
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    window.print();
                    setLabelPrintMode(false);
                  });
                });
              }}
              disabled={!patient.name}
              style={{ width: '100%', padding: '0.75rem', marginTop: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
            >
              <Tag size={18} />
              Print Label
            </button>

            {orderSuccess && <div className="success-msg">Order completed!</div>}
          </div>
        </div>
      </div>

      {/* Sub-type Selection Modal */}
      {subTypeModalOpen && selectedParentService && (
        <div className="modal-overlay" onClick={() => setSubTypeModalOpen(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Select {selectedParentService.service_name} Sub-type</h2>
              <button className="close-btn" onClick={() => setSubTypeModalOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <div className="modal-body p-0">
              <div className="services-grid" style={{ padding: '1.5rem' }}>
                {visibleServices.filter(s => s.parent_id === selectedParentService.id).map(subService => (
                  <button 
                    key={subService.id} 
                    className="service-card"
                    onClick={() => addToBasket(subService)}
                  >
                    <div className="service-card-header">
                      <span className="service-name">{subService.service_name}</span>
                      {role === 'admin' && (
                        <button className="edit-service-btn" onClick={(e) => openEditModal(subService, e)}>
                          <Edit2 size={14} />
                        </button>
                      )}
                    </div>
                    <span className="service-price">Rs {subService.price_pkr}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Service Modals */}
      {(isAddServiceModalOpen || isEditServiceModalOpen) && (
        <div className="modal-overlay" onClick={() => {
          setIsAddServiceModalOpen(false);
          setIsEditServiceModalOpen(false);
        }}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{addingLab ? 'Add a Lab Service' : isAddServiceModalOpen ? 'Add New Service' : 'Edit Service'}</h2>
              <button 
                className="close-btn" 
                onClick={() => {
                  setIsAddServiceModalOpen(false);
                  setIsEditServiceModalOpen(false);
                }}
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={isAddServiceModalOpen ? handleAddServiceSubmit : handleEditServiceSubmit} className="modal-body">
              <div className="form-group">
                <label className="form-label">{addingLab ? 'Test name' : 'Service Name'}</label>
                <input 
                  type="text" 
                  className="form-control" 
                  value={serviceForm.service_name}
                  onChange={e => setServiceForm({...serviceForm, service_name: e.target.value})}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">{addingLab ? 'Amount (PKR)' : 'Price (PKR)'}</label>
                <input 
                  type="number" 
                  className="form-control" 
                  value={serviceForm.price_pkr}
                  onChange={e => setServiceForm({...serviceForm, price_pkr: e.target.value})}
                  required
                  min="0"
                />
              </div>
              {!serviceForm.is_lab && (
                <div className="form-group">
                  <label className="form-label">Parent Category (Optional)</label>
                  <select
                    className="form-control"
                    value={serviceForm.parent_id}
                    onChange={e => setServiceForm({...serviceForm, parent_id: e.target.value})}
                  >
                    <option value="">None (Top Level Service)</option>
                    {parentServices
                      .filter(s => !s.is_lab && (!isEditServiceModalOpen || s.id !== editingService.id))
                      .map(s => (
                      <option key={s.id} value={s.id}>{s.service_name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button 
                  type="button" 
                  className="btn btn-outline"
                  onClick={() => {
                    setIsAddServiceModalOpen(false);
                    setIsEditServiceModalOpen(false);
                  }}
                >
                  Cancel
                </button>
                <button 
                  type="submit" 
                  className="btn btn-primary"
                  disabled={isServiceSubmitting}
                >
                  {isServiceSubmitting ? 'Saving...' : addingLab ? 'Save Lab Service' : 'Save Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hidden Print Label */}
      {labelPrintMode && (
        <PatientLabel
          mrNumber={receiptId || (selectedPatient ? `MR-${selectedPatient.mr_number}` : null)}
          name={`${patient.salutation ? `${patient.salutation} ` : ''}${patient.name || ''}`}
          date={new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
          tests={basket.map(item => item.service_name).join(', ')}
          referredBy={patient.referred_by || ''}
        />
      )}
    </div>
  );
}
