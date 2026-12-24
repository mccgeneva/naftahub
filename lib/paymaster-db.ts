import "server-only"
import { query } from "@/lib/db"
import {
  DEFAULT_PAYMASTER_SHARE,
  type PaymasterAccount,
  type PaymasterAccountStatus,
  type PaymasterAgreement,
  type PaymasterAgreementForm,
} from "@/lib/paymaster"

let ensured = false

async function ensureTables(): Promise<void> {
  if (ensured) return
  await query(
    `CREATE TABLE IF NOT EXISTS paymaster_accounts (
       id            text PRIMARY KEY,
       user_id       text NOT NULL,
       owner_id      text NOT NULL,
       holder_label  text NOT NULL DEFAULT '',
       currency      text NOT NULL,
       purpose       text NOT NULL DEFAULT '',
       status        text NOT NULL DEFAULT 'pending',
       iban          text,
       bic           text,
       bank_name     text,
       admin_note    text,
       created_at    timestamptz NOT NULL DEFAULT now(),
       decided_at    timestamptz,
       activated_at  timestamptz
     )`,
  )
  await query(`CREATE INDEX IF NOT EXISTS paymaster_accounts_owner_idx ON paymaster_accounts (owner_id)`)
  await query(`ALTER TABLE paymaster_accounts ADD COLUMN IF NOT EXISTS transfer_reference text`)
  await query(
    `CREATE TABLE IF NOT EXISTS paymaster_agreements (
       id                   text PRIMARY KEY,
       user_id              text NOT NULL,
       owner_id             text NOT NULL,
       holder_label         text NOT NULL DEFAULT '',
       reference            text NOT NULL,
       title                text NOT NULL,
       counterparty_name    text NOT NULL DEFAULT '',
       counterparty_email   text NOT NULL DEFAULT '',
       counterparty_address text NOT NULL DEFAULT '',
       pdf_url              text,
       created_at           timestamptz NOT NULL DEFAULT now()
     )`,
  )
  await query(`CREATE INDEX IF NOT EXISTS paymaster_agreements_owner_idx ON paymaster_agreements (owner_id)`)
  await query(`ALTER TABLE paymaster_agreements ADD COLUMN IF NOT EXISTS form_data jsonb`)
  await query(`ALTER TABLE paymaster_agreements ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1`)
  await query(`ALTER TABLE paymaster_agreements ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now()`)
  await query(
    `CREATE TABLE IF NOT EXISTS paymaster_config (
       id          text PRIMARY KEY,
       share_rate  numeric NOT NULL,
       updated_at  timestamptz NOT NULL DEFAULT now()
     )`,
  )
  ensured = true
}

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null)

function rowToAccount(r: Record<string, unknown>): PaymasterAccount {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    ownerId: String(r.owner_id),
    holderLabel: String(r.holder_label ?? ""),
    currency: String(r.currency),
    purpose: String(r.purpose ?? ""),
    status: String(r.status) as PaymasterAccountStatus,
    iban: (r.iban as string) ?? null,
    bic: (r.bic as string) ?? null,
    bankName: (r.bank_name as string) ?? null,
    transferReference: (r.transfer_reference as string) || null,
    adminNote: (r.admin_note as string) ?? null,
    createdAt: iso(r.created_at) ?? new Date().toISOString(),
    decidedAt: iso(r.decided_at),
    activatedAt: iso(r.activated_at),
  }
}

function rowToAgreement(r: Record<string, unknown>): PaymasterAgreement {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    holderLabel: String(r.holder_label ?? ""),
    reference: String(r.reference),
    title: String(r.title),
    counterpartyName: String(r.counterparty_name ?? ""),
    counterpartyEmail: String(r.counterparty_email ?? ""),
    counterpartyAddress: String(r.counterparty_address ?? ""),
    pdfUrl: (r.pdf_url as string) ?? null,
    formData: (r.form_data as PaymasterAgreementForm | null) ?? null,
    version: Number(r.version ?? 1),
    createdAt: iso(r.created_at) ?? new Date().toISOString(),
    updatedAt: iso(r.updated_at) ?? iso(r.created_at) ?? new Date().toISOString(),
  }
}

export async function getPaymasterShareRate(): Promise<number> {
  try {
    await ensureTables()
    const { rows } = await query(`SELECT share_rate FROM paymaster_config WHERE id = 'global'`)
    const rate = Number(rows[0]?.share_rate)
    return Number.isFinite(rate) ? rate : DEFAULT_PAYMASTER_SHARE
  } catch {
    return DEFAULT_PAYMASTER_SHARE
  }
}

export async function setPaymasterShareRate(rate: number): Promise<void> {
  await ensureTables()
  await query(
    `INSERT INTO paymaster_config (id, share_rate, updated_at) VALUES ('global', $1, now())
     ON CONFLICT (id) DO UPDATE SET share_rate = EXCLUDED.share_rate, updated_at = now()`,
    [rate],
  )
}

/** The owner's current (non-closed, non-rejected) paymaster account, newest first. */
export async function getLivePaymasterAccount(ownerId: string): Promise<PaymasterAccount | null> {
  await ensureTables()
  const { rows } = await query(
    `SELECT * FROM paymaster_accounts WHERE owner_id = $1 AND status IN ('pending','active')
     ORDER BY created_at DESC LIMIT 1`,
    [ownerId],
  )
  return rows[0] ? rowToAccount(rows[0]) : null
}

export async function getPaymasterAccountById(id: string): Promise<PaymasterAccount | null> {
  await ensureTables()
  const { rows } = await query(`SELECT * FROM paymaster_accounts WHERE id = $1`, [id])
  return rows[0] ? rowToAccount(rows[0]) : null
}

