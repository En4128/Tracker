// =============================================================================
// App Shell Controller — Tab Routing & Initial Data Hydration
// =============================================================================
(function () {
  'use strict';

  let activeTab = 'meetings';
  let initializedForUserId = null;

  function switchTab(tabName) {
    activeTab = tabName;
    const tabs = document.querySelectorAll('.nav-tab');
    tabs.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    document.getElementById('page-meetings').classList.toggle('hidden', tabName !== 'meetings');
    document.getElementById('page-worklog').classList.toggle('hidden', tabName !== 'worklog');
    const remindersPage = document.getElementById('page-reminders');
    if (remindersPage) remindersPage.classList.toggle('hidden', tabName !== 'reminders');

    if (window.scrollY > 40) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function bindNavTabs() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tab);
      });
    });
  }

  async function onAuthenticated(session) {
    const userId = session && session.user ? session.user.id : null;
    if (!userId) return;

    // Default to Meeting Tracker tab on login
    if (initializedForUserId !== userId) {
      initializedForUserId = userId;
      switchTab('meetings');
      await Promise.all([
        window.MeetingsPage.loadMeetings(),
        window.WorklogPage.loadWorklog(),
        window.RemindersPage.loadReminders(session)
      ]);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindNavTabs();
    window.MeetingsPage.init();
    window.WorklogPage.init();
    window.RemindersPage.init();
    window.TrackerAuth.initAuth(onAuthenticated);
  });
})();
