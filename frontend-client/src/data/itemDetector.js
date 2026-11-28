// Detector de obiecte din textul scris de client („Additional Items / Notes”).
// Recunoaște cantități („2 couches”, „ten boxes”, „a piano”) și sinonime, fără niciun serviciu extern.
// Obiectele care nu sunt în grilă (pian, seif, bandă de alergat…) sunt în EXTRA_ITEMS, cu volumul lor,
// ca să conteze la recomandarea vehiculului. `special: true` = obiect greu / delicat (dispecerul confirmă).

export const EXTRA_ITEMS = [
    { id: 'piano_upright', label: 'Upright piano', emoji: '🎹', size: 12, special: true },
    { id: 'piano_grand', label: 'Grand piano', emoji: '🎹', size: 18, special: true },
    { id: 'safe', label: 'Safe', emoji: '🔒', size: 6, special: true },
    { id: 'pool_table', label: 'Pool table', emoji: '🎱', size: 16, special: true },
    { id: 'hot_tub', label: 'Hot tub', emoji: '🛁', size: 20, special: true },
    { id: 'gun_safe', label: 'Gun safe', emoji: '🔒', size: 8, special: true },
    { id: 'sectional', label: 'Sectional sofa', emoji: '🛋️', size: 12 },
    { id: 'recliner', label: 'Recliner', emoji: '💺', size: 4 },
    { id: 'ottoman', label: 'Ottoman', emoji: '🪑', size: 1 },
    { id: 'futon', label: 'Futon', emoji: '🛋️', size: 5 },
    { id: 'tv_small', label: 'Small TV', emoji: '📺', size: 1 },
    { id: 'entertainment_center', label: 'Entertainment center', emoji: '📺', size: 6 },
    { id: 'end_table', label: 'Side table', emoji: '🪑', size: 1 },
    { id: 'mattress_twin', label: 'Twin / full mattress', emoji: '🛏️', size: 3 },
    { id: 'bunk_bed', label: 'Bunk bed', emoji: '🛏️', size: 7 },
    { id: 'crib', label: 'Crib', emoji: '🛏️', size: 3 },
    { id: 'chest', label: 'Chest of drawers', emoji: '🗄️', size: 4 },
    { id: 'vanity', label: 'Vanity', emoji: '🪞', size: 3 },
    { id: 'freezer', label: 'Chest freezer', emoji: '🧊', size: 6 },
    { id: 'mini_fridge', label: 'Mini fridge', emoji: '🧊', size: 2 },
    { id: 'kitchen_table', label: 'Kitchen table', emoji: '🍽️', size: 4 },
    { id: 'china_cabinet', label: 'China cabinet', emoji: '🗄️', size: 7, special: true },
    { id: 'treadmill', label: 'Treadmill', emoji: '🏃', size: 7 },
    { id: 'exercise_bike', label: 'Exercise bike', emoji: '🚴', size: 4 },
    { id: 'elliptical', label: 'Elliptical', emoji: '🏃', size: 7 },
    { id: 'weights', label: 'Weight set / bench', emoji: '🏋️', size: 4 },
    { id: 'grill', label: 'Grill / BBQ', emoji: '🔥', size: 4 },
    { id: 'patio_set', label: 'Patio set', emoji: '🪑', size: 6 },
    { id: 'lawn_mower', label: 'Lawn mower', emoji: '🌱', size: 3 },
    { id: 'tool_chest', label: 'Tool chest', emoji: '🧰', size: 4 },
    { id: 'printer', label: 'Printer', emoji: '🖨️', size: 1 },
    { id: 'computer', label: 'Computer / PC', emoji: '💻', size: 1 },
    { id: 'artwork', label: 'Artwork / framed picture', emoji: '🖼️', size: 1 },
    { id: 'bag', label: 'Bag / duffel', emoji: '👜', size: 1 },
    { id: 'tote', label: 'Storage tote', emoji: '📦', size: 1.5 },
    { id: 'aquarium', label: 'Aquarium', emoji: '🐠', size: 3, special: true },
    { id: 'motorcycle', label: 'Motorcycle / scooter', emoji: '🏍️', size: 10, special: true },
    { id: 'kayak', label: 'Kayak / canoe', emoji: '🛶', size: 5 },
    { id: 'piano_keyboard', label: 'Keyboard (digital piano)', emoji: '🎹', size: 2 },
    { id: 'shelving', label: 'Shelving unit', emoji: '📚', size: 3 },
    { id: 'dog_house', label: 'Dog house', emoji: '🐶', size: 4 },
    { id: 'pet_crate', label: 'Pet crate / bed', emoji: '🐾', size: 2 },
    { id: 'shed', label: 'Storage shed (small)', emoji: '🏚️', size: 10, special: true },
    { id: 'trampoline', label: 'Trampoline', emoji: '🤸', size: 6 },
    { id: 'playset', label: 'Kids playset', emoji: '🛝', size: 6 },
    { id: 'stroller', label: 'Stroller', emoji: '👶', size: 1.5 },
    { id: 'high_chair', label: 'High chair', emoji: '🪑', size: 1 },
    { id: 'tv_mount', label: 'Wall-mounted TV', emoji: '📺', size: 2 },
    { id: 'air_conditioner', label: 'Air conditioner', emoji: '❄️', size: 2 },
    { id: 'water_heater', label: 'Water heater', emoji: '🔥', size: 4, special: true },
    { id: 'generator', label: 'Generator', emoji: '⚡', size: 3 },
    { id: 'snowblower', label: 'Snow blower', emoji: '❄️', size: 4 },
    { id: 'guitar', label: 'Guitar / instrument', emoji: '🎸', size: 1 },
    { id: 'drum_set', label: 'Drum set', emoji: '🥁', size: 4 }
];

