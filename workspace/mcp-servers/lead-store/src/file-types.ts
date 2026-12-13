export const SUPPORTED_TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".json",
  ".csv",
  ".yaml",
  ".yml",
  ".xml",
  ".html",
  ".htm",
]);

/** 与 desktop `library-image.ts` / US-I-13 对齐 */
export const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
]);

export const OFFICE_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx"]);
const LEGACY_OFFICE_EXTENSIONS = new Set([".doc", ".xls", ".ppt"]);

export type FileSupportStatus = "supported" | "office" | "image" | "pdf" | "special" | "unknown";

export function getFileExtension(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  const slash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  if (dot <= slash + 1) {
    return "";
  }
  return filePath.slice(dot).toLowerCase();
}

export function classifyInputFile(filePath: string): FileSupportStatus {
  const ext = getFileExtension(filePath);
  if (SUPPORTED_TEXT_EXTENSIONS.has(ext)) {
    return "supported";
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return "image";
  }
  if (ext === ".pdf") {
    return "pdf";
  }
  if (OFFICE_EXTENSIONS.has(ext)) return "office";
  if (LEGACY_OFFICE_EXTENSIONS.has(ext)) return "special";
  return "unknown";
}

export function legacyOfficeMessage(filePath: string): string {
  const ext = getFileExtension(filePath);
  return `不支持旧版 ${ext} 文件，请先另存为 ${ext}x 后重新选择。`;
}

export const IMAGE_FILE_MESSAGE =
  "图片文件，请用 Read 多模态读取并提取产品信息。";

export const DOCUMENT_FILE_MESSAGE =
  "请使用 document-reader 的 document_info、document_search、document_read 阅读原件，图表和扫描件可用 document_render 查看或识别。";
