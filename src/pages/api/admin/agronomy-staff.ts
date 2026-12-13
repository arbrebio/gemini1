export const prerender = false;

/**
 * Agronomy data platform access, managed by an admin.
 *
 * GET    /api/admin/agronomy-staff → { staff, employees }
 * POST   /api/admin/agronomy-staff → grant access { employee_id?, full_name, email, role }
 * PUT    /api/admin/agronomy-staff → { id, role?, active?, employee_id?, full_name? }
 *                                   or { id, action: 'reset-password' }
 * DELETE /api/admin/agronomy-staff → { id } revoke access
 *
 * A person who already has another platform account (terrain, sales…)
 * keeps the same login: agronomy access is added to that account.
 */

import type { APIRoute } from 'astro';
import { requireAdminAuth } from '../../../lib/adminAuth';
import { getServiceClient, json, removePlatformAccount, AGRO_ROLES, type AgroRole } from '../../../lib/staff';
import { genTempPassword, esc, sendEmail, likeExact, existingUserIdByEmail } from '../../../lib/staffAccounts';

const PORTAL_URL = 'https://www.arbrebio.com/agronomy/login/';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ROLE_LABELS: Record<AgroRole, string> = {
  data_engineer: 'Data agronome : saisie, analyses, cartes, conception et rapports',
  collector: 'Collecteur terrain : saisie des relevés et diagnostics photo',
  viewer: 'Lecture seule : consultation des données et rapports',
};

function accessEmail(name: string, email: string, role: AgroRole, tempPassword: string | null, isReset = false): string {
  const credentials = tempPassword
    ? `<div style="background:#f0f9f0;border:1px solid #c6e8c6;border-radius:8px;padding:16px;margin:20px 0">
         <p style="margin:0 0 8px"><strong>E-mail :</strong> ${esc(email)}</p>
         <p style="margin:0"><strong>Mot de passe temporaire :</strong> <span style="font-family:monospace;font-size:16px;color:#194642">${esc(tempPassword)}</span></p>
       </div>
       <p>Vous devrez choisir un nouveau mot de passe à la première connexion.</p>`
    : `<p>Connectez-vous avec votre adresse <strong>${esc(email)}</strong> et votre mot de passe habituel Arbre Bio.</p>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#333;line-height:1.6">
  <div style="max-width:600px;margin:0 auto;padding:24px">
    <h2 style="color:#194642">${isReset ? 'Votre mot de passe a été réinitialisé' : 'Accès au portail Données agronomiques'}</h2>
    <p>Bonjour ${esc(name)},</p>
    <p>${isReset ? 'Un administrateur a réinitialisé votre mot de passe.' : 'Un administrateur vous a donné accès au portail Données agronomiques d’Arbre Bio Africa avec le rôle :'}</p>
    ${isReset ? '' : `<p><strong>${ROLE_LABELS[role]}</strong></p>`}
    ${credentials}
    <p><a href="${PORTAL_URL}" style="display:inline-block;background:#194642;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Ouvrir le portail</a></p>
    <p style="font-size:12px;color:#888">Toutes les actions effectuées sur le portail sont enregistrées.</p>
    <p>Cordialement,<br>Arbre Bio Africa</p>
  </div></body></html>`;
}

const cleanRole = (r: unknown): AgroRole | null => ((AGRO_ROLES as unknown[]).includes(r) ? (r as AgroRole) : null);

