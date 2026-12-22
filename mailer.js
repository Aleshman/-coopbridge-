// Zero-dependency email sender for Co-opBridge.
// Works out of the box with any HTTPS JSON email API that accepts:
//   Authorization: Bearer <EMAIL_API_KEY>
//   Body: { from, to, subject, text, html }
// Defaults to https://api.resend.com/emails (override via EMAIL_API_URL).
// If EMAIL_API_KEY is not set, emails are logged to the console safely in preview mode.

const EMAIL_API_URL = process.env.EMAIL_API_URL || "https://api.resend.com/emails";
const EMAIL_API_KEY = process.env.EMAIL_API_KEY || "";
const EMAIL_FROM = process.env.EMAIL_FROM || "Co-opBridge <noreply@coopbridge.local>";

export function isEmailConfigured() {
  return Boolean(EMAIL_API_KEY.trim());
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendEmail({ to, subject, text, html }) {
  const recipient = String(to || "").trim();
  if (!recipient) return { sent: false, reason: "Missing recipient" };

  if (!isEmailConfigured()) {
    console.log(`[email:preview] To: ${recipient} | Subject: ${subject}\n${text}`);
    return { sent: false, mode: "preview" };
  }

  try {
    const res = await fetch(EMAIL_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${EMAIL_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: recipient,
        subject,
        text,
        html,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error(`[email:error] HTTP ${res.status}: ${errText.slice(0, 200)}`);
      return { sent: false, status: res.status };
    }
    return { sent: true, mode: "live" };
  } catch (err) {
    console.error("[email:error]", err.message);
    return { sent: false, error: err.message };
  }
}

export function sendPasswordResetEmail({ to, name, code }) {
  const safeName = escapeHtml(name || "there");
  const safeCode = escapeHtml(code);
  return sendEmail({
    to,
    subject: "Your Co-opBridge password reset code",
    text: `Hi ${name || "there"},\n\nYour 6-digit Co-opBridge password reset code is: ${code}\n\nIt expires in 15 minutes. If you didn't request this, you can safely ignore this email.`,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827;">
        <h2 style="margin:0 0 8px;">Reset your Co-opBridge password</h2>
        <p style="margin:0 0 16px;color:#4b5563;">Hi ${safeName}, use this 6-digit code to finish resetting your password:</p>
        <div style="font-size:28px;font-weight:800;letter-spacing:0.18em;background:#eef2f9;color:#1d4ed8;padding:14px 20px;border-radius:10px;text-align:center;margin-bottom:16px;">${safeCode}</div>
        <p style="margin:0;font-size:13px;color:#6b7280;">This code expires in 15 minutes. If you didn't request a reset, you can ignore this email.</p>
      </div>
    `,
  });
}

export function sendMatchEmail({ to, name, roleTitle, partnerName }) {
  const safeName = escapeHtml(name || "there");
  const safeRole = escapeHtml(roleTitle);
  const safePartner = escapeHtml(partnerName);
  return sendEmail({
    to,
    subject: `Mutual Match on Co-opBridge: ${roleTitle}`,
    text: `Hi ${name || "there"},\n\nYou have a mutual match with ${partnerName} for "${roleTitle}" on Co-opBridge! Sign in to start chatting and schedule an interview.`,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827;">
        <h2 style="margin:0 0 8px;">You matched on Co-opBridge!</h2>
        <p style="margin:0 0 12px;color:#4b5563;">Hi ${safeName}, both sides expressed interest for <strong>${safeRole}</strong> with <strong>${safePartner}</strong>.</p>
        <p style="margin:0;font-size:14px;color:#4b5563;">Sign in to your account to open the chat thread and propose an interview time.</p>
      </div>
    `,
  });
}

export function sendInterviewEmail({ to, name, roleTitle, partnerName, scheduledFor, durationMin, meetingLink, status }) {
  const safeName = escapeHtml(name || "there");
  const safeRole = escapeHtml(roleTitle);
  const safePartner = escapeHtml(partnerName);
  const when = String(scheduledFor || "").replace("T", " ");
  const label = status === "confirmed" ? "confirmed" : status === "cancelled" ? "cancelled" : "proposed";
  const safeLink = meetingLink ? `<p style="margin:8px 0 0;"><a href="${escapeHtml(meetingLink)}">Join meeting link</a></p>` : "";
  return sendEmail({
    to,
    subject: `Interview ${label}: ${roleTitle}`,
    text: `Hi ${name || "there"},\n\n${partnerName} ${label} an interview for "${roleTitle}" on ${when} (${durationMin} min).${meetingLink ? `\nMeeting link: ${meetingLink}` : ""}`,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827;">
        <h2 style="margin:0 0 8px;">Interview ${escapeHtml(label)}</h2>
        <p style="margin:0 0 8px;color:#4b5563;">Hi ${safeName}, <strong>${safePartner}</strong> ${escapeHtml(label)} an interview for <strong>${safeRole}</strong>.</p>
        <p style="margin:0;color:#111827;"><strong>When:</strong> ${escapeHtml(when)} (${Number(durationMin) || 30} min)</p>
        ${safeLink}
      </div>
    `,
  });
}
