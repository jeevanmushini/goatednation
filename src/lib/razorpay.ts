import crypto from 'crypto';
import {
  RazorpayOrderRequest,
  RazorpayOrderResponse,
  PaymentVerificationRequest,
  PaymentVerificationResponse,
} from '../types/payment';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

export function getRazorpayKeys() {
  return {
    keyId:
      process.env.PRIVATE_RAZORPAY_KEY_ID ||
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ||
      process.env.RAZORPAY_KEY_ID ||
      'rzp_test_goatednation_demo',
    keySecret: process.env.RAZORPAY_KEY_SECRET || 'secret_goatednation_demo',
  };
}

/**
 * Creates a Razorpay order via API or high-fidelity simulated response
 */
export async function createRazorpayOrder(
  params: RazorpayOrderRequest
): Promise<RazorpayOrderResponse> {
  const { keyId, keySecret } = getRazorpayKeys();
  const hasLiveKeys = Boolean(
    keyId && keySecret && !keyId.includes('demo') && !keySecret.includes('demo')
  );

  if (!hasLiveKeys && process.env.NODE_ENV === 'production') {
    throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured in production.');
  }

  // If live keys exist and not placeholder demo
  if (hasLiveKeys) {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const res = await fetch(`${RAZORPAY_API_BASE}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify({
        amount: Math.round(params.amount * 100), // convert to paise
        currency: params.currency || 'INR',
        receipt: params.receipt || `rcpt_${Date.now()}`,
        notes: params.notes || {},
      }),
    });

    if (res.ok) {
      return (await res.json()) as RazorpayOrderResponse;
    }

    const errJson = await res.json().catch(() => ({}));
    const errDesc =
      (errJson as { error?: { description?: string } })?.error?.description ||
      `Razorpay order creation failed with status ${res.status}`;
    throw new Error(errDesc);
  }

  // Realistic mock order for development & testing only
  const mockOrderId = `order_${Math.random().toString(36).substring(2, 16)}`;
  return {
    id: mockOrderId,
    entity: 'order',
    amount: Math.round(params.amount * 100),
    amount_paid: 0,
    amount_due: Math.round(params.amount * 100),
    currency: params.currency || 'INR',
    receipt: params.receipt || `rcpt_${Date.now()}`,
    status: 'created',
    attempts: 0,
    notes: params.notes || {},
    created_at: Math.floor(Date.now() / 1000),
  };
}

export async function fetchRazorpayPayment(paymentId: string): Promise<{
  id: string;
  order_id?: string;
  amount: number;
  currency: string;
  status: string;
  captured?: boolean;
} | null> {
  const { keyId, keySecret } = getRazorpayKeys();
  const hasLiveKeys = Boolean(
    keyId && keySecret && !keyId.includes('demo') && !keySecret.includes('demo')
  );
  if (!hasLiveKeys) return null;

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const res = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(paymentId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${auth}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Razorpay payment ${paymentId} (${res.status})`);
  }
  return (await res.json()) as {
    id: string;
    order_id?: string;
    amount: number;
    currency: string;
    status: string;
    captured?: boolean;
  };
}

/**
 * Cryptographically verifies Razorpay payment signature
 */
export function verifyRazorpayPayment(
  params: PaymentVerificationRequest
): PaymentVerificationResponse {
  const { keySecret } = getRazorpayKeys();

  // Fail closed in production if keySecret is missing or demo (SEC-07)
  if (keySecret.includes('demo') || !keySecret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('RAZORPAY_KEY_SECRET must be configured with a live secret in production.');
    }
    return {
      verified: true,
      orderId: params.razorpay_order_id,
      paymentId: params.razorpay_payment_id,
      message: 'Verified successfully (Demo Simulation Mode)',
    };
  }

  try {
    const text = `${params.razorpay_order_id}|${params.razorpay_payment_id}`;
    const generatedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(text)
      .digest('hex');

    const genBuf = Buffer.from(generatedSignature, 'hex');
    const paramBuf = Buffer.from(params.razorpay_signature || '', 'hex');
    const isMatch = genBuf.length === paramBuf.length && crypto.timingSafeEqual(genBuf, paramBuf);

    return {
      verified: isMatch,
      orderId: params.razorpay_order_id,
      paymentId: params.razorpay_payment_id,
      message: isMatch ? 'Signature verified' : 'Invalid payment signature',
    };
  } catch (error) {
    return {
      verified: false,
      orderId: params.razorpay_order_id,
      paymentId: params.razorpay_payment_id,
      message: error instanceof Error ? error.message : 'Verification failed',
    };
  }
}

/**
 * Initiates a refund for a Razorpay payment via API or realistic fallback
 */
export async function refundRazorpayPayment(
  paymentId: string,
  amountInRupees?: number,
  notes?: Record<string, string>
): Promise<{ success: boolean; refundId?: string; message?: string; error?: string }> {
  const { keyId, keySecret } = getRazorpayKeys();
  const hasLiveKeys = Boolean(
    keyId && keySecret && !keyId.includes('demo') && !keySecret.includes('demo')
  );

  if (!hasLiveKeys && process.env.NODE_ENV === 'production') {
    return {
      success: false,
      error: 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured in production.',
    };
  }

  if (hasLiveKeys) {
    try {
      const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const body: Record<string, unknown> = {
        notes: notes || {},
      };
      if (amountInRupees && amountInRupees > 0) {
        body.amount = Math.round(amountInRupees * 100);
      }

      const res = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${auth}`,
        },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        const data = await res.json();
        return {
          success: true,
          refundId: data.id,
          message: 'Refund initiated successfully with Razorpay',
        };
      } else {
        const errJson = await res.json().catch(() => ({}));
        return {
          success: false,
          error:
            (errJson as { error?: { description?: string } })?.error?.description ||
            `Refund failed with status ${res.status}`,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Razorpay refund API error';
      console.error('[Razorpay] Refund API error:', err);
      return { success: false, error: msg };
    }
  }

  // Realistic mock refund for dev/demo mode only
  const mockRefundId = `rfnd_${Math.random().toString(36).substring(2, 16)}`;
  return {
    success: true,
    refundId: mockRefundId,
    message: 'Refund simulated successfully (Demo mode)',
  };
}

