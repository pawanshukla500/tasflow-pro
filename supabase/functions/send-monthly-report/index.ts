// Cron-driven monthly report for Managing Directors and System Admins via branded transactional pipeline.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { istToday } from '../_shared/ist.ts'
import { dispatchTransactionalEmail } from '../_shared/dispatch-transactional-email.ts'
import { isInternalServiceRequest } from '../_shared/internal-auth.ts'

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  if (!await isInternalServiceRequest(req, serviceKey)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const supabase = createClient(supabaseUrl, serviceKey)

  // Previous calendar month in IST
  const today = istToday()
  const [y, m] = today.split('-').map(Number)
  const prevMonth = m === 1 ? 12 : m - 1
  const prevYear = m === 1 ? y - 1 : y
  const startIso = `${prevYear}-${String(prevMonth).padStart(2, '0')}-01T00:00:00+05:30`
  const endIso = `${y}-${String(m).padStart(2, '0')}-01T00:00:00+05:30`
  const monthLabel = new Date(startIso).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata', month: 'long', year: 'numeric',
  })
  const monthKey = `${prevYear}-${String(prevMonth).padStart(2, '0')}`

  // organization_id included so each recipient only sees their own tenant's
  // numbers — matches the scoping already used by send-weekly-pending-report
  // and send-daily-digest. (Previously this query had no org filter at all,
  // so an MD/System Admin in one organization received monthly totals that
  // silently included every other organization's tasks too.)
  const { data: tasks } = await supabase
    .from('tasks').select('id, status, department_id, completed_at, created_at, due_date, organization_id')
    .gte('created_at', new Date(startIso).toISOString()).lt('created_at', new Date(endIso).toISOString())

  const { data: roles } = await supabase
    .from('user_roles').select('user_id, role')
    .in('role', ['managing_director', 'system_admin'])
  const recipientIds = Array.from(new Set((roles || []).map((r) => r.user_id)))
  const { data: recipients } = await supabase
    .from('profiles').select('id, name, email, active, organization_id').in('id', recipientIds)

  const results = []
  for (const r of recipients || []) {
    if (!r.email || r.active === false) continue

    const { data: prefs } = await supabase
      .from('notification_preferences').select('monthly_report').eq('user_id', r.id).maybeSingle()
    if (prefs && prefs.monthly_report === false) continue

    const orgTasks = (tasks || []).filter((t) =>
      !r.organization_id || !t.organization_id || t.organization_id === r.organization_id
    )
    const totalTasks = orgTasks.length
    const completedTasks = orgTasks.filter((t) => t.status === 'done').length
    const overdueTasks = orgTasks.filter((t) =>
      t.status !== 'done' && t.due_date && t.due_date < today
    ).length
    const completionPct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0

    // Week-by-week created vs completed chart buckets (Days 1-7, 8-14, 15-21, 22-31)
    const buckets = [
      { dateLabel: 'Week 1', primary: 0, secondary: 0 },
      { dateLabel: 'Week 2', primary: 0, secondary: 0 },
      { dateLabel: 'Week 3', primary: 0, secondary: 0 },
      { dateLabel: 'Week 4+', primary: 0, secondary: 0 },
    ]
    for (const t of orgTasks) {
      if (t.created_at) {
        const day = Math.min(31, Math.max(1, Number(t.created_at.slice(8, 10)) || 1))
        buckets[Math.min(3, Math.floor((day - 1) / 7))].primary++
      }
      if (t.status === 'done' && t.completed_at) {
        const day = Math.min(31, Math.max(1, Number(t.completed_at.slice(8, 10)) || 1))
        buckets[Math.min(3, Math.floor((day - 1) / 7))].secondary++
      }
    }

    const dispatch = await dispatchTransactionalEmail({
      supabaseUrl,
      serviceRoleKey: serviceKey,
      templateName: 'monthly-report',
      recipientEmail: r.email,
      idempotencyKey: `monthly-report-${r.id}-${monthKey}`,
      templateData: {
        recipientName: r.name,
        monthLabel,
        totalTasks,
        completedTasks,
        overdueTasks,
        completionPct,
        weeklyTrend: buckets,
      },
    })
    results.push({
      user: r.email,
      ok: dispatch.status === 'sent' || dispatch.status === 'deduped',
      error: dispatch.status === 'sent' || dispatch.status === 'deduped' ? undefined : (dispatch.reason || dispatch.status),
    })
  }

  return new Response(JSON.stringify({ ok: true, month: monthLabel, recipients: results }), {
    status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
})
