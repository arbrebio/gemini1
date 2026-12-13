export const prerender = false;

import type { APIRoute } from 'astro';
import { authenticateStaff, json } from '../../../lib/staff';

/** GET /api/agronomy/me — who is signed in, their role, and which services are configured. */
export const GET: APIRoute = async ({ request }) => {
  const auth = await authenticateStaff(request);
  if (!auth.ok) return auth.response;
  const { identity: i } = auth;
  const base = { id: i.userId, name: i.name, email: i.email, matricule: i.matricule, ai_ready: !!import.meta.env.ANTHROPIC_API_KEY };
  if (i.isAdmin) return json({ ...base, kind: 'admin', role: 'data_engineer', must_change_password: false });
  if (!i.agronomy) return json({ error: 'This account has no agronomy portal access.' }, 403);
  if (!i.agronomy.active) return json({ error: 'Your agronomy portal access has been deactivated.', deactivated: true }, 403);
  return json({ ...base, kind: 'agronomy', role: i.agronomy.role, must_change_password: i.agronomy.mustChangePassword });
};
