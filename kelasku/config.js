// ==========================================================================
// Kelasku Langganan — pengaturan web (SAMA untuk semua guru pelanggan)
// --------------------------------------------------------------------------
// Data tiap guru ada di Google Sheet milik guru itu sendiri. Web ini hanya tampilan.
// Nama les, nama guru, dan masa langganan dibaca dari lisensi di Sheet guru.
// kunciPublik: salin dari alat/BUAT-LISENSI.html (bagian "Kunci publik"). BUKAN kunci rahasia.
// ==========================================================================
window.KELASKU_CONFIG = {
  mode: 'robot',
  robot: 'https://kelasku-robot.ronyaliantara71.workers.dev',
  googleClientId: '443504783504-ijo1rvst6rkifih4gr9igimm4gr3cjmj.apps.googleusercontent.com',
  namaLes: 'Kelasku',
  namaGuru: '',
  kunciPublik: { x: 'VbgkpYXleLlmQyUPxkBJpx9-N-6z-M5-l5gjBj2dXls', y: 'wvXRqHF7G_gQpYjOC_F2Gy5a2NU64-sej5VRWd9rQXU' },
  kontakAdmin: '6287881258019'          // nomor WhatsApp admin untuk perpanjangan, mis. '6281234567890'
};
