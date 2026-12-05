import React from 'react';

// Insignele firmei (asociații, acreditări, premii), afișate sub adrese la primul pas
const BADGES = [
    ['best-of-2026', 'Best of 2026 — BusinessRate award winner'],
    ['bbb', 'Better Business Bureau'],
    ['moving-authority', 'Moving Authority Association'],
    ['amsa-promover', 'American Moving & Storage Association — Certified ProMover'],
    ['massachusetts-movers', 'Massachusetts Movers Association'],
    ['promove', 'ProMove Business Rate — 5 stars']
];

const TrustBadges = () => (
    <div className="trust-badges" aria-label="Accreditations and awards">
        {BADGES.map(([file, alt]) => (
            <img key={file} src={`/badges/${file}.webp?v=2`} alt={alt} title={alt} loading="lazy" decoding="async" />
        ))}
    </div>
);

export default TrustBadges;
