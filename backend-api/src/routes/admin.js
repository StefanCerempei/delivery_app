import { Router } from 'express';
import { pool } from '../db.js';
import { requireAdmin, requireOwner } from '../auth.js';
import { statusSchema, driverSchema, assignDriverSchema, adminOrderUpdateSchema, discountCodeSchema, discountPeriodSchema, adminCreateOrderSchema, parseBody } from '../validation.js';
import crypto from 'node:crypto';
import { insertOrderRow, newOrderCode } from '../orders.js';
import { priceFor as priceForVehicle, MAX_DISTANCE_MILES, VEHICLES } from '../pricing.js';
import { withSlot } from '../slots.js';
import { activeDiscount, checkDiscount, discountCents } from '../discounts.js';
import { createPaymentLink } from '../paymentLinks.js';
import { stripe } from '../stripe.js';
import { notifyPaymentLink } from '../emails.js';
import { config } from '../config.js';
import { inServiceArea, OUTSIDE_AREA_MESSAGE } from '../serviceArea.js';
import { listDiscounts } from '../discounts.js';
import { logChanges, orderHistory } from '../audit.js';
import { signaturesFor, signatureImage } from '../signatures.js';
import { refundsFor, refundable, createRefund } from '../refunds.js';
import { listLeads, recoverySettings, saveRecoverySettings, sendRecovery } from '../leads.js';
import { receiptData, buildReceiptPdf, sendFinalReceipts, sendReviewRequest } from '../receipts.js';
import { getTrip, priceFor, priceLines, currentPricing, validatePricing, savePricing, resetPricing, pricingUpdatedInfo } from '../pricing.js';
import { scheduleLabel } from './orders.js';
import { businessTodayUTC } from '../time.js';
import { toOrderDto, ORDER_WITH_CUSTOMER_SQL, laborActual } from '../orders.js';
import { notifyStatusChange, notifyOrderConfirmed, notifyDriverAssigned, notifyDriverRemoved, notifyOrderUpdated } from '../emails.js';
import { waitForMail } from '../mailer.js';
import { slotTakenByOther, blockedSlots } from '../slots.js';
import { ensureDriverToken, jobUrl, stampStatus, sendDriverReminders, tomorrowDate } from '../jobs.js';
import { parseDateOnly } from '../time.js';
import { emailLoginLink } from './driverPortal.js';
import { revokeDriverSessions } from '../driverAuth.js';
import { getSettings, setSetting } from '../settings.js';
import bcrypt from 'bcryptjs';
import { onJobCompleted, requestLaborPayment, markLaborCash, waiveLabor, reopenLabor, setLaborMinutes, setLaborExtras, parseLaborExtras } from '../labor.js';

const router = Router();

const UNPAID_ONLINE_HIDDEN = "NOT (o.status = 'pending_payment' AND o.stripe_payment_intent_id IS NOT NULL)";
// Comenzi la care șoferul trebuie să se prezinte (primește emailul cu jobul doar pentru acestea).
const DRIVER_NOTIFY_STATUSES = ['confirmed', 'en_route'];
// Comenzi încă „pe drum” (contează ca joburi viitoare ale șoferului).
const UPCOMING_STATUSES = ['paid', 'confirmed', 'en_route'];

// Toate rutele de aici cer cont de dispecer, verificat pe server.
router.use(requireAdmin);

const loadOrder = async (code) => {
    const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.code = ?`, [code]);
    return rows[0] ? toOrderDto(rows[0], { includeCustomer: true, includeDriver: true }) : null;
};

/* ---------------------------------- Comenzi ---------------------------------- */

router.get('/orders', async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    // Comenzile cu plată online începută dar neterminată (coș abandonat) nu ajung la dispecer:
    // o comandă apare în dispecerat abia după ce transportul e plătit.
    const conditions = [UNPAID_ONLINE_HIDDEN];
    const params = [];
    if (status) {
        conditions.push('o.status = ?');
        params.push(status);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const [rows] = await pool.query(
        `${ORDER_WITH_CUSTOMER_SQL} ${where} ORDER BY o.created_at DESC LIMIT 200`,
        params
    );
    res.json({ orders: rows.map((r) => toOrderDto(r, { includeCustomer: true, includeDriver: true })) });
});

router.get('/orders/:code', async (req, res) => {
    const order = await loadOrder(req.params.code);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    res.json({ order });
});

/**
 * PATCH /admin/orders/:code — dispecerul modifică comanda: adrese (+ etaj / lift / acces), data și ora,
 * vehiculul, obiectele. Traseul se recalculează; prețul se recalculează doar dacă nu s-a plătit online
 * (altfel se întoarce doar estimarea nouă, iar diferența se reglează manual).
 */
router.patch('/orders/:code', async (req, res) => {
    const data = parseBody(adminOrderUpdateSchema, req, res);
    if (!data) return;
    const [rows] = await pool.query('SELECT * FROM orders WHERE code = ?', [req.params.code]);
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    if (['completed', 'cancelled'].includes(row.status)) {
        return res.status(409).json({ error: 'Completed or cancelled orders can’t be edited.' });
    }

    const sets = [];
    const params = [];
    const changes = [];
    const logged = [];
    const set = (column, value) => {
        sets.push(`${column} = ?`);
        params.push(value);
        logged.push({ field: column, oldValue: row[column], newValue: value });
    };
    const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;

    let pickup = { address: row.pickup_address, lat: Number(row.pickup_lat), lng: Number(row.pickup_lng) };
    let dropoff = { address: row.dropoff_address, lat: Number(row.dropoff_lat), lng: Number(row.dropoff_lng) };
    let routeChanged = false;
    for (const [key, label] of [['pickup', 'pickup address'], ['dropoff', 'drop-off address']]) {
        const loc = data[key];
        const cur = key === 'pickup' ? pickup : dropoff;
        if (loc && (loc.address !== cur.address || !near(loc.lat, cur.lat) || !near(loc.lng, cur.lng))) {
            set(`${key}_address`, loc.address);
            set(`${key}_lat`, loc.lat);
            set(`${key}_lng`, loc.lng);
            if (key === 'pickup') pickup = loc;
            else dropoff = loc;
            routeChanged = true;
            changes.push(label);
        }
    }
    for (const [key, column, label] of [['pickupDetails', 'pickup_details', 'pickup details'], ['dropoffDetails', 'dropoff_details', 'drop-off details']]) {
        if (data[key] === undefined) continue;
        const json = data[key] ? JSON.stringify(data[key]) : null;
        if (json !== (row[column] || null)) {
            set(column, json);
            changes.push(label);
        }
    }

    if (data.schedule) {
        const day = parseDateOnly(data.schedule.date);
        if (!day) return res.status(400).json({ error: 'Pick a valid date.' });
        if (day < businessTodayUTC()) return res.status(400).json({ error: 'The new date is in the past.' });
        const scheduledFor = `${data.schedule.date} ${data.schedule.slot}:00`;
        const current = row.scheduled_for ? new Date(row.scheduled_for).toISOString().slice(0, 16).replace('T', ' ') : null;
        if (current !== scheduledFor.slice(0, 16)) {
            const other = await slotTakenByOther(row.id, scheduledFor);
            if (other) return res.status(409).json({ error: `That arrival window is already booked by order ${other}.` });
            set('schedule_type', 'scheduled');
            set('scheduled_for', scheduledFor);
            set('schedule_label', scheduleLabel(day, data.schedule.slot));
            changes.push('arrival window');
        }
    }

    const vehicle = data.vehicle || row.vehicle;
    if (data.vehicle && data.vehicle !== row.vehicle) {
        set('vehicle', data.vehicle);
        routeChanged = true;
        changes.push('vehicle');
    }
    if (data.itemsDescription !== undefined && data.itemsDescription !== row.items_description) {
        set('items_description', data.itemsDescription);
        changes.push('items');
    }

    // Traseu / vehicul schimbat: distanța, timpii și tariful de manoperă se recalculează
    let priceChange = null;
    if (routeChanged) {
        const trip = await getTrip(pickup, dropoff);
        const price = priceFor(vehicle, trip);
        set('distance_miles', trip.distanceMiles);
        set('duration_mins', trip.durationMins);
        set('outbound_mins', trip.outboundMins);
        set('return_mins', trip.returnMins);
        const fixedPrice = Number(row.special_request) === 1; // „Special Item Moving”: prețul fix nu se recalculează
        if (!fixedPrice && (!row.labor_status || row.labor_status === 'none')) set('labor_cents_per_min', price.laborCentsPerMin);
        // Plătit online (sau plata online pornită): suma plătită rămâne; altfel prețul se actualizează
        const applied = !fixedPrice && !row.paid_at && !row.stripe_payment_intent_id && !row.paypal_capture_id;
        if (applied) {
            set('base_fare_cents', price.serviceFeeCents);
            set('distance_cost_cents', price.transportationCents);
            set('time_cost_cents', price.reservationFeeCents);
            // Discountul comenzii (dacă are) se păstrează: același procent din noul preț
            const off = row.discount_percent ? Math.round((price.totalCents * Number(row.discount_percent)) / 100) : 0;
            set('total_cents', price.totalCents - off);
            if (row.discount_percent) set('discount_cents', off);
            set('pricing_version', 2);
        }
        const offEst = row.discount_percent ? Math.round((price.totalCents * Number(row.discount_percent)) / 100) : 0;
        priceChange = fixedPrice ? null : { current: row.total_cents / 100, estimated: (price.totalCents - offEst) / 100, applied };
    }

    if (!sets.length) return res.json({ order: await loadOrder(req.params.code), changes: [], priceChange });
    await pool.query(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`, [...params, row.id]);
    await logChanges(row.id, logged, { actor: req.user, reason: data.reason });

    let order = await loadOrder(req.params.code);
    if (data.notify && changes.length && !['pending_payment'].includes(order.status)) {
        const mails = [notifyOrderUpdated(order, changes)];
        if (order.driver?.notifiedAt) {
            order.jobUrl = jobUrl(await ensureDriverToken(order.id));
            mails.push(notifyDriverAssigned(order, { updated: true }));
        }
        await waitForMail(Promise.all(mails));
    }
    res.json({ order, changes, priceChange });
});

