import { Router } from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { pool } from '../db.js';
import { requireAuth, requireVerifiedEmail } from '../auth.js';
import { getTrip, allPrices, priceFor, priceLines, MAX_DISTANCE_MILES, VEHICLES } from '../pricing.js';
import { estimateSchema, createOrderSchema, parseBody } from '../validation.js';
import { newOrderCode, toOrderDto, ORDER_WITH_CUSTOMER_SQL, insertOrderRow } from '../orders.js';
import { stripe, customerFields } from '../stripe.js';
import { config } from '../config.js';
import { businessTodayUTC, parseDateOnly } from '../time.js';
import { notifyNewOrder, notifySpecialRequest } from '../emails.js';
import { detectSpecialItems } from '../specialItems.js';
import { syncOrderPayment, markOrderPaid } from '../payments.js';
import { paypalEnabled, createPaypalOrder, capturePaypalOrder } from '../paypal.js';
import { waitForMail } from '../mailer.js';
import { takenSlots, withSlot, isBlocked } from '../slots.js';
import { searchAddresses, reverseGeocode } from '../geocode.js';
import { rawImageBody, savePhoto, sendPhoto } from '../photos.js';
import { inServiceArea, OUTSIDE_AREA_MESSAGE } from '../serviceArea.js';
import { laborPaymentIntent, syncLaborPayment } from '../labor.js';
import { checkDiscount, discountCents } from '../discounts.js';
import { completeCheckout } from '../paymentLinks.js';

// Versiunea termenilor acceptați la rezervare; schimb-o când se modifică Terms of Service.
export const TERMS_VERSION = '2026-12-04';

/** „Same-building move”: vehiculul / echipa folosită (taxa de deplasare și manopera ca la Van – Team). */
export const SAME_BUILDING_VEHICLE = 'van_team';

/** Ambele adrese în zona deservită (Massachusetts, de la Worcester spre est)? Altfel răspunde 422. */
export function outsideArea(data, res) {
    const bad = ['pickup', 'dropoff'].filter((k) => !inServiceArea(data[k].lat, data[k].lng));
    if (!bad.length) return false;
    res.status(422).json({ error: OUTSIDE_AREA_MESSAGE, code: 'OUTSIDE_SERVICE_AREA', fields: bad });
    return true;
}

const MAX_DAYS_AHEAD = 30;
const DAY_MS = 24 * 3600e3;

const router = Router();

const estimateLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
const createLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });
// Verificarea codurilor de discount: limită separată, ca să nu se poată ghici coduri la nesfârșit
const discountLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });

const toDollars = (p) => ({ vehicleId: p.vehicleId, ...priceLines(p) });

// Verificarea obiectelor speciale se face în timp ce clientul scrie (cu pauză între cereri)
const specialLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false });

/** POST /api/special-check — obiectele speciale din lista clientului / notițe (vezi specialItems.js). */
router.post('/special-check', specialLimiter, async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 6000) : '';
    const ignore = Array.isArray(req.body?.ignore) ? req.body.ignore.filter((x) => typeof x === 'string').map((x) => x.slice(0, 80)) : [];
    res.json(await detectSpecialItems(text, { heavy: req.body?.heavy === true, ignore }));
});

