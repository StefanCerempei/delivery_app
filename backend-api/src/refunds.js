// Rambursări din dispecerat (doar proprietarul): totale sau parțiale, pentru plata de la rezervare sau pentru manoperă.
// Plățile cu cardul (Stripe) se rambursează direct prin Stripe; cele cash / la telefon / PayPal se înregistrează
// ca „manual” (banii se dau înapoi în afara aplicației), ca să apară în istoric, în PDF și în venituri.
import { pool } from './db.js';
import { stripe } from './stripe.js';
import { logChanges } from './audit.js';

const PAID_BOOKING = ['paid', 'confirmed', 'en_route', 'completed', 'cancelled'];

export async function refundsFor(orderId) {
    const [rows] = await pool.query(
        'SELECT kind, amount_cents, reason, method, stripe_refund_id, actor_name, created_at FROM order_refunds WHERE order_id = ? ORDER BY id',
        [orderId]
    );
    return rows.map((r) => ({
        kind: r.kind,
        amount: Number(r.amount_cents) / 100,
        reason: r.reason,
        method: r.method,
        stripeRefundId: r.stripe_refund_id,
        by: r.actor_name,
        at: new Date(r.created_at).toISOString()
    }));
}

/** Cât s-a plătit și cât se mai poate rambursa, pe tip. */
export async function refundable(row) {
    const [refunds] = await pool.query('SELECT kind, SUM(amount_cents) AS c FROM order_refunds WHERE order_id = ? GROUP BY kind', [row.id]);
    const done = Object.fromEntries(refunds.map((r) => [r.kind, Number(r.c)]));
    const bookingPaid = row.paid_at || row.status === 'paid' ? Number(row.total_cents) : 0;
    const laborPaid = ['paid', 'paid_cash'].includes(row.labor_status) ? Number(row.labor_cents || 0) : 0;
    return {
        booking: { paid: bookingPaid, refunded: done.booking || 0, left: Math.max(0, bookingPaid - (done.booking || 0)) },
        labor: { paid: laborPaid, refunded: done.labor || 0, left: Math.max(0, laborPaid - (done.labor || 0)) }
    };
}

/**
 * Rambursare: { kind: 'booking'|'labor', amountCents, reason }.
 * Stripe când plata a fost cu cardul (și cheia are „Refunds: Write”), altfel înregistrare manuală.
 */
export async function createRefund(code, { kind, amountCents, reason }, actor) {
    const [[row]] = await pool.query('SELECT * FROM orders WHERE code = ?', [code]);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (!['booking', 'labor'].includes(kind)) return { error: 'Choose booking or labor.', status: 400 };
    if (!Number.isInteger(amountCents) || amountCents <= 0) return { error: 'Enter the amount to refund.', status: 400 };
    if (String(reason || '').trim().length < 3) return { error: 'Please write the reason for the refund.', status: 400 };
    if (kind === 'booking' && !PAID_BOOKING.includes(row.status)) return { error: 'This booking was not paid.', status: 409 };
    const r = await refundable(row);
    if (amountCents > r[kind].left) {
        return { error: `You can refund at most $${(r[kind].left / 100).toFixed(2)} for the ${kind === 'booking' ? 'booking' : 'labor'} payment.`, status: 400 };
    }

    const intentId = kind === 'booking' ? row.stripe_payment_intent_id : row.labor_payment_intent_id;
    const byCard = kind === 'booking' ? Boolean(intentId) && (row.payment_method || 'stripe') === 'stripe' : row.labor_payment_method === 'stripe' && Boolean(intentId);
    let method = 'manual';
    let stripeRefundId = null;
    if (byCard) {
        if (!stripe) return { error: 'Online payments are not configured, so the card refund can’t be sent.', status: 400 };
        try {
            const refund = await stripe.refunds.create(
                { payment_intent: intentId, amount: amountCents, reason: 'requested_by_customer', metadata: { order_code: row.code, kind, note: String(reason).slice(0, 200) } },
                { idempotencyKey: `refund-${row.id}-${kind}-${r[kind].refunded}-${amountCents}` }
            );
            method = 'stripe';
            stripeRefundId = refund.id;
        } catch (err) {
            const perm = /permission|restricted|rak_/i.test(err.message || '');
            return {
                error: perm
                    ? 'Stripe refused the refund: the app’s API key needs the “Refunds: Write” permission (Stripe → Developers → API keys → RELOQ app → Edit).'
                    : `Stripe refused the refund: ${err.message}`,
                status: 502
            };
        }
    }

    await pool.query(
        'INSERT INTO order_refunds (order_id, kind, amount_cents, reason, method, stripe_refund_id, actor_id, actor_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [row.id, kind, amountCents, String(reason).trim().slice(0, 300), method, stripeRefundId, actor?.id || null, actor?.fullName || actor?.email || null]
    );
    await logChanges(
        row.id,
        [{ field: 'refund', oldValue: null, newValue: `${kind} −$${(amountCents / 100).toFixed(2)} (${method === 'stripe' ? 'card, via Stripe' : 'recorded manually'})` }],
        { actor, reason }
    );
    return { ok: true, method };
}