/** Numele șoferului (pentru jurnal). */
async function driverName(id) {
    if (!id) return null;
    const [[d]] = await pool.query('SELECT full_name FROM drivers WHERE id = ?', [id]);
    return d?.full_name || `#${id}`;
}

async function orderIdByCode(code) {
    const [[r]] = await pool.query('SELECT id FROM orders WHERE code = ?', [code]);
    return r?.id || null;
}

/** GET /admin/orders/:code/signatures — semnăturile clientului (fără imagini). */
router.get('/orders/:code/signatures', async (req, res) => {
    const id = await orderIdByCode(req.params.code);
    if (!id) return res.status(404).json({ error: 'Order not found.' });
    res.json({ signatures: await signaturesFor(id) });
});

/** GET /admin/orders/:code/signatures/:kind.png — imaginea semnăturii (start / end). */
router.get('/orders/:code/signatures/:kind.png', async (req, res) => {
    if (!['start', 'end', 'driver'].includes(req.params.kind)) return res.status(404).end();
    const id = await orderIdByCode(req.params.code);
    const img = id ? await signatureImage(id, req.params.kind) : null;
    if (!img) return res.status(404).end();
    res.type('png').set('Cache-Control', 'private, max-age=3600').send(img);
});

/** GET /admin/orders/:code/receipt.pdf — chitanța oficială (PDF), oricând; înainte de plata manoperei arată „not settled”. */
router.get('/orders/:code/receipt.pdf', requireOwner, async (req, res) => {
    const d = await receiptData(req.params.code);
    if (!d) return res.status(404).json({ error: 'Order not found.' });
    const pdf = await buildReceiptPdf(d);
    res.type('application/pdf')
        .set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="RELOQ-receipt-${d.order.id}.pdf"`)
        .set('Cache-Control', 'no-store')
        .send(pdf);
});

/** POST /admin/orders/:code/receipt/resend — retrimite chitanța clientului și PDF-ul firmei. */
router.post('/orders/:code/receipt/resend', async (req, res) => {
    const id = await orderIdByCode(req.params.code);
    if (!id) return res.status(404).json({ error: 'Order not found.' });
    await pool.query('UPDATE orders SET receipt_sent_at = NULL WHERE id = ?', [id]);
    await sendFinalReceipts(req.params.code);
    res.json({ ok: true });
});

/** POST /admin/orders/:code/review-request — (re)trimite clientului emailul „Rate us” (doar joburi terminate). */
router.post('/orders/:code/review-request', async (req, res) => {
    const [[row]] = await pool.query('SELECT id, status FROM orders WHERE code = ?', [req.params.code]);
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    if (row.status !== 'completed') return res.status(409).json({ error: 'The review request can be sent after the job is completed.' });
    await pool.query('UPDATE orders SET review_requested_at = NULL WHERE id = ?', [row.id]);
    if (!(await sendReviewRequest(req.params.code))) return res.status(502).json({ error: 'The email could not be sent. Check the email settings.' });
    res.json({ ok: true });
});

/** GET /admin/orders/:code/refunds — rambursările și cât se mai poate rambursa. */
router.get('/orders/:code/refunds', async (req, res) => {
    const [[row]] = await pool.query('SELECT * FROM orders WHERE code = ?', [req.params.code]);
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    res.json({ refunds: await refundsFor(row.id), refundable: await refundable(row) });
});

/** POST /admin/orders/:code/refund { kind: booking|labor, amount (dolari), reason } — doar proprietarul. */
router.post('/orders/:code/refund', requireOwner, async (req, res) => {
    const result = await createRefund(
        req.params.code,
        { kind: req.body?.kind, amountCents: Math.round(Number(req.body?.amount) * 100), reason: req.body?.reason },
        req.user
    );
    if (result.error) return res.status(result.status).json({ error: result.error });
    const [[row]] = await pool.query('SELECT * FROM orders WHERE code = ?', [req.params.code]);
    res.json({ method: result.method, refunds: await refundsFor(row.id), refundable: await refundable(row) });
});

/** GET /admin/orders/:code/history — jurnalul modificărilor. */
router.get('/orders/:code/history', async (req, res) => {
    const id = await orderIdByCode(req.params.code);
    if (!id) return res.status(404).json({ error: 'Order not found.' });
    res.json({ history: await orderHistory(id) });
});

/** Verifică șoferul ales; întoarce mesajul de eroare sau null. */
async function driverProblem(driverId) {
    if (driverId == null) return null;
    const [rows] = await pool.query('SELECT active FROM drivers WHERE id = ?', [driverId]);
    if (!rows[0]) return 'This driver no longer exists.';
    if (!rows[0].active) return 'This driver is archived. Reactivate them on the Drivers page first.';
    return null;
}

/**
 * Emailurile către șoferi după o schimbare de șofer și/sau status:
 *   - șoferul vechi (înlocuit) → „job removed”; dacă comanda s-a anulat → „job cancelled”;
 *   - șoferul nou → „new job”, doar când comanda e confirmată / pe drum și nu l-a primit deja.
 */
async function sendDriverEmails(before, after, { resend = false } = {}) {
    const oldDriver = before.driver;
    const newDriver = after.driver;
    const changed = (oldDriver?.id || null) !== (newDriver?.id || null);
    const mails = [];

    if (oldDriver?.notifiedAt && changed && before.status !== 'cancelled') {
        mails.push(notifyDriverRemoved(after, oldDriver, { cancelled: after.status === 'cancelled' }));
    } else if (newDriver && after.status === 'cancelled' && before.status !== 'cancelled' && newDriver.notifiedAt) {
        mails.push(notifyDriverRemoved(after, newDriver, { cancelled: true }));
    }

    const shouldNotify =
        newDriver && DRIVER_NOTIFY_STATUSES.includes(after.status) && (changed || resend || !newDriver.notifiedAt);
    if (shouldNotify) {
        after.jobUrl = jobUrl(await ensureDriverToken(after.id));
        mails.push(
            notifyDriverAssigned(after).then(async (sent) => {
                if (sent) await pool.query('UPDATE orders SET driver_notified_at = UTC_TIMESTAMP() WHERE code = ?', [after.id]);
                return sent;
            })
        );
    }
    return { mails, driverNotified: Boolean(shouldNotify) };
}

router.patch('/orders/:code/status', async (req, res) => {
    const data = parseBody(statusSchema, req, res);
    if (!data) return;

    const [raw] = await pool.query('SELECT id, status, scheduled_for, stripe_payment_intent_id FROM orders WHERE code = ?', [
        req.params.code
    ]);
    if (!raw[0]) return res.status(404).json({ error: 'Order not found.' });

    // O comandă cu plată online se confirmă doar după ce transportul a fost plătit.
    if (data.status === 'confirmed' && raw[0].status === 'pending_payment' && raw[0].stripe_payment_intent_id) {
        return res.status(409).json({ error: 'This order has not been paid yet. It can be confirmed after the online payment goes through.' });
    }

    // Reactivarea unei comenzi anulate: doar dacă ora ei nu a fost luată între timp de altă comandă.
    if (raw[0].status === 'cancelled' && data.status !== 'cancelled') {
        const other = await slotTakenByOther(raw[0].id, raw[0].scheduled_for);
        if (other) return res.status(409).json({ error: `This arrival window is now booked by order ${other}.` });
    }

    const problem = await driverProblem(data.driverId);
    if (problem) return res.status(409).json({ error: problem });

    const before = await loadOrder(req.params.code);

    if (data.driverId !== undefined && data.driverId !== (before.driver?.id ?? null)) {
        // Alt șofer → link de job nou (cel vechi nu mai merge)
        await pool.query('UPDATE orders SET status = ?, driver_id = ?, driver_notified_at = NULL, driver_token = NULL WHERE code = ?', [
            data.status,
            data.driverId,
            req.params.code
        ]);
    } else {
        await pool.query('UPDATE orders SET status = ? WHERE code = ?', [data.status, req.params.code]);
    }
    await stampStatus(req.params.code, data.status);
    if (data.status === 'completed' && before.status !== 'completed') await onJobCompleted(req.params.code);
    await logChanges(
        raw[0].id,
        [
            { field: 'status', oldValue: before.status, newValue: data.status },
            ...(data.driverId !== undefined ? [{ field: 'driver', oldValue: before.driver?.fullName, newValue: await driverName(data.driverId) }] : [])
        ],
        { actor: req.user }
    );

    let order = await loadOrder(req.params.code);
    const mails = [];

    // Emailul către client pleacă doar la o schimbare reală de status (nu la dublu-click)
    if (before.status !== data.status) {
        // Când dispecerul acceptă comanda („confirmed”), clientul primește emailul de confirmare.
        mails.push(data.status === 'confirmed' ? notifyOrderConfirmed(order) : notifyStatusChange(order));
    }
    const driverMails = await sendDriverEmails(before, order);
    mails.push(...driverMails.mails);

    // Pe Hostinger emailurile trebuie trimise înainte de răspuns
    await waitForMail(Promise.all(mails));
    if (driverMails.driverNotified) order = await loadOrder(req.params.code);

    res.json({ order });
});

/** Alocă / schimbă / scoate șoferul unei comenzi (fără să schimbe statusul). */
router.patch('/orders/:code/driver', async (req, res) => {
    const data = parseBody(assignDriverSchema, req, res);
    if (!data) return;

    const before = await loadOrder(req.params.code);
    if (!before) return res.status(404).json({ error: 'Order not found.' });

    const problem = await driverProblem(data.driverId);
    if (problem) return res.status(409).json({ error: problem });

    if (data.driverId !== (before.driver?.id ?? null)) {
        await pool.query('UPDATE orders SET driver_id = ?, driver_notified_at = NULL, driver_token = NULL WHERE code = ?', [
            data.driverId,
            req.params.code
        ]);
    }

    let order = await loadOrder(req.params.code);
    await logChanges(await orderIdByCode(req.params.code), [{ field: 'driver', oldValue: before.driver?.fullName, newValue: order.driver?.fullName }], {
        actor: req.user
    });
    const { mails, driverNotified } = await sendDriverEmails(before, order, { resend: data.resend });
    await waitForMail(Promise.all(mails));
    if (driverNotified) order = await loadOrder(req.params.code);

    res.json({ order });
});

/**
 * POST /admin/orders/:code/labor { action, minutes }
 *   request — aprobă și trimite clientului cererea de plată (sau o retrimite)
 *   cash    — plătit cash   ·  waive — fără taxă  ·  reopen — anulează cash/waive
 *   minutes — corectează minutele (null = timpul măsurat)
 */
router.post('/orders/:code/labor', async (req, res) => {
    const { action } = req.body || {};
    let result;
    if (action === 'minutes') {
        const m = req.body.minutes;
        if (m !== null && !(Number.isInteger(m) && m >= 0 && m <= 24 * 60)) {
            return res.status(400).json({ error: 'Minutes must be a whole number between 0 and 1440.' });
        }
        const reason = String(req.body.reason || '').trim();
        if (reason.length < 3) return res.status(400).json({ error: 'Please write the reason for the correction.' });
        result = await setLaborMinutes(req.params.code, m, { actor: req.user, reason });
    } else if (action === 'extras') {
        const parsed = parseLaborExtras(req.body.extras);
        if (parsed.error) return res.status(400).json({ error: parsed.error });
        result = await setLaborExtras(req.params.code, parsed.list, { actor: req.user, source: 'dispatch' });
    } else if (action === 'request') result = await requestLaborPayment(req.params.code);
    else if (action === 'cash') result = await markLaborCash(req.params.code);
    else if (action === 'waive') result = await waiveLabor(req.params.code);
    else if (action === 'reopen') result = await reopenLabor(req.params.code);
    else return res.status(400).json({ error: 'Unknown action.' });
    if (result.error) return res.status(result.status).json({ error: result.error });
    if (!['minutes', 'extras'].includes(action)) {
        await logChanges(await orderIdByCode(req.params.code), [{ field: 'labor', oldValue: null, newValue: action }], { actor: req.user });
    }
    res.json({ order: await loadOrder(req.params.code) });
});

/* --------------------------- Ore / zile blocate (nu se pot rezerva) --------------------------- */

const SLOT_IDS = ['07:00', '09:00', '11:00', '13:00', '15:00'];

/** GET /admin/blocks?from&to → { blocks: { 'YYYY-MM-DD': { '09:00': 'motiv', '*': 'motiv' } } } */
router.get('/blocks', async (req, res) => {
    const from = parseDateOnly(req.query.from);
    const to = parseDateOnly(req.query.to);
    if (!from || !to || to < from) return res.status(400).json({ error: 'Invalid date range.' });
    const iso = (d) => d.toISOString().slice(0, 10);
    res.json({ blocks: await blockedSlots(iso(from), iso(to)) });
});

/** POST /admin/blocks { date, slot ('07:00'…'15:00' sau '*' = toată ziua), reason? } */
router.post('/blocks', async (req, res) => {
    const day = parseDateOnly(req.body?.date);
    const slot = req.body?.slot;
    if (!day || !(slot === '*' || SLOT_IDS.includes(slot))) return res.status(400).json({ error: 'Pick a valid day and arrival window.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 120) || null : null;
    const date = day.toISOString().slice(0, 10);
    await pool.query('INSERT INTO blocked_slots (day, slot, reason) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE reason = VALUES(reason)', [
        date,
        slot,
        reason
    ]);
    // Toată ziua blocată: blocările pe ore din acea zi devin inutile
    if (slot === '*') await pool.query("DELETE FROM blocked_slots WHERE day = ? AND slot <> '*'", [date]);
    // Comenzile deja rezervate pe acea oră / zi rămân (dispecerul le poate anula sau muta)
    const [orders] = await pool.query(
        `SELECT code FROM orders o WHERE DATE(o.scheduled_for) = ? ${slot === '*' ? '' : "AND TIME_FORMAT(o.scheduled_for, '%H:%i') = ?"}
           AND o.status IN ('paid', 'confirmed', 'en_route')`,
        slot === '*' ? [date] : [date, slot]
    );
    res.json({ ok: true, existingOrders: orders.map((o) => o.code) });
});

/** DELETE /admin/blocks { date, slot } — deblochează (slot '*' = ziua întreagă). */
router.delete('/blocks', async (req, res) => {
    const day = parseDateOnly(req.body?.date);
    const slot = req.body?.slot;
    if (!day || !(slot === '*' || SLOT_IDS.includes(slot))) return res.status(400).json({ error: 'Pick a valid day and arrival window.' });
    await pool.query('DELETE FROM blocked_slots WHERE day = ? AND slot = ?', [day.toISOString().slice(0, 10), slot]);
    res.json({ ok: true });
});

/** Notele interne ale dispecerului (apar și în emailurile către șofer). */
router.patch('/orders/:code/notes', async (req, res) => {
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null;
    if (notes === null) return res.status(400).json({ error: 'Notes must be text.' });
    const [result] = await pool.query('UPDATE orders SET dispatch_notes = ? WHERE code = ?', [notes || null, req.params.code]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Order not found.' });
    res.json({ order: await loadOrder(req.params.code) });
});

/**
 * GET /admin/schedule?from=YYYY-MM-DD&to=YYYY-MM-DD — comenzile programate în interval (calendarul).
 * Fără coșurile abandonate; cu cele anulate (calendarul le poate arăta tăiate).
 */
router.get('/schedule', async (req, res) => {
    const from = parseDateOnly(req.query.from);
    const to = parseDateOnly(req.query.to);
    if (!from || !to || to < from || (to - from) / 864e5 > 62) {
        return res.status(400).json({ error: 'Invalid date range.' });
    }
    const iso = (d) => d.toISOString().slice(0, 10);
    const [rows] = await pool.query(
        `${ORDER_WITH_CUSTOMER_SQL}
         WHERE o.scheduled_for BETWEEN ? AND ? AND ${UNPAID_ONLINE_HIDDEN}
         ORDER BY o.scheduled_for ASC`,
        [`${iso(from)} 00:00:00`, `${iso(to)} 23:59:59`]
    );
    res.json({ orders: rows.map((r) => toOrderDto(r, { includeCustomer: true, includeDriver: true })) });
});

/**
 * GET /admin/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD — venitul brut (înainte de taxe, plata șoferilor
 * și alte costuri), după ziua jobului. Intră comenzile plătite online sau confirmate, neanulate;
 * manopera intră când jobul are Arrived + Completed. Comenzile plătite și apoi anulate se arată separat.
 */
router.get('/revenue', requireOwner, async (req, res) => {
    const from = parseDateOnly(req.query.from);
    const to = parseDateOnly(req.query.to);
    if (!from || !to || to < from || (to - from) / 864e5 > 366) {
        return res.status(400).json({ error: 'Invalid date range (max 1 year).' });
    }
    const iso = (d) => d.toISOString().slice(0, 10);
    const [rows] = await pool.query(
        `${ORDER_WITH_CUSTOMER_SQL}
         WHERE o.scheduled_for BETWEEN ? AND ?
           AND (o.paid_at IS NOT NULL OR o.status IN ('paid', 'confirmed', 'en_route', 'completed'))
         ORDER BY o.scheduled_for ASC`,
        [`${iso(from)} 00:00:00`, `${iso(to)} 23:59:59`]
    );

    const c = (v) => Math.round(Number(v) || 0); // cenți
    const days = new Map();
    for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 864e5)) {
        days.set(iso(d), { date: iso(d), booking: 0, labor: 0, jobs: 0 });
    }
    const totals = {
        booking: 0, reservation: 0, service: 0, transportation: 0, other: 0, labor: 0,
        laborCollected: 0, laborOutstanding: 0, jobs: 0, completedJobs: 0, laborMinutes: 0, laborMissing: 0
    };
    const cancelledPaid = { count: 0, amount: 0 };
    const byVehicle = new Map();
    const byDriver = new Map();
    const orders = [];

    for (const r of rows) {
        if (r.status === 'cancelled') {
            if (r.paid_at) {
                cancelledPaid.count += 1;
                cancelledPaid.amount += c(r.total_cents);
            }
            continue;
        }
        const booking = c(r.total_cents);
        const labor = laborActual(r);
        // Suma finală de manoperă: cea cerută / plătită (după verificarea dispecerului), altfel cea măsurată
        const laborCents = r.labor_status === 'waived' ? 0 : r.labor_cents != null ? c(r.labor_cents) : labor ? labor.minutes * c(r.labor_cents_per_min) : 0;
        if (['paid', 'paid_cash'].includes(r.labor_status)) totals.laborCollected += laborCents;
        else if (laborCents) totals.laborOutstanding += laborCents;
        const day = new Date(r.scheduled_for).toISOString().slice(0, 10);

        totals.booking += booking;
        if (Number(r.pricing_version) >= 2) {
            totals.reservation += c(r.time_cost_cents);
            totals.service += c(r.base_fare_cents);
            totals.transportation += c(r.distance_cost_cents);
        } else {
            totals.other += booking;
        }
        totals.labor += laborCents;
        totals.jobs += 1;
        if (r.status === 'completed') {
            totals.completedJobs += 1;
            if (!labor && r.labor_cents == null) totals.laborMissing += 1;
        }
        if (labor) totals.laborMinutes += labor.minutes;

        const bucket = days.get(day);
        if (bucket) {
            bucket.booking += booking;
            bucket.labor += laborCents;
            bucket.jobs += 1;
        }

        const v = byVehicle.get(r.vehicle) || { id: r.vehicle, name: toOrderDto(r).vehicle.name, jobs: 0, gross: 0 };
        v.jobs += 1;
        v.gross += booking + laborCents;
        byVehicle.set(r.vehicle, v);

        const dKey = r.driver_id || 'none';
        const dr = byDriver.get(dKey) || { id: r.driver_id || null, name: r.driver_name || 'Unassigned', jobs: 0, gross: 0, laborMinutes: 0 };
        dr.jobs += 1;
        dr.gross += booking + laborCents;
        dr.laborMinutes += labor ? labor.minutes : 0;
        byDriver.set(dKey, dr);

        orders.push({
            id: r.code,
            date: day,
            status: r.status,
            customer: r.customer_name,
            vehicle: v.name,
            driver: r.driver_name || '',
            booking: booking / 100,
            labor: laborCents / 100,
            laborMinutes: labor ? labor.minutes : null,
            gross: (booking + laborCents) / 100,
            paymentMethod: r.payment_method || (r.paid_at ? 'stripe' : 'pay later')
        });
    }

    const $ = (cents) => cents / 100;
    const gross = totals.booking + totals.labor;
    res.json({
        from: iso(from),
        to: iso(to),
        totals: {
            gross: $(gross),
            booking: $(totals.booking),
            reservation: $(totals.reservation),
            service: $(totals.service),
            transportation: $(totals.transportation),
            other: $(totals.other),
            labor: $(totals.labor),
            laborCollected: $(totals.laborCollected),
            laborOutstanding: $(totals.laborOutstanding),
            jobs: totals.jobs,
            completedJobs: totals.completedJobs,
            avgPerJob: totals.jobs ? $(Math.round(gross / totals.jobs)) : 0,
            laborMinutes: totals.laborMinutes,
            laborMissing: totals.laborMissing,
            cancelledPaid: { count: cancelledPaid.count, amount: $(cancelledPaid.amount) }
        },
        series: [...days.values()].map((d) => ({ ...d, booking: $(d.booking), labor: $(d.labor) })),
        byVehicle: [...byVehicle.values()].map((v) => ({ ...v, gross: $(v.gross) })).sort((a, b) => b.gross - a.gross),
        byDriver: [...byDriver.values()].map((d) => ({ ...d, gross: $(d.gross) })).sort((a, b) => b.gross - a.gross),
        orders
    });
});

/* ---------------------------------- Șoferi ---------------------------------- */

/** Trimite șoferului linkul de autentificare în panoul lui (invitație sau link nou). */
router.post('/drivers/:id/login-link', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM drivers WHERE id = ?', [Number(req.params.id)]);
    if (!rows[0]) return res.status(404).json({ error: 'Driver not found.' });
    if (!rows[0].active) return res.status(409).json({ error: 'This driver is archived. Reactivate them first.' });
    try {
        await emailLoginLink(rows[0], { invite: !rows[0].last_login_at });
    } catch (err) {
        console.error(`[reloq] Invitația pentru șofer nu a plecat: ${err.message}`);
        return res.status(503).json({ error: 'The email could not be sent. Check the email settings and try again.' });
    }
    res.json({ ok: true });
});

/** Deconectează șoferul de pe toate telefoanele (ex. telefon pierdut). */
router.post('/drivers/:id/logout', async (req, res) => {
    await revokeDriverSessions(Number(req.params.id));
    res.json({ ok: true });
});

/** Setările dispeceratului (ex. trimiterea automată a cererilor de plată pentru manoperă). */
router.get('/settings', async (req, res) => res.json({ settings: await getSettings() }));
router.patch('/settings', requireOwner, async (req, res) => {
    if (typeof req.body?.laborAutoRequest === 'boolean') await setSetting('labor_auto_request', req.body.laborAutoRequest);
    res.json({ settings: await getSettings() });
});

/** Trimite acum reamintirile pentru o zi (implicit mâine), chiar dacă au mai fost trimise. */
router.post('/drivers/reminders', async (req, res) => {
    const date = req.body?.date ? parseDateOnly(req.body.date) : null;
    if (req.body?.date && !date) return res.status(400).json({ error: 'Invalid date.' });
    const result = await sendDriverReminders({ date: date ? date.toISOString().slice(0, 10) : tomorrowDate(), force: true });
    res.json(result);
});

const toDriverDto = (r) => ({
    id: r.id,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    notes: r.notes,
    active: Boolean(r.active),
    upcomingJobs: Number(r.upcoming_jobs || 0),
    completedJobs: Number(r.completed_jobs || 0),
    nextJob: r.next_job || null,
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
    hasPassword: Boolean(r.password_hash),
    createdAt: new Date(r.created_at).toISOString()
});

const DRIVERS_SQL = `
    SELECT d.*,
        (SELECT COUNT(*) FROM orders o WHERE o.driver_id = d.id AND o.status IN (${UPCOMING_STATUSES.map(() => '?').join(',')})) AS upcoming_jobs,
        (SELECT COUNT(*) FROM orders o WHERE o.driver_id = d.id AND o.status = 'completed') AS completed_jobs,
        (SELECT o.schedule_label FROM orders o
            WHERE o.driver_id = d.id AND o.status IN (${UPCOMING_STATUSES.map(() => '?').join(',')})
            ORDER BY o.scheduled_for IS NULL, o.scheduled_for ASC LIMIT 1) AS next_job
    FROM drivers d`;

const loadDriver = async (id) => {
    const [rows] = await pool.query(`${DRIVERS_SQL} WHERE d.id = ?`, [...UPCOMING_STATUSES, ...UPCOMING_STATUSES, id]);
    return rows[0] ? toDriverDto(rows[0]) : null;
};

router.get('/drivers', async (req, res) => {
    const [rows] = await pool.query(`${DRIVERS_SQL} ORDER BY d.active DESC, d.full_name ASC`, [
        ...UPCOMING_STATUSES,
        ...UPCOMING_STATUSES
    ]);
    res.json({ drivers: rows.map(toDriverDto) });
});

const duplicateEmail = (res) => res.status(409).json({ error: 'A driver with this email already exists.' });

router.post('/drivers', async (req, res) => {
    const data = parseBody(driverSchema, req, res);
    if (!data) return;
    try {
        const hash = data.password ? await bcrypt.hash(data.password, 12) : null;
        const [result] = await pool.query(
            'INSERT INTO drivers (full_name, email, password_hash, phone, notes, active) VALUES (?, ?, ?, ?, ?, ?)',
            [data.fullName, data.email, hash, data.phone, data.notes, data.active === false ? 0 : 1]
        );
        res.status(201).json({ driver: await loadDriver(result.insertId) });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return duplicateEmail(res);
        throw err;
    }
});

router.patch('/drivers/:id', async (req, res) => {
    const data = parseBody(driverSchema.partial(), req, res);
    if (!data) return;
    const id = Number(req.params.id);
    const existing = await loadDriver(id);
    if (!existing) return res.status(404).json({ error: 'Driver not found.' });

    if (data.active === false && existing.upcomingJobs > 0) {
        return res.status(409).json({
            error: `This driver has ${existing.upcomingJobs} upcoming job(s). Reassign them before archiving.`
        });
    }

    const columns = { fullName: 'full_name', email: 'email', phone: 'phone', notes: 'notes', active: 'active' };
    const sets = [];
    const params = [];
    for (const [key, column] of Object.entries(columns)) {
        if (data[key] !== undefined) {
            sets.push(`${column} = ?`);
            params.push(key === 'active' ? (data[key] ? 1 : 0) : data[key]);
        }
    }
    // Parolă nouă → deconectat de pe toate telefoanele (intră din nou cu parola nouă)
    if (data.password) {
        sets.push('password_hash = ?', 'session_version = session_version + 1');
        params.push(await bcrypt.hash(data.password, 12));
    }
    if (data.active === false) sets.push('session_version = session_version + 1'); // arhivat → deconectat
    if (data.email !== undefined && data.email !== existing.email) sets.push('session_version = session_version + 1');
    if (sets.length) {
        try {
            await pool.query(`UPDATE drivers SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY') return duplicateEmail(res);
            throw err;
        }
    }
    res.json({ driver: await loadDriver(id) });
});

