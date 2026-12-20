export const prerender = false;

/**
 * Short field videos (private bucket `agronomy-video`, 50 MB at most).
 * POST { size, type }     → { path, token }  the browser sends the file straight to storage
 * PUT  { path }           → { path }         checks the file really is a video, or removes it
 * GET  ?p=path&p=path…    → { urls }         links valid for 1 hour
 */

import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { requireAgronomy, json } from '../../../lib/staff';
import { isVideo, VIDEO_PATH } from '../../../lib/agronomy/nurseryServer';

const BUCKET = 'agronomy-video', MAX_BYTES = 50 * 1024 * 1024;
const EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null), size = Number(body?.size), ext = EXT[String(body?.type ?? '')];
  if (!ext) return json({ error: 'Use an MP4, MOV or WebM video' }, 400);
  if (!Number.isInteger(size) || size <= 0) return json({ error: 'No file provided' }, 400);
  if (size > MAX_BYTES) return json({ error: 'Video larger than 50 MB' }, 400);
  try {
    const path = `videos/${auth.userId}/${randomUUID()}.${ext}`;
    const { data, error } = await auth.supabase.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error) throw error;
    return json({ path, token: data.token }, 201);
  } catch (e) {
    console.error('[agronomy video POST]', e);
    return json({ error: 'The video could not be saved' }, 500);
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  const path = String((await request.json().catch(() => null))?.path ?? '');
  if (!VIDEO_PATH.test(path) || !path.startsWith(`videos/${auth.userId}/`)) return json({ error: 'Not found' }, 404);
  try {
    const store = auth.supabase.storage.from(BUCKET);
    const { data: signed, error } = await store.createSignedUrl(path, 60);
    if (error || !signed?.signedUrl) return json({ error: 'The file did not arrive complete. Try again.' }, 409);
    const res = await fetch(signed.signedUrl, { headers: { Range: 'bytes=0-31' } });
    const head = res.ok ? new Uint8Array(await res.arrayBuffer()).subarray(0, 32) : new Uint8Array();
    if (!isVideo(head)) {
      await store.remove([path]);
      return json({ error: 'Use an MP4, MOV or WebM video' }, 400);
    }
    return json({ path });
  } catch (e) {
    console.error('[agronomy video PUT]', e);
    return json({ error: 'The video could not be saved' }, 500);
  }
};

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const paths = [...new Set(url.searchParams.getAll('p'))].filter((p) => VIDEO_PATH.test(p)).slice(0, 40);
  if (!paths.length) return json({ urls: {} });
  try {
    const { data, error } = await auth.supabase.storage.from(BUCKET).createSignedUrls(paths, 3600);
    if (error) throw error;
    return json({ urls: Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl])) });
  } catch (e) {
    console.error('[agronomy video GET]', e);
    return json({ error: 'Videos could not be loaded' }, 500);
  }
};
