import { chmodSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "fs";
import path from "path";

/** Create an owner-only directory, including when it already exists. */
export function secureDirectory(directory: string): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
}

/** Persist text with owner-only permissions and tighten existing files too. */
export function writePrivateText(filePath: string, contents: string): void {
  secureDirectory(path.dirname(filePath));
  writeFileSync(filePath, contents, { encoding: "utf8", mode: 0o600 });
  chmodSync(filePath, 0o600);
}

export function writePrivateJson(filePath: string, value: unknown): void {
  writePrivateText(filePath, JSON.stringify(value, null, 2));
}

/** Tighten an existing regular file without following symbolic links. */
export function secureExistingFile(filePath: string): void {
  try {
    if (lstatSync(filePath).isFile()) chmodSync(filePath, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Repair permissions on pre-existing JSON records without following symlinks. */
export function secureExistingJsonFiles(directory: string): void {
  for (const name of readdirSync(directory)) {
    const filePath = path.join(directory, name);
    const stat = lstatSync(filePath);
    if (stat.isFile() && name.endsWith(".json")) chmodSync(filePath, 0o600);
  }
}