/** POST /api/estimate — traseul și prețurile pentru toate vehiculele. */
router.post('/estimate', estimateLimiter, async (req, res) => {
    const data = parseBody(estimateSchema, req, res);
    if (!data) return;

    if (outsideArea(data, res)) return;
    const route = await getTrip(data.pickup, data.dropoff);
    if (route.distanceMiles > MAX_DISTANCE_MILES) {
        return res.status(422).json({ error: `Maximum trip distance is ${MAX_DISTANCE_MILES} miles.` });
    }

    const prices = allPrices(route);
    res.json({
        routeInfo: {
            distanceMiles: route.distanceMiles,
            durationMins: route.durationMins,
            outboundMins: route.outboundMins,
            returnMins: route.returnMins
        },
        estimates: Object.fromEntries(Object.entries(prices).map(([id, p]) => [id, toDollars(p)])),
        currency: config.currency
    });
});

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const hourLabel = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`;

/** „Sat, Nov 14 • 10:00 AM – 11:00 AM” (folosit și la editarea comenzii din dispecerat) */
export function scheduleLabel(day, slot) {
    const h = Number(slot.slice(0, 2));
    return `${WEEKDAYS[day.getUTCDay()]}, ${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()} • ${hourLabel(h)} – ${hourLabel(h + 2)}`;
}

/** Programarea e valabilă doar de mâine (ora din Massachusetts) până la MAX_DAYS_AHEAD zile. */
export function scheduleFrom(input) {
    const day = parseDateOnly(input.date);
    if (!day) return null;
    const diffDays = Math.round((day.getTime() - businessTodayUTC().getTime()) / DAY_MS);
    if (diffDays < 1 || diffDays > MAX_DAYS_AHEAD) return null;
    return {
        type: 'scheduled',
        scheduledFor: `${input.date} ${input.slot}:00`,
        // Eticheta e generată aici, nu luată din browser (ajunge în emailuri și în dispecerat)
        label: scheduleLabel(day, input.slot)
    };
}

// RELOQ acceptă doar Card, Apple Pay, Google Pay și Amazon Pay (+ PayPal direct, separat de Stripe).
// Apple Pay și Google Pay sunt plăți de tip „card” la Stripe, deci lista strictă e card + amazon_pay:
// Link, Bank, Klarna, Cash App etc. nu pot apărea, indiferent ce e pornit în Dashboard.
const PAYMENT_METHOD_TYPES = ['card', 'amazon_pay'];

/** Creează PaymentIntent-ul; dacă Amazon Pay nu e activat în contul Stripe, merge doar cu card. */
// idempotencyKey (o cheie per comandă): o cerere repetată nu poate crea a doua plată (specificația 11.3)
async function createPaymentIntent(params, idempotencyKey) {
    try {
        return await stripe.paymentIntents.create({ ...params, payment_method_types: PAYMENT_METHOD_TYPES }, { idempotencyKey });
    } catch (err) {
        if (err.type !== 'StripeInvalidRequestError' || !/amazon_pay/.test(err.message || '')) throw err;
        console.warn(`[reloq] Amazon Pay indisponibil în contul Stripe (${err.message}); plata merge doar cu card / Apple Pay / Google Pay.`);
        return stripe.paymentIntents.create({ ...params, payment_method_types: ['card'] }, { idempotencyKey: `${idempotencyKey}-card` });
    }
}

const geocodeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false });

/** GET /api/geocode?q=… — sugestii de adrese (registrul oficial al SUA + OpenStreetMap). */
router.get('/geocode', geocodeLimiter, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    if (q.length < 3) return res.json({ results: [] });
    try {
        res.json({ results: await searchAddresses(q) });
    } catch (err) {
        console.warn(`[reloq] Căutarea de adrese a eșuat: ${err.message}`);
        res.status(503).json({ error: 'Address search is unavailable right now. Please try again.' });
    }
});

/** GET /api/reverse-geocode?lat=…&lng=… — adresa pentru un pin pus manual pe hartă. */
router.get('/reverse-geocode', geocodeLimiter, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return res.status(400).json({ error: 'Invalid point.' });
    try {
        res.json({ result: await reverseGeocode(lat, lng) });
    } catch (err) {
        console.warn(`[reloq] Adresa pentru pin nu a putut fi găsită: ${err.message}`);
        res.json({ result: null });
    }
});

/**
 * GET /api/availability?from=YYYY-MM-DD&to=YYYY-MM-DD — ferestrele deja rezervate,
 * ca să nu mai poată fi alese de alți clienți. Nu conține nimic despre cine a rezervat.
 */
router.get('/availability', estimateLimiter, async (req, res) => {
    const from = parseDateOnly(req.query.from);
    const to = parseDateOnly(req.query.to);
    if (!from || !to || to < from || (to - from) / DAY_MS > MAX_DAYS_AHEAD + 1) {
        return res.status(400).json({ error: 'Invalid date range.' });
    }
    const iso = (d) => d.toISOString().slice(0, 10);
    const taken = await takenSlots(iso(from), iso(to), { exceptUserId: req.user?.id || null });
    res.set('Cache-Control', 'no-store');
    res.json({ taken });
});

/** GET /api/payment-link/complete?session_id= — întoarcerea de pe pagina de plată Stripe (link trimis de dispecer). */
router.get('/payment-link/complete', geocodeLimiter, async (req, res) => {
    const result = await completeCheckout(req.query.session_id);
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.set('Cache-Control', 'no-store');
    res.json(result);
});

/** POST /api/discounts/check — verifică un cod de discount pentru clientul logat. */
router.post('/discounts/check', requireAuth, discountLimiter, async (req, res) => {
    const result = await checkDiscount(req.body?.code, req.user.id);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(result);
});

/** POST /api/orders — creează comanda; prețul e recalculat aici. */
router.post('/orders', requireVerifiedEmail, createLimiter, async (req, res) => {
    const data = parseBody(createOrderSchema, req, res);
    if (!data) return;

    const schedule = scheduleFrom(data.schedule);
    if (!schedule) {
        return res.status(400).json({ error: 'Bookings are available from tomorrow onward. Please pick another date.' });
    }

    // Mutare în aceeași clădire: o singură adresă (destinația = pickup), fără alegerea vehiculului —
    // echipa Van – Team, cu taxa de deplasare (garaj → clădire → garaj) și manopera ei
    const sameBuilding = data.sameBuilding === true;
    if (sameBuilding) data.dropoff = { ...data.pickup };

    if (outsideArea(data, res)) return;
    const route = await getTrip(data.pickup, data.dropoff);
    if (route.distanceMiles > MAX_DISTANCE_MILES) {
        return res.status(422).json({ error: `Maximum trip distance is ${MAX_DISTANCE_MILES} miles.` });
    }

    // „Special Item Moving”: obiecte grele / delicate → cerere fără plată, prețul fix îl stabilește dispecerul
    const detected = await detectSpecialItems(data.itemsDescription, { heavy: Boolean(data.special?.heavy), ignore: data.specialIgnore });
    if (detected.special && !data.special) {
        // Pagina clientului e mai veche / n-a prins detectarea: îl trimitem înapoi la cererea specială
        return res.status(409).json({
            error: `Your list includes ${detected.items.join(', ')}. Special items need a quote by phone — please send a request instead of paying.`,
            code: 'SPECIAL_ITEMS',
            items: detected.items
        });
    }
    const special = Boolean(data.special);
    if (sameBuilding && !special) data.vehicle = SAME_BUILDING_VEHICLE;
    if (!special && !data.vehicle) return res.status(400).json({ error: 'Please choose a vehicle.' });
    const vehicleId = data.vehicle || 'large_truck'; // cererea specială: 3 oameni, dispecerul confirmă la telefon
    const price = special
        ? { serviceFeeCents: 0, transportationCents: 0, reservationFeeCents: 0, totalCents: 0, outboundMins: route.outboundMins || 0, returnMins: route.returnMins || 0, laborCentsPerMin: 0 }
        : priceFor(vehicleId, route);

    // Cod de discount (o dată per client): reduce doar prețul plătit la rezervare
    let discount = null;
    if (data.discountCode && !special) {
        discount = await checkDiscount(data.discountCode, req.user.id);
        if (discount.error) return res.status(400).json({ error: discount.error, code: 'DISCOUNT_INVALID' });
        discount.cents = discountCents(price.totalCents, discount.percent);
    }
    const totalCents = price.totalCents - (discount?.cents || 0);

    const id = crypto.randomUUID();
    let code = newOrderCode();

    // Ora / ziua blocată de dispecer (ex. zi liberă): nu se poate rezerva
    if (await isBlocked(schedule.scheduledFor)) {
        return res.status(409).json({
            error: 'Sorry, this arrival window is no longer available. Please pick another time.',
            code: 'SLOT_TAKEN'
        });
    }

    // O singură comandă pe fereastră: verificarea și salvarea se fac cu ora blocată.
    const booked = await withSlot(schedule.scheduledFor, req.user.id, async (conn) => {
        code = await insertOrderRow(conn, {
            id, code, userId: req.user.id, status: 'pending_payment',
            pickup: data.pickup, dropoff: data.dropoff,
            pickupDetails: data.pickupDetails, dropoffDetails: data.dropoffDetails,
            route, vehicle: vehicleId, schedule,
            itemsDescription: data.itemsDescription,
            price, totalCents, currency: config.currency, discount,
            termsVersion: TERMS_VERSION
        });
        if (sameBuilding) await conn.query('UPDATE orders SET same_building = 1 WHERE id = ?', [id]);
        if (special) {
            await conn.query('UPDATE orders SET special_request = 1, special_items = ?, special_no_photos = ? WHERE id = ?', [
                (detected.items.length ? detected.items : ['Special item']).join('|').slice(0, 1000),
                data.special.noPhotos ? 1 : 0,
                id
            ]);
        }
    });
    if (!booked) {
        return res.status(409).json({
            error: 'Sorry, this arrival window was just booked by someone else. Please pick another time.',
            code: 'SLOT_TAKEN'
        });
    }

    if (special) {
        const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.id = ?`, [id]);
        const created = toOrderDto(rows[0], { includeCustomer: true });
        await waitForMail(notifySpecialRequest(created));
        return res.status(201).json({ order: created, clientSecret: null, paymentsEnabled: Boolean(stripe), special: true });
    }

    let clientSecret = null;
    if (stripe) {
        const { customer, meta } = await customerFields(req.user.id, { name: req.user.fullName, email: req.user.email });
        const intent = await createPaymentIntent({
            ...(customer ? { customer } : {}),
            amount: totalCents,
            currency: config.currency,
            receipt_email: req.user.email,
            // Cardul (și Apple Pay / Google Pay) rămâne salvat pentru manopera de după job — clientul acceptă asta la termeni
            ...(customer ? { payment_method_options: { card: { setup_future_usage: 'off_session' } } } : {}),
            description: `RELOQ ${VEHICLES[vehicleId].name} — ${code}`,
            metadata: { order_code: code, order_id: id, user_id: String(req.user.id), ...meta }
        }, `order-${id}`);
        await pool.query('UPDATE orders SET stripe_payment_intent_id = ? WHERE id = ?', [intent.id, id]);
        clientSecret = intent.client_secret;
    }

    const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.id = ?`, [id]);
    const created = toOrderDto(rows[0], { includeCustomer: true });

    // Cu plata online, emailurile „submitted” + alerta dispecerului pleacă abia după plată
    // (syncOrderPayment); fără Stripe, imediat.
    // Pe Hostinger emailul trebuie trimis înainte de răspuns (altfel dă ETIMEDOUT)
    if (!stripe) await waitForMail(notifyNewOrder(created));

    res.status(201).json({ order: created, clientSecret, paymentsEnabled: Boolean(stripe) });
});

/** Încarcă o comandă doar dacă aparține utilizatorului (sau e admin). */
async function loadOwnOrder(req, res) {
    const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.code = ?`, [req.params.code]);
    const row = rows[0];
    if (!row || (row.user_id !== req.user.id && req.user.role !== 'admin')) {
        res.status(404).json({ error: 'Order not found.' });
        return null;
    }
    return row;
}

