import { randomUUID } from 'node:crypto'

export function ownerEmail(value) {
  const email = (value ?? '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A valid email address is required.')
  return email
}

export async function changeOwner(client, mode, email, passwordHash) {
  await client.query('BEGIN')
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('aircheck-owner-bootstrap'))")
    if (mode !== 'recover') {
      const owner = await client.query("SELECT user_id FROM aircheck_access_roles WHERE role = 'owner' LIMIT 1")
      if (owner.rowCount) {
        if (mode !== 'configure') throw new Error('An owner already exists. Use recover with that owner email instead.')
        await client.query('COMMIT')
        return false
      }
    }

    const user = await client.query('SELECT id FROM "user" WHERE lower(email) = $1 FOR UPDATE', [email])
    let userId = user.rows[0]?.id
    if (mode === 'configure' && userId) throw new Error('The configured owner email is already registered.')
    if (!userId) {
      if (mode === 'recover') throw new Error('No account exists for this email.')
      userId = randomUUID()
      const name = email.split('@')[0].slice(0, 80)
      await client.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, TRUE, NOW(), NOW())`,
        [userId, name, email],
      )
    }
    if (mode === 'recover') {
      const role = await client.query('SELECT role FROM aircheck_access_roles WHERE user_id = $1', [userId])
      if (role.rows[0]?.role !== 'owner') throw new Error('The requested account is not the configured owner.')
    }

    await client.query(
      `INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
       VALUES ($1, $2, 'credential', $2, $3, NOW(), NOW())
       ON CONFLICT ("providerId", "accountId") DO UPDATE SET password = EXCLUDED.password, "updatedAt" = NOW()`,
      [randomUUID(), userId, passwordHash],
    )
    if (mode !== 'recover') {
      await client.query(
        `INSERT INTO aircheck_access_roles (user_id, role, operator_expires_at)
         VALUES ($1, 'owner', NULL)
         ON CONFLICT (user_id) DO UPDATE SET role = 'owner', operator_expires_at = NULL, updated_at = NOW()`,
        [userId],
      )
    }
    await client.query('DELETE FROM "session" WHERE "userId" = $1', [userId])
    await client.query(
      `INSERT INTO aircheck_access_audit (actor_user_id, subject_user_id, action, previous_role, new_role)
       VALUES ($1, $1, $2, $3, $4)`,
      [userId, mode === 'recover' ? 'owner.password_recovered' : 'owner.bootstrapped', mode === 'recover' ? 'owner' : null, 'owner'],
    )
    await client.query('COMMIT')
    return true
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

export async function bootstrapConfiguredOwner(client, { AIRCHECK_OWNER_EMAIL, AIRCHECK_OWNER_PASSWORD_HASH }) {
  if (!AIRCHECK_OWNER_EMAIL && !AIRCHECK_OWNER_PASSWORD_HASH) return false
  if (!AIRCHECK_OWNER_EMAIL || !AIRCHECK_OWNER_PASSWORD_HASH) {
    throw new Error('Set both AIRCHECK_OWNER_EMAIL and AIRCHECK_OWNER_PASSWORD_HASH.')
  }
  // The local setup tool supplies a Better Auth scrypt credential.
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(AIRCHECK_OWNER_PASSWORD_HASH)) {
    throw new Error('Expected a Better Auth password hash in the local owner configuration.')
  }
  return changeOwner(client, 'configure', ownerEmail(AIRCHECK_OWNER_EMAIL), AIRCHECK_OWNER_PASSWORD_HASH)
}
