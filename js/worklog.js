// =============================================================================
// PAGE 2 — WORKING TIME TRACKER
// =============================================================================
(function () {
  'use strict';

  const {
    todayISO,
    currentMonthISO,
    getWeekdayName,
    getWeekRange,
    timeToMinutes,
    trimTimeSeconds,
    roundHours,
    formatHoursDecimal,
    formatMinutesAsHours,
    escapeHtml,
    showError,
    showSuccess,
    confirmAction
  } = window.TrackerUtils;

  const {
    downloadCsv,
    downloadExcel,
    downloadPdf,
    parseImportFile,
    normalizeDateInput,
    normalizeTimeInput
  } = window.TrackerCSV;
  const { getClient, getCurrentUser } = window.TrackerAuth;

  const VALID_LOCATIONS = ['Office', 'WFH'];
  const VALID_STATUSES = ['Completed', 'In Progress', 'Pending', 'Cancelled', 'Deferred'];

  let worklogs = [];
  let sortAsc = false; // newest first
  let editingId = null;

  function computeMetrics(date, checkIn, checkOut, breakMinsRaw) {
    const day = getWeekdayName(date);
    const inMin = timeToMinutes(checkIn);
    const outMin = timeToMinutes(checkOut);
    const breakMinutes = Number(breakMinsRaw);

    if (!date || !day) return { error: 'Valid Date is required.' };
    if (inMin === null || outMin === null) return { error: 'Valid Check In and Check Out times are required.' };
    if (outMin <= inMin) return { error: 'Check Out must be after Check In.' };
    if (Number.isNaN(breakMinutes) || !Number.isInteger(breakMinutes) || breakMinutes < 0) {
      return { error: 'Break minutes must be a non-negative whole number.' };
    }

    const totalMinutes = outMin - inMin;
    if (breakMinutes > totalMinutes) {
      return { error: 'Break minutes cannot exceed total hours worked.' };
    }

    const totalHrs = roundHours(totalMinutes / 60);
    const netHrs = roundHours((totalMinutes - breakMinutes) / 60);

    return {
      day,
      breakMinutes,
      totalHrs,
      netHrs,
      error: null
    };
  }

  function updateFormPreviews() {
    const dateVal = document.getElementById('w-date').value;
    const checkIn = document.getElementById('w-check-in').value;
    const checkOut = document.getElementById('w-check-out').value;
    const breakMins = document.getElementById('w-break-mins').value || '0';

    document.getElementById('w-day-preview').textContent = getWeekdayName(dateVal) || '—';

    const inMin = timeToMinutes(checkIn);
    const outMin = timeToMinutes(checkOut);
    const totalEl = document.getElementById('w-total-hrs-preview');
    const netEl = document.getElementById('w-net-hrs-preview');

    if (inMin === null || outMin === null || outMin <= inMin) {
      totalEl.textContent = '—';
      netEl.textContent = '—';
      return;
    }

    const totalMinutes = outMin - inMin;
    const bMin = Number(breakMins);
    const totalHrs = roundHours(totalMinutes / 60);
    totalEl.textContent = `${formatHoursDecimal(totalHrs)} hrs`;

    if (Number.isNaN(bMin) || bMin < 0 || bMin > totalMinutes) {
      netEl.textContent = 'Invalid break';
    } else {
      const netHrs = roundHours((totalMinutes - bMin) / 60);
      netEl.textContent = `${formatHoursDecimal(netHrs)} hrs`;
    }
  }

  function setFormError(msg) {
    const el = document.getElementById('w-form-error');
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

  async function loadWorklog() {
    try {
      const client = getClient();
      const { data, error } = await client
        .from('work_log')
        .select('*')
        .order('date', { ascending: false })
        .order('check_in', { ascending: false });

      if (error) throw error;
      worklogs = data || [];
      renderAll();
    } catch (err) {
      showError(err, 'Failed to load work log');
    }
  }

  function getFilteredAndSortedWorklogs() {
    const filterLoc = document.getElementById('w-filter-location').value;
    const filterStatus = document.getElementById('w-filter-status').value;

    const filtered = worklogs.filter((row) => {
      if (filterLoc !== 'ALL' && row.location !== filterLoc) return false;
      if (filterStatus !== 'ALL' && row.status !== filterStatus) return false;
      return true;
    });

    filtered.sort((a, b) => {
      let cmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (cmp === 0) {
        cmp = String(a.check_in || '').localeCompare(String(b.check_in || ''));
      }
      return sortAsc ? cmp : -cmp;
    });

    return filtered;
  }

  function renderTable() {
    const tbody = document.getElementById('w-table-body');
    const sortInd = document.getElementById('w-sort-date');
    sortInd.textContent = sortAsc ? '↑' : '↓';

    const rows = getFilteredAndSortedWorklogs();
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="13" class="muted">No work log entries match the current filter.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((row) => {
        if (editingId === row.id) {
          const locOpts = VALID_LOCATIONS.map(
            (l) => `<option value="${l}"${l === row.location ? ' selected' : ''}>${l}</option>`
          ).join('');
          const statusOpts = VALID_STATUSES.map(
            (s) => `<option value="${s}"${s === row.status ? ' selected' : ''}>${s}</option>`
          ).join('');

          return `
            <tr data-id="${escapeHtml(row.id)}">
              <td><input type="date" class="table-input" data-edit="date" value="${escapeHtml(row.date)}" /></td>
              <td class="muted">Auto</td>
              <td><select class="table-input" data-edit="location">${locOpts}</select></td>
              <td><input type="time" class="table-input" data-edit="check_in" value="${escapeHtml(trimTimeSeconds(row.check_in))}" /></td>
              <td><input type="time" class="table-input" data-edit="check_out" value="${escapeHtml(trimTimeSeconds(row.check_out))}" /></td>
              <td><input type="number" min="0" step="1" class="table-input" data-edit="break_minutes" value="${escapeHtml(row.break_minutes)}" /></td>
              <td class="muted">Auto</td>
              <td class="muted">Auto</td>
              <td><input type="text" class="table-input" data-edit="task_title" value="${escapeHtml(row.task_title || '')}" /></td>
              <td><input type="text" class="table-input" data-edit="description" value="${escapeHtml(row.description || '')}" /></td>
              <td><select class="table-input" data-edit="status">${statusOpts}</select></td>
              <td><input type="text" class="table-input" data-edit="remarks" value="${escapeHtml(row.remarks || '')}" /></td>
              <td class="col-actions">
                <div class="row-actions">
                  <button type="button" class="btn btn-primary btn-sm" data-action="save">Save</button>
                  <button type="button" class="btn btn-outline btn-sm" data-action="cancel">Cancel</button>
                </div>
              </td>
            </tr>
          `;
        }

        const locBadge = row.location === 'Office' ? 'badge-office' : 'badge-wfh';
        return `
          <tr data-id="${escapeHtml(row.id)}">
            <td>${escapeHtml(row.date)}</td>
            <td>${escapeHtml(row.day)}</td>
            <td><span class="badge ${locBadge}">${escapeHtml(row.location)}</span></td>
            <td>${escapeHtml(trimTimeSeconds(row.check_in))}</td>
            <td>${escapeHtml(trimTimeSeconds(row.check_out))}</td>
            <td>${escapeHtml(row.break_minutes)}m</td>
            <td>${escapeHtml(formatHoursDecimal(row.total_hrs))}</td>
            <td><strong>${escapeHtml(formatHoursDecimal(row.net_hrs))}</strong></td>
            <td>${escapeHtml(row.task_title)}</td>
            <td>${escapeHtml(row.description || '')}</td>
            <td><span class="badge ${statusBadgeClass(row.status)}">${escapeHtml(row.status)}</span></td>
            <td>${escapeHtml(row.remarks || '')}</td>
            <td class="col-actions">
              <div class="row-actions">
                <button type="button" class="btn btn-outline btn-sm" data-action="edit">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-action="delete">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderWeeklySummary() {
    const pickDate = document.getElementById('w-weekly-date').value || todayISO();
    const range = getWeekRange(pickDate);
    document.getElementById('w-weekly-range-label').textContent = `${range.monday} to ${range.sunday}`;

    const tbody = document.getElementById('w-weekly-body');
    const tfoot = document.getElementById('w-weekly-foot');

    let sumOffice = 0;
    let sumWfh = 0;
    let sumBreakMins = 0;
    const weekStatusCounts = {};

    const rowsHtml = range.dates
      .map((dateStr) => {
        const dayName = getWeekdayName(dateStr);
        const dayEntries = worklogs.filter((w) => w.date === dateStr);

        let officeNet = 0;
        let wfhNet = 0;
        let breakMins = 0;
        const statusCounts = {};

        for (const e of dayEntries) {
          const net = Number(e.net_hrs) || 0;
          if (e.location === 'Office') officeNet += net;
          else if (e.location === 'WFH') wfhNet += net;
          breakMins += Number(e.break_minutes) || 0;
          statusCounts[e.status] = (statusCounts[e.status] || 0) + 1;
          weekStatusCounts[e.status] = (weekStatusCounts[e.status] || 0) + 1;
        }

        sumOffice += officeNet;
        sumWfh += wfhNet;
        sumBreakMins += breakMins;

        const combined = officeNet + wfhNet;
        const statusSummary = Object.entries(statusCounts)
          .map(([st, cnt]) => `${st}: ${cnt}`)
          .join(', ');

        return `
          <tr>
            <td>${escapeHtml(dayName)}</td>
            <td>${escapeHtml(dateStr)}</td>
            <td>${escapeHtml(formatHoursDecimal(officeNet))}</td>
            <td>${escapeHtml(formatHoursDecimal(wfhNet))}</td>
            <td><strong>${escapeHtml(formatHoursDecimal(combined))}</strong></td>
            <td>${escapeHtml(formatMinutesAsHours(breakMins))}</td>
            <td>${statusSummary ? escapeHtml(statusSummary) : '<span class="muted">—</span>'}</td>
          </tr>
        `;
      })
      .join('');

    const weekStatusSummary = Object.entries(weekStatusCounts)
      .map(([st, cnt]) => `${st}: ${cnt}`)
      .join(', ');

    tbody.innerHTML = rowsHtml;
    tfoot.innerHTML = `
      <tr>
        <td colspan="2">Weekly Total</td>
        <td>${escapeHtml(formatHoursDecimal(sumOffice))}</td>
        <td>${escapeHtml(formatHoursDecimal(sumWfh))}</td>
        <td>${escapeHtml(formatHoursDecimal(sumOffice + sumWfh))}</td>
        <td>${escapeHtml(formatMinutesAsHours(sumBreakMins))}</td>
        <td>${weekStatusSummary ? escapeHtml(weekStatusSummary) : '—'}</td>
      </tr>
    `;
  }

  function renderMonthlyReport() {
    const monthVal = document.getElementById('w-monthly-month').value || currentMonthISO();
    const tbody = document.getElementById('w-monthly-body');

    const monthEntries = worklogs.filter((w) => String(w.date || '').startsWith(monthVal));

    function computeGroupStats(entries) {
      const daysSet = new Set(entries.map((e) => e.date));
      const daysLogged = daysSet.size;
      const totalNetHrs = entries.reduce((acc, e) => acc + (Number(e.net_hrs) || 0), 0);
      const tasksCompleted = entries.filter((e) => e.status === 'Completed').length;
      const tasksPending = entries.filter((e) => e.status === 'Pending').length;
      const totalBreakHrs = entries.reduce((acc, e) => acc + (Number(e.break_minutes) || 0), 0) / 60;
      const avgNetPerDay = daysLogged > 0 ? totalNetHrs / daysLogged : 0;

      return {
        daysLogged,
        totalNetHrs,
        tasksCompleted,
        tasksPending,
        totalBreakHrs,
        avgNetPerDay
      };
    }

    const officeStats = computeGroupStats(monthEntries.filter((e) => e.location === 'Office'));
    const wfhStats = computeGroupStats(monthEntries.filter((e) => e.location === 'WFH'));
    const combinedStats = computeGroupStats(monthEntries);

    const kpis = [
      { label: 'Days Logged', key: 'daysLogged', fmt: (v) => String(v) },
      { label: 'Total Net Hours', key: 'totalNetHrs', fmt: formatHoursDecimal },
      { label: 'Tasks Completed', key: 'tasksCompleted', fmt: (v) => String(v) },
      { label: 'Tasks Pending', key: 'tasksPending', fmt: (v) => String(v) },
      { label: 'Total Break Hrs', key: 'totalBreakHrs', fmt: formatHoursDecimal },
      { label: 'Avg Net Hrs / Day', key: 'avgNetPerDay', fmt: formatHoursDecimal }
    ];

    tbody.innerHTML = kpis
      .map(
        (kpi) => `
        <tr>
          <td><strong>${escapeHtml(kpi.label)}</strong></td>
          <td>${escapeHtml(kpi.fmt(officeStats[kpi.key]))}</td>
          <td>${escapeHtml(kpi.fmt(wfhStats[kpi.key]))}</td>
          <td><strong>${escapeHtml(kpi.fmt(combinedStats[kpi.key]))}</strong></td>
        </tr>
      `
      )
      .join('');
  }

  function renderAll() {
    renderTable();
    renderWeeklySummary();
    renderMonthlyReport();
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    setFormError('');

    const date = document.getElementById('w-date').value;
    const location = document.getElementById('w-location').value;
    const checkIn = document.getElementById('w-check-in').value;
    const checkOut = document.getElementById('w-check-out').value;
    const breakRaw = document.getElementById('w-break-mins').value || '0';
    const taskTitle = document.getElementById('w-task-title').value.trim();
    const description = document.getElementById('w-description').value.trim();
    const status = document.getElementById('w-status').value;
    const remarks = document.getElementById('w-remarks').value.trim();

    if (!taskTitle) {
      setFormError('Task Title is required.');
      return;
    }

    const metrics = computeMetrics(date, checkIn, checkOut, breakRaw);
    if (metrics.error) {
      setFormError(metrics.error);
      return;
    }

    const btn = document.getElementById('w-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      const user = getCurrentUser();
      if (!user) throw new Error('You must be signed in.');

      const client = getClient();
      const { data, error } = await client
        .from('work_log')
        .insert({
          user_id: user.id,
          date,
          day: metrics.day,
          location,
          check_in: checkIn,
          check_out: checkOut,
          break_minutes: metrics.breakMinutes,
          total_hrs: metrics.totalHrs,
          net_hrs: metrics.netHrs,
          task_title: taskTitle,
          description,
          status,
          remarks
        })
        .select()
        .single();

      if (error) throw error;

      worklogs.unshift(data);
      document.getElementById('w-task-title').value = '';
      document.getElementById('w-description').value = '';
      document.getElementById('w-remarks').value = '';
      document.getElementById('w-weekly-date').value = date;
      document.getElementById('w-monthly-month').value = date.slice(0, 7);
      renderAll();
      showSuccess('Work log entry added.');
    } catch (err) {
      setFormError(err.message || 'Failed to save work log.');
      showError(err, 'Failed to add work log');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add Work Log';
    }
  }

  async function handleSaveEdit(tr, id) {
    const date = tr.querySelector('[data-edit="date"]').value;
    const location = tr.querySelector('[data-edit="location"]').value;
    const checkIn = tr.querySelector('[data-edit="check_in"]').value;
    const checkOut = tr.querySelector('[data-edit="check_out"]').value;
    const breakRaw = tr.querySelector('[data-edit="break_minutes"]').value || '0';
    const taskTitle = tr.querySelector('[data-edit="task_title"]').value.trim();
    const description = tr.querySelector('[data-edit="description"]').value.trim();
    const status = tr.querySelector('[data-edit="status"]').value;
    const remarks = tr.querySelector('[data-edit="remarks"]').value.trim();

    if (!taskTitle) {
      showError('Task Title is required.');
      return;
    }

    const metrics = computeMetrics(date, checkIn, checkOut, breakRaw);
    if (metrics.error) {
      showError(metrics.error);
      return;
    }

    try {
      const client = getClient();
      const { data, error } = await client
        .from('work_log')
        .update({
          date,
          day: metrics.day,
          location,
          check_in: checkIn,
          check_out: checkOut,
          break_minutes: metrics.breakMinutes,
          total_hrs: metrics.totalHrs,
          net_hrs: metrics.netHrs,
          task_title: taskTitle,
          description,
          status,
          remarks
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      const idx = worklogs.findIndex((w) => w.id === id);
      if (idx !== -1) worklogs[idx] = data;
      editingId = null;
      renderAll();
      showSuccess('Work log entry updated.');
    } catch (err) {
      showError(err, 'Failed to update work log');
    }
  }

  async function handleDelete(id) {
    const ok = await confirmAction(
      'Delete Work Log Entry',
      'Are you sure you want to permanently delete this work log entry?',
      'Delete'
    );
    if (!ok) return;

    try {
      const client = getClient();
      const { error } = await client.from('work_log').delete().eq('id', id);
      if (error) throw error;

      worklogs = worklogs.filter((w) => w.id !== id);
      if (editingId === id) editingId = null;
      renderAll();
      showSuccess('Work log entry deleted.');
    } catch (err) {
      showError(err, 'Failed to delete work log');
    }
  }

  function handleExport() {
    const format = document.getElementById('w-export-format').value;
    const rows = getFilteredAndSortedWorklogs();
    const headers = [
      'date',
      'day',
      'location',
      'check_in',
      'check_out',
      'break_minutes',
      'total_hrs',
      'net_hrs',
      'task_title',
      'description',
      'status',
      'remarks'
    ];
    const exportRows = rows.map((r) => [
      r.date,
      r.day,
      r.location,
      trimTimeSeconds(r.check_in),
      trimTimeSeconds(r.check_out),
      r.break_minutes,
      formatHoursDecimal(r.total_hrs),
      formatHoursDecimal(r.net_hrs),
      r.task_title,
      r.description || '',
      r.status,
      r.remarks || ''
    ]);

    try {
      const baseName = `work-log-${todayISO()}`;
      if (format === 'xlsx') {
        downloadExcel(`${baseName}.xlsx`, 'Work Log', headers, exportRows);
      } else if (format === 'pdf') {
        downloadPdf(`${baseName}.pdf`, 'Working Time Tracker Log', headers, exportRows);
      } else {
        downloadCsv(`${baseName}.csv`, headers, exportRows);
      }
    } catch (err) {
      showError(err, 'Export failed');
    }
  }

  async function handleImportFile(file) {
    if (!file) return;
    try {
      const expected = [
        'date',
        'day',
        'location',
        'check_in',
        'check_out',
        'break_minutes',
        'total_hrs',
        'net_hrs',
        'task_title',
        'description',
        'status',
        'remarks'
      ];
      const parsed = await parseImportFile(file, expected);
      if (parsed.length < 2) {
        showError('File must include a header row and at least one data row.');
        return;
      }

      const header = parsed[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
      const matchesHeader = expected.every((col, idx) => header[idx] === col);
      if (!matchesHeader) {
        showError(`Header must be: ${expected.join(', ')}`);
        return;
      }

      const user = getCurrentUser();
      if (!user) throw new Error('You must be signed in.');

      const toInsert = [];
      let skipped = 0;

      for (let i = 1; i < parsed.length; i++) {
        const cols = parsed[i];
        const date = normalizeDateInput(cols[0]);
        const location = (cols[2] || '').trim();
        const checkIn = normalizeTimeInput(cols[3]);
        const checkOut = normalizeTimeInput(cols[4]);
        const breakRaw = (cols[5] || '0').trim();
        const taskTitle = (cols[8] || '').trim();
        const description = (cols[9] || '').trim();
        const status = (cols[10] || '').trim();
        const remarks = (cols[11] || '').trim();

        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !VALID_LOCATIONS.includes(location) ||
          !VALID_STATUSES.includes(status) ||
          !taskTitle
        ) {
          skipped++;
          continue;
        }

        const metrics = computeMetrics(date, checkIn, checkOut, breakRaw);
        if (metrics.error) {
          skipped++;
          continue;
        }

        toInsert.push({
          user_id: user.id,
          date,
          day: metrics.day,
          location,
          check_in: checkIn,
          check_out: checkOut,
          break_minutes: metrics.breakMinutes,
          total_hrs: metrics.totalHrs,
          net_hrs: metrics.netHrs,
          task_title: taskTitle,
          description,
          status,
          remarks
        });
      }

      if (toInsert.length === 0) {
        showError(`No valid rows found to import (${skipped} skipped).`);
        return;
      }

      const client = getClient();
      const { data, error } = await client.from('work_log').insert(toInsert).select();
      if (error) throw error;

      worklogs = [...(data || []), ...worklogs];
      renderAll();
      showSuccess(`Imported ${toInsert.length} work log(s)${skipped ? ` (${skipped} invalid row(s) skipped)` : ''}.`);
    } catch (err) {
      showError(err, 'File import failed');
    }
  }

  function init() {
    const today = todayISO();
    document.getElementById('w-date').value = today;
    document.getElementById('w-weekly-date').value = today;
    document.getElementById('w-monthly-month').value = currentMonthISO();
    updateFormPreviews();

    ['w-date', 'w-check-in', 'w-check-out', 'w-break-mins'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateFormPreviews);
    });

    document.getElementById('worklog-form').addEventListener('submit', handleFormSubmit);

    document.getElementById('w-filter-location').addEventListener('change', renderTable);
    document.getElementById('w-filter-status').addEventListener('change', renderTable);
    document.querySelector('[data-w-sort="date"]').addEventListener('click', () => {
      sortAsc = !sortAsc;
      renderTable();
    });

    document.getElementById('w-weekly-date').addEventListener('change', renderWeeklySummary);
    document.getElementById('w-monthly-month').addEventListener('change', renderMonthlyReport);

    document.getElementById('w-table-body').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const tr = btn.closest('tr');
      const id = tr ? tr.dataset.id : null;
      if (!id) return;

      const action = btn.dataset.action;
      if (action === 'edit') {
        editingId = id;
        renderTable();
      } else if (action === 'cancel') {
        editingId = null;
        renderTable();
      } else if (action === 'save') {
        handleSaveEdit(tr, id);
      } else if (action === 'delete') {
        handleDelete(id);
      }
    });

    document.getElementById('w-export-btn').addEventListener('click', handleExport);
    document.getElementById('w-import-file').addEventListener('change', (e) => {
      const file = e.target.files[0];
      handleImportFile(file);
      e.target.value = '';
    });
  }

  window.WorklogPage = {
    init,
    loadWorklog
  };
})();
