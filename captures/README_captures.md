# Panduan Rekaman Paket (`captures/`)

Direktori ini disiapkan untuk menyimpan hasil tangkapan paket mentah (`.pcap` / `.pcapng`) saat pengujian jaringan lokal pada port `8888`. Berkas `.pcap` diabaikan oleh Git (`.gitignore`) karena ukurannya besar.

## Perintah Cepat Perekaman (WSL2 / Linux)

Mulai perekaman pada antarmuka loopback (`lo`) sebelum menyalakan klien:

```bash
sudo tcpdump -i lo port 8888 -s 0 -Z "$USER" -w captures/full_stream.pcap
```

Hentikan perekaman (`Ctrl+C`) setelah sesi klien selesai agar paket terminasi TCP (`FIN`) ikut terekam, kemudian buka berkas `.pcap` di Wireshark.

## Rujukan Lengkap

* Panduan skenario demi skenario (S1–S9) dan filter Wireshark: [`../tests/PANDUAN_WIRESHARK.md`](../tests/PANDUAN_WIRESHARK.md)
* Hasil analisis header 16-byte & grafik throughput I/O: [`../docs/report_loadtest_wireshark.md`](../docs/report_loadtest_wireshark.md)
