const form = document.getElementById('bugReportForm');
const status = document.getElementById('reportStatus');
const submit = document.getElementById('bugSubmit');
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
    const response = await fetch('/api/bug-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({
        area: form.elements.area.value,
        summary: form.elements.summary.value.trim(),
        details: form.elements.details.value.trim(),
        website: form.elements.website.value,
        consent: form.elements.consent.checked,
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
