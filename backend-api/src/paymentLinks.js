// Linkul de plată pentru comenzile create de dispecer (clienți la telefon): o pagină Stripe Checkout
// pentru prețul rezervării. Plata e confirmată de webhook (payment_intent.succeeded) sau la întoarcerea
// clientului pe pagina /payment-complete (verificarea sesiunii).
import { pool } from './db.js';
import { stripe } from './stripe.js';
import { config } from './config.js';
import { mailSettings } from './mailer.js';
import { VEHICLES } from './pricing.js';
import { syncOrderPayment } from './payments.js';
import crypto from 'node:crypto';

const appBase = (fallback) => mailSettings.appUrl || fallback || '';

/**
 * Linkul trimis clientului: app.reloqmove.com/pay/<token>. Stripe Checkout expiră după cel mult 24 de ore,
 * așa că linkul nostru nu duce direct acolo: la fiecare deschidere creează (sau refolosește) o sesiune valabilă.
 * Funcționează cât timp comanda așteaptă plata.
 */
export async function createPaymentLink(orderId, { base } = {}) {
    const session = await checkoutSession(orderId, { base });
    if (session.error) return session;
    const token = await ensurePayToken(orderId);
    return { url: payUrl(token, base), expiresAt: null, checkoutUrl: session.url };
}

export const payUrl = (token, base) => `${appBase(base)}/pay/${token}`;

async function ensurePayToken(orderId) {
    const [[r]] = await pool.query('SELECT pay_token FROM orders WHERE id = ?', [orderId]);
    if (r?.pay_token) return r.pay_token;
    const token = crypto.randomBytes(16).toString('hex');
    await pool.query('UPDATE orders SET pay_token = COALESCE(pay_token, ?) WHERE id = ?', [token, orderId]);
    const [[again]] = await pool.query('SELECT pay_token FROM orders WHERE id = ?', [orderId]);
    return again.pay_token;
}

/**
 * GET /pay/:token — unde trimitem clientul: pagina Stripe (sesiune nouă dacă cea veche a expirat),
 * sau contul lui dacă e deja plătit / nu mai așteaptă plata.
 */
export async function openPayLink(token, { base } = {}) {
    const root = appBase(base);
    if (!/^[a-f0-9]{32}$/.test(String(token || ''))) return `${root}/account`;
    const [[row]] = await pool.query('SELECT id, code FROM orders WHERE pay_token = ?', [token]);
    if (!row) return `${root}/account`;
    const session = await checkoutSession(row.id, { base });
    if (session.error) return `${root}/account`;
    return session.url;
}

