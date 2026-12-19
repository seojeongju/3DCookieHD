/**
 * 이메일 / 트랜잭션 메일 발송
 */

export type SendEmailResult = { ok: boolean; error?: string; simulated?: boolean; status?: number; detail?: string };

async function sendHtmlEmail(
  env: any,
  to: string,
  subject: string,
  html: string,
  failHint: string
): Promise<SendEmailResult> {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[email] RESEND_API_KEY 없음 — 발송 불가');
    return { ok: false, error: '이메일 API 키(RESEND_API_KEY)가 설정되지 않았습니다.', simulated: true };
  }
  const fromAddr = env.MAIL_FROM || '와우쓰리디 홍대센터 <3dcookiehd@3dcookiehd.com>';
  const replyTo = String(env.MAIL_REPLY_TO || '3dcookiehd@naver.com').trim();
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        html,
      }),
    });
    if (response.ok) return { ok: true };
    let detail = '';
    try {
      const body = await response.json() as any;
      detail = body?.message || body?.error?.message || JSON.stringify(body?.error || body);
    } catch {
      detail = await response.text().catch(() => '');
    }
    console.error('[email] Resend failed', response.status, detail);
    let friendly = failHint;
    if (/domain.*not verified|verify.*domain/i.test(detail)) {
      friendly = `발신 주소(${fromAddr})의 도메인이 Resend에 인증되지 않아 발송이 차단되었습니다. Resend(resend.com/domains)에서 도메인 인증을 확인해 주세요.`;
    } else if (/only send testing emails|verify a domain/i.test(detail)) {
      friendly = `Resend 테스트 모드에서는 본인 계정 이메일로만 발송됩니다. Resend(resend.com/domains)에서 발신 주소(${fromAddr})의 도메인 인증을 확인해 주세요.`;
    } else if (response.status === 401 || /api key.*invalid/i.test(detail)) {
      friendly = 'RESEND_API_KEY가 유효하지 않습니다. Cloudflare Pages 시크릿을 확인해 주세요.';
    } else if (detail) {
      friendly = `${failHint} (${detail})`;
    }
    return { ok: false, error: friendly, status: response.status, detail };
  } catch (error) {
    console.error('[email] send exception', error);
    return { ok: false, error: failHint };
  }
}

export async function sendClassroomPinEmail(
  env: any,
  email: string,
  userName: string,
  courseLabel: string,
  pin: string,
  classroomUrl: string,
  loginUrl: string
): Promise<SendEmailResult> {
  const name = escapeHtml(userName || '수강생');
  const course = escapeHtml(courseLabel || '과정');
  const code = escapeHtml(pin);
  const html = `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: #1e293b; margin-bottom: 16px;">안녕하세요, ${name}님</h2>
            <p style="color: #475569; line-height: 1.7; margin-bottom: 20px;">
              <b>${course}</b> 강의실 입장에 필요한 과정 인증 코드를 안내드립니다.
            </p>
            <p style="font-size: 28px; letter-spacing: 0.25em; font-weight: 800; text-align: center; background: #f0f9ff; color: #0369a1; padding: 16px; border-radius: 12px; margin: 0 0 24px;">
              ${code}
            </p>
            <p style="color: #475569; line-height: 1.7; margin-bottom: 16px;">
              처음 이용이면 <a href="${loginUrl}">로그인 화면</a>에서 <b>처음 이용</b>을 선택한 뒤, 등록된 이메일과 위 코드로 비밀번호를 설정하세요.<br>
              이미 비밀번호가 있으면 로그인한 다음 강의실에서 코드를 입력하면 됩니다.
            </p>
            <a href="${classroomUrl}" style="display: inline-block; background-color: #0284c7; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: bold;">
              강의실 바로가기
            </a>
            <p style="color: #64748b; font-size: 12px; margin-top: 24px; word-break: break-all;">${classroomUrl}</p>
            <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 32px 0;">
            <p style="color: #94a3b8; font-size: 12px;">본인이 아닌 경우 이 메일을 무시하시고 센터에 알려 주세요.</p>
            <p style="color: #64748b; font-size: 12px; margin-top: 8px;">문의·회신 이메일: <a href="mailto:${escapeHtml(String(env.MAIL_REPLY_TO || '3dcookiehd@naver.com'))}" style="color: #0284c7;">${escapeHtml(String(env.MAIL_REPLY_TO || '3dcookiehd@naver.com'))}</a></p>
          </div>`;
  return sendHtmlEmail(env, email, `[3DCookie HD] ${courseLabel || '과정'} 강의실 인증 코드 안내`, html, '이메일 발송에 실패했습니다.');
}