/** Șterge șoferul; dacă are comenzi în istoric, doar îl arhivează (comenzile vechi îl păstrează). */
router.delete('/drivers/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await loadDriver(id);
    if (!existing) return res.status(404).json({ error: 'Driver not found.' });
    if (existing.upcomingJobs > 0) {
        return res.status(409).json({
            error: `This driver has ${existing.upcomingJobs} upcoming job(s). Reassign them first.`
        });
    }

    const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM orders WHERE driver_id = ?', [id]);
    if (Number(total) > 0) {
        await pool.query('UPDATE drivers SET active = 0, session_version = session_version + 1 WHERE id = ?', [id]);
        return res.json({ archived: true, driver: await loadDriver(id) });
    }
    await pool.query('DELETE FROM drivers WHERE id = ?', [id]);
    res.json({ deleted: true });
});

/* ================= Comandă nouă din dispecerat (client la telefon) ================= */

/** Clientul comenzii: unul existent sau unul nou (cont fără parolă; o setează cu „Forgot password”). */
async function resolveCustomer(data) {
    if (data.customerId) {
        const [[u]] = await pool.query("SELECT id FROM users WHERE id = ? AND role = 'customer' AND deleted_at IS NULL", [data.customerId]);
        return u ? { id: u.id } : { error: 'Customer not found.' };
    }
    const c = data.newCustomer;
    const [[existing]] = await pool.query('SELECT id, role, deleted_at FROM users WHERE email = ?', [c.email]);
    if (existing) {
        if (existing.role !== 'customer' || existing.deleted_at) return { error: 'This email belongs to an account that can’t be used for orders.' };
        // completăm telefonul / numele dacă lipseau
        await pool.query('UPDATE users SET phone = COALESCE(phone, ?) WHERE id = ?', [c.phone || null, existing.id]);
        return { id: existing.id, existing: true };
    }
    const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const [r] = await pool.query("INSERT INTO users (email, password_hash, full_name, phone, role) VALUES (?, ?, ?, ?, 'customer')", [
        c.email,
        unusable,
        c.fullName,
        c.phone || null
    ]);
    return { id: r.insertId, created: true };
}

