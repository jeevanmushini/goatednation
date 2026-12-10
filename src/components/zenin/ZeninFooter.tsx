'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Instagram, Facebook, Check } from 'lucide-react';
import { useCmsStore } from '../../lib/cms/cmsStore';

export const ZeninFooter: React.FC = () => {
  const settings = useCmsStore((state) => state.settings);
  const [email, setEmail] = useState('');
  const [subscribed, setSubscribed] = useState(false);

  const [subError, setSubError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubError('');
    try {
      const res = await fetch('/api/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setSubError(data.error || 'Could not subscribe right now.');
        return;
      }
      setSubscribed(true);
      setEmail('');
      setTimeout(() => setSubscribed(false), 4000);
    } catch {
      setSubError('Network error. Please try again.');
    }
  };

  return (
    <footer className="mt-auto w-full bg-[#080808] text-white border-t border-[#181818]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 sm:py-4">
        {/* Tier 1: Brand & Compact Newsletter & Socials */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pb-2.5 border-b border-[#141414]">
          {/* Brand & Kanji */}
          <div className="flex items-center space-x-2.5">
            <span className="text-[11px] font-mono font-bold tracking-[0.2em] uppercase text-white">
              {settings?.brandName || 'GOATED NATION'}
            </span>
            <span className="text-[9px] font-mono text-[#DC2626] bg-[#DC2626]/10 border border-[#DC2626]/20 px-1.5 py-0.2 rounded uppercase">
              東京 // BLR
            </span>
          </div>

          {/* Compact Newsletter */}
          <div className="w-full sm:w-auto">
            {subscribed ? (
              <div className="flex items-center justify-center space-x-1.5 text-[10px] font-mono text-[#22C55E] bg-[#22C55E]/10 border border-[#22C55E]/20 px-2.5 py-1 rounded">
                <Check className="w-3 h-3 shrink-0" />
                <span>SUBSCRIBED • 10% VOUCHER DISPATCHED</span>
              </div>
            ) : (
              <>
                <form onSubmit={handleSubmit} className="flex items-center justify-center w-full">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-label="Email address for private drops newsletter"
                    placeholder="Enter email for private drops..."
                    className="bg-[#121212] border border-[#222222] focus:border-[#DC2626] focus:bg-black rounded-l px-2.5 py-1 text-[11px] text-white placeholder-[#555555] font-mono outline-none transition-colors w-full sm:w-56 h-7"
                  />
                  <button
                    type="submit"
                    className="bg-white hover:bg-[#E5E5E5] text-black px-2.5 h-7 rounded-r text-[10px] font-mono uppercase font-bold flex items-center space-x-1 transition-colors shrink-0"
                    title="Subscribe"
                  >
                    <span>JOIN</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </form>
                {subError && (
                  <p className="text-[10px] font-mono text-[#DC2626] mt-1 text-center sm:text-left">
                    {subError}
                  </p>
                )}
              </>
            )}
          </div>

          {/* Social Links */}
          <div className="flex items-center space-x-3">
            <a
              href="https://facebook.com"
              target="_blank"
              rel="noreferrer"
              className="text-[#777777] hover:text-white transition-colors p-1"
              aria-label="Facebook"
            >
              <Facebook className="w-3.5 h-3.5" />
            </a>
            <a
              href={settings?.instagramUrl || 'https://instagram.com/goatednation'}
              target="_blank"
              rel="noreferrer"
              className="text-[#777777] hover:text-white transition-colors p-1"
              aria-label="Instagram"
            >
              <Instagram className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Tier 2: Micro Copyright & Policy Links */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-2 text-[10px] font-mono text-[#666666] tracking-wider">
          <div>
            &copy; {new Date().getFullYear()} {settings?.brandName || 'GOATED NATION'}. ALL RIGHTS RESERVED.
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[10px]">
            <Link
              href="/policies/refund-and-exchange"
              className="text-[#888888] hover:text-white transition-colors"
            >
              Refund policy
            </Link>
            <span className="text-[#333333]">&bull;</span>
            <Link
              href="/policies/privacy-policy"
              className="text-[#888888] hover:text-white transition-colors"
            >
              Privacy policy
            </Link>
            <span className="text-[#333333]">&bull;</span>
            <Link
              href="/policies/terms-of-service"
              className="text-[#888888] hover:text-white transition-colors"
            >
              Terms of service
            </Link>
            <span className="text-[#333333]">&bull;</span>
            <Link
              href="/policies/shipping-and-delivery"
              className="text-[#888888] hover:text-white transition-colors"
            >
              Shipping policy
            </Link>
            <span className="text-[#333333]">&bull;</span>
            <Link
              href="/policies/grievance-redressal"
              className="text-[#888888] hover:text-white transition-colors"
            >
              Grievance & Legal
            </Link>
            <span className="text-[#333333]">&bull;</span>
            <Link
              href="/support"
              className="text-white font-bold hover:text-[#DC2626] transition-colors"
            >
              Support Desk
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
};
