// Google Ads (gtag.js) — doar pe paginile pentru clienți, nu în dispecerat / panoul șoferilor.
// Scriptul se încarcă după ce pagina a pornit, ca să nu încetinească primul ecran.
export const GOOGLE_ADS_ID = 'AW-11486469233';
// Eticheta conversiei „rezervare” din Google Ads (Goals → Conversions → tag setup → „send_to”: AW-…/ETICHETA).
// Goală = conversia nu se trimite (se măsoară doar vizitele).
export const GOOGLE_ADS_BOOKING_LABEL = '';

const PRIVATE = /^\/(admin|driver|job)(\/|$)/;

function gtag() {
    window.dataLayer.push(arguments); // gtag.js cere obiectul `arguments`
}

export function initAnalytics() {
    if (typeof window === 'undefined' || window.gtag || PRIVATE.test(window.location.pathname)) return;
    // Global Privacy Control (opt-out din browser): nu încărcăm deloc tag-ul de reclame
    if (navigator.globalPrivacyControl === true) return;
    window.dataLayer = window.dataLayer || [];
    window.gtag = gtag;
    gtag('js', new Date());
    gtag('config', GOOGLE_ADS_ID);
    const load = () => {
        const s = document.createElement('script');
        s.async = true;
        s.src = `https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`;
        document.head.appendChild(s);
    };
    if (document.readyState === 'complete') setTimeout(load, 0);
    else window.addEventListener('load', () => setTimeout(load, 0), { once: true });
}

/** Conversia „rezervare plasată” (o singură dată pe comandă). */
export function trackBookingConversion(order) {
    if (!GOOGLE_ADS_BOOKING_LABEL || !window.gtag || !order?.id) return;
    const key = `reloq_conv_${order.id}`;
    try {
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, '1');
    } catch {
        /* fără localStorage: trimitem oricum */
    }
    window.gtag('event', 'conversion', {
        send_to: `${GOOGLE_ADS_ID}/${GOOGLE_ADS_BOOKING_LABEL}`,
        value: Number(order.totalAmount) || 0,
        currency: 'USD',
        transaction_id: order.id
    });
}
