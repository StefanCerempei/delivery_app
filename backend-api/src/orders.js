// Funcții comune pentru comenzi (folosite de rutele client și admin).
import crypto from 'node:crypto';
import { VEHICLES, priceLines } from './pricing.js';
import { mailSettings } from './mailer.js';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // fără O și I (se confundă cu 0 și 1)
const CODE_DIGITS = '23456789'; // fără 0 și 1

/**
 * Numărul comenzii: RLQ- + 4 caractere, litere și cifre amestecate (ex. RLQ-4K7B),
 * mereu cu cel puțin o literă și o cifră. Ușor de citit și de spus la telefon.
 * Comenzile sunt vizibile doar clientului lor și dispeceratului, deci codul nu trebuie să fie secret.
 * Dacă se ocupă prea multe coduri de 4, se trece la 5, apoi la 6 caractere.
 */
export function newOrderCode(attempt = 0) {
    const len = attempt < 20 ? 4 : attempt < 35 ? 5 : 6;
    const all = CODE_LETTERS + CODE_DIGITS;
    const chars = Array.from({ length: len }, () => all[crypto.randomInt(all.length)]);
    // garantăm amestecul: o poziție cu literă și alta cu cifră
    const a = crypto.randomInt(len);
    const b = (a + 1 + crypto.randomInt(len - 1)) % len;
    chars[a] = CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
    chars[b] = CODE_DIGITS[crypto.randomInt(CODE_DIGITS.length)];
    return `RLQ-${chars.join('')}`;
}

const cents = (v) => Math.round(Number(v)) / 100;

/** Liniile de preț ale unei comenzi salvate (model v2), sau cele vechi pentru comenzile dinainte. */
function orderPrice(row, vehicle) {
    // „Special Item Moving”: un singur preț fix, stabilit de dispecer (fără manoperă pe minut sau service fee)
    if (Number(row.special_request)) {
        const quoted = row.special_quote_cents != null;
        return {
            lines: quoted
                ? [{ key: 'fixed', label: 'Special item move — fixed price', detail: 'Crew, equipment and transportation', amount: cents(row.special_quote_cents) }]
                : [],
            total: cents(row.total_cents),
            labor: null,
            fixed: true
        };
    }
    if (Number(row.pricing_version) >= 2) {
        const p = priceLines({
            reservationFeeCents: Number(row.time_cost_cents),
            serviceFeeCents: Number(row.base_fare_cents),
            transportationCents: Number(row.distance_cost_cents),
            totalCents: Number(row.total_cents),
            laborCentsPerMin: Number(row.labor_cents_per_min),
            // tariful de rezervare folosit atunci (din suma salvată), nu cel de azi
            reservationCentsPerMin:
                Number(row.outbound_mins) + Number(row.return_mins) > 0
                    ? Math.round(Number(row.time_cost_cents) / (Number(row.outbound_mins) + Number(row.return_mins)))
                    : vehicle?.reservationCentsPerMin || 0,
            crew: vehicle?.crew || 1,
            // tariful pe milă folosit atunci (din suma salvată), nu cel de azi
            perMileCents: Number(row.distance_miles) > 0 ? Math.round(Number(row.distance_cost_cents) / Number(row.distance_miles)) : vehicle?.perMileCents || 0,
            outboundMins: Number(row.outbound_mins),
            returnMins: Number(row.return_mins),
            distanceMiles: Number(row.distance_miles)
        });
        // Reducerea apare ca linie separată (totalul salvat e deja redus)
        if (Number(row.discount_cents) > 0) {
            p.lines.push({
                key: 'discount',
                label: `Discount ${row.discount_code} (${row.discount_percent}%)`,
                detail: 'Discount code',
                amount: -Number(row.discount_cents) / 100
            });
        }
        return p;
    }
    return {
        lines: [
            { key: 'base', label: 'Base fare', detail: '', amount: cents(row.base_fare_cents) },
            { key: 'distance', label: 'Distance', detail: '', amount: cents(row.distance_cost_cents) },
            { key: 'time', label: 'Time', detail: '', amount: cents(row.time_cost_cents) }
        ],
        total: cents(row.total_cents),
        labor: null
    };
}

