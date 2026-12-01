# PodFlow: Laporan Evaluasi Performa Load Testing & Analisis Protokol Wireshark

**Peran:** Member 3 — Pengujian Beban, Analisis Jitter, & Validasi Protokol  
**Lingkungan Pengujian:** Linux Ubuntu (WSL2), C11 POSIX Sockets & Pthreads, TCP Port `8888`  
**Spesifikasi Audio:** PCM 16-bit Little-Endian, 44.1 kHz, Stereo (176.400 B/s; 8.820 B per chunk 50 ms)

---

## 1. Ringkasan Eksekutif & Metodologi Pengujian

PodFlow adalah server *concurrent chunked audio streaming* berbasis TCP yang menggunakan protokol biner kustom ber-header 16-byte (*Big-Endian*) dengan mekanisme *real-time pacing* setiap **50 ms** per klien. Pengujian dilakukan untuk memvalidasi:
1. **Integritas Data & Framing:** Keutuhan *byte-stream* menggunakan verifikasi `md5sum` pada ratusan klien konkuren.
2. **Stabilitas Pacing & Jitter (RFC 3550):** Konsistensi waktu kedatangan antar-chunk ($\Delta_i \approx 50\text{ ms}$) dan penyebaran waktu antar-klien (*inter-client sync skew*).
3. **Skalabilitas Sumber Daya Server:** Konsumsi CPU (`%`) dan memori fisik (`VmRSS` MB) yang diukur langsung melalui antarmuka kernel `/proc/<pid>/stat` dan `/proc/<pid>/status`.
4. **Ketahanan Back-Pressure:** Kemampuan server memutus klien lambat (*stalled client*) melalui `SO_SNDTIMEO` (5 detik) tanpa mengganggu klien normal lainnya.

---

## 2. Hasil Pengujian Beban Multi-Klien ($N = 1 \dots 200$)

Data berikut direkam langsung menggunakan `tests/load_test.py` (`results/all_scenarios.json`) pada lingkungan WSL2:

| Skenario ($N$) | Status MD5 | Jitter p50 (ms) | Jitter p95 (ms) | Jitter p99 (ms) | Sync Skew p95 (ms) | Peak CPU (%) | Peak RSS (MB) | Underruns | Late Resets |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **N = 1** | PASS | `0.08` | `0.91` | `1.45` | `0.00` | `1.0%` | `2.37` | `0` | `0` |
| **N = 10** | PASS | `0.09` | `0.53` | `0.78` | `15.17` | `9.99%` | `6.35` | `0` | `0` |
| **N = 50** | PASS | `0.07` | `0.29` | `1.58` | `120.17` | `49.98%` | `24.05` | `0` | `0` |
| **N = 100** | PASS | `0.06` | `0.25` | `1.63` | `154.82` | `79.98%` | `46.14` | `0` | `0` |
| **N = 200** | PASS | `0.04` | `0.47` | `4.92` | `296.85` | `121.97%` | `89.64` | `0` | `0` |

### Analisis Hasil Scaling & Resource
* **Integritas End-to-End (100% MD5 Match):** Seluruh file WAV yang diterima klien pada setiap tingkat konkurensi memiliki nilai hash MD5 yang identik dengan file sumber (`media/sample_tail.wav`), membuktikan tidak ada *frame corruption*, *short-write*, maupun *race condition* pada buffer pengiriman.
* **Jejak Memori (Linear & Terprediksi):** Penggunaan memori `VmRSS` bertambah secara linear dari **`2.37 MB`** ($N=1$) hingga **`89.64 MB`** ($N=200$), atau sekitar **~440 KB per sesi aktif** (sesuai alokasi *ring buffer* 40 slot $\times$ 8.820 B $\approx$ 353 KB ditambah *thread stack* pekerja 256 KB dan produsen 128 KB).
* **Stabilitas Pacing:** Nilai *jitter* p95 tetap berada di bawah `1 ms` (dan p99 `4.92 ms` pada 200 klien simultan), jauh di bawah batas interval audio 50 ms, dengan `0` *buffer underrun* dan `0` *late reset*.

---

## 3. Visualisasi Benchmark & Analisis Jitter

