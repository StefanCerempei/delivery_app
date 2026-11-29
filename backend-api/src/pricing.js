// Prețul se calculează DOAR aici, pe server. Ce trimite browserul nu contează.
//
// Specificația RELOQ (secțiunea 3) — patru componente, fiecare afișată separat, în USD:
//   3.1 Reservation Fee  (la rezervare) = (minute garaj → pickup + minute destinație → garaj) × tariful de rezervare al vehiculului
//   3.2 Service Fee      (la rezervare) = $29 fix, o dată pe rezervare
//   3.3 Transportation   (la rezervare) = mile pickup → destinație × tariful pe milă al vehiculului
//   3.4 Labor            (după job)     = minute reale de la sosirea echipei la pickup până la final × tariful de manoperă al vehiculului
// Toate sumele sunt în cenți (fără erori de virgulă mobilă).

// Parcarea RELOQ: originea cursei de ducere și destinația cursei de întoarcere.
// Coordonatele implicite sunt pe Allied Dr. lângă nr. 122 (Dedham Corporate Center); se pot ajusta din env.
export const GARAGE = {
    address: '122 Allied Dr, Dedham, MA 02026',
    lat: Number(process.env.GARAGE_LAT) || 42.227,
    lng: Number(process.env.GARAGE_LNG) || -71.1744
};

// Valoare implicită; dispecerul o poate schimba (pagina Pricing) — vezi loadPricing() mai jos.
export let SERVICE_FEE_CENTS = 2900; // $29.00 / rezervare

// Tarifele RELOQ (din 28 nov 2026), pe vehicul, în cenți:
//   reservationCentsPerMin — taxa de rezervare pe minut de condus (garaj → pickup + destinație → garaj)
//   perMileCents           — transportul pe milă (pickup → destinație)
//   laborCentsPerMin       — manopera pe minut, facturată după job (rotunjit în sus la 5 minute)

// Cele 5 opțiuni. Id-urile = frontend-client/src/data/vehicles.js.
export const VEHICLES = {
    courier: { name: 'Courier', crew: 1, crewLabel: '1 mover + standard vehicle', reservationCentsPerMin: 90, perMileCents: 190, laborCentsPerMin: 75 },
    van_solo: { name: 'Van – Solo', crew: 1, crewLabel: '1 mover + van', reservationCentsPerMin: 120, perMileCents: 220, laborCentsPerMin: 95 },
    van_team: { name: 'Van – Team', crew: 2, crewLabel: '2 movers + van', reservationCentsPerMin: 150, perMileCents: 280, laborCentsPerMin: 195 },
    truck: { name: 'Moving Truck', crew: 2, crewLabel: '2 movers + box truck (12–20 ft)', reservationCentsPerMin: 200, perMileCents: 340, laborCentsPerMin: 225 },
    large_truck: { name: 'Large Moving Truck', crew: 3, crewLabel: '3 movers + 26 ft truck', reservationCentsPerMin: 250, perMileCents: 480, laborCentsPerMin: 315 }
};

export const MAX_DISTANCE_MILES = 300;

const toRad = (deg) => (deg * Math.PI) / 180;
const toMiles = (meters) => Math.round((meters / 1609.344) * 10) / 10;
const toMinutes = (seconds) => Math.max(1, Math.round(seconds / 60));

function haversineMiles(a, b) {
    const R = 3958.8;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}

/** Estimare fără serviciul de rute: drum ≈ 1.3 × linia dreaptă, ~25 mph. */
function estimateLeg(a, b) {
    const miles = Math.round(haversineMiles(a, b) * 1.3 * 10) / 10;
    return { miles, mins: Math.max(1, Math.round((miles / 25) * 60)) };
}

/** Ruta nu a putut fi calculată: nu ghicim distanța (specificația RELOQ, secțiunea 9). */
export class RouteUnavailableError extends Error {
    constructor() {
        super("We couldn't calculate the driving route right now. Please try again in a minute, or call us and we'll quote it for you.");
        this.code = 'ROUTE_UNAVAILABLE';
        this.status = 503;
    }
}

// Doar pentru dezvoltare / teste locale fără acces la serviciul de rute. Pe site rămâne oprit.
const ALLOW_ESTIMATE = process.env.ROUTE_ESTIMATE_FALLBACK === '1' && process.env.NODE_ENV !== 'production';

