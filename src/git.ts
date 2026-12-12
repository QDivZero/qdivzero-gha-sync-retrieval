import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { minimatch } from "minimatch";
import { fileExtension } from "./documents.js";

const execFileAsync = promisify(execFile);

export function matchesDocumentPath(file: string, include: string[], exclude: string[], extensions: string[]): boolean {
  if (!extensions.includes(fileExtension(file))) return false;
  const included = include.length === 0 || include.some((pattern) => minimatch(file, pattern, { dot: true }));
  return included && !exclude.some((pattern) => minimatch(file, pattern, { dot: true }));
}

export async function listTrackedDocuments(
  workspace: string,
  include: string[],
  exclude: string[],
  extensions: string[],
): Promise<string[]> {
  let stdout: string;
  try {
    const result = await execFileAsync("git", ["-C", workspace, "ls-files", "-z"], {
      maxBuffer: 20 * 1024 * 1024,
    });
    stdout = result.stdout;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to list tracked files in ${workspace}: ${message}`);
  }

  return stdout
    .split("\0")
    .filter((file) => file.length > 0 && matchesDocumentPath(file, include, exclude, extensions))
    .sort();
}
