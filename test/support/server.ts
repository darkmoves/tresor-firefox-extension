// A fake server: stubs fetch, records requests, and answers with the examples in openapi.yaml.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { parse } from "yaml";
import { type Connection, saveConnection } from "../../src/lib/connection.ts";

export const SERVER = "https://read.example.com";

type Spec = Record<string, any>;
const spec: Spec = parse(readFileSync(new URL("../../openapi.yaml", import.meta.url), "utf8"));

function resolve(node: Spec): Spec {
  if (!node.$ref) return node;
  const path = (node.$ref as string).replace(/^#\//, "").split("/");
  return resolve(path.reduce((part: Spec, key) => part[key], spec));
}

/** The example response the spec gives for an operation and status. */
export function example(path: string, method: string, status: number, name?: string): Response {
  const response = resolve(spec.paths[path][method].responses[String(status)]);
  if (!response.content) return new Response(null, { status });

  const [type, media] = Object.entries(response.content as Spec)[0]!;
  const body = media.example ?? resolve((Object.entries(media.examples) as [string, Spec][])
    .find(([key]) => name === undefined || key === name)![1]).value;
  const headers = new Headers({ "Content-Type": type });
  for (const [header, definition] of Object.entries((response.headers ?? {}) as Spec)) {
    const value = resolve(definition).schema?.example ?? resolve(definition).example;
    if (value !== undefined) headers.set(header, String(value));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Stubs fetch with `handler` and returns every request it received. */
export function mockFetch(handler: (request: Request) => Response | Promise<Response>): Request[] {
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request.clone());
      return handler(request);
    }),
  );
  return requests;
}

export async function connected(overrides: Partial<Connection> = {}): Promise<Connection> {
  const connection: Connection = {
    server: SERVER,
    permission: "https://read.example.com/*",
    accessToken: "access-1",
    refreshToken: "refresh-1",
    expiresAt: Date.now() + 3_600_000,
    ...overrides,
  };
  await saveConnection(connection);
  return connection;
}
