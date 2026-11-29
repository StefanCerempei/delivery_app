// Rezervări neterminate („lead-uri”): clientul și-a făcut cont, a ales mutarea, a văzut prețul și a ajuns la plată,
// dar nu a plătit. Dispecerul îi vede în pagina „Leads”, îi poate suna sau le trimite un email de recuperare
// (manual sau automat, o singură dată, opțional cu un cod de discount).
import { pool } from './db.js';
import { toOrderDto, ORDER_WITH_CUSTOMER_SQL } from './orders.js';
import { getSetting, setSetting } from './settings.js';
import { notifyBookingRecovery } from './emails.js';
import { waitForMail } from './mailer.js';

// Lead = comandă de pe site (nu din dispecerat), neplătită, mai veche de 30 de minute,
// iar clientul nu a plătit între timp altă rezervare.
const LEAD_SQL = `${ORDER_WITH_CUSTOMER_SQL}
    WHERE o.status IN ('pending_payment', 'cancelled') AND o.paid_at IS NULL AND o.created_by IS NULL
      AND o.created_at < NOW() - INTERVAL 30 MINUTE
      AND o.created_at > NOW() - INTERVAL 60 DAY
      AND NOT EXISTS (SELECT 1 FROM orders p WHERE p.user_id = o.user_id AND p.paid_at IS NOT NULL AND p.created_at >= o.created_at)`;

/** Ultima încercare a fiecărui client (fără dubluri: un client care a încercat de 3 ori apare o dată). */
export async function listLeads({ includeDismissed = false } = {}) {
    const [rows] = await pool.query(`${LEAD_SQL} ${includeDismissed ? '' : 'AND o.lead_dismissed_at IS NULL'} ORDER BY o.created_at DESC LIMIT 300`);
    const seen = new Set();
    const out = [];
    for (const r of rows) {
        if (seen.has(r.user_id)) continue;
        seen.add(r.user_id);
        const o = toOrderDto(r, { includeCustomer: true });
        out.push({
            id: o.id,
            createdAt: new Date(r.created_at).toISOString(),
            customer: o.customer,
            customerId: r.user_id,
            vehicle: o.vehicle,
            scheduleText: o.scheduleText,
            pickup: o.pickup?.address,
            dropoff: o.dropoff?.address,
            price: o.totalAmount,
            recoverySentAt: r.recovery_sent_at ? new Date(r.recovery_sent_at).toISOString() : null,
            dismissed: Boolean(r.lead_dismissed_at)
        });
    }
    return out;
}

export async function recoverySettings() {
    return {
        auto: (await getSetting('recovery_auto')) === 'true',
        discountCode: (await getSetting('recovery_discount_code')) || ''
    };
}

export async function saveRecoverySettings({ auto, discountCode }) {
    if (auto !== undefined) await setSetting('recovery_auto', auto ? 'true' : 'false');
    if (discountCode !== undefined) await setSetting('recovery_discount_code', String(discountCode || '').trim().toUpperCase().slice(0, 40));
    return recoverySettings();
}

/** Trimite emailul de recuperare pentru un lead (o singură dată, dacă nu `force`). */
export async function sendRecovery(code, { force = false } = {}) {
    const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.code = ?`, [code]);
    const row = rows[0];
    if (!row) return { error: 'Booking not found.', status: 404 };
    if (row.paid_at) return { error: 'This booking is already paid.', status: 409 };
    if (row.recovery_sent_at && !force) return { error: 'The recovery email was already sent.', status: 409 };
    const order = toOrderDto(row, { includeCustomer: true });
    const { discountCode } = await recoverySettings();
    let code10 = null;
    if (discountCode) {
        const [[d]] = await pool.query('SELECT code, percent FROM discount_codes WHERE code = ? AND active = 1', [discountCode]);
        if (d) code10 = { code: d.code, percent: Number(d.percent) };
    }
    let sent = false;
    await waitForMail(
        notifyBookingRecovery(order, code10).then((v) => {
            sent = v;
        })
    );
    if (!sent) return { error: 'The email could not be sent.', status: 502 };
    await pool.query('UPDATE orders SET recovery_sent_at = UTC_TIMESTAMP() WHERE id = ?', [row.id]);
    return { ok: true };
}

/**
 * Cron (ex. la fiecare oră): emailul de recuperare pentru lead-urile între 2 și 48 de ore, încă netrimis,
 * doar dacă „recovery_auto” e pornit din dispecerat.
 */
export async function sendDueRecoveries() {
    if ((await getSetting('recovery_auto')) !== 'true') return { sent: 0, skipped: 'auto recovery is off' };
    const leads = (await listLeads()).filter(
        (l) => !l.recoverySentAt && Date.now() - new Date(l.createdAt).getTime() > 2 * 3600e3 && Date.now() - new Date(l.createdAt).getTime() < 48 * 3600e3
    );
    let sent = 0;
    for (const l of leads) {
        const r = await sendRecovery(l.id);
        if (r.ok) sent++;
    }
    return { sent, checked: leads.length };
}
