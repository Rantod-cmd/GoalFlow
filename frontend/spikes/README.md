# Phase 0 Risk Spikes

Throwaway code that answers two risk questions before Phase 1 (`docs/phase0/07_ROADMAP.md` §2).
Do not reuse this code in the real app. Delete or archive it once the results are recorded.

## S1 — Electron main process + local Ollama

Question: can a local model return valid, schema-checked plans fast enough on our hardware?

Status: **done, 2026-11-22.** Validator tests pass (6/6). Electron window opens with
`contextIsolation`, `sandbox`, no `nodeIntegration`, and a preload-only API. Measured on the dev PC
(GTX 1650 4 GB VRAM, 16 GB RAM, Ollama 0.40.16, model 100% on GPU).

### Run

1. Install Ollama for Windows from https://ollama.com and start it.
2. Pull one or two small models that fit 4 GB VRAM, for example:
   ```
   ollama pull qwen2.5:3b
   ollama pull llama3.2:3b
   ```
3. Benchmark (7 goals, English and Thai, 3 runs each):
   ```
   cd frontend/spikes/s1-electron-ollama
   npm install
   npm run bench -- qwen2.5:3b llama3.2:3b
   ```
4. Try the Electron window: `npm start`.

If `npm start` fails with `Cannot read properties of undefined (reading 'handle')`, the shell has
`ELECTRON_RUN_AS_NODE=1` set (VS Code sets it for some processes). Unset it first:
PowerShell `Remove-Item Env:ELECTRON_RUN_AS_NODE`, bash `unset ELECTRON_RUN_AS_NODE`.

If `node_modules/electron/dist` is missing after install, run `node node_modules/electron/install.js`.

### Pass criteria (proposed)

| Metric | Target |
|---|---|
| Valid plans (JSON + schema + semantic checks) | ≥ 90% |
| Median time per plan | ≤ 30 s |
| Thai goals produce Thai task titles | Most runs |

### Results (2026-11-22, 7 goals × 3 runs per model)

| Model | Valid plans | Median | p90 | Failures |
|---|---|---|---|---|
| `qwen2.5:3b` | **95%** (20/21) | **7.4 s** | 12.7 s | 1 × invalid JSON (output hit the length cap on a Thai goal, 40 s) |
| `llama3.2:3b` | 76% (16/21) | 9.8 s | 23.0 s | 5 × schema (failed both English thesis/Spanish goals repeatedly) |

- Thai goals → Thai task titles on both models.
- First run hung > 120 s on one Thai goal: a small model can loop. Fix kept for the real app:
  cap output (`num_predict`) and treat timeouts as normal failures.
- Plans are short (3–9 tasks) and estimates are rough. Fine as a first draft that the user
  reviews; not a substitute for the deterministic scheduler.

### Conclusion

- Local structured output works on this hardware: `qwen2.5:3b` meets the targets
  (≥ 90% valid, ≤ 30 s median). Proposed default model for development: `qwen2.5:3b`.
- Validation + retry is required, not optional: ~5% of outputs still fail.
- ADR 0006/0008 need no change. Final model choice (Q9) stays open until tested on more hardware.

## S2 — Expo offline outbox + timer alerts

Question: does an `expo-sqlite` outbox survive offline use and app restarts, and do focus/break
timer alerts fire when the app is in the background?

Status: app built (Expo SDK 58, TypeScript). Stub sync API tests pass (4/4: idempotent replay,
conflict, same-change no-conflict, pull cursor). `tsc` clean, Android bundle exports, `expo-doctor`
20/20. **Not yet tested on a real phone.**

### Run

1. On the PC, start the stub API (no auth, LAN only — stop it when done):
   ```
   cd frontend/spikes/s2-expo-offline
   npm install
   npm run stub-api
   ```
2. Find the PC's LAN IP (`ipconfig`), then start Expo with it:
   ```
   # PowerShell
   $env:EXPO_PUBLIC_API_URL="http://<PC-IP>:4000"; npx expo start
   ```
   Allow Node through Windows Firewall on private networks if asked.
3. Install **Expo Go** on the phone (same Wi-Fi) and scan the QR code.

### Test checklist

| # | Step | Expected |
|---|---|---|
| 1 | Open app online | 5 tasks appear, "Synced at …" |
| 2 | Airplane mode, tap 3 tasks | Status changes at once, "3 change(s) waiting" |
| 3 | Force-close app, reopen (still offline) | Changes and pending count still there |
| 4 | Turn network back on | Within 15 s: "0 change(s) waiting" |
| 5 | Go offline, mark task 2 done; on PC run `curl -X POST http://localhost:4000/admin/set-status -H "Content-Type: application/json" -d "{\"id\":\"task-2\",\"status\":\"skipped\"}"`; go online | "Needs attention" shows conflict; Keep mine / Use server both work |
| 6 | Start focus (test lengths on), lock phone | Alert "Focus block done" after 1 min |
| 7 | Start break, switch to another app | Alert "Break is over" after 30 s |
| 8 | Start break, force-close app | Alert still arrives; reopening shows "Break finished" |
| 9 | Repeat 6–8 on iPhone if available | Same |

### Results

_Fill in after testing on a device._
