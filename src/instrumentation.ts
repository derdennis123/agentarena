export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureServer } = await import("./server/init");
    await ensureServer();
  }
}
