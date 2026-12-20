// „Special Item Moving”: obiectele grele / delicate care cer pregătire, echipament special și minimum 3 oameni.
// Când rezervarea conține un astfel de obiect, clientul nu plătește online: trimite o cerere, dispeceratul
// îl sună, stabilește un preț fix și îi trimite linkul de plată din aplicație.
//
// Lista implicită e cea primită de la RELOQ (Special Items & Approval Rules). La prima pornire e copiată
// în tabelul `special_items` din baza de date; de acolo se modifică (vezi setupSpecialItems mai jos).
//
// Detectarea (fără servicii externe):
//   1. numele complete din listă („Commercial Treadmill”, „Large Bookcase”) — toate cuvintele, apropiate,
//      în aceeași parte a textului, în orice ordine („treadmill, commercial grade” se potrivește);
//   2. cuvinte-cheie care sunt speciale oricum („piano”, „safe”, „hot tub”, „pool table”…);
//   3. greutatea scrisă de client: „300 lbs”, „150 kg” (de la 200 lbs în sus);
//   4. bifa „un obiect de peste 200 lbs” din pasul cu obiectele (o trimite frontend-ul separat).

import { createRequire } from 'node:module';
import { pool } from './db.js';

// Cuvintele englezești obișnuite (SCOWL, dimensiunea 35 — licență liberă): un cuvânt real („sale”, „save”,
// „fault”) nu e o greșeală de scriere, deci nu întrebăm „Did you mean Safe?”
const require = createRequire(import.meta.url);
const ENGLISH = new Set(
    ['american-words-10', 'american-words-20', 'american-words-35', 'english-words-10', 'english-words-20', 'english-words-35'].flatMap((f) =>
        require(`wordlist-english/${f}.json`).map((w) => w.toLowerCase())
    )
);

