// Plata manoperei după job.
// Stări (orders.labor_status):
//   none           — jobul nu e gata sau nu există timp măsurat
//   pending_review — jobul s-a terminat; dispecerul verifică timpul înainte de cerere
//   requested      — clientul a primit cererea de plată (email + în cont)
//   paid           — plătit online (Stripe)
//   paid_cash      — plătit cash (bifat de șofer sau de dispecer)
//   waived         — fără taxă de manoperă (decizia dispecerului)
import { pool } from './db.js';
import { logChanges } from './audit.js';
import { sendFinalReceipts } from './receipts.js';
import { stripe, customerFields } from './stripe.js';
import { config } from './config.js';
import { toOrderDto, ORDER_WITH_CUSTOMER_SQL, laborActual, laborExtras, laborExtrasCents } from './orders.js';
import { getSetting } from './settings.js';
import { notifyLaborPaymentRequest, notifyLaborPaid } from './emails.js';
import { waitForMail } from './mailer.js';

export const UNPAID_LABOR = ['pending_review', 'requested'];

async function loadRow(code) {
    const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.code = ?`, [code]);
    return rows[0] || null;
}
const dto = (row) => toOrderDto(row, { includeCustomer: true, includeDriver: true });

/**
 * Suma de plată după job, în cenți: timpul final (măsurat sau corectat de dispecer)
 * + serviciile suplimentare adăugate de șofer / dispecer.
 */
function laborCents(row) {
    const l = laborActual(row);
    const total = (l ? Math.round(l.amount * 100) : 0) + laborExtrasCents(row);
    return total > 0 ? total : null;
}

/** Anulează plata Stripe pregătită pentru manoperă (ex. suma s-a schimbat sau s-a plătit cash). */
async function cancelLaborIntent(row) {
    if (!stripe || !row.labor_payment_intent_id) return;
    await stripe.paymentIntents.cancel(row.labor_payment_intent_id).catch(() => {});
    await pool.query('UPDATE orders SET labor_payment_intent_id = NULL WHERE id = ?', [row.id]);
}

/** Trimite clientului cererea de plată (status → requested). */
export async function requestLaborPayment(code) {
    const row = await loadRow(code);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (row.status !== 'completed') return { error: 'The job has to be completed first.', status: 409 };
    const amount = laborCents(row);
    if (!amount) return { error: 'There is no labor time for this job yet. Enter the minutes first.', status: 409 };
    if (!['none', 'pending_review', 'requested'].includes(row.labor_status)) {
        return { error: 'Labor for this job is already settled.', status: 409 };
    }
    if (row.labor_cents !== amount) await cancelLaborIntent(row);
    await pool.query(
        "UPDATE orders SET labor_status = 'requested', labor_cents = ?, labor_requested_at = UTC_TIMESTAMP() WHERE id = ?",
        [amount, row.id]
    );
    const order = dto(await loadRow(code));
    await waitForMail(notifyLaborPaymentRequest(order));
    return { order };
}

/**
 * La finalul jobului (șoferul apasă Stop sau dispecerul pune „Completed”): calculează manopera și,
 * după setare, trimite imediat cererea de plată sau o lasă la verificarea dispecerului.
 */
export async function onJobCompleted(code) {
    const row = await loadRow(code);
    if (!row || row.status !== 'completed' || row.labor_status !== 'none') return;
    if (Number(row.special_request)) {
        // Preț fix: nu se facturează timp; jobul e închis → chitanța finală și cererea de review
        await pool.query("UPDATE orders SET labor_status = 'included', labor_cents = 0 WHERE id = ? AND labor_status = 'none'", [row.id]);
        // Plata cash / după job încă neîncasată: chitanța finală pleacă după ce dispecerul marchează plata
        if (row.paid_at) await sendFinalReceipts(row.code);
        return;
    }
    const amount = laborCents(row);
    if (!amount) return; // fără timp măsurat: dispecerul introduce minutele
    await pool.query("UPDATE orders SET labor_status = 'pending_review', labor_cents = ? WHERE id = ? AND labor_status = 'none'", [
        amount,
        row.id
    ]);
    if ((await getSetting('labor_auto_request')) === 'true') await requestLaborPayment(code);
}

/**
 * Clientul plătește cu cardul direct pe telefonul șoferului: manopera trece în „requested”
 * fără email (clientul e de față), ca să se poată crea plata Stripe.
 */
export async function prepareLaborForCard(code) {
    const row = await loadRow(code);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (row.status !== 'completed') return { error: 'The job has to be completed first.', status: 409 };
    const amount = laborCents(row);
    if (!amount) return { error: 'There is no labor time for this job yet.', status: 409 };
    if (!['none', 'pending_review', 'requested'].includes(row.labor_status)) return { error: 'Labor for this job is already settled.', status: 409 };
    if (row.labor_cents !== amount) await cancelLaborIntent(row);
    if (row.labor_status !== 'requested' || row.labor_cents !== amount) {
        await pool.query(
            "UPDATE orders SET labor_status = 'requested', labor_cents = ?, labor_requested_at = COALESCE(labor_requested_at, UTC_TIMESTAMP()) WHERE id = ?",
            [amount, row.id]
        );
    }
    return { row: await loadRow(code) };
}

/**
 * „Credit Card on File”: manopera se încasează de pe cardul cu care clientul a plătit rezervarea
 * (salvat la Stripe cu acordul lui). Dacă banca refuză sau cere confirmare, clientul plătește cu alt card.
 */
export async function chargeCardOnFile(code) {
    if (!stripe) return { error: 'Card payments are not enabled.', status: 400 };
    const prepared = await prepareLaborForCard(code);
    if (prepared.error) return prepared;
    const row = prepared.row;
    if (!row.card_on_file_pm || !row.card_on_file_customer) {
        return { error: 'There is no card on file for this booking. Use a new card or cash.', status: 409 };
    }
    // o eventuală plată începută din link se anulează, ca să nu se poată plăti de două ori
    if (row.labor_payment_intent_id) {
        const existing = await stripe.paymentIntents.retrieve(row.labor_payment_intent_id).catch(() => null);
        if (existing?.status === 'succeeded') return syncLaborPayment(existing.id);
        await cancelLaborIntent(row);
    }
    let intent;
    try {
        intent = await stripe.paymentIntents.create(
            {
                amount: row.labor_cents,
                currency: config.currency,
                customer: row.card_on_file_customer,
                payment_method: row.card_on_file_pm,
                payment_method_types: ['card'],
                off_session: true,
                confirm: true,
                receipt_email: row.customer_email || undefined,
                description: `RELOQ labor — ${row.code}`,
                metadata: { kind: 'labor', order_code: row.code, order_id: row.id, source: 'card_on_file' }
            },
            { idempotencyKey: `labor-cof-${row.id}-${row.labor_cents}-${new Date(row.labor_requested_at || 0).getTime()}` }
        );
    } catch (err) {
        const why = err.code === 'authentication_required' ? 'the bank asks the customer to confirm this payment' : err.message || 'the card was declined';
        return { error: `The card on file could not be charged (${why}). Use a new card or cash.`, status: 402 };
    }
    await pool.query('UPDATE orders SET labor_payment_intent_id = ? WHERE id = ?', [intent.id, row.id]);
    const result = await syncLaborPayment(intent.id);
    if (!result.paid) return { error: 'The card on file payment did not go through. Use a new card or cash.', status: 402 };
    return result;
}

/** Plătit cash (șofer sau dispecer). */
export async function markLaborCash(code, method = 'cash') {
    method = method === 'check' ? 'check' : 'cash';
    const row = await loadRow(code);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (!['none', ...UNPAID_LABOR].includes(row.labor_status) || row.status !== 'completed') {
        return { error: 'Labor for this job is already settled.', status: 409 };
    }
    await cancelLaborIntent(row);
    await pool.query(
        "UPDATE orders SET labor_status = 'paid_cash', labor_cents = COALESCE(?, labor_cents), labor_paid_at = UTC_TIMESTAMP(), labor_payment_method = ? WHERE id = ?",
        [laborCents(row), method, row.id]
    );
    await sendFinalReceipts(code);
    return { order: dto(await loadRow(code)) };
}

export async function waiveLabor(code) {
    const row = await loadRow(code);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (!['none', ...UNPAID_LABOR].includes(row.labor_status)) return { error: 'Labor for this job is already settled.', status: 409 };
    await cancelLaborIntent(row);
    await pool.query("UPDATE orders SET labor_status = 'waived', labor_cents = 0 WHERE id = ?", [row.id]);
    if (row.status === 'completed') await sendFinalReceipts(code);
    return { order: dto(await loadRow(code)) };
}

/** Redeschide (ex. „cash” bifat din greșeală) — înapoi la verificare. Nu se aplică plăților online. */
export async function reopenLabor(code) {
    const row = await loadRow(code);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (!['paid_cash', 'waived'].includes(row.labor_status)) return { error: 'Only cash or waived labor can be reopened.', status: 409 };
    await pool.query(
        "UPDATE orders SET labor_status = 'pending_review', labor_cents = ?, labor_paid_at = NULL, labor_payment_method = NULL, labor_choice = NULL WHERE id = ?",
        [laborCents(row), row.id]
    );
    return { order: dto(await loadRow(code)) };
}

/** Dispecerul corectează minutele (null = revine la timpul măsurat). */
export async function setLaborMinutes(code, minutes, { actor = null, reason = null } = {}) {
    const row = await loadRow(code);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (!['none', ...UNPAID_LABOR].includes(row.labor_status)) return { error: 'Labor for this job is already settled.', status: 409 };
    const before = laborActual(row);
    await pool.query('UPDATE orders SET labor_minutes_override = ? WHERE id = ?', [minutes, row.id]);
    // Corectura se păstrează în jurnal: minutele de dinainte, cele noi, cine și de ce
    await logChanges(
        row.id,
        [{ field: 'labor_minutes', oldValue: before ? `${before.elapsedMinutes} min${before.adjusted ? ' (corrected)' : ' (measured)'}` : null, newValue: minutes == null ? 'measured time' : `${minutes} min` }],
        { actor, reason }
    );
    const updated = await loadRow(code);
    const amount = laborCents(updated);
    if (row.labor_status !== 'none') {
        if (amount !== row.labor_cents) await cancelLaborIntent(updated);
        await pool.query('UPDATE orders SET labor_cents = ? WHERE id = ?', [amount, row.id]);
    } else if (updated.status === 'completed' && amount) {
        await pool.query("UPDATE orders SET labor_status = 'pending_review', labor_cents = ? WHERE id = ?", [amount, row.id]);
    }
    return { order: dto(await loadRow(code)) };
}

/**
 * Serviciile suplimentare (Additional services) de după job: înlocuiește lista întreagă.
 * extras = [{ name, note, cents }]; suma se adaugă la manoperă (aceeași plată).
 */
export async function setLaborExtras(code, extras, { actor = null, source = 'driver' } = {}) {
    const row = await loadRow(code);
    if (!row) return { error: 'Order not found.', status: 404 };
    if (Number(row.special_request)) return { error: 'Special item moves have a fixed price.', status: 409 };
    if (row.status !== 'completed') return { error: 'Stop the labor timer first.', status: 409 };
    if (!['none', ...UNPAID_LABOR].includes(row.labor_status)) return { error: 'Labor for this job is already settled.', status: 409 };
    const before = laborExtras(row);
    await pool.query('UPDATE orders SET labor_extras = ? WHERE id = ?', [extras.length ? JSON.stringify(extras) : null, row.id]);
    const fmt = (list) => (list.length ? list.map((x) => `${x.name}${x.note ? ` (${x.note})` : ''} $${Number(x.amount ?? x.cents / 100).toFixed(2)}`).join('; ') : '—');
    await logChanges(row.id, [{ field: 'additional_services', oldValue: fmt(before), newValue: fmt(extras) }], {
        actor,
        reason: source === 'driver' ? `Added by the driver${row.driver_name ? ` (${row.driver_name})` : ''}` : null
    });
    const updated = await loadRow(code);
    const amount = laborCents(updated);
    if (row.labor_status !== 'none') {
        if (amount !== row.labor_cents) await cancelLaborIntent(updated);
        if (amount) await pool.query('UPDATE orders SET labor_cents = ? WHERE id = ?', [amount, row.id]);
        else await pool.query("UPDATE orders SET labor_status = 'none', labor_cents = NULL WHERE id = ?", [row.id]);
    } else if (amount) {
        await pool.query("UPDATE orders SET labor_status = 'pending_review', labor_cents = ? WHERE id = ?", [amount, row.id]);
    }
    return { order: dto(await loadRow(code)) };
}

/** Validează lista trimisă de șofer / dispecer → [{ name, note, cents }] sau { error }. */
export function parseLaborExtras(input) {
    if (!Array.isArray(input) || input.length > 20) return { error: 'Up to 20 additional services.' };
    const list = [];
    for (const x of input) {
        const name = String(x?.name || '').trim().slice(0, 80);
        const note = String(x?.note || '').trim().slice(0, 160);
        const amount = Number(x?.amount);
        if (name.length < 2) return { error: 'Choose a service.' };
        if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) return { error: `Enter the cost for “${name}” (up to $10,000).` };
        list.push({ name, note, cents: Math.round(amount * 100) });
    }
    return { list };
}

/** Plata online a clientului: PaymentIntent pentru suma cerută (refolosit dacă suma e aceeași). */
export async function laborPaymentIntent(row, email) {
    if (!stripe) return { error: 'Online payments are not enabled.', status: 400 };
    if (row.labor_status !== 'requested' || !row.labor_cents) return { error: 'There is no labor payment due for this booking.', status: 409 };
    if (row.labor_payment_intent_id) {
        const existing = await stripe.paymentIntents.retrieve(row.labor_payment_intent_id).catch(() => null);
        if (existing && existing.amount === row.labor_cents && !['canceled', 'succeeded'].includes(existing.status)) {
            return { clientSecret: existing.client_secret };
        }
    }
    const { customer, meta } = await customerFields(row.user_id, { name: row.customer_name, email });
    const intent = await stripe.paymentIntents.create({
        ...(customer ? { customer } : {}),
        amount: row.labor_cents,
        currency: config.currency,
        // card include Apple Pay și Google Pay; fără metode cu redirect (Amazon Pay) pentru această plată
        payment_method_types: ['card'],
        receipt_email: email,
        description: `RELOQ labor — ${row.code}`,
        metadata: { kind: 'labor', order_code: row.code, order_id: row.id, ...meta }
    }, {
        // o cheie per cerere de plată (sumă + momentul cererii): dublu-click nu creează două plăți
        idempotencyKey: `labor-${row.id}-${row.labor_cents}-${new Date(row.labor_requested_at || 0).getTime()}`
    });
    await pool.query('UPDATE orders SET labor_payment_intent_id = ? WHERE id = ?', [intent.id, row.id]);
    return { clientSecret: intent.client_secret };
}

/** Verifică plata manoperei la Stripe și o marchează (browser + webhook; doar primul apel trimite emailul). */
export async function syncLaborPayment(paymentIntentId) {
    const [found] = await pool.query('SELECT code, labor_cents FROM orders WHERE labor_payment_intent_id = ?', [paymentIntentId]);
    if (!found[0]) return { order: null, paid: false };
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
    const paid = intent.status === 'succeeded' && intent.amount_received === found[0].labor_cents;
    if (paid) {
        const [result] = await pool.query(
            "UPDATE orders SET labor_status = 'paid', labor_paid_at = UTC_TIMESTAMP(), labor_payment_method = 'stripe' WHERE labor_payment_intent_id = ? AND labor_status = 'requested'",
            [paymentIntentId]
        );
        const order = dto(await loadRow(found[0].code));
        if (result.affectedRows === 1) await sendFinalReceipts(found[0].code);
        return { order, paid: true, status: intent.status };
    }
    return { order: dto(await loadRow(found[0].code)), paid: false, status: intent.status };
}
