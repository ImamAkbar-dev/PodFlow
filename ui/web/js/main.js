import { CHUNKS_PER_SEC, ERR_CODE, MSG_TYPE } from "./protocol.js";
import { PodFlowWsClient } from "./ws_client.js";
import { PLAYER_STATE, WebAudioStreamPlayer } from "./player.js";
import { initCharts, pushBufferLevel } from "./charts.js";

const el = {
    centerFeed: document.querySelector(".center-feed"),
    errorBanner: document.getElementById("error-banner"),
    errorText: document.getElementById("error-text"),
    btnRetry: document.getElementById("btn-retry"),
    btnDismissErr: document.getElementById("btn-dismiss-err"),
    searchInput: document.getElementById("search-input"),
    episodeList: document.getElementById("episode-list"),
    btnRefreshCatalog: document.getElementById("btn-refresh-catalog"),
    chartsContainer: document.getElementById("charts-container"),
    heroTag: document.getElementById("hero-tag"),
    heroTitle: document.getElementById("hero-title"),
    pbTrackTitle: document.getElementById("pb-track-title"),
    coverArtBox: document.getElementById("cover-art-box"),
    timeCurrent: document.getElementById("time-current"),
    timeTotal: document.getElementById("time-total"),
    chunkIndicator: document.getElementById("chunk-indicator"),
    seekSlider: document.getElementById("seek-slider"),
    btnPlay: document.getElementById("btn-play"),
    btnPause: document.getElementById("btn-pause"),
    btnNext: document.getElementById("btn-next"),
    btnStop: document.getElementById("btn-stop")
};

let catalogFiles = [];
let selectedEpisode = null;
let activeEpisode = null;
let pendingPlayEpisode = null;
let wsConnected = false;
let isDraggingSlider = false;
let retryCount = 0;

const player = new WebAudioStreamPlayer({
    onStateChange: (state) => {
        if (state === PLAYER_STATE.IDLE && !pendingPlayEpisode) {
            activeEpisode = null;
        }
        updateControlStates(state);
    },
    onProgress: ({ currentChunk, totalChunks, currentSec, totalSec }) => {
        el.timeCurrent.textContent = formatTime(currentSec);
        el.timeTotal.textContent = formatTime(totalSec);
        el.chunkIndicator.textContent = `Chunk: ${currentChunk} / ${totalChunks || "?"}`;

        if (totalChunks > 0) {
            el.seekSlider.max = String(totalChunks);
            if (!isDraggingSlider) {
                el.seekSlider.value = String(Math.min(currentChunk, totalChunks));
            }
        }
    },
    onMetrics: ({ bufferMs }) => {
        pushBufferLevel(bufferMs);
    }
});

const client = new PodFlowWsClient({
    onOpen: () => {
        wsConnected = true;
        retryCount = 0;
        hideError();
        updateControlStates(player.state);
    },
    onClose: (code, reason) => {
        wsConnected = false;
        activeEpisode = null;
        pendingPlayEpisode = null;
        player.stop();
        updateControlStates(PLAYER_STATE.IDLE);
        if (code !== 1000) {
            showError(reason, code === 4503);
        }
    },
    onError: (msg) => showError(msg, false),
    onFrame: (frame) => {
        switch (frame.msgType) {
            case MSG_TYPE.WELCOME:
                break;
            case MSG_TYPE.ACK:
                player.handleAck(frame.param);
                if (pendingPlayEpisode && player.state === PLAYER_STATE.IDLE) {
                    const nextEp = pendingPlayEpisode;
                    pendingPlayEpisode = null;
                    startEpisodePlayback(nextEp);
                }
                break;
            case MSG_TYPE.DATA:
                player.handleDataFrame(frame);
                break;
            case MSG_TYPE.END:
                player.handleEndFrame(frame.param);
                break;
            case MSG_TYPE.ECHO:
                break;
            case MSG_TYPE.ERROR: {
                const detail = frame.textPayload();
                const isBusy = frame.param === ERR_CODE.SERVER_BUSY;
                pendingPlayEpisode = null;
                showError(`Server ERROR ${frame.param}: ${detail}`, isBusy);
                if (
                    frame.param === ERR_CODE.FILE_NOT_FOUND ||
                    frame.param === ERR_CODE.INVALID_WAV ||
                    frame.param === ERR_CODE.INTERNAL_SERVER ||
                    isBusy
                ) {
                    player.stop();
                } else if (frame.param === ERR_CODE.INVALID_STATE) {
                    player.revertFailedCommand();
                } else {
                    player.awaitingAck = false;
                }
                break;
            }
        }
    }
});