export const DEFAULT_SPECIAL_ITEMS = [
    { category: "Pianos and musical instruments", items: [
        "Upright Piano",
        "Baby Grand Piano",
        "Grand Piano",
        "Concert Grand Piano",
        "Player Piano",
        "Digital Piano Cabinet",
        "Pipe Organ",
        "Church Organ",
        "Theater Organ",
        "Large Organ Console",
        "Harpsichord",
        "Large Concert Harp",
        "Concert Percussion Equipment",
        "Large Musical Instrument Cabinet",
        "Professional Music Equipment Rack",
    ] },
    { category: "Safes and security equipment", items: [
        "Gun Safe",
        "Large Gun Safe",
        "Fireproof Safe",
        "Commercial Safe",
        "Home Security Safe",
        "Floor Safe",
        "Wall Safe",
        "Jewelry Safe",
        "Vault Door",
        "Bank Vault",
        "Safe Deposit Box Cabinet",
        "Fireproof Filing Cabinet",
        "Heavy Security Cabinet",
        "Commercial Security Locker",
        "Large Ammunition Storage Safe",
    ] },
    { category: "Refrigerators and freezers", items: [
        "Sub-Zero Refrigerator",
        "Sub-Zero Freezer",
        "Built-In Refrigerator",
        "Built-In Freezer",
        "French Door Refrigerator",
        "Side-by-Side Refrigerator",
        "Commercial Refrigerator",
        "Commercial Freezer",
        "Walk-In Refrigerator Components",
        "Walk-In Freezer Components",
        "Commercial Display Refrigerator",
        "Commercial Display Freezer",
        "Wine Refrigerator",
        "Wine Cellar Cabinet",
        "Large Wine Storage Refrigerator",
        "Commercial Ice Machine",
        "Ice Maker Machine",
        "Industrial Ice Maker",
        "Commercial Beverage Cooler",
        "Commercial Refrigerator Display Case",
    ] },
    { category: "Cooking and kitchen equipment", items: [
        "Commercial Range",
        "Professional Restaurant Range",
        "Large Gas Range",
        "Commercial Oven",
        "Double Commercial Oven",
        "Commercial Convection Oven",
        "Pizza Oven",
        "Commercial Pizza Oven",
        "Wood-Fired Oven",
        "Commercial Dishwasher",
        "Industrial Dishwasher",
        "Commercial Food Steamer",
        "Commercial Deep Fryer",
        "Commercial Griddle",
        "Commercial Charbroiler",
        "Commercial Kitchen Cooking Station",
        "Commercial Food Mixer",
        "Industrial Dough Mixer",
        "Commercial Food Processor",
        "Commercial Meat Grinder",
        "Commercial Espresso Machine",
        "Commercial Coffee Machine",
        "Commercial Food Preparation Equipment",
    ] },
    { category: "Laundry and household appliances", items: [
        "Commercial Washing Machine",
        "Industrial Washing Machine",
        "Commercial Dryer",
        "Industrial Dryer",
        "Stacked Washer and Dryer",
        "Commercial Laundry Stack",
        "Large Commercial Laundry Machine",
        "Commercial Ironing Machine",
        "Industrial Pressing Machine",
        "Large Water Heater",
        "Commercial Water Heater",
        "Boiler",
        "Commercial Boiler",
        "Large HVAC Unit",
        "Commercial Air Conditioning Unit",
        "Industrial Dehumidifier",
    ] },
    { category: "Exercise and fitness equipment", items: [
        "Commercial Treadmill",
        "Heavy-Duty Treadmill",
        "Commercial Elliptical Machine",
        "Commercial Stair Climber",
        "Commercial Exercise Bike",
        "Commercial Stationary Bike",
        "Commercial Spin Bike",
        "Commercial Rowing Machine",
        "Multi-Station Gym Machine",
        "Home Gym System",
        "Smith Machine",
        "Power Rack",
        "Commercial Weight Machine",
        "Cable Crossover Machine",
        "Functional Trainer Machine",
        "Leg Press Machine",
        "Hack Squat Machine",
        "Commercial Chest Press Machine",
        "Commercial Lat Pulldown Machine",
        "Commercial Shoulder Press Machine",
        "Commercial Weight Stack",
        "Heavy Weight Bench",
        "Pilates Reformer (Commercial)",
        "Commercial Massage Table",
        "Large Commercial Massage Chair",
        "Commercial Fitness Equipment Rack",
    ] },
    { category: "Pool tables and recreational equipment", items: [
        "Slate Pool Table",
        "Three-Piece Slate Pool Table",
        "Snooker Table",
        "Billiard Table",
        "Commercial Shuffleboard Table",
        "Large Shuffleboard Cabinet",
        "Foosball Table (Commercial)",
        "Air Hockey Table (Commercial)",
        "Commercial Ping Pong Table",
        "Arcade Machine",
        "Pinball Machine",
        "Commercial Video Game Cabinet",
        "Large Arcade Cabinet",
        "Commercial Gaming Machine",
        "Bowling Lane Equipment",
        "Bowling Pinsetter",
        "Commercial Bowling Ball Return",
        "Large Poker Table",
        "Commercial Gaming Table",
    ] },
    { category: "Hot tubs, spas and saunas", items: [
        "Hot Tub",
        "Jacuzzi",
        "Large Outdoor Spa",
        "Swim Spa",
        "Commercial Spa",
        "Portable Spa Unit",
        "Large Sauna Cabin",
        "Commercial Sauna",
        "Steam Room Unit",
        "Large Steam Shower Unit",
        "Commercial Massage Spa Equipment",
    ] },
    { category: "Heavy furniture and cabinets", items: [
        "Large Solid Wood Armoire",
        "Antique Armoire",
        "Large Wardrobe Cabinet",
        "Heavy Antique Wardrobe",
        "Large China Cabinet",
        "Antique China Cabinet",
        "Large Display Cabinet",
        "Heavy Curio Cabinet",
        "Large Bookcase",
        "Oversized Library Bookcase",
        "Large Built-In Bookcase (when removable)",
        "Large Entertainment Center",
        "Solid Wood Entertainment Center",
        "Large Executive Desk",
        "Heavy Executive Office Desk",
        "Large Conference Table",
        "Solid Wood Conference Table",
        "Marble Dining Table",
        "Granite Dining Table",
        "Stone Dining Table",
        "Concrete Dining Table",
        "Large Solid Wood Dining Table",
        "Heavy Antique Dining Table",
        "Large Sideboard",
        "Heavy Credenza",
        "Large Buffet Cabinet",
        "Heavy Server Cabinet",
        "Large Solid Wood Dresser",
        "Oversized Bedroom Dresser",
        "Large Filing Cabinet",
        "Heavy Office Filing Cabinet",
        "Large Fireproof Filing Cabinet",
        "Heavy Office Hutch",
        "Large Storage Cabinet",
        "Industrial Storage Cabinet",
        "Heavy Metal Cabinet",
        "Large Tool Cabinet",
        "Large Tool Chest",
        "Heavy Workbench",
        "Industrial Workbench",
        "Heavy Drafting Table",
        "Large Solid Wood Console Table",
        "Marble Console Table",
        "Granite Console Table",
        "Heavy Stone Coffee Table",
        "Large Concrete Coffee Table",
        "Heavy Antique Furniture",
        "Large Antique Cabinet",
        "Large Antique Secretary Desk",
        "Large Solid Wood Credenza",
    ] },
    { category: "Stone, concrete and metal items", items: [
        "Marble Slab",
        "Granite Slab",
        "Quartz Slab",
        "Natural Stone Slab",
        "Concrete Slab",
        "Heavy Stone Countertop",
        "Granite Countertop",
        "Marble Countertop",
        "Large Stone Table",
        "Concrete Bench",
        "Heavy Stone Bench",
        "Large Stone Planter",
        "Concrete Planter",
        "Large Metal Sculpture",
        "Heavy Bronze Sculpture",
        "Large Metal Worktable",
        "Industrial Metal Workbench",
        "Heavy Steel Storage Cabinet",
        "Large Metal Shelving Unit",
        "Industrial Steel Cabinet",
        "Heavy Cast Iron Equipment",
    ] },
    { category: "Aquariums and water equipment", items: [
        "Large Aquarium",
        "Custom Aquarium",
        "Large Saltwater Aquarium",
        "Large Freshwater Aquarium",
        "Reef Aquarium",
        "Commercial Aquarium",
        "Large Acrylic Aquarium",
        "Large Glass Fish Tank",
        "Aquarium Cabinet (Heavy-Duty)",
        "Large Aquarium Stand",
        "Aquarium Filtration System",
        "Commercial Aquarium Filter",
        "Large Water Tank",
        "Commercial Water Storage Tank",
        "Large Water Filtration System",
        "Commercial Water Purification System",
        "Large Water Softener Tank",
    ] },
    { category: "Outdoor and garden equipment", items: [
        "Riding Lawn Mower",
        "Garden Tractor",
        "Zero-Turn Lawn Mower",
        "Commercial Lawn Mower",
        "Compact Tractor",
        "Large Snow Blower",
        "Commercial Snow Blower",
        "Large Generator",
        "Standby Generator",
        "Commercial Generator",
        "Industrial Generator",
        "Large Air Compressor",
        "Commercial Air Compressor",
        "Large Outdoor Fountain",
        "Stone Garden Fountain",
        "Large Concrete Statue",
        "Stone Garden Statue",
        "Large Bronze Statue",
        "Heavy Outdoor Sculpture",
        "Large Outdoor Fireplace",
        "Stone Outdoor Fireplace",
        "Outdoor Kitchen Island",
        "Large Outdoor Grill Island",
        "Commercial BBQ Grill",
        "Large Commercial Smoker",
        "Heavy Outdoor Fire Pit",
        "Large Outdoor Planter",
        "Large Garden Sculpture",
    ] },
    { category: "Workshop and industrial machinery", items: [
        "Industrial Table Saw",
        "Large Cabinet Table Saw",
        "Industrial Band Saw",
        "Large Woodworking Machine",
        "Industrial Planer",
        "Thickness Planer",
        "Industrial Jointer",
        "Industrial Wood Lathe",
        "Metalworking Lathe",
        "Milling Machine",
        "CNC Machine",
        "CNC Router",
        "Industrial Drill Press",
        "Hydraulic Press",
        "Industrial Metal Press",
        "Welding Machine (Industrial)",
        "Industrial Welding Equipment",
        "Large Metal Shear",
        "Industrial Grinding Machine",
        "Large Shop Compressor",
        "Industrial Dust Collector",
        "Commercial Dust Extraction System",
        "Industrial Sewing Machine",
        "Heavy Industrial Sewing Table",
        "Pottery Kiln",
        "Large Ceramic Kiln",
        "Industrial Furnace",
        "Commercial Printing Press",
        "Large Industrial Printer",
        "Industrial Packaging Machine",
        "Commercial Production Machine",
        "Industrial Machinery",
        "Large Machine Tool",
    ] },
    { category: "Commercial office and business equipment", items: [
        "Commercial Photocopier",
        "Large Production Copier",
        "Commercial Printing Machine",
        "Large Format Printer",
        "Industrial Plotter",
        "Commercial Paper Shredder",
        "Industrial Paper Shredder",
        "Large Vending Machine",
        "Commercial Beverage Vending Machine",
        "Commercial Food Vending Machine",
        "Large Commercial Display Cabinet",
        "Commercial Refrigerated Display Case",
        "Commercial Server Rack",
        "Large Network Equipment Rack",
        "Heavy Commercial Filing System",
        "Mobile Shelving System",
        "Industrial Storage Rack",
        "Commercial Document Storage Cabinet",
        "Large Commercial Cash Register Counter",
        "Commercial Laundry Equipment",
    ] },
    { category: "Large medical and wellness equipment", items: [
        "Commercial Medical Examination Table",
        "Hospital Bed (Heavy-Duty)",
        "Electric Hospital Bed",
        "Medical Imaging Equipment",
        "X-Ray Machine",
        "Ultrasound Machine (Large Commercial)",
        "Medical Scanner",
        "Dental Chair",
        "Commercial Dental Equipment",
        "Medical Sterilization Machine",
        "Commercial Autoclave",
        "Large Medical Refrigerator",
        "Commercial Laboratory Freezer",
        "Laboratory Equipment Cabinet",
        "Commercial Medical Centrifuge",
        "Medical Equipment Rack",
        "Large Therapy Equipment",
        "Commercial Rehabilitation Machine",
    ] },
    { category: "Specialty household and mechanical equipment", items: [
        "Large Safe-Integrated Cabinet",
        "Large Gun Storage Cabinet",
        "Heavy Industrial Toolbox",
        "Large Mechanics Tool Chest",
        "Heavy Tool Storage System",
        "Large Air Conditioning Compressor",
        "Commercial HVAC Equipment",
        "Large Furnace",
        "Boiler System",
        "Large Heat Pump Unit",
        "Commercial Water Pump",
        "Industrial Pump",
        "Large Pressure Washer (Commercial)",
        "Heavy Floor Scrubber",
        "Commercial Floor Cleaning Machine",
        "Industrial Floor Polisher",
        "Large Commercial Vacuum System",
    ] },
    { category: "Oversized art, antiques and collectibles", items: [
        "Large Marble Sculpture",
        "Large Stone Sculpture",
        "Large Metal Statue",
        "Large Wooden Sculpture",
        "Large Antique Clock",
        "Grandfather Clock (Oversized or Antique)",
        "Large Antique Display Cabinet",
        "Large Antique Mirror (Special Crating)",
        "Oversized Framed Artwork (Special Crating)",
        "Large Antique Painting (Special Crating)",
        "Large Glass Display Case",
        "Large Museum Display Cabinet",
        "Large Decorative Stone Object",
    ] },
];

