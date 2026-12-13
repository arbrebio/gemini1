export const prerender = false;

/**
 * POST /api/agronomy/media  FormData { file } → { path }  store a field photo
 * GET  /api/agronomy/media?p=path&p=path…    → { urls }  links valid for 1 hour
 * Photos live in the private bucket `agronomy-media`.
 */

import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { requireAgronomy, json } from '../../../lib/staff';
import { PHOTO_PATH } from '../../../lib/agronomy/schemas';

const MAX_BYTES = 4 * 1024 * 1024; // hosting platform body limit is ~4.5 MB

/** File type from its first bytes: the name and declared type are not trusted. */
function sniff(b: Uint8Array): ['jpg' | 'png' | 'webp', string] | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['jpg', 'image/jpeg'];
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return ['png', 'image/png'];
  if (String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return ['webp', 'image/webp'];
  return null;
}

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  try {
    const file = (await request.formData()).get('file');
    if (!(file instanceof File) || !file.size) return json({ error: 'No file provided' }, 400);
    if (file.size > MAX_BYTES) return json({ error: 'Photo larger than 4 MB' }, 400);
    const bytes = new Uint8Array(await file.arrayBuffer()), kind = sniff(bytes);
    if (!kind) return json({ error: 'Use a JPG, PNG or WebP photo' }, 400);
    const path = `photos/${auth.userId}/${randomUUID()}.${kind[0]}`;
    const { error } = await auth.supabase.storage.from('agronomy-media').upload(path, bytes, { contentType: kind[1] });
    if (error) throw error;
    return json({ path }, 201);
  } catch (e) {
    console.error('[agronomy media POST]', e);
    return json({ error: 'The photo could not be saved' }, 500);
  }
};

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const paths = [...new Set(url.searchParams.getAll('p'))].filter((p) => PHOTO_PATH.test(p)).slice(0, 60);
  if (!paths.length) return json({ urls: {} });
  try {
    const { data, error } = await auth.supabase.storage.from('agronomy-media').createSignedUrls(paths, 3600);
    if (error) throw error;
    return json({ urls: Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl])) });
  } catch (e) {
    console.error('[agronomy media GET]', e);
    return json({ error: 'Photos could not be loaded' }, 500);
  }
};
