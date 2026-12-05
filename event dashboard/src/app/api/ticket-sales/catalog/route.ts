import { publicSaleCatalog } from '@/lib/ticket-sales';
import { saleJson, saleFailure } from '@/lib/ticket-sales-http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET() {
  try { return saleJson({ ok: true, catalog: publicSaleCatalog() }); } catch (e) { return saleFailure(e); }
}
