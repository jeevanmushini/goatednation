'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Package,
  Search,
  RefreshCw,
  Truck,
  CheckCircle2,
  Clock,
  AlertCircle,
  Tag,
  Eye,
  X,
  MapPin,
  Phone,
  Mail,
  CreditCard,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';

interface OrderItem {
  productId?: string;
  name?: string;
  title?: string;
  sku?: string;
  units?: number;
  quantity?: number;
  sellingPrice?: number;
  price?: number;
  size?: string;
  color?: string;
  image?: string;
}

interface AdminOrder {
  id: string;
  userEmail?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  shiprocketOrderId?: string;
  awbCode?: string;
  courierName?: string;
  shippingCharge?: number;
  status: string;
  items: OrderItem[];
  shippingAddress: Record<string, string>;
  totalAmount: number;
  discountAmount: number;
  couponCode?: string;
  createdAt: string;
}

function resolveItemSize(item: OrderItem): string | undefined {
  if (item.size && item.size.trim()) return item.size.trim().toUpperCase();
  if (item.sku && item.sku.includes('-')) {
    const suffix = item.sku.split('-').pop()?.trim().toUpperCase();
    if (suffix && suffix !== 'STD' && suffix !== 'SKU') return suffix;
  }
  return undefined;
}

function isOrderCod(order: AdminOrder): boolean {
  const pm = (order.shippingAddress?.paymentMethod || '').toUpperCase();
  if (pm === 'COD') return true;
  if (pm === 'PREPAID') return false;
  return !order.razorpayPaymentId && order.id.startsWith('AS-');
}

