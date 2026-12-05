import React from 'react';

// Insignele firmei (asociații, acreditări, premii), afișate sub adrese la primul pas.
// Al treilea câmp (opțional): linkul spre profilul / certificatul oficial.
const BADGES = [
    ['best-of-2026', 'Best of 2026 — BusinessRate award winner', 'https://businessrate.com/report/5519825?geocatSerial=1437494903'],
    ['bbb', 'Better Business Bureau — A+ accredited business', 'https://www.bbb.org/us/ma/ashland/profile/movers/reloq-moving-services-0021-562329'],
    ['moving-authority', 'Moving Authority', 'https://www.movingauthority.com/best-movers/Massachusetts/Ashland/reloq-moving-services/'],
    ['amsa-promover', 'American Moving & Storage Association — Certified ProMover'],
    ['massachusetts-movers', 'Massachusetts Movers Association — member', 'https://www.massmovers.org/united-states/ashland/movers/reloq-moving-services'],
    ['promove', 'ProMove Business Rate — 5 stars']
];

const TrustBadges = () => (
    <div className="trust-badges" aria-label="Accreditations and awards">
        {BADGES.map(([file, alt, href]) => {
            const img = <img src={`/badges/${file}.webp?v=2`} alt={alt} title={alt} loading="lazy" decoding="async" />;
            return href ? (
                <a key={file} href={href} target="_blank" rel="noopener noreferrer" className="trust-badge-link">
                    {img}
                </a>
            ) : (
                <React.Fragment key={file}>{img}</React.Fragment>
            );
        })}
    </div>
);

export default TrustBadges;
