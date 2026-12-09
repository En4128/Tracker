// =============================================================================
// Shared Utilities — Dates, Times, Formatting, DOM Escaping, Notifications
// =============================================================================
(function () {
  'use strict';

  const WEEKDAYS = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday'
  ];

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function currentMonthISO() {
    return todayISO().slice(0, 7);
  }

  function parseISODateLocal(dateStr) {
    if (!dateStr) return null;
    const parts = String(dateStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function formatDateISO(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getWeekdayName(dateStr) {
    const d = parseISODateLocal(dateStr);
    if (!d) return '';
    return WEEKDAYS[d.getDay()];
  }

  /**
   * Returns { monday: 'YYYY-MM-DD', sunday: 'YYYY-MM-DD', dates: string[] }
   * for the Mon-Sun week containing `dateStr`.
   */
  function getWeekRange(dateStr) {
    const base = parseISODateLocal(dateStr) || new Date();
    const dayOfWeek = base.getDay(); // 0 = Sun, 1 = Mon, ...
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(base);
    monday.setDate(base.getDate() + diffToMon);

    const dates = [];
    for (let i = 0; i < 7; i++) {
      const cur = new Date(monday);
      cur.setDate(monday.getDate() + i);
      dates.push(formatDateISO(cur));
    }
    return {
      monday: dates[0],
      sunday: dates[6],
      dates
    };
  }

  /**
   * Converts "HH:MM" or "HH:MM:SS" to total minutes since 00:00.
   * Returns null if invalid.
   */
  function timeToMinutes(timeStr) {
    if (!timeStr) return null;
    const parts = String(timeStr).trim().split(':');
    if (parts.length < 2) return null;
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    if (
      Number.isNaN(h) ||
      Number.isNaN(m) ||
      h < 0 ||
      h > 23 ||
      m < 0 ||
      m > 59
    ) {
      return null;
    }
    return h * 60 + m;
  }

  function trimTimeSeconds(timeStr) {
    if (!timeStr) return '';
    return String(timeStr).slice(0, 5);
  }

  function formatMinutesAsHours(mins) {
    const num = Number(mins) || 0;
    const sign = num < 0 ? '-' : '';
    const abs = Math.round(Math.abs(num));
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    if (h === 0) return `${sign}${m}m`;
    if (m === 0) return `${sign}${h}h`;
    return `${sign}${h}h ${m}m`;
  }

  function roundHours(hours) {
    return Math.round((Number(hours) || 0) * 100) / 100;
  }

  function formatHoursDecimal(hours) {
    return (Number(hours) || 0).toFixed(2);
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showBanner(type, message) {
    const container = document.getElementById('global-alerts');
    if (!container) return;

    const alertEl = document.createElement('div');
    alertEl.className = `alert alert-${type}`;
    alertEl.setAttribute('role', 'alert');

    const msgSpan = document.createElement('span');
    msgSpan.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'alert-close';
    closeBtn.setAttribute('aria-label', 'Dismiss');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => alertEl.remove());

    alertEl.appendChild(msgSpan);
    alertEl.appendChild(closeBtn);
    container.appendChild(alertEl);

    if (type === 'success' || type === 'info') {
      setTimeout(() => {
        if (alertEl.parentNode) alertEl.remove();
      }, 4500);
    }
  }

  function showError(err, fallbackMsg) {
    const detail =
      err && typeof err === 'object' && err.message
        ? err.message
        : typeof err === 'string'
        ? err
        : '';
    const msg = detail ? `${fallbackMsg ? fallbackMsg + ': ' : ''}${detail}` : fallbackMsg || 'An unexpected error occurred.';
    showBanner('error', msg);
  }

  function showSuccess(message) {
    showBanner('success', message);
  }

  /**
   * Opens the reusable confirmation modal and returns a Promise<boolean>.
   */
  function confirmAction(title, message, confirmLabel) {
    return new Promise((resolve) => {
      const modal = document.getElementById('confirm-modal');
      const titleEl = document.getElementById('confirm-modal-title');
      const msgEl = document.getElementById('confirm-modal-message');
      const okBtn = document.getElementById('confirm-modal-ok');
      const cancelBtn = document.getElementById('confirm-modal-cancel');

      titleEl.textContent = title || 'Confirm Action';
      msgEl.textContent = message || 'Are you sure?';
      okBtn.textContent = confirmLabel || 'Delete';

      modal.classList.remove('hidden');

      function cleanup(result) {
        modal.classList.add('hidden');
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        modal.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKey);
        resolve(result);
      }

      function onOk() { cleanup(true); }
      function onCancel() { cleanup(false); }
      function onBackdrop(e) {
        if (e.target === modal) cleanup(false);
      }
      function onKey(e) {
        if (e.key === 'Escape') cleanup(false);
      }

      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      modal.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKey);
    });
  }

  window.TrackerUtils = {
    todayISO,
    currentMonthISO,
    parseISODateLocal,
    formatDateISO,
    getWeekdayName,
    getWeekRange,
    timeToMinutes,
    trimTimeSeconds,
    formatMinutesAsHours,
    roundHours,
    formatHoursDecimal,
    escapeHtml,
    showError,
    showSuccess,
    showBanner,
    confirmAction
  };
})();
