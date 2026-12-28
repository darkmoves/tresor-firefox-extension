// The /api/v1 client: generated types, Bearer tokens, and one refresh and
// retry on 401 (CONTRACT.md §3).
import createClient from "openapi-fetch";
import type { components, paths } from "./api-types.ts";
import { currentAccessToken, NotConnectedError, refreshAccessToken } from "./auth.ts";
import { type Account, clearConnection, getConnection, saveConnection } from "./connection.ts";

export type Bookmark = components["schemas"]["Bookmark"];
export type PageDetails = components["schemas"]["PageDetails"];
type Problem = components["schemas"]["Problem"];

export class ApiError extends Error {
  constructor(
    message: string,
    /** The HTTP status, or 0 when the server couldn't be reached. */
    readonly status: number,
    readonly code?: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

function withToken(request: Request, token: string): Request {
  const authorized = new Request(request);
  authorized.headers.set("Authorization", `Bearer ${token}`);
  return authorized;
}

/** Sends `request` with the access token, refreshing and retrying once on 401. */
async function sendAuthorized(request: Request): Promise<Response> {
  const token = await currentAccessToken();
  const response = await fetch(withToken(request.clone(), token));
  if (response.status !== 401) return response;

  const fresh = await refreshAccessToken(token);
  const retried = await fetch(withToken(request.clone(), fresh));
  if (retried.status === 401) {
    await clearConnection();
    throw new NotConnectedError("Your connection was removed. Connect again.");
  }
  return retried;
}

async function client() {
  const connection = await getConnection();
  if (!connection) throw new NotConnectedError();
  const api = createClient<paths>({ baseUrl: connection.server, fetch: sendAuthorized });
  return { api, server: connection.server };
}

function messageFor(status: number, problem: Partial<Problem> | undefined, retryAfter?: number): string {
  if (status === 429) {
    return retryAfter ? `Too many requests. Try again in ${retryAfter} seconds.` : "Too many requests. Try again soon.";
  }
  if (problem?.detail) return problem.detail;
  if (status === 403) return "This connection isn't allowed to save. Connect again.";
  if (status === 404) return "That bookmark doesn't exist any more.";
  if (status === 422) return "This page can't be saved.";
  if (status >= 500) return "The server had a problem. Try again.";
  return `The server refused the request (${status}).`;
}

function apiError(response: Response, body: unknown): ApiError {
  const problem = typeof body === "object" && body !== null ? (body as Partial<Problem>) : undefined;
  const retryAfterHeader = Number(response.headers.get("Retry-After"));
  const retryAfter = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 ? retryAfterHeader : undefined;
  return new ApiError(messageFor(response.status, problem, retryAfter), response.status, problem?.code, retryAfter);
}

/** Runs a request, turning network failures into an ApiError with status 0. */
async function attempt<T>(server: string, request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof TypeError) {
      throw new ApiError(`Couldn't reach ${new URL(server).host}. Check your connection and try again.`, 0);
    }
    throw error;
  }
}

/** Fetches who's connected and stores it with the connection. */
export async function loadAccount(): Promise<Account> {
  const { api, server } = await client();
  const { data, error, response } = await attempt(server, () => api.GET("/api/v1/me"));
  if (!data) throw apiError(response, error);

  const account: Account = {
    displayName: data.user.display_name,
    serverName: data.server.name,
    appUrl: data.server.app_url,
  };
  const connection = await getConnection();
  if (connection) await saveConnection({ ...connection, account });
  return account;
}

/** The bookmark saved for `url`, or undefined if it isn't saved. */
export async function findBookmark(url: string): Promise<Bookmark | undefined> {
  const { api, server } = await client();
  const { data, error, response } = await attempt(server, () =>
    api.GET("/api/v1/bookmarks", { params: { query: { url } } }),
  );
  if (!data) throw apiError(response, error);
  return data.bookmarks[0];
}

/** A message to show for an error from this client. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof NotConnectedError) return error.message;
  return "Something went wrong. Try again.";
}

export async function saveBookmark(url: string, page?: PageDetails): Promise<{ bookmark: Bookmark; created: boolean }> {
  const { api, server } = await client();
  const body = page && Object.keys(page).length > 0 ? { url, page } : { url };
  const { data, error, response } = await attempt(server, () => api.POST("/api/v1/bookmarks", { body }));
  if (!data) throw apiError(response, error);
  return { bookmark: data.bookmark, created: response.status === 201 };
}

export async function deleteBookmark(id: string): Promise<void> {
  const { api, server } = await client();
  const { error, response } = await attempt(server, () =>
    api.DELETE("/api/v1/bookmarks/{id}", { params: { path: { id } } }),
  );
  if (!response.ok) throw apiError(response, error);
}
