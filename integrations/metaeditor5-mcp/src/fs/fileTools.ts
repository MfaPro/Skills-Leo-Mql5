import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { mqlRoot } from "../env/resolver.js";
import type { FileEntry } from "../types.js";
import { ALLOWED_SUBDIRS, resolveSandboxedPath, SandboxViolationError } from "./sandbox.js";

const WRITABLE_EXTENSIONS = [".mq5", ".mqh", ".mqproj", ".set"];

export function listFiles(
  dataFolder: string,
  relativeDir: string | undefined,
  opts?: { recursive?: boolean }
): FileEntry[] {
  const root = mqlRoot(dataFolder);
  const dir = relativeDir && relativeDir.length > 0 ? resolveSandboxedPath(dataFolder, relativeDir) : root;

  if (dir === root) {
    // Top level: only show the allowed sandbox subdirectories, not anything else MetaQuotes keeps there.
    return ALLOWED_SUBDIRS.filter((name) => existsSync(join(root, name))).map((name) => {
      const st = statSync(join(root, name));
      return { path: name, isDirectory: true, size: 0, mtime: st.mtime.toISOString() };
    });
  }

  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new SandboxViolationError(`Not a directory: "${relativeDir}"`);
  }

  const out: FileEntry[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      const st = statSync(full);
      out.push({
        path: relative(root, full).replace(/\\/g, "/"),
        isDirectory: entry.isDirectory(),
        size: entry.isDirectory() ? 0 : st.size,
        mtime: st.mtime.toISOString(),
      });
      if (entry.isDirectory() && opts?.recursive) walk(full);
    }
  };
  walk(dir);
  return out;
}

export function readFile(dataFolder: string, relativePath: string): { content: string; encoding: "utf8" } {
  const abs = resolveSandboxedPath(dataFolder, relativePath);
  if (!existsSync(abs) || statSync(abs).isDirectory()) {
    throw new SandboxViolationError(`Not a file: "${relativePath}"`);
  }
  return { content: readFileSync(abs, "utf8"), encoding: "utf8" };
}

export function writeFile(
  dataFolder: string,
  relativePath: string,
  content: string,
  opts?: { overwrite?: boolean; createDirs?: boolean }
): { path: string; bytesWritten: number } {
  const abs = resolveSandboxedPath(dataFolder, relativePath);

  const ext = relativePath.slice(relativePath.lastIndexOf(".")).toLowerCase();
  if (!WRITABLE_EXTENSIONS.includes(ext)) {
    throw new SandboxViolationError(
      `Refusing to write "${relativePath}": only ${WRITABLE_EXTENSIONS.join(", ")} files may be authored here`
    );
  }

  if (existsSync(abs) && !opts?.overwrite) {
    throw new SandboxViolationError(
      `"${relativePath}" already exists; pass overwrite:true to replace it`
    );
  }

  const dir = dirname(abs);
  if (!existsSync(dir)) {
    if (!opts?.createDirs) {
      throw new SandboxViolationError(
        `Parent directory for "${relativePath}" doesn't exist; pass createDirs:true to create it`
      );
    }
    mkdirSync(dir, { recursive: true });
  }

  writeFileSync(abs, content, "utf8");
  return { path: relativePath, bytesWritten: Buffer.byteLength(content, "utf8") };
}

export function deleteFile(dataFolder: string, relativePath: string): { deleted: true } {
  const abs = resolveSandboxedPath(dataFolder, relativePath);
  if (!existsSync(abs)) {
    throw new SandboxViolationError(`Not found: "${relativePath}"`);
  }
  if (statSync(abs).isDirectory()) {
    throw new SandboxViolationError(`Refusing to delete a directory: "${relativePath}"`);
  }
  rmSync(abs);
  return { deleted: true };
}
