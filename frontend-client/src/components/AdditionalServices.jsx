import { useState } from 'react';
import './AdditionalServices.css';

/** Serviciile suplimentare pe care șoferul / dispecerul le poate adăuga după job (costul se scrie de mână). */
export const ADDITIONAL_SERVICES = [
    {
        group: 'Handling & Heavy Items',
        items: [
            'Heavy Item Fee',
            'Oversized Item Fee',
            'Piano Handling',
            'Safe Handling',
            'Fragile Item Handling',
            'Special Item Handling',
            'Appliance Handling',
            'Bulky Furniture Handling',
            'Hoisting Service (Window / Balcony)'
        ]
    },
    { group: 'Labor & Moving Crew', items: ['Additional Crew Member', 'Specialized Labor'] },
    {
        group: 'Stairs, Floors & Access',
        items: [
            'Stair Carry Fee',
            'Elevator Unavailable Fee',
            'Long Carry Fee',
            'Difficult Access Fee',
            'Narrow Staircase Fee',
            'No Parking / Long Distance Carry Fee'
        ]
    },
    { group: 'Furniture Services', items: ['Furniture Protection', 'Furniture Wrapping', 'Furniture Rearrangement'] },
    {
        group: 'Packing & Unpacking',
        items: [
            'Packing Service',
            'Unpacking Service',
            'Fragile Packing',
            'Box Packing',
            'Packing Materials',
            'Bubble Wrap',
            'Stretch Film',
            'Protective Blankets',
            'Wardrobe Box',
            'Moving Pad / Furniture Blanket',
            'Picture Packing',
            'Mirror Packing',
            'TV Packing',
            'Glass Table Top Packing'
        ]
    },
    {
        group: 'Transportation & Logistics',
        items: ['Extra Stop', 'Additional Distance Fee', 'Vehicle Upgrade', 'Additional Vehicle', 'Storage Service', 'Return Trip']
    },
    { group: 'Waiting & Time', items: ['Waiting Time Fee', 'After-hours Service', 'Weekend Service', 'Emergency / Same-day Service'] },
    { group: 'Cleaning & Disposal', items: ['Packaging Waste Removal'] },
    { group: 'Equipment', items: ['Moving Equipment Rental', 'Protective Floor Covering', 'Hoisting Equipment'] },
    { group: 'Other', items: ['Custom Additional Service', 'Special Customer Request', 'Other Additional Charge'] }
];

const money = (n) => `$${Number(n || 0).toFixed(2)}`;

/**
 * Lista de servicii suplimentare + formularul „Add service”.
 * extras: [{ name, note, amount }] · onSave(list) salvează lista întreagă (async, aruncă eroare la refuz).
 */
const AdditionalServices = ({ extras = [], onSave, disabled = false }) => {
    const [adding, setAdding] = useState(false);
    const [name, setName] = useState('');
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const total = extras.reduce((s, x) => s + Number(x.amount || 0), 0);
    const amountOk = Number(amount) > 0 && Number(amount) <= 10000;
    // la „Custom / Other / Special request” descrierea e obligatorie, ca clientul să știe ce plătește
    const needsNote = /custom|other|special customer/i.test(name);
    const canAdd = Boolean(name) && amountOk && (!needsNote || note.trim().length >= 2);

    const save = async (list) => {
        setBusy(true);
        setErr('');
        try {
            await onSave(list.map((x) => ({ name: x.name, note: x.note || '', amount: Number(x.amount) })));
            return true;
        } catch (e) {
            setErr(e.message || 'Could not save.');
            return false;
        } finally {
            setBusy(false);
        }
    };

    const add = async () => {
        if (!canAdd) return;
        const ok = await save([...extras, { name, note: note.trim(), amount: Math.round(Number(amount) * 100) / 100 }]);
        if (ok) {
            setAdding(false);
            setName('');
            setAmount('');
            setNote('');
        }
    };

    return (
        <div className="addl">
            <div className="addl-head">
                <span className="addl-title">Additional services</span>
                {extras.length > 0 && <strong className="addl-sum">+{money(total)}</strong>}
            </div>
            {extras.length > 0 && (
                <ul className="addl-list">
                    {extras.map((x, i) => (
                        <li key={`${x.name}-${i}`}>
                            <span className="addl-name">
                                {x.name}
                                {x.note && <small>{x.note}</small>}
                            </span>
                            <span className="addl-amt">{money(x.amount)}</span>
                            {!disabled && (
                                <button
                                    type="button"
                                    className="addl-remove"
                                    aria-label={`Remove ${x.name}`}
                                    disabled={busy}
                                    onClick={() => save(extras.filter((_, j) => j !== i))}
                                >
                                    ×
                                </button>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {!disabled &&
                (adding ? (
                    <div className="addl-form">
                        <select className="addl-input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Service">
                            <option value="">Choose a service…</option>
                            {ADDITIONAL_SERVICES.map((g) => (
                                <optgroup key={g.group} label={g.group}>
                                    {g.items.map((it) => (
                                        <option key={it} value={it}>
                                            {it}
                                        </option>
                                    ))}
                                </optgroup>
                            ))}
                        </select>
                        <div className="addl-money">
                            <span>$</span>
                            <input
                                className="addl-input"
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.01"
                                placeholder="Cost"
                                aria-label="Cost in dollars"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                            />
                        </div>
                        <input
                            className="addl-input"
                            maxLength={160}
                            placeholder={needsNote ? 'Describe the service (required)' : 'Details (optional), e.g. 3rd floor, 2 flights'}
                            aria-label="Details"
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                        />
                        <div className="addl-actions">
                            <button type="button" className="addl-btn primary" disabled={busy || !canAdd} onClick={add}>
                                {busy ? 'Saving…' : 'Add'}
                            </button>
                            <button type="button" className="addl-btn" disabled={busy} onClick={() => setAdding(false)}>
                                Cancel
                            </button>
                        </div>
                    </div>
                ) : (
                    <button type="button" className="addl-btn add" disabled={busy} onClick={() => setAdding(true)}>
                        + Add service
                    </button>
                ))}
            {err && <p className="addl-error">{err}</p>}
        </div>
    );
};

export default AdditionalServices;
