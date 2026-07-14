import { listPublicBooks } from '@/lib/repos/publications';

export async function GET() {
  return Response.json({ data: await listPublicBooks() });
}
