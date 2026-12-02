import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { AuthService, deriveDeterministicGuestId } from '../services/auth.service.js';
import { SyncService } from '../services/sync.service.js';
import { EntitlementService, isEntitlementProActive } from '../services/entitlement.service.js';
import { buildGuestSetCookieHeader, extractVerifiedGuestIdFromRequest } from '../services/guest-cookie.util.js';

function extractClientGuestKey(request: { body?: unknown; headers: Record<string, string | string[] | undefined> }): string | undefined {
  const body = (request.body && typeof request.body === 'object' ? request.body : {}) as {
    clientGuestKey?: unknown;
    deviceId?: unknown;
  };
  const headerGuestKey = request.headers['x-guest-session-key'];
  const headerDeviceId = request.headers['x-device-id'];

  const candidates = [
    body.clientGuestKey,
    body.deviceId,
    Array.isArray(headerGuestKey) ? headerGuestKey[0] : headerGuestKey,
    Array.isArray(headerDeviceId) ? headerDeviceId[0] : headerDeviceId,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed.length >= 4 && trimmed.length <= 256) {
        return trimmed;
      }
    }
  }
  return undefined;
}

export const authRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // POST /api/v1/auth/google
  fastify.post('/google', async (request, reply) => {
    try {
      const body = request.body as { idToken?: string; mockUser?: any; clientGuestKey?: string; deviceId?: string };
      if (!body || (!body.idToken && !body.mockUser)) {
        return reply.status(400).send({ error: 'Missing idToken' });
      }

      let googleUser;
      if (body.idToken) {
        googleUser = await AuthService.verifyGoogleToken(body.idToken);
      } else if (body.mockUser && process.env.NODE_ENV !== 'production') {
        // Strictly isolated to development and automated unit test environments
        googleUser = body.mockUser;
      }

      if (!googleUser) {
        return reply.status(401).send({ error: 'אימות מזהה Google נכשל (Invalid Google ID token)' });
      }

      const headers = request.headers as Record<string, string | string[] | undefined>;
      const cookieGuestId = extractVerifiedGuestIdFromRequest(headers);
      const fallbackGuestId = !cookieGuestId
        ? deriveDeterministicGuestId(extractClientGuestKey({ body, headers }))
        : null;
      const guestUserIdToMerge = cookieGuestId || fallbackGuestId || undefined;
      const authResult = await AuthService.authenticateWithGoogle(googleUser, guestUserIdToMerge);
      const usage = await SyncService.checkUsageLimit(authResult.user.userId);
      const entitlement = authResult.entitlement || await EntitlementService.getEntitlement(authResult.user.userId);

      return reply.send({
        user: authResult.user,
        token: authResult.token,
        usage,
        entitlement,
      });
    } catch (err: any) {
      console.error('[AUTH] Google auth endpoint error:', err);
      const isDev = process.env.NODE_ENV !== 'production';
      return reply.status(500).send({
        error: isDev ? (err?.message || 'Internal server error') : 'שגיאת שרת פנימית באימות Google',
      });
    }
  });

  // GET /api/v1/auth/google/mobile-bridge - Secure in-browser Google authentication bridge for mobile clients
  fastify.get('/google/mobile-bridge', async (_request, reply) => {
    const clientId = process.env.GOOGLE_CLIENT_ID || '1096327742778-q792b51k802ocfbs4f9pcn28bigb63ol.apps.googleusercontent.com';
    const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>התחברות לאפליקציית ספר המתכונים שלי</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;600;700;800&display=swap" rel="stylesheet">
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Heebo', sans-serif;
      background: #F5EFE6;
      color: #332C29;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 20px;
      text-align: center;
    }
    .card {
      background: #FCFAF6;
      border-radius: 24px;
      padding: 32px 24px;
      max-width: 420px;
      width: 100%;
      box-shadow: 0 10px 30px rgba(107, 70, 54, 0.08);
      border: 1px solid #D8C4AE;
    }
    .icon { font-size: 3rem; margin-bottom: 12px; }
    h1 { font-size: 1.4rem; font-weight: 800; color: #6B4636; margin-bottom: 8px; }
    p { font-size: 0.95rem; color: #64748b; line-height: 1.5; margin-bottom: 24px; }
    #g_id_signin { display: flex; justify-content: center; min-height: 48px; margin: 12px 0; }
    .status { margin-top: 16px; font-size: 0.92rem; font-weight: 700; line-height: 1.5; }
    .error-box {
      display: none;
      background: #fef2f2;
      border: 1.5px solid #fecaca;
      border-radius: 12px;
      padding: 14px;
      margin-top: 16px;
      color: #991b1b;
      font-size: 0.85rem;
      text-align: right;
      direction: rtl;
    }
    .app-btn {
      display: none;
      margin-top: 20px;
      padding: 14px 24px;
      background: #6B4636;
      color: #ffffff;
      border-radius: 14px;
      text-decoration: none;
      font-weight: 800;
      font-size: 1.05rem;
      box-shadow: 0 4px 14px rgba(107, 70, 54, 0.35);
      cursor: pointer;
    }
    .copy-btn {
      margin-top: 10px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 0.8rem;
      cursor: pointer;
      font-family: inherit;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🍲</div>
    <h1>ספר המתכונים שלי</h1>
    <p>התחברי עם חשבון Google כדי לסנכרן ולגבות את כל המתכונים שלך בענן מכל המכשירים.</p>

    <div id="g_id_signin"></div>
    <div id="status-text" class="status"></div>
    <div id="error-box" class="error-box">
      <div id="error-desc" style="font-weight: bold; margin-bottom: 6px;"></div>
      <div id="error-details" style="font-family: monospace; font-size: 0.78rem; word-break: break-all; direction: ltr; text-align: left;"></div>
      <button type="button" class="copy-btn" onclick="copyBridgeError()">📋 העתק פרטי שגיאה</button>
    </div>
    <a id="app-redirect-btn" class="app-btn" href="#">פתח באפליקציה ✨</a>
  </div>

  <script>
    const CLIENT_ID = '${clientId}';
    let lastErrorDetails = '';

    function showBridgeError(title, details) {
      const errBox = document.getElementById('error-box');
      const errDesc = document.getElementById('error-desc');
      const errDetails = document.getElementById('error-details');
      const status = document.getElementById('status-text');

      status.textContent = '⚠️ שגיאה בהתחברות';
      status.style.color = '#ef4444';
      errDesc.textContent = title;
      errDetails.textContent = details;
      lastErrorDetails = title + '\\n' + details;
      errBox.style.display = 'block';
    }

    function copyBridgeError() {
      navigator.clipboard.writeText(lastErrorDetails || 'No error details')
        .then(() => alert('פרטי השגיאה הועתקו ללוח'))
        .catch(() => {});
    }

    function handleCredentialResponse(response) {
      const status = document.getElementById('status-text');
      status.textContent = '⏳ מאמת התחברות עם השרת...';
      status.style.color = '#4A662E';

      fetch('/api/v1/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: response.credential })
      })
      .then(res => res.json())
      .then(data => {
        if (!data.token) throw new Error(data.error || 'אימות נכשל מול השרת');
        status.textContent = '🎉 התחברת בהצלחה! מעביר לאפליקציה...';
        const deepLink = 'myrecipes://auth?token=' + encodeURIComponent(data.token) + '&user=' + encodeURIComponent(JSON.stringify(data.user));
        const btn = document.getElementById('app-redirect-btn');
        btn.href = deepLink;
        btn.style.display = 'inline-block';
        window.location.href = deepLink;
      })
      .catch(err => {
        showBridgeError('שגיאת אימות שרת (Google Auth API)', err.message || String(err));
      });
    }

    window.onload = function() {
      try {
        if (typeof google !== 'undefined' && google.accounts && google.accounts.id) {
          google.accounts.id.initialize({
            client_id: CLIENT_ID,
            callback: handleCredentialResponse,
            auto_select: false
          });
          google.accounts.id.renderButton(
            document.getElementById('g_id_signin'),
            { theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', width: 280, locale: 'he' }
          );
        } else {
          showBridgeError('ספריית Google Identity לא נטענה', 'google.accounts.id is undefined');
        }
      } catch (e) {
        showBridgeError('חריגת אתחול Google Identity', e.message || String(e));
      }
    };
  </script>
</body>
</html>`;

    return reply.type('text/html; charset=utf-8').send(html);
  });

  // POST /api/v1/auth/guest
  fastify.post('/guest', async (request, reply) => {
    const headers = request.headers as Record<string, string | string[] | undefined>;
    const existingGuestId = extractVerifiedGuestIdFromRequest(headers);
    const clientGuestKey = extractClientGuestKey({ body: request.body, headers });
    const guestSession = await AuthService.createGuestSession({
      existingGuestId: existingGuestId || undefined,
      clientGuestKey,
    });
    reply.header('Set-Cookie', buildGuestSetCookieHeader(guestSession.user.userId, headers));
    const usage = await SyncService.checkUsageLimit(guestSession.user.userId);
    return reply.send({
      user: guestSession.user,
      token: guestSession.token,
      usage,
      entitlement: guestSession.entitlement,
    });
  });

  // GET /api/v1/auth/me
  fastify.get('/me', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.status(401).send({ error: 'Unauthorized: Missing or invalid token' });
    }

    const token = authHeader.substring(7);
    const session = AuthService.verifySessionToken(token);
    if (!session) {
      return reply.status(401).send({ error: 'Unauthorized: Token expired or invalid' });
    }

    const entitlement = await EntitlementService.getEntitlement(session.userId);
    const isPro = isEntitlementProActive(entitlement);
    const syncedUser = {
      ...session,
      isPro,
      proTier: isPro ? (entitlement.plan === 'pro_vip' ? (session.proTier === 'family_vip' ? 'family_vip' : 'promo_vip') : entitlement.plan) : 'free',
    };
    const usage = await SyncService.checkUsageLimit(session.userId);

    return reply.send({
      user: syncedUser,
      usage,
      entitlement,
    });
  });

  // POST /api/v1/auth/redeem-code
  fastify.post('/redeem-code', async (request, reply) => {
    let session = null;
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      session = AuthService.verifySessionToken(token);
    }

    // If guest token is missing or expired, transparently resume or provision a guest session
    if (!session) {
      const headers = request.headers as Record<string, string | string[] | undefined>;
      const existingGuestId = extractVerifiedGuestIdFromRequest(headers);
      const clientGuestKey = extractClientGuestKey({ body: request.body, headers });
      const guestSession = await AuthService.createGuestSession({
        existingGuestId: existingGuestId || undefined,
        clientGuestKey,
      });
      reply.header('Set-Cookie', buildGuestSetCookieHeader(guestSession.user.userId, headers));
      session = guestSession.user;
    }

    const body = (request.body || {}) as { code?: string; promoCode?: string };
    const rawCode = body.code || body.promoCode;
    if (!rawCode) {
      return reply.status(400).send({ success: false, error: 'נא להזין קוד הטבה', message: 'נא להזין קוד הטבה' });
    }

    const result = await AuthService.redeemPromoCode(session, rawCode);
    if (!result.success) {
      return reply.status(400).send({ success: false, error: result.message, message: result.message });
    }

    const usage = await SyncService.checkUsageLimit(session.userId);
    const entitlement = result.entitlement || await EntitlementService.getEntitlement(session.userId);

    return reply.send({
      success: true,
      message: result.message,
      user: result.user,
      token: result.token,
      usage,
      entitlement,
    });
  });
};