/** GET /admin/customers?q= — căutare clienți (nume, email, telefon) pentru o comandă nouă. */
router.get('/customers', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const [rows] = await pool.query(
        `SELECT id, full_name, email, phone FROM users
         WHERE role = 'customer' AND deleted_at IS NULL ${q ? 'AND (full_name LIKE ? OR email LIKE ? OR phone LIKE ?)' : ''}
         ORDER BY created_at DESC LIMIT 20`,
        q ? [like, like, like] : []
    );
    res.json({ customers: rows.map((r) => ({ id: r.id, fullName: r.full_name, email: r.email, phone: r.phone })) });
});

/**
 * Alocare automată: șoferul activ cu cele mai puține joburi în ziua mutării (apoi cu cele mai puține
 * joburi viitoare). Pe o fereastră e o singură comandă, deci la ora aleasă orice șofer e liber.
 */
async function pickDriver(date) {
    const [rows] = await pool.query(
        `SELECT d.id, d.full_name,
                (SELECT COUNT(*) FROM orders o WHERE o.driver_id = d.id AND DATE(o.scheduled_for) = ? AND o.status <> 'cancelled') AS day_jobs,
                (SELECT COUNT(*) FROM orders o WHERE o.driver_id = d.id AND o.scheduled_for >= UTC_DATE() AND o.status NOT IN ('cancelled', 'completed')) AS upcoming
         FROM drivers d WHERE d.active = 1
         ORDER BY day_jobs ASC, upcoming ASC, d.id ASC LIMIT 1`,
        [date]
    );
    return rows[0]?.id || null;
}

