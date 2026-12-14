/** Stored field photos as image blocks for the AI service. Server side. */
import type { SupabaseClient } from '@supabase/supabase-js';

export const photoBlocks = (supabase: SupabaseClient, paths: string[]) => Promise.all(paths.map(async (path) => {
  const { data, error } = await supabase.storage.from('agronomy-media').download(path);
  if (error || !data) throw new Error('PHOTO_MISSING');
  const media_type = path.endsWith('.png') ? 'image/png' as const : path.endsWith('.webp') ? 'image/webp' as const : 'image/jpeg' as const;
  return { type: 'image' as const, source: { type: 'base64' as const, media_type, data: Buffer.from(await data.arrayBuffer()).toString('base64') } };
}));
