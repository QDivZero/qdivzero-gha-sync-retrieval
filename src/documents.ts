import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import type { GitHubContext } from "./inputs.js";

export const SUPPORTED_EXTENSIONS = new Set([
  "md", "pdf", "docx", "dotx", "pptx", "potx", "xlsx",
  "odt", "ott", "ods", "ots", "odp", "otp",
  "csv", "asciidoc", "adoc", "html", "htm", "xhtml", "vtt", "xml", "json",
  "png", "jpg", "jpeg", "tiff", "tif", "bmp", "webp",
]);

const MAX_FILE_BYTES = 50 * 1024 * 1024;

interface DocumentReference {
  id: string;
  metadata: Record<string, string>;
}

export interface TextDocument extends DocumentReference {
  content: string;
}

export interface AttachmentDocument extends DocumentReference {
  filename: string;
  file: Blob;
}

export type IndexDocument = TextDocument | AttachmentDocument;

function encodePath(relativePath: string): string {
  return relativePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

export function fileExtension(relativePath: string): string {
  const filename = posix.basename(relativePath);
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
}

export function documentId(relativePath: string): string {
  return createHash("md5").update(relativePath).digest("hex");
}

function documentReference(relativePath: string, context: GitHubContext): DocumentReference {
  const filename = posix.basename(relativePath);
  return {
    id: documentId(relativePath),
    metadata: {
      action: "qdivzero-gha-sync-retrieval",
      repo: context.repository,
      path: relativePath,
      ref: context.refName,
      commit: context.sha,
      title: filename.replace(/\.[^.]+$/, "") || filename,
      url: `${context.serverUrl}/${context.repository}/blob/${context.sha}/${encodePath(relativePath)}`,
    },
  };
}

export function buildDocument(relativePath: string, content: string, context: GitHubContext): TextDocument {
  return { ...documentReference(relativePath, context), content };
}

export async function readTrackedDocument(relativePath: string, context: GitHubContext): Promise<IndexDocument | undefined> {
  const path = join(context.workspace, relativePath);
  if (fileExtension(relativePath) === "md") {
    const content = await readFile(path, "utf8");
    return content.trim() === "" ? undefined : buildDocument(relativePath, content, context);
  }

  if (!(await lstat(path)).isFile()) {
    throw new Error(`Attachment ${JSON.stringify(relativePath)} must be a regular file.`);
  }
  const file = await openAsBlob(path);
  if (file.size === 0) return undefined;
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`Attachment ${JSON.stringify(relativePath)} exceeds the Retrieval API limit of 50 MiB.`);
  }
  return { ...documentReference(relativePath, context), filename: posix.basename(relativePath), file };
}
