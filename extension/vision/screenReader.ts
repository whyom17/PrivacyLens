import * as ort from "onnxruntime-web/webgpu";
import { boxesFromHeatmap, type LayoutRegion } from "./dbBoxes";
import { ext, isGeckoRuntime } from "../utils/browserApi";

const MODEL_PATH = "models/vision/ppocrv4_det.onnx";
const ORT_WASM_DIR = "models/vision/ort/";
const LIMIT_SIDE = 640;

let sessionPromise: Promise<{
  session: ort.InferenceSession;
  backend: "webgpu" | "wasm";
  modelBytes: number;
}> | null = null;

export interface VisionLayoutResult {
  regions: LayoutRegion[];
  inferenceMs: number;
  backend: "webgpu" | "wasm";
  modelBytes: number;
}

function ortWasmDir(): string {
  const base = ext.runtime.getURL(ORT_WASM_DIR);
  return base.endsWith("/") ? base : `${base}/`;
}

function configureOrtWasm(): void {
  ort.env.wasm.wasmPaths = ortWasmDir();
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
}

async function fetchModelBuffer(): Promise<ArrayBuffer> {
  const url = ext.runtime.getURL(MODEL_PATH);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Screen-reading ONNX missing (${response.status}). Run ./models/download_models.sh then rebuild.`,
    );
  }
  return response.arrayBuffer();
}

async function canUseWebGpu(): Promise<boolean> {
  const gpu = (
    navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown> };
    }
  ).gpu;
  if (!gpu) {
    return false;
  }
  try {
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : String(caught);
    console.warn("SecureLens: WebGPU adapter request failed; using WASM.", message);
    return false;
  }
}

async function createSession(
  model: ArrayBuffer,
  preferGpu: boolean,
): Promise<{ session: ort.InferenceSession; backend: "webgpu" | "wasm" }> {
  configureOrtWasm();
  if (preferGpu) {
    try {
      const session = await ort.InferenceSession.create(model.slice(0), {
        executionProviders: ["webgpu"],
      });
      return { session, backend: "webgpu" };
    } catch (gpuError) {
      console.warn(
        "SecureLens: WebGPU ONNX session failed; falling back to WASM.",
        gpuError,
      );
    }
  }
  const session = await ort.InferenceSession.create(model.slice(0), {
    executionProviders: ["wasm"],
  });
  return { session, backend: "wasm" };
}

async function loadLayoutSession(): Promise<{
  session: ort.InferenceSession;
  backend: "webgpu" | "wasm";
  modelBytes: number;
}> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const buffer = await fetchModelBuffer();
      if (buffer.byteLength < 1024) {
        throw new Error(
          "Screen-reading ONNX is empty. Run ./models/download_models.sh then rebuild.",
        );
      }
      configureOrtWasm();
      const wasmUrl = `${ortWasmDir()}ort-wasm-simd-threaded.wasm`;
      const wasmProbe = await fetch(wasmUrl);
      if (!wasmProbe.ok) {
        throw new Error(
          `ONNX Runtime WASM missing (${wasmProbe.status} ${wasmUrl}). Rebuild after ./models/download_models.sh.`,
        );
      }
      const { session, backend } = await createSession(
        buffer,
        !isGeckoRuntime() && (await canUseWebGpu()),
      );
      return { session, backend, modelBytes: buffer.byteLength };
    })().catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}

function resizeToLimit(
  image: HTMLImageElement | HTMLCanvasElement,
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; mapW: number; mapH: number } {
  const longest = Math.max(width, height);
  const scale = longest > LIMIT_SIDE ? LIMIT_SIDE / longest : 1;
  let rw = Math.max(32, Math.round((width * scale) / 32) * 32);
  let rh = Math.max(32, Math.round((height * scale) / 32) * 32);
  const canvas = document.createElement("canvas");
  canvas.width = rw;
  canvas.height = rh;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Could not create canvas for screen-reading model.");
  }
  ctx.drawImage(image, 0, 0, rw, rh);
  return { canvas, mapW: rw, mapH: rh };
}

function canvasToNchwBgr(canvas: HTMLCanvasElement): ort.Tensor {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Could not read pixels for screen-reading model.");
  }
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  const plane = width * height;
  const float = new Float32Array(3 * plane);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  for (let i = 0; i < plane; i += 1) {
    const p = i * 4;
    const r = data[p] / 255;
    const g = data[p + 1] / 255;
    const b = data[p + 2] / 255;
    float[i] = (b - mean[0]) / std[0];
    float[plane + i] = (g - mean[1]) / std[1];
    float[2 * plane + i] = (r - mean[2]) / std[2];
  }
  return new ort.Tensor("float32", float, [1, 3, height, width]);
}

function firstProbMap(output: ort.InferenceSession.OnnxValueMapType): {
  data: Float32Array;
  height: number;
  width: number;
} {
  const first = Object.values(output)[0];
  if (!first || !(first instanceof ort.Tensor)) {
    throw new Error("Screen-reading model returned no tensor.");
  }
  const dims = first.dims;
  const data = first.data;
  if (!(data instanceof Float32Array)) {
    throw new Error("Screen-reading model output is not float32.");
  }
  if (dims.length === 4) {
    return { data, height: dims[2], width: dims[3] };
  }
  if (dims.length === 3) {
    return { data, height: dims[1], width: dims[2] };
  }
  throw new Error("Unexpected screen-reading heatmap rank.");
}

export async function detectScreenLayout(
  image: HTMLImageElement | HTMLCanvasElement,
): Promise<VisionLayoutResult> {
  const started = performance.now();
  const { session, backend, modelBytes } = await loadLayoutSession();
  const width =
    image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height =
    image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  if (width < 1 || height < 1) {
    throw new Error("Captured frame has invalid dimensions for layout vision.");
  }

  const resized = resizeToLimit(image, width, height);
  const tensor = canvasToNchwBgr(resized.canvas);
  const inputName = session.inputNames[0];
  const output = await session.run({ [inputName]: tensor });
  const map = firstProbMap(output);
  const regions = boxesFromHeatmap(
    map.data,
    map.height,
    map.width,
    width,
    height,
  );

  return {
    regions,
    inferenceMs: Math.round(performance.now() - started),
    backend,
    modelBytes,
  };
}

export async function warmScreenLayoutModel(): Promise<"webgpu" | "wasm"> {
  const { backend } = await loadLayoutSession();
  return backend;
}
