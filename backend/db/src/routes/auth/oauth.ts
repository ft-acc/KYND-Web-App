// oauth routes for the auth router.
import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '../../core/db';
import { createSessionToken } from '../../core/session';
import { newReferralCode } from '../../lib/referrals';
import {
  isEmailConfigured,
  publicAppOrigin,
  sendEmailVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
} from '../../lib/email';
import {
  clearSessionCookie, CUSTOMER_SESSION_COOKIE_NAME, getSession,
  PROVIDER_SESSION_COOKIE_NAME, requireCustomerSession, setSessionCookie,
  VENDOR_SESSION_COOKIE_NAME,
} from '../../core/session';
import { OAuthProvider, OAuthRole, normalizeBasePath, oauthCallbackUrl, signOAuthState, verifyOAuthState } from './shared';

export function register(router: Router) {
  router.get('/oauth/:provider', (req, res) => {
    const provider = req.params.provider as OAuthProvider;
    const rawRole = String(req.query.role || 'customer');
    const role: OAuthRole = rawRole === 'vendor' || rawRole === 'provider' ? rawRole : 'customer';
    const base = normalizeBasePath(req.query.base);
    const roleParam = role === 'customer' ? '' : `role=${role}&`;

    if (provider !== 'google' && provider !== 'facebook') {
      return res.redirect(`${base}login?${roleParam}oauth_error=${encodeURIComponent('Unsupported sign-in provider.')}`);
    }

    const redirectUri = oauthCallbackUrl(req, provider, base);
    const state = signOAuthState({ role, base, exp: Date.now() + 10 * 60 * 1000 });

    if (provider === 'google') {
      const clientId = process.env.GOOGLE_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
      if (!clientId || !clientSecret) {
        return res.redirect(
          `${base}login?${roleParam}oauth_error=${encodeURIComponent('Google sign-in is not configured yet. Please use email and password or configure Google OAuth credentials.')}`
        );
      }
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', 'openid email profile');
      url.searchParams.set('state', state);
      url.searchParams.set('prompt', 'select_account');
      return res.redirect(url.toString());
    }

    const appId = process.env.FACEBOOK_APP_ID;
    const appSecret = process.env.FACEBOOK_APP_SECRET;
    if (!appId || !appSecret) {
      return res.redirect(
        `${base}login?${roleParam}oauth_error=${encodeURIComponent('Facebook sign-in is not configured yet. Please use email and password or configure Facebook OAuth credentials.')}`
      );
    }
    const url = new URL('https://www.facebook.com/v19.0/dialog/oauth');
    url.searchParams.set('client_id', appId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', 'email,public_profile');
    url.searchParams.set('state', state);
    return res.redirect(url.toString());
  });

  router.get('/oauth/:provider/callback', async (req, res) => {
    const provider = req.params.provider as OAuthProvider;
    const parsed = verifyOAuthState(typeof req.query.state === 'string' ? req.query.state : undefined);
    const base = parsed?.base || '/';
    const role: OAuthRole = parsed?.role || 'customer';
    const roleParam = role === 'customer' ? '' : `role=${role}&`;
    const fail = (msg: string) => res.redirect(`${base}login?${roleParam}oauth_error=${encodeURIComponent(msg)}`);

    if (!parsed || (provider !== 'google' && provider !== 'facebook')) {
      return fail('Invalid or expired sign-in session. Please try again.');
    }
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) {
      return fail('Sign-in was cancelled.');
    }

    try {
      const redirectUri = oauthCallbackUrl(req, provider, base);
      let email = '';
      let name = '';

      if (provider === 'google') {
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: process.env.GOOGLE_CLIENT_ID || '',
            client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
          }),
        });
        const tokenData: any = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenData.access_token) {
          return fail('Unable to complete Google sign-in.');
        }
        const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        const profile: any = await userRes.json().catch(() => ({}));
        if (profile.verified_email !== true) {
          return fail('Unable to sign in with an unverified email address.');
        }
        email = String(profile.email || '').trim().toLowerCase();
        name = String(profile.name || email.split('@')[0] || 'User').trim();
      } else {
        const tokenUrl = new URL('https://graph.facebook.com/v19.0/oauth/access_token');
        tokenUrl.searchParams.set('client_id', process.env.FACEBOOK_APP_ID || '');
        tokenUrl.searchParams.set('client_secret', process.env.FACEBOOK_APP_SECRET || '');
        tokenUrl.searchParams.set('redirect_uri', redirectUri);
        tokenUrl.searchParams.set('code', code);
        const tokenRes = await fetch(tokenUrl.toString());
        const tokenData: any = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenData.access_token) {
          return fail('Unable to complete Facebook sign-in.');
        }
        const userRes = await fetch(
          `https://graph.facebook.com/me?fields=id,name,email&access_token=${encodeURIComponent(tokenData.access_token)}`
        );
        const profile: any = await userRes.json().catch(() => ({}));
        email = String(profile.email || '').trim().toLowerCase();
        name = String(profile.name || email.split('@')[0] || 'User').trim();
      }

      if (!email) {
        return fail('No email address was returned by the sign-in provider.');
      }

      const randomHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);

      if (role === 'customer') {
        const [rows] = await pool.query(
          'SELECT id, name, email, role, status, session_version FROM users WHERE email = ?',
          [email]
        );
        let user = (rows as any[])?.[0];
        if (!user) {
          const referralCode = newReferralCode();
          const [ins] = await pool.query(
            'INSERT INTO users (name, email, password_hash, role, status, referral_code) VALUES (?, ?, ?, ?, ?, ?)',
            [name, email, randomHash, 'user', 'active', referralCode]
          );
          user = { id: (ins as any).insertId, name, email, role: 'user', status: 'active', session_version: 1 };
        } else if (user.status !== 'active' || user.role !== 'user') {
          return fail('Unable to sign in with this account.');
        }
        const token = await createSessionToken({
          id: user.id,
          email: user.email,
          role: 'user',
          name: user.name,
          sessionVersion: Number(user.session_version),
        });
        setSessionCookie(res, token, 'user');
        return res.redirect(base);
      }

      if (role === 'vendor') {
        const [rows] = await pool.query(
          `SELECT vu.id, vu.vendor_id, vu.provider_id, vu.name, vu.email, vu.role, vu.status,
                vu.session_version, v.status AS vendor_status
           FROM vendor_users vu
           JOIN vendors v ON v.id = vu.vendor_id
          WHERE vu.email = ?`,
          [email]
        );
        let seat = (rows as any[])?.[0];
        if (!seat) {
          const conn = await pool.getConnection();
          try {
            await conn.beginTransaction();
            const [venRes] = await conn.query(
              `INSERT INTO vendors (name, contact_email, city, categories, status, onboarding_status)
             VALUES (?, ?, 'Singapore', '[]', 'active', 'not_started')`,
              [name, email]
            );
            const vendorId = (venRes as any).insertId;
            const [seatRes] = await conn.query(
              `INSERT INTO vendor_users (vendor_id, name, email, password_hash, role, status)
             VALUES (?, ?, ?, ?, 'owner', 'active')`,
              [vendorId, name, email, randomHash]
            );
            await conn.commit();
            seat = {
              id: (seatRes as any).insertId,
              vendor_id: vendorId,
              provider_id: null,
              name,
              email,
              role: 'owner',
              status: 'active',
              vendor_status: 'active',
              session_version: 1,
            };
          } catch (txErr) {
            await conn.rollback();
            throw txErr;
          } finally {
            conn.release();
          }
        } else if (seat.status !== 'active' || seat.vendor_status !== 'active') {
          return fail('Unable to sign in with this account.');
        }
        const vendorRole = `vendor_${seat.role}` as const;
        const token = await createSessionToken({
          id: seat.id,
          email: seat.email,
          role: vendorRole,
          sessionVersion: Number(seat.session_version),
          vendorId: seat.vendor_id,
          providerId: seat.provider_id ?? undefined,
          name: seat.name,
        });
        setSessionCookie(res, token, vendorRole);
        return res.redirect(`${base}vendor/`);
      }

      // Provider OAuth
      const [rows] = await pool.query(
        'SELECT id, name, email, status, session_version FROM service_providers WHERE email = ?',
        [email]
      );
      let prov = (rows as any[])?.[0];
      if (!prov) {
        await pool.query(
          `INSERT INTO service_providers (name, email, password_hash, mobile, services, city, status, pay_mode, pay_rate, is_team_lead)
         VALUES (?, ?, ?, '', '[]', 'Singapore', 'inactive', 'hour', 0.00, 0)`,
          [name, email, randomHash]
        );
        return fail('Your Kynd Professional application has been received and is pending verification.');
      } else if (prov.status !== 'active' && prov.status !== 'busy') {
        return fail('Unable to sign in with this account.');
      }
      const token = await createSessionToken({
        id: prov.id,
        email: prov.email,
        role: 'provider',
        name: prov.name,
        sessionVersion: Number(prov.session_version),
      });
      setSessionCookie(res, token, 'provider');
      return res.redirect(`${base}provider/`);
    } catch (error) {
      console.error('OAuth callback error:', error);
      return fail('Unable to complete social sign-in.');
    }
  });
}
