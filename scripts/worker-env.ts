// Imported first by scripts/worker.ts. GitHub passes a missing secret as an empty string; the app's code expects a
// missing setting to be absent (so its defaults apply), exactly as on Vercel. Remove the empty ones.
for (const [k, v] of Object.entries(process.env)) if (v === "") delete process.env[k];
export {};
