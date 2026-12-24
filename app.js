const MODEL_BASE_URL = 'https://huggingface.co/nobies/haitham-vocoloco/resolve/main';
const HISTORY_LIMIT = 10;
const DB_NAME = 'haitham-tts-history';
const DB_VERSION = 1;
const STORE_NAME = 'generations';
const worker = new Worker('./workers/tts-worker.js?v=5', { type: 'module' });
const $ = (id) => document.getElementById(id);
const textInput = $('text');
const generateButton = $('generate');
const installButton = $('install-model');
const removeButton = $('remove-model');
const clearHistoryButton = $('clear-history');
const status = $('status');
const progress = $('progress');
const audio = $('audio');
const download = $('download');
const speed = $('speed');
const speedLabel = $('speed-label');
const quality = $('quality');
const historyList = $('history-list');
const historyCount = $('history-count');
let ready = false;
let generating = false;
let modelBusy = false;
let audioUrl = null;
let historyDb = null;

function setStatus(message) { status.textContent = message; }
function setProgress(value) {
  if (value == null) { progress.removeAttribute('value'); progress.hidden = false; }
  else { progress.value = Math.max(0, Math.min(100, value)); progress.hidden = false; }
}
function finishProgress() { progress.hidden = true; }
function pcmToWav(pcm, sampleRate) {
  const samples = pcm instanceof Float32Array ? pcm : new Float32Array(pcm);
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  write(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); write(8, 'WAVE');
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 32768 : s * 32767, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
function setGenerating(value) {
  generating = value;
  generateButton.textContent = value ? 'Cancel generation' : 'Generate speech';
  generateButton.disabled = !ready && !value;
  textInput.disabled = value;
}
function setModelBusy(value) {
  modelBusy = value;
  installButton.disabled = value;
  removeButton.disabled = value;
}
function openHistoryDb() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('This browser does not support local generation history.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local history storage.'));
  });
}
function historyRequest(mode, action) {
  return new Promise((resolve, reject) => {
    if (!historyDb) return reject(new Error('History storage is unavailable.'));
    const tx = historyDb.transaction(STORE_NAME, mode);
    const request = action(tx.objectStore(STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('History storage operation failed.'));
    tx.onabort = () => reject(tx.error || new Error('History storage transaction failed.'));
  });
}
async function getHistory() {
  const items = await historyRequest('readonly', store => store.getAll());
  return items.sort((a, b) => b.createdAt - a.createdAt);
}
function formatDate(timestamp) {
  try { return new Date(timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }
  catch { return new Date(timestamp).toLocaleString(); }
}
function setAudioBlob(blob, filename) {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(blob);
  audio.src = audioUrl;
  audio.hidden = false;
  audio.load();
  download.href = audioUrl;
  download.download = filename;
  download.textContent = 'Download WAV';
  download.hidden = false;
}
async function renderHistory() {
  try {
    const items = await getHistory();
    historyCount.textContent = items.length + ' / ' + HISTORY_LIMIT + ' saved';
    historyList.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = 'Your generated audio will appear here. Up to 10 generations are saved on this device.';
      historyList.append(empty);
      return;
    }
    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'history-item';
      const text = document.createElement('div');
      text.className = 'history-text';
      text.textContent = item.text || 'Generated speech';
      const meta = document.createElement('div');
      meta.className = 'history-meta';
      meta.textContent = formatDate(item.createdAt);
      const actions = document.createElement('div');
      actions.className = 'history-actions';
      const play = document.createElement('button');
      play.type = 'button';
      play.textContent = 'Play';
      play.addEventListener('click', () => {
        setAudioBlob(item.blob, item.filename || 'haitham-speech.wav');
        audio.play().catch(() => setStatus('Press play on the audio player to listen.'));
      });
      const save = document.createElement('button');
      save.type = 'button';
      save.textContent = 'Download';
      save.addEventListener('click', () => {
        const url = URL.createObjectURL(item.blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = item.filename || 'haitham-speech.wav';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'delete-one';
      remove.textContent = 'Delete';
      remove.addEventListener('click', async () => {
        try {
          await historyRequest('readwrite', store => store.delete(item.id));
          await renderHistory();
        } catch (error) { setStatus('Could not delete this generation: ' + error.message); }
      });
      actions.append(play, save, remove);
      card.append(text, meta, actions);
      historyList.append(card);
    }
  } catch (error) {
    historyCount.textContent = 'Unavailable';
    historyList.textContent = 'Generation history is unavailable in this browser. You can still generate and download audio.';
  }
}
async function saveGeneration(blob, text) {
  const item = {
    id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
    createdAt: Date.now(),
    text,
    blob,
    filename: 'haitham-' + new Date().toISOString().replace(/[:.]/g, '-') + '.wav'
  };
  await historyRequest('readwrite', store => store.put(item));
  const items = await getHistory();
  for (const old of items.slice(HISTORY_LIMIT)) {
    await historyRequest('readwrite', store => store.delete(old.id));
  }
  await renderHistory();
}
function initializeModel() {
  if (modelBusy || ready) return;
  setModelBusy(true);
  setProgress(null);
  setStatus('Loading the saved model…');
  worker.postMessage({
    type: 'init', modelBaseUrl: MODEL_BASE_URL, forceCPU: false,
    confirmDownload: false, lowMemory: false, probeBytes: 0
  });
}
function startModelDownload() {
  if (modelBusy || ready) return;
  const accepted = window.confirm(
    'Download the Haitham TTS model to this device?\n\nApproximately 1.24 GiB (about 1.33 GB) will be downloaded and stored locally. This is a one-time download unless you remove it or the browser clears site storage.'
  );
  if (!accepted) return;
  initializeModel();
}
installButton.addEventListener('click', startModelDownload);
removeButton.addEventListener('click', () => {
  if (modelBusy || generating) return;
  if (!window.confirm('Remove the downloaded Haitham model and its cached files from this browser?')) return;
  setModelBusy(true);
  setStatus('Removing downloaded model files…');
  worker.postMessage({ type: 'delete-model' });
});
clearHistoryButton.addEventListener('click', async () => {
  if (!historyDb) { setStatus('Generation history is unavailable.'); return; }
  if (!window.confirm('Delete all 10-or-fewer saved generations from this device?')) return;
  try {
    await historyRequest('readwrite', store => store.clear());
    await renderHistory();
    setStatus('Generation history cleared.');
  } catch (error) { setStatus('Could not clear history: ' + error.message); }
});
speed.addEventListener('input', () => { speedLabel.textContent = Number(speed.value).toFixed(2) + '×'; });
generateButton.addEventListener('click', () => {
  if (generating) { worker.postMessage({ type: 'cancel' }); setStatus('Cancelling…'); return; }
  const text = textInput.value.trim();
  if (!text) { setStatus('Enter some text first.'); return; }
  if (text.length > 2000) { setStatus('Maximum length is 2,000 characters.'); return; }
  setGenerating(true); setProgress(null); setStatus('Preparing Haitham voice…');
  worker.postMessage({
    type: 'synthesize', jobId: 'haitham-' + Date.now(), text,
    lang: 'English', numStep: Number(quality.value), guidanceScale: 2.0, tShift: 0.1,
    speed: 1.0, tempo: Number(speed.value), normalize: true, denoise: false,
    autoGender: false, instruct: null
  });
});
worker.onmessage = async ({ data: msg }) => {
  if (msg.type === 'model-status') {
    if (msg.complete) {
      installButton.hidden = true;
      setStatus('Saved model found. Loading automatically…');
      initializeModel();
    } else {
      installButton.hidden = false;
      setStatus('Model not downloaded. Click “Download model” when you are ready.');
    }
    return;
  }
  if (msg.type === 'storage-persistence') {
    if (!msg.persisted) setStatus('Browser may still clear saved files automatically. Check site storage settings.');
    return;
  }
  if (msg.type === 'progress') {
    setStatus(msg.detail || msg.phase || 'Working…');
    if (msg.totalBytes && msg.loadedBytes != null) setProgress(msg.loadedBytes / msg.totalBytes * 100);
    return;
  }
  if (msg.type === 'ready') {
    ready = true; setModelBusy(false); installButton.hidden = true;
    generateButton.disabled = false; finishProgress();
    setStatus('Ready. Haitham voice loaded on WebGPU.');
    return;
  }
  if (msg.type === 'audio') {
    const blob = pcmToWav(msg.pcm, msg.sampleRate || 24000);
    setAudioBlob(blob, 'haitham-speech.wav');
    setGenerating(false); finishProgress(); setStatus('Speech generated.');
    try {
      await saveGeneration(blob, textInput.value.trim());
      setStatus('Speech generated and saved to your 10-item history.');
    } catch (error) {
      setStatus('Speech generated, but could not save it to history. You can still download it. ' + error.message);
    }
    return;
  }
  if (msg.type === 'cancelled') {
    setGenerating(false); finishProgress(); setStatus('Generation cancelled.');
    return;
  }
  if (msg.type === 'model-deleted') {
    ready = false; setModelBusy(false); generateButton.disabled = true;
    installButton.hidden = false; finishProgress();
    setStatus('Downloaded model files removed from this browser.');
    return;
  }
  if (msg.type === 'error') {
    setGenerating(false); setModelBusy(false); finishProgress();
    setStatus((msg.code === 'no-engine' ? 'WebGPU is unavailable: ' : 'Error: ') + msg.message);
    return;
  }
};
worker.onerror = (event) => {
  setGenerating(false); setModelBusy(false); finishProgress();
  setStatus('Worker error: ' + (event.message || 'Could not start the speech engine.'));
};
installButton.hidden = true;
setStatus('Checking for a saved model…');
openHistoryDb().then(db => {
  historyDb = db;
  renderHistory();
}).catch(() => {
  historyList.textContent = 'Local history is not supported here. You can still generate and download audio.';
  historyCount.textContent = 'Unavailable';
});
worker.postMessage({ type: 'check-model', modelBaseUrl: MODEL_BASE_URL });
window.addEventListener('beforeunload', () => {
  worker.terminate();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  if (historyDb) historyDb.close();
});