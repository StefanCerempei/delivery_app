import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import AdditionalServices from '../components/AdditionalServices';
import { formatMoney } from '../utils/formatters';
import { api, orderPhotoUrl, receiptPdfUrl, signatureUrl } from '../api/client';
import PhotoGallery from '../components/PhotoGallery';
import AdminOrderEditor from './AdminOrderEditor';
import { PageLoader } from '../components/Spinner';
import { STATUS_LABELS, SpecialBadge, specialBadgeText } from './AdminDashboard';
import { VEHICLES } from '../data/vehicles';
import { describeDetails } from '../components/LocationDetails';
import { useAuth } from '../context/AuthContext';
import { TaskList } from './AdminTasks';
import './DriverJob.css';
import './Admin.css';

const STATUS_ACTIONS = ['confirmed', 'en_route', 'completed', 'cancelled'];

/** Bara de sus: înapoi (unde era dispecerul) + scurtături către secțiunile dispeceratului. */
const QUICK_LINKS = [
    ['schedule', 'Schedule'],
    ['orders', 'Orders'],
    ['tasks', 'Tasks'],
    ['new_order', '+ New order']
];
const RecordNav = () => {
    const navigate = useNavigate();
    return (
        <nav className="record-nav" aria-label="Dispatch">
            <button type="button" className="record-nav-back" onClick={() => navigate('/admin/dashboard')}>
                <span aria-hidden="true">←</span> Back to dispatch
            </button>
            <div className="record-nav-links">
                {QUICK_LINKS.map(([id, label]) => (
                    <Link key={id} to={`/admin/dashboard?view=${id}`} className="record-nav-link">
                        {label}
                    </Link>
                ))}
            </div>
        </nav>
    );
};

const Row = ({ label, children }) => (
    <div className="record-row">
        <span className="record-label">{label}</span>
        <span className="record-value">{children}</span>
    </div>
);

// Șoferul primește emailul cu jobul doar când comanda e confirmată / pe drum.
const DRIVER_NOTIFY_STATUSES = ['confirmed', 'en_route'];

const fmtWhen = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

/** Lista de șoferi activi (+ cel deja alocat, chiar dacă între timp a fost arhivat). */
const DriverSelect = ({ drivers, value, onChange, current, disabled }) => {
    const options = drivers.filter((d) => d.active || d.id === current?.id);
    return (
        <select className="crm-select" name="driverId" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
            <option value="">— No driver —</option>
            {options.map((d) => (
                <option key={d.id} value={d.id}>
                    {d.fullName}
                    {d.upcomingJobs ? ` · ${d.upcomingJobs} upcoming` : ''}
                    {d.active ? '' : ' (archived)'}
                </option>
            ))}
        </select>
    );
};

const LABOR_STATUS = {
    none: 'No labor time yet',
    pending_review: 'Waiting for your review',
    requested: 'Payment requested from the customer',
    paid: 'Paid online',
    paid_cash: 'Paid in cash',
    waived: 'Waived (no charge)',
    included: 'Included in the fixed price'
};

