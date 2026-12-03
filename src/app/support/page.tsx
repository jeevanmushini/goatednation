'use client';

import React, { useState, useEffect, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Truck,
  RotateCcw,
  AlertTriangle,
  CreditCard,
  HelpCircle,
  CheckCircle2,
  Upload,
  X,
  Search,
  MapPin,
  ArrowRight,
  PackageX,
  RefreshCw,
} from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { ZeninAnnouncementBar } from '../../components/zenin/ZeninAnnouncementBar';
import { ZeninHeader } from '../../components/zenin/ZeninHeader';
import { ZeninFooter } from '../../components/zenin/ZeninFooter';
import { TicketCategory } from '../../types/ticket';

const CATEGORIES: Array<{
  code: TicketCategory;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  badge: string;
}> = [
  {
    code: 'RETURN_REFUND',
    title: 'Return or Refund',
    desc: 'Return a delivered item within 7 days for a refund to your payment method or UPI.',
    icon: RefreshCw,
    badge: '7-DAY RETURN',
  },
  {
    code: 'SIZE_EXCHANGE',
    title: 'Size Exchange',
    desc: 'Swap your item for a different size with free doorstep pickup.',
    icon: RotateCcw,
    badge: 'FREE EXCHANGE',
  },
  {
    code: 'CANCEL_ORDER',
    title: 'Cancel Order',
    desc: 'Cancel an order you have not received yet, or get help if it is already shipped.',
    icon: PackageX,
    badge: 'FAST CANCEL',
  },
  {
    code: 'ORDER_STATUS',
    title: 'Delivery & Tracking Help',
    desc: 'Check delayed shipments, update delivery instructions, or track an order.',
    icon: Truck,
    badge: 'DELIVERY HELP',
  },
  {
    code: 'DEFECT_DAMAGE',
    title: 'Damaged or Wrong Item',
    desc: 'Received a defective print, damaged product, or wrong item? Upload a quick photo.',
    icon: AlertTriangle,
    badge: 'PRIORITY',
  },
  {
    code: 'PAYMENT_ISSUE',
    title: 'Payment / Billing Issue',
    desc: 'Amount deducted via UPI or card without order confirmation, or refund status help.',
    icon: CreditCard,
    badge: 'BILLING',
  },
  {
    code: 'BULK_GENERAL',
    title: 'Other Questions',
    desc: 'Bulk orders, collaborations, or any other general inquiry.',
    icon: HelpCircle,
    badge: 'GENERAL',
  },
];

