# Panduan Skenario Demo Presentasi PodFlow (±5 Menit)

Dokumen ini menjadi panduan langkah demi langkah saat demonstrasi langsung (*live demo*) di depan dosen penguji, mencakup verifikasi inti C11, antarmuka Web UI, ketahanan multi-klien/*back-pressure*, dan bukti paket Wireshark.

---

## Persiapan Sebelum Maju Presentasi (WSL2 / Linux)

Pastikan kompilasi bersih, file WAV referensi tersedia, dan dependensi gateway terpasang:

```bash
make clean && make
bash media/generate_wav.sh
make -C ui deps
make check-quick
make -C ui test
```

---

## Alur Demo Utama (±5 Menit)

### Menit 1 — Menyalakan Server C + Web Gateway & Menampilkan Katalog
1. Pada **Terminal 1 (WSL)**, jalankan skrip demo satu perintah:
   ```bash
   make -C ui ui
   ```
   *(Menyalakan `./server 8888 --stats-csv ...` dan `ui/gateway/gateway.py` pada port `8080`).*
2. Buka browser ke `http://localhost:8080`.
3. Tunjukkan:
   - Indikator kanan atas berubah menjadi **`WS: Connected`** (browser mengirim frame biner `HELLO` -> menerima `WELCOME`).
   - Kolom kiri memuat daftar episode (`sample_30s.wav`, `sample_5m.wav`, `sample_tail.wav`) dari hasil query `LIST` -> `ACK` melalui `/api/catalog`.
   - Klik tombol **`Ping (ECHO)`** untuk menunjukkan pengukuran RTT frame `ECHO` (0x0B).

### Menit 2 — Pemutaran Audio Real-Time & Telemetri Pacing 50 ms
1. Pilih **`sample_30s.wav`** lalu klik tombol bulat **`Play`**.
2. Tunjukkan:
   - Badge status berubah menjadi **`STATE: PLAYING`**.
   - Audio terdengar jernih tanpa putus berkat *prebuffer* 6 chunk (300 ms) pada `WebAudioStreamPlayer` dan penjadwalan `AudioContext.currentTime`.
   - Kartu telemetri kanan menampilkan *Jitter Buffer*, *Jitter RFC 3550*, serta indikator `Chunk: k / 600`.
   - Panel tengah (**Telemetri & Statistik Server**) bergerak setiap detik menampilkan sesi aktif, lateness server, CPU/RSS proses C dari `/proc/<pid>`, dan level buffer.

### Menit 3 — Kontrol Interaktif (`PAUSE`, `RESUME`, `SEEK`, `STOP`) & Epoch Flush
1. Klik **`Pause`** -> suara berhenti seketika, status **`STATE: PAUSED`**, tombol yang tidak relevan dinonaktifkan sehingga tidak memicu `ERROR 300`.
2. Klik **`Play` / `Resume`** -> aliran berlanjut mulus dari chunk berikutnya (`PLAY` ber-payload kosong).
3. Geser *slider* **Seek** ke tengah atau akhir lagu -> perlihatkan nomor chunk dan waktu langsung melompat tanpa suara sisa (*stale-DATA* dibuang di gateway dan browser sampai `ACK` diterima, sementara *ring buffer* server melakukan `rb_flush()` berbasis *epoch*).
4. Klik **`Stop`** -> status kembali ke **`STATE: IDLE`**.

### Menit 4 — Konkurensi Multi-Klien, Batas `503`, & Back-Pressure Klien Lambat
1. **Multi-Tab / Multi-Klien:** Buka 2–3 tab browser bersamaan (atau jalankan `./client get 127.0.0.1 8888 sample_30s.wav /tmp/out.wav` di **Terminal 2**) dan tunjukkan grafik **Sesi aktif** (`klien server`, `streaming`, `tab WebSocket`) naik secara *real-time*.
2. **Skenario Klien Lambat (`SO_SNDTIMEO = 5s`):** Pada **Terminal 2**, jalankan:
   ```bash
   python3 tests/slow_client.py
   ```
   Tunjukkan pemutaran di browser tetap lancar tanpa gangguan sementara di log Terminal 1 server mencatat klien macet di-*drop* otomatis setelah buffer penuh dan batas `send timeout (5 s)` tercapai.
3. *(Opsional cepat — Uji `503 SERVER_BUSY`):* Jalankan `MAX_CLIENTS=2 bash ui/scripts/run_demo.sh` lalu buka tab ke-3 untuk memperlihatkan banner merah `Server sibuk: batas --max-clients tercapai (503)`.

### Menit 5 — Verifikasi Inti C11 (`MD5` + Wireshark Port 8888)
1. Tunjukkan hasil verifikasi otomatis klien C11 (integritas bit-exact MD5 dan state machine):
   ```bash
   bash tests/test_md5.sh
   bash tests/test_control.sh
   ```
2. Tunjukkan tangkapan paket Wireshark (`docs/images/` atau berkas `.pcap` di port `8888`):
   - Header 16-byte *Big-Endian*: magic `0x5753` (`"WS"`), version `0x01`, `MSG_DATA` (`0x08`), `payload_len = 0x00002274` (`8820` byte).
   - Grafik I/O stabil di **~176,7 KB/s** per klien (20 chunk/detik $\times$ 8.836 byte).
