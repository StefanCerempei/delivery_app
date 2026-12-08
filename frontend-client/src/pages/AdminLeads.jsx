import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { formatMoney } from '../utils/formatters';
import { PageLoader } from '../components/Spinner';

const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 48) return `${h} h ago`;
    return `${Math.round(h / 24)} days ago`;
};
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

/** Rezervări neterminate: clienți care au văzut prețul și au ajuns la plată, dar n-au plătit. */
const AdminLeads = ({ isOwner, onOpenCustomer }) => {
    const [leads, setLeads] = useState(null);
    const [settings, setSettings] = useState({ auto: false, discountCode: '' });
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(null);
    const [msg, setMsg] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        api.adminLeads()
            .then((d) => {
                setLeads(d.leads);
                setSettings(d.settings);
                setCode(d.settings.discountCode);
            })
            .catch((e) => setError(e.message));
    }, []);

    const act = async (key, fn, done) => {
        setBusy(key);
        setMsg('');
        setError('');
        try {
            const r = await fn();
            if (r.leads) setLeads(r.leads);
            if (r.settings) {
                setSettings(r.settings);
                setCode(r.settings.discountCode);
            }
            setMsg(done);
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(null);
        }
    };

    if (!leads) return error ? <p className="form-inline-error">{error}</p> : <PageLoader label="Loading leads…" compact />;

    const potential = leads.reduce((n, l) => n + (l.price || 0), 0);

    return (
        <>
            <div className="admin-card leads-intro">
                <div>
                    <h3>Unfinished bookings</h3>
                    <p className="discount-admin-hint">
                        Customers who saw their price and reached checkout but didn’t pay. Call them, or send a one-time recovery email that brings them
                        back to finish the booking.
                    </p>
                    <div className="leads-stats">
                        <span>
                            <strong>{leads.length}</strong> open
                        </span>
                        <span>
                            <strong>{formatMoney(potential)}</strong> potential bookings
                        </span>
                    </div>
                </div>
                {isOwner && (
                    <div className="leads-settings">
                        <label className="schedule-check">
                            <input
                                type="checkbox"
                                name="recoveryAuto"
                                checked={settings.auto}
                                disabled={busy !== null}
                                onChange={(e) =>
                                    act('settings', () => api.adminLeadSettings({ auto: e.target.checked }), e.target.checked ? 'Automatic recovery emails are on.' : 'Automatic recovery emails are off.')
                                }
                            />
                            Send the recovery email automatically (2 hours after, once)
                        </label>
                        <div className="leads-code">
                            <input
                                className="crm-select"
                                name="recoveryCode"
                                placeholder="Discount code in the email (optional)"
                                value={code}
                                onChange={(e) => setCode(e.target.value.toUpperCase())}
                            />
                            <button
                                className="crm-ghost-btn"
                                disabled={busy !== null || code === settings.discountCode}
                                onClick={() => act('settings', () => api.adminLeadSettings({ discountCode: code }), code ? `Code ${code} will be included.` : 'No code in the email.')}
                            >
                                Save
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {msg && <p className="driver-msg">{msg}</p>}
            {error && <p className="form-inline-error">{error}</p>}

            {leads.length === 0 ? (
                <div className="admin-card">
                    <p className="job-muted">No unfinished bookings right now. 🎉</p>
                </div>
            ) : (
                <div className="leads-list">
                    {leads.map((l) => {
                        const phoneHref = l.customer?.phone ? `tel:${l.customer.phone.replace(/[^\d+]/g, '')}` : null;
                        return (
                            <div key={l.id} className="admin-card lead-card">
                                <div className="lead-main">
                                    {onOpenCustomer ? (
                                        <button type="button" className="lead-name" onClick={() => onOpenCustomer(l.customerId)}>
                                            {l.customer?.fullName || l.customer?.email}
                                        </button>
                                    ) : (
                                        <span className="lead-name">{l.customer?.fullName || l.customer?.email}</span>
                                    )}
                                    <span className="lead-contact">
                                        {l.customer?.email}
                                        {l.customer?.phone ? ` · ${l.customer.phone}` : ''}
                                    </span>
                                    <span className="lead-route">
                                        {l.pickup} → {l.dropoff}
                                    </span>
                                    <small className="job-muted">
                                        {l.vehicle?.name} · {l.scheduleText} · started {ago(l.createdAt)}
                                    </small>
                                </div>
                                <div className="lead-side">
                                    <strong className="lead-price">{formatMoney(l.price)}</strong>
                                    {l.recoverySentAt ? (
                                        <span className="lead-sent">✓ Email sent {fmtWhen(l.recoverySentAt)}</span>
                                    ) : null}
                                    <div className="lead-actions">
                                        {phoneHref && (
                                            <a className="crm-ghost-btn" href={phoneHref}>
                                                📞 Call
                                            </a>
                                        )}
                                        <button
                                            className="crm-primary-btn"
                                            disabled={busy !== null || Boolean(l.recoverySentAt)}
                                            onClick={() => act(l.id, () => api.adminLeadRecovery(l.id), `Recovery email sent to ${l.customer?.email}.`)}
                                        >
                                            {busy === l.id ? 'Sending…' : l.recoverySentAt ? 'Email sent' : 'Send recovery email'}
                                        </button>
                                        <button
                                            className="crm-link-btn"
                                            disabled={busy !== null}
                                            onClick={() => act(`d${l.id}`, () => api.adminLeadDismiss(l.id), 'Lead closed.')}
                                        >
                                            Close
                                        </button>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </>
    );
};

export default AdminLeads;
