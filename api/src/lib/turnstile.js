export async function verifyTurnstile(secret, token, ip, { fetchImpl = fetch } = {}) {
  if (!token) return false;
  try {
    const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: ip })
    });
    const body = await res.json();
    return body.success === true;
  } catch {
    return false;
  }
}
