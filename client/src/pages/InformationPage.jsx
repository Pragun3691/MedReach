import { Link } from 'react-router-dom'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { useLanguage } from '../hooks/useLanguage.js'

const copy = {
  en: {
    about: ['About MedReach', 'MedReach is a college project demonstrating doctor discovery, remote consultations, medical documents, a medicine marketplace and health articles.', 'Fictional demonstration records are for evaluation. They do not establish a real clinical service. MedReach is not an emergency service.'],
    privacy: ['Privacy and your documents', 'Medical documents are stored privately in PostgreSQL. A Patient controls appointment-specific sharing; only authorized participants can download shared documents.', 'External integrations may process data when deliberately used. Never upload real medical records to a public demonstration. Upload validation reduces risk but does not guarantee malware-free files. A reviewed production privacy policy and retention process remain required before a real service launches.'],
    terms: ['Demonstration terms', 'Use fictional information when evaluating this college project. Demonstration doctors, medicines, articles and clinical records do not provide medical advice.', 'Payments are configured for Razorpay Test Mode. Do not use real payment instruments. Health articles and news are informational. Production terms, clinical operations and legal review require project-owner approval before public clinical use.'],
  },
  hi: {
    about: ['MedReach के बारे में', 'MedReach एक कॉलेज परियोजना है जो डॉक्टर खोज, दूरस्थ परामर्श, चिकित्सा दस्तावेज़, दवा बाज़ार और स्वास्थ्य लेख प्रदर्शित करती है।', 'काल्पनिक प्रदर्शन रिकॉर्ड केवल मूल्यांकन के लिए हैं। यह वास्तविक चिकित्सा सेवा या आपातकालीन सेवा नहीं है।'],
    privacy: ['गोपनीयता और आपके दस्तावेज़', 'चिकित्सा दस्तावेज़ PostgreSQL में निजी रूप से संग्रहीत हैं। मरीज़ प्रत्येक अपॉइंटमेंट के लिए साझा करने को नियंत्रित करता है; केवल अधिकृत प्रतिभागी साझा दस्तावेज़ डाउनलोड कर सकते हैं।', 'जानबूझकर उपयोग करने पर बाहरी सेवाएँ डेटा संसाधित कर सकती हैं। सार्वजनिक प्रदर्शन में वास्तविक चिकित्सा रिकॉर्ड अपलोड न करें। फ़ाइल जाँच जोखिम कम करती है लेकिन मैलवेयर से पूर्ण सुरक्षा की गारंटी नहीं देती। वास्तविक सेवा शुरू करने से पहले समीक्षा की गई गोपनीयता नीति और डेटा रखने की प्रक्रिया आवश्यक है।'],
    terms: ['प्रदर्शन की शर्तें', 'इस कॉलेज परियोजना का मूल्यांकन काल्पनिक जानकारी से करें। प्रदर्शन के डॉक्टर, दवाएँ, लेख और रिकॉर्ड चिकित्सा सलाह नहीं हैं।', 'भुगतान Razorpay Test Mode के लिए कॉन्फ़िगर हैं। वास्तविक भुगतान साधनों का उपयोग न करें। लेख और समाचार केवल जानकारी के लिए हैं। वास्तविक चिकित्सा उपयोग से पहले शर्तों, संचालन और कानूनी समीक्षा के लिए परियोजना स्वामी की अनुमति आवश्यक है।'],
  },
}

export function InformationPage({ section }) {
  const { language, t } = useLanguage()
  const [heading, ...paragraphs] = copy[language === 'hi' ? 'hi' : 'en'][section]
  return <><PublicHeader /><main className="min-h-[60vh] bg-[#f8f6f1] px-5 py-16 text-[#07182C]"><article className="mx-auto max-w-3xl"><h1 className="text-3xl font-semibold">{heading}</h1>{paragraphs.map(text => <p key={text} className="mt-6 text-base leading-8">{text}</p>)}<Link className="mt-8 inline-block underline underline-offset-4" to="/">{t('common.home')}</Link></article></main><PublicFooter /></>
}
