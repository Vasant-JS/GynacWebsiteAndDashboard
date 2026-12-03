(function () {
  const form = document.getElementById('staff-login-form');
  const email = document.getElementById('staff-email');
  const password = document.getElementById('staff-password');
  const message = document.getElementById('staff-login-message');
  const role = document.body.dataset.staffRole;
  if (!form || !['DOCTOR', 'ADMIN'].includes(role)) return;

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.textContent = 'Signing in...';
    try {
      const response = await fetch('/api/auth/staff/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, email: email.value, password: password.value }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Login failed.');
      if (data.user) localStorage.setItem(`auraSessionUser_${data.user.role}`, JSON.stringify(data.user));
      window.location.href = role === 'ADMIN' ? '/admin/dashboard.html' : '/doctor/dashboard.html';
    } catch (error) {
      message.textContent = error.message;
    }
  });
})();