export async function insertPaymasterAccount(a: {
  id: string
  userId: string
  ownerId: string
  holderLabel: string
  currency: string
  purpose: string
}): Promise<PaymasterAccount> {
  await ensureTables()
  const { rows } = await query(
    `INSERT INTO paymaster_accounts (id, user_id, owner_id, holder_label, currency, purpose)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [a.id, a.userId, a.ownerId, a.holderLabel, a.currency, a.purpose],
  )
  return rowToAccount(rows[0])
}

export async function decidePaymasterAccount(
  id: string,
  decision: {
    status: "active" | "rejected" | "closed"
    iban?: string
    bic?: string
    bankName?: string
    transferReference?: string
    note?: string
  },
): Promise<PaymasterAccount | null> {
  await ensureTables()
  const { rows } = await query(
    `UPDATE paymaster_accounts SET
       status = $2,
       iban = COALESCE($3, iban),
       bic = COALESCE($4, bic),
       bank_name = COALESCE($5, bank_name),
       admin_note = COALESCE($6, admin_note),
       transfer_reference = COALESCE($7, transfer_reference),
       decided_at = now(),
       activated_at = CASE WHEN $2 = 'active' THEN COALESCE(activated_at, now()) ELSE activated_at END
     WHERE id = $1 RETURNING *`,
    [
      id,
      decision.status,
      decision.iban ?? null,
      decision.bic ?? null,
      decision.bankName ?? null,
      decision.note ?? null,
      decision.transferReference ?? null,
    ],
  )
  return rows[0] ? rowToAccount(rows[0]) : null
}

/** Set or clear the mandatory SWIFT :70: transfer reference on an account. */
export async function setPaymasterTransferReference(id: string, reference: string | null): Promise<PaymasterAccount | null> {
  await ensureTables()
  const { rows } = await query(`UPDATE paymaster_accounts SET transfer_reference = $2 WHERE id = $1 RETURNING *`, [
    id,
    reference,
  ])
  return rows[0] ? rowToAccount(rows[0]) : null
}

export async function listPaymasterAccounts(): Promise<PaymasterAccount[]> {
  await ensureTables()
  const { rows } = await query(`SELECT * FROM paymaster_accounts ORDER BY created_at DESC LIMIT 500`)
  return rows.map(rowToAccount)
}

export async function countPendingPaymasterAccounts(): Promise<number> {
  await ensureTables()
  const { rows } = await query(`SELECT COUNT(*)::int AS n FROM paymaster_accounts WHERE status = 'pending'`)
  return Number(rows[0]?.n ?? 0)
}

export async function insertPaymasterAgreement(a: {
  id: string
  userId: string
  ownerId: string
  holderLabel: string
  reference: string
  title: string
  counterpartyName: string
  counterpartyEmail: string
  counterpartyAddress: string
  pdfUrl: string | null
  formData: PaymasterAgreementForm | null
}): Promise<PaymasterAgreement> {
  await ensureTables()
  const { rows } = await query(
    `INSERT INTO paymaster_agreements
       (id, user_id, owner_id, holder_label, reference, title, counterparty_name, counterparty_email, counterparty_address, pdf_url, form_data)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [
      a.id,
      a.userId,
      a.ownerId,
      a.holderLabel,
      a.reference,
      a.title,
      a.counterpartyName,
      a.counterpartyEmail,
      a.counterpartyAddress,
      a.pdfUrl,
      a.formData ? JSON.stringify(a.formData) : null,
    ],
  )
  return rowToAgreement(rows[0])
}

export async function getPaymasterAgreementForOwner(id: string, ownerId: string): Promise<PaymasterAgreement | null> {
  await ensureTables()
  const { rows } = await query(`SELECT * FROM paymaster_agreements WHERE id = $1 AND owner_id = $2`, [id, ownerId])
  return rows[0] ? rowToAgreement(rows[0]) : null
}

/** Saves a revised agreement in place and bumps its version. Owner-scoped. */
export async function updatePaymasterAgreement(
  id: string,
  ownerId: string,
  a: {
    title: string
    counterpartyName: string
    counterpartyEmail: string
    counterpartyAddress: string
    pdfUrl: string | null
    formData: PaymasterAgreementForm
  },
): Promise<PaymasterAgreement | null> {
  await ensureTables()
  const { rows } = await query(
    `UPDATE paymaster_agreements SET
       title = $3, counterparty_name = $4, counterparty_email = $5, counterparty_address = $6,
       pdf_url = COALESCE($7, pdf_url), form_data = $8, version = version + 1, updated_at = now()
     WHERE id = $1 AND owner_id = $2 RETURNING *`,
    [
      id,
      ownerId,
      a.title,
      a.counterpartyName,
      a.counterpartyEmail,
      a.counterpartyAddress,
      a.pdfUrl,
      JSON.stringify(a.formData),
    ],
  )
  return rows[0] ? rowToAgreement(rows[0]) : null
}

export async function deletePaymasterAgreement(id: string, ownerId: string): Promise<boolean> {
  await ensureTables()
  const { rowCount } = await query(`DELETE FROM paymaster_agreements WHERE id = $1 AND owner_id = $2`, [id, ownerId])
  return (rowCount ?? 0) > 0
}

export async function listPaymasterAgreementsForOwner(ownerId: string): Promise<PaymasterAgreement[]> {
  await ensureTables()
  const { rows } = await query(
    `SELECT * FROM paymaster_agreements WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [ownerId],
  )
  return rows.map(rowToAgreement)
}

export async function listAllPaymasterAgreements(): Promise<PaymasterAgreement[]> {
  await ensureTables()
  const { rows } = await query(`SELECT * FROM paymaster_agreements ORDER BY created_at DESC LIMIT 500`)
  return rows.map(rowToAgreement)
}
