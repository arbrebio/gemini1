export const prerender = false;

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';

/** GET /api/agronomy/admin-projects — names of the admin portal's projects, to link a field project to one. No budgets or customer details. */
export const GET: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.supabase.from('admin_projects').select('id, name, location, start_date, end_date').order('created_at', { ascending: false }).limit(500);
  if (error) { console.error('[agronomy admin-projects]', error); return json({ error: 'Internal server error' }, 500); }
  return json({ rows: data ?? [] });
};
