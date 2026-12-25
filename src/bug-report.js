const form = document.getElementById('bugForm');
const status = document.getElementById('bugStatus');
const submit = document.getElementById('submitBugBtn');
let sending = false;

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending || !form.reportValidity()) return;
  sending = true;
  submit.disabled = true;
  status.textContent = 'Saving your report…';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch('/api/public/report-bug', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({
        area: document.getElementById('bugCategory').value,
        summary: document.getElementById('bugSummary').value.trim(),
        details: document.getElementById('bugDetails').value.trim(),
        website: document.getElementById('bugWebsite').value,
        consent: document.getElementById('bugConsent').checked,
      }),
      signal: controller.signal,
    });
    const data = await response.json();
    if (response.status !== 201 || typeof data.id !== 'string') {
      status.textContent = typeof data.error === 'string' ? data.error : 'The report was not confirmed saved. Keep a copy and try later.';
      return;
    }
    form.reset();
    status.textContent = `Report saved. Thank you! Reference: ${data.id}. No response or fix is guaranteed.`;
  } catch {
    status.textContent = 'Could not confirm your report was saved. Your text is still here—keep a copy. Retrying may create a duplicate.';
  } finally {
    clearTimeout(timeout);
    sending = false;
    submit.disabled = false;
  }
});
