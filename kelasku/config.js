// ==========================================================================
// Kelasku Langganan — pengaturan web (SAMA untuk semua guru pelanggan)
// --------------------------------------------------------------------------
// Data tiap guru ada di Google Sheet milik guru itu sendiri. Web ini hanya tampilan.
// Nama les, nama guru, dan masa langganan dibaca dari lisensi di Sheet guru.
// kunciPublik: salin dari alat/BUAT-LISENSI.html (bagian "Kunci publik"). BUKAN kunci rahasia.
// ==========================================================================
window.KELASKU_CONFIG = {
  mode: 'sheet',
  namaLes: 'Kelasku',
  namaGuru: '',
  kunciPublik: { x: 'ISI_DARI_ALAT_LISENSI', y: 'ISI_DARI_ALAT_LISENSI' },
  kontakAdmin: ''          // nomor WhatsApp admin untuk perpanjangan, mis. '6281234567890'
};
