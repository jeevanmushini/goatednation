import { redirect } from 'next/navigation';

export default async function TrackRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ awb?: string; id?: string; orderId?: string }>;
}) {
  const params = await searchParams;
  const target = params.awb || params.id || params.orderId;
  if (target) {
    redirect(`/orders?track=${encodeURIComponent(target)}`);
  }
  redirect('/orders');
}
