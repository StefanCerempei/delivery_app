import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { formatMoney } from '../utils/formatters';
import { PageLoader } from '../components/Spinner';

const fmtDay = (d) =>
    d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';

/** Textul perioadei: „Until turned off”, „Dec 5 – Dec 31, 2026”, „From Dec 5, 2026”, „Until Dec 31, 2026”. */
const periodText = (d) => {
    if (!d.startsOn && !d.endsOn) return 'Until turned off';
    if (d.startsOn && d.endsOn) return `${fmtDay(d.startsOn)} – ${fmtDay(d.endsOn)}`;
    return d.startsOn ? `From ${fmtDay(d.startsOn)}` : `Until ${fmtDay(d.endsOn)}`;
};

const STATE_LABEL = { active: 'Active', scheduled: 'Scheduled', expired: 'Expired', off: 'Off' };

/** Codurile de discount: dispecerul le creează și le pornește / oprește. Fiecare client poate folosi un cod o dată. */
const AdminDiscounts = () => {
    const [discounts, setDiscounts] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const EMPTY = { code: '', percent: 10, note: '', limited: false, startsOn: '', endsOn: '' };
    const [form, setForm] = useState(EMPTY);
    const [editing, setEditing] = useState(null); // { id, limited, startsOn, endsOn }
    const [saving, setSaving] = useState(false);
    const [busyId, setBusyId] = useState(null);

    useEffect(() => {
        api.adminDiscounts()
            .then(({ discounts }) => setDiscounts(discounts))
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    const create = async (e) => {
        e.preventDefault();
        setError('');
        setSaving(true);
        try {
            const { discounts } = await api.adminCreateDiscount({
                code: form.code.trim(),
                percent: Number(form.percent),
                note: form.note.trim(),
                startsOn: form.limited ? form.startsOn || null : null,
                endsOn: form.limited ? form.endsOn || null : null
            });
            setDiscounts(discounts);
            setForm(EMPTY);
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    };

    const toggle = async (d) => {
        setError('');
        setBusyId(d.id);
        try {
            const { discounts } = await api.adminToggleDiscount(d.id, !d.active);
            setDiscounts(discounts);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusyId(null);
        }
    };

    const savePeriod = async () => {
        setError('');
        setBusyId(editing.id);
        try {
            const { discounts } = await api.adminDiscountPeriod(
                editing.id,
                editing.limited ? editing.startsOn || null : null,
                editing.limited ? editing.endsOn || null : null
            );
            setDiscounts(discounts);
            setEditing(null);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusyId(null);
        }
    };

    const periodFields = (v, set) => (
        <div className="discount-period">
            <div className="discount-period-modes">
                <label>
                    <input type="radio" checked={!v.limited} onChange={() => set({ ...v, limited: false })} /> Until I turn it off
                </label>
                <label>
                    <input type="radio" checked={v.limited} onChange={() => set({ ...v, limited: true })} /> For a period of time
                </label>
            </div>
            {v.limited && (
                <div className="discount-period-dates">
                    <label className="crm-field">
                        <span>From (optional)</span>
                        <input type="date" value={v.startsOn} onChange={(e) => set({ ...v, startsOn: e.target.value })} />
                    </label>
                    <label className="crm-field">
                        <span>Until (last day)</span>
                        <input type="date" value={v.endsOn} min={v.startsOn || undefined} onChange={(e) => set({ ...v, endsOn: e.target.value })} />
                    </label>
                </div>
            )}
        </div>
    );
    const periodIncomplete = (v) => v.limited && !v.startsOn && !v.endsOn;

    return (
        <>
            <form className="admin-card driver-form" onSubmit={create}>
                <h3>New discount code</h3>
                <p className="discount-admin-hint">
                    Takes the percent off the price paid at booking (labor is not discounted). Each customer can use a code once. A code can
                    stay on until you turn it off, or run only for a period of time (it stops by itself after the last day).
                </p>
                <div className="driver-form-grid">
                    <label className="crm-field">
                        <span>Code</span>
                        <input
                            name="code"
                            value={form.code}
                            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                            placeholder="e.g. WELCOME10"
                            maxLength={40}
                            required
                        />
                    </label>
                    <label className="crm-field">
                        <span>Percent off</span>
                        <input
                            name="percent"
                            type="number"
                            min={1}
                            max={100}
                            value={form.percent}
                            onChange={(e) => setForm({ ...form, percent: e.target.value })}
                            required
                        />
                    </label>
                    <label className="crm-field">
                        <span>Note (optional)</span>
                        <input
                            name="note"
                            value={form.note}
                            onChange={(e) => setForm({ ...form, note: e.target.value })}
                            placeholder="e.g. Instagram promo"
                            maxLength={200}
                        />
                    </label>
                </div>
                <span className="crm-field-label">Valid</span>
                {periodFields(form, setForm)}
                {error && <p className="form-inline-error">{error}</p>}
                <div className="driver-form-actions">
                    <button type="submit" className="crm-primary-btn" disabled={saving || form.code.length < 3 || periodIncomplete(form)}>
                        {saving ? 'Creating…' : 'Create code'}
                    </button>
                </div>
            </form>

            {loading ? (
                <PageLoader label="Loading discount codes…" compact />
            ) : (
                <div className="admin-table-container">
                    <table className="admin-table">
                        <thead>
                            <tr>
                                <th>Code</th>
                                <th>Off</th>
                                <th>Used</th>
                                <th>Total discounted</th>
                                <th>Note</th>
                                <th>Valid</th>
                                <th>Status</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {discounts.length === 0 && (
                                <tr>
                                    <td colSpan={8} className="empty-cell">No discount codes yet.</td>
                                </tr>
                            )}
                            {discounts.map((d) => (
                                <tr key={d.id}>
                                    <td>
                                        <strong className="discount-code-cell">{d.code}</strong>
                                    </td>
                                    <td>{d.percent}%</td>
                                    <td>{d.uses}</td>
                                    <td>{formatMoney(d.discountTotal)}</td>
                                    <td>{d.note || '—'}</td>
                                    <td>
                                        {editing?.id === d.id ? (
                                            <div className="discount-period-edit">
                                                {periodFields(editing, setEditing)}
                                                <div className="discount-period-actions">
                                                    <button
                                                        type="button"
                                                        className="crm-primary-btn"
                                                        disabled={busyId === d.id || periodIncomplete(editing)}
                                                        onClick={savePeriod}
                                                    >
                                                        Save
                                                    </button>
                                                    <button type="button" className="crm-ghost-btn" onClick={() => setEditing(null)}>
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                className="crm-link-btn discount-period-btn"
                                                title="Change the period"
                                                onClick={() =>
                                                    setEditing({
                                                        id: d.id,
                                                        limited: Boolean(d.startsOn || d.endsOn),
                                                        startsOn: d.startsOn || '',
                                                        endsOn: d.endsOn || ''
                                                    })
                                                }
                                            >
                                                {periodText(d)} ✎
                                            </button>
                                        )}
                                    </td>
                                    <td>
                                        <span className={`discount-status ${d.state === 'active' ? 'on' : d.state}`}>{STATE_LABEL[d.state] || 'Off'}</span>
                                    </td>
                                    <td>
                                        <button type="button" className="crm-ghost-btn" onClick={() => toggle(d)} disabled={busyId === d.id}>
                                            {d.active ? 'Turn off' : 'Turn on'}
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </>
    );
};

export default AdminDiscounts;
