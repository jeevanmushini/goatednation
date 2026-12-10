'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  User,
  LifeBuoy,
  ChevronRight,
  Lock,
  Eye,
  EyeOff,
  Bell,
  ShoppingBag,
} from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { ZeninAnnouncementBar } from '../../components/zenin/ZeninAnnouncementBar';
import { ZeninHeader } from '../../components/zenin/ZeninHeader';
import { ZeninFooter } from '../../components/zenin/ZeninFooter';

interface UserTicket {
  id: string;
  ticketNumber: string;
  category: string;
  status: string;
  priority: string;
  subject: string;
  orderId?: string;
  createdAt: string;
  updatedAt: string;
}

function SettingsContent() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading, checkAuth } = useAuthStore();

  const [activeTab, setActiveTab] = useState<'profile' | 'security' | 'preferences' | 'tickets'>('profile');
  const [tickets, setTickets] = useState<UserTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(true);

  // Security password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  // Drop preferences
  const [prefDropAlerts, setPrefDropAlerts] = useState(true);
  const [prefLogisticsSms, setPrefLogisticsSms] = useState(true);
  const [prefEditorialDigest, setPrefEditorialDigest] = useState(false);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.push('/login?redirect=/settings');
    }
  }, [isLoading, isAuthenticated, router]);

  // Load User Tickets & Preferences
  useEffect(() => {
    if (!user?.email) return;
    let active = true;
    const id = requestAnimationFrame(() => {
      if (!active) return;

      setLoadingTickets(true);
      fetch('/api/tickets')
        .then((res) => res.json())
        .then((data) => {
          if (active && data.success && Array.isArray(data.tickets)) {
            setTickets(data.tickets);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingTickets(false);
        });

      fetch('/api/user/preferences')
        .then((res) => res.json())
        .then((data) => {
          if (active && data.success && data.prefs) {
            setPrefDropAlerts(Boolean(data.prefs.newDrops));
            setPrefLogisticsSms(Boolean(data.prefs.orderUpdates));
            setPrefEditorialDigest(Boolean(data.prefs.promotions));
          }
        })
        .catch(() => {});
    });
    return () => {
      active = false;
      cancelAnimationFrame(id);
    };
  }, [user]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);

    if (newPassword.length < 8 || !/[0-9]/.test(newPassword) || !/[a-zA-Z]/.test(newPassword)) {
      setPasswordMsg({
        type: 'error',
        text: 'New password must be at least 8 characters and include both letters and numbers.',
      });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'error', text: 'Passwords do not match.' });
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json();
      setSavingPassword(false);

      if (data.success) {
        setPasswordMsg({ type: 'success', text: 'Security credentials updated successfully.' });
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        setPasswordMsg({ type: 'error', text: data.error || 'Failed to update credentials.' });
      }
    } catch {
      setSavingPassword(false);
      setPasswordMsg({ type: 'error', text: 'Network communication failed.' });
    }
  };

  if (isLoading || (!isAuthenticated && typeof window !== 'undefined')) {
    return (
      <div className="min-h-screen bg-[#FBFBFB] flex items-center justify-center font-mono">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-black border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs uppercase tracking-widest text-[#666666]">
            LOADING PROFILE SETTINGS...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen bg-[#FBFBFB] text-black antialiased selection:bg-[#DC2626] selection:text-white">
      <ZeninAnnouncementBar />
      <ZeninHeader />

      <main className="flex-1 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 w-full">
        {/* Breadcrumb & Title */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between pb-6 mb-8 border-b border-[#EAEAEA] gap-4">
          <div>
            <div className="flex items-center space-x-2 text-[11px] font-mono text-[#888888] uppercase tracking-widest mb-1.5">
              <Link href="/" className="hover:text-black">
                HOME
              </Link>
              <span>/</span>
              <span className="text-black font-semibold">PROFILE SETTINGS</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-mono font-bold text-black uppercase tracking-tight flex items-center gap-3">
              <span>PROFILE SETTINGS</span>
              <span className="text-xs bg-black text-white px-2.5 py-1 tracking-widest">
                {'// '} {user?.role || 'CUSTOMER'}
              </span>
            </h1>
            <p className="text-xs font-mono text-[#666666] mt-1">
              Manage your account profile, password security, drop alerts, and support threads.
            </p>
          </div>

          <div className="flex items-center space-x-3">
            <Link
              href="/orders"
              className="px-4 py-2.5 bg-white border border-[#D5D5D5] hover:border-black text-black text-xs font-mono font-bold uppercase tracking-wider flex items-center space-x-2 transition-colors"
            >
              <ShoppingBag className="w-4 h-4 text-[#DC2626]" />
              <span>My Orders</span>
            </Link>
            <Link
              href="/support"
              className="px-4 py-2.5 bg-black text-white text-xs font-mono font-bold uppercase tracking-wider hover:bg-[#222222] flex items-center space-x-2"
            >
              <LifeBuoy className="w-4 h-4 text-[#DC2626]" />
              <span>Support Desk</span>
            </Link>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 mb-8 font-mono text-xs">
          <button
            onClick={() => setActiveTab('profile')}
            className={`px-4 py-2 uppercase font-bold tracking-wider transition-colors flex items-center space-x-2 ${
              activeTab === 'profile'
                ? 'bg-black text-white'
                : 'bg-white text-[#555555] border border-[#EAEAEA] hover:border-black'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Profile &amp; Clearance</span>
          </button>

          <button
            onClick={() => setActiveTab('security')}
            className={`px-4 py-2 uppercase font-bold tracking-wider transition-colors flex items-center space-x-2 ${
              activeTab === 'security'
                ? 'bg-black text-white'
                : 'bg-white text-[#555555] border border-[#EAEAEA] hover:border-black'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Security</span>
          </button>

          <button
            onClick={() => setActiveTab('preferences')}
            className={`px-4 py-2 uppercase font-bold tracking-wider transition-colors flex items-center space-x-2 ${
              activeTab === 'preferences'
                ? 'bg-black text-white'
                : 'bg-white text-[#555555] border border-[#EAEAEA] hover:border-black'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Drop Alerts</span>
          </button>

          <button
            onClick={() => setActiveTab('tickets')}
            className={`px-4 py-2 uppercase font-bold tracking-wider transition-colors flex items-center space-x-2 ${
              activeTab === 'tickets'
                ? 'bg-black text-white'
                : 'bg-white text-[#555555] border border-[#EAEAEA] hover:border-black'
            }`}
          >
            <LifeBuoy className="w-3.5 h-3.5" />
            <span>Support Tickets ({tickets.length})</span>
          </button>
        </div>

        {/* TAB 1: MEMBER PROFILE & CLEARANCE */}
        {activeTab === 'profile' && (
          <div className="bg-white border border-[#EAEAEA] p-6 sm:p-8 max-w-2xl font-mono text-xs">
            <h2 className="text-sm font-bold uppercase tracking-wider text-black mb-6 border-b border-[#EEEEEE] pb-3">
              MEMBER DOSSIER &amp; CLEARANCE
            </h2>

            <div className="space-y-4">
              <div>
                <label className="text-[10px] uppercase text-[#888888] tracking-wider block mb-1">
                  FULL NAME
                </label>
                <div className="p-3 bg-[#F8F8F8] border border-[#E5E5E5] font-bold text-black">
                  {user?.name || 'MEMBER'}
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase text-[#888888] tracking-wider block mb-1">
                  REGISTERED EMAIL
                </label>
                <div className="p-3 bg-[#F8F8F8] border border-[#E5E5E5] font-bold text-black">
                  {user?.email}
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase text-[#888888] tracking-wider block mb-1">
                  SECURITY CLEARANCE LEVEL
                </label>
                <div className="p-3 bg-[#F8F8F8] border border-[#E5E5E5] flex items-center justify-between font-bold">
                  <span>{user?.role === 'ADMIN' ? 'SYNDICATE ADMINISTRATOR (LVL 5)' : 'SYNDICATE COLLECTOR (STANDARD)'}</span>
                  <span className="text-[10px] uppercase px-2 py-0.5 bg-black text-white">
                    {user?.role}
                  </span>
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase text-[#888888] tracking-wider block mb-1">
                  AUTHENTICATION PROVIDER
                </label>
                <div className="p-3 bg-[#F8F8F8] border border-[#E5E5E5] text-black">
                  {user?.provider === 'google' ? 'Google OAuth 2.0 Identity Gateway' : 'Encrypted Credentials Protocol'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: SECURITY & CREDENTIALS */}
        {activeTab === 'security' && (
          <div className="bg-white border border-[#EAEAEA] p-6 sm:p-8 max-w-xl font-mono text-xs">
            <h2 className="text-sm font-bold uppercase tracking-wider text-black mb-6 border-b border-[#EEEEEE] pb-3">
              SECURITY CREDENTIALS MANAGEMENT
            </h2>

            {passwordMsg && (
              <div
                className={`p-3 mb-6 border text-xs font-mono ${
                  passwordMsg.type === 'success'
                    ? 'bg-green-50 border-green-200 text-green-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {passwordMsg.text}
              </div>
            )}

            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div>
                <label className="text-[10px] uppercase text-[#888888] tracking-wider block mb-1">
                  CURRENT PASSWORD (IF SET)
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                  placeholder="••••••••••••"
                />
              </div>

              <div>
                <label className="text-[10px] uppercase text-[#888888] tracking-wider block mb-1">
                  NEW PASSWORD (MIN 8 CHARS, LETTERS &amp; NUMBERS)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black pr-10"
                    placeholder="••••••••••••"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#888888]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase text-[#888888] tracking-wider block mb-1">
                  CONFIRM NEW PASSWORD
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-[#D5D5D5] text-xs font-mono outline-none focus:border-black"
                  placeholder="••••••••••••"
                />
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="w-full py-3 bg-black text-white text-xs font-mono font-bold uppercase tracking-widest hover:bg-[#222222] disabled:opacity-50 mt-4"
              >
                {savingPassword ? 'UPDATING CREDENTIALS...' : 'UPDATE PASSWORD →'}
              </button>
            </form>
          </div>
        )}

        {/* TAB 3: DROP PREFERENCES */}
        {activeTab === 'preferences' && (
          <div className="bg-white border border-[#EAEAEA] p-6 sm:p-8 max-w-xl font-mono text-xs">
            <h2 className="text-sm font-bold uppercase tracking-wider text-black mb-6 border-b border-[#EEEEEE] pb-3">
              SYNDICATE BROADCAST PREFERENCES
            </h2>

            <div className="space-y-5">
              <label className="flex items-center justify-between cursor-pointer p-3 border border-[#EEEEEE] hover:border-black transition-colors">
                <div>
                  <span className="font-bold text-black uppercase block">Anime Capsule Drop Announcements</span>
                  <span className="text-[11px] text-[#777777]">Early access notifications for limited streetwear capsules.</span>
                </div>
                <input
                  type="checkbox"
                  checked={prefDropAlerts}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setPrefDropAlerts(next);
                    fetch('/api/user/preferences', {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ newDrops: next, orderUpdates: prefLogisticsSms, promotions: prefEditorialDigest }),
                    }).catch(() => {});
                  }}
                  className="w-4 h-4 accent-black"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer p-3 border border-[#EEEEEE] hover:border-black transition-colors">
                <div>
                  <span className="font-bold text-black uppercase block">Shiprocket Courier Milestone Updates</span>
                  <span className="text-[11px] text-[#777777]">Real-time tracking notifications via email on out-for-delivery events.</span>
                </div>
                <input
                  type="checkbox"
                  checked={prefLogisticsSms}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setPrefLogisticsSms(next);
                    fetch('/api/user/preferences', {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ newDrops: prefDropAlerts, orderUpdates: next, promotions: prefEditorialDigest }),
                    }).catch(() => {});
                  }}
                  className="w-4 h-4 accent-black"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer p-3 border border-[#EEEEEE] hover:border-black transition-colors">
                <div>
                  <span className="font-bold text-black uppercase block">Tokyo Editorial Lookbook Digest</span>
                  <span className="text-[11px] text-[#777777]">Monthly streetwear styling archives and culture articles.</span>
                </div>
                <input
                  type="checkbox"
                  checked={prefEditorialDigest}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setPrefEditorialDigest(next);
                    fetch('/api/user/preferences', {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ newDrops: prefDropAlerts, orderUpdates: prefLogisticsSms, promotions: next }),
                    }).catch(() => {});
                  }}
                  className="w-4 h-4 accent-black"
                />
              </label>
            </div>
          </div>
        )}

        {/* TAB 4: SUPPORT TICKETS CENTER */}
        {activeTab === 'tickets' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-black">
                  ACTIVE SUPPORT CASES &amp; THREADS
                </h2>
                <p className="text-xs font-mono text-[#777777] mt-0.5">
                  Track ongoing inquiries, sizing exchanges, and resolution progress.
                </p>
              </div>

              <Link
                href="/support"
                className="px-4 py-2 bg-black text-white text-xs font-mono font-bold uppercase tracking-widest hover:bg-[#222222]"
              >
                + NEW TICKET
              </Link>
            </div>

            {loadingTickets ? (
              <div className="p-12 text-center bg-white border border-[#EAEAEA] font-mono text-xs text-[#888888]">
                LOADING SUPPORT THREADS...
              </div>
            ) : tickets.length === 0 ? (
              <div className="bg-white border border-[#EAEAEA] p-10 text-center font-mono">
                <p className="text-xs text-[#777777] uppercase tracking-wider mb-3">
                  YOU HAVE NO ACTIVE SUPPORT TICKETS
                </p>
                <Link
                  href="/support"
                  className="inline-block bg-black text-white px-5 py-2.5 text-xs uppercase font-bold tracking-widest hover:bg-[#222222]"
                >
                  LOG A REQUEST &rarr;
                </Link>
              </div>
            ) : (
              <div className="bg-white border border-[#EAEAEA] divide-y divide-[#EAEAEA]">
                {tickets.map((t) => (
                  <Link
                    key={t.id}
                    href={`/support/${t.id}`}
                    className="p-5 sm:p-6 block hover:bg-[#FAFAFA] transition-colors"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono text-xs">
                      <div>
                        <div className="flex items-center space-x-2.5 mb-1.5">
                          <span className="font-bold text-black text-sm">
                            {t.ticketNumber}
                          </span>
                          <span
                            className={`text-[9px] font-bold uppercase px-2.5 py-0.5 border ${
                              t.status === 'RESOLVED'
                                ? 'bg-green-50 text-green-700 border-green-200'
                                : t.status === 'IN_PROGRESS'
                                ? 'bg-red-50 text-red-700 border-red-200'
                                : t.status === 'WAITING_CUSTOMER'
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            {t.status.replace(/_/g, ' ')}
                          </span>
                          <span className="text-[10px] text-[#888888]">
                            {'// '} {t.category.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <h3 className="font-bold text-black text-sm">{t.subject}</h3>
                        <p className="text-[11px] text-[#777777] mt-1">
                          Created {new Date(t.createdAt).toLocaleDateString('en-IN')} &bull; Updated{' '}
                          {new Date(t.updatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>

                      <div className="flex items-center space-x-2 text-black font-bold uppercase text-xs">
                        <span>VIEW LIVE THREAD</span>
                        <ChevronRight className="w-4 h-4 text-[#DC2626]" />
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      <ZeninFooter />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FBFBFB] flex items-center justify-center font-mono text-xs">
          LOADING PROFILE SETTINGS...
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
