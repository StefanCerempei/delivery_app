import React, { useEffect, useState } from 'react';
import { describeDetails } from '../components/LocationDetails';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import LaborPayment from '../components/LaborPayment';
import { formatMoney } from '../utils/formatters';
import Logo from '../components/Logo';
import { useAuth, initials } from '../context/AuthContext';
import { api } from '../api/client';
import { formatPrice } from '../utils/formatters';
import { CUSTOMER_STATUS_LABELS } from '../utils/orderStatus';
import './Account.css';
import { PageLoader } from '../components/Spinner';
import { COMPANY } from '../data/company';
import { VEHICLES } from '../data/vehicles';
import MadeBy from '../components/MadeBy';

const ACTIVE = ['pending_payment', 'confirmed', 'paid', 'en_route'];

const AccountPage = () => {
    const navigate = useNavigate();
    const { user, authChecked, logoutUser } = useAuth();
    const [orders, setOrders] = useState(null);
    const [error, setError] = useState('');
    const [params] = useSearchParams();
    const payCode = params.get('pay'); // linkul din emailul cu cererea de plată
    const [paidNotice, setPaidNotice] = useState('');

    useEffect(() => {
        document.title = 'My account — RELOQ';
    }, []);

    useEffect(() => {
        if (!authChecked) return;
        if (!user || (user.role !== 'admin' && !user.emailVerified)) {
            // Fără cont sau cu emailul neverificat → pagina de login arată pasul de verificare
            navigate(`/login?next=${encodeURIComponent(payCode ? `/account?pay=${payCode}` : '/account')}`, { replace: true });
            return;
        }
        api.myOrders()
            .then(({ orders }) => setOrders(orders))
            .catch((err) => {
                if (err.status === 401) return navigate('/login?next=/account', { replace: true });
                setError(err.message);
                setOrders([]);
            });
    }, [authChecked, user, navigate]);

    const handleLogout = async () => {
        await logoutUser();
        navigate('/', { replace: true });
    };

    if (!authChecked || !user) {
        return (
            <div className="account-layout account-loading">
                <PageLoader label="Loading your bookings…" />
            </div>
        );
    }

    const due = (orders || []).filter((o) => o.laborBilling?.status === 'requested');
    const markPaid = (updated) => {
        setOrders((list) => list.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)));
        setPaidNotice(`Thank you! Your labor payment for #${updated.id} was received.`);
    };
    const active = (orders || []).filter((o) => ACTIVE.includes(o.status));
    const past = (orders || []).filter((o) => !ACTIVE.includes(o.status));
    const completedCount = (orders || []).filter((o) => o.status === 'completed').length;

    return (
        <div className="account-layout">
            <header className="account-header">
                <Link to="/" aria-label="RELOQ home">
                    <Logo height={26} />
                </Link>
                <div className="account-header-actions">
                    <Link to="/" className="lugg-btn lugg-btn-primary account-book-btn">
                        Book a move
                    </Link>
                    <Link to="/account/settings" className="change-account-btn">
                        Settings
                    </Link>
                    <button type="button" className="change-account-btn" onClick={handleLogout}>
                        Log out
                    </button>
                </div>
            </header>

            <main className="account-main">
                <section className="account-hero">
                    <div className="account-profile">
                        <span className="account-avatar" aria-hidden="true">
                            {initials(user.fullName)}
                        </span>
                        <div className="account-profile-text">
                            <span className="account-eyebrow">My account</span>
                            <h1>Hi, {user.fullName?.split(' ')[0] || 'there'}</h1>
                            <p>
                                <span>{user.email}</span>
                                {user.phone && <span>{user.phone}</span>}
                            </p>
                        </div>
                    </div>
                    {orders?.length > 0 && (
                        <dl className="account-stats">
                            <div>
                                <dt>Upcoming</dt>
                                <dd>{active.length}</dd>
                            </div>
                            <div>
                                <dt>Completed</dt>
                                <dd>{completedCount}</dd>
                            </div>
                        </dl>
                    )}
                </section>

                {error && <p className="form-inline-error">{error}</p>}

                {orders === null ? (
                    <p className="account-muted">Loading your orders…</p>
                ) : orders.length === 0 ? (
                    <div className="account-empty">
                        <span className="account-empty-icon" aria-hidden="true">🚚</span>
                        <h2>No bookings yet</h2>
                        <p>Get an instant price for your first move. It takes about a minute.</p>
                        <Link to="/" className="lugg-btn lugg-btn-primary">
                            Book a move
                        </Link>
                    </div>
                ) : (
                    <>
                        {paidNotice && <p className="labor-paid-notice">✓ {paidNotice}</p>}
                        {due.length > 0 && (
                            <section className="account-orders">
                                <h2>Payment due</h2>
                                {due.map((o) => (
                                    <LaborPayment key={o.id} order={o} onPaid={markPaid} autoOpen={o.id === payCode} />
                                ))}
                            </section>
                        )}
                        <RateUsCard orders={orders} />
                        {active.length > 0 && <OrderSection title="Upcoming & active" orders={active} />}
                        {past.length > 0 && <OrderSection title="Past orders" orders={past} />}
                    </>
                )}

                <div className="account-help">
                    <span className="account-help-icon" aria-hidden="true">?</span>
                    <p>
                        Need to change or cancel a booking? Call{' '}
                        <a href="tel:+15088167230">{COMPANY.phone}</a> or email{' '}
                        <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> with your order number.
                    </p>
                </div>
                <MadeBy />
            </main>
        </div>
    );
};

