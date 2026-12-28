import { describe, expect, it } from "vitest";
import { SERVER as BUILT_IN } from "../src/lib/built-in-server.ts";
import { getConnection, saveConnection } from "../src/lib/connection.ts";
import { connected, SERVER } from "./support/server.ts";

describe("getConnection", () => {
  it("returns the connection to the built-in server", async () => {
    expect(BUILT_IN.url).toBe(SERVER);
    const connection = await connected();
    expect(await getConnection()).toEqual(connection);
  });

  it("ignores a connection to another server, left by an older build", async () => {
    await saveConnection({ server: "https://other.example.com", permission: "https://other.example.com/*", accessToken: "a" });
    expect(await getConnection()).toBeUndefined();
  });
});
