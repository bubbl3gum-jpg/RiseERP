/**
 * Local filesystem-based object storage.
 * Replaces the Replit sidecar object storage with a local ./uploads directory.
 * Drop-in replacement — same public interface as the original.
 */
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import { Readable } from "stream";

const UPLOAD_DIR = process.env.LOCAL_UPLOAD_DIR || path.resolve(process.cwd(), "uploads");

// Ensure upload directory exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
  }
}

export class TransferImportStorage {
  private resolvePath(fileKey: string): string {
    // Audit finding H-08: prevent path traversal. We require the resolved
    // absolute path to be a strict descendant of UPLOAD_DIR.
    if (typeof fileKey !== "string" || fileKey.length === 0) {
      throw new Error("Invalid fileKey");
    }
    if (fileKey.includes("\0")) {
      throw new Error("Null byte in fileKey");
    }
    const relative = fileKey.replace(/^\/+/, "");
    if (path.isAbsolute(relative)) {
      throw new Error("Absolute fileKey is not allowed");
    }
    const base = path.resolve(UPLOAD_DIR);
    const resolved = path.resolve(base, relative);
    if (resolved !== base && !resolved.startsWith(base + path.sep)) {
      throw new Error(`Path traversal blocked: ${fileKey}`);
    }
    return resolved;
  }

  // Returns a fake "presigned" upload URL — actual upload is handled by multer
  async generatePresignedUploadUrl(
    fileName: string,
    _contentType: string
  ): Promise<{
    uploadId: string;
    presignedUrl: string;
    fileKey: string;
    expiresInSeconds: number;
  }> {
    const uploadId = `imp_${randomUUID().replace(/-/g, "")}`;
    const dateStr = new Date().toISOString().split("T")[0];
    const fileKey = `transfers/${dateStr}/${uploadId}/${fileName}`;

    // The "presigned URL" points to our own upload endpoint
    const presignedUrl = `/api/uploads/${uploadId}?fileKey=${encodeURIComponent(fileKey)}`;

    return { uploadId, presignedUrl, fileKey, expiresInSeconds: 900 };
  }

  // Returns a File-like object compatible with the callers that read it as a stream
  async getImportFile(fileKey: string): Promise<{ createReadStream: () => fs.ReadStream }> {
    const filePath = this.resolvePath(fileKey);
    if (!fs.existsSync(filePath)) {
      throw new ObjectNotFoundError();
    }
    return {
      createReadStream: () => fs.createReadStream(filePath),
    };
  }

  async streamFileContent(fileKey: string): Promise<NodeJS.ReadableStream> {
    const file = await this.getImportFile(fileKey);
    return file.createReadStream();
  }

  async getFileSize(fileKey: string): Promise<number> {
    const filePath = this.resolvePath(fileKey);
    if (!fs.existsSync(filePath)) {
      throw new ObjectNotFoundError();
    }
    return fs.statSync(filePath).size;
  }

  async getObjectEntityUploadURL(): Promise<string> {
    const uploadId = `upload_${randomUUID().replace(/-/g, "")}`;
    const fileKey = `uploads/${uploadId}`;
    return `/api/uploads/${uploadId}?fileKey=${encodeURIComponent(fileKey)}`;
  }

  async getFileContent(fileUrl: string): Promise<Buffer> {
    try {
      // Accept both a fileKey path and a local /api/uploads URL
      let fileKey = fileUrl;
      if (fileUrl.includes("?fileKey=")) {
        const url = new URL(fileUrl, "http://localhost");
        fileKey = decodeURIComponent(url.searchParams.get("fileKey") || "");
      }
      const filePath = this.resolvePath(fileKey);
      if (!fs.existsSync(filePath)) {
        throw new ObjectNotFoundError();
      }
      return fs.readFileSync(filePath);
    } catch (error) {
      console.error("Error reading file content:", error);
      throw new Error("Failed to read file content");
    }
  }

  // Save a file buffer to local storage (used by multer upload handler)
  saveFile(fileKey: string, buffer: Buffer): void {
    const filePath = this.resolvePath(fileKey);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, buffer);
  }
}

export const transferImportStorage = new TransferImportStorage();
