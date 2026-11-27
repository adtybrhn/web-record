```markdown
# QA Web Recorder

Tool sederhana untuk merekam aksi di browser (klik, ketik, pilih dropdown) dan langsung menghasilkan XPath siap pakai untuk automation testing.

---

## Persiapan

Pastikan di komputer sudah terinstal:
- **Node.js**
- **Microsoft Edge** atau **Google Chrome**

---

## Cara Install (Cukup Sekali)

1. Buka folder project di terminal / Command Prompt.
2. Jalankan perintah berikut:
   ```bash
   npm install playwright-core

```

---

## Cara Pakai

1. **Jalankan aplikasi:**
```bash
node server.js

```


2. **Buka dashboard** di browser:
```
http://localhost:3333

```


3. **Mulai merekam:**
* Masukkan **URL website** yang ingin dites.
* Pilih browser (**Edge** atau **Chrome**).
* Klik **Start** — jendela browser baru akan terbuka otomatis.


4. **Lakukan aksi seperti biasa** di website tersebut (klik tombol, isi form, pindah halaman, dll). Semua langkah dan XPath akan langsung muncul di dashboard.
5. **Selesai:** Klik **Stop** (atau cukup tutup jendela browser-nya).

---

## Tombol Kontrol di Dashboard

* **Pause / Resume** — Jeda sementara kalau ada langkah yang tidak ingin ikut terekam.
* **Hapus Step** — Hapus satu langkah tertentu yang salah klik.
* **Clear** — Bersihkan semua daftar langkah.
* **Stop** — Akhiri sesi rekaman.

---

## Catatan Singkat

* **Setelah mengetik di kolom input**, klik di luar kolom atau tekan `Tab` agar teksnya langsung tercatat.
* Jika muncul error port `3333` sudah dipakai, ubah angka `PORT` di baris paling atas `server.js` (misalnya ke `3334`), lalu jalankan ulang.

```

```