/** Cuvinte / expresii speciale oriunde apar (inclusiv „a piano”, „our safe”). */
export const DEFAULT_KEYWORDS = [
    'Piano', 'Organ', 'Harpsichord', 'Safe', 'Vault', 'Gun cabinet', 'Pool table', 'Billiard', 'Snooker', 'Shuffleboard',
    'Pinball', 'Arcade', 'Hot tub', 'Jacuzzi', 'Swim spa', 'Sauna', 'Steam room', 'Marble', 'Granite', 'Slab', 'Sculpture',
    'Statue', 'Riding mower', 'Riding lawn mower', 'Riding snow blower', 'Zero turn', 'Tractor', 'Tool chest', 'Grandfather clock',
    'Sub zero', 'Vending machine', 'Kiln', 'Hospital bed', 'Dental chair', 'CNC', 'Lathe', 'Printing press', 'Forklift'
];

/** Expresii în care un cuvânt-cheie NU înseamnă un obiect special („digital piano”, „keep it safe”). */
export const DEFAULT_EXCLUDE = [
    'digital piano', 'piano keyboard', 'keyboard piano', 'toy piano', 'piano bench', 'piano stool', 'piano lamp', 'piano lesson',
    'be safe', 'is safe', 'are safe', 'keep safe', 'stay safe', 'feel safe', 'safe place', 'safe to', 'safe and sound', 'safe trip',
    'safe move', 'safe travel', 'safe delivery', 'safe drive', 'safe driving', 'safe parking', 'safe spot', 'safe side', 'it safe',
    'them safe', 'everything safe', 'things safe', 'stuff safe', 'item safe', 'safe with', 'safe for', 'safe from', 'safe during', 'safe while',
    'safe please', 'safe in transit', 'marble effect',
    'marble look', 'faux marble', 'granite look', 'statue of liberty', 'arcade street', 'organ donor', 'organizer'
];

