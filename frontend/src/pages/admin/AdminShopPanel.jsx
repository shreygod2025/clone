import { useEffect, useState, useMemo } from 'react';
import fetchClient from '@/utils/fetchClient';
import {
  Loader2, Search, Package, Truck, CheckCircle2, ExternalLink, Eye, RefreshCw,
  Copy, ShieldCheck, RotateCcw, X, Download, ArrowUpDown, Upload, Plus,
  Smartphone, Banknote, FileSpreadsheet,
} from 'lucide-react';
import { toast } from 'sonner';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import TablePagination, { paginateList } from '../../components/common/TablePagination';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const matchesSearch = (o, s) =>
  o.order_no?.toLowerCase().includes(s) ||
  o.shipping?.email?.toLowerCase().includes(s) ||
  o.shipping?.phone?.includes(s) ||
  o.shipping?.full_name?.toLowerCase().includes(s) ||
  (o.items || []).some((it) => (it.product_title || it.title || it.name || '').toLowerCase().includes(s));
const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/**
 * AdminShopPanel — Robotics Shop orders manager.
 * Standalone page (kept for legacy /admin/shop route) AND embeddable section
 * (via <ShopOrdersSection />) inside the unified /admin/orders page.
 *
 * The Purchase Orders and Products tabs were removed per request — purchase
 * orders auto-flow to the vendor on payment success, and products are now
 * managed end-to-end on the vendor panel itself.
 */
const AdminShopPanel = () => (
  <AdminLayout title="Robotics Shop">
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Robotics Shop Orders</h1>
          <p className="text-sm text-slate-500">Track customer orders and copy vendor tracking links.</p>
        </div>
      </div>
      <OrdersTab />
    </div>
  </AdminLayout>
);

/**
 * ShopOrdersSection — same orders UI but without AdminLayout chrome. Designed
 * to be dropped inside the existing /admin/orders page as a subsection.
 */
export const ShopOrdersSection = () => <OrdersTab embedded />;

