import { readVisits, visitDetails, withVisitDetails } from '../utils/visits';
import { ReportingLine, ReportingEditor } from '../components/ReportingTime';
import { discountDetails, sampleDetails, reportingDate } from '../utils/lab';
import { useState, useEffect, useMemo, Fragment } from 'react';
import { supabase } from '../supabase';
import { TrendingUp, Users, Calendar, Search, X, Filter, Edit, Check, Printer, FileText, Tag } from 'lucide-react';
import './DashboardPage.css';
import { format, parseISO, isWithinInterval, startOfDay, endOfDay, isToday, isThisWeek } from 'date-fns';
import { useAuth } from '../auth';
import logoImg from '../../assets/with-text-logo.png';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import PatientLabel from '../components/PatientLabel';

async function loadDailyClosing() {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Karachi' }).format(new Date());
  const start = new Date(`${day}T00:00:00+05:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const totals = { received: 0, payable: 0, bank: 0, cash: 0, unclassified: 0, dueOrders: [], setupRequired: false };
  const oldClosing = { received: 0, bank: 0, cash: 0, unclassified: 0 };
  const activeOrderIds = new Set();
  const pageSize = 500;

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await readVisits(fields => supabase.from('orders')
      .select(`${fields} id, order_date, final_total_pkr, paid_amount_pkr, payment_method, patients(name, mr_number)`)
      .order('id')
      .range(offset, offset + pageSize - 1));
    if (error) {
      console.error('Error loading daily closing:', error);
      return { error: true };
    }

    for (const order of data) {
      activeOrderIds.add(String(order.id));
      const total = Number(order.final_total_pkr ?? 0);
      const paid = Number(order.paid_amount_pkr ?? total);
      const orderTime = new Date(order.order_date).getTime();
      if (orderTime >= start.getTime() && orderTime < end.getTime()) {
        oldClosing.received += paid;
        const method = order.payment_method?.trim().toLowerCase();
        if (method === 'cash') oldClosing.cash += paid;
        else if (method === 'card' || method === 'bank') oldClosing.bank += paid;
        else oldClosing.unclassified += paid;
      }
      const due = Math.max(0, total - paid);
      totals.payable += due;
      if (due > 0) {
        totals.dueOrders.push({
          id: order.id,
          name: withVisitDetails(order).patients?.name || 'Unknown patient',
          mrNumber: order.patients?.mr_number,
          total,
          paid,
          due
        });
      }
    }
    if (data.length < pageSize) break;
  }

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('order_payments')
      .select('order_id, amount_pkr, payment_method')
      .gte('received_at', start.toISOString())
      .lt('received_at', end.toISOString())
      .order('id')
      .range(offset, offset + pageSize - 1);
    if (error) {
      console.error('Error loading payments for daily closing:', error);
      if (['42P01', 'PGRST205'].includes(error.code)) {
        return { ...totals, ...oldClosing, setupRequired: true };
      }
      return { error: true };
    }
    for (const payment of data) {
      // Keep the ledger intact when an order is deleted, but exclude its payment from closing.
      if (!activeOrderIds.has(payment.order_id)) continue;
      const amount = Number(payment.amount_pkr);
      totals.received += amount;
      if (payment.payment_method === 'Cash') totals.cash += amount;
      else if (payment.payment_method === 'Card') totals.bank += amount;
      else totals.unclassified += amount;
    }
    if (data.length < pageSize) return totals;
  }
}

export default function DashboardPage() {
  const { role, user } = useAuth();
  const [closing, setClosing] = useState(null);
  const [showDueOrders, setShowDueOrders] = useState(false);
  const [paymentOrder, setPaymentOrder] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [paymentError, setPaymentError] = useState('');
  const [isReceivingPayment, setIsReceivingPayment] = useState(false);
  const [allOrders, setAllOrders] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 50;
  const [servicesList, setServicesList] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filters state
  const [dateFilterType, setDateFilterType] = useState('all'); // all, month, custom
  const [filterMonth, setFilterMonth] = useState('');
  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');
  
  const [labOnly, setLabOnly] = useState(false);
  const [serviceFilter, setServiceFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [orderItems, setOrderItems] = useState([]);
  const [paymentHistory, setPaymentHistory] = useState([]);
  const [isModalLoading, setIsModalLoading] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    phone_number: '',
    visit_description: '',
    age: '',
    gender: '',
    referred_by: '',
    reporting: '',
    department: '',
    history: '',
    film: false,
    image: false,
    report: false,
    final_total_pkr: 0,
    paid_amount_pkr: '',
    discount_applied_pkr: 0,
    injections_cost_pkr: 0,
    commission_pkr: 0,
    reporting_cost_pkr: 0
  });

  // Reprint State
  const [reprintMode, setReprintMode] = useState(null); // null, 'original', 'token'
  const [isReprinting, setIsReprinting] = useState(false);
  const [labelPrintMode, setLabelPrintMode] = useState(false);

  // Deletion State
  const [isDeleting, setIsDeleting] = useState(false);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [isOtpSubmitting, setIsOtpSubmitting] = useState(false);

  useEffect(() => {
    fetchDashboardData();
  }, []);

  async function fetchDashboardData() {
    setIsLoading(true);
    setClosing(null);
    const closingRequest = loadDailyClosing();
    
    // Fetch orders with order_items
    const ordersData = [];
    const pageSize = 500;
    let ordersError = null;
    let includeSampleTime = true;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await readVisits(fields => supabase
        .from('orders')
        .select(`
        ${fields}
        id,
        ${includeSampleTime ? 'sample_collected_at,' : ''}
        order_date,
        final_total_pkr,
        paid_amount_pkr,
        discount_applied_pkr,
        injections_cost_pkr,
        commission_pkr,
        reporting_cost_pkr,
        patients (
          id,
          mr_number,
          salutation,
          hospital,
          name,
          phone_number,
          visit_description,
          age,
          gender,
          referred_by,
          reporting,
          department,
          history,
          film,
          image,
          report
        ),
        order_items (
          quantity,
          service_id,
          services (
            price_pkr
          )
        )
        `)
        .order('order_date', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + pageSize - 1));
      // Older installations can still read normal bookings before the lab migration.
      if (offset === 0 && includeSampleTime && error?.message?.includes('sample_collected_at')) {
        includeSampleTime = false;
        offset -= pageSize;
        continue;
      }
      if (error) { ordersError = error; break; }
      ordersData.push(...(data || []).map(withVisitDetails));
      if (!data || data.length < pageSize) break;
    }

    // Fetch services for dropdown
    const { data: servicesData } = await supabase
      .from('services')
      .select('*')
      .order('service_name', { ascending: true });

    if (ordersError) console.error("Error fetching dashboard data:", ordersError);
    else if (ordersData) { setAllOrders(ordersData); setCurrentPage(1); }

    if (servicesData) setServicesList(servicesData);
    
    setClosing(await closingRequest);
    setIsLoading(false);
  }

  const labServices = useMemo(() => new Map(servicesList.filter(s => s.is_lab)
    .map(s => [s.id, s.service_name])), [servicesList]);

  function labSummary(order) {
    const names = order.order_items.map(item => labServices.get(item.service_id)).filter(Boolean);
    if (!names.length && !order.sample_collected_at) return null;
    return (
      <div className="lab-summary">
        <strong>{names.join(', ') || 'Lab booking'}</strong>
        <div>{sampleDetails(order.sample_collected_at) || 'Sample time not recorded'}</div>
      </div>
    );
  }

  const filteredOrders = useMemo(() => {
    return allOrders.filter(order => {
      if (labOnly && !order.sample_collected_at && !order.order_items.some(item => labServices.has(item.service_id))) return false;
      const orderDate = parseISO(order.order_date);
      
      // 1. Apply Date Filter
      let passesDate = true;
      if (dateFilterType === 'daily') {
        passesDate = isToday(orderDate);
      } else if (dateFilterType === 'weekly') {
        passesDate = isThisWeek(orderDate);
      } else if (dateFilterType === 'month' && filterMonth) {
        const orderMonth = format(orderDate, 'yyyy-MM');
        passesDate = orderMonth === filterMonth;
      } else if (dateFilterType === 'custom' && filterStartDate && filterEndDate) {
        const start = startOfDay(parseISO(filterStartDate));
        const end = endOfDay(parseISO(filterEndDate));
        passesDate = isWithinInterval(orderDate, { start, end });
      }

      // 2. Apply Service Filter
      let passesService = true;
      if (serviceFilter) {
        passesService = order.order_items.some(item => {
          if (item.service_id === serviceFilter) return true;
          // Check if item's service is a child of the selected parent filter
          const itemService = servicesList.find(s => s.id === item.service_id);
          return itemService && itemService.parent_id === serviceFilter;
        });
      }

      // 3. Apply Search Query
      let passesSearch = true;
      if (searchQuery.trim() !== '') {
        const query = searchQuery.toLowerCase();
        const name = order.patients?.name?.toLowerCase() || '';
        const phone = order.patients?.phone_number?.toLowerCase() || '';
        const mrNum = String(order.patients?.mr_number || '').toLowerCase();
        const formattedMr = mrNum ? `mr-${mrNum}` : '';
        passesSearch = name.includes(query) || phone.includes(query) || mrNum.includes(query) || (formattedMr && formattedMr.includes(query));
      }

      return passesDate && passesService && passesSearch;
    });
  }, [allOrders, labOnly, labServices, dateFilterType, filterMonth, filterStartDate, filterEndDate, serviceFilter, searchQuery, servicesList]);

  // Calculate stats based on filters
  const totalRevenue = filteredOrders.reduce((sum, order) => {
    // If no service filter, just add the final total of the order
    if (!serviceFilter) return sum + Number(order.final_total_pkr);
    
    // If filtering by service, ONLY sum the price of that specific service (and its children)
    const matchingItems = order.order_items.filter(item => {
      if (item.service_id === serviceFilter) return true;
      const itemService = servicesList.find(s => s.id === item.service_id);
      return itemService && itemService.parent_id === serviceFilter;
    });
    
    const serviceTotal = matchingItems.reduce((s, item) => s + (Number(item.services?.price_pkr || 0) * item.quantity), 0);
    return sum + serviceTotal;
  }, 0);

  const totalPatients = filteredOrders.length;
  const pageCount = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const paginatedOrders = filteredOrders.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => { setCurrentPage(1); }, [labOnly, dateFilterType, filterMonth, filterStartDate, filterEndDate, serviceFilter, searchQuery]);

  const handlePatientClick = async (order) => {
    setSelectedOrder(order);
    setPaymentError('');
    setPaymentHistory([]);
    setIsEditing(false);
    setEditForm({
      name: order.patients?.name || '',
      phone_number: order.patients?.phone_number || '',
      visit_description: order.patients?.visit_description || '',
      age: order.patients?.age || '',
      gender: order.patients?.gender || '',
      referred_by: order.patients?.referred_by || '',
      reporting: order.patients?.reporting || '',
      department: order.patients?.department || '',
      history: order.patients?.history || '',
      film: order.patients?.film || false,
      image: order.patients?.image || false,
      report: order.patients?.report || false,
      final_total_pkr: order.final_total_pkr || 0,
      paid_amount_pkr: order.paid_amount_pkr ?? '',
      discount_applied_pkr: order.discount_applied_pkr || 0,
      injections_cost_pkr: order.injections_cost_pkr || 0,
      commission_pkr: order.commission_pkr || 0,
      reporting_cost_pkr: order.reporting_cost_pkr || 0
    });
    setIsModalLoading(true);
    
    const { data, error } = await supabase
      .from('order_items')
      .select(`
        *,
        services (
          service_name,
          price_pkr
        )
      `)
      .eq('order_id', order.id);

    if (error) {
      console.error("Error fetching order items:", error);
      setOrderItems([]);
    } else if (data) {
      setOrderItems(data.map(item => ({
        ...item, is_lab: labServices.has(item.service_id) || item.unit_discount_pkr != null || !!item.reporting_at,
      })));
    }

    if (!closing?.setupRequired) {
      const { data: payments } = await supabase.from('order_payments')
        .select('id, amount_pkr, payment_method, received_at, kind')
        .eq('order_id', String(order.id))
        .order('received_at', { ascending: false });
      if (payments) setPaymentHistory(payments);
    }
    
    setIsModalLoading(false);
  };

  const closeModal = () => {
    setSelectedOrder(null);
    setOrderItems([]);
    setPaymentHistory([]);
    setIsEditing(false);
  };

  const openBalancePayment = async (order) => {
    setPaymentError('');
    if (closing?.setupRequired || closing?.error) {
      setPaymentError('Payment setup is needed before receiving balances.');
      return;
    }
    const { data, error } = await readVisits(fields => supabase.from('orders')
      .select(`${fields} id, final_total_pkr, paid_amount_pkr, patients(name, mr_number)`)
      .eq('id', order.id).single());
    if (error) {
      setPaymentError('Could not load the latest balance. Please refresh and try again.');
      return;
    }
    const total = Number(data.final_total_pkr);
    const paid = Number(data.paid_amount_pkr ?? total);
    const due = Math.max(0, total - paid);
    if (due === 0) {
      setClosing(await loadDailyClosing());
      setPaymentError('This order has no remaining balance.');
      return;
    }
    closeModal();
    setPaymentOrder({ id: data.id, name: withVisitDetails(data).patients?.name || order.name,
      mrNumber: data.patients?.mr_number, total, paid, due });
    setPaymentAmount(String(due));
    setPaymentMethod('Cash');
  };

  const receiveBalancePayment = async () => {
    if (!paymentOrder || isReceivingPayment) return;
    const amount = Number(paymentAmount);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > paymentOrder.due) {
      setPaymentError(`Enter a whole rupee amount between Rs 1 and Rs ${paymentOrder.due}.`);
      return;
    }
    setIsReceivingPayment(true);
    setPaymentError('');
    try {
      const { data, error } = await supabase.rpc('receive_order_balance', {
        p_order_id: String(paymentOrder.id), p_amount_pkr: amount, p_method: paymentMethod
      });
      if (error) throw error;
      const paid = Number(data.paid_amount_pkr);
      setAllOrders(prev => prev.map(order => order.id === paymentOrder.id ? { ...order, paid_amount_pkr: paid } : order));
      setSelectedOrder(prev => prev?.id === paymentOrder.id ? { ...prev, paid_amount_pkr: paid } : prev);
      setPaymentOrder(null);
      setClosing(await loadDailyClosing());
    } catch (error) {
      console.error('Could not receive balance payment:', error);
      setPaymentError('Payment was not saved. The balance may have changed. Refresh and try again.');
    } finally {
      setIsReceivingPayment(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedOrder?.patients?.id || !selectedOrder?.id) return;
    
    const newTotal = Number(editForm.final_total_pkr);
    const newPaid = editForm.paid_amount_pkr === '' ? newTotal : Number(editForm.paid_amount_pkr);
    if (!Number.isSafeInteger(newTotal) || newTotal < 0) {
      alert('Enter a valid total in whole rupees.');
      return;
    }
    if (!Number.isSafeInteger(newPaid) || newPaid < 0 || newPaid > newTotal) {
      alert('Paid must be a whole rupee amount between zero and the final total.');
      return;
    }

    try {
      const patientUpdate = {
        name: editForm.name,
        phone_number: editForm.phone_number,
        visit_description: editForm.visit_description,
        age: editForm.age,
        gender: editForm.gender,
        referred_by: editForm.referred_by,
        reporting: editForm.reporting,
        department: editForm.department,
        history: editForm.history,
        film: editForm.film,
        image: editForm.image,
        report: editForm.report
      };

      const orderUpdate = {
        visit_details: { ...visitDetails(selectedOrder.patients), ...patientUpdate },
        final_total_pkr: newTotal,
        // Legacy NULL means fully paid; keep it unless a payment is entered.
        ...(selectedOrder.paid_amount_pkr != null || editForm.paid_amount_pkr !== ''
          ? { paid_amount_pkr: newPaid }
          : {}),
        discount_applied_pkr: editForm.discount_applied_pkr,
        injections_cost_pkr: editForm.injections_cost_pkr,
        commission_pkr: editForm.commission_pkr,
        reporting_cost_pkr: editForm.reporting_cost_pkr
      };

      const { error: orderError } = await supabase
        .from('orders')
        .update(orderUpdate)
        .eq('id', selectedOrder.id).select('id').single();

      if (orderError) throw orderError;
      
      const applyEdit = order => order?.id === selectedOrder.id
        ? withVisitDetails({ ...order, ...orderUpdate })
        : order;
      setAllOrders(prev => prev.map(applyEdit));
      setSelectedOrder(applyEdit);
      setIsEditing(false);
      setClosing(await loadDailyClosing());
    } catch (err) {
      console.error("Error updating record:", err);
      alert("Failed to update record.");
    }
  };

  const handleExpenseChange = async (orderId, field, value) => {
    const numValue = Number(value) || 0;
    
    // Update database directly (state is already optimistically updated via onChange)
    try {
      const { error } = await supabase
        .from('orders')
        .update({ [field]: numValue })
        .eq('id', orderId);
        
      if (error) throw error;
      
      // Update state to strict number after successful save
      setAllOrders(prev => prev.map(o => {
        if (o.id === orderId) {
          return { ...o, [field]: numValue };
        }
        return o;
      }));
    } catch (err) {
      console.error("Failed to update expense:", err);
      alert("Failed to save expense.");
    }
  };

  const handleReportingSave = async (newReporting) => {
    if (!selectedOrder?.patients || newReporting === (selectedOrder.patients.reporting ?? '')) return;
    const details = { ...visitDetails(selectedOrder.patients), reporting: newReporting };
    try {
      const { error } = await supabase.from('orders')
        .update({ visit_details: details })
        .eq('id', selectedOrder.id).select('id').single();
      if (error) throw error;

      const applyNotes = order => order?.id === selectedOrder.id
        ? withVisitDetails({ ...order, visit_details: details })
        : order;
      setAllOrders(prev => prev.map(applyNotes));
      setSelectedOrder(applyNotes);
    } catch (err) {
      console.error("Failed to save reporting:", err);
      alert("Failed to save reporting text.");
    }
  };

  const handleExportPDF = async () => {
    if (!selectedOrder) {
      alert("Please select an order first.");
      return;
    }
    
    setIsExportingPdf(true);

    try {
      const patient = selectedOrder.patients || {};
      const receiptId = selectedOrder.patients?.mr_number ? `MR-${selectedOrder.patients.mr_number}` : 'N/A';
      
      let orderDate = 'N/A';
      try {
        if (selectedOrder.order_date) {
          orderDate = format(parseISO(selectedOrder.order_date), 'MMMM dd, yyyy - hh:mm a');
        }
      } catch {
        orderDate = selectedOrder.order_date || 'N/A';
      }

      const reportingText = editForm.reporting || patient.reporting || '';
      const finalTotal = Number(selectedOrder.final_total_pkr || 0);
      const discount = Number(selectedOrder.discount_applied_pkr || 0);
      const subtotal = finalTotal + discount;
      
      const escapeHtml = (str) => str ? String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '<br>') : '';

      const showReporting = orderItems.some(item => item.is_lab);
      let servicesRows = '';
      if (orderItems && orderItems.length > 0) {
        orderItems.forEach((item, idx) => {
          const serviceName = item?.services?.service_name || (typeof item?.services === 'string' ? item.services : 'Diagnostic Service');
          const qty = Number(item?.quantity) || 1;
          const unitPrice = Number(item.unit_price_pkr ?? item?.services?.price_pkr) || 0;
          const lineTotal = unitPrice * qty;
          
          servicesRows += `<tr>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-size: 13px;">${idx + 1}</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-size: 13px; font-weight: 500;">${escapeHtml([serviceName, discountDetails(item)].filter(Boolean).join('\n'))}</td>
            ${showReporting ? `<td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-size: 12px; white-space: nowrap;">${escapeHtml(reportingDate(item) || '—')}</td>` : ''}
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; text-align: center; font-size: 13px;">${qty}</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; text-align: right; font-size: 13px; font-weight: 600;">Rs ${lineTotal.toLocaleString()}</td>
          </tr>`;
        });
      } else {
        servicesRows = `<tr><td colspan="4" style="padding: 16px; border-bottom: 1px solid #e2e8f0; text-align: center; color: #94a3b8; font-size: 13px;">No specific services recorded</td></tr>`;
      }

      // Create a temporary container styled for standard A4 page rendering
      const container = document.createElement('div');
      container.style.position = 'fixed';
      container.style.left = '-9999px';
      container.style.top = '0';
      container.style.width = '794px';
      container.style.backgroundColor = '#ffffff';
      container.style.color = '#1e293b';
      container.style.fontFamily = "Arial, Helvetica, sans-serif";
      container.style.boxSizing = 'border-box';
      container.style.padding = '44px 40px';
      container.style.zIndex = '-9999';

      container.innerHTML = `
        <div style="text-align: center; padding-bottom: 18px; margin-bottom: 24px; border-bottom: 2px solid #1d4ed8;">
          <h1 style="font-size: 26px; color: #1d4ed8; font-weight: 800; letter-spacing: -0.5px; margin: 0 0 4px 0;">Prime Diagnostic Centre</h1>
          <p style="font-size: 12px; color: #64748b; margin: 0 0 12px 0; line-height: 1.4;">0314-1117447 &bull; Civil Hospital Road, Off M.A. Jinnah Road, Karachi</p>
          <div style="display: inline-block; background: #eff6ff; border: 1px solid #bfdbfe; padding: 6px 18px; border-radius: 20px; font-size: 12px; color: #1e40af; font-weight: 600;">
            ${receiptId} &nbsp;&bull;&nbsp; ${orderDate}
            ${selectedOrder.sample_collected_at ? '<br>' + escapeHtml(sampleDetails(selectedOrder.sample_collected_at)) : ''}
          </div>
        </div>

        <div style="margin-bottom: 22px;">
          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #1d4ed8; margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid #e2e8f0;">
            Patient Information
          </div>
          <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px 20px; background: #f8fafc; padding: 16px; border-radius: 8px; border: 1px solid #e2e8f0;">
            <div>
              <div style="font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;">Patient Name</div>
              <div style="font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 2px;">${escapeHtml(patient.name) || 'N/A'}</div>
            </div>
            <div>
              <div style="font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;">Contact / Phone</div>
              <div style="font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 2px;">${escapeHtml(patient.phone_number) || 'N/A'}</div>
            </div>
            <div>
              <div style="font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;">Age / Gender</div>
              <div style="font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 2px;">${[patient.age, patient.gender].filter(Boolean).join(' / ') || 'N/A'}</div>
            </div>
            <div>
              <div style="font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;">Referred By</div>
              <div style="font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 2px;">${escapeHtml(patient.referred_by) || 'Self / Walk-in'}</div>
            </div>
            <div>
              <div style="font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;">Department</div>
              <div style="font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 2px;">${escapeHtml(patient.department) || 'N/A'}</div>
            </div>
            <div style="grid-column: span 2;">
              <div style="font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 8px;">
                ${patient.film ? '✓ Film &nbsp;&nbsp;' : ''}
                ${patient.image ? '✓ Image &nbsp;&nbsp;' : ''}
                ${patient.report ? '✓ Report' : ''}
              </div>
            </div>
            <div style="grid-column: span 2;">
              <div style="font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;">Visit Description</div>
              <div style="font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 2px;">${escapeHtml(patient.visit_description) || 'N/A'}</div>
            </div>
            <div style="grid-column: span 3;">
              <div style="font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;">History</div>
              <div style="border: 1px solid #cbd5e1; border-radius: 4px; padding: 6px 8px; margin-top: 4px; min-height: 52px;">
                ${patient.history && patient.history.trim() ? `
                  <div style="font-size: 13px; font-weight: 500; color: #0f172a; white-space: pre-wrap; line-height: 1.3;">${escapeHtml(patient.history)}</div>
                ` : `
                  <div style="border-bottom: 1px dotted #94a3b8; height: 16px;"></div>
                  <div style="border-bottom: 1px dotted #94a3b8; height: 16px;"></div>
                  <div style="height: 16px;"></div>
                `}
              </div>
            </div>
          </div>
        </div>

        ${reportingText.trim() ? `
        <div style="margin-bottom: 22px;">
          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #1d4ed8; margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid #e2e8f0;">
            Diagnostic Findings & Reporting
          </div>
          <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px 18px;">
            <div style="font-size: 13px; line-height: 1.7; color: #166534; font-weight: 500; white-space: pre-wrap;">${escapeHtml(reportingText)}</div>
          </div>
        </div>
        ` : ''}

        <div style="margin-bottom: 22px;">
          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #1d4ed8; margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid #e2e8f0;">
            Services Rendered
          </div>
          <table style="width: 100%; border-collapse: collapse;">
            <thead>
              <tr style="background: #f1f5f9;">
                <th style="padding: 10px 14px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; font-weight: 700; text-align: left; border-bottom: 2px solid #cbd5e1;">#</th>
                <th style="padding: 10px 14px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; font-weight: 700; text-align: left; border-bottom: 2px solid #cbd5e1;">${showReporting ? 'Test / Service' : 'Service'}</th>
                ${showReporting ? '<th style="padding: 10px 14px; font-size: 11px; text-transform: uppercase; color: #475569; text-align: left; border-bottom: 2px solid #cbd5e1; white-space: nowrap;">Reporting Date &amp; Time</th>' : ''}
                <th style="padding: 10px 14px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; font-weight: 700; text-align: center; border-bottom: 2px solid #cbd5e1;">Qty</th>
                <th style="padding: 10px 14px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; font-weight: 700; text-align: right; border-bottom: 2px solid #cbd5e1;">Amount (PKR)</th>
              </tr>
            </thead>
            <tbody>${servicesRows}</tbody>
          </table>
          <div style="margin-top: 12px; padding-top: 10px; border-top: 1px solid #e2e8f0;">
            <div style="display: flex; justify-content: space-between; padding: 4px 14px; font-size: 13px; color: #475569;">
              <span>Subtotal</span><span>Rs ${subtotal.toLocaleString()}</span>
            </div>
            ${discount > 0 ? `
            <div style="display: flex; justify-content: space-between; padding: 4px 14px; font-size: 13px; color: #dc2626;">
              <span>Discount Applied</span><span>- Rs ${discount.toLocaleString()}</span>
            </div>` : ''}
            <div style="display: flex; justify-content: space-between; padding: 8px 14px 4px 14px; font-size: 15px; font-weight: 800; color: #1d4ed8; border-top: 2px solid #1d4ed8; margin-top: 6px;">
              <span>Final Total</span><span>Rs ${finalTotal.toLocaleString()}</span>
            </div>
            <div style="display: flex; justify-content: space-between; padding: 4px 14px; font-size: 13px; color: #475569;">
              <span>Paid</span><span>Rs ${Number(selectedOrder.paid_amount_pkr ?? finalTotal).toLocaleString()}</span>
            </div>
            <div style="display: flex; justify-content: space-between; padding: 4px 14px; font-size: 13px; font-weight: 700; color: #0f172a;">
              <span>Balance due</span><span>Rs ${Math.max(0, finalTotal - Number(selectedOrder.paid_amount_pkr ?? finalTotal)).toLocaleString()}</span>
            </div>
          </div>
        </div>

        <div style="display: flex; justify-content: space-between; margin-top: 40px; padding-top: 24px;">
          <div style="width: 180px; text-align: center;">
            <div style="border-top: 1px solid #94a3b8; margin-bottom: 6px;"></div>
            <div style="font-size: 11px; color: #64748b; font-weight: 600; text-transform: uppercase;">Medical Technologist</div>
          </div>
          <div style="width: 180px; text-align: center;">
            <div style="border-top: 1px solid #94a3b8; margin-bottom: 6px;"></div>
            <div style="font-size: 11px; color: #64748b; font-weight: 600; text-transform: uppercase;">Pathologist / Consultant</div>
          </div>
        </div>

        <div style="margin-top: 32px; text-align: center; padding-top: 16px; border-top: 1px solid #e2e8f0;">
          <p style="font-size: 10px; color: #94a3b8; line-height: 1.5; margin: 0 0 2px 0;">Prime Diagnostic Centre &bull; RC 8-5-2, Mohanlal Bhagwandas Building, Civil Hospital Road, Karachi</p>
          <p style="font-size: 10px; color: #94a3b8; line-height: 1.5; margin: 0;">Report generated on ${format(new Date(), 'MMMM dd, yyyy — hh:mm a')}</p>
        </div>
      `;

      document.body.appendChild(container);

      // Render container to high-res canvas
      const canvas = await html2canvas(container, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff'
      });

      document.body.removeChild(container);

      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('p', 'mm', 'a4');
      const imgWidth = 210; // A4 width in mm
      const pageHeight = 297; // A4 height in mm
      const imgHeight = (canvas.height * imgWidth) / canvas.width;

      if (imgHeight <= pageHeight) {
        pdf.addImage(imgData, 'PNG', 0, 0, imgWidth, imgHeight);
      } else {
        let heightLeft = imgHeight;
        let position = 0;

        pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;

        while (heightLeft > 0) {
          position = heightLeft - imgHeight;
          pdf.addPage();
          pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
          heightLeft -= pageHeight;
        }
      }

      const patientName = (patient.name || 'Patient').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      pdf.save(`Patient_Report_${patientName}_${receiptId}.pdf`);
    } catch (err) {
      console.error("PDF download failed:", err);
      alert("Failed to download PDF. Please try again.");
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleReprintReceipt = async () => {
    if (!selectedOrder || orderItems.length === 0) return;
    setIsReprinting(true);

    try {
      // Step 1: Print Customer Slip (original)
      setReprintMode('original');
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      window.print();

      // Step 2: Ask to print PDC Slip
      if (window.confirm("Customer slip printed. Click OK to print PDC Slip.")) {
        setReprintMode('token');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        window.print();
      }
    } finally {
      setReprintMode(null);
      setIsReprinting(false);
    }
  };

  const handlePrintLabel = () => {
    if (!selectedOrder) return;
    setLabelPrintMode(true);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
        setLabelPrintMode(false);
      });
    });
  };

  const handleDeleteClick = async () => {
    if (role === 'admin') {
      if (window.confirm("Are you sure you want to permanently delete this patient and their order?")) {
        await directDelete();
      }
    } else {
      // Receptionist: Generate request
      generateOTPRequest();
    }
  };

  const directDelete = async () => {
    setIsDeleting(true);
    try {
      const { error } = await supabase.rpc('admin_delete_order', {
        p_order_id: selectedOrder.id
      });
      if (error) throw error;
      
      setAllOrders(prev => prev.filter(o => o.id !== selectedOrder.id));
      closeModal();
      setClosing(await loadDailyClosing());
    } catch (err) {
      console.error("Direct delete failed:", err);
      alert("Failed to delete record.");
    } finally {
      setIsDeleting(false);
    }
  };

  const generateOTPRequest = async () => {
    setIsDeleting(true);
    try {
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const { error } = await supabase
        .from('deletion_requests')
        .insert([{
          order_id: selectedOrder.id,
          patient_name: selectedOrder.patients?.name || 'Unknown',
          otp_code: otp,
          requested_by: user.id
        }]);
        
      if (error) throw error;
      
      setShowOtpModal(true);
    } catch (err) {
      console.error("Failed to generate OTP request:", err);
      alert("Failed to request deletion authorization.");
    } finally {
      setIsDeleting(false);
    }
  };

  const submitOtp = async () => {
    if (!otpInput) return;
    setIsOtpSubmitting(true);
    try {
      const { error } = await supabase.rpc('delete_order_with_otp', {
        p_order_id: selectedOrder.id,
        p_otp_code: otpInput
      });
      
      if (error) {
        if (error.message.includes('Invalid or expired OTP')) {
          alert('Invalid or expired OTP. Please check with the Admin.');
        } else {
          throw error;
        }
      } else {
        setAllOrders(prev => prev.filter(o => o.id !== selectedOrder.id));
        setShowOtpModal(false);
        setOtpInput('');
        closeModal();
        setClosing(await loadDailyClosing());
      }
    } catch (err) {
      console.error("OTP deletion failed:", err);
      alert("Failed to delete record.");
    } finally {
      setIsOtpSubmitting(false);
    }
  };

  return (
    <div className="dashboard-layout">
      {/* Top Controls: Advanced Filters */}
      <div className="dashboard-controls-advanced mb-4">
        
        <div className="filter-group">
          <span className="filter-label">Bookings</span>
          <div className="time-filters" role="group" aria-label="Bookings">
            {[false, true].map(lab => (
              <button key={String(lab)} className={labOnly === lab ? 'filter-btn active' : 'filter-btn'}
                aria-pressed={labOnly === lab} onClick={() => { setLabOnly(lab); setServiceFilter(''); }}>
                {lab ? 'Lab Bookings' : 'All Bookings'}
              </button>
            ))}
          </div>
        </div>
        {/* Date Filters */}
        <div className="filter-group">
          <label className="filter-label"><Calendar size={14}/> Timeframe</label>
          <div className="time-filters-advanced">
            <div className="time-filters">
              <button className={`filter-btn ${dateFilterType === 'all' ? 'active' : ''}`} onClick={() => setDateFilterType('all')}>All Time</button>
              <button className={`filter-btn ${dateFilterType === 'daily' ? 'active' : ''}`} onClick={() => setDateFilterType('daily')}>Daily</button>
              <button className={`filter-btn ${dateFilterType === 'weekly' ? 'active' : ''}`} onClick={() => setDateFilterType('weekly')}>Weekly</button>
              <button className={`filter-btn ${dateFilterType === 'month' ? 'active' : ''}`} onClick={() => setDateFilterType('month')}>Monthly</button>
              <button className={`filter-btn ${dateFilterType === 'custom' ? 'active' : ''}`} onClick={() => setDateFilterType('custom')}>Custom</button>
            </div>
            
            {dateFilterType === 'month' && (
              <input 
                type="month" 
                className="form-control" 
                value={filterMonth}
                onChange={e => setFilterMonth(e.target.value)}
              />
            )}

            {dateFilterType === 'custom' && (
              <div className="date-range-inputs">
                <input 
                  type="date" 
                  className="form-control" 
                  value={filterStartDate}
                  onChange={e => setFilterStartDate(e.target.value)}
                />
                <span className="text-muted">to</span>
                <input 
                  type="date" 
                  className="form-control" 
                  value={filterEndDate}
                  onChange={e => setFilterEndDate(e.target.value)}
                />
              </div>
            )}
          </div>
        </div>

        {/* Service Filter */}
        <div className="filter-group">
          <label className="filter-label"><Filter size={14}/> Filter by Service</label>
          <select 
            className="form-control" 
            value={serviceFilter}
            onChange={e => setServiceFilter(e.target.value)}
            style={{ width: '250px' }}
          >
            <option value="">All Services</option>
            {servicesList.filter(s => !s.parent_id && (!labOnly || s.is_lab)).map(parentService => {
              const children = servicesList.filter(s => s.parent_id === parentService.id);
              
              if (children.length > 0) {
                return (
                  <optgroup key={parentService.id} label={parentService.service_name}>
                    <option value={parentService.id}>All {parentService.service_name}</option>
                    {children.map(child => (
                      <option key={child.id} value={child.id}>
                        {child.service_name}
                      </option>
                    ))}
                  </optgroup>
                );
              } else {
                return (
                  <option key={parentService.id} value={parentService.id}>
                    {parentService.service_name}
                  </option>
                );
              }
            })}
          </select>
        </div>
      </div>

      {/* Overview Cards */}
      <div className="stats-grid mb-4" style={{ gridTemplateColumns: role === 'admin' ? 'repeat(2, 1fr)' : '1fr' }}>
        {role === 'admin' && (
        <div className="stat-card">
          <div className="stat-icon bg-blue-100 text-blue-600">
            <TrendingUp size={24} />
          </div>
          <div className="stat-details">
            <span className="stat-label">
              {serviceFilter ? 'Service Revenue' : labOnly ? 'Booking totals (including non-lab items)' : 'Total Revenue'}
            </span>
            <span className="stat-value">Rs {totalRevenue.toLocaleString()}</span>
          </div>
        </div>
        )}
        
        <div className="stat-card">
          <div className="stat-icon bg-green-100 text-green-600">
            <Users size={24} />
          </div>
          <div className="stat-details">
            <span className="stat-label">Total Visits</span>
            <span className="stat-value">{totalPatients}</span>
          </div>
        </div>
      </div>

      <section className="card mb-4" aria-label="Daily sales closing">
        <div className="card-header">Daily Sales Closing · Today (Karachi)</div>
        {!closing || closing.error ? (
          <p className="daily-closing-message" role="status">
            {closing?.error ? 'Daily closing could not be loaded.' : 'Loading daily closing…'}
          </p>
        ) : (
          <>
            {closing.setupRequired && (
              <p className="daily-closing-message" role="status">Balance payment setup is pending. Daily received amounts use the old calculation until the database migration is applied.</p>
            )}
            <div className="daily-closing-grid">
              {[
                ['Received', closing.received],
                ['Payable (balance due)', closing.payable],
                ['Bank / Card', closing.bank],
                ['Cash', closing.cash],
              ].map(([label, value]) => (
                label.startsWith('Payable') ? (
                <button type="button" className="stat-card payable-card" key={label}
                  onClick={() => setShowDueOrders(value => !value)} aria-expanded={showDueOrders}
                  title={closing.dueOrders.length ? closing.dueOrders.map(order => `${order.name}: Rs ${order.due.toLocaleString()} due`).join('\n') : 'No outstanding balances'}>
                  <div className="stat-details">
                    <span className="stat-label">Payable (all dates) · View patients</span>
                    <span className="stat-value">Rs {value.toLocaleString()}</span>
                  </div>
                </button>
                ) : (
                <div className="stat-card" key={label}>
                  <div className="stat-details">
                    <span className="stat-label">{label}</span>
                    <span className="stat-value">Rs {value.toLocaleString()}</span>
                  </div>
                </div>
                )
              ))}
            </div>
            {showDueOrders && (
              <div className="daily-due-section">
                <strong>Outstanding balances · {closing.dueOrders.length} {closing.dueOrders.length === 1 ? 'order' : 'orders'}</strong>
                {closing.dueOrders.length ? (
                  <div className="daily-due-list">
                    {closing.dueOrders.map(order => (
                      <div className="daily-due-item" key={order.id}>
                        <span><strong>{order.name}</strong>{order.mrNumber != null && ` · MR-${order.mrNumber}`}</span>
                        <span>Rs {order.total.toLocaleString()} total · Rs {order.paid.toLocaleString()} paid · <strong>Rs {order.due.toLocaleString()} due</strong></span>
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => openBalancePayment(order)} disabled={closing.setupRequired}>Receive payment</button>
                      </div>
                    ))}
                  </div>
                ) : <p>No outstanding balances.</p>}
                {paymentError && !paymentOrder && <p role="alert" className="text-danger">{paymentError}</p>}
              </div>
            )}
            {closing.unclassified > 0 && (
              <p className="daily-closing-message">Received with unknown payment method: Rs {closing.unclassified.toLocaleString()}</p>
            )}
          </>
        )}
      </section>

      {/* History Table */}
      <div className="card flex-1" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div className="card-header flex-between">
          <span>{labOnly ? 'Lab Bookings' : 'Patient History'}</span>
          
          {/* Search Bar & Refresh */}
          <div className="table-actions">
            <div className="search-bar">
              <Search size={18} className="search-icon" />
              <input 
                type="text" 
                placeholder="Search by name, phone, or MR#..." 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <button className="btn btn-outline" onClick={fetchDashboardData}>
              Refresh
            </button>
          </div>
        </div>
        
        <div className="card-body p-0" style={{ overflowY: 'auto' }}>
          {isLoading ? (
            <div className="skeleton-table">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="skeleton-row">
                  <div className="skeleton-cell skeleton-w-20"></div>
                  <div className="skeleton-cell skeleton-w-20"></div>
                  <div className="skeleton-cell skeleton-w-20"></div>
                  <div className="skeleton-cell skeleton-w-30"></div>
                  <div className="skeleton-cell skeleton-w-10"></div>
                </div>
              ))}
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="empty-state">No records found.</div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="table-responsive">
                <table className="data-table mobile-cards">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>MR #</th>
                      <th>Patient Name</th>
                      <th>{labOnly ? 'Tests and sample time' : 'Visit Description'}</th>
                      <th className="text-right">Order Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedOrders.map(order => (
                      <Fragment key={order.id}>
                        <tr className="main-row">
                          <td data-label="Date">
                            <div className="date-cell">
                              <Calendar size={14} className="text-muted" />
                              {format(parseISO(order.order_date), 'MMM dd, yyyy - hh:mm a')}
                            </div>
                          </td>
                          <td data-label="MR #">
                            <span style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--primary)' }}>
                              {order.patients?.mr_number ? `MR-${order.patients.mr_number}` : '—'}
                            </span>
                          </td>
                          <td data-label="Patient Name">
                            <button 
                              className="patient-name-btn"
                              onClick={() => handlePatientClick(order)}
                            >
                              {order.patients?.name || 'Unknown'}
                            </button>
                            {order.patients?.phone_number && (
                              <div className="text-muted" style={{fontSize: '0.8rem', marginTop: '4px'}}>
                                {order.patients.phone_number}
                              </div>
                            )}
                          </td>
                          <td data-label={labOnly ? 'Lab tests' : 'Visit Description'} className="text-muted max-w-xs">
                            {!labOnly && (order.patients?.visit_description || '-')}
                            {labSummary(order)}
                          </td>
                          <td data-label="Order Total" className="text-right font-semibold text-primary">
                            Rs {order.final_total_pkr}
                          </td>
                        </tr>
                        <tr className="expenses-row">
                          <td colSpan="5">
                            <div className="expenses-inline-container">
                              <div className="expense-item">
                                <span className="expense-item-label">Injections Cost:</span>
                                <div className="expense-input-wrapper">
                                  <span>Rs</span>
                                  <input 
                                    type="number" 
                                    min="0"
                                    value={order.injections_cost_pkr === 0 && !order.isEditing_injections ? '' : order.injections_cost_pkr}
                                    placeholder="0"
                                    onChange={(e) => {
                                      let val = e.target.value;
                                      if (Number(val) < 0) val = '0';
                                      setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, injections_cost_pkr: val, isEditing_injections: true } : o));
                                    }}
                                    onBlur={(e) => {
                                      setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, isEditing_injections: false } : o));
                                      handleExpenseChange(order.id, 'injections_cost_pkr', e.target.value);
                                    }} 
                                  />
                                </div>
                              </div>
                              
                              <div className="expense-item">
                                <span className="expense-item-label">Commission:</span>
                                <div className="expense-input-wrapper">
                                  <span>Rs</span>
                                  <input 
                                    type="number" 
                                    min="0"
                                    value={order.commission_pkr === 0 && !order.isEditing_commission ? '' : order.commission_pkr}
                                    placeholder="0"
                                    onChange={(e) => {
                                      let val = e.target.value;
                                      if (Number(val) < 0) val = '0';
                                      setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, commission_pkr: val, isEditing_commission: true } : o));
                                    }}
                                    onBlur={(e) => {
                                      setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, isEditing_commission: false } : o));
                                      handleExpenseChange(order.id, 'commission_pkr', e.target.value);
                                    }} 
                                  />
                                </div>
                              </div>

                              <div className="expense-item">
                                <span className="expense-item-label">Reporting Cost:</span>
                                <div className="expense-input-wrapper">
                                  <span>Rs</span>
                                  <input 
                                    type="number" 
                                    min="0"
                                    value={order.reporting_cost_pkr === 0 && !order.isEditing_reporting ? '' : order.reporting_cost_pkr}
                                    placeholder="0"
                                    onChange={(e) => {
                                      let val = e.target.value;
                                      if (Number(val) < 0) val = '0';
                                      setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, reporting_cost_pkr: val, isEditing_reporting: true } : o));
                                    }}
                                    onBlur={(e) => {
                                      setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, isEditing_reporting: false } : o));
                                      handleExpenseChange(order.id, 'reporting_cost_pkr', e.target.value);
                                    }} 
                                  />
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="mobile-cards-list mobile-only">
                {paginatedOrders.map(order => (
                  <div key={order.id} className="patient-card" onClick={() => handlePatientClick(order)}>
                    <div className="patient-card-top">
                      <div className="patient-card-info">
                        <span className="patient-card-name">{order.patients?.name || 'Unknown'}</span>
                        {order.patients?.phone_number && (
                          <span className="patient-card-phone">{order.patients.phone_number}</span>
                        )}
                      </div>
                      <div className="patient-card-amount">Rs {order.final_total_pkr?.toLocaleString()}</div>
                    </div>
                    <div className="patient-card-meta">
                      <span className="patient-card-date">
                        <Calendar size={12} />
                        {format(parseISO(order.order_date), 'MMM dd, yyyy • hh:mm a')}
                      </span>
                      <span className="patient-card-receipt">{order.patients?.mr_number ? `MR-${order.patients.mr_number}` : `#${order.id.substring(0, 8).toUpperCase()}`}</span>
                    </div>
                    {labSummary(order)}
                    {order.patients?.visit_description && (
                      <div className="patient-card-desc">{order.patients.visit_description}</div>
                    )}
                    <div className="patient-card-expenses" onClick={(e) => e.stopPropagation()}>
                      <div className="mobile-expense-field">
                        <label>Injections</label>
                        <div className="mobile-expense-input">
                          <span>Rs</span>
                          <input 
                            type="number" min="0"
                            value={order.injections_cost_pkr === 0 && !order.isEditing_injections ? '' : order.injections_cost_pkr}
                            placeholder="0"
                            onChange={(e) => {
                              let val = e.target.value;
                              if (Number(val) < 0) val = '0';
                              setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, injections_cost_pkr: val, isEditing_injections: true } : o));
                            }}
                            onBlur={(e) => {
                              setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, isEditing_injections: false } : o));
                              handleExpenseChange(order.id, 'injections_cost_pkr', e.target.value);
                            }} 
                          />
                        </div>
                      </div>
                      <div className="mobile-expense-field">
                        <label>Commission</label>
                        <div className="mobile-expense-input">
                          <span>Rs</span>
                          <input 
                            type="number" min="0"
                            value={order.commission_pkr === 0 && !order.isEditing_commission ? '' : order.commission_pkr}
                            placeholder="0"
                            onChange={(e) => {
                              let val = e.target.value;
                              if (Number(val) < 0) val = '0';
                              setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, commission_pkr: val, isEditing_commission: true } : o));
                            }}
                            onBlur={(e) => {
                              setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, isEditing_commission: false } : o));
                              handleExpenseChange(order.id, 'commission_pkr', e.target.value);
                            }} 
                          />
                        </div>
                      </div>
                      <div className="mobile-expense-field">
                        <label>Reporting</label>
                        <div className="mobile-expense-input">
                          <span>Rs</span>
                          <input 
                            type="number" min="0"
                            value={order.reporting_cost_pkr === 0 && !order.isEditing_reporting ? '' : order.reporting_cost_pkr}
                            placeholder="0"
                            onChange={(e) => {
                              let val = e.target.value;
                              if (Number(val) < 0) val = '0';
                              setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, reporting_cost_pkr: val, isEditing_reporting: true } : o));
                            }}
                            onBlur={(e) => {
                              setAllOrders(prev => prev.map(o => o.id === order.id ? { ...o, isEditing_reporting: false } : o));
                              handleExpenseChange(order.id, 'reporting_cost_pkr', e.target.value);
                            }} 
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="dashboard-pagination" aria-label="Order pages">
                <span>Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filteredOrders.length)} of {filteredOrders.length} visits</span>
                <div>
                  <button type="button" className="btn btn-outline" disabled={currentPage <= 1} onClick={() => setCurrentPage(page => Math.max(1, page - 1))}>Previous</button>
                  <span>Page {currentPage} of {pageCount}</span>
                  <button type="button" className="btn btn-outline" disabled={currentPage >= pageCount} onClick={() => setCurrentPage(page => Math.min(pageCount, page + 1))}>Next</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Order Details Modal */}
      {selectedOrder && (
        <div className="modal-overlay visit-overlay" onClick={closeModal}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="visit-title" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2 id="visit-title">Visit Details</h2>
              <button className="close-btn" aria-label="Close visit details" onClick={closeModal}><X size={20} /></button>
            </div>
            
            <div className="modal-body">
              <div className="patient-summary" style={{ position: 'relative' }}>
                <div className="visit-actions">
                  {role === 'admin' && (
                    <button 
                      className="btn btn-sm btn-outline" 
                      style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                      onClick={() => {
                        if (isEditing) {
                          handleSaveEdit();
                        } else {
                          setIsEditing(true);
                        }
                      }}
                    >
                      {isEditing ? <><Check size={14} /> Save</> : <><Edit size={14} /> Edit</>}
                    </button>
                  )}
                  {!isEditing && (
                    <>
                      <button 
                        className="btn btn-sm btn-outline reprint-btn" 
                        style={{ display: 'flex', alignItems: 'center', gap: '4px', borderColor: 'var(--primary)', color: 'var(--primary)' }}
                        onClick={handleReprintReceipt}
                        disabled={isReprinting || isModalLoading || orderItems.length === 0}
                      >
                        <Printer size={14} /> {isReprinting ? 'Printing...' : 'Reprint'}
                      </button>
                      <button
                        className="btn btn-sm btn-outline"
                        style={{ display: 'flex', alignItems: 'center', gap: '4px', borderColor: '#059669', color: '#059669' }}
                        onClick={handleExportPDF}
                        disabled={isModalLoading || isExportingPdf}
                        title="Download patient report as PDF"
                      >
                        <FileText size={14} /> {isExportingPdf ? 'Downloading...' : 'Export PDF'}
                      </button>
                      <button
                        className="btn btn-sm btn-outline"
                        style={{ display: 'flex', alignItems: 'center', gap: '4px', borderColor: '#7c3aed', color: '#7c3aed' }}
                        onClick={handlePrintLabel}
                        disabled={isModalLoading || orderItems.length === 0}
                        title="Print patient label sticker"
                      >
                        <Tag size={14} /> Print Label
                      </button>
                      <button 
                        className="btn btn-sm btn-outline" 
                        style={{ display: 'flex', alignItems: 'center', gap: '4px', borderColor: 'var(--danger)', color: 'var(--danger)' }}
                        onClick={handleDeleteClick}
                        disabled={isDeleting}
                      >
                        <X size={14} /> {isDeleting ? 'Processing...' : 'Delete'}
                      </button>
                    </>
                  )}
                </div>
                
                {isEditing ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <div>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Name</label>
                        <input className="form-control form-control-sm" value={editForm.name} onChange={e => setEditForm({...editForm, name: e.target.value})} />
                      </div>
                      <div>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Phone</label>
                        <input className="form-control form-control-sm" value={editForm.phone_number} onChange={e => setEditForm({...editForm, phone_number: e.target.value})} />
                      </div>
                      <div>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Age</label>
                        <input className="form-control form-control-sm" value={editForm.age} onChange={e => setEditForm({...editForm, age: e.target.value})} />
                      </div>
                      <div>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Gender</label>
                        <select className="form-control form-control-sm" value={editForm.gender} onChange={e => setEditForm({...editForm, gender: e.target.value})}>
                          <option value="">Select</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Referred By</label>
                        <input className="form-control form-control-sm" value={editForm.referred_by} onChange={e => setEditForm({...editForm, referred_by: e.target.value})} />
                      </div>
                      <div>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Department / Specialty</label>
                        <input className="form-control form-control-sm" value={editForm.department} onChange={e => setEditForm({...editForm, department: e.target.value})} placeholder="e.g. Neuro, Cardio" />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Visit Description</label>
                        <textarea className="form-control form-control-sm" value={editForm.visit_description} onChange={e => setEditForm({...editForm, visit_description: e.target.value})} rows="2" />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>History</label>
                        <textarea className="form-control form-control-sm" value={editForm.history} onChange={e => setEditForm({...editForm, history: e.target.value})} rows="3" placeholder="Enter patient history notes..." />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label className="text-muted" style={{ fontSize: '0.8rem' }}>Reporting</label>
                        <textarea className="form-control form-control-sm" value={editForm.reporting} onChange={e => setEditForm({...editForm, reporting: e.target.value})} rows="2" placeholder="Enter reporting notes..." />
                      </div>
                      <div className="form-group" style={{ display: 'flex', gap: '1rem', marginTop: '1rem', marginBottom: '0.5rem', gridColumn: '1 / -1' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: '500' }}>
                          <input type="checkbox" checked={editForm.film} onChange={e => setEditForm({...editForm, film: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                          Film
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: '500' }}>
                          <input type="checkbox" checked={editForm.image} onChange={e => setEditForm({...editForm, image: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                          Image
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: '500' }}>
                          <input type="checkbox" checked={editForm.report} onChange={e => setEditForm({...editForm, report: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                          Report
                        </label>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <h3 style={{ marginBottom: '4px' }}>{selectedOrder.patients?.name || 'Unknown'}</h3>
                        <p className="text-muted" style={{ marginBottom: '4px' }}>
                          {selectedOrder.patients?.mr_number && <span style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--primary)', marginRight: '8px' }}>MR-{selectedOrder.patients.mr_number}</span>}
                          {format(parseISO(selectedOrder.order_date), 'MMMM dd, yyyy - hh:mm a')}
                        </p>
                        {selectedOrder.patients?.phone_number && <p className="text-muted" style={{ marginBottom: 0 }}>{selectedOrder.patients.phone_number}</p>}
                      </div>
                      <div style={{ textAlign: 'right', fontSize: '0.9rem' }}>
                        {selectedOrder.patients?.age && <div className="text-muted" style={{ marginBottom: '4px' }}>Age: <strong style={{ color: 'var(--text-main)' }}>{selectedOrder.patients.age}</strong></div>}
                        {selectedOrder.patients?.gender && <div className="text-muted" style={{ marginBottom: '4px' }}>Sex: <strong style={{ color: 'var(--text-main)' }}>{selectedOrder.patients.gender}</strong></div>}
                        {selectedOrder.patients?.referred_by && <div className="text-muted" style={{ marginBottom: '4px' }}>Ref: <strong style={{ color: 'var(--text-main)' }}>{selectedOrder.patients.referred_by}</strong></div>}
                        {selectedOrder.patients?.department && <div className="text-muted" style={{ marginBottom: '4px' }}>Dept: <strong style={{ color: 'var(--text-main)' }}>{selectedOrder.patients.department}</strong></div>}
                      </div>
                    </div>
                    
                    <div style={{ display: 'flex', gap: '15px', marginTop: '8px', fontWeight: 'bold' }}>
                      {selectedOrder.patients?.film && <span>✓ Film</span>}
                      {selectedOrder.patients?.image && <span>✓ Image</span>}
                      {selectedOrder.patients?.report && <span>✓ Report</span>}
                    </div>
                    
                    {selectedOrder.patients?.visit_description && (
                      <p className="visit-desc" style={{ marginTop: '0.75rem' }}>"{selectedOrder.patients.visit_description}"</p>
                    )}

                    {/* History - Read only in view mode */}
                    {selectedOrder.patients?.history && (
                      <div style={{ marginTop: '0.75rem', padding: '0.5rem 0.75rem', background: 'var(--primary-light)', borderRadius: 'var(--radius-sm)', fontSize: '0.875rem' }}>
                        <strong style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>History:</strong>
                        <p style={{ margin: '4px 0 0 0', whiteSpace: 'pre-wrap' }}>{selectedOrder.patients.history}</p>
                      </div>
                    )}

                    {/* Reporting - Editable by both admin and receptionist */}
                    <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                      <label className="text-muted" style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '4px' }}>Reporting</label>
                      <textarea 
                        className="form-control form-control-sm"
                        value={editForm.reporting}
                        onChange={e => setEditForm({...editForm, reporting: e.target.value})}
                        onBlur={() => handleReportingSave(editForm.reporting)}
                        rows="3"
                        placeholder="Enter reporting notes for this visit..."
                        style={{ fontSize: '0.875rem', resize: 'vertical' }}
                      />
                      <span className="text-muted" style={{ fontSize: '0.72rem', display: 'block', marginTop: '3px' }}>
                        Notes auto-save for this visit only when you leave this box.
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="services-list">
                <h4>Services Rendered</h4>
                {selectedOrder.sample_collected_at && <p>{sampleDetails(selectedOrder.sample_collected_at)}</p>}
                {isModalLoading ? (
                  <p className="text-muted text-center py-4">Loading services...</p>
                ) : orderItems.length === 0 ? (
                  <p className="text-muted text-center py-4">No services found.</p>
                ) : (
                  <ul className="items-ul">
                    {orderItems.map((item, idx) => (
                      <li key={item.id ?? idx} className="item-li">
                        <div className="item-li-info">
                          <span className="item-li-name">{item.services.service_name}<small style={{ display: 'block', whiteSpace: 'pre-line' }}>{discountDetails(item)}</small></span>
                          <span className="item-li-qty">x{item.quantity}</span>
                        </div>
                        <span className="item-li-price">Rs {(item.unit_price_pkr ?? item.services.price_pkr) * item.quantity}</span>
                        {item.is_lab && (
                          <ReportingEditor item={item} order={selectedOrder}
                            editable={role === 'admin' || role === 'receptionist'}
                            onSaved={timestamp => setOrderItems(rows => rows.map(row =>
                              row === item ? { ...row, reporting_at: timestamp } : row
                            ))} />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="order-totals">
                <div className="totals-row">
                  <span>Subtotal</span>
                  <span>Rs {isEditing ? (Number(editForm.final_total_pkr) + Number(editForm.discount_applied_pkr)) : (Number(selectedOrder.final_total_pkr) + Number(selectedOrder.discount_applied_pkr))}</span>
                </div>
                <div className="totals-row text-danger">
                  <span>Discount</span>
                  {isEditing ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <span>- Rs</span>
                      <input type="number" className="form-control form-control-sm" style={{ width: '80px', padding: '2px 5px' }} value={editForm.discount_applied_pkr} onChange={e => setEditForm({...editForm, discount_applied_pkr: e.target.value})} />
                    </div>
                  ) : (
                    <span>- Rs {selectedOrder.discount_applied_pkr}</span>
                  )}
                </div>
                <div className="totals-row grand-total">
                  <span>Final Total</span>
                  {isEditing ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <span className="text-primary">Rs</span>
                      <input type="number" className="form-control form-control-sm" style={{ width: '100px', fontWeight: 'bold' }} value={editForm.final_total_pkr} onChange={e => setEditForm({...editForm, final_total_pkr: e.target.value})} />
                    </div>
                  ) : (
                    <span className="text-primary">Rs {selectedOrder.final_total_pkr}</span>
                  )}
                </div>
                <div className="totals-row">
                  <span>Paid</span>
                  {isEditing ? (
                    <input type="number" className="form-control form-control-sm" style={{ width: '100px' }} min="0" step="1" value={editForm.paid_amount_pkr} placeholder={String(editForm.final_total_pkr)} onChange={e => setEditForm({...editForm, paid_amount_pkr: e.target.value})} aria-label="Paid amount in rupees" />
                  ) : (
                    <span>Rs {Number(selectedOrder.paid_amount_pkr ?? selectedOrder.final_total_pkr).toLocaleString()}</span>
                  )}
                </div>
                <div className="totals-row">
                  <span>Balance due</span>
                  <strong>Rs {Math.max(0, Number(isEditing ? editForm.final_total_pkr : selectedOrder.final_total_pkr) - Number(isEditing ? (editForm.paid_amount_pkr === '' ? editForm.final_total_pkr : editForm.paid_amount_pkr) : (selectedOrder.paid_amount_pkr ?? selectedOrder.final_total_pkr))).toLocaleString()}</strong>
                </div>
                {!isEditing && Number(selectedOrder.final_total_pkr) > Number(selectedOrder.paid_amount_pkr ?? selectedOrder.final_total_pkr) && (
                  <button type="button" className="btn btn-primary" onClick={() => openBalancePayment(selectedOrder)} disabled={!closing || closing.setupRequired || closing.error}>Receive payment</button>
                )}
                {paymentError && !paymentOrder && <p role="alert" className="text-danger">{paymentError}</p>}
              </div>
              {!isEditing && paymentHistory.length > 0 && (
                <div className="payment-history">
                  <h4>Payment history</h4>
                  {paymentHistory.map(payment => (
                    <div className="totals-row" key={payment.id}>
                      <span>{payment.kind === 'booking' ? 'Booking' : 'Balance'} · {format(parseISO(payment.received_at), 'MMM dd, yyyy · hh:mm a')} · {payment.payment_method}</span>
                      <strong>Rs {Number(payment.amount_pkr).toLocaleString()}</strong>
                    </div>
                  ))}
                </div>
              )}

            </div>
          </div>
        </div>
      )}

      {paymentOrder && (
        <div className="modal-overlay" onClick={() => !isReceivingPayment && setPaymentOrder(null)}>
          <div className="modal-content payment-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Receive balance payment">
            <div className="modal-header">
              <h2>Receive payment</h2>
              <button type="button" className="close-btn" onClick={() => setPaymentOrder(null)} disabled={isReceivingPayment} aria-label="Close"><X size={20} /></button>
            </div>
            <div className="modal-body">
              <p><strong>{paymentOrder.name}</strong>{paymentOrder.mrNumber != null && ` · MR-${paymentOrder.mrNumber}`}</p>
              <p>Final total: Rs {paymentOrder.total.toLocaleString()} · Already paid: Rs {paymentOrder.paid.toLocaleString()}</p>
              <p><strong>Balance due: Rs {paymentOrder.due.toLocaleString()}</strong></p>
              <label className="form-label" htmlFor="balance-payment-amount">Amount received (Rs)</label>
              <input id="balance-payment-amount" className="form-control" type="number" min="1" max={paymentOrder.due} step="1" value={paymentAmount} onChange={e => setPaymentAmount(e.target.value)} />
              <label className="form-label" htmlFor="balance-payment-method">Received by</label>
              <select id="balance-payment-method" className="form-control" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                <option value="Cash">Cash</option>
                <option value="Card">Card / Bank</option>
              </select>
              {paymentError && <p role="alert" className="text-danger">{paymentError}</p>}
              <button type="button" className="btn btn-primary payment-submit" onClick={receiveBalancePayment} disabled={isReceivingPayment}>
                {isReceivingPayment ? 'Saving...' : `Record Rs ${Number(paymentAmount || 0).toLocaleString()} payment`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden Reprint Receipt (visible only during print) */}
      {reprintMode && selectedOrder && (
        <div id="reprint-receipt">
          {/* Customer Slip */}
          {reprintMode === 'original' && (
            <>
              <div className="receipt-header">
                <img src={logoImg} alt="Prime Diagnostic Centre Logo" className="receipt-logo" style={{ margin: '0 auto 10px auto', display: 'block', maxWidth: '100%' }} />
                <h2>Prime Diagnostic Centre</h2>
                <p>0314-1117447</p>
                <p><strong>Customer Slip</strong></p>
              </div>
              <div className="receipt-details">
                {selectedOrder.sample_collected_at && <p><strong>{sampleDetails(selectedOrder.sample_collected_at)}</strong></p>}
                <p><strong>MR #:</strong> {selectedOrder.patients?.mr_number ? `MR-${selectedOrder.patients.mr_number}` : 'N/A'}</p>
                <p><strong>Date:</strong> {format(parseISO(selectedOrder.order_date), 'MMM dd, yyyy - hh:mm a')}</p>
                <p><strong>Patient:</strong> {selectedOrder.patients?.name || 'N/A'}</p>
                {(selectedOrder.patients?.age || selectedOrder.patients?.gender) && (
                  <p>
                    {selectedOrder.patients?.age && <span><strong>Age:</strong> {selectedOrder.patients.age} &nbsp;&nbsp;</span>}
                    {selectedOrder.patients?.gender && <span><strong>Gender:</strong> {selectedOrder.patients.gender}</span>}
                  </p>
                )}
                {selectedOrder.patients?.referred_by && <p><strong>Referred by:</strong> {selectedOrder.patients.referred_by}</p>}
                {selectedOrder.patients?.phone_number && <p><strong>Phone:</strong> {selectedOrder.patients.phone_number}</p>}
                {selectedOrder.patients?.hospital && <p><strong>Hospital:</strong> {selectedOrder.patients.hospital}</p>}
                {selectedOrder.patients?.department && <p><strong>Dept:</strong> {selectedOrder.patients.department}</p>}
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
                  {orderItems.map((item, idx) => (
                    <tr key={idx}>
                      <td>{item.services.service_name}<div style={{ whiteSpace: 'pre-line', fontSize: '12px' }}>{discountDetails(item)}</div><ReportingLine item={item} /></td>
                      <td>{item.quantity}</td>
                      <td>Rs {(item.unit_price_pkr ?? item.services.price_pkr) * item.quantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ margin: '10px 0', fontSize: '13px', display: 'flex', gap: '15px', fontWeight: 'bold' }}>
                <span>{selectedOrder.patients?.film ? '☑' : '☐'} Film</span>
                <span>{selectedOrder.patients?.image ? '☑' : '☐'} Image</span>
                <span>{selectedOrder.patients?.report ? '☑' : '☐'} Report</span>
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
                  {selectedOrder.patients?.history && selectedOrder.patients.history.trim() ? (
                    <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: '1.3' }}>{selectedOrder.patients.history}</p>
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
                <p>Subtotal: <span>Rs {Number(selectedOrder.final_total_pkr) + Number(selectedOrder.discount_applied_pkr)}</span></p>
                <p>Discount: <span>Rs {selectedOrder.discount_applied_pkr}</span></p>
                <h3>Total: <span>Rs {selectedOrder.final_total_pkr}</span></h3>
                <p>Paid: <span>Rs {selectedOrder.paid_amount_pkr ?? selectedOrder.final_total_pkr}</span></p>
                <p>{Number(selectedOrder.final_total_pkr) > Number(selectedOrder.paid_amount_pkr ?? selectedOrder.final_total_pkr) ? 'Payable (balance due)' : 'Balance due'}: <span>Rs {Number(selectedOrder.final_total_pkr) - Number(selectedOrder.paid_amount_pkr ?? selectedOrder.final_total_pkr)}</span></p>
              </div>
              <div className="receipt-footer">
                {!orderItems.some(item => item.is_lab) && <p>Please collect your reports between 3:30 PM to 5:30 PM on reporting date</p>}
                <p>We wish you good health</p>
                <div style={{ borderTop: '1px dashed #000', margin: '15px 0' }}></div>
                <p style={{ textAlign: 'center', fontSize: '11px', lineHeight: '1.4' }}>Address: RC 8-5-2, Mohanlal Bhagwandas Building, Civil Hospital Road, Off M.A. Jinnah Road, Karachi</p>
              </div>
            </>
          )}

          {/* PDC Slip */}
          {reprintMode === 'token' && (
            <div className="token-receipt">
              <div className="receipt-header">
                <h2>Prime Diagnostic Centre</h2>
                <p><strong>PDC Slip</strong></p>
              </div>
              <div className="receipt-details">
                {selectedOrder.sample_collected_at && <p><strong>{sampleDetails(selectedOrder.sample_collected_at)}</strong></p>}
                <p><strong>MR #:</strong> {selectedOrder.patients?.mr_number ? `MR-${selectedOrder.patients.mr_number}` : 'N/A'}</p>
                <p><strong>Date:</strong> {format(parseISO(selectedOrder.order_date), 'MMM dd, yyyy - hh:mm a')}</p>
                <p><strong>Patient:</strong> {selectedOrder.patients?.name || 'N/A'}</p>
                {selectedOrder.patients?.age && <p><strong>Age:</strong> {selectedOrder.patients.age}</p>}
                {selectedOrder.patients?.referred_by && <p><strong>Referred by:</strong> {selectedOrder.patients.referred_by}</p>}
                {selectedOrder.patients?.hospital && <p><strong>Hospital:</strong> {selectedOrder.patients.hospital}</p>}
                {selectedOrder.patients?.department && <p><strong>Dept:</strong> {selectedOrder.patients.department}</p>}
              </div>
              <table className="receipt-items">
                <thead>
                  <tr>
                    <th>Service</th>
                    <th>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {orderItems.map((item, idx) => (
                    <tr key={idx}>
                      <td>{item.services.service_name}<ReportingLine item={item} /></td>
                      <td>{item.quantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ margin: '10px 0', fontSize: '13px', display: 'flex', gap: '15px', fontWeight: 'bold' }}>
                <span>{selectedOrder.patients?.film ? '☑' : '☐'} Film</span>
                <span>{selectedOrder.patients?.image ? '☑' : '☐'} Image</span>
                <span>{selectedOrder.patients?.report ? '☑' : '☐'} Report</span>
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
                  {selectedOrder.patients?.history && selectedOrder.patients.history.trim() ? (
                    <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: '1.3' }}>{selectedOrder.patients.history}</p>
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
      )}

      {/* Hidden Print Label */}
      {labelPrintMode && selectedOrder && (
        <PatientLabel
          mrNumber={selectedOrder.patients?.mr_number != null ? `MR-${selectedOrder.patients.mr_number}` : 'N/A'}
          name={selectedOrder.patients?.name || ''}
          date={selectedOrder.order_date ? format(parseISO(selectedOrder.order_date), 'dd MMM yyyy') : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
          tests={orderItems.map(item => item.services?.service_name || '').filter(Boolean).join(', ')}
          referredBy={selectedOrder.patients?.referred_by || ''}
        />
      )}

      {/* OTP Modal for Receptionist */}
      {showOtpModal && (
        <div className="modal-overlay" style={{ zIndex: 1100 }}>
          <div className="modal-content" style={{ maxWidth: '400px', textAlign: 'center', padding: '2rem' }}>
            <h2 style={{ marginBottom: '1rem', color: 'var(--danger)' }}>Authorization Required</h2>
            <p className="text-muted" style={{ marginBottom: '1.5rem' }}>
              A deletion request has been sent. Please ask the Admin for the 6-digit Authorization Code to proceed.
            </p>
            <input 
              type="text" 
              className="form-control" 
              placeholder="Enter 6-digit OTP" 
              value={otpInput}
              onChange={e => setOtpInput(e.target.value)}
              style={{ fontSize: '1.25rem', letterSpacing: '0.2em', textAlign: 'center', marginBottom: '1.5rem' }}
              maxLength={6}
            />
            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
              <button className="btn btn-outline" onClick={() => setShowOtpModal(false)} disabled={isOtpSubmitting}>
                Cancel
              </button>
              <button className="btn btn-primary" style={{ backgroundColor: 'var(--danger)' }} onClick={submitOtp} disabled={isOtpSubmitting || otpInput.length < 6}>
                {isOtpSubmitting ? 'Verifying...' : 'Confirm Deletion'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
