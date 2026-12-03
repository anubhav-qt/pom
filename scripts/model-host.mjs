// Seelie's photo models (cut-out, retouching, selection, upscaling), run through
// onnxruntime-node in a process of their own: src/lib/seelie/media/models.ts forks this
// file and sends it tensors. A model at 1024x1024 takes gigabytes; kept out here, the
// kernel stops this process first when the OMS runs short of memory (models.ts raises its
// oom_score_adj), and the OMS process holding Seelie's reply carries on. It ends when the
// OMS lets go of it (disconnects) after a few idle minutes, and all its memory with it.
//
//   parent → { id, op: "open", file, threads }          ← { id, inputNames, outputNames }
//   parent → { id, op: "run", file, threads, feeds }    ← { id, outputs }
//   (an error)                                           ← { id, error }
//
// A tensor travels as { type, data, dims }: the IPC channel is "advanced" (structured
// clone), which carries typed arrays as they are.
import ort from "onnxruntime-node";

const sessions = new Map();

// No CPU arena or memory pattern: with them, onnxruntime holds on to the memory of past
// runs in its own pools. Measured on 2026-12-03 in the production image (linux/amd64, 4 threads), two
// BiRefNet cut-outs then two SlimSAM selections peaked at 7.4 GB and rested at 1.4 GB
// without them; with them, the same runs passed 13.9 GB, over the OMS's 12 GB cap.
// Closing the other models before opening one saved nothing more, so they stay open.
const SESSION_OPTIONS = {
  graphOptimizationLevel: "all",
  enableCpuMemArena: false,
  enableMemPattern: false,
  logSeverityLevel: 3,
};

function session(file, threads) {
  let s = sessions.get(file);
  if (!s) {
    s = ort.InferenceSession.create(file, { ...SESSION_OPTIONS, intraOpNumThreads: threads });
    s.catch(() => sessions.delete(file));
    sessions.set(file, s);
  }
  return s;
}

async function handle(msg) {
  const model = await session(msg.file, msg.threads);
  if (msg.op === "open") return { inputNames: [...model.inputNames], outputNames: [...model.outputNames] };
  const feeds = {};
  for (const [name, t] of Object.entries(msg.feeds)) feeds[name] = new ort.Tensor(t.type, t.data, t.dims);
  const out = await model.run(feeds);
  const outputs = {};
  for (const [name, t] of Object.entries(out)) {
    outputs[name] = { type: t.type, data: t.data, dims: [...t.dims] };
    t.dispose?.();
  }
  return { outputs };
}

process.on("message", (msg) => {
  handle(msg).then(
    (res) => process.send?.({ id: msg.id, ...res }),
    (err) => process.send?.({ id: msg.id, error: err instanceof Error ? err.message : String(err) }),
  );
});
// The OMS let go of it, or the OMS process itself ended.
process.on("disconnect", () => process.exit(0));