const OrdersTab = ({ embedded = false }) => {
  const { getAuthHeaders } = useAuth();
  const [orders, setOrders] = useState([]);
  const [serverStats, setServerStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [sortKey, setSortKey] = useState('date_desc'); // date_desc | date_asc | product_asc | product_desc
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState(null);
  const [verifyingId, setVerifyingId] = useState(null);
  const [refundOrder, setRefundOrder] = useState(null);
  const [showOfflineImport, setShowOfflineImport] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [posByOrderId, setPosByOrderId] = useState({});
  const [updatingDelivery, setUpdatingDelivery] = useState({}); // {orderId: true}

  const updateDeliveryStatus = async (order, newStatus) => {
    if (!newStatus || newStatus === order.fulfillment_status) return;
    setUpdatingDelivery((m) => ({ ...m, [order.id]: true }));
    try {
      const { data } = await fetchClient.patch(
        `${API}/admin/shop/orders/${order.id}`,
        { fulfillment_status: newStatus },
        { headers: getAuthHeaders() },
      );
      // Optimistic replace in local state
      setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, ...data.order } : o)));
      toast.success(`Delivery updated to ${newStatus}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not update delivery status');
    } finally {
      setUpdatingDelivery((m) => { const n = { ...m }; delete n[order.id]; return n; });
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetchClient.get(`${API}/admin/shop/orders`, {
        headers: getAuthHeaders(),
        params: {
          status: statusFilter || undefined,
          payment_method: paymentMethodFilter || undefined,
          limit: 2000,
        },
      });
      const list = res.data?.orders || [];
      setOrders(list);
      fetchClient.get(`${API}/admin/shop/orders/stats`, { headers: getAuthHeaders() })
        .then((r) => setServerStats(r.data)).catch(() => setServerStats(null));
      // Bulk-fetch POs for paid orders so the table can show tracking inline.
      const paid = list.filter((o) => o.payment_status === 'paid' && (o.purchase_orders?.length || 0) > 0);
      if (paid.length) {
        const all = await Promise.all(
          paid.map((o) =>
            fetchClient
              .get(`${API}/shop/order/${o.id}`, { headers: getAuthHeaders() })
              .then((r) => [o.id, r.data?.purchase_orders || []])
              .catch(() => [o.id, []])
          )
        );
        setPosByOrderId(Object.fromEntries(all));
      } else {
        setPosByOrderId({});
      }
    } catch (e) {
      toast.error('Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  const sync = async () => {
    setSyncing(true);
    try {
      const r = await fetchClient.post(`${API}/admin/shop/sync`, {}, { headers: getAuthHeaders() });
      toast.success(`Synced ${r.data.total_products} products · ${r.data.visible_products} visible on shop`);
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const fetchAllOrders = async () => {
    const all = [];
    for (let offset = 0; ; offset += 1000) {
      const r = await fetchClient.get(`${API}/admin/shop/orders`, {
        headers: getAuthHeaders(),
        params: {
          status: statusFilter || undefined,
          payment_method: paymentMethodFilter || undefined,
          limit: 1000,
          offset,
        },
      });
      const page = r.data?.orders || [];
      all.push(...page);
      if (page.length < 1000 || all.length >= (r.data?.total || 0)) break;
    }
    return all;
  };

  const exportXlsx = async () => {
    try {
      const XLSX = await import('xlsx');
      const everything = await fetchAllOrders();
      const q = search.trim().toLowerCase();
      const source = everything
        .filter((o) => !q || matchesSearch(o, q))
        .filter((o) => !productFilter || (o.items || []).some((it) => (it.product_title || it.title || it.name) === productFilter));
      const rows = source.map((o) => {
        const items = o.items || [];
        const productName = items.length === 1
          ? (items[0].product_title || items[0].title || items[0].name || '')
          : items.map((it) => `${it.product_title || it.title || it.name || ''} × ${it.quantity}`).join('\n');
        return {
          'Order #': o.order_no || '',
          'Order Date': o.created_at ? new Date(o.created_at).toLocaleString('en-IN') : '',
          'Customer Name': o.shipping?.full_name || '',
          'Email': o.shipping?.email || '',
          'Phone': o.shipping?.phone || '',
          'Address': [o.shipping?.line1, o.shipping?.line2].filter(Boolean).join(', '),
          'City': o.shipping?.city || '',
          'State': o.shipping?.state || '',
          'Pincode': o.shipping?.pincode || '',
          'Product Name': productName,
          'Units': items.reduce((a, it) => a + (it.quantity || 0), 0),
          'Total (INR)': o.total || 0,
          'Payment Status': o.payment_status || '',
          'Payment Method': o.payment_method || (o.is_offline ? 'GPay' : 'Cashfree'),
          'Transaction Ref': o.transaction_ref || '',
          'Tracking Links': (posByOrderId[o.id] || [])
            .map((p) => p.vendor_tracking_url).filter(Boolean).join(' | '),
        };
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = [
        { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 26 }, { wch: 14 },
        { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 40 }, { wch: 8 },
        { wch: 12 }, { wch: 14 }, { wch: 40 },
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Shop Orders');
      const day = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `oll-shop-orders-${day}.xlsx`);
      toast.success(`Exported ${rows.length} orders`);
    } catch (e) {
      toast.error('Export failed');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, paymentMethodFilter]);

  // Distinct product names for the product filter dropdown.
  const productOptions = useMemo(() => {
    const s = new Set();
    for (const o of orders) {
      for (const it of (o.items || [])) {
        const n = (it.product_title || it.title || it.name || '').trim();
        if (n) s.add(n);
      }
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [orders]);

  const primaryProduct = (o) => {
    const it = o.items?.[0];
    return (it?.product_title || it?.title || it?.name || '').trim();
  };

  const filtered = useMemo(() => {
    let rows = orders;
    if (search.trim()) {
      const s = search.trim().toLowerCase();
      rows = rows.filter((o) => matchesSearch(o, s));
    }
    if (productFilter) {
      rows = rows.filter((o) =>
        (o.items || []).some(
          (it) => (it.product_title || it.title || it.name) === productFilter,
        ),
      );
    }
    // Sort — non-destructive copy
    const sorted = [...rows];
    if (sortKey === 'date_asc') {
      sorted.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    } else if (sortKey === 'product_asc') {
      sorted.sort((a, b) => primaryProduct(a).localeCompare(primaryProduct(b)));
    } else if (sortKey === 'product_desc') {
      sorted.sort((a, b) => primaryProduct(b).localeCompare(primaryProduct(a)));
    } else {
      // date_desc default
      sorted.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    }
    return sorted;
  }, [orders, search, productFilter, sortKey]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, paymentMethodFilter, productFilter, sortKey, pageSize]);

  const { pageItems: paginatedOrders } = useMemo(
    () => paginateList(filtered, currentPage, pageSize),
    [filtered, currentPage, pageSize],
  );

  // Stats come from the server aggregate across ALL orders (not just the loaded list).
  const stats = {
    totalOrders: serverStats?.total_orders ?? 0,
    paidCount: serverStats?.paid_count ?? 0,
    totalRevenue: serverStats?.paid_revenue ?? 0,
    paidShipping: serverStats?.paid_shipping ?? 0,
    aov: serverStats?.aov ?? 0,
    pendingCount: serverStats?.pending_count ?? 0,
    pendingRevenue: serverStats?.pending_value ?? 0,
    refundedCount: serverStats?.refunded_count ?? 0,
    refundedValue: serverStats?.refunded_amount ?? 0,
    netRevenue: serverStats?.net_revenue ?? 0,
  };

  const copyTracking = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Tracking link copied');
    } catch {
      toast.error('Could not copy — please copy manually');
    }
  };

  const verifyWithCashfree = async (order) => {
    setVerifyingId(order.id);
    try {
      const r = await fetchClient.post(`${API}/admin/shop/orders/${order.id}/verify`, {}, { headers: getAuthHeaders() });
      const { old_status, new_status, cashfree_status, status_changed, message } = r.data || {};
      if (status_changed) {
        toast.success(`Status updated: ${old_status} → ${new_status}`);
        await load();
      } else if (message) {
        toast.info(message);
      } else {
        toast.info(`Cashfree says: ${cashfree_status || new_status}`);
      }
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Verify failed');
    } finally {
      setVerifyingId(null);
    }
  };

  const onRefundDone = async () => {
    setRefundOrder(null);
    await load();
  };

  return (
    <div className={embedded ? '' : ''}>
      {/* Shop-specific stats — total orders + revenue (paid + pending). */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5" data-testid="shop-stats">
        <StatCard
          label="Total Orders"
          value={stats.totalOrders}
          sub={stats.refundedCount ? `${stats.refundedCount} refunded · ${fmtINR(stats.refundedValue)}` : undefined}
          accent="from-slate-700 to-slate-500"
          testId="shop-stat-total-orders"
        />
        <StatCard
          label="Revenue (Paid)"
          value={fmtINR(stats.totalRevenue)}
          sub={`${stats.paidCount} paid order${stats.paidCount === 1 ? '' : 's'} · incl. ${fmtINR(stats.paidShipping)} shipping${stats.netRevenue !== stats.totalRevenue ? ` · net after refunds ${fmtINR(stats.netRevenue)}` : ''}`}
          accent="from-emerald-700 to-emerald-500"
          testId="shop-stat-revenue"
        />
        <StatCard
          label="Pending"
          value={stats.pendingCount}
          sub={`${fmtINR(stats.pendingRevenue)} not yet paid`}
          accent="from-amber-600 to-amber-400"
          testId="shop-stat-pending"
        />
        <StatCard
          label="AOV (Paid)"
          value={fmtINR(stats.aov)}
          sub="avg order value"
          accent="from-indigo-700 to-indigo-500"
          testId="shop-stat-aov"
        />
      </div>

      <div className="flex flex-wrap gap-3 mb-4 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute top-3 left-3 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by order #, email, phone…"
            className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-200 rounded-lg bg-white"
            data-testid="shop-orders-search"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-4 py-2.5 text-sm border border-slate-200 rounded-lg bg-white"
          data-testid="shop-orders-filter"
        >
          <option value="">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="paid">Paid</option>
          <option value="refunded">Refunded</option>
        </select>
        <select
          value={paymentMethodFilter}
          onChange={(e) => setPaymentMethodFilter(e.target.value)}
          className="px-4 py-2.5 text-sm border border-slate-200 rounded-lg bg-white"
          data-testid="shop-orders-method-filter"
        >
          <option value="">All Payment Modes</option>
          <option value="Cashfree">Online (Cashfree)</option>
          <option value="GPay">GPay</option>
          <option value="Cash">Cash</option>
        </select>
        <select
          value={productFilter}
          onChange={(e) => setProductFilter(e.target.value)}
          className="px-4 py-2.5 text-sm border border-slate-200 rounded-lg bg-white max-w-[240px]"
          data-testid="shop-orders-product-filter"
        >
          <option value="">All Products</option>
          {productOptions.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
        <select
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value)}
          className="px-4 py-2.5 text-sm border border-slate-200 rounded-lg bg-white"
          data-testid="shop-orders-sort"
        >
          <option value="date_desc">Order Date · Newest first</option>
          <option value="date_asc">Order Date · Oldest first</option>
          <option value="product_asc">Product · A → Z</option>
          <option value="product_desc">Product · Z → A</option>
        </select>
        <button
          onClick={() => setShowOfflineImport(true)}
          className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg transition-colors"
          data-testid="shop-orders-import-offline"
          title="Import offline orders paid via GPay or Cash (Excel/CSV or manual entry)"
        >
          <Upload className="w-3.5 h-3.5" /> Import Offline (GPay / Cash)
        </button>
        <button
          onClick={exportXlsx}
          className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg transition-colors"
          data-testid="shop-orders-export"
          title="Download the current (filtered) list of orders as an Excel file"
        >
          <Download className="w-3.5 h-3.5" /> Export XLSX
        </button>
        <button
          onClick={sync}
          disabled={syncing || loading}
          className="inline-flex items-center gap-2 bg-slate-900 hover:bg-[#D63031] disabled:bg-slate-400 text-white text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg transition-colors"
          data-testid="shop-orders-sync"
          title="Re-fetch the vendor catalog now (bypasses the 5-min cache)"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Syncing…' : 'Sync from Vendor'}
        </button>
      </div>

      {loading ? (
        <Skeleton />
      ) : filtered.length === 0 ? (
        <Empty msg="No orders yet." />
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <TablePagination
            position="top"
            totalItems={filtered.length}
            currentPage={currentPage}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(v) => { setPageSize(v); setCurrentPage(1); }}
            itemLabel="orders"
            testIdPrefix="shop-orders"
          />
          <table className="w-full text-sm" data-testid="shop-orders-table">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left">Order</th>
                <th className="px-4 py-3 text-left">Customer</th>
                <th className="px-4 py-3 text-left">Address · City</th>
                <th className="px-4 py-3 text-left">Items</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-center">Payment</th>
                <th className="px-4 py-3 text-center">Delivery</th>
                <th className="px-4 py-3 text-left">Tracking</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {paginatedOrders.map((o) => {
                const pos = posByOrderId[o.id] || [];
                const trackable = pos.filter((p) => p.vendor_tracking_url);
                return (
                  <tr
                    key={o.id}
                    className="border-t border-slate-100 hover:bg-slate-50/60"
                    data-testid={`shop-order-row-${o.id}`}
                  >
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{o.order_no}</p>
                      <p className="text-xs text-slate-400">{new Date(o.created_at).toLocaleString('en-IN')}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-700">{o.shipping?.full_name}</p>
                      <p className="text-xs text-slate-500">{o.shipping?.email || '—'}</p>
                      <p className="text-xs text-slate-500">{o.shipping?.phone}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-[220px]" data-testid={`shop-order-address-${o.id || o.order_no}`}>
                      <p className="line-clamp-2" title={[o.shipping?.line1, o.shipping?.line2].filter(Boolean).join(', ')}>{[o.shipping?.line1, o.shipping?.line2].filter(Boolean).join(', ') || '—'}</p>
                      <p className="font-semibold text-slate-800 mt-0.5">{[o.shipping?.city, o.shipping?.state].filter(Boolean).join(', ')}{o.shipping?.pincode ? ` · ${o.shipping.pincode}` : ''}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p className="font-semibold text-slate-800 line-clamp-2 max-w-[280px]" title={(o.items || []).map((it) => `${it.product_title || it.title || it.name || ''} × ${it.quantity}`).join('\n')}>
                        {(() => {
                          const items = o.items || [];
                          if (items.length === 0) return '—';
                          const primary = items[0].product_title || items[0].title || items[0].name || '';
                          if (items.length === 1) return primary;
                          return `${primary} + ${items.length - 1} more`;
                        })()}
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {(o.items || []).reduce((a, it) => a + (it.quantity || 0), 0)} unit(s)
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold">
                      {fmtINR(o.total)}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <Badge
                          label={o.payment_status}
                          color={o.payment_status === 'paid' ? 'green' : o.payment_status === 'refunded' ? 'purple' : 'amber'}
                        />
                        {(() => {
                          const pm = (o.payment_method || (o.is_offline ? 'GPay' : 'Cashfree')).trim();
                          const pml = pm.toLowerCase();
                          const pmCls = pml === 'gpay'
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : pml === 'cash'
                            ? 'bg-teal-50 text-teal-700 border border-teal-200'
                            : 'bg-slate-100 text-slate-600 border border-slate-200';
                          return (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${pmCls}`}
                              data-testid={`shop-order-method-${o.id}`}
                            >
                              {pml === 'gpay' && <Smartphone className="w-2.5 h-2.5" />}
                              {pml === 'cash' && <Banknote className="w-2.5 h-2.5" />}
                              {pm}
                            </span>
                          );
                        })()}
                        {o.transaction_ref && (
                          <span className="text-[10px] text-slate-400 font-mono truncate max-w-[110px]" title={o.transaction_ref}>
                            {o.transaction_ref}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <select
                        value={o.fulfillment_status || 'pending'}
                        onChange={(e) => updateDeliveryStatus(o, e.target.value)}
                        disabled={!!updatingDelivery[o.id] || o.payment_status !== 'paid'}
                        className={`text-xs font-semibold rounded-full px-2.5 py-1 border focus:outline-none focus:ring-2 focus:ring-[#D63031] disabled:opacity-50 ${
                          o.fulfillment_status === 'delivered' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : o.fulfillment_status === 'dispatched' ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          : o.fulfillment_status === 'cancelled' ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                        title={o.payment_status !== 'paid' ? 'Payment must be PAID before updating delivery' : 'Update delivery status — reflects in learner\'s My Bookings'}
                        data-testid={`shop-order-delivery-${o.id}`}
                      >
                        <option value="pending">Pending</option>
                        <option value="dispatched">Dispatched</option>
                        <option value="delivered">Delivered</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      {updatingDelivery[o.id] && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin inline ml-1.5 text-slate-400" />
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {trackable.length === 0 ? (
                        <span className="text-xs text-slate-400">—</span>
                      ) : (
                        <div className="space-y-1.5" data-testid={`shop-order-tracking-${o.id}`}>
                          {trackable.map((p, i) => (
                            <div key={p.id} className="inline-flex items-center gap-1.5 max-w-full">
                              <a
                                href={p.vendor_tracking_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs font-semibold text-[#D63031] hover:underline inline-flex items-center gap-1 max-w-[180px] truncate"
                                title={p.vendor_tracking_url}
                                data-testid={`shop-order-track-link-${o.id}-${i}`}
                              >
                                <ExternalLink className="w-3 h-3 flex-shrink-0" />
                                {trackable.length > 1 ? `Shipment ${i + 1}` : 'Open link'}
                              </a>
                              <button
                                onClick={() => copyTracking(p.vendor_tracking_url)}
                                className="text-[10px] font-bold uppercase tracking-wider text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded px-2 py-1 inline-flex items-center gap-1"
                                title="Copy tracking link"
                                data-testid={`shop-order-copy-${o.id}-${i}`}
                              >
                                <Copy className="w-3 h-3" />
                                Copy
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-3">
                        {o.payment_status !== 'paid' && o.payment_status !== 'refunded' && !o.is_offline && (
                          <button
                            onClick={() => verifyWithCashfree(o)}
                            disabled={verifyingId === o.id}
                            className="text-indigo-600 hover:text-indigo-800 disabled:text-slate-300 inline-flex items-center gap-1 text-xs font-semibold"
                            title="Re-check this order's payment status with Cashfree"
                            data-testid={`shop-order-verify-${o.id}`}
                          >
                            {verifyingId === o.id
                              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              : <ShieldCheck className="w-3.5 h-3.5" />}
                            {verifyingId === o.id ? 'Verifying…' : 'Verify'}
                          </button>
                        )}
                        {o.payment_status === 'paid' && !o.is_offline && Boolean(o.cashfree_order_id) && (
                          <button
                            onClick={() => setRefundOrder(o)}
                            className="text-purple-600 hover:text-purple-800 inline-flex items-center gap-1 text-xs font-semibold"
                            title="Initiate a Cashfree refund"
                            data-testid={`shop-order-refund-${o.id}`}
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Refund
                          </button>
                        )}
                        <button
                          onClick={() => setDetail(o)}
                          className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 text-xs font-semibold"
                          data-testid={`shop-order-view-${o.id}`}
                        >
                          <Eye className="w-3.5 h-3.5" /> View
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <TablePagination
            totalItems={filtered.length}
            currentPage={currentPage}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(v) => { setPageSize(v); setCurrentPage(1); }}
            itemLabel="orders"
            testIdPrefix="shop-orders"
          />
        </div>
      )}

      {detail && <OrderDetailModal order={detail} onClose={() => setDetail(null)} />}
      {refundOrder && (
        <RefundModal
          order={refundOrder}
          onClose={() => setRefundOrder(null)}
          onDone={onRefundDone}
          getAuthHeaders={getAuthHeaders}
        />
      )}
      {showOfflineImport && (
        <OfflineImportModal
          onClose={() => setShowOfflineImport(false)}
          onImported={() => { load(); }}
          getAuthHeaders={getAuthHeaders}
        />
      )}
    </div>
  );
};


const RefundModal = ({ order, onClose, onDone, getAuthHeaders }) => {
  const orderTotal = Number(order.total) || 0;
  const [amount, setAmount] = useState(String(orderTotal));
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    const value = parseFloat(amount);
    if (!value || value <= 0) {
      toast.error('Please enter a valid refund amount');
      return;
    }
    if (value > orderTotal) {
      toast.error('Refund amount cannot exceed the order total');
      return;
    }
    setSubmitting(true);
    try {
      const r = await fetchClient.post(
        `${API}/admin/shop/orders/${order.id}/refund`,
        { refund_amount: value, refund_note: note || 'Admin initiated refund' },
        { headers: getAuthHeaders() }
      );
      toast.success(`Refund of ₹${value.toLocaleString('en-IN')} initiated. ID: ${r.data.refund_id}`);
      onDone();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Refund failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
      data-testid="shop-order-refund-modal"
    >
      <div
        className="bg-white rounded-2xl max-w-md w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b">
          <div>
            <h3 className="font-bold text-lg text-slate-900 flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-purple-600" /> Refund via Cashfree
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Order {order.order_no} · Paid ₹{orderTotal.toLocaleString('en-IN')}
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-900" data-testid="shop-refund-close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1 block">
              Refund amount (INR)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              max={orderTotal}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm"
              data-testid="shop-refund-amount"
            />
            <p className="text-[11px] text-slate-500 mt-1">Cannot exceed ₹{orderTotal.toLocaleString('en-IN')} (order total).</p>
          </div>
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1 block">
              Reason / Note
            </label>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Reason shared internally on the Cashfree refund record"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
              data-testid="shop-refund-note"
            />
          </div>
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
            This will call Cashfree PGOrderCreateRefund on <strong>{order.cashfree_order_id}</strong>
            {' '}and mark the order as <strong>REFUNDED</strong>. Vendor purchase orders (if any) will NOT be recalled automatically.
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 font-semibold"
              data-testid="shop-refund-cancel"
            >
              Cancel
            </button>
            <button
              onClick={submit}
              disabled={submitting}
              className="inline-flex items-center gap-2 bg-purple-600 hover:bg-purple-700 disabled:bg-slate-400 text-white text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg"
              data-testid="shop-refund-submit"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              {submitting ? 'Refunding…' : 'Initiate Refund'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};


const OrderDetailModal = ({ order, onClose }) => {
  const { getAuthHeaders } = useAuth();
  const [pos, setPos] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchClient
      .get(`${API}/shop/order/${order.id}`, { headers: getAuthHeaders() })
      .then((r) => setPos(r.data?.purchase_orders || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [order.id, getAuthHeaders]);

  const trackable = pos.filter((p) => p.vendor_tracking_url);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto" data-testid="shop-order-detail-modal">
        <div className="flex items-center justify-between p-5 border-b">
          <div>
            <h3 className="font-bold text-lg">{order.order_no}</h3>
            <p className="text-xs text-slate-500">{new Date(order.created_at).toLocaleString('en-IN')}</p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-900 text-xl">×</button>
        </div>
        <div className="p-5 space-y-5">
          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs uppercase tracking-wider font-bold text-slate-400 mb-1">Customer</p>
              <p>{order.shipping?.full_name}</p>
              <p>{order.shipping?.email || '—'}</p>
              <p>{order.shipping?.phone}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider font-bold text-slate-400 mb-1">Shipping</p>
              <p>{order.shipping?.line1}</p>
              {order.shipping?.line2 && <p>{order.shipping.line2}</p>}
              <p>{order.shipping?.city}, {order.shipping?.state} - {order.shipping?.pincode}</p>
              {order.shipping?.notes && <p className="text-xs text-slate-500 mt-1">📝 {order.shipping.notes}</p>}
            </div>
          </div>

          <div>
            <p className="text-xs uppercase tracking-wider font-bold text-slate-400 mb-2">Items</p>
            <div className="space-y-2">
              {order.items?.map((it, i) => (
                <div key={i} className="flex gap-3 items-center bg-slate-50 rounded-lg p-3">
                  {it.image_url ? (
                    <img src={it.image_url} alt="" className="w-12 h-12 rounded object-cover" />
                  ) : (
                    <div className="w-12 h-12 rounded bg-slate-200 flex items-center justify-center text-slate-500">
                      <Package className="w-5 h-5" />
                    </div>
                  )}
                  <div className="flex-1">
                    <p className="text-sm font-medium">{it.name || it.product_title || it.title}</p>
                    <p className="text-xs text-slate-500">Qty {it.quantity}</p>
                  </div>
                  <span className="text-sm font-semibold">{fmtINR(it.line_total)}</span>
                </div>
              ))}
            </div>
            <div className="text-sm mt-3 space-y-1 text-right">
              <p>
                Payment Mode:{' '}
                <strong>{order.payment_method || (order.is_offline ? 'GPay' : 'Cashfree')}</strong>
                {order.transaction_ref ? ` · Ref: ${order.transaction_ref}` : ''}
              </p>
              <p>Subtotal: <strong>{fmtINR(order.subtotal)}</strong></p>
              <p>Delivery: <strong>₹{order.delivery_charge}</strong></p>
              <p className="text-base">Total Paid: <strong>{fmtINR(order.total)}</strong></p>
            </div>
          </div>

          {order.payment_status === 'refunded' && (
            <div className="rounded-lg bg-purple-50 border border-purple-200 p-3 text-xs text-purple-800">
              <p className="font-bold uppercase tracking-wider mb-1">Refunded</p>
              <p>Refund ID: <strong>{order.refund_id || '—'}</strong></p>
              <p>Amount: <strong>₹{Number(order.refund_amount || 0).toLocaleString('en-IN')}</strong></p>
              {order.refund_note && <p>Note: {order.refund_note}</p>}
              {order.refunded_at && <p>At: {new Date(order.refunded_at).toLocaleString('en-IN')}</p>}
              {order.refunded_by && <p>By: {order.refunded_by}</p>}
            </div>
          )}

          {loading ? null : trackable.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wider font-bold text-slate-400 mb-2">Tracking</p>
              <div className="space-y-2">
                {trackable.map((p, i) => (
                  <a key={p.id} href={p.vendor_tracking_url} target="_blank" rel="noopener noreferrer"
                    className="block text-sm text-[#D63031] hover:underline truncate">
                    {trackable.length > 1 ? `Shipment ${i + 1} — ` : ''}{p.vendor_tracking_url}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const Badge = ({ label, color }) => {
  const cls = {
    green: 'bg-emerald-100 text-emerald-700',
    amber: 'bg-amber-100 text-amber-700',
    red: 'bg-red-100 text-red-700',
    blue: 'bg-blue-100 text-blue-700',
    purple: 'bg-purple-100 text-purple-700',
    gray: 'bg-slate-200 text-slate-600',
  }[color] || 'bg-slate-100 text-slate-700';
  return (
    <span className={`inline-flex items-center text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full ${cls}`}>
      {label || '—'}
    </span>
  );
};

const fulfillmentColor = () => 'green';  // legacy — kept to avoid undefined ref

const Skeleton = ({ small }) => (
  <div className={`flex items-center justify-center ${small ? 'h-20' : 'h-64'} text-slate-400`}>
    <Loader2 className="w-6 h-6 animate-spin" />
  </div>
);

const Empty = ({ msg }) => (
  <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center text-slate-500">
    <Package className="w-10 h-10 mx-auto mb-3 opacity-40" />
    <p className="text-sm">{msg}</p>
  </div>
);

const StatCard = ({ label, value, sub, accent, testId }) => (
  <div
    className={`bg-gradient-to-br ${accent} rounded-xl p-4 text-white shadow-sm`}
    data-testid={testId}
  >
    <p className="text-white/70 text-[10px] font-bold uppercase tracking-widest mb-1.5">{label}</p>
    <p className="text-2xl font-bold leading-none">{value}</p>
    {sub && <p className="text-white/70 text-[11px] mt-1.5">{sub}</p>}
  </div>
);

const OfflineImportModal = ({ onClose, onImported, getAuthHeaders }) => {
  const [mode, setMode] = useState('bulk'); // 'bulk' | 'single'
  // Bulk state
  const [file, setFile] = useState(null);
  const [defaultPaymentMethod, setDefaultPaymentMethod] = useState('GPay');
  const [defaultDeliveryStatus, setDefaultDeliveryStatus] = useState('delivered');
  const [defaultFulfillmentType, setDefaultFulfillmentType] = useState('pickup');
  const [submitVendorPo, setSubmitVendorPo] = useState(false);
  const [importing, setImporting] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState(false);
  const [result, setResult] = useState(null);

  // Single offline order state
  const [catalog, setCatalog] = useState([]);
  const [single, setSingle] = useState({
    customer_name: '',
    phone: '',
    email: '',
    product_id: '',
    product_name: '',
    quantity: 1,
    unit_price: '',
    delivery_charge: '0',
    total_amount: '',
    payment_method: 'GPay',
    transaction_ref: '',
    order_date: new Date().toISOString().slice(0, 10),
    fulfillment_type: 'pickup',
    fulfillment_status: 'delivered',
    line1: '',
    city: '',
    state: '',
    pincode: '',
    notes: '',
    submit_vendor_po: false,
  });
  const [savingSingle, setSavingSingle] = useState(false);

  useEffect(() => {
    fetchClient
      .get(`${API}/admin/shop/products`, { headers: getAuthHeaders() })
      .then((r) => setCatalog(r.data?.products || []))
      .catch(() => {});
  }, [getAuthHeaders]);

  const downloadTemplate = async () => {
    setDownloadingTpl(true);
    try {
      const r = await fetchClient.get(`${API}/admin/shop/orders/offline-template`, {
        headers: getAuthHeaders(),
        responseType: 'blob',
      });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'offline_shop_orders_template.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Failed to download template');
    } finally {
      setDownloadingTpl(false);
    }
  };

  const handleBulkImport = async () => {
    if (!file) return toast.error('Please select an Excel or CSV file');
    setImporting(true);
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('default_payment_method', defaultPaymentMethod);
      fd.append('default_delivery_status', defaultDeliveryStatus);
      fd.append('default_fulfillment_type', defaultFulfillmentType);
      fd.append('submit_vendor_po', submitVendorPo ? 'true' : 'false');
      const r = await fetchClient.post(`${API}/admin/shop/orders/offline-import`, fd, {
        headers: { ...getAuthHeaders(), 'Content-Type': 'multipart/form-data' },
      });
      setResult(r.data);
      toast.success(r.data?.message || `Imported ${r.data?.imported_count || 0} orders`);
      if ((r.data?.imported_count || 0) > 0) onImported();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const handleSelectProduct = (pid) => {
    if (!pid) {
      setSingle((s) => ({ ...s, product_id: '' }));
      return;
    }
    const found = catalog.find((p) => p.id === pid);
    if (found) {
      const price = Number(found.selling_price || 0);
      setSingle((s) => ({
        ...s,
        product_id: found.id,
        product_name: found.name || '',
        unit_price: price > 0 ? String(price) : s.unit_price,
        total_amount: price > 0 ? String(price * (Number(s.quantity) || 1) + (Number(s.delivery_charge) || 0)) : s.total_amount,
      }));
    }
  };

  const updateQtyOrPrice = (patch) => {
    setSingle((s) => {
      const next = { ...s, ...patch };
      const qty = Math.max(1, Number(next.quantity) || 1);
      const up = Number(next.unit_price);
      const del = Number(next.delivery_charge) || 0;
      if (next.unit_price !== '' && !Number.isNaN(up)) {
        next.total_amount = String(Math.round((up * qty + del) * 100) / 100);
      }
      return next;
    });
  };

  const handleSingleSubmit = async (e) => {
    e.preventDefault();
    if (!single.customer_name.trim() || !single.phone.trim() || !single.product_name.trim()) {
      return toast.error('Customer Name, Phone, and Product Name are required');
    }
    setSavingSingle(true);
    try {
      const payload = {
        customer_name: single.customer_name.trim(),
        phone: single.phone.trim(),
        email: single.email.trim(),
        product_id: single.product_id || '',
        product_name: single.product_name.trim(),
        quantity: Math.max(1, parseInt(single.quantity, 10) || 1),
        unit_price: single.unit_price !== '' ? parseFloat(single.unit_price) : null,
        delivery_charge: parseFloat(single.delivery_charge) || 0,
        total_amount: single.total_amount !== '' ? parseFloat(single.total_amount) : null,
        payment_method: single.payment_method,
        transaction_ref: single.transaction_ref.trim(),
        order_date: single.order_date || undefined,
        fulfillment_type: single.fulfillment_type,
        fulfillment_status: single.fulfillment_status,
        line1: single.line1.trim(),
        city: single.city.trim(),
        state: single.state.trim(),
        pincode: single.pincode.trim(),
        notes: single.notes.trim(),
        submit_vendor_po: single.submit_vendor_po,
      };
      const r = await fetchClient.post(`${API}/admin/shop/orders/offline`, payload, {
        headers: getAuthHeaders(),
      });
      toast.success(`Added offline ${single.payment_method} order ${r.data?.order?.order_no || ''}`);
      onImported();
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to add offline order');
    } finally {
      setSavingSingle(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
      data-testid="shop-offline-import-modal"
    >
      <div
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b">
          <div>
            <h3 className="font-bold text-lg text-slate-900 flex items-center gap-2">
              <Upload className="w-4 h-4 text-indigo-600" /> Import Offline Shop Orders (GPay / Cash)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Record counter, event, or manual shop payments received via GPay or Cash.
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-900" data-testid="shop-offline-close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-4 flex gap-2 border-b">
          <button
            type="button"
            onClick={() => setMode('bulk')}
            className={`px-4 py-2 text-xs font-bold uppercase tracking-wider border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              mode === 'bulk' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
            data-testid="shop-offline-tab-bulk"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Bulk Import (Excel / CSV)
          </button>
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`px-4 py-2 text-xs font-bold uppercase tracking-wider border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              mode === 'single' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
            data-testid="shop-offline-tab-single"
          >
            <Plus className="w-3.5 h-3.5" /> Add Single Offline Order
          </button>
        </div>

        {mode === 'bulk' ? (
          <div className="p-5 space-y-4">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 flex items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-slate-800">Excel / CSV Columns</p>
                <p className="mt-0.5">
                  Required: <strong>Customer Name</strong>, <strong>Phone</strong>, <strong>Product Name</strong>. Optional:{' '}
                  <em>Payment Method (GPay / Cash), Transaction Ref, Quantity, Unit Price, Total Amount, Order Date, Email, Address, Delivery Status, Notes</em>.
                </p>
              </div>
              <button
                type="button"
                onClick={downloadTemplate}
                disabled={downloadingTpl}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50 text-xs font-semibold"
                data-testid="shop-offline-template-btn"
              >
                {downloadingTpl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                Sample Template
              </button>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                  Default Payment Mode
                </label>
                <select
                  value={defaultPaymentMethod}
                  onChange={(e) => setDefaultPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                  data-testid="shop-offline-default-method"
                >
                  <option value="GPay">GPay</option>
                  <option value="Cash">Cash</option>
                </select>
                <p className="text-[10px] text-slate-400 mt-0.5">Used when row leaves Payment Method blank.</p>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                  Default Delivery Status
                </label>
                <select
                  value={defaultDeliveryStatus}
                  onChange={(e) => setDefaultDeliveryStatus(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="delivered">Delivered</option>
                  <option value="pending">Pending</option>
                  <option value="dispatched">Dispatched</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                  Default Order Type
                </label>
                <select
                  value={defaultFulfillmentType}
                  onChange={(e) => setDefaultFulfillmentType(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="pickup">Offline / Pickup</option>
                  <option value="delivery">Home Delivery</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                Upload Excel (.xlsx) or CSV File
              </label>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full text-sm border border-slate-200 rounded-lg p-2 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-indigo-50 file:text-indigo-700 file:text-xs file:font-semibold hover:file:bg-indigo-100"
                data-testid="shop-offline-file-input"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={submitVendorPo}
                onChange={(e) => setSubmitVendorPo(e.target.checked)}
                className="rounded text-indigo-600"
              />
              Also submit Purchase Orders to Vendor Panel (for matching catalog products)
            </label>

            {result && (
              <div className="rounded-lg border p-3 text-xs space-y-1 bg-emerald-50 border-emerald-200 text-emerald-900">
                <p className="font-bold">{result.message}</p>
                {Array.isArray(result.errors) && result.errors.length > 0 && (
                  <ul className="list-disc pl-4 text-rose-700 max-h-28 overflow-y-auto">
                    {result.errors.map((er, idx) => (
                      <li key={idx}>Row {er.row}: {er.error}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleBulkImport}
                disabled={importing || !file}
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 text-white text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg"
                data-testid="shop-offline-import-submit"
              >
                {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                {importing ? 'Importing…' : 'Import Orders'}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSingleSubmit} className="p-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Payment Mode *</label>
                <div className="grid grid-cols-2 gap-2">
                  {['GPay', 'Cash'].map((pm) => {
                    const active = single.payment_method === pm;
                    return (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setSingle((s) => ({ ...s, payment_method: pm }))}
                        data-testid={`shop-offline-single-mode-${pm.toLowerCase()}`}
                        className={`py-2 px-3 rounded-lg border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${
                          active
                            ? pm === 'GPay'
                              ? 'bg-sky-50 border-sky-500 text-sky-700'
                              : 'bg-teal-50 border-teal-500 text-teal-700'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {pm === 'GPay' ? <Smartphone className="w-3.5 h-3.5" /> : <Banknote className="w-3.5 h-3.5" />}
                        {pm}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                  {single.payment_method === 'GPay' ? 'UPI / GPay Transaction Ref' : 'Cash Receipt Ref (Optional)'}
                </label>
                <input
                  value={single.transaction_ref}
                  onChange={(e) => setSingle((s) => ({ ...s, transaction_ref: e.target.value }))}
                  placeholder={single.payment_method === 'GPay' ? 'e.g. UPI4356789123' : 'e.g. CASH-REC-101'}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                  data-testid="shop-offline-single-ref"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Customer Name *</label>
                <input
                  required
                  value={single.customer_name}
                  onChange={(e) => setSingle((s) => ({ ...s, customer_name: e.target.value }))}
                  placeholder="Full name"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                  data-testid="shop-offline-single-name"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Phone *</label>
                <input
                  required
                  value={single.phone}
                  onChange={(e) => setSingle((s) => ({ ...s, phone: e.target.value }))}
                  placeholder="10-digit mobile"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                  data-testid="shop-offline-single-phone"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Email (Optional)</label>
                <input
                  type="email"
                  value={single.email}
                  onChange={(e) => setSingle((s) => ({ ...s, email: e.target.value }))}
                  placeholder="customer@example.com"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                  Pick Shop Catalog Product (Optional)
                </label>
                <select
                  value={single.product_id}
                  onChange={(e) => handleSelectProduct(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="">-- Custom / Manual Product --</option>
                  {catalog.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.selling_price ? `(₹${p.selling_price})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Product Name *</label>
                <input
                  required
                  value={single.product_name}
                  onChange={(e) => setSingle((s) => ({ ...s, product_name: e.target.value }))}
                  placeholder="e.g. Robotics Foundations Kit"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                  data-testid="shop-offline-single-product"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Qty</label>
                <input
                  type="number"
                  min="1"
                  value={single.quantity}
                  onChange={(e) => updateQtyOrPrice({ quantity: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Unit Price (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={single.unit_price}
                  onChange={(e) => updateQtyOrPrice({ unit_price: e.target.value })}
                  placeholder="0"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Total Paid (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={single.total_amount}
                  onChange={(e) => setSingle((s) => ({ ...s, total_amount: e.target.value }))}
                  placeholder="Auto"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold"
                  data-testid="shop-offline-single-total"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Order Date</label>
                <input
                  type="date"
                  value={single.order_date}
                  onChange={(e) => setSingle((s) => ({ ...s, order_date: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Order Type</label>
                <select
                  value={single.fulfillment_type}
                  onChange={(e) => setSingle((s) => ({ ...s, fulfillment_type: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="pickup">Offline / Pickup</option>
                  <option value="delivery">Home Delivery</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Delivery Status</label>
                <select
                  value={single.fulfillment_status}
                  onChange={(e) => setSingle((s) => ({ ...s, fulfillment_status: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="delivered">Delivered</option>
                  <option value="pending">Pending</option>
                  <option value="dispatched">Dispatched</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">City (Optional)</label>
                <input
                  value={single.city}
                  onChange={(e) => setSingle((s) => ({ ...s, city: e.target.value }))}
                  placeholder="City"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Address / Notes</label>
                <input
                  value={single.notes}
                  onChange={(e) => setSingle((s) => ({ ...s, notes: e.target.value }))}
                  placeholder="Notes or counter remark"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">State (Optional)</label>
                <input
                  value={single.state}
                  onChange={(e) => setSingle((s) => ({ ...s, state: e.target.value }))}
                  placeholder="State"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={single.submit_vendor_po}
                onChange={(e) => setSingle((s) => ({ ...s, submit_vendor_po: e.target.checked }))}
                className="rounded text-indigo-600"
              />
              Also submit Purchase Order to Vendor Panel (if catalog product)
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSingle}
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 text-white text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg"
                data-testid="shop-offline-single-submit"
              >
                {savingSingle ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                {savingSingle ? 'Saving…' : `Save ${single.payment_method} Order`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default AdminShopPanel;
