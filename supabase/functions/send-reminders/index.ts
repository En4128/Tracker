// Supabase Edge Function: send-reminders
// Supports Gmail/SMTP (SMTP_USER + SMTP_PASS) OR Resend (RESEND_API_KEY).
// Can be invoked from the UI ("Dispatch Due Emails") or scheduled every minute via Supabase pg_cron + pg_net.
// @ts-ignore Deno resolves URL imports at runtime
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
// @ts-ignore Deno resolves npm: specifiers at runtime
import nodemailer from 'npm:nodemailer@6';

interface DenoRuntime {
  serve: (handler: (req: Request) => Response | Promise<Response>) => void;
  env: { get: (key: string) => string | undefined };
}

const denoRuntime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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

function buildEmail(r: Record<string, string>, trackerUrl: string) {
  const trackerLabel =
    r.tracker_type === 'Meetings'
      ? 'Meeting Tracker'
      : r.tracker_type === 'Work Log'
        ? 'Working Time Tracker'
        : 'Meeting & Working Time Trackers';

  const timeShort = String(r.reminder_time || '').slice(0, 5);
  const subject = `[Office Work Tracker] Reminder: ${r.title}`;
  const text = [
    `Hi,`,
    ``,
    `This is your scheduled reminder to update your ${trackerLabel}.`,
    ``,
    `Reminder: ${r.title}`,
    `Date & Time: ${r.reminder_date} at ${timeShort}`,
    r.notes ? `Notes: ${r.notes}` : '',
    trackerUrl ? `Open Tracker: ${trackerUrl}` : '',
    ``,
    `— Office Work Tracker`
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#f6f2ea; padding:24px; color:#2c3831;">
      <div style="max-width:540px; margin:0 auto; background:#fffdf9; border:1px solid #e3dacb; border-radius:14px; padding:24px;">
        <div style="font-size:12px; font-weight:700; letter-spacing:0.08em; text-transform:uppercase; color:#c75b39; margin-bottom:6px;">
          Office Work Tracker Reminder
        </div>
        <h2 style="margin:0 0 12px; font-size:20px; color:#2c3831;">${escapeHtml(r.title)}</h2>
        <p style="margin:0 0 14px; line-height:1.5; color:#4f5b53;">
          It's time to update your <strong>${escapeHtml(trackerLabel)}</strong>.
        </p>
        <div style="background:#f3ede2; border:1px solid #e3dacb; border-radius:10px; padding:12px 14px; margin-bottom:16px; font-size:14px;">
          <div><strong>Scheduled:</strong> ${escapeHtml(r.reminder_date)} at ${escapeHtml(timeShort)}</div>
          ${r.notes ? `<div style="margin-top:6px;"><strong>Notes:</strong> ${escapeHtml(r.notes)}</div>` : ''}
        </div>
        ${
          trackerUrl
            ? `<a href="${escapeHtml(trackerUrl)}" style="display:inline-block; background:#2a6f5b; color:#ffffff; text-decoration:none; font-weight:600; padding:10px 18px; border-radius:8px;">Open Tracker</a>`
            : ''
        }
      </div>
    </div>
  `;

  return { subject, text, html };
}

denoRuntime.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = (denoRuntime.env.get('SUPABASE_URL') ?? '').trim();
    const serviceKey = (denoRuntime.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
    const smtpUser = (denoRuntime.env.get('SMTP_USER') ?? '').trim();
    const smtpPass = (denoRuntime.env.get('SMTP_PASS') ?? '').trim();
    const smtpHost = (denoRuntime.env.get('SMTP_HOST') ?? 'smtp.gmail.com').trim();
    const smtpPort = Number(denoRuntime.env.get('SMTP_PORT') ?? 465);
    const resendKey = (denoRuntime.env.get('RESEND_API_KEY') ?? '').trim();
    const trackerUrl = (denoRuntime.env.get('TRACKER_URL') ?? '').trim();

    if (!supabaseUrl || !serviceKey) {
      return new Response(
        JSON.stringify({ error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let sendMail: ((msg: { to: string; subject: string; text: string; html: string }) => Promise<void>) | null = null;

    if (smtpUser && smtpPass) {
      const cleanPass = smtpHost.includes('gmail') ? smtpPass.replace(/\s+/g, '') : smtpPass;
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: cleanPass }
      });
      const from = (denoRuntime.env.get('REMINDER_FROM_EMAIL') ?? smtpUser).trim();
      sendMail = async ({ to, subject, text, html }) => {
        await transporter.sendMail({ from, to, subject, text, html });
      };
    } else if (resendKey) {
      const from = (denoRuntime.env.get('REMINDER_FROM_EMAIL') ?? 'Office Work Tracker <onboarding@resend.dev>').trim();
      sendMail = async ({ to, subject, text, html }) => {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ from, to: [to], subject, text, html })
        });
        if (!res.ok) {
          throw new Error(`Resend API ${res.status}: ${await res.text()}`);
        }
      };
    }

    if (!sendMail) {
      return new Response(
        JSON.stringify({ error: 'Set SMTP_USER + SMTP_PASS or RESEND_API_KEY in Edge Function secrets.' }),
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
      const mail = buildEmail(r, trackerUrl);
      try {
        await sendMail({ to: r.email, subject: mail.subject, text: mail.text, html: mail.html });
      } catch (mailErr) {
        await admin
          .from('reminders')
          .update({
            status: r.repeat_rule === 'once' ? 'Failed' : 'Scheduled',
            last_error: String((mailErr as Error).message || mailErr).slice(0, 500)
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