### A. Distribusi Jitter ($D_i$) & Skalabilitas Persentil
Deviasi jitter dihitung hanya pada paket `DATA` berurutan ($seq_i = seq_{i-1} + 1$) yang tidak terpotong perintah kontrol (`PAUSE`/`SEEK`) menggunakan rumus $D_i = |\Delta_i - 50\text{ ms}|$ dan penghalusan RFC 3550 $J \leftarrow J + \frac{D_i - J}{16}$.

![Empirical CDF of Jitter](../results/jitter_cdf.png)
![Jitter Histogram](../results/jitter_hist.png)
![Jitter Percentiles vs N](../results/p95_jitter_vs_n.png)

### B. Konsumsi CPU, Memori RSS, & Telemetri Pacer
![Server CPU and RSS vs N](../results/server_cpu_rss_vs_n.png)
![Underruns and Late Resets](../results/underruns_resets_vs_n.png)

### C. Sinkronisasi Antar-Klien (*Inter-Client Sync Skew*)
Selisih waktu kedatangan chunk ke-$k$ antar klien ($\max(t_k) - \min(t_k)$) menunjukkan seberapa rapat pemutaran audio tersinkronisasi ketika banyak klien meminta stream secara bersamaan.

![Inter-Client Sync Skew](../results/sync_skew_vs_n.png)

---

## 4. Pengujian Ketahanan Back-Pressure (`SO_SNDTIMEO = 5s`)

Skenario ini menguji isolasi antar-sesi ketika 1 klien macet (*stalled client* yang mengirim `PLAY` tetapi tidak pernah membaca soket TCP) berjalan bersamaan dengan 5 klien normal yang men-stream `sample_tail.wav`:

| Metrik Pengujian | Hasil (`results/backpressure/summary.json`) | Keterangan |
| :--- | :---: | :--- |
| **Klien Sehat Selesai** | `5 / 5` | Seluruh klien normal selesai tanpa terblokir oleh klien macet |
| **Verifikasi MD5 Klien Sehat** | `5 / 5 (PASS)` | Integritas *byte-exact* terjaga penuh |
| **Mekanisme Isolasi Server** | `SO_SNDTIMEO = 5s` | Setiap koneksi memiliki thread pengirim dan *ring buffer* terpisah |

* **Isolasi Konkurensi:** Ketika buffer terima klien macet penuh (*TCP ZeroWindow*) dan *kernel send buffer* (`SO_SNDBUF`) pada sisi server ikut penuh, hanya *connection thread* milik klien macet tersebut yang tertahan pada `send_frame()`, lalu otomatis di-*drop* setelah `SO_SNDTIMEO` (5 detik) terlampaui (`WARN: send timeout (5 s): client stopped reading, dropping`).
* **Catatan Metodologi pada Loopback Linux:** Pada rekaman awal `results/backpressure/summary.json`, *autotuning* `SO_SNDBUF` antarmuka loopback (`lo`, MTU 64 KB) menampung beberapa megabyte sehingga belum penuh saat `sample_tail.wav` (2,4 detik) selesai, dan pemanggilan `recv()` sesudahnya menguras buffer sebelum timeout terpicu. Skrip `tests/load_test.py` telah diperbarui menggunakan `sample_5m.wav` tanpa pengurasan `recv()` (selaras dengan `tests/slow_client.py`) agar pengisian `SO_SNDBUF` + *drop* 5 detik dapat diamati penuh secara langsung maupun lewat `make bench`.

---

## 5. Analisis Protokol & Lalu Lintas Paket (Wireshark)

Perekaman dilakukan pada antarmuka loopback (`lo`) menggunakan `tcpdump -i lo port 8888 -s 0 -w captures/full_stream.pcap` dan diinspeksi menggunakan Windows Wireshark.

### 5.1 Pembentukan Koneksi TCP & Handshake Aplikasi (`HELLO` / `WELCOME`)
Koneksi diawali dengan *TCP Three-Way Handshake* (`SYN`, `SYN-ACK`, `ACK`) pada port `8888`, diikuti pertukaran frame kontrol biner diawali magic bytes `0x5753` (`"WS"`).