/** POST /admin/orders — dispecerul creează o comandă; prețul se calculează pe server, la fel ca pe site. */
router.post('/orders', async (req, res) => {
    const data = parseBody(adminCreateOrderSchema, req, res);
    if (!data) return;
    if (data.payment === 'link' && !stripe) return res.status(400).json({ error: 'Online payments are not enabled, so a payment link can’t be sent.' });

    const day = parseDateOnly(data.schedule.date);
    if (!day || day < businessTodayUTC()) return res.status(400).json({ error: 'Pick today or a future date.' });
    for (const loc of [data.pickup, data.dropoff]) {
        if (!inServiceArea(loc.lat, loc.lng)) return res.status(422).json({ error: OUTSIDE_AREA_MESSAGE });
    }

    if (typeof data.driverId === 'number') {
        const problem = await driverProblem(data.driverId);
        if (problem) return res.status(409).json({ error: problem });
    }

    const customer = await resolveCustomer(data);
    if (customer.error) return res.status(400).json({ error: customer.error });

    const route = await getTrip(data.pickup, data.dropoff);
    if (route.distanceMiles > MAX_DISTANCE_MILES) return res.status(422).json({ error: `Maximum trip distance is ${MAX_DISTANCE_MILES} miles.` });
    const price = priceForVehicle(data.vehicle, route);
    let discount = null;
    if (data.discountCode) {
        discount = await checkDiscount(data.discountCode, customer.id);
        if (discount.error) return res.status(400).json({ error: discount.error });
        discount.cents = discountCents(price.totalCents, discount.percent);
    }
    const totalCents = price.totalCents - (discount?.cents || 0);

    const id = crypto.randomUUID();
    let code = newOrderCode();
    const schedule = {
        type: 'scheduled',
        scheduledFor: `${data.schedule.date} ${data.schedule.slot}:00`,
        label: scheduleLabel(day, data.schedule.slot)
    };
    const status = data.payment === 'link' ? 'pending_payment' : 'confirmed';
    // Dispecerul poate rezerva și o oră blocată de el; doar o altă comandă pe aceeași oră o oprește
    const booked = await withSlot(schedule.scheduledFor, customer.id, async (conn) => {
        code = await insertOrderRow(conn, {
            id, code, userId: customer.id, status,
            pickup: data.pickup, dropoff: data.dropoff,
            pickupDetails: data.pickupDetails, dropoffDetails: data.dropoffDetails,
            route, vehicle: data.vehicle, schedule,
            itemsDescription: data.itemsDescription,
            price, totalCents, currency: config.currency, discount,
            termsVersion: null,
            createdBy: req.user.fullName || req.user.email
        });
    });
    if (!booked) return res.status(409).json({ error: 'That arrival window is already booked. Pick another time.' });

    if (data.payment === 'paid') {
        await pool.query("UPDATE orders SET paid_at = UTC_TIMESTAMP(), payment_method = 'offline' WHERE id = ?", [id]);
    }
    if (data.dispatchNotes) await pool.query('UPDATE orders SET dispatch_notes = ? WHERE id = ?', [data.dispatchNotes, id]);
    const driverId = data.driverId === 'auto' ? await pickDriver(data.schedule.date) : data.driverId || null;
    if (driverId) await pool.query('UPDATE orders SET driver_id = ? WHERE id = ?', [driverId, id]);
    await logChanges(
        id,
        [
            { field: 'created', oldValue: null, newValue: `by dispatch · payment: ${data.payment}` },
            ...(driverId ? [{ field: 'driver', oldValue: null, newValue: `${await driverName(driverId)}${data.driverId === 'auto' ? ' (auto-assigned)' : ''}` }] : [])
        ],
        { actor: req.user }
    );

    let order = await loadOrder(code);
    let paymentLink = null;
    try {
        if (data.payment === 'link') {
            paymentLink = await createPaymentLink(id, { base: `${req.protocol}://${req.get('host')}` });
            if (paymentLink.error) throw new Error(paymentLink.error);
            order = await loadOrder(code);
            if (data.notify) await waitForMail(notifyPaymentLink(order, paymentLink.url, paymentLink.expiresAt));
        } else if (data.notify) {
            await waitForMail(notifyOrderConfirmed(order));
        }
        // Comanda e confirmată: șoferul alocat primește jobul acum (la plata prin link, după plată)
        if (order.driver && order.status === 'confirmed') {
            const { mails, driverNotified } = await sendDriverEmails({ driver: null, status: 'new' }, order);
            await waitForMail(Promise.all(mails));
            if (driverNotified) order = await loadOrder(code);
        }
    } catch (err) {
        console.warn(`[reloq] Comanda ${code}: linkul de plată / emailul a eșuat: ${err.message}`);
        return res.status(201).json({ order, paymentLink: null, warning: `The order was created, but the payment link failed: ${err.message}` });
    }
    res.status(201).json({ order, paymentLink, customerCreated: Boolean(customer.created), autoAssigned: data.driverId === 'auto' ? order.driver?.fullName || null : undefined });
});

/**
 * POST /admin/orders/:code/quote — „Special Item Moving”: după apel, dispecerul pune prețul fix (și vehiculul)
 * și alege cum plătește clientul: { amount: 450, vehicle?: 'large_truck', payment: 'link' | 'cash' | 'after' }
 * · link  = email cu linkul de plată; comanda se confirmă automat după plată
 * · cash  = comanda se confirmă acum; prețul se încasează cash în ziua mutării
 * · after = comanda se confirmă acum; prețul se plătește după job (link / cash / cec, marcat din dispecerat)
 * Se poate repeta cât timp nu e plătit (ex. prețul s-a schimbat): linkul vechi se anulează.
 */