/** „Cum a fost mutarea?” — după un job terminat: recenzie pe Trustpilot sau Google. Se poate ascunde. */
const RateUsCard = ({ orders }) => {
    const last = orders.find((o) => o.status === 'completed');
    const key = last ? `reloq_rate_us_${last.id}` : null;
    const [hidden, setHidden] = useState(() => {
        try {
            return key ? localStorage.getItem(key) === 'hidden' : true;
        } catch {
            return false;
        }
    });
    if (!last || hidden) return null;
    const hide = () => {
        try {
            localStorage.setItem(key, 'hidden');
        } catch {
            /* ignorăm */
        }
        setHidden(true);
    };
    return (
        <section className="rate-us-card" aria-labelledby="rate-us-title">
            <div className="rate-us-body">
                <div className="rate-us-stars" aria-hidden="true">
                    ★★★★★
                </div>
                <h2 id="rate-us-title">How was your move?</h2>
                <p>A quick review of order #{last.id} takes about 30 seconds and helps other families find a crew they can trust.</p>
            </div>
            <div className="rate-us-actions">
                <a className="rate-us-btn primary" href={COMPANY.trustpilotReviewUrl} target="_blank" rel="noopener noreferrer">
                    <span className="rate-us-btn-star" aria-hidden="true">★</span> Rate us on Trustpilot
                </a>
                <a className="rate-us-btn" href={COMPANY.googleReviewsUrl} target="_blank" rel="noopener noreferrer">
                    <span className="rate-us-btn-g" aria-hidden="true">G</span> Review us on Google
                </a>
            </div>
            <button type="button" className="rate-us-close" onClick={hide} aria-label="Hide">
                ×
            </button>
        </section>
    );
};

const LABOR_STATE = { requested: 'Due', paid: 'Paid online', paid_cash: 'Paid in cash', waived: 'No charge', included: 'Included in fixed price', pending_review: 'Being reviewed' };

/** Manopera unei comenzi terminate: minute, sumă, stare. */
const LaborLine = ({ order }) => {
    const b = order.laborBilling;
    if (!b || b.status === 'none' || order.status !== 'completed') return null;
    const state = b.status === 'paid_cash' && b.method === 'check' ? 'Paid by check' : LABOR_STATE[b.status] || b.status;
    return (
        <div className={`order-labor-line ${b.status}`}>
            <span className="order-labor-label">
                Labor{order.laborActual ? ` · ${order.laborActual.minutes} min` : ''}
                {order.laborExtras?.length > 0 && (
                    <small className="order-labor-extras">+ {order.laborExtras.map((x) => `${x.name} $${Number(x.amount).toFixed(2)}`).join(', ')}</small>
                )}
            </span>
            <span className="order-labor-value">
                {!['waived', 'included'].includes(b.status) && b.amount != null && <strong>{formatMoney(b.amount)}</strong>}
                <span className="order-labor-state">{state}</span>
            </span>
        </div>
    );
};

