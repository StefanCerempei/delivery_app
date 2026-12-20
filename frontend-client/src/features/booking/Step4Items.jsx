import React, { useEffect, useMemo, useState } from 'react';
import { useBooking } from '../../context/BookingContext';
import PhotoUploader from '../../components/PhotoUploader';
import Button from '../../components/Button';
import MissingList from '../../components/MissingList';
import { ALL_ITEMS, BY_ID, itemsToText } from '../../data/itemCatalog';
import { detectItems } from '../../data/itemDetector';
import { api } from '../../api/client';


/**
 * Combină obiectele alese, obiectele scrise la „Additional items” și notițele pentru echipă,
 * pentru câmpul itemsDescription al comenzii.
 */
function buildDescription(items, extra, teamNotes = '') {
    const parts = [itemsToText(items), extra.trim() ? `Additional items: ${extra.trim()}` : ''].filter(Boolean);
    const note = teamNotes.trim();
    if (note) parts.push(`Notes: ${note}`);
    return parts.join('. ');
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
    // „Additional items” (de aici vin sugestiile de obiecte) și „Notes / information for the team”
    const [notes, setNotes] = useState(bookingData.itemsNotes || '');
    const [teamNotes, setTeamNotes] = useState(bookingData.teamNotes || '');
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
    // Obiectele scoase de client din listă: notițele care încă le pomenesc nu le mai readaugă
    // și nu mai fac comanda „specială” (ex. a scris „Piano”, l-a adăugat, apoi l-a scos)
    const [dismissed, setDismissed] = useState(() => bookingData.specialIgnore || []);
    const deck = useMemo(() => {
        const pinned = pinnedIds.map((id) => lookup(id)).filter(Boolean);
        return [...pinned, ...shuffledDeck.filter((it) => !pinnedIds.includes(it.id))];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pinnedIds, shuffledDeck, customDefs]);

    // Obiectele speciale găsite de server (pian, seif…): sugestia „We found” le folosește numele exact
    const [specialItems, setSpecialItems] = useState(bookingData.special?.items || []);
    // Detectorul: ce a scris clientul în notițe și nu e încă bifat (sau e bifat cu o cantitate mai mică)
    const [debouncedNotes, setDebouncedNotes] = useState(notes);
    useEffect(() => {
        const t = setTimeout(() => setDebouncedNotes(notes), 350);
        return () => clearTimeout(t);
    }, [notes]);
    const [debouncedTeam, setDebouncedTeam] = useState(teamNotes);
    useEffect(() => {
        const t = setTimeout(() => setDebouncedTeam(teamNotes), 350);
        return () => clearTimeout(t);
    }, [teamNotes]);
    // Scoaterea unui obiect contează doar cât timp notițele încă îl pomenesc: dacă clientul șterge
    // cuvântul și îl scrie din nou („piano”), obiectul revine
    useEffect(() => {
        setDismissed((d) => {
            // și numele speciale scoase de client („Home Security Safe”) contează ca pomenite
            const mentioned = detectItems(debouncedNotes, [...specialItems, ...d]).map((x) => (BY_ID[x.id] || x.custom)?.label);
            const keep = d.filter((label) => mentioned.includes(label));
            return keep.length === d.length ? d : keep;
        });
    }, [debouncedNotes, specialItems]);
    const suggestions = useMemo(
        () =>
            detectItems(debouncedNotes, specialItems).filter(
                (d) => (BY_ID[d.id] || d.custom) && !dismissed.includes((BY_ID[d.id] || d.custom).label) && (items.find((it) => it.id === d.id)?.qty || 0) < d.qty
            ),
        [debouncedNotes, items, dismissed, specialItems]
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

    const qtyOf = (id) => items.find((it) => it.id === id)?.qty || 0;
    const totalCount = items.reduce((n, it) => n + it.qty, 0);

    const changeQty = (item, delta) => {
        const qtyAfter = Math.max(0, qtyOf(item.id) + delta);
        setDismissed((d) => (qtyAfter === 0 ? (d.includes(item.label) ? d : [...d, item.label].slice(-20)) : d.filter((l) => l !== item.label)));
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

    // „Special Item Moving”: serverul verifică lista (pian, seif, hot tub… sau > 200 lbs) cu lista editabilă din dispecerat
    const heavy = false; // bifa „over 200 lbs” a fost scoasă
    const noPhotos = false; // opțiunea „Can't take photos now” a fost scoasă
    // „Did you mean Harpsichord?” — cuvinte scrise probabil greșit care ar fi obiecte speciale
    const [typos, setTypos] = useState([]);
    const [rejectedTypos, setRejectedTypos] = useState([]);
    const pendingTypos = typos.filter(
        (t, i) =>
            !rejectedTypos.includes(t.typed.toLowerCase()) &&
            typos.findIndex((x) => x.typed.toLowerCase() === t.typed.toLowerCase()) === i // „Pian” și „pian” = o singură întrebare
    );
    // Cât timp întrebăm „Did you mean Piano?”, nu propunem și „1× Pian” ca obiect nou
    const typoWords = pendingTypos.map((t) => t.typed.toLowerCase());
    const shownSuggestions = suggestions.filter((d) => !typoWords.some((w) => (BY_ID[d.id] || d.custom).label.toLowerCase().includes(w)));
    // Obiectele speciale se caută peste tot, inclusiv în notițele pentru echipă („it's a piano”)
    const liveText = buildDescription(withSuggestions(), debouncedNotes, debouncedTeam);
    useEffect(() => {
        if (!liveText.trim() && !heavy) {
            setTypos([]);
            return setSpecialItems([]);
        }
        let cancelled = false;
        const t = setTimeout(() => {
            api.specialCheck(liveText, heavy, dismissed)
                .then((r) => {
                    if (cancelled) return;
                    setSpecialItems(r.special ? r.items : []);
                    setTypos(r.didYouMean || []);
                })
                .catch(() => {}); // fără rețea: serverul verifică oricum la trimitere
        }, 300);
        return () => {
            cancelled = true;
            clearTimeout(t);
        };
    }, [liveText, heavy, dismissed]);
    const isSpecial = specialItems.length > 0;

    const [tried, setTried] = useState(false);
    const [checking, setChecking] = useState(false);

    /** „Yes”: corectăm cuvântul în notițe (și în obiectele scrise de client), apoi verificarea îl prinde normal. */
    const acceptTypo = (t) => {
        const word = `\\b${t.typed.replace(/[^A-Za-z]/g, '')}\\b`;
        const re = new RegExp(word, 'gi');
        const has = (text) => new RegExp(word, 'i').test(text);
        // „Pump industrial” → „Industrial Pump”: dacă o bucată din text are exact cuvintele obiectului special,
        // o scriem cu numele lui din listă (și în ordinea lui), ca sugestia „We found” să apară corectat
        const key = (str) => str.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
        const names = (t.items || []).map((n) => [key(n), n]);
        const canon = (text) =>
            text.replace(/[^,;\n]+/g, (seg) => {
                const m = seg.match(/^(\s*(?:\d+\s*[x×]?\s+)?)(.*?)(\s*)$/i);
                const hit = names.find(([k]) => k && k === key(m[2]));
                return hit ? `${m[1]}${hit[1]}${m[3]}` : seg;
            });
        const fix = (text) => canon(text.replace(re, t.suggestion));
        const fixed = fix(notes);
        setNotes(fixed);
        setDebouncedNotes(fixed);
        const fixedTeam = fix(teamNotes);
        setTeamNotes(fixedTeam);
        setDebouncedTeam(fixedTeam);
        setItems((prev) => prev.map((it) => (has(it.label) ? { ...it, label: fix(it.label) } : it)));
        setCustomDefs((prev) =>
            Object.fromEntries(Object.entries(prev).map(([id, d]) => [id, has(d.label) ? { ...d, label: fix(d.label) } : d]))
        );
        setTypos((list) => list.filter((x) => x.typed.toLowerCase() !== t.typed.toLowerCase()));
    };
    const rejectTypo = (t) => setRejectedTypos((r) => [...r, t.typed.toLowerCase()]);
    const handleContinue = async () => {
        const finalItems = withSuggestions();
        if (finalItems.length === 0 && !heavy) return setTried(true);
        const description = buildDescription(finalItems, notes, teamNotes) || 'Item over 200 lbs';
        // Verificare finală (dacă clientul a apăsat înainte să vină răspunsul)
        let found = specialItems;
        setChecking(true);
        try {
            const r = await api.specialCheck(description, heavy, dismissed);
            found = r.special ? r.items : [];
            setSpecialItems(found);
            setTypos(r.didYouMean || []);
            if ((r.didYouMean || []).some((t) => !rejectedTypos.includes(t.typed.toLowerCase()))) {
                setChecking(false);
                return setTried(true);
            }
        } catch {
            // păstrăm ultimul rezultat
        } finally {
            setChecking(false);
        }
        updateBookingData({
            items: finalItems,
            itemsNotes: notes.trim(),
            teamNotes: teamNotes.trim(),
            itemsDescription: description,
            // Aceeași clădire: echipa e fixă (Van – Team); prețul se calculează la plată
            vehicle: bookingData.sameBuilding && !found.length ? 'van_team' : null,
            priceEstimate: null,
            special: found.length > 0 ? { items: found, heavy, noPhotos: noPhotos && photos.length === 0 } : null,
            specialIgnore: dismissed
        });
        nextStep({ skipVehicle: found.length > 0 || Boolean(bookingData.sameBuilding) });
    };

    return (
        <div className="step-container">
            <div className="step-heading">
                <h1>What are we moving?</h1>
                <p className="subtitle">
                    {bookingData.sameBuilding ? 'Tap the items we’re moving within your building.' : 'Tap your items — we\'ll recommend the right vehicle.'}
                    <span className="swipe-hint"> Swipe sideways for more.</span>
                </p>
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
                <label htmlFor="items-notes" className="picker-section-label notes-label">Additional items</label>
                <textarea
                    id="items-notes"
                    className="items-textarea"
                    rows={2}
                    placeholder="Anything not listed above, e.g., treadmill, 2 nightstands, standing mirror"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                />
                {shownSuggestions.length > 0 && (
                    <div className="item-detect" role="status">
                        <div className="item-detect-text">
                            <strong>We found:</strong>
                            <span>
                                {shownSuggestions.map((d) => `${d.qty}× ${(BY_ID[d.id] || d.custom).label}`).join(', ')}
                            </span>
                        </div>
                        <button type="button" className="item-detect-add" onClick={addSuggestions}>
                            + Add to my items
                        </button>
                    </div>
                )}
                {pendingTypos.map((t) => (
                    <div key={t.typed} className="special-banner typo-banner" role="status">
                        <p className="typo-q">
                            You wrote “{t.typed}”. Did you mean <strong>{t.items.join(', ')}</strong>?
                        </p>
                        <div className="typo-actions">
                            <button type="button" className="item-detect-add typo-yes" onClick={() => acceptTypo(t)}>
                                Yes, {t.items[0]}
                            </button>
                            <button type="button" className="typo-no" onClick={() => rejectTypo(t)}>
                                No
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            {isSpecial && (
                <div className="special-banner" role="status">
                    <div className="special-banner-head">
                        <span className="special-badge">Special item</span>
                        <strong>{specialItems.join(', ')}</strong>
                    </div>
                </div>
            )}

            <div className="items-textarea-group">
                <label htmlFor="team-notes" className="picker-section-label notes-label team-notes-label">
                    Notes / information for the team
                </label>
                <textarea
                    id="team-notes"
                    className="items-textarea"
                    rows={2}
                    placeholder="e.g., narrow driveway, 3rd floor walk-up, fragile items, things that need disassembly"
                    value={teamNotes}
                    onChange={(e) => setTeamNotes(e.target.value)}
                />
            </div>

            <PhotoUploader photos={photos} onChange={setPhotos} label={isSpecial ? 'Item photos (recommended · 1–3)' : undefined} />

            {tried && totalCount === 0 && suggestions.length === 0 && !heavy && (
                <MissingList items={['At least one item — tap an item above or write it under Additional items']} />
            )}
            {tried && pendingTypos.length > 0 && (
                <MissingList items={pendingTypos.map((t) => `Answer “Did you mean ${t.items.join(', ')}?” above`)} />
            )}
            <div className="step-footer">
                <Button onClick={handleContinue} disabled={checking}>
                    {totalCount === 0 && suggestions.length === 0 && !heavy
                        ? 'Add at least one item'
                        : isSpecial
                          ? 'Continue →'
                          : bookingData.sameBuilding
                            ? 'Choose a time →'
                            : 'See recommended vehicle →'}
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
