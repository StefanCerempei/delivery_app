import React, { useEffect, useMemo, useState } from 'react';
import { useBooking } from '../../context/BookingContext';
import PhotoUploader from '../../components/PhotoUploader';
import Button from '../../components/Button';
import MissingList from '../../components/MissingList';
import { ALL_ITEMS, BY_ID, itemsToText } from '../../data/itemCatalog';
import { detectItems } from '../../data/itemDetector';

/** Combină obiectele alese cu notele scrise, pentru câmpul itemsDescription al comenzii. */
function buildDescription(items, notes) {
    const list = itemsToText(items);
    const extra = notes.trim();
    if (list && extra) return `${list}. Notes: ${extra}`;
    return list || extra;
}

/** Amestec stabil (Fisher–Yates) — obiectele apar în ordine aleatorie, dar fixă per vizită. */
function shuffled(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

const Step4Items = () => {
    const { bookingData, updateBookingData, nextStep } = useBooking();
    const [items, setItems] = useState(bookingData.items || []);
    const [notes, setNotes] = useState(bookingData.itemsNotes || '');
    // Pozele stau în rezervare (și în IndexedDB), ca să nu se piardă la reîncărcare sau la intrarea în cont
    const photos = bookingData.photos || [];
    const setPhotos = (list) => updateBookingData({ photos: list });
    const shuffledDeck = useMemo(() => shuffled(ALL_ITEMS), []);
    // Obiectele adăugate din notițe (inclusiv cele care nu sunt în grilă: pian, seif…) apar primele în listă
    const [pinnedIds, setPinnedIds] = useState(() => (bookingData.items || []).filter((it) => !ALL_ITEMS.some((a) => a.id === it.id)).map((it) => it.id));
    // Obiectele proprii (scrise de client, necunoscute) — id „custom:…”
    const [customDefs, setCustomDefs] = useState(() =>
        Object.fromEntries((bookingData.items || []).filter((it) => String(it.id).startsWith('custom:')).map((it) => [it.id, { id: it.id, label: it.label, emoji: '📦', size: it.size }]))
    );
    const lookup = (id) => BY_ID[id] || customDefs[id];
    const deck = useMemo(() => {
        const pinned = pinnedIds.map((id) => lookup(id)).filter(Boolean);
        return [...pinned, ...shuffledDeck.filter((it) => !pinnedIds.includes(it.id))];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pinnedIds, shuffledDeck, customDefs]);

    // Detectorul: ce a scris clientul în notițe și nu e încă bifat (sau e bifat cu o cantitate mai mică)
    const [debouncedNotes, setDebouncedNotes] = useState(notes);
    useEffect(() => {
        const t = setTimeout(() => setDebouncedNotes(notes), 350);
        return () => clearTimeout(t);
    }, [notes]);
    const suggestions = useMemo(
        () => detectItems(debouncedNotes).filter((d) => (BY_ID[d.id] || d.custom) && (items.find((it) => it.id === d.id)?.qty || 0) < d.qty),
        [debouncedNotes, items]
    );
    const addSuggestions = () => {
        setPinnedIds((prev) => [...suggestions.map((d) => d.id).filter((id) => !prev.includes(id)), ...prev]);
        setCustomDefs((prev) => ({ ...prev, ...Object.fromEntries(suggestions.filter((d) => d.custom).map((d) => [d.id, d.custom])) }));
        setItems((prev) => {
            let next = [...prev];
            for (const d of suggestions) {
                const item = BY_ID[d.id] || d.custom;
                const existing = next.find((it) => it.id === d.id);
                if (existing) next = next.map((it) => (it.id === d.id ? { ...it, qty: Math.max(it.qty, d.qty) } : it));
                else next.push({ id: item.id, label: item.label, size: item.size, qty: d.qty });
            }
            return next;
        });
    };
    const specialFound = items.some((it) => BY_ID[it.id]?.special);

    const qtyOf = (id) => items.find((it) => it.id === id)?.qty || 0;
    const totalCount = items.reduce((n, it) => n + it.qty, 0);

    const changeQty = (item, delta) => {
        setItems((prev) => {
            const existing = prev.find((it) => it.id === item.id);
            const nextQty = Math.max(0, (existing?.qty || 0) + delta);
            if (nextQty === 0) return prev.filter((it) => it.id !== item.id);
            if (existing) return prev.map((it) => (it.id === item.id ? { ...it, qty: nextQty } : it));
            return [...prev, { id: item.id, label: item.label, size: item.size, qty: nextQty }];
        });
    };

    // Ce a scris clientul în notițe intră automat în listă la continuare (chiar dacă n-a apăsat „Add”)
    const withSuggestions = () => {
        let next = [...items];
        for (const d of suggestions) {
            const item = BY_ID[d.id] || d.custom;
            const existing = next.find((it) => it.id === d.id);
            if (existing) next = next.map((it) => (it.id === d.id ? { ...it, qty: Math.max(it.qty, d.qty) } : it));
            else next.push({ id: item.id, label: item.label, size: item.size, qty: d.qty });
        }
        return next;
    };

    const [tried, setTried] = useState(false);
    const handleContinue = () => {
        const finalItems = withSuggestions();
        if (finalItems.length === 0) return setTried(true);
        updateBookingData({
            items: finalItems,
            itemsNotes: notes.trim(),
            itemsDescription: buildDescription(finalItems, notes),
            vehicle: null,
            priceEstimate: null
        });
        nextStep();
    };

    return (
        <div className="step-container">
            <div className="step-heading">
                <h1>What are we moving?</h1>
                <p className="subtitle">Tap your items — we'll recommend the right vehicle.<span className="swipe-hint"> Swipe sideways for more.</span></p>
            </div>

            <div className="item-grid">
                {deck.map((item) => {
                    const qty = qtyOf(item.id);
                    return (
                        <div
                            key={item.id}
                            className={`item-chip ${qty > 0 ? 'active' : ''}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => changeQty(item, 1)}
                            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && changeQty(item, 1)}
                        >
                            <span className="chip-emoji" aria-hidden="true">{item.emoji}</span>
                            <span className="chip-label">{item.label}</span>
                            {qty > 0 && (
                                <span className="chip-controls">
                                    <button
                                        type="button"
                                        className="chip-minus"
                                        onClick={(e) => { e.stopPropagation(); changeQty(item, -1); }}
                                        aria-label={`Remove one ${item.label}`}
                                    >
                                        −
                                    </button>
                                    <span className="chip-qty">{qty}</span>
                                    <button
                                        type="button"
                                        className="chip-minus chip-plus"
                                        onClick={(e) => { e.stopPropagation(); changeQty(item, 1); }}
                                        aria-label={`Add one more ${item.label}`}
                                    >
                                        +
                                    </button>
                                </span>
                            )}
                        </div>
                    );
                })}
            </div>

            <div className="items-textarea-group">
                <label htmlFor="items-notes" className="picker-section-label notes-label">Additional Items / Notes / Any information we should know</label>
                <textarea
                    id="items-notes"
                    className="items-textarea"
                    rows={3}
                    placeholder="e.g., anything heavy or fragile, items that need disassembly, narrow driveway."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                />
                {suggestions.length > 0 && (
                    <div className="item-detect" role="status">
                        <div className="item-detect-text">
                            <strong>We found in your notes:</strong>
                            <span>
                                {suggestions.map((d) => `${d.qty}× ${(BY_ID[d.id] || d.custom).label}`).join(', ')}
                            </span>
                        </div>
                        <button type="button" className="item-detect-add" onClick={addSuggestions}>
                            + Add to my items
                        </button>
                    </div>
                )}
                {specialFound && (
                    <p className="item-detect-special">
                        Heavy or special items (like a piano or a safe) may need extra movers or equipment — our team will confirm with you
                        before the move.
                    </p>
                )}
            </div>

            <PhotoUploader photos={photos} onChange={setPhotos} />

            {tried && totalCount === 0 && suggestions.length === 0 && (
                <MissingList items={['At least one item — tap an item above or write it in the notes']} />
            )}
            <div className="step-footer">
                <Button onClick={handleContinue}>
                    {totalCount === 0 && suggestions.length === 0 ? 'Add at least one item' : 'See recommended vehicle →'}
                </Button>
            </div>
            <div className="step-notes">
                <p className="trust-note">
                    {totalCount > 0
                        ? `${totalCount} item${totalCount > 1 ? 's' : ''} selected`
                        : 'Every RELOQ truck comes with shrink wrap, straps & moving blankets'}
                </p>
            </div>
        </div>
    );
};

export default Step4Items;
