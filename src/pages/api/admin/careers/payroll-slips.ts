export const prerender = false;

import type { APIRoute } from 'astro';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { requireHrAccess } from '../../../../lib/staff';
import {
  computeAnciennete,
  computeConges,
  computeCumuls,
  computePayslip,
  minimumMonthlyFor,
  monthNameFr,
  normalizeRules,
  periodBounds,
  type PayrollRules,
} from '../../../../lib/payroll';

const FROM_ADDRESS = 'Arbre Bio Africa <farms@newsletter.arbrebio.com>';
const SITE_URL = 'https://www.arbrebio.com';

function getSupabase() {
  const url = import.meta.env.PUBLIC_SUPABASE_URL;
  const key = import.meta.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase not configured');
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const generateSchema = z.object({
  action: z.literal('generate'),
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  employee_ids: z.array(z.guid()).optional(),
});

const variablesSchema = z.object({
  days_worked: z.number().min(0).max(31).nullable().optional(),
  hours_worked: z.number().min(0).max(400).nullable().optional(),
  overtime: z.object({
    hs15: z.number().min(0).max(200).optional(),
    hs50: z.number().min(0).max(200).optional(),
    hs75: z.number().min(0).max(200).optional(),
    hs100: z.number().min(0).max(200).optional(),
  }).optional(),
  primes: z.array(z.object({ label: z.string().trim().min(1).max(80), amount: z.number().min(0), taxable: z.boolean() })).max(10).optional(),
  retenues: z.array(z.object({ label: z.string().trim().min(1).max(80), amount: z.number().min(0) })).max(10).optional(),
});

const updateVariablesSchema = z.object({
  action: z.literal('update_variables'),
  slip_id: z.guid(),
  variables: variablesSchema,
});

const validateSchema = z.object({
  action: z.literal('validate'),
  slip_ids: z.array(z.guid()).min(1),
});

const congesDateRangeSchema = z.object({
  du: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  au: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const updateCongesSchema = z.object({
  action: z.literal('update_conges'),
  slip_id: z.guid(),
  jours_pris: z.number().min(0),
  jours_acquis_manuel: z.number().default(0),
  jours_fiscaux_seed: z.number().nullable().optional(),
  dates: z.array(congesDateRangeSchema).max(3).default([]),
});

async function loadSettings(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from('payroll_settings')
    .select('*')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('payroll_settings missing — run the migration');
  return data as { company_cnps_number: string; company_contribuable_number: string; logo_url: string | null; rules: PayrollRules };
}

// GET — list slips (?year=&month=&employee_id=&id=)
export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireHrAccess(request, 'payroll');
  if (!auth.ok) return auth.response;
  try {
    const supabase = getSupabase();
    const id = url.searchParams.get('id');
    if (id) {
      const { data: slip, error } = await supabase.from('payroll_slips').select('*').eq('id', id).single();
      if (error) throw error;
      return json({ slip });
    }

    let query = supabase
      .from('payroll_slips')
      .select('id, employee_id, period_year, period_month, period_start, period_end, payment_date, status, totals, profile_snapshot, warnings, validated_at, created_at')
      .order('period_year', { ascending: false })
      .order('period_month', { ascending: false });
    const year = url.searchParams.get('year');
    const month = url.searchParams.get('month');
    const employeeId = url.searchParams.get('employee_id');
    if (year) query = query.eq('period_year', Number(year));
    if (month) query = query.eq('period_month', Number(month));
    if (employeeId) query = query.eq('employee_id', employeeId);

    const { data: slips, error } = await query;
    if (error) throw error;
    return json({ slips: slips || [] });
  } catch (e) {
    console.error('API error:', e);
    return json({ error: 'Internal server error' }, 500);
  }
};

// POST — { action: 'generate' } or { action: 'validate' }
export const POST: APIRoute = async ({ request }) => {
  const auth = await requireHrAccess(request, 'payroll');
  if (!auth.ok) return auth.response;
  try {
    const supabase = getSupabase();
    const body = await request.json();

    if (body?.action === 'generate') {
      const parsed = generateSchema.safeParse(body);
      if (!parsed.success) return json({ error: 'Invalid payload', details: parsed.error.flatten().fieldErrors }, 400);
      return await handleGenerate(supabase, parsed.data, auth.userId);
    }
    if (body?.action === 'validate') {
      const parsed = validateSchema.safeParse(body);
      if (!parsed.success) return json({ error: 'Invalid payload', details: parsed.error.flatten().fieldErrors }, 400);
      return await handleValidate(supabase, parsed.data.slip_ids);
    }
    if (body?.action === 'update_variables') {
      const parsed = updateVariablesSchema.safeParse(body);
      if (!parsed.success) return json({ error: 'Invalid payload', details: parsed.error.flatten().fieldErrors }, 400);
      return await handleUpdateVariables(supabase, parsed.data, auth.userId);
    }
    if (body?.action === 'update_conges') {
      const parsed = updateCongesSchema.safeParse(body);
      if (!parsed.success) return json({ error: 'Invalid payload', details: parsed.error.flatten().fieldErrors }, 400);
      return await handleUpdateConges(supabase, parsed.data);
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('API error:', e);
    return json({ error: 'Internal server error' }, 500);
  }
};

async function handleGenerate(
  supabase: SupabaseClient,
  input: z.infer<typeof generateSchema>,
  userId: string
) {
  const settings = await loadSettings(supabase);
  const { start, end } = periodBounds(input.year, input.month);

  let query = supabase
    .from('employee_payroll_profiles')
    .select('*, employee:career_employees(id, first_name, middle_name, last_name, email, address, city, worker_id, job_title, department, start_date, contract_type, status)')
    .eq('active', true);
  if (input.employee_ids?.length) query = query.in('employee_id', input.employee_ids);
  const { data: profiles, error: profErr } = await query;
  if (profErr) throw profErr;
  if (!profiles?.length) return json({ error: 'Aucun profil de paie actif trouvé' }, 404);

  const results: Array<{ employee_id: string; matricule: string; slip_id?: string; status: string; error?: string; warnings?: string[] }> = [];

  for (const profile of profiles) {
    const employee = profile.employee;
    if (!employee) {
      results.push({ employee_id: profile.employee_id, matricule: profile.matricule, status: 'error', error: 'Employé introuvable' });
      continue;
    }

    // A validated slip for this period is immutable — skip it.
    const { data: existing } = await supabase
      .from('payroll_slips')
      .select('id, status, conges, variables')
      .eq('employee_id', profile.employee_id)
      .eq('period_year', input.year)
      .eq('period_month', input.month)
      .maybeSingle();
    if (existing?.status === 'validated') {
      results.push({ employee_id: profile.employee_id, matricule: profile.matricule, slip_id: existing.id, status: 'skipped_validated' });
      continue;
    }

    const seniorityDate = profile.seniority_date || employee.start_date;
    const anciennete = seniorityDate
      ? computeAnciennete(new Date(`${seniorityDate}T00:00:00`), new Date(`${end}T00:00:00`))
      : null;
    const rules = normalizeRules(settings.rules);
    const minimum = minimumMonthlyFor(profile.bareme_id, profile.category, rules.smig_monthly);
    // Variables saisies sur le brouillon (jours, heures sup., primes, avances) :
    // conservées quand le mois est régénéré.
    const variables = ((existing as any)?.variables || {}) as z.infer<typeof variablesSchema>;

    const computed = computePayslip({
      profile: {
        baseSalary: Number(profile.base_salary),
        sursalaire: Number(profile.sursalaire),
        transportAllowance: Number(profile.transport_allowance),
        partsIgr: Number(profile.parts_igr),
        cmuDependents: profile.cmu_dependents,
        extraLines: profile.extra_lines || [],
        payBasis: profile.salary_type || 'Mensuel',
        unitRate: Number(profile.unit_rate || 0),
        monthlyHours: Number(profile.monthly_hours || 0) || undefined,
        seniorityYears: anciennete?.years || 0,
        primeAnciennete: profile.prime_anciennete !== false,
        minimumMonthly: minimum?.monthlyMinimum ?? null,
      },
      rules,
      variables,
    });

    // Année row = prior VALIDATED slips of the same year + this one.
    const { data: priorSlips, error: priorErr } = await supabase
      .from('payroll_slips')
      .select('totals, period_month')
      .eq('employee_id', profile.employee_id)
      .eq('period_year', input.year)
      .eq('status', 'validated')
      .lt('period_month', input.month);
    if (priorErr) throw priorErr;
    const cumuls = computeCumuls(computed, (priorSlips || []).map((s) => ({ totals: s.totals })));

    // Congé taken this period is admin-entered on the slip itself (see the
    // "Congés" editor on the slip view) — preserve it across regeneration of
    // a draft rather than resetting it to zero. `_conge_pris_periode` and
    // `_jours_fiscaux_seed` are internal bookkeeping (raw admin input),
    // distinct from the displayed cumulative `conge_pris` / `jours_fiscaux`.
    const existingConges = (existing as any)?.conges as
      | { _conge_pris_periode?: number; _jours_fiscaux_seed?: number | null; jours_acquis?: number; dates?: { du: string; au: string }[] }
      | undefined;

    // Balance/cumuls/jours-fiscaux carry forward from the last VALIDATED
    // slip of this employee (any prior period), the same way the Année
    // cumuls carry forward.
    const { data: lastValidated, error: lastValidatedErr } = await supabase
      .from('payroll_slips')
      .select('conges, period_year, period_month')
      .eq('employee_id', profile.employee_id)
      .eq('status', 'validated')
      .or(`period_year.lt.${input.year},and(period_year.eq.${input.year},period_month.lt.${input.month})`)
      .order('period_year', { ascending: false })
      .order('period_month', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastValidatedErr) throw lastValidatedErr;
    const previousSolde = Number((lastValidated?.conges as any)?.solde || 0);
    const previousCongePris = Number((lastValidated?.conges as any)?.conge_pris || 0);
    const previousJoursFiscaux = (lastValidated?.conges as any)?.jours_fiscaux ?? null;

    const joursPrisPeriode = Number(existingConges?._conge_pris_periode || 0);
    const joursFiscauxSeed = existingConges?._jours_fiscaux_seed ?? null;

    const conges: any = computeConges({
      previousSolde,
      previousCongePris,
      previousJoursFiscaux,
      joursPrisPeriode,
      joursAcquisManuel: Number(existingConges?.jours_acquis || 0),
      dates: existingConges?.dates || [],
      // Congés acquis au prorata des jours payés (absences non payées).
      prorata: (profile.salary_type || 'Mensuel') === 'Mensuel' && variables.days_worked != null ? Math.min(1, variables.days_worked / 30) : 1,
      seedJoursFiscaux: joursFiscauxSeed,
    });
    conges._conge_pris_periode = joursPrisPeriode;
    conges._jours_fiscaux_seed = joursFiscauxSeed;

    const profileSnapshot = {
      matricule: profile.matricule,
      base_salary: Number(profile.base_salary),
      sursalaire: Number(profile.sursalaire),
      transport_allowance: Number(profile.transport_allowance),
      parts_igr: Number(profile.parts_igr),
      cmu_dependents: profile.cmu_dependents,
      employee_cnps_number: profile.employee_cnps_number,
      bank_account: profile.bank_account,
      category: profile.category,
      grade: profile.grade,
      salary_type: profile.salary_type,
      payment_method: profile.payment_method,
      bareme_id: profile.bareme_id || null,
      category_minimum: minimum?.monthlyMinimum ?? null,
      marital_status: profile.marital_status || null,
      children_count: profile.children_count ?? 0,
      unit_rate: Number(profile.unit_rate || 0),
      monthly_hours: Number(profile.monthly_hours || 0) || null,
      seniority_date: seniorityDate,
      anciennete_label: anciennete?.label || null,
      employee: {
        id: employee.id,
        full_name: [employee.last_name, employee.first_name, employee.middle_name].filter(Boolean).join(' ').toUpperCase(),
        email: employee.email,
        address: [employee.address, employee.city].filter(Boolean).join(' '),
        worker_id: employee.worker_id,
        job_title: employee.job_title,
        department: employee.department,
        start_date: employee.start_date,
        contract_type: employee.contract_type,
      },
    };

    const row = {
      employee_id: profile.employee_id,
      period_year: input.year,
      period_month: input.month,
      period_start: start,
      period_end: end,
      payment_date: end,
      profile_snapshot: profileSnapshot,
      rules_snapshot: rules,
      company_snapshot: {
        cnps_number: settings.company_cnps_number,
        contribuable_number: settings.company_contribuable_number,
        logo_url: settings.logo_url || null,
      },
      lines: computed.lines,
      totals: computed.totals,
      cumuls,
      conges,
      variables,
      warnings: computed.warnings,
      status: 'draft',
      created_by: userId,
    };

    let slipId = existing?.id;
    if (existing) {
      const { error } = await supabase.from('payroll_slips').update(row).eq('id', existing.id);
      if (error) {
        results.push({ employee_id: profile.employee_id, matricule: profile.matricule, status: 'error', error: error.message });
        continue;
      }
    } else {
      const { data: inserted, error } = await supabase.from('payroll_slips').insert(row).select('id').single();
      if (error) {
        results.push({ employee_id: profile.employee_id, matricule: profile.matricule, status: 'error', error: error.message });
        continue;
      }
      slipId = inserted.id;
    }
    results.push({ employee_id: profile.employee_id, matricule: profile.matricule, slip_id: slipId, status: existing ? 'regenerated' : 'generated', warnings: computed.warnings });
  }

  return json({ results });
}

// Save the month's variable elements on a DRAFT slip, then recompute it with
// the employee's current profile (same path as « Générer »).
async function handleUpdateVariables(
  supabase: SupabaseClient,
  input: z.infer<typeof updateVariablesSchema>,
  userId: string
) {
  const { data: slip, error: readErr } = await supabase
    .from('payroll_slips')
    .select('id, status, employee_id, period_year, period_month')
    .eq('id', input.slip_id)
    .single();
  if (readErr || !slip) return json({ error: 'Bulletin introuvable' }, 404);
  if (slip.status === 'validated') return json({ error: 'Un bulletin validé est immuable' }, 409);

  const { error: updateErr } = await supabase.from('payroll_slips').update({ variables: input.variables }).eq('id', slip.id);
  if (updateErr) throw updateErr;

  const res = await handleGenerate(supabase, { action: 'generate', year: slip.period_year, month: slip.period_month, employee_ids: [slip.employee_id] }, userId);
  const data = await res.json();
  const result = (data.results || [])[0];
  if (!res.ok || !result || result.status === 'error') {
    return json({ error: result?.error || data.error || 'Recalcul impossible (profil de paie inactif ?)' }, res.ok ? 400 : res.status);
  }
  return json({ success: true, warnings: result.warnings || [] });
}

async function handleValidate(supabase: SupabaseClient, slipIds: string[]) {
  const results: Array<{ slip_id: string; status: string; error?: string }> = [];

  for (const slipId of slipIds) {
    const { data: slip, error: readErr } = await supabase
      .from('payroll_slips')
      .select('id, status, period_year, period_month, employee_id, profile_snapshot')
      .eq('id', slipId)
      .single();
    if (readErr || !slip) {
      results.push({ slip_id: slipId, status: 'error', error: 'Bulletin introuvable' });
      continue;
    }
    if (slip.status === 'validated') {
      results.push({ slip_id: slipId, status: 'already_validated' });
      continue;
    }

    const { error: updateErr } = await supabase
      .from('payroll_slips')
      .update({ status: 'validated', validated_at: new Date().toISOString() })
      .eq('id', slipId);
    if (updateErr) {
      results.push({ slip_id: slipId, status: 'error', error: updateErr.message });
      continue;
    }

    await sendPayslipEmail(supabase, slip).catch((e) => console.error('Payslip email failed:', e));
    results.push({ slip_id: slipId, status: 'validated' });
  }

  return json({ results });
}

// Update the admin-entered "congé pris" / dates on a DRAFT slip and
// recompute the balance. Validated slips are immutable (DB trigger blocks
// it too) — regenerate the period after deleting the slip if it's wrong.
async function handleUpdateConges(supabase: SupabaseClient, input: z.infer<typeof updateCongesSchema>) {
  const { data: slip, error: readErr } = await supabase
    .from('payroll_slips')
    .select('id, status, employee_id, period_year, period_month')
    .eq('id', input.slip_id)
    .single();
  if (readErr || !slip) return json({ error: 'Bulletin introuvable' }, 404);
  if (slip.status === 'validated') return json({ error: 'Un bulletin validé est immuable' }, 409);

  const { data: lastValidated, error: lastValidatedErr } = await supabase
    .from('payroll_slips')
    .select('conges')
    .eq('employee_id', slip.employee_id)
    .eq('status', 'validated')
    .or(`period_year.lt.${slip.period_year},and(period_year.eq.${slip.period_year},period_month.lt.${slip.period_month})`)
    .order('period_year', { ascending: false })
    .order('period_month', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lastValidatedErr) throw lastValidatedErr;
  const previousSolde = Number((lastValidated?.conges as any)?.solde || 0);
  const previousCongePris = Number((lastValidated?.conges as any)?.conge_pris || 0);
  const previousJoursFiscaux = (lastValidated?.conges as any)?.jours_fiscaux ?? null;

  const conges: any = computeConges({
    previousSolde,
    previousCongePris,
    previousJoursFiscaux,
    joursPrisPeriode: input.jours_pris,
    joursAcquisManuel: input.jours_acquis_manuel,
    dates: input.dates,
    prorata: 1,
    seedJoursFiscaux: input.jours_fiscaux_seed ?? null,
  });
  conges._conge_pris_periode = input.jours_pris;
  conges._jours_fiscaux_seed = input.jours_fiscaux_seed ?? null;

  const { error: updateErr } = await supabase.from('payroll_slips').update({ conges }).eq('id', input.slip_id);
  if (updateErr) throw updateErr;
  return json({ success: true, conges });
}

async function sendPayslipEmail(
  supabase: SupabaseClient,
  slip: { employee_id: string; period_year: number; period_month: number; profile_snapshot: any }
) {
  const resendKey = import.meta.env.RESEND_API_KEY;
  if (!resendKey) return;

  const { data: employee } = await supabase
    .from('career_employees')
    .select('first_name, last_name, email')
    .eq('id', slip.employee_id)
    .single();
  if (!employee?.email) return;

  const periodLabel = `${monthNameFr(slip.period_month)} ${slip.period_year}`;
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f4f6f4;font-family:Arial,sans-serif">
  <div style="max-width:600px;margin:32px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08)">
    <div style="background:linear-gradient(135deg,#194642,#2a5e59);padding:28px 32px;text-align:center">
      <h1 style="color:#ffffff;margin:0;font-size:22px;font-weight:700">Bulletin de paie disponible</h1>
      <p style="color:rgba(255,255,255,0.8);margin:8px 0 0;font-size:14px">Période : ${periodLabel}</p>
    </div>
    <div style="padding:32px">
      <p style="color:#333;font-size:15px;margin:0 0 20px">Bonjour <strong>${employee.first_name} ${employee.last_name}</strong>,</p>
      <p style="color:#555;font-size:14px;line-height:1.6;margin:0 0 24px">
        Votre bulletin de paie du mois de <strong>${periodLabel}</strong> est disponible.
        Connectez-vous à votre portail employé pour le consulter, le télécharger ou l'imprimer.
      </p>
      <div style="text-align:center;margin:0 0 24px">
        <a href="${SITE_URL}/careers/portal/"
           style="display:inline-block;background:#194642;color:#ffffff;font-weight:700;font-size:14px;padding:14px 28px;border-radius:8px;text-decoration:none">
          Consulter mon bulletin de paie
        </a>
      </div>
      <p style="color:#555;font-size:13px;line-height:1.6;margin:0">
        Pour toute question, contactez le service RH :
        <a href="mailto:farms@arbrebio.com" style="color:#194642">farms@arbrebio.com</a>.
      </p>
    </div>
    <div style="background:#f8f8f8;padding:16px 32px;text-align:center;border-top:1px solid #eee">
      <p style="color:#aaa;font-size:12px;margin:0">© ${new Date().getFullYear()} Arbre Bio Africa · <a href="${SITE_URL}" style="color:#194642;text-decoration:none">arbrebio.com</a></p>
    </div>
  </div>
</body></html>`;

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM_ADDRESS,
      to: [employee.email],
      subject: `Votre bulletin de paie — ${periodLabel}`,
      html,
    }),
  });
}

// DELETE — admin-only. Drafts and validated slips can both be deleted (e.g. to
// fix a mistake and regenerate); the DB trigger still blocks any UPDATE of a
// validated slip, only DELETE is allowed. Deleting removes the slip from the
// employee's payroll portal immediately (it's read live from this table).
export const DELETE: APIRoute = async ({ request }) => {
  const auth = await requireHrAccess(request, 'payroll');
  if (!auth.ok) return auth.response;
  try {
    const supabase = getSupabase();
    const { id } = await request.json();
    if (!id) return json({ error: 'id required' }, 400);
    const { data, error } = await supabase.from('payroll_slips').delete().eq('id', id).select('id, status').maybeSingle();
    if (error) throw error;
    if (!data) return json({ error: 'Bulletin introuvable' }, 404);
    return json({ success: true, status: data.status });
  } catch (e) {
    console.error('API error:', e);
    return json({ error: 'Internal server error' }, 500);
  }
};
