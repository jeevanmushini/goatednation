import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ShieldCheck,
  FileText,
  RotateCcw,
  Truck,
  Scale,
  Building2,
  ArrowRight,
} from 'lucide-react';

export const metadata: Metadata = {
  title: 'Statutory Policies & Legal Registry | GOATED NATION',
  description:
    'Official legal policies, DPDP Act 2023 privacy notice, terms of service, 7-day sizing exchange, shipping SLAs, and grievance redressal.',
};

const POLICY_CARDS = [
  {
    href: '/policies/privacy-policy',
    title: 'Privacy Policy & Data Protection',
    statute: 'DPDP Act 2023 • IT Rules 2011',
    summary: 'Data minimization, Razorpay CoFT tokenization, Shiprocket sub-processing, and Data Principal rights.',
    icon: ShieldCheck,
  },
  {
    href: '/policies/terms-of-service',
    title: 'Terms of Service & Conditions of Sale',
    statute: 'Indian Contract Act 1872 • E-Comm Rules 2020',
    summary: 'Electronic contract formation, all-inclusive GST pricing without drip pricing, and drop allocation.',
    icon: FileText,
  },
  {
    href: '/policies/refund-and-exchange',
    title: 'Return, Cancellation & Refund Policy',
    statute: 'Consumer Protection Rules 2020 (Rule 4(11))',
    summary: '7-day easy returns & size exchanges, pre-delivery cancellations, free doorstep pickup, and Prepaid/COD refund timelines.',
    icon: RotateCcw,
  },
  {
    href: '/policies/shipping-and-delivery',
    title: 'Shipping, Dispatch & Logistics Policy',
    statute: '27,000+ PIN Codes • NDR Protocol',
    summary: 'Same-day cutoff, pan-India regional transit SLAs, live AWB tracking, and 3-attempt NDR rules.',
    icon: Truck,
  },
  {
    href: '/policies/grievance-redressal',
    title: 'Corporate Disclosures & Grievance Redressal',
    statute: 'IT Rules 2021 • E-Comm Rules 2020 (Rule 4 & 5)',
    summary: 'CIN, GSTIN, Bengaluru office particulars, and Grievance Officer 48h/30-day statutory SLAs.',
    icon: Building2,
  },
  {
    href: '/policies/legal-metrology',
    title: 'Legal Metrology Declarations',
    statute: 'Packaged Commodities Rules 2011 (Rule 6(10))',
    summary: 'Ready-made garment declarations, Net Quantity (1 N), Made in India origin, and sizing charts.',
    icon: Scale,
  },
];

export default function PoliciesIndexPage() {
  return (
    <div className="space-y-6 font-mono">
      <div className="border-b border-[#E5E5E5] pb-5">
        <span className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#DC2626]">
          STATUTORY REGISTRY // 法定規約
        </span>
        <h1 className="text-xl sm:text-2xl font-bold uppercase tracking-tight text-black mt-1">
          Legal Policies & Compliance Archive
        </h1>
        <p className="text-xs text-[#666666] mt-1">
          Official disclosures of GOATED NATION PRIVATE LIMITED under Indian E-Commerce and Data Protection statutes.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {POLICY_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.href}
              href={card.href}
              className="group p-5 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] hover:bg-white hover:border-black transition-all flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Icon className="w-5 h-5 text-black group-hover:text-[#DC2626] transition-colors" />
                  <span className="text-[9px] uppercase tracking-wider px-2 py-0.5 rounded bg-white border border-[#E5E5E5] text-[#666666]">
                    {card.statute}
                  </span>
                </div>
                <h2 className="text-sm font-bold uppercase text-black group-hover:text-[#DC2626] transition-colors">
                  {card.title}
                </h2>
                <p className="text-[11px] text-[#666666] leading-relaxed">{card.summary}</p>
              </div>
              <div className="flex items-center space-x-1.5 text-[11px] font-bold uppercase text-black">
                <span>Read Policy</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