async function osrmTrip(points) {
    const url = `https://router.project-osrm.org/route/v1/driving/${points}?overview=false`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    const legs = data.code === 'Ok' ? data.routes?.[0]?.legs : null;
    if (legs?.length !== 3) return null;
    const [outbound, main, back] = legs;
    return {
        distanceMiles: toMiles(main.distance),
        durationMins: toMinutes(main.duration),
        outboundMins: toMinutes(outbound.duration),
        returnMins: toMinutes(back.duration),
        source: 'osrm'
    };
}

/**
 * Cele trei segmente ale cursei, într-un singur apel OSRM: garaj → pickup → destinație → garaj.
 * Dacă serviciul nu răspunde (după o reîncercare), aruncă RouteUnavailableError — fără distanțe ghicite.
 */
export async function getTrip(pickup, dropoff) {
    const points = [GARAGE, pickup, dropoff, GARAGE].map((p) => `${p.lng},${p.lat}`).join(';');
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const trip = await osrmTrip(points);
            if (trip) return trip;
        } catch {
            // reîncercăm o dată
        }
    }
    if (!ALLOW_ESTIMATE) {
        console.warn('[reloq] Serviciul de rute nu a răspuns; cererea a fost refuzată (fără estimare).');
        throw new RouteUnavailableError();
    }
    const outbound = estimateLeg(GARAGE, pickup);
    const main = estimateLeg(pickup, dropoff);
    const back = estimateLeg(dropoff, GARAGE);
    return {
        distanceMiles: main.miles,
        durationMins: main.mins,
        outboundMins: outbound.mins,
        returnMins: back.mins,
        source: 'estimate'
    };
}

/** Prețul pentru un vehicul, în cenți. */
export function priceFor(vehicleId, trip) {
    const vehicle = VEHICLES[vehicleId];
    if (!vehicle) throw new Error(`Vehicul necunoscut: ${vehicleId}`);

    const reservationMins = trip.outboundMins + trip.returnMins;
    const reservationFeeCents = reservationMins * vehicle.reservationCentsPerMin;
    const serviceFeeCents = SERVICE_FEE_CENTS;
    const transportationCents = Math.round(trip.distanceMiles * vehicle.perMileCents);

    return {
        vehicleId,
        reservationFeeCents,
        serviceFeeCents,
        transportationCents,
        totalCents: reservationFeeCents + serviceFeeCents + transportationCents, // plătit la rezervare
        laborCentsPerMin: vehicle.laborCentsPerMin, // facturat după job
        reservationCentsPerMin: vehicle.reservationCentsPerMin,
        crew: vehicle.crew,
        perMileCents: vehicle.perMileCents,
        outboundMins: trip.outboundMins,
        returnMins: trip.returnMins,
        distanceMiles: trip.distanceMiles
    };
}

export function allPrices(trip) {
    return Object.fromEntries(Object.keys(VEHICLES).map((id) => [id, priceFor(id, trip)]));
}

const usd = (cents) => `$${(cents / 100).toFixed(2)}`;

/**
 * Liniile de preț afișate peste tot (pasul de vehicul, plata, emailuri, dispecerat),
 * ca să fie identice. Sumele în dolari.
 */
export function priceLines(p) {
    const laborPer5 = p.laborCentsPerMin * 5;
    return {
        lines: [
            {
                key: 'reservation',
                label: 'Reservation fee',
                detail: `${p.outboundMins + p.returnMins} min driving to/from our Dedham base × ${usd(p.reservationCentsPerMin)}/min`,
                amount: p.reservationFeeCents / 100
            },
            { key: 'service', label: 'Service fee', detail: 'Once per booking', amount: p.serviceFeeCents / 100 },
            {
                key: 'transportation',
                label: 'Transportation',
                detail: `${p.distanceMiles} mi pickup → destination × ${usd(p.perMileCents)}/mi`,
                amount: p.transportationCents / 100
            }
        ],
        total: p.totalCents / 100,
        labor: {
            crew: p.crew,
            perMinute: p.laborCentsPerMin / 100,
            per5Minutes: laborPer5 / 100,
            label: `${usd(p.laborCentsPerMin)}/min (${usd(laborPer5)} per 5 min) for ${p.crew} mover${p.crew > 1 ? 's' : ''}`,
            detail: 'Billed after completion — actual time from crew arrival at pickup to job completion at the destination.'
        }
    };
}

