'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, Clock, MapPin, Package, Search } from 'lucide-react';
import { ZeninAnnouncementBar } from '@/components/zenin/ZeninAnnouncementBar';
import { ZeninHeader } from '@/components/zenin/ZeninHeader';
import { ZeninFooter } from '@/components/zenin/ZeninFooter';
import { CartDrawer } from '@/components/layout/CartDrawer';
import { TrackingResponse } from '@/types/shipping';

function TrackContent() {
  const searchParams = useSearchParams();
  const initialQuery =
    searchParams.get('awb') || searchParams.get('id') || searchParams.get('orderId') || '';

  const [input, setInput] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<TrackingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runTrack = async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/shipping/track?id=${encodeURIComponent(clean)}`);
      const json = (await res.json()) as TrackingResponse;
      if (json.success) {
        setData(json);
      } else {
        setData(null);
        setError(json.error || 'No tracking details found for this Order ID or AWB.');
      }
    } catch {
      setData(null);
      setError('Unable to reach Shiprocket tracking service.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialQuery) return;
    const id = requestAnimationFrame(() => {
      void runTrack(initialQuery);
    });
    return () => cancelAnimationFrame(id);
  }, [initialQuery]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runTrack(input);
  };

  return (
    <main className="flex-1 max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12 w-full">
      <div className="text-center mb-8">
        <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#DC2626] font-bold mb-2">
          LIVE LOGISTICS TRACKER
        </p>
        <h1 className="text-2xl sm:text-4xl font-mono font-bold uppercase tracking-tight text-black">
          Track Your Order
        </h1>
        <p className="text-xs sm:text-sm font-mono text-[#666666] mt-2">
          Enter your Shiprocket AWB code or Order ID (e.g. AS-123456) to view live transit status.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2 mb-6">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#888888] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Enter AWB Code or Order ID..."
            className="w-full pl-10 pr-4 py-3 border border-[#D5D5D5] rounded-lg text-xs font-mono text-black placeholder-[#999999] outline-none focus:border-black"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="px-6 py-3 bg-black hover:bg-[#222222] text-white text-xs font-mono font-bold uppercase tracking-wider rounded-lg disabled:opacity-40 cursor-pointer"
        >
          {loading ? 'Tracking...' : 'Track'}
        </button>
      </form>

      {error && (
        <div className="p-4 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-xs font-mono text-[#DC2626] flex items-start gap-2 mb-6">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <div className="p-6 rounded-xl bg-white border border-[#EAEAEA] shadow-sm space-y-6 font-mono">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#EAEAEA]">
            <div>
              <span className="text-[10px] uppercase text-[#777777] font-semibold block">
                CURRENT STATUS
              </span>
              <div className="flex items-center gap-2 mt-1">
                <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                <h2 className="text-xl font-bold uppercase text-black">
                  {data.currentStatus.replace(/_/g, ' ')}
                </h2>
              </div>
            </div>
            <div className="sm:text-right text-xs">
              <span className="text-[10px] text-[#777777] block font-semibold">COURIER</span>
              <span className="font-bold text-black">{data.courierName || 'Shiprocket Partner'}</span>
              <div className="text-[#666666] text-[11px] mt-0.5">AWB: {data.awbCode}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 rounded-lg bg-[#FAFAFA] border border-[#EEEEEE] text-xs">
            <div>
              <span className="text-[10px] text-[#888888] block font-semibold">ORIGIN</span>
              <span className="font-semibold text-black">{data.origin}</span>
            </div>
            <div>
              <span className="text-[10px] text-[#888888] block font-semibold">DESTINATION</span>
              <span className="font-semibold text-black">{data.destination}</span>
            </div>
            <div>
              <span className="text-[10px] text-[#888888] block font-semibold">EST. DELIVERY</span>
              <span className="font-semibold text-[#DC2626]">{data.estimatedDelivery}</span>
            </div>
          </div>

          {data.scans && data.scans.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-black">
                Shipment Timeline
              </h3>
              {data.scans.map((scan, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-lg bg-[#FAFAFA] border border-[#EEEEEE] flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px]"
                >
                  <div className="flex items-center gap-2">
                    <MapPin className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                    <span className="font-semibold text-black">{scan.activity}</span>
                    <span className="text-[#777777]">&bull; {scan.location}</span>
                  </div>
                  <div className="flex items-center gap-1 text-[#888888] shrink-0">
                    <Clock className="w-3 h-3" />
                    <span>{scan.date}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-8 text-center text-xs font-mono text-[#666666]">
        Want to manage cancellations or returns?{' '}
        <Link href="/orders" className="text-black font-bold underline inline-flex items-center gap-1">
          <Package className="w-3.5 h-3.5" />
          Go to My Orders
        </Link>
      </div>
    </main>
  );
}

export default function TrackPage() {
  return (
    <div className="flex flex-col min-h-screen bg-[#FFFFFF] text-black antialiased">
      <ZeninAnnouncementBar />
      <ZeninHeader />
      <Suspense fallback={<div className="flex-1 py-16 text-center font-mono text-xs">Loading tracker...</div>}>
        <TrackContent />
      </Suspense>
      <ZeninFooter />
      <CartDrawer />
    </div>
  );
}