const vehiclePhoto = (id) => VEHICLES.find((v) => v.id === id)?.photo || null;

const OrderSection = ({ title, orders }) => (
    <section className="account-orders">
        <h2>
            {title} <span className="account-orders-count">{orders.length}</span>
        </h2>
        <div className="order-card-list">
            {orders.map((order) => {
                const photo = vehiclePhoto(order.vehicle?.id);
                const sp = order.special;
                // Cererea specială: până la plată arătăm „vă sunăm” / „plătiți prețul fix”
                const spWaiting = sp && order.status === 'pending_payment';
                // Confirmată cu plata cash / după job, încă neplătită
                const spDue = sp && sp.quoted && !sp.paid && !spWaiting && order.status !== 'cancelled';
                // Comandă normală care așteaptă plata prin link (ex. creată / modificată de dispecer)
                const linkDue = !sp && order.status === 'pending_payment' && Boolean(order.paymentLink);
                const statusText = linkDue
                    ? 'Payment needed • pay to confirm'
                    : spWaiting
                    ? order.paymentLink
                        ? 'Fixed price ready • pay to confirm'
                        : 'Request sent • we’ll call you'
                    : CUSTOMER_STATUS_LABELS[order.status] || order.status;
                return (
                    <article key={order.id} className={`order-card is-${order.status}`}>
                        <div className="order-card-top">
                            {photo && <img className="order-card-photo" src={photo} alt="" loading="lazy" />}
                            <div className="order-card-main">
                                <div className="order-card-title">
                                    <strong className="order-card-vehicle">{sp ? `Special item move · ${sp.items.join(', ')}` : order.vehicle?.name}</strong>
                                    <span className={`order-status ${order.status}`}>{statusText}</span>
                                </div>
                                <span className="order-card-when">{order.scheduleText}</span>
                                <span className="order-card-code">Order #{order.id}</span>
                            </div>
                            <div className="order-card-right">
                                <span className="order-card-total-label">
                                    {linkDue
                                        ? 'Due to confirm your move'
                                        : spWaiting
                                        ? 'Fixed price'
                                        : spDue
                                          ? sp.payment === 'cash'
                                              ? 'Fixed price · cash on moving day'
                                              : 'Fixed price · pay after the job'
                                          : sp
                                            ? 'Fixed price, paid'
                                            : 'Paid at booking'}
                                </span>
                                <span className="order-card-total">{spWaiting && !sp.quoted ? 'After our call' : formatPrice(order.totalAmount)}</span>
                            </div>
                        </div>
                        {(spWaiting || spDue || linkDue) && order.paymentLink && (
                            <a className="lugg-btn lugg-btn-primary special-pay-btn" href={order.paymentLink.url}>
                                {spWaiting || linkDue ? `Pay ${formatPrice(order.totalAmount)} to confirm your move` : `Pay ${formatPrice(order.totalAmount)}`}
                            </a>
                        )}
                        <div className="order-card-route">
                            <div className="order-stop">
                                <span className="order-stop-dot pickup" />
                                <div>
                                    <small>Pickup</small>
                                    <span>{order.pickup?.address}</span>
                                    {describeDetails(order.pickup?.details) && <em>{describeDetails(order.pickup?.details)}</em>}
                                </div>
                            </div>
                            <div className="order-stop">
                                <span className="order-stop-dot dropoff" />
                                <div>
                                    <small>Drop-off</small>
                                    <span>{order.dropoff?.address}</span>
                                    {describeDetails(order.dropoff?.details) && <em>{describeDetails(order.dropoff?.details)}</em>}
                                </div>
                            </div>
                        </div>
                        <LaborLine order={order} />
                    </article>
                );
            })}
        </div>
    </section>
);

export default AccountPage;
