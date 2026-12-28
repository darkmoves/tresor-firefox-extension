// Checks a response against what openapi.yaml documents for its operation:
// the status, the content type, required headers and the body's schema.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parse } from "yaml";

type Node = Record<string, any>;

const SPEC_ID = "openapi.yaml";
export const spec: Node = parse(readFileSync(join(import.meta.dirname, "..", "..", "openapi.yaml"), "utf8"));

// OpenAPI 3.1 schemas are JSON Schema 2020-12. The spec is added whole, so a
// schema's "#/components/…" references resolve inside it. strict is off for
// OpenAPI's own keywords, such as `example`.
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, SPEC_ID);

function resolve(node: Node): Node {
  if (typeof node.$ref !== "string") return node;
  const path = node.$ref.replace(/^#\//, "").split("/");
  return resolve(path.reduce((part: Node, key: string) => part[key], spec));
}

function pointer(...keys: string[]): string {
  return keys.map((key) => key.replaceAll("~", "~0").replaceAll("/", "~1")).join("/");
}

/**
 * What's wrong with a response, compared with openapi.yaml. `path` is the
 * spec's path template, such as "/api/v1/bookmarks/{id}". Empty when it matches.
 */
export function problemsWith(path: string, method: string, response: Response, body: unknown): string[] {
  const responses: Node = spec.paths[path][method].responses;
  const status = String(response.status);
  if (!responses[status]) {
    return [`${response.status} isn't a documented response for ${method.toUpperCase()} ${path}`];
  }
  const documented = resolve(responses[status]);
  const problems: string[] = [];

  for (const [name, header] of Object.entries((documented.headers ?? {}) as Node)) {
    if (resolve(header).required && !response.headers.has(name)) problems.push(`the ${name} header is missing`);
  }

  if (!documented.content) return problems;
  const contentType = response.headers.get("Content-Type")?.split(";")[0]?.trim() ?? "";
  if (!(contentType in documented.content)) {
    const expected = Object.keys(documented.content).join(" or ");
    return [...problems, `Content-Type is "${contentType || "missing"}", not ${expected}`];
  }

  const schemaPointer = documented === responses[status]
    ? pointer("paths", path, method, "responses", status, "content", contentType, "schema")
    : pointer(...(responses[status].$ref as string).replace(/^#\//, "").split("/"), "content", contentType, "schema");
  const validate = ajv.getSchema(`${SPEC_ID}#/${schemaPointer}`);
  if (!validate) return [...problems, `openapi.yaml has no schema at ${schemaPointer}`];
  if (!validate(body)) {
    for (const error of validate.errors ?? []) {
      problems.push(`the body ${error.instancePath ? `at ${error.instancePath} ` : ""}${error.message}`);
    }
  }
  return problems;
}
