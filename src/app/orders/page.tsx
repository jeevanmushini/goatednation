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

  // Per-order inline tracking state
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [trackingMap, setTrackingMap] = useState<Record<string, TrackingResponse>>({});
  const [trackingLoadingId, setTrackingLoadingId] = useState<string | null>(null);
  const [trackingErrorMap, setTrackingErrorMap] = useState<Record<string, string>>({});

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

  useEffect(() => {
    if (!user?.email) return;
    let active = true;
    const id = requestAnimationFrame(() => {
      if (!active) return;
      setLoadingOrders(true);
      fetch('/api/user/orders')
        .then((res) => res.json())
        .then((data) => {
          if (!active) return;
          if (data.success && Array.isArray(data.orders)) {
            const loaded: UserOrder[] = data.orders;
            setOrders(loaded);
            if (loaded.some((o) => o.status === 'NDR' || o.status === 'UNDELIVERED')) {
              setNdrAlert(true);
            }

            // Auto-expand order if ?track=, ?orderId=, or ?awb= query param matches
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
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingOrders(false);
        });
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

  const activeOrders = orders.filter(
    (o) => !o.status?.toUpperCase().includes('DELIVERED') && !o.status?.toUpperCase().includes('CANCEL')
  );
  const pastOrders = orders.filter(
    (o) => o.status?.toUpperCase().includes('DELIVERED') || o.status?.toUpperCase().includes('CANCEL')
  );

  const renderOrderCard = (order: UserOrder, isPast = false) => {
    const statusStr = (order.status || 'CONFIRMED').toUpperCase();
    const isExpanded = expandedOrderId === order.id;
    const isTrackingLoading = trackingLoadingId === order.id;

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
                  statusStr.includes('DELIVERED')
                    ? 'bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]'
                    : statusStr.includes('CANCEL')
                    ? 'bg-[#FEE2E2] text-[#991B1B] border border-[#FCA5A5]'
                    : 'bg-black text-white'
                }`}
              >
                {statusStr}
              </span>
              <span className="text-xs font-mono font-bold text-[#FF4D00]">
                Total: ₹{Number(order.totalAmount || 0).toLocaleString('en-IN')}
              </span>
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

          <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs">
            <button
              type="button"
              onClick={() => handleToggleTrack(order)}
              className={`inline-flex items-center space-x-1.5 px-4 py-2 font-bold uppercase transition-colors cursor-pointer ${
                isExpanded
                  ? 'bg-[#FF4D00] text-white'
                  : 'bg-white border-2 border-black text-black hover:bg-black hover:text-white'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              <span>{isExpanded ? 'Hide Order Graph' : 'Track Order'}</span>
              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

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
                  ACTION REQUIRED: COURIER REPORTED RECIPIENT NOT REACHABLE
                </h4>
                <p className="text-[11px] text-[#555555] mt-1 leading-relaxed">
                  Verify your contact phone and nearby landmark below to schedule an immediate courier re-attempt:
                </p>

                {ndrSuccess ? (
                  <div className="mt-3 p-2.5 bg-[#ECFDF5] border border-[#10B981] text-[#065F46] text-xs font-bold flex items-center space-x-2">
                    <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                    <span>COURIER RE-ATTEMPT SCHEDULED</span>
                  </div>
                ) : (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="tel"
                      placeholder="Confirm Active Phone Number"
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
                      {ndrSubmitting ? 'SCHEDULING...' : 'RE-ATTEMPT DELIVERY →'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Itemized Garment List */}
        <div className="divide-y divide-[#F0F0F0]">
          {(order.items || []).map((item, itemIdx) => {
            const title = item.title || item.name || 'Syndicate Garment';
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
                  <Link
                    href={`/support?category=SIZE_EXCHANGE&orderId=${encodeURIComponent(order.id)}&item=${encodeURIComponent(title)}&currentSize=${encodeURIComponent(item.size || 'L')}`}
                    className="text-[10px] uppercase font-bold text-[#FF4D00] hover:underline"
                  >
                    [ SWAP SIZE / EXCHANGE ]
                  </Link>
                </div>
              </div>
            );
          })}
        </div>

        {/* Inline Order Situation Graph (Shown when Track Order is clicked) */}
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
              Click <strong>Track Order</strong> on any purchase below to inspect its live Shiprocket order situation graph.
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
              <span>Support Desk</span>
            </Link>
          </div>
        </div>

        <div className="space-y-10">
          {/* Active Orders */}
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-black flex items-center gap-2">
                <span className="w-2.5 h-2.5 bg-[#FF4D00] rounded-full animate-pulse" />
                <span>ACTIVE ORDERS &amp; LIVE LOGISTICS</span>
              </h2>
              <span className="text-[11px] font-mono text-[#777777]">
                {activeOrders.length} active order{activeOrders.length === 1 ? '' : 's'}
              </span>
            </div>

            {loadingOrders ? (
              <div className="p-12 text-center bg-white border border-[#EAEAEA] font-mono text-xs text-[#888888]">
                CONNECTING TO ORDER ARCHIVE...
              </div>
            ) : activeOrders.length === 0 ? (
              <div className="bg-white border border-[#EAEAEA] p-8 text-center font-mono">
                <Package className="w-8 h-8 text-[#CCCCCC] mx-auto mb-3" />
                <p className="text-xs text-[#777777] uppercase tracking-wider mb-4">
                  NO ACTIVE ORDERS CURRENTLY IN FLIGHT
                </p>
                <Link
                  href="/collections"
                  className="inline-block bg-black text-white px-5 py-2.5 text-xs uppercase font-bold tracking-widest hover:bg-[#222222]"
                >
                  EXPLORE NEW DROPS &rarr;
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
              PAST DELIVERED &amp; ARCHIVED ORDERS
            </h2>

            {pastOrders.length === 0 ? (
              <div className="bg-white border border-[#EAEAEA] p-6 text-center font-mono text-xs text-[#888888]">
                NO COMPLETED ORDERS IN ARCHIVE
              </div>
            ) : (
              <div className="space-y-4">
                {pastOrders.map((order) => renderOrderCard(order, true))}
              </div>
            )}
          </div>
        </div>
      </main>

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
