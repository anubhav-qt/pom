import type { OpenApiDoc } from "../store";

type Operation = OpenApiDoc["paths"][string][string];

/** How many routes a "no such route" answer lists. */
const HINT_LIMIT = 12;

/** One route as store_api_routes shows it: method, path, summary, tags and parameters. */
function routeLine(method: string, path: string, op: Operation): string {
  let line = `${method.toUpperCase()} ${path.replace(/^\/api\/v1/, "")}`;
  if (op.summary) {
    line += ` — ${op.summary}`;
  }
  if (op.tags?.length) {
    line += ` [${op.tags.join(", ")}]`;
  }
  if (op.parameters?.length) {
    const params = op.parameters.map((p) => {
      const mark = p.required ? "*" : "";
      return `${p.in}:${p.name}${mark}`;
    });
    line += ` (${params.join(", ")})`;
  }
  return line;
}

/** Every route line, or only those that mention the filter text. */
export function routeLines(doc: OpenApiDoc, filter?: string): string[] {
  const want = filter?.toLowerCase();
  const lines: string[] = [];
  for (const [path, methods] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      const line = routeLine(method, path, op);
      if (!want || line.toLowerCase().includes(want)) {
        lines.push(line);
      }
    }
  }
  return lines;
}

/** The first part of a path: "/products/abc/variants?x=1" gives "products". */
function firstPart(path: string): string {
  const bare = path.split("?")[0].replace(/^\/api\/v1(?=\/)/, "");
  return bare.split("/").filter(Boolean)[0] ?? "";
}

/**
 * The error for a route the API doesn't have, with the real routes that start the same way,
 * so the next try uses one of them instead of another guess.
 */
export function missingRouteText(message: string, path: string, doc: OpenApiDoc): string {
  const part = firstPart(path);
  const near = routeLines(doc).filter((line) => firstPart(line.split(" ")[1] ?? "") === part);
  if (!part || near.length === 0) {
    return `${message}\nThere is no such route; store_api_routes lists every route.`;
  }
  const shown = near.slice(0, HINT_LIMIT).join("\n");
  let text = `${message}\nThere is no such route. The routes under /${part}:\n${shown}`;
  if (near.length > HINT_LIMIT) {
    text += `\n(${near.length - HINT_LIMIT} more: store_api_routes with filter "/${part}")`;
  }
  return text;
}