export const GET: APIRoute = async ({ request }) => {
  const auth = await requireAdminAuth(request);
  if (!auth.ok) return auth.response;
  try {
    const supabase = getServiceClient();
    const [{ data: staff, error }, { data: employees, error: empErr }] = await Promise.all([
      supabase.from('agronomy_staff')
        .select('id, full_name, email, role, active, must_change_password, last_login_at, created_at, employee_id, employee:career_employees(matricule, job_title, department)')
        .order('created_at', { ascending: false }),
      supabase.from('career_employees')
        .select('id, matricule, first_name, last_name, email, job_title, department, status')
        .order('last_name'),
    ]);
    if (error && ['42P01', 'PGRST205', 'PGRST200'].includes(error.code)) return json({ error: 'The agronomy database is not installed yet: run migration 20261213000000_create_agronomy_platform.sql in Supabase.' }, 503);
    if (error) throw error;
    if (empErr) throw empErr;
    return json({ staff: staff || [], employees: employees || [] });
  } catch (e) {
    console.error('[admin agronomy-staff GET]', e);
    return json({ error: 'Internal server error' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAdminAuth(request);
  if (!auth.ok) return auth.response;
  try {
    const supabase = getServiceClient();
    const body = await request.json().catch(() => ({}));
    const role = cleanRole(body.role);
    if (!role) return json({ error: 'Choose a role' }, 400);

    let employeeId: string | null = typeof body.employee_id === 'string' && UUID_RE.test(body.employee_id) ? body.employee_id : null;
    let fullName = String(body.full_name || '').trim();
    let email = String(body.email || '').trim().toLowerCase();

    if (employeeId) {
      const { data: emp } = await supabase.from('career_employees')
        .select('id, first_name, last_name, email').eq('id', employeeId).maybeSingle();
      if (!emp) return json({ error: 'Employee not found' }, 404);
      fullName ||= `${emp.first_name} ${emp.last_name}`.trim();
      email ||= String(emp.email || '').toLowerCase();
    }
    if (!fullName) return json({ error: 'Full name is required' }, 400);
    if (!EMAIL_RE.test(email)) return json({ error: 'A valid email is required' }, 400);

    const { data: dup } = await supabase.from('agronomy_staff').select('id').ilike('email', likeExact(email)).maybeSingle();
    if (dup) return json({ error: 'This person already has agronomy access' }, 409);

    // New login, or reuse the person's existing Arbre Bio login.
    let tempPassword: string | null = genTempPassword('AG');
    let userId: string | null = null;
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email, password: tempPassword, email_confirm: true,
    });
    if (created?.user) {
      userId = created.user.id;
    } else {
      userId = await existingUserIdByEmail(supabase, email);
      if (!userId) return json({ error: createErr?.message || 'Could not create the login' }, 400);
      tempPassword = null; // keeps their current password
    }

    // An admin account is already allowed everywhere; don't create a weaker duplicate.
    const { data: isAdmin } = await supabase.from('admin_profiles').select('id').eq('id', userId).maybeSingle();
    if (isAdmin) return json({ error: 'This person is an admin and already has full agronomy access' }, 409);

    const { data: row, error: insErr } = await supabase.from('agronomy_staff').insert({
      id: userId,
      employee_id: employeeId,
      full_name: fullName,
      email,
      role,
      active: true,
      must_change_password: tempPassword !== null,
      created_by: auth.userId,
    }).select('id, full_name, email, role, active, must_change_password, created_at, employee_id').single();

    if (insErr) {
      if (tempPassword !== null) await supabase.auth.admin.deleteUser(userId);
      if ((insErr as any).code === '23505') return json({ error: 'This employee is already linked to another agronomy account' }, 409);
      throw insErr;
    }

    let emailed = true;
    await sendEmail(email, 'Accès au portail Données agronomiques — Arbre Bio Africa', accessEmail(fullName, email, role, tempPassword))
      .catch((e) => { emailed = false; console.error('[agronomy-staff] email failed', e); });

    return json({ staff: row, emailed, reused_existing_login: tempPassword === null }, 201);
  } catch (e) {
    console.error('[admin agronomy-staff POST]', e);
    return json({ error: 'Internal server error' }, 500);
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const auth = await requireAdminAuth(request);
  if (!auth.ok) return auth.response;
  try {
    const supabase = getServiceClient();
    const body = await request.json().catch(() => ({}));
    const id = typeof body.id === 'string' && UUID_RE.test(body.id) ? body.id : null;
    if (!id) return json({ error: 'id required' }, 400);

    const { data: current } = await supabase.from('agronomy_staff').select('id, full_name, email, role').eq('id', id).maybeSingle();
    if (!current) return json({ error: 'Agronomy account not found' }, 404);

    if (body.action === 'reset-password') {
      const temp = genTempPassword('AG');
      const { error } = await supabase.auth.admin.updateUserById(id, { password: temp });
      if (error) throw error;
      await supabase.from('agronomy_staff').update({ must_change_password: true }).eq('id', id);
      let emailed = true;
      await sendEmail(current.email, 'Mot de passe réinitialisé — Arbre Bio Africa',
        accessEmail(current.full_name, current.email, current.role, temp, true))
        .catch((e) => { emailed = false; console.error('[agronomy-staff] reset email failed', e); });
      return json({ ok: true, emailed });
    }

    const updates: Record<string, unknown> = {};
    if ('role' in body) {
      const r = cleanRole(body.role);
      if (!r) return json({ error: 'Choose a role' }, 400);
      updates.role = r;
    }
    if ('active' in body) updates.active = !!body.active;
    if ('full_name' in body && String(body.full_name).trim()) updates.full_name = String(body.full_name).trim();
    if ('employee_id' in body) {
      updates.employee_id = typeof body.employee_id === 'string' && UUID_RE.test(body.employee_id) ? body.employee_id : null;
    }
    if (!Object.keys(updates).length) return json({ error: 'Nothing to update' }, 400);

    const { data: row, error } = await supabase.from('agronomy_staff').update(updates).eq('id', id)
      .select('id, full_name, email, role, active, must_change_password, employee_id').single();
    if (error) {
      if ((error as any).code === '23505') return json({ error: 'This employee is already linked to another agronomy account' }, 409);
      throw error;
    }
    return json({ staff: row });
  } catch (e) {
    console.error('[admin agronomy-staff PUT]', e);
    return json({ error: 'Internal server error' }, 500);
  }
};

export const DELETE: APIRoute = async ({ request }) => {
  const auth = await requireAdminAuth(request);
  if (!auth.ok) return auth.response;
  try {
    const supabase = getServiceClient();
    const body = await request.json().catch(() => ({}));
    const id = typeof body.id === 'string' && UUID_RE.test(body.id) ? body.id : null;
    if (!id) return json({ error: 'id required' }, 400);

    // Removes the login itself only if no other platform still uses it.
    await removePlatformAccount(supabase, 'agronomy_staff', id);
    return json({ ok: true });
  } catch (e) {
    console.error('[admin agronomy-staff DELETE]', e);
    return json({ error: 'Internal server error' }, 500);
  }
};