/** Creează (sau recreează, dacă a expirat) sesiunea Stripe Checkout pentru o comandă neplătită. */
async function checkoutSession(orderId, { base } = {}) {
    if (!stripe) return { error: 'Online payments are not enabled.', status: 400 };
    const [[row]] = await pool.query(
        `SELECT o.id, o.code, o.status, o.total_cents, o.currency, o.vehicle, o.schedule_label, o.user_id, o.special_request, o.paid_at,
                o.checkout_session_id, o.payment_link_url, o.payment_link_expires_at, u.email, u.stripe_customer_id
         FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?`,
        [orderId]
    );
    if (!row) return { error: 'Order not found.', status: 404 };
    // Cererile speciale confirmate cu plata cash / după job pot primi linkul și mai târziu (cât timp nu sunt plătite)
    const specialUnpaid = Number(row.special_request) === 1 && !row.paid_at && ['confirmed', 'en_route', 'completed'].includes(row.status);
    if (row.status !== 'pending_payment' && !specialUnpaid) return { error: 'This order is not waiting for payment.', status: 409 };

    // Linkul existent e încă valabil (mai mult de o oră): îl refolosim
    if (row.payment_link_url && row.payment_link_expires_at && new Date(row.payment_link_expires_at).getTime() - Date.now() > 3600e3) {
        return { url: row.payment_link_url, expiresAt: new Date(row.payment_link_expires_at).toISOString() };
    }
    if (row.checkout_session_id) await stripe.checkout.sessions.expire(row.checkout_session_id).catch(() => {});

    const root = appBase(base);
    const special = Number(row.special_request) === 1;
    if (special && !(row.total_cents > 0)) return { error: 'Set the fixed price for this special item move first.', status: 409 };
    const name = special ? `RELOQ Special item move — ${row.code}` : `RELOQ ${VEHICLES[row.vehicle]?.name || 'move'} — ${row.code}`;
    const session = await stripe.checkout.sessions.create(
        {
            mode: 'payment',
            line_items: [
                {
                    quantity: 1,
                    price_data: {
                        currency: row.currency || config.currency,
                        unit_amount: row.total_cents,
                        product_data: {
                            name,
                            description: `${special ? 'Fixed price (crew, special equipment and transportation).' : 'Booking price (reservation, service and transportation).'} ${row.schedule_label || ''}`.trim()
                        }
                    }
                }
            ],
            ...(row.stripe_customer_id ? { customer: row.stripe_customer_id } : { customer_email: row.email, customer_creation: 'always' }),
            payment_method_types: ['card'],
            payment_intent_data: {
                // cardul rămâne salvat pentru manopera de după job (Credit Card on File)
                setup_future_usage: 'off_session',
                description: name,
                metadata: { order_code: row.code, order_id: row.id, user_id: String(row.user_id), source: 'payment_link' }
            },
            metadata: { order_code: row.code, order_id: row.id },
            success_url: `${root}/payment-complete?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${root}/payment-complete?cancelled=1&order=${encodeURIComponent(row.code)}`,
            expires_at: Math.floor(Date.now() / 1000) + 23.5 * 3600
        },
        { idempotencyKey: `paylink-${row.id}-${row.total_cents}-${Date.now() - (Date.now() % 60000)}` }
    );
    const expiresAt = new Date(session.expires_at * 1000);
    await pool.query('UPDATE orders SET checkout_session_id = ?, payment_link_url = ?, payment_link_expires_at = ? WHERE id = ?', [
        session.id,
        session.url,
        expiresAt,
        row.id
    ]);
    return { url: session.url, expiresAt: expiresAt.toISOString() };
}

/**
 * O plată venită prin link: PaymentIntent-ul nu era cunoscut la crearea comenzii, așa că îl legăm
 * de comandă după metadata (doar dacă suma e exact prețul comenzii), apoi marcăm plata.
 */
export async function linkIntentToOrder(intent) {
    const orderId = intent?.metadata?.order_id;
    if (!orderId || intent.metadata?.source !== 'payment_link') return null;
    await pool.query(
        "UPDATE orders SET stripe_payment_intent_id = ? WHERE id = ? AND stripe_payment_intent_id IS NULL AND status = 'pending_payment'",
        [intent.id, orderId]
    );
    return syncOrderPayment(intent.id);
}

/** Întoarcerea de pe Stripe Checkout: verificăm sesiunea și marcăm plata (dacă webhook-ul n-a făcut-o deja). */
export async function completeCheckout(sessionId) {
    if (!stripe) return { error: 'Online payments are not enabled.', status: 400 };
    const session = await stripe.checkout.sessions.retrieve(String(sessionId), { expand: ['payment_intent'] }).catch(() => null);
    if (!session) return { error: 'Payment session not found.', status: 404 };
    const intent = session.payment_intent;
    const code = session.metadata?.order_code || null;
    if (session.payment_status !== 'paid' || !intent) return { paid: false, orderCode: code };
    const result = await linkIntentToOrder(typeof intent === 'string' ? await stripe.paymentIntents.retrieve(intent) : intent);
    return { paid: Boolean(result?.order?.paidOnline), orderCode: code, schedule: result?.order?.scheduleText || null };
}