function formatTime(sec) {
    const mins = Math.floor(sec / 60);
    const rem = (sec % 60).toFixed(1).padStart(4, "0");
    return `${String(mins).padStart(2, "0")}:${rem}`;
}

function showError(msg, allowRetry = false) {
    el.errorText.textContent = msg;
    el.errorBanner.classList.remove("hidden");
    el.btnRetry.classList.toggle("hidden", !allowRetry);
}

function hideError() {
    el.errorBanner.classList.add("hidden");
}

function prettyName(name) {
    return name.replace(/\.wav$/i, "").replace(/_/g, " ");
}

function getNextEpisode() {
    const current = activeEpisode || selectedEpisode;
    if (!current) return null;
    const idx = catalogFiles.findIndex((e) => e.name === current.name);
    return idx >= 0 && idx < catalogFiles.length - 1 ? catalogFiles[idx + 1] : null;
}

function updateHero(state) {
    const ep = state !== PLAYER_STATE.IDLE && activeEpisode ? activeEpisode : selectedEpisode;
    if (!ep) {
        el.heroTag.textContent = "PODFLOW";
        el.heroTitle.textContent = "Pilih episode di Koleksi";
        return;
    }
    el.heroTag.textContent =
        state === PLAYER_STATE.PLAYING ? "SEDANG DIPUTAR"
        : state === PLAYER_STATE.PAUSED ? "DIJEDA"
        : "EPISODE DIPILIH";
    el.heroTitle.textContent = prettyName(ep.name);
}

function updateControlStates(state) {
    updateHero(state);
    el.centerFeed.classList.toggle("is-paused", state === PLAYER_STATE.PAUSED);
    el.centerFeed.classList.toggle("is-playing", state === PLAYER_STATE.PLAYING);
    el.coverArtBox.classList.toggle("is-playing", state === PLAYER_STATE.PLAYING);

    const hasTrack = selectedEpisode !== null;
    const isPlaying = state === PLAYER_STATE.PLAYING;
    const isSameAsActive =
        activeEpisode !== null &&
        selectedEpisode !== null &&
        activeEpisode.name === selectedEpisode.name;
    const showPauseMain = isPlaying && (!hasTrack || isSameAsActive);

    el.btnPlay.style.display = showPauseMain ? "none" : "flex";
    el.btnPause.style.display = showPauseMain ? "flex" : "none";

    if (state === PLAYER_STATE.PAUSED && isSameAsActive) {
        el.btnPlay.title = "Resume (Lanjutkan)";
    } else if (state !== PLAYER_STATE.IDLE && hasTrack && !isSameAsActive) {
        el.btnPlay.title = `Ganti & Putar ${selectedEpisode.name}`;
    } else {
        el.btnPlay.title = "Play";
    }

    el.btnPlay.disabled = !wsConnected || !hasTrack || showPauseMain;
    el.btnPause.disabled = !wsConnected || !isPlaying;
    el.btnNext.disabled = !wsConnected || getNextEpisode() === null;
    el.btnStop.disabled = !wsConnected || state === PLAYER_STATE.IDLE;
    el.seekSlider.disabled = !wsConnected || state === PLAYER_STATE.IDLE || player.totalChunks <= 1;
}

async function loadCatalog() {
    try {
        const res = await fetch("/api/catalog");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        catalogFiles = data.files || [];
        renderCatalog();
        updateControlStates(player.state);
    } catch (err) {
        el.episodeList.innerHTML = `<li class="empty-msg">Gagal memuat katalog (${err.message}).</li>`;
    }
}