function parseDetails(raw) {
    if (!raw) return null;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

const ORDINAL = (n) => `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10 > 3 || Math.floor((n % 100) / 10) === 1 ? 0 : n % 10] || 'th'}`;

/** „Apt 4B · 3rd floor · no elevator” (+ notele de acces separat). */
export function describeLocation(details) {
    if (!details) return '';
    const floor =
        details.floor === 'house'
            ? 'Private home / townhome'
            : details.floor === 'storage'
              ? 'Storage'
              : details.floor === 'ground'
            ? 'Ground floor'
            : details.floor === 'basement'
              ? 'Basement'
              : details.floor === '6+'
                ? '6th floor or above'
                : details.floor === '10+'
                ? '10th floor or above'
                : details.floor
                  ? `${ORDINAL(Number(details.floor))} floor`
                  : '';
    const elevator =
        details.floor && !['house', 'storage', 'ground'].includes(details.floor)
            ? details.elevator === 'yes'
                ? 'elevator'
                : 'walk-up stairs (no elevator)'
            : '';
    return [details.unit ? `Unit ${details.unit}` : '', floor, elevator].filter(Boolean).join(' · ');
}

/** Specificația RELOQ 4.2: durata se facturează rotunjită în sus la următorul multiplu de 5 minute. */
export const billableMinutes = (elapsedMinutes) => Math.ceil(Number(elapsedMinutes) / 5) * 5;

/**
 * Manopera reală: cronometrul pornit la sosire (Arrived) și oprit la final (Completed).
 * elapsedMinutes = timpul scurs (rotunjit în sus la minut, din timestamp-urile de pe server);
 * minutes = durata facturată (rotunjită în sus la 5 min). Dispecerul poate corecta timpul scurs
 * (labor_minutes_override), cu motiv salvat în jurnalul comenzii.
 */
export function laborActual(row) {
    if (!row.labor_cents_per_min) return null;
    let timed = null;
    if (row.arrived_at && row.completed_at) {
        const ms = new Date(row.completed_at) - new Date(row.arrived_at) - Number(row.labor_paused_secs || 0) * 1000;
        if (ms > 0) timed = Math.ceil(ms / 60000);
    }
    const override = row.labor_minutes_override != null ? Number(row.labor_minutes_override) : null;
    const elapsed = override ?? timed;
    if (elapsed == null) return null;
    const minutes = billableMinutes(elapsed);
    return {
        minutes,
        elapsedMinutes: elapsed,
        timedMinutes: timed,
        adjusted: override != null,
        startedAt: row.arrived_at ? new Date(row.arrived_at).toISOString() : null,
        completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
        ratePerMinute: cents(row.labor_cents_per_min),
        amount: cents(minutes * Number(row.labor_cents_per_min))
    };
}

/** Serviciile suplimentare (Additional services) adăugate după job: [{ name, note, amount }]. */
export function laborExtras(row) {
    let list = [];
    try {
        list = JSON.parse(row.labor_extras || '[]');
    } catch {
        list = [];
    }
    return (Array.isArray(list) ? list : [])
        .filter((x) => x && x.name && Number(x.cents) > 0)
        .map((x) => ({ name: String(x.name), note: x.note ? String(x.note) : '', amount: cents(Number(x.cents)) }));
}
export const laborExtrasCents = (row) => laborExtras(row).reduce((sum, x) => sum + Math.round(x.amount * 100), 0);

/** Transformă un rând din DB în obiectul trimis la frontend. */
export function toOrderDto(row, { includeCustomer = false, includeDriver = false } = {}) {
    const vehicle = VEHICLES[row.vehicle];
    const dto = {
        id: row.code,
        status: row.status,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
        pickup: { address: row.pickup_address, lat: Number(row.pickup_lat), lng: Number(row.pickup_lng), details: parseDetails(row.pickup_details) },
        dropoff: { address: row.dropoff_address, lat: Number(row.dropoff_lat), lng: Number(row.dropoff_lng), details: parseDetails(row.dropoff_details) },
        routeInfo: { distanceMiles: Number(row.distance_miles), durationMins: row.duration_mins },
        vehicle: {
            id: row.vehicle,
            name: Number(row.same_building) ? `Same-building moving labor · ${vehicle?.name || row.vehicle}` : vehicle?.name || row.vehicle,
            crewLabel: vehicle?.crewLabel || ''
        },
        sameBuilding: Boolean(Number(row.same_building)),
        schedule: { type: row.schedule_type, scheduledFor: row.scheduled_for, label: row.schedule_label },
        scheduleText: row.schedule_label,
        itemsDescription: row.items_description,
        photosCount: row.photos_count,
        // Pozele încărcate (id-uri); fiecare pagină își construiește linkul (client / dispecer / șofer)
        photoIds: row.photo_ids ? String(row.photo_ids).split(',').map(Number) : [],
        price: orderPrice(row, vehicle),
        totalAmount: cents(row.total_cents),
        discount: Number(row.discount_cents) > 0
            ? { code: row.discount_code, percent: Number(row.discount_percent), amount: cents(row.discount_cents) }
            : null,
        currency: row.currency,
        cardLast4: row.card_last4 || null,
        // cardul de la rezervare, salvat pentru manoperă („Credit Card on File”)
        cardOnFile: row.card_on_file_pm ? { brand: row.card_brand || 'card', last4: row.card_last4 || null } : null,
        // Plătit online (transportul). Comenzile plătite înainte de coloana paid_at au status 'paid'.
        paidOnline: Boolean(row.paid_at) || row.status === 'paid',
        paymentMethod: row.payment_method || (row.card_last4 ? 'stripe' : null),
        createdBy: row.created_by || null,
        // „Special Item Moving”: cererea fără plată; prețul fix îl pune dispecerul după apel
        special: Number(row.special_request)
            ? {
                  items: row.special_items ? String(row.special_items).split('|').filter(Boolean) : [],
                  quoted: row.special_quote_cents != null,
                  quoteAmount: row.special_quote_cents != null ? cents(row.special_quote_cents) : null,
                  quotedAt: row.special_quoted_at ? new Date(row.special_quoted_at).toISOString() : null,
                  noPhotos: Boolean(Number(row.special_no_photos)),
                  // link · cash · after — cum plătește prețul fix (null = încă nestabilit)
                  payment: row.special_payment || null,
                  paid: Boolean(row.paid_at)
              }
            : null,
        paymentLink:
            (row.status === 'pending_payment' || (Number(row.special_request) && !row.paid_at && row.status !== 'cancelled')) && row.payment_link_url
                ? row.pay_token && mailSettings.appUrl
                    ? { url: `${mailSettings.appUrl}/pay/${row.pay_token}`, expiresAt: null } // linkul RELOQ: nu expiră
                    : { url: row.payment_link_url, expiresAt: row.payment_link_expires_at ? new Date(row.payment_link_expires_at).toISOString() : null }
                : null
    };

    // Momentele jobului (raportate de șofer sau de dispecer) și manopera calculată din ele
    const iso = (v) => (v ? new Date(v).toISOString() : null);
    dto.timeline = {
        enRouteAt: iso(row.en_route_at),
        arrivedAt: iso(row.arrived_at),
        completedAt: iso(row.completed_at),
        // pauza în curs (dacă e pe pauză) și totalul pauzelor terminate, în secunde
        pausedAt: iso(row.labor_paused_at),
        pausedSecs: Number(row.labor_paused_secs || 0)
    };
    dto.reviewRequestedAt = iso(row.review_requested_at); // emailul „Rate us” trimis
    dto.laborActual = laborActual(row);
    dto.laborExtras = laborExtras(row);
    dto.laborExtrasTotal = cents(laborExtrasCents(row));
    // Plata manoperei după job (vezi labor.js): starea și suma cerută / plătită
    dto.laborBilling = {
        status: row.labor_status || 'none',
        amount: row.labor_cents != null ? cents(row.labor_cents) : dto.laborActual?.amount ?? null,
        requestedAt: iso(row.labor_requested_at),
        paidAt: iso(row.labor_paid_at),
        method: row.labor_payment_method || null,
        driverChoice: row.labor_choice || null
    };
    // Jobul e terminat, dar manopera nu e încă plătită: șoferul nu poate ieși din job
    // (nici după ce a trimis linkul — așteaptă până clientul plătește din cont)
    dto.laborChoicePending = row.status === 'completed' && ['pending_review', 'requested'].includes(row.labor_status);

    // Șoferul alocat și notele interne: doar în dispecerat (și în emailurile trimise de acolo).
    if (includeDriver) {
        dto.dispatchNotes = row.dispatch_notes || '';
        dto.driver = row.driver_id
            ? {
                  id: row.driver_id,
                  fullName: row.driver_name ?? null,
                  email: row.driver_email ?? null,
                  phone: row.driver_phone ?? null,
                  notifiedAt: row.driver_notified_at ? new Date(row.driver_notified_at).toISOString() : null,
                  // Linkul paginii de job a șoferului (dispecerul îl poate copia / deschide)
                  jobPath: row.driver_token ? `/driver/job/${row.driver_token}` : null
              }
            : null;
    }

    if (includeCustomer || row.customer_email) {
        dto.customer = {
            fullName: row.customer_name ?? null,
            email: row.customer_email ?? null,
            phone: row.customer_phone ?? null
        };
    }
    return dto;
}

export const ORDER_WITH_CUSTOMER_SQL = `
    SELECT o.*, u.full_name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
           d.full_name AS driver_name, d.email AS driver_email, d.phone AS driver_phone,
           (SELECT GROUP_CONCAT(p.id ORDER BY p.id) FROM order_photos p WHERE p.order_id = o.id) AS photo_ids
    FROM orders o
    JOIN users u ON u.id = o.user_id
    LEFT JOIN drivers d ON d.id = o.driver_id`;

/**
 * Salvează o comandă nouă (rezervarea clientului sau comanda creată de dispecer), cu prețul calculat
 * pe server. Reîncearcă cu alt cod dacă codul generat există deja. Întoarce codul final.
 * o: { id, code, userId, status, pickup, dropoff, pickupDetails, dropoffDetails, route, vehicle, schedule,
 *      itemsDescription, price, totalCents, currency, discount, termsVersion, createdBy }
 */
export async function insertOrderRow(conn, o) {
    let code = o.code;
    for (let attempt = 0; ; attempt++) {
        try {
            await conn.query(
                `INSERT INTO orders (
                    id, code, user_id, status,
                    pickup_address, pickup_lat, pickup_lng, dropoff_address, dropoff_lat, dropoff_lng,
                    distance_miles, duration_mins, vehicle, schedule_type, scheduled_for, schedule_label,
                    items_description, photos_count,
                    base_fare_cents, distance_cost_cents, time_cost_cents, total_cents, currency,
                    pricing_version, outbound_mins, return_mins, labor_cents_per_min,
                    pickup_details, dropoff_details, discount_code, discount_percent, discount_cents,
                    route_source, terms_accepted_at, terms_version, created_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 2, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                          IF(? IS NULL, NULL, UTC_TIMESTAMP()), ?, ?)`,
                [
                    o.id, code, o.userId, o.status,
                    o.pickup.address, o.pickup.lat, o.pickup.lng,
                    o.dropoff.address, o.dropoff.lat, o.dropoff.lng,
                    o.route.distanceMiles, o.route.durationMins, o.vehicle,
                    o.schedule.type, o.schedule.scheduledFor, o.schedule.label,
                    // numărul real de poze se actualizează la încărcarea lor (/orders/:code/photos)
                    o.itemsDescription,
                    // Model de preț v2: base_fare = Service fee, distance_cost = Transportation, time_cost = Reservation fee
                    o.price.serviceFeeCents, o.price.transportationCents, o.price.reservationFeeCents, o.totalCents,
                    o.currency,
                    o.price.outboundMins, o.price.returnMins, o.price.laborCentsPerMin,
                    o.pickupDetails ? JSON.stringify(o.pickupDetails) : null,
                    o.dropoffDetails ? JSON.stringify(o.dropoffDetails) : null,
                    o.discount?.code || null, o.discount?.percent || null, o.discount?.cents || 0,
                    o.route.source || null, o.termsVersion || null, o.termsVersion || null, o.createdBy || null
                ]
            );
            return code;
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY' && attempt < 50) {
                code = newOrderCode(attempt + 1);
                continue;
            }
            throw err;
        }
    }
}
