import React, { lazy, Suspense, useEffect } from 'react';
import { useBooking } from '../context/BookingContext';
import MapPreview from '../components/MapPreview';
import StepProgress from '../components/StepProgress';
import Step1Route from '../features/booking/Step1Route';
// Pașii 2–5 (inclusiv Stripe) se descarcă după ce pagina a pornit, ca primul ecran să apară mai repede
const loadStep2 = () => import('../features/booking/Step2Vehicle');
const loadStep3 = () => import('../features/booking/Step3Time');
const loadStep4 = () => import('../features/booking/Step4Items');
const loadStep5 = () => import('../features/booking/Step5Pay');
const loadSuccess = () => import('../features/booking/BookingSuccess');
const Step2Vehicle = lazy(loadStep2);
const Step3Time = lazy(loadStep3);
const Step4Items = lazy(loadStep4);
const Step5Pay = lazy(loadStep5);
const BookingSuccess = lazy(loadSuccess);
import './BookingPage.css';

const BookingPage = () => {
    const { currentStep, completedOrder, paymentReturn, pinMode } = useBooking();

    // Când browserul e liber, descarcă în fundal ceilalți pași, ca trecerea la pasul următor să fie instantă
    useEffect(() => {
        // Pasul 5 (cu Stripe) nu se descarcă pe primul ecran — vezi efectul de mai jos
        const prefetch = () => [loadStep4, loadStep2, loadStep3, loadSuccess].forEach((load) => load().catch(() => {}));
        if ('requestIdleCallback' in window) {
            const id = window.requestIdleCallback(prefetch, { timeout: 4000 });
            return () => window.cancelIdleCallback(id);
        }
        const t = setTimeout(prefetch, 2500);
        return () => clearTimeout(t);
    }, []);

    // Plata (Stripe) se pregătește în fundal de la pasul 3, ca pasul 5 să se deschidă instant
    useEffect(() => {
        if (currentStep >= 3) loadStep5().catch(() => {});
    }, [currentStep]);

    const renderStep = () => {
        if (paymentReturn === 'checking') {
            return <div className="account-gate-card is-loading">Confirming your payment…</div>;
        }
        if (completedOrder) {
            return <BookingSuccess />;
        }

        switch (currentStep) {
            case 1:
                return <Step1Route />;
            case 2:
                return <Step4Items />;
            case 3:
                return <Step2Vehicle />;
            case 4:
                return <Step3Time />;
            case 5:
                return <Step5Pay />;
            default:
                return <Step1Route />;
        }
    };

    return (
        <main className={`booking-layout ${pinMode ? 'pin-active' : ''} ${currentStep > 1 || completedOrder ? 'past-route' : ''}`}>
            {/* Pe telefon harta se mărește (~75% din ecran) cât timp clientul pune pinul */}
            <div className={`map-container ${pinMode ? 'pin-mode' : ''}`}>
                <MapPreview />
            </div>

            <aside className="wizard-container">
                {!completedOrder && <StepProgress />}
                <div className="wizard-content">
                    <Suspense fallback={null}>{renderStep()}</Suspense>
                </div>
            </aside>
        </main>
    );
};

export default BookingPage;