/** Helpers shared by the admin pages that create staff portal accounts (HR, agronomy). */

import { randomBytes, randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

const FROM_ADDRESS = 'Arbre Bio Africa <farms@newsletter.arbrebio.com>';

export function genTempPassword(prefix: string): string {
  const chars = randomBytes(12).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 9);
  return prefix + chars + randomInt(10, 100);
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  const key = import.meta.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not set'); // callers then tell the admin that no email left
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM_ADDRESS, to: [to], subject, html }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}`);
}

/** Exact, case-insensitive email match for .ilike() (escapes % and _). */
export function likeExact(email: string): string {
  return email.replace(/[\\%_]/g, (c) => '\\' + c);
}

/** Finds an existing auth user by email through our own profile tables. */
export async function existingUserIdByEmail(supabase: SupabaseClient, email: string): Promise<string | null> {
  const tables = ['terrain_profiles', 'sales_agent_profiles', 'hr_staff', 'agronomy_staff'];
  for (const t of tables) {
    const { data } = await supabase.from(t).select('id').ilike('email', likeExact(email)).maybeSingle();
    if (data?.id) return data.id;
  }
  // Fall back to scanning auth users (small org: a few pages at most).
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) break;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 200) break;
  }
  return null;
}
