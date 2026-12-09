// =============================================================================
// PAGE 1 — MEETING TRACKER
// =============================================================================
(function () {
  'use strict';

  const {
    todayISO,
    getWeekRange,
    timeToMinutes,
    trimTimeSeconds,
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

  const DEFAULT_ACTIVITY_TYPES = [
    'Observations',
    'Meeting',
    'Discussion',
    'Ticket Migrations',
    'Asset Migration',
    'Migrations',
    'Documentation',
    'Configuration'
  ];
  const CUSTOM_TYPES_KEY = 'owt_custom_activity_types';
  const ADD_NEW_VALUE = '__ADD_NEW__';

  let meetings = [];
  let sortField = 'date';
  let sortAsc = false; // newest first by default
  let editingId = null;

  function getStoredCustomTypes() {
    try {
      const raw = localStorage.getItem(CUSTOM_TYPES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCustomType(newType) {
    const clean = newType.trim();
    if (!clean) return;
    const existing = getAllActivityTypes();
    if (!existing.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      const custom = getStoredCustomTypes();
      custom.push(clean);
      try {
        localStorage.setItem(CUSTOM_TYPES_KEY, JSON.stringify(custom));
      } catch {
        // Ignore storage quota errors
      }
    }
  }

  function getAllActivityTypes() {
    const set = new Map();
    const add = (val) => {
      const clean = String(val || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!set.has(key)) set.set(key, clean);
    };
    DEFAULT_ACTIVITY_TYPES.forEach(add);
    getStoredCustomTypes().forEach(add);
    meetings.forEach((m) => add(m.activity_type));
    return Array.from(set.values());
  }

  function populateActivityDropdowns(selectedValue) {
    const types = getAllActivityTypes();
    const formSelect = document.getElementById('m-activity-type');
    const filterSelect = document.getElementById('m-filter-type');
    const currentFilter = filterSelect.value || 'ALL';
    const targetFormVal = selectedValue || formSelect.value || types[0];

    formSelect.innerHTML = '';
    types.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      formSelect.appendChild(opt);
    });
    const addOpt = document.createElement('option');
    addOpt.value = ADD_NEW_VALUE;
    addOpt.textContent = '+ Add new type...';
    formSelect.appendChild(addOpt);

    if (types.includes(targetFormVal)) {
      formSelect.value = targetFormVal;
    }

    filterSelect.innerHTML = '<option value="ALL">All Types</option>';
    types.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      filterSelect.appendChild(opt);
    });
    filterSelect.value = types.includes(currentFilter) ? currentFilter : 'ALL';
  }

  function updateDurationPreview() {
    const startVal = document.getElementById('m-start-time').value;
    const endVal = document.getElementById('m-end-time').value;
    const preview = document.getElementById('m-duration-preview');

    const startMin = timeToMinutes(startVal);
    const endMin = timeToMinutes(endVal);
    if (startMin === null || endMin === null) {
      preview.textContent = '—';
      return;
    }
    const diff = endMin - startMin;
    if (diff <= 0) {
      preview.textContent = 'Invalid (end <= start)';
      return;
    }
    preview.textContent = `${formatMinutesAsHours(diff)} (${diff} min)`;
  }

  function setFormError(msg) {
    const el = document.getElementById('m-form-error');
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  async function loadMeetings() {
    try {
      const client = getClient();
      const { data, error } = await client
        .from('meetings')
        .select('*')
        .order('date', { ascending: false })
        .order('start_time', { ascending: false });

      if (error) throw error;
      meetings = data || [];
      populateActivityDropdowns();
      renderAll();
    } catch (err) {
      showError(err, 'Failed to load meetings');
    }
  }

  function getFilteredAndSortedMeetings() {
    const filterType = document.getElementById('m-filter-type').value;
    const filterFrom = document.getElementById('m-filter-from').value;
    const filterTo = document.getElementById('m-filter-to').value;

    const filtered = meetings.filter((row) => {
      if (filterType && filterType !== 'ALL' && row.activity_type !== filterType) {
        return false;
      }
      if (filterFrom && row.date < filterFrom) return false;
      if (filterTo && row.date > filterTo) return false;
      return true;
    });

    filtered.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'activity_type') {
        cmp = String(a.activity_type || '').localeCompare(String(b.activity_type || ''));
        if (cmp === 0) {
          cmp = String(b.date || '').localeCompare(String(a.date || ''));
        }
      } else {
        cmp = String(a.date || '').localeCompare(String(b.date || ''));
        if (cmp === 0) {
          cmp = String(a.start_time || '').localeCompare(String(b.start_time || ''));
        }
      }
      return sortAsc ? cmp : -cmp;
    });

    return filtered;
  }

  function updateSortIndicators() {
    const dateInd = document.getElementById('m-sort-date');
    const typeInd = document.getElementById('m-sort-activity_type');
    dateInd.textContent = sortField === 'date' ? (sortAsc ? '↑' : '↓') : '';
    typeInd.textContent = sortField === 'activity_type' ? (sortAsc ? '↑' : '↓') : '';
  }

  function renderTable() {
    const tbody = document.getElementById('m-table-body');
    const rows = getFilteredAndSortedMeetings();
    updateSortIndicators();

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted">No meeting entries match the current filter.</td></tr>';
      return;
    }

    const types = getAllActivityTypes();

    tbody.innerHTML = rows
      .map((row) => {
        if (editingId === row.id) {
          const typeOptions = types
            .map(
              (t) =>
                `<option value="${escapeHtml(t)}"${
                  t === row.activity_type ? ' selected' : ''
                }>${escapeHtml(t)}</option>`
            )
            .join('');

          return `
            <tr data-id="${escapeHtml(row.id)}">
              <td><input type="date" class="table-input" data-edit="date" value="${escapeHtml(row.date)}" /></td>
              <td><select class="table-input" data-edit="activity_type">${typeOptions}</select></td>
              <td><input type="text" class="table-input" data-edit="description" value="${escapeHtml(row.description || '')}" /></td>
              <td><input type="time" class="table-input" data-edit="start_time" value="${escapeHtml(trimTimeSeconds(row.start_time))}" /></td>
              <td><input type="time" class="table-input" data-edit="end_time" value="${escapeHtml(trimTimeSeconds(row.end_time))}" /></td>
              <td class="muted">Auto</td>
              <td class="col-actions">
                <div class="row-actions">
                  <button type="button" class="btn btn-primary btn-sm" data-action="save">Save</button>
                  <button type="button" class="btn btn-outline btn-sm" data-action="cancel">Cancel</button>
                </div>
              </td>
            </tr>
          `;
        }

        return `
          <tr data-id="${escapeHtml(row.id)}">
            <td>${escapeHtml(row.date)}</td>
            <td>${escapeHtml(row.activity_type)}</td>
            <td>${escapeHtml(row.description || '')}</td>
            <td>${escapeHtml(trimTimeSeconds(row.start_time))}</td>
            <td>${escapeHtml(trimTimeSeconds(row.end_time))}</td>
            <td>${escapeHtml(formatMinutesAsHours(row.duration))}</td>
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

  function renderDailySummary() {
    const dateVal = document.getElementById('m-daily-date').value || todayISO();
    const container = document.getElementById('m-daily-summary');
    const dayRows = meetings.filter((m) => m.date === dateVal);

    if (dayRows.length === 0) {
      container.innerHTML = '<p class="muted small">No entries logged for this date.</p>';
      return;
    }

    let totalMinutes = 0;
    const byType = new Map();
    for (const r of dayRows) {
      const mins = Number(r.duration) || 0;
      totalMinutes += mins;
      byType.set(r.activity_type, (byType.get(r.activity_type) || 0) + mins);
    }

    const itemsHtml = Array.from(byType.entries())
      .sort((a, b) => b[1] - a[1])
      .map(
        ([type, mins]) => `
        <li class="breakdown-item">
          <span>${escapeHtml(type)}</span>
          <strong>${escapeHtml(formatMinutesAsHours(mins))}</strong>
        </li>
      `
      )
      .join('');

    container.innerHTML = `
      <div class="summary-total">${escapeHtml(formatMinutesAsHours(totalMinutes))}</div>
      <ul class="breakdown-list">${itemsHtml}</ul>
    `;
  }

  function renderWeeklySummary() {
    const pickDate = document.getElementById('m-weekly-date').value || todayISO();
    const range = getWeekRange(pickDate);
    document.getElementById('m-weekly-range-label').textContent = `${range.monday} to ${range.sunday}`;

    const container = document.getElementById('m-weekly-summary');
    const weekRows = meetings.filter((m) => m.date >= range.monday && m.date <= range.sunday);

    if (weekRows.length === 0) {
      container.innerHTML = '<p class="muted small">No entries logged for this week.</p>';
      return;
    }

    let totalMinutes = 0;
    const byType = new Map();
    for (const r of weekRows) {
      const mins = Number(r.duration) || 0;
      totalMinutes += mins;
      byType.set(r.activity_type, (byType.get(r.activity_type) || 0) + mins);
    }

    const sorted = Array.from(byType.entries()).sort((a, b) => b[1] - a[1]);
    const maxMins = sorted[0] ? sorted[0][1] : 1;

    const barsHtml = sorted
      .map(([type, mins]) => {
        const pct = Math.max(4, Math.round((mins / maxMins) * 100));
        return `
          <div class="bar-row">
            <div class="bar-meta">
              <span>${escapeHtml(type)}</span>
              <strong>${escapeHtml(formatMinutesAsHours(mins))}</strong>
            </div>
            <div class="bar-track">
              <div class="bar-fill" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="summary-total">${escapeHtml(formatMinutesAsHours(totalMinutes))}</div>
      ${barsHtml}
    `;
  }

  function renderAll() {
    renderTable();
    renderDailySummary();
    renderWeeklySummary();
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    setFormError('');

    const date = document.getElementById('m-date').value;
    const activityType = document.getElementById('m-activity-type').value;
    const description = document.getElementById('m-description').value.trim();
    const startTime = document.getElementById('m-start-time').value;
    const endTime = document.getElementById('m-end-time').value;

    if (!date) {
      setFormError('Date is required.');
      return;
    }
    if (!activityType || activityType === ADD_NEW_VALUE) {
      setFormError('Please select or add an Activity Type.');
      return;
    }

    const startMin = timeToMinutes(startTime);
    const endMin = timeToMinutes(endTime);
    if (startMin === null || endMin === null) {
      setFormError('Valid Start Time and End Time are required.');
      return;
    }
    if (endMin <= startMin) {
      setFormError('End Time must be after Start Time.');
      return;
    }

    const duration = endMin - startMin;
    const btn = document.getElementById('m-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      const user = getCurrentUser();
      if (!user) throw new Error('You must be signed in.');

      const client = getClient();
      const { data, error } = await client
        .from('meetings')
        .insert({
          user_id: user.id,
          date,
          activity_type: activityType,
          description,
          start_time: startTime,
          end_time: endTime,
          duration
        })
        .select()
        .single();

      if (error) throw error;

      meetings.unshift(data);
      document.getElementById('m-description').value = '';
      document.getElementById('m-start-time').value = '';
      document.getElementById('m-end-time').value = '';
      updateDurationPreview();
      document.getElementById('m-daily-date').value = date;
      document.getElementById('m-weekly-date').value = date;
      renderAll();
      showSuccess('Meeting entry added.');
    } catch (err) {
      setFormError(err.message || 'Failed to save entry.');
      showError(err, 'Failed to add meeting entry');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add Entry';
    }
  }

  async function handleSaveEdit(tr, id) {
    const date = tr.querySelector('[data-edit="date"]').value;
    const activityType = tr.querySelector('[data-edit="activity_type"]').value;
    const description = tr.querySelector('[data-edit="description"]').value.trim();
    const startTime = tr.querySelector('[data-edit="start_time"]').value;
    const endTime = tr.querySelector('[data-edit="end_time"]').value;

    const startMin = timeToMinutes(startTime);
    const endMin = timeToMinutes(endTime);
    if (!date || !activityType || startMin === null || endMin === null) {
      showError('Please fill in valid date, type, start time, and end time.');
      return;
    }
    if (endMin <= startMin) {
      showError('End Time must be after Start Time.');
      return;
    }

    const duration = endMin - startMin;

    try {
      const client = getClient();
      const { data, error } = await client
        .from('meetings')
        .update({
          date,
          activity_type: activityType,
          description,
          start_time: startTime,
          end_time: endTime,
          duration
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      const idx = meetings.findIndex((m) => m.id === id);
      if (idx !== -1) meetings[idx] = data;
      editingId = null;
      renderAll();
      showSuccess('Meeting entry updated.');
    } catch (err) {
      showError(err, 'Failed to update meeting entry');
    }
  }

  async function handleDelete(id) {
    const ok = await confirmAction(
      'Delete Meeting Entry',
      'Are you sure you want to permanently delete this meeting entry?',
      'Delete'
    );
    if (!ok) return;

    try {
      const client = getClient();
      const { error } = await client.from('meetings').delete().eq('id', id);
      if (error) throw error;

      meetings = meetings.filter((m) => m.id !== id);
      if (editingId === id) editingId = null;
      renderAll();
      showSuccess('Meeting entry deleted.');
    } catch (err) {
      showError(err, 'Failed to delete meeting entry');
    }
  }

  function handleExport() {
    const format = document.getElementById('m-export-format').value;
    const rows = getFilteredAndSortedMeetings();
    const headers = ['date', 'activity_type', 'description', 'start_time', 'end_time', 'duration'];
    const exportRows = rows.map((r) => [
      r.date,
      r.activity_type,
      r.description || '',
      trimTimeSeconds(r.start_time),
      trimTimeSeconds(r.end_time),
      r.duration
    ]);

    try {
      const baseName = `meetings-${todayISO()}`;
      if (format === 'xlsx') {
        downloadExcel(`${baseName}.xlsx`, 'Meetings', headers, exportRows);
      } else if (format === 'pdf') {
        downloadPdf(`${baseName}.pdf`, 'Meeting Tracker Log', headers, exportRows);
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
      const expected = ['date', 'activity_type', 'description', 'start_time', 'end_time', 'duration'];
      const parsed = await parseImportFile(file, expected);
      if (parsed.length < 2) {
        showError('File must include a header row and at least one data row.');
        return;
      }

      const header = parsed[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
      const hasHeader = expected.slice(0, 5).every((col, idx) => header[idx] === col);
      if (!hasHeader) {
        showError(`Header must start with: ${expected.join(', ')}`);
        return;
      }

      const user = getCurrentUser();
      if (!user) throw new Error('You must be signed in.');

      const toInsert = [];
      let skipped = 0;

      for (let i = 1; i < parsed.length; i++) {
        const cols = parsed[i];
        const date = normalizeDateInput(cols[0]);
        const activityType = (cols[1] || '').trim();
        const description = (cols[2] || '').trim();
        const startTime = normalizeTimeInput(cols[3]);
        const endTime = normalizeTimeInput(cols[4]);

        const startMin = timeToMinutes(startTime);
        const endMin = timeToMinutes(endTime);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !activityType || startMin === null || endMin === null || endMin <= startMin) {
          skipped++;
          continue;
        }

        saveCustomType(activityType);
        toInsert.push({
          user_id: user.id,
          date,
          activity_type: activityType,
          description,
          start_time: startTime,
          end_time: endTime,
          duration: endMin - startMin
        });
      }

      if (toInsert.length === 0) {
        showError(`No valid rows found to import (${skipped} skipped).`);
        return;
      }

      const client = getClient();
      const { data, error } = await client.from('meetings').insert(toInsert).select();
      if (error) throw error;

      meetings = [...(data || []), ...meetings];
      populateActivityDropdowns();
      renderAll();
      showSuccess(`Imported ${toInsert.length} meeting(s)${skipped ? ` (${skipped} invalid row(s) skipped)` : ''}.`);
    } catch (err) {
      showError(err, 'File import failed');
    }
  }

  function init() {
    const today = todayISO();
    document.getElementById('m-date').value = today;
    document.getElementById('m-daily-date').value = today;
    document.getElementById('m-weekly-date').value = today;
    populateActivityDropdowns();

    // Activity type "Add new" toggle
    const typeSelect = document.getElementById('m-activity-type');
    const newTypeWrap = document.getElementById('m-new-type-wrap');
    const newTypeInput = document.getElementById('m-new-type-input');

    typeSelect.addEventListener('change', () => {
      if (typeSelect.value === ADD_NEW_VALUE) {
        newTypeWrap.classList.remove('hidden');
        newTypeInput.focus();
      } else {
        newTypeWrap.classList.add('hidden');
      }
    });

    document.getElementById('m-add-type-btn').addEventListener('click', () => {
      const val = newTypeInput.value.trim();
      if (!val) return;
      saveCustomType(val);
      populateActivityDropdowns(val);
      newTypeInput.value = '';
      newTypeWrap.classList.add('hidden');
    });

    document.getElementById('m-start-time').addEventListener('input', updateDurationPreview);
    document.getElementById('m-end-time').addEventListener('input', updateDurationPreview);
    document.getElementById('meeting-form').addEventListener('submit', handleFormSubmit);

    // Summary date pickers
    document.getElementById('m-daily-date').addEventListener('change', renderDailySummary);
    document.getElementById('m-weekly-date').addEventListener('change', renderWeeklySummary);

    // Filters & sorting
    document.getElementById('m-filter-type').addEventListener('change', renderTable);
    document.getElementById('m-filter-from').addEventListener('change', renderTable);
    document.getElementById('m-filter-to').addEventListener('change', renderTable);
    document.getElementById('m-filter-clear').addEventListener('click', () => {
      document.getElementById('m-filter-type').value = 'ALL';
      document.getElementById('m-filter-from').value = '';
      document.getElementById('m-filter-to').value = '';
      renderTable();
    });

    document.querySelectorAll('[data-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.sort;
        if (sortField === field) {
          sortAsc = !sortAsc;
        } else {
          sortField = field;
          sortAsc = field === 'activity_type';
        }
        renderTable();
      });
    });

    // Table row actions (Edit / Save / Cancel / Delete)
    document.getElementById('m-table-body').addEventListener('click', (e) => {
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

    // Export & Import (CSV / Excel / PDF)
    document.getElementById('m-export-btn').addEventListener('click', handleExport);
    document.getElementById('m-import-file').addEventListener('change', (e) => {
      const file = e.target.files[0];
      handleImportFile(file);
      e.target.value = '';
    });
  }

  window.MeetingsPage = {
    init,
    loadMeetings
  };
})();
