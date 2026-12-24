# Haitham TTS

A minimal, browser-only text-to-speech app using a fine-tuned OmniVoice model and a fixed Haitham voice prompt.

## Run

Serve this repository over HTTPS or localhost, then open the page in a browser that supports WebGPU and the `shader-f16` feature.

The first visit downloads the model assets from the public Hugging Face repository:

- [nobies/haitham-vocoloco](https://huggingface.co/nobies/haitham-vocoloco)

Model inference runs in the browser. Text entered into the page is not sent to an inference server. Model files are downloaded from Hugging Face and cached by the browser/worker storage implementation.

## Requirements

- WebGPU
- WebGPU `shader-f16` support
- Enough GPU memory and device storage for the model weights and decoder

This is a WebGPU-only build. There is no CPU or ONNX fallback.

## Model notes

The fixed reference prompt is loaded from `haitham-voice-prompt.bin`. The worker uses it for every synthesis request; the interface intentionally has no voice picker, recording, upload, or voice-cloning controls.

The base VocoLoco WebGPU engine is Apache-2.0. The fine-tuned OmniVoice model's own license and usage restrictions remain applicable; check the model card before redistributing or using it commercially.