/** POST /api/orders/:code/confirm-payment — verifică plata direct la Stripe. */
router.post('/orders/:code/confirm-payment', requireAuth, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    if (!stripe || !row.stripe_payment_intent_id) {
        return res.status(400).json({ error: 'Online payment is not enabled for this order.' });
    }

    // Verificarea și emailurile sunt comune cu webhook-ul Stripe (src/payments.js).
    const { order, paymentStatus } = await syncOrderPayment(row.stripe_payment_intent_id);
    res.json({ order, paymentStatus });
});

const paypalLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });

/** POST /api/orders/:code/paypal/create — comanda PayPal pentru butonul din pasul de plată. */
router.post('/orders/:code/paypal/create', requireAuth, paypalLimiter, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    if (!paypalEnabled) return res.status(400).json({ error: 'PayPal is not available right now.' });
    if (row.status !== 'pending_payment') return res.status(409).json({ error: 'This order is already paid.' });

    const paypalOrderId = await createPaypalOrder(row);
    await pool.query('UPDATE orders SET paypal_order_id = ? WHERE id = ?', [paypalOrderId, row.id]);
    res.json({ paypalOrderId });
});

/** POST /api/orders/:code/paypal/capture — încasează după ce clientul a aprobat în PayPal. */
router.post('/orders/:code/paypal/capture', requireAuth, paypalLimiter, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    const paypalOrderId = typeof req.body?.paypalOrderId === 'string' ? req.body.paypalOrderId : '';
    // Doar comanda PayPal creată de noi pentru această comandă RELOQ.
    if (!paypalEnabled || !paypalOrderId || paypalOrderId !== row.paypal_order_id) {
        return res.status(400).json({ error: 'This PayPal payment does not match your order.' });
    }
    if (row.status !== 'pending_payment') {
        const [rows] = await pool.query(`${ORDER_WITH_CUSTOMER_SQL} WHERE o.id = ?`, [row.id]);
        return res.json({ order: toOrderDto(rows[0], { includeCustomer: true }) });
    }

    const result = await capturePaypalOrder(paypalOrderId, row);
    if (!result.paid) {
        const declined = result.reason === 'INSTRUMENT_DECLINED';
        return res.status(402).json({
            error: declined
                ? 'PayPal declined this payment method. Please choose another one in PayPal or pay by card.'
                : 'Your PayPal payment could not be completed. Please try again or pay by card.',
            code: result.reason
        });
    }

    const { order } = await markOrderPaid(row.id, { method: 'paypal', paypalCaptureId: result.captureId });

    // Plata cu cardul pregătită pentru aceeași comandă nu mai e necesară.
    if (stripe && row.stripe_payment_intent_id) {
        await stripe.paymentIntents.cancel(row.stripe_payment_intent_id).catch((err) => {
            console.warn(`[reloq] Nu am putut anula PaymentIntent ${row.stripe_payment_intent_id}: ${err.message}`);
        });
    }
    res.json({ order });
});

const photoLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });

/** POST /api/orders/:code/photos — o poză (octeții imaginii în corp, Content-Type image/jpeg|png|webp). */
router.post('/orders/:code/photos', requireAuth, photoLimiter, rawImageBody, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    if (['completed', 'cancelled'].includes(row.status)) {
        return res.status(409).json({ error: 'Photos can no longer be added to this booking.' });
    }
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
        return res.status(400).json({ error: 'No photo received. Please try again.' });
    }
    const result = await savePhoto(row.id, req.body);
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ photoId: result.photoId });
});

/** GET /api/orders/:code/photos/:photoId — poza, pentru clientul comenzii sau dispecer. */
router.get('/orders/:code/photos/:photoId', requireAuth, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    await sendPhoto(res, row.id, req.params.photoId);
});

/** POST /api/orders/:code/labor/intent — plata online a manoperei cerute după job. */
router.post('/orders/:code/labor/intent', requireAuth, paypalLimiter, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    const result = await laborPaymentIntent(row, row.customer_email);
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ clientSecret: result.clientSecret, amount: row.labor_cents / 100, currency: row.currency });
});

/** POST /api/orders/:code/labor/confirm — verifică plata manoperei la Stripe. */
router.post('/orders/:code/labor/confirm', requireAuth, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    if (!stripe || !row.labor_payment_intent_id) return res.status(400).json({ error: 'No labor payment in progress.' });
    const { order, paid, status } = await syncLaborPayment(row.labor_payment_intent_id);
    if (!paid) return res.status(402).json({ error: 'The payment has not gone through yet.', status });
    res.json({ order });
});

/** GET /api/orders/mine — istoricul clientului. */
router.get('/orders/mine', requireAuth, async (req, res) => {
    const [rows] = await pool.query(
        // Plățile online neterminate nu apar în istoric (nu sunt comenzi trimise).
        `${ORDER_WITH_CUSTOMER_SQL} WHERE o.user_id = ?
           AND NOT (o.status = 'pending_payment' AND o.stripe_payment_intent_id IS NOT NULL)
         ORDER BY o.created_at DESC LIMIT 50`,
        [req.user.id]
    );
    res.json({ orders: rows.map((r) => toOrderDto(r)) });
});

router.get('/orders/:code', requireAuth, async (req, res) => {
    const row = await loadOwnOrder(req, res);
    if (!row) return;
    res.json({ order: toOrderDto(row) });
});

export default router;
