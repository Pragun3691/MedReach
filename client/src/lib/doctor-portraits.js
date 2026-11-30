import aaravMehtaPortrait from '../assets/doctors/aarav-mehta.jpg'
import aditiSharmaPortrait from '../assets/doctors/aditi-sharma.jpg'
import arjunVermaPortrait from '../assets/doctors/arjun-verma.jpg'

const demoDoctorPortraits = {
  'Dr. Aarav Mehta': aaravMehtaPortrait,
  'Dr. Aditi Sharma': aditiSharmaPortrait,
  'Dr. Arjun Verma': arjunVermaPortrait,
}

const fictionalPortraits = {
  "Dr. Aditi Sharma": "/images/doctors/demo-aditi.webp",
  "Dr. Rohan Mehta": "/images/doctors/demo-rohan.webp",
  "Dr. Nandini Rao": "/images/doctors/demo-nandini.webp",
  "Dr. Arjun Verma": "/images/doctors/demo-arjun.webp",
  "Dr. Meera Iyer": "/images/doctors/demo-meera.webp",
  "Dr. Priya Deshmukh": "/images/doctors/demo-priya.webp",
  "Dr. Siddharth Kulkarni": "/images/doctors/demo-siddharth.webp",
  "Dr. Ananya Chatterjee": "/images/doctors/demo-ananya.webp",
  "Dr. Vikramjit Gill": "/images/doctors/demo-vikramjit.webp",
  "Dr. Sneha Menon": "/images/doctors/demo-sneha.webp",
  "Dr. Rajeev Bansal": "/images/doctors/demo-rajeev.webp",
  "Dr. Farah Siddiqui": "/images/doctors/demo-farah.webp",
  "Dr. Harish Chandra": "/images/doctors/demo-harish.webp",
  "Dr. Deepika Joshi": "/images/doctors/demo-deepika.webp"
}

export function resolveDoctorPortrait(doctor) {
  return doctor.profileImageUrl ?? doctor.photoUrl ?? (doctor.isDemonstration ? fictionalPortraits[doctor.fullName] : null) ?? demoDoctorPortraits[doctor.fullName] ?? null
}
