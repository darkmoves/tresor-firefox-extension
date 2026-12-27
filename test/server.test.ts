import { describe, expect, it } from "vitest";
import { parseServerAddress, ServerAddressError } from "../src/lib/server.ts";

describe("parseServerAddress (CONTRACT.md §1)", () => {
  it.each([
    ["read.example.com", "https://read.example.com", "https://read.example.com/*"],
    ["  https://read.example.com/  ", "https://read.example.com", "https://read.example.com/*"],
    ["example.com/readlater//", "https://example.com/readlater", "https://example.com/*"],
    ["https://example.com:8443/app", "https://example.com:8443/app", "https://example.com/*"],
    ["http://localhost:3000", "http://localhost:3000", "http://localhost/*"],
    ["http://127.0.0.1:3000/", "http://127.0.0.1:3000", "http://127.0.0.1/*"],
    ["HTTPS://Read.Example.com", "https://read.example.com", "https://read.example.com/*"],
  ])("normalizes %j", (input, url, permission) => {
    expect(parseServerAddress(input)).toEqual({ url, permission });
  });

  it.each([
    ["", "Enter your server's address."],
    ["http://read.example.com", "The address must start with https://."],
    ["ftp://read.example.com", "The address must start with https://."],
    ["https://me:secret@read.example.com", "The address can't include a user name or password."],
    ["https://read.example.com/?a=1", "The address can't include ? or #."],
    ["https://read.example.com/#top", "The address can't include ? or #."],
    ["https://", "That isn't a valid web address."],
  ])("refuses %j", (input, message) => {
    expect(() => parseServerAddress(input)).toThrow(new ServerAddressError(message));
  });
});
