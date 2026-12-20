import React, { useState } from 'react';
import MadeBy from '../../components/MadeBy';
import { Link } from 'react-router-dom';
import { COMPANY, LICENSE_LINE } from '../../data/company';
import { useBooking } from '../../context/BookingContext';
import AddressInput from '../../components/AddressInput';
import LocationDetails, { detailsComplete } from '../../components/LocationDetails';
import { startManualPin, confirmPin } from '../../utils/pinLocation';
import GoogleRating from '../../components/GoogleRating';
import TrustBadges from '../../components/TrustBadges';
import { inServiceArea, SERVICE_AREA_LABEL } from '../../data/serviceArea';
import Button from '../../components/Button';
import MissingList from '../../components/MissingList';
import { needsAccess } from '../../components/LocationDetails';

/** Aceeași clădire: aceeași adresă scrisă (fără diferențe de majuscule / semne) sau pinuri la mai puțin de ~25 m. */
const normAddr = (a) => String(a || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function sameAddress(a, b) {
    if (!a?.lat || !b?.lat) return false;
    if (normAddr(a.address) && normAddr(a.address) === normAddr(b.address)) return true;
    const dLat = (a.lat - b.lat) * 111000;
    const dLng = (a.lng - b.lng) * 111000 * Math.cos((a.lat * Math.PI) / 180);
    return Math.hypot(dLat, dLng) < 25;
}

/**
 * Aceeași clădire: liftul și notele de acces se cer o singură dată (la „Moving from”) și se copiază la „Moving to”.
 * Dacă „Moving from” n-are întrebarea de lift (storage / parter), „Moving to” o păstrează pe a lui.
 */
function buildingInfo(to, from) {
    const t = { unit: '', floor: '', elevator: null, notes: '', ...to };
    const f = from || {};
    return {
        ...t,
        notes: f.notes || '',
        elevator: needsAccess(t.floor) ? (needsAccess(f.floor) ? f.elevator || null : t.elevator) : null
    };
}

const Step1Route = () => {
    const { bookingData, updateBookingData, nextStep, pinMode, setPinMode } = useBooking();
    // O adresă folosită „cum a fost scrisă” trebuie marcată pe hartă înainte de a continua
    const needsPin = (loc) => Boolean(loc?.needsPin && !loc?.pinned);
    // Doar în zona deservită (Massachusetts, de la Worcester spre est); serverul verifică și el
    const outside = (loc) => Boolean(loc?.lat && !needsPin(loc) && !inServiceArea(loc.lat, loc.lng));
    const same = Boolean(bookingData.sameBuilding);
    const anyOutside = outside(bookingData.pickup) || outside(bookingData.dropoff);
    const addressesReady =
        Boolean(bookingData.pickup?.lat && bookingData.dropoff?.lat) &&
        !needsPin(bookingData.pickup) &&
        !needsPin(bookingData.dropoff) &&
        !anyOutside;

    // Închiderea marcării confirmă pinul (vezi confirmPin)
    const finishPin = () => {
        if (pinMode) confirmPin(updateBookingData, pinMode, bookingData[pinMode]);
        setPinMode(null);
    };

    // „Same-building move”: o singură adresă, echipa Van – Team (taxa de deplasare + manopera ei)
    const setSame = (on) => {
        if (on === same) return;
        setPinMode(null);
        updateBookingData((prev) => ({
            sameBuilding: on,
            vehicle: on ? 'van_team' : null,
            priceEstimate: null,
            routeInfo: null,
            dropoff: on ? prev.pickup : null,
            ...(on ? { dropoffDetails: buildingInfo(prev.dropoffDetails, prev.pickupDetails) } : {})
        }));
    };
    // Pinul mutat pe hartă la pickup se aplică și destinației
    React.useEffect(() => {
        const p = bookingData.pickup;
        const d = bookingData.dropoff;
        if (same && p && (p.lat !== d?.lat || p.lng !== d?.lng || p.address !== d?.address || p.pinned !== d?.pinned || p.needsPin !== d?.needsPin)) {
            updateBookingData({ dropoff: p });
        }
    }, [same, bookingData.pickup, bookingData.dropoff, updateBookingData]);

    const startPin = (kind) => {
        if (pinMode && pinMode !== kind) confirmPin(updateBookingData, pinMode, bookingData[pinMode]);
        setPinMode(kind);
        // pe telefon harta e sus
        if (window.matchMedia('(max-width: 900px)').matches) window.scrollTo({ top: 0, behavior: 'auto' });
    };

    const selectAddress = (kind, loc) => {
        // Aceeași clădire: destinația e chiar adresa de pickup
        updateBookingData(same && kind === 'pickup' ? { pickup: loc, dropoff: loc } : { [kind]: loc });
        if (loc?.needsPin) startPin(kind);
        else if (pinMode === kind) setPinMode(null);
    };

    /** „Pick on map” (fără adresă) sau „Adjust pin on map” sub fiecare adresă. */
    const PinControl = ({ kind }) => {
        const loc = bookingData[kind];
        const active = pinMode === kind;
        if (!loc?.lat) {
            const other = bookingData[kind === 'pickup' ? 'dropoff' : 'pickup'];
            return (
                <div className="pin-control">
                    <button
                        type="button"
                        className="pin-btn"
                        onClick={() => {
                            startManualPin(updateBookingData, kind, other);
                            startPin(kind);
                        }}
                    >
                        📍 Or pick it on the map
                    </button>
                </div>
            );
        }
        return (
            <div className="pin-control">
                <button type="button" className={`pin-btn ${active ? 'active' : ''}`} onClick={() => (active ? finishPin() : startPin(kind))}>
                    {active ? '✓ Done marking' : loc.pinned ? '📍 Pin set — adjust' : '📍 Adjust pin on map'}
                </button>
                {needsPin(loc) && !active && <span className="pin-warn">Mark the spot on the map to continue</span>}
                {outside(loc) && (
                    <span className="pin-error">
                        This address is outside our service area ({SERVICE_AREA_LABEL}). Please choose another address
                        {loc.pinned || loc.manual ? ' or move the pin' : ''}.
                    </span>
                )}
                {loc.approx && !loc.pinned && !needsPin(loc) && !active && (
                    <span className="pin-hint">Map location is approximate — adjust the pin if needed</span>
                )}
                {active && <span className="pin-hint">Drag the pin or tap the map on the exact building</span>}
            </div>
        );
    };
    // Etajul (și liftul, dacă nu e parter / casă) e obligatoriu la ambele adrese
    const detailsReady = detailsComplete(bookingData.pickupDetails) && detailsComplete(bookingData.dropoffDetails);
    const isReady = addressesReady && detailsReady;
    const [tried, setTried] = useState(false);

    // Ce lipsește (arătat după ce clientul apasă butonul)
    const missingFor = (label, loc, d) => {
        if (!loc?.lat && !loc?.needsPin) return [`${label} address`];
        if (needsPin(loc)) return [`${label}: mark the exact spot on the map`];
        const out = [];
        if (!d?.floor) out.push(`${label}: property / floor`);
        else if (needsAccess(d.floor) && !d.elevator) out.push(`${label}: elevator or walk-up stairs`);
        return out;
    };
    const missing = same
        ? !bookingData.pickup?.lat && !bookingData.pickup?.needsPin
            ? ['Building address']
            : needsPin(bookingData.pickup)
              ? ['Building: mark the exact spot on the map']
              : [
                    ...missingFor('Moving from', bookingData.pickup, bookingData.pickupDetails),
                    ...missingFor('Moving to', bookingData.pickup, bookingData.dropoffDetails)
                ]
        : [
              ...missingFor('Pickup', bookingData.pickup, bookingData.pickupDetails),
              ...missingFor('Destination', bookingData.dropoff, bookingData.dropoffDetails)
          ];
    // Clientul n-a observat butonul și a pus aceeași adresă la pickup și dropoff → întrebăm dacă e „Same-building moving labor”
    const [notSameKey, setNotSameKey] = useState('');
    const pairKey = `${bookingData.pickup?.address || ''}|${bookingData.dropoff?.address || ''}`;
    const askSame = !same && sameAddress(bookingData.pickup, bookingData.dropoff) && notSameKey !== pairKey;

    const handleContinue = () => {
        if (askSame) {
            document.querySelector('.same-ask')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        if (isReady) return nextStep();
        setTried(true);
    };

    const handleSwapAddresses = () => {
        updateBookingData({
            pickup: bookingData.dropoff,
            dropoff: bookingData.pickup,
            pickupDetails: bookingData.dropoffDetails,
            dropoffDetails: bookingData.pickupDetails
        });
    };

    return (
        <div className="step-container">
            <div className="step-heading">
                <h1>Where are we moving?</h1>
                <p className="subtitle">
                    {same
                        ? 'Moving to another unit or floor in the same building? Enter the building address once.'
                        : 'Enter your pickup and dropoff addresses for an instant route estimate.'}{' '}
                    We serve Massachusetts from Worcester east, including Cape Cod and the Islands.
                </p>
                <GoogleRating extra="Licensed & insured" />
            </div>

            {/* „Same-building moving labor”: un singur buton (bifat → evidențiat, cu × pentru anulare) */}
            <div className={`move-type ${same ? 'active' : ''}`}>
                <button type="button" className="move-type-main" onClick={() => setSame(true)} aria-pressed={same} disabled={same}>
                    <span className="move-type-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" />
                            <path d="M15 9h4a1 1 0 0 1 1 1v11" />
                            <path d="M3 21h18" />
                            <path d="M8 8h3M8 12h3M8 16h3" />
                        </svg>
                    </span>
                    <span className="move-type-text">
                        <span className="move-type-label">Same-building moving labor</span>
                        <span className="move-type-sub">{same ? 'Selected — one address, Van – Team crew' : 'Moving to another unit or floor in the same building?'}</span>
                    </span>
                    {!same && <span className="move-type-cta">Select</span>}
                </button>
                {same && (
                    <button type="button" className="move-type-x" onClick={() => setSame(false)} aria-label="Cancel same-building moving labor">
                        ×
                    </button>
                )}
            </div>
            {same && (
                <p className="move-type-note">
                    We send a Van – Team crew (2 movers). You pay the trip to your building at booking; labor is billed after the job.
                </p>
            )}

            {same ? (
                <div className="route-card route-card-single">
                    <div className="route-inputs-stack">
                        <div className="route-slot">
                            <span className="slot-tag">BUILDING ADDRESS</span>
                            <AddressInput
                                name="building-address"
                                label="Building address"
                                placeholder="Building address..."
                                value={bookingData.pickup}
                                onSelect={(loc) => selectAddress('pickup', loc)}
                            />
                            <PinControl kind="pickup" />
                        </div>
                        {bookingData.pickup?.lat && (
                            <>
                                <div className="route-divider" />
                                <div className="route-slot">
                                    <span className="slot-tag">MOVING FROM</span>
                                    <LocationDetails
                                        prefix="pickup"
                                        value={bookingData.pickupDetails}
                                        onChange={(d) =>
                                            updateBookingData((prev) => ({ pickupDetails: d, dropoffDetails: buildingInfo(prev.dropoffDetails, d) }))
                                        }
                                    />
                                </div>
                                <div className="route-divider" />
                                <div className="route-slot">
                                    <span className="slot-tag">MOVING TO</span>
                                    <LocationDetails
                                        prefix="dropoff"
                                        value={bookingData.dropoffDetails}
                                        onChange={(d) => updateBookingData({ dropoffDetails: buildingInfo(d, bookingData.pickupDetails) })}
                                        hideAccess={needsAccess(bookingData.pickupDetails?.floor)}
                                        hideNotes
                                    />
                                </div>
                            </>
                        )}
                    </div>
                </div>
            ) : (
            <div className="route-card">
                <div className="route-timeline">
                    <span className="dot-pickup" />
                    <span className="timeline-line" />
                    <span className="dot-dropoff" />
                </div>

                <div className="route-inputs-stack">
                    <div className="route-slot">
                        <span className="slot-tag">PICKUP</span>
                        <AddressInput
                            name="pickup-address"
                            label="Pickup address"
                            placeholder="Pickup address..."
                            value={bookingData.pickup}
                            onSelect={(loc) => selectAddress('pickup', loc)}
                        />
                        <PinControl kind="pickup" />
                        {bookingData.pickup?.lat && (
                            <LocationDetails
                                prefix="pickup"
                                value={bookingData.pickupDetails}
                                onChange={(d) => updateBookingData({ pickupDetails: d })}
                            />
                        )}
                    </div>

                    <div className="route-divider" />

                    <div className="route-slot">
                        <span className="slot-tag">DROPOFF</span>
                        <AddressInput
                            name="dropoff-address"
                            label="Drop-off address"
                            placeholder="Where are we delivering?"
                            value={bookingData.dropoff}
                            onSelect={(loc) => selectAddress('dropoff', loc)}
                        />
                        <PinControl kind="dropoff" />
                        {bookingData.dropoff?.lat && (
                            <LocationDetails
                                prefix="dropoff"
                                value={bookingData.dropoffDetails}
                                onChange={(d) => updateBookingData({ dropoffDetails: d })}
                            />
                        )}
                    </div>
                </div>

                {(bookingData.pickup || bookingData.dropoff) && (
                    <button
                        type="button"
                        className="swap-route-btn"
                        onClick={handleSwapAddresses}
                        title="Swap addresses"
                    >
                        ⇅
                    </button>
                )}
            </div>
            )}

            {askSame && (
                <div className="same-ask" role="alertdialog" aria-labelledby="same-ask-title" aria-describedby="same-ask-text">
                    <div className="same-ask-head">
                        <span className="same-ask-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" />
                                <path d="M15 9h4a1 1 0 0 1 1 1v11" />
                                <path d="M3 21h18" />
                                <path d="M8 8h3M8 12h3M8 16h3" />
                            </svg>
                        </span>
                        <div>
                            <p className="same-ask-title" id="same-ask-title">Same building?</p>
                            <p className="same-ask-text" id="same-ask-text">
                                Pickup and drop-off are the same address. Are you moving to another unit or floor in this building?
                            </p>
                        </div>
                    </div>
                    <div className="same-ask-actions">
                        <button type="button" className="same-ask-yes" onClick={() => setSame(true)}>
                            Yes, same-building moving labor
                        </button>
                        <button type="button" className="same-ask-no" onClick={() => setNotSameKey(pairKey)}>
                            No, keep both addresses
                        </button>
                    </div>
                </div>
            )}

            {!same && addressesReady && bookingData.routeInfo && (
                <div className="trip-metrics-card">
                    <div className="metric-item">
                        <span className="metric-label">Driving distance</span>
                        <span className="metric-value">{bookingData.routeInfo.distanceMiles} mi</span>
                    </div>
                    <div className="metric-sep" />
                    <div className="metric-item">
                        <span className="metric-label">Est. drive time</span>
                        <span className="metric-value">~{bookingData.routeInfo.durationMins} min</span>
                    </div>
                </div>
            )}

            <TrustBadges />
            {tried && !isReady && <MissingList items={missing} />}
            {/* Până sunt gata adresele bara de jos stă în pagină (nu acoperă insignele de sub adrese) */}
            <div className={`step-footer ${isReady ? '' : 'step-footer-static'}`}>
                <Button onClick={handleContinue} disabled={anyOutside}>
                    {anyOutside
                        ? 'Address outside our service area'
                        : askSame
                        ? 'Answer the question above ↑'
                        : needsPin(bookingData.pickup) || needsPin(bookingData.dropoff)
                        ? 'Mark the address on the map'
                        : !bookingData.pickup?.lat
                          ? same ? 'Enter the building address above ↑' : 'Enter the pickup address above ↑'
                          : !bookingData.dropoff?.lat
                            ? 'Enter the drop-off address above ↑'
                            : addressesReady && !detailsReady
                              ? 'Add property & access info above ↑'
                              : 'Choose your items →'}
                </Button>
            </div>
            <div className="step-notes">
                <p className="trust-note">
                    Background-checked movers • Loading & unloading included
                </p>
                <p className="trust-note legal-inline-links">
                    <Link to="/about">About</Link> • <Link to="/contact">Contact</Link> •{' '}
                    <a href="tel:+15088167230">(508) 816-7230</a> •{' '}
                    <a href={COMPANY.instagram} target="_blank" rel="noopener noreferrer">
                        Instagram
                    </a>{' '}
                    •{' '}
                    <Link to="/terms" target="_blank" rel="noopener">Terms</Link> •{' '}
                    <Link to="/privacy" target="_blank" rel="noopener">Privacy</Link> •{' '}
                    <a href={COMPANY.fmcsaRightsAndResponsibilities} target="_blank" rel="noopener noreferrer">
                        Your Rights &amp; Responsibilities
                    </a>{' '}
                    •{' '}
                    <a href={COMPANY.fmcsaReadyToMove} target="_blank" rel="noopener noreferrer">
                        Ready to Move?
                    </a>
                </p>
                <p className="trust-note license-line">{LICENSE_LINE}</p>
                <MadeBy />
            </div>
        </div>
    );
};

export default Step1Route;