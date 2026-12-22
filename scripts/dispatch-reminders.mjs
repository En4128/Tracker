#!/usr/bin/env node
// Dispatches due tracker reminders from Supabase `public.reminders` via
// Gmail/SMTP (nodemailer) or Resend HTTP API.
'use strict';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function addDaysISO(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function nextOccurrence(reminder) {
  const currentFire = new Date(reminder.remind_at);
  let daysToAdd = 1;
  if (reminder.repeat_rule === 'weekly') {
    daysToAdd = 7;
  } else if (reminder.repeat_rule === 'weekdays') {
    const day = currentFire.getUTCDay();
    daysToAdd = day === 5 ? 3 : day === 6 ? 2 : 1;
  }

  let nextFire = new Date(currentFire.getTime() + daysToAdd * 86400000);
  let nextDate = addDaysISO(reminder.reminder_date, daysToAdd);

  // If multiple periods elapsed while paused/offline, advance until in the future.
  const now = Date.now();
  while (nextFire.getTime() <= now) {
    const step = reminder.repeat_rule === 'weekly'
      ? 7
      : reminder.repeat_rule === 'weekdays'
        ? (nextFire.getUTCDay() === 5 ? 3 : nextFire.getUTCDay() === 6 ? 2 : 1)
        : 1;
    nextFire = new Date(nextFire.getTime() + step * 86400000);
    nextDate = addDaysISO(nextDate, step);
  }

  return { nextDate, nextRemindAt: nextFire.toISOString() };
}

function buildEmailContent(reminder, trackerUrl) {
  const trackerLabel =
    reminder.tracker_type === 'Meetings'
      ? 'Meeting Tracker'
      : reminder.tracker_type === 'Work Log'
        ? 'Working Time Tracker'
        : 'Meeting & Working Time Trackers';

  const subject = `[Office Work Tracker] Reminder: ${reminder.title}`;
  const timeShort = String(reminder.reminder_time || '').slice(0, 5);
  const linkLine = trackerUrl ? `\nOpen Tracker: ${trackerUrl}\n` : '';
  const notesLine = reminder.notes ? `\nNotes: ${reminder.notes}\n` : '';

  const text = [
    `Hi,`,
    ``,
    `This is your scheduled reminder to update your ${trackerLabel}.`,
    ``,
    `Reminder: ${reminder.title}`,
    `Date & Time: ${reminder.reminder_date} at ${timeShort}`,
    notesLine.trim(),
    linkLine.trim(),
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
        <h2 style="margin:0 0 12px; font-size:20px; color:#2c3831;">${escapeHtml(reminder.title)}</h2>
        <p style="margin:0 0 14px; line-height:1.5; color:#4f5b53;">
          It's time to update your <strong>${escapeHtml(trackerLabel)}</strong>.
        </p>
        <div style="background:#f3ede2; border:1px solid #e3dacb; border-radius:10px; padding:12px 14px; margin-bottom:16px; font-size:14px;">
          <div><strong>Scheduled:</strong> ${escapeHtml(reminder.reminder_date)} at ${escapeHtml(timeShort)}</div>
          ${reminder.notes ? `<div style="margin-top:6px;"><strong>Notes:</strong> ${escapeHtml(reminder.notes)}</div>` : ''}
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

async function createSender() {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();

  if (smtpUser && smtpPass) {
    const { default: nodemailer } = await import('nodemailer');
    const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
    const port = Number(process.env.SMTP_PORT || 465);
    const cleanPass = host.includes('gmail') ? smtpPass.replace(/\s+/g, '') : smtpPass;
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user: smtpUser, pass: cleanPass }
    });
    const from = (process.env.REMINDER_FROM_EMAIL || smtpUser).trim();
    return async ({ to, subject, text, html }) => {
      await transporter.sendMail({ from, to, subject, text, html });
    };
  }

  if (resendKey) {
    const from = (process.env.REMINDER_FROM_EMAIL || 'Office Work Tracker <onboarding@resend.dev>').trim();
    return async ({ to, subject, text, html }) => {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ from, to: [to], subject, text, html })
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Resend API ${res.status}: ${body}`);
      }
    };
  }

  return null;
}

async function main() {
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const trackerUrl = (process.env.TRACKER_URL || '').trim();

  if (!supabaseUrl || !serviceKey) {
    console.error(
      'Missing Supabase secrets:',
      [!supabaseUrl && 'SUPABASE_URL', !serviceKey && 'SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean).join(', ')
    );
    process.exit(1);
  }

  const sendMail = await createSender();
  if (!sendMail) {
    console.error('Missing email secrets: set SMTP_USER + SMTP_PASS (Gmail App Password) or RESEND_API_KEY in GitHub Secrets.');
    process.exit(1);
  }

  const headers = {
    apikey: serviceKey,
    'Content-Type': 'application/json'
  };
  // Legacy service_role keys are JWTs and use Bearer auth; new sb_secret_ keys use apikey only.
  if (!serviceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }

  const nowIso = new Date().toISOString();
  const queryUrl = `${supabaseUrl}/rest/v1/reminders?select=*&status=eq.Scheduled&remind_at=lte.${encodeURIComponent(nowIso)}&order=remind_at.asc`;
  const res = await fetch(queryUrl, { headers });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed querying due reminders (${res.status}): ${txt}`);
  }

  const due = await res.json();
  console.log(`Found ${due.length} due reminder(s).`);

  for (const reminder of due) {
    const emailPayload = buildEmailContent(reminder, trackerUrl);
    try {
      await sendMail({
        to: reminder.email,
        subject: emailPayload.subject,
        text: emailPayload.text,
        html: emailPayload.html
      });

      const patch =
        reminder.repeat_rule === 'once'
          ? { status: 'Sent', last_sent_at: nowIso, last_error: '' }
          : (() => {
              const next = nextOccurrence(reminder);
              return {
                reminder_date: next.nextDate,
                remind_at: next.nextRemindAt,
                status: 'Scheduled',
                last_sent_at: nowIso,
                last_error: ''
              };
            })();

      const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/reminders?id=eq.${encodeURIComponent(reminder.id)}`,
        { method: 'PATCH', headers, body: JSON.stringify(patch) }
      );
      if (!patchRes.ok) {
        console.error(`Sent mail for ${reminder.id}, but failed updating status:`, await patchRes.text());
      } else {
        console.log(`Sent reminder ${reminder.id} -> ${reminder.email}`);
      }
    } catch (err) {
      console.error(`Failed sending reminder ${reminder.id}:`, err.message);
      await fetch(
        `${supabaseUrl}/rest/v1/reminders?id=eq.${encodeURIComponent(reminder.id)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            status: reminder.repeat_rule === 'once' ? 'Failed' : 'Scheduled',
            last_error: String(err.message || err).slice(0, 500)
          })
        }
      );
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
