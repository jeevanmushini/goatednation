import React from 'react';
import type { Metadata } from 'next';
import {
  RotateCcw,
  Clock,
  CheckCircle2,
  AlertOctagon,
  PackageX,
  Truck,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Return, Cancellation, Exchange & Refund Policy | GOATED NATION',
  description:
    'Easy 7-day returns and size exchanges, instant order cancellation before delivery, free doorstep pickup, and transparent Razorpay & COD refund timelines.',
};

export default function RefundAndExchangePage() {
  return (
    <article className="prose prose-neutral max-w-none font-mono text-xs leading-relaxed space-y-8 text-[#333333]">
      {/* Header */}
      <div className="border-b border-[#E5E5E5] pb-6 space-y-2">
        <div className="inline-flex items-center space-x-2 bg-neutral-100 text-neutral-800 px-2.5 py-1 rounded text-[10px] font-bold tracking-wider uppercase border border-neutral-300">
          <ShieldCheck className="w-3.5 h-3.5 text-black" />
          <span>Customer Protection Policy • Effective 2026</span>
        </div>
        <h1 className="text-xl sm:text-2xl font-bold uppercase tracking-tight text-black m-0">
          Return, Cancellation, Exchange &amp; Refund Policy
        </h1>
        <p className="text-[11px] text-[#666666] m-0">
          <strong>Return Window:</strong> 7 Days from Delivery &nbsp;|&nbsp;{' '}
          <strong>Reverse Pickup:</strong> Free Doorstep Pickup via Shiprocket &nbsp;|&nbsp;{' '}
          <strong>Manage Orders:</strong>{' '}
          <Link href="/orders" className="text-black font-bold underline">
            My Orders
          </Link>
        </p>
      </div>

      {/* Key Highlights */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
          <Clock className="w-4 h-4 text-[#DC2626] mb-1.5" />
          <div className="font-bold text-black text-[11px] uppercase">7-Day Returns</div>
          <p className="text-[10px] text-[#666666] m-0 mt-1">
            Easy returns &amp; size exchanges within 7 days of delivery.
          </p>
        </div>
        <div className="p-3.5 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
          <PackageX className="w-4 h-4 text-black mb-1.5" />
          <div className="font-bold text-black text-[11px] uppercase">Pre-Delivery Cancel</div>
          <p className="text-[10px] text-[#666666] m-0 mt-1">
            Cancel unshipped orders anytime from My Orders for a full refund.
          </p>
        </div>
        <div className="p-3.5 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
          <Truck className="w-4 h-4 text-emerald-600 mb-1.5" />
          <div className="font-bold text-black text-[11px] uppercase">Free Reverse Pickup</div>
          <p className="text-[10px] text-[#666666] m-0 mt-1">
            Zero pickup fees on eligible returns and exchanges across India.
          </p>
        </div>
        <div className="p-3.5 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
          <RotateCcw className="w-4 h-4 text-blue-600 mb-1.5" />
          <div className="font-bold text-black text-[11px] uppercase">Fast Refunds</div>
          <p className="text-[10px] text-[#666666] m-0 mt-1">
            Automatic Razorpay refunds for prepaid &amp; UPI transfers for COD.
          </p>
        </div>
      </div>

      {/* 1. Order Cancellation Policy */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-black border-b border-[#F0F0F0] pb-1.5">
          1. Order Cancellation Policy (Before Delivery)
        </h2>
        <p>
          If you have not received your order yet and wish to cancel it:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#444444]">
          <li>
            <strong>Before Dispatch (Confirmed / Packed):</strong> Go to{' '}
            <Link href="/orders" className="underline font-bold text-black">
              My Orders
            </Link>{' '}
            and click <strong>Cancel Order</strong>. Your shipment is cancelled immediately before courier handoff.
          </li>
          <li>
            <strong>Prepaid Auto-Refund:</strong> For online payments (UPI, Card, NetBanking), 100% of the paid amount is refunded automatically via Razorpay to your original payment source within <strong>3 to 5 business days</strong>.
          </li>
          <li>
            <strong>Cash on Delivery (COD):</strong> Cancelling before delivery incurs zero fee or penalty.
          </li>
          <li>
            <strong>Already Shipped / In Transit:</strong> If the courier has already picked up your package, cancellation in transit may not be possible. You can simply <strong>refuse delivery at your doorstep</strong> when the delivery partner arrives — once the parcel returns to our warehouse, any prepaid amount will be refunded in full.
          </li>
        </ul>
      </section>

      {/* 2. 7-Day Return & Exchange Eligibility */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-black border-b border-[#F0F0F0] pb-1.5">
          2. 7-Day Return &amp; Size Exchange Policy
        </h2>
        <p>
          You may request a full <strong>Return (Refund)</strong> or a <strong>Size Exchange</strong> within{' '}
          <strong>7 calendar days</strong> from the date your order is marked Delivered.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
            <span className="font-bold text-black flex items-center space-x-1.5 mb-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>Unused &amp; Original Condition</span>
            </span>
            <p className="text-[11px] text-[#666666] m-0">
              Items must be unworn, unwashed, unstained, and free from perfume, smoke, or deodorant odors.
            </p>
          </div>
          <div className="p-3 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
            <span className="font-bold text-black flex items-center space-x-1.5 mb-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>Tags &amp; Packaging Intact</span>
            </span>
            <p className="text-[11px] text-[#666666] m-0">
              Original price tags, barcode labels, and product packaging must remain intact.
            </p>
          </div>
          <div className="p-3 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
            <span className="font-bold text-black flex items-center space-x-1.5 mb-1">
              <Clock className="w-3.5 h-3.5 text-amber-600" />
              <span>7-Day Request Window</span>
            </span>
            <p className="text-[11px] text-[#666666] m-0">
              Submit your return or exchange request in <strong>My Orders</strong> within 7 days of delivery.
            </p>
          </div>
          <div className="p-3 border border-[#E5E5E5] rounded-lg bg-[#FAFAFA]">
            <span className="font-bold text-black flex items-center space-x-1.5 mb-1">
              <AlertOctagon className="w-3.5 h-3.5 text-red-500" />
              <span>Non-Returnable Exceptions</span>
            </span>
            <p className="text-[11px] text-[#666666] m-0">
              For hygiene reasons, socks, headwear, accessories, and items marked &quot;Final Sale&quot; are non-returnable unless defective or damaged.
            </p>
          </div>
        </div>
      </section>

      {/* 3. How Return / Exchange Works */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-black border-b border-[#F0F0F0] pb-1.5">
          3. How to Return or Exchange an Order
        </h2>
        <ol className="list-decimal pl-5 space-y-1.5 text-[#444444]">
          <li>
            <strong>Open My Orders:</strong> Visit{' '}
            <Link href="/orders" className="underline font-bold text-black">
              goatednation.com/orders
            </Link>{' '}
            and click <strong>Return / Exchange</strong> on your delivered order.
          </li>
          <li>
            <strong>Choose Refund or New Size:</strong> Select whether you want a refund or a replacement size (e.g. S, M, L, XL, XXL), and select your reason. For Cash on Delivery refunds, provide your UPI ID.
          </li>
          <li>
            <strong>Free Doorstep Reverse Pickup:</strong> A reverse pickup is scheduled automatically via Shiprocket (Delhivery / Blue Dart / Xpressbees) within 24–48 hours. Hand over the packed item with tags intact.
          </li>
          <li>
            <strong>Quality Check &amp; Resolution:</strong> Once picked up and inspected at our warehouse (within 24–48 hours of receipt), your refund is initiated immediately or your replacement size is dispatched with live tracking.
          </li>
        </ol>
      </section>

      {/* 4. Damaged, Defective, or Wrong Item */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-black border-b border-[#F0F0F0] pb-1.5">
          4. Damaged, Defective, or Wrong Item Received
        </h2>
        <p>
          If your order arrives damaged, defective, missing an item, or differs from what you ordered:
        </p>
        <p>
          Report the issue within <strong>48 hours of delivery</strong> via{' '}
          <Link href="/support?category=DEFECT_DAMAGE" className="underline font-bold text-black">
            Customer Support
          </Link>{' '}
          with clear photos of the product and outer packaging. We guarantee a <strong>100% replacement or full refund</strong> (including any shipping charges paid) at zero extra cost.
        </p>
      </section>

      {/* 5. Refunds, Coupons & Shipping Deductions */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-black border-b border-[#F0F0F0] pb-1.5">
          5. Refund Calculations, Coupons &amp; Shipping Fees
        </h2>
        <ul className="list-disc pl-5 space-y-1.5 text-[#444444]">
          <li>
            <strong>Coupon &amp; Discount Adjustments:</strong> Refunds are calculated on the actual net amount paid after applying promo codes or discounts. Coupon discounts cannot be encashed.
          </li>
          <li>
            <strong>Shipping Charges:</strong> Delivery charges (if paid) are refunded in full for pre-dispatch cancellations and damaged/wrong item returns.
          </li>
          <li>
            <strong>Failed Quality Check:</strong> If a returned item fails inspection (worn, washed, damaged by customer, or missing original tags), it will be shipped back to your address without a refund.
          </li>
        </ul>
      </section>

      {/* 6. Refund Timelines */}
      <section className="space-y-3 pt-4 border-t border-[#E5E5E5]">
        <h2 className="text-sm font-bold uppercase tracking-wider text-black border-b border-[#F0F0F0] pb-1.5">
          6. Refund Modes &amp; Bank Settlement Timelines
        </h2>
        <p>
          Refunds are processed within <strong>24–48 hours</strong> of quality inspection (or immediately for pre-dispatch cancellations):
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse border border-[#E5E5E5] text-[11px]">
            <thead>
              <tr className="bg-[#F5F5F5] text-black">
                <th className="p-2.5 border border-[#E5E5E5]">Payment Method</th>
                <th className="p-2.5 border border-[#E5E5E5]">Refund Method</th>
                <th className="p-2.5 border border-[#E5E5E5]">Credit Timeline</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="p-2.5 border border-[#E5E5E5] font-bold">UPI (GPay / PhonePe / Paytm)</td>
                <td className="p-2.5 border border-[#E5E5E5]">Original UPI Account (via Razorpay)</td>
                <td className="p-2.5 border border-[#E5E5E5]">24 to 48 Hours</td>
              </tr>
              <tr>
                <td className="p-2.5 border border-[#E5E5E5] font-bold">Debit Card &amp; NetBanking</td>
                <td className="p-2.5 border border-[#E5E5E5]">Original Bank Account</td>
                <td className="p-2.5 border border-[#E5E5E5]">3 to 5 Business Days</td>
              </tr>
              <tr>
                <td className="p-2.5 border border-[#E5E5E5] font-bold">Credit Card</td>
                <td className="p-2.5 border border-[#E5E5E5]">Original Card Statement</td>
                <td className="p-2.5 border border-[#E5E5E5]">5 to 7 Business Days</td>
              </tr>
              <tr>
                <td className="p-2.5 border border-[#E5E5E5] font-bold">Cash on Delivery (COD)</td>
                <td className="p-2.5 border border-[#E5E5E5]">Direct UPI / Bank Transfer (IMPS/NEFT)</td>
                <td className="p-2.5 border border-[#E5E5E5]">2 to 3 Business Days after Pickup QC</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-[#666666] pt-2">
          Need help with a return or refund?{' '}
          <Link href="/orders" className="underline font-bold text-black">
            Go to My Orders
          </Link>{' '}
          or{' '}
          <Link href="/support" className="underline font-bold text-black">
            Contact Customer Support
          </Link>
          . For escalations, see our{' '}
          <Link href="/policies/grievance-redressal" className="underline font-bold text-black">
            Grievance Redressal Policy
          </Link>
          .
        </p>
      </section>
    </article>
  );
}
