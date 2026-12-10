'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  X,
  CheckCircle2,
  ShieldCheck,
  Truck,
  CreditCard,
  ArrowRight,
  Smartphone,
  Building,
  Banknote,
  ExternalLink,
} from 'lucide-react';
import { useCartStore } from '../../stores/cartStore';
import { useAuthStore } from '../../stores/authStore';
import { useCmsStore } from '../../lib/cms/cmsStore';
import { ServiceabilityResponse } from '../../types/shipping';

const loadRazorpayScript = (): Promise<boolean> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false);
    if ((window as unknown as { Razorpay?: unknown }).Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({ isOpen, onClose }) => {
  const { items, appliedCoupon, getSubtotal, getDiscount, getShipping, getTotal, clearCart } = useCartStore();
  const couponCode = appliedCoupon?.code;
  const { user } = useAuthStore();
  const prepaidDiscountPercent = useCmsStore((s) => s.settings?.prepaidDiscountPercent ?? 15);

  const [step, setStep] = useState<'details' | 'payment' | 'success'>('details');
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  // Form states - real empty inputs or user profile (no hardcoded demo credentials)
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [state, setState] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'card' | 'cod' | 'netbanking'>('upi');
  const [upiId, setUpiId] = useState('');

  // Pre-fill user profile if logged in or changed
  useEffect(() => {
    if (!user) return;
    const id = requestAnimationFrame(() => {
      if (user.name) setName((prev) => prev || user.name);
      if (user.email) setEmail((prev) => prev || user.email);
    });
    return () => cancelAnimationFrame(id);
  }, [user]);

  // Completed order states from APIs
  const [orderId, setOrderId] = useState('');
  const [awbCode, setAwbCode] = useState('');
  const [courierName, setCourierName] = useState('');
  const [serviceability, setServiceability] = useState<ServiceabilityResponse | null>(null);

  // Check Shiprocket pincode whenever 6-digit pincode is entered
  useEffect(() => {
    if (!pincode || pincode.length !== 6) {
      return;
    }

    let cancelled = false;
    fetch('/api/shipping/serviceability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pincode }),
    })
      .then((res) => res.json())
      .then((data: ServiceabilityResponse) => {
        if (cancelled) return;
        setServiceability(data);
        if (data.success && data.isServiceable) {
          if (data.city) setCity(data.city);
          if (data.state) setState(data.state);
        }
      })
      .catch(() => {
        if (!cancelled) setServiceability(null);
      });

    return () => {
      cancelled = true;
    };
  }, [pincode]);

  const activeServiceability = pincode.length === 6 ? serviceability : null;

  // Capture abandoned checkout intent when customer enters email (COMMERCE_AUTOMATIONS_AND_REFUNDS_PLAN 4.3)
  useEffect(() => {
    if (!isOpen || !email || !email.includes('@') || items.length === 0) return;

    const timer = setTimeout(() => {
      const existingId =
        typeof window !== 'undefined' ? sessionStorage.getItem('gn_abandoned_cart_id') || undefined : undefined;

      fetch('/api/cart/abandoned', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: existingId,
          email,
          name: name || undefined,
          phone: phone || undefined,
          items: items.map((i) => ({
            id: i.productId,
            title: i.title,
            price: i.price,
            quantity: i.quantity,
            size: i.size,
            color: i.color,
            image: i.image || '',
          })),
          totalAmount: getTotal(),
        }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d?.cartId && typeof window !== 'undefined') {
            sessionStorage.setItem('gn_abandoned_cart_id', d.cartId);
          }
        })
        .catch(() => {});
    }, 1500);

    return () => clearTimeout(timer);
  }, [isOpen, email, name, phone, items, getTotal]);

  if (!isOpen) return null;

  const handleDetailsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDetailsError(null);
    const digitsPhone = phone.replace(/\D/g, '');
    if (!name.trim() || !email.trim() || !address.trim() || !city.trim() || !state.trim()) {
      setDetailsError('Please fill in all required shipping address fields.');
      return;
    }
    if (/^(please\s+(choose|select)|select\s+state)$/i.test(state.trim())) {
      setDetailsError('Please enter your actual State name (not "Please Choose").');
      return;
    }
    if (digitsPhone.length < 10) {
      setDetailsError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!/^[1-9][0-9]{5}$/.test(pincode)) {
      setDetailsError('Please enter a valid 6-digit delivery PIN code.');
      return;
    }
    if (activeServiceability && !activeServiceability.isServiceable) {
      setDetailsError(activeServiceability.error || `PIN code ${pincode} is currently not serviceable by courier partners.`);
      return;
    }
    setStep('payment');
  };

  const isPrepaidMethod = paymentMethod !== 'cod';
  const prepaidDiscountAmount =
    isPrepaidMethod && prepaidDiscountPercent > 0
      ? Math.round((Math.max(0, getSubtotal() - getDiscount()) * prepaidDiscountPercent) / 100)
      : 0;
  const effectiveGrandTotal = Math.max(1, getTotal() - prepaidDiscountAmount);

  const dispatchShiprocket = async (finalOrderId: string) => {
    setStatusMessage('Booking dispatch & generating AWB on Shiprocket...');
    const shipRes = await fetch('/api/shipping/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: finalOrderId,
        orderDate: new Date().toISOString(),
        customerName: name,
        email,
        phone,
        address,
        city,
        state,
        pincode,
        paymentMethod: paymentMethod === 'cod' ? 'COD' : 'Prepaid',
        subtotal: getSubtotal(),
        shippingCharge: getShipping(),
        discount: getDiscount() + prepaidDiscountAmount,
        couponCode: couponCode || undefined,
        items: items.map((i) => ({
          name: i.title,
          sku: `${i.productId}-${i.size}`,
          units: i.quantity,
          sellingPrice: i.price,
        })),
      }),
    });

    const shipData = await shipRes.json();
    if (!shipRes.ok || !shipData.success) {
      throw new Error(shipData.error || 'Shiprocket rejected the shipment booking. Please verify your address and phone number.');
    }

    const generatedAwb = shipData.data?.awbCode || 'Pending Assignment';
    const assignedCourier = shipData.data?.courierName || 'Shiprocket Express';
    const persistedOrderId = shipData.orderId || shipData.data?.channelOrderId || finalOrderId;

    setOrderId(persistedOrderId);
    setAwbCode(generatedAwb);
    setCourierName(assignedCourier);

    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('gn_abandoned_cart_id');
    }
    clearCart();
    setStep('success');
  };

  const handlePlaceOrder = async () => {
    setLoading(true);
    setCheckoutError(null);
    try {
      let finalOrderId = `AS-${Math.floor(100000 + Math.random() * 900000)}`;

      // 1. If Cash On Delivery, proceed directly with Shiprocket logistics booking
      if (paymentMethod === 'cod') {
        await dispatchShiprocket(finalOrderId);
        return;
      }

      // 2. If Prepaid, initialize order with Razorpay Gateway (server-side pricing & pending order intent)
      setStatusMessage('Connecting to Razorpay Payment Gateway...');
      const payRes = await fetch('/api/payment/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: effectiveGrandTotal,
          isPrepaid: true,
          couponCode: couponCode || undefined,
          customerEmail: email,
          shippingAddress: {
            customerName: name,
            phone,
            address,
            city,
            state,
            pincode,
            paymentMethod: 'Prepaid',
          },
          items: items.map((i) => ({
            productId: i.productId,
            title: i.title,
            quantity: i.quantity,
            size: i.size,
            color: i.color,
          })),
          receipt: `rcpt_${Date.now()}`,
          notes: {
            customer_name: name,
            email,
            phone,
            delivery_address: `${address}, ${city} - ${pincode}`,
          },
        }),
      });

      const payData = await payRes.json();
      if (!payData.success || !payData.order?.id) {
        throw new Error(payData.error || 'Failed to create payment order');
      }

      finalOrderId = payData.order.id;
      const isLiveKey = payData.keyId && !payData.keyId.includes('demo');

      // 3. If real Razorpay key configured, launch official Razorpay Checkout popup (never fall through to demo!)
      if (isLiveKey) {
        const loaded = await loadRazorpayScript();
        const RazorpayGlobal = (window as unknown as {
          Razorpay?: new (opts: unknown) => {
            open: () => void;
            on?: (event: string, cb: (resp: { error?: { description?: string } }) => void) => void;
          };
        }).Razorpay;

        if (!loaded || !RazorpayGlobal) {
          throw new Error('Failed to load Razorpay Checkout SDK. Please check your connection or disable ad-blockers.');
        }

        const rzpInstance = new RazorpayGlobal({
          key: payData.keyId,
          amount: payData.order.amount,
          currency: payData.order.currency || 'INR',
          name: 'GOATED NATION',
          description: `Order ${payData.order.id}`,
          order_id: payData.order.id,
          prefill: {
            name,
            email,
            contact: phone,
          },
          theme: {
            color: '#0E0E0E',
          },
          handler: async (response: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            try {
              setStatusMessage('Verifying SSL signature with Razorpay...');
              const verifyRes = await fetch('/api/payment/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                }),
              });

              const verifyData = await verifyRes.json();
              if (verifyData.success) {
                // Payment is captured and verified; clear cart immediately to prevent double-payment retries
                if (typeof window !== 'undefined') {
                  sessionStorage.removeItem('gn_abandoned_cart_id');
                }
                clearCart();
                try {
                  await dispatchShiprocket(response.razorpay_order_id);
                } catch (srErr) {
                  console.warn('[Checkout] Post-payment Shiprocket sync deferred:', srErr);
                  setOrderId(response.razorpay_order_id);
                  setStep('success');
                }
              } else {
                setCheckoutError(`Payment verification failed: ${verifyData.error || 'Invalid signature'}`);
              }
            } catch (err) {
              console.error('Verification error:', err);
              setCheckoutError(err instanceof Error ? err.message : 'Payment verification error. Please contact support.');
            } finally {
              setLoading(false);
              setStatusMessage('');
            }
          },
          modal: {
            ondismiss: () => {
              setLoading(false);
              setStatusMessage('');
            },
          },
        });

        rzpInstance.on?.('payment.failed', (failResp) => {
          setLoading(false);
          setStatusMessage('');
          setCheckoutError(
            failResp?.error?.description || 'Payment failed in Razorpay. No amount was captured.'
          );
        });

        rzpInstance.open();
        return;
      }

      // 4. Simulated Demo Flow (Only when using demo keys in non-live mode)
      setStatusMessage('Verifying 256-Bit SSL payment signature...');
      const verifyRes = await fetch('/api/payment/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          razorpay_order_id: payData.order.id,
          razorpay_payment_id: `pay_${Math.random().toString(36).substring(2, 12)}`,
          razorpay_signature: 'sig_demo_verification_token',
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok || !verifyData.success) {
        throw new Error(verifyData.error || 'Demo payment verification failed');
      }

      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('gn_abandoned_cart_id');
      }
      clearCart();
      await dispatchShiprocket(finalOrderId);
    } catch (err) {
      console.error('Checkout processing error:', err);
      setCheckoutError(err instanceof Error ? err.message : 'Checkout failed. Please review your details and try again.');
    } finally {
      setLoading(false);
      setStatusMessage('');
    }
  };

  const resetAndClose = () => {
    setStep('details');
    setCheckoutError(null);
    setDetailsError(null);
    setServiceability(null);
    setOrderId('');
    setAwbCode('');
    setCourierName('');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Checkout"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4 overflow-y-auto"
    >
      <div className="relative w-full max-w-xl bg-white border-2 border-black rounded-2xl shadow-2xl overflow-hidden my-8">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#EAEAEA] bg-[#FAFAFA]">
          <div className="flex items-center space-x-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626]" />
            <h3 className="font-mono font-black text-sm sm:text-base text-black uppercase tracking-tight">
              {step === 'success'
                ? 'Order Confirmation'
                : 'Secure Checkout // Razorpay & Shiprocket'}
            </h3>
          </div>
          <button
            onClick={resetAndClose}
            aria-label="Close checkout"
            className="p-1.5 rounded-lg text-[#666666] hover:text-black hover:bg-[#EEEEEE] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 text-black">
          {step === 'details' && (
            <form onSubmit={handleDetailsSubmit} className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#EAEAEA]">
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#DC2626]">
                  Step 1 of 2: Shipping Destination
                </span>
                <span className="text-xs font-mono text-[#666666]">
                  {items.length} {items.length === 1 ? 'item' : 'items'} in order
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-mono font-semibold uppercase tracking-wider text-[#555555] mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter full name"
                    className="w-full bg-[#FAFAFA] border border-[#D5D5D5] focus:bg-white focus:border-black rounded-lg px-3 py-2.5 text-sm text-black placeholder-[#999999] outline-none transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-semibold uppercase tracking-wider text-[#555555] mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full bg-[#FAFAFA] border border-[#D5D5D5] focus:bg-white focus:border-black rounded-lg px-3 py-2.5 text-sm text-black placeholder-[#999999] outline-none font-mono transition-colors"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono font-semibold uppercase tracking-wider text-[#555555] mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full bg-[#FAFAFA] border border-[#D5D5D5] focus:bg-white focus:border-black rounded-lg px-3 py-2.5 text-sm text-black placeholder-[#999999] outline-none transition-colors"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono font-semibold uppercase tracking-wider text-[#555555] mb-1">
                  Delivery Address
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, apartment, landmark"
                  className="w-full bg-[#FAFAFA] border border-[#D5D5D5] focus:bg-white focus:border-black rounded-lg px-3 py-2.5 text-sm text-black placeholder-[#999999] outline-none transition-colors"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-mono font-semibold uppercase tracking-wider text-[#555555] mb-1">
                    Pincode
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                    placeholder="560054"
                    className="w-full bg-[#FAFAFA] border border-[#D5D5D5] focus:bg-white focus:border-black rounded-lg px-3 py-2.5 text-sm text-black placeholder-[#999999] outline-none font-mono transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-semibold uppercase tracking-wider text-[#555555] mb-1">
                    City
                  </label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="City"
                    className="w-full bg-[#FAFAFA] border border-[#D5D5D5] focus:bg-white focus:border-black rounded-lg px-3 py-2.5 text-sm text-black placeholder-[#999999] outline-none transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-semibold uppercase tracking-wider text-[#555555] mb-1">
                    State
                  </label>
                  <input
                    type="text"
                    required
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    placeholder="State"
                    className="w-full bg-[#FAFAFA] border border-[#D5D5D5] focus:bg-white focus:border-black rounded-lg px-3 py-2.5 text-sm text-black placeholder-[#999999] outline-none transition-colors"
                  />
                </div>
              </div>

              {/* Live Shiprocket Serviceability pill */}
              {activeServiceability && (
                <div
                  className={`p-3 rounded-xl border flex items-center justify-between text-xs font-mono ${
                    activeServiceability.isServiceable
                      ? 'bg-[#F0FDF4] border-[#86EFAC]'
                      : 'bg-[#FEF2F2] border-[#FCA5A5]'
                  }`}
                >
                  {activeServiceability.isServiceable ? (
                    <>
                      <div className="flex items-center text-[#16A34A] font-semibold">
                        <Truck className="w-4 h-4 mr-1.5 shrink-0" />
                        <span>
                          Shiprocket Verified{activeServiceability.city ? `: ${activeServiceability.city}, ${activeServiceability.state}` : ''}
                        </span>
                      </div>
                      <span className="text-black font-bold">
                        {activeServiceability.recommendedCourier?.estimatedDeliveryDays || '2-4 Days'}
                      </span>
                    </>
                  ) : (
                    <div className="text-[#DC2626] font-semibold">
                      {activeServiceability.error || `PIN code ${pincode} is not serviceable by courier partners.`}
                    </div>
                  )}
                </div>
              )}

              {detailsError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-xs font-mono text-[#DC2626]">
                  {detailsError}
                </div>
              )}

              <div className="pt-4 border-t border-[#EAEAEA] flex items-center justify-between gap-3">
                <div className="text-xs font-mono text-[#666666] flex items-center">
                  <Truck className="w-3.5 h-3.5 mr-1.5 text-[#16A34A]" />
                  Express Delivery across India
                </div>
                <button
                  type="submit"
                  data-testid="proceed-to-payment-btn"
                  className="flex items-center px-6 py-3 rounded-lg bg-black hover:bg-[#222222] text-white font-mono font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer shadow-sm"
                >
                  Proceed to Payment <ArrowRight className="w-4 h-4 ml-1.5" />
                </button>
              </div>
            </form>
          )}

          {step === 'payment' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#EAEAEA]">
                <button
                  onClick={() => setStep('details')}
                  className="text-xs text-[#666666] hover:text-black underline font-mono"
                >
                  ← Back to Address
                </button>
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#DC2626]">
                  Step 2 of 2: Select Payment
                </span>
              </div>

              {/* Payment Method Cards */}
              <div className="space-y-2.5" role="radiogroup" aria-label="Payment method">
                <label
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-black ${
                    paymentMethod === 'upi'
                      ? 'bg-white border-2 border-black shadow-xs'
                      : 'bg-[#FAFAFA] border-[#E5E5E5] hover:border-[#BDBDBD]'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="upi"
                    checked={paymentMethod === 'upi'}
                    onChange={() => setPaymentMethod('upi')}
                    className="sr-only"
                  />
                  <div className="flex items-center space-x-3">
                    <Smartphone className="w-5 h-5 text-[#DC2626]" />
                    <div>
                      <div className="font-semibold text-sm text-black">Instant UPI via Razorpay</div>
                      <div className="text-xs text-[#666666]">Google Pay, PhonePe, Paytm, BHIM</div>
                    </div>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-[#F0FDF4] border border-[#86EFAC] text-[#16A34A] font-mono font-bold">
                    RECOMMENDED
                  </span>
                </label>

                {paymentMethod === 'upi' && (
                  <div className="p-3 bg-[#FAFAFA] rounded-lg border border-[#EAEAEA] space-y-1.5">
                    <label className="block text-[11px] font-mono font-semibold uppercase text-[#555555]">
                      UPI ID (Optional — or choose app in Razorpay)
                    </label>
                    <input
                      type="text"
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="username@bank"
                      className="w-full bg-white border border-[#D5D5D5] rounded-lg px-3 py-2 text-sm text-black placeholder-[#999999] outline-none focus:border-black font-mono"
                    />
                  </div>
                )}

                <label
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-black ${
                    paymentMethod === 'card'
                      ? 'bg-white border-2 border-black shadow-xs'
                      : 'bg-[#FAFAFA] border-[#E5E5E5] hover:border-[#BDBDBD]'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="card"
                    checked={paymentMethod === 'card'}
                    onChange={() => setPaymentMethod('card')}
                    className="sr-only"
                  />
                  <div className="flex items-center space-x-3">
                    <CreditCard className="w-5 h-5 text-black" />
                    <div>
                      <div className="font-semibold text-sm text-black">Debit / Credit Card</div>
                      <div className="text-xs text-[#666666]">Visa, Mastercard, RuPay, Amex</div>
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-black ${
                    paymentMethod === 'cod'
                      ? 'bg-white border-2 border-black shadow-xs'
                      : 'bg-[#FAFAFA] border-[#E5E5E5] hover:border-[#BDBDBD]'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="cod"
                    checked={paymentMethod === 'cod'}
                    onChange={() => setPaymentMethod('cod')}
                    className="sr-only"
                  />
                  <div className="flex items-center space-x-3">
                    <Banknote className="w-5 h-5 text-[#16A34A]" />
                    <div>
                      <div className="font-semibold text-sm text-black">Cash on Delivery (COD)</div>
                      <div className="text-xs text-[#666666]">Pay cash or UPI upon doorstep delivery</div>
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-black ${
                    paymentMethod === 'netbanking'
                      ? 'bg-white border-2 border-black shadow-xs'
                      : 'bg-[#FAFAFA] border-[#E5E5E5] hover:border-[#BDBDBD]'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="netbanking"
                    checked={paymentMethod === 'netbanking'}
                    onChange={() => setPaymentMethod('netbanking')}
                    className="sr-only"
                  />
                  <div className="flex items-center space-x-3">
                    <Building className="w-5 h-5 text-[#555555]" />
                    <div>
                      <div className="font-semibold text-sm text-black">Net Banking</div>
                      <div className="text-xs text-[#666666]">All major Indian banks supported</div>
                    </div>
                  </div>
                </label>
              </div>

              {checkoutError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-xs font-mono text-[#DC2626]">
                  {checkoutError}
                </div>
              )}

              {/* Order total preview */}
              <div className="p-4 bg-[#FAFAFA] rounded-xl border border-[#EAEAEA] space-y-1.5 text-xs">
                <div className="flex justify-between text-[#666666]">
                  <span>Subtotal:</span>
                  <span className="font-mono text-black font-semibold">₹{getSubtotal().toLocaleString('en-IN')}</span>
                </div>
                {getDiscount() > 0 && (
                  <div className="flex justify-between text-[#16A34A] font-medium">
                    <span>Coupon Discount:</span>
                    <span className="font-mono">-₹{getDiscount().toLocaleString('en-IN')}</span>
                  </div>
                )}
                {prepaidDiscountAmount > 0 && (
                  <div className="flex justify-between text-[#16A34A] font-medium">
                    <span>Prepaid Instant Discount ({prepaidDiscountPercent}% OFF):</span>
                    <span className="font-mono">-₹{prepaidDiscountAmount.toLocaleString('en-IN')}</span>
                  </div>
                )}
                <div className="flex justify-between text-[#666666]">
                  <span>Shiprocket Shipping:</span>
                  <span className="font-mono text-black font-semibold">
                    {getShipping() === 0 ? 'FREE' : `₹${getShipping()}`}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-sm pt-2 border-t border-[#EAEAEA] text-black">
                  <span>Grand Total:</span>
                  <span className="font-mono text-[#DC2626] text-base">
                    ₹{effectiveGrandTotal.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              {statusMessage && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] text-[#DC2626] font-mono text-xs text-center border border-[#FECACA] animate-pulse">
                  {statusMessage}
                </div>
              )}

              <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center text-[11px] font-mono text-[#666666]">
                  <ShieldCheck className="w-3.5 h-3.5 mr-1.5 text-[#16A34A]" />
                  Razorpay 256-Bit SSL Encrypted
                </div>
                <button
                  type="button"
                  data-testid="place-order-btn"
                  disabled={loading}
                  onClick={handlePlaceOrder}
                  className="flex items-center justify-center px-6 py-3 rounded-lg bg-black hover:bg-[#222222] text-white font-mono font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
                >
                  {loading
                    ? 'Processing Order...'
                    : paymentMethod === 'cod'
                      ? 'Confirm Order (Cash on Delivery)'
                      : `Place Order • ₹${effectiveGrandTotal.toLocaleString('en-IN')}`}
                </button>
              </div>
            </div>
          )}

          {step === 'success' && (
            <div className="text-center py-4 space-y-5">
              <div className="w-16 h-16 mx-auto rounded-full bg-[#F0FDF4] border border-[#86EFAC] flex items-center justify-center text-[#16A34A]">
                <CheckCircle2 className="w-10 h-10" />
              </div>

              <div>
                <span className="text-[11px] font-mono font-bold uppercase text-[#DC2626] tracking-widest">
                  Order Confirmed & Booked
                </span>
                <h4 className="text-2xl font-mono font-black text-black uppercase mt-1">
                  Thank You For Your Order
                </h4>
                <p className="text-xs text-[#666666] mt-1">
                  We&apos;ve sent your order confirmation and invoice to <span className="text-black font-semibold">{email}</span>.
                </p>
              </div>

              <div className="bg-[#FAFAFA] border border-[#EAEAEA] rounded-xl p-4 text-left space-y-2.5 text-xs font-mono">
                <div className="flex justify-between border-b border-[#EAEAEA] pb-2">
                  <span className="text-[#666666]">Order ID:</span>
                  <span className="text-black font-bold">{orderId}</span>
                </div>
                <div className="flex justify-between border-b border-[#EAEAEA] pb-2">
                  <span className="text-[#666666]">Shiprocket AWB:</span>
                  <span className="text-[#DC2626] font-bold">{awbCode}</span>
                </div>
                <div className="flex justify-between border-b border-[#EAEAEA] pb-2">
                  <span className="text-[#666666]">Courier Partner:</span>
                  <span className="text-black font-semibold">{courierName}</span>
                </div>
                <div className="flex justify-between border-b border-[#EAEAEA] pb-2">
                  <span className="text-[#666666]">Est. Delivery:</span>
                  <span className="text-black">2 - 4 Business Days</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#666666]">Delivery Address:</span>
                  <span className="text-black text-right max-w-[240px] truncate">
                    {address}, {city} - {pincode}
                  </span>
                </div>
              </div>

              {/* Direct Link to My Orders */}
              <div className="flex flex-col sm:flex-row gap-3">
                <Link
                  href={`/orders?track=${encodeURIComponent(orderId)}`}
                  onClick={resetAndClose}
                  className="flex-1 py-3 rounded-lg bg-white hover:bg-[#FAFAFA] border-2 border-black text-black font-bold text-xs font-mono uppercase tracking-wider flex items-center justify-center space-x-1.5 transition-colors"
                >
                  <span>Track in My Orders</span>
                  <ExternalLink className="w-3.5 h-3.5 text-[#DC2626]" />
                </Link>

                <button
                  onClick={resetAndClose}
                  className="flex-1 py-3 rounded-lg bg-black hover:bg-[#222222] text-white font-mono font-bold text-xs uppercase tracking-wider transition-colors"
                >
                  Continue Shopping
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
