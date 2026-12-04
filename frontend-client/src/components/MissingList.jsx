import React from 'react';

/** Ce n-a fost completat încă (afișat când clientul apasă butonul de continuare). */
const MissingList = ({ items, title = 'Please fill in:' }) =>
    items?.length ? (
        <div className="missing-list" role="alert">
            <strong>{title}</strong>
            <ul>
                {items.map((m) => (
                    <li key={m}>{m}</li>
                ))}
            </ul>
        </div>
    ) : null;

export default MissingList;
