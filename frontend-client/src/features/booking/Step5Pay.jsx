import React, { useEffect, useState } from 'react';
import { stripePromise, stripeAppearance } from '../../utils/stripe';
import { Link } from 'react-router-dom';
import { useBooking, PAYMENT_RETURN_PARAM } from '../../context/BookingContext';
import { VEHICLES } from '../../data/vehicles';
import { formatPrice } from '../../utils/formatters';
import { isValidEmail, isValidPhone, formatUsPhone } from '../../utils/validators';
import { api, toLocation, uploadOrderPhoto } from '../../api/client';
import Button from '../../components/Button';
import MissingList from '../../components/MissingList';
import EmailVerifyCard from '../../components/EmailVerifyCard';
import PaymentMethodPicker from '../../components/PaymentMethodPicker';
import { describeDetails, needsAccess } from '../../components/LocationDetails';
import { useAuth } from '../../context/AuthContext';
import GoogleRating from '../../components/GoogleRating';
import { COMPANY } from '../../data/company';

// Stripe și aspectul formularului: comune cu plata manoperei (utils/stripe.js)

/** Detaliile locației pentru server (lipsă = draft vechi, fără detalii). */
function cleanDetails(d) {
    if (!d?.floor) return undefined;
    return {
        unit: (d.unit || '').trim(),
        floor: d.floor,
        elevator: needsAccess(d.floor) ? d.elevator : null,
        notes: (d.notes || '').trim()
    };
}

function schedulePayload(scheduledTime) {
    if (!scheduledTime || typeof scheduledTime !== 'object') return null;
    return {
        type: 'scheduled',
        date: scheduledTime.dateStr,
        slot: scheduledTime.slotId,
        label: `${scheduledTime.dateLabel} • ${scheduledTime.slotLabel}`
    };
}