const SPECIAL_PAYMENTS = ['link', 'cash', 'after'];
router.post('/orders/:code/quote', async (req, res) => {
    const amount = Math.round(Number(req.body?.amount) * 100);
    if (!Number.isFinite(amount) || amount < 100 || amount > 5000000) return res.status(400).json({ error: 'Enter a fixed price between $1 and $50,000.' });
    const vehicle = req.body?.vehicle;
    if (vehicle !== undefined && !(vehicle in VEHICLES)) return res.status(400).json({ error: 'Pick a valid vehicle.' });
    const payment = req.body?.payment || 'link';
    if (!SPECIAL_PAYMENTS.includes(payment)) return res.status(400).json({ error: 'Pick how the customer will pay.' });
    const [[row]] = await pool.query(
        'SELECT id, code, status, special_request, special_quote_cents, special_payment, checkout_session_id, paid_at, driver_id, driver_notified_at FROM orders WHERE code = ?',
        [req.params.code]
    );
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    if (!Number(row.special_request)) return res.status(409).json({ error: 'This is not a special item request.' });
    if (row.paid_at || !['pending_payment', 'confirmed'].includes(row.status)) return res.status(409).json({ error: 'This request is already paid or closed.' });
    if (payment === 'link' && !stripe) return res.status(400).json({ error: 'Online payments are not enabled, so a payment link can’t be sent.' });

    // Prețul s-a schimbat: linkul vechi (cu suma veche) nu mai trebuie să poată fi plătit
    if (row.checkout_session_id && stripe) await stripe.checkout.sessions.expire(row.checkout_session_id).catch(() => {});
    const status = payment === 'link' ? 'pending_payment' : 'confirmed';
    await pool.query(
        `UPDATE orders SET special_quote_cents = ?, total_cents = ?, special_quoted_at = UTC_TIMESTAMP(), vehicle = COALESCE(?, vehicle),
                special_payment = ?, status = ?, checkout_session_id = NULL, payment_link_url = NULL, payment_link_expires_at = NULL
         WHERE id = ?`,
        [amount, amount, vehicle || null, payment, status, row.id]
    );
    await logChanges(
        row.id,
        [
            { field: 'special_quote_cents', oldValue: row.special_quote_cents, newValue: amount },
            ...(row.special_payment !== payment ? [{ field: 'special_payment', oldValue: row.special_payment, newValue: payment }] : []),
            ...(row.status !== status ? [{ field: 'status', oldValue: row.status, newValue: status }] : []),
            ...(vehicle ? [{ field: 'vehicle', oldValue: null, newValue: vehicle }] : [])
        ],
        { actor: req.user, reason: 'Fixed price for special item move' }
    );

    if (payment === 'link') {
        const link = await createPaymentLink(row.id, { base: `${req.protocol}://${req.get('host')}` });
        if (link.error) return res.status(link.status).json({ error: link.error, order: await loadOrder(req.params.code) });
        const order = await loadOrder(req.params.code);
        const sent = await waitForMail(notifyPaymentLink(order, link.url, link.expiresAt));
        return res.json({ order, paymentLink: link, emailed: sent !== false });
    }

    // Cash / după job: comanda e confirmată acum — clientul primește confirmarea, șoferul alocat primește jobul
    let order = await loadOrder(req.params.code);
    const sent = await waitForMail(notifyOrderConfirmed(order));
    if (order.driver && !order.driver.notifiedAt) {
        const { mails, driverNotified } = await sendDriverEmails({ driver: null, status: 'new' }, order);
        await waitForMail(Promise.all(mails));
        if (driverNotified) order = await loadOrder(req.params.code);
    }
    res.json({ order, paymentLink: null, emailed: sent !== false });
});

/**
 * POST /admin/orders/:code/special-items/remove { item } — scoate un obiect din lista „Special items”
 * (ex. detectat greșit). Ultimul obiect nu se scoate aici: comanda devine normală cu „make-standard”.
 */
router.post('/orders/:code/special-items/remove', async (req, res) => {
    const item = typeof req.body?.item === 'string' ? req.body.item.trim() : '';
    if (!item) return res.status(400).json({ error: 'Pick the item to remove.' });
    const [[row]] = await pool.query('SELECT id, status, special_request, special_items, paid_at FROM orders WHERE code = ?', [req.params.code]);
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    if (!Number(row.special_request)) return res.status(409).json({ error: 'This is not a special item request.' });
    if (row.paid_at || !['pending_payment', 'confirmed'].includes(row.status)) return res.status(409).json({ error: 'This request is already paid or in progress.' });
    const items = String(row.special_items || '').split('|').filter(Boolean);
    if (!items.includes(item)) return res.status(404).json({ error: 'That item is not on the list.' });
    const rest = items.filter((x) => x !== item);
    if (!rest.length) return res.status(409).json({ error: 'This is the last special item. Make it a standard order instead.', code: 'LAST_ITEM' });
    await pool.query('UPDATE orders SET special_items = ? WHERE id = ?', [rest.join('|'), row.id]);
    await logChanges(row.id, [{ field: 'special_items', oldValue: items.join(', '), newValue: rest.join(', ') }], { actor: req.user, reason: `Removed special item: ${item}` });
    res.json({ order: await loadOrder(req.params.code) });
});

/**
 * POST /admin/orders/:code/make-standard { vehicle } — cererea a fost marcată „Special” din greșeală (ex. un obiect
 * scris greșit). Devine comandă normală: prețul standard al vehiculului ales (rezervare + serviciu + transport,
 * manoperă pe minut după job) și clientul primește pe email linkul de plată pentru depozit.
 */
router.post('/orders/:code/make-standard', async (req, res) => {
    const vehicle = req.body?.vehicle;
    if (!(vehicle in VEHICLES)) return res.status(400).json({ error: 'Pick a vehicle.' });
    const [[row]] = await pool.query('SELECT * FROM orders WHERE code = ?', [req.params.code]);
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    if (!Number(row.special_request)) return res.status(409).json({ error: 'This order is already a standard order.' });
    if (row.paid_at || !['pending_payment', 'confirmed'].includes(row.status)) {
        return res.status(409).json({ error: 'This request is already paid or in progress, so it can’t be changed.' });
    }
    const trip = await getTrip(
        { lat: Number(row.pickup_lat), lng: Number(row.pickup_lng) },
        { lat: Number(row.dropoff_lat), lng: Number(row.dropoff_lng) }
    );
    const price = priceFor(vehicle, trip);
    if (row.checkout_session_id && stripe) await stripe.checkout.sessions.expire(row.checkout_session_id).catch(() => {});
    await pool.query(
        `UPDATE orders SET special_request = 0, special_items = NULL, special_quote_cents = NULL, special_quoted_at = NULL, special_payment = NULL,
                status = 'pending_payment', vehicle = ?, distance_miles = ?, duration_mins = ?, outbound_mins = ?, return_mins = ?,
                base_fare_cents = ?, distance_cost_cents = ?, time_cost_cents = ?, total_cents = ?, labor_cents_per_min = ?, pricing_version = 2,
                checkout_session_id = NULL, payment_link_url = NULL, payment_link_expires_at = NULL
          WHERE id = ?`,
        [
            vehicle, trip.distanceMiles, trip.durationMins, trip.outboundMins, trip.returnMins,
            price.serviceFeeCents, price.transportationCents, price.reservationFeeCents, price.totalCents, price.laborCentsPerMin,
            row.id
        ]
    );
    await logChanges(
        row.id,
        [
            { field: 'special_request', oldValue: row.special_items ? String(row.special_items).replace(/\|/g, ', ') : 'Special', newValue: 'Standard order' },
            ...(row.vehicle !== vehicle ? [{ field: 'vehicle', oldValue: row.vehicle, newValue: vehicle }] : []),
            { field: 'total_cents', oldValue: row.total_cents, newValue: price.totalCents },
            ...(row.status !== 'pending_payment' ? [{ field: 'status', oldValue: row.status, newValue: 'pending_payment' }] : [])
        ],
        { actor: req.user, reason: 'Not a special item move — changed to a standard order' }
    );
    if (!stripe) return res.json({ order: await loadOrder(req.params.code), paymentLink: null, emailed: false });
    const link = await createPaymentLink(row.id, { base: `${req.protocol}://${req.get('host')}` });
    if (link.error) return res.status(link.status).json({ error: link.error, order: await loadOrder(req.params.code) });
    const order = await loadOrder(req.params.code);
    const sent = req.body?.email === false ? null : await waitForMail(notifyPaymentLink(order, link.url, link.expiresAt));
    res.json({ order, paymentLink: link, emailed: sent !== null && sent !== false });
});

/**
 * POST /admin/orders/:code/special-paid — prețul fix al unei cereri speciale a fost încasat (cash / cec / altfel).
 * { method: 'cash' | 'check' | 'offline' }. Dacă jobul e terminat, pleacă chitanța finală.
 */
router.post('/orders/:code/special-paid', async (req, res) => {
    const method = ['cash', 'check', 'offline'].includes(req.body?.method) ? req.body.method : null;
    if (!method) return res.status(400).json({ error: 'Pick how the customer paid.' });
    const [[row]] = await pool.query('SELECT id, code, status, special_request, paid_at, checkout_session_id FROM orders WHERE code = ?', [req.params.code]);
    if (!row) return res.status(404).json({ error: 'Order not found.' });
    if (!Number(row.special_request)) return res.status(409).json({ error: 'This is not a special item request.' });
    if (row.paid_at) return res.status(409).json({ error: 'This order is already paid.' });
    if (row.status === 'cancelled' || row.status === 'pending_payment') return res.status(409).json({ error: 'Set the fixed price and confirm the order first.' });
    if (row.checkout_session_id && stripe) await stripe.checkout.sessions.expire(row.checkout_session_id).catch(() => {});
    await pool.query(
        'UPDATE orders SET paid_at = UTC_TIMESTAMP(), payment_method = ?, checkout_session_id = NULL, payment_link_url = NULL, payment_link_expires_at = NULL WHERE id = ? AND paid_at IS NULL',
        [method, row.id]
    );
    await logChanges(row.id, [{ field: 'paid', oldValue: null, newValue: method }], { actor: req.user, reason: 'Special item move paid' });
    if (row.status === 'completed') await sendFinalReceipts(row.code);
    res.json({ order: await loadOrder(req.params.code) });
});

