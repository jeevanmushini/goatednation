'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Truck,
  Package,
  CheckCircle2,
  AlertTriangle,
  LifeBuoy,
  ChevronDown,
  ChevronUp,
  Settings as SettingsIcon,
  ShoppingBag,
  XCircle,
  RotateCcw,
  X,
} from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { ZeninAnnouncementBar } from '../../components/zenin/ZeninAnnouncementBar';
import { ZeninHeader } from '../../components/zenin/ZeninHeader';
import { ZeninFooter } from '../../components/zenin/ZeninFooter';
import { CartDrawer } from '../../components/layout/CartDrawer';
import { OrderSituationGraph } from '../../components/orders/OrderSituationGraph';
import { TrackingResponse } from '../../types/shipping';

interface UserOrder {
  id: string;
  userEmail: string;
  status: string;
  awbCode?: string;
  shiprocketOrderId?: string;
  razorpayPaymentId?: string;
  deliveredAt?: string;
  items: Array<{
    title?: string;
    name?: string;
    price?: number;
    sellingPrice?: number;
    selling_price?: number;
    quantity?: number;
    units?: number;
    size?: string;
    color?: string;
    image?: string;
  }>;
  shippingAddress: {
    customerName?: string;
    phone?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    paymentMethod?: string;
  };
  totalAmount: number;
  createdAt: string;
}

function OrdersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isAuthenticated, isLoading, checkAuth } = useAuthStore();

  const [orders, setOrders] = useState<UserOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [renderTimestamp] = useState(() => Date.now());
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Per-order inline tracking state
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [trackingMap, setTrackingMap] = useState<Record<string, TrackingResponse>>({});
  const [trackingLoadingId, setTrackingLoadingId] = useState<string | null>(null);
  const [trackingErrorMap, setTrackingErrorMap] = useState<Record<string, string>>({});

  // Cancel Order Modal State
  const [cancelTargetOrder, setCancelTargetOrder] = useState<UserOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('Changed my mind');
  const [isCancelling, setIsCancelling] = useState(false);

  // Return / Exchange Modal State
  const [returnTargetOrder, setReturnTargetOrder] = useState<UserOrder | null>(null);
  const [returnType, setReturnType] = useState<'REFUND' | 'EXCHANGE'>('REFUND');
  const [returnReason, setReturnReason] = useState('Size / fit did not match');
  const [desiredSize, setDesiredSize] = useState('L');
  const [codUpiId, setCodUpiId] = useState('');
  const [returnComments, setReturnComments] = useState('');
  const [tagsIntact, setTagsIntact] = useState(true);
  const [isReturning, setIsReturning] = useState(false);

  // NDR quick reattempt state
  const [ndrAlert, setNdrAlert] = useState(false);
  const [ndrPhone, setNdrPhone] = useState('');
  const [ndrLandmark, setNdrLandmark] = useState('');
  const [ndrSuccess, setNdrSuccess] = useState(false);
  const [ndrSubmitting, setNdrSubmitting] = useState(false);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.push('/login?redirect=/orders');
    }
  }, [isLoading, isAuthenticated, router]);

  const fetchOrderTracking = async (order: UserOrder) => {
    setTrackingLoadingId(order.id);
    setTrackingErrorMap((prev) => {
      const next = { ...prev };
      delete next[order.id];
      return next;
    });

    const queryId = order.awbCode && !order.awbCode.startsWith('SR') ? order.awbCode : order.id;
    try {
      const res = await fetch(
        `/api/shipping/track?id=${encodeURIComponent(queryId)}&orderId=${encodeURIComponent(order.id)}`
      );
      const data = await res.json();
      if (data.success) {
        setTrackingMap((prev) => ({ ...prev, [order.id]: data }));
      } else {
        setTrackingErrorMap((prev) => ({
          ...prev,
          [order.id]: data.error || 'Could not retrieve live courier telemetry yet.',
        }));
      }
    } catch {
      setTrackingErrorMap((prev) => ({
        ...prev,
        [order.id]: 'Unable to reach Shiprocket tracking service.',
      }));
    } finally {
      setTrackingLoadingId(null);
    }
  };

  const loadOrders = async () => {
    setLoadingOrders(true);
    try {
      const res = await fetch('/api/user/orders');
      const data = await res.json();
      if (data.success && Array.isArray(data.orders)) {
        const loaded: UserOrder[] = data.orders;
        setOrders(loaded);
        if (loaded.some((o) => o.status === 'NDR' || o.status === 'UNDELIVERED')) {
          setNdrAlert(true);
        }
        return loaded;
      }
    } catch {
      // ignore
    } finally {
      setLoadingOrders(false);
    }
    return [];
  };

  useEffect(() => {
    if (!user?.email) return;
    let active = true;
    const id = requestAnimationFrame(async () => {
      if (!active) return;
      const loaded = await loadOrders();
      if (!active) return;

      const targetParam =
        searchParams.get('track') || searchParams.get('orderId') || searchParams.get('awb');
      if (targetParam) {
        const cleanTarget = targetParam.replace(/^#/, '').toLowerCase();
        const matched = loaded.find(
          (o) =>
            o.id.toLowerCase() === cleanTarget ||
            (o.awbCode && o.awbCode.toLowerCase() === cleanTarget)
        );
        if (matched) {
          setExpandedOrderId(matched.id);
          void fetchOrderTracking(matched);
        }
      }
    });
    return () => {
      active = false;
      cancelAnimationFrame(id);
    };
  }, [user, searchParams]);

  const handleToggleTrack = (order: UserOrder) => {
    if (expandedOrderId === order.id) {
      setExpandedOrderId(null);
      return;
    }
    setExpandedOrderId(order.id);
    if (!trackingMap[order.id]) {
      void fetchOrderTracking(order);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTargetOrder) return;
    setIsCancelling(true);
    setActionFeedback(null);

    try {
      const res = await fetch(`/api/user/orders/${encodeURIComponent(cancelTargetOrder.id)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setActionFeedback({
          type: 'success',
          message: data.message || `Order #${cancelTargetOrder.id} cancelled successfully.`,
        });
        setCancelTargetOrder(null);
        await loadOrders();
      } else {
        setActionFeedback({
          type: 'error',
          message: data.error || 'Could not cancel this order.',
        });
        setCancelTargetOrder(null);
      }
    } catch {
      setActionFeedback({
        type: 'error',
        message: 'Network error while cancelling order. Please try again.',
      });
      setCancelTargetOrder(null);
    } finally {
      setIsCancelling(false);
    }
  };

  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTargetOrder) return;
    setIsReturning(true);
    setActionFeedback(null);

    try {
      const res = await fetch(`/api/user/orders/${encodeURIComponent(returnTargetOrder.id)}/return`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: returnType,
          reason: returnReason,
          desiredSize: returnType === 'EXCHANGE' ? desiredSize : undefined,
          upiId: !returnTargetOrder.razorpayPaymentId && returnType === 'REFUND' ? codUpiId : undefined,
          comments: returnComments,
          tagsIntact,
        }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setActionFeedback({
          type: 'success',
          message: data.message || `Return pickup scheduled for #${returnTargetOrder.id}.`,
        });
        setReturnTargetOrder(null);
        await loadOrders();
      } else {
        setActionFeedback({
          type: 'error',
          message: data.error || 'Could not submit return request.',
        });
      }
    } catch {
      setActionFeedback({
        type: 'error',
        message: 'Network error while submitting return request.',
      });
    } finally {
      setIsReturning(false);
    }
  };

  const handleNdrSubmit = async (awbCode: string) => {
    if (!ndrPhone.trim()) return;
    setNdrSubmitting(true);
    try {
      const res = await fetch('/api/shipping/ndr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          awbCode,
          action: 'reattempt',
          phone: ndrPhone,
          instructions: ndrLandmark,
        }),
      });
      const data = await res.json();
      setNdrSubmitting(false);
      if (data.success) {
        setNdrSuccess(true);
      }
    } catch {
      setNdrSubmitting(false);
    }
  };

  if (isLoading || (!isAuthenticated && typeof window !== 'undefined')) {
    return (
      <div className="min-h-screen bg-[#FBFBFB] flex items-center justify-center font-mono">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-black border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs uppercase tracking-widest text-[#666666]">
            LOADING YOUR ORDERS...
          </p>
        </div>
      </div>
    );
  }

  const activeOrders = orders.filter((o) => {
    const st = (o.status || '').toUpperCase();
    return !st.includes('DELIVERED') && !st.includes('CANCEL') && !st.includes('REFUND');
  });
  const pastOrders = orders.filter((o) => {
    const st = (o.status || '').toUpperCase();
    return st.includes('DELIVERED') || st.includes('CANCEL') || st.includes('REFUND');
  });

  const renderOrderCard = (order: UserOrder, isPast = false) => {
    const statusStr = (order.status || 'CONFIRMED').toUpperCase();
    const isExpanded = expandedOrderId === order.id;
    const isTrackingLoading = trackingLoadingId === order.id;
    const isCancelledOrRefunded = statusStr.includes('CANCEL') || statusStr.includes('REFUND');
    const isReturnRequested = statusStr === 'RETURN_REQUESTED';
    const isDelivered = statusStr === 'DELIVERED';
    const canCancel = !isDelivered && !isCancelledOrRefunded && !isReturnRequested;

    // 7-day return window check for delivered orders
    const deliveryRefDate = order.deliveredAt || order.createdAt;
    const daysSinceDelivery = deliveryRefDate
      ? (renderTimestamp - new Date(deliveryRefDate).getTime()) / (1000 * 60 * 60 * 24)
      : 0;
    const canReturn = isDelivered && daysSinceDelivery <= 7;

    return (
      <div
        key={order.id}
        className={`bg-white p-6 sm:p-8 shadow-xs transition-all ${
          isPast ? 'border border-[#EAEAEA]' : 'border-2 border-black'
        }`}
      >
        {/* Top Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#EEEEEE] pb-5 mb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-sm font-mono font-black text-black">
                #{order.id}
              </span>
              <span
                className={`text-[10px] font-mono font-bold uppercase px-2.5 py-0.5 ${
                  isDelivered
                    ? 'bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]'
                    : isCancelledOrRefunded
                    ? 'bg-[#FEE2E2] text-[#991B1B] border border-[#FCA5A5]'
                    : isReturnRequested
                    ? 'bg-[#FFF7ED] text-[#C2410C] border border-[#FDBA74]'
                    : 'bg-black text-white'
                }`}
              >
                {statusStr.replace(/_/g, ' ')}
              </span>
              <span className="text-xs font-mono font-bold text-[#FF4D00]">
                Total: ₹{Number(order.totalAmount || 0).toLocaleString('en-IN')}
              </span>
              {order.shippingAddress?.paymentMethod && (
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 bg-[#F3F4F6] text-[#555555]">
                  {order.shippingAddress.paymentMethod}
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono text-[#777777] mt-1">
              Ordered on{' '}
              {new Date(order.createdAt).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
              {order.shippingAddress?.city && (
                <span>
                  {' '}
                  &bull; {order.shippingAddress.city}
                  {order.shippingAddress.pincode ? ` - ${order.shippingAddress.pincode}` : ''}
                </span>
              )}
              {order.awbCode && <span> &bull; AWB: {order.awbCode}</span>}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <button
              type="button"
              onClick={() => handleToggleTrack(order)}
              className={`inline-flex items-center space-x-1.5 px-3.5 py-2 font-bold uppercase transition-colors cursor-pointer ${
                isExpanded
                  ? 'bg-[#FF4D00] text-white'
                  : 'bg-white border-2 border-black text-black hover:bg-black hover:text-white'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              <span>{isExpanded ? 'Hide Tracking' : 'Track Order'}</span>
              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {canCancel && (
              <button
                type="button"
                onClick={() => {
                  setCancelReason('Changed my mind');
                  setCancelTargetOrder(order);
                }}
                className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-white border border-red-300 text-red-600 hover:bg-red-600 hover:text-white font-bold uppercase transition-colors cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Cancel Order</span>
              </button>
            )}

            {canReturn && (
              <button
                type="button"
                onClick={() => {
                  setReturnType('REFUND');
                  setReturnReason('Size / fit did not match');
                  setReturnTargetOrder(order);
                }}
                className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-[#FFF7ED] border border-[#FF4D00] text-[#FF4D00] hover:bg-[#FF4D00] hover:text-white font-bold uppercase transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Return / Exchange</span>
              </button>
            )}

            <Link
              href={`/support?orderId=${encodeURIComponent(order.id)}`}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-black text-white font-bold uppercase hover:bg-[#333333]"
            >
              <LifeBuoy className="w-3.5 h-3.5" />
              <span>Need Help</span>
            </Link>
          </div>
        </div>

        {/* NDR Warning Banner (if courier reported non-delivery) */}
        {!isPast && ndrAlert && (order.status === 'NDR' || order.status === 'UNDELIVERED') && (
          <div className="mb-5 bg-[#FFFBEB] border-2 border-[#F59E0B] p-4 sm:p-5 font-mono">
            <div className="flex items-start space-x-3">
              <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
              <div className="flex-1">
                <h4 className="text-xs font-bold uppercase tracking-wider text-black">
                  DELIVERY ATTEMPT MISSED
                </h4>
                <p className="text-[11px] text-[#555555] mt-1 leading-relaxed">
                  The courier could not reach you. Confirm your phone number and landmark to reschedule delivery:
                </p>

                {ndrSuccess ? (
                  <div className="mt-3 p-2.5 bg-[#ECFDF5] border border-[#10B981] text-[#065F46] text-xs font-bold flex items-center space-x-2">
                    <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                    <span>DELIVERY RE-ATTEMPT SCHEDULED</span>
                  </div>
                ) : (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="tel"
                      placeholder="Active Phone Number"
                      value={ndrPhone}
                      onChange={(e) => setNdrPhone(e.target.value)}
                      className="px-3 py-2 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                    />
                    <input
                      type="text"
                      placeholder="Nearby Landmark / Instructions"
                      value={ndrLandmark}
                      onChange={(e) => setNdrLandmark(e.target.value)}
                      className="px-3 py-2 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                    />
                    <button
                      onClick={() => handleNdrSubmit(order.awbCode || order.id)}
                      disabled={ndrSubmitting || !ndrPhone.trim()}
                      className="px-4 py-2 bg-[#F59E0B] text-black font-bold uppercase text-xs tracking-wider hover:bg-[#D97706] disabled:opacity-50"
                    >
                      {ndrSubmitting ? 'SCHEDULING...' : 'RESCHEDULE DELIVERY →'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Itemized Product List */}
        <div className="divide-y divide-[#F0F0F0]">
          {(order.items || []).map((item, itemIdx) => {
            const title = item.title || item.name || 'GOATED NATION Item';
            const price = Number(item.price || item.sellingPrice || item.selling_price || 0);
            const qty = Number(item.quantity || item.units || 1);
            return (
              <div
                key={itemIdx}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 font-mono text-xs"
              >
                <div>
                  <span className="font-bold text-black uppercase">{title}</span>
                  <div className="text-[11px] text-[#777777] mt-0.5 space-x-2">
                    {item.size && (
                      <span>
                        SIZE: <strong>{item.size}</strong>
                      </span>
                    )}
                    {item.color && (
                      <span>
                        &bull; COLOR: <strong>{item.color}</strong>
                      </span>
                    )}
                    <span>
                      &bull; QTY: <strong>{qty}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex items-center space-x-4">
                  <span className="font-bold text-black">
                    ₹{(price * qty).toLocaleString('en-IN')}
                  </span>
                  {canReturn && (
                    <button
                      type="button"
                      onClick={() => {
                        setReturnType('EXCHANGE');
                        setReturnReason('Size / fit did not match');
                        setReturnTargetOrder(order);
                      }}
                      className="text-[10px] uppercase font-bold text-[#FF4D00] hover:underline cursor-pointer"
                    >
                      [ SWAP SIZE ]
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Inline Horizontal Orange Progress Line */}
        {isExpanded && (
          <OrderSituationGraph
            orderId={order.id}
            orderStatus={order.status}
            tracking={trackingMap[order.id] || null}
            loading={isTrackingLoading}
            error={trackingErrorMap[order.id] || null}
            onRefresh={() => void fetchOrderTracking(order)}
          />
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col min-h-screen bg-[#FBFBFB] text-black antialiased selection:bg-[#FF4D00] selection:text-white">
      <ZeninAnnouncementBar />
      <ZeninHeader />

      <main className="flex-1 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 w-full">
        {/* Breadcrumb & Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between pb-6 mb-8 border-b border-[#EAEAEA] gap-4">
          <div>
            <div className="flex items-center space-x-2 text-[11px] font-mono text-[#888888] uppercase tracking-widest mb-1.5">
              <Link href="/" className="hover:text-black">
                HOME
              </Link>
              <span>/</span>
              <span className="text-black font-semibold">MY ORDERS</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-mono font-bold text-black uppercase tracking-tight flex items-center gap-2.5">
              <ShoppingBag className="w-6 h-6 text-black" />
              <span>MY ORDERS ({orders.length})</span>
            </h1>
            <p className="text-xs font-mono text-[#666666] mt-1">
              Track shipments, cancel unshipped orders, or request a 7-day return &amp; exchange.{' '}
              <Link href="/policies/refund-and-exchange" className="underline text-black font-semibold">
                View Return &amp; Refund Policy
              </Link>
            </p>
          </div>

          <div className="flex items-center space-x-3">
            <Link
              href="/settings"
              className="px-4 py-2.5 bg-white border border-[#D5D5D5] hover:border-black text-black text-xs font-mono font-bold uppercase tracking-wider flex items-center space-x-2 transition-colors"
            >
              <SettingsIcon className="w-3.5 h-3.5" />
              <span>Profile Settings</span>
            </Link>
            <Link
              href="/support"
              className="px-4 py-2.5 bg-black text-white text-xs font-mono font-bold uppercase tracking-wider hover:bg-[#222222] flex items-center space-x-2"
            >
              <LifeBuoy className="w-4 h-4 text-[#FF4D00]" />
              <span>Support</span>
            </Link>
          </div>
        </div>

        {/* Action Feedback Banner */}
        {actionFeedback && (
          <div
            className={`mb-8 p-4 border text-xs font-mono flex items-center justify-between gap-3 ${
              actionFeedback.type === 'success'
                ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#166534]'
                : 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
            }`}
          >
            <div className="flex items-center space-x-2">
              {actionFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span className="font-bold">{actionFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionFeedback(null)}
              className="p-1 hover:opacity-70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="space-y-10">
          {/* Active Orders */}
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-black flex items-center gap-2">
                <span className="w-2.5 h-2.5 bg-[#FF4D00] rounded-full animate-pulse" />
                <span>ACTIVE ORDERS &amp; LIVE TRACKING</span>
              </h2>
              <span className="text-[11px] font-mono text-[#777777]">
                {activeOrders.length} active order{activeOrders.length === 1 ? '' : 's'}
              </span>
            </div>

            {loadingOrders ? (
              <div className="p-12 text-center bg-white border border-[#EAEAEA] font-mono text-xs text-[#888888]">
                LOADING YOUR ORDERS...
              </div>
            ) : activeOrders.length === 0 ? (
              <div className="bg-white border border-[#EAEAEA] p-8 text-center font-mono">
                <Package className="w-8 h-8 text-[#CCCCCC] mx-auto mb-3" />
                <p className="text-xs text-[#777777] uppercase tracking-wider mb-4">
                  NO ACTIVE ORDERS IN PROGRESS
                </p>
                <Link
                  href="/collections"
                  className="inline-block bg-black text-white px-5 py-2.5 text-xs uppercase font-bold tracking-widest hover:bg-[#222222]"
                >
                  SHOP NEW DROPS &rarr;
                </Link>
              </div>
            ) : (
              <div className="space-y-6">
                {activeOrders.map((order) => renderOrderCard(order, false))}
              </div>
            )}
          </div>

          {/* Past Orders */}
          <div>
            <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-black mb-4">
              PAST, DELIVERED &amp; CANCELLED ORDERS
            </h2>

            {pastOrders.length === 0 ? (
              <div className="bg-white border border-[#EAEAEA] p-6 text-center font-mono text-xs text-[#888888]">
                NO PAST ORDERS YET
              </div>
            ) : (
              <div className="space-y-4">
                {pastOrders.map((order) => renderOrderCard(order, true))}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* CANCEL ORDER MODAL */}
      {cancelTargetOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-black max-w-md w-full p-6 font-mono space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#EEEEEE] pb-3">
              <h3 className="text-sm font-bold uppercase text-black">
                Cancel Order #{cancelTargetOrder.id}
              </h3>
              <button
                type="button"
                onClick={() => setCancelTargetOrder(null)}
                className="p-1 text-[#777777] hover:text-black"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCancel} className="space-y-4 text-xs">
              <div className="p-3 bg-[#FAFAFA] border border-[#E5E5E5] text-[11px] text-[#555555] leading-relaxed">
                {cancelTargetOrder.razorpayPaymentId ? (
                  <span>
                    Since this order was paid online, a <strong>full refund of ₹{Number(cancelTargetOrder.totalAmount || 0).toLocaleString('en-IN')}</strong> will be initiated automatically to your original payment method (3–5 business days).
                  </span>
                ) : (
                  <span>
                    This is a Cash on Delivery order. Cancelling will stop dispatch immediately with zero charges.
                  </span>
                )}
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-[#666666] mb-1">
                  Reason for Cancellation
                </label>
                <select
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full px-3 py-2 border border-[#D5D5D5] bg-white text-xs font-mono outline-none focus:border-black"
                >
                  <option value="Changed my mind">Changed my mind</option>
                  <option value="Ordered by mistake">Ordered by mistake</option>
                  <option value="Wrong size or address selected">Wrong size or address selected</option>
                  <option value="Delivery taking longer than expected">Delivery taking longer than expected</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCancelTargetOrder(null)}
                  className="flex-1 py-2.5 border border-[#D5D5D5] text-xs font-bold uppercase hover:border-black"
                >
                  Keep Order
                </button>
                <button
                  type="submit"
                  disabled={isCancelling}
                  className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold uppercase disabled:opacity-50 cursor-pointer"
                >
                  {isCancelling ? 'Cancelling...' : 'Confirm Cancel'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RETURN / EXCHANGE MODAL */}
      {returnTargetOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border-2 border-black max-w-lg w-full p-6 font-mono space-y-5 shadow-2xl my-8">
            <div className="flex items-center justify-between border-b border-[#EEEEEE] pb-3">
              <h3 className="text-sm font-bold uppercase text-black">
                Return or Exchange Order #{returnTargetOrder.id}
              </h3>
              <button
                type="button"
                onClick={() => setReturnTargetOrder(null)}
                className="p-1 text-[#777777] hover:text-black"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmReturn} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setReturnType('REFUND')}
                  className={`py-2.5 border text-xs font-bold uppercase cursor-pointer ${
                    returnType === 'REFUND'
                      ? 'bg-black text-white border-black'
                      : 'bg-white text-[#555555] border-[#D5D5D5]'
                  }`}
                >
                  Return for Refund
                </button>
                <button
                  type="button"
                  onClick={() => setReturnType('EXCHANGE')}
                  className={`py-2.5 border text-xs font-bold uppercase cursor-pointer ${
                    returnType === 'EXCHANGE'
                      ? 'bg-black text-white border-black'
                      : 'bg-white text-[#555555] border-[#D5D5D5]'
                  }`}
                >
                  Free Size Exchange
                </button>
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-[#666666] mb-1">
                  Reason
                </label>
                <select
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  className="w-full px-3 py-2 border border-[#D5D5D5] bg-white text-xs font-mono outline-none focus:border-black"
                >
                  <option value="Size / fit did not match">Size / fit did not match</option>
                  <option value="Product not as expected">Product not as expected</option>
                  <option value="Damaged or defective item">Damaged or defective item</option>
                  <option value="Wrong item delivered">Wrong item delivered</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              {returnType === 'EXCHANGE' && (
                <div>
                  <label className="block text-[10px] uppercase font-bold text-[#666666] mb-1">
                    Desired Replacement Size
                  </label>
                  <select
                    value={desiredSize}
                    onChange={(e) => setDesiredSize(e.target.value)}
                    className="w-full px-3 py-2 border border-[#D5D5D5] bg-white text-xs font-mono outline-none focus:border-black font-bold text-[#FF4D00]"
                  >
                    {['S', 'M', 'L', 'XL', 'XXL'].map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {returnType === 'REFUND' && !returnTargetOrder.razorpayPaymentId && (
                <div>
                  <label className="block text-[10px] uppercase font-bold text-[#666666] mb-1">
                    UPI ID for COD Refund Transfer *
                  </label>
                  <input
                    type="text"
                    required
                    value={codUpiId}
                    onChange={(e) => setCodUpiId(e.target.value)}
                    placeholder="e.g. yourname@okaxis"
                    className="w-full px-3 py-2 border border-[#D5D5D5] bg-white text-xs font-mono outline-none focus:border-black"
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] uppercase font-bold text-[#666666] mb-1">
                  Additional Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={returnComments}
                  onChange={(e) => setReturnComments(e.target.value)}
                  placeholder="Any pickup instructions or details..."
                  className="w-full px-3 py-2 border border-[#D5D5D5] bg-white text-xs font-mono outline-none focus:border-black"
                />
              </div>

              <label className="flex items-start space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tagsIntact}
                  onChange={(e) => setTagsIntact(e.target.checked)}
                  className="w-4 h-4 accent-black mt-0.5"
                />
                <span className="text-[11px] text-[#555555]">
                  I confirm the items are unworn, unwashed, and have original tags and packaging intact.
                </span>
              </label>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setReturnTargetOrder(null)}
                  className="flex-1 py-2.5 border border-[#D5D5D5] text-xs font-bold uppercase hover:border-black"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={isReturning || !tagsIntact}
                  className="flex-1 py-2.5 bg-black hover:bg-[#222222] text-white text-xs font-bold uppercase disabled:opacity-50 cursor-pointer"
                >
                  {isReturning ? 'Scheduling Pickup...' : 'Schedule Free Pickup'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ZeninFooter />
      <CartDrawer />
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FBFBFB] flex items-center justify-center font-mono text-xs">
          LOADING MY ORDERS...
        </div>
      }
    >
      <OrdersContent />
    </Suspense>
  );
}