/*
 * Obiectele OBIȘNUITE din grila site-ului (pasul Items: ITEM_CATALOG + EXTRA_ITEMS fără `special`, din
 * frontend-client/src/data). Clientul le alege din listă la preț normal, deci alese ca atare („2× Wine fridge”)
 * nu fac niciodată comanda „Special” — altfel clientul nu mai poate plăti (ex. „Artwork / framed picture”).
 * Textul scris de client („large framed artwork”, „oversized painting”) se verifică în continuare.
 * Când adaugi un obiect obișnuit în grilă, adaugă-i eticheta și aici.
 */
const REGULAR_ITEM_LABELS = [
    '3-seat sofa', 'Loveseat', 'Armchair', 'Coffee table', 'Large TV', 'TV stand', 'Bookshelf', 'Queen mattress', 'King mattress',
    'Bed frame', 'Dresser', 'Nightstand', 'Wardrobe', 'Mirror', 'Refrigerator', 'Washer', 'Dryer', 'Dishwasher', 'Microwave',
    'Stove / oven', 'Dining table', 'Dining chair', 'Bar stool', 'Cabinet', 'Office desk', 'Office chair', 'Filing cabinet', 'Monitor',
    'Small box', 'Medium box', 'Large box', 'Suitcase', 'Bicycle', 'Rug', 'Lamp', 'Large plant', 'Sectional sofa', 'Recliner', 'Ottoman',
    'Futon', 'Small TV', 'Entertainment center', 'Side table', 'Twin / full mattress', 'Bunk bed', 'Crib', 'Chest of drawers', 'Vanity',
    'Chest freezer', 'Mini fridge', 'Kitchen table', 'Treadmill', 'Exercise bike', 'Elliptical', 'Weight set / bench', 'Grill / BBQ',
    'Patio set', 'Lawn mower', 'Tool chest', 'Printer', 'Computer / PC', 'Artwork / framed picture', 'Bag / duffel', 'Storage tote',
    'Kayak / canoe', 'Keyboard (digital piano)', 'Shelving unit', 'Dog house', 'Pet crate / bed', 'Trampoline', 'Kids playset', 'Stroller',
    'High chair', 'Wall-mounted TV', 'Air conditioner', 'Generator', 'Snow blower', 'Guitar / instrument', 'Drum set', 'Chaise lounge',
    'Bean bag', 'Console table', 'Fireplace screen / tools', 'Room divider', 'Bar cart', 'Wine rack', 'Speaker / sound system',
    'Record player / stereo', 'Daybed', 'Toddler bed', 'Changing table', 'Bassinet', 'Toy chest', 'Jewelry armoire', 'Shoe rack',
    'Clothes rack', 'Wardrobe box', 'Crib mattress', 'Kitchen island / cart', 'Bench', 'Pantry cabinet', 'Wine fridge', 'Range hood',
    'Dish pack box', 'Small kitchen appliance', 'Utility sink', 'Dehumidifier / heater', 'Vacuum cleaner', 'Ironing board', 'Ladder',
    'Workbench', 'Garage storage rack', 'Garage cabinet', 'Pressure washer', 'Leaf blower / trimmer', 'Wheelbarrow', 'Tire', 'Power tools',
    'Standing desk', 'L-shaped / corner desk', 'Whiteboard', 'Large bookcase', 'Credenza', 'Outdoor sofa / sectional', 'Patio umbrella',
    'Fire pit', 'Planter / pot', 'Hammock', 'Patio heater', 'Garden bench', 'Smoker', 'Pizza oven', 'Rowing machine', 'Ping-pong table',
    'Foosball / air hockey table', 'Golf bag', 'Skis / snowboard', 'Surfboard / paddleboard', 'Sewing machine', 'Easel', 'Telescope',
    'Amplifier', 'Car seat', 'Play kitchen', 'Dollhouse', 'Kids table and chairs', 'Ride-on toy car', 'Wheelchair', 'Lift chair',
    'Massage table', 'Banker box', 'Projector / screen', 'E-bike', 'Plastic bin', 'Lamp shade'
];