/** Obiect necunoscut scris de client („1 dog bed”): intră în listă cu un volum mediu. */
export const CUSTOM_SIZE = 3;
export const customItem = (name) => {
    const label = name.replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 40);
    return { id: `custom:${label.toLowerCase()}`, label, emoji: '📦', size: CUSTOM_SIZE, custom: true };
};

// Sinonime (fără plural; pluralul -s / -es / -ies e acceptat automat) → id din grilă sau din EXTRA_ITEMS.
// Expresiile mai lungi au prioritate („grand piano” înaintea lui „piano”).
const SYNONYMS = {
    'grand piano': 'piano_grand',
    'baby grand': 'piano_grand',
    'baby grand piano': 'piano_grand',
    'upright piano': 'piano_upright',
    piano: 'piano_upright',
    'digital piano': 'piano_keyboard',
    keyboard: 'piano_keyboard',
    'gun safe': 'gun_safe',
    safe: 'safe',
    'pool table': 'pool_table',
    'billiard table': 'pool_table',
    'hot tub': 'hot_tub',
    jacuzzi: 'hot_tub',
    sectional: 'sectional',
    'l shaped couch': 'sectional',
    'l shaped sofa': 'sectional',
    'l-shaped couch': 'sectional',
    'l-shaped sofa': 'sectional',
    'sleeper sofa': 'sofa3',
    sofa: 'sofa3',
    couch: 'sofa3',
    loveseat: 'loveseat',
    'love seat': 'loveseat',
    recliner: 'recliner',
    armchair: 'armchair',
    'arm chair': 'armchair',
    'accent chair': 'armchair',
    ottoman: 'ottoman',
    futon: 'futon',
    'coffee table': 'coffee_table',
    'side table': 'end_table',
    'end table': 'end_table',
    'tv stand': 'tv_stand',
    'tv console': 'tv_stand',
    'entertainment center': 'entertainment_center',
    'entertainment unit': 'entertainment_center',
    tv: 'tv_large',
    television: 'tv_large',
    'big tv': 'tv_large',
    'large tv': 'tv_large',
    'small tv': 'tv_small',
    bookshelf: 'bookshelf',
    bookcase: 'bookshelf',
    'book shelf': 'bookshelf',
    shelf: 'shelving',
    shelving: 'shelving',
    'king mattress': 'mattress_k',
    'king bed': 'mattress_k',
    'california king': 'mattress_k',
    'queen mattress': 'mattress_q',
    'queen bed': 'mattress_q',
    'full mattress': 'mattress_twin',
    'twin mattress': 'mattress_twin',
    'twin bed': 'mattress_twin',
    'full bed': 'mattress_twin',
    mattress: 'mattress_q',
    'box spring': 'mattress_q',
    'bed frame': 'bed_frame',
    headboard: 'bed_frame',
    bed: 'bed_frame',
    'bunk bed': 'bunk_bed',
    crib: 'crib',
    dresser: 'dresser',
    'chest of drawers': 'chest',
    nightstand: 'nightstand',
    'night stand': 'nightstand',
    'bedside table': 'nightstand',
    wardrobe: 'wardrobe',
    armoire: 'wardrobe',
    vanity: 'vanity',
    mirror: 'mirror',
    refrigerator: 'fridge',
    fridge: 'fridge',
    'mini fridge': 'mini_fridge',
    freezer: 'freezer',
    'chest freezer': 'freezer',
    washer: 'washer',
    'washing machine': 'washer',
    dryer: 'dryer',
    dishwasher: 'dishwasher',
    microwave: 'microwave',
    stove: 'stove',
    oven: 'stove',
    'dining table': 'dining_table',
    'kitchen table': 'kitchen_table',
    table: 'kitchen_table',
    'dining chair': 'dining_chair',
    'kitchen chair': 'dining_chair',
    chair: 'dining_chair',
    'bar stool': 'bar_stool',
    stool: 'bar_stool',
    'china cabinet': 'china_cabinet',
    hutch: 'china_cabinet',
    buffet: 'cabinet',
    sideboard: 'cabinet',
    cabinet: 'cabinet',
    desk: 'desk',
    'office desk': 'desk',
    'office chair': 'office_chair',
    'desk chair': 'office_chair',
    'filing cabinet': 'filing_cabinet',
    'file cabinet': 'filing_cabinet',
    monitor: 'monitor',
    computer: 'computer',
    pc: 'computer',
    printer: 'printer',
    'small box': 'box_s',
    'medium box': 'box_m',
    'large box': 'box_l',
    'big box': 'box_l',
    box: 'box_m',
    carton: 'box_m',
    tote: 'tote',
    suitcase: 'suitcase',
    luggage: 'suitcase',
    bag: 'bag',
    duffel: 'bag',
    bicycle: 'bicycle',
    bike: 'bicycle',
    'exercise bike': 'exercise_bike',
    'peloton': 'exercise_bike',
    treadmill: 'treadmill',
    elliptical: 'elliptical',
    'weight bench': 'weights',
    weights: 'weights',
    dumbbell: 'weights',
    rug: 'rug',
    carpet: 'rug',
    lamp: 'lamp',
    'floor lamp': 'lamp',
    plant: 'plant',
    grill: 'grill',
    bbq: 'grill',
    'patio set': 'patio_set',
    'patio furniture': 'patio_set',
    'lawn mower': 'lawn_mower',
    mower: 'lawn_mower',
    'tool chest': 'tool_chest',
    toolbox: 'tool_chest',
    painting: 'artwork',
    artwork: 'artwork',
    'picture frame': 'artwork',
    aquarium: 'aquarium',
    'fish tank': 'aquarium',
    motorcycle: 'motorcycle',
    scooter: 'motorcycle',
    kayak: 'kayak',
    canoe: 'kayak',
    'dog house': 'dog_house',
    doghouse: 'dog_house',
    kennel: 'pet_crate',
    'dog crate': 'pet_crate',
    'dog bed': 'pet_crate',
    'pet bed': 'pet_crate',
    'cat bed': 'pet_crate',
    'pet crate': 'pet_crate',
    'cat tree': 'pet_crate',
    shed: 'shed',
    trampoline: 'trampoline',
    swingset: 'playset',
    'swing set': 'playset',
    playset: 'playset',
    stroller: 'stroller',
    'high chair': 'high_chair',
    'air conditioner': 'air_conditioner',
    'ac unit': 'air_conditioner',
    'water heater': 'water_heater',
    generator: 'generator',
    'snow blower': 'snowblower',
    snowblower: 'snowblower',
    guitar: 'guitar',
    'drum set': 'drum_set',
    drum: 'drum_set'
};

