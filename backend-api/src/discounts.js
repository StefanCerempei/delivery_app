// Coduri de discount: create de dispecer, procent din prețul plătit la rezervare (manopera rămâne întreagă).
// Fiecare client poate folosi un cod o singură dată (comenzile anulate sau neplătite nu se numără).
import { pool } from './db.js';
import { businessTodayUTC } from './time.js';

/** Azi (fusul firmei) ca YYYY-MM-DD. */
const todayStr = () => businessTodayUTC().toISOString().slice(0, 10);

/**
 * Starea unui cod: 'off' (oprit manual), 'scheduled' (perioada n-a început), 'expired' (perioada s-a terminat), 'active'.
 * Fără date = valabil până îl oprești.
 */
export function discountState(row, today = todayStr()) {
    if (!row.active) return 'off';
    if (row.starts_on && today < row.starts_on) return 'scheduled';
    if (row.ends_on && today > row.ends_on) return 'expired';
    return 'active';
}

/** Codul activ azi (pentru emailul de recuperare etc.) sau null. */
export async function activeDiscount(rawCode) {
    const [[row]] = await pool.query('SELECT code, percent, active, starts_on, ends_on FROM discount_codes WHERE code = ?', [normalizeCode(rawCode)]);
    return row && discountState(row) === 'active' ? { code: row.code, percent: Number(row.percent), endsOn: row.ends_on || null } : null;
}

export const normalizeCode = (code) => String(code || '').trim().toUpperCase().replace(/\s+/g, '');

/** Reducerea în cenți pentru un total și un procent. */
export const discountCents = (totalCents, percent) => Math.round((Number(totalCents) * Number(percent || 0)) / 100);

/** Verifică un cod pentru un client: { code, percent } sau { error }. */
export async function checkDiscount(rawCode, userId) {
    const code = normalizeCode(rawCode);
    if (!code) return { error: 'Please enter a discount code.' };
    const [[row]] = await pool.query('SELECT code, percent, active, starts_on, ends_on FROM discount_codes WHERE code = ?', [code]);
    const state = row ? discountState(row) : 'off';
    if (state === 'expired') return { error: 'This discount code has expired.' };
    if (state !== 'active') return { error: 'This discount code is not valid.' };
    const [[used]] = await pool.query(
        "SELECT 1 AS used FROM orders WHERE user_id = ? AND discount_code = ? AND status NOT IN ('cancelled', 'pending_payment') LIMIT 1",
        [userId, code]
    );
    if (used) return { error: 'You have already used this discount code.' };
    return { code: row.code, percent: Number(row.percent) };
}

/** Lista pentru dispecerat, cu numărul de folosiri (comenzi plătite / confirmate). */
export async function listDiscounts() {
    const [rows] = await pool.query(
        `SELECT d.id, d.code, d.percent, d.active, d.note, d.starts_on, d.ends_on, d.created_at,
                (SELECT COUNT(*) FROM orders o WHERE o.discount_code = d.code AND o.status NOT IN ('cancelled', 'pending_payment')) AS uses,
                (SELECT COALESCE(SUM(o.discount_cents), 0) FROM orders o WHERE o.discount_code = d.code AND o.status NOT IN ('cancelled', 'pending_payment')) AS discount_cents
         FROM discount_codes d ORDER BY d.created_at DESC`
    );
    return rows.map((r) => ({
        id: r.id,
        code: r.code,
        percent: Number(r.percent),
        active: Boolean(r.active),
        note: r.note || '',
        startsOn: r.starts_on || null,
        endsOn: r.ends_on || null,
        state: discountState(r),
        createdAt: new Date(r.created_at).toISOString(),
        uses: Number(r.uses),
        discountTotal: Number(r.discount_cents) / 100
    }));
}
