# 0004. Heavy compute in a device-sized Comlink worker pool

**Status:** Accepted

## Context
WASM encoders (MozJPEG, AVIF, OxiPNG) and ML inference take hundreds of milliseconds to seconds per image. On the main thread they freeze the UI. Unbounded parallelism kills tabs on phones with 2–4 GB of RAM.

## Decision
- Image encoding runs in a pool of module workers wrapped with **Comlink** (typed RPC). Pool size is `min(4, cores − 1, deviceMemory / 2)`.
- `ImageData` buffers are passed as **transferables**: zero-copy, and the caller gives up the buffer.
- Batches run through a bounded-concurrency runner (`runLimited`, unit-tested for its peak-concurrency guarantee).
- Background removal has its own worker: WebGPU when available, WASM otherwise. It uses the light model on low-memory or save-data devices, and falls back to it after an OOM.

## Consequences

Gains:
- The UI stays responsive, and throughput scales with the device instead of crashing it.
- The worker API is typed end to end (`Comlink.Remote<ImageWorkerApi>`).

Costs:
- Transferred buffers can't be reused by the caller. This is documented at the API.
