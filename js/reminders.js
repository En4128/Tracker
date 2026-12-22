// =============================================================================
// PAGE 3 — TRACKER REMINDERS (Schedule Date/Time/Minutes + Email & Live Alerts)
// =============================================================================
(function () {
  'use strict';

  const {
    todayISO,
    parseISODateLocal,
    timeToMinutes,
    trimTimeSeconds,
    escapeHtml,
    showError,
    showSuccess,
    confirmAction
  } = window.TrackerUtils;

  const { getClient, getCurrentUser } = window.TrackerAuth;

  const VALID_TRACKERS = ['Both', 'Meetings', 'Work Log'];
  const VALID_REPEATS = ['once', 'daily', 'weekdays', 'weekly'];
  const REPEAT_LABELS = {
    once: 'One-time',
    daily: 'Daily',
    weekdays: 'Weekdays',
    weekly: 'Weekly'
  };

  let reminders = [];
  let editingId = null;
  let watcherTimer = null;
  const firedInSession = new Set();

  function defaultReminderTime() {
    const d = new Date(Date.now() + 30 * 60000);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function computeFireDate(dateStr, timeStr, leadMinsRaw) {
    const baseDate = parseISODateLocal(dateStr);
    const mins = timeToMinutes(timeStr);
    const lead = Number(leadMinsRaw);

    if (!baseDate) return { error: 'Please select a valid Date.' };
    if (mins === null) return { error: 'Please enter a valid Time (HH:MM).' };
    if (Number.isNaN(lead) || !Number.isInteger(lead) || lead < 0 || lead > 1440) {
      return { error: 'Remind Before (min) must be a whole number between 0 and 1440.' };
    }

    const hour = Math.floor(mins / 60);
    const minute = mins % 60;
    const target = new Date(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      baseDate.getDate(),
      hour,
      minute,
      0,
      0
    );
    const fire = new Date(target.getTime() - lead * 60000);
    return { fire, target, lead, error: null };
  }

  function formatLocalDateTime(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '—';
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  }

  function updateFirePreview() {
    const dateStr = document.getElementById('r-date').value;
    const timeStr = document.getElementById('r-time').value;
    const leadVal = document.getElementById('r-lead-mins').value || '0';
    const previewEl = document.getElementById('r-fire-preview');

    const res = computeFireDate(dateStr, timeStr, leadVal);
    if (res.error) {
      previewEl.textContent = '—';
      return;
    }
    const suffix = res.fire.getTime() <= Date.now() ? ' (Past)' : '';
    previewEl.textContent = `${formatLocalDateTime(res.fire)}${suffix}`;
  }

  function setFormError(msg) {
    const el = document.getElementById('r-form-error');
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function statusBadgeClass(status) {
    return 'badge-' + String(status || '').toLowerCase().replace(/\s+/g, '-');
  }

  function trackerLabel(type) {
    if (type === 'Meetings') return 'Meeting Tracker';
    if (type === 'Work Log') return 'Working Time Tracker';
    return 'Both Trackers';
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
  }

  function formatSchemaHint(err) {
    const msg = String((err && err.message) || err || '');
    if (msg.includes('public.reminders') || msg.includes('does not exist') || msg.includes('schema cache')) {
      return new Error('Reminders table is missing in Supabase. Run the updated supabase/schema.sql in Supabase SQL Editor first.');
    }
    return err;
  }

  async function loadReminders(session) {
    const emailInput = document.getElementById('r-email');
    const userEmail = (session && session.user && session.user.email) || (getCurrentUser() && getCurrentUser().email) || '';
    if (emailInput && !emailInput.value && userEmail) {
      emailInput.value = userEmail;
    }

    try {
      const client = getClient();
      const { data, error } = await client
        .from('reminders')
        .select('*')
        .order('remind_at', { ascending: true });

      if (error) throw error;
      reminders = data || [];
      renderTable();
      checkDueRemindersInBrowser();
    } catch (err) {
      showError(formatSchemaHint(err), 'Failed to load reminders');
    }
  }

  function renderNextReminderBadge() {
    const el = document.getElementById('r-next-badge');
    if (!el) return;
    const upcoming = reminders
      .filter((r) => r.status === 'Scheduled')
      .sort((a, b) => new Date(a.remind_at) - new Date(b.remind_at))[0];

    el.textContent = upcoming
      ? `Next: ${upcoming.title} at ${formatLocalDateTime(upcoming.remind_at)}`
      : 'No scheduled reminders';
  }

  function renderTable() {
    const tbody = document.getElementById('r-table-body');
    const filterStatus = document.getElementById('r-filter-status').value;
    renderNextReminderBadge();

    const rows = reminders.filter((r) => filterStatus === 'ALL' || r.status === filterStatus);

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" class="muted">No reminders scheduled yet.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((row) => {
        if (editingId === row.id) {
          const trackerOpts = VALID_TRACKERS.map(
            (t) => `<option value="${t}" ${row.tracker_type === t ? 'selected' : ''}>${escapeHtml(trackerLabel(t))}</option>`
          ).join('');
          const repeatOpts = VALID_REPEATS.map(
            (rp) => `<option value="${rp}" ${row.repeat_rule === rp ? 'selected' : ''}>${escapeHtml(REPEAT_LABELS[rp])}</option>`
          ).join('');

          return `
            <tr data-id="${escapeHtml(row.id)}">
              <td><input type="text" class="table-input" data-edit="title" value="${escapeHtml(row.title)}" /></td>
              <td><select class="table-input" data-edit="tracker_type">${trackerOpts}</select></td>
              <td><input type="date" class="table-input" data-edit="reminder_date" value="${escapeHtml(row.reminder_date)}" /></td>
              <td><input type="time" class="table-input" data-edit="reminder_time" value="${escapeHtml(trimTimeSeconds(row.reminder_time))}" /></td>
              <td><input type="number" min="0" max="1440" step="1" class="table-input" data-edit="lead_minutes" value="${escapeHtml(row.lead_minutes)}" /></td>
              <td class="muted">Auto</td>
              <td><select class="table-input" data-edit="repeat_rule">${repeatOpts}</select></td>
              <td><input type="email" class="table-input" data-edit="email" value="${escapeHtml(row.email)}" /></td>
              <td><span class="badge ${statusBadgeClass(row.status)}">${escapeHtml(row.status)}</span></td>
              <td class="col-actions">
                <div class="row-actions">
                  <button type="button" class="btn btn-primary btn-sm" data-action="save">Save</button>
                  <button type="button" class="btn btn-outline btn-sm" data-action="cancel">Cancel</button>
                </div>
              </td>
            </tr>
          `;
        }

        const isPaused = row.status === 'Paused';
        const toggleLabel = isPaused ? 'Resume' : 'Pause';
        const isDue = row.status === 'Scheduled' && new Date(row.remind_at).getTime() <= Date.now();
        const displayStatus = isDue ? 'Due (Pending)' : row.status;
        const badgeCls = isDue ? 'badge-pending' : statusBadgeClass(row.status);
        const errorHint = row.last_error ? ` title="${escapeHtml(row.last_error)}"` : '';

        return `
          <tr data-id="${escapeHtml(row.id)}">
            <td>
              <strong>${escapeHtml(row.title)}</strong>
              ${row.notes ? `<div class="muted small">${escapeHtml(row.notes)}</div>` : ''}
            </td>
            <td>${escapeHtml(trackerLabel(row.tracker_type))}</td>
            <td>${escapeHtml(row.reminder_date)}</td>
            <td>${escapeHtml(trimTimeSeconds(row.reminder_time))}</td>
            <td>${escapeHtml(row.lead_minutes)} min</td>
            <td>${escapeHtml(formatLocalDateTime(row.remind_at))}</td>
            <td>${escapeHtml(REPEAT_LABELS[row.repeat_rule] || row.repeat_rule)}</td>
            <td>${escapeHtml(row.email)}</td>
            <td><span class="badge ${badgeCls}"${errorHint}>${escapeHtml(displayStatus)}</span></td>
            <td class="col-actions">
              <div class="row-actions">
                <button type="button" class="btn btn-outline btn-sm" data-action="toggle">${toggleLabel}</button>
                <button type="button" class="btn btn-outline btn-sm" data-action="edit">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-action="delete">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  async function handleAddReminder(e) {
    e.preventDefault();
    setFormError('');

    const title = document.getElementById('r-title').value.trim();
    const trackerType = document.getElementById('r-tracker-type').value;
    const reminderDate = document.getElementById('r-date').value;
    const reminderTime = document.getElementById('r-time').value;
    const leadRaw = document.getElementById('r-lead-mins').value || '0';
    const repeatRule = document.getElementById('r-repeat').value;
    const email = document.getElementById('r-email').value.trim();
    const notes = document.getElementById('r-notes').value.trim();

    if (!title) {
      setFormError('Reminder Title is required.');
      return;
    }
    if (!VALID_TRACKERS.includes(trackerType)) {
      setFormError('Please select a valid Tracker.');
      return;
    }
    if (!VALID_REPEATS.includes(repeatRule)) {
      setFormError('Please select a valid Repeat option.');
      return;
    }
    if (!isValidEmail(email)) {
      setFormError('Please enter a valid recipient Email.');
      return;
    }

    const res = computeFireDate(reminderDate, reminderTime, leadRaw);
    if (res.error) {
      setFormError(res.error);
      return;
    }
    if (res.fire.getTime() <= Date.now()) {
      setFormError('Scheduled trigger time must be in the future. Adjust Date, Time, or Remind Before minutes.');
      return;
    }

    const user = getCurrentUser();
    if (!user) {
      setFormError('You must be signed in to save reminders.');
      return;
    }

    const btn = document.getElementById('r-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      const client = getClient();
      const payload = {
        user_id: user.id,
        email,
        tracker_type: trackerType,
        title,
        notes,
        reminder_date: reminderDate,
        reminder_time: reminderTime,
        lead_minutes: res.lead,
        remind_at: res.fire.toISOString(),
        repeat_rule: repeatRule,
        status: 'Scheduled',
        last_error: ''
      };

      const { data, error } = await client
        .from('reminders')
        .insert(payload)
        .select()
        .single();

      if (error) throw error;
      reminders.push(data);
      reminders.sort((a, b) => new Date(a.remind_at) - new Date(b.remind_at));
      renderTable();

      document.getElementById('r-notes').value = '';
      showSuccess(`Reminder scheduled for ${formatLocalDateTime(res.fire)} (${email}).`);
    } catch (err) {
      const friendly = formatSchemaHint(err);
      setFormError(friendly.message || 'Failed to save reminder.');
      showError(friendly, 'Save reminder failed');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Reminder';
    }
  }

  async function saveInlineEdit(tr) {
    const id = tr.dataset.id;
    const title = tr.querySelector('[data-edit="title"]').value.trim();
    const trackerType = tr.querySelector('[data-edit="tracker_type"]').value;
    const reminderDate = tr.querySelector('[data-edit="reminder_date"]').value;
    const reminderTime = tr.querySelector('[data-edit="reminder_time"]').value;
    const leadRaw = tr.querySelector('[data-edit="lead_minutes"]').value || '0';
    const repeatRule = tr.querySelector('[data-edit="repeat_rule"]').value;
    const email = tr.querySelector('[data-edit="email"]').value.trim();

    if (!title) {
      showError('Reminder Title is required.');
      return;
    }
    if (!isValidEmail(email)) {
      showError('Please enter a valid recipient Email.');
      return;
    }

    const res = computeFireDate(reminderDate, reminderTime, leadRaw);
    if (res.error) {
      showError(res.error);
      return;
    }
    if (res.fire.getTime() <= Date.now()) {
      showError('Scheduled trigger time must be in the future.');
      return;
    }

    try {
      const client = getClient();
      const { data, error } = await client
        .from('reminders')
        .update({
          title,
          tracker_type: trackerType,
          reminder_date: reminderDate,
          reminder_time: reminderTime,
          lead_minutes: res.lead,
          remind_at: res.fire.toISOString(),
          repeat_rule: repeatRule,
          email,
          status: 'Scheduled',
          last_error: ''
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      const idx = reminders.findIndex((r) => r.id === id);
      if (idx !== -1) reminders[idx] = data;
      reminders.sort((a, b) => new Date(a.remind_at) - new Date(b.remind_at));
      editingId = null;
      renderTable();
      showSuccess('Reminder updated.');
    } catch (err) {
      showError(formatSchemaHint(err), 'Update failed');
    }
  }

  async function togglePauseReminder(row) {
    const nextStatus = row.status === 'Paused' ? 'Scheduled' : 'Paused';
    if (nextStatus === 'Scheduled' && new Date(row.remind_at).getTime() <= Date.now()) {
      showError('This reminder time is already in the past. Edit its Date/Time before resuming.');
      return;
    }

    try {
      const client = getClient();
      const { data, error } = await client
        .from('reminders')
        .update({ status: nextStatus })
        .eq('id', row.id)
        .select()
        .single();

      if (error) throw error;
      const idx = reminders.findIndex((r) => r.id === row.id);
      if (idx !== -1) reminders[idx] = data;
      renderTable();
      showSuccess(nextStatus === 'Paused' ? 'Reminder paused.' : 'Reminder resumed.');
    } catch (err) {
      showError(formatSchemaHint(err), 'Status update failed');
    }
  }

  async function deleteReminder(row) {
    const ok = await confirmAction(
      `Delete reminder "${row.title}" scheduled for ${row.reminder_date} ${trimTimeSeconds(row.reminder_time)}?`
    );
    if (!ok) return;

    try {
      const client = getClient();
      const { error } = await client.from('reminders').delete().eq('id', row.id);
      if (error) throw error;
      reminders = reminders.filter((r) => r.id !== row.id);
      renderTable();
      showSuccess('Reminder deleted.');
    } catch (err) {
      showError(formatSchemaHint(err), 'Delete failed');
    }
  }

  function updateNotifyButtonState() {
    const btn = document.getElementById('r-enable-notify-btn');
    if (!btn) return;
    if (!('Notification' in window)) {
      btn.textContent = 'Browser Alerts Unsupported';
      btn.disabled = true;
      return;
    }
    if (Notification.permission === 'granted') {
      btn.textContent = 'Browser Alerts Enabled';
      btn.disabled = true;
    } else if (Notification.permission === 'denied') {
      btn.textContent = 'Alerts Blocked in Browser';
      btn.disabled = true;
    } else {
      btn.textContent = 'Enable Browser Alerts';
      btn.disabled = false;
    }
  }

  async function requestBrowserNotifications() {
    if (!('Notification' in window)) {
      showError('This browser does not support desktop/mobile web notifications.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      updateNotifyButtonState();
      if (perm === 'granted') {
        showSuccess('Browser alerts enabled. You will receive live notifications when this page is open.');
      } else {
        showError('Notification permission was not granted.');
      }
    } catch (err) {
      showError(err, 'Could not enable browser alerts');
    }
  }

  function checkDueRemindersInBrowser() {
    const now = Date.now();
    let hasNewlyDue = false;
    for (const r of reminders) {
      if (r.status !== 'Scheduled') continue;
      const fireMs = new Date(r.remind_at).getTime();
      const sessionKey = `${r.id}:${r.remind_at}`;
      if (!Number.isNaN(fireMs) && fireMs <= now && !firedInSession.has(sessionKey)) {
        firedInSession.add(sessionKey);
        hasNewlyDue = true;
        const msg = `Reminder: ${r.title} (${trackerLabel(r.tracker_type)})`;
        showSuccess(msg);

        if ('Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification('Office Work Tracker Reminder', {
              body: `${r.title} — Please update your ${trackerLabel(r.tracker_type)}.`
            });
          } catch {
            // Ignore browser Notification constructor errors
          }
        }
      }
    }

    if (hasNewlyDue) {
      renderTable();
      // If the optional Edge Function is deployed, trigger email delivery immediately.
      try {
        const client = getClient();
        client.functions
          .invoke('send-reminders', { body: { userOnly: true } })
          .then(({ data, error }) => {
            if (!error && data && Number(data.sent) > 0) {
              loadReminders();
            }
          })
          .catch(() => {});
      } catch {
        // Ignore if client/function is unavailable
      }
    }
  }

  async function dispatchDueEmailsNow() {
    const btn = document.getElementById('r-send-now-btn');
    btn.disabled = true;
    btn.textContent = 'Checking...';
    try {
      const client = getClient();
      const { data, error } = await client.functions.invoke('send-reminders', {
        body: { userOnly: true }
      });
      if (error) throw error;
      const sentCount = (data && Number(data.sent)) || 0;
      await loadReminders();
      showSuccess(
        sentCount > 0
          ? `Dispatched ${sentCount} reminder email(s).`
          : 'No due reminders ready to send right now.'
      );
    } catch {
      showError(
        'Edge Function "send-reminders" is not deployed yet. Scheduled emails are sent automatically by GitHub Actions (.github/workflows/reminders.yml) every 5 minutes once your mail secrets are set.'
      );
    } finally {
      btn.disabled = false;
      btn.textContent = 'Dispatch Due Emails';
    }
  }

  function bindEvents() {
    ['r-date', 'r-time', 'r-lead-mins'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateFirePreview);
      document.getElementById(id).addEventListener('change', updateFirePreview);
    });

    document.querySelectorAll('.r-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('r-title').value = btn.dataset.presetTitle || '';
        document.getElementById('r-tracker-type').value = btn.dataset.presetTracker || 'Both';
      });
    });

    document.getElementById('reminder-form').addEventListener('submit', handleAddReminder);
    document.getElementById('r-filter-status').addEventListener('change', renderTable);
    document.getElementById('r-enable-notify-btn').addEventListener('click', requestBrowserNotifications);
    document.getElementById('r-send-now-btn').addEventListener('click', dispatchDueEmailsNow);

    document.getElementById('r-table-body').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const tr = btn.closest('tr[data-id]');
      if (!tr) return;
      const row = reminders.find((r) => r.id === tr.dataset.id);
      if (!row) return;

      const action = btn.dataset.action;
      if (action === 'edit') {
        editingId = row.id;
        renderTable();
      } else if (action === 'cancel') {
        editingId = null;
        renderTable();
      } else if (action === 'save') {
        saveInlineEdit(tr);
      } else if (action === 'toggle') {
        togglePauseReminder(row);
      } else if (action === 'delete') {
        deleteReminder(row);
      }
    });
  }

  function init() {
    document.getElementById('r-date').value = todayISO();
    document.getElementById('r-time').value = defaultReminderTime();
    document.getElementById('r-lead-mins').value = '0';
    updateFirePreview();
    updateNotifyButtonState();
    bindEvents();

    if (!watcherTimer) {
      watcherTimer = setInterval(checkDueRemindersInBrowser, 20000);
    }
  }

  window.RemindersPage = {
    init,
    loadReminders
  };
})();
