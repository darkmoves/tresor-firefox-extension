// The one server this build talks to. scripts/build.ts bakes the address in
// from SERVER_URL, since an extension can't read environment variables once
// it's running. Another backend needs its own build.
import { parseServerAddress, type Server } from "./server.ts";

declare const __SERVER_URL__: string;

export const SERVER: Server = parseServerAddress(__SERVER_URL__);
