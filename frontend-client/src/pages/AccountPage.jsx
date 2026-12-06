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
                <section className="account-profile">
                    <span className="account-avatar" aria-hidden="true">
                        {initials(user.fullName)}
                    </span>
                    <div>
                        <h1>Hi, {user.fullName?.split(' ')[0] || 'there'}</h1>
                        <p>
                            {user.email}
                            {user.phone ? ` • ${user.phone}` : ''}
                        </p>
                    </div>
                </section>

                {error && <p className="form-inline-error">{error}</p>}

                {orders === null ? (
                    <p className="account-muted">Loading your orders…</p>
                ) : orders.length === 0 ? (
                    <div className="account-empty">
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

                <p className="account-help">
                    Need to change or cancel a booking? Call us or email{' '}
                    <a href="mailto:info@reloqmove.com">info@reloqmove.com</a> with your order number.
                </p>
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
            <div className="rate-us-stars" aria-hidden="true">
                ★★★★★
            </div>
            <div className="rate-us-body">
                <h2 id="rate-us-title">How was your move?</h2>
                <p>
                    Your review of order #{last.id} takes about 30 seconds and helps other families find a crew they can trust.
                </p>
                <div className="rate-us-actions">
                    <a className="lugg-btn lugg-btn-primary" href={COMPANY.trustpilotReviewUrl} target="_blank" rel="noopener noreferrer">
                        Rate us on Trustpilot
                    </a>
                    <a className="change-account-btn" href={COMPANY.googleReviewsUrl} target="_blank" rel="noopener noreferrer">
                        Review us on Google
                    </a>
                </div>
            </div>
            <button type="button" className="rate-us-close" onClick={hide} aria-label="Hide">
                ×
            </button>
        </section>
    );
};

const LABOR_STATE = { requested: 'due', paid: 'paid online', paid_cash: 'paid in cash', waived: 'no charge', pending_review: 'being reviewed' };

/** Manopera unei comenzi terminate: minute, sumă, stare. */
const LaborLine = ({ order }) => {
    const b = order.laborBilling;
    if (!b || b.status === 'none' || order.status !== 'completed') return null;
    return (
        <p className={`order-labor-line ${b.status}`}>
            Labor{order.laborActual ? ` · ${order.laborActual.minutes} min` : ''}
            {b.status !== 'waived' && b.amount != null ? ` · ${formatMoney(b.amount)}` : ''} — {b.status === 'paid_cash' && b.method === 'check' ? 'paid by check' : LABOR_STATE[b.status] || b.status}
        </p>
    );
};

const OrderSection = ({ title, orders }) => (
    <section className="account-orders">
        <h2>{title}</h2>
        <div className="order-card-list">
            {orders.map((order) => (
                <article key={order.id} className="order-card">
                    <div className="order-card-top">
                        <div>
                            <span className="order-card-code">#{order.id}</span>
                            <strong className="order-card-vehicle">{order.vehicle?.name}</strong>
                            <span className="order-card-when">{order.scheduleText}</span>
                        </div>
                        <div className="order-card-right">
                            <span className={`status-badge ${order.status}`}>
                                {CUSTOMER_STATUS_LABELS[order.status] || order.status}
                            </span>
                            <span className="order-card-total">{formatPrice(order.totalAmount)}</span>
                        </div>
                    </div>
                    <LaborLine order={order} />
                    <div className="order-card-route">
                        <div className="recap-addr-line">
                            <span className="mini-dot blue" />
                            <span>
                                {order.pickup?.address}
                                {describeDetails(order.pickup?.details) && <small className="recap-addr-details">{describeDetails(order.pickup?.details)}</small>}
                            </span>
                        </div>
                        <div className="recap-addr-line">
                            <span className="mini-dot green" />
                            <span>
                                {order.dropoff?.address}
                                {describeDetails(order.dropoff?.details) && <small className="recap-addr-details">{describeDetails(order.dropoff?.details)}</small>}
                            </span>
                        </div>
                    </div>
                </article>
            ))}
        </div>
    </section>
);

export default AccountPage;
