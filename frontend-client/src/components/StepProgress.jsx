import React from 'react';
import { useBooking } from '../context/BookingContext';
import Logo from './Logo';
import { AccountChip } from './MapPreview';

const NORMAL_LABELS = ['Route', 'Items', 'Vehicle', 'Schedule', 'Payment'];
// Cererea specială: fără vehicul (îl alege dispecerul) și fără plată acum
const SPECIAL_LABELS = ['Route', 'Items', 'Items', 'Schedule', 'Request'];

const StepProgress = () => {
    const { currentStep, prevStep, bookingData } = useBooking();
    const special = Boolean(bookingData.special);
    const STEP_LABELS = special ? SPECIAL_LABELS : NORMAL_LABELS;
    // Pasul înapoi sare peste „Vehicle” la cererile speciale
    const backLabel = STEP_LABELS[special && currentStep === 4 ? 1 : currentStep - 2];
    // Fără pasul „Vehicle” (Same-building moving labor / cerere specială): 4 pași în loc de 5
    const noVehicle = special || Boolean(bookingData.sameBuilding);
    const steps = noVehicle ? [1, 2, 4, 5] : [1, 2, 3, 4, 5];
    const shownStep = Math.max(1, steps.indexOf(currentStep) + 1 || currentStep);
    const backText = bookingData.sameBuilding && !special && currentStep === 4 ? 'Items' : backLabel;

    return (
        <div className="lugg-header">
            <div className="lugg-header-top">
                {currentStep > 1 ? (
                    <button
                        type="button"
                        className="step-back-btn"
                        onClick={prevStep}
                        aria-label={`Back to ${backText}`}
                    >
                        <span className="step-back-icon" aria-hidden="true">
                            <svg viewBox="0 0 20 20" width="16" height="16" fill="none">
                                <path d="M12.5 4.5 7 10l5.5 5.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                        </span>
                        <span className="step-back-text">
                            <span>Back</span>
                            <small>{backText}</small>
                        </span>
                    </button>
                ) : (
                    <div className="brand-mark">
                        <Logo height={26} />
                    </div>
                )}

                <span className="step-header-right">
                    {/* Pe telefon harta (cu butonul de cont) e doar la pasul 1: de la pasul 2 contul e aici */}
                    {currentStep > 1 && (
                        <span className="header-account">
                            <AccountChip />
                        </span>
                    )}
                <span className="step-counter">
                    <span className="step-counter-label">{STEP_LABELS[currentStep - 1]} • </span>
                    {shownStep}/{steps.length}
                </span>
                </span>
            </div>

            <div className="progress-segments">
                {steps.map((step) => (
                    <div
                        key={step}
                        className={`progress-segment ${
                            step < currentStep ? 'completed' : step === currentStep ? 'active' : ''
                        }`}
                    />
                ))}
            </div>
        </div>
    );
};

export default StepProgress;