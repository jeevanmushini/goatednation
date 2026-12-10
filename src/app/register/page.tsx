'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Lock, Mail, User as UserIcon, ArrowRight, Eye, EyeOff, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { ZeninAnnouncementBar } from '../../components/zenin/ZeninAnnouncementBar';
import { ZeninHeader } from '../../components/zenin/ZeninHeader';
import { ZeninFooter } from '../../components/zenin/ZeninFooter';

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectPath = searchParams.get('redirect') || '';

  const { register, user, isAuthenticated, checkAuth } = useAuthStore();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreedToPolicies, setAgreedToPolicies] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (isAuthenticated && user) {
      const safeRedirect =
        redirectPath && redirectPath.startsWith('/') && !redirectPath.startsWith('//')
          ? redirectPath
          : '';
      if (safeRedirect) {
        router.push(safeRedirect);
      } else if (user.role === 'ADMIN') {
        router.push('/admin');
      } else {
        router.push('/account');
      }
    }
  }, [isAuthenticated, user, redirectPath, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    // 1. Mandatory Statutory DPDP Consent Enforcement
    if (!agreedToPolicies) {
      setError('You must accept the Terms of Service, Privacy Policy, and Refund Policy to create an account.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match. Please verify.');
      return;
    }

    if (password.length < 8 || !/[0-9]/.test(password) || !/[a-zA-Z]/.test(password)) {
      setError('Password must be at least 8 characters long and contain both letters and numbers.');
      return;
    }

    setIsSubmitting(true);
    const res = await register({
      name,
      email,
      password,
      agreedToTerms: true,
    });
    setIsSubmitting(false);

    if (!res.success) {
      setError(res.error || 'Failed to create account.');
      return;
    }

    setSuccess(`Account created successfully! Welcome to GOATED NATION, ${res.user?.name}.`);
    setTimeout(() => {
      if (redirectPath) {
        router.push(redirectPath);
      } else if (res.user?.role === 'ADMIN') {
        router.push('/admin');
      } else {
        router.push('/');
      }
    }, 700);
  };

  return (
    <div className="flex flex-col min-h-screen bg-[#FFFFFF] text-black antialiased selection:bg-[#DC2626] selection:text-white">
      {/* 1. Zenin Announcement Bar */}
      <ZeninAnnouncementBar />

      {/* 2. Zenin Minimalist Header */}
      <ZeninHeader />

      {/* 3. Main Register Card Container */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 lg:px-8 py-14 sm:py-20 bg-[#FBFBFB]">
        <div className="w-full max-w-md">
          {/* Top Kanji & Section Badge */}
          <div className="text-center mb-8">
            <span className="text-[10px] sm:text-[11px] font-mono tracking-[0.3em] uppercase text-[#777777] bg-white px-3.5 py-1 rounded-full border border-[#E5E5E5] shadow-xs">
              新規登録 // JOIN THE SYNDICATE
            </span>
            <h1 className="text-xl sm:text-2xl font-mono font-bold tracking-tight uppercase text-black mt-3">
              CREATE YOUR ACCOUNT
            </h1>
            <p className="text-xs font-mono text-[#666666] mt-1 tracking-wide">
              Unlock exclusive drops, order tracking & syndicate membership
            </p>
          </div>

          {/* Card Body */}
          <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 sm:p-8 shadow-xs">
            {/* Google OAuth Quick Sign-Up */}
            <div className="mb-6">
              <a
                href={`/api/auth/oauth/google${redirectPath ? `?redirect=${encodeURIComponent(redirectPath)}` : ''}`}
                className="w-full flex items-center justify-center space-x-3 px-4 py-3 rounded-lg border border-[#DCDCDC] hover:border-black bg-white hover:bg-[#F9F9F9] text-xs font-mono tracking-wider uppercase transition-all shadow-xs"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span className="font-semibold text-[#222222]">Sign up with Google</span>
              </a>
              <p className="text-[10px] font-mono text-[#888888] text-center mt-2 leading-tight">
                By continuing with Google, you agree to GOATED NATION&apos;s{' '}
                <Link href="/policies/terms-of-service" target="_blank" className="underline hover:text-black">Terms</Link> &{' '}
                <Link href="/policies/privacy-policy" target="_blank" className="underline hover:text-black">Privacy Policy</Link>.
              </p>
            </div>

            {/* Divider */}
            <div className="relative flex items-center justify-center my-6">
              <div className="border-t border-[#EAEAEA] w-full" />
              <span className="bg-white px-3 text-[10px] font-mono text-[#999999] uppercase tracking-widest absolute">
                OR REGISTER WITH EMAIL
              </span>
            </div>

            {/* Error Message */}
            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-start space-x-2 text-xs font-mono text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                <span>{error}</span>
              </div>
            )}

            {/* Success Message */}
            {success && (
              <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-start space-x-2 text-xs font-mono text-emerald-700">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{success}</span>
              </div>
            )}

            {/* Registration Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-wider text-[#444444] mb-1.5 font-bold">
                  Full Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#888888]" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ken Kaneki"
                    className="w-full pl-10 pr-4 py-2.5 bg-[#FAFAFA] focus:bg-white border border-[#DCDCDC] focus:border-black rounded-lg text-xs font-mono text-black outline-none transition-all placeholder-[#AAAAAA]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase tracking-wider text-[#444444] mb-1.5 font-bold">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#888888]" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full pl-10 pr-4 py-2.5 bg-[#FAFAFA] focus:bg-white border border-[#DCDCDC] focus:border-black rounded-lg text-xs font-mono text-black outline-none transition-all placeholder-[#AAAAAA]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase tracking-wider text-[#444444] mb-1.5 font-bold">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#888888]" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 8 chars (letters & numbers)"
                    className="w-full pl-10 pr-10 py-2.5 bg-[#FAFAFA] focus:bg-white border border-[#DCDCDC] focus:border-black rounded-lg text-xs font-mono text-black outline-none transition-all placeholder-[#AAAAAA]"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#888888] hover:text-black p-1 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase tracking-wider text-[#444444] mb-1.5 font-bold">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#888888]" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm password"
                    className="w-full pl-10 pr-4 py-2.5 bg-[#FAFAFA] focus:bg-white border border-[#DCDCDC] focus:border-black rounded-lg text-xs font-mono text-black outline-none transition-all placeholder-[#AAAAAA]"
                  />
                </div>
              </div>

              {/* Mandatory Statutory Policies Acceptance Checkbox (DPDP Act 2023 Compliant) */}
              <div className="pt-1 pb-1">
                <label className="flex items-start space-x-2.5 cursor-pointer group select-none">
                  <div className="relative flex items-center justify-center mt-0.5">
                    <input
                      type="checkbox"
                      required
                      checked={agreedToPolicies}
                      onChange={(e) => setAgreedToPolicies(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DCDCDC] text-black focus:ring-0 focus:ring-offset-0 accent-black cursor-pointer transition-all"
                    />
                  </div>
                  <span className="text-[11px] font-mono text-[#555555] group-hover:text-black transition-colors leading-relaxed">
                    I have read and agree to GOATED NATION&apos;s{' '}
                    <Link
                      href="/policies/terms-of-service"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-black underline underline-offset-2 hover:text-[#DC2626] transition-colors"
                    >
                      Terms of Service
                    </Link>
                    ,{' '}
                    <Link
                      href="/policies/privacy-policy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-black underline underline-offset-2 hover:text-[#DC2626] transition-colors"
                    >
                      Privacy Policy
                    </Link>
                    , and{' '}
                    <Link
                      href="/policies/refund-and-exchange"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-black underline underline-offset-2 hover:text-[#DC2626] transition-colors"
                    >
                      Refund Policy
                    </Link>
                    .
                  </span>
                </label>
              </div>

              <button
                type="submit"
                disabled={isSubmitting || !agreedToPolicies}
                className="w-full mt-2 py-3 px-4 rounded-lg bg-black hover:bg-[#222222] text-white text-xs font-mono uppercase tracking-widest font-bold flex items-center justify-center space-x-2 transition-all duration-200 hover:shadow-md disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span>{isSubmitting ? 'CREATING ACCOUNT...' : 'REGISTER / 新規登録'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {/* Footer link to Login */}
            <div className="mt-6 pt-5 border-t border-[#F0F0F0] text-center">
              <p className="text-xs font-mono text-[#666666]">
                Already have an account?{' '}
                <Link
                  href={`/login${redirectPath ? `?redirect=${encodeURIComponent(redirectPath)}` : ''}`}
                  className="font-bold text-black underline underline-offset-4 hover:text-[#DC2626] transition-colors"
                >
                  Sign In &rarr;
                </Link>
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* 4. Zenin Minimalist Pitch-Black Footer */}
      <ZeninFooter />
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-white" />}>
      <RegisterForm />
    </Suspense>
  );
}