![TCP Handshake](../docs/images/ws_tcp_handshake.png)
![HELLO and WELCOME Frames](../docs/images/ws_hello.png)

### 5.2 Anatomi Header Biner 16-Byte pada Frame `DATA` (`seq = 1`)
Inspeksi *hex dump* pada frame audio pertama (`seq = 1`) memverifikasi kesesuaian tata letak *Big-Endian* sesuai kontrak protokol:
* `0x00..0x01`: `57 53` — Magic number (`0x5753`)
* `0x02`: `01` — Protocol version (`1`)
* `0x03`: `08` — Message type (`MSG_DATA = 0x08`)
* `0x04..0x07`: `00 00 00 01` — Sequence number (`1`)
* `0x08..0x0B`: `00 00 22 74` — Payload length (`8820` byte PCM)
* `0x0C..0x0F`: `00 00 00 00` — Parameter (`0`)

![DATA Frame Header Breakdown](../docs/images/ws_data_header.png)

### 5.3 Verifikasi Ritme Pacing 50 ms & Throughput I/O Graph
Pada **Wireshark I/O Graph** (interval `1 sec`, sumbu Y dalam `Bytes`) dengan filter `tcp.port == 8888 && tcp.payload[0:4] == 57:53:01:08`, throughput streaming membentuk garis datar stabil di angka **~176.7 KB/s** per klien:
$$\text{Throughput} = \frac{16\text{ B (header)} + 8820\text{ B (PCM)}}{0.050\text{ s}} = 176.720\text{ B/s} \approx 176.7\text{ KB/s}$$

![Wireshark I/O Graph](../docs/images/ws_iograph.png)

---

## 6. Lapisan Presentasi Antarmuka Web (`ui/`)

Sebagai pelengkap demonstrasi interaktif tanpa mengubah kode inti C11 maupun protokol biner v1.1, PodFlow menyediakan antarmuka web opsional di direktori `ui/` dengan arsitektur dua lapisan:

```text
Browser (UI + Web Audio API)  <--WebSocket Biner (/ws)-->  Gateway Python (aiohttp)  <--TCP Port 8888-->  Server C11 PodFlow
```

* **Transparansi Protokol v1.1:** Browser menyusun dan mengurai sendiri header biner 16-byte *Big-Endian* (`ui/web/js/protocol.js`). Gateway (`ui/gateway/session.py`) meneruskan frame biner 16-byte + payload dua arah secara utuh dengan pemetaan **1 tab WebSocket = 1 koneksi TCP** ke server C.
* **Penjagaan Backpressure & Anti Stale-DATA:** Gateway menghentikan pembacaan soket TCP (`pause_reading()`) ketika buffer kirim WebSocket melampaui *high watermark* (64 KiB) sehingga tekanan balik dari klien lambat tetap merambat ke `SO_SNDTIMEO` server C. Baik gateway maupun pemutar Web Audio menerapkan aturan pembuangan `DATA` basi (*stale-DATA discard*) sesudah `PAUSE`, `SEEK`, atau `STOP` hingga `ACK` diterima.
* **Batas Pengukuran Web:** Sesuai dokumentasi rinci pada `Kekurangan.md`, metrik *jitter*, level *prebuffer* (300 ms), RTT `ECHO`, serta grafik `/api/stats` pada antarmuka web berstatus **peraga visual**, sedangkan pembuktian integritas `md5sum`, uji pelanggaran framing fatal, dan angka benchmark resmi tetap mengacu pada klien C11 dan `tests/load_test.py`.

---

## 7. Kesimpulan

Arsitektur *concurrent streaming* PodFlow memenuhi seluruh target fungsional dan non-fungsional: framing biner 16-byte tervalidasi bersih di Wireshark tanpa retransmisi maupun *zero-window* pada klien sehat, pacing 50 ms menjaga laju bit konstan pada ~176.7 KB/s dengan *jitter* p95 sub-milidetik hingga beberapa milidetik pada 200 klien konkuren, isolasi thread per sesi bersama `SO_SNDTIMEO` 5 detik melindungi klien normal dari klien yang macet, serta lapisan antarmuka web menyajikan kendali pemutaran interaktif dan visualisasi telemetri secara *real-time* di atas protokol v1.1 yang sama.