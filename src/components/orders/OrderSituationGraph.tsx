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
  x: number;
  y: number;
}> = [
  { key: 'ORDER_PLACED', label: 'Order Confirmed', shortLabel: 'CONFIRMED', percent: 15, x: 70, y: 120 },
  { key: 'MANIFESTED', label: 'Packed & Manifested', shortLabel: 'PACKED', percent: 38, x: 235, y: 98 },
  { key: 'IN_TRANSIT', label: 'In Transit', shortLabel: 'IN TRANSIT', percent: 65, x: 400, y: 74 },
  { key: 'OUT_FOR_DELIVERY', label: 'Out for Delivery', shortLabel: 'OUT FOR DEL.', percent: 85, x: 565, y: 50 },
  { key: 'DELIVERED', label: 'Delivered', shortLabel: 'DELIVERED', percent: 100, x: 730, y: 28 },
];

function resolveStageIndex(tracking: TrackingResponse | null, orderStatus: string): number {
  const status = (tracking?.currentStatus || orderStatus || 'ORDER_PLACED').toUpperCase();
  if (status.includes('DELIVERED')) return 4;
  if (status.includes('OUT')) return 3;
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
  const upperOrderStatus = (orderStatus || '').toUpperCase();
  const isCancelledOrRto = upperOrderStatus.includes('CANCEL') || upperOrderStatus.includes('RTO');
  const activeIdx = resolveStageIndex(tracking, orderStatus);
  const activeStage = STAGES[activeIdx];
  const progressPercent = isCancelledOrRto ? 0 : activeStage.percent;

  // Build completed polyline points up to the active milestone
  const activePathPoints = STAGES.slice(0, activeIdx + 1)
    .map((s) => `${s.x},${s.y}`)
    .join(' ');
  const fullPathPoints = STAGES.map((s) => `${s.x},${s.y}`).join(' ');
  const activeAreaPoints = `${STAGES[0].x},145 ${activePathPoints} ${activeStage.x},145`;

  return (
    <div className="mt-6 border-t-2 border-black pt-6 bg-[#FAFAFA] p-5 sm:p-6 space-y-6 font-mono">
      {/* Graph Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="inline-flex items-center space-x-1.5 text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 bg-black text-white">
              <Truck className="w-3 h-3 text-[#FF4D00]" />
              <span>ORDER SITUATION GRAPH</span>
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

      {/* Visual Trajectory Graph */}
      <div className="bg-white border border-[#E5E5E5] p-4 sm:p-5 overflow-x-auto">
        <div className="min-w-[560px]">
          <svg
            viewBox="0 0 800 175"
            className="w-full h-44 overflow-visible"
            role="img"
            aria-label={`Order ${orderId} delivery progress graph`}
          >
            <defs>
              <linearGradient id={`grad-${orderId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FF4D00" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#FF4D00" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal reference grid lines */}
            {[28, 60, 95, 130].map((gy) => (
              <line
                key={gy}
                x1="40"
                y1={gy}
                x2="760"
                y2={gy}
                stroke="#F0F0F0"
                strokeWidth="1"
              />
            ))}

            {/* Baseline dashed full route */}
            <polyline
              fill="none"
              stroke="#E2E2E2"
              strokeWidth="3"
              strokeDasharray="6 6"
              points={fullPathPoints}
            />

            {/* Filled progression area under curve */}
            {!isCancelledOrRto && (
              <polygon
                fill={`url(#grad-${orderId})`}
                points={activeAreaPoints}
              />
            )}

            {/* Completed solid line */}
            {!isCancelledOrRto && (
              <polyline
                fill="none"
                stroke="#111111"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={activePathPoints}
              />
            )}

            {/* Milestone Nodes */}
            {STAGES.map((stage, idx) => {
              const isCompleted = !isCancelledOrRto && idx < activeIdx;
              const isCurrent = !isCancelledOrRto && idx === activeIdx;

              return (
                <g key={stage.key}>
                  {/* Vertical drop guide */}
                  <line
                    x1={stage.x}
                    y1={stage.y}
                    x2={stage.x}
                    y2="145"
                    stroke={isCurrent ? '#FF4D00' : '#EEEEEE'}
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />

                  {/* Pulse ring for current node */}
                  {isCurrent && (
                    <circle
                      cx={stage.x}
                      cy={stage.y}
                      r="14"
                      fill="#FF4D00"
                      opacity="0.18"
                    />
                  )}

                  {/* Node circle */}
                  <circle
                    cx={stage.x}
                    cy={stage.y}
                    r={isCurrent ? 9 : 7}
                    fill={
                      isCompleted
                        ? '#16A34A'
                        : isCurrent
                        ? '#FF4D00'
                        : '#FFFFFF'
                    }
                    stroke={
                      isCompleted
                        ? '#16A34A'
                        : isCurrent
                        ? '#000000'
                        : '#CCCCCC'
                    }
                    strokeWidth="2.5"
                  />

                  {/* Node step number */}
                  <text
                    x={stage.x}
                    y={stage.y + 3.5}
                    textAnchor="middle"
                    fontSize="9"
                    fontWeight="bold"
                    fill={isCompleted || isCurrent ? '#FFFFFF' : '#888888'}
                  >
                    {idx + 1}
                  </text>

                  {/* Percentage pill above current node */}
                  {isCurrent && (
                    <text
                      x={stage.x}
                      y={stage.y - 17}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="bold"
                      fill="#FF4D00"
                    >
                      {stage.percent}%
                    </text>
                  )}

                  {/* Stage label below */}
                  <text
                    x={stage.x}
                    y="163"
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight={isCurrent || isCompleted ? 'bold' : 'normal'}
                    fill={isCurrent ? '#FF4D00' : isCompleted ? '#000000' : '#888888'}
                  >
                    {stage.shortLabel}
                  </text>
                </g>
              );
            })}
          </svg>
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
          <span className="font-bold text-[#FF4D00] mt-0.5 block">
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
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5 sm:mt-0" />
                  ) : (
                    <MapPin className="w-3.5 h-3.5 text-[#FF4D00] shrink-0 mt-0.5 sm:mt-0" />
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
