// These functions are also executed by node -e in the isolated containers.
// The launcher supplies all bytes on stdin and always uses the fixed /data mount.
export function publish(fs, dir, texts) {
  if (fs.readdirSync(dir).length || texts.length < 1 || texts.length > 100) throw Error();
  texts.forEach((text, i) => {
    fs.writeFileSync(dir + "/doc-" + i + ".txt", text, { flag: "wx", mode: 0o444 });
  });
}

export function verifyVolume(fs, crypto, dir, files) {
  const names = new Set(fs.readdirSync(dir));
  if (names.size !== files.length) throw Error();
  for (const [i, file] of files.entries()) {
    const name = "doc-" + i + ".txt";
    if (file.name !== name || !names.has(name)) throw Error();
    const path = dir + "/" + name;
    const st = fs.lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || st.size !== file.bytes || st.size > 65536 ||
        (st.mode & 0o222) !== 0) throw Error();
    if (crypto.createHash("sha256").update(fs.readFileSync(path)).digest("hex") !== file.sha256)
      throw Error();
  }
}

export const seed = `const fs=require("node:fs");
  (${publish})(fs,"/data",JSON.parse(fs.readFileSync(0,"utf8")));`;

export const probe = String.raw`const fs=require("node:fs"), assert=require("node:assert/strict");
  assert.equal(process.getuid(),1000);
  const lines=fs.readFileSync("/proc/self/mountinfo","utf8").split("\n");
  if(lines.at(-1)==="") lines.pop();
  const required=new Set(["/","/data"]);
  for(const line of lines){
    const fields=line.split(" ");
    const path=fields[4], options=fields[5];
    assert.ok(path && path.startsWith("/") && options && fields.indexOf("-",6)>=6);
    assert.ok(!path.startsWith("/data/"));
    if(path==="/" || path==="/data"){
      assert.ok(required.delete(path));
      const flags=options.split(",");
      assert.ok(flags.includes("ro") && !flags.includes("rw"));
    }
  }
  assert.equal(required.size,0);
  (${verifyVolume})(fs,require("node:crypto"),"/data",JSON.parse(fs.readFileSync(0,"utf8")));`;
