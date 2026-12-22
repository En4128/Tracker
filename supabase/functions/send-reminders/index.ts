// Supabase Edge Function: send-reminders
// Deploy with: supabase functions deploy send-reminders
// Set secrets: supabase secrets set RESEND_API_KEY=re_xxx REMINDER_FROM_EMAIL="Tracker <onboarding@resend.dev>" TRACKER_URL="https://<user>.github.io/<repo>/"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

function addDaysISO(dateStr: string, days: number): string {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function nextOccurrence(reminder: { remind_at: string; reminder_date: string; repeat_rule: string }) {
  let fire = new Date(reminder.remind_at);
  let date = reminder.reminder_date;
  const now = Date.now();
  do {
    const step =
      reminder.repeat_rule === 'weekly'
        ? 7
        : reminder.repeat_rule === 'weekdays'
          ? (fire.getUTCDay() === 5 ? 3 : fire.getUTCDay() === 6 ? 2 : 1)
          : 1;
    fire = new Date(fire.getTime() + step * 86400000);
    date = addDaysISO(date, step);
  } while (fire.getTime() <= now);
  return { nextDate: date, nextRemindAt: fire.toISOString() };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
    const fromEmail = Deno.env.get('REMINDER_FROM_EMAIL') ?? 'Office Work Tracker <onboarding@resend.dev>';
    const trackerUrl = Deno.env.get('TRACKER_URL') ?? '';

    if (!supabaseUrl || !serviceKey || !resendKey) {
      return new Response(
        JSON.stringify({ error: 'Missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or RESEND_API_KEY.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const admin = createClient(supabaseUrl, serviceKey);

    let filterUserId: string | null = null;
    const body = await req.json().catch(() => ({}));
    if (body && body.userOnly) {
      const authHeader = req.headers.get('Authorization') ?? '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (token) {
        const { data: userRes } = await admin.auth.getUser(token);
        filterUserId = userRes?.user?.id ?? null;
      }
    }

    const nowIso = new Date().toISOString();
    let query = admin
      .from('reminders')
      .select('*')
      .eq('status', 'Scheduled')
      .lte('remind_at', nowIso)
      .order('remind_at', { ascending: true });

    if (filterUserId) {
      query = query.eq('user_id', filterUserId);
    }

    const { data: due, error } = await query;
    if (error) throw error;

    let sent = 0;
    for (const r of due ?? []) {
      const timeShort = String(r.reminder_time || '').slice(0, 5);
      const text = [
        `Reminder: ${r.title}`,
        `Tracker: ${r.tracker_type}`,
        `Scheduled: ${r.reminder_date} at ${timeShort}`,
        r.notes ? `Notes: ${r.notes}` : '',
        trackerUrl ? `Open Tracker: ${trackerUrl}` : ''
      ].filter(Boolean).join('\n');

      const emailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [r.email],
          subject: `[Office Work Tracker] Reminder: ${r.title}`,
          text
        })
      });

      if (!emailRes.ok) {
        const errTxt = await emailRes.text();
        await admin
          .from('reminders')
          .update({
            status: r.repeat_rule === 'once' ? 'Failed' : 'Scheduled',
            last_error: errTxt.slice(0, 500)
          })
          .eq('id', r.id);
        continue;
      }

      sent += 1;
      if (r.repeat_rule === 'once') {
        await admin
          .from('reminders')
          .update({ status: 'Sent', last_sent_at: nowIso, last_error: '' })
          .eq('id', r.id);
      } else {
        const next = nextOccurrence(r);
        await admin
          .from('reminders')
          .update({
            reminder_date: next.nextDate,
            remind_at: next.nextRemindAt,
            status: 'Scheduled',
            last_sent_at: nowIso,
            last_error: ''
          })
          .eq('id', r.id);
      }
    }

    return new Response(JSON.stringify({ checked: (due ?? []).length, sent }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
