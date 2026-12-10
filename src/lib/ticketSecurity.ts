import crypto from 'crypto';

const rawSecret =
  process.env.TICKET_ACCESS_SECRET ||
  process.env.JWT_SECRET ||
  (process.env.NODE_ENV === 'production' ? '' : 'goatednation_secure_ticket_key_fallback');

if (process.env.NODE_ENV === 'production' && !rawSecret) {
  throw new Error('TICKET_ACCESS_SECRET or JWT_SECRET must be configured in production.');
}

const SECRET = rawSecret;

/**
 * Generates an unguessable 24-character cryptographic access token for a ticket.
 */
export function generateTicketAccessToken(ticketId: string, email: string): string {
  const data = `${ticketId.toLowerCase().trim()}:${email.toLowerCase().trim()}`;
  return crypto.createHmac('sha256', SECRET).update(data).digest('hex').substring(0, 24);
}

/**
 * Validates whether the provided token matches the ticket's signature.
 */
export function verifyTicketAccessToken(
  ticketId: string,
  email: string,
  providedToken?: string | null
): boolean {
  if (!providedToken) return false;
  const expected = generateTicketAccessToken(ticketId, email);
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(providedToken, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
