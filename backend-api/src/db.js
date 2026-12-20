import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { config } from './config.js';

export const pool = mysql.createPool({
    ...config.db,
    waitForConnections: true,
    connectionLimit: 10,
    charset: 'utf8mb4',
    timezone: 'Z',
    decimalNumbers: true
});

const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');

/** Creează tabelele dacă nu există și contul de dispecer, dacă e configurat. */
export async function migrate() {
    const sql = await fs.readFile(schemaPath, 'utf8');
    const statements = sql
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
        .filter(Boolean);

    for (const statement of statements) {
        await pool.query(statement);
    }

    await addColumnIfMissing('users', 'age_confirmed_at', 'DATETIME NULL AFTER role');
    await addColumnIfMissing('users', 'email_verified_at', 'DATETIME NULL AFTER age_confirmed_at');
    await addColumnIfMissing('users', 'password_changed_at', 'DATETIME NULL AFTER email_verified_at');
    await addColumnIfMissing('users', 'session_version', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER password_changed_at');
    await addColumnIfMissing('users', 'deleted_at', 'DATETIME NULL AFTER session_version');
    // Echipa dispeceratului: owner (tot) / dispatcher (fără tarife, venituri, rambursări, echipă) / disabled
    await addColumnIfMissing('users', 'staff_role', 'VARCHAR(20) NULL AFTER role');
    // Fișa clientului în dispecerat: note interne și etichete (VIP, Commercial…)
    await addColumnIfMissing('users', 'crm_notes', 'TEXT NULL AFTER deleted_at');
    await addColumnIfMissing('users', 'crm_tags', 'VARCHAR(300) NULL AFTER crm_notes');
    await pool.query("UPDATE users SET staff_role = 'owner' WHERE role = 'admin' AND staff_role IS NULL");
    await addColumnIfMissing('users', 'stripe_customer_id', 'VARCHAR(64) NULL AFTER deleted_at');
    await addColumnIfMissing('orders', 'paid_at', 'DATETIME NULL AFTER card_last4');
    await addColumnIfMissing('orders', 'payment_method', 'VARCHAR(20) NULL AFTER paid_at');
    await addColumnIfMissing('orders', 'paypal_order_id', 'VARCHAR(64) NULL AFTER payment_method');
    await addColumnIfMissing('orders', 'paypal_capture_id', 'VARCHAR(64) NULL AFTER paypal_order_id');
    await addColumnIfMissing('orders', 'pricing_version', 'TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER currency');
    await addColumnIfMissing('orders', 'outbound_mins', 'INT UNSIGNED NULL AFTER pricing_version');
    await addColumnIfMissing('orders', 'return_mins', 'INT UNSIGNED NULL AFTER outbound_mins');
    await addColumnIfMissing('orders', 'labor_cents_per_min', 'INT UNSIGNED NULL AFTER return_mins');
    await addColumnIfMissing('orders', 'driver_id', 'INT UNSIGNED NULL AFTER labor_cents_per_min');
    await addColumnIfMissing('orders', 'driver_notified_at', 'DATETIME NULL AFTER driver_id');
    // Linkul de job al șoferului (fără cont) și momentele raportate de el
    await addColumnIfMissing('orders', 'driver_token', 'CHAR(43) NULL AFTER driver_notified_at');
    await addColumnIfMissing('orders', 'en_route_at', 'DATETIME NULL AFTER driver_token');
    await addColumnIfMissing('orders', 'arrived_at', 'DATETIME NULL AFTER en_route_at');
    await addColumnIfMissing('orders', 'completed_at', 'DATETIME NULL AFTER arrived_at');
    // Note interne ale dispecerului (apar și în emailul șoferului)
    await addColumnIfMissing('orders', 'dispatch_notes', 'TEXT NULL AFTER completed_at');
    // Detaliile locațiilor (apartament, etaj, lift, acces), JSON
    await addColumnIfMissing('orders', 'pickup_details', 'TEXT NULL AFTER pickup_lng');
    await addColumnIfMissing('orders', 'dropoff_details', 'TEXT NULL AFTER dropoff_lng');
    // Conturile șoferilor: sesiunile se revocă crescând versiunea (ex. la arhivare)
    await addColumnIfMissing('drivers', 'session_version', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER active');
    await addColumnIfMissing('drivers', 'last_login_at', 'DATETIME NULL AFTER session_version');
    // Parola șoferului, setată de dispecer (bcrypt)
    await addColumnIfMissing('drivers', 'password_hash', 'VARCHAR(255) NULL AFTER email');
    // Cronometrul manoperei: pauzele nu se taxează; dispecerul poate corecta minutele
    await addColumnIfMissing('orders', 'labor_paused_at', 'DATETIME NULL AFTER completed_at');
    await addColumnIfMissing('orders', 'labor_paused_secs', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER labor_paused_at');
    await addColumnIfMissing('orders', 'labor_minutes_override', 'INT UNSIGNED NULL AFTER labor_paused_secs');
    // Plata manoperei după job
    await addColumnIfMissing('orders', 'labor_status', "VARCHAR(20) NOT NULL DEFAULT 'none' AFTER labor_minutes_override");
    await addColumnIfMissing('orders', 'labor_cents', 'INT UNSIGNED NULL AFTER labor_status');
    await addColumnIfMissing('orders', 'labor_requested_at', 'DATETIME NULL AFTER labor_cents');
    await addColumnIfMissing('orders', 'labor_paid_at', 'DATETIME NULL AFTER labor_requested_at');
    await addColumnIfMissing('orders', 'labor_payment_method', 'VARCHAR(20) NULL AFTER labor_paid_at');
    await addColumnIfMissing('orders', 'labor_payment_intent_id', 'VARCHAR(255) NULL AFTER labor_payment_method');
    // Cardul de la rezervare, salvat la Stripe (cu acordul clientului) pentru plata manoperei după job
    await addColumnIfMissing('orders', 'card_on_file_pm', 'VARCHAR(255) NULL');
    await addColumnIfMissing('orders', 'card_on_file_customer', 'VARCHAR(255) NULL');
    await addColumnIfMissing('orders', 'card_brand', 'VARCHAR(30) NULL');
    // Șoferul a ales „clientul plătește mai târziu” (link): poate închide jobul fără plată pe loc
    await addColumnIfMissing('orders', 'labor_choice', 'VARCHAR(20) NULL');
    // Cod de discount: total_cents e deja redus; discount_cents = cât s-a scăzut
    await addColumnIfMissing('orders', 'discount_code', 'VARCHAR(40) NULL AFTER total_cents');
    await addColumnIfMissing('orders', 'discount_percent', 'TINYINT UNSIGNED NULL AFTER discount_code');
    await addColumnIfMissing('orders', 'discount_cents', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER discount_percent');
    // De unde vine ruta folosită la preț (audit): 'osrm' sau 'estimate' (doar în teste)
    await addColumnIfMissing('orders', 'route_source', 'VARCHAR(20) NULL AFTER duration_mins');
    // Acceptarea termenilor la rezervare (specificația 11.2): când și ce versiune
    await addColumnIfMissing('orders', 'terms_accepted_at', 'DATETIME NULL AFTER discount_cents');
    // Perioada unui cod de discount (YYYY-MM-DD, fusul firmei, inclusiv); NULL = fără limită
    await addColumnIfMissing('discount_codes', 'starts_on', 'CHAR(10) NULL AFTER note');
    await addColumnIfMissing('discount_codes', 'ends_on', 'CHAR(10) NULL AFTER starts_on');
    await addColumnIfMissing('orders', 'terms_version', 'VARCHAR(20) NULL AFTER terms_accepted_at');
    // Comenzi create de dispecer (telefon): cine a creat-o și linkul de plată Stripe trimis clientului
    await addColumnIfMissing('orders', 'created_by', 'VARCHAR(120) NULL AFTER terms_version');
    await addColumnIfMissing('orders', 'checkout_session_id', 'VARCHAR(255) NULL AFTER created_by');
    await addColumnIfMissing('orders', 'payment_link_url', 'TEXT NULL AFTER checkout_session_id');
    await addColumnIfMissing('orders', 'payment_link_expires_at', 'DATETIME NULL AFTER payment_link_url');
    // Linkul de plată RELOQ (/pay/<token>): nu expiră; la fiecare deschidere dă o sesiune Stripe valabilă
    await addColumnIfMissing('orders', 'pay_token', 'CHAR(32) NULL AFTER payment_link_expires_at');
    // Chitanța finală (client) + PDF-ul oficial (firmă) trimise o singură dată
    await addColumnIfMissing('orders', 'receipt_sent_at', 'DATETIME NULL AFTER payment_link_expires_at');
    // Rezervări neterminate: emailul de recuperare trimis / lead închis de dispecer
    await addColumnIfMissing('orders', 'recovery_sent_at', 'DATETIME NULL AFTER receipt_sent_at');
    // Emailul „Rate us” după job (o singură dată)
    await addColumnIfMissing('orders', 'review_requested_at', 'DATETIME NULL AFTER recovery_sent_at');
    await addColumnIfMissing('orders', 'lead_dismissed_at', 'DATETIME NULL AFTER recovery_sent_at');
    // „Special Item Moving”: cerere fără plată → dispecerul sună, pune un preț fix și trimite linkul de plată
    await addColumnIfMissing('orders', 'special_request', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER lead_dismissed_at');
    await addColumnIfMissing('orders', 'special_items', 'VARCHAR(1000) NULL AFTER special_request');
    // Mutare în aceeași clădire (o singură adresă, echipa Van – Team)
    await addColumnIfMissing('orders', 'same_building', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER special_items');
    await addColumnIfMissing('orders', 'special_quote_cents', 'INT NULL AFTER special_items');
    await addColumnIfMissing('orders', 'special_quoted_at', 'DATETIME NULL AFTER special_quote_cents');
    await addColumnIfMissing('orders', 'special_no_photos', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER special_quoted_at');
    // Cum plătește clientul prețul fix: link (online, înainte) · cash (în ziua mutării) · after (după job)
    await addColumnIfMissing('orders', 'special_payment', 'VARCHAR(10) NULL AFTER special_no_photos');
    // Servicii suplimentare adăugate de șofer după job (JSON: [{ name, note, cents }]), plătite odată cu manopera
    await addColumnIfMissing('orders', 'labor_extras', 'TEXT NULL');
    // Tarifele editabile (JSON) nu încap în 255 de caractere
    const [[vcol]] = await pool.query(
        "SELECT DATA_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_settings' AND COLUMN_NAME = 'value'"
    );
    if (vcol && vcol.t !== 'text') await pool.query('ALTER TABLE app_settings MODIFY value TEXT NOT NULL');
    await addIndexIfMissing('orders', 'uq_orders_driver_token', 'UNIQUE KEY uq_orders_driver_token (driver_token)');
    await addIndexIfMissing('orders', 'idx_orders_scheduled', 'KEY idx_orders_scheduled (scheduled_for)');
    await ensureStatusEnum();
    await ensureAdmin();
    // Lista obiectelor speciale stă în tabelul special_items (se editează direct în baza de date)
    const { setupSpecialItems } = await import('./specialItems.js');
    await setupSpecialItems();
}

/** Adaugă statusul 'confirmed' în ENUM-ul comenzilor, dacă lipsește (baze create înainte). */
async function ensureStatusEnum() {
    const [rows] = await pool.query(
        "SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'status'"
    );
    if (rows[0] && !/'confirmed'/.test(rows[0].t)) {
        await pool.query(
            "ALTER TABLE orders MODIFY status ENUM('pending_payment','confirmed','paid','en_route','completed','cancelled') NOT NULL DEFAULT 'pending_payment'"
        );
        console.log('[reloq] Status „confirmed” adăugat în comenzi.');
    }
}

/** Migrare simplă pentru baze create înainte de o coloană nouă. */
async function addColumnIfMissing(table, column, definition) {
    const [rows] = await pool.query(
        'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [table, column]
    );
    if (rows.length === 0) {
        await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
        console.log(`[reloq] Coloană adăugată: ${table}.${column}`);
    }
}

async function addIndexIfMissing(table, index, definition) {
    const [rows] = await pool.query(
        'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
        [table, index]
    );
    if (rows.length === 0) {
        await pool.query(`ALTER TABLE \`${table}\` ADD ${definition}`);
        console.log(`[reloq] Index adăugat: ${table}.${index}`);
    }
}

async function ensureAdmin() {
    const [admins] = await pool.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
    if (admins.length > 0) return;

    if (!config.adminEmail || !config.adminPassword) {
        console.warn('[reloq] Nu există niciun cont de dispecer. Setează ADMIN_EMAIL și ADMIN_PASSWORD și repornește.');
        return;
    }
    if (config.adminPassword.length < 10) {
        console.warn('[reloq] ADMIN_PASSWORD trebuie să aibă minim 10 caractere. Contul de dispecer NU a fost creat.');
        return;
    }

    const hash = await bcrypt.hash(config.adminPassword, 12);
    await pool.query(
        `INSERT INTO users (email, password_hash, full_name, role)
         VALUES (?, ?, 'RELOQ Dispatcher', 'admin')
         ON DUPLICATE KEY UPDATE role = 'admin', password_hash = VALUES(password_hash)`,
        [config.adminEmail, hash]
    );
    console.log(`[reloq] Cont de dispecer creat: ${config.adminEmail}`);
}
