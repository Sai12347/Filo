import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ALLOWED_ROOT_FILES = [
  'index.html',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'server.ts',
  'docker-compose.yml',
  '.env.example',
  '.gitignore',
  '.npmrc',
  'metadata.json',
  'firebase-applet-config.json',
];

const ALLOWED_DIRS = ['src', 'python-backend'];

const EXCLUDED_NAMES = new Set([
  'node_modules',
  'dist',
  '.git',
  '.playwright-cli',
  'uploads',
  '__pycache__',
  '.venv',
  'venv',
  'data',
  '.env',
  '.env.local',
  '.env.production',
  '.DS_Store',
]);

interface ZipEntry {
  name: string;
  data: Buffer;
}

function collectFilesRecursively(rootDir: string, currentDir: string, entries: ZipEntry[]): void {
  if (!fs.existsSync(currentDir)) return;
  const items = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const item of items) {
    if (EXCLUDED_NAMES.has(item.name)) continue;
    if (item.name.endsWith('.pyc') || item.name.endsWith('.pyo') || item.name.startsWith('.env.')) {
      if (item.name !== '.env.example') continue;
    }

    const absPath = path.join(currentDir, item.name);
    if (item.isDirectory()) {
      collectFilesRecursively(rootDir, absPath, entries);
    } else if (item.isFile()) {
      const relPath = path.relative(rootDir, absPath).split(path.sep).join('/');
      entries.push({
        name: `complexity-ai/${relPath}`,
        data: fs.readFileSync(absPath),
      });
    }
  }
}

/**
 * Encodes an array of file entries into a standard PKZIP (DEFLATE) Buffer
 * using only Node.js built-in zlib (deflateRawSync + crc32).
 */
export function createZipBuffer(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const crc = zlib.crc32(uncompressed) >>> 0;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // compression method: DEFLATE
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5821, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x5821, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0); // EOCD signature
  endRecord.writeUInt16LE(0, 4); // disk number
  endRecord.writeUInt16LE(0, 6); // start disk
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

/**
 * Builds a clean allowlisted ZIP archive of the project source code (excluding secrets & build outputs).
 */
export function buildProjectExportZip(rootDir = process.cwd()): Buffer {
  const entries: ZipEntry[] = [];

  for (const filename of ALLOWED_ROOT_FILES) {
    const absPath = path.join(rootDir, filename);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      entries.push({
        name: `complexity-ai/${filename}`,
        data: fs.readFileSync(absPath),
      });
    }
  }

  for (const dir of ALLOWED_DIRS) {
    collectFilesRecursively(rootDir, path.join(rootDir, dir), entries);
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  return createZipBuffer(entries);
}