const Step5Pay = () => {
    const { bookingData, updateBookingData, user, authChecked, registerUser, loginUser, logoutUser, setCompletedOrder, paymentNotice, setPaymentNotice, setCurrentStep } =
        useBooking();
    // „Special Item Moving”: cerere fără plată — prețul fix, vehiculul și ora le confirmăm la telefon
    const special = bookingData.special;

    const [authMode, setAuthMode] = useState('register');
    // Ora aleasă a fost rezervată între timp de alt client → buton înapoi la alegerea orei
    const [slotTaken, setSlotTaken] = useState(false);
    const [fullName, setFullName] = useState('');
    const [phone, setPhone] = useState('');
    const [ageConfirmed, setAgeConfirmed] = useState(null);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [authError, setAuthError] = useState('');
    const [authBusy, setAuthBusy] = useState(false);

    const [paymentsEnabled, setPaymentsEnabled] = useState(false);
    const [paypalClientId, setPaypalClientId] = useState(null);
    const [order, setOrder] = useState(null);
    const [clientSecret, setClientSecret] = useState(null);
    const [orderError, setOrderError] = useState('');
    const [isCreating, setIsCreating] = useState(false);
    // Cod de discount (verificat pe server; o dată per client)
    const [discountInput, setDiscountInput] = useState('');
    const [discount, setDiscount] = useState(null);
    const [discountError, setDiscountError] = useState('');
    const [discountBusy, setDiscountBusy] = useState(false);
    // Acceptarea termenilor și a plății manoperei după job (salvată pe comandă)
    const [acceptTerms, setAcceptTerms] = useState(false);
    // Încărcarea pozelor după crearea comenzii: { done, total } sau null
    const [photoUpload, setPhotoUpload] = useState(null);
    const [photoNotice, setPhotoNotice] = useState('');
    const { refresh } = useAuth();
    const verified = Boolean(user?.emailVerified);

    useEffect(() => {
        api.config()
            .then((cfg) => {
                setPaymentsEnabled(Boolean(cfg.paymentsEnabled));
                setPaypalClientId(cfg.paypalClientId || null);
            })
            .catch(() => setPaymentsEnabled(false));
    }, []);

    // „Same-building move”: fără pasul Vehicle — prețul Van – Team pentru adresa clădirii vine de la server aici
    const same = Boolean(bookingData.sameBuilding) && !special;
    const [sameError, setSameError] = useState('');
    useEffect(() => {
        if (!same || bookingData.priceEstimate || !bookingData.pickup?.lat) return;
        let cancelled = false;
        setSameError('');
        api.estimate(toLocation(bookingData.pickup), toLocation(bookingData.pickup))
            .then(({ estimates, routeInfo }) => {
                if (!cancelled) updateBookingData({ vehicle: 'van_team', priceEstimate: estimates?.van_team || null, routeInfo });
            })
            .catch((err) => !cancelled && setSameError(err.message || "We couldn't calculate the price. Please try again."));
        return () => {
            cancelled = true;
        };
    }, [same, bookingData.priceEstimate, bookingData.pickup, updateBookingData]);

    const selectedVehicle = VEHICLES.find((v) => v.id === bookingData.vehicle);
    const baseTotal = bookingData.priceEstimate?.total ?? null;
    // Același calcul ca pe server: reducerea rotunjită la cent
    const discountAmount =
        discount && baseTotal != null ? Math.round(Math.round(baseTotal * 100) * discount.percent / 100) / 100 : 0;
    const totalAmount = order?.totalAmount ?? (baseTotal != null ? Math.round((baseTotal - discountAmount) * 100) / 100 : null);

    const applyDiscount = async (e) => {
        e?.preventDefault();
        setDiscountError('');
        if (!discountInput.trim()) return setDiscountError('Please enter a discount code.');
        if (!user) return setDiscountError('Sign in or create your account below first, then apply the code.');
        setDiscountBusy(true);
        try {
            setDiscount(await api.checkDiscount(discountInput.trim()));
        } catch (err) {
            setDiscount(null);
            setDiscountError(err.message);
        } finally {
            setDiscountBusy(false);
        }
    };

    const scheduleText =
        bookingData.scheduledTime && typeof bookingData.scheduledTime === 'object'
            ? `${bookingData.scheduledTime.dateLabel} • ${bookingData.scheduledTime.slotLabel}`
            : 'Arrival window not selected';

    const [authMissing, setAuthMissing] = useState([]);
    const [payTried, setPayTried] = useState(false);
    const payMissing = [
        ...(!user ? ['Create your RELOQ account or log in (step 1 above)'] : []),
        ...(user && !verified ? ['Verify your email with the code we sent'] : []),
        ...(!bookingData.scheduledTime ? ['Arrival window (go back to Schedule)'] : []),
        ...(!acceptTerms ? ['Tick the box to accept the Terms & Conditions'] : [])
    ];

    const handleAccountSubmit = async (e) => {
        e.preventDefault();
        setAuthError('');

        // Toate câmpurile lipsă deodată, nu pe rând
        const miss = [];
        if (authMode === 'register' && fullName.trim().length < 2) miss.push('Full name');
        if (authMode === 'register' && !isValidPhone(phone)) miss.push('US mobile phone, e.g. (508) 555-0192');
        if (authMode === 'register' && ageConfirmed !== true) miss.push('Confirm you are 18 or older');
        if (!isValidEmail(email)) miss.push('Valid email address');
        if (authMode === 'register' && password.length < 8) miss.push('Password (at least 8 characters)');
        else if (!password) miss.push('Password');
        setAuthMissing(miss);
        if (miss.length) return;

        setAuthBusy(true);
        try {
            if (authMode === 'register') {
                await registerUser({ fullName: fullName.trim(), phone: phone.trim(), ageConfirmed: true, email: email.trim(), password });
            } else {
                await loginUser(email.trim(), password);
            }
            setPassword('');
        } catch (err) {
            setAuthError(err.message);
        } finally {
            setAuthBusy(false);
        }
    };

    const handleCreateOrder = async () => {
        setOrderError('');
        if (!user) return setOrderError('Please create your RELOQ account first to continue.');
        if (!verified) return setOrderError('Please verify your email first.');
        const schedule = schedulePayload(bookingData.scheduledTime);
        if (!schedule) return setOrderError('Please go back and pick a date and arrival window.');
        if (!acceptTerms) return setOrderError('Please accept the booking terms to continue.');
        if (paymentsEnabled && !stripePromise)
            return setOrderError('Online payments are not fully configured yet. Please try again later.');

        setIsCreating(true);
        setPaymentNotice('');
        setSlotTaken(false);
        try {
            const res = await api.createOrder({
                pickup: toLocation(bookingData.pickup),
                dropoff: toLocation(same ? bookingData.pickup : bookingData.dropoff),
                ...(bookingData.sameBuilding ? { sameBuilding: true } : {}),
                pickupDetails: cleanDetails(bookingData.pickupDetails),
                dropoffDetails: cleanDetails(bookingData.dropoffDetails),
                ...(special
                    ? { special: { heavy: Boolean(special.heavy), noPhotos: Boolean(special.noPhotos) } }
                    : { vehicle: bookingData.vehicle }),
                schedule,
                itemsDescription: bookingData.itemsDescription,
                photosCount: bookingData.photos?.length || 0,
                ...(bookingData.specialIgnore?.length ? { specialIgnore: bookingData.specialIgnore } : {}),
                ...(discount && !special ? { discountCode: discount.code } : {}),
                acceptTerms: true
            });
            await uploadPhotos(res.order.id);
            setOrder(res.order);
            if (res.special) {
                setCompletedOrder(res.order); // cererea specială: fără plată acum, vă sunăm cu prețul fix
            } else if (res.clientSecret) {
                setClientSecret(res.clientSecret);
            } else {
                setCompletedOrder(res.order); // fără plată online: comanda rămâne „pending_payment”
            }
        } catch (err) {
            if (err.data?.code === 'EMAIL_NOT_VERIFIED') refresh();
            if (err.data?.code === 'SLOT_TAKEN') setSlotTaken(true);
            if (err.data?.code === 'SPECIAL_ITEMS') {
                // Serverul a găsit obiecte speciale: trecem pe cererea fără plată
                updateBookingData({ special: { items: err.data.items || [], heavy: false, noPhotos: !(bookingData.photos || []).length } });
                setOrderError('');
                setPaymentNotice(''); // mesajul despre obiectul special apare deasupra butonului
                return;
            }
            if (err.data?.code === 'DISCOUNT_INVALID') {
                setDiscount(null);
                setDiscountError(err.message);
            }
            setOrderError(err.message);
        } finally {
            setIsCreating(false);
        }
    };

    /** Trimite pozele alese la pasul cu obiectele. O poză eșuată nu oprește rezervarea. */
    const uploadPhotos = async (code) => {
        const photos = (bookingData.photos || []).filter((p) => p.blob || p.file);
        setPhotoNotice('');
        if (!photos.length) return;
        let failed = 0;
        setPhotoUpload({ done: 0, total: photos.length });
        for (const [i, photo] of photos.entries()) {
            try {
                await uploadOrderPhoto(code, photo.blob || photo.file);
            } catch {
                // o a doua încercare (rețea mobilă instabilă)
                try {
                    await uploadOrderPhoto(code, photo.blob || photo.file);
                } catch {
                    failed += 1;
                }
            }
            setPhotoUpload({ done: i + 1, total: photos.length });
        }
        setPhotoUpload(null);
        if (failed) {
            setPhotoNotice(
                `${failed} of ${photos.length} photo${photos.length === 1 ? '' : 's'} couldn’t be uploaded. Your booking is fine — you can reply to the confirmation email with them.`
            );
        }
    };

    const handleSwitchAccount = async () => {
        setOrder(null);
        setClientSecret(null);
        await logoutUser();
    };

    return (
        <div className="step-container">
            <div className="step-heading">
                <h1>{special ? 'Account & Request' : 'Account & Payment'}</h1>
                <p className="subtitle">
                    {special
                        ? 'Create your account and send your request.'
                        : 'Create your RELOQ account for live crew tracking and complete your booking.'}
                </p>
            </div>

            {/* 1. Rezumat comandă */}
            <div className="checkout-recap-card">
                <div className="recap-top-row">
                    <div>
                        <span className="recap-vehicle">
                            {special ? 'Special item move' : same ? 'Same-building moving labor' : selectedVehicle?.name || 'RELOQ'}
                        </span>
                        <span className="recap-sub">
                            {special ? `${special.items.join(', ')} • ${scheduleText}` : same ? `Van – Team (2 movers) • ${scheduleText}` : scheduleText}
                        </span>
                        {sameError && <span className="recap-sub field-error">{sameError}</span>}
                    </div>
                    {special ? (
                        <span className="recap-price recap-price-special">
                            Fixed price
                            <small className="recap-price-note">set after our call</small>
                        </span>
                    ) : (
                        <span className="recap-price">
                            {formatPrice(totalAmount)}
                            <small className="recap-price-note">due at booking</small>
                        </span>
                    )}
                </div>
                <div className="recap-addresses">
                    <div className="recap-addr-line">
                        <span className="mini-dot blue" />
                        <span className="recap-addr-text">
                            <small className="recap-addr-label">{bookingData.sameBuilding ? 'Building · moving from' : 'Pickup'}</small>
                            <strong className="recap-addr-main">{bookingData.pickup?.address}</strong>
                            {describeDetails(bookingData.pickupDetails) && <small className="recap-addr-details">{describeDetails(bookingData.pickupDetails)}</small>}
                        </span>
                    </div>
                    <div className="recap-addr-line">
                        <span className="mini-dot green" />
                        <span className="recap-addr-text">
                            <small className="recap-addr-label">{bookingData.sameBuilding ? 'Same building · moving to' : 'Destination'}</small>
                            <strong className="recap-addr-main">{bookingData.sameBuilding ? 'Same address' : bookingData.dropoff?.address}</strong>
                            {describeDetails(bookingData.dropoffDetails) && <small className="recap-addr-details">{describeDetails(bookingData.dropoffDetails)}</small>}
                        </span>
                    </div>
                </div>

                {/* Cod de discount (nu la cererile speciale: prețul fix se stabilește la telefon) */}
                {special ? null : order ? (
                    order.discount && (
                        <div className="discount-applied">
                            <span>
                                <strong>{order.discount.code}</strong> · {order.discount.percent}% off
                            </span>
                            <span>−{formatPrice(order.discount.amount)}</span>
                        </div>
                    )
                ) : discount ? (
                    <div className="discount-applied">
                        <span>
                            <strong>{discount.code}</strong> · {discount.percent}% off
                        </span>
                        <span className="discount-applied-right">
                            −{formatPrice(discountAmount)}
                            <button type="button" className="discount-remove" onClick={() => setDiscount(null)} aria-label="Remove discount code">
                                Remove
                            </button>
                        </span>
                    </div>
                ) : (
                    <form className="discount-form" onSubmit={applyDiscount} noValidate>
                        <input
                            name="discount-code"
                            value={discountInput}
                            onChange={(e) => {
                                setDiscountInput(e.target.value.toUpperCase());
                                setDiscountError('');
                            }}
                            placeholder="Discount code"
                            autoComplete="off"
                            autoCapitalize="characters"
                            maxLength={40}
                            aria-label="Discount code"
                        />
                        <button type="submit" className="discount-apply" disabled={discountBusy}>
                            {discountBusy ? 'Checking…' : 'Apply'}
                        </button>
                    </form>
                )}
                {discountError && !discount && <p className="discount-error">{discountError}</p>}
            </div>

            {/* 2. Cont */}
            {!authChecked ? (
                <div className="account-gate-card is-loading">Checking your session…</div>
            ) : !user ? (
                <form className="account-gate-card" onSubmit={handleAccountSubmit} noValidate>
                    <div className="account-gate-header">
                        <span className="step-badge-num">1</span>
                        <div>
                            <strong>{authMode === 'register' ? 'Create your RELOQ account' : 'Welcome back'}</strong>
                            <small>Required for SMS updates and live map tracking</small>
                        </div>
                    </div>

                    <div className="auth-tabs">
                        {['register', 'login'].map((mode) => (
                            <button
                                key={mode}
                                type="button"
                                className={`auth-tab ${authMode === mode ? 'active' : ''}`}
                                onClick={() => {
                                    setAuthMode(mode);
                                    setAuthMissing([]);
                                    setAuthError('');
                                }}
                            >
                                {mode === 'register' ? 'Sign up' : 'Log in'}
                            </button>
                        ))}
                    </div>

                    <div className="auth-fields-grid">
                        {authMode === 'register' && (
                            <>
                                <input
                                    id="checkout-fullName"
                                    name="fullName"
                                    type="text"
                                    className="reloq-input"
                                    placeholder="Full name (e.g., Alex Morgan)"
                                    autoComplete="name"
                                    value={fullName}
                                    onChange={(e) => setFullName(e.target.value)}
                                />
                                <input
                                    id="checkout-phone"
                                    name="phone"
                                    type="tel"
                                    className="reloq-input"
                                    inputMode="tel"
                                    maxLength={14}
                                    placeholder="US mobile phone, e.g. (508) 555-0192"
                                    autoComplete="tel-national"
                                    value={phone}
                                    onChange={(e) => setPhone(formatUsPhone(e.target.value))}
                                />
                                <div className="dob-field">
                                    <span>Are you 18 or older?</span>
                                    <div className="age-toggle" role="group" aria-label="Are you 18 or older?">
                                        <button type="button" className={`age-btn ${ageConfirmed === true ? 'active' : ''}`} onClick={() => setAgeConfirmed(true)}>Yes</button>
                                        <button type="button" className={`age-btn no ${ageConfirmed === false ? 'active' : ''}`} onClick={() => setAgeConfirmed(false)}>No</button>
                                    </div>
                                    {ageConfirmed === false && <small className="field-hint error">You must be at least 18 to book with RELOQ.</small>}
                                </div>
                            </>
                        )}
                        <input
                            id="checkout-email"
                            name="email"
                            type="email"
                            className="reloq-input"
                            placeholder="Email address"
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />
                        <input
                            id="checkout-password"
                            name="password"
                            type="password"
                            className="reloq-input"
                            placeholder={authMode === 'register' ? 'Password (min. 8 characters)' : 'Password'}
                            autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                        />
                    </div>

                    {authMode === 'login' && (
                        <Link to="/forgot-password" target="_blank" rel="noopener" className="auth-forgot">
                            Forgot password?
                        </Link>
                    )}

                    <MissingList items={authMissing} />
                    {authError && <p className="form-inline-error">{authError}</p>}

                    <button type="submit" className="create-account-btn" disabled={authBusy}>
                        {authBusy
                            ? 'Please wait…'
                            : authMode === 'register'
                              ? 'Create RELOQ account & continue →'
                              : 'Log in & continue →'}
                    </button>

                    <p className="trust-note legal-inline-links auth-consent">
                        By continuing you agree to RELOQ’s{' '}
                        <Link to="/terms" target="_blank" rel="noopener">Terms &amp; Conditions</Link> and{' '}
                        <Link to="/privacy" target="_blank" rel="noopener">Privacy Policy</Link>.
                    </p>
                </form>
            ) : (
                <div className="account-verified-card">
                    <div className="verified-left">
                        <span className="verified-check">✓</span>
                        <div>
                            <strong>{user.fullName}</strong>
                            {/* Emailul și telefonul pe rânduri separate, ca să încapă pe telefon lângă „Switch” */}
                            <small>{user.email}</small>
                            {user.phone && <small>{user.phone}</small>}
                        </div>
                    </div>
                    <button type="button" className="change-account-btn" onClick={handleSwitchAccount}>
                        Switch
                    </button>
                </div>
            )}

            {user && !verified && <EmailVerifyCard stepNumber={2} onVerified={() => setOrderError('')} />}

            {/* 3. Plată */}
            <div className={`payment-card-box ${!user || !verified ? 'locked' : ''}`}>
                <div className="account-gate-header">
                    <span className="step-badge-num">{user && !verified ? 3 : 2}</span>
                    <div>
                        <strong>{special ? 'Send your request' : paymentsEnabled ? 'Payment details' : 'Confirm booking'}</strong>
                        <small>
                            {special && user && verified
                                ? "We'll call you with a fixed price"
                                : !user
                                ? 'Complete step 1 (RELOQ account) to unlock payment'
                                : !verified
                                  ? 'Verify your email to unlock booking'
                                : paymentsEnabled
                                  ? 'Secure checkout powered by Stripe'
                                  : 'Pay the crew after the job is done'}
                        </small>
                    </div>
                </div>

                {clientSecret && stripePromise ? (
                    <>
                        {photoNotice && <p className="form-inline-error">{photoNotice}</p>}
                        <PaymentMethodPicker
                            stripePromise={stripePromise}
                            appearance={stripeAppearance}
                            order={order}
                            clientSecret={clientSecret}
                            paypalClientId={paypalClientId}
                            onPaid={setCompletedOrder}
                            returnParam={PAYMENT_RETURN_PARAM}
                        />
                        <p className="trust-note">
                            This is your booking price. Labor is billed after the job
                            {order?.price?.labor ? ` (${order.price.labor.label})` : ''}, based on actual time from crew arrival to completion.
                        </p>
                        <p className="trust-note">Payments are processed securely by Stripe — card details never touch RELOQ servers.</p>
                    </>
                ) : (
                    <>
                        {special ? (
                            orderError && <p className="form-inline-error">{orderError}</p>
                        ) : (
                            (orderError || paymentNotice) && <p className="form-inline-error">{orderError || paymentNotice}</p>
                        )}
                        {slotTaken && (
                            <button type="button" className="slot-taken-back" onClick={() => setCurrentStep(4)}>
                                ← Pick another arrival window
                            </button>
                        )}
                        {/* La cererea specială nu se plătește nimic acum: ascundem ce ține de rezervarea plătită, ca pagina să fie aerisită */}
                        {!special && (
                            <GoogleRating className="google-rating-pay" extra={`Free cancellation within ${COMPANY.freeCancellationHours} hours of booking`} />
                        )}
                        {user && verified && (
                            <label className="terms-accept">
                                <input type="checkbox" name="acceptTerms" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} />
                                {special ? (
                                    <span>
                                        I agree to the{' '}
                                        <Link to="/terms" target="_blank" rel="noopener">
                                            Terms &amp; Conditions
                                        </Link>
                                        . I understand this is a request: RELOQ will call me to agree on a fixed price (crew, equipment and
                                        transportation — no per-minute labor), the vehicle and the time. My move is confirmed only after I pay
                                        the fixed price using the link RELOQ sends me.
                                    </span>
                                ) : (
                                <span>
                                    I agree to the{' '}
                                    <Link to="/terms" target="_blank" rel="noopener">
                                        Terms &amp; Conditions
                                    </Link>
                                    . I understand that my labor charge is calculated after the service is completed, based on the actual time
                                    from crew arrival at pickup until the job is completed at destination. Time is billed in 5-minute increments.
                                    Waiting time and access delays during this period are included; crew breaks are not billed. My final labor charge may be lower or higher
                                    depending on the actual time required. I authorize RELOQ to save the card I pay with today and, if I choose, to
                                    charge it for the final labor amount after the job.
                                </span>
                                )}
                            </label>
                        )}
                        {special && (
                            <p className="special-notice">
                                Because you have a special item ({special.items.join(', ')}), our team will contact you as soon as possible to
                                discuss the details and give you a fixed price for crew, equipment and transportation.
                            </p>
                        )}
                        {payTried && <MissingList items={payMissing} />}
                        <div className="step-footer">
                            <Button
                                onClick={() => {
                                    if (payMissing.length) return setPayTried(true);
                                    handleCreateOrder();
                                }}
                                loading={isCreating}
                                disabled={!special && totalAmount == null}
                            >
                                {photoUpload
                                    ? `Uploading photos ${Math.min(photoUpload.done + 1, photoUpload.total)}/${photoUpload.total}…`
                                    : isCreating
                                    ? special ? 'Sending your request…' : 'Creating your booking…'
                                    : special
                                      ? 'Send request'
                                      : paymentsEnabled
                                      ? `Continue to payment • ${formatPrice(totalAmount)}`
                                      : `Book RELOQ • ${formatPrice(totalAmount)}`}
                            </Button>
                        </div>
                        <div className="step-notes">
                            {special ? (
                                <p className="trust-note">
                                    Questions? Call {COMPANY.phone}.
                                </p>
                            ) : (
                            <p className="trust-note">
                                {paymentsEnabled
                                    ? 'You pay the booking price now. '
                                    : ''}
                                Labor is billed after the job
                                {bookingData.priceEstimate?.labor ? ` (${bookingData.priceEstimate.labor.label})` : ''}, based on actual time from crew
                                arrival to completion.
                            </p>
                            )}
                            {!special && (
                                <p className="trust-note">
                                    Receipt and live tracking link will be sent to {user?.email || 'your email'}
                                </p>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default Step5Pay;
