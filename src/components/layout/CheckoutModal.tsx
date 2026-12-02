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
    if (pincode && pincode.length === 6) {
      fetch('/api/shipping/serviceability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pincode }),
      })
        .then((res) => res.json())
        .then((data: ServiceabilityResponse) => {
          if (data.success && data.isServiceable) {
            setServiceability(data);
            if (data.city) setCity(data.city);
            if (data.state) setState(data.state);
          }
        })
        .catch(() => { });
    }
  }, [pincode]);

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
    if (!name || !email || !phone || !address || !city || !pincode) {
      alert('Please fill all required shipping fields');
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

    setOrderId(finalOrderId);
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
        const RazorpayGlobal = (window as unknown as { Razorpay?: new (opts: unknown) => { open: () => void } }).Razorpay;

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
                await dispatchShiprocket(response.razorpay_order_id);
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
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
      <div className="relative w-full max-w-xl bg-[#121212] border border-[#262626] rounded-2xl shadow-2xl overflow-hidden my-8">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#222222] bg-[#0E0E0E]">
          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#FF4D00] animate-pulse" />
            <h3 className="font-bold text-base text-white tracking-wide">
              {step === 'success'
                ? 'ORDER CONFIRMATION'
                : 'SECURE CHECKOUT // RAZORPAY & SHIPROCKET'}
            </h3>
          </div>
          <button
            onClick={resetAndClose}
            className="p-1 rounded-lg text-[#777777] hover:text-white hover:bg-[#1E1E1E] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6">
          {step === 'details' && (
            <form onSubmit={handleDetailsSubmit} className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#1E1E1E]">
                <span className="text-xs font-mono uppercase text-[#FF4D00]">
                  Step 1 of 2: Shipping Destination
                </span>
                <span className="text-xs text-[#777777]">
                  {items.length} {items.length === 1 ? 'item' : 'items'} in order
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-mono text-[#A0A0A0] mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-[#181818] border border-[#2A2A2A] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FF4D00] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-[#A0A0A0] mb-1">Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full bg-[#181818] border border-[#2A2A2A] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FF4D00] outline-none font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono text-[#A0A0A0] mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-[#181818] border border-[#2A2A2A] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FF4D00] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-mono text-[#A0A0A0] mb-1">Delivery Address</label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, apartment, landmark"
                  className="w-full bg-[#181818] border border-[#2A2A2A] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FF4D00] outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-mono text-[#A0A0A0] mb-1">Pincode</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                    className="w-full bg-[#181818] border border-[#2A2A2A] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FF4D00] outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-[#A0A0A0] mb-1">City</label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full bg-[#181818] border border-[#2A2A2A] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FF4D00] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-[#A0A0A0] mb-1">State</label>
                  <input
                    type="text"
                    required
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    className="w-full bg-[#181818] border border-[#2A2A2A] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FF4D00] outline-none"
                  />
                </div>
              </div>

              {/* Live Shiprocket Serviceability pill */}
              {serviceability && (
                <div className="p-3 bg-[#151515] border border-[#262626] rounded-xl flex items-center justify-between text-xs font-mono">
                  <div className="flex items-center text-[#22C55E]">
                    <Truck className="w-4 h-4 mr-1.5" />
                    <span>Shiprocket Verified: {serviceability.city}, {serviceability.state}</span>
                  </div>
                  <span className="text-[#00E5FF]">
                    {serviceability.recommendedCourier?.estimatedDeliveryDays || '2-3 Days'}
                  </span>
                </div>
              )}

              <div className="pt-4 border-t border-[#1E1E1E] flex items-center justify-between">
                <div className="text-xs text-[#777777] flex items-center">
                  <Truck className="w-3.5 h-3.5 mr-1 text-[#22C55E]" />
                  Express Delivery across India
                </div>
                <button
                  type="submit"
                  data-testid="proceed-to-payment-btn"
                  className="flex items-center px-6 py-2.5 rounded-lg bg-[#FF4D00] text-white font-mono font-bold text-sm hover:bg-[#E04400] transition-colors cursor-pointer"
                >
                  Proceed to Payment <ArrowRight className="w-4 h-4 ml-1.5" />
                </button>
              </div>
            </form>
          )}

          {step === 'payment' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#1E1E1E]">
                <button
                  onClick={() => setStep('details')}
                  className="text-xs text-[#A0A0A0] hover:text-[#FF4D00] underline font-mono"
                >
                  &larr; Back to Address
                </button>
                <span className="text-xs font-mono uppercase text-[#FF4D00]">
                  Step 2 of 2: Select Payment
                </span>
              </div>

              {/* Payment Method Cards */}
              <div className="space-y-2.5">
                <label
                  onClick={() => setPaymentMethod('upi')}
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all ${paymentMethod === 'upi'
                    ? 'bg-[#181818] border-[#FF4D00]'
                    : 'bg-[#141414] border-[#222222] hover:border-[#333333]'
                    }`}
                >
                  <div className="flex items-center space-x-3">
                    <Smartphone className="w-5 h-5 text-[#FF4D00]" />
                    <div>
                      <div className="font-semibold text-sm text-white">Instant UPI via Razorpay</div>
                      <div className="text-xs text-[#777777]">Google Pay, PhonePe, Paytm, BHIM</div>
                    </div>
                  </div>
                  <span className="text-xs px-2 py-0.5 rounded bg-[#22C55E]/10 text-[#22C55E] font-mono">
                    RECOMMENDED
                  </span>
                </label>

                {paymentMethod === 'upi' && (
                  <div className="p-3 bg-[#0D0D0D] rounded-lg border border-[#222222] space-y-2">
                    <label className="block text-xs font-mono text-[#A0A0A0]">Enter UPI ID (VPA)</label>
                    <input
                      type="text"
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="username@bank"
                      className="w-full bg-[#161616] border border-[#2C2C2C] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#FF4D00] font-mono"
                    />
                  </div>
                )}

                <label
                  onClick={() => setPaymentMethod('card')}
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all ${paymentMethod === 'card'
                    ? 'bg-[#181818] border-[#FF4D00]'
                    : 'bg-[#141414] border-[#222222] hover:border-[#333333]'
                    }`}
                >
                  <div className="flex items-center space-x-3">
                    <CreditCard className="w-5 h-5 text-[#00E5FF]" />
                    <div>
                      <div className="font-semibold text-sm text-white">Debit / Credit Card</div>
                      <div className="text-xs text-[#777777]">Visa, Mastercard, RuPay, Amex</div>
                    </div>
                  </div>
                </label>

                <label
                  onClick={() => setPaymentMethod('cod')}
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all ${paymentMethod === 'cod'
                    ? 'bg-[#181818] border-[#FF4D00]'
                    : 'bg-[#141414] border-[#222222] hover:border-[#333333]'
                    }`}
                >
                  <div className="flex items-center space-x-3">
                    <Banknote className="w-5 h-5 text-[#22C55E]" />
                    <div>
                      <div className="font-semibold text-sm text-white">Cash on Delivery (COD)</div>
                      <div className="text-xs text-[#777777]">Pay cash upon doorstep delivery</div>
                    </div>
                  </div>
                </label>

                <label
                  onClick={() => setPaymentMethod('netbanking')}
                  className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-all ${paymentMethod === 'netbanking'
                    ? 'bg-[#181818] border-[#FF4D00]'
                    : 'bg-[#141414] border-[#222222] hover:border-[#333333]'
                    }`}
                >
                  <div className="flex items-center space-x-3">
                    <Building className="w-5 h-5 text-[#A0A0A0]" />
                    <div>
                      <div className="font-semibold text-sm text-white">Net Banking</div>
                      <div className="text-xs text-[#777777]">All major Indian banks supported</div>
                    </div>
                  </div>
                </label>
              </div>

              {checkoutError && (
                <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/40 text-xs font-mono text-red-300">
                  {checkoutError}
                </div>
              )}

              {/* Order total preview */}
              <div className="p-3 bg-[#0E0E0E] rounded-xl border border-[#1E1E1E] space-y-1 text-xs">
                <div className="flex justify-between text-[#888888]">
                  <span>Subtotal:</span>
                  <span className="font-mono text-white">₹{getSubtotal().toLocaleString('en-IN')}</span>
                </div>
                {getDiscount() > 0 && (
                  <div className="flex justify-between text-[#22C55E]">
                    <span>Coupon Discount:</span>
                    <span className="font-mono">-₹{getDiscount().toLocaleString('en-IN')}</span>
                  </div>
                )}
                {prepaidDiscountAmount > 0 && (
                  <div className="flex justify-between text-[#22C55E]">
                    <span>Prepaid Instant Discount ({prepaidDiscountPercent}% OFF):</span>
                    <span className="font-mono">-₹{prepaidDiscountAmount.toLocaleString('en-IN')}</span>
                  </div>
                )}
                <div className="flex justify-between text-[#888888]">
                  <span>Shiprocket Shipping:</span>
                  <span className="font-mono text-white">
                    {getShipping() === 0 ? 'FREE' : `₹${getShipping()}`}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-sm pt-2 border-t border-[#1C1C1C] text-white">
                  <span>Grand Total:</span>
                  <span className="font-mono text-[#FF4D00]">
                    ₹{effectiveGrandTotal.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              {statusMessage && (
                <div className="p-2.5 rounded-lg bg-[#181818] text-[#FF4D00] font-mono text-xs text-center border border-[#282828] animate-pulse">
                  {statusMessage}
                </div>
              )}

              <div className="pt-2 flex items-center justify-between">
                <div className="flex items-center text-[11px] text-[#777777]">
                  <ShieldCheck className="w-3.5 h-3.5 mr-1 text-[#22C55E]" />
                  Razorpay 256-Bit SSL Encrypted
                </div>
                <button
                  type="button"
                  data-testid="place-order-btn"
                  disabled={loading}
                  onClick={handlePlaceOrder}
                  className="flex items-center px-6 py-2.5 rounded-lg bg-[#FF4D00] hover:bg-[#E04400] text-white font-mono font-bold text-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loading
                    ? 'Processing Order...'
                    : paymentMethod === 'cod'
                      ? `Confirm Order (Cash on Delivery)`
                      : `Place Order • ₹${getTotal().toLocaleString('en-IN')}`}
                </button>
              </div>
            </div>
          )}

          {step === 'success' && (
            <div className="text-center py-6 space-y-5">
              <div className="w-16 h-16 mx-auto rounded-full bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E]">
                <CheckCircle2 className="w-10 h-10 animate-bounce" />
              </div>

              <div>
                <span className="text-xs font-mono uppercase text-[#FF4D00] tracking-widest">
                  Order Successfully Dispatched
                </span>
                <h4 className="text-2xl font-black text-white mt-1">WELCOME TO THE SYNDICATE</h4>
                <p className="text-xs text-[#888888] mt-1">
                  We&apos;ve sent your order confirmation and invoice to <span className="text-white">{email}</span>.
                </p>
              </div>

              <div className="bg-[#181818] border border-[#262626] rounded-xl p-4 text-left space-y-2.5 text-xs font-mono">
                <div className="flex justify-between border-b border-[#222222] pb-2">
                  <span className="text-[#888888]">Order ID:</span>
                  <span className="text-[#FF4D00] font-bold">{orderId}</span>
                </div>
                <div className="flex justify-between border-b border-[#222222] pb-2">
                  <span className="text-[#888888]">Shiprocket AWB:</span>
                  <span className="text-[#00E5FF] font-bold">{awbCode}</span>
                </div>
                <div className="flex justify-between border-b border-[#222222] pb-2">
                  <span className="text-[#888888]">Courier Partner:</span>
                  <span className="text-white">{courierName}</span>
                </div>
                <div className="flex justify-between border-b border-[#222222] pb-2">
                  <span className="text-[#888888]">Est. Delivery:</span>
                  <span className="text-white">2 - 3 Business Days</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#888888]">Delivery Address:</span>
                  <span className="text-white text-right max-w-[220px] truncate">
                    {address}, {city} - {pincode}
                  </span>
                </div>
              </div>

              {/* Direct Link to Track Shipment */}
              <div className="flex gap-3">
                <Link
                  href={`/track?id=${encodeURIComponent(awbCode)}`}
                  onClick={resetAndClose}
                  className="flex-1 py-3 rounded-lg bg-[#1F1F1F] hover:bg-[#2A2A2A] border border-[#333333] text-white font-bold text-xs font-mono flex items-center justify-center space-x-1.5 transition-colors"
                >
                  <span>Track on Shiprocket</span>
                  <ExternalLink className="w-3.5 h-3.5 text-[#00E5FF]" />
                </Link>

                <button
                  onClick={resetAndClose}
                  className="flex-1 py-3 rounded-lg bg-[#FF4D00] hover:bg-[#E04400] text-white font-mono font-bold text-xs uppercase tracking-wider transition-colors"
                >
                  Continue Drops
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