/** Rambursări: lista și (doar proprietarul) o rambursare nouă, totală sau parțială. */
const RefundsCard = ({ order, isOwner }) => {
    const [data, setData] = useState(null);
    const [kind, setKind] = useState('booking');
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState('');
    const [err, setErr] = useState('');

    useEffect(() => {
        api.adminRefunds(order.id)
            .then(setData)
            .catch(() => setData({ refunds: [], refundable: null }));
    }, [order.id, order.status, order.laborBilling?.status]);

    const left = data?.refundable?.[kind]?.left ?? 0;
    const anyPaid = data?.refundable && (data.refundable.booking.paid > 0 || data.refundable.labor.paid > 0);
    if (!data || (!anyPaid && data.refunds.length === 0)) return null;

    const submit = async () => {
        const dollars = Number(amount);
        if (!window.confirm(`Refund $${dollars.toFixed(2)} for the ${kind === 'booking' ? 'booking' : 'labor'} payment? Card payments are refunded through Stripe right away.`)) return;
        setBusy(true);
        setErr('');
        setMsg('');
        try {
            const r = await api.adminRefund(order.id, { kind, amount: dollars, reason: reason.trim() });
            setData(r);
            setAmount('');
            setReason('');
            setMsg(
                r.method === 'stripe'
                    ? 'Refund sent to the customer’s card (it can take 5–10 days to appear).'
                    : 'Refund recorded. Give the money back to the customer outside the app (cash / PayPal).'
            );
        } catch (e) {
            setErr(e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="admin-card">
            <h3>Refunds</h3>
            {data.refunds.length === 0 ? (
                <p className="job-muted">No refunds.</p>
            ) : (
                <ul className="order-history">
                    {data.refunds.map((r, i) => (
                        <li key={i}>
                            <div className="order-history-head">
                                <strong>
                                    -{formatMoney(r.amount)} · {r.kind === 'booking' ? 'Booking' : 'Labor'}
                                </strong>
                                <span>
                                    {fmtWhen(r.at)}
                                    {r.by ? ` · ${r.by}` : ''}
                                </span>
                            </div>
                            <div className="order-history-change">{r.method === 'stripe' ? 'Card refund via Stripe' : 'Recorded manually'}</div>
                            {r.reason && <div className="order-history-reason">Reason: {r.reason}</div>}
                        </li>
                    ))}
                </ul>
            )}
            {isOwner && anyPaid && (
                <div className="refund-form">
                    <div className="order-edit-row">
                        <label className="crm-field">
                            <span>Payment</span>
                            <select className="crm-select" name="refundKind" value={kind} onChange={(e) => setKind(e.target.value)}>
                                <option value="booking">Booking — {formatMoney((data.refundable.booking.left || 0) / 100)} refundable</option>
                                <option value="labor">Labor — {formatMoney((data.refundable.labor.left || 0) / 100)} refundable</option>
                            </select>
                        </label>
                        <label className="crm-field">
                            <span>Amount ($)</span>
                            <input
                                className="crm-select"
                                name="refundAmount"
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={amount}
                                placeholder={(left / 100).toFixed(2)}
                                onChange={(e) => setAmount(e.target.value)}
                            />
                        </label>
                    </div>
                    <input
                        className="crm-select labor-reason"
                        name="refundReason"
                        maxLength={300}
                        placeholder="Reason (required, saved in History and on the receipt)"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                    />
                    <div className="record-actions-row">
                        <button
                            className="crm-ghost-btn danger"
                            disabled={busy || !(Number(amount) > 0) || Number(amount) * 100 > left + 0.5 || reason.trim().length < 3}
                            onClick={submit}
                        >
                            {busy ? 'Refunding…' : 'Refund'}
                        </button>
                        <button className="crm-link-btn" disabled={busy || left <= 0} onClick={() => setAmount((left / 100).toFixed(2))}>
                            Full amount
                        </button>
                    </div>
                </div>
            )}
            {msg && <p className="driver-msg">{msg}</p>}
            {err && <p className="form-inline-error">{err}</p>}
        </div>
    );
};

/** Semnăturile (client start / final, șofer) și chitanța oficială PDF (doar owner / developer). */
const SignaturesAndReceipt = ({ order, isOwner }) => {
    const [sigs, setSigs] = useState(null);
    const [msg, setMsg] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        let alive = true;
        api.adminSignatures(order.id)
            .then(({ signatures }) => alive && setSigs(signatures))
            .catch(() => alive && setSigs({ start: null, end: null }));
        return () => {
            alive = false;
        };
    }, [order.id, order.status, order.timeline?.arrivedAt, order.timeline?.completedAt]);

    const resend = async () => {
        setBusy(true);
        setMsg('');
        try {
            await api.adminResendReceipt(order.id);
            setMsg('Receipt emailed to the customer and the PDF to the company email.');
        } catch (e) {
            setMsg(e.message);
        } finally {
            setBusy(false);
        }
    };
    const settled = ['paid', 'paid_cash', 'waived', 'included'].includes(order.laborBilling?.status);
    const [reviewSentAt, setReviewSentAt] = useState(order.reviewRequestedAt);
    useEffect(() => setReviewSentAt(order.reviewRequestedAt), [order.reviewRequestedAt]);
    const askReview = async () => {
        setBusy(true);
        setMsg('');
        try {
            await api.adminSendReviewRequest(order.id);
            setReviewSentAt(new Date().toISOString());
            setMsg('Review request (Trustpilot / Google) emailed to the customer.');
        } catch (e) {
            setMsg(e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="admin-card">
            <h3>Signatures &amp; receipt</h3>
            <div className="sig-grid">
                {[
                    ['start', 'Start of job + terms'],
                    ['end', 'End of job'],
                    ['driver', 'Driver']
                ].map(([kind, label]) => {
                    const s = sigs?.[kind];
                    return (
                        <div key={kind} className="sig-cell">
                            <span className="crm-field-label">{label}</span>
                            {s ? (
                                <>
                                    <img src={signatureUrl(order.id, kind)} alt={`${label} signature`} />
                                    <small>
                                        {s.signerName} · {fmtWhen(s.signedAt)}
                                    </small>
                                </>
                            ) : (
                                <small className="job-muted">{sigs ? 'Not signed yet' : 'Loading…'}</small>
                            )}
                        </div>
                    );
                })}
            </div>
            <div className="record-actions-row">
                {isOwner && (
                    <>
                        <a className="crm-primary-btn" href={receiptPdfUrl(order.id)} target="_blank" rel="noopener noreferrer">
                            View receipt (PDF)
                        </a>
                        <a className="crm-ghost-btn" href={receiptPdfUrl(order.id, true)}>
                            Download
                        </a>
                    </>
                )}
                {settled && (
                    <button className="crm-ghost-btn" disabled={busy} onClick={resend}>
                        {busy ? 'Sending…' : 'Email receipt again'}
                    </button>
                )}
                {order.status === 'completed' && (
                    <button className="crm-ghost-btn" disabled={busy} onClick={askReview}>
                        {reviewSentAt ? '★ Ask for a review again' : '★ Ask for a review'}
                    </button>
                )}
            </div>
            {order.status === 'completed' && (
                <small className="job-muted">
                    {reviewSentAt
                        ? `“Rate us” email sent ${fmtWhen(reviewSentAt)}.`
                        : 'The “Rate us” email (Trustpilot / Google) goes out automatically right after the final receipt.'}
                </small>
            )}
            {!settled && <small className="job-muted">The final receipt is emailed automatically once labor is paid (online, cash or no charge).</small>}
            {msg && <p className="driver-msg">{msg}</p>}
        </div>
    );
};

const FIELD_LABELS = {
    status: 'Status',
    driver: 'Driver',
    labor_minutes: 'Labor time',
    labor: 'Labor billing',
    pickup_address: 'Pickup address',
    dropoff_address: 'Drop-off address',
    pickup_details: 'Pickup details',
    dropoff_details: 'Drop-off details',
    scheduled_for: 'Arrival window',
    schedule_label: 'Arrival window (label)',
    vehicle: 'Vehicle',
    special_request: 'Order type',
    special_items: 'Special items',
    special_quote_cents: 'Fixed price (cents)',
    special_payment: 'Special payment',
    items_description: 'Items',
    total_cents: 'Booking price (cents)',
    distance_miles: 'Distance (mi)'
};
// Câmpuri tehnice care se schimbă odată cu altele (nu le mai arătăm separat)
const HIDDEN_FIELDS = ['pickup_lat', 'pickup_lng', 'dropoff_lat', 'dropoff_lng', 'schedule_type', 'pricing_version', 'duration_mins', 'outbound_mins', 'return_mins', 'base_fare_cents', 'distance_cost_cents', 'time_cost_cents', 'labor_cents_per_min', 'discount_cents'];

/** Jurnalul modificărilor comenzii: ce, vechi → nou, cine, motiv, când. */
const OrderHistory = ({ order }) => {
    const [items, setItems] = useState(null);
    useEffect(() => {
        let alive = true;
        api.adminOrderHistory(order.id)
            .then(({ history }) => alive && setItems(history))
            .catch(() => alive && setItems([]));
        return () => {
            alive = false;
        };
    }, [order.id, order.updatedAt, order.status, order.laborBilling?.status, order.laborActual?.minutes, order.driver?.id]);

    const shown = (items || []).filter((h) => !HIDDEN_FIELDS.includes(h.field));
    return (
        <div className="admin-card">
            <h3>History</h3>
            {items === null ? (
                <p className="job-muted">Loading…</p>
            ) : shown.length === 0 ? (
                <p className="job-muted">No changes yet.</p>
            ) : (
                <ul className="order-history">
                    {shown.map((h, i) => (
                        <li key={i}>
                            <div className="order-history-head">
                                <strong>{FIELD_LABELS[h.field] || h.field}</strong>
                                <span>{fmtWhen(h.at)}{h.actor ? ` · ${h.actor}` : ''}</span>
                            </div>
                            <div className="order-history-change">
                                <span className="old">{h.oldValue ?? '—'}</span> → <span className="new">{h.newValue ?? '—'}</span>
                            </div>
                            {h.reason && <div className="order-history-reason">Reason: {h.reason}</div>}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

/** Linkul de plată Stripe pentru comenzile create la telefon: copiere și retrimitere. */
const PaymentLinkBox = ({ order, onUpdated }) => {
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState('');
    const [err, setErr] = useState('');
    const link = order.paymentLink;
    const resend = async () => {
        setBusy(true);
        setErr('');
        setMsg('');
        try {
            const { order: updated } = await api.adminPaymentLink(order.id);
            onUpdated(updated);
            setMsg('Payment link emailed to the customer.');
        } catch (e) {
            setErr(e.message);
        } finally {
            setBusy(false);
        }
    };
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(link.url);
            setMsg('Link copied — you can text it to the customer.');
        } catch {
            setErr('Copy failed — select the link and copy it manually.');
        }
    };
    return (
        <div className="paylink-box">
            <span className="crm-field-label">Payment link</span>
            {link ? (
                <>
                    <a href={link.url} target="_blank" rel="noopener noreferrer" className="paylink-url">
                        {link.url}
                    </a>
                    <small className="record-line-detail">{link.expiresAt ? `Valid until ${fmtWhen(link.expiresAt)}` : 'Works until the order is paid — no expiry.'}</small>
                </>
            ) : (
                <small className="record-line-detail">No link yet.</small>
            )}
            <div className="record-actions-row">
                {link && (
                    <button className="crm-ghost-btn" onClick={copy}>
                        Copy link
                    </button>
                )}
                <button className="crm-primary-btn" disabled={busy} onClick={resend}>
                    {busy ? 'Sending…' : link ? 'Email the link again' : 'Create & email link'}
                </button>
            </div>
            {msg && <p className="driver-msg">{msg}</p>}
            {err && <p className="form-inline-error">{err}</p>}
        </div>
    );
};

/**
 * „Special Item Moving”: dispecerul sună clientul, pune prețul fix (+ vehiculul) și trimite linkul de plată.
 * Prețul fix include echipa, echipamentul și transportul — fără manoperă pe minut.
 */
const SPECIAL_PAY_OPTIONS = [
    { id: 'link', label: 'Send payment link', hint: 'Emails a secure link. The order is confirmed automatically after payment.' },
    { id: 'cash', label: 'Will pay cash', hint: 'Confirms the order now. The crew collects the fixed price in cash on moving day.' },
    { id: 'after', label: 'Will pay after the job', hint: 'Confirms the order now. Collect after the job (payment link, cash or check).' }
];
const SPECIAL_PAY_TEXT = { link: 'Payment link', cash: 'Cash on moving day', after: 'After the job' };

const SpecialQuoteCard = ({ order, onUpdated }) => {
    const sp = order.special;
    const [amount, setAmount] = useState(sp.quoteAmount != null ? String(sp.quoteAmount) : '');
    const [vehicle, setVehicle] = useState(order.vehicle?.id || 'large_truck');
    const [payment, setPayment] = useState(sp.payment || 'link');
    const [busy, setBusy] = useState(null);
    const [msg, setMsg] = useState('');
    const [err, setErr] = useState('');
    const [editQuote, setEditQuote] = useState(false);
    // Prețul se poate (re)stabili cât timp nu e plătit și jobul n-a pornit
    const canQuote = !sp.paid && ['pending_payment', 'confirmed'].includes(order.status);
    const unpaidConfirmed = sp.quoted && !sp.paid && ['confirmed', 'en_route', 'completed'].includes(order.status);
    const run = async (key, fn, ok) => {
        setErr('');
        setMsg('');
        setBusy(key);
        try {
            const res = await fn();
            onUpdated(res.order);
            setMsg(typeof ok === 'function' ? ok(res) : ok);
        } catch (e2) {
            if (e2.data?.order) onUpdated(e2.data.order);
            setErr(e2.message);
        } finally {
            setBusy(null);
        }
    };
    const submit = (e) => {
        e.preventDefault();
        const value = Number(String(amount).replace(/[$,\s]/g, ''));
        if (!Number.isFinite(value) || value < 1) return setErr('Enter the fixed price in dollars, e.g. 650.');
        setEditQuote(false);
        run('quote', () => api.adminQuote(order.id, { amount: value, vehicle, payment }), (res) =>
            payment === 'link'
                ? res.emailed
                    ? `Fixed price saved — payment link emailed to ${order.customer?.email}.`
                    : 'Fixed price saved and payment link created. Copy it below and text it to the customer.'
                : `Order confirmed — ${SPECIAL_PAY_TEXT[payment].toLowerCase()}. Confirmation emailed to the customer.`
        );
    };
    // Marcat „Special” din greșeală (obiect scris greșit): devine comandă normală cu prețul standard
    const makeStandard = (lastItem) => {
        const name = VEHICLES.find((v) => v.id === vehicle)?.name || vehicle;
        if (
            !window.confirm(
                `${lastItem ? `“${lastItem}” is the only special item, so ${order.id} becomes a standard order with ${name}.` : `Change ${order.id} to a standard order with ${name}?`}\n\nThe standard price is calculated (booking + per-minute labor after the job) and the customer gets an email with the payment link for the deposit.`
            )
        )
            return;
        run('standard', () => api.adminMakeStandard(order.id, { vehicle }), (res) =>
            res.emailed
                ? `Changed to a standard order — payment link emailed to ${order.customer?.email}.`
                : res.paymentLink
                  ? 'Changed to a standard order. Copy the payment link below and text it to the customer.'
                  : 'Changed to a standard order.'
        );
    };
    // Șterge un obiect special detectat greșit; ultimul → comanda devine normală
    const removeItem = (item) => {
        if (sp.items.length <= 1) return makeStandard(item);
        if (!window.confirm(`Remove “${item}” from the special items?`)) return;
        run(`rm-${item}`, () => api.adminRemoveSpecialItem(order.id, item), `Removed “${item}”.`);
    };
    const markPaid = (method) =>
        window.confirm(`Mark ${formatMoney(order.totalAmount)} as paid (${method})?`) &&
        run(method, () => api.adminSpecialPaid(order.id, method), 'Marked as paid.');
    const choice = SPECIAL_PAY_OPTIONS.find((o) => o.id === payment);
    return (
        <div className="admin-card special-card">
            <div className="special-card-head">
                <h3>Special item move</h3>
                <SpecialBadge order={order} />
            </div>
            <Row label="Special items">
                {sp.items.length ? (
                    <span className="special-item-chips">
                        {sp.items.map((it) => (
                            <span key={it} className="special-item-chip">
                                {it}
                                {canQuote && (
                                    <button type="button" aria-label={`Delete ${it}`} title="Delete this special item" disabled={busy !== null} onClick={() => removeItem(it)}>
                                        ×
                                    </button>
                                )}
                            </span>
                        ))}
                    </span>
                ) : (
                    '—'
                )}
            </Row>
            <Row label="Customer phone">
                {order.customer?.phone ? <a href={`tel:${order.customer.phone.replace(/[^\d+]/g, '')}`}>{order.customer.phone}</a> : '—'}
            </Row>
            <Row label="Preferred time">{order.scheduleText}</Row>
            <Row label="Photos">
                {order.photoIds?.length
                    ? `${order.photoIds.length} added (see Item photos)`
                    : sp.noPhotos
                      ? 'None yet — the customer asked to send them by text'
                      : 'None'}
            </Row>
            {sp.quoted && (
                <Row label="Fixed price">
                    {formatMoney(sp.quoteAmount)} · {SPECIAL_PAY_TEXT[sp.payment] || 'Payment link'} · {sp.paid ? 'Paid' : 'Not paid yet'}
                </Row>
            )}

            {unpaidConfirmed && (
                <div className="special-collect">
                    <span className="crm-field-label">Collect the fixed price</span>
                    <div className="record-actions-row">
                        <button className="crm-primary-btn" disabled={busy !== null} onClick={() => markPaid('cash')}>
                            {busy === 'cash' ? 'Saving…' : 'Mark paid — cash'}
                        </button>
                        <button className="crm-ghost-btn" disabled={busy !== null} onClick={() => markPaid('check')}>
                            {busy === 'check' ? 'Saving…' : 'Mark paid — check'}
                        </button>
                    </div>
                    <PaymentLinkBox order={order} onUpdated={onUpdated} />
                </div>
            )}

            {canQuote && order.status === 'confirmed' && !editQuote && (
                <div className="record-actions-row">
                    <button className="crm-link-btn" onClick={() => setEditQuote(true)}>
                        Change price or payment
                    </button>
                </div>
            )}
            {canQuote && (order.status === 'pending_payment' || editQuote) && (
                <form className="special-quote-form" onSubmit={submit}>
                    <p className="record-sub">
                        Call the customer, agree on the fixed price (crew + equipment + transportation, no per-minute labor), the vehicle and
                        the time. Change the date in “Edit order” if needed.
                    </p>
                    <div className="special-quote-row">
                        <label>
                            <span className="crm-field-label">Fixed price ($)</span>
                            <input className="reloq-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 650" />
                        </label>
                        <label>
                            <span className="crm-field-label">Vehicle</span>
                            <select className="reloq-input" value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
                                {VEHICLES.map((v) => (
                                    <option key={v.id} value={v.id}>
                                        {v.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>
                    <div className="special-pay-options" role="radiogroup" aria-label="How will the customer pay?">
                        <span className="crm-field-label">How will the customer pay?</span>
                        <div className="special-pay-grid">
                            {SPECIAL_PAY_OPTIONS.map((o) => (
                                <button
                                    type="button"
                                    key={o.id}
                                    role="radio"
                                    aria-checked={payment === o.id}
                                    className={`special-pay-option ${payment === o.id ? 'active' : ''}`}
                                    onClick={() => setPayment(o.id)}
                                >
                                    {o.label}
                                </button>
                            ))}
                        </div>
                        <small className="record-line-detail">{choice.hint}</small>
                    </div>
                    <button className="crm-primary-btn" disabled={busy !== null}>
                        {busy === 'quote'
                            ? 'Saving…'
                            : payment === 'link'
                              ? sp.quoted && sp.payment === 'link'
                                  ? 'Update price & email new link'
                                  : 'Save price & email payment link'
                              : sp.quoted && sp.payment === payment
                                ? 'Update price'
                                : 'Save price & confirm order'}
                    </button>
                    {sp.quoted && sp.payment === 'link' && order.status === 'pending_payment' && <PaymentLinkBox order={order} onUpdated={onUpdated} />}
                </form>
            )}
            {canQuote && (
                <div className="special-standard">
                    <span className="crm-field-label">Not a special item?</span>
                    <p className="record-sub">
                        If the customer picked the wrong item, make this a standard order with the vehicle above. The customer gets the
                        normal price and a payment link for the deposit.
                    </p>
                    <button type="button" className="crm-ghost-btn" disabled={busy !== null} onClick={() => makeStandard()}>
                        {busy === 'standard' ? 'Changing…' : 'Make it a standard order'}
                    </button>
                </div>
            )}
            {msg && <p className="driver-msg">{msg}</p>}
            {err && <p className="form-inline-error">{err}</p>}
        </div>
    );
};

/** Manopera: timpul măsurat, corectarea minutelor, aprobarea cererii de plată, cash / fără taxă. */
const LaborBilling = ({ order, onUpdated }) => {
    const b = order.laborBilling || { status: 'none' };
    const l = order.laborActual;
    const unpaid = ['none', 'pending_review', 'requested'].includes(b.status);
    const [minutes, setMinutes] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(null);
    const [msg, setMsg] = useState('');
    const [err, setErr] = useState('');

    const call = async (action, extra = {}, done = '') => {
        setErr('');
        setMsg('');
        setBusy(action);
        try {
            const { order: updated } = await api.adminLabor(order.id, action, extra);
            onUpdated(updated);
            setMsg(done);
            setMinutes('');
            setReason('');
        } catch (e) {
            setErr(e.message);
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="labor-billing">
            <Row label="Labor time">
                {l ? (
                    <>
                        {l.elapsedMinutes ?? l.minutes} min elapsed → <strong>{l.minutes} min billed</strong>
                        <small className="record-line-detail">Rounded up to the next 5 minutes</small>
                        {l.adjusted && <small className="record-line-detail">Corrected by dispatch (measured: {l.timedMinutes ?? '—'} min) — see History</small>}
                    </>
                ) : order.timeline?.arrivedAt && !order.timeline?.completedAt ? (
                    order.timeline?.pausedAt ? 'Timer paused…' : 'Timer running…'
                ) : (
                    '—'
                )}
            </Row>
            {!order.special && (order.status === 'completed' || order.laborExtras?.length > 0) && (
                <AdditionalServices
                    extras={order.laborExtras || []}
                    disabled={!unpaid || order.status !== 'completed'}
                    onSave={async (extras) => {
                        const { order: updated } = await api.adminLabor(order.id, 'extras', { extras });
                        onUpdated(updated);
                    }}
                />
            )}
            <div className="record-total">
                <span>{order.laborExtras?.length ? 'Labor + additional services' : 'Labor'}</span>
                <strong>{b.amount != null && !['waived', 'included'].includes(b.status) ? formatMoney(b.amount) : '—'}</strong>
            </div>
            <p className={`labor-state ${b.status}`}>
                {b.status === 'paid_cash' && b.method === 'check' ? 'Paid by check' : LABOR_STATUS[b.status] || b.status}
                {b.paidAt ? ` · ${fmtWhen(b.paidAt)}` : b.requestedAt && b.status === 'requested' ? ` · sent ${fmtWhen(b.requestedAt)}` : ''}
            </p>

            {unpaid && order.status === 'completed' && (
                <>
                    <div className="labor-minutes">
                        <input
                            type="number"
                            name="laborMinutes"
                            min="0"
                            max="1440"
                            inputMode="numeric"
                            className="crm-select"
                            placeholder={l ? `${l.elapsedMinutes ?? l.minutes}` : 'Minutes'}
                            value={minutes}
                            onChange={(e) => setMinutes(e.target.value)}
                        />
                        <button
                            className="crm-ghost-btn"
                            disabled={busy !== null || minutes === '' || !(Number(minutes) >= 0) || reason.trim().length < 3}
                            title={reason.trim().length < 3 ? 'Write the reason for the correction first' : undefined}
                            onClick={() => call('minutes', { minutes: Math.round(Number(minutes)), reason: reason.trim() }, 'Minutes updated.')}
                        >
                            Set minutes
                        </button>
                        {l?.adjusted && (
                            <button
                                className="crm-link-btn"
                                disabled={busy !== null || reason.trim().length < 3}
                                title={reason.trim().length < 3 ? 'Write the reason first' : undefined}
                                onClick={() => call('minutes', { minutes: null, reason: reason.trim() }, 'Back to the measured time.')}
                            >
                                Use measured time
                            </button>
                        )}
                    </div>
                    <input
                        name="laborReason"
                        className="crm-select labor-reason"
                        maxLength={300}
                        placeholder="Reason for the correction (required, saved in History)"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                    />
                    <div className="record-actions-row">
                        {b.amount > 0 && (
                            <button className="crm-primary-btn" disabled={busy !== null} onClick={() => call('request', {}, 'Payment request emailed to the customer.')}>
                                {busy === 'request' ? 'Sending…' : b.status === 'requested' ? 'Resend payment request' : 'Approve & request payment'}
                            </button>
                        )}
                        <button className="crm-ghost-btn" disabled={busy !== null} onClick={() => call('cash', {}, 'Marked as paid in cash.')}>
                            Paid in cash
                        </button>
                        <button className="crm-ghost-btn danger" disabled={busy !== null} onClick={() => call('waive', {}, 'Labor waived.')}>
                            No charge
                        </button>
                    </div>
                </>
            )}
            {['paid_cash', 'waived'].includes(b.status) && (
                <button className="crm-link-btn" disabled={busy !== null} onClick={() => call('reopen', {}, 'Reopened for review.')}>
                    Undo ({b.status === 'paid_cash' ? 'not paid in cash' : 'charge labor'})
                </button>
            )}
            {msg && <p className="driver-msg">{msg}</p>}
            {err && <p className="form-inline-error">{err}</p>}
        </div>
    );
};

const AdminOrderDetail = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const { user } = useAuth();
    const isOwner = user?.staffRole !== 'dispatcher';
    const [order, setOrder] = useState(null);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(null);
    const [drivers, setDrivers] = useState([]);
    // Panoul „Confirm order”: alegi șoferul înainte de confirmare
    const [confirming, setConfirming] = useState(false);
    const [confirmDriver, setConfirmDriver] = useState('');
    // Cardul „Driver”: schimbarea șoferului după confirmare
    const [driverChoice, setDriverChoice] = useState('');
    const [driverMsg, setDriverMsg] = useState('');

    // Editarea comenzii (adrese, dată / oră, vehicul, obiecte)
    const [editing, setEditing] = useState(false);
    const [editMsg, setEditMsg] = useState('');

    // Note interne
    const [notes, setNotes] = useState('');
    const [notesMsg, setNotesMsg] = useState('');

    const applyOrder = (updated, { keepNotes = false } = {}) => {
        setOrder(updated);
        setDriverChoice(updated.driver ? String(updated.driver.id) : '');
        if (!keepNotes) setNotes(updated.dispatchNotes || '');
    };

    const saveNotes = async () => {
        setError('');
        setNotesMsg('');
        setSaving('notes');
        try {
            const { order: updated } = await api.adminSaveNotes(order.id, notes);
            applyOrder(updated);
            setNotesMsg(updated.driver ? 'Saved. The driver sees them in their job page and reminder email.' : 'Saved.');
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(null);
        }
    };

    const copyJobLink = async () => {
        const url = `${window.location.origin}${order.driver.jobPath}`;
        try {
            await navigator.clipboard.writeText(url);
            setDriverMsg('Job link copied — you can text it to the driver.');
        } catch {
            window.prompt('Copy the job link:', url);
        }
    };

    useEffect(() => {
        api.adminOrder(id)
            .then(({ order }) => applyOrder(order))
            .catch((err) => {
                if (err.status === 401 || err.status === 403) return navigate('/admin/login', { replace: true });
                setError(err.message);
            });
        api.adminDrivers()
            .then(({ drivers }) => setDrivers(drivers))
            .catch(() => {});
    }, [id, navigate]);

    const handleStatusChange = async (newStatus, driverId) => {
        setError('');
        setDriverMsg('');
        setSaving(newStatus);
        try {
            const { order: updated } = await api.adminSetStatus(order.id, newStatus, driverId);
            applyOrder(updated, { keepNotes: true });
            setConfirming(false);
            if (updated.driver && DRIVER_NOTIFY_STATUSES.includes(updated.status) && driverId !== undefined) {
                setDriverMsg(
                    updated.driver.notifiedAt
                        ? `Job emailed to ${updated.driver.fullName}.`
                        : `Couldn’t email ${updated.driver.fullName}. Check the email settings, then use “Resend email”.`
                );
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(null);
        }
    };

    const handleStatusClick = (status) => {
        // „Confirmed”: întâi alegi șoferul (care primește emailul cu jobul)
        if (status === 'confirmed' && order.status !== 'confirmed') {
            setConfirmDriver(order.driver ? String(order.driver.id) : '');
            setConfirming(true);
            return;
        }
        handleStatusChange(status);
    };

    const handleAssign = async ({ resend = false } = {}) => {
        setError('');
        setDriverMsg('');
        setSaving('driver');
        try {
            const driverId = driverChoice ? Number(driverChoice) : null;
            const { order: updated } = await api.adminAssignDriver(order.id, driverId, { resend });
            applyOrder(updated, { keepNotes: true });
            if (!updated.driver) setDriverMsg('Driver removed from this order.');
            else if (!DRIVER_NOTIFY_STATUSES.includes(updated.status))
                setDriverMsg(`${updated.driver.fullName} will be emailed when the order is confirmed.`);
            else if (updated.driver.notifiedAt) setDriverMsg(`Job emailed to ${updated.driver.fullName}.`);
            else setDriverMsg(`Couldn’t email ${updated.driver.fullName}. Check the email settings and try again.`);
            api.adminDrivers()
                .then(({ drivers }) => setDrivers(drivers))
                .catch(() => {});
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(null);
        }
    };

    if (error && !order) {
        return (
            <div className="crm-record">
                <RecordNav />
                <p className="form-inline-error">{error}</p>
            </div>
        );
    }

    if (!order) return <div className="crm-record"><PageLoader label="Loading order…" /></div>;

    // Online se plătește doar transportul; încărcarea/descărcarea se încasează la fața locului.
    const payment = order.paidOnline
        ? order.paymentMethod === 'offline'
            ? 'Paid to dispatch (cash / phone) · labor collected after the job'
            : `Paid online${
                  order.paymentMethod === 'paypal' ? ' · PayPal' : order.cardLast4 ? ` · card •••• ${order.cardLast4}` : ''
              } · labor collected after the job`
        : order.status === 'pending_payment'
          ? 'Unpaid'
          : 'Collected on delivery / manually';

    return (
        <div className="crm-record">
            <RecordNav />

            <div className="record-header">
                <div>
                    <h1>{order.id}</h1>
                    <span className="record-sub">Created {new Date(order.createdAt).toLocaleString('en-US', { timeZone: 'America/New_York' })}</span>
                </div>
                <div className="record-header-right">
                    {specialBadgeText(order) ? (
                        <SpecialBadge order={order} />
                    ) : (
                        <span className={`status-badge ${order.status}`}>{STATUS_LABELS[order.status] || order.status}</span>
                    )}
                    {!editing && !['completed', 'cancelled'].includes(order.status) && (
                        <button className="crm-ghost-btn" onClick={() => (setEditing(true), setEditMsg(''))}>
                            ✏️ Edit order
                        </button>
                    )}
                </div>
            </div>

            {editing && (
                <AdminOrderEditor
                    order={order}
                    onCancel={() => setEditing(false)}
                    onSaved={({ order: updated, changes, priceChange }) => {
                        applyOrder(updated, { keepNotes: true });
                        setEditing(false);
                        setEditMsg(
                            changes?.length
                                ? `Saved: ${changes.join(', ')}.${
                                      priceChange && !priceChange.applied
                                          ? ` New price estimate ${formatMoney(priceChange.estimated)} vs paid ${formatMoney(priceChange.current)} — settle the difference manually.`
                                          : ''
                                  }`
                                : 'No changes.'
                        );
                    }}
                />
            )}
            {editMsg && <p className="driver-msg edit-msg">{editMsg}</p>}

            {order.special && <SpecialQuoteCard order={order} onUpdated={(o) => applyOrder(o, { keepNotes: true })} />}

            <div className="record-actions">
                <span className="record-actions-label">Set status</span>
                <div className="record-actions-row">
                    {STATUS_ACTIONS.map((status) => (
                        <button
                            key={status}
                            className={`status-action ${order.status === status ? 'current' : ''} ${status}`}
                            disabled={saving !== null}
                            onClick={() => handleStatusClick(status)}
                        >
                            {saving === status ? 'Saving…' : STATUS_LABELS[status]}
                        </button>
                    ))}
                </div>
                {confirming && (
                    <div className="confirm-driver-panel">
                        <strong>Confirm order &amp; assign a driver</strong>
                        <p>The customer gets the confirmation email. The driver you pick gets an email with the job details and route.</p>
                        {drivers.some((d) => d.active) ? (
                            <DriverSelect
                                drivers={drivers}
                                value={confirmDriver}
                                onChange={setConfirmDriver}
                                current={order.driver}
                                disabled={saving !== null}
                            />
                        ) : (
                            <p className="record-sub">
                                No drivers yet — add them on the <Link to="/admin/dashboard">Drivers</Link> page. You can still confirm now and assign later.
                            </p>
                        )}
                        <div className="record-actions-row">
                            <button
                                className="crm-primary-btn"
                                disabled={saving !== null}
                                onClick={() => handleStatusChange('confirmed', confirmDriver ? Number(confirmDriver) : null)}
                            >
                                {saving === 'confirmed' ? 'Confirming…' : confirmDriver ? 'Confirm & email driver' : 'Confirm without driver'}
                            </button>
                            <button className="crm-ghost-btn" disabled={saving !== null} onClick={() => setConfirming(false)}>
                                Cancel
                            </button>
                        </div>
                    </div>
                )}
                {error && <p className="form-inline-error">{error}</p>}
            </div>

            <div className="record-grid">
                <div className="admin-card driver-card">
                    <h3>Driver</h3>
                    {order.driver ? (
                        <>
                            <Row label="Name">{order.driver.fullName}</Row>
                            <Row label="Email">{order.driver.email}</Row>
                            <Row label="Phone">{order.driver.phone || '—'}</Row>
                            <Row label="Job email">
                                {order.driver.notifiedAt
                                    ? `Sent ${fmtWhen(order.driver.notifiedAt)}`
                                    : DRIVER_NOTIFY_STATUSES.includes(order.status)
                                      ? 'Not sent'
                                      : 'Sent when the order is confirmed'}
                            </Row>
                        </>
                    ) : (
                        <p className="record-sub">No driver assigned yet.</p>
                    )}
                    {order.status !== 'cancelled' && order.status !== 'completed' && (
                        <div className="driver-assign">
                            <DriverSelect
                                drivers={drivers}
                                value={driverChoice}
                                onChange={setDriverChoice}
                                current={order.driver}
                                disabled={saving !== null}
                            />
                            <div className="record-actions-row">
                                <button
                                    className="crm-primary-btn"
                                    disabled={saving !== null || driverChoice === (order.driver ? String(order.driver.id) : '')}
                                    onClick={() => handleAssign()}
                                >
                                    {saving === 'driver' ? 'Saving…' : order.driver ? 'Change driver' : 'Assign driver'}
                                </button>
                                {order.driver && DRIVER_NOTIFY_STATUSES.includes(order.status) && (
                                    <button
                                        className="crm-ghost-btn"
                                        disabled={saving !== null || driverChoice !== String(order.driver.id)}
                                        onClick={() => handleAssign({ resend: true })}
                                    >
                                        Resend email
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                    {order.driver?.jobPath && (
                        <div className="record-actions-row">
                            <a className="crm-ghost-btn" href={order.driver.jobPath} target="_blank" rel="noreferrer">
                                Open driver’s job page ↗
                            </a>
                            <button className="crm-ghost-btn" onClick={copyJobLink}>
                                Copy job link
                            </button>
                        </div>
                    )}
                    {driverMsg && <p className="driver-msg">{driverMsg}</p>}
                </div>

                <div className="admin-card">
                    <h3>Job progress</h3>
                    <Row label="On the way">{order.timeline?.enRouteAt ? fmtWhen(order.timeline.enRouteAt) : '—'}</Row>
                    <Row label="Arrived at pickup">{order.timeline?.arrivedAt ? fmtWhen(order.timeline.arrivedAt) : '—'}</Row>
                    <Row label="Completed">{order.timeline?.completedAt ? fmtWhen(order.timeline.completedAt) : '—'}</Row>
                    {order.timeline?.pausedSecs > 0 && (
                        <Row label="Breaks (not billed)">{Math.round(order.timeline.pausedSecs / 60)} min</Row>
                    )}
                    <LaborBilling order={order} onUpdated={(o) => applyOrder(o, { keepNotes: true })} />
                </div>

                <RefundsCard order={order} isOwner={isOwner} />

                <SignaturesAndReceipt order={order} isOwner={isOwner} />

                <div className="admin-card">
                    <h3>Tasks for this order</h3>
                    <TaskList filter={{ order: order.id }} onOpenOrder={() => {}} emptyText="No reminders for this order." />
                </div>

                <OrderHistory order={order} />

                <div className="admin-card">
                    <h3>Dispatch notes</h3>
                    <textarea
                        className="crm-textarea"
                        name="dispatchNotes"
                        rows={5}
                        maxLength={2000}
                        placeholder="Gate code, narrow stairs, call before arriving… Visible to dispatch and the assigned driver, never to the customer."
                        value={notes}
                        onChange={(e) => {
                            setNotes(e.target.value);
                            setNotesMsg('');
                        }}
                    />
                    <div className="record-actions-row">
                        <button
                            className="crm-primary-btn"
                            disabled={saving !== null || notes.trim() === (order.dispatchNotes || '').trim()}
                            onClick={saveNotes}
                        >
                            {saving === 'notes' ? 'Saving…' : 'Save notes'}
                        </button>
                    </div>
                    {notesMsg && <p className="driver-msg">{notesMsg}</p>}
                </div>

                <div className="admin-card">
                    <h3>Customer</h3>
                    <Row label="Name">{order.customer?.fullName || '—'}</Row>
                    <Row label="Email">{order.customer?.email || '—'}</Row>
                    <Row label="Phone">{order.customer?.phone || '—'}</Row>
                </div>

                <div className="admin-card">
                    <h3>Schedule</h3>
                    <Row label="Window">{order.scheduleText}</Row>
                    <Row label="Distance">{order.routeInfo?.distanceMiles} mi · ~{order.routeInfo?.durationMins} min</Row>
                    <Row label="Updated">{new Date(order.updatedAt).toLocaleString('en-US', { timeZone: 'America/New_York' })}</Row>
                </div>

                <div className="admin-card">
                    <h3>Route</h3>
                    <div className="record-route">
                        {[
                            ['pickup', order.pickup],
                            ['dropoff', order.dropoff]
                        ].map(([kind, stop]) => (
                            <div key={kind} className={`route-point ${kind}`}>
                                <span />
                                {stop?.address}
                                {describeDetails(stop?.details) && <strong className="route-details">{describeDetails(stop.details)}</strong>}
                                {stop?.details?.notes && <small className="route-notes">Access: {stop.details.notes}</small>}
                            </div>
                        ))}
                    </div>
                </div>

                <div className="admin-card">
                    <h3>Vehicle &amp; items</h3>
                    <Row label="Vehicle">{order.vehicle?.name} ({order.vehicle?.crewLabel})</Row>
                    <Row label="Items">{order.itemsDescription || '—'}</Row>
                    <Row label="Photos">{order.photosCount}</Row>
                    <Row label="Payment">{payment}</Row>
                    {order.createdBy && <Row label="Created by">{order.createdBy} (dispatch)</Row>}
                    {order.status === 'pending_payment' && (order.createdBy || order.paymentLink) && (
                        <PaymentLinkBox order={order} onUpdated={(o) => applyOrder(o, { keepNotes: true })} />
                    )}
                </div>

                <div className="admin-card photos-card">
                    <h3>Item photos {order.photoIds?.length ? `(${order.photoIds.length})` : ''}</h3>
                    <PhotoGallery
                        urls={(order.photoIds || []).map((pid) => orderPhotoUrl(order.id, pid))}
                        emptyText="The customer didn’t add photos."
                    />
                </div>

                <div className="admin-card record-total-card">
                    <h3>Charge</h3>
                    {(order.price?.lines || []).map((line) => (
                        <Row key={line.key} label={line.label}>
                            {formatMoney(line.amount)}
                            {line.detail && <small className="record-line-detail">{line.detail}</small>}
                        </Row>
                    ))}
                    <div className="record-total">
                        <span>Paid at booking</span>
                        <strong>{formatMoney(order.totalAmount)}</strong>
                    </div>
                    {order.price?.labor && (
                        <Row label="Labor (after job)">
                            {order.price.labor.label}
                            <small className="record-line-detail">Actual time from crew arrival at pickup to completion — collect on site.</small>
                        </Row>
                    )}
                </div>
            </div>
        </div>
    );
};

export default AdminOrderDetail;