/** Excluderi adăugate după prima pornire: intră și în bazele de date deja completate (INSERT IGNORE, o singură dată). */
const ADDED_EXCLUDE = ['electric piano', 'stage piano', 'safe deposit box', 'small statue', 'small sculpture', 'mini statue'];
/** Cuvinte-cheie adăugate după prima pornire (tablourile / oglinzile supradimensionate scrise de client). */
const ADDED_KEYWORDS = ['oversized painting', 'oversized artwork', 'oversized art', 'oversized mirror', 'oversized picture', 'oversized frame'];

/* --------------------------------------------------------------- text → cuvinte --------------------------------------------------------------- */

// Scrieri diferite ale aceluiași lucru → forma din listă
const NORMALIZE = [
    [/\bsub[\s-]?zero\b/g, 'sub zero'],
    [/\bhot[\s-]?tub(e)?s?\b/g, 'hot tub'],
    [/\bride[\s-]?on\b/g, 'riding'],
    [/\blawn[\s-]?mowers?\b/g, 'lawn mower'],
    [/\bsnow[\s-]?blowers?\b/g, 'snow blower'],
    [/\bx[\s-]?ray\b/g, 'x ray'],
    [/\bping[\s-]?pong\b/g, 'ping pong'],
    [/\bfridges?\b/g, 'refrigerator'],
    [/\bbilliards\b/g, 'billiard'],
    [/\bpooltable\b/g, 'pool table'],
    [/\bgunsafe\b/g, 'gun safe'],
    [/\bpounds?\b|\blbs?\b/g, ' lb ']
];

