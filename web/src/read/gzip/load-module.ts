export async function loadGzip(url: string): Promise<unknown> {
  const { default: create } = await import(/* @vite-ignore */ url);
  return create();
}