const UNITS = new Set(['inch', 'inches', 'in', 'ft', 'foot', 'feet', 'lb', 'lbs', 'pound', 'pounds', 'kg', 'cm', 'gallon', 'gallons', 'seater', 'seat', 'drawer', 'door']);

const NUMBER_WORDS = {
    a: 1, an: 1, one: 1, single: 1, two: 2, pair: 2, couple: 2, three: 3, few: 3, four: 4, five: 5, six: 6,
    seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, dozen: 12
};

// Forma de singular a unui cuvânt (boxes → box, couches → couch, dressers → dresser, shelves → shelf)
function singular(w) {
    if (w.length <= 3) return w;
    if (w.endsWith('ves')) return `${w.slice(0, -3)}f`;
    if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
    if (/(ses|xes|zes|ches|shes)$/.test(w)) return w.slice(0, -2);
    if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
}

const PHRASES = Object.entries(SYNONYMS)
    .map(([k, id]) => ({ words: k.replace(/-/g, ' ').split(/\s+/), id }))
    .sort((a, b) => b.words.length - a.words.length);

/**
 * Obiectele găsite în text: [{ id, qty }] (cantitățile aceluiași obiect se adună).
 * „2 couches, a piano and 15 boxes” → [{sofa3, 2}, {piano_upright, 1}, {box_m, 15}]
 */