/** POST /admin/orders/:code/payment-link — trimite din nou linkul de plată (îl recreează dacă a expirat). */
router.post('/orders/:code/payment-link', async (req, res) => {
    const id = await orderIdByCode(req.params.code);
    if (!id) return res.status(404).json({ error: 'Order not found.' });
    const link = await createPaymentLink(id, { base: `${req.protocol}://${req.get('host')}` });
    if (link.error) return res.status(link.status).json({ error: link.error });
    const order = await loadOrder(req.params.code);
    if (req.body?.email !== false) await waitForMail(notifyPaymentLink(order, link.url, link.expiresAt));
    res.json({ order, paymentLink: link });
});

/* ================= Clienți (CRM) ================= */
const PAID_STATUSES = "('paid', 'confirmed', 'en_route', 'completed')";
const tagsOf = (v) => String(v || '').split(',').map((t) => t.trim()).filter(Boolean);

/** GET /admin/crm/customers?q=&tag= — clienții cu numărul de comenzi, sumele plătite și etichete. */
router.get('/crm/customers', requireOwner, async (req, res) => {
    const q = String(req.query.q || '').trim();
    const tag = String(req.query.tag || '').trim();
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const where = ["u.role = 'customer'", 'u.deleted_at IS NULL'];
    const params = [];
    if (q) {
        where.push('(u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)');
        params.push(like, like, like);
    }
    if (tag) {
        where.push('FIND_IN_SET(?, REPLACE(u.crm_tags, \', \', \',\'))');
        params.push(tag);
    }
    const [rows] = await pool.query(
        `SELECT u.id, u.full_name, u.email, u.phone, u.crm_tags, u.created_at,
                COUNT(o.id) AS orders,
                SUM(o.status IN ${PAID_STATUSES}) AS paid_orders,
                COALESCE(SUM(CASE WHEN o.status IN ${PAID_STATUSES} THEN o.total_cents END), 0) AS booking_cents,
                COALESCE(SUM(CASE WHEN o.labor_status IN ('paid', 'paid_cash') THEN o.labor_cents END), 0) AS labor_cents,
                MAX(o.scheduled_for) AS last_move
         FROM users u LEFT JOIN orders o ON o.user_id = u.id AND o.status <> 'pending_payment'
         WHERE ${where.join(' AND ')}
         GROUP BY u.id ORDER BY MAX(o.created_at) IS NULL, MAX(o.created_at) DESC, u.created_at DESC LIMIT 500`,
        params
    );
    const [[tagRows]] = await pool.query("SELECT GROUP_CONCAT(crm_tags) AS t FROM users WHERE role = 'customer' AND crm_tags <> ''");
    const allTags = [...new Set(tagsOf(tagRows?.t))].sort();
    res.json({
        tags: allTags,
        customers: rows.map((r) => ({
            id: r.id,
            fullName: r.full_name,
            email: r.email,
            phone: r.phone,
            tags: tagsOf(r.crm_tags),
            orders: Number(r.orders),
            paidOrders: Number(r.paid_orders || 0),
            totalSpent: (Number(r.booking_cents) + Number(r.labor_cents)) / 100,
            lastMove: r.last_move ? new Date(r.last_move).toISOString() : null,
            since: new Date(r.created_at).toISOString()
        }))
    });
});