export async function sendResetPasswordEmail(
  env: any,
  email: string,
  token: string,
  userName: string
): Promise<SendEmailResult> {
  const baseUrl = String(env.SITE_URL || env.BASE_URL || 'https://3dcookiehd.com').replace(/\/$/, '');
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const html = `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: #1e293b; margin-bottom: 24px;">안녕하세요, ${escapeHtml(userName)}님!</h2>
            <p style="color: #475569; line-height: 1.6; margin-bottom: 32px;">
              비밀번호를 잊으셨나요? 요청하신 비밀번호 재설정을 위한 링크를 보내드립니다.<br>
              이 링크는 <b>1시간 동안만 유효</b>합니다.
            </p>
            <a href="${resetUrl}" style="display: inline-block; background-color: #3b82f6; color: white; padding: 16px 32px; border-radius: 8px; text-decoration: none; font-weight: bold;">
              비밀번호 재설정하기
            </a>
            <p style="color: #64748b; font-size: 12px; margin-top: 24px; word-break: break-all;">
              버튼이 동작하지 않으면 아래 주소를 브라우저에 붙여넣으세요.<br>${resetUrl}
            </p>
            <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 32px 0;">
            <p style="color: #94a3b8; font-size: 12px;">
              본인이 요청하지 않았다면 이 메일을 무시하셔도 됩니다.
            </p>
            <p style="color: #64748b; font-size: 12px; margin-top: 8px;">
              문의·회신 이메일: <a href="mailto:${escapeHtml(String(env.MAIL_REPLY_TO || '3dcookiehd@naver.com'))}" style="color: #0284c7;">${escapeHtml(String(env.MAIL_REPLY_TO || '3dcookiehd@naver.com'))}</a>
            </p>
          </div>
        `;
  return sendHtmlEmail(env, email, '[3DCookie HD] 비밀번호 재설정 안내', html, '이메일 발송에 실패했습니다. 본인 인증으로 재설정해 주세요.');
}

export async function sendTempPasswordEmail(
  env: any,
  email: string,
  userName: string,
  tempPassword: string,
  loginUrl: string
): Promise<SendEmailResult> {
  const name = escapeHtml(userName || '수강생');
  const pwd = escapeHtml(tempPassword);
  const url = escapeHtml(loginUrl);
  const html = `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: #1e293b; margin-bottom: 16px;">안녕하세요, ${name}님</h2>
            <p style="color: #475569; line-height: 1.7; margin-bottom: 20px;">
              요청하신 계정 비밀번호 초기화가 완료되어 임시 비밀번호를 발급해 드립니다.
            </p>
            <p style="font-size: 28px; letter-spacing: 0.22em; font-weight: 800; text-align: center; background: #fffbeb; color: #b45309; border: 1px solid #fde68a; padding: 16px; border-radius: 12px; margin: 0 0 24px; font-family: monospace;">
              ${pwd}
            </p>
            <p style="color: #475569; line-height: 1.7; margin-bottom: 20px;">
              아래 로그인 화면에서 이메일과 위 임시 비밀번호로 로그인하시면, 안전한 이용을 위해 <b>새 비밀번호(6자 이상) 재설정</b> 화면이 바로 표시됩니다.
            </p>
            <a href="${url}" style="display: inline-block; background-color: #0284c7; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: bold;">
              로그인하러 가기
            </a>
            <p style="color: #64748b; font-size: 12px; margin-top: 24px; word-break: break-all;">${url}</p>
            <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 32px 0;">
            <p style="color: #94a3b8; font-size: 12px;">본인이 요청하지 않았다면 담당 강사 또는 센터로 바로 문의해 주세요.</p>
            <p style="color: #64748b; font-size: 12px; margin-top: 8px;">문의·회신 이메일: <a href="mailto:${escapeHtml(String(env.MAIL_REPLY_TO || '3dcookiehd@naver.com'))}" style="color: #0284c7;">${escapeHtml(String(env.MAIL_REPLY_TO || '3dcookiehd@naver.com'))}</a></p>
          </div>`;
  return sendHtmlEmail(env, email, '[3DCookie HD] 임시 비밀번호 발급 안내', html, '이메일 발송에 실패했습니다. 임시 비밀번호를 직접 전달해 주세요.');
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
