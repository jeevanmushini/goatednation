'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Truck,
  Wifi,
  WifiOff,
  Package,
  AlertTriangle,
  RefreshCw,
  CheckCircle,
  XCircle,
  FileText,
  MapPin,
  Clock,
  ChevronRight,
  Search,
  Settings,
  Info,
  Printer,
  CalendarCheck,
  ShieldAlert,
  ExternalLink,
  X,
  ArrowUpRight,
  Send,
  Ban,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { TrackingResponse } from '../../../types/shipping';
import { OrderSituationGraph } from '../../../components/orders/OrderSituationGraph';

// ─── Types ────────────────────────────────────────────────────────────────────

interface ConnectionStatus {
  connected: boolean;
  email?: string;
  companyName?: string;
  plan?: string;
  error?: string;
}

interface ShipmentRate {
  courierCompanyId: number;
  courierName: string;
  rate: number;
  codCharges: number;
  estimatedDeliveryDays: string;
  codAvailable: boolean;
  rating: number;
  isRecommended: boolean;
}

interface ServiceabilityResult {
  success: boolean;
  isServiceable: boolean;
  city?: string;
  state?: string;
  availableCouriers: {
    courierName: string;
    rate: number;
    estimatedDeliveryDays: string;
    codAvailable: boolean;
    rating: number;
  }[];
  error?: string;
}

interface OrderItem {
  name?: string;
  title?: string;
  sku?: string;
  units?: number;
  quantity?: number;
  sellingPrice?: number;
  price?: number;
  size?: string;
}

interface AdminShippingOrder {
  id: string;
  userEmail?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  shiprocketOrderId?: string;
  shipmentId?: string;
  awbCode?: string;
  courierName?: string;
  labelUrl?: string;
  manifestUrl?: string;
  pickupStatus?: string;
  shippingCharge?: number;
  packageWeight?: number;
  trackingSyncedAt?: string;
  lastShippingError?: string;
  status: string;
  items: OrderItem[];
  shippingAddress: Record<string, string>;
  totalAmount: number;
  discountAmount: number;
  couponCode?: string;
  deliveredAt?: string;
  createdAt: string;
}

interface NDRItem {
  awbCode: string;
  orderId: string;
  ndrReason: string;
  attempts: number;
  lastAttemptDate: string;
  customerPhone: string;
  rescheduledDate?: string;
  status: 'PENDING' | 'RESCHEDULED' | 'RETURNED';
}

type LogisticsTab = 'shipments' | 'ndr' | 'tools' | 'webhooks';
type PipelineFilter =
  | 'ALL'
  | 'NEEDS_SHIPMENT'
  | 'AWB_PENDING'
  | 'READY_FOR_PICKUP'
  | 'IN_TRANSIT'
  | 'NDR_RTO'
  | 'DELIVERED'
  | 'CANCELLED';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function classifyPipelineStage(order: AdminShippingOrder): Exclude<PipelineFilter, 'ALL'> {
  const st = (order.status || 'PENDING').toUpperCase();
  if (['CANCELLED', 'REFUNDED', 'PAYMENT_FAILED'].includes(st)) return 'CANCELLED';
  if (st === 'DELIVERED') return 'DELIVERED';
  if (['NDR', 'RTO', 'RETURN_REQUESTED'].includes(st)) return 'NDR_RTO';
  if (['IN_TRANSIT', 'OUT_FOR_DELIVERY'].includes(st)) return 'IN_TRANSIT';
  if (!order.shiprocketOrderId) return 'NEEDS_SHIPMENT';
  if (!order.awbCode) return 'AWB_PENDING';
  return 'READY_FOR_PICKUP';
}

function getStageBadgeStyle(stage: Exclude<PipelineFilter, 'ALL'>, status: string) {
  const st = (status || '').toUpperCase();
  if (stage === 'DELIVERED') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (stage === 'CANCELLED') return 'bg-red-50 text-red-700 border-red-200';
  if (stage === 'NDR_RTO') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (st === 'OUT_FOR_DELIVERY') return 'bg-violet-50 text-violet-700 border-violet-200';
  if (stage === 'IN_TRANSIT') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (stage === 'AWB_PENDING') return 'bg-red-50 text-red-700 border-red-200';
  if (stage === 'NEEDS_SHIPMENT') return 'bg-slate-100 text-slate-800 border-slate-300';
  return 'bg-blue-50 text-blue-700 border-blue-200';
}