/** GET /admin/crm/customers/:id — fișa clientului: date, note, etichete, comenzi, totaluri, adrese folosite. */
router.get('/crm/customers/:id', requireOwner, async (req, res) => {
    const [[u]] = await pool.query("SELECT id, full_name, email, phone, crm_notes, crm_tags, created_at, email_verified_at FROM users WHERE id = ? AND role = 'customer'", [
        req.params.id
    ]);
    if (!u) return res.status(404).json({ error: 'Customer not found.' });
    const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 200`, [u.id]);
    const orders = rows.map((r) => toOrderDto(r, { includeCustomer: true, includeDriver: true }));
    const paid = orders.filter((o) => ['paid', 'confirmed', 'en_route', 'completed'].includes(o.status));
    const booking = paid.reduce((n, o) => n + (o.totalAmount || 0), 0);
    const labor = orders.reduce((n, o) => n + (['paid', 'paid_cash'].includes(o.laborBilling?.status) ? o.laborBilling.amount || 0 : 0), 0);
    const addresses = [...new Set(orders.flatMap((o) => [o.pickup?.address, o.dropoff?.address]).filter(Boolean))].slice(0, 10);
    res.json({
        customer: {
            id: u.id,
            fullName: u.full_name,
            email: u.email,
            phone: u.phone,
            notes: u.crm_notes || '',
            tags: tagsOf(u.crm_tags),
            since: new Date(u.created_at).toISOString(),
            emailVerified: Boolean(u.email_verified_at)
        },
        totals: {
            orders: orders.filter((o) => o.status !== 'pending_payment').length,
            completed: orders.filter((o) => o.status === 'completed').length,
            cancelled: orders.filter((o) => o.status === 'cancelled').length,
            booking: Math.round(booking * 100) / 100,
            labor: Math.round(labor * 100) / 100,
            total: Math.round((booking + labor) * 100) / 100
        },
        addresses,
        orders
    });
});

/** PATCH /admin/crm/customers/:id { notes?, tags? } */
router.patch('/crm/customers/:id', requireOwner, async (req, res) => {
    const sets = [];
    const params = [];
    if (req.body?.notes !== undefined) {
        sets.push('crm_notes = ?');
        params.push(String(req.body.notes).slice(0, 5000) || null);
    }
    if (req.body?.tags !== undefined) {
        const tags = [...new Set((Array.isArray(req.body.tags) ? req.body.tags : []).map((t) => String(t).trim().replace(/,/g, ' ').slice(0, 30)).filter(Boolean))].slice(0, 10);
        sets.push('crm_tags = ?');
        params.push(tags.join(', ') || null);
    }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
    const [r] = await pool.query(`UPDATE users SET ${sets.join(', ')} WHERE id = ? AND role = 'customer'`, [...params, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Customer not found.' });
    const [[u]] = await pool.query('SELECT crm_notes, crm_tags FROM users WHERE id = ?', [req.params.id]);
    res.json({ notes: u.crm_notes || '', tags: tagsOf(u.crm_tags) });
});

/* ================= Sarcini / remindere ================= */
const taskRow = (r) => ({
    id: r.id,
    title: r.title,
    notes: r.notes || '',
    dueDate: r.due_date instanceof Date ? r.due_date.toISOString().slice(0, 10) : String(r.due_date).slice(0, 10),
    assignee: r.assignee_id ? { id: r.assignee_id, fullName: r.assignee_name } : null,
    orderCode: r.order_code,
    customer: r.customer_id ? { id: r.customer_id, fullName: r.customer_name } : null,
    createdBy: r.created_by,
    doneAt: r.done_at ? new Date(r.done_at).toISOString() : null,
    doneBy: r.done_by
});
const TASK_SQL = `SELECT t.*, a.full_name AS assignee_name, c.full_name AS customer_name
    FROM dispatch_tasks t LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users c ON c.id = t.customer_id`;

/** GET /admin/tasks?status=open|done&order=&customer= — deschise (după termen) sau terminate (ultimele 100). */
router.get('/tasks', async (req, res) => {
    const where = [req.query.status === 'done' ? 't.done_at IS NOT NULL' : 't.done_at IS NULL'];
    const params = [];
    if (req.query.order) {
        where.push('t.order_code = ?');
        params.push(String(req.query.order));
    }
    if (req.query.customer) {
        where.push('t.customer_id = ?');
        params.push(Number(req.query.customer));
    }
    const order = req.query.status === 'done' ? 't.done_at DESC' : 't.due_date ASC, t.id ASC';
    const [rows] = await pool.query(`${TASK_SQL} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 200`, params);
    const [team] = await pool.query("SELECT id, full_name FROM users WHERE role = 'admin' AND COALESCE(staff_role, 'owner') <> 'disabled' ORDER BY full_name");
    res.json({
        tasks: rows.map(taskRow),
        team: team.map((m) => ({ id: m.id, fullName: m.full_name })),
        today: businessTodayUTC().toISOString().slice(0, 10)
    });
});

/** POST /admin/tasks { title, dueDate, notes?, assigneeId?, orderCode?, customerId? } */
router.post('/tasks', async (req, res) => {
    const title = String(req.body?.title || '').trim();
    const dueDate = String(req.body?.dueDate || '');
    if (title.length < 2) return res.status(400).json({ error: 'Write what needs to be done.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return res.status(400).json({ error: 'Pick a due date.' });
    const [r] = await pool.query(
        'INSERT INTO dispatch_tasks (title, notes, due_date, assignee_id, order_code, customer_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
            title.slice(0, 200),
            String(req.body?.notes || '').trim().slice(0, 1000) || null,
            dueDate,
            Number(req.body?.assigneeId) || null,
            String(req.body?.orderCode || '').trim().toUpperCase() || null,
            Number(req.body?.customerId) || null,
            req.user.fullName || req.user.email
        ]
    );
    const [[row]] = await pool.query(`${TASK_SQL} WHERE t.id = ?`, [r.insertId]);
    res.status(201).json({ task: taskRow(row) });
});

/** PATCH /admin/tasks/:id { done?, title?, dueDate?, notes?, assigneeId? } */
router.patch('/tasks/:id', async (req, res) => {
    const sets = [];
    const params = [];
    const b = req.body || {};
    if (b.done !== undefined) {
        sets.push(b.done ? 'done_at = UTC_TIMESTAMP(), done_by = ?' : 'done_at = NULL, done_by = NULL');
        if (b.done) params.push(req.user.fullName || req.user.email);
    }
    if (b.title !== undefined) { sets.push('title = ?'); params.push(String(b.title).trim().slice(0, 200)); }
    if (b.notes !== undefined) { sets.push('notes = ?'); params.push(String(b.notes).trim().slice(0, 1000) || null); }
    if (b.dueDate !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(String(b.dueDate))) { sets.push('due_date = ?'); params.push(b.dueDate); }
    if (b.assigneeId !== undefined) { sets.push('assignee_id = ?'); params.push(Number(b.assigneeId) || null); }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
    const [r] = await pool.query(`UPDATE dispatch_tasks SET ${sets.join(', ')} WHERE id = ?`, [...params, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Task not found.' });
    const [[row]] = await pool.query(`${TASK_SQL} WHERE t.id = ?`, [req.params.id]);
    res.json({ task: taskRow(row) });
});

router.delete('/tasks/:id', async (req, res) => {
    await pool.query('DELETE FROM dispatch_tasks WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
});

/* ================= Rezervări neterminate (Leads) ================= */
router.get('/leads', async (req, res) => {
    res.json({ leads: await listLeads({ includeDismissed: req.query.all === '1' }), settings: await recoverySettings() });
});

router.post('/leads/:code/recovery', async (req, res) => {
    const r = await sendRecovery(req.params.code, { force: req.body?.force === true });
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json({ leads: await listLeads() });
});

router.post('/leads/:code/dismiss', async (req, res) => {
    const undo = req.body?.undo === true;
    await pool.query(`UPDATE orders SET lead_dismissed_at = ${undo ? 'NULL' : 'UTC_TIMESTAMP()'} WHERE code = ?`, [req.params.code]);
    res.json({ leads: await listLeads() });
});

/** Setările emailului de recuperare (automat da/nu, codul de discount inclus) — doar proprietarul. */
router.patch('/leads/settings', requireOwner, async (req, res) => {
    const code = req.body?.discountCode;
    if (code) {
        const d = await activeDiscount(code);
        if (!d) return res.status(400).json({ error: 'That discount code doesn’t exist or is turned off. Create it on the Discounts page first.' });
    }
    res.json({ settings: await saveRecoverySettings({ auto: req.body?.auto, discountCode: code }) });
});

/* ================= Echipa dispeceratului ================= */
// developer = acces complet, ca owner (pentru cine întreține aplicația)
const STAFF_ROLES = ['owner', 'developer', 'dispatcher'];
const FULL_ROLES = ['owner', 'developer'];
// Conturile Owner sunt protejate: doar un Owner le poate schimba numele, rolul sau parola,
// și doar un Owner poate da rolul Owner cuiva.
const OWNER_PROTECTED = 'Only an owner can change an owner’s account.';
const teamRow = (r) => ({
    id: r.id,
    fullName: r.full_name,
    email: r.email,
    staffRole: r.staff_role || 'owner',
    createdAt: new Date(r.created_at).toISOString()
});
async function listTeam() {
    const [rows] = await pool.query("SELECT id, full_name, email, staff_role, created_at FROM users WHERE role = 'admin' ORDER BY created_at");
    return rows.map(teamRow);
}
async function activeOwners(exceptId) {
    const [[r]] = await pool.query(
        "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND COALESCE(staff_role, 'owner') = 'owner' AND id <> ?",
        [exceptId || 0]
    );
    return Number(r.n);
}

router.get('/team', requireOwner, async (_req, res) => res.json({ team: await listTeam() }));

/** POST /admin/team { fullName, email, password, staffRole } — un membru nou al echipei. */
router.post('/team', requireOwner, async (req, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const staffRole = STAFF_ROLES.includes(req.body?.staffRole) ? req.body.staffRole : 'dispatcher';
    const isOwner = req.user.staffRole === 'owner';
    if (staffRole === 'owner' && !isOwner) return res.status(403).json({ error: 'Only an owner can add another owner.' });
    if (fullName.length < 2) return res.status(400).json({ error: 'Enter the full name.' });
    if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email.' });
    if (password.length < 10) return res.status(400).json({ error: 'The password must be at least 10 characters.' });
    const [[existing]] = await pool.query('SELECT id, role, staff_role FROM users WHERE email = ?', [email]);
    if (existing && existing.role !== 'admin') {
        return res.status(409).json({ error: 'This email already belongs to a customer account. Use another email for dispatch.' });
    }
    if (existing && (existing.staff_role || 'owner') === 'owner' && !isOwner) return res.status(403).json({ error: OWNER_PROTECTED });
    const hash = await bcrypt.hash(password, 12);
    if (existing) {
        await pool.query("UPDATE users SET full_name = ?, password_hash = ?, staff_role = ?, session_version = session_version + 1 WHERE id = ?", [
            fullName, hash, staffRole, existing.id
        ]);
    } else {
        await pool.query("INSERT INTO users (email, password_hash, full_name, role, staff_role, email_verified_at) VALUES (?, ?, ?, 'admin', ?, UTC_TIMESTAMP())", [
            email, hash, fullName, staffRole
        ]);
    }
    console.log(`[reloq] Echipa: ${req.user.email} a adăugat ${email} (${staffRole})`);
    res.status(201).json({ team: await listTeam() });
});

/** PATCH /admin/team/:id { fullName?, staffRole?: owner|developer|dispatcher|disabled, password? } */
router.patch('/team/:id', requireOwner, async (req, res) => {
    const id = Number(req.params.id);
    const [[row]] = await pool.query("SELECT id, staff_role FROM users WHERE id = ? AND role = 'admin'", [id]);
    if (!row) return res.status(404).json({ error: 'Team member not found.' });
    const { staffRole, password, fullName } = req.body || {};
    const isOwner = req.user.staffRole === 'owner';
    if ((row.staff_role || 'owner') === 'owner' && !isOwner) return res.status(403).json({ error: OWNER_PROTECTED });
    if (staffRole === 'owner' && !isOwner) return res.status(403).json({ error: 'Only an owner can give the owner role.' });
    if (fullName !== undefined) {
        const name = String(fullName).trim().replace(/\s+/g, ' ');
        if (name.length < 2 || name.length > 120) return res.status(400).json({ error: 'Enter the full name.' });
        await pool.query('UPDATE users SET full_name = ? WHERE id = ?', [name, id]);
        console.log(`[reloq] Echipa: ${req.user.email} a redenumit #${id} în „${name}”`);
    }
    if (staffRole !== undefined) {
        if (![...STAFF_ROLES, 'disabled'].includes(staffRole)) return res.status(400).json({ error: 'Unknown role.' });
        if (id === req.user.id && !FULL_ROLES.includes(staffRole)) return res.status(400).json({ error: 'You can’t change your own role.' });
        if ((row.staff_role || 'owner') === 'owner' && staffRole !== 'owner' && (await activeOwners(id)) === 0) {
            return res.status(400).json({ error: 'There must be at least one owner.' });
        }
        await pool.query('UPDATE users SET staff_role = ?, session_version = session_version + ? WHERE id = ?', [staffRole, staffRole === 'disabled' ? 1 : 0, id]);
    }
    if (password !== undefined) {
        if (String(password).length < 10) return res.status(400).json({ error: 'The password must be at least 10 characters.' });
        await pool.query('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?', [await bcrypt.hash(String(password), 12), id]);
    }
    res.json({ team: await listTeam() });
});

/* ================= Tarife (pagina Pricing) ================= */
router.get('/pricing', async (_req, res) => {
    res.json({ pricing: currentPricing(), updated: await pricingUpdatedInfo() });
});

/** PUT /admin/pricing { serviceFee, vehicles: { id: { reservationPerMin, perMile, laborPerMin } } } — în dolari. */
router.put('/pricing', requireOwner, async (req, res) => {
    const { pricing, error } = validatePricing(req.body);
    if (error) return res.status(400).json({ error });
    await savePricing(pricing, req.user);
    console.log(`[reloq] Tarife modificate de ${req.user?.email}: ${JSON.stringify(pricing)}`);
    res.json({ pricing: currentPricing(), updated: await pricingUpdatedInfo() });
});

router.post('/pricing/reset', requireOwner, async (req, res) => {
    await resetPricing(req.user);
    res.json({ pricing: currentPricing(), updated: await pricingUpdatedInfo() });
});

/* ================= Coduri de discount ================= */
router.get('/discounts', async (_req, res) => {
    res.json({ discounts: await listDiscounts() });
});

router.post('/discounts', requireOwner, async (req, res) => {
    const data = parseBody(discountCodeSchema, req, res);
    if (!data) return;
    try {
        await pool.query('INSERT INTO discount_codes (code, percent, note, starts_on, ends_on) VALUES (?, ?, ?, ?, ?)', [
            data.code,
            data.percent,
            data.note || null,
            data.startsOn,
            data.endsOn
        ]);
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This code already exists.' });
        throw err;
    }
    res.status(201).json({ discounts: await listDiscounts() });
});

/**
 * Pornește / oprește un cod (codurile folosite nu se șterg, ca să rămână istoricul)
 * sau îi schimbă perioada ({ startsOn, endsOn }; ambele goale = până îl oprești).
 */
router.patch('/discounts/:id', requireOwner, async (req, res) => {
    let r;
    if ('startsOn' in (req.body || {}) || 'endsOn' in (req.body || {})) {
        const data = parseBody(discountPeriodSchema, req, res);
        if (!data) return;
        [r] = await pool.query('UPDATE discount_codes SET starts_on = ?, ends_on = ? WHERE id = ?', [data.startsOn, data.endsOn, req.params.id]);
    } else {
        const active = req.body?.active;
        if (typeof active !== 'boolean') return res.status(400).json({ error: 'Send active: true or false.' });
        [r] = await pool.query('UPDATE discount_codes SET active = ? WHERE id = ?', [active ? 1 : 0, req.params.id]);
    }
    if (!r.affectedRows) return res.status(404).json({ error: 'Discount code not found.' });
    res.json({ discounts: await listDiscounts() });
});

export default router;
