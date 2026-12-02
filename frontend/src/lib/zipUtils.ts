/**
 * Read the central directory of a local .zip file without decompressing its
 * contents. This is fast (sub-second even for multi-GB files) and happens
 * entirely in the browser before any bytes are sent to the server.
 *
 * Uses a dynamic import() so @zip.js/zip.js is not part of the initial bundle.
 */
export async function getZipEntryNames(file: File): Promise<string[]> {
  const { ZipReader, BlobReader } = await import("@zip.js/zip.js");
  const zipReader = new ZipReader(new BlobReader(file));
  try {
    const entries = await zipReader.getEntries();
    return entries.map((entry) => entry.filename);
  } finally {
    await zipReader.close();
  }
}
