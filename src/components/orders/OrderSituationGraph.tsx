'use client';

import React from 'react';
import {
  CheckCircle2,
  Clock,
  MapPin,
  RefreshCw,
  Truck,
  AlertCircle,
  PackageCheck,
} from 'lucide-react';
import { TrackingResponse } from '../../types/shipping';

interface OrderSituationGraphProps {
  orderId: string;
  orderStatus: string;
  tracking: TrackingResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

const STAGES: Array<{
  key: TrackingResponse['currentStatus'];
  label: string;
  shortLabel: string;
  percent: number;
}> = [
  { key: 'ORDER_PLACED', label: 'Order Confirmed', shortLabel: 'CONFIRMED', percent: 20 },
  { key: 'MANIFESTED', label: 'Packed & Manifested', shortLabel: 'PACKED', percent: 40 },
  { key: 'IN_TRANSIT', label: 'In Transit', shortLabel: 'IN TRANSIT', percent: 65 },
  { key: 'OUT_FOR_DELIVERY', label: 'Out for Delivery', shortLabel: 'OUT FOR DEL.', percent: 85 },
  { key: 'DELIVERED', label: 'Delivered', shortLabel: 'DELIVERED', percent: 100 },
];

function resolveStageIndex(tracking: TrackingResponse | null, orderStatus: string): number {
  const status = (tracking?.currentStatus || orderStatus || 'ORDER_PLACED').toUpperCase();
  if (status.includes('DELIVERED') && !status.includes('UNDELIVERED')) return 4;
  if (status.includes('OUT') || status.includes('NDR') || status.includes('UNDELIVERED')) return 3;
  if (status.includes('TRANSIT') || status.includes('SHIPPED')) return 2;
  if (status.includes('MANIFEST') || status.includes('PACK')) return 1;
  return 0;
}

export const OrderSituationGraph: React.FC<OrderSituationGraphProps> = ({
  orderId,
  orderStatus,
  tracking,
  loading,
  error,
  onRefresh,
}) => {
  const upperOrderStatus = (tracking?.currentStatus || orderStatus || '').toUpperCase();
  const isCancelledOrRto = upperOrderStatus.includes('CANCEL') || upperOrderStatus.includes('RTO');
  const isNdr = upperOrderStatus.includes('NDR') || upperOrderStatus.includes('UNDELIVERED');
  const isReturn = upperOrderStatus.includes('RETURN');
  const activeIdx = resolveStageIndex(tracking, orderStatus);
  const activeStage = STAGES[activeIdx];
  const progressPercent = isCancelledOrRto ? 0 : activeStage.percent;
  const lineFillPercent = isCancelledOrRto ? 0 : (activeIdx / (STAGES.length - 1)) * 100;

  return (
    <div className="mt-6 border-t-2 border-black pt-6 bg-[#FAFAFA] p-5 sm:p-6 space-y-6 font-mono">
      {/* Tracking Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="inline-flex items-center space-x-1.5 text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 bg-black text-white">
              <Truck className="w-3 h-3 text-[#DC2626]" />
              <span>LIVE ORDER TRACKING</span>
            </span>
            {tracking?.isLive ? (
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 bg-[#DCFCE7] text-[#16A34A] border border-[#86EFAC]">
                ● LIVE SHIPROCKET
              </span>
            ) : (
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 bg-[#F3F4F6] text-[#4B5563] border border-[#D1D5DB]">
                ● ORDER LEDGER
              </span>
            )}
          </div>
          <h4 className="text-sm sm:text-base font-bold text-black uppercase mt-2">
            {isCancelledOrRto
              ? `SHIPMENT ${upperOrderStatus}`
              : isReturn
              ? 'RETURN / EXCHANGE IN PROGRESS'
              : isNdr
              ? 'DELIVERY ATTEMPT FAILED (NDR — ACTION NEEDED)'
              : `${activeStage.label} (${progressPercent}% Complete)`}
          </h4>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-white border border-[#D5D5D5] hover:border-black text-[11px] font-bold uppercase text-black transition-colors disabled:opacity-50 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Refreshing...' : 'Refresh Live Status'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 bg-[#FEF2F2] border border-[#FCA5A5] text-[11px] text-[#B91C1C] flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Horizontal Straight Orange Progress Line */}
      <div className="bg-white border border-[#E5E5E5] p-5 sm:p-6 overflow-x-auto">
        <div className="min-w-[520px]">
          {/* Percentage Bar Label */}
          <div className="flex items-center justify-between text-[10px] font-bold uppercase mb-4">
            <span className="text-[#666666]">SHIPMENT PROGRESS</span>
            <span className="text-[#DC2626]">{isCancelledOrRto ? upperOrderStatus : `${progressPercent}%`}</span>
          </div>

          {/* Straight Horizontal Line + Step Nodes */}
          <div className="relative pt-2 pb-2">
            {/* Background straight grey track connecting step 1 center to step 5 center */}
            <div className="relative mx-10">
              <div className="h-1.5 w-full bg-[#E5E5E5] rounded-full" />
              {/* Orange straight horizontal progress fill */}
              {!isCancelledOrRto && (
                <div
                  className="h-1.5 bg-[#DC2626] rounded-full absolute top-0 left-0 transition-all duration-500"
                  style={{ width: `${lineFillPercent}%` }}
                />
              )}

              {/* Step Circles directly on the horizontal line */}
              <div className="relative -mt-[17px] flex items-start justify-between">
                {STAGES.map((stage, idx) => {
                  const isCompleted = !isCancelledOrRto && idx < activeIdx;
                  const isCurrent = !isCancelledOrRto && idx === activeIdx;
                  const isActiveOrDone = isCompleted || isCurrent;

                  return (
                    <div key={stage.key} className="flex flex-col items-center w-20 -mx-10 text-center">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold border-2 transition-all ${
                          isCompleted
                            ? 'bg-[#DC2626] border-[#DC2626] text-white'
                            : isCurrent
                            ? 'bg-[#DC2626] border-[#DC2626] text-white ring-4 ring-[#DC2626]/25'
                            : 'bg-white border-[#D5D5D5] text-[#999999]'
                        }`}
                      >
                        {isCompleted ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                      </div>
                      <span
                        className={`mt-2.5 text-[10px] font-bold uppercase tracking-wider leading-tight ${
                          isCurrent
                            ? 'text-[#DC2626]'
                            : isActiveOrDone
                            ? 'text-black'
                            : 'text-[#888888]'
                        }`}
                      >
                        {stage.shortLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Shipment Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white border border-[#E5E5E5] p-4 text-[11px]">
        <div>
          <span className="text-[9px] uppercase text-[#888888] block font-bold">COURIER PARTNER</span>
          <span className="font-bold text-black mt-0.5 block">
            {tracking?.courierName || 'Shiprocket Express'}
          </span>
        </div>
        <div>
          <span className="text-[9px] uppercase text-[#888888] block font-bold">AWB WAYBILL</span>
          <span className="font-bold text-black mt-0.5 block">
            {tracking?.awbCode || 'Pending Assignment'}
          </span>
        </div>
        <div>
          <span className="text-[9px] uppercase text-[#888888] block font-bold">DESTINATION</span>
          <span className="font-bold text-black mt-0.5 block truncate">
            {tracking?.destination || 'Customer Address'}
          </span>
        </div>
        <div>
          <span className="text-[9px] uppercase text-[#888888] block font-bold">EST. DELIVERY</span>
          <span className="font-bold text-[#DC2626] mt-0.5 block">
            {tracking?.estimatedDelivery || '3 - 5 Business Days'}
          </span>
        </div>
      </div>

      {/* Live Courier Activity Logs */}
      <div>
        <div className="flex items-center space-x-1.5 mb-3">
          <PackageCheck className="w-3.5 h-3.5 text-black" />
          <h5 className="text-[11px] font-bold uppercase tracking-wider text-black">
            SHIPROCKET CHECKPOINT TIMELINE
          </h5>
        </div>

        {loading && !tracking ? (
          <div className="p-4 bg-white border border-[#E5E5E5] text-xs text-[#777777]">
            Fetching live Shiprocket scan events...
          </div>
        ) : tracking?.scans && tracking.scans.length > 0 ? (
          <div className="space-y-2">
            {tracking.scans.map((scan, idx) => (
              <div
                key={idx}
                className="p-3 bg-white border border-[#EAEAEA] flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px]"
              >
                <div className="flex items-start sm:items-center space-x-2">
                  {idx === 0 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#DC2626] shrink-0 mt-0.5 sm:mt-0" />
                  ) : (
                    <MapPin className="w-3.5 h-3.5 text-[#777777] shrink-0 mt-0.5 sm:mt-0" />
                  )}
                  <div>
                    <span className="font-bold text-black">{scan.activity}</span>
                    {scan.location && (
                      <span className="text-[#777777] ml-1.5">&bull; {scan.location}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center space-x-1 text-[#888888] shrink-0 pl-5 sm:pl-0">
                  <Clock className="w-3 h-3" />
                  <span>{scan.date}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-3 bg-white border border-[#EAEAEA] text-[11px] text-[#666666]">
            Shipment booked for Order #{orderId}. Detailed transit scans will appear here as soon as the courier scans the parcel at the pickup hub.
          </div>
        )}
      </div>
    </div>
  );
};
