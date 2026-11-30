import { medicinePaymentMessages } from './medicine-payment-messages.js'
import { purchasingMessages } from './purchasing-messages.js'
import { prescriptionShoppingMessages } from './prescription-shopping-messages.js'
import { adminMedicineMessages } from './admin-medicine-messages.js'
import { adminOrderMessages } from './admin-order-messages.js'
import { marketplacePolishMessages } from './marketplace-polish-messages.js'
import { prescriptionSyncMessages } from './prescription-sync-messages.js'
export const marketplaceMessages = {
  en: {
    ...medicinePaymentMessages.en,
    recoverOrder: 'Recover confirmed order',
    recoverOrderHint: 'Check the original checkout key with the server. If an order exists, remove its purchased quantities from this cart once and open the order. This does not place another order.',
    recoveryNotFound: 'No committed order is visible yet. The original request may still be in progress. Your cart and checkout block are unchanged; try again later.',
    recoveryFailed: 'The order could not be safely recovered. Your checkout remains blocked. Check your connection and try again.',
    completeAppointment: 'Complete appointment', finishConsultationQuestion: 'Finish consultation?',
    finishConsultationWarning: 'Finishing will complete this appointment and lock the consultation notes, prescription and follow-up details from further editing.',
    cancelAction: 'Cancel', pleaseWait: 'Please wait…', finishConsultationAction: 'Finish consultation',
    ...marketplacePolishMessages.en,
    ...prescriptionSyncMessages.en,
    ...purchasingMessages.en,
    ...prescriptionShoppingMessages.en,
    ...adminMedicineMessages.en,
    ...adminOrderMessages.en,
    title: 'Demo medicine marketplace', medicines: 'Medicines', disclaimer: 'College project simulation. Fictional products only. Razorpay Test Mode only. No real dispensing or delivery. Descriptions are not medical advice.',
    search: 'Search name or manufacturer', searchButton: 'Search', category: 'Category', classification: 'Prescription class', stock: 'Stock availability', all: 'All',
    otc: 'OTC · no prescription required', prescription_only: 'Prescription required', inStock: 'In stock', outOfStock: 'Out of stock',
    loading: 'Loading medicines…', error: 'We could not load this information. Please try again.', empty: 'No medicines match these filters.', retry: 'Try again',
    previous: 'Previous', next: 'Next', pagination: 'Medicine pagination', results: '{{count}} medicines', details: 'View medicine', back: 'Back to medicines',
    unavailable: 'Medicine unavailable', notFound: 'This medicine is missing or inactive.', image: 'Product illustration for {{name}}', fallback: 'Product illustration unavailable',
    manufacturer: 'Manufacturer', strength: 'Strength', dosageForm: 'Dosage form', sellingUnit: 'Selling unit', price: 'Price per unit', description: 'Fictional product description', noDescription: 'No description provided.',
    quantity: 'Quantity', add: 'Add to cart', added: 'Added to your cart.', cartCount: 'Cart: {{count}} units', cart: 'Cart', cartSoon: 'Cart review and checkout will be available in a later phase.',
    patientOnly: 'Purchasing controls are available to Patients only.', eligibilityLoading: 'Checking prescription eligibility…', eligibilityError: 'Eligibility could not be checked. Try again before adding.',
    noEntitlement: 'No unexpired prescription quantity remains. Expired or exhausted prescriptions cannot authorize purchases.', remaining: 'Remaining authorized units: {{count}}', expires: 'Prescription expires: {{date}}',
    invalidQuantity: 'Choose a whole quantity within stock, authorization and the 1000-unit cart limit.', capacity: 'Your cart can hold at most 50 medicines.', cartLimit: 'Your cart already contains the available quantity.',
    storageWarning: 'Browser storage is unavailable. Your cart will remain in this page session only.',
    order: 'Medicine order', order_confirmed: 'Simulated order confirmed', order_shipped: 'Simulated order shipped', order_delivered: 'Simulated order delivered', order_cancelled: 'Simulated order cancelled',
    orderDescription: 'Update for simulated medicine order #{{id}}.', orderGeneric: 'Your simulated medicine order has been updated.', orderSoon: 'Order details will be available in a later phase.',
    pain_fever: 'Pain and fever', antibiotic: 'Antibiotics', allergy: 'Allergy', digestive: 'Digestive', respiratory: 'Respiratory', cardiac: 'Cardiac', diabetes: 'Diabetes', dermatology: 'Dermatology', vitamins: 'Vitamins', eye_ear: 'Eye and ear', other: 'Other',
    tablet: 'Tablet', capsule: 'Capsule', syrup: 'Syrup', suspension: 'Suspension', drops: 'Drops', ointment: 'Ointment', cream: 'Cream', gel: 'Gel', inhaler: 'Inhaler', injection: 'Injection', powder: 'Powder', solution: 'Solution',
    bottle: 'Bottle', tube: 'Tube', vial: 'Vial', sachet: 'Sachet', dropper: 'Dropper', ampoule: 'Ampoule', unit: 'Unit',
  },
  hi: {
    ...medicinePaymentMessages.hi,
    recoverOrder: 'पुष्टि किया गया ऑर्डर पुनः प्राप्त करें',
    recoverOrderHint: 'सर्वर पर मूल चेकआउट कुंजी जाँचें। ऑर्डर मिलने पर खरीदी गई मात्रा कार्ट से केवल एक बार हटेगी और ऑर्डर खुलेगा। इससे नया ऑर्डर नहीं बनेगा।',
    recoveryNotFound: 'अभी पूरा हुआ ऑर्डर नहीं मिला। मूल अनुरोध चल रहा हो सकता है। कार्ट और चेकआउट रोक सुरक्षित हैं; बाद में फिर जाँचें।',
    recoveryFailed: 'ऑर्डर सुरक्षित रूप से पुनः प्राप्त नहीं हुआ। चेकआउट रुका रहेगा। कनेक्शन जाँचकर फिर कोशिश करें।',
    completeAppointment: 'अपॉइंटमेंट पूरा करें', finishConsultationQuestion: 'परामर्श पूरा करें?',
    finishConsultationWarning: 'पूरा करने पर अपॉइंटमेंट समाप्त होगा और परामर्श नोट्स, प्रिस्क्रिप्शन तथा फ़ॉलो-अप विवरण में आगे बदलाव नहीं हो सकेंगे।',
    cancelAction: 'रद्द करें', pleaseWait: 'कृपया प्रतीक्षा करें…', finishConsultationAction: 'परामर्श पूरा करें',
    ...marketplacePolishMessages.hi,
    ...prescriptionSyncMessages.hi,
    ...purchasingMessages.hi,
    ...prescriptionShoppingMessages.hi,
    ...adminMedicineMessages.hi,
    ...adminOrderMessages.hi,
    title: 'डेमो दवा बाज़ार', medicines: 'दवाइयाँ', disclaimer: 'कॉलेज प्रोजेक्ट का सिमुलेशन। केवल काल्पनिक उत्पाद। केवल Razorpay टेस्ट मोड। असली दवा या डिलीवरी नहीं। विवरण चिकित्सा सलाह नहीं हैं।',
    search: 'नाम या निर्माता खोजें', searchButton: 'खोजें', category: 'श्रेणी', classification: 'प्रिस्क्रिप्शन श्रेणी', stock: 'स्टॉक उपलब्धता', all: 'सभी',
    otc: 'ओटीसी · प्रिस्क्रिप्शन जरूरी नहीं', prescription_only: 'प्रिस्क्रिप्शन जरूरी', inStock: 'स्टॉक में', outOfStock: 'स्टॉक नहीं है',
    loading: 'दवाइयाँ लोड हो रही हैं…', error: 'जानकारी लोड नहीं हो पाई। फिर कोशिश करें।', empty: 'इन फ़िल्टर से कोई दवा नहीं मिली।', retry: 'फिर कोशिश करें',
    previous: 'पिछला', next: 'अगला', pagination: 'दवा पृष्ठ', results: '{{count}} दवाइयाँ', details: 'दवा देखें', back: 'दवाइयों पर वापस जाएँ',
    unavailable: 'दवा उपलब्ध नहीं', notFound: 'यह दवा मौजूद नहीं है या निष्क्रिय है।', image: '{{name}} का उत्पाद चित्र', fallback: 'उत्पाद का चित्र उपलब्ध नहीं',
    manufacturer: 'निर्माता', strength: 'दवा की क्षमता', dosageForm: 'दवा का रूप', sellingUnit: 'बिक्री इकाई', price: 'प्रति इकाई कीमत', description: 'काल्पनिक उत्पाद का विवरण', noDescription: 'विवरण नहीं दिया गया।',
    quantity: 'मात्रा', add: 'कार्ट में जोड़ें', added: 'आपके कार्ट में जोड़ा गया।', cartCount: 'कार्ट: {{count}} इकाइयाँ', cart: 'कार्ट', cartSoon: 'कार्ट समीक्षा और चेकआउट अगले चरण में उपलब्ध होंगे।',
    patientOnly: 'खरीदने के विकल्प केवल मरीजों के लिए हैं।', eligibilityLoading: 'प्रिस्क्रिप्शन की पात्रता जाँची जा रही है…', eligibilityError: 'पात्रता नहीं जाँची जा सकी। जोड़ने से पहले फिर कोशिश करें।',
    noEntitlement: 'वैध प्रिस्क्रिप्शन की मात्रा बाकी नहीं है। समाप्त या पूरी इस्तेमाल हुई मात्रा से खरीदारी नहीं हो सकती।', remaining: 'बाकी अधिकृत इकाइयाँ: {{count}}', expires: 'प्रिस्क्रिप्शन की समाप्ति: {{date}}',
    invalidQuantity: 'स्टॉक, अनुमति और कार्ट की 1000 इकाई सीमा के भीतर पूरी मात्रा चुनें।', capacity: 'कार्ट में अधिकतम 50 दवाइयाँ रख सकते हैं।', cartLimit: 'उपलब्ध मात्रा पहले से आपके कार्ट में है।',
    storageWarning: 'ब्राउज़र स्टोरेज उपलब्ध नहीं है। कार्ट केवल इस पृष्ठ सत्र में रहेगा।',
    order: 'दवा ऑर्डर', order_confirmed: 'सिमुलेटेड ऑर्डर की पुष्टि हुई', order_shipped: 'सिमुलेटेड ऑर्डर भेजा गया', order_delivered: 'सिमुलेटेड ऑर्डर पहुँचा', order_cancelled: 'सिमुलेटेड ऑर्डर रद्द हुआ',
    orderDescription: 'सिमुलेटेड दवा ऑर्डर #{{id}} का अपडेट।', orderGeneric: 'आपके सिमुलेटेड दवा ऑर्डर का अपडेट है।', orderSoon: 'ऑर्डर की जानकारी अगले चरण में उपलब्ध होगी।',
    pain_fever: 'दर्द और बुखार', antibiotic: 'एंटीबायोटिक', allergy: 'एलर्जी', digestive: 'पाचन', respiratory: 'श्वसन', cardiac: 'हृदय', diabetes: 'मधुमेह', dermatology: 'त्वचा', vitamins: 'विटामिन', eye_ear: 'आँख और कान', other: 'अन्य',
    tablet: 'टैबलेट', capsule: 'कैप्सूल', syrup: 'सिरप', suspension: 'सस्पेंशन', drops: 'ड्रॉप्स', ointment: 'मलहम', cream: 'क्रीम', gel: 'जेल', inhaler: 'इनहेलर', injection: 'इंजेक्शन', powder: 'पाउडर', solution: 'घोल',
    bottle: 'बोतल', tube: 'ट्यूब', vial: 'शीशी', sachet: 'पाउच', dropper: 'ड्रॉपर', ampoule: 'एम्प्यूल', unit: 'इकाई',
  },
}
export const medicineCategories = ['pain_fever','antibiotic','allergy','digestive','respiratory','cardiac','diabetes','dermatology','vitamins','eye_ear','other']
export function marketplaceText(language, key, values = {}) {
  const value = marketplaceMessages[language]?.[key] ?? marketplaceMessages.en[key] ?? key
  // Unknown keys such as "constructor" can resolve to inherited non-string values.
  const template = typeof value === 'string' ? value : String(key)
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name] ?? ''))
}
