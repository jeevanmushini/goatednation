'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Tag, Plus, Trash2, CheckCircle2, AlertCircle, Power } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';

interface AdminCoupon {
  id: string;
  code: string;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount?: number | null;
  usageLimit?: number | null;
  usedCount: number;
  expiresAt?: string | null;
  isActive: boolean;
  description?: string;
}

export default function AdminCouponsPage() {
  const { token } = useAuthStore();
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Create form state
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<'PERCENT' | 'FLAT'>('PERCENT');
  const [discountValue, setDiscountValue] = useState('15');
  const [minOrderAmount, setMinOrderAmount] = useState('0');
  const [usageLimit, setUsageLimit] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchCoupons = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/coupons', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCoupons(data.coupons || []);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void fetchCoupons();
    });
    return () => cancelAnimationFrame(id);
  }, [fetchCoupons]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch('/api/admin/coupons', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          discountType,
          discountValue: Number(discountValue),
          minOrderAmount: Number(minOrderAmount || 0),
          usageLimit: usageLimit ? Number(usageLimit) : null,
          description: description.trim() || undefined,
          isActive: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({ type: 'success', msg: `Coupon ${data.coupon.code} created and live on storefront.` });
        setCode('');
        setDescription('');
        fetchCoupons();
      } else {
        setBanner({ type: 'error', msg: data.error || 'Failed to save coupon.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while creating coupon.' });
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (c: AdminCoupon) => {
    try {
      const res = await fetch('/api/admin/coupons', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ ...c, isActive: !c.isActive }),
      });
      if (res.ok) {
        fetchCoupons();
      } else {
        const data = await res.json().catch(() => ({}));
        setBanner({ type: 'error', msg: data.error || 'Failed to update coupon status.' });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while updating coupon.' });
    }
  };

  const handleDelete = async (c: AdminCoupon) => {
    if (typeof window !== 'undefined' && !window.confirm(`Delete coupon ${c.code}?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/admin/coupons?id=${encodeURIComponent(c.id)}`, {
        method: 'DELETE',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        setBanner({ type: 'success', msg: `Deleted coupon ${c.code}.` });
        fetchCoupons();
      } else {
        const data = await res.json().catch(() => ({}));
        setBanner({ type: 'error', msg: data.error || `Failed to delete coupon ${c.code}.` });
      }
    } catch {
      setBanner({ type: 'error', msg: 'Network error while deleting coupon.' });
    }
  };

  return (
    <div className="space-y-6 font-mono">
      <div>
        <h1 className="text-xl font-bold uppercase tracking-tight text-black">
          DISCOUNT COUPONS & PROMO CODES
        </h1>
        <p className="text-xs text-[#666666] mt-0.5">
          Create live promo codes validated server-side across Cart, Razorpay, and Shiprocket.
        </p>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center space-x-2 ${banner.type === 'success'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : 'bg-red-50 border-red-200 text-red-700'
            }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* Create Coupon Form */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-[#E5E5E5] rounded-xl p-5 space-y-4"
      >
        <h2 className="text-xs font-bold uppercase tracking-wider text-black flex items-center space-x-2">
          <Plus className="w-4 h-4 text-[#FF4D00]" />
          <span>Create / Update Promo Code</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[10px] uppercase text-[#666666] mb-1">Code</label>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="SYNDICATE20"
              className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#DCDCDC] rounded-lg text-xs uppercase font-bold outline-none focus:border-black"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[#666666] mb-1">Type</label>
            <select
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value as 'PERCENT' | 'FLAT')}
              className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#DCDCDC] rounded-lg text-xs outline-none focus:border-black"
            >
              <option value="PERCENT">Percentage (%)</option>
              <option value="FLAT">Flat INR (₹)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[#666666] mb-1">
              {discountType === 'PERCENT' ? 'Discount %' : 'Flat Amount (₹)'}
            </label>
            <input
              type="number"
              required
              min="1"
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value)}
              className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#DCDCDC] rounded-lg text-xs outline-none focus:border-black"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[#666666] mb-1">Min Order (₹)</label>
            <input
              type="number"
              min="0"
              value={minOrderAmount}
              onChange={(e) => setMinOrderAmount(e.target.value)}
              className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#DCDCDC] rounded-lg text-xs outline-none focus:border-black"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[#666666] mb-1">Usage Limit</label>
            <input
              type="number"
              min="1"
              value={usageLimit}
              onChange={(e) => setUsageLimit(e.target.value)}
              placeholder="Unlimited"
              className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#DCDCDC] rounded-lg text-xs outline-none focus:border-black"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1">
            <label className="block text-[10px] uppercase text-[#666666] mb-1">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g., 20% off capsule launch"
              className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#DCDCDC] rounded-lg text-xs outline-none focus:border-black"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-lg bg-black hover:bg-[#222222] text-white text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-40"
          >
            {saving ? 'SAVING...' : 'SAVE COUPON'}
          </button>
        </div>
      </form>

      {/* Coupons List */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-[#888888]">LOADING COUPONS...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAFAFA] border-b border-[#E5E5E5] text-[10px] uppercase tracking-wider text-[#666666]">
                  <th className="p-3.5">Code</th>
                  <th className="p-3.5">Discount</th>
                  <th className="p-3.5">Min Order</th>
                  <th className="p-3.5">Usage</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {coupons.map((c) => (
                  <tr key={c.id} className="hover:bg-[#FAFAFA]">
                    <td className="p-3.5">
                      <div className="inline-flex items-center space-x-1.5 font-bold text-black">
                        <Tag className="w-3.5 h-3.5 text-[#FF4D00]" />
                        <span>{c.code}</span>
                      </div>
                      {c.description && <div className="text-[10px] text-[#777777] mt-0.5">{c.description}</div>}
                    </td>
                    <td className="p-3.5 font-bold">
                      {c.discountType === 'FLAT' ? `₹${c.discountValue} OFF` : `${c.discountValue}% OFF`}
                    </td>
                    <td className="p-3.5">₹{c.minOrderAmount.toLocaleString('en-IN')}</td>
                    <td className="p-3.5">
                      {c.usedCount} / {c.usageLimit ?? '∞'}
                    </td>
                    <td className="p-3.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${c.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-neutral-200 text-neutral-600'
                          }`}
                      >
                        {c.isActive ? 'ACTIVE' : 'PAUSED'}
                      </span>
                    </td>
                    <td className="p-3.5 text-right space-x-2">
                      <button
                        onClick={() => toggleActive(c)}
                        className="inline-flex items-center space-x-1 px-2.5 py-1 rounded border border-[#DCDCDC] hover:border-black text-[10px] uppercase cursor-pointer"
                      >
                        <Power className="w-3 h-3" />
                        <span>{c.isActive ? 'Pause' : 'Activate'}</span>
                      </button>
                      <button
                        onClick={() => handleDelete(c)}
                        className="inline-flex items-center space-x-1 px-2.5 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50 text-[10px] uppercase cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
