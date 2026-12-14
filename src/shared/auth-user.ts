/**
 * Auth-token parsing + resolving current user info from request context.
 *
 * Cookie/Authorization header parsing, tenant scoping, and role normalization
 * are consumed by essentially every authenticated handler in the app.
 */
import { normalizeRoleId } from '../notification-access.ts'
import { isAccountantRole } from '../accounting-access.ts'
import { EMPTY_USER_INFO, authDebugEnabled, type UserInfo } from '../perf-helpers.ts'

export function readAuthTokenFromCookieHeader(cookieHeader: string | undefined): string {
  if (!cookieHeader) return ''
  const cookies = cookieHeader.split(';').map((cookie: string) => cookie.trim())
  const authCookie = cookies.find((cookie: string) => cookie.startsWith('authToken='))
  if (!authCookie) return ''
  return authCookie.startsWith('authToken=') ? authCookie.slice('authToken='.length) : ''
}

export async function tokenDigest(token: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

export async function issueSession(db: D1Database, userId: number): Promise<string> {
  const token = crypto.randomUUID()
  await db.batch([
    db.prepare('UPDATE users SET last_login = ? WHERE id = ?').bind(new Date().toISOString(), userId),
    db.prepare(`
      INSERT INTO auth_sessions (user_id, digest, expires_at) VALUES (?, ?, unixepoch() + 604800)
      ON CONFLICT(user_id) DO UPDATE SET digest = excluded.digest, expires_at = excluded.expires_at
    `).bind(userId, await tokenDigest(token)),
  ])
  return token
}

export function parseOptionalInt(value?: string): number | null {
  if (!value || value === 'null' || value === 'undefined') {
    return null
  }
  const parsed = Number.parseInt(value, 10)
  return Number.isNaN(parsed) ? null : parsed
}

export function cacheUserInfo(c: any, info: UserInfo): UserInfo {
  try {
    if (typeof c?.set === 'function') c.set('userInfo', info)
  } catch {
    /* context may be unavailable outside request handlers */
  }
  return info
}

export async function resolveUserInfoFromAuthToken(
  c: any,
  rawToken: string
): Promise<UserInfo | null> {
  if (!/^[a-f0-9-]{36}$/.test(rawToken)) return null
  const user = await c.env.DB.prepare(`
    SELECT u.id, u.tenant_id, u.role_id, u.assigned_bank_id
    FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.digest = ? AND s.expires_at > unixepoch() AND u.is_active = 1
  `).bind(await tokenDigest(rawToken)).first()
  if (!user) return null

  // Accountants act as company admins everywhere; only the accounting module looks at isAccountant.
  const isAccountant = isAccountantRole(user.role_id)
  const normalizedRoleId = isAccountant ? 2 : normalizeRoleId(user.role_id)
  const tokenRoleId = normalizedRoleId
  const assignedBankFromRow = (user as { assigned_bank_id?: number | null }).assigned_bank_id
  const assignedBankId =
    assignedBankFromRow != null && !Number.isNaN(Number(assignedBankFromRow))
      ? Number(assignedBankFromRow)
      : null

  if (normalizedRoleId === 1) {
    const queryTenantId = c.req.query('tenant_id')
    return {
      userId: user.id,
      tenantId: queryTenantId ? parseInt(queryTenantId) : null,
      roleId: 1,
      tokenRoleId,
      assignedBankId: null,
    }
  }

  const dbTenantId = (user as { tenant_id?: number | null }).tenant_id
  let tenantIdResolved: number | null = dbTenantId ?? null

  if (
    tenantIdResolved == null &&
    (normalizedRoleId === 5 || normalizedRoleId === 6) &&
    assignedBankId != null &&
    c.env?.DB
  ) {
    try {
      const bankRow = await c.env.DB.prepare('SELECT tenant_id FROM banks WHERE id = ? LIMIT 1')
        .bind(assignedBankId)
        .first<{ tenant_id: number | null }>()
      if (bankRow?.tenant_id != null && !Number.isNaN(Number(bankRow.tenant_id))) {
        tenantIdResolved = Number(bankRow.tenant_id)
      }
    } catch (_) {
      /* ignore */
    }
  }

  return {
    userId: user.id,
    tenantId: tenantIdResolved,
    roleId: normalizedRoleId,
    isAccountant,
    tokenRoleId,
    assignedBankId: normalizedRoleId === 5 || normalizedRoleId === 6 ? assignedBankId : null,
  }
}

// Get tenant_id for current user (for multi-tenancy filtering)
export async function getUserInfo(c: any): Promise<UserInfo> {
  try {
    try {
      const cached = typeof c?.get === 'function' ? (c.get('userInfo') as UserInfo | undefined) : undefined
      if (cached) return cached
    } catch {
      /* ignore */
    }

    const dbg = authDebugEnabled(c.env)
    const log = (...args: unknown[]) => { if (dbg) console.log(...args) }

    log('🔍 [getUserInfo] Starting user info retrieval...')
    const headerToken = (c.req.header('Authorization')?.replace(/^Bearer\s+/i, '') || '').trim()
    const cookieToken = readAuthTokenFromCookieHeader(c.req.header('Cookie'))
    log('🔍 [getUserInfo] Token from header:', headerToken ? 'Found' : 'Not found')
    log('🔍 [getUserInfo] Token from cookie:', cookieToken ? 'Found' : 'Not found')

    const tokenCandidates: string[] = []
    if (headerToken) tokenCandidates.push(headerToken)
    // Stale localStorage tokens are often sent in Authorization while the browser
    // still holds a fresh authToken cookie — try the cookie when the header fails.
    if (cookieToken && cookieToken !== headerToken) tokenCandidates.push(cookieToken)

    if (!tokenCandidates.length) {
      log('❌ [getUserInfo] No token found in header or cookie')
      const queryTenantId = c.req.query('tenant_id')
      return cacheUserInfo(c, {
        userId: null,
        tenantId: queryTenantId ? parseInt(queryTenantId) : null,
        roleId: null,
        tokenRoleId: null,
        assignedBankId: null,
      })
    }

    for (const rawToken of tokenCandidates) {
      const resolved = await resolveUserInfoFromAuthToken(c, rawToken)
      if (resolved?.userId) return cacheUserInfo(c, resolved)
    }

    return cacheUserInfo(c, EMPTY_USER_INFO)
  } catch (error: any) {
    if (authDebugEnabled(c?.env)) {
      console.error('❌ [getUserInfo] ERROR:', error?.message || error)
    }
    return cacheUserInfo(c, EMPTY_USER_INFO)
  }
}