export function detectItems(text) {
    const tokens = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/-/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
    const norm = tokens.map(singular);
    const used = new Array(tokens.length).fill(false);
    const found = new Map();

    for (let i = 0; i < tokens.length; i++) {
        if (used[i]) continue;
        const match = PHRASES.find(({ words }) => words.every((w, k) => norm[i + k] === singular(w) && !used[i + k]));
        if (!match) continue;
        const len = match.words.length;
        for (let k = 0; k < len; k++) used[i + k] = true;
        // Cantitatea: un număr (cifre sau cuvânt) cu cel mult 2 cuvinte înainte („2 big couches”, „a couple of chairs”)
        let qty = 1;
        for (let back = 1; back <= 3 && i - back >= 0; back++) {
            const t = tokens[i - back];
            if (/^\d{1,4}$/.test(t)) {
                // „65 inch TV”, „6 ft table”, „300 lb safe” — numărul e o mărime, nu o cantitate
                if (!UNITS.has(tokens[i - back + 1])) qty = Math.min(200, Number(t));
                break;
            }
            if (NUMBER_WORDS[t] !== undefined) {
                qty = NUMBER_WORDS[t];
                break;
            }
            if (used[i - back]) break;
        }
        found.set(match.id, (found.get(match.id) || 0) + qty);
    }
    const out = [...found.entries()].map(([id, qty]) => ({ id, qty }));

    // Ce n-a fost recunoscut, dar arată ca un obiect cu cantitate („1 dog bed”, „two big planters”) → obiect propriu
    const STOP = new Set(['floor', 'floors', 'stair', 'stairs', 'step', 'steps', 'flight', 'flights', 'minute', 'minutes', 'hour', 'hours', 'pm', 'am', 'mile', 'miles', 'block', 'blocks', 'car', 'cars', 'kid', 'kids', 'people', 'person', 'dog', 'dogs', 'cat', 'cats', 'day', 'days', 'week', 'weeks', 'bedroom', 'bedrooms', 'room', 'rooms', 'apartment', 'unit', 'elevator', 'parking', 'spot', 'way', 'time', 'lot', 'bit', 'little', 'few', 'more', 'other']);
    const FILLER = new Set(['big', 'small', 'large', 'medium', 'heavy', 'old', 'new', 'wooden', 'metal', 'glass', 'very', 'really', 'of', 'the', 'my']);
    const segments = String(text || '').toLowerCase().split(/[,;.\n+&]|\band\b|\bplus\b/);
    for (const seg of segments) {
        const words = seg.replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
        if (!words.length) continue;
        const first = words[0];
        let qty = /^\d{1,3}$/.test(first) ? Number(first) : NUMBER_WORDS[first];
        if (!qty || qty > 200) continue;
        const rest = words.slice(1).filter((w) => !FILLER.has(w));
        if (!rest.length || rest.length > 3 || rest.some((w) => /\d/.test(w) || UNITS.has(w))) continue;
        if (rest.some((w) => STOP.has(w) || STOP.has(singular(w)))) continue;
        // deja recunoscut în acest segment?
        if (detectKnown(seg)) continue;
        const name = rest.map((w, i) => (i === rest.length - 1 && qty > 1 ? singular(w) : w)).join(' ');
        if (name.length < 3) continue;
        const item = customItem(name);
        const prev = out.find((o) => o.id === item.id);
        if (prev) prev.qty += qty;
        else out.push({ id: item.id, qty, custom: item });
    }
    return out;
}

const detectKnown = (seg) => {
    const toks = seg.replace(/[^a-z0-9\s-]/g, ' ').replace(/-/g, ' ').split(/\s+/).filter(Boolean).map(singular);
    return PHRASES.some(({ words }) => toks.some((_, i) => words.every((w, k) => toks[i + k] === singular(w))));
};
