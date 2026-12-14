/** Shared request checks and error answers of the planting routes. */
import { json } from '../staff';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const readId = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);
/** A real calendar day, at most two years ahead. */
export const readDay = (v: unknown): string | null => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(v);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v) && t > Date.UTC(1990, 0, 1) && t < Date.now() + 730 * 86_400_000 ? v : null;
};
export const todayIso = (): string => new Date().toISOString().slice(0, 10);
export function plantingError(e: any, where: string): Response {
  if (['42P01', 'PGRST205', 'PGRST204', '42703'].includes(e?.code)) return json({ error: 'The planting section is not installed yet (migration 20261214000000).' }, 503);
  console.error(`[agronomy ${where}]`, e);
  return json({ error: 'Internal server error' }, 500);
}
