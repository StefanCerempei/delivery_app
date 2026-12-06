import React from 'react';

/** Semnătura discretă a dezvoltatorului: „Built by webshft”. */
const MadeBy = ({ className = '' }) => (
    <p className={`made-by ${className}`}>
        Built by{' '}
        <a href="https://webshft.online" target="_blank" rel="noopener">
            webshft
        </a>
    </p>
);

export default MadeBy;
