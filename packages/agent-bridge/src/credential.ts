import { constants, closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";

export function readKey(path: string | undefined) {
  const root = realpathSync(fileURLToPath(new URL("../../../", import.meta.url)));
  if (!path || !isAbsolute(path) || path !== realpathSync(path) || path.startsWith(root + sep))
    throw Error();
  const parent = statSync(dirname(path));
  const uid = process.getuid?.();
  if (parent.uid !== uid || (parent.mode & 0o077)) throw Error();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.uid !== uid || file.nlink !== 1 || (file.mode & 0o177) ||
        file.size === 0 || file.size > 1026) throw Error();
    const bytes = Buffer.alloc(1027);
    if (readSync(fd, bytes) !== file.size) throw Error();
    const key = bytes.toString("latin1", 0, file.size).replace(/\r?\n$/, "");
    if (!/^[A-Za-z0-9._~+/-]{1,1024}=*$/.test(key) || key.length > 1024) throw Error();
    return key;
  } finally {
    closeSync(fd);
  }
}