export default function AdminOrdersPage() {
  const { token } = useAuthStore();
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [metrics, setMetrics] = useState({
    totalOrders: 0,
    paidOrders: 0,
    pendingOrders: 0,
    totalRevenue: 0,
  });
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ status: statusFilter, limit: '50' });
      if (search.trim()) params.set('search', search.trim());

      const res = await fetch(`/api/admin/orders?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOrders(data.orders || []);
        if (data.metrics) setMetrics(data.metrics);
      }
    } catch (err) {
      console.error('Failed to load admin orders:', err);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, token]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void fetchOrders();
    });
    return () => cancelAnimationFrame(id);
  }, [fetchOrders]);

  const handleSyncShiprocket = async (orderId: string) => {
    setSyncingId(orderId);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/sync`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          msg: `Order ${orderId} synced with Shiprocket (AWB: ${data.awbCode || 'Pending Assignment'}).`,
        });
        fetchOrders();
      } else {
        setBanner({ type: 'error', msg: data.error || 'Failed to sync order with Shiprocket.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while syncing with Shiprocket.' });
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-6 font-mono">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold uppercase tracking-tight text-black">
            LIVE ORDERS & FULFILLMENT
          </h1>
          <p className="text-xs text-[#666666] mt-0.5">
            Real-time Razorpay transactions, Shiprocket AWB sync, and coupon redemptions.
          </p>
        </div>
        <button
          onClick={fetchOrders}
          className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg border border-[#DCDCDC] bg-white hover:bg-[#F5F5F5] text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-4">
          <span className="text-[10px] text-[#888888] uppercase tracking-widest">Total Orders</span>
          <p className="text-2xl font-bold text-black mt-1">{metrics.totalOrders}</p>
        </div>
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-4">
          <span className="text-[10px] text-[#888888] uppercase tracking-widest">Paid / Settled</span>
          <p className="text-2xl font-bold text-emerald-600 mt-1">{metrics.paidOrders}</p>
        </div>
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-4">
          <span className="text-[10px] text-[#888888] uppercase tracking-widest">Pending / COD Due</span>
          <p className="text-2xl font-bold text-amber-600 mt-1">{metrics.pendingOrders}</p>
        </div>
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-4">
          <span className="text-[10px] text-[#888888] uppercase tracking-widest">Collected Revenue</span>
          <p className="text-2xl font-bold text-black mt-1">
            ₹{Number(metrics.totalRevenue || 0).toLocaleString('en-IN')}
          </p>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center space-x-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#888888] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Order ID, Email, AWB, Shiprocket ID..."
            className="w-full pl-9 pr-4 py-2 bg-[#FAFAFA] border border-[#DCDCDC] focus:border-black rounded-lg text-xs outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {['ALL', 'PAID', 'CONFIRMED', 'IN_TRANSIT', 'DELIVERED', 'PENDING', 'CANCELLED'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-black text-white'
                  : 'bg-[#F5F5F5] text-[#555555] hover:bg-[#EAEAEA]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Orders Table */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs text-[#888888]">LOADING LIVE ORDERS...</div>
        ) : orders.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Package className="w-8 h-8 text-[#CCCCCC] mx-auto" />
            <p className="text-xs text-[#777777]">No orders found matching current filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAFAFA] border-b border-[#E5E5E5] text-[10px] uppercase tracking-wider text-[#666666]">
                  <th className="p-3.5">Order / Date</th>
                  <th className="p-3.5">Customer</th>
                  <th className="p-3.5">Items</th>
                  <th className="p-3.5">Amount & Coupon</th>
                  <th className="p-3.5">Shiprocket / AWB</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-[#FAFAFA]">
                    <td className="p-3.5 align-top">
                      <div className="font-bold text-black">{order.id}</div>
                      <div className="text-[10px] text-[#888888] mt-0.5">
                        {new Date(order.createdAt).toLocaleString('en-IN')}
                      </div>
                      {order.razorpayPaymentId && (
                        <div className="text-[10px] text-[#777777] mt-0.5">
                          RZP: {order.razorpayPaymentId}
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 align-top">
                      <div className="font-semibold text-black">
                        {order.shippingAddress?.customerName || order.shippingAddress?.name || 'Guest'}
                      </div>
                      <div className="text-[11px] text-[#666666]">{order.userEmail || '—'}</div>
                      <div className="text-[10px] text-[#888888] mt-0.5">
                        {order.shippingAddress?.city} {order.shippingAddress?.pincode}
                      </div>
                    </td>
                    <td className="p-3.5 align-top min-w-[260px] max-w-sm">
                      {order.items?.length ? (
                        <div className="space-y-2">
                          {order.items.map((item, idx) => {
                            const qty = item.units || item.quantity || 1;
                            const unitPrice = Number(item.sellingPrice ?? item.price ?? 0);
                            const itemSize = resolveItemSize(item);
                            const itemTitle = item.name || item.title || 'Unnamed Garment';
                            return (
                              <div
                                key={idx}
                                onClick={() => setSelectedOrder(order)}
                                className="flex items-start gap-2.5 p-2 rounded-lg bg-[#FAFAFA] border border-[#EAEAEA] hover:border-black/30 transition-colors cursor-pointer"
                              >
                                {item.image ? (
                                  <img
                                    src={item.image}
                                    alt={itemTitle}
                                    className="w-10 h-10 rounded-md object-cover border border-[#E5E5E5] shrink-0 bg-white"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-md bg-white border border-[#E5E5E5] flex items-center justify-center shrink-0 text-[#999999]">
                                    <Package className="w-4 h-4" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] font-semibold text-black leading-snug line-clamp-2">
                                    <span className="inline-block font-black text-red-600 mr-1">
                                      {qty}x
                                    </span>
                                    {itemTitle}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                    {itemSize ? (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-black text-white text-[9px] font-black uppercase tracking-wider">
                                        SIZE: {itemSize}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#EFEFEF] text-[#666666] text-[9px] font-bold uppercase tracking-wider">
                                        SIZE: STD
                                      </span>
                                    )}
                                    {item.color && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white border border-[#E0E0E0] text-[#333333] text-[9px] font-semibold">
                                        {item.color}
                                      </span>
                                    )}
                                    {unitPrice > 0 && (
                                      <span className="text-[10px] font-bold text-[#444444]">
                                        ₹{unitPrice.toLocaleString('en-IN')}
                                      </span>
                                    )}
                                  </div>
                                  {item.sku && (
                                    <div className="text-[9px] font-mono text-[#888888] mt-0.5 truncate">
                                      SKU: {item.sku}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-[#999999]">No items recorded</span>
                      )}
                    </td>
                    <td className="p-3.5 align-top">
                      <div className="font-bold text-black">
                        ₹{Number(order.totalAmount || 0).toLocaleString('en-IN')}
                      </div>
                      {(() => {
                        const isCod = isOrderCod(order);
                        const isDelivered = order.status === 'DELIVERED';
                        const isCancelled = ['CANCELLED', 'REFUNDED', 'RTO'].includes(order.status);
                        const isPaid = Boolean(order.razorpayPaymentId) || order.status === 'PAID' || (isCod && isDelivered);
                        return (
                          <div className="mt-1">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                isCancelled
                                  ? 'bg-red-50 text-red-700 border border-red-200'
                                  : isPaid
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : isCod
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-gray-100 text-gray-700 border border-gray-200'
                              }`}
                            >
                              {isCancelled
                                ? order.status
                                : isPaid
                                ? isCod
                                  ? 'COD • PAID'
                                  : 'PREPAID • PAID'
                                : isCod
                                ? 'COD • UNPAID'
                                : 'PAYMENT PENDING'}
                            </span>
                          </div>
                        );
                      })()}
                      {order.couponCode && (
                        <div className="inline-flex items-center space-x-1 mt-1 px-1.5 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded text-[10px]">
                          <Tag className="w-2.5 h-2.5" />
                          <span>
                            {order.couponCode} (-₹{order.discountAmount})
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 align-top">
                      {order.awbCode ? (
                        <div className="text-[11px] font-bold text-emerald-700">AWB: {order.awbCode}</div>
                      ) : (
                        <div className="text-[11px] text-amber-600 flex items-center space-x-1">
                          <Clock className="w-3 h-3" />
                          <span>No AWB</span>
                        </div>
                      )}
                      {order.shiprocketOrderId && (
                        <div className="text-[10px] text-[#888888]">
                          SR ID: {order.shiprocketOrderId}
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 align-top">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          order.status === 'DELIVERED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : order.status === 'PAID' || order.status === 'CONFIRMED'
                            ? 'bg-blue-100 text-blue-800'
                            : order.status === 'CANCELLED' || order.status === 'RTO'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {order.status}
                      </span>
                    </td>
                    <td className="p-3.5 align-top text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          onClick={() => setSelectedOrder(order)}
                          className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg border border-[#E0E0E0] bg-white hover:bg-[#F5F5F5] text-black text-[10px] font-bold uppercase tracking-wider cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Details</span>
                        </button>
                        <button
                          onClick={() => handleSyncShiprocket(order.id)}
                          disabled={syncingId === order.id}
                          className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-black hover:bg-[#222222] text-white text-[10px] font-bold uppercase tracking-wider disabled:opacity-40 cursor-pointer"
                        >
                          <Truck className="w-3 h-3" />
                          <span>{syncingId === order.id ? 'Syncing...' : 'Sync Shiprocket'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Order Details / Fulfillment Sheet Modal */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedOrder(null)}
        >
          <div
            className="bg-white rounded-2xl border border-[#E5E5E5] shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-[#E5E5E5] bg-[#FAFAFA] flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-base font-black text-black font-mono">
                    {selectedOrder.id}
                  </h2>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      isOrderCod(selectedOrder)
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {isOrderCod(selectedOrder) ? 'COD' : 'PREPAID'}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-black text-white">
                    {selectedOrder.status}
                  </span>
                </div>
                <p className="text-[11px] text-[#666666] mt-0.5">
                  Placed on{' '}
                  {selectedOrder.createdAt
                    ? new Date(selectedOrder.createdAt).toLocaleString('en-IN')
                    : '—'}
                </p>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 rounded-lg hover:bg-[#EAEAEA] text-[#555555] cursor-pointer"
                aria-label="Close order details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6">
              {/* Customer & Logistics Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#666666]">
                    <MapPin className="w-3.5 h-3.5 text-red-600" />
                    <span>Delivery & Customer</span>
                  </div>
                  <div className="text-sm font-bold text-black">
                    {selectedOrder.shippingAddress?.customerName ||
                      selectedOrder.shippingAddress?.name ||
                      'Customer'}
                  </div>
                  <div className="text-xs text-[#444444] leading-relaxed">
                    {selectedOrder.shippingAddress?.address ||
                      selectedOrder.shippingAddress?.line1 ||
                      '—'}
                    {selectedOrder.shippingAddress?.landmark
                      ? `, Near ${selectedOrder.shippingAddress.landmark}`
                      : ''}
                    <br />
                    {selectedOrder.shippingAddress?.city || '—'},{' '}
                    {selectedOrder.shippingAddress?.state || ''} —{' '}
                    <span className="font-bold text-black">
                      {selectedOrder.shippingAddress?.pincode || 'No PIN'}
                    </span>
                  </div>
                  <div className="pt-1 flex flex-wrap gap-3 text-[11px] text-[#555555]">
                    {selectedOrder.shippingAddress?.phone && (
                      <a
                        href={`tel:${selectedOrder.shippingAddress.phone}`}
                        className="inline-flex items-center gap-1 font-medium text-black hover:underline"
                      >
                        <Phone className="w-3 h-3" />
                        {selectedOrder.shippingAddress.phone}
                      </a>
                    )}
                    {selectedOrder.userEmail && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="w-3 h-3" />
                        {selectedOrder.userEmail}
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#666666]">
                    <CreditCard className="w-3.5 h-3.5 text-red-600" />
                    <span>Payment & Logistics</span>
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#666666]">Order Total</span>
                      <span className="font-black text-black">
                        ₹{Number(selectedOrder.totalAmount || 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                    {Number(selectedOrder.discountAmount || 0) > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>
                          Discount{' '}
                          {selectedOrder.couponCode ? `(${selectedOrder.couponCode})` : ''}
                        </span>
                        <span className="font-bold">
                          -₹{Number(selectedOrder.discountAmount).toLocaleString('en-IN')}
                        </span>
                      </div>
                    )}
                    {Number(selectedOrder.shippingCharge || 0) > 0 && (
                      <div className="flex justify-between">
                        <span className="text-[#666666]">Shipping Fee</span>
                        <span className="font-semibold">
                          ₹{Number(selectedOrder.shippingCharge).toLocaleString('en-IN')}
                        </span>
                      </div>
                    )}
                    {selectedOrder.razorpayPaymentId && (
                      <div className="flex justify-between text-[11px] pt-1 border-t border-[#EAEAEA]">
                        <span className="text-[#666666]">Razorpay ID</span>
                        <span className="font-mono text-black">
                          {selectedOrder.razorpayPaymentId}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-[11px] pt-1 border-t border-[#EAEAEA]">
                      <span className="text-[#666666]">Shiprocket AWB</span>
                      <span className="font-mono font-bold text-black">
                        {selectedOrder.awbCode || 'Pending Assignment'}
                      </span>
                    </div>
                    {selectedOrder.courierName && (
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#666666]">Courier</span>
                        <span className="font-semibold text-black">
                          {selectedOrder.courierName}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Ordered Garments Breakdown */}
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#666666] mb-3">
                  Ordered Garments ({selectedOrder.items?.length || 0})
                </h3>
                <div className="rounded-xl border border-[#E5E5E5] divide-y divide-[#EFEFEF] overflow-hidden">
                  {(selectedOrder.items || []).map((item, idx) => {
                    const qty = item.units || item.quantity || 1;
                    const unitPrice = Number(item.sellingPrice ?? item.price ?? 0);
                    const lineTotal = unitPrice * qty;
                    const itemSize = resolveItemSize(item);
                    const itemTitle = item.name || item.title || 'Unnamed Garment';
                    return (
                      <div
                        key={idx}
                        className="p-3.5 flex items-center justify-between gap-4 bg-white"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          {item.image ? (
                            <img
                              src={item.image}
                              alt={itemTitle}
                              className="w-14 h-14 rounded-lg object-cover border border-[#E5E5E5] shrink-0 bg-[#FAFAFA]"
                            />
                          ) : (
                            <div className="w-14 h-14 rounded-lg bg-[#FAFAFA] border border-[#E5E5E5] flex items-center justify-center shrink-0 text-[#999999]">
                              <Package className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-black truncate">
                              {itemTitle}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${
                                  itemSize
                                    ? 'bg-black text-white'
                                    : 'bg-[#EFEFEF] text-[#666666]'
                                }`}
                              >
                                SIZE: {itemSize || 'STD'}
                              </span>
                              {item.color && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FAFAFA] border border-[#E0E0E0] text-[#333333] text-[10px] font-semibold">
                                  Color: {item.color}
                                </span>
                              )}
                              <span className="text-[11px] font-bold text-red-600">
                                Qty: {qty}
                              </span>
                            </div>
                            {item.sku && (
                              <div className="text-[10px] font-mono text-[#888888] mt-1">
                                SKU: {item.sku}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-black text-black">
                            ₹{lineTotal.toLocaleString('en-IN')}
                          </div>
                          {qty > 1 && unitPrice > 0 && (
                            <div className="text-[10px] text-[#666666]">
                              ₹{unitPrice.toLocaleString('en-IN')} each
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-[#E5E5E5] bg-[#FAFAFA] flex items-center justify-between gap-3">
              <button
                onClick={() => setSelectedOrder(null)}
                className="px-4 py-2 rounded-lg border border-[#E0E0E0] bg-white hover:bg-[#F5F5F5] text-xs font-bold text-black cursor-pointer"
              >
                Close
              </button>
              <button
                onClick={() => handleSyncShiprocket(selectedOrder.id)}
                disabled={syncingId === selectedOrder.id}
                className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-black hover:bg-[#222222] text-white text-xs font-bold uppercase tracking-wider disabled:opacity-40 cursor-pointer"
              >
                <Truck className="w-3.5 h-3.5" />
                <span>
                  {syncingId === selectedOrder.id ? 'Syncing...' : 'Sync to Shiprocket'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