function SupportPortalContent() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();

  const paramOrderId = searchParams.get('orderId') || '';
  const paramCategory = (searchParams.get('category') as TicketCategory) || null;
  const paramItem = searchParams.get('item') || '';
  const paramCurrentSize = searchParams.get('currentSize') || 'L';

  // Quick Order Status Lookup
  const [lookupInput, setLookupInput] = useState(paramOrderId);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<{
    order?: {
      id?: string;
      status?: string;
      awbCode?: string;
      totalAmount?: number;
    };
    tracking?: {
      currentStatus?: string;
      courierName?: string;
      awbCode?: string;
      estimatedDelivery?: string;
      scans?: Array<{ status?: string; activity?: string; location?: string; date?: string }>;
    };
  } | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupDismissed, setLookupDismissed] = useState(false);

  // Form State
  const [selectedCategory, setSelectedCategory] = useState<TicketCategory>(
    paramCategory || 'RETURN_REFUND'
  );
  const [customerName, setCustomerName] = useState(user?.name || '');
  const [customerEmail, setCustomerEmail] = useState(user?.email || '');
  const [customerPhone, setCustomerPhone] = useState('');
  const [orderId, setOrderId] = useState(paramOrderId);
  const [subject, setSubject] = useState(
    paramItem ? `Help with ${paramItem}` : ''
  );
  const [message, setMessage] = useState('');

  // Conditional Fields: Size Exchange / Return
  const [exchangeItem, setExchangeItem] = useState(paramItem);
  const [currentSize, setCurrentSize] = useState(paramCurrentSize);
  const [desiredSize, setDesiredSize] = useState('XL');
  const [returnReason, setReturnReason] = useState('Size / fit issue');
  const [refundUpiId, setRefundUpiId] = useState('');
  const [unwornTags, setUnwornTags] = useState(true);

  // Conditional Fields: Payment Issue
  const [utrNumber, setUtrNumber] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');

  // File Attachments
  const [attachments, setAttachments] = useState<string[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Submission State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdTicket, setCreatedTicket] = useState<{
    id: string;
    ticketNumber: string;
    token?: string;
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    const id = requestAnimationFrame(() => {
      if (!customerName) setCustomerName(user.name || '');
      if (!customerEmail) setCustomerEmail(user.email || '');
    });
    return () => cancelAnimationFrame(id);
  }, [user, customerName, customerEmail]);

  const handleStatusLookup = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!lookupInput.trim()) return;

    setLookupLoading(true);
    setLookupError(null);
    setLookupResult(null);

    try {
      const cleanId = lookupInput.trim().replace(/^#/, '');
      const res = await fetch(`/api/tickets/lookup?identifier=${encodeURIComponent(cleanId)}`);
      const data = await res.json();
      setLookupLoading(false);

      if (data.success && data.data) {
        setLookupResult(data.data);
      } else {
        setLookupError(data.error || 'No order or shipment found matching that ID.');
      }
    } catch {
      setLookupLoading(false);
      setLookupError('Unable to check order status right now. Please try again.');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploadingFile(true);
    setErrorMsg(null);

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const formData = new FormData();
        formData.append('file', file);

        const res = await fetch('/api/tickets/upload', {
          method: 'POST',
          body: formData,
        });
        const data = await res.json();

        if (data.success && data.url) {
          setAttachments((prev) => [...prev, data.url]);
        } else {
          setErrorMsg(data.error || 'Failed to upload photo.');
        }
      }
    } catch {
      setErrorMsg('Error uploading image file.');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!customerName.trim() || !customerEmail.trim() || !message.trim()) {
      setErrorMsg('Please fill in your name, email address, and message.');
      return;
    }

    if (selectedCategory === 'DEFECT_DAMAGE' && attachments.length === 0) {
      setErrorMsg('Please attach at least one photo showing the damaged or wrong item.');
      return;
    }

    if ((selectedCategory === 'RETURN_REFUND' || selectedCategory === 'SIZE_EXCHANGE') && !unwornTags) {
      setErrorMsg('Please confirm the item is unworn, unwashed, and has original tags attached.');
      return;
    }

    const computedSubject =
      subject.trim() ||
      `${CATEGORIES.find((c) => c.code === selectedCategory)?.title || 'Support Request'}${orderId ? ` (#${orderId.replace(/^#/, '')})` : ''}`;

    const fullMessage = [
      selectedCategory === 'RETURN_REFUND' ? `Return Reason: ${returnReason}` : null,
      refundUpiId.trim() ? `COD Refund UPI ID: ${refundUpiId.trim()}` : null,
      message.trim(),
    ]
      .filter(Boolean)
      .join('\n');

    setIsSubmitting(true);

    try {
      const payload = {
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        customerPhone: customerPhone.trim() || undefined,
        orderId: orderId.trim().replace(/^#/, '') || undefined,
        category: selectedCategory,
        subject: computedSubject,
        initialMessage: fullMessage,
        attachments,
        exchangeDetails:
          selectedCategory === 'SIZE_EXCHANGE'
            ? {
                selectedItemTitle: exchangeItem || undefined,
                currentSize,
                desiredSize,
                unwornTagsVerified: unwornTags,
              }
            : undefined,
        paymentDetails:
          selectedCategory === 'PAYMENT_ISSUE' || refundUpiId.trim()
            ? {
                utrNumber: (utrNumber || refundUpiId).trim() || undefined,
                amount: paymentAmount ? Number(paymentAmount) : undefined,
              }
            : undefined,
      };

      const res = await fetch('/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      setIsSubmitting(false);

      if (data.success && data.ticket) {
        setCreatedTicket({
          id: data.ticket.id,
          ticketNumber: data.ticket.ticketNumber,
          token: data.token,
        });
      } else {
        setErrorMsg(data.error || 'Could not submit your request. Please try again.');
      }
    } catch {
      setIsSubmitting(false);
      setErrorMsg('Network error submitting request. Please check your connection.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FBFBFB] text-black">
      <ZeninAnnouncementBar />
      <ZeninHeader />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
        {/* Top Header */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <div className="inline-block px-3 py-1 bg-black text-white text-[10px] font-mono tracking-[0.2em] uppercase mb-3">
            CUSTOMER SUPPORT
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold uppercase font-mono tracking-tight text-black">
            HOW CAN WE HELP YOU?
          </h1>
          <p className="text-xs sm:text-sm text-[#666666] font-mono mt-2 leading-relaxed">
            Get help with returns, exchanges, cancellations, tracking, or payments. Our team usually replies within a few hours.
          </p>
        </div>

        {/* Fast Self-Service Notice for Logged-in Orders */}
        {!createdTicket && (
          <div className="mb-8 p-4 sm:p-5 bg-white border border-[#E0E0E0] flex flex-col sm:flex-row sm:items-center justify-between gap-4 font-mono">
            <div>
              <span className="text-[10px] font-bold uppercase text-[#FF4D00] block">
                INSTANT SELF-SERVICE
              </span>
              <p className="text-xs text-black font-bold mt-0.5">
                Want to cancel an order or start a 7-day return right away?
              </p>
              <p className="text-[11px] text-[#666666] mt-0.5">
                Go to <strong>My Orders</strong> to track your delivery, cancel an unshipped order, or request a return pickup in one click.
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <Link
                href="/policies/refund-and-exchange"
                className="px-3.5 py-2 border border-[#D5D5D5] hover:border-black text-[11px] font-bold uppercase text-black"
              >
                Return Policy
              </Link>
              <Link
                href="/orders"
                className="px-4 py-2 bg-black text-white text-[11px] font-bold uppercase hover:bg-[#222222] inline-flex items-center gap-1.5"
              >
                <span>Go to My Orders</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}

        {/* SUCCESS STATE */}
        {createdTicket ? (
          <div className="bg-white border-2 border-black p-8 sm:p-12 text-center max-w-xl mx-auto shadow-sm font-mono">
            <div className="w-12 h-12 bg-black text-white rounded-full flex items-center justify-center mx-auto mb-5">
              <CheckCircle2 className="w-6 h-6 text-[#22C55E]" />
            </div>
            <span className="text-[10px] uppercase font-bold tracking-widest text-[#16A34A] bg-green-50 border border-green-200 px-3 py-1">
              REQUEST SUBMITTED
            </span>
            <h2 className="text-2xl font-black uppercase text-black mt-4 mb-2">
              {createdTicket.ticketNumber}
            </h2>
            <p className="text-xs text-[#666666] leading-relaxed mb-8">
              We have sent a confirmation email to <strong>{customerEmail}</strong>. You can view replies and status updates on your ticket page anytime.
            </p>

            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link
                href={`/support/${createdTicket.id}${createdTicket.token ? `?token=${createdTicket.token}` : ''}`}
                className="px-6 py-3 bg-black text-white text-xs font-bold uppercase tracking-widest hover:bg-[#222222] transition-colors inline-flex items-center justify-center gap-2"
              >
                <span>View Support Ticket</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/orders"
                className="px-6 py-3 bg-[#F5F5F5] border border-[#D5D5D5] hover:border-black text-xs font-bold uppercase tracking-widest text-black"
              >
                Go to My Orders
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-10">
            {/* 1. QUICK ORDER CHECKER */}
            {!lookupDismissed && (
              <div className="bg-white border-2 border-black p-6 sm:p-8 font-mono shadow-xs">
                <div className="flex items-center space-x-2 text-[10px] font-bold text-[#FF4D00] uppercase tracking-wider mb-1.5">
                  <Truck className="w-4 h-4" />
                  <span>QUICK ORDER CHECKER</span>
                </div>
                <h2 className="text-base sm:text-lg font-black uppercase text-black mb-1">
                  CHECK ORDER OR DELIVERY STATUS
                </h2>
                <p className="text-xs text-[#666666] mb-4">
                  Enter your Order ID or tracking number to view your current shipment status:
                </p>

                <form onSubmit={handleStatusLookup} className="flex flex-col sm:flex-row gap-2 mb-4">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#888888] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Enter Order ID (e.g. AS-316320) or Tracking Number"
                      value={lookupInput}
                      onChange={(e) => setLookupInput(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 bg-white border border-[#D0D0D0] text-xs font-mono outline-none focus:border-black uppercase"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={lookupLoading || !lookupInput.trim()}
                    className="px-6 py-2.5 bg-black text-white font-bold text-xs uppercase tracking-wider hover:bg-[#222222] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>{lookupLoading ? 'Checking...' : 'Check Status'}</span>
                    {!lookupLoading && <ArrowRight className="w-3.5 h-3.5" />}
                  </button>
                </form>

                {lookupError && (
                  <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs mt-3">
                    {lookupError}
                  </div>
                )}

                {lookupResult && (
                  <div className="mt-4 p-5 bg-[#FAFAFA] border border-black relative">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EAEAEA] pb-3 mb-3">
                      <div>
                        <span className="text-[10px] text-[#888888] uppercase block">
                          COURIER &amp; ORDER ID
                        </span>
                        <span className="text-sm font-bold text-black uppercase">
                          {lookupResult.tracking?.courierName || 'Shiprocket Express'} &bull;{' '}
                          {lookupResult.tracking?.awbCode || lookupInput}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#888888] uppercase block sm:text-right">
                          CURRENT STATUS
                        </span>
                        <span className="text-xs font-black text-[#FF4D00] uppercase sm:text-right block">
                          {(lookupResult.tracking?.currentStatus || lookupResult.order?.status || 'ORDER_PLACED').replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-[#555555] space-y-1 mb-5">
                      <p>
                        <strong>Estimated Delivery:</strong>{' '}
                        {lookupResult.tracking?.estimatedDelivery || '3 - 5 Business Days'}
                      </p>
                      {lookupResult.tracking?.scans?.[0] && (
                        <p className="flex items-start gap-1.5 text-[11px] text-[#444444]">
                          <MapPin className="w-3.5 h-3.5 shrink-0 text-black mt-0.5" />
                          <span>
                            <strong>Latest Update:</strong>{' '}
                            {lookupResult.tracking.scans[0].activity} ({lookupResult.tracking.scans[0].location})
                          </span>
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[#EAEAEA] flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[11px] text-[#666666]">
                        Did this answer your question?
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setLookupDismissed(true)}
                          className="px-3.5 py-1.5 bg-[#16A34A] text-white text-[11px] font-bold uppercase tracking-wider cursor-pointer"
                        >
                          Yes, Got It
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCategory('ORDER_STATUS');
                            setOrderId(lookupInput.replace(/^#/, ''));
                            setLookupResult(null);
                          }}
                          className="px-3.5 py-1.5 bg-black text-white text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Still Need Help</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2. CATEGORY SELECTOR */}
            <div>
              <h2 className="text-xs font-mono font-bold uppercase tracking-widest text-[#888888] mb-4">
                STEP 1: WHAT DO YOU NEED HELP WITH?
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 font-mono">
                {CATEGORIES.map((cat) => {
                  const Icon = cat.icon;
                  const isSelected = selectedCategory === cat.code;
                  return (
                    <button
                      key={cat.code}
                      type="button"
                      onClick={() => setSelectedCategory(cat.code)}
                      className={`p-5 text-left transition-all border-2 relative cursor-pointer ${
                        isSelected
                          ? 'border-black bg-white shadow-xs'
                          : 'border-[#EAEAEA] bg-white hover:border-[#CCCCCC]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-3">
                        <div
                          className={`w-8 h-8 flex items-center justify-center ${
                            isSelected ? 'bg-black text-white' : 'bg-[#F5F5F5] text-[#555555]'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="text-[9px] uppercase font-bold tracking-widest px-2 py-0.5 bg-[#F5F5F5] text-[#666666]">
                          {cat.badge}
                        </span>
                      </div>
                      <h3 className="font-bold text-xs uppercase text-black">
                        {cat.title}
                      </h3>
                      <p className="text-[10px] text-[#777777] mt-1 line-clamp-2">
                        {cat.desc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. REQUEST FORM */}
            <form onSubmit={handleSubmitTicket} className="bg-white border-2 border-black p-6 sm:p-10 font-mono text-xs shadow-xs">
              <div className="border-b border-[#EEEEEE] pb-4 mb-6">
                <span className="text-[10px] uppercase font-bold tracking-widest text-[#FF4D00]">
                  STEP 2: ENTER YOUR DETAILS
                </span>
                <h3 className="text-base font-black uppercase text-black mt-1">
                  {CATEGORIES.find((c) => c.code === selectedCategory)?.title}
                </h3>
              </div>

              {errorMsg && (
                <div className="mb-6 p-3.5 bg-red-50 border border-red-200 text-red-700 text-xs">
                  {errorMsg}
                </div>
              )}

              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] uppercase text-[#777777] tracking-wider block mb-1">
                      FULL NAME *
                    </label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Your full name"
                      className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] uppercase text-[#777777] tracking-wider block mb-1">
                      EMAIL ADDRESS *
                    </label>
                    <input
                      type="email"
                      required
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] uppercase text-[#777777] tracking-wider block mb-1">
                      PHONE NUMBER
                    </label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] uppercase text-[#777777] tracking-wider block mb-1">
                      ORDER ID (IF APPLICABLE)
                    </label>
                    <input
                      type="text"
                      value={orderId}
                      onChange={(e) => setOrderId(e.target.value)}
                      placeholder="e.g. AS-316320"
                      className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black uppercase"
                    />
                  </div>
                </div>

                {/* CONDITIONAL: RETURN & REFUND */}
                {selectedCategory === 'RETURN_REFUND' && (
                  <div className="p-4 bg-[#F8F8F8] border border-[#E0E0E0] space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-black">
                        RETURN &amp; REFUND DETAILS
                      </span>
                      <Link href="/orders" className="text-[10px] font-bold text-[#FF4D00] underline">
                        Schedule Instant Return in My Orders &rarr;
                      </Link>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-[10px] uppercase text-[#777777] block mb-1">
                          REASON FOR RETURN
                        </label>
                        <select
                          value={returnReason}
                          onChange={(e) => setReturnReason(e.target.value)}
                          className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                        >
                          <option value="Size / fit issue">Size / fit didn&apos;t match</option>
                          <option value="Product not as expected">Product not as expected</option>
                          <option value="Damaged or defective item">Damaged or defective item</option>
                          <option value="Wrong item received">Wrong item received</option>
                          <option value="Other">Other reason</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] uppercase text-[#777777] block mb-1">
                          UPI ID FOR REFUND (IF PAID BY CASH ON DELIVERY)
                        </label>
                        <input
                          type="text"
                          value={refundUpiId}
                          onChange={(e) => setRefundUpiId(e.target.value)}
                          placeholder="e.g. name@okaxis (optional for prepaid)"
                          className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                        />
                      </div>
                    </div>
                    <label className="flex items-center space-x-2.5 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={unwornTags}
                        onChange={(e) => setUnwornTags(e.target.checked)}
                        className="w-4 h-4 accent-black"
                      />
                      <span className="text-[11px] text-[#444444]">
                        I confirm the item is unworn, unwashed, and has original tags attached (within 7 days of delivery).
                      </span>
                    </label>
                  </div>
                )}

                {/* CONDITIONAL: SIZE EXCHANGE */}
                {selectedCategory === 'SIZE_EXCHANGE' && (
                  <div className="p-4 bg-[#F8F8F8] border border-[#E0E0E0] space-y-4">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-black block">
                      SIZE EXCHANGE DETAILS
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="text-[10px] uppercase text-[#777777] block mb-1">
                          ITEM NAME
                        </label>
                        <input
                          type="text"
                          value={exchangeItem}
                          onChange={(e) => setExchangeItem(e.target.value)}
                          placeholder="e.g. Berserk Hoodie"
                          className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] uppercase text-[#777777] block mb-1">
                          CURRENT SIZE
                        </label>
                        <select
                          value={currentSize}
                          onChange={(e) => setCurrentSize(e.target.value)}
                          className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                        >
                          {['S', 'M', 'L', 'XL', 'XXL'].map((sz) => (
                            <option key={sz} value={sz}>{sz}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] uppercase text-[#777777] block mb-1">
                          NEW SIZE NEEDED
                        </label>
                        <select
                          value={desiredSize}
                          onChange={(e) => setDesiredSize(e.target.value)}
                          className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black font-bold text-[#FF4D00]"
                        >
                          {['S', 'M', 'L', 'XL', 'XXL'].map((sz) => (
                            <option key={sz} value={sz}>{sz}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <label className="flex items-center space-x-2.5 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={unwornTags}
                        onChange={(e) => setUnwornTags(e.target.checked)}
                        className="w-4 h-4 accent-black"
                      />
                      <span className="text-[11px] text-[#444444]">
                        I confirm the item is unworn, unwashed, and has original tags attached.
                      </span>
                    </label>
                  </div>
                )}

                {/* CONDITIONAL: PAYMENT ISSUE */}
                {selectedCategory === 'PAYMENT_ISSUE' && (
                  <div className="p-4 bg-[#F8F8F8] border border-[#E0E0E0] space-y-4">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-black block">
                      PAYMENT DETAILS
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-[10px] uppercase text-[#777777] block mb-1">
                          UPI REFERENCE NUMBER (UTR) OR PAYMENT ID *
                        </label>
                        <input
                          type="text"
                          required
                          value={utrNumber}
                          onChange={(e) => setUtrNumber(e.target.value)}
                          placeholder="e.g. 328491827491"
                          className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black font-bold uppercase"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] uppercase text-[#777777] block mb-1">
                          AMOUNT PAID (₹) *
                        </label>
                        <input
                          type="number"
                          required
                          value={paymentAmount}
                          onChange={(e) => setPaymentAmount(e.target.value)}
                          placeholder="1499"
                          className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black font-bold"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Subject & Message */}
                <div>
                  <label className="text-[10px] uppercase text-[#777777] tracking-wider block mb-1">
                    SUBJECT
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Short summary of your request"
                    className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black font-bold"
                  />
                </div>

                <div>
                  <label className="text-[10px] uppercase text-[#777777] tracking-wider block mb-1">
                    HOW CAN WE HELP? *
                  </label>
                  <textarea
                    required
                    rows={5}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Describe your question, return/exchange request, or delivery issue..."
                    className="w-full p-3 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black leading-relaxed"
                  />
                </div>

                {/* Photo Upload */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-[10px] uppercase text-[#777777] tracking-wider block">
                      ATTACH PHOTOS (OPTIONAL &bull; UP TO 3 IMAGES, MAX 10MB)
                    </label>
                    <span className="text-[10px] text-[#888888]">
                      {attachments.length}/3 attached
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-3 items-center">
                    {attachments.map((url, idx) => (
                      <div key={idx} className="relative w-20 h-20 border-2 border-black bg-white overflow-hidden group">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt="Uploaded attachment" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => removeAttachment(idx)}
                          className="absolute top-1 right-1 p-1 bg-black text-white hover:bg-red-600 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}

                    {attachments.length < 3 && (
                      <div>
                        <input
                          type="file"
                          ref={fileInputRef}
                          onChange={handleFileUpload}
                          accept="image/*"
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploadingFile}
                          className="w-20 h-20 border-2 border-dashed border-[#D0D0D0] hover:border-black bg-[#FAFAFA] flex flex-col items-center justify-center text-[10px] text-[#777777] hover:text-black transition-colors cursor-pointer"
                        >
                          <Upload className="w-4 h-4 mb-1" />
                          <span>{uploadingFile ? 'UPLOADING...' : '+ PHOTO'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-4 border-t border-[#EEEEEE]">
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-3.5 bg-black text-white font-bold text-xs uppercase tracking-widest hover:bg-[#222222] transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>{isSubmitting ? 'SUBMITTING REQUEST...' : 'SUBMIT SUPPORT REQUEST'}</span>
                    {!isSubmitting && <ArrowRight className="w-4 h-4" />}
                  </button>
                  <p className="text-[10px] text-center text-[#888888] mt-2">
                    Updates and replies will be sent directly to your email address.
                  </p>
                </div>
              </div>
            </form>
          </div>
        )}
      </main>

      <ZeninFooter />
    </div>
  );
}

export default function SupportPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FBFBFB] flex items-center justify-center font-mono text-xs">
          LOADING SUPPORT...
        </div>
      }
    >
      <SupportPortalContent />
    </Suspense>
  );
}