const STOP = new Set(['and', 'or', 'the', 'a', 'an', 'of', 'with', 'for', 'when', 'removable', 'special', 'crating', 'oversized']);
// Calificativele din paranteze care contează („Pilates Reformer (Commercial)”): restul („when removable”) nu
const QUALIFIERS = new Set(['commercial', 'industrial', 'heavy', 'duty', 'large']);

function singular(w) {
    if (w.length <= 3) return w;
    if (w.endsWith('ves')) return `${w.slice(0, -3)}f`;
    if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
    if (/(sses|xes|zzes|ches|shes)$/.test(w)) return w.slice(0, -2);
    if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
}

const normText = (text) => NORMALIZE.reduce((s, [re, to]) => s.replace(re, to), String(text || '').toLowerCase());
const tokens = (text) =>
    normText(text)
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .map(singular);

/** Bucățile de text în care căutăm (o etichetă de obiect, o propoziție din notițe). */
const segments = (text) => normText(text).split(/[,;.!?\n+|]+|\s-\s/).map((s) => tokens(s)).filter((t) => t.length);

/* --------------------------------------------------------------- lista compilată --------------------------------------------------------------- */

function entryWords(name) {
    const words = tokens(name.replace(/\([^)]*\)/g, ' ')).filter((w) => !STOP.has(w));
    for (const m of name.matchAll(/\(([^)]*)\)/g)) words.push(...tokens(m[1]).filter((w) => QUALIFIERS.has(w)));
    return [...new Set(words)];
}

/** Numele afișat: paranteza rămâne doar dacă e un calificativ („(Commercial)”), nu o notă („(Special Crating)”). */
const displayName = (name) =>
    name.replace(/\s*\(([^)]*)\)/g, (m, inner) => (tokens(inner).some((w) => QUALIFIERS.has(w)) ? m : '')).trim();

function compile(config) {
    return {
        entries: config.items
            .flatMap((c) => c.items.map((name) => ({ name: displayName(name), category: c.category, words: entryWords(name), big: needsBig(name) })))
            .filter((e) => e.words.length),
        keywords: config.keywords.map((k) => ({ name: k.replace(/^./, (c) => c.toUpperCase()), words: tokens(k) })).filter((k) => k.words.length),
        exclude: config.exclude.map((e) => tokens(e)).filter((t) => t.length)
    };
}

/*
 * Lista stă în tabelul `special_items` (se editează direct în baza de date, ex. phpMyAdmin):
 *   kind = 'item'    → un obiect (toate cuvintele lui trebuie să apară), grupat pe `category`
 *   kind = 'keyword' → un cuvânt suficient singur („Piano” prinde orice pian)
 *   kind = 'exclude' → o frază care NU declanșează („digital piano”, „keep it safe”)
 *   active = 0       → rândul e ignorat fără să fie șters
 * La prima pornire tabelul se umple cu lista implicită de mai sus. Schimbările se văd în cel mult un minut.
 */
const CACHE_MS = 60 * 1000;
let cache = null;

