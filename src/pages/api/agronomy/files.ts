export const prerender = false;

/**
 * Original GIS / CAD files kept with a project (private bucket agronomy-files).
 * GET    ?id=…            → { url } link valid for 10 minutes; without id → { rows }
 * POST   { project_id, name, size_bytes, summary } → { id, path, token }
 *        The browser then sends the file straight to storage with the token.
 * PUT    { id }           checks that the whole file arrived and lists it
 * DELETE { id }           removes the file for good
 */

import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { requireAgronomy, json } from '../../../lib/staff';
import { fileInput, firstIssue } from '../../../lib/agronomy/schemas';

const BUCKET = 'agronomy-files', UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const failed = (e: unknown) => { console.error('[agronomy files]', e); return json({ error: 'Internal server error' }, 500); };

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const id = url.searchParams.get('id');
  try {
    if (!id) {
      const { data, error } = await auth.supabase.from('agro_files').select('id, project_id, name, size_bytes, summary, created_at').eq('ready', true).order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      return json({ rows: data ?? [] });
    }
    if (!UUID_RE.test(id)) return json({ error: 'id required' }, 400);
    const { data: f, error } = await auth.supabase.from('agro_files').select('name, path').eq('id', id).eq('ready', true).maybeSingle();
    if (error) throw error;
    if (!f) return json({ error: 'Not found' }, 404);
    const { data, error: e2 } = await auth.supabase.storage.from(BUCKET).createSignedUrl(f.path, 600, { download: f.name });
    if (e2) throw e2;
    return json({ url: data.signedUrl, name: f.name });
  } catch (e) { return failed(e); }
};

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const p = fileInput.safeParse(await request.json().catch(() => null));
  if (!p.success) return json({ error: firstIssue(p.error) }, 400);
  try {
    const ext = p.data.name.toLowerCase().match(/\.([a-z0-9]{1,8})$/)?.[1] ?? 'bin', path = `${p.data.project_id}/${randomUUID()}.${ext}`;
    const { data: row, error } = await auth.supabase.from('agro_files').insert({ ...p.data, path, created_by: auth.userId }).select('id').single();
    if (error) { if (error.code === '23503') return json({ error: 'Not found' }, 404); throw error; }
    const { data, error: e2 } = await auth.supabase.storage.from(BUCKET).createSignedUploadUrl(path);
    if (e2) { await auth.supabase.from('agro_files').delete().eq('id', row.id); throw e2; }
    return json({ id: row.id, path, token: data.token }, 201);
  } catch (e) { return failed(e); }
};

export const PUT: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const id = String((await request.json().catch(() => null))?.id ?? '');
  if (!UUID_RE.test(id)) return json({ error: 'id required' }, 400);
  try {
    const { data: f, error } = await auth.supabase.from('agro_files').select('path, size_bytes').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!f) return json({ error: 'Not found' }, 404);
    const [folder, file] = f.path.split('/'), { data: found, error: e2 } = await auth.supabase.storage.from(BUCKET).list(folder, { search: file, limit: 1 });
    if (e2) throw e2;
    if (Number(found?.[0]?.metadata?.size) !== Number(f.size_bytes)) return json({ error: 'The file did not arrive complete. Try again.' }, 409);
    const { data, error: e3 } = await auth.supabase.from('agro_files').update({ ready: true }).eq('id', id).select('id, project_id, name, size_bytes, summary, created_at').single();
    if (e3) throw e3;
    return json({ row: data });
  } catch (e) { return failed(e); }
};

export const DELETE: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const id = String((await request.json().catch(() => null))?.id ?? '');
  if (!UUID_RE.test(id)) return json({ error: 'id required' }, 400);
  try {
    const { data: f, error } = await auth.supabase.from('agro_files').select('path').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!f) return json({ error: 'Not found' }, 404);
    const { error: e2 } = await auth.supabase.storage.from(BUCKET).remove([f.path]);
    if (e2) throw e2;
    const { error: e3 } = await auth.supabase.from('agro_files').delete().eq('id', id);
    if (e3) throw e3;
    return json({ ok: true });
  } catch (e) { return failed(e); }
};
