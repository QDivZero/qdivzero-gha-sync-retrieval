import * as core from "@actions/core";
import { createQDivZeroClient } from "@qdivzero/qdivzero-js";
import { readGitHubContext, readInputs, versionedBaseUrl } from "./inputs.js";
import { listTrackedDocuments } from "./git.js";
import { readTrackedDocument, type IndexDocument } from "./documents.js";
import { ApiError, createRetrievalApi, indexAll, resolveDatabaseID } from "./retrieval.js";
import { publishSummary } from "./summary.js";
import { cleanupDocuments, createCleanupApi } from "./cleanup.js";

export async function run(): Promise<void> {
  const inputs = readInputs();
  core.setSecret(inputs.apiKey);
  const context = readGitHubContext();
  const baseUrl = versionedBaseUrl(inputs.baseUrl);

  const api = createRetrievalApi(
    createQDivZeroClient({
      apiKey: inputs.apiKey,
      baseUrl: baseUrl.replace(/\/v1$/, ""),
      loadCredentialsFile: false,
    }),
  );

  const databaseId = await resolveDatabaseID(api, inputs.databaseId, inputs.databaseSlug);
  const files = await listTrackedDocuments(context.workspace, inputs.paths, inputs.exclude, inputs.extensions);
  const cleanup = (indexedPaths: string[]) => cleanupDocuments(createCleanupApi(baseUrl, inputs.apiKey), databaseId, {
    repository: context.repository,
    ref: context.refName,
    trackedPaths: files,
    indexedPaths,
    include: inputs.paths,
    exclude: inputs.exclude,
    extensions: inputs.extensions,
    prune: inputs.prune,
    removeLegacy: inputs.removeLegacy,
  });

  if (files.length === 0) {
    if (inputs.prune) throw new Error("Refusing to prune because no matching tracked files were found.");
    core.warning("No tracked files matched the configured extensions and path patterns.");
    await publishSummary({
      databaseId,
      files: 0,
      documents: 0,
      indexed: 0,
      skipped: 0,
    });
    return;
  }

  let skipped = 0;
  const documents: IndexDocument[] = [];

  for (const file of files) {
    const document = await readTrackedDocument(file, context);
    if (document === undefined) skipped += 1;
    else documents.push(document);
  }

  if (skipped > 0) {
    core.warning(`Skipped ${skipped} empty file(s).`);
  }

  if (documents.length === 0) {
    core.warning("No indexable content found in the selected files.");
    const { removed } = inputs.prune ? await cleanup([]) : { removed: 0 };
    await publishSummary({
      databaseId,
      files: files.length,
      documents: 0,
      indexed: 0,
      skipped,
      removed,
    });
    return;
  }

  const { indexed, chunksIndexed } = await indexAll(api, databaseId, documents, inputs.batchSize, {
    chunking: inputs.chunking,
    requireIndexedCount: inputs.prune || inputs.removeLegacy,
    onBatch: ({ batch, totalBatches, size }) => {
      core.info(`Indexing batch ${batch}/${totalBatches} (${size} documents).`);
    },
  });

  const { removed } = await cleanup(documents.map((doc) => doc.metadata.path));

  await publishSummary({
    databaseId,
    files: files.length,
    documents: documents.length,
    indexed,
    skipped,
    chunksIndexed,
    removed,
  });
}

run().catch((error: unknown) => {
  if (error instanceof ApiError) {
    core.setFailed(error.message);
    return;
  }
  core.setFailed(error instanceof Error ? error.message : String(error));
});