/* ======================= Tarife modificabile din dispecerat ======================= */
// Valorile implicite de mai sus se pot înlocui din pagina „Pricing” a dispeceratului.
// Se salvează în app_settings („pricing”, JSON în cenți) și se aplică imediat rezervărilor noi.
// Comenzile existente își păstrează prețul și tarifele salvate pe ele.
const RATE_KEYS = ['reservationCentsPerMin', 'perMileCents', 'laborCentsPerMin'];
const DEFAULTS = {
    serviceFeeCents: SERVICE_FEE_CENTS,
    vehicles: Object.fromEntries(Object.entries(VEHICLES).map(([id, v]) => [id, Object.fromEntries(RATE_KEYS.map((k) => [k, v[k]]))]))
};

/** Tarifele curente, în cenți. */
export function currentPricing() {
    return {
        serviceFeeCents: SERVICE_FEE_CENTS,
        vehicles: Object.fromEntries(
            Object.entries(VEHICLES).map(([id, v]) => [id, { name: v.name, crewLabel: v.crewLabel, ...Object.fromEntries(RATE_KEYS.map((k) => [k, v[k]])) }])
        )
    };
}

/** Aplică un set de tarife (validat) în memorie. */
function applyPricing(p) {
    if (!p) return;
    if (Number.isInteger(p.serviceFeeCents)) SERVICE_FEE_CENTS = p.serviceFeeCents;
    for (const [id, rates] of Object.entries(p.vehicles || {})) {
        if (!VEHICLES[id]) continue;
        for (const k of RATE_KEYS) if (Number.isInteger(rates?.[k])) VEHICLES[id][k] = rates[k];
    }
}

/** Verifică tarifele trimise din dispecerat; întoarce { pricing } sau { error }. Limite de siguranță în cenți. */
export function validatePricing(input) {
    const cents = (v) => Math.round(Number(v) * 100);
    const inRange = (c, min, max) => Number.isInteger(c) && c >= min && c <= max;
    const out = { serviceFeeCents: cents(input?.serviceFee), vehicles: {} };
    if (!inRange(out.serviceFeeCents, 0, 50000)) return { error: 'Service fee must be between $0 and $500.' };
    for (const id of Object.keys(VEHICLES)) {
        const v = input?.vehicles?.[id] || {};
        const r = { reservationCentsPerMin: cents(v.reservationPerMin), perMileCents: cents(v.perMile), laborCentsPerMin: cents(v.laborPerMin) };
        if (!inRange(r.reservationCentsPerMin, 0, 2000)) return { error: `${VEHICLES[id].name}: reservation must be between $0 and $20 per minute.` };
        if (!inRange(r.perMileCents, 0, 5000)) return { error: `${VEHICLES[id].name}: transportation must be between $0 and $50 per mile.` };
        if (!inRange(r.laborCentsPerMin, 0, 2000)) return { error: `${VEHICLES[id].name}: labor must be between $0 and $20 per minute.` };
        out.vehicles[id] = r;
    }
    return { pricing: out };
}

/** La pornire: tarifele salvate din dispecerat (dacă există). */
export async function loadPricing() {
    try {
        const { pool } = await import('./db.js');
        const [[row]] = await pool.query("SELECT value FROM app_settings WHERE name = 'pricing'");
        if (row?.value) applyPricing(JSON.parse(row.value));
    } catch (err) {
        console.warn(`[reloq] Tarifele salvate nu au putut fi citite (se folosesc cele implicite): ${err.message}`);
    }
}

/** Salvează tarifele noi (dispecer) și le aplică imediat. */
export async function savePricing(pricing, actor) {
    const { pool } = await import('./db.js');
    const value = JSON.stringify(pricing);
    await pool.query(
        "INSERT INTO app_settings (name, value) VALUES ('pricing', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
        [value]
    );
    const meta = JSON.stringify({ at: new Date().toISOString(), by: actor?.fullName || actor?.email || null });
    await pool.query(
        "INSERT INTO app_settings (name, value) VALUES ('pricing_updated', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
        [meta]
    );
    applyPricing(pricing);
}

/** Înapoi la tarifele implicite din cod. */
export async function resetPricing(actor) {
    await savePricing(JSON.parse(JSON.stringify(DEFAULTS)), actor);
}

export async function pricingUpdatedInfo() {
    try {
        const { pool } = await import('./db.js');
        const [[row]] = await pool.query("SELECT value FROM app_settings WHERE name = 'pricing_updated'");
        return row?.value ? JSON.parse(row.value) : null;
    } catch {
        return null;
    }
}
