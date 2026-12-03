// Configure the hosted Supabase Magic Link template to send a six-digit OTP.
// Requires a Supabase Personal Access Token with permission to update project auth config.
// This deliberately changes only the Magic Link template used by signInWithOtp.
const projectRef = process.env.SUPABASE_PROJECT_REF || "oyjemlbsmffvofefgxvd";
const accessToken = (process.env.SUPABASE_ACCESS_TOKEN || "").trim();

if (!accessToken) {
  console.warn("::warning::SUPABASE_ACCESS_TOKEN is not configured; hosted email-template update was skipped.");
  console.warn("Set this GitHub Actions secret or update Authentication > Email Templates > Magic Link manually.");
  process.exit(0);
}

const endpoint = `https://api.supabase.com/v1/projects/${projectRef}/config/auth`;
const subject = "Guftin Official badge verification code";
const html = `
<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#102b27">
  <h2 style="color:#087f6b">Guftin Official badge verification</h2>
  <p>This one-time code was requested by the verified Guftin Official account.</p>
  <p>Member: <strong>{{ .Data.official_badge_target_name }}</strong></p>
  <p>Requested action: <strong>{{ .Data.official_badge_action }}</strong></p>
  <p>Enter this six-digit code in Guftin:</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f1f7f5;border-radius:12px;text-align:center">{{ .Token }}</div>
  <p>This code expires shortly and can be used only once. Never share it with anyone.</p>
  <p>If you did not request this badge change, ignore this email.</p>
</div>`.trim();

async function request(method, body) {
  const response = await fetch(endpoint, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 400);
    throw new Error(`Supabase Auth config ${method} failed (${response.status}): ${detail}`);
  }
  return response.json();
}

await request("PATCH", {
  mailer_subjects_magic_link: subject,
  mailer_templates_magic_link_content: html,
});

const saved = await request("GET");
const savedHtml = String(saved.mailer_templates_magic_link_content || "");
if (
  saved.mailer_subjects_magic_link !== subject ||
  !savedHtml.includes("{{ .Token }}") ||
  savedHtml.includes("{{ .ConfirmationURL }}")
) {
  throw new Error("Supabase did not retain the six-digit OTP Magic Link template.");
}

console.log("Supabase Magic Link email template updated and verified: six-digit OTP only; no confirmation link.");
