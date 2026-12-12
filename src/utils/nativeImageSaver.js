const MIME_TYPE = "image/png";
let lastFilenameSecond = "";

function createFilename(date = new Date()) {
  let timestamp = date;
  const pad = (value) => String(value).padStart(2, "0");
  let stamp = formatTimestamp(timestamp, pad);
  if (stamp <= lastFilenameSecond) {
    timestamp = new Date(timestamp.getTime() + 1000);
    stamp = formatTimestamp(timestamp, pad);
  }
  lastFilenameSecond = stamp;
  return `CHiPER_${stamp}.png`;
}

function formatTimestamp(date, pad) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function getNativeSaveMethod() {
  const median = window.median;
  const inMedianAndroidApp = Boolean(
    median && /Android/i.test(navigator.userAgent)
  );
  const method = median?.chiper?.saveEncryptedImage;
  return inMedianAndroidApp && typeof method === "function" ? method : null;
}

function downloadWithBrowser(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Keep the URL alive long enough for Android WebViews to process the download.
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Native bridge contract: saveEncryptedImage({ image: ArrayBuffer, mimeType, filename })
 * resolves with { success: true } after the file is written, or rejects/returns
 * { success: false, error } on failure. Android must implement this bridge method.
 */
export async function saveEncryptedImage(blob) {
  if (!(blob instanceof Blob) || blob.type !== MIME_TYPE) {
    throw new Error("Expected the final encrypted image as an image/png Blob.");
  }

  const filename = createFilename();
  const saveNative = getNativeSaveMethod();

  if (!saveNative) {
    downloadWithBrowser(blob, filename);
    return { method: "browser", filename };
  }

  try {
    // ArrayBuffer is binary-safe and avoids expanding large image data to Base64.
    const result = await saveNative.call(window.median.chiper, {
      image: await blob.arrayBuffer(),
      mimeType: MIME_TYPE,
      filename,
    });
    if (result?.success !== true) {
      throw new Error(result?.error || "The native saver did not confirm the file was saved.");
    }
    return { method: "native", filename };
  } catch (error) {
    throw new Error(`CHiPER folder save failed: ${error?.message || "Unknown native saving error."}`);
  }
}

export function downloadEncryptedImage(blob) {
  const filename = createFilename();
  downloadWithBrowser(blob, filename);
  return filename;
}
