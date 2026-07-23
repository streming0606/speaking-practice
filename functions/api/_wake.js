let _restoreTriggered = false;

/**
 * Trigger a Supabase DB restore if the free-tier instance has gone to sleep.
 * Uses env variables from Cloudflare context.
 *
 * @param {object} env - context.env from the Cloudflare Pages Function
 */
export function triggerRestore(env) {
  const projectRef = env?.FULLSTACK_PROJECT_REF || '';
  const restoreUrl = env?.FULLSTACK_RESTORE_API_URL || '';

  if (_restoreTriggered || !projectRef || !restoreUrl) return;
  _restoreTriggered = true;

  fetch(restoreUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_ref: projectRef }),
  }).catch(() => {});

  setTimeout(() => { _restoreTriggered = false; }, 60000);
}
