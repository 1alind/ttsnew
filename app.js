const MODEL_BASE_URL = 'https://huggingface.co/nobies/haitham-vocoloco/resolve/main';
const worker = new Worker('./workers/tts-worker.js?v=5', { type: 'module' });
const $ = (id) => document.getElementById(id);
const textInput = $('text');
const generateButton = $('generate');
const installButton = $('install-model');
const removeButton = $('remove-model');
const status = $('status');
const progress = $('progress');
const audio = $('audio');
const download = $('download');
const speed = $('speed');
const speedLabel = $('speed-label');
const quality = $('quality');
let ready = false;
let generating = false;
let modelBusy = false;
let audioUrl = null;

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
worker.onmessage = ({ data: msg }) => {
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
    if (!msg.persisted) {
      setStatus('Browser may still clear saved files automatically. Check site storage settings.');
    }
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
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(blob);
    audio.src = audioUrl; audio.hidden = false; audio.load();
    download.href = audioUrl; download.download = 'haitham-speech.wav'; download.hidden = false;
    setGenerating(false); finishProgress(); setStatus('Speech generated.');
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
worker.postMessage({ type: 'check-model', modelBaseUrl: MODEL_BASE_URL });
window.addEventListener('beforeunload', () => {
  worker.terminate();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
});
