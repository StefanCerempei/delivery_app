import React from 'react';
import { Link } from 'react-router-dom';
import LegalLayout from './LegalLayout';
import { COMPANY } from '../data/company';

// Textul oficial primit de la RELOQ (RELOQ Express – Terms & Conditions).
// La orice schimbare: actualizează și TERMS_VERSION în backend-api/src/routes/orders.js.
const SECTIONS = [
    ['reservations', 'Service Overview & Reservations'],
    ['charges', 'Charges, Estimates & Payment'],
    ['inventory', 'Inventory & Customer Responsibilities'],
    ['specialty-items', 'Specialty & Heavy Items'],
    ['protection', 'Furniture Protection, Packing & Handling'],
    ['access', 'Access, Parking & Property Conditions'],
    ['safety', 'Safety & Right to Refuse or Stop Service'],
    ['cancellations', 'Cancellations & Rescheduling'],
    ['prohibited-items', 'Prohibited & Restricted Items'],
    ['claims', 'Claims, Existing Damage & Customer Property'],
    ['agreement', 'Customer Agreement & Contact']
];

const TermsOfService = () => (
    <LegalLayout title="RELOQ Express – Terms & Conditions" sections={SECTIONS} effectiveDate={COMPANY.termsEffectiveDate}>
        <p className="legal-lead">
            Please review these Terms &amp; Conditions before placing a reservation through app.reloqmove.com. By
            submitting a reservation or using RELOQ Express, you acknowledge that you have read, understood, and agree to
            these terms.
        </p>

        <section id="reservations">
            <h2>1. Service Overview &amp; Reservations</h2>
            <p>
                RELOQ Express provides on-demand and scheduled moving, transportation, furniture pickup and delivery, and
                related handling services, subject to the options and service details made available in the app.
            </p>
            <p>
                A reservation is subject to availability and is considered confirmed only after the booking process is
                completed and confirmation is issued by RELOQ. The customer is responsible for reviewing the selected
                service, crew and vehicle option, pickup and delivery details, and all information displayed before
                confirming the reservation.
            </p>
            <p>
                Any arrival or delivery time shown in the app is an estimated service window unless RELOQ expressly
                confirms a guaranteed appointment. Traffic, weather, access conditions, prior service duration, and other
                circumstances outside RELOQ’s reasonable control may affect arrival or completion times.
            </p>
        </section>

        <section id="charges">
            <h2>2. Charges, Estimates &amp; Payment</h2>
            <p>
                The applicable charges and payment amounts for the selected service are presented in the RELOQ Express
                app during the booking process. These Terms &amp; Conditions do not establish or list service rates. The
                amounts and payment schedule displayed in the app at the time of booking govern the reservation, subject
                to any changes permitted under these terms.
            </p>
            <p>
                Certain charges may be collected when the reservation is placed to secure the service. Any variable labor
                or time-based charges, where applicable, are determined from the actual service time and are collected in
                accordance with the payment authorization provided during booking.
            </p>
            <p>
                Any labor duration, service duration, or total shown before completion is an estimate unless expressly
                identified as a guaranteed fixed amount. Actual time may vary based on the inventory, access, carrying
                distance, stairs, elevators, waiting, customer instructions, and other conditions encountered during the
                service.
            </p>
            <p>
                By placing a reservation, the customer authorizes RELOQ to process the applicable booking and
                post-service charges using the payment method authorized during checkout. The customer is responsible for
                ensuring that the payment method is valid and has sufficient available funds.
            </p>
        </section>

        <section id="inventory">
            <h2>3. Inventory &amp; Customer Responsibilities</h2>
            <p>
                The customer must provide complete and accurate information about all items to be moved, including item
                descriptions, quantities, approximate dimensions or sizes, pickup and delivery addresses, floor levels,
                stairs, elevators, carrying distances, parking arrangements, and any special access requirements.
            </p>
            <p>
                The customer must disclose any changes to the inventory, addresses, service requirements, or access
                conditions before the service begins. Additional items, inaccurate or incomplete information, or changes
                to the reservation may require a different crew or vehicle, additional time, a revised service
                arrangement, or additional charges. Any material change will be communicated to the customer before
                proceeding whenever reasonably possible.
            </p>
            <p>
                The customer must ensure that the items are ready for service at the scheduled time, unless packing or
                preparation services have been arranged. Personal belongings should be packed securely, and loose or
                fragile contents should be properly protected. RELOQ is not responsible for damage resulting from
                inadequate customer packing or from items left unsecured inside furniture, containers, or boxes.
            </p>
        </section>

        <section id="specialty-items">
            <h2>4. Specialty &amp; Heavy Items</h2>
            <p>
                Pianos, gun safes, appliances, exercise equipment, unusually bulky or fragile items, and any individual
                item weighing more than 200 pounds must be disclosed at the time of booking and approved by a RELOQ
                representative.
            </p>
            <p>
                These items may require additional personnel, equipment, preparation, or special handling arrangements.
                RELOQ may decline to transport an item that was not disclosed, was inaccurately described, or cannot be
                handled safely with the crew, vehicle, and equipment assigned to the reservation. Where safe and
                practical, RELOQ may continue with the remaining approved items.
            </p>
        </section>

        <section id="protection">
            <h2>5. Furniture Protection, Packing &amp; Handling</h2>
            <p>
                Standard furniture protection materials, including moving blankets, stretch wrap, moving tape, and
                mattress covers, are provided as part of the standard service where appropriate. Regular furniture
                disassembly and reassembly are included when reasonably necessary for the move and when the item can be
                safely handled.
            </p>
            <p>
                Packing of household goods, custom crating, specialty protection, or services requiring additional
                materials, equipment, or arrangements are not included unless specifically selected or confirmed with
                RELOQ.
            </p>
            <p>
                Customers are responsible for removing or securing personal belongings, valuables, cash, jewelry,
                medications, important documents, and fragile contents before furniture is handled. RELOQ may decline to
                disassemble or move an item if its condition, construction, or contents create an unreasonable risk of
                damage or injury.
            </p>
        </section>

        <section id="access">
            <h2>6. Access, Parking &amp; Property Conditions</h2>
            <p>
                The customer is responsible for arranging lawful and suitable parking and ensuring that RELOQ personnel
                have timely access to the pickup and delivery locations, including any required building permissions,
                loading dock reservations, elevator reservations, certificates of insurance, or access codes.
            </p>
            <p>
                Any parking fees, permits, building charges, or third-party fees are the customer’s responsibility unless
                otherwise agreed in writing. The customer must advise RELOQ in advance of restricted access, narrow
                hallways, low-clearance areas, long carries, stairs, elevator limitations, or other conditions that may
                affect the service.
            </p>
            <p>
                Delays caused by unavailable parking, restricted access, building rules, customer readiness, or other
                conditions outside RELOQ’s control may extend the service time and may affect the final charges where
                time-based billing applies.
            </p>
        </section>

        <section id="safety">
            <h2>7. Safety &amp; Right to Refuse or Stop Service</h2>
            <p>
                RELOQ may refuse to handle an item or may pause, stop, or cancel all or part of a service if, in its
                reasonable judgment, the work presents an unsafe condition or cannot be completed safely. This includes
                unsafe property conditions, inaccessible routes, unsuitable items, hazardous materials, aggressive
                behavior, uncontrolled pets, or other circumstances that may endanger people or property.
            </p>
            <p>
                If a service is stopped or canceled for safety reasons, prepaid charges will be handled in accordance
                with the applicable booking terms displayed in the app. Charges for services already performed and any
                non-refundable charges identified during checkout may remain payable. Any eligible unused prepaid amount
                will be refunded.
            </p>
        </section>

        <section id="cancellations">
            <h2>8. Cancellations &amp; Rescheduling</h2>
            <p>
                Cancellation requests must be submitted through the RELOQ Express app or communicated directly to RELOQ.
                The cancellation policy and any applicable cancellation charges depend on how far in advance the request
                is received and are presented during the booking process. Any eligible refund will be processed to the
                original payment method, subject to the payment provider’s processing time.
            </p>
            <p>
                Rescheduling requests are subject to availability and RELOQ’s approval. Changes to the service date,
                time, addresses, inventory, crew, vehicle, or other reservation details may affect availability and
                charges. Any revised service details or charges will be communicated before the change is confirmed.
            </p>
            <p>
                Failure to provide access, failure to be present or reachable when required, or failure to have the items
                ready may be treated as a customer-requested cancellation or delay, as applicable under the booking
                terms.
            </p>
        </section>

        <section id="prohibited-items">
            <h2>9. Prohibited &amp; Restricted Items</h2>
            <p>
                Unless RELOQ has expressly agreed in advance, customers must not include hazardous, illegal, explosive,
                flammable, corrosive, perishable, or otherwise unsafe materials in a shipment. This includes fuel, propane
                cylinders, chemicals, paint, firearms or ammunition, and other regulated or dangerous goods.
            </p>
            <p>
                Customers must identify any item that may require special authorization, handling, or transportation
                arrangements. RELOQ may refuse any item that is prohibited by law, presents a safety risk, or is outside
                the scope of the selected service.
            </p>
        </section>

        <section id="claims">
            <h2>10. Claims, Existing Damage &amp; Customer Property</h2>
            <p>
                The customer should identify and document any pre-existing damage or unusual condition before the crew
                handles an item. The customer or an authorized adult representative should be available to review the
                service and note any visible concerns as soon as reasonably possible after completion.
            </p>
            <p>
                Any claim relating to loss or damage should be reported to RELOQ promptly, with a description of the item
                and issue and supporting photographs or other relevant information. All claims are subject to the
                applicable service agreement, valuation or protection selection, and governing law. Nothing in these
                Terms &amp; Conditions is intended to waive rights that cannot legally be waived.
            </p>
        </section>

        <section id="agreement">
            <h2>11. Customer Agreement &amp; Contact</h2>
            <p>
                By completing a reservation, the customer confirms that the information provided is accurate, has
                reviewed the selected service and the charges presented in the app, and agrees to these Terms &amp;
                Conditions. The customer also authorizes RELOQ to collect applicable charges in accordance with the
                booking details and payment authorization.
            </p>
            <p>
                If any provision of these Terms &amp; Conditions is found unenforceable, the remaining provisions will
                continue to apply to the extent permitted by law. RELOQ may update these Terms &amp; Conditions from time
                to time; the version presented to the customer during booking will apply to that reservation unless
                otherwise required by law.
            </p>
            <p>
                For questions or assistance regarding a reservation, please contact RELOQ Moving Services through the
                contact information provided in the app or at{' '}
                <a href="https://reloqmove.com" target="_blank" rel="noopener noreferrer">
                    reloqmove.com
                </a>
                . See also our <Link to="/privacy">Privacy Policy</Link>.
            </p>
        </section>
    </LegalLayout>
);

export default TermsOfService;
