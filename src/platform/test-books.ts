// Local test books are served by the dev server only; release builds list none.
const route = "/__test-books";

export async function listTestBooks(): Promise<string[]> {
  if (!import.meta.env.DEV) return [];
  try {
    const response = await fetch(`${route}/`);
    return response.ok ? await response.json() : [];
  } catch {
    return [];
  }
}

export async function readTestBook(name: string): Promise<Uint8Array> {
  const response = await fetch(`${route}/${encodeURIComponent(name)}`);
  if (!response.ok) throw new Error(`无法读取测试书籍 ${name}`);
  return new Uint8Array(await response.arrayBuffer());
}