export async function setupSpecialItems() {
    await pool.query(`CREATE TABLE IF NOT EXISTS special_items (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        kind ENUM('item','keyword','exclude') NOT NULL DEFAULT 'item',
        category VARCHAR(120) NULL,
        name VARCHAR(120) NOT NULL,
        active TINYINT(1) NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_special_items (kind, name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM special_items');
    if (n > 0) {
        await pool.query('INSERT IGNORE INTO special_items (kind, category, name) VALUES ?', [
            [...ADDED_EXCLUDE.map((name) => ['exclude', null, name]), ...ADDED_KEYWORDS.map((name) => ['keyword', null, name])]
        ]);
        return;
    }
    const rows = [
        ...DEFAULT_SPECIAL_ITEMS.flatMap((c) => c.items.map((name) => ['item', c.category, name.slice(0, 120)])),
        ...[...DEFAULT_KEYWORDS, ...ADDED_KEYWORDS].map((name) => ['keyword', null, name]),
        ...[...DEFAULT_EXCLUDE, ...ADDED_EXCLUDE].map((name) => ['exclude', null, name])
    ];
    await pool.query('INSERT IGNORE INTO special_items (kind, category, name) VALUES ?', [rows]);
    console.log(`[reloq] Lista obiectelor speciale a fost pusă în baza de date (${rows.length} rânduri).`);
}

/** Lista activă din baza de date (cu lista implicită ca rezervă dacă tabelul nu e disponibil). */
async function loadConfig() {
    try {
        const [rows] = await pool.query('SELECT kind, category, name FROM special_items WHERE active = 1 ORDER BY id');
        const items = [];
        for (const r of rows.filter((x) => x.kind === 'item')) {
            const category = r.category || 'Special items';
            let cat = items.find((c) => c.category === category);
            if (!cat) items.push((cat = { category, items: [] }));
            cat.items.push(r.name);
        }
        if (items.length) {
            return {
                items,
                keywords: rows.filter((x) => x.kind === 'keyword').map((x) => x.name),
                exclude: rows.filter((x) => x.kind === 'exclude').map((x) => x.name)
            };
        }
    } catch (err) {
        console.warn(`[reloq] Nu am putut citi special_items: ${err.message}`);
    }
    return { items: DEFAULT_SPECIAL_ITEMS, keywords: [...DEFAULT_KEYWORDS, ...ADDED_KEYWORDS], exclude: [...DEFAULT_EXCLUDE, ...ADDED_EXCLUDE] };
}

async function compiled() {
    if (!cache || Date.now() - cache.at > CACHE_MS) cache = { at: Date.now(), compiled: compile(await loadConfig()) };
    return cache.compiled;
}

/* --------------------------------------------------------------- detectarea --------------------------------------------------------------- */

const MAX_TEXT = 6000;

/** Greutatea scrisă de client („300 lbs”, „a 150kg safe”, „200+ lb”): de la 200 lbs / 91 kg. */
function heavyByWeight(text) {
    const s = String(text || '').toLowerCase().replace(/,(\d{3})/g, '$1');
    for (const m of s.matchAll(/(\d{2,5}(?:\.\d+)?)\s*\+?\s*(lbs?|pounds?|kgs?|kilos?|kilograms?)\b/g)) {
        const n = Number(m[1]);
        if (/^k/.test(m[2]) ? n >= 91 : n >= 200) return true;
    }
    return false;
}

// „Oversized Bedroom Dresser”: cuvântul „oversized” (sau un sinonim) trebuie să apară — „bedroom dresser” e un dulap obișnuit
const BIG_WORDS = new Set(['oversized', 'large', 'big', 'oversize', 'huge', 'giant', 'massive', 'enormous', 'xl', 'xxl']);
const needsBig = (name) => /\boversized?\b/i.test(name);

const windowHas = (seg, words) => {
    const span = words.length + 3;
    for (let i = 0; i < seg.length; i++) {
        if (!words.includes(seg[i])) continue;
        const win = seg.slice(i, i + span);
        if (words.every((w) => win.includes(w))) return true;
    }
    return false;
};

/** Marchează (null) cuvintele din expresiile excluse, ca un cuvânt-cheie din ele să nu mai conteze. */
function mask(seg, exclude) {
    const out = [...seg];
    for (const ex of exclude) {
        for (let i = 0; i + ex.length <= seg.length; i++) {
            if (ex.every((w, k) => seg[i + k] === w)) for (let k = 0; k < ex.length; k++) out[i + k] = null;
        }
    }
    return out;
}
const REGULAR_ITEMS = new Set(REGULAR_ITEM_LABELS.map((l) => tokens(l).join(' ')));
/** Bucata e exact eticheta unui obiect obișnuit, cu sau fără cantitate în față („1×”, „2x”, „3”). */
const isRegularItem = (seg) => {
    let i = seg[0] === 'additional' && seg[1] === 'item' ? 2 : 0; // „Additional items: wine fridge”
    while (i < seg.length && /^\d+x?$/.test(seg[i])) i++;
    return i < seg.length && REGULAR_ITEMS.has(seg.slice(i).join(' '));
};
const hasPhrase = (seg, words) => seg.some((_, i) => words.every((w, k) => seg[i + k] === w));

const ignoreWords = (s) =>
    String(s || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map((w) => w.replace(/s$/, ''));

/**
 * ignore: obiecte pe care clientul le-a scos din listă (ex. „Upright piano”), deși notițele încă le pomenesc.
 * Un obiect găsit e ignorat dacă toate cuvintele lui apar într-unul dintre ele („Piano” ⊂ „Upright piano”).
 */
/** Potrivirea exactă (cu pluraluri / variante): numele obiectelor speciale din text, fără cele ignorate. */
function exactFind(text, { entries, keywords, exclude }, ignore) {
    const found = [];
    const add = (name) => {
        if (!found.some((f) => f.toLowerCase() === name.toLowerCase())) found.push(name);
    };
    const fullMatches = [];
    const keywordHits = [];
    for (const seg of segments(String(text || '').slice(0, MAX_TEXT))) {
        // Un obiect obișnuit ales din grilă („1× Wine fridge”): bucata întreagă e doar eticheta lui → nu e special
        if (isRegularItem(seg)) continue;
        const masked = mask(seg, exclude);
        for (const e of entries) {
            if (windowHas(seg, e.words) && (!e.big || seg.some((w) => BIG_WORDS.has(w)))) {
                fullMatches.push(e);
                add(e.name);
            }
        }
        for (const k of keywords) if (hasPhrase(masked, k.words)) keywordHits.push(k);
    }
    // „Upright Piano” a fost găsit undeva în text: nu mai adăugăm și „Piano” (nici din altă propoziție)
    for (const k of keywordHits) {
        if (!fullMatches.some((e) => k.words.every((w) => e.words.includes(w)))) add(k.name);
    }
    const ignored = (Array.isArray(ignore) ? ignore : []).slice(0, 20).map(ignoreWords).filter((w) => w.length);
    if (!ignored.length) return found;
    return found.filter((name) => {
        const w = ignoreWords(name);
        return !ignored.some((ig) => w.every((x) => ig.includes(x)));
    });
}

/* ------------------------------------------------------- greșeli de scriere („Did you mean…?”) ------------------------------------------------------- */

/** Distanța de editare cu inversarea a două litere vecine („pinao” → „piano” = 1). */
function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        let rowMin = Infinity;
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
            rowMin = Math.min(rowMin, d[i][j]);
        }
        if (rowMin > max) return max + 1;
    }
    return d[a.length][b.length];
}

function vocabularyOf(c) {
    if (c.vocab) return c.vocab;
    const words = new Set();
    for (const e of c.entries) e.words.forEach((w) => w.length >= 4 && words.add(w));
    for (const k of c.keywords) k.words.forEach((w) => w.length >= 4 && words.add(w));
    c.vocab = [...words];
    return c.vocab;
}

/**
 * Cuvântul din listă cel mai apropiat de unul scris greșit (minim 4 litere):
 * o greșeală (literă lipsă / în plus / greșită / două inversate) până la 7 litere, două de la 8 litere în sus.
 */
function closestWord(word, vocab) {
    const max = word.length >= 8 ? 2 : 1;
    let best = null;
    let bestD = max + 1;
    for (const v of vocab) {
        if (max > 1 && v[0] !== word[0]) continue; // la 2 greșeli cerem aceeași primă literă
        const dist = editDistance(word, v, max);
        if (dist > 0 && dist < bestD) {
            best = v;
            bestD = dist;
        }
    }
    return best;
}

function typoSuggestions(text, c, found, ignore) {
    const vocab = vocabularyOf(c);
    const known = new Set(vocab);
    const corrections = new Map(); // cuvântul scris → cuvântul corect
    for (const m of String(text || '').slice(0, MAX_TEXT).matchAll(/[A-Za-z]{4,}/g)) {
        const raw = m[0];
        const low = raw.toLowerCase();
        const w = singular(low);
        // Un cuvânt englezesc real nu e o greșeală (dar „pian”, „tabel”, „saef” nu sunt cuvinte)
        if (known.has(w) || known.has(low) || ENGLISH.has(low) || ENGLISH.has(w) || corrections.has(raw)) continue;
        const fix = closestWord(w, vocab);
        if (fix) corrections.set(raw, fix);
    }
    if (!corrections.size) return [];
    let fixed = String(text || '');
    for (const [raw, fix] of corrections) fixed = fixed.replace(new RegExp(`\\b${raw}\\b`, 'g'), fix);
    const extra = exactFind(fixed, c, ignore).filter((n) => !found.some((f) => f.toLowerCase() === n.toLowerCase()));
    if (!extra.length) return [];
    const out = [];
    for (const [raw, fix] of corrections) {
        const items = extra.filter((n) => ignoreWords(n).includes(fix.replace(/s$/, '')) || tokens(n).includes(fix));
        if (!items.length) continue;
        const suggestion = raw[0] === raw[0].toUpperCase() ? fix[0].toUpperCase() + fix.slice(1) : fix;
        out.push({ typed: raw, suggestion, items });
    }
    return out.slice(0, 5);
}

/**
 * Obiectele speciale din text (etichetele obiectelor alese + notițele clientului).
 * didYouMean: cuvinte scrise probabil greșit care ar fi un obiect special („Harpsichor” → „Harpsichord”).
 * @returns {Promise<{ special: boolean, items: string[], didYouMean: {typed: string, suggestion: string, items: string[]}[] }>}
 */
export async function detectSpecialItems(text, { heavy = false, ignore = [] } = {}) {
    const c = await compiled();
    const found = exactFind(text, c, ignore);
    const didYouMean = typoSuggestions(text, c, found, ignore);
    if (heavy || heavyByWeight(text)) found.push('Item over 200 lbs');
    return { special: found.length > 0, items: found.slice(0, 12), didYouMean };
}
