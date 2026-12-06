import React from 'react';

/** Semnătura dezvoltatorului: pastila „Website by webshft ↗”. */
const MadeBy = ({ className = '' }) => (
    <p className={`made-by ${className}`}>
        <a href="https://webshft.online" target="_blank" rel="noopener" aria-label="Website by webshft">
            <span className="made-by-label">Website by</span>
            <span className="made-by-logo" aria-hidden="true">
                web<em>shft</em>
            </span>
            <span className="made-by-arrow" aria-hidden="true">
                ↗
            </span>
        </a>
    </p>
);

export default MadeBy;