function renderCatalog() {
    const query = (el.searchInput?.value || "").toLowerCase().trim();
    const filtered = catalogFiles.filter((ep) => ep.name.toLowerCase().includes(query));

    if (filtered.length === 0) {
        el.episodeList.innerHTML = `<li class="empty-msg">Tidak ada episode yang cocok.</li>`;
        return;
    }

    el.episodeList.innerHTML = "";
    filtered.forEach((ep, idx) => {
        const li = document.createElement("li");
        li.className = "episode-item" + (selectedEpisode?.name === ep.name ? " selected" : "");
        const durText = ep.duration_s ? `${ep.duration_s.toFixed(1)}s` : "-";
        const chunksText = ep.total_chunks ? `${ep.total_chunks} chunks` : "";
        li.innerHTML = `
            <div class="ep-art">#${idx + 1}</div>
            <div class="ep-info">
                <strong>${ep.name}</strong>
                <span class="episode-meta">WAV &bull; ${durText} &bull; ${chunksText}</span>
            </div>
        `;
        li.onclick = () => {
            selectedEpisode = ep;
            if (player.state === PLAYER_STATE.IDLE) {
                el.pbTrackTitle.textContent = ep.name;
            }
            renderCatalog();
            updateControlStates(player.state);
        };
        el.episodeList.appendChild(li);
    });
}

function startEpisodePlayback(ep) {
    activeEpisode = ep;
    selectedEpisode = ep;
    el.pbTrackTitle.textContent = ep.name;
    renderCatalog();
    updateHero(PLAYER_STATE.PLAYING);
    player.startNewTrack(ep.total_chunks || 0);
    client.play(ep.name);
}

el.searchInput.oninput = renderCatalog;

el.btnPlay.onclick = () => {
    if (!selectedEpisode || !wsConnected) return;
    hideError();

    // Jika sedang PAUSED pada episode yang sama, tombol bulat Play berfungsi sebagai Resume
    if (
        player.state === PLAYER_STATE.PAUSED &&
        activeEpisode &&
        activeEpisode.name === selectedEpisode.name
    ) {
        player.ensureContext();
        player.markAwaitingAck(PLAYER_STATE.PLAYING);
        client.resume();
        return;
    }

    // Jika sedang memutar/jeda episode lain, hentikan bersih dulu (STOP -> tunggu ACK -> PLAY)
    if (player.state !== PLAYER_STATE.IDLE) {
        player.ensureContext();
        pendingPlayEpisode = selectedEpisode;
        player.markAwaitingAck(PLAYER_STATE.IDLE);
        client.stop();
        player.stop();
        return;
    }

    startEpisodePlayback(selectedEpisode);
};

el.btnPause.onclick = () => {
    player.markAwaitingAck(PLAYER_STATE.PAUSED);
    client.pause();
};

// Episode berikutnya: pindah ke episode setelah yang sedang aktif lalu putar
el.btnNext.onclick = () => {
    const next = getNextEpisode();
    if (!next || !wsConnected || player.awaitingAck) return;
    selectedEpisode = next;
    renderCatalog();
    el.btnPlay.onclick();
};

el.btnStop.onclick = () => {
    pendingPlayEpisode = null;
    activeEpisode = null;
    player.markAwaitingAck(PLAYER_STATE.IDLE);
    client.stop();
    player.stop();
};

el.seekSlider.oninput = () => {
    isDraggingSlider = true;
    const previewChunk = Number(el.seekSlider.value);
    el.timeCurrent.textContent = formatTime((previewChunk - 1) / CHUNKS_PER_SEC);
};

el.seekSlider.onchange = () => {
    isDraggingSlider = false;
    const maxChunk = Math.max(1, player.totalChunks);
    const targetChunk = Math.min(maxChunk, Math.max(1, Number(el.seekSlider.value)));
    player.markAwaitingAck(null);
    client.seek(targetChunk);
};

el.btnRefreshCatalog.onclick = loadCatalog;
el.btnDismissErr.onclick = hideError;

el.btnRetry.onclick = () => {
    retryCount++;
    const backoffMs = Math.min(4000, 500 * Math.pow(2, retryCount - 1));
    showError(`Mencoba menghubungkan ulang dalam ${backoffMs} ms...`, false);
    setTimeout(() => {
        client.connect();
        if (selectedEpisode) {
            setTimeout(() => {
                if (wsConnected) el.btnPlay.click();
            }, 300);
        }
    }, backoffMs);
};

window.addEventListener("beforeunload", () => {
    if (wsConnected && player.state !== PLAYER_STATE.IDLE) {
        try { client.stop(); } catch (_) {}
    }
    client.disconnect();
});

updateControlStates(PLAYER_STATE.IDLE);
if (el.chartsContainer) {
    initCharts(el.chartsContainer);
}
loadCatalog();
client.connect();