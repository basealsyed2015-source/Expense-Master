/**
 * Accounting module access. Only role 8 (accountant) of a tenant with
 * tenants.accounting_enabled = 1 may use it; super admin and company admin may not.
 */
import { normalizeRoleId } from './notification-access.ts'

export const ACCOUNTANT_ROLE_ID = 8
export const ACCOUNTING_HOME = '/admin/accounting'

export function isAccountantRole(roleId: unknown): boolean {
  return normalizeRoleId(roleId) === ACCOUNTANT_ROLE_ID
}

export function isAccountingPath(pathname: string): boolean {
  return pathname === ACCOUNTING_HOME || pathname.startsWith(ACCOUNTING_HOME + '/')
}

export async function isAccountingEnabled(db: D1Database, tenantId: unknown): Promise<boolean> {
  const id = Number(tenantId)
  if (!Number.isInteger(id) || id <= 0) return false
  const row = await db
    .prepare('SELECT accounting_enabled FROM tenants WHERE id = ?')
    .bind(id)
    .first<{ accounting_enabled: number }>()
  return row?.accounting_enabled === 1
}

type Requester = { roleId: unknown; tenantId: number | null }

/** Super admin, or company admin of an accounting-enabled tenant, may manage accountant accounts. */
export async function canManageAccountants(db: D1Database, requester: Requester): Promise<boolean> {
  const role = normalizeRoleId(requester.roleId)
  if (role === 1) return true
  return role === 2 && (await isAccountingEnabled(db, requester.tenantId))
}

/**
 * Guard for creating, editing or deleting users. Returns an Arabic error when the write touches an
 * accountant account (existing or requested) and is not allowed, otherwise null.
 */
export async function accountantUserWriteError(
  db: D1Database,
  requester: Requester,
  write: { currentRoleId?: unknown; requestedRoleId?: unknown; targetTenantId: unknown }
): Promise<string | null> {
  const becomes = isAccountantRole(write.requestedRoleId)
  if (!becomes && !isAccountantRole(write.currentRoleId)) return null

  const role = normalizeRoleId(requester.roleId)
  const tenantId = Number(write.targetTenantId)
  if (role !== 1 && (role !== 2 || requester.tenantId !== tenantId)) {
    return 'غير مسموح بإدارة حسابات المحاسبين'
  }
  if (becomes && !(await isAccountingEnabled(db, tenantId))) {
    return 'النظام المالي غير مفعّل لهذه الشركة'
  }
  return null
}