function getStageLabel(order: AdminShippingOrder, stage: Exclude<PipelineFilter, 'ALL'>): string {
  const st = (order.status || '').toUpperCase();
  if (stage === 'DELIVERED') return 'Delivered';
  if (stage === 'CANCELLED') return st === 'REFUNDED' ? 'Refunded' : 'Cancelled';
  if (st === 'RETURN_REQUESTED') return 'Return Requested';
  if (st === 'RTO') return 'RTO Returning';
  if (st === 'NDR') return 'NDR Action Needed';
  if (st === 'OUT_FOR_DELIVERY') return 'Out for Delivery';
  if (stage === 'IN_TRANSIT') return 'In Transit';
  if (stage === 'NEEDS_SHIPMENT') return 'Needs Shipment';
  if (stage === 'AWB_PENDING') return 'AWB Pending';
  if (order.pickupStatus === 'SCHEDULED') return 'Pickup Scheduled';
  return 'Ready for Pickup';
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function AdminShippingPage() {
  const { token } = useAuthStore();

  const [activeTab, setActiveTab] = useState<LogisticsTab>('shipments');
  const [connection, setConnection] = useState<ConnectionStatus | null>(null);
  const [isTestingConnection, setIsTestingConnection] = useState(false);

  // Orders & Shipments State
  const [orders, setOrders] = useState<AdminShippingOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [pipelineFilter, setPipelineFilter] = useState<PipelineFilter>('ALL');
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Courier Selector Modal
  const [courierOrder, setCourierOrder] = useState<AdminShippingOrder | null>(null);
  const [courierOptions, setCourierOptions] = useState<ShipmentRate[]>([]);
  const [loadingCouriers, setLoadingCouriers] = useState(false);

  // Tracking Inspector Modal
  const [trackingOrder, setTrackingOrder] = useState<AdminShippingOrder | null>(null);
  const [trackingData, setTrackingData] = useState<TrackingResponse | null>(null);
  const [loadingTracking, setLoadingTracking] = useState(false);

  // Cancel Shipment Modal
  const [cancelOrder, setCancelOrder] = useState<AdminShippingOrder | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // NDR State
  const [ndrs, setNdrs] = useState<NDRItem[]>([]);
  const [loadingNdrs, setLoadingNdrs] = useState(false);
  const [ndrBusyAwb, setNdrBusyAwb] = useState<string | null>(null);

  // Serviceability & Rates Tools
  const [pincode, setPincode] = useState('');
  const [cod, setCod] = useState(true);
  const [weight, setWeight] = useState('0.5');
  const [serviceabilityResult, setServiceabilityResult] = useState<ServiceabilityResult | null>(null);
  const [isCheckingServiceability, setIsCheckingServiceability] = useState(false);

  const [ratesPincode, setRatesPincode] = useState('');
  const [rates, setRates] = useState<ShipmentRate[] | null>(null);
  const [isLoadingRates, setIsLoadingRates] = useState(false);

  const authHeaders = useCallback(
    (json = false): HeadersInit => {
      const h: Record<string, string> = {};
      if (json) h['Content-Type'] = 'application/json';
      if (token) h.Authorization = `Bearer ${token}`;
      return h;
    },
    [token]
  );

  // ── Data Fetching ──
  const fetchOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const res = await fetch('/api/admin/orders?limit=100', {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOrders(data.orders || []);
      }
    } catch (err) {
      console.error('[Admin Shipping] Failed to load orders:', err);
    } finally {
      setLoadingOrders(false);
    }
  }, [authHeaders]);

  const testConnection = useCallback(async () => {
    setIsTestingConnection(true);
    try {
      const res = await fetch('/api/shipping/test-connection', {
        headers: authHeaders(),
      });
      const data = await res.json();
      setConnection(data);
    } catch {
      setConnection({ connected: false, error: 'Network error — could not reach API' });
    } finally {
      setIsTestingConnection(false);
    }
  }, [authHeaders]);

  const fetchNdrs = useCallback(async () => {
    setLoadingNdrs(true);
    try {
      const res = await fetch('/api/shipping/ndr', {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setNdrs(data.ndrs || []);
      }
    } catch {
      setNdrs([]);
    } finally {
      setLoadingNdrs(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void testConnection();
      void fetchOrders();
      void fetchNdrs();
    });
    return () => cancelAnimationFrame(id);
  }, [testConnection, fetchOrders, fetchNdrs]);

  // ── Pipeline KPI Counts & Filtering ──
  const kpis = useMemo(() => {
    const counts = {
      total: orders.length,
      needsShipment: 0,
      awbPending: 0,
      readyForPickup: 0,
      inTransit: 0,
      ndrRto: 0,
      delivered: 0,
      cancelled: 0,
    };
    for (const o of orders) {
      const stage = classifyPipelineStage(o);
      if (stage === 'NEEDS_SHIPMENT') counts.needsShipment++;
      else if (stage === 'AWB_PENDING') counts.awbPending++;
      else if (stage === 'READY_FOR_PICKUP') counts.readyForPickup++;
      else if (stage === 'IN_TRANSIT') counts.inTransit++;
      else if (stage === 'NDR_RTO') counts.ndrRto++;
      else if (stage === 'DELIVERED') counts.delivered++;
      else if (stage === 'CANCELLED') counts.cancelled++;
    }
    return counts;
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      const stage = classifyPipelineStage(o);
      if (pipelineFilter !== 'ALL' && stage !== pipelineFilter) return false;
      if (!q) return true;
      const addr = o.shippingAddress || {};
      return (
        o.id.toLowerCase().includes(q) ||
        (o.awbCode || '').toLowerCase().includes(q) ||
        (o.shiprocketOrderId || '').toLowerCase().includes(q) ||
        (o.userEmail || '').toLowerCase().includes(q) ||
        (addr.customerName || addr.name || '').toLowerCase().includes(q) ||
        (addr.pincode || '').toLowerCase().includes(q) ||
        (o.courierName || '').toLowerCase().includes(q)
      );
    });
  }, [orders, pipelineFilter, searchQuery]);

  // ── Per-Order Shiprocket Actions ──
  const handleSyncOrBook = async (orderId: string) => {
    setBusyActionKey(`sync:${orderId}`);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/sync`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          msg: `Order #${orderId} synced with Shiprocket (SR ID: ${data.shiprocketOrderId || 'Linked'}, AWB: ${data.awbCode || 'Pending Assignment'}).`,
        });
        await fetchOrders();
      } else {
        setBanner({ type: 'error', msg: data.error || 'Failed to sync order with Shiprocket.' });
        await fetchOrders();
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while syncing with Shiprocket.' });
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleSyncAllUnbooked = async () => {
    setBusyActionKey('sync-all');
    setBanner(null);
    try {
      const res = await fetch('/api/admin/orders/sync-all', {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const msg = `Synced ${data.synced} existing + booked ${data.booked} new Shiprocket order(s)${
          data.failed ? ` (${data.failed} failed: ${data.errors?.[0]?.error || 'check order errors'})` : ''
        }.`;
        setBanner({ type: data.failed > 0 && data.booked === 0 && data.synced === 0 ? 'error' : 'success', msg });
        await fetchOrders();
      } else {
        setBanner({ type: 'error', msg: data.error || 'Failed to sync unbooked orders.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while syncing unbooked orders.' });
    } finally {
      setBusyActionKey(null);
    }
  };

  const openCourierModal = async (order: AdminShippingOrder) => {
    setCourierOrder(order);
    setCourierOptions([]);
    setLoadingCouriers(true);
    try {
      const addr = order.shippingAddress || {};
      const isCod = (addr.paymentMethod || '').toUpperCase() === 'COD';
      const res = await fetch('/api/shipping/rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pincode: addr.pincode || '560054',
          weight: order.packageWeight || 0.5,
          cod: isCod,
        }),
      });
      const data = await res.json();
      setCourierOptions(data.rates || []);
    } catch {
      setCourierOptions([]);
    } finally {
      setLoadingCouriers(false);
    }
  };

  const handleAssignCourier = async (
    order: AdminShippingOrder,
    courierCompanyId?: number,
    courierName?: string
  ) => {
    setBusyActionKey(`awb:${order.id}`);
    setBanner(null);
    try {
      const res = await fetch('/api/shipping/assign-awb', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          orderId: order.id,
          shipmentId: order.shipmentId,
          courierCompanyId,
          courierName,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          msg: `AWB ${data.awbCode} assigned via ${data.courierName || 'Shiprocket Courier'} for #${order.id}.`,
        });
        setCourierOrder(null);
        await fetchOrders();
      } else {
        setCourierOrder(null);
        setBanner({ type: 'error', msg: data.error || 'Failed to assign AWB courier.' });
        await fetchOrders();
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while assigning AWB.' });
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleSchedulePickup = async (order: AdminShippingOrder) => {
    setBusyActionKey(`pickup:${order.id}`);
    setBanner(null);
    try {
      const res = await fetch('/api/shipping/pickup', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          orderId: order.id,
          shipmentIds: order.shipmentId ? [Number(order.shipmentId)] : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          msg: data.alreadyScheduled
            ? `Pickup already scheduled for #${order.id}.`
            : `Courier pickup scheduled for #${order.id}${data.pickupScheduledDate ? ` (${data.pickupScheduledDate})` : ''}.`,
        });
        await fetchOrders();
      } else {
        setBanner({ type: 'error', msg: data.error || 'Failed to schedule pickup.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while scheduling pickup.' });
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleGenerateLabel = async (order: AdminShippingOrder) => {
    if (order.labelUrl) {
      window.open(order.labelUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    setBusyActionKey(`label:${order.id}`);
    setBanner(null);
    try {
      const res = await fetch('/api/shipping/label', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          orderId: order.id,
          shipmentIds: order.shipmentId ? [Number(order.shipmentId)] : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.labelUrl) {
        setBanner({ type: 'success', msg: `Shipping label ready for #${order.id}.` });
        await fetchOrders();
        window.open(data.labelUrl, '_blank', 'noopener,noreferrer');
      } else {
        setBanner({ type: 'error', msg: data.error || 'Could not generate shipping label.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error generating shipping label.' });
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleGenerateManifest = async (order: AdminShippingOrder) => {
    if (order.manifestUrl) {
      window.open(order.manifestUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    setBusyActionKey(`manifest:${order.id}`);
    setBanner(null);
    try {
      const res = await fetch('/api/shipping/manifest', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          orderId: order.id,
          shipmentIds: order.shipmentId ? [Number(order.shipmentId)] : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          msg: data.manifestUrl
            ? `Pickup manifest generated for #${order.id}.`
            : `Manifest generated for #${order.id}.`,
        });
        await fetchOrders();
        if (data.manifestUrl) {
          window.open(data.manifestUrl, '_blank', 'noopener,noreferrer');
        }
      } else {
        setBanner({ type: 'error', msg: data.error || 'Failed to generate manifest.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error generating manifest.' });
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleOpenTracking = async (order: AdminShippingOrder) => {
    setTrackingOrder(order);
    setTrackingData(null);
    setLoadingTracking(true);
    try {
      const lookup = order.awbCode || order.id;
      const res = await fetch(
        `/api/shipping/track?id=${encodeURIComponent(lookup)}&orderId=${encodeURIComponent(order.id)}`,
        { cache: 'no-store' }
      );
      const data = await res.json();
      setTrackingData(data);
      if (data?.success && data.awbCode && data.awbCode !== 'Pending Assignment' && data.awbCode !== order.awbCode) {
        void fetchOrders();
      }
    } catch {
      setTrackingData(null);
    } finally {
      setLoadingTracking(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelOrder) return;
    setCancellingId(cancelOrder.id);
    setBanner(null);
    try {
      const res = await fetch('/api/shipping/cancel', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          internalOrderId: cancelOrder.id,
          orderIds: cancelOrder.shiprocketOrderId ? [cancelOrder.shiprocketOrderId] : [],
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          msg: `Shiprocket shipment cancelled for #${cancelOrder.id}. Remember to issue a payment refund separately if prepaid.`,
        });
        setCancelOrder(null);
        await fetchOrders();
      } else {
        setBanner({ type: 'error', msg: data.error || 'Shiprocket rejected cancellation.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error cancelling Shiprocket shipment.' });
    } finally {
      setCancellingId(null);
    }
  };

  const handleNdrAction = async (awbCode: string, action: 'reattempt' | 'return') => {
    setNdrBusyAwb(`${awbCode}:${action}`);
    setBanner(null);
    try {
      const res = await fetch('/api/shipping/ndr', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ awbCode, action }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({ type: 'success', msg: data.message });
        await fetchNdrs();
      } else {
        setBanner({ type: 'error', msg: data.error || 'Failed to apply NDR action.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while updating NDR.' });
    } finally {
      setNdrBusyAwb(null);
    }
  };

  // ── Serviceability & Rate Tools ──
  const checkServiceability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pincode) return;
    setIsCheckingServiceability(true);
    setServiceabilityResult(null);
    try {
      const res = await fetch('/api/shipping/serviceability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pincode, cod, weight }),
      });
      const data = await res.json();
      setServiceabilityResult(data);
    } catch {
      setServiceabilityResult({
        success: false,
        isServiceable: false,
        availableCouriers: [],
        error: 'Network error',
      });
    } finally {
      setIsCheckingServiceability(false);
    }
  };

  const fetchRates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ratesPincode) return;
    setIsLoadingRates(true);
    setRates(null);
    try {
      const res = await fetch('/api/shipping/rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pincode: ratesPincode, weight: 0.5, cod: true }),
      });
      const data = await res.json();
      setRates(data.rates || []);
    } catch {
      setRates([]);
    } finally {
      setIsLoadingRates(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl font-mono">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-5 border-b border-[#EAEAEA] gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-widest text-[#DC2626]">
            LOGISTICS &bull; SHIPROCKET FULFILLMENT CENTER
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-black uppercase tracking-tight mt-1 flex items-center gap-2.5">
            <Truck className="w-6 h-6 text-black" />
            <span>SHIPROCKET LOGISTICS</span>
            {connection?.connected && (
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC] tracking-wider">
                LIVE CONNECTED
              </span>
            )}
          </h1>
          <p className="text-xs text-[#666666] mt-1 font-sans">
            Book shipments, choose couriers &amp; generate AWBs, print shipping labels &amp; manifests, schedule pickups, and resolve NDRs across all orders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin/orders"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-white border border-[#D5D5D5] hover:border-black text-black text-xs font-bold transition-all"
          >
            <span>Live Orders</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
          <button
            onClick={() => void handleSyncAllUnbooked()}
            disabled={busyActionKey === 'sync-all' || loadingOrders}
            className="flex items-center space-x-2 px-3.5 py-2.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold transition-all disabled:opacity-50 shadow-sm cursor-pointer"
          >
            <Send className={`w-3.5 h-3.5 ${busyActionKey === 'sync-all' ? 'animate-pulse' : ''}`} />
            <span>{busyActionKey === 'sync-all' ? 'Syncing...' : 'Sync Unbooked'}</span>
          </button>
          <button
            onClick={() => {
              void testConnection();
              void fetchOrders();
              void fetchNdrs();
            }}
            disabled={isTestingConnection || loadingOrders}
            className="flex items-center space-x-2 px-4 py-2.5 rounded-lg bg-black hover:bg-neutral-800 text-white text-xs font-bold transition-all disabled:opacity-50 shadow-sm cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isTestingConnection || loadingOrders ? 'animate-spin' : ''}`} />
            <span>Refresh All</span>
          </button>
        </div>
      </div>

      {/* ── Connection Status Strip ── */}
      <div
        className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
          connection === null
            ? 'bg-white border-[#EAEAEA]'
            : connection.connected
            ? 'bg-[#F0FDF4] border-[#86EFAC]'
            : 'bg-[#FEF2F2] border-[#FCA5A5]'
        }`}
      >
        <div className="flex items-start md:items-center gap-3">
          <div className={`p-2.5 rounded-lg ${connection?.connected ? 'bg-[#DCFCE7]' : 'bg-[#FEE2E2]'}`}>
            {connection === null ? (
              <Wifi className="w-5 h-5 text-[#888888]" />
            ) : connection.connected ? (
              <Wifi className="w-5 h-5 text-[#16A34A]" />
            ) : (
              <WifiOff className="w-5 h-5 text-[#DC2626]" />
            )}
          </div>
          <div className="text-xs">
            <div className="font-bold text-black flex flex-wrap items-center gap-2">
              <span>
                {connection === null
                  ? 'Testing Shiprocket API Connection...'
                  : connection.connected
                  ? `${connection.companyName || 'GOATED NATION'} (${connection.email})`
                  : 'Shiprocket Not Connected — Running in Mock Fallback'}
              </span>
              {connection?.plan && (
                <span className="text-[10px] text-[#DC2626] font-bold">{connection.plan}</span>
              )}
            </div>
            {connection?.error && <p className="text-[#DC2626] mt-0.5">{connection.error}</p>}
          </div>
        </div>
        <div className="text-[11px] text-[#555555] flex flex-wrap items-center gap-3">
          <span>
            Dispatch Hub PIN:{' '}
            <strong className="text-black">560054</strong>
          </span>
          <span className="hidden sm:inline text-[#D5D5D5]">|</span>
          <span>
            NDR Queue:{' '}
            <strong className={ndrs.length > 0 ? 'text-rose-600' : 'text-black'}>
              {ndrs.length}
            </strong>
          </span>
        </div>
      </div>

      {/* ── Pipeline KPI Cards ── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          {
            label: 'Needs Shipment',
            value: kpis.needsShipment,
            filter: 'NEEDS_SHIPMENT' as PipelineFilter,
            accent: kpis.needsShipment > 0 ? 'text-[#DC2626]' : 'text-black',
          },
          {
            label: 'AWB Pending',
            value: kpis.awbPending,
            filter: 'AWB_PENDING' as PipelineFilter,
            accent: kpis.awbPending > 0 ? 'text-amber-600' : 'text-black',
          },
          {
            label: 'Ready for Pickup',
            value: kpis.readyForPickup,
            filter: 'READY_FOR_PICKUP' as PipelineFilter,
            accent: 'text-blue-700',
          },
          {
            label: 'In Transit / OFD',
            value: kpis.inTransit,
            filter: 'IN_TRANSIT' as PipelineFilter,
            accent: 'text-amber-700',
          },
          {
            label: 'NDR / RTO / Returns',
            value: kpis.ndrRto,
            filter: 'NDR_RTO' as PipelineFilter,
            accent: kpis.ndrRto > 0 ? 'text-rose-600' : 'text-black',
          },
          {
            label: 'Delivered',
            value: kpis.delivered,
            filter: 'DELIVERED' as PipelineFilter,
            accent: 'text-emerald-600',
          },
        ].map((card) => (
          <button
            key={card.label}
            onClick={() => {
              setActiveTab('shipments');
              setPipelineFilter((prev) => (prev === card.filter ? 'ALL' : card.filter));
            }}
            className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
              pipelineFilter === card.filter && activeTab === 'shipments'
                ? 'bg-white border-2 border-black shadow-xs'
                : 'bg-white border-[#E5E5E5] hover:border-[#BDBDBD]'
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-[#777777]">{card.label}</div>
            <div className={`text-2xl font-black mt-1 ${card.accent}`}>{card.value}</div>
          </button>
        ))}
      </div>

      {/* ── Workspace Navigation Tabs ── */}
      <div className="flex flex-wrap gap-2 border-b border-[#EAEAEA] pb-3">
        {[
          { id: 'shipments' as LogisticsTab, label: `Orders & Shipments (${orders.length})`, icon: Package },
          { id: 'ndr' as LogisticsTab, label: `NDR & Exceptions (${ndrs.length})`, icon: ShieldAlert },
          { id: 'tools' as LogisticsTab, label: 'Serviceability & Rates', icon: MapPin },
          { id: 'webhooks' as LogisticsTab, label: 'Webhooks & API Reference', icon: Settings },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
                active
                  ? 'bg-black text-white'
                  : 'bg-white border border-[#E5E5E5] text-[#555555] hover:border-black hover:text-black'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ── Feedback Banner ── */}
      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.msg}</span>
          </div>
          <button onClick={() => setBanner(null)} className="text-current opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 1: ORDERS & SHIPROCKET SHIPMENTS OPERATIONS QUEUE                 */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'shipments' && (
        <div className="space-y-4">
          {/* Search + Pipeline Filter Pills */}
          <div className="bg-white border border-[#E5E5E5] rounded-xl p-4 flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#888888] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Order ID, AWB, SR ID, Customer, Pincode, Courier..."
                className="w-full pl-9 pr-4 py-2 bg-[#FAFAFA] border border-[#D5D5D5] focus:border-black rounded-lg text-xs outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'All Orders' },
                  { id: 'NEEDS_SHIPMENT', label: 'Needs Shipment' },
                  { id: 'AWB_PENDING', label: 'AWB Pending' },
                  { id: 'READY_FOR_PICKUP', label: 'Ready / Manifest' },
                  { id: 'IN_TRANSIT', label: 'In Transit' },
                  { id: 'NDR_RTO', label: 'NDR / RTO / Returns' },
                  { id: 'DELIVERED', label: 'Delivered' },
                  { id: 'CANCELLED', label: 'Cancelled' },
                ] as Array<{ id: PipelineFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setPipelineFilter(f.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                    pipelineFilter === f.id
                      ? 'bg-black text-white'
                      : 'bg-[#F5F5F5] text-[#555555] hover:bg-[#EAEAEA]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Orders & Shipments Table */}
          <div className="bg-white border border-[#E5E5E5] rounded-xl overflow-hidden shadow-xs">
            {loadingOrders ? (
              <div className="p-12 text-center text-xs text-[#888888]">LOADING ORDERS &amp; SHIPMENTS...</div>
            ) : filteredOrders.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <Package className="w-8 h-8 text-[#CCCCCC] mx-auto" />
                <p className="text-xs text-[#777777]">No orders match the current logistics filter.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAFAFA] border-b border-[#E5E5E5] text-[10px] uppercase tracking-wider text-[#666666]">
                      <th className="p-3.5">Order &amp; Payment</th>
                      <th className="p-3.5">Destination &amp; Parcel</th>
                      <th className="p-3.5">Shiprocket IDs &amp; Courier</th>
                      <th className="p-3.5">Documents &amp; Pickup</th>
                      <th className="p-3.5">Logistics Status</th>
                      <th className="p-3.5 text-right">Fulfillment Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F0F0]">
                    {filteredOrders.map((order) => {
                      const stage = classifyPipelineStage(order);
                      const addr = order.shippingAddress || {};
                      const methodUpper = (addr.paymentMethod || '').toUpperCase();
                      const isCod =
                        methodUpper === 'COD' ||
                        (methodUpper !== 'PREPAID' &&
                          !order.razorpayPaymentId &&
                          order.id.startsWith('AS-'));
                      const totalUnits = (order.items || []).reduce(
                        (s, it) => s + Math.max(1, Number(it.units || it.quantity || 1)),
                        0
                      );
                      const parcelWeight =
                        order.packageWeight ||
                        Math.max(0.5, Number((0.45 * Math.max(1, totalUnits)).toFixed(2)));
                      const canCancelShipment =
                        Boolean(order.shiprocketOrderId) &&
                        !['DELIVERED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'CANCELLED', 'REFUNDED', 'RTO'].includes(
                          (order.status || '').toUpperCase()
                        );

                      return (
                        <tr key={order.id} className="hover:bg-[#FAFAFA] transition-colors">
                          {/* Order & Payment */}
                          <td className="p-3.5 align-top">
                            <div className="font-bold text-black">{order.id}</div>
                            <div className="text-[10px] text-[#888888] mt-0.5">
                              {new Date(order.createdAt).toLocaleString('en-IN')}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-black">
                                ₹{Number(order.totalAmount || 0).toLocaleString('en-IN')}
                              </span>
                              <span
                                className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                                  isCod
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}
                              >
                                {isCod
                                  ? order.status === 'DELIVERED'
                                    ? 'COD COLLECTED'
                                    : `COD • DUE ₹${Number(order.totalAmount || 0)}`
                                  : 'PREPAID'}
                              </span>
                            </div>
                          </td>

                          {/* Destination & Parcel */}
                          <td className="p-3.5 align-top max-w-[240px]">
                            <div className="font-semibold text-black truncate">
                              {addr.customerName || addr.name || 'Collector'}
                            </div>
                            <div className="text-[10px] text-[#666666] mt-0.5">
                              {addr.city || '—'}, {addr.state || ''} -{' '}
                              <strong className="text-black">{addr.pincode || 'No PIN'}</strong>
                            </div>
                            <div className="text-[10px] text-[#888888] mt-1">
                              {totalUnits} {totalUnits === 1 ? 'item' : 'items'} &bull;{' '}
                              <span className="text-black font-semibold">{parcelWeight} kg</span>
                            </div>
                            {order.items?.length > 0 && (
                              <div className="mt-1.5 space-y-1">
                                {order.items.map((item, idx) => {
                                  const qty = item.units || item.quantity || 1;
                                  const rawSize = item.size?.trim().toUpperCase();
                                  const skuSuffix = item.sku?.includes('-')
                                    ? item.sku.split('-').pop()?.trim().toUpperCase()
                                    : undefined;
                                  const sizeLabel =
                                    rawSize ||
                                    (skuSuffix && skuSuffix !== 'STD' && skuSuffix !== 'SKU'
                                      ? skuSuffix
                                      : 'STD');
                                  return (
                                    <div
                                      key={idx}
                                      className="flex items-center gap-1.5 text-[10px] text-[#333333]"
                                    >
                                      <span className="font-bold text-black shrink-0">
                                        {qty}x
                                      </span>
                                      <span className="truncate">
                                        {item.name || item.title || 'Garment'}
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded bg-black text-white text-[8px] font-black uppercase tracking-wider shrink-0">
                                        {sizeLabel}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>

                          {/* Shiprocket IDs & Courier */}
                          <td className="p-3.5 align-top">
                            {order.shiprocketOrderId ? (
                              <div className="space-y-1 text-[10px]">
                                <div>
                                  <span className="text-[#888888]">SR Order:</span>{' '}
                                  <strong className="text-black">{order.shiprocketOrderId}</strong>
                                </div>
                                {order.shipmentId && (
                                  <div>
                                    <span className="text-[#888888]">Shipment:</span>{' '}
                                    <span className="text-black">{order.shipmentId}</span>
                                  </div>
                                )}
                                {order.awbCode ? (
                                  <div className="text-emerald-700 font-bold">
                                    AWB: {order.awbCode}
                                  </div>
                                ) : (
                                  <div className="text-[#DC2626] font-bold">AWB not assigned</div>
                                )}
                                {order.courierName && (
                                  <div className="text-[#555555]">{order.courierName}</div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-[#888888]">
                                Not booked in Shiprocket
                              </span>
                            )}
                          </td>

                          {/* Documents & Pickup */}
                          <td className="p-3.5 align-top">
                            <div className="space-y-1.5 text-[10px]">
                              <div className="flex items-center gap-1">
                                <span
                                  className={`px-1.5 py-0.5 rounded font-bold uppercase ${
                                    order.pickupStatus === 'SCHEDULED'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : order.pickupStatus === 'FAILED'
                                      ? 'bg-red-50 text-red-700 border border-red-200'
                                      : 'bg-[#F5F5F5] text-[#666666]'
                                  }`}
                                >
                                  Pickup: {order.pickupStatus || 'Pending'}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {order.labelUrl && (
                                  <a
                                    href={order.labelUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                                  >
                                    <Printer className="w-3 h-3" />
                                    <span>Label</span>
                                  </a>
                                )}
                                {order.manifestUrl && (
                                  <a
                                    href={order.manifestUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-black hover:underline font-semibold"
                                  >
                                    <FileText className="w-3 h-3" />
                                    <span>Manifest</span>
                                  </a>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Status */}
                          <td className="p-3.5 align-top">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${getStageBadgeStyle(
                                stage,
                                order.status
                              )}`}
                            >
                              {getStageLabel(order, stage)}
                            </span>
                            {order.trackingSyncedAt && (
                              <div className="text-[9px] text-[#888888] mt-1">
                                Synced{' '}
                                {new Date(order.trackingSyncedAt).toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </div>
                            )}
                            {order.lastShippingError && (
                              <div
                                title={order.lastShippingError}
                                className="text-[9px] text-red-600 mt-1 max-w-[160px] truncate font-semibold"
                              >
                                Err: {order.lastShippingError}
                              </div>
                            )}
                          </td>

                          {/* Actions */}
                          <td className="p-3.5 align-top text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {stage === 'NEEDS_SHIPMENT' && (isCod || order.status !== 'PENDING') && (
                                <button
                                  onClick={() => handleSyncOrBook(order.id)}
                                  disabled={busyActionKey === `sync:${order.id}`}
                                  className="px-2.5 py-1.5 rounded bg-black hover:bg-neutral-800 text-white text-[10px] font-bold uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                                >
                                  {busyActionKey === `sync:${order.id}` ? 'Booking...' : 'Create Shipment'}
                                </button>
                              )}

                              {stage === 'AWB_PENDING' && (
                                <button
                                  onClick={() => openCourierModal(order)}
                                  disabled={busyActionKey === `awb:${order.id}`}
                                  className="px-2.5 py-1.5 rounded bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[10px] font-bold uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                                >
                                  Assign Courier
                                </button>
                              )}

                              {order.awbCode && !['CANCELLED', 'DELIVERED', 'IN_TRANSIT', 'NDR_RTO'].includes(stage) && (
                                <>
                                  {order.pickupStatus !== 'SCHEDULED' && (
                                    <button
                                      onClick={() => handleSchedulePickup(order)}
                                      disabled={busyActionKey === `pickup:${order.id}`}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-black hover:bg-neutral-800 text-white text-[10px] font-bold uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                                    >
                                      <CalendarCheck className="w-3 h-3" />
                                      <span>
                                        {busyActionKey === `pickup:${order.id}` ? 'Scheduling...' : 'Pickup'}
                                      </span>
                                    </button>
                                  )}
                                  <button
                                    onClick={() => handleGenerateLabel(order)}
                                    disabled={busyActionKey === `label:${order.id}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#D5D5D5] bg-white hover:border-black text-black text-[10px] font-bold uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                                  >
                                    <Printer className="w-3 h-3" />
                                    <span>{order.labelUrl ? 'Label PDF' : 'Get Label'}</span>
                                  </button>
                                  <button
                                    onClick={() => handleGenerateManifest(order)}
                                    disabled={busyActionKey === `manifest:${order.id}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#D5D5D5] bg-white hover:border-black text-black text-[10px] font-bold uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                                  >
                                    <FileText className="w-3 h-3" />
                                    <span>Manifest</span>
                                  </button>
                                </>
                              )}

                              <button
                                onClick={() => handleOpenTracking(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#D5D5D5] bg-white hover:border-black text-black text-[10px] font-bold uppercase tracking-wider cursor-pointer"
                              >
                                <Truck className="w-3 h-3" />
                                <span>Track</span>
                              </button>

                              {order.shiprocketOrderId && (
                                <button
                                  onClick={() => handleSyncOrBook(order.id)}
                                  disabled={busyActionKey === `sync:${order.id}`}
                                  title="Sync latest AWB and milestone status from Shiprocket"
                                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-[#D5D5D5] bg-white hover:border-black text-black text-[10px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`w-3 h-3 ${
                                      busyActionKey === `sync:${order.id}` ? 'animate-spin' : ''
                                    }`}
                                  />
                                </button>
                              )}

                              {canCancelShipment && (
                                <button
                                  onClick={() => setCancelOrder(order)}
                                  title="Cancel shipment in Shiprocket"
                                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold uppercase cursor-pointer"
                                >
                                  <Ban className="w-3 h-3" />
                                  <span>Cancel</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 2: NDR & FAILED DELIVERY EXCEPTIONS                               */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'ndr' && (
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-black uppercase tracking-wider flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-600" />
                <span>Live Non-Delivery Reports (NDR)</span>
              </h3>
              <p className="text-xs text-[#666666] font-sans mt-0.5">
                Resolve failed courier delivery attempts with re-attempt requests or trigger RTO directly via Shiprocket.
              </p>
            </div>
            <button
              onClick={fetchNdrs}
              disabled={loadingNdrs}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D5D5D5] hover:border-black text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingNdrs ? 'animate-spin' : ''}`} />
              <span>Sync NDRs</span>
            </button>
          </div>

          {loadingNdrs ? (
            <div className="py-10 text-center text-xs text-[#888888]">FETCHING LIVE NDR QUEUE...</div>
          ) : ndrs.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-[#E5E5E5] rounded-xl space-y-2">
              <CheckCircle className="w-8 h-8 text-emerald-500 mx-auto" />
              <p className="text-xs font-bold text-black uppercase">Zero Pending NDR Exceptions</p>
              <p className="text-xs text-[#777777] font-sans">
                All dispatched shipments are moving normally with no failed delivery holds.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {ndrs.map((n) => (
                <div
                  key={n.awbCode}
                  className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-black">Order #{n.orderId}</span>
                      <span className="px-2 py-0.5 rounded bg-white border border-[#D5D5D5] text-[10px]">
                        AWB: {n.awbCode}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">
                        {n.status} &bull; {n.attempts} Attempt(s)
                      </span>
                    </div>
                    <p className="text-[#444444] font-sans">
                      <strong>Reason:</strong> {n.ndrReason}
                    </p>
                    <p className="text-[10px] text-[#777777]">
                      Customer Phone: {n.customerPhone} &bull; Last attempt: {n.lastAttemptDate}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => handleNdrAction(n.awbCode, 'reattempt')}
                      disabled={ndrBusyAwb !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-black hover:bg-neutral-800 text-white text-[11px] font-bold uppercase cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3 h-3" />
                      <span>
                        {ndrBusyAwb === `${n.awbCode}:reattempt` ? 'Sending...' : 'Request Re-Attempt'}
                      </span>
                    </button>
                    <button
                      onClick={() => handleNdrAction(n.awbCode, 'return')}
                      disabled={ndrBusyAwb !== null}
                      className="px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold uppercase cursor-pointer disabled:opacity-50"
                    >
                      {ndrBusyAwb === `${n.awbCode}:return` ? 'Updating...' : 'Initiate RTO'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 3: LIVE SERVICEABILITY CHECK & RATE CALCULATOR                    */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'tools' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Serviceability Checker */}
          <div className="p-5 rounded-xl bg-white border border-[#EAEAEA] shadow-xs">
            <div className="flex items-center gap-2 mb-4">
              <MapPin className="w-4 h-4 text-black" />
              <h3 className="text-xs font-bold text-black uppercase tracking-widest">
                Live Serviceability Check
              </h3>
            </div>

            <form onSubmit={checkServiceability} className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-[#555555] mb-1 block uppercase">
                  Delivery Pincode
                </label>
                <input
                  type="text"
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="e.g. 110001"
                  maxLength={6}
                  className="w-full bg-white border border-[#D5D5D5] focus:border-black focus:ring-1 focus:ring-black rounded-lg px-3 py-2 text-xs text-black outline-none"
                />
              </div>

              <div className="flex items-center gap-4 text-xs text-[#555555]">
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={cod}
                    onChange={(e) => setCod(e.target.checked)}
                    className="rounded text-black focus:ring-black"
                  />
                  COD Required
                </label>
                <div className="flex-1">
                  <label className="block text-[10px] mb-1 font-semibold uppercase">Weight (kg)</label>
                  <input
                    type="number"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value)}
                    min="0.1"
                    max="10"
                    step="0.1"
                    className="w-full bg-white border border-[#D5D5D5] focus:border-black rounded-lg px-2 py-1.5 text-xs text-black outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isCheckingServiceability || pincode.length !== 6}
                className="w-full py-2.5 rounded-lg bg-black hover:bg-neutral-800 text-white font-bold text-xs uppercase flex items-center justify-center gap-2 transition-all disabled:opacity-50 shadow-xs cursor-pointer"
              >
                {isCheckingServiceability ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                <span>Check Serviceability</span>
              </button>
            </form>

            {serviceabilityResult && (
              <div className="mt-4">
                {serviceabilityResult.isServiceable ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-[#16A34A] text-xs font-bold">
                      <CheckCircle className="w-4 h-4" />
                      <span>
                        SERVICEABLE{' '}
                        {serviceabilityResult.city
                          ? `— ${serviceabilityResult.city}, ${serviceabilityResult.state}`
                          : ''}
                      </span>
                    </div>
                    {serviceabilityResult.availableCouriers.map((c, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between p-2.5 rounded-lg bg-[#FAFAFA] border border-[#EEEEEE]"
                      >
                        <div>
                          <div className="text-xs text-black font-semibold">{c.courierName}</div>
                          <div className="text-[10px] text-[#666666]">
                            ETA: {c.estimatedDeliveryDays}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm font-black text-black">₹{c.rate}</div>
                          {c.codAvailable && (
                            <div className="text-[9px] text-[#16A34A] font-bold">COD Available</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-[#DC2626] text-xs">
                    <XCircle className="w-4 h-4" />
                    <span>
                      {serviceabilityResult.error || 'Not serviceable for this destination pincode'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Rate Calculator */}
          <div className="p-5 rounded-xl bg-white border border-[#EAEAEA] shadow-xs">
            <div className="flex items-center gap-2 mb-4">
              <Package className="w-4 h-4 text-black" />
              <h3 className="text-xs font-bold text-black uppercase tracking-widest">
                Live Rate Calculator
              </h3>
            </div>

            <form onSubmit={fetchRates} className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-[#555555] mb-1 block uppercase">
                  Destination Pincode
                </label>
                <input
                  type="text"
                  value={ratesPincode}
                  onChange={(e) => setRatesPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="e.g. 400001"
                  maxLength={6}
                  className="w-full bg-white border border-[#D5D5D5] focus:border-black focus:ring-1 focus:ring-black rounded-lg px-3 py-2 text-xs text-black outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={isLoadingRates || ratesPincode.length !== 6}
                className="w-full py-2.5 rounded-lg bg-black hover:bg-neutral-800 text-white font-bold text-xs uppercase flex items-center justify-center gap-2 transition-all disabled:opacity-50 shadow-xs cursor-pointer"
              >
                {isLoadingRates ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Truck className="w-3.5 h-3.5" />
                )}
                <span>Fetch Courier Rates</span>
              </button>
            </form>

            {rates !== null && (
              <div className="mt-4 space-y-2 max-h-96 overflow-y-auto pr-1">
                {rates.length === 0 ? (
                  <p className="text-xs text-[#888888]">No rates available for this pincode.</p>
                ) : (
                  rates.map((r, i) => (
                    <div
                      key={i}
                      className={`p-2.5 rounded-lg border ${
                        r.isRecommended ? 'bg-[#FEF2F2] border-[#FECACA]' : 'bg-[#FAFAFA] border-[#EEEEEE]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-black font-semibold">{r.courierName}</span>
                          {r.isRecommended && (
                            <span className="text-[8px] px-1.5 py-0.5 rounded bg-black text-white font-bold uppercase">
                              BEST
                            </span>
                          )}
                        </div>
                        <span className="text-sm font-black text-black">₹{r.rate}</span>
                      </div>
                      <div className="flex items-center gap-3 text-[10px] text-[#666666]">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {r.estimatedDeliveryDays}
                        </span>
                        {r.codAvailable && <span>COD Charges: ₹{r.codCharges}</span>}
                        <span>Rating: {r.rating}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 4: WEBHOOK CONFIGURATION & API ENDPOINT REFERENCE                 */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'webhooks' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-white border border-[#EAEAEA] shadow-xs">
            <div className="flex items-center gap-2 mb-4">
              <FileText className="w-4 h-4 text-black" />
              <h3 className="text-xs font-bold text-black uppercase tracking-widest">
                Webhook Configuration
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-3">
                <p className="text-xs text-[#666666] leading-relaxed font-sans">
                  Configure this endpoint under <strong>Shiprocket Dashboard &rarr; Settings &rarr; API &rarr; Webhooks</strong> and set your token header (<code className="bg-[#F4F4F4] px-1 rounded text-black">x-api-key</code>) or HMAC secret to match <code className="bg-[#F4F4F4] px-1 rounded text-black">SHIPROCKET_WEBHOOK_SECRET</code>.
                </p>
                <div className="p-3 rounded-lg bg-[#F8F8F8] border border-[#EAEAEA]">
                  <div className="text-[10px] text-[#888888] mb-1 font-semibold uppercase">
                    Webhook Endpoint URL
                  </div>
                  <div className="text-xs text-black font-bold break-all">
                    https://goatednation.com/api/shipping/webhook
                  </div>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#555555] mb-2 uppercase tracking-widest font-semibold">
                  Supported Live Status Transitions
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    'AWB Assigned / Booked',
                    'Pickup Scheduled / Manifested',
                    'In Transit / Shipped',
                    'Out For Delivery',
                    'Delivered',
                    'Undelivered / NDR',
                    'RTO Initiated / Delivered',
                    'Cancelled',
                  ].map((evt) => (
                    <div key={evt} className="flex items-center gap-1.5 text-[11px] text-[#444444]">
                      <ChevronRight className="w-3 h-3 text-[#DC2626] shrink-0" />
                      <span>{evt}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white border border-[#EAEAEA] shadow-xs">
            <div className="flex items-center gap-2 mb-4">
              <Settings className="w-4 h-4 text-black" />
              <h3 className="text-xs font-bold text-black uppercase tracking-widest">
                Integrated Logistics API Endpoints
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {[
                { method: 'POST', path: '/api/shipping/serviceability', desc: 'Check pincode serviceability & ETAs' },
                { method: 'POST', path: '/api/shipping/rates', desc: 'Get live courier quotes for weight & COD' },
                { method: 'POST', path: '/api/shipping/create-order', desc: 'Create order & parcel shipment in Shiprocket' },
                { method: 'POST', path: '/api/shipping/assign-awb', desc: 'Assign selected courier or best courier AWB' },
                { method: 'POST', path: '/api/shipping/label', desc: 'Generate & store downloadable Shiprocket label PDF' },
                { method: 'POST', path: '/api/shipping/pickup', desc: 'Request courier warehouse pickup (POST /courier/generate/pickup)' },
                { method: 'POST', path: '/api/shipping/manifest', desc: 'Generate / print pickup manifest PDF' },
                { method: 'GET', path: '/api/shipping/track?id={awb}', desc: 'Live tracking scans with DB order fallback' },
                { method: 'GET/POST', path: '/api/shipping/ndr', desc: 'Fetch pending NDRs & trigger re-attempt / RTO' },
                { method: 'POST', path: '/api/shipping/cancel', desc: 'Cancel eligible pre-transit Shiprocket shipments' },
                { method: 'POST', path: '/api/shipping/webhook', desc: 'Authenticated x-api-key & HMAC webhook receiver' },
              ].map(({ method, path, desc }) => (
                <div
                  key={path}
                  className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#FAFAFA] border border-[#EEEEEE]"
                >
                  <span
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded mt-0.5 shrink-0 ${
                      method.includes('GET')
                        ? 'bg-[#DCFCE7] text-[#16A34A]'
                        : 'bg-[#DBEAFE] text-[#2563EB]'
                    }`}
                  >
                    {method}
                  </span>
                  <div>
                    <div className="text-[11px] text-black font-semibold">{path}</div>
                    <div className="text-[10px] text-[#777777] font-sans">{desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E5E5E5] flex items-start gap-3">
            <Info className="w-4 h-4 text-[#DC2626] mt-0.5 shrink-0" />
            <div className="text-xs text-[#666666] leading-relaxed font-sans">
              <strong className="text-black">Token &amp; Rate Consistency:</strong> Shiprocket JWT tokens are cached for 8 days in memory and PostgreSQL with singleflight locking and automatic 401 re-authentication. Multi-item parcel weights and dimensions are calculated automatically across shipping quotes and shipment creation.
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* MODAL: COURIER SELECTION & AWB ASSIGNMENT                             */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {courierOrder && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-black rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#EAEAEA] pb-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#DC2626]">
                  Courier Selection &amp; AWB Assignment
                </p>
                <h3 className="text-lg font-black text-black uppercase mt-0.5">
                  Order #{courierOrder.id}
                </h3>
                <p className="text-xs text-[#666666] font-sans">
                  Destination PIN: <strong>{courierOrder.shippingAddress?.pincode}</strong> &bull; Weight:{' '}
                  <strong>{courierOrder.packageWeight || 0.5} kg</strong>
                </p>
              </div>
              <button onClick={() => setCourierOrder(null)} className="p-1 text-[#777777] hover:text-black">
                <X className="w-5 h-5" />
              </button>
            </div>

            {loadingCouriers ? (
              <div className="py-8 text-center text-xs text-[#888888]">FETCHING LIVE COURIER QUOTES...</div>
            ) : courierOptions.length === 0 ? (
              <div className="py-4 text-xs text-[#666666] space-y-3">
                <p>No specific courier rate quotes returned for this route. You can attempt automatic best-courier AWB assignment.</p>
                <button
                  onClick={() => handleAssignCourier(courierOrder)}
                  disabled={busyActionKey === `awb:${courierOrder.id}`}
                  className="w-full py-2.5 rounded-lg bg-black text-white text-xs font-bold uppercase cursor-pointer"
                >
                  Auto-Assign Best Available Courier
                </button>
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {courierOptions.map((c) => (
                  <div
                    key={c.courierCompanyId}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                      c.isRecommended ? 'bg-[#FEF2F2] border-[#FECACA]' : 'bg-[#FAFAFA] border-[#E5E5E5]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-black flex items-center gap-1.5">
                        <span>{c.courierName}</span>
                        {c.isRecommended && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-black text-white">BEST</span>
                        )}
                      </div>
                      <div className="text-[10px] text-[#666666] mt-0.5">
                        ETA: {c.estimatedDeliveryDays} &bull; Rating: {c.rating} &bull;{' '}
                        {c.codAvailable ? 'COD OK' : 'Prepaid Only'}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-black text-black">₹{c.rate}</span>
                      <button
                        onClick={() =>
                          handleAssignCourier(courierOrder, c.courierCompanyId, c.courierName)
                        }
                        disabled={busyActionKey === `awb:${courierOrder.id}`}
                        className="px-3 py-1.5 rounded bg-black hover:bg-neutral-800 text-white text-[10px] font-bold uppercase cursor-pointer disabled:opacity-50"
                      >
                        Assign
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* MODAL: LIVE SHIPMENT TRACKING INSPECTOR                               */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {trackingOrder && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-black rounded-2xl max-w-2xl w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-[#EAEAEA] pb-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#DC2626]">
                  Live Shiprocket Tracking Progress
                </p>
                <h3 className="text-lg font-black text-black uppercase mt-0.5">
                  Order #{trackingOrder.id}
                </h3>
              </div>
              <button onClick={() => setTrackingOrder(null)} className="p-1 text-[#777777] hover:text-black cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <OrderSituationGraph
              orderId={trackingOrder.id}
              orderStatus={trackingOrder.status}
              tracking={trackingData && trackingData.success ? trackingData : null}
              loading={loadingTracking}
              error={trackingData && !trackingData.success ? (trackingData.error || 'Could not retrieve tracking events for this shipment.') : null}
              onRefresh={() => void handleOpenTracking(trackingOrder)}
            />

            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#EAEAEA]">
              <button
                type="button"
                onClick={() => void handleSyncOrBook(trackingOrder.id)}
                disabled={busyActionKey === `sync:${trackingOrder.id}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D5D5D5] hover:border-black text-xs font-bold text-black cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyActionKey === `sync:${trackingOrder.id}` ? 'animate-spin' : ''}`} />
                <span>Sync with Shiprocket</span>
              </button>
              <Link
                href={`/orders?track=${encodeURIComponent(trackingOrder.id)}`}
                target="_blank"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-black hover:text-[#DC2626]"
              >
                <span>View Customer Order Card</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* MODAL: CONFIRM SHIPMENT CANCELLATION                                  */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {cancelOrder && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-black rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-rose-600">
                  Confirm Shipment Cancellation
                </p>
                <h3 className="text-lg font-black text-black uppercase mt-0.5">
                  Cancel #{cancelOrder.id}?
                </h3>
              </div>
              <button onClick={() => setCancelOrder(null)} className="p-1 text-[#777777] hover:text-black">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#555555] font-sans leading-relaxed">
              This will request Shiprocket to cancel order{' '}
              <strong>#{cancelOrder.shiprocketOrderId}</strong>.{' '}
              {cancelOrder.razorpayPaymentId
                ? 'Note: Cancelling a shipment does NOT automatically refund the Razorpay payment — process refunds from Admin Tickets / Razorpay.'
                : 'This is a Cash on Delivery shipment.'}
            </p>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setCancelOrder(null)}
                className="flex-1 py-2.5 rounded-lg border border-[#D5D5D5] text-xs font-bold uppercase text-black cursor-pointer"
              >
                Keep Shipment
              </button>
              <button
                onClick={handleConfirmCancel}
                disabled={cancellingId === cancelOrder.id}
                className="flex-1 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold uppercase cursor-pointer disabled:opacity-50"
              >
                {cancellingId === cancelOrder.id ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
